/**
 * ============================================================================
 * SAVE SLOTS — multi-chronicle storage layer (pure + testable)
 * ============================================================================
 *
 * The game historically kept ONE save blob under the legacy key
 * `amazing_cel_villain_save_v1`. This module adds real save slots on top of
 * that without ever breaking an existing install:
 *
 *   • Slots are stored under `amazing_cel_slot_1` … `amazing_cel_slot_3`.
 *   • The ACTIVE slot pointer lives in `amazing_cel_active_slot`. The engine
 *     autosaves into the active slot on every persist.
 *   • The legacy key is kept as a live MIRROR of the active slot, so older
 *     builds / recovery paths / the IndexedDB hydrator keep working and a
 *     downgrade never eats progress.
 *   • `migrateLegacySave()` copies a pre-slot save into slot 1 exactly once
 *     (guarded by `amazing_cel_save_slots_initialized_v1`), so deleting every
 *     slot on purpose can never resurrect data from the mirror.
 *
 * Cross-slot GLOBAL settings (keybinds, graphics, atmosphere, touch layout,
 * HUD prefs) are duplicated into `amazing_cel_global_settings_v1` and merged
 * back into every slot on load, so remapping keys in slot 2 is still in effect
 * in slot 1. Per-slot data remains: progress, CC, upgrades, form, difficulty,
 * bounties, mission clears.
 *
 * All functions accept an optional injected `storage` (see `SaveStorage`) so
 * they can be unit tested in Node without a DOM. With no storage available
 * (SSR / sandboxed iframe / test) they degrade to safe no-ops rather than
 * throwing — never losing a live session because localStorage is missing.
 *
 * Nothing here reloads the page: loading a slot is deliberately split into
 * `promoteSaveSlotToLegacy()` (data), `setActiveSaveSlot()` (pointer) and let
 * the engine rebuild itself. The engine reloads the page after those two steps
 * because partially mutating a live Rapier/Three world is not safe.
 */

import {
  AtmospherePreset,
  CelestialForm,
  DifficultyMode,
  GraphicsSettings,
  HudAlwaysShowMap,
  KeyBindings,
  MobileControlsMode,
  MobileHudLayout,
  QualityPreset,
  SaveData,
  ScreenOrientationMode,
} from './types';
import {
  clearAllPersistentSave,
  computeSaveProgressScore,
  createDefaultSave,
  getCelestialFormStats,
  MISSIONS,
  persistSaveData as persistLegacySaveData,
  sanitizeHudAlwaysShow,
  sanitizeLoadedSave,
  sanitizeMobileHudLayout,
} from './worldMath';

// ---------------------------------------------------------------------------
// Constants & keys
// ---------------------------------------------------------------------------

/** Number of manual chronicle slots (the active one doubles as the autosave). */
export const SAVE_SLOT_COUNT = 3;

export type SaveSlotId = 1 | 2 | 3;

export const SAVE_SLOT_IDS: readonly SaveSlotId[] = [1, 2, 3];

/** Pre-slot single-blob key. Kept alive forever as the active-slot mirror. */
export const LEGACY_SAVE_KEY = 'amazing_cel_villain_save_v1';

/** Pointer to the slot the engine autosaves into. */
export const ACTIVE_SAVE_SLOT_KEY = 'amazing_cel_active_slot';

/** One-shot marker so legacy migration never runs twice. */
export const SAVE_SLOTS_INIT_KEY = 'amazing_cel_save_slots_initialized_v1';

/** Cross-slot keybinds / graphics / mobile layout snapshot. */
export const GLOBAL_SAVE_SETTINGS_KEY = 'amazing_cel_global_settings_v1';

export const SAVE_SLOT_STORAGE_KEY_PREFIX = 'amazing_cel_slot_';

/** localStorage key holding a slot's save blob. */
export function saveSlotStorageKey(id: SaveSlotId): string {
  return `${SAVE_SLOT_STORAGE_KEY_PREFIX}${id}`;
}

/** localStorage key holding a slot's lightweight sidecar metadata. */
export function saveSlotMetaStorageKey(id: SaveSlotId): string {
  return `${SAVE_SLOT_STORAGE_KEY_PREFIX}${id}_meta`;
}

