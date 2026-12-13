export type HardwareRamTier = '4gb' | '8gb' | '16gb+';

export interface HardwareDetectionInput {
  cores?: number;
  deviceMemoryGb?: number;
  maxTextureSize?: number;
  rendererName?: string;
  isSoftwareGl?: boolean;
}

export interface HardwareProfile {
  cores: number;
  deviceMemoryGb: number;
  maxTextureSize: number;
  rendererName: string;
  isSoftwareGl: boolean;
  ramTier: HardwareRamTier;
  workerThreads: number;
  lodDistanceScale: number;
  cacheBudgetRatio: number;
  maxDynamicParticlesScale: number;
  initialShadowCadence: 1 | 2 | 3;
  summaryLabel: string;
}

export interface AdaptivePerfState {
  resFactor: number;
  lodScale: number;
  shadowInterval: 1 | 2 | 3;
  emaFrameMs: number;
  slowStreak: number;
  fastStreak: number;
  cooldownFrames: number;
}

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

export function detectHardwareProfile(input: HardwareDetectionInput = {}): HardwareProfile {
  const isSoftwareGl = Boolean(input.isSoftwareGl);
  const rawCores = clampFinite(input.cores, 1, 64, 4);
  const cores = Math.max(1, Math.round(rawCores));

  // navigator.deviceMemory is capped at 8GB by browser privacy specs, so >=8 + high core count unlocks full high-RAM budgets.
  const inferredDefaultMem = cores >= 8 ? 8 : cores <= 2 ? 4 : 6;
  const deviceMemoryGb = clampFinite(input.deviceMemoryGb, 1, 128, inferredDefaultMem);
  const maxTextureSize = Math.round(clampFinite(input.maxTextureSize, 512, 32768, 4096));
  const rendererName = typeof input.rendererName === 'string' && input.rendererName.trim().length > 0
    ? input.rendererName.trim().slice(0, 64)
    : isSoftwareGl
      ? 'Software Rasterizer'
      : 'Hardware WebGL GPU';

  let ramTier: HardwareRamTier = '8gb';
  if (deviceMemoryGb <= 4.5 || maxTextureSize <= 2048 || isSoftwareGl) {
    ramTier = '4gb';
  } else if (deviceMemoryGb >= 12 || (deviceMemoryGb >= 8 && cores >= 10 && maxTextureSize >= 8192)) {
    ramTier = '16gb+';
  }

  // Reserve 1 thread on multi-core CPUs when foreground rendering shares UI/audio, scale cleanly up to 16 workers
  const workerThreads = isSoftwareGl
    ? 1
    : cores <= 2
      ? cores
      : Math.min(16, Math.max(2, cores - 1));

  const lodDistanceScale = isSoftwareGl
    ? 0.62
    : ramTier === '4gb'
      ? 0.78
      : ramTier === '16gb+'
        ? 1.12
        : 0.96;

  const cacheBudgetRatio = isSoftwareGl
    ? 0.5
    : ramTier === '4gb'
      ? 0.65
      : ramTier === '16gb+'
        ? 1.25
        : 0.95;

  const maxDynamicParticlesScale = isSoftwareGl
    ? 0.45
    : ramTier === '4gb'
      ? 0.7
      : ramTier === '16gb+'
        ? 1.35
        : 1.0;

  const initialShadowCadence: 1 | 2 | 3 = isSoftwareGl
    ? 3
    : ramTier === '4gb'
      ? 3
      : ramTier === '16gb+'
        ? 1
        : 2;

  const tierText = ramTier === '4gb' ? '4GB ECO' : ramTier === '16gb+' ? '16GB+ MAX' : '8GB+ BALANCED';
  const summaryLabel = `${cores} CORES · ${tierText} · ${isSoftwareGl ? 'SW-GL' : 'GPU ADAPTIVE-LOD'}`;

  return {
    cores,
    deviceMemoryGb,
    maxTextureSize,
    rendererName,
    isSoftwareGl,
    ramTier,
    workerThreads,
    lodDistanceScale,
    cacheBudgetRatio,
    maxDynamicParticlesScale,
    initialShadowCadence,
    summaryLabel,
  };
}

export function createAdaptivePerfState(profile?: HardwareProfile): AdaptivePerfState {
  const ramTier = profile?.ramTier ?? '8gb';
  return {
    resFactor: ramTier === '4gb' ? 0.88 : 1.0,
    lodScale: ramTier === '4gb' ? 0.85 : 1.0,
    shadowInterval: profile?.initialShadowCadence ?? 1,
    emaFrameMs: 16.67,
    slowStreak: 0,
    fastStreak: 0,
    cooldownFrames: 0,
  };
}

/**
 * Hysteresis controller for variable-resolution & LOD-budget frame locking:
 * - Zero heap allocations per frame.
 * - Ignores background tab/hitch spikes >= 120ms so alt-tab doesn't trigger false downscaling.
 * - Only emits `changed = true` when quantized resolution, LOD, or shadow cadence actually shifts.
 */
