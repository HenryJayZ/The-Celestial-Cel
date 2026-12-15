import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSave, sanitizeLoadedSave } from './worldMath.ts';
import {
  ACTIVE_SAVE_SLOT_KEY,
  GLOBAL_SAVE_SETTINGS_KEY,
  LEGACY_SAVE_KEY,
  SAVE_SLOTS_INIT_KEY,
  SAVE_SLOT_COUNT,
  SaveSlotId,
  SaveStorage,
  clearAllSaveSlotData,
  createNewSlot,
  deleteSaveSlot,
  ensureActiveSaveSlot,
  formatSavePlayTime,
  formatSaveTimestamp,
  getActiveSaveSlot,
  isSaveSlotId,
  listSaveSlots,
  loadSaveSlot,
  migrateLegacySave,
  parseSaveSlotId,
  promoteSaveSlotToLegacy,
  removeSaveSlot,
  saveSaveSlot,
  saveSlotMetaStorageKey,
  saveSlotStorageKey,
  setActiveSaveSlot,
} from './saveSlots.ts';

class MemoryStorage implements SaveStorage {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  keys(): string[] {
    return [...this.map.keys()];
  }
}

function makeSave(overrides: Record<string, unknown> = {}) {
  return { ...createDefaultSave(), ...overrides } as ReturnType<typeof createDefaultSave>;
}

// ---------------------------------------------------------------------------
// Keys, ids and empty listings
// ---------------------------------------------------------------------------

test('save slot keys match the documented storage layout', () => {
  assert.equal(SAVE_SLOT_COUNT, 3);
  assert.equal(saveSlotStorageKey(1), 'amazing_cel_slot_1');
  assert.equal(saveSlotStorageKey(3), 'amazing_cel_slot_3');
  assert.equal(saveSlotMetaStorageKey(2), 'amazing_cel_slot_2_meta');
  assert.equal(LEGACY_SAVE_KEY, 'amazing_cel_villain_save_v1');
});

test('slot ids parse from numbers and prefixed strings only', () => {
  assert.equal(isSaveSlotId(1), true);
  assert.equal(isSaveSlotId(0), false);
  assert.equal(isSaveSlotId(4), false);
  assert.equal(isSaveSlotId('2'), false);
  assert.equal(parseSaveSlotId('2'), 2);
  assert.equal(parseSaveSlotId('slot_3'), 3);
  assert.equal(parseSaveSlotId('12'), null);
  assert.equal(parseSaveSlotId('slot_0'), null);
  assert.equal(parseSaveSlotId(undefined), null);
});

test('listSaveSlots reports three empty slots when storage is empty', () => {
  const storage = new MemoryStorage();
  const slots = listSaveSlots({ storage });
  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map((s) => s.id), [1, 2, 3]);
  for (const slot of slots) {
    assert.equal(slot.exists, false);
    assert.equal(slot.isActive, false);
    assert.equal(slot.updatedAt, null);
    assert.equal(slot.formLabel, 'CEL');
    assert.equal(slot.missionsTotal, 55);
  }
});

test('helpers are safe without any storage available', () => {
  assert.equal(loadSaveSlot(1), null);
  assert.equal(saveSaveSlot(1, makeSave()), false);
  assert.equal(getActiveSaveSlot(), null);
  assert.equal(setActiveSaveSlot(1), false);
  assert.equal(ensureActiveSaveSlot(), 1);
  assert.deepEqual(migrateLegacySave(), {
    migrated: false,
    slotId: null,
    reason: 'storage_unavailable',
  });
});

// ---------------------------------------------------------------------------
// Save / load / metadata
// ---------------------------------------------------------------------------

