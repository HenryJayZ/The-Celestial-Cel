import { HeroAnimState, PedestrianAiState, WeatherType } from './types';

export type MeleeMoveKind =
  | 'combo_1'
  | 'combo_2'
  | 'combo_3'
  | 'combo_4_slam'
  | 'dropkick'
  | 'uppercut'
  | 'launch_kick';

export interface MeleeMoveInput {
  grounded: boolean;
  isFlying: boolean;
  camPitch: number;       // Negative pitch = looking UP at sky
  chargeSec: number;      // Hold duration of punch button
  prevCombo: number;      // 0..4
  comboWindowOpen: boolean;
  hasTargetLock: boolean;
}

export interface MeleeMoveResult {
  kind: MeleeMoveKind;
  animState: HeroAnimState;
  nextCombo: number;
  durationSec: number;
  damage: number;
  forwardImpulse: number;
  upwardImpulse: number;
  bannerText: string;
}

/**
 * Prototype 2-inspired dynamic contextual melee resolver:
 * - Hold Punch (>= 0.24s) -> Homing Launch Kick toward crosshair/locked target
 * - Mid-Air Punch (!grounded) -> Flying Dropkick forward-downward
 * - Grounded Looking Up (camPitch < -0.22) -> Rising Sky Uppercut juggling enemies upward
 * - Grounded Rapid Punch Spam (4-hit chain) -> Right Hook -> Left Cross -> Twin Smash -> Leap Two-Fist Meteor Slam!
 */
export function resolveMeleeMove(input: MeleeMoveInput): MeleeMoveResult {
  const charge = Number.isFinite(input.chargeSec) ? Math.max(0, input.chargeSec) : 0;
  const pitch = Number.isFinite(input.camPitch) ? input.camPitch : 0;

  if (charge >= 0.24) {
    const boost = Math.min(1, (charge - 0.24) / 0.56);
    return {
      kind: 'launch_kick',
      animState: 'melee_launch_kick',
      nextCombo: 0,
      durationSec: 0.48,
      damage: Math.round(78 + boost * 42),
      forwardImpulse: 46 + boost * 16,
      upwardImpulse: input.hasTargetLock ? 6 : 9,
      bannerText: input.hasTargetLock ? 'HOMING LAUNCH KICK!' : 'SONIC LAUNCH KICK!',
    };
  }

  if (!input.grounded && !input.isFlying) {
    return {
      kind: 'dropkick',
      animState: 'melee_dropkick',
      nextCombo: 0,
      durationSec: 0.42,
      damage: 66,
      forwardImpulse: 28,
      upwardImpulse: -9,
      bannerText: 'FLYING DROPKICK!',
    };
  }

  if (input.grounded && pitch < -0.22) {
    return {
      kind: 'uppercut',
      animState: 'melee_uppercut',
      nextCombo: 0,
      durationSec: 0.44,
      damage: 58,
      forwardImpulse: 6,
      upwardImpulse: 18.5,
      bannerText: 'SKY UPPERCUT!',
    };
  }

  const nextCombo = input.comboWindowOpen ? (input.prevCombo % 4) + 1 : 1;
  if (nextCombo === 4) {
    return {
      kind: 'combo_4_slam',
      animState: 'melee_4_slam',
      nextCombo: 4,
      durationSec: 0.62,
      damage: 94,
      forwardImpulse: 10,
      upwardImpulse: 12.5,
      bannerText: 'DOUBLE-FIST METEOR SLAM!',
    };
  }
  if (nextCombo === 3) {
    return {
      kind: 'combo_3',
      animState: 'melee_3',
      nextCombo: 3,
      durationSec: 0.3,
      damage: 48,
      forwardImpulse: 9.5,
      upwardImpulse: 0,
      bannerText: '',
    };
  }
  if (nextCombo === 2) {
    return {
      kind: 'combo_2',
      animState: 'melee_2',
      nextCombo: 2,
      durationSec: 0.25,
      damage: 34,
      forwardImpulse: 7.5,
      upwardImpulse: 0,
      bannerText: '',
    };
  }
  return {
    kind: 'combo_1',
    animState: 'melee_1',
    nextCombo: 1,
    durationSec: 0.25,
    damage: 30,
    forwardImpulse: 7.0,
    upwardImpulse: 0,
    bannerText: '',
  };
}

export interface ChargedJumpResult {
  vy: number;
  forwardBoost: number;
  isSuperJump: boolean;
  shockwaveRadius: number;
  panicRadius: number;
}

/**
 * Prototype 2 style Charged Super-Jump physics:
 * - Short tap (< 0.14s) = agile normal hop
 * - Hold Space (0.14s -> 0.85s) = crouched power charge (usable while running!)
 *   releasing an explosive vertical + forward vault onto skyscraper rooftops.
 */
