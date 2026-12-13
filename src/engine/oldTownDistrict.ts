import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SpatialHashGrid } from '../game/spatialGrid';
import { createSeededRng, ISLAND_BOUNDS } from '../game/worldMath';
import { CityTextures } from './textures';
import { patchMaterialWithCraterClip } from './craterSystem';
import type { BuildingSection, DestructibleBuilding, DestructibleProp, EnterableZone } from './cityBuilder';

export interface OldTownDistrictContext {
  root: THREE.Group;
  grid: SpatialHashGrid;
  textures: CityTextures;
  buildings: DestructibleBuilding[];
  enterableZones: EnterableZone[];
  destructibles: DestructibleProp[];
  wetMaterials: THREE.MeshStandardMaterial[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }>;
  roadMat: THREE.MeshStandardMaterial;
  sidewalkMat: THREE.MeshStandardMaterial;
  parkGrassMat: THREE.MeshStandardMaterial;
  seawallMat: THREE.MeshStandardMaterial;
  cliffRockMat: THREE.MeshStandardMaterial;
  rubbleMat: THREE.MeshStandardMaterial;
  isSoftwareGl: boolean;
}

export interface OldTownGlbSlots {
  templeAnchor: THREE.Group;
  templeProcedural: THREE.Object3D;
  banyanAnchor: THREE.Group;
  banyanProcedural: THREE.Object3D;
  foodcartAnchors: Array<{ anchor: THREE.Group; procedural: THREE.Object3D }>;
}

export interface OldTownDistrictHandle {
  group: THREE.Group;
  loadOptionalGlbs: (urls?: Partial<Record<'temple' | 'banyan' | 'foodcart', string>>) => void;
  dispose: () => void;
}

interface SignSpec {
  title: string;
  sub: string;
  bg: string;
  fg: string;
  accent: string;
}

const SHOP_SIGNS: SignSpec[] = [
  { title: '金龍牛肉麵', sub: 'OLD TOWN NOODLES', bg: '#b91c1c', fg: '#fef3c7', accent: '#f59e0b' },
  { title: '阿嬤古早味', sub: 'HERITAGE SNACKS', bg: '#15803d', fg: '#f0fdf4', accent: '#fde047' },
  { title: '福星大藥局', sub: 'PHARMACY 24H', bg: '#0f766e', fg: '#ffffff', accent: '#5eead4' },
  { title: '永春高山茶', sub: 'TEA HOUSE', bg: '#166534', fg: '#fef9c3', accent: '#86efac' },
  { title: '新華理髮廳', sub: 'BARBER SALON', bg: '#1d4ed8', fg: '#ffffff', accent: '#f87171' },
  { title: '美光電器行', sub: 'ELECTRONICS', bg: '#c2410c', fg: '#fff7ed', accent: '#facc15' },
  { title: '忠孝五金行', sub: 'HARDWARE', bg: '#334155', fg: '#f8fafc', accent: '#38bdf8' },
  { title: '香滿樓點心', sub: 'DIM SUM & BAO', bg: '#991b1b', fg: '#fde68a', accent: '#fb923c' },
  { title: '吉慶老餅舖', sub: 'TRADITIONAL BAKERY', bg: '#92400e', fg: '#fef3c7', accent: '#fbbf24' },
  { title: '夜市鹹酥雞', sub: 'NIGHT MARKET GRILL', bg: '#a21caf', fg: '#fdf4ff', accent: '#f472b6' },
  { title: '和平西藥房', sub: 'APOTHECARY', bg: '#0369a1', fg: '#f0f9ff', accent: '#7dd3fc' },
  { title: '大明雜貨店', sub: 'GENERAL STORE', bg: '#3f6212', fg: '#ecfccb', accent: '#bef264' },
];

function createCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX > 1 || repeatY > 1) tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

function makeOldTownTextures() {
  // Unique per-floor textures for Old Town shophouses (4 distinct story materials!)
  // Floor 0: Terrazzo & washed-stone ground storefront masonry
  const floor0Tex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#9b9388';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 600; i++) {
        const x = (i * 53) % w;
        const y = (i * 97) % h;
        const v = 110 + ((i * 19) % 75);
        ctx.fillStyle = `rgb(${v},${v - 5},${v - 12})`;
        ctx.fillRect(x, y, 4, 4);
      }
      ctx.fillStyle = 'rgba(30,26,22,0.22)';
      ctx.fillRect(0, h - 24, w, 24);
    },
    2,
    1,
  );

  // Floor 1: Classic Taiwanese white/cream mosaic tiles (二丁掛)
  const floor1Tex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#bfb4a2';
      ctx.fillRect(0, 0, w, h);
      const cols = 8;
      const rows = 16;
      const cw = w / cols;
      const rh = h / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const jitter = ((r * 13 + c * 7) % 11) - 5;
          const v = 216 + jitter * 2;
          ctx.fillStyle = `rgb(${v},${v - 9},${v - 20})`;
          ctx.fillRect(c * cw + 1, r * rh + 1, cw - 2, rh - 2);
        }
      }
    },
    2,
    1,
  );

  // Floor 2: Warm red-terracotta brick & weathered stucco
  const floor2Tex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#6f4b3e';
      ctx.fillRect(0, 0, w, h);
      const bw = 32;
      const bh = 16;
      for (let r = 0; r < h / bh; r++) {
        const off = (r % 2) * 16;
        for (let c = -1; c <= w / bw; c++) {
          const t = ((r * 11 + c * 7) & 7) * 5;
          ctx.fillStyle = `rgb(${156 + t},${88 + Math.floor(t * 0.6)},${66 + Math.floor(t * 0.4)})`;
          ctx.fillRect(c * bw + off + 1, r * bh + 1, bw - 2, bh - 2);
        }
      }
    },
    2,
    1,
  );

  // Floor 3+: Sage-green retro square ceramic tiles
  const floor3Tex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#73857b';
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < 12; r++) {
        for (let c = 0; c < 12; c++) {
          const d = ((r * 17 + c * 9) % 9) - 4;
          ctx.fillStyle = `rgb(${144 + d * 2},${166 + d * 2},${152 + d * 2})`;
          ctx.fillRect(c * (w / 12) + 1, r * (h / 12) + 1, w / 12 - 2, h / 12 - 2);
        }
      }
    },
    2,
    1,
  );

  // Corrugated roll-up door texture (鐵捲門)
  const shutterTex = createCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#737d8a';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      ctx.fillStyle = y % 16 === 0 ? '#8a95a3' : '#5c6672';
      ctx.fillRect(0, y, w, 5);
      ctx.fillStyle = '#47505a';
      ctx.fillRect(0, y + 5, w, 3);
    }
    ctx.fillStyle = '#434b54';
    ctx.fillRect(0, h - 22, w, 22);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(w * 0.42, h - 15, w * 0.16, 6);
  });

  // Terracotta temple roof tiles
  const roofTileTex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#8d2f23';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) {
        const g = ctx.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, '#6b1d14');
        g.addColorStop(0.45, '#b64331');
        g.addColorStop(1, '#581710');
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, 16, h);
      }
      ctx.fillStyle = 'rgba(24,8,4,0.32)';
      for (let y = 0; y < h; y += 24) {
        ctx.fillRect(0, y, w, 3);
      }
    },
    3,
    2,
  );

  // Temple plaza red brick courtyard
  const plazaBrickTex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#5a392d';
      ctx.fillRect(0, 0, w, h);
      const bw = 32;
      const bh = 16;
      for (let row = 0; row < h / bh; row++) {
        const off = (row % 2) * (bw * 0.5);
        for (let col = -1; col <= w / bw; col++) {
          const tint = ((row * 17 + col * 11) & 7) * 4;
          ctx.fillStyle = `rgb(${132 + tint}, ${66 + Math.floor(tint * 0.6)}, ${48 + Math.floor(tint * 0.4)})`;
          ctx.fillRect(col * bw + off + 1, row * bh + 1, bw - 2, bh - 2);
        }
      }
    },
    10,
    12,
  );

  // Procedural Sign Textures
  const signTextures = SHOP_SIGNS.map((spec) =>
    createCanvasTexture(512, 160, (ctx, w, h) => {
      ctx.fillStyle = spec.bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = spec.accent;
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = spec.fg;
      ctx.font = 'bold 64px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.title, w * 0.5, h * 0.43);
      ctx.fillStyle = spec.accent;
      ctx.font = '700 22px "Barlow Condensed", "Manrope", sans-serif';
      ctx.fillText(spec.sub, w * 0.5, h * 0.8);
    }),
  );

  const templePlaqueTex = createCanvasTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#4c0d0d';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 78px "Noto Serif TC", "Songti TC", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('天 后 宮', w * 0.5, h * 0.52);
  });

  return {
    floorTextures: [floor0Tex, floor1Tex, floor2Tex, floor3Tex],
    shutterTex,
    roofTileTex,
    plazaBrickTex,
    signTextures,
    templePlaqueTex,
  };
}

