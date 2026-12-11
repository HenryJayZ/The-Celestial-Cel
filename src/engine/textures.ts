import * as THREE from 'three';

export interface CityTextures {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  sidewalkNormal: THREE.CanvasTexture;
  sidewalkAo: THREE.CanvasTexture;
  glassTowerMap: THREE.CanvasTexture;
  glassTowerEmissive: THREE.CanvasTexture;
  glassTowerNormal: THREE.CanvasTexture;
  limestoneMap: THREE.CanvasTexture;
  limestoneEmissive: THREE.CanvasTexture;
  limestoneNormal: THREE.CanvasTexture;
  brickFacadeMap: THREE.CanvasTexture;
  brickFacadeNormal: THREE.CanvasTexture;
  viceArtDecoMap: THREE.CanvasTexture;
  viceArtDecoEmissive: THREE.CanvasTexture;
  viceArtDecoNormal: THREE.CanvasTexture;
  parkGrassMap: THREE.CanvasTexture;
  parkGrassNormal: THREE.CanvasTexture;
  sandMap: THREE.CanvasTexture;
  suburbWallMap: THREE.CanvasTexture;
  suburbRoofMap: THREE.CanvasTexture;
  harborConcreteMap: THREE.CanvasTexture;
  villainSuitMap: THREE.CanvasTexture;
  villainSuitNormal: THREE.CanvasTexture;
  containerMap: THREE.CanvasTexture;
  containerNormal: THREE.CanvasTexture;
  policeUniformMap: THREE.CanvasTexture;
  citizenFabricMap: THREE.CanvasTexture;
  vehicleBodyMap: THREE.CanvasTexture;
  contactShadowTex: THREE.CanvasTexture;
  foundationAoTex: THREE.CanvasTexture;
  setAnisotropy: (aniso: number) => void;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function detRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function makeSpecklePattern(
  seed: number,
  tileSize: number,
  baseFill: string | null,
  lightStyle: string,
  darkStyle: string,
  count: number,
  w = 2,
  h = 2,
): CanvasPattern | null {
  const [c, ctx] = makeCanvas(tileSize, tileSize);
  if (baseFill) {
    ctx.fillStyle = baseFill;
    ctx.fillRect(0, 0, tileSize, tileSize);
  }
  for (let i = 0; i < count; i++) {
    const x = Math.floor(detRand(seed + i * 1.73) * tileSize);
    const y = Math.floor(detRand(seed + i * 2.91 + 7) * tileSize);
    ctx.fillStyle = i % 3 === 0 ? lightStyle : darkStyle;
    ctx.fillRect(x, y, w, h);
  }
  return ctx.createPattern(c, 'repeat');
}

function paintMacroBlotches(
  targetCtx: CanvasRenderingContext2D,
  targetSize: number,
  seed: number,
  darkColor: string,
  lightColor: string,
  blotchCount: number,
): void {
  const macroSize = 256;
  const [mC, mCtx] = makeCanvas(macroSize, macroSize);
  const scale = macroSize / targetSize;
  for (let i = 0; i < blotchCount; i++) {
    const x = detRand(seed + i * 3.1) * macroSize;
    const y = detRand(seed + i * 7.7) * macroSize;
    const r = (48 + detRand(seed + i * 11.3) * 130) * scale;
    const g = mCtx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? darkColor : lightColor);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    mCtx.fillStyle = g;
    mCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  targetCtx.drawImage(mC, 0, 0, targetSize, targetSize);
}

/**
 * Generates a crisp Sobel tangent-space normal map from any luminance canvas
 * using a fast flat luminance lookup table without per-pixel closures or modulo ops.
 */
function heightToNormalCanvas(srcCanvas: HTMLCanvasElement, strength = 1.35, outSize = 128): HTMLCanvasElement {
  const [sampleC, sampleCtx] = makeCanvas(outSize, outSize);
  sampleCtx.drawImage(srcCanvas, 0, 0, outSize, outSize);
  const src = sampleCtx.getImageData(0, 0, outSize, outSize).data;

  const total = outSize * outSize;
  const lumBuf = new Float32Array(total);
  const inv255 = 1 / 255;
  for (let i = 0; i < total; i++) {
    const si = i * 4;
    lumBuf[i] = (src[si] * 0.299 + src[si + 1] * 0.587 + src[si + 2] * 0.114) * inv255;
  }

  const [outCanvas, outCtx] = makeCanvas(outSize, outSize);
  const outImg = outCtx.createImageData(outSize, outSize);
  const dst = outImg.data;
  const maxIdx = outSize - 1;

  for (let y = 0; y < outSize; y++) {
    const ym = y === 0 ? maxIdx : y - 1;
    const yp = y === maxIdx ? 0 : y + 1;
    const rowM = ym * outSize;
    const rowC = y * outSize;
    const rowP = yp * outSize;
    for (let x = 0; x < outSize; x++) {
      const xm = x === 0 ? maxIdx : x - 1;
      const xp = x === maxIdx ? 0 : x + 1;

      const tl = lumBuf[rowM + xm];
      const t = lumBuf[rowM + x];
      const tr = lumBuf[rowM + xp];
      const l = lumBuf[rowC + xm];
      const r = lumBuf[rowC + xp];
      const bl = lumBuf[rowP + xm];
      const b = lumBuf[rowP + x];
      const br = lumBuf[rowP + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1.0);

      const idx = (rowC + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function heightToNormal(heightCanvas: HTMLCanvasElement, maxAniso: number, strength = 1.2): THREE.CanvasTexture {
  const out = heightToNormalCanvas(heightCanvas, strength, Math.min(128, heightCanvas.width));
  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(16, maxAniso);
  return tex;
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(16, maxAniso);
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function paintRoadMarkingsOverAsphalt(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size / 512;
  const leftGutter = ctx.createLinearGradient(0, 0, 46 * s, 0);
  leftGutter.addColorStop(0, 'rgba(6,8,12,0.56)');
  leftGutter.addColorStop(1, 'rgba(6,8,12,0)');
  ctx.fillStyle = leftGutter;
  ctx.fillRect(0, 0, 46 * s, size);

  const rightGutter = ctx.createLinearGradient(size - 46 * s, 0, size, 0);
  rightGutter.addColorStop(0, 'rgba(6,8,12,0)');
  rightGutter.addColorStop(1, 'rgba(6,8,12,0.56)');
  ctx.fillStyle = rightGutter;
  ctx.fillRect(size - 46 * s, 0, 46 * s, size);

  // Subtle dark tire-wear lanes
  ctx.fillStyle = 'rgba(8, 10, 14, 0.24)';
  ctx.fillRect(88 * s, 0, 62 * s, size);
  ctx.fillRect(362 * s, 0, 62 * s, size);

  // Double-yellow median lines
  ctx.fillStyle = 'rgba(244, 189, 54, 0.88)';
  ctx.fillRect(248 * s, 0, 5 * s, size);
  ctx.fillRect(259 * s, 0, 5 * s, size);

  // Dashed white lane dividers
  ctx.fillStyle = 'rgba(235, 240, 248, 0.78)';
  for (let y = 18 * s; y < size; y += 96 * s) {
    ctx.fillRect(126 * s, y, 5 * s, 44 * s);
    ctx.fillRect(381 * s, y, 5 * s, 44 * s);
  }
}

/**
 * Generates mipmapped, non-moire architectural PBR textures (Albedo + Sobel Normal +
 * Roughness + Emissive + AO) completely procedurally on Frame 0 with zero external image 404s.
 * Every building facade uses bold structural pilasters, wide recessed spandrel beams, varied
 * faux-interior depth rooms, blinds, and weathered macro-bands so skyscrapers read sharply
 * both up close (5m) and across the distant skyline (500m).
 */
export function createCityTextures(renderer: THREE.WebGLRenderer): CityTextures {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const created: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    created.push(t);
    return t;
  };

  // =========================================================================
  // 1. MULTI-SCALE METROPOLITAN ASPHALT ROAD (512px) + WET ROUGHNESS + NORMAL
  // =========================================================================
  const [aspC, aspCtx] = makeCanvas(512, 512);
  const [aspR, aspRCtx] = makeCanvas(256, 256);
  const [aspH, aspHCtx] = makeCanvas(128, 128);

  aspCtx.fillStyle = '#252831';
  aspCtx.fillRect(0, 0, 512, 512);
  aspHCtx.fillStyle = 'rgb(128,128,128)';
  aspHCtx.fillRect(0, 0, 128, 128);

  paintMacroBlotches(aspCtx, 512, 11.1, 'rgba(15,17,22,0.34)', 'rgba(60,64,75,0.22)', 32);
  const aspSpeckle = makeSpecklePattern(23.5, 64, null, 'rgba(74,76,80,0.28)', 'rgba(26,28,32,0.28)', 180, 2, 2);
  if (aspSpeckle) {
    aspCtx.fillStyle = aspSpeckle;
    aspCtx.fillRect(0, 0, 512, 512);
  }
  const aspBumpSpeckle = makeSpecklePattern(41.2, 64, null, 'rgb(154,154,154)', 'rgb(102,102,102)', 140, 2, 2);
  if (aspBumpSpeckle) {
    aspHCtx.fillStyle = aspBumpSpeckle;
    aspHCtx.fillRect(0, 0, 128, 128);
  }
  // Subtle tar seam lines
  aspCtx.strokeStyle = 'rgba(12,14,18,0.42)';
  aspCtx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const y0 = 60 + i * 110;
    aspCtx.beginPath();
    aspCtx.moveTo(20, y0);
    aspCtx.bezierCurveTo(170, y0 + 14, 340, y0 - 12, 490, y0 + 6);
    aspCtx.stroke();
  }
  paintRoadMarkingsOverAsphalt(aspCtx, 512);

  aspRCtx.fillStyle = 'rgb(190,190,190)';
  aspRCtx.fillRect(0, 0, 256, 256);
  for (const laneX of [30, 166]) {
    const tg = aspRCtx.createLinearGradient(laneX, 0, laneX + 60, 0);
    tg.addColorStop(0, 'rgb(190,190,190)');
    tg.addColorStop(0.5, 'rgb(108,108,108)');
    tg.addColorStop(1, 'rgb(190,190,190)');
    aspRCtx.fillStyle = tg;
    aspRCtx.fillRect(laneX, 0, 60, 256);
  }
  for (let i = 0; i < 12; i++) {
    const px = (i * 73 + 20) % 256;
    const py = (i * 103 + 30) % 256;
    const rx = 20 + (i % 3) * 12;
    const ry = 42 + (i % 4) * 16;
    aspRCtx.save();
    aspRCtx.translate(px, py);
    aspRCtx.scale(1, ry / rx);
    const pg = aspRCtx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    pg.addColorStop(0, 'rgba(84,84,84,0.52)');
    pg.addColorStop(1, 'rgba(190,190,190,0)');
    aspRCtx.fillStyle = pg;
    aspRCtx.beginPath();
    aspRCtx.arc(0, 0, rx, 0, Math.PI * 2);
    aspRCtx.fill();
    aspRCtx.restore();
  }

  const asphaltMap = track(finalizeTex(aspC, true, maxAniso, 1, 1));
  const asphaltRoughness = track(finalizeTex(aspR, false, maxAniso, 1, 1));
  const asphaltNormal = track(heightToNormal(aspH, maxAniso, 0.95));

  // =========================================================================
  // 2. GRANITE METROPOLITAN SIDEWALK PAVERS (512px) + NORMAL + CREVICE AO
  // =========================================================================
  const [swC, swCtx] = makeCanvas(512, 512);
  const [swH, swHCtx] = makeCanvas(128, 128);
  const [swAoC, swAoCtx] = makeCanvas(128, 128);
  swCtx.fillStyle = '#6c7078';
  swCtx.fillRect(0, 0, 512, 512);
  swHCtx.fillStyle = 'rgb(168,168,168)';
  swHCtx.fillRect(0, 0, 128, 128);
  swAoCtx.fillStyle = 'rgb(232,232,232)';
  swAoCtx.fillRect(0, 0, 128, 128);

  const slab = 128;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const shade = Math.round(98 + detRand(row * 17 + col * 31) * 26);
      swCtx.fillStyle = `rgb(${shade},${shade + 2},${shade + 6})`;
      swCtx.fillRect(col * slab + 3, row * slab + 3, slab - 6, slab - 6);
      swCtx.strokeStyle = 'rgba(220,226,236,0.18)';
      swCtx.lineWidth = 2;
      swCtx.strokeRect(col * slab + 4, row * slab + 4, slab - 8, slab - 8);
    }
  }
  const swSpeckle = makeSpecklePattern(97.3, 64, null, 'rgba(255,255,255,0.08)', 'rgba(20,22,28,0.12)', 120, 2, 2);
  if (swSpeckle) {
    swCtx.fillStyle = swSpeckle;
    swCtx.fillRect(0, 0, 512, 512);
  }
  for (let i = 0; i <= 512; i += slab) {
    swCtx.fillStyle = 'rgba(22,25,32,0.78)';
    swCtx.fillRect(i - 3, 0, 6, 512);
    swCtx.fillRect(0, i - 3, 512, 6);
    swHCtx.fillStyle = 'rgb(64,64,64)';
    swHCtx.fillRect(i * 0.25 - 1, 0, 2, 128);
    swHCtx.fillRect(0, i * 0.25 - 1, 128, 2);
    swAoCtx.fillStyle = 'rgb(112,112,112)';
    swAoCtx.fillRect(i * 0.25 - 2, 0, 4, 128);
    swAoCtx.fillRect(0, i * 0.25 - 2, 128, 4);
  }
  const sidewalkMap = track(finalizeTex(swC, true, maxAniso, 28, 28));
  const sidewalkNormal = track(heightToNormal(swH, maxAniso, 1.45));
  sidewalkNormal.repeat.set(28, 28);
  const sidewalkAo = track(finalizeTex(swAoC, false, maxAniso, 28, 28));

  // =========================================================================
  // 3. ARCHITECTURAL CURTAIN-WALL GLASS SKYSCRAPER (1024px, Anti-Moire!)
  // Wide anodized aluminum mullions + deep tinted sky reflections + faux interiors
  // =========================================================================
  const [glC, glCtx] = makeCanvas(1024, 1024);
  const [glE, glECtx] = makeCanvas(512, 512);
  const [glH, glHCtx] = makeCanvas(256, 256);

  // Structural titanium-slate curtain frame base
  glCtx.fillStyle = '#243244';
  glCtx.fillRect(0, 0, 1024, 1024);
  glECtx.fillStyle = '#000000';
  glECtx.fillRect(0, 0, 512, 512);
  glHCtx.fillStyle = 'rgb(208,208,208)';
  glHCtx.fillRect(0, 0, 256, 256);

  const glFloors = 8;
  const glCols = 6;
  const glRowH = 1024 / glFloors;
  const glColW = 1024 / glCols;

  for (let r = 0; r < glFloors; r++) {
    const ry = r * glRowH;
    // Bold horizontal spandrel floor slab (reads cleanly even from 500m!)
    const spandrelG = glCtx.createLinearGradient(0, ry, 0, ry + 34);
    spandrelG.addColorStop(0, '#3e526a');
    spandrelG.addColorStop(0.5, '#2b3b4e');
    spandrelG.addColorStop(1, '#18222e');
    glCtx.fillStyle = spandrelG;
    glCtx.fillRect(0, ry, 1024, 34);

    // Subtle mechanical louver band on floor 4 for architectural realism
    const isMechFloor = r === 4;

    for (let c = 0; c < glCols; c++) {
      const rx = c * glColW;
      const wx = rx + 14;
      const wy = ry + 36;
      const ww = glColW - 28;
      const wh = glRowH - 46;

      // Vertical pilaster highlight
      glCtx.fillStyle = '#475e78';
      glCtx.fillRect(rx, ry, 8, glRowH);
      glCtx.fillStyle = '#151e29';
      glCtx.fillRect(rx + 8, ry, 6, glRowH);

      // Recessed glass normal depth
      glHCtx.fillStyle = 'rgb(76,76,76)';
      glHCtx.fillRect(wx * 0.25, wy * 0.25, ww * 0.25, wh * 0.25);

      if (isMechFloor) {
        glCtx.fillStyle = '#1c2633';
        glCtx.fillRect(wx, wy, ww, wh);
        for (let ly = wy + 8; ly < wy + wh - 4; ly += 12) {
          glCtx.fillStyle = '#334559';
          glCtx.fillRect(wx + 4, ly, ww - 8, 5);
        }
        continue;
      }

      const h = detRand(r * 41.3 + c * 17.9);
      const isWarmLit = h > 0.62;
      const isCoolLit = !isWarmLit && h > 0.44;
      const isAccentLit = h > 0.93;

      // Faux 3D interior room ceiling -> floor gradient + sky reflection sheen
      const winG = glCtx.createLinearGradient(wx, wy, wx + ww * 0.4, wy + wh);
      if (isAccentLit) {
        winG.addColorStop(0, '#6a468c');
        winG.addColorStop(0.45, '#3d2a5c');
        winG.addColorStop(1, '#1d1630');
      } else if (isWarmLit) {
        winG.addColorStop(0, '#6c7c8e');
        winG.addColorStop(0.32, '#8b7454');
        winG.addColorStop(0.75, '#4c3e2e');
        winG.addColorStop(1, '#222633');
      } else if (isCoolLit) {
        winG.addColorStop(0, '#5a84a8');
        winG.addColorStop(0.5, '#3b5d7a');
        winG.addColorStop(1, '#1d2f42');
      } else {
        winG.addColorStop(0, '#466482');
        winG.addColorStop(0.42, '#24394f');
        winG.addColorStop(1, '#131f2e');
      }
      glCtx.fillStyle = winG;
      glCtx.fillRect(wx, wy, ww, wh);

      // Diagonal glass sky-reflection sheen
      glCtx.fillStyle = 'rgba(186, 224, 255, 0.14)';
      glCtx.beginPath();
      glCtx.moveTo(wx, wy);
      glCtx.lineTo(wx + ww * 0.65, wy);
      glCtx.lineTo(wx + ww * 0.18, wy + wh);
      glCtx.lineTo(wx, wy + wh);
      glCtx.closePath();
      glCtx.fill();

      // Interior blinds / office desk silhouette band
      if (h > 0.25 && h < 0.72) {
        const blindH = Math.round(wh * (0.18 + (h * 0.35)));
        glCtx.fillStyle = 'rgba(16, 24, 34, 0.48)';
        glCtx.fillRect(wx, wy, ww, blindH);
      }
      // Subtle center glass transom bar
      glCtx.fillStyle = 'rgba(26, 38, 52, 0.72)';
      glCtx.fillRect(wx + ww * 0.5 - 3, wy, 6, wh);

      // Matching night emissive window mask
      if (isWarmLit || isCoolLit || isAccentLit) {
        glECtx.fillStyle = isAccentLit ? '#c084fc' : isWarmLit ? '#ffd08a' : '#8ad2ff';
        glECtx.globalAlpha = isAccentLit ? 0.52 : isWarmLit ? 0.46 : 0.3;
        glECtx.fillRect(wx * 0.5 + 2, wy * 0.5 + 3, ww * 0.5 - 4, wh * 0.5 - 6);
        glECtx.globalAlpha = 1;
      }
    }
  }

  const glassTowerMap = track(finalizeTex(glC, true, maxAniso, 1, 2));
  const glassTowerEmissive = track(finalizeTex(glE, true, maxAniso, 1, 2));
  const glassTowerNormal = track(heightToNormal(glH, maxAniso, 1.4));
  glassTowerNormal.repeat.set(1, 2);

  // =========================================================================
  // 4. SOLARIS ART-DECO LIMESTONE & TERRACOTTA FACADE (1024px)
  // Bold fluted deco pilasters, stepped window surrounds, sunlit coastal stone
  // =========================================================================
  const [vdC, vdCtx] = makeCanvas(1024, 1024);
  const [vdE, vdECtx] = makeCanvas(512, 512);
  const [vdH, vdHCtx] = makeCanvas(256, 256);

  vdCtx.fillStyle = '#ddd0be';
  vdCtx.fillRect(0, 0, 1024, 1024);
  vdECtx.fillStyle = '#000000';
  vdECtx.fillRect(0, 0, 512, 512);
  vdHCtx.fillStyle = 'rgb(185,185,185)';
  vdHCtx.fillRect(0, 0, 256, 256);

  // Subtle carved travertine stone block variation
  for (let i = 0; i < 64; i++) {
    const bx = (i % 8) * 128;
    const by = Math.floor(i / 8) * 128;
    const tint = Math.round((detRand(i * 9.3) - 0.5) * 18);
    vdCtx.fillStyle = `rgb(${221 + tint},${208 + tint},${190 + tint})`;
    vdCtx.fillRect(bx + 2, by + 2, 124, 124);
  }

  const vdFloors = 6;
  const vdCols = 4;
  const vdRowH = 1024 / vdFloors;
  const vdColW = 1024 / vdCols;

  for (let r = 0; r < vdFloors; r++) {
    const ry = r * vdRowH;
    // Carved Art-Deco geometric cornice frieze band
    vdCtx.fillStyle = '#b9a690';
    vdCtx.fillRect(0, ry, 1024, 24);
    vdCtx.fillStyle = '#ede3d4';
    vdCtx.fillRect(0, ry + 4, 1024, 7);
    vdCtx.fillStyle = 'rgba(54,40,30,0.34)';
    vdCtx.fillRect(0, ry + 24, 1024, 10);
    vdHCtx.fillStyle = 'rgb(236,236,236)';
    vdHCtx.fillRect(0, ry * 0.25, 256, 6);

    for (let c = 0; c < vdCols; c++) {
      const rx = c * vdColW;
      // Fluted Deco vertical pier
      vdCtx.fillStyle = '#ede4d8';
      vdCtx.fillRect(rx + 6, ry, 14, vdRowH);
      vdCtx.fillStyle = '#b09d88';
      vdCtx.fillRect(rx + 20, ry, 10, vdRowH);

      const wx = rx + 46;
      const wy = ry + 40;
      const ww = vdColW - 80;
      const wh = vdRowH - 64;

      // Deep bronze recessed window frame
      vdCtx.fillStyle = '#4e4238';
      vdCtx.fillRect(wx - 8, wy - 8, ww + 16, wh + 16);
      vdHCtx.fillStyle = 'rgb(64,64,64)';
      vdHCtx.fillRect(wx * 0.25, wy * 0.25, ww * 0.25, wh * 0.25);

      const h = detRand(r * 23.7 + c * 53.1);
      const wg = vdCtx.createLinearGradient(wx, wy, wx, wy + wh);
      if (h > 0.55) {
        wg.addColorStop(0, '#5a6d7d');
        wg.addColorStop(0.45, '#7e664b');
        wg.addColorStop(1, '#302822');
      } else {
        wg.addColorStop(0, '#3a546b');
        wg.addColorStop(0.5, '#223548');
        wg.addColorStop(1, '#15212d');
      }
      vdCtx.fillStyle = wg;
      vdCtx.fillRect(wx, wy, ww, wh);

      // Art-Deco brass mullions
      vdCtx.fillStyle = '#8b745a';
      vdCtx.fillRect(wx + ww * 0.5 - 3, wy, 6, wh);
      vdCtx.fillRect(wx, wy + wh * 0.34, ww, 5);

      // Carved stone sill
      vdCtx.fillStyle = '#efe5d6';
      vdCtx.fillRect(wx - 12, wy + wh + 6, ww + 24, 10);

      if (h > 0.55) {
        vdECtx.fillStyle = h > 0.85 ? '#ff9de2' : '#ffd28e';
        vdECtx.globalAlpha = 0.42;
        vdECtx.fillRect(wx * 0.5 + 2, wy * 0.5 + 2, ww * 0.5 - 4, wh * 0.5 - 4);
        vdECtx.globalAlpha = 1;
      }
    }
  }

  const viceArtDecoMap = track(finalizeTex(vdC, true, maxAniso, 1, 2));
  const viceArtDecoEmissive = track(finalizeTex(vdE, true, maxAniso, 1, 2));
  const viceArtDecoNormal = track(heightToNormal(vdH, maxAniso, 1.55));
  viceArtDecoNormal.repeat.set(1, 2);

  // =========================================================================
  // 5. CLASSIC HERITAGE BRICK & CARVED STONE BROWNSTONE FACADE (1024px)
  // Authentic running-bond brick courses + limestone lintels + recessed sash windows
  // =========================================================================
  const [brC, brCtx] = makeCanvas(1024, 1024);
  const [brH, brHCtx] = makeCanvas(256, 256);

  brCtx.fillStyle = '#6f3e31';
  brCtx.fillRect(0, 0, 1024, 1024);
  brHCtx.fillStyle = 'rgb(165,165,165)';
  brHCtx.fillRect(0, 0, 256, 256);

  // Macro running-bond brick masonry courses (wide enough to stay crisp at distance!)
  const brickH = 16;
  const brickW = 48;
  for (let row = 0; row < 1024 / brickH; row++) {
    const y = row * brickH;
    const offset = (row % 2) * (brickW * 0.5);
    for (let col = -1; col <= 1024 / brickW; col++) {
      const x = col * brickW + offset;
      const v = detRand(row * 37 + col * 19);
      const rCol = Math.round(104 + v * 36);
      const gCol = Math.round(56 + v * 22);
      const bCol = Math.round(44 + v * 16);
      brCtx.fillStyle = `rgb(${rCol},${gCol},${bCol})`;
      brCtx.fillRect(x + 2, y + 2, brickW - 4, brickH - 3);
    }
  }
  // Subtle weathering gradient per floor
  const brFloors = 6;
  const brCols = 5;
  const brRowH = 1024 / brFloors;
  const brColW = 1024 / brCols;

  for (let r = 0; r < brFloors; r++) {
    const ry = r * brRowH;
    // Carved brownstone stringcourse belt
    brCtx.fillStyle = '#9b8d7e';
    brCtx.fillRect(0, ry, 1024, 18);
    brCtx.fillStyle = 'rgba(20,12,10,0.36)';
    brCtx.fillRect(0, ry + 18, 1024, 10);
    brHCtx.fillStyle = 'rgb(225,225,225)';
    brHCtx.fillRect(0, ry * 0.25, 256, 5);

    for (let c = 0; c < brCols; c++) {
      const rx = c * brColW;
      const wx = rx + 36;
      const wy = ry + 38;
      const ww = brColW - 72;
      const wh = brRowH - 64;

      // Stone lintel & keystone above window
      brCtx.fillStyle = '#b2a493';
      brCtx.fillRect(wx - 10, wy - 14, ww + 20, 14);
      brCtx.fillStyle = '#c8baa7';
      brCtx.fillRect(wx + ww * 0.5 - 12, wy - 18, 24, 18);
      // Stone sill below window
      brCtx.fillStyle = '#a69887';
      brCtx.fillRect(wx - 8, wy + wh + 2, ww + 16, 12);

      // Dark wood sash frame + recessed glass
      brCtx.fillStyle = '#251d1a';
      brCtx.fillRect(wx - 4, wy - 2, ww + 8, wh + 4);
      brHCtx.fillStyle = 'rgb(62,62,62)';
      brHCtx.fillRect(wx * 0.25, wy * 0.25, ww * 0.25, wh * 0.25);

      const h = detRand(r * 19.1 + c * 43.7);
      const wg = brCtx.createLinearGradient(wx, wy, wx, wy + wh);
      if (h > 0.62) {
        wg.addColorStop(0, '#5c6670');
        wg.addColorStop(0.5, '#8c6b42');
        wg.addColorStop(1, '#3a2c1c');
      } else {
        wg.addColorStop(0, '#364659');
        wg.addColorStop(0.55, '#1d2836');
        wg.addColorStop(1, '#10161e');
      }
      brCtx.fillStyle = wg;
      brCtx.fillRect(wx, wy, ww, wh);

      // Classic white/cream sash muntins
      brCtx.fillStyle = '#d4cbbd';
      brCtx.fillRect(wx, wy + wh * 0.48, ww, 5);
      brCtx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
    }
  }

  const brickFacadeMap = track(finalizeTex(brC, true, maxAniso, 1, 2));
  const brickFacadeNormal = track(heightToNormal(brH, maxAniso, 1.65));
  brickFacadeNormal.repeat.set(1, 2);

  // =========================================================================
  // 6. METROPOLITAN LIMESTONE MASONRY (1024px)
  // =========================================================================
  const [lmC, lmCtx] = makeCanvas(1024, 1024);
  const [lmE, lmECtx] = makeCanvas(512, 512);
  const [lmH, lmHCtx] = makeCanvas(256, 256);

  lmCtx.fillStyle = '#aba093';
  lmCtx.fillRect(0, 0, 1024, 1024);
  lmECtx.fillStyle = '#000000';
  lmECtx.fillRect(0, 0, 512, 512);
  lmHCtx.fillStyle = 'rgb(184,184,184)';
  lmHCtx.fillRect(0, 0, 256, 256);

  // Ashlar stone blocks
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 8; col++) {
      const tint = Math.round((detRand(row * 29 + col * 11) - 0.5) * 16);
      lmCtx.fillStyle = `rgb(${171 + tint},${160 + tint},${147 + tint})`;
      lmCtx.fillRect(col * 128 + 2, row * 64 + 2, 124, 60);
    }
  }