test('saveSaveSlot persists progress, metadata, active pointer and legacy mirror', () => {
  const storage = new MemoryStorage();
  const save = makeSave({
    chaosPoints: 12345,
    celestialForm: 'shadow',
    shadowCelUnlocked: true,
    completedMissions: ['midtown_titan', 'vice_valkyrie'],
    villainArcChapter: 7,
    bestScore: 9500,
    upgrades: { laserPower: 3, flightThrust: 2, armorPlating: 1, bioDevastation: 4 },
  });

  assert.equal(saveSaveSlot(1, save, { storage, playTimeMs: 3 * 3600_000 }), true);

  const loaded = loadSaveSlot(1, { storage });
  assert.ok(loaded);
  assert.equal(loaded?.chaosPoints, 12345);
  assert.equal(loaded?.celestialForm, 'shadow');
  assert.equal(loaded?.completedMissions.length, 2);

  // Active pointer is adopted automatically on the first slot write.
  assert.equal(storage.getItem(ACTIVE_SAVE_SLOT_KEY), '1');
  // Legacy mirror stays byte-compatible with the old single-save build.
  const mirror = JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string);
  assert.equal(mirror.chaosPoints, 12345);

  const meta = listSaveSlots({ storage }).find((s) => s.id === 1);
  assert.ok(meta);
  assert.equal(meta?.exists, true);
  assert.equal(meta?.isActive, true);
  assert.equal(meta?.chaosPoints, 12345);
  assert.equal(meta?.form, 'shadow');
  assert.equal(meta?.formLabel, 'SHADOW CEL');
  assert.equal(meta?.missionsCompleted, 2);
  assert.equal(meta?.villainArcChapter, 7);
  assert.equal(meta?.upgradesTotal, 10);
  assert.equal(meta?.bestScore, 9500);
  assert.equal(meta?.playTimeMs, 3 * 3600_000);
  assert.ok(typeof meta?.updatedAt === 'number' && meta.updatedAt > 0);
  assert.ok((meta?.progressScore ?? 0) > 0);
});

test('loadSaveSlot returns null for empty slots and survives corrupt JSON', () => {
  const storage = new MemoryStorage();
  assert.equal(loadSaveSlot(2, { storage }), null);
  storage.setItem(saveSlotStorageKey(2), '{not json');
  assert.equal(loadSaveSlot(2, { storage }), null);
  const meta = listSaveSlots({ storage }).find((s) => s.id === 2);
  assert.equal(meta?.exists, false);
});

test('secondary slot writes never hijack the active mirror', () => {
  const storage = new MemoryStorage();
  const activeSave = makeSave({ chaosPoints: 500 });
  saveSaveSlot(1, activeSave, { storage });
  saveSaveSlot(2, makeSave({ chaosPoints: 9999 }), { storage });

  assert.equal(getActiveSaveSlot({ storage }), 1);
  const mirror = JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string);
  assert.equal(mirror.chaosPoints, 500);
});

// ---------------------------------------------------------------------------
// Active pointer & recovery
// ---------------------------------------------------------------------------

test('ensureActiveSaveSlot picks the first existing slot when the pointer is stale', () => {
  const storage = new MemoryStorage();
  saveSaveSlot(2, makeSave({ chaosPoints: 777 }), { storage });
  storage.setItem(ACTIVE_SAVE_SLOT_KEY, '3');
  storage.removeItem(saveSlotStorageKey(3));

  const chosen = ensureActiveSaveSlot(null, { storage });
  assert.equal(chosen, 2);
  assert.equal(storage.getItem(ACTIVE_SAVE_SLOT_KEY), '2');
  // Adopting a slot also refreshes the legacy mirror.
  assert.equal(JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string).chaosPoints, 777);
});

test('ensureActiveSaveSlot seeds slot 1 from legacy data when nothing exists', () => {
  const storage = new MemoryStorage();
  const legacy = makeSave({ chaosPoints: 4242, bestScore: 111 });
  storage.setItem(LEGACY_SAVE_KEY, JSON.stringify(legacy));

  const chosen = ensureActiveSaveSlot(legacy, { storage });
  assert.equal(chosen, 1);
  assert.equal(loadSaveSlot(1, { storage })?.chaosPoints, 4242);
  assert.equal(getActiveSaveSlot({ storage }), 1);
});