class OldTownKit {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  addBox(
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    ry = 0,
    rx = 0,
    rz = 0,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    const list = this.buckets.get(mat);
    if (list) list.push(geo);
    else this.buckets.set(mat, [geo]);
  }

  addCylinder(
    mat: THREE.Material,
    rTop: number,
    rBot: number,
    h: number,
    radialSegments: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    rz = 0,
  ): void {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, radialSegments);
    if (rx !== 0) geo.rotateX(rx);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    const list = this.buckets.get(mat);
    if (list) list.push(geo);
    else this.buckets.set(mat, [geo]);
  }

  flushInto(parent: THREE.Object3D, castShadow: boolean, receiveShadow: boolean): void {
    for (const [mat, geos] of this.buckets.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

function buildRubblePile(w: number, d: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.52, 4.6, 7), mat);
  base.position.y = 2.1;
  base.scale.set(1.05, 0.72, 0.92);
  g.add(base);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + (i % 3) * 0.45, 0), mat);
    chunk.position.set(Math.cos(a) * w * 0.28, 0.8 + (i % 2) * 0.65, Math.sin(a) * d * 0.28);
    chunk.rotation.set(i * 0.7, i * 1.2, i * 0.4);
    g.add(chunk);
  }
  g.visible = false;
  return g;
}

const localOldTownGlbs = import.meta.glob('../assets/oldtown/*.glb', {
  query: '?url',
  import: 'default',
}) as Record<string, () => Promise<string>>;

