import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GraphicsSettings, PlanetaryOpticsSpec, QualityPreset } from '../game/types';
import { detectHardwareProfile, HardwareProfile } from '../game/performanceMath';
import { computeSpaceRenderDistance, getGraphicsPresetDefaults } from '../game/worldMath';

export interface BlackHoleLensScreenHole {
  u: number;
  v: number;
  radiusUv: number;
  strength: number;
}

export interface RendererContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer | null;
  gtaoPass: GTAOPass | null;
  bloomPass: UnrealBloomPass | null;
  photoControls: OrbitControls;
  isSoftwareGl: boolean;
  hardwareProfile: HardwareProfile;
  setQuality: (preset: QualityPreset) => void;
  applyGraphicsSettings: (settings: GraphicsSettings, inSpace?: boolean) => void;
  applyAdaptiveTuning: (resFactor: number, shadowCadence: number) => void;
  setBlackHoleLensing: (holes: BlackHoleLensScreenHole[]) => void;
  setCosmicOptics: (optics: PlanetaryOpticsSpec | null, elapsed?: number) => void;
  /** 0..1 ragged reality tear rendered as a real hole in the frame. */
  setUniverseTear: (amount: number) => void;
  setStarBloomBoost: (bloomBoost: number, exposureBoost: number) => void;
  resize: (w: number, h: number) => void;
  renderFrame: () => void;
  /** Renders one fresh frame and returns a PNG data URL of the WebGL canvas (no DOM HUD). */
  captureFrame: () => string | null;
  prewarmShaders: () => Promise<void>;
  afterDraw: (fn: () => void) => void;
  cancelPendingFrame: () => void;
  dispose: () => void;
}