test('promoteSaveSlotToLegacy makes a slot the boot target without touching the pointer', () => {
  const storage = new MemoryStorage();
  saveSaveSlot(1, makeSave({ chaosPoints: 100 }), { storage });
  saveSaveSlot(2, makeSave({ chaosPoints: 200 }), { storage });

  assert.equal(promoteSaveSlotToLegacy(2, { storage }), true);
  assert.equal(JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string).chaosPoints, 200);
  assert.equal(getActiveSaveSlot({ storage }), 1);
  assert.equal(promoteSaveSlotToLegacy(3, { storage }), false);
});

// ---------------------------------------------------------------------------
// Global settings across slots
// ---------------------------------------------------------------------------

test('keybinds/graphics stay global while progress stays per-slot', () => {
  const storage = new MemoryStorage();
  const base = createDefaultSave();
  const custom = makeSave({
    chaosPoints: 5000,
    keybinds: { ...base.keybinds, jump: 'KeyJ', laserEyes: 'KeyL' },
    quality: 'ultra',
    graphics: { ...base.graphics, renderDistance: 5000 },
  });
  saveSaveSlot(1, custom, { storage });

  const globals = JSON.parse(storage.getItem(GLOBAL_SAVE_SETTINGS_KEY) as string);
  assert.equal(globals.keybinds.jump, 'KeyJ');
  assert.equal(globals.quality, 'ultra');

  const fresh = createNewSlot(2, { storage });
  assert.equal(fresh.chaosPoints, createDefaultSave().chaosPoints);
  assert.equal(fresh.keybinds.jump, 'KeyJ');
  assert.equal(fresh.keybinds.laserEyes, 'KeyL');
  assert.equal(fresh.quality, 'ultra');
  assert.equal(fresh.graphics.renderDistance, 5000);

  const loadedNew = loadSaveSlot(2, { storage });
  assert.ok(loadedNew);
  assert.equal(loadedNew?.keybinds.jump, 'KeyJ');
  assert.equal(loadedNew?.chaosPoints, createDefaultSave().chaosPoints);
});

test('createNewSlot preserves controls from the live save even without stored globals', () => {
  const storage = new MemoryStorage();
  const live = makeSave({ keybinds: { ...createDefaultSave().keybinds, flight: 'KeyG' } });
  const fresh = createNewSlot(3, { storage, preserveFrom: live });
  assert.equal(fresh.keybinds.flight, 'KeyG');
  assert.equal(loadSaveSlot(3, { storage })?.keybinds.flight, 'KeyG');
});

// ---------------------------------------------------------------------------
// Deletion
// ---------------------------------------------------------------------------

test('deleting a non-active slot leaves the active slot and mirror intact', async () => {
  const storage = new MemoryStorage();
  saveSaveSlot(1, makeSave({ chaosPoints: 111 }), { storage });
  saveSaveSlot(2, makeSave({ chaosPoints: 222 }), { storage });

  const result = await deleteSaveSlot(2, { storage });
  assert.equal(result.deleted, true);
  assert.equal(result.purgedAll, false);
  assert.equal(result.nextActive, 1);
  assert.equal(loadSaveSlot(2, { storage }), null);
  assert.equal(loadSaveSlot(1, { storage })?.chaosPoints, 111);
  assert.equal(JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string).chaosPoints, 111);
  assert.equal(storage.getItem(saveSlotMetaStorageKey(2)), null);
});

test('deleting the active slot promotes a surviving slot into the mirror', async () => {
  const storage = new MemoryStorage();
  saveSaveSlot(1, makeSave({ chaosPoints: 111 }), { storage });
  saveSaveSlot(2, makeSave({ chaosPoints: 222 }), { storage });
  setActiveSaveSlot(1, { storage });
  promoteSaveSlotToLegacy(1, { storage });

  const result = await deleteSaveSlot(1, { storage });
  assert.equal(result.deleted, true);
  assert.equal(result.nextActive, 2);
  assert.equal(result.purgedAll, false);
  assert.equal(storage.getItem(ACTIVE_SAVE_SLOT_KEY), '2');
  assert.equal(JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string).chaosPoints, 222);
  assert.equal(getActiveSaveSlot({ storage }), 2);
});

