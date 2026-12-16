import * as THREE from 'three';

/**
 * Deterministic 32-bit PRNG. Same seed => same miniature town, every visit.
 * Deliberately tiny: the diorama never rolls dice at runtime.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

function asTexture(canvas: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Soft round falloff used for window halos, smoke, moon glow and snow spray. */
export function createGlowTexture(size = 128): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.78)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return asTexture(canvas);
}

/** Six-armed crystal flake for the camera-space snowfall. */
export function createFlakeTexture(size = 64): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const c = size / 2;
  ctx.translate(c, c);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, c * 0.78);
    ctx.moveTo(0, c * 0.36);
    ctx.lineTo(c * 0.2, c * 0.55);
    ctx.moveTo(0, c * 0.36);
    ctx.lineTo(-c * 0.2, c * 0.55);
    ctx.stroke();
    ctx.restore();
  }
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.32);
  grad.addColorStop(0, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, c * 0.34, 0, Math.PI * 2);
  ctx.fill();
  return asTexture(canvas);
}

/** Tiny silhouette for the nocturnal bird flocks. */
export function createBirdTexture(size = 64): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const c = size / 2;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(c - 17, c + 2);
  ctx.quadraticCurveTo(c - 8, c - 10, c, c + 1);
  ctx.quadraticCurveTo(c + 8, c - 10, c + 17, c + 2);
  ctx.stroke();
  return asTexture(canvas);
}

/** Dark blue-glass tower facade plus a matching emissive window pass. */
export function createTowerFacadeTextures(): {
  facade: THREE.CanvasTexture;
  windows: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 512;
  const [facadeCanvas, facadeCtx] = makeCanvas(w, h);
  const [windowCanvas, windowCtx] = makeCanvas(w, h);
  const rng = mulberry32(0x71c0ffee);

  const base = facadeCtx.createLinearGradient(0, 0, w, 0);
  base.addColorStop(0, '#111d31');
  base.addColorStop(0.45, '#1d2c46');
  base.addColorStop(1, '#0d1728');
  facadeCtx.fillStyle = base;
  facadeCtx.fillRect(0, 0, w, h);

  windowCtx.fillStyle = '#000000';
  windowCtx.fillRect(0, 0, w, h);

  // Structural piers and floor ledges keep the mini skyline architectural.
  facadeCtx.fillStyle = 'rgba(4,8,16,0.55)';
  for (let x = 0; x < w; x += 42) {
    facadeCtx.fillRect(x, 0, 5, h);
  }
  for (let y = 18; y < h; y += 58) {
    facadeCtx.fillStyle = 'rgba(203,226,255,0.07)';
    facadeCtx.fillRect(0, y, w, 2);
  }

  const cols = 7;
  const rows = 18;
  const marginX = 16;
  const marginY = 14;
  const cellW = (w - marginX * 2) / cols;
  const cellH = (h - marginY * 2) / rows;
  const warm = ['#ffcf8c', '#ffbd63', '#ffe3b0', '#ffd39a'];
  const cool = '#a9dcff';

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = marginX + col * cellW + 5;
      const y = marginY + row * cellH + 6;
      const ww = cellW - 10;
      const wh = cellH - 13;
      if (ww < 2 || wh < 2) continue;
      const lit = rng() > 0.28;
      facadeCtx.fillStyle = lit ? 'rgba(38,52,74,0.95)' : '#0a1220';
      facadeCtx.fillRect(x, y, ww, wh);
      if (!lit) continue;
      const color = rng() > 0.9 ? cool : warm[Math.floor(rng() * warm.length)];
      windowCtx.save();
      windowCtx.shadowColor = color;
      windowCtx.shadowBlur = 6;
      windowCtx.fillStyle = color;
      windowCtx.fillRect(x, y, ww, wh);
      windowCtx.restore();
      // Curtains / room depth: a darker inner band across the lower half.
      windowCtx.fillStyle = 'rgba(20,12,6,0.28)';
      windowCtx.fillRect(x, y + wh * 0.62, ww, wh * 0.38);
    }
  }

  // Rooftop machinery silhouette so the box tops never read as bare cubes.
  facadeCtx.fillStyle = '#050a13';
  facadeCtx.fillRect(0, 0, w, 6);
  return { facade: asTexture(facadeCanvas), windows: asTexture(windowCanvas) };
}

/** Red/white lighthouse bands. */
export function createLighthouseTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 256);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#f4f1e8' : '#c8443f';
    ctx.fillRect(0, (i * 256) / 8, 64, 256 / 8 + 1);
  }
  ctx.fillStyle = 'rgba(30,20,24,0.22)';
  for (let i = 0; i < 8; i++) {
    ctx.fillRect(0, (i * 256) / 8, 6, 256 / 8);
  }
  return asTexture(canvas);
}

/** Frozen lake surface: pale ice, pressure cracks, a little wind-blown snow. */
export function createIceTexture(size = 512): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const rng = mulberry32(0x1ce1ce);
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#7fb4cf');
  grad.addColorStop(0.45, '#a8d5e6');
  grad.addColorStop(0.72, '#8ec4dd');
  grad.addColorStop(1, '#6ba4c4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(238,250,255,0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    let x = rng() * size;
    let y = rng() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 3 + Math.floor(rng() * 5);
    for (let s = 0; s < steps; s++) {
      x += (rng() - 0.5) * 90;
      y += (rng() - 0.5) * 90;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(58,104,134,0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 22; i++) {
    const x = rng() * size;
    const y = rng() * size;
    ctx.beginPath();
    ctx.arc(x, y, 4 + rng() * 22, 0, Math.PI * 1.5);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(244,251,255,0.5)';
  for (let i = 0; i < 90; i++) {
    ctx.beginPath();
    ctx.ellipse(
      rng() * size,
      rng() * size,
      3 + rng() * 18,
      2 + rng() * 7,
      rng() * Math.PI,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  return asTexture(canvas);
}
