import * as THREE from 'three';
import { AtmospherePreset, QualityPreset, WaterQuality } from '../game/types';
import { WeatherState } from '../game/mechanics';
import { OCEAN_SURFACE_Y } from '../game/worldMath';
import { PlanetarySurfaceSpec } from './planetaryWorld';

export interface AtmosphereSystem {
  skyMesh: THREE.Mesh;
  oceanMesh: THREE.Mesh;
  rainMesh: THREE.InstancedMesh;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  preset: AtmospherePreset;
  setQuality: (quality: QualityPreset) => void;
  setParticleBudgetScale: (scale: number) => void;
  setWaterQuality: (waterQuality: WaterQuality) => void;
  setPreset: (
    preset: AtmospherePreset,
    wetMaterials: THREE.MeshStandardMaterial[],
    emissiveMaterials: THREE.MeshStandardMaterial[],
  ) => void;
  setRenderDistance: (dist: number) => void;
  setPlanetaryAtmosphereOverride: (spec: PlanetarySurfaceSpec | null) => void;
  update: (
    dt: number,
    elapsed: number,
    focusX: number,
    focusY: number,
    focusZ: number,
    weather: WeatherState,
    wetMaterials?: THREE.MeshStandardMaterial[],
    cameraYaw?: number,
    inSpace?: boolean,
    superBeamDarken?: number,
    proceduralEarthMode?: boolean,
    cosmicDarknessBoost?: number,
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
    horizonColor: 0xd97343,
    bottomColor: 0x221938,
    sunColor: 0xffb37a,
    sunDir: [160, 75, -180],
    sunIntensity: 1.65,
    hemiSky: 0x8d82d9,
    hemiGround: 0x241f35,
    hemiIntensity: 0.72,
    fogColor: 0x342646,
    fogDensity: 0.0009,
    oceanDeep: 0x0f1c36,
    oceanShallow: 0x3a4a70,
    emissiveBoost: 1.25,
    asphaltRough: 0.68,
    asphaltNormal: 0.3,
    exposure: 1.0,
  },
  night_rain: {
    topColor: 0x060917,
    horizonColor: 0x182245,
    bottomColor: 0x060812,
    sunColor: 0x7ea6ff,
    sunDir: [-120, 140, -140],
    sunIntensity: 1.05,
    hemiSky: 0x4b62b0,
    hemiGround: 0x131729,
    hemiIntensity: 0.65,
    fogColor: 0x10172e,
    fogDensity: 0.0013,
    oceanDeep: 0x070d1d,
    oceanShallow: 0x18294d,
    emissiveBoost: 1.75,
    asphaltRough: 0.34,
    asphaltNormal: 0.18,
    exposure: 1.02,
  },
  day: {
    topColor: 0x2364ba,
    horizonColor: 0x9ec8eb,
    bottomColor: 0x5c7fa3,
    sunColor: 0xfff4db,
    sunDir: [150, 210, 120],
    sunIntensity: 1.85,
    hemiSky: 0xaad4f5,
    hemiGround: 0x46505d,
    hemiIntensity: 0.85,
    fogColor: 0x92badf,
    fogDensity: 0.00065,
    oceanDeep: 0x0e4475,
    oceanShallow: 0x2482a8,
    emissiveBoost: 0.35,
    asphaltRough: 0.84,
    asphaltNormal: 0.38,
    exposure: 0.96,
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
    uFogAmt: { value: 0 },
    uFogColor: { value: new THREE.Color(PRESET_CONFIG.dusk.fogColor) },
    uSpaceAmt: { value: 0 },
    uSuperBeamDarken: { value: 0 },
  };

  const skyGeo = new THREE.SphereGeometry(280, 32, 22);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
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
      uniform float uFogAmt;
      uniform vec3 uFogColor;
      uniform float uSpaceAmt;
      uniform float uSuperBeamDarken;
      varying vec3 vWorldDir;

