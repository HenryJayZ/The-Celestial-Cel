import * as THREE from 'three';
import { createDioramaWorld } from './dioramaWorld';
import { createFlakeTexture, mulberry32 } from './dioramaTextures';
import { createSnowPlow } from './snowPlow';
import type { PlowInput } from './snowPlow';

export interface SnowDioramaStats {
  ready: boolean;
  clearPct: number;
  warmthPct: number;
  drawCalls: number;
  fps: number;
}

export interface SnowDioramaAPI {
  dispose: () => void;
  resetCamera: () => void;
  setTouchInput: (forward: number, steer: number, brake: boolean) => void;
}

const MASK_SIZE = 512;
const MASK_WORLD = 48.8;
const MASK_HALF = MASK_WORLD / 2;
const SAMPLE_SIZE = 64;
const BASE_VIEW = 30;
const DEFAULT_YAW = Math.PI * 0.245;
const DEFAULT_PITCH = 0.6;
const DEFAULT_ZOOM = 1.2;
const CAMERA_DISTANCE = 110;

export function createSnowDiorama(
  host: HTMLElement,
  onStats: (stats: SnowDioramaStats) => void,
): SnowDioramaAPI {
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);

  // ── Renderer / camera ────────────────────────────────────────────────────
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;
  renderer.shadowMap.enabled = false;
  const canvas = renderer.domElement;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';
  canvas.setAttribute('data-snowplow-canvas', 'true');
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060b1a);
  scene.fog = new THREE.Fog(0x101c36, 80, 190);

  const aspect = width / height;
  const camera = new THREE.OrthographicCamera(
    -BASE_VIEW * aspect,
    BASE_VIEW * aspect,
    BASE_VIEW,
    -BASE_VIEW,
    0.1,
    600,
  );
  camera.zoom = DEFAULT_ZOOM;
  camera.updateProjectionMatrix();
  scene.add(camera);

  // ── Snow clearing mask ──────────────────────────────────────────────────
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = MASK_SIZE;
  maskCanvas.height = MASK_SIZE;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx) throw new Error('Snow mask 2D context unavailable');
  maskCtx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);

  const maskTexture = new THREE.CanvasTexture(maskCanvas);
  maskTexture.colorSpace = THREE.NoColorSpace;
  maskTexture.minFilter = THREE.LinearFilter;
  maskTexture.magFilter = THREE.LinearFilter;
  maskTexture.wrapS = THREE.ClampToEdgeWrapping;
  maskTexture.wrapT = THREE.ClampToEdgeWrapping;
  maskTexture.generateMipmaps = false;
  maskTexture.needsUpdate = true;

  // A pre-rendered soft stamp: drawing it costs one drawImage, zero allocations.
  const stampCanvas = document.createElement('canvas');
  stampCanvas.width = 96;
  stampCanvas.height = 96;
  const stampCtx = stampCanvas.getContext('2d');
  if (!stampCtx) throw new Error('Snow stamp 2D context unavailable');
  const stampGradient = stampCtx.createRadialGradient(48, 48, 4, 48, 48, 48);
  stampGradient.addColorStop(0, 'rgba(255,255,255,1)');
  stampGradient.addColorStop(0.66, 'rgba(255,255,255,0.96)');
  stampGradient.addColorStop(1, 'rgba(255,255,255,0)');
  stampCtx.fillStyle = stampGradient;
  stampCtx.fillRect(0, 0, 96, 96);

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = SAMPLE_SIZE;
  sampleCanvas.height = SAMPLE_SIZE;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sampleCtx) throw new Error('Snow sample 2D context unavailable');

  const world = createDioramaWorld(maskTexture);
  scene.add(world.root);
  world.setViewport(canvas.height);

  // Only grade the snow band the plow can actually reach.
  const bandByteOffsets: number[] = [];
  for (let py = 0; py < SAMPLE_SIZE; py++) {
    for (let px = 0; px < SAMPLE_SIZE; px++) {
      const wx = ((px + 0.5) / SAMPLE_SIZE) * MASK_WORLD - MASK_HALF;
      const wz = ((py + 0.5) / SAMPLE_SIZE) * MASK_WORLD - MASK_HALF;
      const r = Math.hypot(wx, wz);
      if (r >= world.clearBandInner && r <= world.clearBandOuter) {
        bandByteOffsets.push((py * SAMPLE_SIZE + px) * 4);
      }
    }
  }
  const bandOffsets = new Int32Array(bandByteOffsets);

  const plow = createSnowPlow();
  scene.add(plow.group);

  // ── Screen-space aurora curtains ────────────────────────────────────────
  // Mounted to the camera so the ribbon always hangs above the island from
  // every orbit angle (a world-space ring disappears below this tilted view).
  const auroraMats: THREE.ShaderMaterial[] = [];
  const makeAuroraLayer = (shift: number, z: number, opacity: number, tintA: number, tintB: number): void => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.9 },
        uYaw: { value: 0 },
        uShift: { value: shift },
        uOpacity: { value: opacity },
        uColorA: { value: new THREE.Color(tintA) },
        uColorB: { value: new THREE.Color(tintB) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uYaw;
        uniform float uShift;
        uniform float uOpacity;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          float y = vUv.y;
          float curtain = 0.0;
          for (int i = 0; i < 3; i++) {
            float fi = float(i);
            float cx = 0.26 + fi * 0.25 + 0.06 * sin(uTime * 0.055 + fi * 2.1 + uYaw * 0.55 + uShift);
            float width = 0.1 + 0.05 * sin(uTime * 0.09 + fi * 1.3 + uShift);
            float shape = exp(-pow((vUv.x - cx) / width, 2.0));
            float drift = 0.055 * sin(vUv.x * 9.0 + uTime * 0.25 + fi * 1.7) + 0.025 * sin(vUv.x * 21.0 - uTime * 0.4);
            float vert = exp(-pow((y - (0.53 + drift)) / 0.23, 2.0));
            curtain += shape * vert;
          }
          float rays = 0.5 + 0.5 * sin(vUv.x * 118.0 + sin(vUv.x * 13.0 + uTime * 0.3) * 4.0 + uTime * 0.55);
          float base = smoothstep(0.16, 0.4, y) * (1.0 - smoothstep(0.88, 1.0, y));
          vec3 col = mix(uColorA, uColorB, clamp((y - 0.3) * 1.5 + 0.25 * sin(vUv.x * 4.0 + uTime * 0.2), 0.0, 1.0));
          float alpha = base * curtain * (0.45 + rays * 0.55) * uOpacity * uIntensity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
    });
    auroraMats.push(mat);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(700, 380), mat);
    mesh.position.set(0, 10, z);
    mesh.renderOrder = -7;
    mesh.frustumCulled = false;
    camera.add(mesh);
  };
  makeAuroraLayer(0, -245, 0.5, 0x54efc0, 0x8f7bff);
  makeAuroraLayer(2.4, -252, 0.32, 0x65d8ff, 0xff8fc7);

  // ── Camera-space snowfall ("screen-space" spray) ────────────────────────
  const flakeRng = mulberry32(0xf10a4);
  const flakeCount = 240;
  const flakePositions = new Float32Array(flakeCount * 3);
  const flakeSpeeds = new Float32Array(flakeCount);
  const flakeDrift = new Float32Array(flakeCount);
  for (let i = 0; i < flakeCount; i++) {
    flakePositions[i * 3] = (flakeRng() - 0.5) * 74;
    flakePositions[i * 3 + 1] = (flakeRng() - 0.5) * 38;
    flakePositions[i * 3 + 2] = -9 - flakeRng() * 48;
    flakeSpeeds[i] = 0.9 + flakeRng() * 2.2;
    flakeDrift[i] = flakeRng() * Math.PI * 2;
  }
  const flakeGeo = new THREE.BufferGeometry();
  flakeGeo.setAttribute('position', new THREE.BufferAttribute(flakePositions, 3));
  const flakeMat = new THREE.PointsMaterial({
    color: 0xe6f2ff,
    size: 0.46,
    map: createFlakeTexture(),
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const flakes = new THREE.Points(flakeGeo, flakeMat);
  flakes.frustumCulled = false;
  flakes.renderOrder = 5;
  camera.add(flakes);

  // ── World-space blade spray ─────────────────────────────────────────────
  const sprayCount = 64;
  const sprayPositions = new Float32Array(sprayCount * 3);
  const sprayVelocity = new Float32Array(sprayCount * 3);
  const sprayLife = new Float32Array(sprayCount);
  for (let i = 0; i < sprayCount; i++) sprayPositions[i * 3 + 1] = -100;
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
  const sprayMat = new THREE.PointsMaterial({
    color: 0xf2f8ff,
    size: 0.34,
    map: createFlakeTexture(),
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const spray = new THREE.Points(sprayGeo, sprayMat);
  spray.frustumCulled = false;
  scene.add(spray);

  // ── Camera orbit state ──────────────────────────────────────────────────
  let camYaw = DEFAULT_YAW + 0.28;
  let camPitch = DEFAULT_PITCH + 0.04;
  let camZoom = DEFAULT_ZOOM - 0.1;
  let targetYaw = DEFAULT_YAW;
  let targetPitch = DEFAULT_PITCH;
  let targetZoom = DEFAULT_ZOOM;
  let dragging = false;
  let dragX = 0;
  let dragY = 0;

  const resetCamera = (): void => {
    targetYaw = DEFAULT_YAW;
    targetPitch = DEFAULT_PITCH;
    targetZoom = DEFAULT_ZOOM;
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (!dragging) return;
    const dx = e.clientX - dragX;
    const dy = e.clientY - dragY;
    dragX = e.clientX;
    dragY = e.clientY;
    targetYaw -= dx * 0.0055;
    targetPitch = Math.max(0.34, Math.min(1.12, targetPitch + dy * 0.0035));
  };
  const onPointerUp = (e: PointerEvent): void => {
    dragging = false;
    canvas.style.cursor = 'grab';
    if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    targetZoom = Math.max(0.72, Math.min(2.15, targetZoom * Math.exp(-e.deltaY * 0.0011)));
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // ── Input ───────────────────────────────────────────────────────────────
  const pressed = new Set<string>();
  let touchForward = 0;
  let touchSteer = 0;
  let touchBrake = false;

  const keyCodes = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowLeft',
    'ArrowDown',
    'ArrowRight',
    'ShiftLeft',
    'ShiftRight',
    'Space',
  ]);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') return;
    if (e.code === 'KeyR') {
      e.preventDefault();
      resetCamera();
      return;
    }
    if (e.code === 'KeyC') {
      e.preventDefault();
      targetYaw += Math.PI * 0.25;
      return;
    }
    if (!keyCodes.has(e.code)) return;
    e.preventDefault();
    pressed.add(e.code);
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    pressed.delete(e.code);
  };
  const onBlur = (): void => {
    pressed.clear();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // ── Resize ──────────────────────────────────────────────────────────────
  const applySize = (): void => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    const nextAspect = w / h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    world.setViewport(renderer.domElement.height);
    camera.left = -BASE_VIEW * nextAspect;
    camera.right = BASE_VIEW * nextAspect;
    camera.top = BASE_VIEW;
    camera.bottom = -BASE_VIEW;
    camera.updateProjectionMatrix();
  };
  const resizeObserver = new ResizeObserver(applySize);
  resizeObserver.observe(host);

  // ── Snow stamping + progress sampling ───────────────────────────────────
  let stampX = plow.state.x + Math.sin(plow.state.yaw) * 1.62;
  let stampZ = plow.state.z + Math.cos(plow.state.yaw) * 1.62;
  const stampWorldRadius = 1.55;
  const stampPixels = (stampWorldRadius * 2 * MASK_SIZE) / MASK_WORLD;

  const stampSnow = (wx: number, wz: number): void => {
    const px = ((wx + MASK_HALF) / MASK_WORLD) * MASK_SIZE;
    const pz = ((wz + MASK_HALF) / MASK_WORLD) * MASK_SIZE;
    maskCtx.drawImage(
      stampCanvas,
      px - stampPixels * 0.5,
      pz - stampPixels * 0.5,
      stampPixels,
      stampPixels,
    );
    maskTexture.needsUpdate = true;
  };
  stampSnow(stampX, stampZ);

  let clearTarget = 0;
  let clearSmoothed = 0;
  const sampleClearPct = (): void => {
    sampleCtx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    sampleCtx.drawImage(maskCanvas, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = sampleCtx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
    let sum = 0;
    for (let i = 0; i < bandOffsets.length; i++) sum += data[bandOffsets[i]];
    clearTarget = bandOffsets.length > 0 ? sum / (bandOffsets.length * 255) : 0;
  };

  const input: PlowInput = { throttle: 0, steer: 0, brake: false, boost: false };

  const updateFlakes = (dt: number, time: number): void => {
    const pos = flakeGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < flakeCount; i++) {
      const o = i * 3;
      pos[o] += Math.sin(time * 0.55 + flakeDrift[i]) * 0.22 * dt;
      pos[o + 1] -= flakeSpeeds[i] * dt;
      pos[o + 2] += 0.32 * dt;
      if (pos[o + 1] < -19) {
        pos[o + 1] = 19;
        pos[o] = (flakeRng() - 0.5) * 74;
        pos[o + 2] = -9 - flakeRng() * 48;
      }
      if (pos[o] > 37) pos[o] -= 74;
      else if (pos[o] < -37) pos[o] += 74;
      if (pos[o + 2] > -8) pos[o + 2] = -50;
    }
    flakeGeo.attributes.position.needsUpdate = true;
  };

  const updateSpray = (dt: number, state: { x: number; z: number; yaw: number; moved: number }, time: number): void => {
    const pos = sprayGeo.attributes.position.array as Float32Array;
    const vel = sprayVelocity;
    if (state.moved > 0.0015) {
      const fx = Math.sin(state.yaw);
      const fz = Math.cos(state.yaw);
      let emit = state.moved * 26;
      for (let i = 0; i < sprayCount && emit > 0; i++) {
        if (sprayLife[i] > 0) continue;
        const side = flakeRng() - 0.5;
        const o = i * 3;
        pos[o] = state.x + fx * 1.3 + -fz * side * 1.4;
        pos[o + 1] = 0.25;
        pos[o + 2] = state.z + fz * 1.3 + fx * side * 1.4;
        vel[o] = fx * (0.5 + flakeRng()) + -fz * side * 1.8;
        vel[o + 1] = 0.9 + flakeRng() * 1.3;
        vel[o + 2] = fz * (0.5 + flakeRng()) + fx * side * 1.8;
        sprayLife[i] = 0.55 + flakeRng() * 0.4;
        emit -= 1;
      }
    }
    for (let i = 0; i < sprayCount; i++) {
      if (sprayLife[i] <= 0) continue;
      sprayLife[i] -= dt;
      const o = i * 3;
      if (sprayLife[i] <= 0) {
        pos[o + 1] = -100;
        continue;
      }
      vel[o + 1] -= 4.4 * dt;
      pos[o] += vel[o] * dt;
      pos[o + 1] += vel[o + 1] * dt;
      pos[o + 2] += vel[o + 2] * dt;
      if (pos[o + 1] < 0.02) {
        pos[o + 1] = 0.02;
        vel[o + 1] *= -0.18;
        vel[o] *= 0.7;
        vel[o + 2] *= 0.7;
      }
    }
    sprayGeo.attributes.position.needsUpdate = true;
  };

  const updateCamera = (dt: number): void => {
    const smooth = 1 - Math.exp(-dt * 7.5);
    camYaw += (targetYaw - camYaw) * smooth;
    camPitch += (targetPitch - camPitch) * smooth;
    camZoom += (targetZoom - camZoom) * smooth;
    const cp = Math.cos(camPitch);
    camera.position.set(
      Math.sin(camYaw) * cp * CAMERA_DISTANCE,
      Math.sin(camPitch) * CAMERA_DISTANCE - 2,
      Math.cos(camYaw) * cp * CAMERA_DISTANCE,
    );
    camera.lookAt(0, -0.4, 0);
    if (Math.abs(camera.zoom - camZoom) > 0.0004) {
      camera.zoom = camZoom;
      camera.updateProjectionMatrix();
    }
  };

  // ── Main loop ───────────────────────────────────────────────────────────
  let disposed = false;
  let rafId = 0;
  let lastTime = performance.now();
  let elapsed = 0;
  let fpsSmooth = 60;
  let statsClock = 0;
  let sampleClock = 0;

  const tick = (now: number): void => {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);

    const rawMs = Math.max(1, now - lastTime);
    lastTime = now;
    const dt = Math.min(0.05, rawMs / 1000);
    elapsed += dt;
    fpsSmooth += (Math.min(240, 1000 / rawMs) - fpsSmooth) * 0.08;

    updateCamera(dt);

    input.throttle =
      (pressed.has('KeyW') || pressed.has('ArrowUp') ? 1 : 0) -
      (pressed.has('KeyS') || pressed.has('ArrowDown') ? 1 : 0) +
      touchForward;
    input.steer =
      (pressed.has('KeyD') || pressed.has('ArrowRight') ? 1 : 0) -
      (pressed.has('KeyA') || pressed.has('ArrowLeft') ? 1 : 0) +
      touchSteer;
    input.brake = pressed.has('Space') || touchBrake;
    input.boost = pressed.has('ShiftLeft') || pressed.has('ShiftRight');

    const state = plow.update(
      dt,
      elapsed,
      input,
      world.obstacles,
      world.clearBandInner + 0.15,
      world.clearBandOuter - 0.2,
    );

    if (state.moved > 0.0005) {
      const bx = state.x + Math.sin(state.yaw) * 1.62;
      const bz = state.z + Math.cos(state.yaw) * 1.62;
      const dist = Math.hypot(bx - stampX, bz - stampZ);
      if (dist > 0.22) {
        const steps = Math.min(10, Math.ceil(dist / 0.34));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          stampSnow(stampX + (bx - stampX) * t, stampZ + (bz - stampZ) * t);
        }
      } else {
        stampSnow(bx, bz);
      }
      stampX = bx;
      stampZ = bz;
    }

    clearSmoothed += (clearTarget - clearSmoothed) * Math.min(1, dt * 2.6);
    const warmth = 0.3 + clearSmoothed * 0.7;

    for (let i = 0; i < auroraMats.length; i++) {
      const mat = auroraMats[i];
      mat.uniforms.uTime.value = elapsed;
      mat.uniforms.uYaw.value = camYaw;
      mat.uniforms.uIntensity.value = 0.62 + clearSmoothed * 0.55;
    }

    updateFlakes(dt, elapsed);
    updateSpray(dt, state, elapsed);
    world.update(dt, elapsed, clearSmoothed, warmth, camYaw);

    renderer.render(scene, camera);

    sampleClock += dt;
    if (sampleClock > 0.28) {
      sampleClock = 0;
      sampleClearPct();
    }

    statsClock += dt;
    if (statsClock > 0.32) {
      statsClock = 0;
      onStats({
        ready: true,
        clearPct: clearSmoothed,
        warmthPct: warmth,
        drawCalls: renderer.info.render.calls,
        fps: fpsSmooth,
      });
      host.dataset.snowplowClear = (clearSmoothed * 100).toFixed(1);
      host.dataset.snowplowWarmth = (warmth * 100).toFixed(1);
      host.dataset.snowplowDrawCalls = String(renderer.info.render.calls);
      host.dataset.snowplowFps = fpsSmooth.toFixed(0);
      host.dataset.snowplowReady = 'true';
    }
  };

  // Draw one warm-up frame synchronously so the shell never shows a void.
  updateCamera(0.016);
  world.update(0.016, 0, 0, 0.3, camYaw);
  renderer.render(scene, camera);
  rafId = requestAnimationFrame(tick);

  // ── Dispose ─────────────────────────────────────────────────────────────
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('wheel', onWheel);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const material = (obj as THREE.Mesh).material;
      if (!material) return;
      const list = Array.isArray(material) ? material : [material];
      for (const mat of list) {
        materials.add(mat);
        for (const key of Object.keys(mat)) {
          const value = (mat as unknown as Record<string, unknown>)[key];
          if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
    maskTexture.dispose();
    renderer.dispose();
    renderer.forceContextLoss?.();
    if (canvas.parentElement === host) host.removeChild(canvas);
    delete host.dataset.snowplowReady;
  };

  return {
    dispose,
    resetCamera,
    setTouchInput: (forward, steer, brake) => {
      touchForward = Math.max(-1, Math.min(1, forward));
      touchSteer = Math.max(-1, Math.min(1, steer));
      touchBrake = brake;
    },
  };
}
