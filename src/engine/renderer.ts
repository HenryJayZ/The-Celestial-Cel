import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export interface RendererContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer | null;
  gtaoPass: GTAOPass | null;
  bloomPass: UnrealBloomPass | null;
  photoControls: OrbitControls;
  isSoftwareGl: boolean;
  resize: (w: number, h: number) => void;
  renderFrame: () => void;
  afterDraw: (fn: () => void) => void;
  cancelPendingFrame: () => void;
  dispose: () => void;
}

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

export function createRendererContext(container: HTMLElement): RendererContext {
  const width = Math.max(1, container.clientWidth || window.innerWidth);
  const height = Math.max(1, container.clientHeight || window.innerHeight);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  const isSoftwareGl = detectSoftwareWebGL(renderer);

  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  // Studio-grade PMREM environment map for crisp metallic, wet asphalt & glass specular reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.82;
  roomEnv.dispose();
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(64, width / height, 0.25, 2800);
  camera.position.set(0, 7, 94);

  // Max-Graphics GPU Post-Processing Stack:
  // RenderPass -> Real Ground-Truth Ambient Occlusion (GTAOPass) -> HDR UnrealBloomPass -> OutputPass
  let composer: EffectComposer | null = null;
  let gtaoPass: GTAOPass | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  if (!isSoftwareGl) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));

    try {
      gtaoPass = new GTAOPass(scene, camera, width, height);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.88;
      gtaoPass.updateGtaoMaterial({
        radius: 0.9,
        distanceExponent: 1.6,
        thickness: 1.4,
        scale: 1.15,
        samples: 12,
        distanceFallOff: 0.85,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        rings: 2,
        samples: 12,
      });
      composer.addPass(gtaoPass);
    } catch {
      gtaoPass = null;
    }

    bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.48, 0.52, 0.84);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }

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
    const rw = Math.max(1, w);
    const rh = Math.max(1, h);
    camera.aspect = rw / rh;
    camera.updateProjectionMatrix();
    renderer.setSize(rw, rh);
    if (composer) composer.setSize(rw, rh);
    if (gtaoPass) gtaoPass.setSize(rw, rh);
    if (bloomPass) bloomPass.resolution.set(rw, rh);
    renderFrame();
  };

  const renderFrame = () => {
    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };

  const dispose = () => {
    cancelPendingFrame();
    photoControls.dispose();
    envRT.dispose();
    if (gtaoPass) gtaoPass.dispose();
    if (composer) composer.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return {
    scene,
    camera,
    renderer,
    composer,
    gtaoPass,
    bloomPass,
    photoControls,
    isSoftwareGl,
    resize,
    renderFrame,
    afterDraw,
    cancelPendingFrame,
    dispose,
  };
}
