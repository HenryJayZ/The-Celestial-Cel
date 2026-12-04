import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SpatialHashGrid } from '../game/spatialGrid';
import { createSeededRng, ISLAND_BOUNDS } from '../game/worldMath';
import { CityTextures } from './textures';
import type { DestructibleBuilding, DestructibleProp } from './cityBuilder';

export interface OldTownDistrictContext {
  root: THREE.Group;
  grid: SpatialHashGrid;
  textures: CityTextures;
  buildings: DestructibleBuilding[];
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
  // 1. Ceramic mosaic tile wall (Taiwanese shophouse exterior)
  const tileTex = createCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#c8bfb0';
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
      // Subtle weathering streaks from rooflines
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(35,30,24,0.22)');
      grad.addColorStop(0.25, 'rgba(35,30,24,0.0)');
      grad.addColorStop(0.85, 'rgba(20,18,16,0.04)');
      grad.addColorStop(1, 'rgba(20,18,16,0.28)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
    2,
    2,
  );

  // 2. Corrugated roll-up door texture (鐵捲門)
  const shutterTex = createCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#737d8a';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      ctx.fillStyle = y % 16 === 0 ? '#8a95a3' : '#5c6672';
      ctx.fillRect(0, y, w, 5);
      ctx.fillStyle = '#47505a';
      ctx.fillRect(0, y + 5, w, 3);
    }
    // Lower kick plate + handle
    ctx.fillStyle = '#434b54';
    ctx.fillRect(0, h - 22, w, 22);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(w * 0.42, h - 15, w * 0.16, 6);
  });

  // 3. Terracotta temple roof tiles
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

  // 4. Temple plaza red brick courtyard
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

  // 5. Procedural Sign Textures (one per shop sign so each fascia/blade sign is razor-sharp)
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
    tileTex,
    shutterTex,
    roofTileTex,
    plazaBrickTex,
    signTextures,
    templePlaqueTex,
  };
}

/**
 * Lightweight geometry batcher modeled after grandma-gta's Kit:
 * accumulates Box/Cylinder primitives per material and merges them into single draw calls.
 */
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