export function computeChargedJump(
  chargePct: number,
  isSprinting: boolean,
  thrustLevel = 0,
): ChargedJumpResult {
  const c = Math.max(0, Math.min(1, chargePct));
  const mult = 1 + thrustLevel * 0.12;
  if (c < 0.16) {
    return {
      vy: 14.4 * mult,
      forwardBoost: isSprinting ? 7.5 : 3.5,
      isSuperJump: false,
      shockwaveRadius: 0,
      panicRadius: 0,
    };
  }
  // Smooth ease-out curve so partial holds already feel meaty and full charge rockets sky-high
  const eased = Math.pow(c, 0.85);
  return {
    vy: (17.5 + eased * 27.5) * mult,
    forwardBoost: (isSprinting ? 14 : 9) + eased * 13,
    isSuperJump: c >= 0.35,
    shockwaveRadius: c >= 0.35 ? 5.5 + eased * 8.5 : 0,
    panicRadius: c >= 0.35 ? 20 + eased * 22 : 0,
  };
}

export interface FallImpactResult {
  tier: 'none' | 'light' | 'heavy' | 'meteor';
  explosionPower: number;
  craterRadius: number;
  craterDepth: number;
  shockwaveRadius: number;
  knockbackRadius: number;
  buildingDamage: number;
  trauma: number;
}

/**
 * Computes progressive fall-duration and impact-speed landing impact:
 * - Short hops produce zero crater or explosion
 * - Medium drops crack asphalt with a light crater
 * - High drops trigger heavy shockwaves & deeper craters
 * - Orbital terminal-velocity plunges trigger meteoric explosions & massive permanent craters
 */
export function computeFallImpact(fallDurationSec: number, impactSpeed: number): FallImpactResult {
  const dur = Number.isFinite(fallDurationSec) ? Math.max(0, fallDurationSec) : 0;
  const spd = Number.isFinite(impactSpeed) ? Math.max(0, Math.abs(impactSpeed)) : 0;

  if (dur < 0.55 && spd < 19) {
    return {
      tier: 'none',
      explosionPower: 0,
      craterRadius: 0,
      craterDepth: 0,
      shockwaveRadius: 0,
      knockbackRadius: 0,
      buildingDamage: 0,
      trauma: 0,
    };
  }

  // Normalized kinetic energy score blending airtime duration & downward velocity
  const energy = Math.min(4.2, Math.max(0, (spd - 16) / 14) + Math.max(0, (dur - 0.45) * 0.65));

  if (energy < 0.85) {
    return {
      tier: 'light',
      explosionPower: 0.75 + energy * 0.4,
      craterRadius: 1.7 + energy * 1.2,
      craterDepth: 0.16 + energy * 0.1,
      shockwaveRadius: 6 + energy * 4.5,
      knockbackRadius: 8 + energy * 5,
      buildingDamage: Math.round(28 + energy * 24),
      trauma: Math.min(0.45, 0.22 + energy * 0.2),
    };
  }

  if (energy < 2.15) {
    const t = (energy - 0.85) / 1.3;
    return {
      tier: 'heavy',
      explosionPower: 1.25 + t * 0.95,
      craterRadius: 2.9 + t * 2.8,
      craterDepth: 0.26 + t * 0.24,
      shockwaveRadius: 11 + t * 11,
      knockbackRadius: 14 + t * 11,
      buildingDamage: Math.round(70 + t * 110),
      trauma: Math.min(0.82, 0.46 + t * 0.32),
    };
  }

  const m = Math.min(1.5, (energy - 2.15) / 1.4);
  return {
    tier: 'meteor',
    explosionPower: 2.35 + m * 1.4,
    craterRadius: 5.8 + m * 4.4,
    craterDepth: Math.min(0.85, 0.52 + m * 0.28),
    shockwaveRadius: 24 + m * 16,
    knockbackRadius: 26 + m * 16,
    buildingDamage: Math.round(210 + m * 190),
    trauma: Math.min(1.0, 0.85 + m * 0.15),
  };
}

export interface PedAiInput {
  state: PedestrianAiState;
  x: number;
  z: number;
  yaw: number;
  fleeTimer: number;
  knockedDown: number;
  deadTimer?: number;
  notoriety?: number;
  snitchTimer?: number;
  canSnitch?: boolean;
  hasSnitched?: boolean;
  playerX: number;
  playerZ: number;
  playerSpeed: number;
  powerEventActive: boolean;
  powerEventX: number;
  powerEventZ: number;
  powerEventRadius: number;
  dt: number;
}

