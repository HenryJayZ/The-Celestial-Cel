// Grounded Atmospheric Sky Dome, Harbor Ocean, Rain & Live Lighting Switcher

class AtmosphereAndOcean {
  constructor(rendererEngine, pbrFactory) {
    this.re = rendererEngine;
    this.pbr = pbrFactory;
    this.current = 'golden';

    this.skyUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.34, -0.82).normalize() },
      uZenithColor: { value: new THREE.Color(0x1e355e) },
      uHorizonColor: { value: new THREE.Color(0xc98a5b) },
      uSunColor: { value: new THREE.Color(0xffd7a3) },
      uCloudColor: { value: new THREE.Color(0xdcc2ab) },
      uNightFactor: { value: 0.0 }
    };

    this.oceanUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: this.skyUniforms.uSunDir.value },
      uSkyZenith: { value: this.skyUniforms.uZenithColor.value },
      uSkyHorizon: { value: this.skyUniforms.uHorizonColor.value },
      uSunColor: { value: this.skyUniforms.uSunColor.value },
      uDeepColor: { value: new THREE.Color(0x091c2e) },
      uShallowColor: { value: new THREE.Color(0x16425b) }
    };

    this.rainUniforms = {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uOpacity: { value: 0.0 }
    };

    this._buildSkyDome();
    this._buildHarborOcean();
    this._buildRainSystem();
    this.setAtmosphere(GAME.atmosphere || 'golden');
  }

  _buildSkyDome() {
    const geo = new THREE.SphereGeometry(1600, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform vec3 uCloudColor;
        uniform float uNightFactor;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float noise2(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x),
                     mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.52;
          for (int i = 0; i < 3; i++) {
            v += a * noise2(p); p *= 2.05; a *= 0.48;
          }
          return v;
        }
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, -0.2, 1.0);
          vec3 col = mix(uHorizonColor, uZenithColor, pow(clamp(h * 1.25, 0.0, 1.0), 0.58));

          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunDot, 14.0) * 0.35;
          col += uSunColor * smoothstep(0.9988, 0.9997, sunDot) * 1.4;

          if (d.y > 0.02) {
            vec2 uv = d.xz / (d.y + 0.22) * 1.4 + vec2(uTime * 0.01, uTime * 0.005);
            float c = fbm(uv);
            float mask = smoothstep(0.49, 0.80, c) * smoothstep(0.02, 0.28, d.y);
            vec3 cCol = mix(uCloudColor * 0.78, uCloudColor * 1.08, pow(sunDot, 3.0) + 0.2);
            col = mix(col, cCol, mask * 0.62);
          }

          if (uNightFactor > 0.05 && d.y > 0.05) {
            vec2 starUv = floor(d.xz / (d.y + 0.35) * 145.0);
            float s = hash21(starUv);
            if (s > 0.993) {
              float tw = 0.5 + 0.5 * sin(uTime * 3.0 + s * 80.0);
              col += vec3(0.82, 0.88, 1.0) * tw * uNightFactor * smoothstep(0.06, 0.4, d.y);
            }
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.skyMesh = new THREE.Mesh(geo, mat);
    this.skyMesh.frustumCulled = false;
    this.re.scene.add(this.skyMesh);
  }

  _buildHarborOcean() {
    const geo = new THREE.PlaneGeometry(3200, 3200, 64, 64);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.oceanUniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vWaveH;
        void main() {
          vec3 p = position;
          float t = uTime;
          p.y += sin(p.x * 0.05 + t * 1.3) * cos(p.z * 0.04 + t * 1.0) * 0.55;
          p.y += sin(p.x * 0.11 - p.z * 0.08 + t * 2.0) * 0.22;
          vWaveH = p.y;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        varying vec3 vWorldPos;
        varying float vWaveH;

        void main() {
          float t = uTime;
          float nx = cos(vWorldPos.x * 0.24 + t * 2.2) * 0.12 + sin(vWorldPos.x * 0.52 - vWorldPos.z * 0.4 + t * 2.9) * 0.07;
          float nz = sin(vWorldPos.z * 0.22 + t * 1.8) * 0.12 + cos(vWorldPos.z * 0.48 + vWorldPos.x * 0.35 - t * 2.5) * 0.07;
          vec3 N = normalize(vec3(-nx, 1.0, -nz));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);

          float fresnel = clamp(0.06 + pow(1.0 - max(dot(N, V), 0.0), 4.0) * 0.85, 0.0, 1.0);
          vec3 base = mix(uDeepColor, uShallowColor, clamp(vWaveH * 0.5 + 0.5, 0.0, 1.0));
          vec3 col = mix(base, mix(uSkyHorizon, uSkyZenith, 0.45), fresnel);

          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 190.0);
          col += uSunColor * spec * 1.65;

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * 0.00075, 2.0));
          col = mix(col, uSkyHorizon, clamp(fogFactor, 0.0, 0.94));
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.oceanMesh = new THREE.Mesh(geo, mat);
    this.oceanMesh.position.set(0, -0.7, -300);
    this.re.scene.add(this.oceanMesh);
  }

  _buildRainSystem() {
    const COUNT = 1400;
    const baseGeo = new THREE.BoxGeometry(0.035, 2.2, 0.035);
    const instGeo = new THREE.InstancedBufferGeometry();
    instGeo.index = baseGeo.index;
    instGeo.attributes.position = baseGeo.attributes.position;

    const offsets = new Float32Array(COUNT * 3);
    const speeds = new Float32Array(COUNT);
    const rng = createRng(991);
    for (let i = 0; i < COUNT; i++) {
      offsets[i * 3] = (rng() - 0.5) * 100;
      offsets[i * 3 + 1] = rng() * 70;
      offsets[i * 3 + 2] = (rng() - 0.5) * 100;
      speeds[i] = 46 + rng() * 24;
    }
    instGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    instGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
    instGeo.instanceCount = COUNT;

    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: this.rainUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute float aSpeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        varying float vAlpha;
        void main() {
          vec3 p = aOffset;
          p.y = mod(aOffset.y - uTime * aSpeed, 70.0) - 22.0;
          p.x = mod(aOffset.x - uTime * 4.0 + 50.0, 100.0) - 50.0;
          vec3 lp = position; lp.x += lp.y * 0.08;
          vAlpha = smoothstep(48.0, 12.0, length(p.xz));
          gl_Position = projectionMatrix * viewMatrix * vec4(uCamPos + p + lp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vAlpha;
        void main() { gl_FragColor = vec4(0.68, 0.80, 1.0, vAlpha * uOpacity * 0.34); }
      `
    });
    this.rainMesh = new THREE.Mesh(instGeo, mat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    this.re.scene.add(this.rainMesh);
  }

  setAtmosphere(mode) {
    this.current = mode;
    GAME.atmosphere = mode;
    const scene = this.re.scene, sun = this.re.sunLight, hemi = this.re.hemiLight, fill = this.re.fillLight;
    const mats = this.pbr.dynamicMaterials;

    const setArchEmissive = (val) => {
      for (let i = 0; i < 4; i++) {
        const arr = mats[`arch_${i}`];
        if (arr) for (const m of arr) m.emissiveIntensity = val;
      }
    };

    if (mode === 'golden') {
      this.skyUniforms.uSunDir.value.set(0.45, 0.30, -0.84).normalize();
      this.skyUniforms.uZenithColor.value.setHex(0x1f365c);
      this.skyUniforms.uHorizonColor.value.setHex(0xc98b5b);
      this.skyUniforms.uSunColor.value.setHex(0xffd79e);
      this.skyUniforms.uCloudColor.value.setHex(0xdcb99c);
      this.skyUniforms.uNightFactor.value = 0.0;

      scene.fog.color.setHex(0xb98562);
      scene.fog.density = 0.0009;
      scene.environmentIntensity = 0.38;
      this.re.renderer.toneMappingExposure = 1.02;

      sun.color.setHex(0xffc98d); sun.intensity = 2.55;
      this.re._sunOffset.set(105, 130, -160);
      hemi.color.setHex(0xefd1b4); hemi.groundColor.setHex(0x1f1d2e); hemi.intensity = 0.56;
      fill.color.setHex(0x6366f1); fill.intensity = 0.34;

      this.rainMesh.visible = false; this.rainUniforms.uOpacity.value = 0.0;
      this.re.bloomPass.strength = 0.18; this.re.bloomPass.threshold = 0.96;
      setArchEmissive(0.05);
      if (mats.asphalt) { mats.asphalt.roughness = 0.86; mats.asphalt.metalness = 0.12; }
    } else if (mode === 'neon') {
      this.skyUniforms.uSunDir.value.set(-0.35, 0.44, -0.82).normalize();
      this.skyUniforms.uZenithColor.value.setHex(0x060514);
      this.skyUniforms.uHorizonColor.value.setHex(0x1d1338);
      this.skyUniforms.uSunColor.value.setHex(0xc4b5fd);
      this.skyUniforms.uCloudColor.value.setHex(0x1a1530);
      this.skyUniforms.uNightFactor.value = 1.0;

      scene.fog.color.setHex(0x0f0c20);
      scene.fog.density = 0.00125;
      scene.environmentIntensity = 0.28;
      this.re.renderer.toneMappingExposure = 1.15;

      sun.color.setHex(0x93c5fd); sun.intensity = 1.05;
      this.re._sunOffset.set(-90, 170, -140);
      hemi.color.setHex(0x6d28d9); hemi.groundColor.setHex(0x090612); hemi.intensity = 0.58;
      fill.color.setHex(0xa855f7); fill.intensity = 0.52;

      this.rainMesh.visible = true; this.rainUniforms.uOpacity.value = 1.0;
      this.re.bloomPass.strength = 0.34; this.re.bloomPass.threshold = 0.90;
      setArchEmissive(1.25);
      if (mats.asphalt) { mats.asphalt.roughness = 0.18; mats.asphalt.metalness = 0.65; }
    } else {
      // Crisp Daylight
      this.skyUniforms.uSunDir.value.set(0.45, 0.78, -0.42).normalize();
      this.skyUniforms.uZenithColor.value.setHex(0x285ea8);
      this.skyUniforms.uHorizonColor.value.setHex(0x9dc2e0);
      this.skyUniforms.uSunColor.value.setHex(0xfff5e0);
      this.skyUniforms.uCloudColor.value.setHex(0xe8eef5);
      this.skyUniforms.uNightFactor.value = 0.0;

      scene.fog.color.setHex(0x9bbbd6);
      scene.fog.density = 0.00072;
      scene.environmentIntensity = 0.45;
      this.re.renderer.toneMappingExposure = 0.96;

      sun.color.setHex(0xfff2dc); sun.intensity = 2.6;
      this.re._sunOffset.set(110, 195, -95);
      hemi.color.setHex(0xcbe0f5); hemi.groundColor.setHex(0x282c38); hemi.intensity = 0.65;
      fill.color.setHex(0x7c93c3); fill.intensity = 0.3;

      this.rainMesh.visible = false; this.rainUniforms.uOpacity.value = 0.0;
      this.re.bloomPass.strength = 0.14; this.re.bloomPass.threshold = 0.97;
      setArchEmissive(0.02);
      if (mats.asphalt) { mats.asphalt.roughness = 0.90; mats.asphalt.metalness = 0.10; }
    }
  }

  update(time, cameraPos) {
    this.skyUniforms.uTime.value = time;
    this.oceanUniforms.uTime.value = time;
    this.rainUniforms.uTime.value = time;
    this.rainUniforms.uCamPos.value.copy(cameraPos);
    this.skyMesh.position.copy(cameraPos);
  }
}