  const lmFloors = 8;
  const lmCols = 6;
  const lmRowH = 1024 / lmFloors;
  const lmColW = 1024 / lmCols;
  for (let r = 0; r < lmFloors; r++) {
    const ry = r * lmRowH;
    lmCtx.fillStyle = '#7c7063';
    lmCtx.fillRect(0, ry, 1024, 16);
    lmCtx.fillStyle = 'rgba(20,16,14,0.3)';
    lmCtx.fillRect(0, ry + 16, 1024, 10);
    for (let c = 0; c < lmCols; c++) {
      const wx = c * lmColW + 26;
      const wy = ry + 32;
      const ww = lmColW - 52;
      const wh = lmRowH - 48;

      const h = detRand(r * 31 + c * 17);
      const wg = lmCtx.createLinearGradient(wx, wy, wx, wy + wh);
      wg.addColorStop(0, h > 0.65 ? '#756651' : '#2e3c52');
      wg.addColorStop(1, '#141c28');
      lmCtx.fillStyle = wg;
      lmCtx.fillRect(wx, wy, ww, wh);

      lmCtx.strokeStyle = '#5c5249';
      lmCtx.lineWidth = 6;
      lmCtx.strokeRect(wx, wy, ww, wh);
      lmHCtx.fillStyle = 'rgb(74,74,74)';
      lmHCtx.fillRect(wx * 0.25, wy * 0.25, ww * 0.25, wh * 0.25);

      if (h > 0.65) {
        lmECtx.fillStyle = '#ffcf86';
        lmECtx.globalAlpha = 0.44;
        lmECtx.fillRect(wx * 0.5 + 2, wy * 0.5 + 3, ww * 0.5 - 4, wh * 0.5 - 6);
        lmECtx.globalAlpha = 1;
      }
    }
  }
  const limestoneMap = track(finalizeTex(lmC, true, maxAniso, 1, 2));
  const limestoneEmissive = track(finalizeTex(lmE, true, maxAniso, 1, 2));
  const limestoneNormal = track(heightToNormal(lmH, maxAniso, 1.3));
  limestoneNormal.repeat.set(1, 2);

