import * as THREE from 'three';

// Bundled photorealistic HD PBR textures generated for The Celestial Cel
const HD_ASPHALT_URL = '/src/assets/images/hd_asphalt_road_1796334695059.jpg';
const HD_SIDEWALK_URL = '/src/assets/images/hd_sidewalk_pavers_1796334696212.jpg';
const HD_ARTDECO_URL = '/src/assets/images/hd_artdeco_facade_1796334697019.jpg';
const HD_GLASS_URL = '/src/assets/images/hd_glass_skyscraper_1796334705859.jpg';
const HD_BRICK_URL = '/src/assets/images/hd_brick_brownstone_1796334698514.jpg';
const HD_GRASS_URL = '/src/assets/images/hd_park_terrain_1796334698396.jpg';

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
  contactShadowTex: THREE.CanvasTexture;
  foundationAoTex: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

/**
 * Generates a crisp Sobel tangent-space normal map from any luminance canvas.
 */
function heightToNormalCanvas(srcCanvas: HTMLCanvasElement, strength = 1.4, outSize = 256): HTMLCanvasElement {
  const [sampleC, sampleCtx] = makeCanvas(outSize, outSize);
  sampleCtx.drawImage(srcCanvas, 0, 0, outSize, outSize);
  const src = sampleCtx.getImageData(0, 0, outSize, outSize).data;

  const [outCanvas, outCtx] = makeCanvas(outSize, outSize);
  const outImg = outCtx.createImageData(outSize, outSize);
  const dst = outImg.data;

  const lum = (x: number, y: number): number => {
    const cx = ((x % outSize) + outSize) % outSize;
    const cy = ((y % outSize) + outSize) % outSize;
    const i = (cy * outSize + cx) * 4;
    return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  };

  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      const tl = lum(x - 1, y - 1);
      const t = lum(x, y - 1);
      const tr = lum(x + 1, y - 1);
      const l = lum(x - 1, y);
      const r = lum(x + 1, y);
      const bl = lum(x - 1, y + 1);
      const b = lum(x, y + 1);
      const br = lum(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * outSize + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Generates a crevice Ambient Occlusion canvas from an albedo/height source.
 */
function buildCreviceAoCanvas(srcCanvas: HTMLCanvasElement, outSize = 256): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(outSize, outSize);
  ctx.drawImage(srcCanvas, 0, 0, outSize, outSize);
  const img = ctx.getImageData(0, 0, outSize, outSize);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    // Emphasize dark mortar/paver joints for strong tactile AO while keeping slabs bright
    const ao = Math.max(0.28, Math.min(1.0, 0.36 + l * 0.88));
    const v = Math.round(ao * 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function heightToNormal(heightCanvas: HTMLCanvasElement, strength = 1.2): THREE.CanvasTexture {
  const out = heightToNormalCanvas(heightCanvas, strength, Math.min(256, heightCanvas.width));
  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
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
  tex.anisotropy = Math.min(16, maxAniso);
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/**
 * Draws crisp yellow double centerlines + dashed white lane markings + subtle curb gutter AO
 * directly onto an asphalt canvas (re-invoked when the HD generated asphalt photo finishes loading).
 */
function paintRoadMarkingsOverAsphalt(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size / 512;
  // Subtle gutter edge ambient occlusion darkening along curbs
  const leftGutter = ctx.createLinearGradient(0, 0, 44 * s, 0);
  leftGutter.addColorStop(0, 'rgba(6,8,12,0.52)');
  leftGutter.addColorStop(1, 'rgba(6,8,12,0)');
  ctx.fillStyle = leftGutter;
  ctx.fillRect(0, 0, 44 * s, size);

  const rightGutter = ctx.createLinearGradient(size - 44 * s, 0, size, 0);
  rightGutter.addColorStop(0, 'rgba(6,8,12,0)');
  rightGutter.addColorStop(1, 'rgba(6,8,12,0.52)');
  ctx.fillStyle = rightGutter;
  ctx.fillRect(size - 44 * s, 0, 44 * s, size);

  // Subtle dark tire-wear tracks
  ctx.fillStyle = 'rgba(8, 10, 14, 0.22)';
  ctx.fillRect(92 * s, 0, 56 * s, size);
  ctx.fillRect(364 * s, 0, 56 * s, size);

  // Crisp double-yellow metropolitan median lines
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
 * Loads a generated HD texture asynchronously and blits it straight into live CanvasTextures
 * (albedo + derived Sobel normal + optional AO/emissive) so the scene renders immediately
 * on frame 0 and snaps to full photorealistic HD detail within milliseconds.
 */
function upgradeTextureWithHdImage(
  url: string,
  targetAlbedo: THREE.CanvasTexture,
  options: {
    normalTarget?: THREE.CanvasTexture;
    normalStrength?: number;
    aoTarget?: THREE.CanvasTexture;
    postDraw?: (ctx: CanvasRenderingContext2D, size: number) => void;
    tileOnCanvas?: number;
  } = {},
): void {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const canvas = targetAlbedo.image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = canvas.width;
    const tiles = options.tileOnCanvas ?? 1;
    const tileW = size / tiles;
    ctx.clearRect(0, 0, size, size);
    for (let ty = 0; ty < tiles; ty++) {
      for (let tx = 0; tx < tiles; tx++) {
        ctx.drawImage(img, tx * tileW, ty * tileW, tileW, tileW);
      }
    }
    if (options.postDraw) {
      options.postDraw(ctx, size);
    }
    targetAlbedo.needsUpdate = true;

    if (options.normalTarget) {
      const nCanvas = options.normalTarget.image as HTMLCanvasElement;
      const nCtx = nCanvas.getContext('2d');
      if (nCtx) {
        const computed = heightToNormalCanvas(canvas, options.normalStrength ?? 1.5, nCanvas.width);
        nCtx.clearRect(0, 0, nCanvas.width, nCanvas.height);
        nCtx.drawImage(computed, 0, 0);
        options.normalTarget.needsUpdate = true;
      }
    }

    if (options.aoTarget) {
      const aCanvas = options.aoTarget.image as HTMLCanvasElement;
      const aCtx = aCanvas.getContext('2d');
      if (aCtx) {
        const computedAo = buildCreviceAoCanvas(canvas, aCanvas.width);
        aCtx.clearRect(0, 0, aCanvas.width, aCanvas.height);
        aCtx.drawImage(computedAo, 0, 0);
        options.aoTarget.needsUpdate = true;
      }
    }
  };
  img.src = url;
}

/**
 * Generates & hydrates ultra-crisp HD PBR textures (Albedo + Sobel Normal + Roughness + AO)
 * for every road, sidewalk, building facade, park hill, and Cel's suit in The Celestial Cel.
 */
export function createCityTextures(renderer: THREE.WebGLRenderer): CityTextures {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const created: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    created.push(t);
    return t;
  };

  // =========================================================================
  // 1. HD PHOTOREALISTIC ASPHALT ROAD (1024px) + WET PUDDLE ROUGHNESS + NORMAL
  // =========================================================================
  const [aspC, aspCtx] = makeCanvas(1024, 1024);
  const [aspR, aspRCtx] = makeCanvas(512, 512);
  const [aspH, aspHCtx] = makeCanvas(256, 256);

  aspCtx.fillStyle = '#262830';
  aspCtx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 64; i++) {
    const x = (i * 193) % 1024;
    const y = (i * 311) % 1024;
    const r = 70 + (i % 5) * 35;
    const g = aspCtx.createRadialGradient(x, y, 8, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(18,20,25,0.28)' : 'rgba(52,55,64,0.18)');
    g.addColorStop(1, 'rgba(38,40,48,0)');
    aspCtx.fillStyle = g;
    aspCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  paintRoadMarkingsOverAsphalt(aspCtx, 1024);

  // Smooth streaked wet/dry puddle roughness
  aspRCtx.fillStyle = 'rgb(192,192,192)';
  aspRCtx.fillRect(0, 0, 512, 512);
  for (const laneX of [60, 332]) {
    const tg = aspRCtx.createLinearGradient(laneX, 0, laneX + 120, 0);
    tg.addColorStop(0, 'rgb(192,192,192)');
    tg.addColorStop(0.5, 'rgb(112,112,112)');
    tg.addColorStop(1, 'rgb(192,192,192)');
    aspRCtx.fillStyle = tg;
    aspRCtx.fillRect(laneX, 0, 120, 512);
  }
  for (let i = 0; i < 16; i++) {
    const px = (i * 137 + 40) % 512;
    const py = (i * 193 + 60) % 512;
    const rx = 40 + (i % 3) * 24;
    const ry = 85 + (i % 4) * 32;
    aspRCtx.save();
    aspRCtx.translate(px, py);
    aspRCtx.scale(1, ry / rx);
    const pg = aspRCtx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    pg.addColorStop(0, 'rgba(92,92,92,0.5)');
    pg.addColorStop(1, 'rgba(192,192,192,0)');
    aspRCtx.fillStyle = pg;
    aspRCtx.beginPath();
    aspRCtx.arc(0, 0, rx, 0, Math.PI * 2);
    aspRCtx.fill();
    aspRCtx.restore();
  }

  aspHCtx.fillStyle = 'rgb(128,128,128)';
  aspHCtx.fillRect(0, 0, 256, 256);

  const asphaltMap = track(finalizeTex(aspC, true, maxAniso, 1, 1));
  const asphaltRoughness = track(finalizeTex(aspR, false, maxAniso, 1, 1));
  const asphaltNormal = track(heightToNormal(aspH, 0.8));

  upgradeTextureWithHdImage(HD_ASPHALT_URL, asphaltMap, {
    normalTarget: asphaltNormal,
    normalStrength: 1.45,
    tileOnCanvas: 2,
    postDraw: (ctx, sz) => paintRoadMarkingsOverAsphalt(ctx, sz),
  });

  // =========================================================================
  // 2. HD METROPOLITAN SIDEWALK PAVERS (1024px) + NORMAL + CREVICE AO
  // =========================================================================
  const [swC, swCtx] = makeCanvas(1024, 1024);
  const [swH, swHCtx] = makeCanvas(256, 256);
  const [swAoC, swAoCtx] = makeCanvas(256, 256);
  swCtx.fillStyle = '#5c5e63';
  swCtx.fillRect(0, 0, 1024, 1024);
  swHCtx.fillStyle = 'rgb(148,148,148)';
  swHCtx.fillRect(0, 0, 256, 256);
  swAoCtx.fillStyle = 'rgb(230,230,230)';
  swAoCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i <= 1024; i += 256) {
    swCtx.strokeStyle = 'rgba(20,22,26,0.7)';
    swCtx.lineWidth = 10;
    swCtx.beginPath(); swCtx.moveTo(i, 0); swCtx.lineTo(i, 1024); swCtx.stroke();
    swCtx.beginPath(); swCtx.moveTo(0, i); swCtx.lineTo(1024, i); swCtx.stroke();
  }
  const sidewalkMap = track(finalizeTex(swC, true, maxAniso, 28, 28));
  const sidewalkNormal = track(heightToNormal(swH, 1.3));
  sidewalkNormal.repeat.set(28, 28);
  const sidewalkAo = track(finalizeTex(swAoC, false, maxAniso, 28, 28));

  upgradeTextureWithHdImage(HD_SIDEWALK_URL, sidewalkMap, {
    normalTarget: sidewalkNormal,
    normalStrength: 1.8,
    aoTarget: sidewalkAo,
  });

  // =========================================================================
  // 3. HD MODERN GLASS CURTAIN-WALL SKYSCRAPER (1024px) + EMISSIVE + NORMAL
  // =========================================================================
  const [glC, glCtx] = makeCanvas(1024, 1024);
  const [glE, glECtx] = makeCanvas(512, 512);
  const [glH, glHCtx] = makeCanvas(256, 256);

  glCtx.fillStyle = '#1b283c';
  glCtx.fillRect(0, 0, 1024, 1024);
  glECtx.fillStyle = '#000000';
  glECtx.fillRect(0, 0, 512, 512);
  glHCtx.fillStyle = 'rgb(160,160,160)';
  glHCtx.fillRect(0, 0, 256, 256);

  // Subtle warm office glow emissive mask aligned to window grid
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 8; c++) {
      const hash = ((r * 73 + c * 37) ^ (r * 19)) & 255;
      const x = c * 64 + 6;
      const y = r * 51.2 + 7;
      if (r >= 5 && (hash % 3 === 0 || hash % 2 === 0)) {
        glECtx.fillStyle = hash % 9 === 0 ? '#a855f7' : '#ffcf86';
        glECtx.globalAlpha = 0.42;
        glECtx.fillRect(x, y, 52, 36);
        glECtx.globalAlpha = 1;
      } else if (hash % 7 === 0) {
        glECtx.fillStyle = '#8fd8ff';
        glECtx.globalAlpha = 0.25;
        glECtx.fillRect(x, y, 52, 36);
        glECtx.globalAlpha = 1;
      }
    }
  }
  const glassTowerMap = track(finalizeTex(glC, true, maxAniso, 1, 2));
  const glassTowerEmissive = track(finalizeTex(glE, true, maxAniso, 1, 2));
  const glassTowerNormal = track(heightToNormal(glH, 1.3));
  glassTowerNormal.repeat.set(1, 2);

  upgradeTextureWithHdImage(HD_GLASS_URL, glassTowerMap, {
    normalTarget: glassTowerNormal,
    normalStrength: 1.5,
  });

  // =========================================================================
  // 4. HD VICE CITY ART-DECO LIMESTONE & TERRACOTTA FACADE (1024px)
  // =========================================================================
  const [vdC, vdCtx] = makeCanvas(1024, 1024);
  const [vdE, vdECtx] = makeCanvas(512, 512);
  const [vdH, vdHCtx] = makeCanvas(256, 256);
  vdCtx.fillStyle = '#e7d7c5';
  vdCtx.fillRect(0, 0, 1024, 1024);
  vdECtx.fillStyle = '#000000';
  vdECtx.fillRect(0, 0, 512, 512);
  vdHCtx.fillStyle = 'rgb(150,150,150)';
  vdHCtx.fillRect(0, 0, 256, 256);

  // Subtle warm interior window glow accents for dusk/night
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      if ((r + c) % 2 === 0) {
        vdECtx.fillStyle = '#ffd28e';
        vdECtx.globalAlpha = 0.32;
        vdECtx.fillRect(c * 170 + 42, r * 114 + 86, 86, 62);
        vdECtx.globalAlpha = 1;
      }
    }
  }

  const viceArtDecoMap = track(finalizeTex(vdC, true, maxAniso, 1, 2));
  const viceArtDecoEmissive = track(finalizeTex(vdE, true, maxAniso, 1, 2));
  const viceArtDecoNormal = track(heightToNormal(vdH, 1.6));
  viceArtDecoNormal.repeat.set(1, 2);

  upgradeTextureWithHdImage(HD_ARTDECO_URL, viceArtDecoMap, {
    normalTarget: viceArtDecoNormal,
    normalStrength: 1.85,
  });

  // =========================================================================
  // 5. HD CLASSIC BRICK & CARVED STONE BROWNSTONE FACADE (1024px)
  // =========================================================================
  const [brC, brCtx] = makeCanvas(1024, 1024);
  const [brH, brHCtx] = makeCanvas(256, 256);
  brCtx.fillStyle = '#6e4033';
  brCtx.fillRect(0, 0, 1024, 1024);
  brHCtx.fillStyle = 'rgb(140,140,140)';
  brHCtx.fillRect(0, 0, 256, 256);

  const brickFacadeMap = track(finalizeTex(brC, true, maxAniso, 1, 2));
  const brickFacadeNormal = track(heightToNormal(brH, 1.8));
  brickFacadeNormal.repeat.set(1, 2);

  upgradeTextureWithHdImage(HD_BRICK_URL, brickFacadeMap, {
    normalTarget: brickFacadeNormal,
    normalStrength: 2.1,
  });

  // =========================================================================
  // 6. CLASSIC METROPOLITAN LIMESTONE MASONRY (warm dusk tower variety)
  // =========================================================================
  const [lmC, lmCtx] = makeCanvas(512, 512);
  const [lmE, lmECtx] = makeCanvas(512, 512);
  const [lmH, lmHCtx] = makeCanvas(256, 256);
  lmCtx.fillStyle = '#a39586';
  lmCtx.fillRect(0, 0, 512, 512);
  lmECtx.fillStyle = '#000000';
  lmECtx.fillRect(0, 0, 512, 512);
  lmHCtx.fillStyle = 'rgb(178,178,178)';
  lmHCtx.fillRect(0, 0, 256, 256);

  for (let r = 0; r < 8; r++) {
    const ry = r * 64;
    // Recessed cornice ledge + AO shadow band
    lmCtx.fillStyle = '#73675b';
    lmCtx.fillRect(0, ry, 512, 8);
    lmCtx.fillStyle = 'rgba(20,16,14,0.28)';
    lmCtx.fillRect(0, ry + 8, 512, 5);
    for (let c = 0; c < 6; c++) {
      const wx = c * (512 / 6) + 14;
      const wy = ry + 16;
      const ww = 512 / 6 - 28;
      const wh = 40;
      lmCtx.fillStyle = '#1d2534';
      lmCtx.fillRect(wx, wy, ww, wh);
      // Window frame & sill AO
      lmCtx.strokeStyle = '#5c5249';
      lmCtx.lineWidth = 3;
      lmCtx.strokeRect(wx, wy, ww, wh);
      lmHCtx.fillStyle = 'rgb(80,80,80)';
      lmHCtx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);
      const hash = (r * 31 + c * 17) & 63;
      if (hash % 4 === 0) {
        lmECtx.fillStyle = '#ffcf86';
        lmECtx.fillRect(wx + 3, wy + 4, ww - 6, wh - 8);
      }
    }
  }
  const limestoneMap = track(finalizeTex(lmC, true, maxAniso, 1, 2));
  const limestoneEmissive = track(finalizeTex(lmE, true, maxAniso, 1, 2));
  const limestoneNormal = track(heightToNormal(lmH, 1.15));
  limestoneNormal.repeat.set(1, 2);

  // =========================================================================
  // 7. HD COASTAL PARK GRASS & ORGANIC TERRAIN (1024px) + NORMAL + GOLDEN SAND
  // =========================================================================
  const [grC, grCtx] = makeCanvas(1024, 1024);
  const [grH, grHCtx] = makeCanvas(256, 256);
  grCtx.fillStyle = '#365d37';
  grCtx.fillRect(0, 0, 1024, 1024);
  grHCtx.fillStyle = 'rgb(128,128,128)';
  grHCtx.fillRect(0, 0, 256, 256);

  const parkGrassMap = track(finalizeTex(grC, true, maxAniso, 14, 14));
  const parkGrassNormal = track(heightToNormal(grH, 1.3));
  parkGrassNormal.repeat.set(14, 14);

  upgradeTextureWithHdImage(HD_GRASS_URL, parkGrassMap, {
    normalTarget: parkGrassNormal,
    normalStrength: 1.5,
  });

  // Golden Vice Beach sand ripples texture
  const [snC, snCtx] = makeCanvas(512, 512);
  snCtx.fillStyle = '#dfc398';
  snCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 8) {
    snCtx.fillStyle = y % 16 === 0 ? 'rgba(182,146,96,0.16)' : 'rgba(255,244,218,0.12)';
    snCtx.fillRect(0, y, 512, 4);
  }
  const sandMap = track(finalizeTex(snC, true, maxAniso, 8, 22));

  // =========================================================================
  // 8. SUBURBAN CLAPBOARD, ROOF SHINGLES & HARBOR INDUSTRIAL CONCRETE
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
  for (let i = 0; i < 40; i++) {
    const x = (i * 83) % 512;
    const y = (i * 127) % 512;
    hcCtx.fillStyle = i % 2 === 0 ? 'rgba(30,33,40,0.18)' : 'rgba(130,136,148,0.12)';
    hcCtx.fillRect(x, y, 72, 48);
  }
  hcCtx.strokeStyle = 'rgba(20,22,28,0.5)';
  hcCtx.lineWidth = 6;
  hcCtx.strokeRect(4, 4, 504, 504);
  hcCtx.beginPath();
  hcCtx.moveTo(0, 256);
  hcCtx.lineTo(512, 256);
  hcCtx.stroke();
  const harborConcreteMap = track(finalizeTex(hcC, true, maxAniso, 8, 8));

  // =========================================================================
  // 9. CEL CHILL ROYAL-PURPLE & DEEP PLUM ATHLETIC MICRO-WEAVE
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
  const villainSuitNormal = track(heightToNormal(vsH, 0.6));

  // =========================================================================
  // 10. SOFT RADIAL CONTACT SHADOW & ARCHITECTURAL FOUNDATION AMBIENT OCCLUSION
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

  // Vertical & outward architectural foundation AO gradient so EVERY building sits with rich contact shadow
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
    contactShadowTex,
    foundationAoTex,
    dispose: () => {
      for (const t of created) t.dispose();
    },
  };
}