test('deleting the last slot purges pointer, legacy key and shared settings survive', async () => {
  const storage = new MemoryStorage();
  saveSaveSlot(1, makeSave({ chaosPoints: 111 }), { storage });
  setActiveSaveSlot(1, { storage });

  const result = await deleteSaveSlot(1, { storage });
  assert.equal(result.deleted, true);
  assert.equal(result.purgedAll, true);
  assert.equal(result.nextActive, null);
  assert.equal(storage.getItem(ACTIVE_SAVE_SLOT_KEY), null);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), null);
  assert.ok(storage.getItem(GLOBAL_SAVE_SETTINGS_KEY));
  assert.equal(ensureActiveSaveSlot(null, { storage }), 1);
  assert.equal(loadSaveSlot(1, { storage })?.chaosPoints, createDefaultSave().chaosPoints);
});

test('removeSaveSlot reports whether a blob existed', () => {
  const storage = new MemoryStorage();
  saveSaveSlot(3, makeSave(), { storage });
  assert.equal(removeSaveSlot(3, { storage }), true);
  assert.equal(removeSaveSlot(3, { storage }), false);
});

test('clearAllSaveSlotData wipes slots, pointer, globals and legacy mirror', async () => {
  const storage = new MemoryStorage();
  saveSaveSlot(1, makeSave({ chaosPoints: 100 }), { storage });
  saveSaveSlot(2, makeSave({ chaosPoints: 200 }), { storage });
  await clearAllSaveSlotData({ storage });
  assert.deepEqual(storage.keys(), []);
  assert.equal(loadSaveSlot(1, { storage }), null);
  assert.equal(storage.getItem(ACTIVE_SAVE_SLOT_KEY), null);
  assert.equal(storage.getItem(GLOBAL_SAVE_SETTINGS_KEY), null);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), null);
});

// ---------------------------------------------------------------------------
// Legacy migration
// ---------------------------------------------------------------------------

test('migrateLegacySave copies the pre-slot save into slot 1 exactly once', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    LEGACY_SAVE_KEY,
    JSON.stringify(
      makeSave({
        chaosPoints: 8080,
        celestialForm: 'dark',
        darkCelUnlocked: true,
        keybinds: { ...createDefaultSave().keybinds, jump: 'KeyK' },
      }),
    ),
  );

  const first = migrateLegacySave({ storage });
  assert.deepEqual(first, { migrated: true, slotId: 1, reason: 'migrated' });
  assert.equal(storage.getItem(SAVE_SLOTS_INIT_KEY), '1');
  assert.equal(getActiveSaveSlot({ storage }), 1);
  assert.equal(loadSaveSlot(1, { storage })?.chaosPoints, 8080);
  assert.equal(loadSaveSlot(1, { storage })?.celestialForm, 'dark');
  // Legacy key is preserved as the mirror.
  assert.ok(storage.getItem(LEGACY_SAVE_KEY));
  // Keybinds were captured into the global settings snapshot too.
  assert.equal(JSON.parse(storage.getItem(GLOBAL_SAVE_SETTINGS_KEY) as string).keybinds.jump, 'KeyK');

  const second = migrateLegacySave({ storage });
  assert.equal(second.migrated, false);
  assert.equal(second.reason, 'already_initialized');
});

test('legacy migration never resurrects data after the user deletes every slot', async () => {
  const storage = new MemoryStorage();
  storage.setItem(LEGACY_SAVE_KEY, JSON.stringify(makeSave({ chaosPoints: 9999 })));
  migrateLegacySave({ storage });
  await deleteSaveSlot(1, { storage });
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), null);

  const again = migrateLegacySave({ storage });
  assert.equal(again.migrated, false);
  assert.equal(loadSaveSlot(1, { storage }), null);
});

test('migrateLegacySave claims empty storage without creating a slot', () => {
  const storage = new MemoryStorage();
  const result = migrateLegacySave({ storage });
  assert.deepEqual(result, { migrated: false, slotId: null, reason: 'legacy_absent' });
  assert.equal(storage.getItem(SAVE_SLOTS_INIT_KEY), '1');
  assert.equal(loadSaveSlot(1, { storage }), null);
});

