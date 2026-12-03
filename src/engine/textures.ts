import * as THREE from 'three';

export interface CityTextures {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  sidewalkNormal: THREE.CanvasTexture;
  glassTowerMap: THREE.CanvasTexture;
  glassTowerEmissive: THREE.CanvasTexture;
  glassTowerNormal: THREE.CanvasTexture;
  limestoneMap: THREE.CanvasTexture;
  limestoneEmissive: THREE.CanvasTexture;
  limestoneNormal: THREE.CanvasTexture;
  viceArtDecoMap: THREE.CanvasTexture;
  viceArtDecoEmissive: THREE.CanvasTexture;
  suburbWallMap: THREE.CanvasTexture;
  suburbRoofMap: THREE.CanvasTexture;
  harborConcreteMap: THREE.CanvasTexture;
  villainSuitMap: THREE.CanvasTexture;
  villainSuitNormal: THREE.CanvasTexture;
  contactShadowTex: THREE.CanvasTexture;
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
 * Generates a clean Sobel tangent-space normal map from a height canvas.
 */
function heightToNormal(heightCanvas: HTMLCanvasElement, strength = 1.2): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function finalizeTex(canvas: HTMLCanvasElement, isColor: boolean, maxAniso: number, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/**
 * Generates smooth, anti-aliased procedural PBR textures for the 4-district open world.
 * Fixes the legacy TV-static wet asphalt aliasing by using soft multi-scale radial puddles
 * and gentle low-frequency micro-relief rather than 2x2 white noise confetti.
 */
export function createCityTextures(renderer: THREE.WebGLRenderer): CityTextures {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const created: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    created.push(t);
    return t;
  };

  // 1. SMOOTH ANTI-ALIASED ASPHALT + RADIAL PUDDLE ROUGHNESS (zero TV-static noise)
  const [aspC, aspCtx] = makeCanvas(512, 512);
  const [aspR, aspRCtx] = makeCanvas(512, 512);
  const [aspH, aspHCtx] = makeCanvas(256, 256);

  aspCtx.fillStyle = '#252730';
  aspCtx.fillRect(0, 0, 512, 512);
  // Subtle broad tonal patches (macro tar wear, zero high-contrast pixel speckles)
  for (let i = 0; i < 48; i++) {
    const x = (i * 97) % 512;
    const y = (i * 151) % 512;
    const r = 45 + (i % 5) * 22;
    const g = aspCtx.createRadialGradient(x, y, 4, x, y, r);
    const dark = i % 2 === 0;
    g.addColorStop(0, dark ? 'rgba(18,20,27,0.22)' : 'rgba(52,55,66,0.16)');
    g.addColorStop(1, 'rgba(37,39,48,0)');
    aspCtx.fillStyle = g;
    aspCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Tire track polish lanes
  aspCtx.fillStyle = 'rgba(16,18,24,0.22)';
  aspCtx.fillRect(92, 0, 52, 512);
  aspCtx.fillRect(368, 0, 52, 512);
  // Subtle road seam & markings
  aspCtx.fillStyle = 'rgba(240, 186, 62, 0.78)';
  aspCtx.fillRect(249, 0, 5, 512);
  aspCtx.fillRect(258, 0, 5, 512);
  aspCtx.fillStyle = 'rgba(228, 232, 240, 0.65)';
  for (let y = 18; y < 512; y += 96) {
    aspCtx.fillRect(126, y, 5, 44);
    aspCtx.fillRect(381, y, 5, 44);
  }

  // Smooth longitudinal streaked asphalt roughness (zero polka-dot circles!)
  aspRCtx.fillStyle = 'rgb(186,186,186)';
  aspRCtx.fillRect(0, 0, 512, 512);
  // Subtle polished tire tracks (slightly glossier streaks along driving lanes)
  const tireTrackGrad1 = aspRCtx.createLinearGradient(60, 0, 180, 0);
  tireTrackGrad1.addColorStop(0, 'rgb(186,186,186)');
  tireTrackGrad1.addColorStop(0.5, 'rgb(122,122,122)');
  tireTrackGrad1.addColorStop(1, 'rgb(186,186,186)');
  aspRCtx.fillStyle = tireTrackGrad1;
  aspRCtx.fillRect(60, 0, 120, 512);

  const tireTrackGrad2 = aspRCtx.createLinearGradient(332, 0, 452, 0);
  tireTrackGrad2.addColorStop(0, 'rgb(186,186,186)');
  tireTrackGrad2.addColorStop(0.5, 'rgb(122,122,122)');
  tireTrackGrad2.addColorStop(1, 'rgb(186,186,186)');
  aspRCtx.fillStyle = tireTrackGrad2;
  aspRCtx.fillRect(332, 0, 120, 512);

  // Subtle organic low-contrast damp patches (never bright high-contrast dots)
  for (let i = 0; i < 14; i++) {
    const px = (i * 137 + 40) % 512;
    const py = (i * 193 + 60) % 512;
    const rx = 38 + (i % 3) * 24;
    const ry = 90 + (i % 4) * 35;
    aspRCtx.save();
    aspRCtx.translate(px, py);
    aspRCtx.scale(1, ry / rx);
    const pg = aspRCtx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    pg.addColorStop(0, 'rgba(105,105,105,0.45)');
    pg.addColorStop(1, 'rgba(186,186,186,0)');
    aspRCtx.fillStyle = pg;
    aspRCtx.beginPath();
    aspRCtx.arc(0, 0, rx, 0, Math.PI * 2);
    aspRCtx.fill();
    aspRCtx.restore();
  }

  // Gentle low-frequency height canvas for smooth normal map
  aspHCtx.fillStyle = 'rgb(128,128,128)';
  aspHCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 48; i++) {
    const x = (i * 53) % 256;
    const y = (i * 89) % 256;
    const r = 16 + (i % 4) * 8;
    const g = aspHCtx.createRadialGradient(x, y, 1, x, y, r);
    const v = i % 2 === 0 ? 138 : 118;
    g.addColorStop(0, `rgb(${v},${v},${v})`);
    g.addColorStop(1, 'rgba(128,128,128,0)');
    aspHCtx.fillStyle = g;
    aspHCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const asphaltMap = track(finalizeTex(aspC, true, maxAniso, 1, 1));
  const asphaltRoughness = track(finalizeTex(aspR, false, maxAniso, 1, 1));
  const asphaltNormal = track(heightToNormal(aspH, 0.35));

  // 2. URBAN GRANITE SIDEWALK PAVERS (rich dark architectural concrete, not washed-out grey)
  const [swC, swCtx] = makeCanvas(256, 256);
  const [swH, swHCtx] = makeCanvas(256, 256);
  swCtx.fillStyle = '#3f4350';
  swCtx.fillRect(0, 0, 256, 256);
  swHCtx.fillStyle = 'rgb(148,148,148)';
  swHCtx.fillRect(0, 0, 256, 256);
  // Subtle tonal slab variation
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const shade = 58 + ((gx * 7 + gy * 13) % 14);
      swCtx.fillStyle = `rgb(${shade},${shade + 3},${shade + 11})`;
      swCtx.fillRect(gx * 64 + 2, gy * 64 + 2, 60, 60);
    }
  }
  swCtx.strokeStyle = 'rgba(20,22,30,0.65)';
  swCtx.lineWidth = 3;
  swHCtx.strokeStyle = 'rgb(75,75,75)';
  swHCtx.lineWidth = 4;
  for (let i = 0; i <= 256; i += 64) {
    swCtx.beginPath(); swCtx.moveTo(i, 0); swCtx.lineTo(i, 256); swCtx.stroke();
    swCtx.beginPath(); swCtx.moveTo(0, i); swCtx.lineTo(256, i); swCtx.stroke();
    swHCtx.beginPath(); swHCtx.moveTo(i, 0); swHCtx.lineTo(i, 256); swHCtx.stroke();
    swHCtx.beginPath(); swHCtx.moveTo(0, i); swHCtx.lineTo(256, i); swHCtx.stroke();
  }
  const sidewalkMap = track(finalizeTex(swC, true, maxAniso, 26, 26));
  const sidewalkNormal = track(heightToNormal(swH, 0.65));