export function stepAdaptivePerfController(
  state: AdaptivePerfState,
  frameMs: number,
  enabled: boolean,
): boolean {
  if (!enabled) {
    const changed =
      Math.abs(state.resFactor - 1.0) > 0.005 ||
      Math.abs(state.lodScale - 1.0) > 0.005 ||
      state.shadowInterval !== 1;
    state.resFactor = 1.0;
    state.lodScale = 1.0;
    state.shadowInterval = 1;
    state.slowStreak = 0;
    state.fastStreak = 0;
    state.cooldownFrames = 0;
    return changed;
  }

  if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs >= 120) {
    return false;
  }

  const clampedMs = Math.max(2, Math.min(100, frameMs));
  state.emaFrameMs = state.emaFrameMs * 0.88 + clampedMs * 0.12;

  if (state.cooldownFrames > 0) {
    state.cooldownFrames -= 1;
    return false;
  }

  const prevRes = state.resFactor;
  const prevLod = state.lodScale;
  const prevShadow = state.shadowInterval;

  // Target >= 52 FPS (<= 19.2ms). Trigger downscale after sustained slow frames.
  if (state.emaFrameMs > 20.5) {
    state.slowStreak += 1;
    state.fastStreak = 0;
    if (state.slowStreak >= 18) {
      state.slowStreak = 0;
      state.cooldownFrames = 28;
      if (state.shadowInterval < 3) {
        state.shadowInterval = (state.shadowInterval + 1) as 1 | 2 | 3;
      }
      state.resFactor = Math.max(0.7, Math.round((state.resFactor - 0.07) * 100) / 100);
      state.lodScale = Math.max(0.68, Math.round((state.lodScale - 0.08) * 100) / 100);
    }
  } else if (state.emaFrameMs < 14.8) {
    state.fastStreak += 1;
    state.slowStreak = 0;
    if (state.fastStreak >= 42) {
      state.fastStreak = 0;
      state.cooldownFrames = 36;
      state.resFactor = Math.min(1.0, Math.round((state.resFactor + 0.05) * 100) / 100);
      state.lodScale = Math.min(1.0, Math.round((state.lodScale + 0.06) * 100) / 100);
      if (state.resFactor >= 0.96 && state.shadowInterval > 1) {
        state.shadowInterval = (state.shadowInterval - 1) as 1 | 2 | 3;
      }
    }
  } else {
    state.slowStreak = Math.max(0, state.slowStreak - 1);
    state.fastStreak = Math.max(0, state.fastStreak - 1);
  }

  return (
    Math.abs(state.resFactor - prevRes) >= 0.01 ||
    Math.abs(state.lodScale - prevLod) >= 0.01 ||
    state.shadowInterval !== prevShadow
  );
}

export interface FrustumPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

export interface SodiumEntityLod {
  visible: boolean;
  animate: boolean;
  detailSkipModulo: 1 | 2 | 4;
}

/**
 * Pure plane-vs-sphere frustum check matching Three.js Plane (nx*x + ny*y + nz*z + d >= -r).
 */
export function isSphereInFrustumPlanes(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  planes: readonly FrustumPlane[],
): boolean {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return false;
  const r = Number.isFinite(radius) ? Math.max(0, radius) : 0;
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    if (p.nx * cx + p.ny * cy + p.nz * cz + p.d < -r) {
      return false;
    }
  }
  return true;
}

/**
 * Sodium-inspired culling & simulation throttling:
 * - Hides objects beyond maxRenderDist or outside the camera frustum.
 * - Skips skeletal/wheel/rotor animations when off-screen or far away while keeping critical entities alive.
 */
export function evaluateSodiumEntityLod(params: {
  distSq: number;
  inFrustum: boolean;
  maxRenderDist: number;
  maxAnimDist: number;
  isImportant?: boolean;
}): SodiumEntityLod {
  const { distSq, inFrustum, maxRenderDist, maxAnimDist, isImportant = false } = params;
  const safeDistSq = Number.isFinite(distSq) ? Math.max(0, distSq) : 1e12;
  const safeRender = Number.isFinite(maxRenderDist) ? Math.max(40, maxRenderDist) : 400;
  const safeAnim = Number.isFinite(maxAnimDist) ? Math.max(20, maxAnimDist) : 140;

  if (!isImportant && (!inFrustum || safeDistSq > safeRender * safeRender)) {
    return { visible: false, animate: false, detailSkipModulo: 4 };
  }

  const animate = isImportant
    ? safeDistSq <= (safeAnim * 2.5) * (safeAnim * 2.5)
    : inFrustum && safeDistSq <= safeAnim * safeAnim;

  let detailSkipModulo: 1 | 2 | 4 = 1;
  if (safeDistSq > 210 * 210) {
    detailSkipModulo = 4;
  } else if (safeDistSq > 85 * 85) {
    detailSkipModulo = 2;
  }

  return {
    visible: inFrustum || isImportant,
    animate,
    detailSkipModulo,
  };
}