const CosmicOpticsShader = {
  uniforms: {
    tDiffuse: { value: null },
    uHoleCount: { value: 0 },
    uHoleData0: { value: new THREE.Vector4(0.5, 0.5, 0.05, 0.0) },
    uHoleData1: { value: new THREE.Vector4(0.5, 0.5, 0.05, 0.0) },
    uHoleData2: { value: new THREE.Vector4(0.5, 0.5, 0.05, 0.0) },
    uHoleData3: { value: new THREE.Vector4(0.5, 0.5, 0.05, 0.0) },
    uAspect: { value: 1.77 },
    uFisheye: { value: 0.0 },
    uHazeColor: { value: new THREE.Color(0x000000) },
    uHazeDensity: { value: 0.0 },
    uHeatShimmer: { value: 0.0 },
    uChromatic: { value: 0.0 },
    uPulsarStrobe: { value: 0.0 },
    uTime: { value: 0.0 },
    uTear: { value: 0.0 },
    uTearTime: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform int uHoleCount;
    uniform vec4 uHoleData0;
    uniform vec4 uHoleData1;
    uniform vec4 uHoleData2;
    uniform vec4 uHoleData3;
    uniform float uAspect;
    uniform float uFisheye;
    uniform vec3 uHazeColor;
    uniform float uHazeDensity;
    uniform float uHeatShimmer;
    uniform float uChromatic;
    uniform float uPulsarStrobe;
    uniform float uTime;
    uniform float uTear;
    uniform float uTearTime;
    varying vec2 vUv;

    vec2 applyHoleWarp(vec2 uv, vec4 hole, inout float haloGlow) {
      if (hole.w <= 0.001) return uv;
      vec2 delta = uv - hole.xy;
      delta.x *= uAspect;
      float r = length(delta);
      float einsteinR = max(0.008, hole.z);
      float influenceR = einsteinR * 5.4;
      if (r < influenceR && r > 0.0005) {
        vec2 dir = delta / r;
        float t = clamp(1.0 - r / influenceR, 0.0, 1.0);
        float bend = hole.w * einsteinR * einsteinR / max(r * r, einsteinR * einsteinR * 0.55) * t * t;
        bend = min(bend, 0.24);
        vec2 tang = vec2(-dir.y, dir.x);
        vec2 offset = -dir * bend * 0.85 + tang * (bend * 0.18);
        offset.x /= uAspect;
        float ringDist = abs(r - einsteinR * 1.18) / max(0.006, einsteinR * 0.24);
        haloGlow += exp(-ringDist * ringDist) * hole.w * 0.38;
        return uv + offset;
      }
      return uv;
    }

    void main() {
      vec2 warped = vUv;
      float haloGlow = 0.0;
      if (uHoleCount > 0) warped = applyHoleWarp(warped, uHoleData0, haloGlow);
      if (uHoleCount > 1) warped = applyHoleWarp(warped, uHoleData1, haloGlow);
      if (uHoleCount > 2) warped = applyHoleWarp(warped, uHoleData2, haloGlow);
      if (uHoleCount > 3) warped = applyHoleWarp(warped, uHoleData3, haloGlow);

      // Thick planetary super-refraction fisheye horizon curve (Venus CO2 / Titan N2-CH4)
      if (uFisheye > 0.002) {
        vec2 c = warped - 0.5;
        float r2 = dot(c, c);
        warped = 0.5 + c * (1.0 - uFisheye * (0.45 - r2));
        warped.y += uFisheye * 0.045 * (0.5 - abs(c.x));
      }

      // Volcanic/barotropic thermal heat mirage ripple.
      // Two stacked convection scales: a fast micro shimmer plus a slow macro
      // boil. The response is gamma-shaped (pow 1.7) so mid/far star distance
      // stays almost glass-clear while the photosphere halo ramps up into a
      // clearly readable heat haze. The radial mask keeps screen edges calm.
      if (uHeatShimmer > 0.002) {
        float heatAmp = min(0.018, pow(clamp(uHeatShimmer, 0.0, 1.0), 1.7) * 0.075);
        float heatEdge = 1.0 - smoothstep(0.24, 0.82, length(warped - 0.5));
        float microX = sin(warped.y * 42.0 + uTime * 5.2) * cos(warped.x * 16.0 - uTime * 2.4);
        float microY = cos(warped.x * 36.0 - uTime * 4.4);
        float macroX = sin(warped.y * 9.5 - uTime * 1.75) * cos(warped.x * 7.5 + uTime * 1.15);
        float macroY = cos(warped.x * 8.5 + uTime * 1.5) * sin(warped.y * 6.5 - uTime * 1.2);
        vec2 heatOffset = vec2(microX + macroX * 0.55, microY * 0.62 + macroY * 0.5);
        warped += heatOffset * heatAmp * (0.35 + heatEdge * 0.65);
      }

      warped = clamp(warped, vec2(0.002), vec2(0.998));
      vec4 col = texture2D(tDiffuse, warped);

      // Chromatic limb dispersion in storm/ice atmospheres or pulsar magnetospheres
      if (uChromatic > 0.003) {
        vec2 radDir = (warped - 0.5) * uChromatic * 0.012;
        float rChan = texture2D(tDiffuse, clamp(warped + radDir, vec2(0.001), vec2(0.999))).r;
        float bChan = texture2D(tDiffuse, clamp(warped - radDir, vec2(0.001), vec2(0.999))).b;
        col.r = mix(col.r, rChan, 0.72);
        col.b = mix(col.b, bChan, 0.72);
      }

      // Scattered sulfuric/hydrocarbon/iron-oxide atmospheric veil
      if (uHazeDensity > 0.003) {
        float horizWeight = 1.0 - smoothstep(0.12, 0.92, abs(vUv.y - 0.36));
        float veil = clamp(uHazeDensity * (0.55 + horizWeight * 0.65), 0.0, 0.62);
        col.rgb = mix(col.rgb, uHazeColor, veil);
      }

      // Millisecond pulsar UV lighthouse pulse
      if (uPulsarStrobe > 0.01) {
        col.rgb += vec3(0.45, 0.82, 1.0) * (uPulsarStrobe * 0.32);
      }

      // Reality tear: a ragged seam in the frame itself. The render is
      // displaced around the seam and the hole is pure white, so this reads
      // as torn fabric instead of a white rectangle pasted over the screen.
      if (uTear > 0.002) {
        float jag = sin(vUv.y * 19.0 + uTearTime * 1.3) * 0.012
                  + sin(vUv.y * 43.0 - uTearTime * 2.1) * 0.006
                  + sin(vUv.y * 7.0 + uTearTime * 0.6) * 0.018;
        float seamCenter = 0.5 + jag;
        float seam = abs(vUv.x - seamCenter);
        float tearW = uTear * 0.062;
        float peel = 1.0 - smoothstep(tearW, tearW * 4.2, seam);
        vec2 peelUv = clamp(
          vUv + vec2((vUv.x < seamCenter ? -1.0 : 1.0) * peel * 0.030, 0.0),
          vec2(0.001),
          vec2(0.999)
        );
        vec4 peeled = texture2D(tDiffuse, peelUv);
        col.rgb = mix(col.rgb, peeled.rgb, peel * 0.9);
        if (seam < tearW) {
          float core = smoothstep(tearW, tearW * 0.3, seam);
          col.rgb = mix(vec3(1.0, 0.982, 0.935), vec3(1.0), core);
        } else if (seam < tearW * 4.2) {
          float glow = 1.0 - smoothstep(tearW, tearW * 4.2, seam);
          float sparks = pow(max(0.0, sin(vUv.y * 92.0 + uTearTime * 6.0)), 18.0);
          col.rgb += vec3(1.0, 0.62, 0.22) * glow * (0.38 + sparks * 1.4) * uTear;
        }
      }

      col.rgb += vec3(1.0, 0.52, 0.22) * haloGlow;
      gl_FragColor = col;
    }
  `,
};

export function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const r = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|Software|Mesa OffScreen/i.test(r)) {
        return true;
      }
    }
    const base = String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|Software/i.test(base);
  } catch {
    return false;
  }
}

export function createRendererContext(
  container: HTMLElement,
  initialQuality: QualityPreset = 'high',
): RendererContext {
  const width = Math.max(1, container.clientWidth || window.innerWidth);
  const height = Math.max(1, container.clientHeight || window.innerHeight);
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isMobileLike = isCoarsePointer || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  const renderer = new THREE.WebGLRenderer({
    // MSAA is especially expensive on tiled mobile GPUs (extra render-target
    // bandwidth + resolve pass). Dynamic resolution gives a much better FPS /
    // clarity trade-off there; desktop keeps the cleaner MSAA image.
    antialias: !isMobileLike,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  const isSoftwareGl = detectSoftwareWebGL(renderer);
  const glCtx = renderer.getContext();
  let gpuRendererName = '';
  try {
    const dbg = glCtx.getExtension('WEBGL_debug_renderer_info');
    gpuRendererName = dbg
      ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(glCtx.getParameter(glCtx.RENDERER) || '');
  } catch {
    gpuRendererName = '';
  }
  const maxTexSize = (() => {
    try {
      return Number(glCtx.getParameter(glCtx.MAX_TEXTURE_SIZE)) || 4096;
    } catch {
      return 4096;
    }
  })();
  const navAny = (typeof navigator !== 'undefined' ? navigator : undefined) as
    | (Navigator & { deviceMemory?: number })
    | undefined;
  const hardwareProfile = detectHardwareProfile({
    cores: navAny?.hardwareConcurrency,
    deviceMemoryGb: navAny?.deviceMemory,
    maxTextureSize: maxTexSize,
    rendererName: gpuRendererName,
    isSoftwareGl,
  });

  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, isMobileLike ? 1 : 1.35));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // RenderPass, GTAO and shadow passes can invoke renderer.render several times
  // per frame. Update dynamic matrices exactly once in renderFrame instead of
  // letting every pass recursively update the whole scene graph again.
  scene.matrixWorldAutoUpdate = false;
  scene.matrixAutoUpdate = false; // identity root: do not force-update every child each frame
  scene.matrixWorldNeedsUpdate = false;

  // Balanced studio PMREM environment map (crisp glass & metal reflections without washing out diffuse concrete)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.045);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.58;
  roomEnv.dispose();
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(68, width / height, 0.25, 2400);
  camera.position.set(0, 7, 94);

  // High-FPS True Selective HDR Bloom + Gravitational Lensing Pipeline
  let composer: EffectComposer | null = null;
  let composerRT: THREE.WebGLRenderTarget | null = null;
  let gtaoPass: GTAOPass | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let lensingPass: ShaderPass | null = null;
  let useComposer = false;
  let blackHolesActive = false;
  let cosmicOpticsActive = false;
  let tearActive = false;
  let tearAmount = 0;
  let tearTime = 0;
  let starBloomBoost = 0;

  const ensureGtaoPass = (): GTAOPass | null => {
    if (isSoftwareGl || !composer) return null;
    if (gtaoPass) return gtaoPass;
    try {
      const halfW = Math.max(1, Math.floor(curW * Math.max(0.5, lastAppliedDpr) * 0.5));
      const halfH = Math.max(1, Math.floor(curH * Math.max(0.5, lastAppliedDpr) * 0.5));
      gtaoPass = new GTAOPass(scene, camera, halfW, halfH);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.65;
      gtaoPass.updateGtaoMaterial({
        radius: 0.75,
        distanceExponent: 1.6,
        thickness: 1.2,
        scale: 1.1,
        samples: 8,
        distanceFallOff: 0.85,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 3,
        rings: 2,
        samples: 8,
      });
      gtaoPass.enabled = false;
      const activeComposer = composer;
      const pass = gtaoPass;
      activeComposer.insertPass(pass, 1);

      // FREE AO WIN: reuse the main RenderPass depth instead of rendering the
      // entire city a second time for GTAO normals/depth. Both composer buffers
      // get depth textures because EffectComposer swaps them between passes.
      const attachDepth = (target: THREE.WebGLRenderTarget, w: number, h: number) => {
        if (!target.depthTexture) {
          const depth = new THREE.DepthTexture(w, h);
          depth.format = THREE.DepthStencilFormat;
          depth.type = THREE.UnsignedInt248Type;
          target.depthTexture = depth;
        } else {
          target.depthTexture.image.width = w;
          target.depthTexture.image.height = h;
          target.depthTexture.needsUpdate = true;
        }
      };
      const fullW = Math.max(1, Math.floor(curW * Math.max(0.5, lastAppliedDpr)));
      const fullH = Math.max(1, Math.floor(curH * Math.max(0.5, lastAppliedDpr)));
      attachDepth(activeComposer.renderTarget1, fullW, fullH);
      attachDepth(activeComposer.renderTarget2, fullW, fullH);
      pass.setGBuffer(activeComposer.renderTarget2.depthTexture!); // normals reconstructed from depth
      const renderGtao = pass.render.bind(pass);
      pass.render = (rendererArg, writeBuffer, readBuffer, deltaTime, maskActive) => {
        const depth = readBuffer.depthTexture ?? activeComposer.renderTarget2.depthTexture!;
        // setGBuffer() already configured NORMAL_VECTOR_TYPE=0. Updating only
        // the texture uniforms avoids needless shader recompilation per frame.
        pass.depthTexture = depth;
        pass.gtaoMaterial.uniforms.tDepth.value = depth;
        pass.pdMaterial.uniforms.tDepth.value = depth;
        pass.depthRenderMaterial.uniforms.tDepth.value = depth;
        renderGtao(rendererArg, writeBuffer, readBuffer, deltaTime, maskActive);
      };
      return gtaoPass;
    } catch {
      gtaoPass = null;
      return null;
    }
  };

  if (!isSoftwareGl) {
    composerRT = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    composer = new EffectComposer(renderer, composerRT);
    composer.addPass(new RenderPass(scene, camera));

    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
      0.24,
      0.26,
      1.34,
    );
    composer.addPass(bloomPass);

    lensingPass = new ShaderPass(CosmicOpticsShader);
    lensingPass.enabled = false;
    composer.addPass(lensingPass);

    composer.addPass(new OutputPass());
    useComposer = true;
  }

  let curW = width;
  let curH = height;
  let curInSpace = false;
  let adaptiveResFactor = hardwareProfile.ramTier === '4gb' ? 0.88 : 1.0;
  let adaptiveShadowCadence = hardwareProfile.initialShadowCadence;
  let shadowFrameCounter = 0;
  let lastAppliedDpr = 1;
  let activeSettings: GraphicsSettings = getGraphicsPresetDefaults(
    initialQuality === 'custom' ? 'high' : initialQuality,
  );
  // A 3x phone screen must never become a 3x WebGL render target. At the
  // balanced preset this renders at 0.75x CSS pixels instead of the old 1.0x.
  const maxDprCap = isSoftwareGl ? 1 : isMobileLike ? 1 : 1.5;

  const applyRenderDimensions = () => {
    const dpr = window.devicePixelRatio || 1;
    const baseDpr = isSoftwareGl ? 1 : Math.min(dpr, maxDprCap);
    const scaleFactor = activeSettings.adaptivePerformance ? adaptiveResFactor : 1.0;
    const rawPixelRatio = baseDpr * activeSettings.resolutionScale * scaleFactor;
    const effectivePixelRatio = Math.round(Math.max(0.45, Math.min(2.0, rawPixelRatio)) * 100) / 100;
    lastAppliedDpr = effectivePixelRatio;
    renderer.setPixelRatio(effectivePixelRatio);
    renderer.setSize(curW, curH, false);
    if (composer) {
      composer.setPixelRatio(effectivePixelRatio);
      composer.setSize(curW, curH);
      const fullW = Math.max(1, Math.floor(curW * effectivePixelRatio));
      const fullH = Math.max(1, Math.floor(curH * effectivePixelRatio));
      for (const target of [composer.renderTarget1, composer.renderTarget2]) {
        if (target.depthTexture) {
          target.depthTexture.image.width = fullW;
          target.depthTexture.image.height = fullH;
          target.depthTexture.needsUpdate = true;
        }
      }
    }
    const halfW = Math.max(1, Math.floor(curW * effectivePixelRatio * 0.5));
    const halfH = Math.max(1, Math.floor(curH * effectivePixelRatio * 0.5));
    if (gtaoPass) gtaoPass.setSize(halfW, halfH);
    if (bloomPass) bloomPass.resolution.set(halfW, halfH);
    if (lensingPass) lensingPass.uniforms.uAspect.value = curW / Math.max(1, curH);
  };

  const applyAdaptiveTuning = (resFactor: number, shadowCadence: number) => {
    const safeRes = Number.isFinite(resFactor) ? Math.max(0.65, Math.min(1.0, resFactor)) : 1.0;
    const clampedCadence = Number.isFinite(shadowCadence)
      ? Math.max(1, Math.min(3, Math.round(shadowCadence)))
      : 1;
    const safeCadence: 1 | 2 | 3 = clampedCadence <= 1 ? 1 : clampedCadence >= 3 ? 3 : 2;
    const prevRes = adaptiveResFactor;
    adaptiveResFactor = safeRes;
    adaptiveShadowCadence = safeCadence;
    if (!isSoftwareGl && renderer.shadowMap.enabled) {
      renderer.shadowMap.autoUpdate = adaptiveShadowCadence <= 1 || !activeSettings.adaptivePerformance;
    }
    const dpr = window.devicePixelRatio || 1;
    const baseDpr = isSoftwareGl ? 1 : Math.min(dpr, maxDprCap);
    const targetDpr =
      Math.round(
        Math.max(0.45, Math.min(2.0, baseDpr * activeSettings.resolutionScale * (activeSettings.adaptivePerformance ? safeRes : 1.0))) *
          100,
      ) / 100;
    if (Math.abs(targetDpr - lastAppliedDpr) >= 0.015 || Math.abs(prevRes - safeRes) >= 0.04) {
      applyRenderDimensions();
    }
  };

  const syncComposerEnabled = () => {
    if (isSoftwareGl) {
      useComposer = false;
      return;
    }
    const wantGtao = activeSettings.ambientOcclusion !== 'off' && Boolean(gtaoPass);
    const wantBloom = activeSettings.bloomIntensity > 0.01 && Boolean(bloomPass);
    const wantOptics = (blackHolesActive || cosmicOpticsActive || tearActive) && Boolean(lensingPass);
    if (lensingPass) lensingPass.enabled = wantOptics;
    useComposer = Boolean(composer) && (wantGtao || wantBloom || wantOptics);
  };

  const applyGraphicsSettings = (settings: GraphicsSettings, inSpace?: boolean) => {
    activeSettings = { ...settings };
    if (typeof inSpace === 'boolean') curInSpace = inSpace;
    camera.fov = settings.fov;
    if (curInSpace) {
      camera.far = computeSpaceRenderDistance(settings.renderDistance);
      // Dynamic near plane: keep the depth ratio bounded (~250k:1) so distant
      // planets/orbit lines don't z-fight at 250k–10M space view distances.
      // Never drops below 0.5 so the nearby avatar/weapon stays unclipped.
      camera.near = Math.min(40, Math.max(0.5, camera.far / 250000));
    } else {
      camera.far = Math.max(1200, Math.round(settings.renderDistance * 2.4));
      camera.near = 0.25;
    }
    camera.updateProjectionMatrix();

    if (isSoftwareGl) {
      renderer.shadowMap.enabled = false;
      renderer.toneMappingExposure = 1.0;
      useComposer = false;
      scene.environmentIntensity = curInSpace
        ? 0.09
        : settings.ambientOcclusion === 'off'
          ? 0.5
          : 0.58;
      applyRenderDimensions();
      return;
    }

    renderer.shadowMap.enabled = settings.shadowQuality !== 'off';
    renderer.shadowMap.autoUpdate =
      !renderer.shadowMap.enabled || !settings.adaptivePerformance || adaptiveShadowCadence <= 1;
    const aoRequested = settings.ambientOcclusion !== 'off';
    const activeGtao = aoRequested ? ensureGtaoPass() : gtaoPass;
    const wantGtao = aoRequested && Boolean(activeGtao);
    const wantBloom = settings.bloomIntensity > 0.01 && Boolean(bloomPass);

    if (activeGtao) {
      activeGtao.enabled = wantGtao;
      activeGtao.blendIntensity = settings.ambientOcclusion === 'high' ? 0.68 : 0.38;
    }
    if (bloomPass) {
      bloomPass.enabled = wantBloom;
      bloomPass.strength = wantBloom ? Math.min(2.8, settings.bloomIntensity + starBloomBoost) : 0;
      bloomPass.radius = 0.26;
      bloomPass.threshold = 1.32;
    }
    if (!wantBloom) {
      renderer.toneMappingExposure = 1.0;
    }
    syncComposerEnabled();
    scene.environmentIntensity = curInSpace
      ? 0.09
      : settings.ambientOcclusion === 'high'
        ? 0.62
        : 0.54;
    renderer.shadowMap.needsUpdate = true;
    applyRenderDimensions();
  };

  const setBlackHoleLensing = (holes: BlackHoleLensScreenHole[]) => {
    blackHolesActive = holes.length > 0 && Boolean(lensingPass) && !isSoftwareGl;
    if (!lensingPass) return;
    lensingPass.uniforms.uHoleCount.value = Math.min(4, holes.length);
    const keys = ['uHoleData0', 'uHoleData1', 'uHoleData2', 'uHoleData3'] as const;
    for (let i = 0; i < 4; i++) {
      const h = holes[i];
      if (h) {
        (lensingPass.uniforms[keys[i]].value as THREE.Vector4).set(h.u, h.v, h.radiusUv, h.strength);
      } else {
        (lensingPass.uniforms[keys[i]].value as THREE.Vector4).set(0.5, 0.5, 0.02, 0.0);
      }
    }
    syncComposerEnabled();
  };

  const setCosmicOptics = (optics: PlanetaryOpticsSpec | null, elapsed = 0) => {
    if (!lensingPass || isSoftwareGl) {
      cosmicOpticsActive = false;
      return;
    }
    if (!optics) {
      cosmicOpticsActive = false;
      lensingPass.uniforms.uFisheye.value = 0;
      lensingPass.uniforms.uHazeDensity.value = 0;
      lensingPass.uniforms.uHeatShimmer.value = 0;
      lensingPass.uniforms.uChromatic.value = 0;
      lensingPass.uniforms.uPulsarStrobe.value = 0;
      syncComposerEnabled();
      return;
    }
    const hasEffect =
      optics.fisheyeStrength > 0.004 ||
      optics.hazeDensity > 0.004 ||
      optics.heatShimmer > 0.004 ||
      optics.chromaticAberration > 0.004 ||
      optics.pulsarStrobeHz > 0.01;
    cosmicOpticsActive = hasEffect;
    lensingPass.uniforms.uFisheye.value = optics.fisheyeStrength;
    (lensingPass.uniforms.uHazeColor.value as THREE.Color).set(optics.hazeColorHex);
    lensingPass.uniforms.uHazeDensity.value = optics.hazeDensity;
    lensingPass.uniforms.uHeatShimmer.value = optics.heatShimmer;
    lensingPass.uniforms.uChromatic.value = optics.chromaticAberration;
    lensingPass.uniforms.uPulsarStrobe.value = optics.pulsarStrobeHz;
    lensingPass.uniforms.uTime.value = elapsed;
    syncComposerEnabled();
  };

  const setUniverseTear = (amount: number) => {
    const next = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    if (Math.abs(next - tearAmount) < 0.002) return;
    tearAmount = next;
    tearActive = tearAmount > 0.002;
    if (lensingPass) {
      lensingPass.uniforms.uTear.value = tearAmount;
    }
    syncComposerEnabled();
  };

  const setStarBloomBoost = (bloomBoost: number, exposureBoost: number) => {
    const bloomEnabled = activeSettings.bloomIntensity > 0.01;
    if (!bloomEnabled) {
      starBloomBoost = 0;
      renderer.toneMappingExposure = 1.0;
      if (bloomPass) {
        bloomPass.enabled = false;
        bloomPass.strength = 0;
      }
      return;
    }
    starBloomBoost = Math.max(0, Math.min(2.2, bloomBoost));
    renderer.toneMappingExposure = Math.max(1.0, Math.min(2.4, 1.0 + Math.max(0, exposureBoost)));
    if (bloomPass) {
      bloomPass.enabled = true;
      bloomPass.strength = Math.min(3.0, activeSettings.bloomIntensity + starBloomBoost);
    }
  };

  const setQuality = (preset: QualityPreset) => {
    if (preset === 'custom') {
      applyGraphicsSettings(activeSettings);
      return;
    }
    applyGraphicsSettings(getGraphicsPresetDefaults(preset));
  };

  setQuality(initialQuality);

  const photoControls = new OrbitControls(camera, renderer.domElement);
  photoControls.enableDamping = true;
  photoControls.dampingFactor = 0.08;
  photoControls.enabled = false;

  let rafId = 0;
  let timeoutId = 0;

  const cancelPendingFrame = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (timeoutId) {
      window.clearTimeout(timeoutId);
      timeoutId = 0;
    }
  };

  const afterDraw = (fn: () => void) => {
    if (!isSoftwareGl) {
      rafId = requestAnimationFrame(fn);
      return;
    }
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (!sync) {
          timeoutId = window.setTimeout(fn, 80);
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
          gl.deleteSync(sync);
          timeoutId = window.setTimeout(fn, 80);
        } else if (status === gl.WAIT_FAILED) {
          gl.deleteSync(sync);
          timeoutId = window.setTimeout(fn, 80);
        } else {
          timeoutId = window.setTimeout(poll, 16);
        }
      };
      timeoutId = window.setTimeout(poll, 16);
    } else {
      timeoutId = window.setTimeout(fn, 80);
    }
  };

  const resize = (w: number, h: number) => {
    curW = Math.max(1, w);
    curH = Math.max(1, h);
    camera.aspect = curW / curH;
    camera.updateProjectionMatrix();
    applyRenderDimensions();
    renderFrame();
  };

  const renderFrame = () => {
    // One dynamic matrix update per displayed frame, shared by every render pass.
    scene.updateMatrixWorld();
    if (lensingPass) {
      tearTime += 0.016;
      lensingPass.uniforms.uTearTime.value = tearTime;
    }
    if (!isSoftwareGl && renderer.shadowMap.enabled && !renderer.shadowMap.autoUpdate) {
      shadowFrameCounter = (shadowFrameCounter + 1) % Math.max(1, adaptiveShadowCadence);
      if (shadowFrameCounter === 0) {
        renderer.shadowMap.needsUpdate = true;
      }
    }
    if (useComposer && composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };

  const captureFrame = () => {
    try {
      // Draw synchronously, then read the still-valid drawing buffer in the
      // same task (preserveDrawingBuffer stays off for performance).
      renderFrame();
      return renderer.domElement.toDataURL('image/png');
    } catch {
      return null;
    }
  };

  const prewarmShaders = async () => {    if (isSoftwareGl) return;
    try {
      const anyRenderer = renderer as unknown as {
        compileAsync?: (s: THREE.Scene, c: THREE.Camera) => Promise<void>;
      };
      if (typeof anyRenderer.compileAsync === 'function') {
        await anyRenderer.compileAsync(scene, camera);
      } else {
        renderer.compile(scene, camera);
      }
    } catch {
      // Ignore partial shader warm failures on constrained drivers
    }
  };

  const dispose = () => {
    cancelPendingFrame();
    photoControls.dispose();
    envRT.dispose();
    if (gtaoPass) gtaoPass.dispose();
    if (lensingPass) lensingPass.dispose();
    if (composer) composer.dispose();
    if (composerRT) composerRT.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  // Dev-only inspection hook: lets Playwright measure draw calls, GPU name,
  // triangle counts and A/B graphics settings without touching production builds.
  if (import.meta.env.DEV) {
    const w = window as unknown as {
      __celestialRenderer?: THREE.WebGLRenderer;
      __celestialScene?: THREE.Scene;
      __celestialCamera?: THREE.PerspectiveCamera;
    };
    w.__celestialRenderer = renderer;
    w.__celestialScene = scene;
    w.__celestialCamera = camera;
  }

  return {
    scene,
    camera,
    renderer,
    composer,
    get gtaoPass() {
      return gtaoPass;
    },
    get bloomPass() {
      return bloomPass;
    },
    photoControls,
    isSoftwareGl,
    hardwareProfile,
    setQuality,
    applyGraphicsSettings,
    applyAdaptiveTuning,
    setBlackHoleLensing,
    setCosmicOptics,
    setUniverseTear,
    setStarBloomBoost,
    resize,
    renderFrame,
    captureFrame,
    prewarmShaders,
    afterDraw,
    cancelPendingFrame,
    dispose,
  };
}