  // 3. SMOKED GLASS & STEEL SKYSCRAPER FACADE
  const [glC, glCtx] = makeCanvas(512, 512);
  const [glE, glECtx] = makeCanvas(512, 512);
  const [glH, glHCtx] = makeCanvas(256, 256);

  glCtx.fillStyle = '#182132';
  glCtx.fillRect(0, 0, 512, 512);
  glECtx.fillStyle = '#000000';
  glECtx.fillRect(0, 0, 512, 512);
  glHCtx.fillStyle = 'rgb(160,160,160)';
  glHCtx.fillRect(0, 0, 256, 256);

  const cols = 8;
  const rows = 12;
  const cw = 512 / cols;
  const rh = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const hash = ((r * 73 + c * 37) ^ (r * 19)) & 255;
      const x = c * cw + 5;
      const y = r * rh + 6;
      const w = cw - 10;
      const h = rh - 12;

      const grad = glCtx.createLinearGradient(x, y, x, y + h);
      grad.addColorStop(0, hash % 3 === 0 ? '#2b4263' : '#1f334f');
      grad.addColorStop(1, '#121c2e');
      glCtx.fillStyle = grad;
      glCtx.fillRect(x, y, w, h);

      // Recessed window in height map
      glHCtx.fillStyle = 'rgb(96,96,96)';
      glHCtx.fillRect(x * 0.5, y * 0.5, w * 0.5, h * 0.5);

