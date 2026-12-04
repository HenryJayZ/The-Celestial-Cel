import * as THREE from 'three';
import { AtmospherePreset } from '../game/types';
import { WeatherState } from '../game/mechanics';
import { OCEAN_SURFACE_Y } from '../game/worldMath';

export interface AtmosphereSystem {
  skyMesh: THREE.Mesh;
  oceanMesh: THREE.Mesh;
  rainMesh: THREE.InstancedMesh;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  preset: AtmospherePreset;
  setPreset: (
    preset: AtmospherePreset,
    wetMaterials: THREE.MeshStandardMaterial[],
    emissiveMaterials: THREE.MeshStandardMaterial[],
  ) => void;
  update: (
    dt: number,
    elapsed: number,
    focusX: number,
    focusY: number,
    focusZ: number,
    weather: WeatherState,
    wetMaterials?: THREE.MeshStandardMaterial[],
    cameraYaw?: number,
  ) => void;
  dispose: () => void;
}

const PRESET_CONFIG: Record<
  AtmospherePreset,
  {
    topColor: number;
    horizonColor: number;
    bottomColor: number;
    sunColor: number;
    sunDir: [number, number, number];
    sunIntensity: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    fogColor: number;
    fogDensity: number;
    oceanDeep: number;
    oceanShallow: number;
    emissiveBoost: number;
    asphaltRough: number;
    asphaltNormal: number;
    exposure: number;
  }
> = {
  dusk: {
    topColor: 0x0d1230,
    horizonColor: 0xeb8454,
    bottomColor: 0x261d3e,
    sunColor: 0xffb37a,
    sunDir: [160, 75, -180],
    sunIntensity: 2.35,
    hemiSky: 0x8d82d9,
    hemiGround: 0x241f35,
    hemiIntensity: 1.15,
    fogColor: 0x3b2c4e,
    fogDensity: 0.00095,
    oceanDeep: 0x0f1c36,
    oceanShallow: 0x3a4a70,
    emissiveBoost: 0.95,
    asphaltRough: 0.68,
    asphaltNormal: 0.3,
    exposure: 1.12,
  },
  night_rain: {
    topColor: 0x060917,
    horizonColor: 0x1c274d,
    bottomColor: 0x060812,
    sunColor: 0x7ea6ff,
    sunDir: [-120, 140, -140],
    sunIntensity: 1.2,
    hemiSky: 0x4b62b0,
    hemiGround: 0x131729,
    hemiIntensity: 0.9,
    fogColor: 0x10172e,
    fogDensity: 0.00135,
    oceanDeep: 0x070d1d,
    oceanShallow: 0x18294d,
    emissiveBoost: 1.55,
    asphaltRough: 0.34,
    asphaltNormal: 0.18,
    exposure: 1.1,
  },
  day: {
    topColor: 0x2364ba,
    horizonColor: 0xb7daf8,
    bottomColor: 0x6286ad,
    sunColor: 0xfff4db,
    sunDir: [150, 210, 120],
    sunIntensity: 2.6,
    hemiSky: 0xb4dcff,
    hemiGround: 0x4a5461,
    hemiIntensity: 1.25,
    fogColor: 0xa3c7eb,
    fogDensity: 0.00068,
    oceanDeep: 0x0e4475,
    oceanShallow: 0x2482a8,
    emissiveBoost: 0.18,
    asphaltRough: 0.84,
    asphaltNormal: 0.38,
    exposure: 1.06,
  },
};

function createSoftMistTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0, 'rgba(220, 232, 248, 0.52)');
  g.addColorStop(0.5, 'rgba(180, 198, 224, 0.24)');
  g.addColorStop(1, 'rgba(150, 170, 200, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAtmosphere(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): AtmosphereSystem {
  const skyUniforms = {
    uTopColor: { value: new THREE.Color(PRESET_CONFIG.dusk.topColor) },
    uHorizonColor: { value: new THREE.Color(PRESET_CONFIG.dusk.horizonColor) },
    uBottomColor: { value: new THREE.Color(PRESET_CONFIG.dusk.bottomColor) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.25, -0.6).normalize() },
    uSunColor: { value: new THREE.Color(PRESET_CONFIG.dusk.sunColor) },
    uTime: { value: 0 },
    uStormAmt: { value: 0 },
    uLightningFlash: { value: 0 },
  };

  const skyGeo = new THREE.SphereGeometry(2100, 32, 22);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      uniform float uStormAmt;
      uniform float uLightningFlash;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 stormTop = vec3(0.05, 0.07, 0.13);
        vec3 stormHor = vec3(0.16, 0.2, 0.28);
        vec3 topC = mix(uTopColor, stormTop, uStormAmt * 0.85);
        vec3 horC = mix(uHorizonColor, stormHor, uStormAmt * 0.82);
        vec3 botC = mix(uBottomColor, vec3(0.08, 0.1, 0.16), uStormAmt * 0.8);

        vec3 midSky = mix(botC, topC, 0.45) + vec3(0.09, 0.05, 0.12) * (1.0 - uStormAmt * 0.65);
        vec3 col;
        if (h >= 0.0) {
          float lowBand = smoothstep(0.0, 0.22, h);
          float highBand = smoothstep(0.18, 0.78, h);
          col = mix(horC, midSky, lowBand);
          col = mix(col, topC, highBand);

          vec2 cuv = d.xz / (h + 0.26);
          float wisp = sin(cuv.x * 1.4 + uTime * (0.03 + uStormAmt * 0.14)) * cos(cuv.y * 1.1 - uTime * 0.03);
          float wisp2 = sin(cuv.x * 2.9 - cuv.y * 2.1 + 1.4 + uTime * uStormAmt * 0.12);
          float clouds = smoothstep(0.22 - uStormAmt * 0.18, 0.82, (wisp * 0.6 + wisp2 * 0.4) * 0.5 + 0.5) * smoothstep(0.03, 0.24, h);
          vec3 cloudCol = mix(mix(horC, uSunColor, 0.5), vec3(0.14, 0.17, 0.24), uStormAmt);
          col = mix(col, cloudCol, clouds * (0.28 + uStormAmt * 0.48));
        } else {
          col = mix(horC * 0.72, botC, pow(-h, 0.35));
        }
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0) * (1.0 - uStormAmt * 0.85);
        col += uSunColor * pow(sunAmt, 10.0) * 0.42;
        col += uSunColor * pow(sunAmt, 120.0) * 1.05;

        // Instantaneous thunderstorm lightning sheet-flash
        col += vec3(0.62, 0.76, 1.0) * uLightningFlash * (0.35 + max(0.0, h) * 0.55);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  // Animated reflective ocean plane surrounding all 4 islands
  const oceanUniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(PRESET_CONFIG.dusk.oceanDeep) },
    uShallowColor: { value: new THREE.Color(PRESET_CONFIG.dusk.oceanShallow) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.28, -0.6).normalize() },
    uSunColor: { value: new THREE.Color(PRESET_CONFIG.dusk.sunColor) },
  };

  const oceanGeo = new THREE.PlaneGeometry(3400, 3400, 32, 32);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      void main() {
        vec3 pos = position;
        float w = sin(pos.x * 0.035 + uTime * 1.4) * 0.22 + cos(pos.z * 0.042 - uTime * 1.15) * 0.18;
        pos.y += w;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vWorldPos;
      void main() {
        vec2 uv = vWorldPos.xz * 0.04;
        float n1 = sin(uv.x * 2.3 + uTime * 1.8) * cos(uv.y * 2.1 - uTime * 1.4);
        float n2 = sin(uv.x * 5.2 - uTime * 2.2) * cos(uv.y * 4.7 + uTime * 1.9);
        vec3 N = normalize(vec3((n1 + n2 * 0.5) * 0.14, 1.0, (n1 - n2 * 0.5) * 0.14));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
        vec3 base = mix(uDeepColor, uShallowColor, clamp(fresnel * 1.3 + 0.15, 0.0, 1.0));
        vec3 H = normalize(normalize(uSunDir) + V);
        float spec = pow(max(dot(N, H), 0.0), 64.0);
        vec3 col = base + uSunColor * spec * 0.95;
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(dist * 0.00095, 2.0));
        col = mix(col, uShallowColor * 0.72, clamp(fogAmt, 0.0, 0.85));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.y = OCEAN_SURFACE_Y;
  scene.add(oceanMesh);

  // Key directional light + hemisphere + cool lavender rim light
  const sunLight = new THREE.DirectionalLight(PRESET_CONFIG.dusk.sunColor, PRESET_CONFIG.dusk.sunIntensity);
  sunLight.position.set(...PRESET_CONFIG.dusk.sunDir);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 360;
    const d = 115;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.025;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    PRESET_CONFIG.dusk.hemiSky,
    PRESET_CONFIG.dusk.hemiGround,
    PRESET_CONFIG.dusk.hemiIntensity,
  );
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xc084fc, 0.58);
  rimLight.position.set(-120, 75, 130);
  scene.add(rimLight);

  // =========================================================================
  // DYNAMIC WEATHER 3D PARTICLE EFFECTS:
  // 1) 1100 Sleek Wind-Slanted Rain Streaks (kept clear of camera lens)
  // 2) 110 Ground Splash Ripples
  // 3) 48 Volumetric Drifting Street-Level Fog / Mist Clouds
  // 4) 3D Jagged Thunderstorm Lightning Bolt + Branch
  // =========================================================================
  const rainCount = 1100;
  const rainGeo = new THREE.CylinderGeometry(0.011, 0.011, 1.55, 4);
  const rainMat = new THREE.MeshBasicMaterial({
    color: 0xd0e8ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;

  const rainOffsets = new Float32Array(rainCount * 3);
  const rainSpeeds = new Float32Array(rainCount);
  for (let i = 0; i < rainCount; i++) {
    // Keep rain outside immediate 4m camera lens bubble so streaks never look like giant sticks
    let rx = (Math.random() - 0.5) * 90;
    let rz = (Math.random() - 0.5) * 90;
    if (rx * rx + rz * rz < 20) {
      rx += rx >= 0 ? 5.5 : -5.5;
    }
    rainOffsets[i * 3] = rx;
    rainOffsets[i * 3 + 1] = Math.random() * 56;
    rainOffsets[i * 3 + 2] = rz;
    rainSpeeds[i] = 42 + Math.random() * 20;
  }
  scene.add(rainMesh);

  const splashCount = 90;
  const splashGeo = new THREE.RingGeometry(0.08, 0.22, 10);
  splashGeo.rotateX(-Math.PI / 2);
  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xd8ecff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, splashCount);
  splashMesh.frustumCulled = false;
  splashMesh.visible = false;
  const splashData = new Float32Array(splashCount * 3); // ox, oz, phase
  for (let i = 0; i < splashCount; i++) {
    splashData[i * 3] = (Math.random() - 0.5) * 52;
    splashData[i * 3 + 1] = (Math.random() - 0.5) * 52;
    splashData[i * 3 + 2] = Math.random();
  }
  scene.add(splashMesh);

  const mistCount = 48;
  const mistTex = createSoftMistTexture();
  const mistGeo = new THREE.PlaneGeometry(24, 11);
  const mistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    color: 0xdde8f5,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
  mistMesh.frustumCulled = false;
  mistMesh.visible = false;
  const mistData = new Float32Array(mistCount * 4); // ox, y, oz, scale
  for (let i = 0; i < mistCount; i++) {
    mistData[i * 4] = (Math.random() - 0.5) * 140;
    mistData[i * 4 + 1] = 3.2 + Math.random() * 12;
    mistData[i * 4 + 2] = (Math.random() - 0.5) * 140;
    mistData[i * 4 + 3] = 0.8 + Math.random() * 0.9;
  }
  scene.add(mistMesh);

  // 3D Jagged Thunderstorm Lightning Bolt + Secondary Fork
  const BOLT_SEGS = 14;
  const boltPos = new Float32Array(BOLT_SEGS * 3);
  const boltGeo = new THREE.BufferGeometry();
  boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
  const boltMat = new THREE.LineBasicMaterial({
    color: 0xeef6ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boltLine = new THREE.Line(boltGeo, boltMat);
  boltLine.frustumCulled = false;
  boltLine.visible = false;
  scene.add(boltLine);

  const boltGlowGeo = new THREE.CylinderGeometry(0.45, 0.9, 170, 6, 1, true);
  const boltGlowMat = new THREE.MeshBasicMaterial({
    color: 0x93c5fd,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const boltGlowMesh = new THREE.Mesh(boltGlowGeo, boltGlowMat);
  boltGlowMesh.frustumCulled = false;
  boltGlowMesh.visible = false;
  scene.add(boltGlowMesh);

  const regenerateBolt = (focusX: number, focusZ: number, cameraYaw: number) => {
    // Spawn dramatic jagged bolt in the skyline ahead of the player
    const dist = 85 + Math.random() * 70;
    const spread = (Math.random() - 0.5) * 1.05;
    const angle = cameraYaw + Math.PI + spread;
    let bx = focusX + Math.sin(angle) * dist;
    let bz = focusZ + Math.cos(angle) * dist;
    boltGlowMesh.position.set(bx, 85, bz);
    const attr = boltGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < BOLT_SEGS; i++) {
      const t = i / (BOLT_SEGS - 1);
      const y = 175 * (1 - t);
      if (i > 0 && i < BOLT_SEGS - 1) {
        bx += (Math.random() - 0.5) * 12;
        bz += (Math.random() - 0.5) * 12;
      }
      attr.setXYZ(i, bx, y, bz);
    }
    attr.needsUpdate = true;
  };

  const dummy = new THREE.Object3D();
  const baseFogColor = new THREE.Color(PRESET_CONFIG.dusk.fogColor);
  const mistFogColor = new THREE.Color(0x9cb1c9);
  const stormFogColor = new THREE.Color(0x1b2438);
  const workColor = new THREE.Color();
  const fogExp = new THREE.FogExp2(PRESET_CONFIG.dusk.fogColor, PRESET_CONFIG.dusk.fogDensity);
  scene.fog = fogExp;
  renderer.toneMappingExposure = PRESET_CONFIG.dusk.exposure;

  let currentPreset: AtmospherePreset = 'dusk';
  let prevFlash = 0;

  const setPreset = (
    preset: AtmospherePreset,
    wetMaterials: THREE.MeshStandardMaterial[],
    emissiveMaterials: THREE.MeshStandardMaterial[],
  ) => {
    currentPreset = preset;
    const cfg = PRESET_CONFIG[preset];

    skyUniforms.uTopColor.value.setHex(cfg.topColor);
    skyUniforms.uHorizonColor.value.setHex(cfg.horizonColor);
    skyUniforms.uBottomColor.value.setHex(cfg.bottomColor);
    skyUniforms.uSunColor.value.setHex(cfg.sunColor);
    skyUniforms.uSunDir.value.set(...cfg.sunDir).normalize();

    oceanUniforms.uDeepColor.value.setHex(cfg.oceanDeep);
    oceanUniforms.uShallowColor.value.setHex(cfg.oceanShallow);
    oceanUniforms.uSunColor.value.setHex(cfg.sunColor);
    oceanUniforms.uSunDir.value.set(...cfg.sunDir).normalize();

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    baseFogColor.setHex(cfg.fogColor);
    fogExp.color.copy(baseFogColor);
    fogExp.density = cfg.fogDensity;
    renderer.toneMappingExposure = cfg.exposure;

    for (const m of wetMaterials) {
      m.roughness = cfg.asphaltRough;
      if (m.normalScale) m.normalScale.set(cfg.asphaltNormal, cfg.asphaltNormal);
    }
    for (const m of emissiveMaterials) {
      m.emissiveIntensity = cfg.emissiveBoost;
    }
  };

  const update = (
    dt: number,
    elapsed: number,
    focusX: number,
    focusY: number,
    focusZ: number,
    weather: WeatherState,
    wetMaterials?: THREE.MeshStandardMaterial[],
    cameraYaw = 0,
  ) => {
    const cfg = PRESET_CONFIG[currentPreset];
    skyMesh.position.set(focusX, 0, focusZ);
    skyUniforms.uTime.value = elapsed;
    skyUniforms.uStormAmt.value = Math.max(weather.stormIntensity, weather.rainIntensity * 0.45);
    skyUniforms.uLightningFlash.value = weather.lightningFlash;
    oceanUniforms.uTime.value = elapsed;

    // Trigger fresh jagged lightning bolt geometry at start of each storm flash
    if (weather.lightningFlash > 0.78 && prevFlash <= 0.78) {
      regenerateBolt(focusX, focusZ, cameraYaw);
    }
    prevFlash = weather.lightningFlash;

    const showBolt = weather.lightningFlash > 0.14;
    boltLine.visible = showBolt;
    boltGlowMesh.visible = showBolt;
    if (showBolt) {
      const flicker = 0.7 + Math.sin(elapsed * 95) * 0.3;
      boltMat.opacity = Math.min(1, weather.lightningFlash * 1.25 * flicker);
      boltGlowMat.opacity = weather.lightningFlash * 0.42 * flicker;
    }

    // Dynamic lighting modulation for overcast fog, rain, and storm lightning flash
    const overcastDim = 1 - weather.stormIntensity * 0.45 - weather.fogIntensity * 0.22;
    const flashBoost = weather.lightningFlash * 3.4;
    sunLight.intensity = cfg.sunIntensity * overcastDim + flashBoost;
    hemiLight.intensity = cfg.hemiIntensity * (1 - weather.stormIntensity * 0.22) + weather.lightningFlash * 1.4;
    sunLight.position.set(focusX + cfg.sunDir[0], focusY + cfg.sunDir[1], focusZ + cfg.sunDir[2]);
    sunLight.target.position.set(focusX, focusY, focusZ);
    sunLight.target.updateMatrixWorld();

    // Dynamic exponential fog density & color blend
    workColor.copy(baseFogColor);
    if (weather.fogIntensity > 0.02) {
      workColor.lerp(mistFogColor, weather.fogIntensity * (currentPreset === 'night_rain' ? 0.35 : 0.68));
    }
    if (weather.stormIntensity > 0.02) {
      workColor.lerp(stormFogColor, weather.stormIntensity * 0.65);
    }
    if (weather.lightningFlash > 0.05) {
      workColor.lerp(new THREE.Color(0xcbdfff), weather.lightningFlash * 0.38);
    }
    fogExp.color.copy(workColor);
    fogExp.density =
      cfg.fogDensity +
      weather.fogIntensity * 0.0072 +
      weather.rainIntensity * 0.0014 +
      weather.stormIntensity * 0.0018;

    // Wet glossy asphalt reaction during rain/storm
    if (wetMaterials && wetMaterials.length > 0) {
      const targetRough = THREE.MathUtils.lerp(cfg.asphaltRough, 0.24, Math.min(1, weather.rainIntensity * 1.15));
      for (const m of wetMaterials) {
        m.roughness = targetRough;
      }
    }

    // 1. Wind-Slanted 3D Rain Streaks
    const rainActive = weather.rainIntensity > 0.04;
    rainMesh.visible = rainActive;
    if (rainActive) {
      rainMat.opacity = Math.min(0.68, weather.rainIntensity * 0.56);
      const slantX = 0.1 + weather.windStrength * 0.26;
      const slantZ = -0.07 - weather.windStrength * 0.18;
      const windDrift = weather.windStrength * 14 * dt;
      for (let i = 0; i < rainCount; i++) {
        let ox = rainOffsets[i * 3] + windDrift;
        let oy = rainOffsets[i * 3 + 1] - rainSpeeds[i] * (0.85 + weather.stormIntensity * 0.45) * dt;
        let oz = rainOffsets[i * 3 + 2] - windDrift * 0.6;
        if (oy < -3) oy = 50 + Math.random() * 10;
        if (ox > 48) ox -= 96;
        if (oz < -48) oz += 96;
        rainOffsets[i * 3] = ox;
        rainOffsets[i * 3 + 1] = oy;
        rainOffsets[i * 3 + 2] = oz;
        dummy.position.set(focusX + ox, Math.max(0, focusY) + oy, focusZ + oz);
        dummy.rotation.set(slantX, 0, slantZ);
        dummy.scale.set(1, 0.9 + weather.stormIntensity * 0.45, 1);
        dummy.updateMatrix();
        rainMesh.setMatrixAt(i, dummy.matrix);
      }
      rainMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Ground Rain Splash Ripples
    splashMesh.visible = rainActive && focusY < 45;
    if (splashMesh.visible) {
      splashMat.opacity = weather.rainIntensity * 0.52;
      for (let i = 0; i < splashCount; i++) {
        let ph = splashData[i * 3 + 2] + dt * 2.6;
        if (ph >= 1) {
          ph -= 1;
          splashData[i * 3] = (Math.random() - 0.5) * 48;
          splashData[i * 3 + 1] = (Math.random() - 0.5) * 48;
        }
        splashData[i * 3 + 2] = ph;
        const s = 0.4 + ph * 1.45;
        dummy.position.set(focusX + splashData[i * 3], 0.055, focusZ + splashData[i * 3 + 1]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        splashMesh.setMatrixAt(i, dummy.matrix);
      }
      splashMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Drifting Volumetric Street-Level Mist / Fog Banks
    const mistActive = weather.fogIntensity > 0.12;
    mistMesh.visible = mistActive;
    if (mistActive) {
      mistMat.opacity = Math.min(0.42, weather.fogIntensity * 0.36);
      const drift = (2.8 + weather.windStrength * 6) * dt;
      for (let i = 0; i < mistCount; i++) {
        let mx = mistData[i * 4] + drift;
        if (mx > 70) mx -= 140;
        mistData[i * 4] = mx;
        const my = mistData[i * 4 + 1] + Math.sin(elapsed * 0.6 + i) * 0.45;
        const mz = mistData[i * 4 + 2];
        const sc = mistData[i * 4 + 3];
        dummy.position.set(focusX + mx, my, focusZ + mz);
        dummy.rotation.set(0, cameraYaw, 0);
        dummy.scale.set(sc, sc * 0.85, 1);
        dummy.updateMatrix();
        mistMesh.setMatrixAt(i, dummy.matrix);
      }
      mistMesh.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    skyMesh,
    oceanMesh,
    rainMesh,
    sunLight,
    hemiLight,
    rimLight,
    get preset() {
      return currentPreset;
    },
    setPreset,
    update,
    dispose: () => {
      scene.remove(skyMesh, oceanMesh, rainMesh, splashMesh, mistMesh, boltLine, boltGlowMesh);
      skyGeo.dispose();
      skyMat.dispose();
      oceanGeo.dispose();
      oceanMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      splashGeo.dispose();
      splashMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      mistTex.dispose();
      boltGeo.dispose();
      boltMat.dispose();
      boltGlowGeo.dispose();
      boltGlowMat.dispose();
    },
  };
}
