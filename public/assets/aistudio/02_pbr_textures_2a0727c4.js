// Hyper-Realistic Architectural, Interior, Asphalt & Purple/White Heroine PBR Texture Factory

class ProceduralPBRFactory {
  constructor() {
    this.cache = new Map();
    this.dynamicMaterials = {};
  }

  _makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  heightCanvasToNormalMap(heightCanvas, strength = 3.0) {
    const w = heightCanvas.width, h = heightCanvas.height;
    const src = heightCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const outCanvas = this._makeCanvas(w, h);
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(w, h);
    const dst = outImg.data;

    const sample = (x, y) => {
      const wx = ((x % w) + w) % w;
      const wy = ((y % h) + h) % h;
      return src[(wy * w + wx) * 4] / 255;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tl = sample(x - 1, y - 1), t = sample(x, y - 1), tr = sample(x + 1, y - 1);
        const l  = sample(x - 1, y),                             r  = sample(x + 1, y);
        const bl = sample(x - 1, y + 1), b = sample(x, y + 1), br = sample(x + 1, y + 1);

        const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
        const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);
        let nx = -dX * strength, ny = -dY * strength, nz = 1.0;
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= inv; ny *= inv; nz *= inv;

        const idx = (y * w + x) * 4;
        dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        dst[idx + 3] = 255;
      }
    }
    outCtx.putImageData(outImg, 0, 0);
    const tex = new THREE.CanvasTexture(outCanvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  _tex(canvas, isColor = true, rx = 1, ry = 1) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  // Hyper-Realistic Architectural Masonry/Glass Facade (ZERO blinding neon daytime tiles!)
  buildArchitectureMaterial(styleIndex, rx = 1, ry = 2) {
    const key = `arch_${styleIndex}_${rx}_${ry}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const W = 512, H = 512;
    const rng = createRng(4100 + styleIndex * 313);
    const al = this._makeCanvas(W, H), he = this._makeCanvas(W, H), ro = this._makeCanvas(W, H), ao = this._makeCanvas(W, H), em = this._makeCanvas(W, H);
    const a = al.getContext('2d'), h = he.getContext('2d'), r = ro.getContext('2d'), o = ao.getContext('2d'), e = em.getContext('2d');

    // 0: Dark Smoked Steel & Glass, 1: Weathered Limestone, 2: Deep Midtown Brick, 3: Brushed Charcoal Aluminum
    const baseColors = ['#1d2633', '#7f786c', '#5b2820', '#38404d'];
    a.fillStyle = baseColors[styleIndex];
    a.fillRect(0, 0, W, H);
    h.fillStyle = '#c8c8c8'; h.fillRect(0, 0, W, H);
    r.fillStyle = styleIndex === 0 ? '#505050' : styleIndex === 3 ? '#686868' : '#dcdcdc'; r.fillRect(0, 0, W, H);
    o.fillStyle = '#ffffff'; o.fillRect(0, 0, W, H);
    e.fillStyle = '#000000'; e.fillRect(0, 0, W, H);

    // Rich micro-texture & weathering streaks
    if (styleIndex === 1) {
      // Limestone ashlar blocks + grime
      for (let y = 0; y < H; y += 32) {
        a.fillStyle = 'rgba(30,26,22,0.22)'; a.fillRect(0, y, W, 2);
        h.fillStyle = '#606060'; h.fillRect(0, y, W, 2);
      }
      for (let x = 0; x < W; x += 64) {
        a.fillStyle = 'rgba(30,26,22,0.16)'; a.fillRect(x, 0, 2, H);
        h.fillStyle = '#707070'; h.fillRect(x, 0, 2, H);
      }
    } else if (styleIndex === 2) {
      // Deep brick courses
      for (let row = 0; row < H / 8; row++) {
        const y = row * 8, off = (row % 2) * 10;
        for (let col = -1; col < W / 20 + 1; col++) {
          const shade = 0.78 + rng() * 0.36;
          a.fillStyle = `rgb(${Math.floor(105 * shade)},${Math.floor(44 * shade)},${Math.floor(34 * shade)})`;
          a.fillRect(col * 20 + off + 1, y + 1, 18, 6);
          h.fillStyle = '#e5e5e5';
          h.fillRect(col * 20 + off + 1, y + 1, 18, 6);
        }
        h.fillStyle = '#404040'; h.fillRect(0, y, W, 1.5);
      }
    }

    for (let i = 0; i < 6500; i++) {
      const px = rng() * W, py = rng() * H;
      a.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.065)';
      a.fillRect(px, py, 2, 2);
    }

    // Recessed architectural window bays (realistic dark interior glass, subtle warm tungsten at night ONLY!)
    const cols = 4, rows = 4;
    const cw = W / cols, ch = H / rows;
    for (let row = 0; row < rows; row++) {
      const y = row * ch;
      // Ledge shadow AO
      const g = o.createLinearGradient(0, y, 0, y + 18);
      g.addColorStop(0, 'rgba(70,70,70,1)');
      g.addColorStop(1, 'rgba(255,255,255,1)');
      o.fillStyle = g;
      o.fillRect(0, y, W, 18);

      for (let col = 0; col < cols; col++) {
        const x = col * cw;
        const pad = styleIndex === 0 ? 8 : 16;
        const wx = x + pad, wy = y + pad, ww = cw - pad * 2, wh = ch - pad * 2;

        h.fillStyle = '#202020'; h.fillRect(wx, wy, ww, wh);
        r.fillStyle = '#181818'; r.fillRect(wx, wy, ww, wh);
        o.fillStyle = '#484848'; o.fillRect(wx, wy, ww, 7);

        const tint = a.createLinearGradient(0, wy, 0, wy + wh);
        tint.addColorStop(0, '#101824');
        tint.addColorStop(0.5, '#1b2b3d');
        tint.addColorStop(1, '#0c121b');
        a.fillStyle = tint;
        a.fillRect(wx, wy, ww, wh);

        // Interior blinds texture inside window
        a.fillStyle = 'rgba(255,255,255,0.06)';
        for (let by = wy + 6; by < wy + wh - 6; by += 8) {
          a.fillRect(wx + 2, by, ww - 4, 1);
        }

        // Subtle warm/cool tungsten interior glow (kept LOW intensity in daylight, only visible at night!)
        if (rng() < 0.35) {
          e.fillStyle = rng() < 0.8 ? '#ffcf86' : '#a5b4fc';
          e.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
        }

        // Stone/Steel sill
        h.fillStyle = '#ffffff';
        h.fillRect(wx - 2, wy + wh, ww + 4, 5);
        a.fillStyle = styleIndex === 1 ? '#57524a' : '#262d38';
        a.fillRect(wx - 2, wy + wh, ww + 4, 5);
      }
    }

    const norm = this.heightCanvasToNormalMap(he, styleIndex === 2 ? 3.8 : 3.2);
    norm.repeat.set(rx, ry);

    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, rx, ry),
      normalMap: norm,
      normalScale: new THREE.Vector2(1.85, 1.85),
      roughnessMap: this._tex(ro, false, rx, ry),
      aoMap: this._tex(ao, false, rx, ry),
      aoMapIntensity: 0.95,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: this._tex(em, true, rx, ry),
      emissiveIntensity: 0.04, // Nearly OFF in daylight! Cranked up ONLY in Rain Night!
      roughness: styleIndex === 0 ? 0.38 : 0.88,
      metalness: styleIndex === 0 ? 0.65 : styleIndex === 3 ? 0.72 : 0.14
    });

    this.cache.set(key, mat);
    this.dynamicMaterials[`arch_${styleIndex}`] = this.dynamicMaterials[`arch_${styleIndex}`] || [];
    this.dynamicMaterials[`arch_${styleIndex}`].push(mat);
    return mat;
  }

  // Enterable / Destructible Clear Architectural Glass Panes (lets you see people & furniture inside!)
  buildDestructibleGlassMaterial() {
    if (this.cache.has('destr_glass')) return this.cache.get('destr_glass');
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0x9ec5e6,
      transparent: true,
      opacity: 0.28,
      roughness: 0.08,
      metalness: 0.15,
      reflectivity: 0.9,
      side: THREE.DoubleSide
    });
    this.cache.set('destr_glass', mat);
    return mat;
  }

  // Realistic Dark Cracked NYC Asphalt
  buildAsphaltMaterial() {
    if (this.cache.has('asphalt')) return this.cache.get('asphalt');
    const S = 512;
    const rng = createRng(9912);
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S), ro = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d'), r = ro.getContext('2d');

    a.fillStyle = '#181b21'; a.fillRect(0, 0, S, S);
    h.fillStyle = '#808080'; h.fillRect(0, 0, S, S);
    r.fillStyle = '#d8d8d8'; r.fillRect(0, 0, S, S);

    for (let i = 0; i < 24000; i++) {
      const x = rng() * S, y = rng() * S;
      const v = 16 + Math.floor(rng() * 26);
      a.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      a.fillRect(x, y, 2, 2);
      const hv = 95 + Math.floor(rng() * 80);
      h.fillStyle = `rgb(${hv},${hv},${hv})`;
      h.fillRect(x, y, 2, 2);
    }

    // Subtle realistic road cracks & tire wear tracks
    a.fillStyle = 'rgba(0,0,0,0.28)';
    a.fillRect(S * 0.25 - 16, 0, 32, S);
    a.fillRect(S * 0.75 - 16, 0, 32, S);

    // Puddle masks
    for (let i = 0; i < 10; i++) {
      const px = rng() * S, py = rng() * S, rad = 24 + rng() * 54;
      const g = r.createRadialGradient(px, py, 2, px, py, rad);
      g.addColorStop(0, 'rgba(18,18,18,0.92)');
      g.addColorStop(1, 'rgba(216,216,216,0)');
      r.fillStyle = g;
      r.beginPath(); r.arc(px, py, rad, 0, Math.PI * 2); r.fill();
    }

    // Weathered double yellow & dashed white lane paint
    a.fillStyle = '#c48d1d';
    a.fillRect(S * 0.5 - 6, 0, 4, S);
    a.fillRect(S * 0.5 + 2, 0, 4, S);
    a.fillStyle = 'rgba(226, 232, 240, 0.72)';
    for (let y = 16; y < S; y += 64) {
      a.fillRect(S * 0.25 - 2, y, 3.5, 28);
      a.fillRect(S * 0.75 - 2, y, 3.5, 28);
    }

    const norm = this.heightCanvasToNormalMap(he, 2.5);
    norm.repeat.set(1, 14);
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 1, 14),
      normalMap: norm,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: this._tex(ro, false, 1, 14),
      roughness: 0.88,
      metalness: 0.12
    });
    this.cache.set('asphalt', mat);
    this.dynamicMaterials.asphalt = mat;
    return mat;
  }

  buildSidewalkMaterial() {
    if (this.cache.has('sidewalk')) return this.cache.get('sidewalk');
    const S = 512;
    const rng = createRng(1044);
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S), ao = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d'), o = ao.getContext('2d');

    a.fillStyle = '#5f646d'; a.fillRect(0, 0, S, S);
    h.fillStyle = '#c0c0c0'; h.fillRect(0, 0, S, S);
    o.fillStyle = '#ffffff'; o.fillRect(0, 0, S, S);

    for (let i = 0; i < 12000; i++) {
      const x = rng() * S, y = rng() * S;
      a.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(10,12,18,0.08)';
      a.fillRect(x, y, 2, 2);
    }
    a.strokeStyle = 'rgba(20,24,30,0.52)'; a.lineWidth = 2;
    h.strokeStyle = '#383838'; h.lineWidth = 2.5;
    o.strokeStyle = '#555555'; o.lineWidth = 4;
    for (let p = 0; p <= S; p += 64) {
      a.beginPath(); a.moveTo(p, 0); a.lineTo(p, S); a.stroke();
      a.beginPath(); a.moveTo(0, p); a.lineTo(S, p); a.stroke();
      h.beginPath(); h.moveTo(p, 0); h.lineTo(p, S); h.stroke();
      h.beginPath(); h.moveTo(0, p); h.lineTo(S, p); h.stroke();
      o.beginPath(); o.moveTo(p, 0); o.lineTo(p, S); o.stroke();
      o.beginPath(); o.moveTo(0, p); o.lineTo(S, p); o.stroke();
    }

    const norm = this.heightCanvasToNormalMap(he, 2.4);
    norm.repeat.set(16, 16);
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 16, 16),
      normalMap: norm,
      normalScale: new THREE.Vector2(1.2, 1.2),
      aoMap: this._tex(ao, false, 16, 16),
      aoMapIntensity: 0.78,
      roughness: 0.92,
      metalness: 0.06
    });
    this.cache.set('sidewalk', mat);
    return mat;
  }

  buildInteriorFloorMaterial(kind = 'marble') {
    const key = `floor_${kind}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const S = 256;
    const rng = createRng(kind === 'wood' ? 511 : 522);
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d');

    if (kind === 'wood') {
      a.fillStyle = '#5c3c24'; a.fillRect(0, 0, S, S);
      h.fillStyle = '#b0b0b0'; h.fillRect(0, 0, S, S);
      for (let y = 0; y < S; y += 16) {
        const shade = 0.85 + rng() * 0.25;
        a.fillStyle = `rgb(${Math.floor(96 * shade)},${Math.floor(62 * shade)},${Math.floor(38 * shade)})`;
        a.fillRect(0, y + 1, S, 14);
        h.fillStyle = '#505050'; h.fillRect(0, y, S, 1);
      }
    } else {
      a.fillStyle = '#b4b0a8'; a.fillRect(0, 0, S, S);
      h.fillStyle = '#d0d0d0'; h.fillRect(0, 0, S, S);
      for (let i = 0; i < 40; i++) {
        a.strokeStyle = 'rgba(70,68,64,0.18)';
        a.lineWidth = 1.5;
        a.beginPath();
        a.moveTo(rng() * S, rng() * S);
        a.lineTo(rng() * S, rng() * S);
        a.stroke();
      }
      a.strokeStyle = 'rgba(40,40,44,0.35)';
      h.strokeStyle = '#606060';
      for (let p = 0; p <= S; p += 64) {
        a.strokeRect(p, 0, 64, S); a.strokeRect(0, p, S, 64);
        h.strokeRect(p, 0, 64, S); h.strokeRect(0, p, S, 64);
      }
    }

    const norm = this.heightCanvasToNormalMap(he, 2.0);
    norm.repeat.set(3, 3);
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 3, 3),
      normalMap: norm,
      roughness: kind === 'marble' ? 0.35 : 0.62,
      metalness: 0.08
    });
    this.cache.set(key, mat);
    return mat;
  }

  buildRoofMaterial() {
    if (this.cache.has('rooftop')) return this.cache.get('rooftop');
    const S = 256;
    const rng = createRng(3311);
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d');
    a.fillStyle = '#383e48'; a.fillRect(0, 0, S, S);
    h.fillStyle = '#909090'; h.fillRect(0, 0, S, S);
    for (let i = 0; i < 4500; i++) {
      a.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      a.fillRect(rng() * S, rng() * S, 2, 2);
      h.fillStyle = rng() > 0.5 ? '#aaaaaa' : '#707070';
      h.fillRect(rng() * S, rng() * S, 2, 2);
    }
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 2, 2),
      normalMap: this.heightCanvasToNormalMap(he, 2.0),
      roughness: 0.92,
      metalness: 0.08
    });
    mat.normalMap.repeat.set(2, 2);
    this.cache.set('rooftop', mat);
    return mat;
  }

  buildBreakableWallMaterial() {
    if (this.cache.has('break_wall')) return this.cache.get('break_wall');
    const S = 256;
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d');
    a.fillStyle = '#6c727f'; a.fillRect(0, 0, S, S);
    h.fillStyle = '#c8c8c8'; h.fillRect(0, 0, S, S);
    // Visible structural fracture lines hinting you can smash through!
    a.strokeStyle = '#1e1b2e'; a.lineWidth = 3;
    h.strokeStyle = '#202020'; h.lineWidth = 4;
    for (const ctx of [a, h]) {
      ctx.beginPath();
      ctx.moveTo(20, 30); ctx.lineTo(120, 125); ctx.lineTo(220, 80);
      ctx.moveTo(120, 125); ctx.lineTo(90, 225); ctx.lineTo(190, 240);
      ctx.stroke();
    }
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 1, 1),
      normalMap: this.heightCanvasToNormalMap(he, 3.0),
      roughness: 0.85,
      metalness: 0.1
    });
    this.cache.set('break_wall', mat);
    return mat;
  }

  buildBridgeSteelMaterial() {
    if (this.cache.has('bridge')) return this.cache.get('bridge');
    const S = 256;
    const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S);
    const a = al.getContext('2d'), h = he.getContext('2d');
    a.fillStyle = '#8b2e20'; a.fillRect(0, 0, S, S);
    h.fillStyle = '#a0a0a0'; h.fillRect(0, 0, S, S);
    a.strokeStyle = 'rgba(35,10,8,0.55)'; a.lineWidth = 5;
    h.strokeStyle = '#404040'; h.lineWidth = 5;
    for (let i = 0; i <= S; i += 64) {
      a.strokeRect(i, 0, 64, S); h.strokeRect(i, 0, 64, S);
    }
    const mat = new THREE.MeshStandardMaterial({
      map: this._tex(al, true, 2, 4),
      normalMap: this.heightCanvasToNormalMap(he, 2.6),
      roughness: 0.55,
      metalness: 0.62
    });
    mat.normalMap.repeat.set(2, 4);
    this.cache.set('bridge', mat);
    return mat;
  }

  // Cel's Purple / Dark-Purple / Pearl-White Heroine Suit PBR
  buildCelSuitMaterials() {
    if (this.cache.has('cel_purple')) {
      return {
        darkPurple: this.cache.get('cel_dark'),
        royalPurple: this.cache.get('cel_purple'),
        pearlWhite: this.cache.get('cel_white'),
        capeOuter: this.cache.get('cel_cape_outer'),
        visor: this.cache.get('cel_visor'),
        hair: this.cache.get('cel_hair')
      };
    }

    const makeSuitMat = (hex, isWhite = false, withCrest = false) => {
      const S = 256;
      const al = this._makeCanvas(S, S), he = this._makeCanvas(S, S), ro = this._makeCanvas(S, S);
      const a = al.getContext('2d'), h = he.getContext('2d'), r = ro.getContext('2d');

      a.fillStyle = hex; a.fillRect(0, 0, S, S);
      h.fillStyle = '#888888'; h.fillRect(0, 0, S, S);
      r.fillStyle = isWhite ? '#585858' : '#707070'; r.fillRect(0, 0, S, S);

      // Tactical Hex Armor Micro-Weave
      a.strokeStyle = isWhite ? 'rgba(107,33,168,0.14)' : 'rgba(255,255,255,0.08)';
      a.lineWidth = 1.2;
      h.strokeStyle = '#c4c4c4'; h.lineWidth = 1.4;
      const step = 14;
      for (let y = 0; y < S + step; y += step * 0.866) {
        const row = Math.round(y / (step * 0.866));
        const ox = (row % 2) * (step * 0.5);
        for (let x = -step; x < S + step; x += step) {
          a.strokeRect(x + ox, y, 7, 7);
          h.strokeRect(x + ox, y, 7, 7);
        }
      }

      if (withCrest) {
        // Pearl-white & electric-violet diamond crest across torso
        const cx = S * 0.25, cy = S * 0.5;
        a.fillStyle = '#ffffff';
        a.strokeStyle = '#a855f7';
        a.lineWidth = 4;
        a.beginPath();
        a.moveTo(cx, cy - 30); a.lineTo(cx + 18, cy); a.lineTo(cx, cy + 36); a.lineTo(cx - 18, cy);
        a.closePath(); a.fill(); a.stroke();
      }

      return new THREE.MeshStandardMaterial({
        map: this._tex(al, true, 1, 1),
        normalMap: this.heightCanvasToNormalMap(he, 2.4),
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: this._tex(ro, false, 1, 1),
        roughness: isWhite ? 0.28 : 0.38,
        metalness: isWhite ? 0.35 : 0.48
      });
    };

    const darkPurple = makeSuitMat('#1b0d30', false, true);
    const royalPurple = makeSuitMat('#6d28d9', false, false);
    const pearlWhite = makeSuitMat('#f4f3ff', true, false);
    const capeOuter = new THREE.MeshStandardMaterial({
      color: 0x240b44,
      emissive: 0x3b0764,
      emissiveIntensity: 0.22,
      roughness: 0.62,
      metalness: 0.2,
      side: THREE.DoubleSide
    });
    const visor = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xd8b4fe,
      emissiveIntensity: 1.45,
      roughness: 0.1
    });
    const hair = new THREE.MeshStandardMaterial({
      color: 0x2a0f4d,
      roughness: 0.5,
      metalness: 0.25
    });

    this.cache.set('cel_dark', darkPurple);
    this.cache.set('cel_purple', royalPurple);
    this.cache.set('cel_white', pearlWhite);
    this.cache.set('cel_cape_outer', capeOuter);
    this.cache.set('cel_visor', visor);
    this.cache.set('cel_hair', hair);
    return { darkPurple, royalPurple, pearlWhite, capeOuter, visor, hair };
  }

  buildContactShadowMaterial() {
    if (this.cache.has('contact_shadow')) return this.cache.get('contact_shadow');
    const S = 128;
    const c = this._makeCanvas(S, S);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
    g.addColorStop(0.65, 'rgba(0, 0, 0, 0.26)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.cache.set('contact_shadow', mat);
    return mat;
  }
}