  // =========================================================================
  // 7. ORGANIC COASTAL PARK GRASS (512px) + NORMAL + GOLDEN SAND
  // =========================================================================
  const [grC, grCtx] = makeCanvas(512, 512);
  const [grH, grHCtx] = makeCanvas(128, 128);
  grCtx.fillStyle = '#3b6439';
  grCtx.fillRect(0, 0, 512, 512);
  grHCtx.fillStyle = 'rgb(128,128,128)';
  grHCtx.fillRect(0, 0, 128, 128);

  paintMacroBlotches(grCtx, 512, 211.7, 'rgba(42,78,38,0.34)', 'rgba(84,126,64,0.28)', 36);
  const grBlade = makeSpecklePattern(317.9, 64, null, 'rgba(104,148,76,0.32)', 'rgba(28,54,28,0.32)', 210, 2, 4);
  if (grBlade) {
    grCtx.fillStyle = grBlade;
    grCtx.fillRect(0, 0, 512, 512);
  }
  const grBump = makeSpecklePattern(409.1, 64, null, 'rgb(154,154,154)', 'rgb(102,102,102)', 150, 2, 3);
  if (grBump) {
    grHCtx.fillStyle = grBump;
    grHCtx.fillRect(0, 0, 128, 128);
  }

  const parkGrassMap = track(finalizeTex(grC, true, maxAniso, 14, 14));
  const parkGrassNormal = track(heightToNormal(grH, maxAniso, 1.35));
  parkGrassNormal.repeat.set(14, 14);