export interface PedAiOutput {
  state: PedestrianAiState;
  targetYaw: number;
  speedMult: number;
  fleeTimer: number;
  snitchTimer: number;
  snitchCompleted: boolean;
  armsRaised: boolean;
}

/**
 * Notoriety-aware NPC pedestrian AI state machine:
 * - 0 stars: citizens adore Cel and cheer/wave enthusiastically when nearby
 * - 1 star: citizens keep a wary study distance and back off if Cel gets too close
 * - 2+ stars: citizens panic/flee AND witnesses pull out smartphones to snitch to police
 * - dead / knockdown: persistent ground-clamped state
 */
export function stepPedestrianAi(input: PedAiInput): PedAiOutput {
  const deadTimer = input.deadTimer ?? 0;
  const notoriety = input.notoriety ?? 0;
  const canSnitch = input.canSnitch ?? false;
  const hasSnitched = input.hasSnitched ?? false;
  const prevSnitch = input.snitchTimer ?? 0;

  if (deadTimer > 0 || input.state === 'dead') {
    return {
      state: 'dead',
      targetYaw: input.yaw,
      speedMult: 0,
      fleeTimer: 0,
      snitchTimer: 0,
      snitchCompleted: false,
      armsRaised: false,
    };
  }

  if (input.knockedDown > 0) {
    return {
      state: 'knockdown',
      targetYaw: input.yaw,
      speedMult: 0,
      fleeTimer: Math.max(input.fleeTimer, 5.0),
      snitchTimer: 0,
      snitchCompleted: false,
      armsRaised: false,
    };
  }

  let fleeTimer = Math.max(0, input.fleeTimer - input.dt);

  // Check if a superpower or explosion just triggered within awareness radius
  let spookedByPower = false;
  if (input.powerEventActive) {
    const pdx = input.x - input.powerEventX;
    const pdz = input.z - input.powerEventZ;
    if (pdx * pdx + pdz * pdz <= input.powerEventRadius * input.powerEventRadius) {
      fleeTimer = Math.max(fleeTimer, 7.0);
      spookedByPower = true;
    }
  }

  const dxPlayer = input.x - input.playerX;
  const dzPlayer = input.z - input.playerZ;
  const distPlayerSq = dxPlayer * dxPlayer + dzPlayer * dzPlayer;
  const towardYaw = Math.atan2(-dxPlayer, -dzPlayer);
  const awayYaw = Math.atan2(dxPlayer, dzPlayer);

  // Superhuman sprint right next to an NPC spooks them
  if (input.playerSpeed > 15 && distPlayerSq < 14 * 14) {
    fleeTimer = Math.max(fleeTimer, 4.5);
  }

  // Notoriety 2+: civilians recognize wanted supervillain! Witnesses either snitch on phone or flee
  if (notoriety >= 2 && (distPlayerSq < 28 * 28 || spookedByPower)) {
    if (canSnitch && !hasSnitched && distPlayerSq > 8 * 8 && distPlayerSq < 34 * 34) {
      const nextSnitch = prevSnitch + input.dt;
      if (nextSnitch >= 3.2) {
        return {
          state: 'panic_flee',
          targetYaw: awayYaw,
          speedMult: 2.7,
          fleeTimer: 8.5,
          snitchTimer: 0,
          snitchCompleted: true,
          armsRaised: true,
        };
      }
      return {
        state: 'snitch_call',
        targetYaw: towardYaw,
        speedMult: 0,
        fleeTimer: Math.max(fleeTimer, 4.0),
        snitchTimer: nextSnitch,
        snitchCompleted: false,
        armsRaised: false,
      };
    }
    fleeTimer = Math.max(fleeTimer, 5.5);
  }

  // Continue an in-progress witness call if already dialing at 2+ stars
  if (input.state === 'snitch_call' && notoriety >= 2 && !hasSnitched && distPlayerSq > 6.5 * 6.5) {
    const nextSnitch = prevSnitch + input.dt;
    if (nextSnitch >= 3.2) {
      return {
        state: 'panic_flee',
        targetYaw: awayYaw,
        speedMult: 2.7,
        fleeTimer: 8.5,
        snitchTimer: 0,
        snitchCompleted: true,
        armsRaised: true,
      };
    }
    return {
      state: 'snitch_call',
      targetYaw: towardYaw,
      speedMult: 0,
      fleeTimer: Math.max(fleeTimer, 3.0),
      snitchTimer: nextSnitch,
      snitchCompleted: false,
      armsRaised: false,
    };
  }

  if (fleeTimer > 0) {
    return {
      state: 'panic_flee',
      targetYaw: awayYaw,
      speedMult: 2.65,
      fleeTimer,
      snitchTimer: 0,
      snitchCompleted: false,
      armsRaised: true,
    };
  }

  // 1 Star: Wary citizens study Cel from a cautious distance and step back if too close
  if (notoriety === 1 && distPlayerSq < 22 * 22) {
    if (distPlayerSq < 7.5 * 7.5) {
      return {
        state: 'watch',
        targetYaw: awayYaw,
        speedMult: 0.72,
        fleeTimer: 0,
        snitchTimer: 0,
        snitchCompleted: false,
        armsRaised: false,
      };
    }
    return {
      state: 'watch',
      targetYaw: towardYaw,
      speedMult: 0,
      fleeTimer: 0,
      snitchTimer: 0,
      snitchCompleted: false,
      armsRaised: false,
    };
  }

  // 0 Stars: Citizens adore Cel and cheer/wave enthusiastically when she passes by calmly
  if (notoriety === 0 && distPlayerSq < 13 * 13 && input.playerSpeed < 12) {
    return {
      state: 'cheer',
      targetYaw: towardYaw,
      speedMult: 0,
      fleeTimer: 0,
      snitchTimer: 0,
      snitchCompleted: false,
      armsRaised: true,
    };
  }

  return {
    state: 'stroll',
    targetYaw: input.yaw,
    speedMult: 1.0,
    fleeTimer: 0,
    snitchTimer: 0,
    snitchCompleted: false,
    armsRaised: false,
  };
}