test('migrateLegacySave records existing slots without overwriting them', () => {
  const storage = new MemoryStorage();
  storage.setItem(LEGACY_SAVE_KEY, JSON.stringify(makeSave({ chaosPoints: 1 })));
  saveSaveSlot(2, makeSave({ chaosPoints: 2 }), { storage });
  storage.removeItem(ACTIVE_SAVE_SLOT_KEY);

  const result = migrateLegacySave({ storage });
  assert.equal(result.migrated, false);
  assert.equal(result.reason, 'slots_present');
  assert.equal(result.slotId, 2);
  assert.equal(loadSaveSlot(1, { storage }), null);
  assert.equal(loadSaveSlot(2, { storage })?.chaosPoints, 2);
  assert.equal(getActiveSaveSlot({ storage }), 2);
});

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

test('formatSaveTimestamp buckets relative ages', () => {
  const now = Date.UTC(2026, 6, 14, 12, 0, 0);
  assert.equal(formatSaveTimestamp(null, now), 'NO SAVE');
  assert.equal(formatSaveTimestamp(now - 5_000, now), 'JUST NOW');
  assert.equal(formatSaveTimestamp(now - 12 * 60_000, now), '12M AGO');
  assert.equal(formatSaveTimestamp(now - 5 * 3600_000, now), '5H AGO');
  assert.equal(formatSaveTimestamp(now - 3 * 86400_000, now), '3D AGO');
  // Past 30 days it falls back to an absolute local date — derive the expected
  // value from the same Date so the assertion is timezone independent.
  const old = now - 60 * 86400_000;
  const oldDate = new Date(old);
  const expected = `${oldDate.getFullYear()}-${String(oldDate.getMonth() + 1).padStart(2, '0')}-${String(
    oldDate.getDate(),
  ).padStart(2, '0')}`;
  assert.equal(formatSaveTimestamp(old, now), expected);
});

test('formatSavePlayTime only reports recorded play time', () => {
  assert.equal(formatSavePlayTime(null), null);
  assert.equal(formatSavePlayTime(0), null);
  assert.equal(formatSavePlayTime(42 * 60_000), '42M');
  assert.equal(formatSavePlayTime(3 * 3600_000 + 12 * 60_000), '3H 12M');
});

test('typing helper: slot ids stay assignable', () => {
  const id: SaveSlotId = parseSaveSlotId('slot_1') ?? 1;
  assert.equal(id, 1);
});

// ---------------------------------------------------------------------------
// End-to-end boot order (mirrors createGameEngine's bootstrap block)
// ---------------------------------------------------------------------------

test('boot order migrate → ensure → load keeps a pre-slot save intact and writable', () => {
  const storage = new MemoryStorage();
  // A save produced by the pre-slot build:
  storage.setItem(
    LEGACY_SAVE_KEY,
    JSON.stringify(makeSave({ chaosPoints: 4321, bestScore: 777, completedMissions: ['midtown_titan'] })),
  );

  // 1. migration
  migrateLegacySave({ storage });
  // 2. legacy snapshot + active slot selection
  const legacySnapshot = sanitizeLoadedSave(
    JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string),
  );
  const active = ensureActiveSaveSlot(legacySnapshot, { storage });
  // 3. slot data wins (merged with globals)
  const booted = loadSaveSlot(active, { storage }) ?? legacySnapshot;

  assert.equal(active, 1);
  assert.equal(booted.chaosPoints, 4321);
  assert.equal(booted.bestScore, 777);
  assert.deepEqual(booted.completedMissions, ['midtown_titan']);

  // Autosave (engine wrapper) must land in slot 1 AND refresh the mirror.
  assert.equal(saveSaveSlot(active, { ...booted, chaosPoints: 5000 }, { storage }), true);
  assert.equal(loadSaveSlot(1, { storage })?.chaosPoints, 5000);
  assert.equal(JSON.parse(storage.getItem(LEGACY_SAVE_KEY) as string).chaosPoints, 5000);
  assert.equal(listSaveSlots({ storage }).find((s) => s.id === 1)?.isActive, true);
});