  const [snC, snCtx] = makeCanvas(512, 512);
  snCtx.fillStyle = '#dfc398';
  snCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 8) {
    snCtx.fillStyle = y % 16 === 0 ? 'rgba(182,146,96,0.18)' : 'rgba(255,244,218,0.14)';
    snCtx.fillRect(0, y, 512, 4);
  }
  const sandMap = track(finalizeTex(snC, true, maxAniso, 8, 22));

  // =========================================================================
  // 8. SUBURBAN CLAPBOARD, ROOF SHINGLES & INDUSTRIAL HARBOR CONCRETE
  // =========================================================================
  const [sbC, sbCtx] = makeCanvas(256, 256);
  sbCtx.fillStyle = '#dfd8cc';
  sbCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    sbCtx.fillStyle = 'rgba(72,66,58,0.28)';
    sbCtx.fillRect(0, y + 13, 256, 3);
  }
  const suburbWallMap = track(finalizeTex(sbC, true, maxAniso, 2, 2));

  const [rfC, rfCtx] = makeCanvas(256, 256);
  rfCtx.fillStyle = '#3d3942';
  rfCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 24) {
    rfCtx.fillStyle = y % 48 === 0 ? '#49434f' : '#35313a';
    rfCtx.fillRect(0, y, 256, 21);
    rfCtx.fillStyle = 'rgba(12,10,16,0.45)';
    rfCtx.fillRect(0, y + 21, 256, 3);
  }
  const suburbRoofMap = track(finalizeTex(rfC, true, maxAniso, 3, 3));

  const [hcC, hcCtx] = makeCanvas(512, 512);
  hcCtx.fillStyle = '#5c6068';
  hcCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 56; i++) {
    const x = (i * 83) % 512;
    const y = (i * 127) % 512;
    hcCtx.fillStyle = i % 2 === 0 ? 'rgba(30,33,40,0.2)' : 'rgba(130,136,148,0.14)';
    hcCtx.fillRect(x, y, 72, 48);
  }
  hcCtx.strokeStyle = 'rgba(20,22,28,0.52)';
  hcCtx.lineWidth = 6;
  hcCtx.strokeRect(4, 4, 504, 504);
  hcCtx.beginPath();
  hcCtx.moveTo(0, 256);
  hcCtx.lineTo(512, 256);
  hcCtx.stroke();
  const harborConcreteMap = track(finalizeTex(hcC, true, maxAniso, 8, 8));

  // =========================================================================
  // 9. CEL ROYAL-PURPLE & DEEP PLUM ATHLETIC MICRO-WEAVE
  // =========================================================================
  const [vsC, vsCtx] = makeCanvas(256, 256);
  const [vsH, vsHCtx] = makeCanvas(256, 256);
  vsCtx.fillStyle = '#5b21b6';
  vsCtx.fillRect(0, 0, 256, 256);
  vsHCtx.fillStyle = 'rgb(120,120,120)';
  vsHCtx.fillRect(0, 0, 256, 256);

  const step = 16;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const ox = (y / step) % 2 === 0 ? 0 : step * 0.5;
      vsCtx.fillStyle = 'rgba(46, 16, 101, 0.36)';
      vsCtx.fillRect(x + ox - 5, y - 5, 10, 10);
      vsCtx.strokeStyle = 'rgba(196, 181, 253, 0.24)';
      vsCtx.lineWidth = 1;
      vsCtx.strokeRect(x + ox - 5, y - 5, 10, 10);
      vsHCtx.fillStyle = 'rgb(156,156,156)';
      vsHCtx.fillRect(x + ox - 4, y - 4, 8, 8);
    }
  }
  vsCtx.strokeStyle = 'rgba(244, 242, 248, 0.42)';
  vsCtx.lineWidth = 2;
  vsCtx.beginPath();
  vsCtx.moveTo(0, 128);
  vsCtx.lineTo(256, 128);
  vsCtx.stroke();

  const villainSuitMap = track(finalizeTex(vsC, true, maxAniso, 3, 3));
  const villainSuitNormal = track(heightToNormal(vsH, maxAniso, 0.6));

  // =========================================================================
  // 9B. CORRUGATED STEEL SHIPPING CONTAINER (512px) + NORMAL (Default on ALL presets!)
  // =========================================================================
  const [ctC, ctCtx] = makeCanvas(512, 512);
  const [ctH, ctHCtx] = makeCanvas(256, 256);
  ctCtx.fillStyle = '#d4d8de';
  ctCtx.fillRect(0, 0, 512, 512);
  ctHCtx.fillStyle = 'rgb(128,128,128)';
  ctHCtx.fillRect(0, 0, 256, 256);

  // Heavy top & bottom steel I-beam rails
  ctCtx.fillStyle = '#9aa2ad';
  ctCtx.fillRect(0, 0, 512, 34);
  ctCtx.fillRect(0, 478, 512, 34);
  ctCtx.fillStyle = 'rgba(20,24,30,0.42)';
  ctCtx.fillRect(0, 34, 512, 8);
  ctCtx.fillRect(0, 470, 512, 8);
  ctHCtx.fillStyle = 'rgb(228,228,228)';
  ctHCtx.fillRect(0, 0, 256, 18);
  ctHCtx.fillRect(0, 238, 256, 18);

  // Vertical trapezoidal steel corrugation ribs
  for (let x = 22; x < 490; x += 24) {
    const ribGrad = ctCtx.createLinearGradient(x, 0, x + 24, 0);
    ribGrad.addColorStop(0, '#a2abb6');
    ribGrad.addColorStop(0.28, '#eef2f6');
    ribGrad.addColorStop(0.55, '#c6ced8');
    ribGrad.addColorStop(0.85, '#7c8591');
    ribGrad.addColorStop(1, '#9ca5b0');
    ctCtx.fillStyle = ribGrad;
    ctCtx.fillRect(x, 42, 24, 428);

    ctHCtx.fillStyle = 'rgb(218,218,218)';
    ctHCtx.fillRect(x * 0.5, 21, 6, 214);
    ctHCtx.fillStyle = 'rgb(64,64,64)';
    ctHCtx.fillRect(x * 0.5 + 6, 21, 6, 214);
  }
  // Corner castings & vertical door posts
  ctCtx.fillStyle = '#8b94a0';
  ctCtx.fillRect(0, 0, 24, 512);
  ctCtx.fillRect(488, 0, 24, 512);
  ctCtx.strokeStyle = 'rgba(18,22,28,0.52)';
  ctCtx.lineWidth = 4;
  ctCtx.strokeRect(4, 4, 504, 504);

  // Subtle industrial weathering & rust streaks near lower seam
  for (let i = 0; i < 48; i++) {
    const rx = detRand(i * 7.3) * 480 + 16;
    const ry = 350 + detRand(i * 11.9) * 135;
    ctCtx.fillStyle = i % 2 === 0 ? 'rgba(92,52,30,0.22)' : 'rgba(34,38,44,0.18)';
    ctCtx.fillRect(rx, ry, 8 + detRand(i * 3.1) * 18, 12 + detRand(i * 5.7) * 34);
  }
  // Crisp white cargo stencil serial & logo stripe
  ctCtx.fillStyle = 'rgba(255,255,255,0.84)';
  ctCtx.fillRect(36, 74, 150, 12);
  ctCtx.font = 'bold 26px monospace';
  ctCtx.fillText('IRONPORT', 36, 122);
  ctCtx.font = 'bold 18px monospace';
  ctCtx.fillText('CELU 482910', 340, 108);
  ctCtx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctCtx.lineWidth = 3;
  ctCtx.strokeRect(334, 84, 134, 34);

  const containerMap = track(finalizeTex(ctC, true, maxAniso, 1, 1));
  const containerNormal = track(heightToNormal(ctH, maxAniso, 1.55));

  // =========================================================================
  // 9C. MAX-QUALITY POLICE TACTICAL ARMOR, CITIZEN FABRIC & VEHICLE METALLIC
  // =========================================================================
  const [polC, polCtx] = makeCanvas(256, 256);
  polCtx.fillStyle = '#d8dee8';
  polCtx.fillRect(0, 0, 256, 256);
  // Ballistic Kevlar micro-weave grid
  for (let y = 0; y < 256; y += 8) {
    for (let x = 0; x < 256; x += 8) {
      polCtx.fillStyle = (x + y) % 16 === 0 ? 'rgba(18,26,42,0.24)' : 'rgba(255,255,255,0.08)';
      polCtx.fillRect(x, y, 4, 4);
    }
  }
  // Tactical vest armor plate seams & belt harness
  polCtx.strokeStyle = 'rgba(12,18,30,0.58)';
  polCtx.lineWidth = 4;
  polCtx.strokeRect(24, 34, 208, 132);
  polCtx.beginPath();
  polCtx.moveTo(128, 34);
  polCtx.lineTo(128, 166);
  polCtx.stroke();
  polCtx.fillStyle = '#253147';
  polCtx.fillRect(0, 184, 256, 26);
  polCtx.fillStyle = '#e5b94c';
  polCtx.fillRect(112, 188, 32, 18); // Belt buckle
  polCtx.fillRect(46, 54, 24, 28); // Metallic chest badge
  polCtx.fillStyle = '#38bdf8';
  polCtx.fillRect(160, 62, 54, 12); // Reflective tactical stripe
  const policeUniformMap = track(finalizeTex(polC, true, maxAniso, 1, 1));

  const [citC, citCtx] = makeCanvas(256, 256);
  citCtx.fillStyle = '#e4e7ec';
  citCtx.fillRect(0, 0, 256, 256);
  // Woven denim/cotton jacket texture & vertical stitching
  for (let y = 0; y < 256; y += 4) {
    citCtx.fillStyle = y % 8 === 0 ? 'rgba(30,36,48,0.12)' : 'rgba(255,255,255,0.07)';
    citCtx.fillRect(0, y, 256, 2);
  }
  for (let x = 0; x < 256; x += 6) {
    citCtx.fillStyle = 'rgba(22,28,40,0.08)';
    citCtx.fillRect(x, 0, 2, 256);
  }
  // Collar lapel & jacket seam details
  citCtx.strokeStyle = 'rgba(24,30,42,0.38)';
  citCtx.lineWidth = 3;
  citCtx.beginPath();
  citCtx.moveTo(128, 0);
  citCtx.lineTo(128, 256);
  citCtx.stroke();
  citCtx.strokeRect(28, 140, 68, 48);
  citCtx.strokeRect(160, 140, 68, 48);
  const citizenFabricMap = track(finalizeTex(citC, true, maxAniso, 1, 1));

  const [vehC, vehCtx] = makeCanvas(256, 256);
  const vehGrad = vehCtx.createLinearGradient(0, 0, 0, 256);
  vehGrad.addColorStop(0, '#f4f7fb');
  vehGrad.addColorStop(0.45, '#e2e8f0');
  vehGrad.addColorStop(0.52, '#b8c4d4');
  vehGrad.addColorStop(1, '#d2dae6');
  vehCtx.fillStyle = vehGrad;
  vehCtx.fillRect(0, 0, 256, 256);
  const vehFlake = makeSpecklePattern(519.3, 64, null, 'rgba(255,255,255,0.22)', 'rgba(30,40,56,0.1)', 140, 2, 2);
  if (vehFlake) {
    vehCtx.fillStyle = vehFlake;
    vehCtx.fillRect(0, 0, 256, 256);
  }
  // Automotive door shut-lines, trim molding & vent louvers
  vehCtx.strokeStyle = 'rgba(18,24,34,0.52)';
  vehCtx.lineWidth = 3;
  vehCtx.strokeRect(8, 8, 240, 240);
  vehCtx.beginPath();
  vehCtx.moveTo(86, 12);
  vehCtx.lineTo(86, 244);
  vehCtx.moveTo(170, 12);
  vehCtx.lineTo(170, 244);
  vehCtx.stroke();
  vehCtx.fillStyle = 'rgba(22,28,38,0.45)';
  vehCtx.fillRect(0, 168, 256, 10);
  vehCtx.fillStyle = 'rgba(255,255,255,0.42)';
  vehCtx.fillRect(0, 164, 256, 4);
  const vehicleBodyMap = track(finalizeTex(vehC, true, maxAniso, 1, 1));

  // =========================================================================
  // 10. SOFT RADIAL CONTACT SHADOW & FOUNDATION AMBIENT OCCLUSION
  // =========================================================================
  const [csC, csCtx] = makeCanvas(128, 128);
  const csg = csCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
  csg.addColorStop(0, 'rgba(0,0,0,0.72)');
  csg.addColorStop(0.5, 'rgba(0,0,0,0.34)');
  csg.addColorStop(1, 'rgba(0,0,0,0)');
  csCtx.fillStyle = csg;
  csCtx.fillRect(0, 0, 128, 128);
  const contactShadowTex = track(finalizeTex(csC, false, 1));
  contactShadowTex.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowTex.wrapT = THREE.ClampToEdgeWrapping;

  const [aoC, aoCtx] = makeCanvas(64, 64);
  const aog = aoCtx.createLinearGradient(0, 64, 0, 0);
  aog.addColorStop(0, 'rgba(4, 5, 10, 0.72)');
  aog.addColorStop(0.35, 'rgba(4, 5, 10, 0.34)');
  aog.addColorStop(1, 'rgba(4, 5, 10, 0)');
  aoCtx.fillStyle = aog;
  aoCtx.fillRect(0, 0, 64, 64);
  const foundationAoTex = track(finalizeTex(aoC, false, 1));
  foundationAoTex.wrapS = THREE.RepeatWrapping;
  foundationAoTex.wrapT = THREE.ClampToEdgeWrapping;

  const setAnisotropy = (aniso: number) => {
    const clamped = Math.max(1, Math.min(maxAniso, Math.round(aniso)));
    for (const t of created) {
      if (t === contactShadowTex || t === foundationAoTex) continue;
      if (t.anisotropy !== clamped) {
        t.anisotropy = clamped;
        t.needsUpdate = true;
      }
    }
  };

  return {
    asphaltMap,
    asphaltRoughness,
    asphaltNormal,
    sidewalkMap,
    sidewalkNormal,
    sidewalkAo,
    glassTowerMap,
    glassTowerEmissive,
    glassTowerNormal,
    limestoneMap,
    limestoneEmissive,
    limestoneNormal,
    brickFacadeMap,
    brickFacadeNormal,
    viceArtDecoMap,
    viceArtDecoEmissive,
    viceArtDecoNormal,
    parkGrassMap,
    parkGrassNormal,
    sandMap,
    suburbWallMap,
    suburbRoofMap,
    harborConcreteMap,
    villainSuitMap,
    villainSuitNormal,
    containerMap,
    containerNormal,
    policeUniformMap,
    citizenFabricMap,
    vehicleBodyMap,
    contactShadowTex,
    foundationAoTex,
    setAnisotropy,
    dispose: () => {
      for (const t of created) t.dispose();
    },
  };
}