export function buildOldTownDistrict(ctx: OldTownDistrictContext): OldTownDistrictHandle {
  const rng = createSeededRng(772026);
  const group = new THREE.Group();
  group.name = 'oldtown_district';
  ctx.root.add(group);

  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];

  const otTex = makeOldTownTextures();
  ownedTextures.push(
    ...otTex.floorTextures,
    otTex.shutterTex,
    otTex.roofTileTex,
    otTex.plazaBrickTex,
    otTex.templePlaqueTex,
    ...otTex.signTextures,
  );

  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  // Unique per-floor materials (every story of a shophouse gets its own texture!)
  const floorWallMats = otTex.floorTextures.map((tex) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.78,
        metalness: 0.06,
      }),
    ),
  );
  const interiorRoomMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: 0xe6dccb, roughness: 0.85 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xd6e0dc, roughness: 0.82 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xdec8b8, roughness: 0.84 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xccd4de, roughness: 0.82 })),
  ];
  const breakableGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa5d8ff,
      roughness: 0.1,
      metalness: 0.35,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
    }),
  );
  const arcadeConcreteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x8d8982, roughness: 0.85, metalness: 0.05 }),
  );
  const shutterMat = trackMat(
    new THREE.MeshStandardMaterial({ map: otTex.shutterTex, roughness: 0.52, metalness: 0.55 }),
  );
  const ironGrilleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x262e38, roughness: 0.45, metalness: 0.72 }),
  );
  const roomLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    }),
  );
  ctx.emissiveMaterials.push(roomLightMat);

  const tinRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2f5a4a, roughness: 0.58, metalness: 0.42 }),
  );
  const waterTankMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.85 }),
  );
  const templeRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xa61c1c, roughness: 0.52, metalness: 0.12 }),
  );
  const templeGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xb45309,
      emissiveIntensity: 0.35,
      roughness: 0.32,
      metalness: 0.78,
    }),
  );
  ctx.emissiveMaterials.push(templeGoldMat);

  const templeStoneMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb5ada1, roughness: 0.82, metalness: 0.05 }),
  );
  const templeRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ map: otTex.roofTileTex, roughness: 0.55, metalness: 0.14 }),
  );
  const plazaBrickMat = trackMat(
    patchMaterialWithCraterClip(
      new THREE.MeshStandardMaterial({ map: otTex.plazaBrickTex, roughness: 0.78, metalness: 0.04 }),
    ),
  );
  ctx.wetMaterials.push(plazaBrickMat);

  const lanternGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff4d4d,
      emissive: 0xff2b2b,
      emissiveIntensity: 1.5,
      roughness: 0.3,
    }),
  );
  ctx.emissiveMaterials.push(lanternGlowMat);

  const streetLampGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b5,
      emissive: 0xffb347,
      emissiveIntensity: 1.85,
      roughness: 0.2,
    }),
  );
  ctx.emissiveMaterials.push(streetLampGlowMat);

  const signMats = otTex.signTextures.map((tex) => {
    const m = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: 0xffffff,
        emissiveIntensity: 0.62,
        roughness: 0.38,
        metalness: 0.1,
      }),
    );
    ctx.emissiveMaterials.push(m);
    return m;
  });

  const templePlaqueMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: otTex.templePlaqueTex,
      emissiveMap: otTex.templePlaqueTex,
      emissive: 0xffe082,
      emissiveIntensity: 0.55,
      roughness: 0.35,
    }),
  );
  ctx.emissiveMaterials.push(templePlaqueMat);

  const paddyWaterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b6e4c, roughness: 0.26, metalness: 0.25 }),
  );
  const fieldBundMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x5c7344, roughness: 0.92, metalness: 0.02 }),
  );
  const woodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.82, metalness: 0.05 }),
  );
  const barkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x4d3a2c, roughness: 0.92, metalness: 0.02 }),
  );
  const foliageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2d6a36, roughness: 0.85, metalness: 0.02 }),
  );
  const tarpRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.72, side: THREE.DoubleSide }),
  );
  const tarpBlueMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.72, side: THREE.DoubleSide }),
  );
  const tarpAmberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.72, side: THREE.DoubleSide }),
  );

  // =========================================================================
  // 1. SCULPTED NORTH ISLAND BASE & OUTER PADDY / GARDEN FIELDS
  // =========================================================================
  const bounds = ISLAND_BOUNDS.oldtown;
  const iw = bounds.maxX - bounds.minX;
  const id = bounds.maxZ - bounds.minZ;
  const icx = (bounds.minX + bounds.maxX) * 0.5;
  const icz = (bounds.minZ + bounds.maxZ) * 0.5;

  const hw = iw * 0.5;
  const hd = id * 0.5;
  const ch = 28;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + ch, -hd);
  shape.lineTo(hw - ch, -hd);
  shape.lineTo(hw, -hd + ch);
  shape.lineTo(hw, hd - ch);
  shape.lineTo(hw - ch, hd);
  shape.lineTo(-hw + ch, hd);
  shape.lineTo(-hw, hd - ch);
  shape.lineTo(-hw, -hd + ch);
  shape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(shape, { depth: 7.5, bevelEnabled: false });
  hullGeo.rotateX(Math.PI / 2);
  const hullMesh = new THREE.Mesh(hullGeo, ctx.seawallMat);
  hullMesh.position.set(icx, -0.05, icz);
  hullMesh.receiveShadow = true;
  group.add(hullMesh);

  const topGeo = new THREE.PlaneGeometry(iw - 8, id - 8, 28, 28);
  topGeo.rotateX(-Math.PI / 2);
  const topMesh = new THREE.Mesh(topGeo, ctx.sidewalkMat);
  topMesh.position.set(icx, 0.0, icz);
  topMesh.receiveShadow = true;
  group.add(topMesh);

  const fieldKit = new OldTownKit();
  const addFieldBand = (cx: number, cz: number, w: number, d: number, cols: number, rows: number) => {
    const baseGrass = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), ctx.parkGrassMat);
    baseGrass.position.set(cx, 0.02, cz);
    baseGrass.receiveShadow = true;
    group.add(baseGrass);

    const cellW = (w - 8) / cols;
    const cellD = (d - 8) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = cx - w * 0.5 + 4 + (c + 0.5) * cellW;
        const pz = cz - d * 0.5 + 4 + (r + 0.5) * cellD;
        fieldKit.addBox(paddyWaterMat, cellW - 2.4, 0.08, cellD - 2.4, px, 0.05, pz);
        fieldKit.addBox(fieldBundMat, cellW, 0.22, 1.1, px, 0.11, pz - cellD * 0.5);
        fieldKit.addBox(fieldBundMat, 1.1, 0.22, cellD, px - cellW * 0.5, 0.11, pz);
      }
    }
  };
  addFieldBand(-206, -510, 56, 260, 2, 7);
  addFieldBand(206, -510, 56, 260, 2, 7);
  addFieldBand(0, -640, 356, 48, 8, 2);
  fieldKit.flushInto(group, false, true);

  const boulderGeo = new THREE.DodecahedronGeometry(1, 1);
  const otBoulders: Array<[number, number, number, number, number]> = [
    [-230, -362, 14, 6.5, 11],
    [228, -364, 15, 7, 12],
    [-228, -656, 16, 7.5, 13],
    [226, -658, 15, 7, 12],
    [-124, -666, 12, 5.5, 10],
    [136, -665, 13, 6, 11],
  ];
  const boulderInst = new THREE.InstancedMesh(boulderGeo, ctx.cliffRockMat, otBoulders.length);
  const dummy = new THREE.Object3D();
  otBoulders.forEach(([rx, rz, sx, sy, sz], i) => {
    dummy.position.set(rx, -1.5 + sy * 0.25, rz);
    dummy.rotation.set(i * 0.5, i * 1.2, i * 0.3);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(boulderInst);

  // =========================================================================
  // 2. OLD TOWN ROAD NETWORK + RAISED SIDEWALKS WITH CURBS
  // =========================================================================
  const addRoad = (cx: number, cz: number, w: number, l: number, alongX: boolean) => {
    const geo = new THREE.PlaneGeometry(w, l, 4, Math.max(12, Math.round(l / 12)));
    geo.rotateX(-Math.PI / 2);
    if (alongX) geo.rotateY(Math.PI / 2);
    const uvAttr = geo.attributes.uv;
    const reps = Math.max(1, Math.round(l / 26));
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, uvAttr.getY(i) * reps);
    }
    const mesh = new THREE.Mesh(geo, ctx.roadMat);
    // Slight deterministic height stagger prevents coplanar depth-fighting between NS and EW asphalt
    mesh.position.set(cx, alongX ? 0.032 : 0.025, cz);
    mesh.receiveShadow = true;
    group.add(mesh);

    // Flank Lantern Ward streets with raised stone sidewalks
    const swW = 2.6;
    const offset = w * 0.5 + swW * 0.5;
    for (const side of [-1, 1]) {
      const swGeo = new THREE.BoxGeometry(alongX ? l - 22 : swW, 0.2, alongX ? swW : l - 22);
      const sw = new THREE.Mesh(swGeo, ctx.sidewalkMat);
      sw.position.set(alongX ? cx : cx + side * offset, 0.1, alongX ? cz + side * offset : cz);
      sw.receiveShadow = true;
      group.add(sw);
    }
  };

  addRoad(0, -496, 20, 232, false);
  addRoad(-96, -496, 16, 224, false);
  addRoad(96, -496, 16, 224, false);
  addRoad(0, -485, 18, 356, true);
  addRoad(0, -396, 16, 356, true);
  addRoad(0, -595, 16, 356, true);

  // Clean real-life asphalt intersection pads over every + and T junction (no yellow medians crossing the box!)
  const otJuncTex = createCanvasTexture(256, 256, (c, w, h) => {
    c.fillStyle = '#252830';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const gx = (i * 67) % w;
      const gy = (i * 113) % h;
      const shade = 30 + ((i * 23) % 24);
      c.fillStyle = `rgb(${shade},${shade + 2},${shade + 6})`;
      c.fillRect(gx, gy, 4, 4);
    }
    // Crisp white perimeter stop lines
    c.fillStyle = 'rgba(236, 240, 248, 0.85)';
    c.fillRect(14, 4, w - 28, 6);
    c.fillRect(14, h - 10, w - 28, 6);
    c.fillRect(4, 14, 6, h - 28);
    c.fillRect(w - 10, 14, 6, h - 28);
    // Subtle dark manhole cover near center
    c.fillStyle = '#181b22';
    c.beginPath();
    c.arc(w * 0.56, h * 0.44, 8, 0, Math.PI * 2);
    c.fill();
  });
  const otJuncMat = new THREE.MeshStandardMaterial({
    map: otJuncTex,
    roughness: 0.78,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const otJuncGeo = new THREE.PlaneGeometry(1, 1);
  otJuncGeo.rotateX(-Math.PI / 2);
  const otJunctions: Array<[number, number, number, number]> = [
    [0, -485, 20.6, 18.6], [-96, -485, 16.6, 18.6], [96, -485, 16.6, 18.6],
    [0, -396, 20.6, 16.6], [-96, -396, 16.6, 16.6], [96, -396, 16.6, 16.6],
    [0, -595, 20.6, 16.6], [-96, -595, 16.6, 16.6], [96, -595, 16.6, 16.6],
  ];
  const otJuncInst = new THREE.InstancedMesh(otJuncGeo, otJuncMat, otJunctions.length);
  otJuncInst.receiveShadow = true;
  otJunctions.forEach(([jx, jz, jw, jd], i) => {
    dummy.position.set(jx, 0.042, jz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(jw, 1, jd);
    dummy.updateMatrix();
    otJuncInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(otJuncInst);

  // =========================================================================
  // 3. REAL MULTI-FLOOR ARCADE SHOPHOUSES (UNIQUE PER-FLOOR TEXTURES,
  //    BREAKABLE ENTERABLE WINDOWS, & SECTION-BY-SECTION PARTIAL COLLAPSE!)
  // =========================================================================
  let signIdx = 0;
  let blockNum = 0;

  const addShophouseBlock = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    frontDir: '+z' | '-z',
    units: number,
    interactiveWindows: boolean,
  ) => {
    const idStr = `oldtown_shophouse_${++blockNum}`;
    const bGroup = new THREE.Group();
    bGroup.position.set(cx, 0, cz);
    group.add(bGroup);

    const sections: BuildingSection[] = [];
    const unitW = w / units;
    const arcadeDepth = 3.2;
    const faceSign = frontDir === '+z' ? 1 : -1;
    let maxH = 0;

    for (let u = 0; u < units; u++) {
      const ux = -w * 0.5 + (u + 0.5) * unitW;
      const floors = 3 + ((blockNum + u) % 2); // 3..4 distinct stories
      const floorH = 3.6;
      const groundH = 4.2;
      const totalH = groundH + (floors - 1) * floorH;
      if (totalH > maxH) maxH = totalH;

      // Build each story of each unit as an independent destructible structural section!
      for (let f = 0; f < floors; f++) {
        const y0 = f === 0 ? 0 : groundH + (f - 1) * floorH;
        const sh = f === 0 ? groundH : floorH;
        const secId = `${idStr}_u${u}_f${f}`;
        const secGroup = new THREE.Group();
        secGroup.position.set(ux, y0, 0);
        bGroup.add(secGroup);

        const kit = new OldTownKit();
        const wallMat = floorWallMats[(f + blockNum + u) % floorWallMats.length];
        const roomMat = interiorRoomMats[(f + u) % interiorRoomMats.length];

        if (f === 0) {
          // Ground floor: open covered arcade walkway + recessed shop + roll-up shutter
          const coreD = d - arcadeDepth;
          const coreZ = -faceSign * (arcadeDepth * 0.5);
          kit.addBox(wallMat, unitW - 0.14, sh, coreD, 0, sh * 0.5, coreZ);
          const shutterZ = coreZ + faceSign * (coreD * 0.5 + 0.05);
          kit.addBox(shutterMat, unitW * 0.68, sh * 0.74, 0.14, 0, sh * 0.37, shutterZ);

          const arcadeZ = faceSign * (d * 0.5 - arcadeDepth * 0.5);
          kit.addBox(arcadeConcreteMat, unitW, 0.22, arcadeDepth, 0, 0.11, arcadeZ);
          const colZ = faceSign * (d * 0.5 - 0.38);
          kit.addBox(arcadeConcreteMat, 0.55, sh, 0.55, -unitW * 0.45, sh * 0.5, colZ);
          kit.addBox(arcadeConcreteMat, 0.55, sh, 0.55, unitW * 0.45, sh * 0.5, colZ);
          kit.addBox(arcadeConcreteMat, unitW, 0.55, 0.65, 0, sh - 0.28, colZ);

          // Glowing fascia shop sign
          const sMat = signMats[signIdx++ % signMats.length];
          const signMesh = new THREE.Mesh(new THREE.BoxGeometry(unitW * 0.86, 1.35, 0.24), sMat);
          signMesh.position.set(0, sh - 0.15, faceSign * (d * 0.5 + 0.22));
          secGroup.add(signMesh);

          const colId = `${secId}_col`;
          ctx.grid.insert({
            id: colId,
            minX: cx + ux - unitW * 0.48,
            maxX: cx + ux + unitW * 0.48,
            minY: 0,
            maxY: sh,
            minZ: cz + coreZ - coreD * 0.5,
            maxZ: cz + coreZ + coreD * 0.5,
            tag: 'building',
            buildingId: idStr,
            destructible: true,
          });

          kit.flushInto(secGroup, !ctx.isSoftwareGl, true);

          sections.push({
            id: secId,
            colliderId: colId,
            group: secGroup,
            x: cx + ux,
            y: y0 + sh * 0.5,
            z: cz + coreZ,
            w: unitW,
            h: sh,
            d: coreD,
            hp: 110,
            maxHp: 110,
            broken: false,
            fallProgress: 0,
            fallAxisX: 0,
            fallAxisZ: faceSign,
            floorIndex: f,
            columnKey: `u${u}`,
          });
        } else {
          // Upper story: REAL 3D HOLLOW ROOM with floor slab, back/side walls, ceiling light, furniture,
          // and a BREAKABLE TRANSPARENT GLASS WINDOW you can smash and enter!
          const wallT = 0.65;
          const frontZ = faceSign * (d * 0.5);
          const backZ = -faceSign * (d * 0.5);

          // Real walkable interior floor slab + ceiling slab
          kit.addBox(arcadeConcreteMat, unitW - 0.08, 0.34, d, 0, 0.17, 0);
          kit.addBox(arcadeConcreteMat, unitW - 0.08, 0.28, d, 0, sh - 0.14, 0);
          // Back wall & side partition walls
          kit.addBox(wallMat, unitW - 0.08, sh, wallT, 0, sh * 0.5, backZ + faceSign * (wallT * 0.5));
          kit.addBox(roomMat, wallT, sh - 0.3, d - wallT, -unitW * 0.5 + wallT * 0.5, sh * 0.5, 0);
          kit.addBox(roomMat, wallT, sh - 0.3, d - wallT, unitW * 0.5 - wallT * 0.5, sh * 0.5, 0);
          // Front wall piers + sill + header framing the large breakable window opening!
          const winW = unitW * 0.66;
          const pierW = Math.max(0.6, (unitW - winW) * 0.5);
          kit.addBox(wallMat, pierW, sh, wallT, -(unitW * 0.5 - pierW * 0.5), sh * 0.5, frontZ - faceSign * (wallT * 0.5));
          kit.addBox(wallMat, pierW, sh, wallT, unitW * 0.5 - pierW * 0.5, sh * 0.5, frontZ - faceSign * (wallT * 0.5));
          kit.addBox(wallMat, winW, 0.85, wallT, 0, 0.42, frontZ - faceSign * (wallT * 0.5));
          kit.addBox(wallMat, winW, 0.55, wallT, 0, sh - 0.28, frontZ - faceSign * (wallT * 0.5));
          // Exterior balcony ledge & interior warm ceiling lamp + table
          kit.addBox(arcadeConcreteMat, unitW, 0.22, 0.55, 0, 0.12, frontZ + faceSign * 0.26);
          kit.addBox(roomLightMat, unitW * 0.42, 0.12, 1.4, 0, sh - 0.34, 0);
          kit.addBox(woodMat, Math.min(3.2, unitW * 0.35), 0.85, 1.4, 0, 0.72, -faceSign * 1.6);

          // Rooftop parapet, tin shed & silver water tank on top story
          if (f === floors - 1) {
            kit.addBox(arcadeConcreteMat, unitW, 0.8, 0.32, 0, sh + 0.4, frontZ - faceSign * 0.16);
            kit.addBox(arcadeConcreteMat, unitW, 0.8, 0.32, 0, sh + 0.4, backZ + faceSign * 0.16);
            if (u % 2 === 0) {
              kit.addBox(tinRoofMat, unitW * 0.74, 2.2, d * 0.58, 0, sh + 1.1, -faceSign * 1.2);
            }
            const tankX = u % 2 === 0 ? unitW * 0.22 : -unitW * 0.22;
            kit.addCylinder(waterTankMat, 0.72, 0.72, 1.75, 9, tankX, sh + 1.35, -faceSign * (d * 0.24));
          }

          // Vertical protruding blade sign on 2nd story
          if (f === 1 && (u + blockNum) % 2 === 0) {
            const bladeMat = signMats[(signIdx + 3) % signMats.length];
            const blade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.4, 1.2), bladeMat);
            blade.position.set(unitW * 0.42, sh * 0.5, frontZ + faceSign * 0.82);
            secGroup.add(blade);
          }

          kit.flushInto(secGroup, !ctx.isSoftwareGl, true);

          // Breakable transparent 3D glass window pane (smash to enter the real interior room!)
          const winH = sh - 1.4;
          const winY = 0.85 + winH * 0.5;
          const winZ = frontZ - faceSign * 0.22;
          const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.08, winH, 0.12), breakableGlassMat);
          glassMesh.position.set(0, winY, winZ);
          secGroup.add(glassMesh);

          const colId = `${secId}_col`;
          if (interactiveWindows && f <= 2) {
            // Walkable floor collider + removable breakable glass window collider!
            ctx.grid.insert({
              id: `${secId}_slab`,
              minX: cx + ux - unitW * 0.48,
              maxX: cx + ux + unitW * 0.48,
              minY: y0,
              maxY: y0 + 0.36,
              minZ: cz - d * 0.48,
              maxZ: cz + d * 0.48,
              tag: 'floor',
              buildingId: idStr,
              destructible: true,
            });
            // Back & side structural collider so room is genuinely enterable through the broken front window!
            ctx.grid.insert({
              id: colId,
              minX: cx + ux - unitW * 0.48,
              maxX: cx + ux + unitW * 0.48,
              minY: y0 + 0.36,
              maxY: y0 + sh,
              minZ: faceSign > 0 ? cz - d * 0.48 : cz + d * 0.25,
              maxZ: faceSign > 0 ? cz - d * 0.25 : cz + d * 0.48,
              tag: 'wall',
              buildingId: idStr,
              destructible: true,
            });
            const winColId = `${secId}_win`;
            ctx.grid.insert({
              id: winColId,
              minX: cx + ux - winW * 0.5,
              maxX: cx + ux + winW * 0.5,
              minY: y0 + 0.8,
              maxY: y0 + sh - 0.4,
              minZ: cz + winZ - 0.35,
              maxZ: cz + winZ + 0.35,
              tag: 'glass',
              buildingId: idStr,
              destructible: true,
            });
            ctx.destructibles.push({
              id: winColId,
              buildingId: idStr,
              colliderId: winColId,
              mesh: glassMesh,
              x: cx + ux,
              y: y0 + winY,
              z: cz + winZ,
              hp: 20,
              destroyed: false,
              kind: 'glass',
            });
            ctx.enterableZones.push({
              id: idStr,
              name: `LANTERN WARD SHOPHOUSE FL.${f + 1}`,
              minX: cx + ux - unitW * 0.44,
              maxX: cx + ux + unitW * 0.44,
              minY: y0,
              maxY: y0 + sh,
              minZ: cz - d * 0.44,
              maxZ: cz + d * 0.44,
            });
          } else {
            ctx.grid.insert({
              id: colId,
              minX: cx + ux - unitW * 0.48,
              maxX: cx + ux + unitW * 0.48,
              minY: y0,
              maxY: y0 + sh,
              minZ: cz - d * 0.48,
              maxZ: cz + d * 0.48,
              tag: 'building',
              buildingId: idStr,
              destructible: true,
            });
          }

          sections.push({
            id: secId,
            colliderId: colId,
            extraColliderIds: interactiveWindows && f <= 2 ? [`${secId}_slab`, `${secId}_win`] : undefined,
            group: secGroup,
            x: cx + ux,
            y: y0 + sh * 0.5,
            z: cz,
            w: unitW,
            h: sh,
            d,
            hp: 95,
            maxHp: 95,
            broken: false,
            fallProgress: 0,
            fallAxisX: 0,
            fallAxisZ: faceSign,
            floorIndex: f,
            columnKey: `u${u}`,
          });
        }
      }
    }

    const rubbleGroup = buildRubblePile(w, d, ctx.rubbleMat);
    rubbleGroup.position.set(cx, 0, cz);
    group.add(rubbleGroup);

    const bHeight = maxH + 2.5;
    ctx.buildings.push({
      id: idStr,
      name: `Lantern Ward Shophouse Block ${blockNum}`,
      group: bGroup,
      rubbleGroup,
      x: cx,
      z: cz,
      w,
      d,
      h: bHeight,
      hp: sections.length * 95,
      maxHp: sections.length * 95,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'LANTERN WARD',
      enterable: interactiveWindows,
      sections,
    });

    ctx.buildingFootprints.push({ x: cx, z: cz, w, d, district: 'LANTERN WARD' });
  };

  // Shophouse rows along Lantern Promenade (interactive breakable windows!), Waterfront, and Outskirts
  addShophouseBlock(-138, -424, 52, 18, '+z', 4, false);
  addShophouseBlock(-48, -424, 58, 18, '+z', 4, true);
  addShophouseBlock(48, -424, 58, 18, '+z', 4, true);
  addShophouseBlock(138, -424, 52, 18, '+z', 4, false);

  addShophouseBlock(-138, -460, 52, 18, '-z', 4, true);
  addShophouseBlock(-48, -460, 58, 18, '-z', 4, true);
  addShophouseBlock(48, -460, 58, 18, '-z', 4, true);
  addShophouseBlock(138, -460, 52, 18, '-z', 4, true);

  addShophouseBlock(-138, -512, 52, 18, '+z', 4, true);
  addShophouseBlock(-48, -512, 58, 18, '+z', 4, true);
  addShophouseBlock(138, -512, 52, 18, '+z', 4, false);

  addShophouseBlock(-138, -566, 52, 18, '-z', 4, false);
  addShophouseBlock(-48, -566, 58, 18, '-z', 4, false);
  addShophouseBlock(138, -566, 52, 18, '-z', 4, false);

  // Additional Lantern Ward North Outskirts Row
  addShophouseBlock(-138, -622, 48, 18, '+z', 3, false);
  addShophouseBlock(-48, -622, 50, 18, '+z', 3, false);
  addShophouseBlock(52, -622, 50, 18, '+z', 3, false);
  addShophouseBlock(142, -622, 48, 18, '+z', 3, false);

  // =========================================================================
  // 4. CENTRAL MAZU TEMPLE & PLAZA SQUARE (天后宮廟口廣場) + BANYAN TREE
  // =========================================================================
  const plazaX = 50;
  const plazaZ = -542;
  const plazaMesh = new THREE.Mesh(new THREE.PlaneGeometry(68, 86).rotateX(-Math.PI / 2), plazaBrickMat);
  plazaMesh.position.set(plazaX, 0.045, plazaZ);
  plazaMesh.receiveShadow = true;
  group.add(plazaMesh);

  const templeId = 'oldtown_mazu_temple';
  const templeX = 50;
  const templeZ = -558;
  const templeW = 30;
  const templeD = 24;
  const templeH = 16;

  const templeGroup = new THREE.Group();
  templeGroup.position.set(templeX, 0, templeZ);
  group.add(templeGroup);

  const templeAnchor = new THREE.Group();
  templeAnchor.userData.noStaticBatch = true; // optional GLB swap toggles this subtree
  templeGroup.add(templeAnchor);

  const templeProcedural = new THREE.Group();
  templeAnchor.add(templeProcedural);

  const tKit = new OldTownKit();
  tKit.addBox(templeStoneMat, templeW, 1.6, templeD, 0, 0.8, 0);
  tKit.addBox(templeStoneMat, 12, 0.55, 3.6, 0, 0.28, templeD * 0.5 + 1.6);
  tKit.addBox(templeStoneMat, 10, 0.55, 2.2, 0, 0.82, templeD * 0.5 + 0.9);
  tKit.addBox(templeRedMat, templeW - 5, 7.2, templeD - 6, 0, 1.6 + 3.6, -1.2);
  tKit.addBox(templeGoldMat, 6.4, 4.8, 0.35, 0, 1.6 + 2.4, templeD * 0.5 - 4.1);
  for (let i = -3; i <= 3; i++) {
    tKit.addCylinder(templeRedMat, 0.42, 0.46, 6.8, 10, i * 3.8, 1.6 + 3.4, templeD * 0.5 - 1.4);
    tKit.addBox(templeStoneMat, 1.15, 0.5, 1.15, i * 3.8, 1.85, templeD * 0.5 - 1.4);
  }
  tKit.addBox(templeRoofMat, templeW + 3.6, 1.3, templeD + 3.2, 0, 9.2, -0.5);
  tKit.addBox(templeRoofMat, templeW - 2.0, 2.2, templeD - 3.5, 0, 10.9, -0.8);
  tKit.addBox(templeRoofMat, templeW - 7.5, 2.4, templeD - 9.0, 0, 13.0, -1.0);
  tKit.addBox(templeGoldMat, templeW - 6.5, 0.65, 0.75, 0, 14.4, -1.0);
  tKit.addBox(templeGoldMat, 3.2, 0.65, 0.7, -(templeW - 6) * 0.5 - 1.0, 14.9, -1.0, 0, 0, -0.42);
  tKit.addBox(templeGoldMat, 3.2, 0.65, 0.7, (templeW - 6) * 0.5 + 1.0, 14.9, -1.0, 0, 0, 0.42);
  tKit.addBox(templeGoldMat, 2.8, 0.55, 0.6, -(templeW + 2) * 0.5, 10.2, templeD * 0.5 + 0.9, 0, 0, -0.35);
  tKit.addBox(templeGoldMat, 2.8, 0.55, 0.6, (templeW + 2) * 0.5, 10.2, templeD * 0.5 + 0.9, 0, 0, 0.35);
  tKit.flushInto(templeProcedural, !ctx.isSoftwareGl, true);

  const plaque = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.75, 0.25), templePlaqueMat);
  plaque.position.set(0, 7.6, templeD * 0.5 - 0.9);
  templeProcedural.add(plaque);

  const burnerGroup = new THREE.Group();
  burnerGroup.position.set(templeX, 0, templeZ + 18.5);
  const burnerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.7, 1.1, 10), templeStoneMat);
  burnerBase.position.y = 0.55;
  burnerGroup.add(burnerBase);
  const burnerPot = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.05, 1.5, 12), templeGoldMat);
  burnerPot.position.y = 1.75;
  burnerGroup.add(burnerPot);
  const burnerEmber = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.25, 12), lanternGlowMat);
  burnerEmber.position.y = 2.55;
  burnerGroup.add(burnerEmber);
  group.add(burnerGroup);

  ctx.grid.insert({
    id: 'oldtown_incense_burner',
    minX: templeX - 1.8,
    maxX: templeX + 1.8,
    minY: 0,
    maxY: 2.8,
    minZ: templeZ + 18.5 - 1.8,
    maxZ: templeZ + 18.5 + 1.8,
    tag: 'prop',
    destructible: false,
  });

  const templeRubble = buildRubblePile(templeW, templeD, ctx.rubbleMat);
  templeRubble.position.set(templeX, 0, templeZ);
  group.add(templeRubble);

  ctx.grid.insert({
    id: templeId,
    minX: templeX - templeW * 0.5,
    maxX: templeX + templeW * 0.5,
    minY: 0,
    maxY: templeH,
    minZ: templeZ - templeD * 0.5,
    maxZ: templeZ + templeD * 0.5,
    tag: 'building',
    buildingId: templeId,
    destructible: true,
  });

  ctx.buildings.push({
    id: templeId,
    name: 'Crimson Lotus Sanctuary',
    group: templeGroup,
    rubbleGroup: templeRubble,
    x: templeX,
    z: templeZ,
    w: templeW,
    d: templeD,
    h: templeH,
    hp: 1100,
    maxHp: 1100,
    collapsed: false,
    collapseProgress: 0,
    fallAxisX: 0,
    fallAxisZ: 1,
    district: 'LANTERN WARD',
    enterable: false,
  });
  ctx.buildingFootprints.push({ x: templeX, z: templeZ, w: templeW, d: templeD, district: 'LANTERN WARD' });

  const lanternGeo = new THREE.SphereGeometry(0.42, 8, 8);
  const lanternPositions: Array<[number, number, number]> = [];
  for (let row = 0; row < 3; row++) {
    const lz = -534 + row * 12;
    for (let i = 0; i < 9; i++) {
      const lx = 24 + i * 6.5;
      const sag = Math.sin((i / 8) * Math.PI) * 1.1;
      lanternPositions.push([lx, 7.6 - sag, lz]);
    }
  }
  const lanternInst = new THREE.InstancedMesh(lanternGeo, lanternGlowMat, lanternPositions.length);
  lanternPositions.forEach(([lx, ly, lz], i) => {
    dummy.position.set(lx, ly, lz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.88, 1.18, 0.88);
    dummy.updateMatrix();
    lanternInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(lanternInst);

  const banyanAnchor = new THREE.Group();
  banyanAnchor.userData.noStaticBatch = true; // optional GLB swap toggles this subtree
  banyanAnchor.position.set(24, 0, -522);
  group.add(banyanAnchor);

  const banyanProcedural = new THREE.Group();
  banyanAnchor.add(banyanProcedural);
  const banyanTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.65, 5.2, 9), barkMat);
  banyanTrunk.position.y = 2.6;
  banyanProcedural.add(banyanTrunk);
  const banyanCrownOffsets: Array<[number, number, number, number]> = [
    [0, 6.4, 0, 4.4],
    [-2.8, 5.6, 1.6, 3.0],
    [2.6, 5.8, -1.4, 3.2],
    [0.8, 5.4, 2.4, 2.8],
    [-1.8, 6.0, -2.2, 2.9],
  ];
  for (const [ox, oy, oz, rad] of banyanCrownOffsets) {
    const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 1), foliageMat);
    puff.position.set(ox, oy, oz);
    puff.scale.set(1.15, 0.72, 1.15);
    banyanProcedural.add(puff);
  }
  ctx.grid.insert({
    id: 'oldtown_banyan_tree',
    minX: 24 - 1.6,
    maxX: 24 + 1.6,
    minY: 0,
    maxY: 6.5,
    minZ: -522 - 1.6,
    maxZ: -522 + 1.6,
    tag: 'prop',
    destructible: false,
  });

  // =========================================================================
  // 5. NIGHT-MARKET STALLS & FOOD CARTS
  // =========================================================================
  const foodcartAnchors: Array<{ anchor: THREE.Group; procedural: THREE.Object3D }> = [];
  const stallSpots: Array<[number, number, number]> = [
    [26, -504, 0],
    [36, -504, 0],
    [64, -504, 0],
    [74, -504, 0],
    [76, -520, -Math.PI / 2],
    [76, -532, -Math.PI / 2],
    [-85, -455, -Math.PI / 2],
    [-85, -468, -Math.PI / 2],
    [-107, -514, Math.PI / 2],
    [-107, -526, Math.PI / 2],
  ];
  const tarpMats = [tarpRedMat, tarpBlueMat, tarpAmberMat];

  stallSpots.forEach(([sx, sz, sRot], idx) => {
    const anchor = new THREE.Group();
    anchor.position.set(sx, 0, sz);
    anchor.rotation.y = sRot;
    group.add(anchor);

    const proc = new THREE.Group();
    anchor.add(proc);
    const sKit = new OldTownKit();
    sKit.addBox(woodMat, 3.2, 1.05, 1.6, 0, 0.55, 0);
    sKit.addBox(ironGrilleMat, 0.08, 2.7, 0.08, -1.5, 1.35, -0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.7, 0.08, 1.5, 1.35, -0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.4, 0.08, -1.5, 1.2, 0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.4, 0.08, 1.5, 1.2, 0.75);
    sKit.addBox(tarpMats[idx % tarpMats.length], 3.7, 0.08, 2.2, 0, 2.65, 0, 0, 0.16);
    sKit.addBox(streetLampGlowMat, 0.25, 0.25, 0.25, 0, 2.42, 0.25);
    sKit.addCylinder(waterTankMat, 0.32, 0.28, 0.35, 8, -0.7, 1.24, 0);
    sKit.addBox(templeGoldMat, 0.85, 0.22, 0.6, 0.55, 1.18, 0);
    sKit.flushInto(proc, false, true);

    foodcartAnchors.push({ anchor, procedural: proc });

    ctx.destructibles.push({
      id: `oldtown_stall_${idx}`,
      mesh: anchor,
      x: sx,
      y: 1.0,
      z: sz,
      hp: 45,
      destroyed: false,
      kind: 'cart',
    });
  });

  // =========================================================================
  // 6. STREET LAMPS, UTILITY POLES & SAGGING CATENARY POWER LINES
  // =========================================================================
  const polePositions: Array<[number, number, number]> = [];
  for (let x = -168; x <= 168; x += 42) {
    if (Math.abs(x) < 16 || Math.abs(x + 96) < 12 || Math.abs(x - 96) < 12) continue;
    polePositions.push([x, -475.5, 0]);
    polePositions.push([x, -494.5, Math.PI]);
  }
  for (let z = -584; z <= -408; z += 44) {
    if (Math.abs(z + 485) < 14) continue;
    polePositions.push([-10.8, z, Math.PI / 2]);
    polePositions.push([10.8, z, -Math.PI / 2]);
  }
  for (let z = -580; z <= -412; z += 56) {
    if (Math.abs(z + 485) < 16) continue;
    polePositions.push([-87.2, z, -Math.PI / 2]);
    polePositions.push([104.8, z, -Math.PI / 2]);
  }

  const poleShaftGeo = new THREE.CylinderGeometry(0.16, 0.22, 9.6, 7);
  const poleArmGeo = new THREE.BoxGeometry(2.2, 0.14, 0.14);
  const lampHeadGeo = new THREE.BoxGeometry(0.85, 0.22, 0.42);
  const poleInst = new THREE.InstancedMesh(poleShaftGeo, arcadeConcreteMat, polePositions.length);
  const armInst = new THREE.InstancedMesh(poleArmGeo, ironGrilleMat, polePositions.length);
  const headInst = new THREE.InstancedMesh(lampHeadGeo, streetLampGlowMat, polePositions.length);

  polePositions.forEach(([px, pz, yaw], i) => {
    dummy.position.set(px, 4.8, pz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(px, 8.9, pz);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    armInst.setMatrixAt(i, dummy.matrix);

    const outX = Math.sin(yaw) * 1.15;
    const outZ = Math.cos(yaw) * 1.15;
    dummy.position.set(px + outX, 8.65, pz + outZ);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    headInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(poleInst, armInst, headInst);

  const wireVerts: number[] = [];
  const addCatenarySpan = (x1: number, z1: number, x2: number, z2: number, y: number, sag: number) => {
    const segs = 6;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const s0 = 4 * t0 * (1 - t0) * sag;
      const s1 = 4 * t1 * (1 - t1) * sag;
      wireVerts.push(
        x1 + (x2 - x1) * t0,
        y - s0,
        z1 + (z2 - z1) * t0,
        x1 + (x2 - x1) * t1,
        y - s1,
        z1 + (z2 - z1) * t1,
      );
    }
  };

  const zhongzhengSouthPoles = polePositions
    .filter(([, pz]) => Math.abs(pz + 475.5) < 0.5)
    .sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < zhongzhengSouthPoles.length - 1; i++) {
    const [x1, z1] = zhongzhengSouthPoles[i];
    const [x2, z2] = zhongzhengSouthPoles[i + 1];
    if (x2 - x1 < 75) {
      addCatenarySpan(x1, z1, x2, z2, 9.0, 0.95);
      addCatenarySpan(x1, z1 + 0.55, x2, z2 + 0.55, 8.75, 1.05);
    }
  }
  const zhongzhengNorthPoles = polePositions
    .filter(([, pz]) => Math.abs(pz + 494.5) < 0.5)
    .sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < zhongzhengNorthPoles.length - 1; i++) {
    const [x1, z1] = zhongzhengNorthPoles[i];
    const [x2, z2] = zhongzhengNorthPoles[i + 1];
    if (x2 - x1 < 75) {
      addCatenarySpan(x1, z1, x2, z2, 9.0, 0.95);
    }
  }
  if (wireVerts.length > 0) {
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));
    const wireMat = trackMat(new THREE.LineBasicMaterial({ color: 0x1e293b }));
    group.add(new THREE.LineSegments(wireGeo, wireMat));
  }

  // =========================================================================
  // 7. ROADSIDE BROADLEAF & FIELD-EDGE TREES (INSTANCED)
  // =========================================================================
  const treeSpots: Array<[number, number, number]> = [];
  for (let z = -620; z <= -375; z += 26) {
    treeSpots.push([-182, z, 0.95 + rng() * 0.45]);
    treeSpots.push([182, z, 0.95 + rng() * 0.45]);
  }
  for (let x = -165; x <= 165; x += 30) {
    if (Math.abs(x) < 18) continue;
    treeSpots.push([x, -616, 1.0 + rng() * 0.4]);
    treeSpots.push([x, -374, 0.85 + rng() * 0.35]);
  }
  const tTrunkGeo = new THREE.CylinderGeometry(0.26, 0.42, 3.6, 6);
  const tCrownGeo = new THREE.DodecahedronGeometry(2.5, 1);
  const tTrunkInst = new THREE.InstancedMesh(tTrunkGeo, barkMat, treeSpots.length);
  const tCrownInst = new THREE.InstancedMesh(tCrownGeo, foliageMat, treeSpots.length);
  treeSpots.forEach(([tx, tz, sc], i) => {
    dummy.position.set(tx, 1.8 * sc, tz);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    tTrunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 4.4 * sc, tz);
    dummy.rotation.set(i * 0.3, i * 1.1, 0);
    dummy.scale.set(sc * 1.15, sc * 0.88, sc * 1.15);
    dummy.updateMatrix();
    tCrownInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(tTrunkInst, tCrownInst);

  // =========================================================================
  // 8. OPTIONAL GLTF LOADER HOOK (GRACEFUL PROCEDURAL FALLBACK, ZERO 404s)
  // =========================================================================
  const slots: OldTownGlbSlots = {
    templeAnchor,
    templeProcedural,
    banyanAnchor,
    banyanProcedural,
    foodcartAnchors,
  };

  const loadOptionalGlbs = (urls?: Partial<Record<'temple' | 'banyan' | 'foodcart', string>>) => {
    const loader = new GLTFLoader();
    const trySwap = (url: string | undefined, targetAnchor: THREE.Group, proc: THREE.Object3D, targetHeight: number) => {
      if (!url) return;
      loader.load(
        url,
        (gltf) => {
          const model = gltf.scene;
          const box = new THREE.Box3().setFromObject(model);
          const size = new THREE.Vector3();
          box.getSize(size);
          if (size.y > 0.01) {
            model.scale.setScalar(targetHeight / size.y);
          }
          proc.visible = false;
          targetAnchor.add(model);
        },
        undefined,
        () => {},
      );
    };

    trySwap(urls?.temple, slots.templeAnchor, slots.templeProcedural, 14);
    trySwap(urls?.banyan, slots.banyanAnchor, slots.banyanProcedural, 9.5);
    if (urls?.foodcart) {
      loader.load(
        urls.foodcart,
        (gltf) => {
          const box = new THREE.Box3().setFromObject(gltf.scene);
          const size = new THREE.Vector3();
          box.getSize(size);
          const scale = size.y > 0.01 ? 2.6 / size.y : 1;
          for (const slot of slots.foodcartAnchors) {
            const clone = gltf.scene.clone(true);
            clone.scale.setScalar(scale);
            slot.procedural.visible = false;
            slot.anchor.add(clone);
          }
        },
        undefined,
        () => {},
      );
    }
  };

  for (const [path, resolveUrl] of Object.entries(localOldTownGlbs)) {
    const lower = path.toLowerCase();
    if (lower.endsWith('/temple.glb')) {
      void resolveUrl().then((url) => loadOptionalGlbs({ temple: url }));
    } else if (lower.endsWith('/banyan.glb')) {
      void resolveUrl().then((url) => loadOptionalGlbs({ banyan: url }));
    } else if (lower.endsWith('/foodcart.glb')) {
      void resolveUrl().then((url) => loadOptionalGlbs({ foodcart: url }));
    }
  }

  const winManifest = (globalThis as { __OLDTOWN_GLBS__?: Partial<Record<'temple' | 'banyan' | 'foodcart', string>> })
    .__OLDTOWN_GLBS__;
  if (winManifest) {
    loadOptionalGlbs(winManifest);
  }

  return {
    group,
    loadOptionalGlbs,
    dispose: () => {
      ctx.root.remove(group);
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
        }
      });
      for (const m of ownedMaterials) m.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