// Optional Vite-bundled local GLB discovery in src/assets/oldtown (zero 404s when empty)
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
    otTex.tileTex,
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

  // Materials
  const wallPaletteColors = [0xd8cebe, 0xcab8a3, 0xd4c3b4, 0xbec9c2, 0xc9b39d];
  const wallMats = wallPaletteColors.map((color) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: otTex.tileTex,
        color,
        roughness: 0.76,
        metalness: 0.05,
      }),
    ),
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
  const windowGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.2,
    }),
  );
  ctx.emissiveMaterials.push(windowGlowMat);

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
    new THREE.MeshStandardMaterial({ map: otTex.plazaBrickTex, roughness: 0.78, metalness: 0.04 }),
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
  const iw = bounds.maxX - bounds.minX; // 480
  const id = bounds.maxZ - bounds.minZ; // 320
  const icx = (bounds.minX + bounds.maxX) * 0.5; // 0
  const icz = (bounds.minZ + bounds.maxZ) * 0.5; // -510

  // Chamfered coastal hull matching Midtown/Harbor style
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

  // Main paved urban ground surface
  const topGeo = new THREE.PlaneGeometry(iw - 8, id - 8);
  topGeo.rotateX(-Math.PI / 2);
  const topMesh = new THREE.Mesh(topGeo, ctx.sidewalkMat);
  topMesh.position.set(icx, 0.0, icz);
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // Green terraced rice paddies & garden fields bordering West, East, and North edges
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

  // Coastal cliff boulders on Old Town corners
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
  // 2. OLD TOWN ROAD NETWORK (CONNECTS FLUSH TO NORTH OLD TOWN BRIDGE)
  // =========================================================================
  const addRoad = (cx: number, cz: number, w: number, l: number, alongX: boolean) => {
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    if (alongX) geo.rotateY(Math.PI / 2);
    const uvAttr = geo.attributes.uv;
    const reps = Math.max(1, Math.round(l / 26));
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, uvAttr.getY(i) * reps);
    }
    const mesh = new THREE.Mesh(geo, ctx.roadMat);
    mesh.position.set(cx, 0.03, cz);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // North-South Central Avenue (starts from bridge touchdown at z=-380 to north street z=-612)
  addRoad(0, -496, 20, 232, false);
  // North-South Market Street (West) & Temple Avenue (East)
  addRoad(-96, -496, 16, 224, false);
  addRoad(96, -496, 16, 224, false);
  // East-West Zhongzheng Main Shopping Avenue (中正路)
  addRoad(0, -485, 18, 356, true);
  // East-West South Waterfront Street (港濱街) & North Heritage Street (民生路)
  addRoad(0, -396, 16, 356, true);
  addRoad(0, -595, 16, 356, true);

  // =========================================================================
  // 3. ARCADE SHOPHOUSES (騎樓透天厝) — MERGED PER DESTRUCTIBLE BLOCK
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
  ) => {
    const idStr = `oldtown_shophouse_${++blockNum}`;
    const bGroup = new THREE.Group();
    bGroup.position.set(cx, 0, cz);
    group.add(bGroup);

    const kit = new OldTownKit();
    const unitW = w / units;
    const arcadeDepth = 3.2;
    const faceSign = frontDir === '+z' ? 1 : -1;
    let maxH = 0;

    for (let u = 0; u < units; u++) {
      const ux = -w * 0.5 + (u + 0.5) * unitW;
      const floors = 3 + (Math.floor(rng() * 3) % 3); // 3..5 stories
      const floorH = 3.35;
      const groundH = 4.0;
      const totalH = groundH + (floors - 1) * floorH;
      if (totalH > maxH) maxH = totalH;

      const wallMat = wallMats[(blockNum + u) % wallMats.length];

      // Ground-floor recessed shop core (leaves open covered arcade walkway along the street front!)
      const coreD = d - arcadeDepth;
      const coreZ = -faceSign * (arcadeDepth * 0.5);
      kit.addBox(wallMat, unitW - 0.12, groundH, coreD, ux, groundH * 0.5, coreZ);

      // Corrugated roll-up shutter door facing the arcade
      const shutterZ = coreZ + faceSign * (coreD * 0.5 + 0.04);
      kit.addBox(shutterMat, unitW * 0.68, groundH * 0.74, 0.14, ux, groundH * 0.37, shutterZ);

      // Arcade floor apron & outer columns supporting upper cantilevered stories
      const arcadeZ = faceSign * (d * 0.5 - arcadeDepth * 0.5);
      kit.addBox(arcadeConcreteMat, unitW, 0.22, arcadeDepth, ux, 0.11, arcadeZ);
      const colZ = faceSign * (d * 0.5 - 0.38);
      kit.addBox(arcadeConcreteMat, 0.55, groundH, 0.55, ux - unitW * 0.45, groundH * 0.5, colZ);
      if (u === units - 1) {
        kit.addBox(arcadeConcreteMat, 0.55, groundH, 0.55, ux + unitW * 0.45, groundH * 0.5, colZ);
      }
      // Arcade lintel beam above walkway
      kit.addBox(arcadeConcreteMat, unitW, 0.55, 0.65, ux, groundH - 0.28, colZ);

      // Upper stories overhanging the covered walkway
      const upperH = totalH - groundH;
      kit.addBox(wallMat, unitW - 0.1, upperH, d, ux, groundH + upperH * 0.5, 0);

      // Floor bands, recessed windows, and iron window grilles (鐵窗)
      for (let f = 1; f < floors; f++) {
        const fy = groundH + (f - 1) * floorH;
        const frontZ = faceSign * (d * 0.5 + 0.06);
        // Ledge slab
        kit.addBox(arcadeConcreteMat, unitW - 0.06, 0.24, 0.45, ux, fy + 0.12, frontZ);
        // Lit interior window pane
        const winW = unitW * 0.58;
        kit.addBox(windowGlowMat, winW, 1.55, 0.08, ux, fy + 1.65, frontZ);
        // Protruding iron window grille frame
        kit.addBox(ironGrilleMat, winW + 0.2, 0.1, 0.42, ux, fy + 0.88, frontZ + faceSign * 0.18);
        kit.addBox(ironGrilleMat, winW + 0.2, 0.1, 0.42, ux, fy + 2.42, frontZ + faceSign * 0.18);
        for (let b = -2; b <= 2; b++) {
          kit.addBox(
            ironGrilleMat,
            0.06,
            1.6,
            0.06,
            ux + (b / 2.2) * (winW * 0.45),
            fy + 1.65,
            frontZ + faceSign * 0.34,
          );
        }
        // A/C condenser box tucked beside window
        kit.addBox(arcadeConcreteMat, 0.72, 0.52, 0.42, ux + unitW * 0.36, fy + 1.15, frontZ + faceSign * 0.18);
      }

      // Parapet wall + rooftop corrugated tin shed (鐵皮加蓋) + stainless steel water tank (水塔)
      kit.addBox(arcadeConcreteMat, unitW, 0.85, 0.32, ux, totalH + 0.42, faceSign * (d * 0.5 - 0.16));
      kit.addBox(arcadeConcreteMat, unitW, 0.85, 0.32, ux, totalH + 0.42, -faceSign * (d * 0.5 - 0.16));

      if (u % 2 === 0) {
        kit.addBox(tinRoofMat, unitW * 0.76, 2.3, d * 0.62, ux, totalH + 1.15, -faceSign * 1.2);
        kit.addBox(tinRoofMat, unitW * 0.84, 0.16, d * 0.72, ux, totalH + 2.36, -faceSign * 1.2, 0, faceSign * 0.08);
      }
      // Iconic cylindrical silver water tank on legs
      const tankX = ux + (u % 2 === 0 ? unitW * 0.22 : -unitW * 0.22);
      const tankZ = -faceSign * (d * 0.26);
      kit.addCylinder(waterTankMat, 0.75, 0.75, 1.85, 10, tankX, totalH + 1.45, tankZ);
      kit.addBox(ironGrilleMat, 0.9, 0.6, 0.9, tankX, totalH + 0.3, tankZ);

      // Horizontal glowing/painted fascia shop sign above ground arcade
      const sMat = signMats[signIdx++ % signMats.length];
      const signMesh = new THREE.Mesh(new THREE.BoxGeometry(unitW * 0.86, 1.38, 0.24), sMat);
      signMesh.position.set(ux, groundH + 0.22, faceSign * (d * 0.5 + 0.22));
      bGroup.add(signMesh);

      // Vertical protruding blade sign on alternate units
      if ((u + blockNum) % 2 === 0) {
        const bladeMat = signMats[(signIdx + 3) % signMats.length];
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.6, 1.25), bladeMat);
        blade.position.set(ux + unitW * 0.4, groundH + 2.8, faceSign * (d * 0.5 + 0.85));
        bGroup.add(blade);
      }
    }

    kit.flushInto(bGroup, !ctx.isSoftwareGl, true);

    const rubbleGroup = buildRubblePile(w, d, ctx.rubbleMat);
    rubbleGroup.position.set(cx, 0, cz);
    group.add(rubbleGroup);

    const bHeight = maxH + 2.5;
    ctx.grid.insert({
      id: idStr,
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY: 0,
      maxY: bHeight,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
      kind: 'building',
      buildingId: idStr,
      destructible: true,
    });

    ctx.buildings.push({
      id: idStr,
      name: `Old Town Shophouse Block ${blockNum}`,
      group: bGroup,
      rubbleGroup,
      x: cx,
      z: cz,
      w,
      d,
      h: bHeight,
      hp: 460,
      maxHp: 460,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'OLD TOWN',
      enterable: false,
    });

    ctx.buildingFootprints.push({ x: cx, z: cz, w, d, district: 'OLD TOWN' });
  };

  // Shophouse rows framing Zhongzheng Road (z = -485), Harbor Waterfront (z = -396), and Minsheng Road (z = -595)
  // Row A: North of Waterfront Street (z = -424, faces South toward Waterfront)
  addShophouseBlock(-138, -424, 52, 18, '+z', 4);
  addShophouseBlock(-48, -424, 58, 18, '+z', 4);
  addShophouseBlock(48, -424, 58, 18, '+z', 4);
  addShophouseBlock(138, -424, 52, 18, '+z', 4);

  // Row B: South side of Zhongzheng Main Street (z = -460, faces North onto Zhongzheng)
  addShophouseBlock(-138, -460, 52, 18, '-z', 4);
  addShophouseBlock(-48, -460, 58, 18, '-z', 4);
  addShophouseBlock(48, -460, 58, 18, '-z', 4);
  addShophouseBlock(138, -460, 52, 18, '-z', 4);

  // Row C: North side of Zhongzheng Main Street (z = -512, faces South onto Zhongzheng; x=48 reserved for Temple Plaza!)
  addShophouseBlock(-138, -512, 52, 18, '+z', 4);
  addShophouseBlock(-48, -512, 58, 18, '+z', 4);
  addShophouseBlock(138, -512, 52, 18, '+z', 4);

  // Row D: South side of North Heritage Street (z = -566, faces North onto Minsheng; x=48 reserved for Temple!)
  addShophouseBlock(-138, -566, 52, 18, '-z', 4);
  addShophouseBlock(-48, -566, 58, 18, '-z', 4);
  addShophouseBlock(138, -566, 52, 18, '-z', 4);

  // =========================================================================
  // 4. CENTRAL MAZU TEMPLE & PLAZA SQUARE (天后宮廟口廣場) + BANYAN TREE
  // =========================================================================
  const plazaX = 50;
  const plazaZ = -542;
  const plazaMesh = new THREE.Mesh(new THREE.PlaneGeometry(68, 86).rotateX(-Math.PI / 2), plazaBrickMat);
  plazaMesh.position.set(plazaX, 0.045, plazaZ);
  plazaMesh.receiveShadow = true;
  group.add(plazaMesh);

  // Temple Destructible Landmark Group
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
  templeGroup.add(templeAnchor);

  const templeProcedural = new THREE.Group();
  templeAnchor.add(templeProcedural);

  const tKit = new OldTownKit();
  // Raised carved stone terrace & grand front steps
  tKit.addBox(templeStoneMat, templeW, 1.6, templeD, 0, 0.8, 0);
  tKit.addBox(templeStoneMat, 12, 0.55, 3.6, 0, 0.28, templeD * 0.5 + 1.6);
  tKit.addBox(templeStoneMat, 10, 0.55, 2.2, 0, 0.82, templeD * 0.5 + 0.9);

  // Main sanctuary hall
  tKit.addBox(templeRedMat, templeW - 5, 7.2, templeD - 6, 0, 1.6 + 3.6, -1.2);
  // Gold central sanctuary doors
  tKit.addBox(templeGoldMat, 6.4, 4.8, 0.35, 0, 1.6 + 2.4, templeD * 0.5 - 4.1);
  // Crimson colonnade pillars along front porch
  for (let i = -3; i <= 3; i++) {
    tKit.addCylinder(templeRedMat, 0.42, 0.46, 6.8, 10, i * 3.8, 1.6 + 3.4, templeD * 0.5 - 1.4);
    tKit.addBox(templeStoneMat, 1.15, 0.5, 1.15, i * 3.8, 1.85, templeD * 0.5 - 1.4);
  }
  // Double-tiered flared swallowtail roof (燕尾脊)
  tKit.addBox(templeRoofMat, templeW + 3.6, 1.3, templeD + 3.2, 0, 9.2, -0.5);
  tKit.addBox(templeRoofMat, templeW - 2.0, 2.2, templeD - 3.5, 0, 10.9, -0.8);
  tKit.addBox(templeRoofMat, templeW - 7.5, 2.4, templeD - 9.0, 0, 13.0, -1.0);
  // Upturned golden roof ridges & corner eaves
  tKit.addBox(templeGoldMat, templeW - 6.5, 0.65, 0.75, 0, 14.4, -1.0);
  tKit.addBox(templeGoldMat, 3.2, 0.65, 0.7, -(templeW - 6) * 0.5 - 1.0, 14.9, -1.0, 0, 0, -0.42);
  tKit.addBox(templeGoldMat, 3.2, 0.65, 0.7, (templeW - 6) * 0.5 + 1.0, 14.9, -1.0, 0, 0, 0.42);
  tKit.addBox(templeGoldMat, 2.8, 0.55, 0.6, -(templeW + 2) * 0.5, 10.2, templeD * 0.5 + 0.9, 0, 0, -0.35);
  tKit.addBox(templeGoldMat, 2.8, 0.55, 0.6, (templeW + 2) * 0.5, 10.2, templeD * 0.5 + 0.9, 0, 0, 0.35);
  tKit.flushInto(templeProcedural, !ctx.isSoftwareGl, true);

  // Hanging gold plaque (天后宮) over main porch
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.75, 0.25), templePlaqueMat);
  plaque.position.set(0, 7.6, templeD * 0.5 - 0.9);
  templeProcedural.add(plaque);

  // Courtyard bronze incense burner (天公爐) in front of temple steps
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
    kind: 'prop',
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
    kind: 'building',
    buildingId: templeId,
    destructible: true,
  });

  ctx.buildings.push({
    id: templeId,
    name: 'Old Town Mazu Temple (天后宮)',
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
    district: 'OLD TOWN',
    enterable: false,
  });
  ctx.buildingFootprints.push({ x: templeX, z: templeZ, w: templeW, d: templeD, district: 'OLD TOWN' });

  // Festive red lantern strings crisscrossing the Temple Plaza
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

  // Plaza Grand Banyan Tree (廟口大榕樹) with optional GLB swap slot
  const banyanAnchor = new THREE.Group();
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
    kind: 'prop',
    destructible: false,
  });

  // =========================================================================
  // 5. NIGHT-MARKET STALLS & FOOD CARTS (DESTRUCTIBLE + OPTIONAL GLB SWAP)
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
    // Wooden counter cart
    sKit.addBox(woodMat, 3.2, 1.05, 1.6, 0, 0.55, 0);
    // Corner canopy poles
    sKit.addBox(ironGrilleMat, 0.08, 2.7, 0.08, -1.5, 1.35, -0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.7, 0.08, 1.5, 1.35, -0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.4, 0.08, -1.5, 1.2, 0.75);
    sKit.addBox(ironGrilleMat, 0.08, 2.4, 0.08, 1.5, 1.2, 0.75);
    // Slanted colorful market tarp
    sKit.addBox(tarpMats[idx % tarpMats.length], 3.7, 0.08, 2.2, 0, 2.65, 0, 0, 0.16);
    // Warm overhead market bulb
    sKit.addBox(streetLampGlowMat, 0.25, 0.25, 0.25, 0, 2.42, 0.25);
    // Stainless steel soup pot / food tray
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
  // Along Zhongzheng Street (z = -485, curbs at -475 and -495)
  for (let x = -168; x <= 168; x += 42) {
    if (Math.abs(x) < 16 || Math.abs(x + 96) < 12 || Math.abs(x - 96) < 12) continue;
    polePositions.push([x, -475.5, 0]);
    polePositions.push([x, -494.5, Math.PI]);
  }
  // Along North-South Central Avenue (x = ±10.8)
  for (let z = -584; z <= -408; z += 44) {
    if (Math.abs(z + 485) < 14) continue;
    polePositions.push([-10.8, z, Math.PI / 2]);
    polePositions.push([10.8, z, -Math.PI / 2]);
  }
  // Along Market Street & Temple Avenue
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

  // Sagging catenary power wires linking adjacent utility poles along Zhongzheng & Waterfront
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
            const scale = targetHeight / size.y;
            model.scale.setScalar(scale);
          }
          proc.visible = false;
          targetAnchor.add(model);
        },
        undefined,
        () => {
          // Keep procedural fallback silently on error
        },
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
        () => {
          // Keep procedural stalls silently on error
        },
      );
    }
  };

  // Auto-discover any local .glb files placed in src/assets/oldtown/ at build/dev time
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

  // Also honor an explicit runtime manifest on window (e.g., if user places GLBs in public/assets/oldtown/)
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