      float hash31(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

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
          col = mix(col, cloudCol, clouds * (0.28 + uStormAmt * 0.48) * (1.0 - uSpaceAmt));
        } else {
          col = mix(horC * 0.72, botC, pow(-h, 0.35));
        }
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0) * (1.0 - uStormAmt * 0.85) * (1.0 - uFogAmt * 0.75) * (1.0 - uSpaceAmt * 0.85);
        col += uSunColor * pow(sunAmt, 10.0) * 0.42;
        col += uSunColor * pow(sunAmt, 120.0) * 1.05;

        // Blend lower horizon organically into exponential mist during FOG weather
        float horizonMist = (1.0 - smoothstep(-0.05, 0.42, h)) * uFogAmt * 0.92 * (1.0 - uSpaceAmt);
        col = mix(col, uFogColor, clamp(horizonMist, 0.0, 0.95));

        // Instantaneous thunderstorm lightning sheet-flash
        col += vec3(0.62, 0.76, 1.0) * uLightningFlash * (0.35 + max(0.0, h) * 0.55) * (1.0 - uSpaceAmt);

        // Deep Space Cosmos: Milky Way band, nebula glow & crisp multi-layer starfield!
        if (uSpaceAmt > 0.01) {
          float mwBand = exp(-pow(dot(d, normalize(vec3(0.35, 0.62, -0.7))) * 4.2, 2.0));
          float neb1 = sin(d.x * 7.0 + d.z * 5.0) * cos(d.y * 6.0 - d.x * 4.0) * 0.5 + 0.5;
          // Deep space is almost pure black. Keep only the faintest galactic
          // dust so bright stars, planets and black-hole rings dominate.
          vec3 spaceCol = vec3(0.00022, 0.0003, 0.00072);
          spaceCol += vec3(0.014, 0.005, 0.028) * mwBand * (0.35 + neb1 * 0.42);
          spaceCol += vec3(0.003, 0.008, 0.018) * mwBand * (1.0 - neb1) * 0.32;

          vec3 cell = floor(d * 185.0);
          float starHash = hash31(cell);
          float twinkle = 0.75 + 0.25 * sin(uTime * 2.8 + starHash * 90.0);
          float star = smoothstep(0.992, 0.9995, starHash) * twinkle * 1.45;
          vec3 cell2 = floor(d * 95.0 + 17.3);
          float brightHash = hash31(cell2);
          float brightStar = smoothstep(0.9955, 0.9998, brightHash) * 2.0;
          vec3 starTint = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.84, 0.72), fract(starHash * 31.7));
          spaceCol += starTint * (star + brightStar);

          col = mix(col, spaceCol, uSpaceAmt);
        }

        // Super Kamehameha Beam & Cosmic Blackout sky darkening (80% across Earth, Planets & Deep Space)
        if (uSuperBeamDarken > 0.01) {
          float dMask = clamp(uSuperBeamDarken, 0.0, 1.0);
          vec3 eclipseSky = vec3(0.008, 0.005, 0.016) + vec3(0.014, 0.02, 0.042) * (1.0 - smoothstep(0.0, 0.4, abs(h))) * (1.0 - uSpaceAmt * 0.75);
          col = mix(col, col * 0.14 + eclipseSky, dMask * 0.90);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -9999;
  scene.add(skyMesh);

  // Shared aurora borealis curtain layer: one low-cost cylinder shader covers
  // Horizon City, Procedural Earth, and every landable planetary surface.
  const auroraUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x34d399) },
    uColorB: { value: new THREE.Color(0x818cf8) },
    uOpacity: { value: 0.42 },
  };
  const auroraMat = new THREE.ShaderMaterial({
    uniforms: auroraUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float lowerFade = smoothstep(0.03, 0.22, vUv.y);
        float upperFade = 1.0 - smoothstep(0.62, 1.0, vUv.y);
        float ripple = 0.52 + 0.48 * sin(vUv.x * 31.4159 + uTime * 0.42
          + sin(vUv.y * 11.0 - uTime * 0.31) * 1.8);
        float fine = 0.55 + 0.45 * sin(vUv.x * 94.2478 - uTime * 0.72 + vUv.y * 17.0);
        float curtain = pow(ripple, 3.0) * (0.45 + 0.55 * fine);
        float vertical = lowerFade * upperFade;
        float alpha = curtain * vertical * uOpacity;
        if (alpha < 0.008) discard;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.08, 0.94, vUv.y));
        col += vec3(0.34, 0.55, 0.5) * pow(1.0 - vUv.y, 5.0) * 0.8;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const auroraMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1180, 1480, 420, 64, 1, true),
    auroraMat,
  );
  auroraMesh.name = 'aurora_borealis_root';
  auroraMesh.frustumCulled = false;
  auroraMesh.renderOrder = -9980;
  scene.add(auroraMesh);

  // Animated multi-tier reflective ocean plane surrounding all 5 islands
  const oceanUniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(PRESET_CONFIG.dusk.oceanDeep) },
    uShallowColor: { value: new THREE.Color(PRESET_CONFIG.dusk.oceanShallow) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.28, -0.6).normalize() },
    uSunColor: { value: new THREE.Color(PRESET_CONFIG.dusk.sunColor) },
    uSkyHorizon: { value: new THREE.Color(PRESET_CONFIG.dusk.horizonColor) },
    uSkyTop: { value: new THREE.Color(PRESET_CONFIG.dusk.topColor) },
    uWaterQuality: { value: 1.0 }, // 0 = standard, 1 = high, 2 = ultra
    uProceduralMode: { value: 0.0 },
  };

  const oceanSegs = isSoftwareGl ? 36 : 88;
  const oceanGeo = new THREE.PlaneGeometry(3600, 3600, oceanSegs, oceanSegs);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    vertexShader: `
      uniform float uTime;
      uniform float uWaterQuality;
      varying vec3 vWorldPos;
      varying float vWaveCrest;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float w1 = sin(wp.x * 0.032 + uTime * 1.45) * 0.26;
        float w2 = cos(wp.z * 0.038 - uTime * 1.18) * 0.22;
        float w3 = sin((wp.x + wp.z) * 0.055 + uTime * 2.1) * 0.14 * step(0.5, uWaterQuality);
        float w4 = cos((wp.x * 0.7 - wp.z * 0.85) * 0.095 - uTime * 2.65) * 0.09 * step(1.5, uWaterQuality);
        float h = w1 + w2 + w3 + w4;
        wp.y += h;
        vWaveCrest = h;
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
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyTop;
      uniform float uWaterQuality;
      uniform float uProceduralMode;
      varying vec3 vWorldPos;
      varying float vWaveCrest;

      float boxSdf(vec2 p, vec2 c, vec2 b) {
        vec2 d = abs(p - c) - b;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
      }

      float islandShoreDist(vec2 p) {
        float d0 = boxSdf(p, vec2(0.0, 0.0), vec2(246.0, 246.0));
        float d1 = boxSdf(p, vec2(510.0, 0.0), vec2(158.0, 224.0));
        float d2 = boxSdf(p, vec2(-510.0, 0.0), vec2(158.0, 224.0));
        float d3 = boxSdf(p, vec2(0.0, 485.0), vec2(228.0, 134.0));
        float d4 = boxSdf(p, vec2(0.0, -510.0), vec2(238.0, 158.0));
        return min(min(min(d0, d1), min(d2, d3)), d4);
      }

      float waveNoise(vec2 p, float t) {
        float w1 = sin(dot(p, vec2(1.73, 0.68)) + t * 1.45);
        float w2 = sin(dot(p, vec2(-1.12, 2.34)) - t * 1.28) * 0.72;
        float w3 = sin(dot(p, vec2(3.41, -2.18)) + t * 2.15 + w1 * 0.55) * 0.48;
        float w4 = cos(dot(p, vec2(-4.25, -3.62)) - t * 2.75 + w2 * 0.5) * 0.32;
        return (w1 + w2 + w3 + w4) * 0.42;
      }

      void main() {
        vec2 uv = vWorldPos.xz * 0.042;
        float t = uTime;
        float nx = 0.0;
        float nz = 0.0;

        if (uWaterQuality < 0.5) {
          float eps = 0.14;
          float h0 = waveNoise(uv * 0.85, t);
          float hx = waveNoise((uv + vec2(eps, 0.0)) * 0.85, t);
          float hz = waveNoise((uv + vec2(0.0, eps)) * 0.85, t);
          nx = (h0 - hx) * 1.05;
          nz = (h0 - hz) * 1.05;
        } else {
          float eps = 0.11;
          float h0 = waveNoise(uv, t);
          float hx = waveNoise(uv + vec2(eps, 0.0), t);
          float hz = waveNoise(uv + vec2(0.0, eps), t);
          if (uWaterQuality > 1.5) {
            h0 += waveNoise(uv * 2.35 + vec2(3.1, -1.7), t * 1.32) * 0.36;
            hx += waveNoise((uv + vec2(eps, 0.0)) * 2.35 + vec2(3.1, -1.7), t * 1.32) * 0.36;
            hz += waveNoise((uv + vec2(0.0, eps)) * 2.35 + vec2(3.1, -1.7), t * 1.32) * 0.36;
          }
          nx = (h0 - hx) * (uWaterQuality > 1.5 ? 2.1 : 1.5);
          nz = (h0 - hz) * (uWaterQuality > 1.5 ? 2.1 : 1.5);
        }

        float camDist = length(cameraPosition - vWorldPos);
        float normalFade = exp(-camDist * 0.0024);
        nx *= normalFade;
        nz *= normalFade;

        vec3 N = normalize(vec3(nx, 1.0, nz));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float ndv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndv, uWaterQuality > 1.5 ? 4.0 : 3.2);

        // Realistic sky reflection & subsurface deep-to-turquoise ocean body color
        vec3 R = reflect(-V, N);
        vec3 skyRefl = mix(uSkyHorizon, uSkyTop, clamp(pow(max(R.y, 0.0), 0.55), 0.0, 1.0));
        float shoreD = uWaterQuality > 0.5 && uProceduralMode < 0.5 ? max(0.0, islandShoreDist(vWorldPos.xz)) : 60.0;
        float coastalShallow = exp(-shoreD * 0.045);
        vec3 turquoise = mix(uShallowColor, vec3(0.12, 0.56, 0.62), uWaterQuality > 1.5 ? 0.45 : 0.22);
        vec3 waterBody = mix(uDeepColor, turquoise, clamp(coastalShallow * 0.78 + max(0.0, vWaveCrest * normalFade) * 0.35, 0.0, 1.0));
        vec3 base = mix(waterBody, skyRefl * 0.82 + uShallowColor * 0.28, clamp(fresnel * (uWaterQuality > 1.5 ? 0.92 : 0.75) + 0.08, 0.0, 0.95));

        // Crisp sun specular glitter road + wide sunset/moon sheen
        vec3 H = normalize(L + V);
        float ndh = max(dot(N, H), 0.0);
        float specDamp = 0.42 + 0.58 * normalFade;
        float broadSheen = pow(ndh, 24.0) * (uWaterQuality > 0.5 ? 0.32 : 0.16) * specDamp;
        float crispSparkle = pow(ndh, uWaterQuality > 1.5 ? 180.0 : 68.0) * (uWaterQuality > 1.5 ? 1.85 : 0.85) * normalFade;
        vec3 col = base + uSunColor * (broadSheen + crispSparkle);

        // Animated coastal surf foam & open-ocean wave whitecaps on High/Ultra water!
        if (uWaterQuality > 0.5) {
          float surfWave = sin(shoreD * 0.85 - t * 2.8 + waveNoise(uv * 2.0, t) * 2.2) * 0.5 + 0.5;
          float shoreFoam = uProceduralMode < 0.5
            ? smoothstep(11.0, 0.5, shoreD) * smoothstep(0.32, 0.86, surfWave + (1.0 - shoreD / 11.0) * 0.55)
            : 0.0;
          float crestFoam = uWaterQuality > 1.5 ? smoothstep(0.34, 0.66, vWaveCrest + waveNoise(uv * 3.2, t) * 0.22) * 0.28 : 0.0;
          float foamMask = clamp(shoreFoam * 0.78 + crestFoam, 0.0, 0.85);
          col = mix(col, vec3(0.86, 0.93, 0.98) * (0.65 + 0.35 * max(L.y, 0.25)), foamMask);
        }

        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(dist * 0.00072, 2.0));
        col = mix(col, mix(uShallowColor * 0.65, uSkyHorizon * 0.55, 0.45), clamp(fogAmt, 0.0, 0.82));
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
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 320;
    const d = 100;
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

  const rimLight = new THREE.DirectionalLight(0xc084fc, 0.36);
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

  const splashCount = 96;
  const splashGeo = new THREE.RingGeometry(0.08, 0.24, 12);
  splashGeo.rotateX(-Math.PI / 2);
  const splashPhases = new Float32Array(splashCount);
  const splashPhaseAttr = new THREE.InstancedBufferAttribute(splashPhases, 1);
  splashGeo.setAttribute('aPhase', splashPhaseAttr);
  const splashUniforms = {
    uOpacity: { value: 0 },
    uColor: { value: new THREE.Color(0xd8ecff) },
  };
  const splashMat = new THREE.ShaderMaterial({
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float aPhase;
      varying float vPhase;
      varying float vRad;
      void main() {
        vPhase = aPhase;
        vRad = length(position.xz);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying float vPhase;
      varying float vRad;
      void main() {
        float fadeIn = smoothstep(0.0, 0.14, vPhase);
        float fadeOut = 1.0 - smoothstep(0.28, 1.0, vPhase);
        float softRing = smoothstep(0.08, 0.13, vRad) * (1.0 - smoothstep(0.19, 0.24, vRad));
        float alpha = fadeIn * fadeOut * fadeOut * softRing * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  const splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, splashCount);
  splashMesh.frustumCulled = false;
  splashMesh.visible = false;
  const splashData = new Float32Array(splashCount * 3); // ox, oz, phase
  for (let i = 0; i < splashCount; i++) {
    splashData[i * 3] = (Math.random() - 0.5) * 52;
    splashData[i * 3 + 1] = (Math.random() - 0.5) * 52;
    const initPh = Math.random();
    splashData[i * 3 + 2] = initPh;
    splashPhases[i] = initPh;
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

  // 3b. Heavy Rain Gust Sheets + Blowing Squall Spray Curtains (active in heavy rain & thunderstorms)
  const heavyRainCount = 850;
  const heavyRainGeo = new THREE.CylinderGeometry(0.014, 0.009, 2.35, 4);
  const heavyRainMat = new THREE.MeshBasicMaterial({
    color: 0xbfe0ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const heavyRainMesh = new THREE.InstancedMesh(heavyRainGeo, heavyRainMat, heavyRainCount);
  heavyRainMesh.frustumCulled = false;
  heavyRainMesh.visible = false;
  const heavyRainOffsets = new Float32Array(heavyRainCount * 3);
  const heavyRainSpeeds = new Float32Array(heavyRainCount);
  for (let i = 0; i < heavyRainCount; i++) {
    let rx = (Math.random() - 0.5) * 108;
    let rz = (Math.random() - 0.5) * 108;
    if (rx * rx + rz * rz < 42) {
      rx += rx >= 0 ? 7.0 : -7.0;
    }
    heavyRainOffsets[i * 3] = rx;
    heavyRainOffsets[i * 3 + 1] = Math.random() * 64;
    heavyRainOffsets[i * 3 + 2] = rz;
    heavyRainSpeeds[i] = 56 + Math.random() * 26;
  }
  scene.add(heavyRainMesh);

  const rainSprayCount = 40;
  const rainSprayMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    color: 0xc2d8f0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const rainSprayMesh = new THREE.InstancedMesh(mistGeo, rainSprayMat, rainSprayCount);
  rainSprayMesh.frustumCulled = false;
  rainSprayMesh.visible = false;
  const rainSprayData = new Float32Array(rainSprayCount * 4); // ox, oy, oz, scale
  for (let i = 0; i < rainSprayCount; i++) {
    let sx = (Math.random() - 0.5) * 120;
    let sz = (Math.random() - 0.5) * 120;
    if (sx * sx + sz * sz < 100) sx += sx >= 0 ? 11 : -11;
    rainSprayData[i * 4] = sx;
    rainSprayData[i * 4 + 1] = 3.0 + Math.random() * 24;
    rainSprayData[i * 4 + 2] = sz;
    rainSprayData[i * 4 + 3] = 0.9 + Math.random() * 1.1;
  }
  scene.add(rainSprayMesh);

  // Earth-only clear-air wind streaks, preallocated and budget-sized.
  const earthWindCount = isSoftwareGl ? 14 : 28;
  const earthWindGeo = new THREE.CylinderGeometry(0.025, 0.012, 10, 3);
  earthWindGeo.rotateZ(Math.PI / 2);
  const earthWindMat = new THREE.MeshBasicMaterial({
    color: 0xd9f3ff,
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const earthWindMesh = new THREE.InstancedMesh(earthWindGeo, earthWindMat, earthWindCount);
  earthWindMesh.name = 'earth_wind_streaks';
  earthWindMesh.frustumCulled = false;
  earthWindMesh.visible = false;
  const earthWindData = new Float32Array(earthWindCount * 4);
  for (let i = 0; i < earthWindCount; i++) {
    earthWindData[i * 4] = (Math.random() - 0.5) * 130;
    earthWindData[i * 4 + 1] = 2.5 + Math.random() * 28;
    earthWindData[i * 4 + 2] = (Math.random() - 0.5) * 130;
    earthWindData[i * 4 + 3] = 18 + Math.random() * 26;
  }
  scene.add(earthWindMesh);

  // 3c. Dynamic Cosmic Dust Storms & Interplanetary Micrometeorite Streaks (Space & Alien Dusty Worlds)
  const cosmicDustCount = 520;
  const cosmicDustGeo = new THREE.IcosahedronGeometry(0.28, 0);
  const cosmicDustMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const cosmicDustMesh = new THREE.InstancedMesh(cosmicDustGeo, cosmicDustMat, cosmicDustCount);
  cosmicDustMesh.frustumCulled = false;
  cosmicDustMesh.visible = false;
  const cosmicDustData = new Float32Array(cosmicDustCount * 4); // ox, oy, oz, phase/size
  const cosmicColorPalette = [
    new THREE.Color(0x7dd3fc),
    new THREE.Color(0xc084fc),
    new THREE.Color(0xfbbf24),
    new THREE.Color(0xfb7185),
    new THREE.Color(0xe2e8f0),
  ];
  for (let i = 0; i < cosmicDustCount; i++) {
    let dx = (Math.random() - 0.5) * 170;
    let dy = (Math.random() - 0.5) * 110;
    let dz = (Math.random() - 0.5) * 170;
    if (dx * dx + dy * dy + dz * dz < 64) {
      dx += dx >= 0 ? 9 : -9;
    }
    cosmicDustData[i * 4] = dx;
    cosmicDustData[i * 4 + 1] = dy;
    cosmicDustData[i * 4 + 2] = dz;
    cosmicDustData[i * 4 + 3] = 0.55 + Math.random() * 1.55;
    cosmicDustMesh.setColorAt(i, cosmicColorPalette[i % cosmicColorPalette.length]);
  }
  if (cosmicDustMesh.instanceColor) cosmicDustMesh.instanceColor.needsUpdate = true;
  scene.add(cosmicDustMesh);

  const cosmicStreakCount = 260;
  const cosmicStreakGeo = new THREE.CylinderGeometry(0.022, 0.012, 3.8, 4);
  cosmicStreakGeo.rotateZ(Math.PI / 2); // Align along X-axis wind vector before yaw/pitch orient
  const cosmicStreakMat = new THREE.MeshBasicMaterial({
    color: 0xd8b4fe,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const cosmicStreakMesh = new THREE.InstancedMesh(cosmicStreakGeo, cosmicStreakMat, cosmicStreakCount);
  cosmicStreakMesh.frustumCulled = false;
  cosmicStreakMesh.visible = false;
  const cosmicStreakData = new Float32Array(cosmicStreakCount * 4); // ox, oy, oz, speed
  for (let i = 0; i < cosmicStreakCount; i++) {
    let sx = (Math.random() - 0.5) * 150;
    let sy = (Math.random() - 0.5) * 90;
    let sz = (Math.random() - 0.5) * 150;
    if (sx * sx + sy * sy + sz * sz < 49) sx += sx >= 0 ? 8 : -8;
    cosmicStreakData[i * 4] = sx;
    cosmicStreakData[i * 4 + 1] = sy;
    cosmicStreakData[i * 4 + 2] = sz;
    cosmicStreakData[i * 4 + 3] = 36 + Math.random() * 44;
  }
  scene.add(cosmicStreakMesh);

  // 3.5 Seamless Volumetric FBM Shader Cloud Decks (Y = 195m & Y = 255m — ZERO polygonal oval chunks!)
  const cloudDeckGeo = new THREE.PlaneGeometry(3600, 3600, 1, 1);
  cloudDeckGeo.rotateX(-Math.PI / 2);

  const createCloudDeckMaterial = (layerScale: number, layerHeightBias: number) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFocusOffset: { value: new THREE.Vector2(0, 0) },
        uCloudColor: { value: new THREE.Color(0xf6d8d2) },
        uShadowColor: { value: new THREE.Color(0x45355c) },
        uStormAmt: { value: 0 },
        uOpacity: { value: 0.78 },
        uScale: { value: layerScale },
        uBias: { value: layerHeightBias },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: `
        varying vec2 vLocalXZ;
        void main() {
          vLocalXZ = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec2 uFocusOffset;
        uniform vec3 uCloudColor;
        uniform vec3 uShadowColor;
        uniform float uStormAmt;
        uniform float uOpacity;
        uniform float uScale;
        uniform float uBias;
        varying vec2 vLocalXZ;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2D(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbm4(vec2 p) {
          float sum = 0.0;
          float amp = 0.52;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            sum += noise2D(p) * amp;
            p = rot * p * 2.07;
            amp *= 0.48;
          }
          return sum;
        }

        void main() {
          vec2 worldXZ = (vLocalXZ + uFocusOffset) * uScale;
          vec2 wind = vec2(uTime * 0.016, uTime * 0.007);
          float warp = fbm4(worldXZ * 0.65 - wind * 0.5);
          float n = fbm4(worldXZ + wind + warp * 0.55);

          float cover = clamp(0.46 - uStormAmt * 0.16 + uBias, 0.15, 0.65);
          float density = smoothstep(cover, cover + 0.34, n);
          if (density < 0.01) discard;

          float radialFade = 1.0 - smoothstep(780.0, 1740.0, length(vLocalXZ));
          float rim = smoothstep(cover + 0.05, cover + 0.42, fbm4(worldXZ + wind + vec2(0.18, 0.14)));
          vec3 col = mix(uShadowColor, uCloudColor, clamp(rim * 0.92 + 0.15, 0.0, 1.0));
          col = mix(col, uShadowColor * 0.68, uStormAmt * 0.52);

          float alpha = density * radialFade * uOpacity * (0.72 + uStormAmt * 0.2);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
        }
      `,
    });

  const cloudDeckLowMat = createCloudDeckMaterial(0.0044, 0.0);
  const cloudDeckHighMat = createCloudDeckMaterial(0.0029, 0.05);
  const cloudDeckLow = new THREE.Mesh(cloudDeckGeo, cloudDeckLowMat);
  cloudDeckLow.position.set(0, 196, 0);
  cloudDeckLow.frustumCulled = false;
  const cloudDeckHigh = new THREE.Mesh(cloudDeckGeo, cloudDeckHighMat);
  cloudDeckHigh.position.set(0, 256, 0);
  cloudDeckHigh.frustumCulled = false;
  scene.add(cloudDeckLow, cloudDeckHigh);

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
  let planetaryOverride: PlanetarySurfaceSpec | null = null;
  let prevFlash = 0;
  let activeRainCount = rainCount;
  let activeSplashCount = splashCount;
  let activeMistCount = mistCount;
  let activeHeavyRainCount = heavyRainCount;
  let activeRainSprayCount = rainSprayCount;
  let activeCosmicDustCount = cosmicDustCount;
  let activeCosmicStreakCount = cosmicStreakCount;
  let baseQualityPreset: QualityPreset = 'high';
  let particleBudgetScale = 1.0;
  let cloudsEnabled = true;

  const applyParticleCounts = () => {
    const qMult =
      baseQualityPreset === 'low'
        ? 0.35
        : baseQualityPreset === 'medium'
          ? 0.65
          : baseQualityPreset === 'high'
            ? 0.82
            : 1.0;
    const totalMult = Math.max(0.22, Math.min(1.0, qMult * particleBudgetScale));
    activeRainCount = Math.max(120, Math.round(rainCount * totalMult));
    activeSplashCount = Math.max(16, Math.round(splashCount * totalMult));
    activeMistCount = Math.max(8, Math.round(mistCount * totalMult));
    activeHeavyRainCount = Math.max(100, Math.round(heavyRainCount * totalMult));
    activeRainSprayCount = Math.max(8, Math.round(rainSprayCount * totalMult));
    activeCosmicDustCount = Math.max(90, Math.round(cosmicDustCount * totalMult));
    activeCosmicStreakCount = Math.max(48, Math.round(cosmicStreakCount * totalMult));

    rainMesh.count = activeRainCount;
    splashMesh.count = activeSplashCount;
    mistMesh.count = activeMistCount;
    heavyRainMesh.count = activeHeavyRainCount;
    rainSprayMesh.count = activeRainSprayCount;
    cosmicDustMesh.count = activeCosmicDustCount;
    cosmicStreakMesh.count = activeCosmicStreakCount;
  };

  const setQuality = (quality: QualityPreset) => {
    baseQualityPreset = quality;
    cloudsEnabled = true;
    if (quality === 'low') {
      sunLight.castShadow = false;
    } else if (quality === 'medium') {
      if (!isSoftwareGl) {
        sunLight.castShadow = true;
        const d = 80;
        sunLight.shadow.camera.left = -d;
        sunLight.shadow.camera.right = d;
        sunLight.shadow.camera.top = d;
        sunLight.shadow.camera.bottom = -d;
        sunLight.shadow.camera.updateProjectionMatrix();
      }
    } else if (quality === 'high') {
      if (!isSoftwareGl) {
        sunLight.castShadow = true;
        const d = 105;
        sunLight.shadow.camera.left = -d;
        sunLight.shadow.camera.right = d;
        sunLight.shadow.camera.top = d;
        sunLight.shadow.camera.bottom = -d;
        sunLight.shadow.camera.updateProjectionMatrix();
      }
    } else {
      if (!isSoftwareGl) {
        sunLight.castShadow = true;
        const d = 145;
        sunLight.shadow.camera.left = -d;
        sunLight.shadow.camera.right = d;
        sunLight.shadow.camera.top = d;
        sunLight.shadow.camera.bottom = -d;
        sunLight.shadow.camera.updateProjectionMatrix();
      }
    }
    applyParticleCounts();
  };

  const setParticleBudgetScale = (scale: number) => {
    particleBudgetScale = Number.isFinite(scale) ? Math.max(0.35, Math.min(1.25, scale)) : 1.0;
    applyParticleCounts();
  };

  const setWaterQuality = (wq: WaterQuality) => {
    oceanUniforms.uWaterQuality.value = wq === 'ultra' ? 2.0 : wq === 'high' ? 1.0 : 0.0;
  };

  const setPlanetaryAtmosphereOverride = (spec: PlanetarySurfaceSpec | null) => {
    planetaryOverride = spec;
    if (!spec) {
      const cfg = PRESET_CONFIG[currentPreset];
      skyUniforms.uTopColor.value.setHex(cfg.topColor);
      skyUniforms.uHorizonColor.value.setHex(cfg.horizonColor);
      skyUniforms.uBottomColor.value.setHex(cfg.bottomColor);
      skyUniforms.uSunColor.value.setHex(cfg.sunColor);
      baseFogColor.setHex(cfg.fogColor);
      fogExp.color.copy(baseFogColor);
      fogExp.density = cfg.fogDensity;
      skyUniforms.uFogAmt.value = 0;
      skyUniforms.uFogColor.value.copy(baseFogColor);
      auroraUniforms.uColorA.value.setHex(cfg.horizonColor);
      auroraUniforms.uColorB.value.setHex(cfg.sunColor);
      return;
    }
    skyUniforms.uTopColor.value.setHex(spec.skyTop);
    skyUniforms.uHorizonColor.value.setHex(spec.skyHorizon);
    skyUniforms.uBottomColor.value.setHex(spec.skyBottom);
    skyUniforms.uSunColor.value.setHex(spec.sunColor);
    baseFogColor.setHex(spec.fogColor);
    fogExp.color.copy(baseFogColor);
    fogExp.density = spec.fogDensity;
    skyUniforms.uFogAmt.value = spec.hasAtmosphere ? 0.58 : 0.08;
    skyUniforms.uFogColor.value.copy(baseFogColor);
    auroraUniforms.uColorA.value.setHex(spec.skyHorizon);
    auroraUniforms.uColorB.value.setHex(spec.sunColor);
    auroraUniforms.uOpacity.value = 0.18 + spec.variant.auroraIntensity * 0.5;
    sunLight.color.setHex(spec.sunColor);
    sunLight.intensity = spec.sunIntensity;
    hemiLight.color.setHex(spec.hemiSky);
    hemiLight.groundColor.setHex(spec.hemiGround);
    hemiLight.intensity = 0.78;
    cloudDeckLowMat.uniforms.uCloudColor.value.setHex(spec.skyHorizon);
    cloudDeckLowMat.uniforms.uShadowColor.value.setHex(spec.skyTop);
    cloudDeckHighMat.uniforms.uCloudColor.value.setHex(spec.skyHorizon);
    cloudDeckHighMat.uniforms.uShadowColor.value.setHex(spec.skyBottom);
  };

  const setPreset = (
    preset: AtmospherePreset,
    wetMaterials: THREE.MeshStandardMaterial[],
    emissiveMaterials: THREE.MeshStandardMaterial[],
  ) => {
    currentPreset = preset;
    const cfg = PRESET_CONFIG[preset];
    auroraUniforms.uColorA.value.setHex(cfg.horizonColor);
    auroraUniforms.uColorB.value.setHex(preset === 'night_rain' ? 0x818cf8 : cfg.sunColor);
    auroraUniforms.uOpacity.value = preset === 'night_rain' ? 0.52 : 0.3;

    skyUniforms.uTopColor.value.setHex(cfg.topColor);
    skyUniforms.uHorizonColor.value.setHex(cfg.horizonColor);
    skyUniforms.uBottomColor.value.setHex(cfg.bottomColor);
    skyUniforms.uSunColor.value.setHex(cfg.sunColor);
    skyUniforms.uSunDir.value.set(...cfg.sunDir).normalize();

    oceanUniforms.uDeepColor.value.setHex(cfg.oceanDeep);
    oceanUniforms.uShallowColor.value.setHex(cfg.oceanShallow);
    oceanUniforms.uSunColor.value.setHex(cfg.sunColor);
    oceanUniforms.uSunDir.value.set(...cfg.sunDir).normalize();
    oceanUniforms.uSkyHorizon.value.setHex(cfg.horizonColor);
    oceanUniforms.uSkyTop.value.setHex(cfg.topColor);

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    // Tint volumetric FBM cloud decks per time-of-day
    if (preset === 'dusk') {
      cloudDeckLowMat.uniforms.uCloudColor.value.setHex(0xf6d8d2);
      cloudDeckLowMat.uniforms.uShadowColor.value.setHex(0x45355c);
      cloudDeckHighMat.uniforms.uCloudColor.value.setHex(0xffc9b8);
      cloudDeckHighMat.uniforms.uShadowColor.value.setHex(0x3a2c4f);
    } else if (preset === 'night_rain') {
      cloudDeckLowMat.uniforms.uCloudColor.value.setHex(0x7084ab);
      cloudDeckLowMat.uniforms.uShadowColor.value.setHex(0x161f38);
      cloudDeckHighMat.uniforms.uCloudColor.value.setHex(0x556891);
      cloudDeckHighMat.uniforms.uShadowColor.value.setHex(0x10172b);
    } else {
      cloudDeckLowMat.uniforms.uCloudColor.value.setHex(0xfafcff);
      cloudDeckLowMat.uniforms.uShadowColor.value.setHex(0x88a8cc);
      cloudDeckHighMat.uniforms.uCloudColor.value.setHex(0xffffff);
      cloudDeckHighMat.uniforms.uShadowColor.value.setHex(0x9ab8db);
    }

    // Cinematic silhouette rim bounce tailored per time-of-day
    if (preset === 'dusk') {
      rimLight.color.setHex(0xd946ef);
      rimLight.intensity = 0.72;
    } else if (preset === 'night_rain') {
      rimLight.color.setHex(0x60a5fa);
      rimLight.intensity = 0.85;
    } else {
      rimLight.color.setHex(0x93c5fd);
      rimLight.intensity = 0.45;
    }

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

  let userRenderDistance = 960;
  const setRenderDistance = (dist: number) => {
    userRenderDistance = Math.max(320, Math.min(100000, dist));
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
    inSpace = false,
    superBeamDarken = 0,
    proceduralEarthMode = false,
    cosmicDarknessBoost = 0,
  ) => {
    const cfg = PRESET_CONFIG[currentPreset];
    const spaceBlend = inSpace ? 1 : THREE.MathUtils.clamp((focusY - 260) / 360, 0, 1);
    const beamEclipse = THREE.MathUtils.clamp(superBeamDarken, 0, 1);
    const blackoutAmt = THREE.MathUtils.clamp(cosmicDarknessBoost, 0, 0.94);
    const totalSkyDarken = Math.min(1, Math.max(beamEclipse, blackoutAmt));
    const distFogScale = Math.min(1.0, Math.pow(960 / Math.max(600, userRenderDistance), 0.72));

    skyMesh.position.set(focusX, focusY, focusZ);
    skyMesh.scale.setScalar(1);
    skyUniforms.uTime.value = elapsed;
    skyUniforms.uStormAmt.value = inSpace || planetaryOverride ? 0 : Math.max(weather.stormIntensity, weather.rainIntensity * 0.45);
    skyUniforms.uLightningFlash.value = inSpace || planetaryOverride ? 0 : weather.lightningFlash;
    skyUniforms.uSpaceAmt.value = spaceBlend;
    skyUniforms.uSuperBeamDarken.value = totalSkyDarken;
    oceanMesh.visible = !inSpace && !planetaryOverride;
    oceanUniforms.uProceduralMode.value = proceduralEarthMode ? 1.0 : 0.0;
    if (proceduralEarthMode) {
      oceanMesh.position.set(focusX, -0.08, focusZ);
    } else {
      oceanMesh.position.set(0, OCEAN_SURFACE_Y, 0);
    }
    oceanUniforms.uTime.value = elapsed;

    const updateCosmicDustSystem = (
      mode: 'space' | 'planet',
      tintHex: number,
      intensity: number,
      windDirAngle: number,
    ) => {
      const surgeWave = 0.5 + 0.5 * Math.sin(elapsed * 0.22 + Math.cos(elapsed * 0.09) * 1.4);
      const stormPower = Math.max(0.18, Math.min(1.0, intensity * (0.55 + surgeWave * 0.65)));
      const dirX = Math.cos(windDirAngle);
      const dirZ = Math.sin(windDirAngle);
      const dustSpeed = mode === 'space' ? 14 + stormPower * 34 : 18 + stormPower * 28;
      const streakSpeed = mode === 'space' ? 54 + stormPower * 88 : 42 + stormPower * 65;

      cosmicDustMesh.visible = true;
      cosmicDustMat.opacity = (mode === 'space' ? 0.14 : 0.44) * stormPower;
      for (let i = 0; i < activeCosmicDustCount; i++) {
        const idx4 = i * 4;
        const swirl = Math.sin(elapsed * 0.55 + i * 0.37) * 2.4;
        let ox = cosmicDustData[idx4] + (dirX * dustSpeed + swirl * 0.35) * dt;
        let oy = cosmicDustData[idx4 + 1] + (Math.cos(elapsed * 0.7 + i * 0.5) * (2.5 + stormPower * 4.5)) * dt;
        let oz = cosmicDustData[idx4 + 2] + (dirZ * dustSpeed - swirl * 0.35) * dt;
        if (ox > 85) ox -= 170;
        else if (ox < -85) ox += 170;
        if (oz > 85) oz -= 170;
        else if (oz < -85) oz += 170;
        if (oy > 55) oy -= 110;
        else if (oy < -55) oy += 110;
        cosmicDustData[idx4] = ox;
        cosmicDustData[idx4 + 1] = oy;
        cosmicDustData[idx4 + 2] = oz;

        const baseScale = cosmicDustData[idx4 + 3] * (mode === 'space' ? 0.85 + stormPower * 0.75 : 1.05 + stormPower * 0.9);
        dummy.position.set(focusX + ox, focusY + oy, focusZ + oz);
        dummy.rotation.set(elapsed * 0.6 + i, elapsed * 0.4 + i * 0.2, 0);
        dummy.scale.setScalar(baseScale);
        dummy.updateMatrix();
        cosmicDustMesh.setMatrixAt(i, dummy.matrix);
      }
      cosmicDustMesh.instanceMatrix.needsUpdate = true;

      const showStreaks = stormPower > 0.24;
      cosmicStreakMesh.visible = showStreaks;
      if (showStreaks) {
        cosmicStreakMat.color.setHex(tintHex);
        cosmicStreakMat.opacity = (mode === 'space' ? 0.2 : 0.48) * stormPower;
        const streakStretch = 0.85 + stormPower * 1.45;
        for (let i = 0; i < activeCosmicStreakCount; i++) {
          const idx4 = i * 4;
          const spd = cosmicStreakData[idx4 + 3] * (streakSpeed / 65);
          let sx = cosmicStreakData[idx4] + dirX * spd * dt;
          let sy = cosmicStreakData[idx4 + 1] - (mode === 'planet' ? 6.5 * dt : 0);
          let sz = cosmicStreakData[idx4 + 2] + dirZ * spd * dt;
          if (sx > 75) sx -= 150;
          else if (sx < -75) sx += 150;
          if (sz > 75) sz -= 150;
          else if (sz < -75) sz += 150;
          if (sy > 45) sy -= 90;
          else if (sy < -45) sy += 90;
          cosmicStreakData[idx4] = sx;
          cosmicStreakData[idx4 + 1] = sy;
          cosmicStreakData[idx4 + 2] = sz;
          dummy.position.set(focusX + sx, focusY + sy, focusZ + sz);
          dummy.rotation.set(0, -windDirAngle, mode === 'planet' ? -0.14 : 0.05 * Math.sin(i));
          dummy.scale.set(streakStretch, 1, 1);
          dummy.updateMatrix();
          cosmicStreakMesh.setMatrixAt(i, dummy.matrix);
        }
        cosmicStreakMesh.instanceMatrix.needsUpdate = true;
      }
    };

    // Landed on an alien NASA planet or exoplanet: use its authentic sky, gravity, fog & atmospheric clouds
    if (planetaryOverride) {
      auroraMesh.visible = true;
      auroraMesh.position.set(focusX, focusY + 230, focusZ);
      auroraUniforms.uTime.value = elapsed;
      earthWindMesh.visible = false;
      skyUniforms.uSpaceAmt.value = THREE.MathUtils.clamp((focusY - 620) / 320, 0, 1);
      fogExp.color.copy(baseFogColor);
      const pAltFade = 1 - THREE.MathUtils.clamp((focusY - 560) / 360, 0, 1);
      fogExp.density = planetaryOverride.fogDensity * distFogScale * pAltFade;
      skyUniforms.uFogAmt.value = (planetaryOverride.hasAtmosphere ? 0.58 : 0.08) * pAltFade;
      skyUniforms.uFogColor.value.copy(baseFogColor);
      const pDay = planetaryOverride.daylightFactor ?? 1.0;
      sunLight.color.setHex(planetaryOverride.sunColor);
      sunLight.intensity = planetaryOverride.sunIntensity * (1 - beamEclipse * 0.80);
      sunLight.position.set(focusX + 180, focusY + 210, focusZ - 140);
      sunLight.target.position.set(focusX, focusY, focusZ);
      sunLight.target.updateMatrixWorld();
      hemiLight.color.setHex(planetaryOverride.hemiSky);
      hemiLight.groundColor.setHex(planetaryOverride.hemiGround);
      hemiLight.intensity = (0.03 + 0.75 * pDay) * (1 - beamEclipse * 0.80);
      rainMesh.visible = false;
      heavyRainMesh.visible = false;
      rainSprayMesh.visible = false;
      splashMesh.visible = false;
      mistMesh.visible = false;
      boltLine.visible = false;
      boltGlowMesh.visible = false;
      if (
        planetaryOverride.rainKind === 'dust' ||
        planetaryOverride.rainKind === 'ash' ||
        planetaryOverride.rainKind === 'acid'
      ) {
        updateCosmicDustSystem(
          'planet',
          planetaryOverride.skyHorizon,
          0.78,
          elapsed * 0.04 + 0.65,
        );
      } else if (
        planetaryOverride.rainKind === 'diamond' ||
        planetaryOverride.rainKind === 'methane' ||
        planetaryOverride.rainKind === 'snow'
      ) {
        updateCosmicDustSystem(
          'planet',
          planetaryOverride.sunColor,
          0.52,
          elapsed * 0.03 + 1.1,
        );
      } else {
        cosmicDustMesh.visible = false;
        cosmicStreakMesh.visible = false;
      }
      const pCloudFade = planetaryOverride.hasAtmosphere ? 1 - THREE.MathUtils.clamp((focusY - 660) / 260, 0, 1) : 0;
      cloudDeckLow.visible = cloudsEnabled && pCloudFade > 0.02;
      cloudDeckHigh.visible = cloudsEnabled && pCloudFade > 0.02;
      if (cloudDeckLow.visible) {
        cloudDeckLow.position.set(focusX, 285, focusZ);
        cloudDeckHigh.position.set(focusX, 375, focusZ);
        cloudDeckLowMat.uniforms.uTime.value = elapsed;
        cloudDeckLowMat.uniforms.uFocusOffset.value.set(focusX, focusZ);
        cloudDeckLowMat.uniforms.uOpacity.value = (0.14 + 0.54 * pDay) * pCloudFade;
        cloudDeckHighMat.uniforms.uTime.value = elapsed * 1.15;
        cloudDeckHighMat.uniforms.uFocusOffset.value.set(focusX, focusZ);
        cloudDeckHighMat.uniforms.uOpacity.value = (0.1 + 0.42 * pDay) * pCloudFade;
      }
      return;
    }

    // In deep space: realistic dark space shadows + Super ALT 80% darken + destruction blackout
    if (inSpace) {
      auroraMesh.visible = false;
      earthWindMesh.visible = false;
      const spaceDim = Math.max(0.06, (1 - beamEclipse * 0.80) * (1 - blackoutAmt * 0.84));
      fogExp.density = 0;
      sunLight.color.setHex(0xfff4df);
      sunLight.intensity = 2.05 * spaceDim;
      sunLight.position.set(focusX - 800, focusY + 420, focusZ - 1200);
      sunLight.target.position.set(focusX, focusY, focusZ);
      sunLight.target.updateMatrixWorld();
      hemiLight.color.setHex(0x8aa8f8);
      hemiLight.groundColor.setHex(0x030208);
      hemiLight.intensity = 0.016 * spaceDim;
      rimLight.intensity = 0.18 * spaceDim;
      rainMesh.visible = false;
      heavyRainMesh.visible = false;
      rainSprayMesh.visible = false;
      splashMesh.visible = false;
      mistMesh.visible = false;
      cloudDeckLow.visible = false;
      cloudDeckHigh.visible = false;
      boltLine.visible = false;
      boltGlowMesh.visible = false;
      scene.environmentIntensity = 0.08 * spaceDim;
      updateCosmicDustSystem('space', 0x8b7bb5, 0.22 * spaceDim, elapsed * 0.035 + cameraYaw * 0.15);
      return;
    }

    cosmicDustMesh.visible = false;
    cosmicStreakMesh.visible = false;

    // Earth/Horizon City aurora + clear-air wind streaks.
    auroraMesh.visible = true;
    auroraMesh.position.set(focusX, focusY + 230, focusZ);
    auroraUniforms.uTime.value = elapsed;
    auroraUniforms.uOpacity.value =
      (currentPreset === 'night_rain' ? 0.6 : 0.28) *
      (1 - THREE.MathUtils.clamp((focusY - 300) / 420, 0, 1));
    const earthWindActive = focusY < 180;
    earthWindMesh.visible = earthWindActive;
    if (earthWindActive) {
      const windDir = cameraYaw + 0.4;
      const drift = (18 + weather.windStrength * 26) * dt;
      for (let i = 0; i < earthWindCount; i++) {
        const i4 = i * 4;
        let ox = earthWindData[i4] + Math.cos(windDir) * drift;
        let oz = earthWindData[i4 + 2] + Math.sin(windDir) * drift;
        if (ox > 75) ox -= 150;
        if (ox < -75) ox += 150;
        if (oz > 75) oz -= 150;
        if (oz < -75) oz += 150;
        earthWindData[i4] = ox;
        earthWindData[i4 + 2] = oz;
        dummy.position.set(focusX + ox, earthWindData[i4 + 1], focusZ + oz);
        dummy.rotation.set(0, -windDir, 0);
        dummy.scale.set(1, 0.7, 0.7);
        dummy.updateMatrix();
        earthWindMesh.setMatrixAt(i, dummy.matrix);
      }
      earthWindMesh.instanceMatrix.needsUpdate = true;
    }

    // Trigger fresh jagged lightning bolt geometry at start of each storm flash
    if (weather.lightningFlash > 0.78 && prevFlash <= 0.78) {
      regenerateBolt(focusX, focusZ, cameraYaw);
    }
    prevFlash = weather.lightningFlash;

    const showBolt = weather.lightningFlash > 0.14 && spaceBlend < 0.7;
    boltLine.visible = showBolt;
    boltGlowMesh.visible = showBolt;
    if (showBolt) {
      const flicker = 0.7 + Math.sin(elapsed * 95) * 0.3;
      boltMat.opacity = Math.min(1, weather.lightningFlash * 1.25 * flicker);
      boltGlowMat.opacity = weather.lightningFlash * 0.42 * flicker;
    }

    // Dynamic lighting modulation for overcast fog, rain, storm flash, and 80% Super Beam sky eclipse
    const overcastDim = (1 - weather.stormIntensity * 0.45 - weather.fogIntensity * 0.22) * (1 - beamEclipse * 0.80);
    const flashBoost = weather.lightningFlash * 3.4;
    sunLight.intensity = cfg.sunIntensity * overcastDim + flashBoost;
    hemiLight.intensity = cfg.hemiIntensity * (1 - weather.stormIntensity * 0.22) * (1 - beamEclipse * 0.80) + weather.lightningFlash * 1.4;
    rimLight.intensity = 0.65 * (1 - beamEclipse * 0.70);
    sunLight.position.set(focusX + cfg.sunDir[0], focusY + cfg.sunDir[1], focusZ + cfg.sunDir[2]);
    sunLight.target.position.set(focusX, focusY, focusZ);
    sunLight.target.updateMatrixWorld();

    // Dynamic exponential fog density & color blend (thins out smoothly in stratosphere & high renderDistance)
    workColor.copy(baseFogColor);
    if (weather.fogIntensity > 0.02) {
      workColor.lerp(mistFogColor, weather.fogIntensity * (currentPreset === 'night_rain' ? 0.35 : 0.68));
    }
    if (weather.stormIntensity > 0.02) {
      workColor.lerp(stormFogColor, weather.stormIntensity * 0.65);
    }
    if (beamEclipse > 0.02) {
      workColor.lerp(new THREE.Color(0x060312), beamEclipse * 0.76);
    }
    if (weather.lightningFlash > 0.05) {
      workColor.lerp(new THREE.Color(0xcbdfff), weather.lightningFlash * 0.38);
    }
    fogExp.color.copy(workColor);
    skyUniforms.uFogAmt.value = weather.fogIntensity;
    skyUniforms.uFogColor.value.copy(workColor);
    const altitudeFogAtten = 1 - THREE.MathUtils.clamp((focusY - 190) / 340, 0, 1);
    fogExp.density =
      (cfg.fogDensity * distFogScale +
        weather.fogIntensity * 0.0052 * Math.max(0.35, distFogScale) +
        weather.rainIntensity * 0.0014 * Math.max(0.35, distFogScale) +
        weather.stormIntensity * 0.0018 * Math.max(0.35, distFogScale)) *
      altitudeFogAtten;

    // Wet glossy asphalt reaction during rain/storm
    if (wetMaterials && wetMaterials.length > 0) {
      const targetRough = THREE.MathUtils.lerp(cfg.asphaltRough, 0.24, Math.min(1, weather.rainIntensity * 1.15));
      for (const m of wetMaterials) {
        m.roughness = targetRough;
      }
    }

    // Seamless Volumetric FBM Shader Cloud Decks (fade smoothly as Cel breaks into Space!)
    const cloudFade = 1 - THREE.MathUtils.clamp((focusY - 460) / 170, 0, 1);
    const showClouds = cloudsEnabled && cloudFade > 0.02;
    cloudDeckLow.visible = showClouds;
    cloudDeckHigh.visible = showClouds;
    if (showClouds) {
      const windMul = 1 + weather.windStrength * 0.85;
      cloudDeckLow.position.set(focusX, 196, focusZ);
      cloudDeckHigh.position.set(focusX, 256, focusZ);
      cloudDeckLowMat.uniforms.uTime.value = elapsed * windMul;
      cloudDeckLowMat.uniforms.uFocusOffset.value.set(focusX, focusZ);
      cloudDeckLowMat.uniforms.uStormAmt.value = weather.stormIntensity;
      cloudDeckLowMat.uniforms.uOpacity.value = 0.78 * cloudFade;
      cloudDeckHighMat.uniforms.uTime.value = elapsed * windMul * 1.18;
      cloudDeckHighMat.uniforms.uFocusOffset.value.set(focusX, focusZ);
      cloudDeckHighMat.uniforms.uStormAmt.value = weather.stormIntensity;
      cloudDeckHighMat.uniforms.uOpacity.value = 0.56 * cloudFade;
    }

    // 1. Wind-Slanted 3D Rain Streaks (stop above the cloud deck!)
    const rainActive = weather.rainIntensity > 0.04 && focusY < 260;
    rainMesh.visible = rainActive;
    if (rainActive) {
      rainMat.opacity = Math.min(0.68, weather.rainIntensity * 0.56);
      const slantX = 0.1 + weather.windStrength * 0.26;
      const slantZ = -0.07 - weather.windStrength * 0.18;
      const windDrift = weather.windStrength * 14 * dt;
      for (let i = 0; i < activeRainCount; i++) {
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

    // 2. Ground Rain Splash Ripples (smooth per-drop alpha & radius fade-out!)
    splashMesh.visible = rainActive && focusY < 45;
    if (splashMesh.visible) {
      splashUniforms.uOpacity.value = weather.rainIntensity * 0.68;
      for (let i = 0; i < activeSplashCount; i++) {
        let ph = splashData[i * 3 + 2] + dt * 2.15;
        if (ph >= 1) {
          ph -= 1;
          splashData[i * 3] = (Math.random() - 0.5) * 48;
          splashData[i * 3 + 1] = (Math.random() - 0.5) * 48;
        }
        splashData[i * 3 + 2] = ph;
        splashPhases[i] = ph;
        const easeOut = 1 - (1 - ph) * (1 - ph);
        const s = 0.35 + easeOut * 1.65;
        dummy.position.set(focusX + splashData[i * 3], 0.055, focusZ + splashData[i * 3 + 1]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(s, 1, s);
        dummy.updateMatrix();
        splashMesh.setMatrixAt(i, dummy.matrix);
      }
      splashMesh.instanceMatrix.needsUpdate = true;
      splashPhaseAttr.needsUpdate = true;
    }

    // 3. Drifting Volumetric Street-Level Mist / Fog Banks
    const mistActive = weather.fogIntensity > 0.12 && focusY < 90;
    mistMesh.visible = mistActive;
    if (mistActive) {
      mistMat.opacity = Math.min(0.42, weather.fogIntensity * 0.36);
      const drift = (2.8 + weather.windStrength * 6) * dt;
      for (let i = 0; i < activeMistCount; i++) {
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

    // 4. Heavy Rain Gust Sheets & Wind-Swept Squall Spray Curtains
    const heavyStrength = Math.max(
      Math.max(0, (weather.rainIntensity - 0.36) / 0.64),
      weather.stormIntensity,
    );
    const heavyRainActive = rainActive && heavyStrength > 0.08;
    heavyRainMesh.visible = heavyRainActive;
    if (heavyRainActive) {
      heavyRainMat.opacity = Math.min(0.62, heavyStrength * 0.54);
      const slantX = 0.16 + weather.windStrength * 0.38;
      const slantZ = -0.11 - weather.windStrength * 0.25;
      const gustDriftX = (8 + weather.windStrength * 22) * dt;
      const gustDriftZ = (-5 - weather.windStrength * 14) * dt;
      for (let i = 0; i < activeHeavyRainCount; i++) {
        const i3 = i * 3;
        let ox = heavyRainOffsets[i3] + gustDriftX;
        let oy = heavyRainOffsets[i3 + 1] - heavyRainSpeeds[i] * (1.05 + weather.stormIntensity * 0.55) * dt;
        let oz = heavyRainOffsets[i3 + 2] + gustDriftZ;
        if (oy < -4) oy = 56 + Math.random() * 12;
        if (ox > 54) ox -= 108;
        if (oz < -54) oz += 108;
        heavyRainOffsets[i3] = ox;
        heavyRainOffsets[i3 + 1] = oy;
        heavyRainOffsets[i3 + 2] = oz;
        dummy.position.set(focusX + ox, Math.max(0, focusY) + oy, focusZ + oz);
        dummy.rotation.set(slantX, 0, slantZ);
        dummy.scale.set(1, 1.05 + weather.stormIntensity * 0.55, 1);
        dummy.updateMatrix();
        heavyRainMesh.setMatrixAt(i, dummy.matrix);
      }
      heavyRainMesh.instanceMatrix.needsUpdate = true;
    }

    const sprayActive = heavyRainActive && focusY < 110 && heavyStrength > 0.22;
    rainSprayMesh.visible = sprayActive;
    if (sprayActive) {
      rainSprayMat.opacity = Math.min(0.28, heavyStrength * 0.24);
      const sprayDrift = (14 + weather.windStrength * 24) * dt;
      for (let i = 0; i < activeRainSprayCount; i++) {
        const i4 = i * 4;
        let sx = rainSprayData[i4] + sprayDrift;
        let sz = rainSprayData[i4 + 2] - sprayDrift * 0.45;
        if (sx > 60) sx -= 120;
        if (sz < -60) sz += 120;
        rainSprayData[i4] = sx;
        rainSprayData[i4 + 2] = sz;
        const sc = rainSprayData[i4 + 3];
        dummy.position.set(focusX + sx, Math.max(2, focusY * 0.4) + rainSprayData[i4 + 1], focusZ + sz);
        dummy.rotation.set(0, cameraYaw, -0.18);
        dummy.scale.set(sc * 1.15, sc * 0.72, 1);
        dummy.updateMatrix();
        rainSprayMesh.setMatrixAt(i, dummy.matrix);
      }
      rainSprayMesh.instanceMatrix.needsUpdate = true;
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
    setQuality,
    setParticleBudgetScale,
    setWaterQuality,
    setPreset,
    setRenderDistance,
    setPlanetaryAtmosphereOverride,
    update,
    dispose: () => {
      scene.remove(
        skyMesh,
        oceanMesh,
        rainMesh,
        heavyRainMesh,
        rainSprayMesh,
        splashMesh,
        mistMesh,
        cosmicDustMesh,
        cosmicStreakMesh,
        cloudDeckLow,
        cloudDeckHigh,
        boltLine,
        boltGlowMesh,
      );
      skyGeo.dispose();
      skyMat.dispose();
      oceanGeo.dispose();
      oceanMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      heavyRainGeo.dispose();
      heavyRainMat.dispose();
      rainSprayMat.dispose();
      splashGeo.dispose();
      splashMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      mistTex.dispose();
      cosmicDustGeo.dispose();
      cosmicDustMat.dispose();
      cosmicStreakGeo.dispose();
      cosmicStreakMat.dispose();
      cloudDeckGeo.dispose();
      cloudDeckLowMat.dispose();
      cloudDeckHighMat.dispose();
      boltGeo.dispose();
      boltMat.dispose();
      boltGlowGeo.dispose();
      boltGlowMat.dispose();
    },
  };
}