export interface WeatherState {
  current: WeatherType;
  autoCycle: boolean;
  cycleTimer: number;
  rainIntensity: number;    // 0..1
  fogIntensity: number;     // 0..1
  stormIntensity: number;   // 0..1
  windStrength: number;     // 0..1
  lightningCooldown: number;
  lightningFlash: number;   // 0..1 instantaneous sky flash
  pendingThunderTimer: number; // >0 counts down to thunder clap
  thunderTriggered: boolean;
}

const WEATHER_ORDER: WeatherType[] = ['clear', 'fog', 'rain', 'storm'];

export function createWeatherState(initial: WeatherType = 'clear'): WeatherState {
  return {
    current: initial,
    autoCycle: true,
    cycleTimer: 36,
    rainIntensity: initial === 'rain' ? 0.78 : initial === 'storm' ? 1.0 : 0,
    fogIntensity: initial === 'fog' ? 1.0 : initial === 'storm' ? 0.58 : initial === 'rain' ? 0.32 : 0,
    stormIntensity: initial === 'storm' ? 1.0 : 0,
    windStrength: initial === 'storm' ? 1.0 : initial === 'rain' ? 0.45 : initial === 'fog' ? 0.2 : 0.08,
    lightningCooldown: 4.5,
    lightningFlash: 0,
    pendingThunderTimer: 0,
    thunderTriggered: false,
  };
}

export function stepWeatherState(ws: WeatherState, dt: number, rand = Math.random): WeatherState {
  ws.thunderTriggered = false;

  if (ws.autoCycle) {
    ws.cycleTimer -= dt;
    if (ws.cycleTimer <= 0) {
      const idx = WEATHER_ORDER.indexOf(ws.current);
      ws.current = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
      ws.cycleTimer = 42;
    }
  }

  const targetRain = ws.current === 'storm' ? 1.0 : ws.current === 'rain' ? 0.78 : 0;
  const targetFog = ws.current === 'fog' ? 1.0 : ws.current === 'storm' ? 0.62 : ws.current === 'rain' ? 0.32 : 0;
  const targetStorm = ws.current === 'storm' ? 1.0 : 0;
  const targetWind = ws.current === 'storm' ? 1.0 : ws.current === 'rain' ? 0.48 : ws.current === 'fog' ? 0.22 : 0.1;

  const rate = Math.min(1, dt * 1.4);
  ws.rainIntensity += (targetRain - ws.rainIntensity) * rate;
  ws.fogIntensity += (targetFog - ws.fogIntensity) * rate;
  ws.stormIntensity += (targetStorm - ws.stormIntensity) * rate;
  ws.windStrength += (targetWind - ws.windStrength) * rate;

  if (ws.lightningFlash > 0) {
    ws.lightningFlash = Math.max(0, ws.lightningFlash - dt * 3.8);
  }

  if (ws.pendingThunderTimer > 0) {
    ws.pendingThunderTimer -= dt;
    if (ws.pendingThunderTimer <= 0) {
      ws.pendingThunderTimer = 0;
      ws.thunderTriggered = true;
    }
  }

  if (ws.current === 'storm') {
    ws.lightningCooldown -= dt;
    if (ws.lightningCooldown <= 0) {
      ws.lightningFlash = 1.0;
      ws.pendingThunderTimer = 0.28 + rand() * 0.55;
      ws.lightningCooldown = 4.5 + rand() * 5.5;
    }
  }

  return ws;
}