export function isSaveSlotId(value: unknown): value is SaveSlotId {
  return value === 1 || value === 2 || value === 3;
}

/** Accepts `2`, `'2'`, `'slot_2'` — anything else returns null. */
export function parseSaveSlotId(value: unknown): SaveSlotId | null {
  if (isSaveSlotId(value)) return value;
  if (typeof value === 'string') {
    const digits = value.replace(/\D+/g, '');
    if (!digits) return null;
    const parsed = Number.parseInt(digits, 10);
    return isSaveSlotId(parsed) ? parsed : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Storage plumbing
// ---------------------------------------------------------------------------

export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveStorageOptions {
  /** Injected storage for tests. Defaults to window.localStorage. */
  storage?: SaveStorage | null;
}

interface ResolvedStorage {
  storage: SaveStorage;
  /** True when this is the real browser localStorage (enables IndexedDB mirroring). */
  isWindow: boolean;
}

function resolveStorage(explicit?: SaveStorage | null): ResolvedStorage | null {
  if (explicit) return { storage: explicit, isWindow: false };
  if (typeof window === 'undefined') return null;
  try {
    const store = window.localStorage;
    if (!store) return null;
    return { storage: store, isWindow: true };
  } catch {
    // Sandboxed iframe / private-mode lockdown: never throw into gameplay.
    return null;
  }
}

function readJsonObject<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function readActiveslotPointerRaw(resolved: ResolvedStorage): SaveSlotId | null {
  try {
    return parseSaveSlotId(resolved.storage.getItem(ACTIVE_SAVE_SLOT_KEY));
  } catch {
    return null;
  }
}

function slotExistsInStorage(id: SaveSlotId, resolved: ResolvedStorage): boolean {
  try {
    return Boolean(resolved.storage.getItem(saveSlotStorageKey(id)));
  } catch {
    return false;
  }
}

function listExistingSlotIdsInStorage(resolved: ResolvedStorage): SaveSlotId[] {
  return SAVE_SLOT_IDS.filter((id) => slotExistsInStorage(id, resolved));
}

function markSlotsInitialized(resolved: ResolvedStorage): void {
  try {
    resolved.storage.setItem(SAVE_SLOTS_INIT_KEY, '1');
  } catch {
    // Ignore quota / privacy errors.
  }
}

function isSlotsInitialized(resolved: ResolvedStorage): boolean {
  try {
    return Boolean(resolved.storage.getItem(SAVE_SLOTS_INIT_KEY));
  } catch {
    return false;
  }
}

function writeLegacyMirror(data: SaveData, resolved: ResolvedStorage): void {
  if (resolved.isWindow) {
    // Writes localStorage + IndexedDB (and requests durable storage once).
    persistLegacySaveData(data);
    return;
  }
  try {
    resolved.storage.setItem(LEGACY_SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota errors.
  }
}

// ---------------------------------------------------------------------------
// Cross-slot global settings (keybinds / graphics / mobile layout)
// ---------------------------------------------------------------------------

export interface GlobalSaveSettings {
  keybinds: KeyBindings;
  quality: QualityPreset;
  graphics: GraphicsSettings;
  atmosphere: AtmospherePreset;
  mobileControlsMode: MobileControlsMode;
  mobileHudLayout: MobileHudLayout;
  screenOrientation: ScreenOrientationMode;
  mobileWizardCompleted: boolean;
  mobilePerfMigration: number;
  allowInfiniteTerrain: boolean;
  autoHideHud: boolean;
  hudAlwaysShow: HudAlwaysShowMap;
  /** Epoch ms of the last time these globals were captured. */
  updatedAt: number;
}

/** Everything in a SaveData blob that is NOT per-slot progress. */
export function extractGlobalSettings(data: SaveData, now: number = Date.now()): GlobalSaveSettings {
  return {
    keybinds: { ...data.keybinds },
    quality: data.quality,
    graphics: { ...data.graphics },
    atmosphere: data.atmosphere,
    mobileControlsMode: data.mobileControlsMode,
    mobileHudLayout: sanitizeMobileHudLayout(data.mobileHudLayout),
    screenOrientation: data.screenOrientation ?? 'auto',
    mobileWizardCompleted: Boolean(data.mobileWizardCompleted),
    mobilePerfMigration:
      typeof data.mobilePerfMigration === 'number' && Number.isFinite(data.mobilePerfMigration)
        ? data.mobilePerfMigration
        : 0,
    allowInfiniteTerrain: Boolean(data.allowInfiniteTerrain),
    autoHideHud: typeof data.autoHideHud === 'boolean' ? data.autoHideHud : true,
    hudAlwaysShow: sanitizeHudAlwaysShow(data.hudAlwaysShow),
    updatedAt: Number.isFinite(now) ? now : Date.now(),
  };
}

/** Overlay global (shared) preferences onto a slot's per-slot progress. */
export function mergeGlobalSettings(
  data: SaveData,
  globals?: GlobalSaveSettings | null,
): SaveData {
  if (!globals) return data;
  return {
    ...data,
    keybinds: { ...globals.keybinds },
    quality: globals.quality,
    graphics: { ...globals.graphics },
    atmosphere: globals.atmosphere,
    mobileControlsMode: globals.mobileControlsMode,
    mobileHudLayout: sanitizeMobileHudLayout(globals.mobileHudLayout),
    screenOrientation: globals.screenOrientation,
    mobileWizardCompleted: globals.mobileWizardCompleted,
    mobilePerfMigration: globals.mobilePerfMigration,
    allowInfiniteTerrain: globals.allowInfiniteTerrain,
    autoHideHud: globals.autoHideHud,
    hudAlwaysShow: sanitizeHudAlwaysShow(globals.hudAlwaysShow),
  };
}

export function loadGlobalSettings(options?: SaveStorageOptions): GlobalSaveSettings | null {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return null;
  let raw: (Partial<SaveData> & { updatedAt?: unknown }) | null = null;
  try {
    raw = readJsonObject<Partial<SaveData> & { updatedAt?: unknown }>(
      resolved.storage.getItem(GLOBAL_SAVE_SETTINGS_KEY),
    );
  } catch {
    return null;
  }
  if (!raw) return null;
  // Reuse the canonical save sanitizer: it is the single source of truth for
  // clamped graphics, valid keybind strings and vendored enum values.
  const sanitized = sanitizeLoadedSave(raw);
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0;
  return extractGlobalSettings(sanitized, updatedAt);
}

export function saveGlobalSettings(
  globals: GlobalSaveSettings,
  options?: SaveStorageOptions,
): boolean {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return false;
  try {
    resolved.storage.setItem(GLOBAL_SAVE_SETTINGS_KEY, JSON.stringify(globals));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Slot metadata
// ---------------------------------------------------------------------------

export interface SaveSlotMeta {
  id: SaveSlotId;
  key: string;
  exists: boolean;
  /** The engine autosaves into this slot. */
  isActive: boolean;
  updatedAt: number | null;
  playTimeMs: number | null;
  chaosPoints: number;
  form: CelestialForm;
  formLabel: string;
  missionsCompleted: number;
  missionsTotal: number;
  villainMissionsCompleted: number;
  villainArcChapter: number;
  upgradesTotal: number;
  bestScore: number;
  difficulty: DifficultyMode;
  progressScore: number;
}

interface SaveSlotSidecar {
  updatedAt?: unknown;
  playTimeMs?: unknown;
}

function readSidecar(id: SaveSlotId, resolved: ResolvedStorage): SaveSlotSidecar | null {
  try {
    return readJsonObject<SaveSlotSidecar>(
      resolved.storage.getItem(saveSlotMetaStorageKey(id)),
    );
  } catch {
    return null;
  }
}

function emptySlotMeta(id: SaveSlotId): SaveSlotMeta {
  const form: CelestialForm = 'base';
  return {
    id,
    key: saveSlotStorageKey(id),
    exists: false,
    isActive: false,
    updatedAt: null,
    playTimeMs: null,
    chaosPoints: 0,
    form,
    formLabel: getCelestialFormStats(form).label,
    missionsCompleted: 0,
    missionsTotal: MISSIONS.length,
    villainMissionsCompleted: 0,
    villainArcChapter: 1,
    upgradesTotal: 0,
    bestScore: 0,
    difficulty: 'normal',
    progressScore: 0,
  };
}

function buildSlotMeta(
  id: SaveSlotId,
  data: SaveData,
  extra: { isActive: boolean; updatedAt: number | null; playTimeMs: number | null },
): SaveSlotMeta {
  const upgrades = data.upgrades;
  const upgradesTotal =
    (upgrades?.laserPower ?? 0) +
    (upgrades?.flightThrust ?? 0) +
    (upgrades?.armorPlating ?? 0) +
    (upgrades?.bioDevastation ?? 0);
  return {
    id,
    key: saveSlotStorageKey(id),
    exists: true,
    isActive: extra.isActive,
    updatedAt: extra.updatedAt,
    playTimeMs: extra.playTimeMs,
    chaosPoints: Math.max(0, Math.round(data.chaosPoints ?? 0)),
    form: data.celestialForm,
    formLabel: getCelestialFormStats(data.celestialForm).label,
    missionsCompleted: Array.isArray(data.completedMissions) ? data.completedMissions.length : 0,
    missionsTotal: MISSIONS.length,
    villainMissionsCompleted: Array.isArray(data.villainCompletedMissions)
      ? data.villainCompletedMissions.length
      : 0,
    villainArcChapter:
      typeof data.villainArcChapter === 'number' && Number.isFinite(data.villainArcChapter)
        ? Math.max(1, Math.floor(data.villainArcChapter))
        : 1,
    upgradesTotal,
    bestScore: Math.max(0, Math.round(data.bestScore ?? 0)),
    difficulty: data.difficulty === 'insane' ? 'insane' : 'normal',
    progressScore: computeSaveProgressScore(data),
  };
}

// ---------------------------------------------------------------------------
// Read / write
// ---------------------------------------------------------------------------

/** Raw (sanitized) slot payload without global-settings merging. */
function readSlotData(id: SaveSlotId, resolved: ResolvedStorage): SaveData | null {
  let raw: string | null = null;
  try {
    raw = resolved.storage.getItem(saveSlotStorageKey(id));
  } catch {
    return null;
  }
  const parsed = readJsonObject<Partial<SaveData>>(raw);
  if (!parsed) return null;
  return sanitizeLoadedSave(parsed);
}

/**
 * Load a slot with shared keybinds/graphics/mobile layout merged back in.
 * Returns null when the slot is empty or unreadable.
 */
export function loadSaveSlot(id: SaveSlotId, options?: SaveStorageOptions): SaveData | null {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return null;
  const data = readSlotData(id, resolved);
  if (!data) return null;
  return mergeGlobalSettings(data, loadGlobalSettings({ storage: resolved.storage }));
}

export interface SaveSaveSlotOptions extends SaveStorageOptions {
  /** Optional measured play time for the HUD card. */
  playTimeMs?: number | null;
  /** Set false to leave the global settings snapshot untouched. */
  captureGlobalSettings?: boolean;
}

/**
 * Write a slot blob + metadata, refresh the shared settings snapshot, and
 * mirror to the legacy key when this is the active slot.
 *
 * Returns false only when storage is unavailable / full — callers keep their
 * in-memory state either way.
 */
export function saveSaveSlot(
  id: SaveSlotId,
  data: SaveData,
  options?: SaveSaveSlotOptions,
): boolean {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return false;
  const now = Date.now();
  try {
    resolved.storage.setItem(saveSlotStorageKey(id), JSON.stringify(data));
    const sidecar: SaveSlotSidecar = {
      updatedAt: now,
      playTimeMs:
        typeof options?.playTimeMs === 'number' && Number.isFinite(options.playTimeMs)
          ? Math.max(0, Math.round(options.playTimeMs))
          : null,
    };
    resolved.storage.setItem(saveSlotMetaStorageKey(id), JSON.stringify(sidecar));
  } catch {
    return false;
  }

  if (options?.captureGlobalSettings !== false) {
    saveGlobalSettings(extractGlobalSettings(data, now), { storage: resolved.storage });
  }

  let pointer: SaveSlotId | null = null;
  try {
    pointer = readActiveslotPointerRaw(resolved);
  } catch {
    pointer = null;
  }
  if (pointer === null) {
    // Adopt the first written slot so autosave always has a home.
    try {
      resolved.storage.setItem(ACTIVE_SAVE_SLOT_KEY, String(id));
    } catch {
      // Ignore.
    }
    pointer = id;
  }
  if (pointer === id) writeLegacyMirror(data, resolved);
  return true;
}

/** Copy a slot into the legacy key + IndexedDB mirror so a reload boots into it. */
export function promoteSaveSlotToLegacy(id: SaveSlotId, options?: SaveStorageOptions): boolean {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return false;
  const data = loadSaveSlot(id, { storage: resolved.storage });
  if (!data) return false;
  writeLegacyMirror(data, resolved);
  return true;
}

/**
 * Create a brand-new chronicle in `id`.
 * Global settings (keybinds / graphics / mobile layout) are carried over from
 * `preserveFrom` (usually the live save) so a new game never resets controls.
 */
export function createNewSlot(
  id: SaveSlotId,
  options?: SaveStorageOptions & { preserveFrom?: SaveData | null },
): SaveData {
  const resolved = resolveStorage(options?.storage);
  const fresh = createDefaultSave();
  if (!resolved) return fresh;
  if (options?.preserveFrom) {
    saveGlobalSettings(extractGlobalSettings(options.preserveFrom), {
      storage: resolved.storage,
    });
  }
  const globals = loadGlobalSettings({ storage: resolved.storage });
  const data = mergeGlobalSettings(fresh, globals);
  markSlotsInitialized(resolved);
  saveSaveSlot(id, data, {
    storage: resolved.storage,
    captureGlobalSettings: false,
  });
  return data;
}

/** Delete one slot. Returns true when a slot blob was actually removed. */
export function removeSaveSlot(id: SaveSlotId, options?: SaveStorageOptions): boolean {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return false;
  const existed = slotExistsInStorage(id, resolved);
  try {
    resolved.storage.removeItem(saveSlotStorageKey(id));
    resolved.storage.removeItem(saveSlotMetaStorageKey(id));
  } catch {
    return false;
  }
  markSlotsInitialized(resolved);
  return existed;
}

export interface DeleteSaveSlotResult {
  deleted: boolean;
  /** Slot the pointer moved to, or null when no chronicles remain. */
  nextActive: SaveSlotId | null;
  /** True when the last slot was deleted (legacy + IndexedDB mirror purged). */
  purgedAll: boolean;
}

/**
 * Delete a slot and keep the active pointer / legacy mirror coherent.
 *
 * - Deleting a NON-active slot never touches the pointer or the mirror.
 * - Deleting the ACTIVE slot promotes the next surviving slot to the mirror so
 *   a reload (and the IndexedDB hydrator) cannot resurrect deleted progress.
 * - Deleting the LAST slot purges the legacy key + IndexedDB entry too.
 *
 * localStorage mutations are synchronous; only the IndexedDB purge is awaited.
 */
export async function deleteSaveSlot(
  id: SaveSlotId,
  options?: SaveStorageOptions,
): Promise<DeleteSaveSlotResult> {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return { deleted: false, nextActive: null, purgedAll: false };

  const wasActive = readActiveslotPointerRaw(resolved) === id;
  const existed = slotExistsInStorage(id, resolved);
  const removed = removeSaveSlot(id, { storage: resolved.storage });
  if (!removed) {
    const pointer = readActiveslotPointerRaw(resolved);
    return {
      deleted: false,
      nextActive: pointer && slotExistsInStorage(pointer, resolved) ? pointer : null,
      purgedAll: false,
    };
  }

  const remaining = listExistingSlotIdsInStorage(resolved);
  if (!wasActive) {
    const pointer = readActiveslotPointerRaw(resolved);
    return {
      deleted: existed,
      nextActive: pointer && slotExistsInStorage(pointer, resolved) ? pointer : remaining[0] ?? null,
      purgedAll: false,
    };
  }

  if (remaining.length > 0) {
    const next = remaining[0];
    try {
      resolved.storage.setItem(ACTIVE_SAVE_SLOT_KEY, String(next));
    } catch {
      // Ignore.
    }
    promoteSaveSlotToLegacy(next, { storage: resolved.storage });
    return { deleted: true, nextActive: next, purgedAll: false };
  }

  try {
    resolved.storage.removeItem(ACTIVE_SAVE_SLOT_KEY);
    resolved.storage.removeItem(LEGACY_SAVE_KEY);
  } catch {
    // Ignore.
  }
  if (resolved.isWindow) {
    await clearAllPersistentSave();
  }
  return { deleted: true, nextActive: null, purgedAll: true };
}

// ---------------------------------------------------------------------------
// Active slot pointer
// ---------------------------------------------------------------------------

/** Active slot, but only when it still exists. */
export function getActiveSaveSlot(options?: SaveStorageOptions): SaveSlotId | null {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return null;
  const pointer = readActiveslotPointerRaw(resolved);
  if (!pointer) return null;
  return slotExistsInStorage(pointer, resolved) ? pointer : null;
}

export function setActiveSaveSlot(id: SaveSlotId, options?: SaveStorageOptions): boolean {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return false;
  try {
    resolved.storage.setItem(ACTIVE_SAVE_SLOT_KEY, String(id));
    markSlotsInitialized(resolved);
    return true;
  } catch {
    return false;
  }
}

/**
 * Guarantee the session has a valid autosave target.
 *
 * Order: existing pointer → first existing slot → brand-new slot 1 seeded from
 * `seedData` (the just-loaded legacy blob) → default save.
 */
export function ensureActiveSaveSlot(
  seedData?: SaveData | null,
  options?: SaveStorageOptions,
): SaveSlotId {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return 1;

  const pointer = readActiveslotPointerRaw(resolved);
  if (pointer && slotExistsInStorage(pointer, resolved)) return pointer;

  const existing = listExistingSlotIdsInStorage(resolved);
  if (existing.length > 0) {
    const chosen = existing[0];
    try {
      resolved.storage.setItem(ACTIVE_SAVE_SLOT_KEY, String(chosen));
    } catch {
      // Ignore.
    }
    markSlotsInitialized(resolved);
    promoteSaveSlotToLegacy(chosen, { storage: resolved.storage });
    return chosen;
  }

  const seed = seedData ? sanitizeLoadedSave(seedData) : createDefaultSave();
  markSlotsInitialized(resolved);
  saveSaveSlot(1, seed, { storage: resolved.storage });
  setActiveSaveSlot(1, { storage: resolved.storage });
  return 1;
}

// ---------------------------------------------------------------------------
// Legacy migration
// ---------------------------------------------------------------------------

export type LegacyMigrationReason =
  | 'migrated'
  | 'already_initialized'
  | 'slots_present'
  | 'legacy_absent'
  | 'storage_unavailable';

export interface LegacyMigrationResult {
  migrated: boolean;
  slotId: SaveSlotId | null;
  reason: LegacyMigrationReason;
}

/**
 * One-shot copy of `amazing_cel_villain_save_v1` into slot 1.
 *
 * The legacy key is intentionally NOT deleted: it stays the active mirror.
 * After the first run the initialization marker blocks any further migration,
 * so wiping all slots can never resurrect old progress.
 */
export function migrateLegacySave(options?: SaveStorageOptions): LegacyMigrationResult {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) {
    return { migrated: false, slotId: null, reason: 'storage_unavailable' };
  }
  if (isSlotsInitialized(resolved)) {
    return { migrated: false, slotId: null, reason: 'already_initialized' };
  }
  const existing = listExistingSlotIdsInStorage(resolved);
  if (existing.length > 0) {
    markSlotsInitialized(resolved);
    const pointer = readActiveslotPointerRaw(resolved);
    const chosen = pointer && existing.includes(pointer) ? pointer : existing[0];
    if (!pointer) setActiveSaveSlot(chosen, { storage: resolved.storage });
    return { migrated: false, slotId: chosen, reason: 'slots_present' };
  }

  let legacyRaw: string | null = null;
  try {
    legacyRaw = resolved.storage.getItem(LEGACY_SAVE_KEY);
  } catch {
    legacyRaw = null;
  }
  const legacy = readJsonObject<Partial<SaveData>>(legacyRaw);
  if (!legacy) {
    // Nothing to carry over; claim the keys so future boots don't re-scan.
    markSlotsInitialized(resolved);
    return { migrated: false, slotId: null, reason: 'legacy_absent' };
  }

  const normalized = sanitizeLoadedSave(legacy);
  markSlotsInitialized(resolved);
  // Writing the slot also captures global settings and mirrors the blob.
  saveSaveSlot(1, normalized, { storage: resolved.storage });
  setActiveSaveSlot(1, { storage: resolved.storage });
  return { migrated: true, slotId: 1, reason: 'migrated' };
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export interface ListSaveSlotsOptions extends SaveStorageOptions {}

/**
 * Metadata for all slots (empty slots included, in slot order).
 * Never throws: corrupt blobs simply report `exists: false`.
 */
export function listSaveSlots(options?: ListSaveSlotsOptions): SaveSlotMeta[] {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) {
    return SAVE_SLOT_IDS.map((id) => emptySlotMeta(id));
  }
  const active = getActiveSaveSlot({ storage: resolved.storage });
  return SAVE_SLOT_IDS.map((id): SaveSlotMeta => {
    const data = readSlotData(id, resolved);
    if (!data) {
      const empty = emptySlotMeta(id);
      empty.isActive = active === id;
      return empty;
    }
    const sidecar = readSidecar(id, resolved);
    const updatedAt =
      sidecar && typeof sidecar.updatedAt === 'number' && Number.isFinite(sidecar.updatedAt)
        ? sidecar.updatedAt
        : null;
    const playTimeMs =
      sidecar && typeof sidecar.playTimeMs === 'number' && Number.isFinite(sidecar.playTimeMs)
        ? Math.max(0, sidecar.playTimeMs)
        : null;
    return buildSlotMeta(id, data, {
      isActive: active === id,
      updatedAt,
      playTimeMs,
    });
  });
}

// ---------------------------------------------------------------------------
// Destructive full wipe (Settings → Clear All Data)
// ---------------------------------------------------------------------------

/**
 * Remove every chronicle, the active pointer, shared settings AND the legacy /
 * IndexedDB mirror. Used by "CLEAR ALL DATA"; the caller recreates a fresh
 * slot afterwards so autosave keeps working.
 *
 * localStorage removals are synchronous; only the IndexedDB purge is awaited.
 */
export async function clearAllSaveSlotData(options?: SaveStorageOptions): Promise<void> {
  const resolved = resolveStorage(options?.storage);
  if (!resolved) return;
  try {
    for (const id of SAVE_SLOT_IDS) {
      resolved.storage.removeItem(saveSlotStorageKey(id));
      resolved.storage.removeItem(saveSlotMetaStorageKey(id));
    }
    resolved.storage.removeItem(ACTIVE_SAVE_SLOT_KEY);
    resolved.storage.removeItem(SAVE_SLOTS_INIT_KEY);
    resolved.storage.removeItem(GLOBAL_SAVE_SETTINGS_KEY);
    resolved.storage.removeItem(LEGACY_SAVE_KEY);
  } catch {
    // Ignore; the engine still resets its in-memory state.
  }
  if (resolved.isWindow) {
    await clearAllPersistentSave();
  }
}

// ---------------------------------------------------------------------------
// Formatting helpers (shared by the title overlay & settings modal)
// ---------------------------------------------------------------------------

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** "JUST NOW" / "12M AGO" / "5H AGO" / "3D AGO" / "2026-07-14". */
export function formatSaveTimestamp(updatedAt: number | null, now: number = Date.now()): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return 'NO SAVE';
  const diff = Math.max(0, now - updatedAt);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'JUST NOW';
  if (minutes < 60) return `${minutes}M AGO`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}H AGO`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}D AGO`;
  const date = new Date(updatedAt);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** "3H 12M" / "42M", or null when play time was never recorded. */
export function formatSavePlayTime(playTimeMs: number | null): string | null {
  if (typeof playTimeMs !== 'number' || !Number.isFinite(playTimeMs) || playTimeMs <= 0) {
    return null;
  }
  const totalMinutes = Math.floor(playTimeMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}H ${minutes}M` : `${minutes}M`;
}