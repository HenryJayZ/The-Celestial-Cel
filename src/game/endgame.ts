import { DifficultyMode } from './types';

/**
 * Endgame tuning for the Reality power, the Edge of the Universe and
 * The Being of the End.
 *
 * The Being's health is deliberately expressed as a multiple of Cel's
 * "primary" hit so the fight is 10 big hits on Normal and 100 on Insane.
 * Everything is pure math here so the values are regression-testable without
 * booting Three.js.
 */

/**
 * Cel's Reality ability. No invented names or factorial notation: the HUD
 * simply shows the number 1E100 (a googol) so it reads as clean math.
 */
export const REALITY_POWER_LABEL = '1E100';

/** Display-only label for the post-Singularity power ceiling. */
export const ASCENDED_POWER_LABEL = '1E100×';

/** One charged Celestial Hyper-Beam impact. */
export const BEING_PRIMARY_HIT = 10;

export const BEING_MAX_HP_NORMAL = BEING_PRIMARY_HIT * 10;
export const BEING_MAX_HP_INSANE = BEING_PRIMARY_HIT * 100;

export const REALITY_COOLDOWN_SEC = 26;
export const CREATION_COOLDOWN_SEC = 2.4;

/** Hand size is exactly nine Cel heights (Cel is ~1.8 world units tall). */
export const CEL_HEIGHT = 1.8;
export const BEING_HAND_SIZE = CEL_HEIGHT * 9;

export type CreationKind = 'galaxy' | 'planet' | 'blackhole' | 'annihilate';

export const CREATION_ORDER: CreationKind[] = ['galaxy', 'planet', 'blackhole', 'annihilate'];

export type BeingHitSource = 'laser' | 'super_laser' | 'reality' | 'smash' | 'melee';

export function computeBeingMaxHp(difficulty: DifficultyMode): number {
  return difficulty === 'insane' ? BEING_MAX_HP_INSANE : BEING_MAX_HP_NORMAL;
}

/**
 * Damage of one tick / cast against the Being. The numbers are small because
 * the Being's HP is a small multiple of the player's primary hit, which keeps
 * the fight legible on the HUD (percentage) and identical across devices.
 */
export function computeBeingHitDamage(source: BeingHitSource): number {
  switch (source) {
    case 'super_laser':
      return 1.05;
    case 'laser':
      return 0.14;
    case 'reality':
      // Nerfed from 40: Reality is a finisher, not a three-click boss skip.
      return 20;
    case 'smash':
      return 6;
    case 'melee':
      return 4;
  }
}

export function formatRealityResult(destroyed: number): string {
  const count = Math.max(0, Math.floor(destroyed));
  return count > 0
    ? `REALITY ${REALITY_POWER_LABEL} — ${count.toLocaleString()} CELESTIAL BODIES UNMADE`
    : `REALITY ${REALITY_POWER_LABEL} — THE VOID ANSWERS`;
}

export function formatAscendedSpeedLabel(speed: number, ascended: boolean): string {
  if (!ascended) {
    return speed > 1400
      ? `${(speed / 280).toFixed(1)}c HYPER-WARP`
      : `${Math.round(speed * 34)} KM/S`;
  }
  return `> ${((speed / 280) * 1e100).toExponential(2)}c`;
}

export function nextCreationKind(kind: CreationKind): CreationKind {
  const index = CREATION_ORDER.indexOf(kind);
  return CREATION_ORDER[(index + 1) % CREATION_ORDER.length];
}

export function creationKindLabel(kind: CreationKind): string {
  switch (kind) {
    case 'galaxy':
      return 'SPAWN GALAXY';
    case 'planet':
      return 'CREATE PLANET';
    case 'blackhole':
      return 'CREATE BLACK HOLE';
    case 'annihilate':
      return 'DESTROY BLACK HOLES';
  }
}

export function creationKindShortLabel(kind: CreationKind): string {
  switch (kind) {
    case 'galaxy':
      return 'GALAXY';
    case 'planet':
      return 'PLANET';
    case 'blackhole':
      return 'BLACK HOLE';
    case 'annihilate':
      return 'ANNIHILATE';
  }
}

export function creationKindHint(kind: CreationKind): string {
  switch (kind) {
    case 'galaxy':
      return 'Ignite a spiral galaxy of 4,000 suns in front of Cel.';
    case 'planet':
      return 'Condense a brand-new living world from raw starlight.';
    case 'blackhole':
      return 'Collapse a region of space into a hungry singularity.';
    case 'annihilate':
      return 'Unmake the nearest black hole in Cel\'s line of sight.';
  }
}

/**
 * A white hole can only be forged by slamming one of the two hypermassive
 * black holes into another black hole. Returns true when the held body is
 * close enough to the target for the collision to become unstable.
 */
export const WHITE_HOLE_FORGE_IDS = ['phoenix_a', 'ton_618'] as const;

export function canForgeWhiteHole(
  heldId: string,
  targetId: string,
  distance: number,
  combinedRadius: number,
): boolean {
  if (heldId === targetId) return false;
  if (!(WHITE_HOLE_FORGE_IDS as readonly string[]).includes(heldId)) return false;
  if (!Number.isFinite(distance) || distance < 0) return false;
  const threshold = Math.max(1400, combinedRadius * 2.6);
  return distance <= threshold;
}

export function formatWhiteHoleLockedMessage(): string {
  return 'THE EDGE REJECTS YOU — DEFEAT THE SINGULARITY FIRST';
}

export function formatUnworthyEdgeMessage(): string {
  return 'YOU ARE NOT YET WORTHY OF THE BEING OF THE END';
}

export function formatBeingAwakenedMessage(): string {
  return 'THE EDGE OF THE UNIVERSE — THE BEING OF THE END AWAKENS';
}

export function formatWorthyMessage(): string {
  return 'YOU HAVE BECOME WORTHY OF CHALLENGING THE BEING OF THE END';
}

export function formatAscensionMessage(): string {
  return `SINGULARITY ABSORBED — ALL POWERS ASCENDED TO ${ASCENDED_POWER_LABEL}!`;
}

export function formatTotalCreationUnlockMessage(): string {
  return 'TOTAL CREATION UNLOCKED — THE CELESTIAL CEL HOLDS THE UNIVERSE';
}
