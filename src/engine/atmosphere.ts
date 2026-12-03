import * as THREE from 'three';
import { AtmospherePreset } from '../game/types';
import { OCEAN_SURFACE_Y } from '../game/worldMath';

export interface AtmosphereSystem {
  skyMesh: THREE.Mesh;
  oceanMesh: THREE.Mesh;
  rainMesh: THREE.InstancedMesh;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  preset: AtmospherePreset;
  setPreset: (preset: AtmospherePreset, wetMaterials: THREE.MeshStandardMaterial[], emissiveMaterials: THREE.MeshStandardMaterial[]) => void;
  update: (dt: number, elapsed: number, focusX: number, focusY: number, focusZ: number) => void;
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
    rainOpacity: number;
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
    rainOpacity: 0,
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
    rainOpacity: 0.44,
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
    rainOpacity: 0,
    exposure: 1.06,
  },
};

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
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 midSky = mix(uBottomColor, uTopColor, 0.45) + vec3(0.11, 0.05, 0.14);
        vec3 col;
        if (h >= 0.0) {
          float lowBand = smoothstep(0.0, 0.22, h);
          float highBand = smoothstep(0.18, 0.78, h);
          col = mix(uHorizonColor, midSky, lowBand);
          col = mix(col, uTopColor, highBand);
          // Soft high-altitude cloud wisps
          vec2 cuv = d.xz / (h + 0.26);
          float wisp = sin(cuv.x * 1.4 + uTime * 0.03) * cos(cuv.y * 1.1 - uTime * 0.02);
          float wisp2 = sin(cuv.x * 2.9 - cuv.y * 2.1 + 1.4);
          float clouds = smoothstep(0.25, 0.85, (wisp * 0.6 + wisp2 * 0.4) * 0.5 + 0.5) * smoothstep(0.03, 0.25, h) * (1.0 - smoothstep(0.45, 0.85, h));
          col = mix(col, mix(uHorizonColor, uSunColor, 0.5), clouds * 0.28);
        } else {
          col = mix(uHorizonColor * 0.72, uBottomColor, pow(-h, 0.35));
        }
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sunAmt, 10.0) * 0.42;
        col += uSunColor * pow(sunAmt, 120.0) * 1.05;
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

  // Warm key directional light + cool sky/ground hemisphere + subtle villain rim light
  const sunLight = new THREE.DirectionalLight(PRESET_CONFIG.dusk.sunColor, PRESET_CONFIG.dusk.sunIntensity);
  sunLight.position.set(...PRESET_CONFIG.dusk.sunDir);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 360;
    const d = 115;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.03;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    PRESET_CONFIG.dusk.hemiSky,
    PRESET_CONFIG.dusk.hemiGround,
    PRESET_CONFIG.dusk.hemiIntensity,
  );
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xa855f7, 0.55);
  rimLight.position.set(-120, 75, 130);
  scene.add(rimLight);

  // Instanced rain streaks around player
  const rainCount = 480;
  const rainGeo = new THREE.CylinderGeometry(0.015, 0.015, 1.65, 4);
  const rainMat = new THREE.MeshBasicMaterial({
    color: 0xaad4ff,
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
    rainOffsets[i * 3] = (Math.random() - 0.5) * 90;
    rainOffsets[i * 3 + 1] = Math.random() * 55;
    rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 90;
    rainSpeeds[i] = 36 + Math.random() * 16;
  }
  scene.add(rainMesh);

  const dummy = new THREE.Object3D();
  let currentPreset: AtmospherePreset = 'dusk';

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

    scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    renderer.toneMappingExposure = cfg.exposure;

    for (const m of wetMaterials) {
      m.roughness = cfg.asphaltRough;
      if (m.normalScale) m.normalScale.set(cfg.asphaltNormal, cfg.asphaltNormal);
    }
    for (const m of emissiveMaterials) {
      m.emissiveIntensity = cfg.emissiveBoost;
    }

    rainMat.opacity = cfg.rainOpacity;
    rainMesh.visible = cfg.rainOpacity > 0.01;
  };

  scene.fog = new THREE.FogExp2(PRESET_CONFIG.dusk.fogColor, PRESET_CONFIG.dusk.fogDensity);
  renderer.toneMappingExposure = PRESET_CONFIG.dusk.exposure;

  const update = (dt: number, elapsed: number, focusX: number, focusY: number, focusZ: number) => {
    skyMesh.position.set(focusX, 0, focusZ);
    skyUniforms.uTime.value = elapsed;
    oceanUniforms.uTime.value = elapsed;

    const cfg = PRESET_CONFIG[currentPreset];
    sunLight.position.set(focusX + cfg.sunDir[0], focusY + cfg.sunDir[1], focusZ + cfg.sunDir[2]);
    sunLight.target.position.set(focusX, focusY, focusZ);
    sunLight.target.updateMatrixWorld();

    if (rainMesh.visible) {
      for (let i = 0; i < rainCount; i++) {
        let y = rainOffsets[i * 3 + 1] - rainSpeeds[i] * dt;
        if (y < -4) y = 48 + Math.random() * 12;
        rainOffsets[i * 3 + 1] = y;
        dummy.position.set(focusX + rainOffsets[i * 3], Math.max(0, focusY) + y, focusZ + rainOffsets[i * 3 + 2]);
        dummy.rotation.set(0.08, 0, -0.06);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rainMesh.setMatrixAt(i, dummy.matrix);
      }
      rainMesh.instanceMatrix.needsUpdate = true;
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
      skyGeo.dispose();
      skyMat.dispose();
      oceanGeo.dispose();
      oceanMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
    },
  };
}
