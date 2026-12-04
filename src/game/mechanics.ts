import { PedestrianAiState, WeatherType } from './types';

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

export interface PedAiInput {
  state: PedestrianAiState;
  x: number;
  z: number;
  yaw: number;
  fleeTimer: number;
  knockedDown: number;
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
  armsRaised: boolean;
}

/**
 * Simple, responsive NPC pedestrian AI state machine:
 * - stroll: calm sidewalk walking
 * - watch: curious stop-and-look when Cel walks by calmly
 * - panic_flee: arms up, sprinting directly away from Cel / power shockwave
 * - knockdown: ground-clamped tumble before jumping up to flee
 */
export function stepPedestrianAi(input: PedAiInput): PedAiOutput {
  if (input.knockedDown > 0) {
    return {
      state: 'knockdown',
      targetYaw: input.yaw,
      speedMult: 0,
      fleeTimer: Math.max(input.fleeTimer, 5.0),
      armsRaised: false,
    };
  }

  let fleeTimer = Math.max(0, input.fleeTimer - input.dt);

  // Check if a superpower or explosion just triggered within awareness radius
  if (input.powerEventActive) {
    const pdx = input.x - input.powerEventX;
    const pdz = input.z - input.powerEventZ;
    if (pdx * pdx + pdz * pdz <= input.powerEventRadius * input.powerEventRadius) {
      fleeTimer = Math.max(fleeTimer, 6.5);
    }
  }

  const dxPlayer = input.x - input.playerX;
  const dzPlayer = input.z - input.playerZ;
  const distPlayerSq = dxPlayer * dxPlayer + dzPlayer * dzPlayer;

  // Superhuman sprint right next to an NPC also spooks them
  if (input.playerSpeed > 15 && distPlayerSq < 14 * 14) {
    fleeTimer = Math.max(fleeTimer, 4.5);
  }

  if (fleeTimer > 0) {
    const awayYaw = Math.atan2(dxPlayer, dzPlayer);
    return {
      state: 'panic_flee',
      targetYaw: awayYaw,
      speedMult: 2.65,
      fleeTimer,
      armsRaised: true,
    };
  }

  // Calm player proximity: NPC pauses curiously and watches Cel
  if (distPlayerSq < 9.5 * 9.5 && input.playerSpeed < 10) {
    const towardYaw = Math.atan2(-dxPlayer, -dzPlayer);
    return {
      state: 'watch',
      targetYaw: towardYaw,
      speedMult: 0,
      fleeTimer: 0,
      armsRaised: false,
    };
  }

  return {
    state: 'stroll',
    targetYaw: input.yaw,
    speedMult: 1.0,
    fleeTimer: 0,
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