      // Lit offices with warm gold / cool cyan / subtle violet tones
      if (hash % 5 === 0 || hash % 7 === 0) {
        const tint =
          hash % 11 === 0 ? '#c084fc' : hash % 2 === 0 ? '#ffd79a' : '#8fd8ff';
        glECtx.fillStyle = tint;
        glECtx.fillRect(x + 2, y + 3, w - 4, h - 6);
        glCtx.fillStyle = tint;
        glCtx.globalAlpha = 0.25;
        glCtx.fillRect(x + 2, y + 3, w - 4, h - 6);
        glCtx.globalAlpha = 1;
      }
    }
    // Horizontal spandrel steel beam
    glCtx.fillStyle = '#0e1420';
    glCtx.fillRect(0, r * rh, 512, 5);
  }
  const glassTowerMap = track(finalizeTex(glC, true, maxAniso));
  const glassTowerEmissive = track(finalizeTex(glE, true, maxAniso));
  const glassTowerNormal = track(heightToNormal(glH, 0.9));

  // 4. LIMESTONE / ART-DECO MIDTOWN MASONRY
  const [lmC, lmCtx] = makeCanvas(512, 512);
  const [lmE, lmECtx] = makeCanvas(512, 512);
  const [lmH, lmHCtx] = makeCanvas(256, 256);

  lmCtx.fillStyle = '#9b8d7e';
  lmCtx.fillRect(0, 0, 512, 512);
  lmECtx.fillStyle = '#000000';
  lmECtx.fillRect(0, 0, 512, 512);
  lmHCtx.fillStyle = 'rgb(175,175,175)';
  lmHCtx.fillRect(0, 0, 256, 256);

  for (let r = 0; r < 8; r++) {
    const ry = r * 64;
    lmCtx.fillStyle = '#7e7164';
    lmCtx.fillRect(0, ry, 512, 6);
    for (let c = 0; c < 6; c++) {
      const wx = c * (512 / 6) + 14;
      const wy = ry + 14;
      const ww = 512 / 6 - 28;
      const wh = 42;
      lmCtx.fillStyle = '#202838';
      lmCtx.fillRect(wx, wy, ww, wh);
      lmHCtx.fillStyle = 'rgb(85,85,85)';
      lmHCtx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);
      const hash = (r * 31 + c * 17) & 63;
      if (hash % 4 === 0) {
        lmECtx.fillStyle = '#ffcf86';
        lmECtx.fillRect(wx + 3, wy + 4, ww - 6, wh - 8);
      }
    }
  }
  const limestoneMap = track(finalizeTex(lmC, true, maxAniso));
  const limestoneEmissive = track(finalizeTex(lmE, true, maxAniso));
  const limestoneNormal = track(heightToNormal(lmH, 0.95));

  // 5. VICE STRIP ART-DECO PASTEL NEON FACADE
  const [vdC, vdCtx] = makeCanvas(512, 512);
  const [vdE, vdECtx] = makeCanvas(512, 512);
  vdCtx.fillStyle = '#e7ddd3';
  vdCtx.fillRect(0, 0, 512, 512);
  vdECtx.fillStyle = '#000000';
  vdECtx.fillRect(0, 0, 512, 512);
  for (let r = 0; r < 6; r++) {
    const y = r * 85;
    // Teal & coral Art Deco horizontal trim bands
    vdCtx.fillStyle = r % 2 === 0 ? '#27b8b3' : '#f26a8d';
    vdCtx.fillRect(0, y, 512, 10);
    vdECtx.fillStyle = r % 2 === 0 ? '#24f0e8' : '#ff4d8d';
    vdECtx.fillRect(0, y + 2, 512, 5);
    for (let c = 0; c < 5; c++) {
      const x = c * 102 + 16;
      vdCtx.fillStyle = '#1c2938';
      vdCtx.fillRect(x, y + 22, 68, 46);
      if ((r + c) % 3 === 0) {
        vdECtx.fillStyle = '#ffe1a8';
        vdECtx.fillRect(x + 4, y + 26, 60, 38);
      }
    }
  }
  const viceArtDecoMap = track(finalizeTex(vdC, true, maxAniso));
  const viceArtDecoEmissive = track(finalizeTex(vdE, true, maxAniso));

  // 6. SUBURBAN CLAPBOARD SIDING & ROOF SHINGLES
  const [sbC, sbCtx] = makeCanvas(256, 256);
  sbCtx.fillStyle = '#dfd8cc';
  sbCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    sbCtx.fillStyle = 'rgba(85,78,70,0.22)';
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

  // 7. HARBOR INDUSTRIAL CONCRETE
  const [hcC, hcCtx] = makeCanvas(256, 256);
  hcCtx.fillStyle = '#5c6068';
  hcCtx.fillRect(0, 0, 256, 256);
  hcCtx.strokeStyle = 'rgba(26,29,36,0.38)';
  hcCtx.lineWidth = 4;
  hcCtx.strokeRect(4, 4, 248, 248);
  hcCtx.beginPath();
  hcCtx.moveTo(0, 128);
  hcCtx.lineTo(256, 128);
  hcCtx.stroke();
  const harborConcreteMap = track(finalizeTex(hcC, true, maxAniso, 6, 6));

  // 8. CEL VILLAIN SUIT HEX-CARBON ARMOR WEAVE
  const [vsC, vsCtx] = makeCanvas(256, 256);
  const [vsH, vsHCtx] = makeCanvas(256, 256);
  vsCtx.fillStyle = '#151021';
  vsCtx.fillRect(0, 0, 256, 256);
  vsHCtx.fillStyle = 'rgb(110,110,110)';
  vsHCtx.fillRect(0, 0, 256, 256);

  const step = 16;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const ox = (y / step) % 2 === 0 ? 0 : step * 0.5;
      vsCtx.strokeStyle = 'rgba(168, 85, 247, 0.35)';
      vsCtx.lineWidth = 1.2;
      vsCtx.strokeRect(x + ox - 5, y - 5, 10, 10);
      vsHCtx.fillStyle = 'rgb(180,180,180)';
      vsHCtx.fillRect(x + ox - 4, y - 4, 8, 8);
    }
  }
  // Crimson plasma vein stripe accents
  vsCtx.strokeStyle = 'rgba(255, 45, 85, 0.5)';
  vsCtx.lineWidth = 2;
  vsCtx.beginPath();
  vsCtx.moveTo(0, 128);
  vsCtx.lineTo(256, 128);
  vsCtx.stroke();

  const villainSuitMap = track(finalizeTex(vsC, true, maxAniso, 3, 3));
  const villainSuitNormal = track(heightToNormal(vsH, 0.85));

  // 9. SOFT RADIAL CONTACT SHADOW DISC
  const [csC, csCtx] = makeCanvas(128, 128);
  const csg = csCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  csg.addColorStop(0, 'rgba(0,0,0,0.62)');
  csg.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  csg.addColorStop(1, 'rgba(0,0,0,0)');
  csCtx.fillStyle = csg;
  csCtx.fillRect(0, 0, 128, 128);
  const contactShadowTex = track(finalizeTex(csC, false, 1));
  contactShadowTex.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowTex.wrapT = THREE.ClampToEdgeWrapping;

  return {
    asphaltMap,
    asphaltRoughness,
    asphaltNormal,
    sidewalkMap,
    sidewalkNormal,
    glassTowerMap,
    glassTowerEmissive,
    glassTowerNormal,
    limestoneMap,
    limestoneEmissive,
    limestoneNormal,
    viceArtDecoMap,
    viceArtDecoEmissive,
    suburbWallMap,
    suburbRoofMap,
    harborConcreteMap,
    villainSuitMap,
    villainSuitNormal,
    contactShadowTex,
    dispose: () => {
      for (const t of created) t.dispose();
    },
  };
}
