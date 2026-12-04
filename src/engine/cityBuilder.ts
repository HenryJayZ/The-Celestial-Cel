import * as THREE from 'three';
import { SpatialHashGrid } from '../game/spatialGrid';
import {
  BRIDGES,
  BridgeSpec,
  createSeededRng,
  evalBridgeProfile,
  getTerrainHeight,
  ISLAND_BOUNDS,
} from '../game/worldMath';
import { CityTextures } from './textures';

export interface DestructibleBuilding {
  id: string;
  name: string;
  group: THREE.Group;
  rubbleGroup: THREE.Group;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  hp: number;
  maxHp: number;
  collapsed: boolean;
  collapseProgress: number;
  fallAxisX: number;
  fallAxisZ: number;
  district: string;
  enterable: boolean;
}

export interface EnterableZone {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface WindTunnel {
  start: THREE.Vector3;
  end: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  radius: number;
  mesh: THREE.Object3D;
}

export interface LaunchPad {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface DestructibleProp {
  id: string;
  buildingId?: string;
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  hp: number;
  destroyed: boolean;
  kind: 'core' | 'glass' | 'crate' | 'furniture' | 'hydrant' | 'cart';
}

export interface CityWorld {
  root: THREE.Group;
  buildings: DestructibleBuilding[];
  enterableZones: EnterableZone[];
  windTunnels: WindTunnel[];
  launchPads: LaunchPad[];
  destructibles: DestructibleProp[];
  wetMaterials: THREE.MeshStandardMaterial[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }>;
  getInteriorAt: (x: number, y: number, z: number) => EnterableZone | null;
  damageBuilding: (id: string, amount: number, impactX: number, impactZ: number) => boolean;
  update: (
    dt: number,
    elapsed: number,
    onDebrisBurst: (x: number, y: number, z: number, count: number, color: number, explosive?: boolean) => void,
  ) => void;
  dispose: () => void;
}

/**
 * Ensures geometry has a second UV channel (uv2) so Three.js MeshStandardMaterial.aoMap works cleanly.
 */
function ensureUv2(geo: THREE.BufferGeometry): void {
  const uv = geo.attributes.uv;
  if (uv && !geo.attributes.uv2) {
    geo.setAttribute('uv2', new THREE.BufferAttribute(uv.array.slice(), 2));
  }
}

/**
 * Builds a seamless extruded bridge deck + guardrails + piers + suspension cables
 * following evalBridgeProfile(spec, c).
 */
function buildSeamlessBridge(
  spec: BridgeSpec,
  parent: THREE.Group,
  grid: SpatialHashGrid,
  roadMat: THREE.MeshStandardMaterial,
  concreteMat: THREE.MeshStandardMaterial,
  steelMat: THREE.MeshStandardMaterial,
  neonMat: THREE.MeshStandardMaterial,
): void {
  const segments = 32;
  const totalLen = spec.endCoord - spec.startCoord;
  const step = totalLen / segments;
  const halfW = spec.halfWidth;
  const deckThickness = 1.6;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const c = spec.startCoord + i * step;
    const prof = evalBridgeProfile(spec, c)!;
    const yTop = prof.y + 0.04;
    const vCoord = (i / segments) * 10;

    if (spec.axis === 'x') {
      positions.push(c, yTop, spec.centerCross - halfW);
      positions.push(c, yTop, spec.centerCross + halfW);
    } else {
      positions.push(spec.centerCross - halfW, yTop, c);
      positions.push(spec.centerCross + halfW, yTop, c);
    }
    uvs.push(0, vCoord, 1, vCoord);

    if (i < segments) {
      const base = i * 2;
      if (spec.axis === 'x') {
        indices.push(base, base + 1, base + 2);
        indices.push(base + 1, base + 3, base + 2);
      } else {
        indices.push(base, base + 2, base + 1);
        indices.push(base + 1, base + 2, base + 3);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  roadGeo.setIndex(indices);
  roadGeo.computeVertexNormals();

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  parent.add(roadMesh);

  const barrierGeo = new THREE.BoxGeometry(1, 1.35, 0.85);
  const girderGeo = new THREE.BoxGeometry(1, deckThickness, halfW * 1.96);

  for (let i = 0; i < segments; i++) {
    const c0 = spec.startCoord + i * step;
    const c1 = c0 + step;
    const cm = (c0 + c1) * 0.5;
    const p0 = evalBridgeProfile(spec, c0)!;
    const p1 = evalBridgeProfile(spec, c1)!;
    const ym = (p0.y + p1.y) * 0.5;
    const segLen = Math.hypot(step, p1.y - p0.y) + 0.15;
    const slope = Math.atan2(p1.y - p0.y, step);

    const girder = new THREE.Mesh(girderGeo, concreteMat);
    if (spec.axis === 'x') {
      girder.position.set(cm, ym - deckThickness * 0.5 - 0.04, spec.centerCross);
      girder.scale.set(segLen, 1, 1);
      girder.rotation.z = slope;
    } else {
      girder.position.set(spec.centerCross, ym - deckThickness * 0.5 - 0.04, cm);
      girder.rotation.y = Math.PI / 2;
      girder.scale.set(segLen, 1, 1);
      girder.rotation.x = -slope;
    }
    parent.add(girder);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(barrierGeo, steelMat);
      if (spec.axis === 'x') {
        rail.position.set(cm, ym + 0.65, spec.centerCross + side * (halfW - 0.45));
        rail.scale.set(segLen, 1, 1);
        rail.rotation.z = slope;
      } else {
        rail.position.set(spec.centerCross + side * (halfW - 0.45), ym + 0.65, cm);
        rail.rotation.y = Math.PI / 2;
        rail.scale.set(segLen, 1, 1);
        rail.rotation.x = -slope;
      }
      parent.add(rail);
    }

    if (i % 2 === 0 && ym > 2) {
      for (const side of [-1, 1]) {
        if (spec.axis === 'x') {
          const zWall = spec.centerCross + side * (halfW - 0.4);
          grid.insert({
            id: `${spec.id}_rail_${i}_${side}`,
            minX: c0,
            maxX: c1 + step,
            minY: ym,
            maxY: ym + 1.4,
            minZ: zWall - 0.5,
            maxZ: zWall + 0.5,
            tag: 'bridge',
          });
        } else {
          const xWall = spec.centerCross + side * (halfW - 0.4);
          grid.insert({
            id: `${spec.id}_rail_${i}_${side}`,
            minX: xWall - 0.5,
            maxX: xWall + 0.5,
            minY: ym,
            maxY: ym + 1.4,
            minZ: c0,
            maxZ: c1 + step,
            tag: 'bridge',
          });
        }
      }
    }
  }

  const pierCoords = [spec.deckStart, (spec.deckStart + spec.deckEnd) * 0.5, spec.deckEnd];
  const pierGeo = new THREE.CylinderGeometry(1.7, 2.2, 1, 10);
  for (const pc of pierCoords) {
    const prof = evalBridgeProfile(spec, pc)!;
    const h = prof.y + 12;
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(pierGeo, concreteMat);
      pier.scale.set(1, h, 1);
      if (spec.axis === 'x') {
        pier.position.set(pc, prof.y - h * 0.5, spec.centerCross + side * (halfW - 3));
      } else {
        pier.position.set(spec.centerCross + side * (halfW - 3), prof.y - h * 0.5, pc);
      }
      parent.add(pier);
    }
  }

  const towerPositions = [spec.deckStart + 4, spec.deckEnd - 4];
  const towerH = spec.id === 'south_harbor_suspension' ? 48 : 30;
  const colGeo = new THREE.BoxGeometry(2.6, towerH, 2.6);
  const crossGeo = new THREE.BoxGeometry(2.0, 2.2, halfW * 2 - 2);
  const neonStripGeo = new THREE.BoxGeometry(0.45, towerH - 4, 0.45);

  for (const tc of towerPositions) {
    const towerGroup = new THREE.Group();
    const prof = evalBridgeProfile(spec, tc)!;
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(colGeo, steelMat);
      col.position.set(0, prof.y + towerH * 0.5 - 4, side * (halfW - 1.5));
      towerGroup.add(col);
      const neon = new THREE.Mesh(neonStripGeo, neonMat);
      neon.position.set(1.4, prof.y + towerH * 0.5 - 4, side * (halfW - 1.5));
      towerGroup.add(neon);
    }
    const beamTop = new THREE.Mesh(crossGeo, steelMat);
    beamTop.position.set(0, prof.y + towerH - 8, 0);
    towerGroup.add(beamTop);

    const beamMid = new THREE.Mesh(crossGeo, steelMat);
    beamMid.position.set(0, prof.y + towerH * 0.52, 0);
    towerGroup.add(beamMid);

    if (spec.axis === 'x') {
      towerGroup.position.set(tc, 0, spec.centerCross);
    } else {
      towerGroup.position.set(spec.centerCross, 0, tc);
      towerGroup.rotation.y = Math.PI / 2;
    }
    parent.add(towerGroup);
  }

  const cableMat = new THREE.MeshStandardMaterial({ color: 0xbac4d8, metalness: 0.7, roughness: 0.3 });
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    const span = 14;
    for (let i = 0; i <= span; i++) {
      const u = i / span;
      const c = spec.startCoord + 14 + u * (totalLen - 28);
      const baseP = evalBridgeProfile(spec, c)!;
      const d1 = Math.abs(c - towerPositions[0]);
      const d2 = Math.abs(c - towerPositions[1]);
      const peak = Math.max(Math.exp(-(d1 * d1) / 900), Math.exp(-(d2 * d2) / 900));
      const y = baseP.y + 2 + peak * (towerH - 8);
      if (spec.axis === 'x') {
        pts.push(new THREE.Vector3(c, y, spec.centerCross + side * (halfW - 1.5)));
      } else {
        pts.push(new THREE.Vector3(spec.centerCross + side * (halfW - 1.5), y, c));
      }
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const cableGeo = new THREE.TubeGeometry(curve, 24, 0.24, 6, false);
    const cable = new THREE.Mesh(cableGeo, cableMat);
    parent.add(cable);
  }
}

export function buildCityWorld(
  scene: THREE.Scene,
  grid: SpatialHashGrid,
  textures: CityTextures,
  isSoftwareGl: boolean,
): CityWorld {
  const rng = createSeededRng(202609);
  const root = new THREE.Group();
  scene.add(root);

  const buildings: DestructibleBuilding[] = [];
  const enterableZones: EnterableZone[] = [];
  const windTunnels: WindTunnel[] = [];
  const launchPads: LaunchPad[] = [];
  const destructibles: DestructibleProp[] = [];
  const wetMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];
  const buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }> = [];

  // =========================================================================
  // HD PBR MATERIALS (backed by generated HD textures + Sobel normals + AO)
  // =========================================================================
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.asphaltMap,
    roughnessMap: textures.asphaltRoughness,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.52, 0.52),
    roughness: 0.72,
    metalness: 0.12,
  });
  wetMaterials.push(roadMat);

  const bridgeRoadMat = roadMat.clone();
  wetMaterials.push(bridgeRoadMat);

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.sidewalkMap,
    normalMap: textures.sidewalkNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    aoMap: textures.sidewalkAo,
    aoMapIntensity: 0.85,
    roughness: 0.82,
    metalness: 0.04,
    vertexColors: true,
  });

  const parkGrassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.parkGrassMap,
    normalMap: textures.parkGrassNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.92,
    metalness: 0.0,
    vertexColors: true,
  });

  const sandMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.sandMap,
    roughness: 0.9,
    metalness: 0.0,
    vertexColors: true,
  });

  const seawallMat = new THREE.MeshStandardMaterial({
    color: 0x4b505d,
    roughness: 0.86,
    metalness: 0.08,
  });

  const cliffRockMat = new THREE.MeshStandardMaterial({
    color: 0x4a4c54,
    roughness: 0.94,
    metalness: 0.04,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x262c3b,
    roughness: 0.36,
    metalness: 0.78,
  });

  const marbleMat = new THREE.MeshStandardMaterial({
    color: 0xebe6df,
    roughness: 0.22,
    metalness: 0.12,
  });

  const copperDomeMat = new THREE.MeshStandardMaterial({
    color: 0x458b7e,
    roughness: 0.44,
    metalness: 0.62,
  });

  const glassTowerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    emissive: 0xffffff,
    emissiveMap: textures.glassTowerEmissive,
    emissiveIntensity: 0.75,
    roughness: 0.22,
    metalness: 0.68,
  });
  emissiveMaterials.push(glassTowerMat);

  const viceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.viceArtDecoMap,
    normalMap: textures.viceArtDecoNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    emissive: 0xffffff,
    emissiveMap: textures.viceArtDecoEmissive,
    emissiveIntensity: 0.68,
    roughness: 0.58,
    metalness: 0.14,
  });
  emissiveMaterials.push(viceMat);

  const brickMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.brickFacadeMap,
    normalMap: textures.brickFacadeNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.84,
    metalness: 0.05,
  });

  const limestoneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.limestoneMap,
    normalMap: textures.limestoneNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    emissive: 0xffffff,
    emissiveMap: textures.limestoneEmissive,
    emissiveIntensity: 0.8,
    roughness: 0.74,
    metalness: 0.08,
  });
  emissiveMaterials.push(limestoneMat);

  const suburbWallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.suburbWallMap,
    roughness: 0.84,
    metalness: 0.02,
  });

  const suburbRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.suburbRoofMap,
    roughness: 0.78,
    metalness: 0.05,
  });

  const harborConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.harborConcreteMap,
    roughness: 0.82,
    metalness: 0.1,
  });

  const foundationAoMat = new THREE.MeshBasicMaterial({
    map: textures.foundationAoTex,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const rubbleMat = new THREE.MeshStandardMaterial({
    color: 0x3b3d44,
    roughness: 0.96,
    metalness: 0.08,
  });

  const neonVioletMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0xa855f7,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.1,
  });
  const neonCyanMat = new THREE.MeshStandardMaterial({
    color: 0x38f2ff,
    emissive: 0x22d3ee,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.1,
  });
  const neonPinkMat = new THREE.MeshStandardMaterial({
    color: 0xff77b7,
    emissive: 0xec4899,
    emissiveIntensity: 2.3,
    roughness: 0.2,
    metalness: 0.1,
  });
  const neonCrimsonMat = new THREE.MeshStandardMaterial({
    color: 0xff3b5c,
    emissive: 0xff244c,
    emissiveIntensity: 2.5,
    roughness: 0.2,
    metalness: 0.1,
  });
  const warmCeilingMat = new THREE.MeshBasicMaterial({ color: 0xfff0cc });

  // =========================================================================
  // 1. ORGANIC SCULPTED GTA III / VICE CITY COASTAL ISLANDS & ROLLING HILLS
  //    (No flat square HTML boxes — chamfered coasts, rolling hills, rocky bluffs!)
  // =========================================================================
  const addSculptedIsland = (
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    topMat: THREE.Material,
    sculptHills: boolean,
    chamfer = 34,
  ) => {
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cz = (bounds.minZ + bounds.maxZ) * 0.5;
    const hw = w * 0.5;
    const hd = d * 0.5;

    // Chamfered organic seawall extrusion (octagonal coastal silhouette instead of rigid rectangle)
    const shape = new THREE.Shape();
    shape.moveTo(-hw + chamfer, -hd);
    shape.lineTo(hw - chamfer, -hd);
    shape.lineTo(hw, -hd + chamfer);
    shape.lineTo(hw, hd - chamfer);
    shape.lineTo(hw - chamfer, hd);
    shape.lineTo(-hw + chamfer, hd);
    shape.lineTo(-hw, hd - chamfer);
    shape.lineTo(-hw, -hd + chamfer);
    shape.closePath();

    const baseGeo = new THREE.ExtrudeGeometry(shape, { depth: 12, bevelEnabled: true, bevelThickness: 0.8, bevelSize: 1.5, bevelSegments: 2 });
    baseGeo.rotateX(Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, seawallMat);
    // ExtrudeGeometry bevelThickness (+0.8) extends upward after rotateX(PI/2); place at -0.88 so top sits flush at -0.08 beneath HD roads & sidewalks!
    baseMesh.position.set(cx, -0.88, cz);
    baseMesh.receiveShadow = true;
    root.add(baseMesh);

    // Subdivided top surface with vertex-color Ambient Occlusion + organic hills
    const segs = sculptHills ? 44 : 16;
    const topGeo = new THREE.PlaneGeometry(w, d, segs, segs);
    topGeo.rotateX(-Math.PI / 2);
    ensureUv2(topGeo);

    const pos = topGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      // Chamfer corners down smoothly below water so silhouette is organic
      const dx = Math.abs(pos.getX(i)) - (hw - chamfer);
      const dz = Math.abs(pos.getZ(i)) - (hd - chamfer);
      const cornerCut = dx > 0 && dz > 0 ? Math.max(0, dx + dz - chamfer) : 0;

      let y = sculptHills ? getTerrainHeight(wx, wz) : -0.02;
      if (cornerCut > 0) {
        y -= cornerCut * 0.65;
      }
      pos.setY(i, y);

      // Subtle baked Terrain AO: darker in valleys & coastal edges, brighter on sunny hillcrests
      const edgeDist = Math.min(hw - Math.abs(pos.getX(i)), hd - Math.abs(pos.getZ(i)));
      const aoCoast = Math.min(1, 0.72 + Math.max(0, edgeDist / 24) * 0.28);
      const aoHill = sculptHills ? Math.min(1.08, 0.84 + y * 0.04) : 1.0;
      const shade = aoCoast * aoHill;
      colors[i * 3] = shade;
      colors[i * 3 + 1] = shade;
      colors[i * 3 + 2] = shade;
    }
    topGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    topGeo.computeVertexNormals();

    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.set(cx, 0, cz);
    topMesh.receiveShadow = true;
    root.add(topMesh);
  };

  addSculptedIsland(ISLAND_BOUNDS.midtown, sidewalkMat, false, 38);
  addSculptedIsland({ ...ISLAND_BOUNDS.vice, maxX: 620 }, sidewalkMat, false, 32);
  addSculptedIsland(ISLAND_BOUNDS.oakwood, parkGrassMat, true, 44);
  addSculptedIsland(ISLAND_BOUNDS.harbor, harborConcreteMat, false, 28);

  // Rolling Celestial North Waterfront Parkland Hills (organic lush park rising on Midtown's North bluff!)
  const addParkHillPatch = (cx: number, cz: number, w: number, d: number) => {
    const geo = new THREE.PlaneGeometry(w, d, 24, 24);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = cx + lx;
      const wz = cz + lz;
      const edge = Math.min(
        (w * 0.5 - Math.abs(lx)) / 14,
        (d * 0.5 - Math.abs(lz)) / 14,
      );
      const mask = Math.max(0, Math.min(1, edge));
      const h = getTerrainHeight(wx, wz) * mask + mask * 0.14;
      pos.setY(i, h);
      const s = 0.78 + Math.min(0.28, h * 0.05);
      cols[i * 3] = s;
      cols[i * 3 + 1] = s * 1.03;
      cols[i * 3 + 2] = s * 0.96;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, parkGrassMat);
    m.position.set(cx, 0.02, cz);
    m.receiveShadow = true;
    root.add(m);
  };
  addParkHillPatch(-182, -192, 92, 82);
  addParkHillPatch(182, -192, 92, 82);
  // Lush raised grass boulevard medians along Grand Avenue Park Plaza
  addParkHillPatch(-70, 178, 72, 62);
  addParkHillPatch(70, 178, 72, 62);

  // Organic Sinuous Vice Beach Cove + Wooden Boardwalk Pier + Coastal Rock Headlands
  const beachGeo = new THREE.PlaneGeometry(66, 450, 18, 42);
  beachGeo.rotateX(-Math.PI / 2);
  const bPos = beachGeo.attributes.position as THREE.BufferAttribute;
  const bCols = new Float32Array(bPos.count * 3);
  for (let i = 0; i < bPos.count; i++) {
    const lx = bPos.getX(i); // -33..33
    const lz = bPos.getZ(i);
    const wave = Math.sin(lz * 0.022) * 8;
    const u = Math.max(0, Math.min(1, (lx + 33 - wave * 0.4) / 60));
    const y = -u * 3.8 + Math.sin(lz * 0.06) * 0.14 * (1 - u);
    bPos.setX(i, lx + wave * 0.35);
    bPos.setY(i, y);
    // Wet sand darkens naturally near the shoreline water!
    const wetness = u > 0.65 ? 0.74 : 1.0;
    bCols[i * 3] = wetness;
    bCols[i * 3 + 1] = wetness * 0.98;
    bCols[i * 3 + 2] = wetness * 0.94;
  }
  beachGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));
  beachGeo.computeVertexNormals();
  const beachMesh = new THREE.Mesh(beachGeo, sandMat);
  beachMesh.position.set(646, 0.02, 0);
  beachMesh.receiveShadow = true;
  root.add(beachMesh);

  // Wooden Vice Beach Ocean Pier jutting out over the turquoise waves
  const pierDeck = new THREE.Mesh(
    new THREE.BoxGeometry(58, 0.55, 11),
    new THREE.MeshStandardMaterial({ color: 0x8a6443, roughness: 0.88 }),
  );
  pierDeck.position.set(666, 1.35, 36);
  pierDeck.receiveShadow = true;
  root.add(pierDeck);
  for (let px = 644; px <= 692; px += 8) {
    for (const pz of [31.5, 40.5]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, 7.5, 7), seawallMat);
      piling.position.set(px, -2.4, pz);
      root.add(piling);
    }
  }

  // Organic Coastal Cliff Boulders around island corners so coastlines look natural, NEVER boxy!
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const boulderSpecs: Array<[number, number, number, number, number]> = [
    [-236, -230, 14, 7, 12], [-222, -238, 10, 5.5, 9], [234, -230, 15, 7.5, 11],
    [224, 232, 13, 6, 11], [-234, 228, 14, 6.5, 12], [628, -214, 13, 6, 10],
    [624, 212, 14, 6.5, 11], [-658, -206, 16, 8, 13], [-656, 208, 15, 7, 13],
    [358, -215, 11, 5, 10], [358, 214, 12, 5.5, 11], [-216, 608, 13, 6, 11],
  ];
  const boulderInst = new THREE.InstancedMesh(rockGeo, cliffRockMat, boulderSpecs.length);
  const dummy = new THREE.Object3D();
  boulderSpecs.forEach(([rx, rz, sx, sy, sz], i) => {
    dummy.position.set(rx, -1.6 + sy * 0.25, rz);
    dummy.rotation.set(i * 0.4, i * 1.1, i * 0.2);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(boulderInst);

  // =========================================================================
  // 2. HD ROAD NETWORK ACROSS ALL 4 DISTRICTS
  // =========================================================================
  const addRoadStrip = (cx: number, cz: number, w: number, l: number, alongX: boolean) => {
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    if (alongX) geo.rotateY(Math.PI / 2);
    const uvAttr = geo.attributes.uv;
    const reps = Math.max(1, Math.round(l / 28));
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, uvAttr.getY(i) * reps);
    }
    const m = new THREE.Mesh(geo, roadMat);
    m.position.set(cx, 0.025, cz);
    m.receiveShadow = true;
    root.add(m);
  };

  for (const x of [-120, 0, 120]) addRoadStrip(x, 0, 22, 490, false);
  for (const z of [-120, 0, 120]) addRoadStrip(0, z, 22, 490, true);

  addRoadStrip(485, 0, 22, 270, true);
  addRoadStrip(415, 0, 20, 440, false);
  addRoadStrip(555, 0, 22, 440, false);

  addRoadStrip(-485, 0, 20, 270, true);
  addRoadStrip(-420, 0, 18, 430, false);
  addRoadStrip(-560, 0, 18, 430, false);

  addRoadStrip(0, 485, 22, 270, false);
  addRoadStrip(0, 430, 20, 450, true);
  addRoadStrip(0, 545, 20, 450, true);

  // =========================================================================
  // 3. THREE SEAMLESS CONNECTED BRIDGES
  // =========================================================================
  for (const spec of BRIDGES) {
    buildSeamlessBridge(
      spec,
      root,
      grid,
      bridgeRoadMat,
      seawallMat,
      steelMat,
      spec.id === 'east_vice_causeway' ? neonCyanMat : spec.id === 'west_oakwood_arch' ? neonVioletMat : neonCrimsonMat,
    );
  }

  // =========================================================================
  // Helper: Dark Baked Architectural Foundation AO Skirt around building base
  // =========================================================================
  const addFoundationAoSkirt = (group: THREE.Group, w: number, d: number, skipDoorFace?: '+z' | '-x' | '+x') => {
    const skirtH = 2.4;
    const pad = 0.14;
    const faces: Array<{ key: string; px: number; pz: number; len: number; ry: number }> = [
      { key: '+z', px: 0, pz: d * 0.5 + pad, len: w + 0.4, ry: 0 },
      { key: '-z', px: 0, pz: -d * 0.5 - pad, len: w + 0.4, ry: Math.PI },
      { key: '+x', px: w * 0.5 + pad, pz: 0, len: d + 0.4, ry: Math.PI / 2 },
      { key: '-x', px: -w * 0.5 - pad, pz: 0, len: d + 0.4, ry: -Math.PI / 2 },
    ];
    for (const f of faces) {
      if (f.key === skipDoorFace) continue;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(f.len, skirtH), foundationAoMat);
      m.position.set(f.px, skirtH * 0.5, f.pz);
      m.rotation.y = f.ry;
      group.add(m);
    }
    // Flat outer sidewalk shadow apron around the building base
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 3.6, d + 3.6),
      new THREE.MeshBasicMaterial({
        color: 0x05060b,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = 0.032;
    group.add(apron);
  };

  // =========================================================================
  // Helper: Build Smoking Rubble Mound revealed when a building collapses!
  // =========================================================================
  const makeRubblePile = (x: number, z: number, w: number, d: number): THREE.Group => {
    const rGroup = new THREE.Group();
    rGroup.position.set(x, 0, z);
    const mound = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(w, d) * 0.56, 4.8, 7),
      rubbleMat,
    );
    mound.position.y = 2.1;
    mound.scale.set(1, 0.72, d / Math.max(1, w));
    rGroup.add(mound);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.4, 2.8), rubbleMat);
      slab.position.set(Math.cos(a) * w * 0.28, 1.2 + (i % 2) * 0.9, Math.sin(a) * d * 0.28);
      slab.rotation.set(0.3 * i, a, 0.25 * (i % 3));
      rGroup.add(slab);
    }
    // Glowing molten ember core inside the rubble
    const ember = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.8, 0),
      new THREE.MeshBasicMaterial({ color: 0xff5a1f }),
    );
    ember.position.y = 2.4;
    rGroup.add(ember);
    rGroup.visible = false;
    root.add(rGroup);
    return rGroup;
  };

  // =========================================================================
  // 4. UNIQUE GTA III / VICE CITY ARCHITECTURAL LANDMARKS + ENTERABLE INTERIORS
  // =========================================================================
  type LandmarkArchetype =
    | 'artdeco_hotel'
    | 'neon_arcade'
    | 'glass_atrium'
    | 'grand_bank'
    | 'brick_bistro'
    | 'octagonal_spire'
    | 'stepped_condo'
    | 'harbor_depot'
    | 'apex_citadel';

  const addLandmarkBuilding = (opts: {
    id: string;
    name: string;
    x: number;
    z: number;
    w: number;
    d: number;
    h: number;
    archetype: LandmarkArchetype;
    enterable?: boolean;
    doorFace?: '+z' | '-x' | '+x';
    district?: string;
  }) => {
    const { id, name, x, z, w, d, h, archetype, enterable = false, doorFace = '+z' } = opts;
    const district =
      opts.district ??
      (archetype === 'artdeco_hotel' && x > 300
        ? 'VICE STRIP'
        : archetype === 'harbor_depot'
          ? 'HARBOR DOCKS'
          : 'MIDTOWN');

    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const primaryMat =
      archetype === 'artdeco_hotel'
        ? viceMat
        : archetype === 'neon_arcade' || archetype === 'brick_bistro'
          ? brickMat
          : archetype === 'grand_bank' || archetype === 'stepped_condo'
            ? limestoneMat
            : archetype === 'harbor_depot'
              ? harborConcreteMat
              : glassTowerMat;

    const accentNeon =
      archetype === 'artdeco_hotel'
        ? neonPinkMat
        : archetype === 'neon_arcade'
          ? neonCyanMat
          : archetype === 'apex_citadel'
            ? neonCrimsonMat
            : neonVioletMat;

    addFoundationAoSkirt(group, w, d, enterable ? doorFace : undefined);

    if (enterable) {
      // =====================================================================
      // REAL WALK-IN / FLY-IN ENTERABLE INTERIOR WITH FURNISHED LOBBY & CORE
      // =====================================================================
      const wallT = 1.5;
      const lobbyH = 9.0;
      const doorW = Math.min(10.5, (doorFace === '+z' ? w : d) * 0.44);

      const addWallBox = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, cid: string) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), primaryMat);
        m.position.set(cx, cy, cz);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        group.add(m);
        grid.insert({
          id: `${id}_${cid}`,
          minX: x + cx - sx * 0.5,
          maxX: x + cx + sx * 0.5,
          minY: cy - sy * 0.5,
          maxY: cy + sy * 0.5,
          minZ: z + cz - sz * 0.5,
          maxZ: z + cz + sz * 0.5,
          tag: 'wall',
          buildingId: id,
          destructible: true,
        });
      };

      // Build 3 solid perimeter walls + 1 open doorway face (so Cel walks straight inside!)
      if (doorFace === '+z') {
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wBack');
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wLeft');
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wRight');
        const jambW = Math.max(2.5, (w - doorW) * 0.5);
        addWallBox(-(w * 0.5 - jambW * 0.5), lobbyH * 0.5, d * 0.5 - wallT * 0.5, jambW, lobbyH, wallT, 'wJL');
        addWallBox(w * 0.5 - jambW * 0.5, lobbyH * 0.5, d * 0.5 - wallT * 0.5, jambW, lobbyH, wallT, 'wJR');
      } else if (doorFace === '-x') {
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wBack');
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wNorth');
        addWallBox(0, lobbyH * 0.5, d * 0.5 - wallT * 0.5, w, lobbyH, wallT, 'wSouth');
        const jambD = Math.max(2.5, (d - doorW) * 0.5);
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, -(d * 0.5 - jambD * 0.5), wallT, lobbyH, jambD, 'wJN');
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, d * 0.5 - jambD * 0.5, wallT, lobbyH, jambD, 'wJS');
      } else {
        // doorFace === '+x'
        addWallBox(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, 0, wallT, lobbyH, d, 'wBack');
        addWallBox(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5, w, lobbyH, wallT, 'wNorth');
        addWallBox(0, lobbyH * 0.5, d * 0.5 - wallT * 0.5, w, lobbyH, wallT, 'wSouth');
        const jambD = Math.max(2.5, (d - doorW) * 0.5);
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, -(d * 0.5 - jambD * 0.5), wallT, lobbyH, jambD, 'wJN');
        addWallBox(w * 0.5 - wallT * 0.5, lobbyH * 0.5, d * 0.5 - jambD * 0.5, wallT, lobbyH, jambD, 'wJS');
      }

      // Grounded Architectural Portico Canopy + Supporting Columns + Warm Lit Open Doorway Portal
      const marquee = new THREE.Group();
      const awningW = doorW + 2.6;
      const awningH = 5.6;
      const awningBody = new THREE.Mesh(new THREE.BoxGeometry(awningW, 0.95, 2.8), steelMat);
      awningBody.position.y = awningH;
      const awningGlow = new THREE.Mesh(new THREE.BoxGeometry(awningW + 0.24, 0.24, 2.95), accentNeon);
      awningGlow.position.y = awningH - 0.42;
      const underLight = new THREE.Mesh(new THREE.PlaneGeometry(awningW - 0.8, 2.2), warmCeilingMat);
      underLight.rotation.x = Math.PI / 2;
      underLight.position.y = awningH - 0.52;
      marquee.add(awningBody, awningGlow, underLight);

      // Two sleek architectural steel-and-marble portico columns grounding the awning to the sidewalk
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, awningH - 0.4, 8), marbleMat);
        col.position.set(side * (awningW * 0.46), (awningH - 0.4) * 0.5, 1.05);
        const colBase = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 0.75), steelMat);
        colBase.position.set(side * (awningW * 0.46), 0.21, 1.05);
        marquee.add(col, colBase);
      }

      // Inviting red/violet entry carpet leading straight from the sidewalk into the lit interior lobby!
      const carpetMat = new THREE.MeshStandardMaterial({
        color: archetype === 'artdeco_hotel' ? 0x9f1239 : archetype === 'neon_arcade' ? 0x4c1d95 : 0x1e3a5f,
        roughness: 0.78,
      });
      const carpet = new THREE.Mesh(new THREE.PlaneGeometry(doorW * 0.56, 4.6), carpetMat);
      carpet.rotation.x = -Math.PI / 2;
      carpet.position.set(0, 0.09, -0.4);
      marquee.add(carpet);

      if (doorFace === '+z') {
        marquee.position.set(0, 0, d * 0.5 + 1.25);
      } else if (doorFace === '-x') {
        marquee.position.set(-w * 0.5 - 1.25, 0, 0);
        marquee.rotation.y = -Math.PI / 2;
      } else {
        marquee.position.set(w * 0.5 + 1.25, 0, 0);
        marquee.rotation.y = Math.PI / 2;
      }
      group.add(marquee);

      // Polished Interior Floor + Warm Glowing Ceiling Light Strips
      const floorColor =
        archetype === 'neon_arcade' ? 0x1e1838 : archetype === 'brick_bistro' ? 0x5c3d2e : 0xe4dfd7;
      const interiorFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(w - wallT * 1.9, d - wallT * 1.9),
        new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.24, metalness: 0.16 }),
      );
      interiorFloor.rotation.x = -Math.PI / 2;
      interiorFloor.position.y = 0.08;
      group.add(interiorFloor);

      for (const offset of [-w * 0.24, w * 0.24]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, d * 0.62), warmCeilingMat);
        strip.position.set(offset, lobbyH - 0.25, 0);
        group.add(strip);
      }

      // Rich Destructible Interior Furniture (Archetype-specific so every interior is an event!)
      const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b442c, roughness: 0.55 });
      const velvetMat = new THREE.MeshStandardMaterial({
        color: archetype === 'artdeco_hotel' ? 0x9d174d : archetype === 'neon_arcade' ? 0x4c1d95 : 0x1e3a5f,
        roughness: 0.72,
      });

      const addFurnitureProp = (px: number, py: number, pz: number, mesh: THREE.Object3D, pName: string) => {
        mesh.position.set(px, py, pz);
        group.add(mesh);
        destructibles.push({
          id: `${id}_${pName}`,
          buildingId: id,
          mesh,
          x: x + px,
          y: py,
          z: z + pz,
          hp: 40,
          destroyed: false,
          kind: 'furniture',
        });
      };

      if (archetype === 'neon_arcade') {
        // Rows of glowing neon arcade cabinets!
        for (let i = -1; i <= 1; i++) {
          const cab = new THREE.Group();
          const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.3, 1.3), steelMat);
          body.position.y = 1.15;
          const screen = new THREE.Mesh(
            new THREE.BoxGeometry(1.1, 0.9, 0.12),
            i === 0 ? neonPinkMat : neonCyanMat,
          );
          screen.position.set(0, 1.55, 0.65);
          cab.add(body, screen);
          addFurnitureProp(-w * 0.22, 0, i * 4.4, cab, `arcade_${i}`);
        }
      } else {
        // Grand Reception Counter / Espresso Bar + Velvet Lounge Sofas + Potted Palms
        const counter = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.35, 1.8), deskWoodMat);
        addFurnitureProp(0, 0.7, -d * 0.22, counter, 'counter');

        for (const side of [-1, 1]) {
          const sofa = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.0, 1.5), velvetMat);
          addFurnitureProp(side * (w * 0.24), 0.55, d * 0.14, sofa, `sofa_${side}`);

          const table = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.2), marbleMat);
          addFurnitureProp(side * (w * 0.24), 0.32, d * 0.14 - 2.1, table, `table_${side}`);
        }
      }

      // Volatile Structural Power Core inside every Enterable Building (destroy to collapse whole tower!)
      const coreGroup = new THREE.Group();
      const coreCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 1), neonCrimsonMat);
      const coreRing = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.12, 8, 18), accentNeon);
      coreRing.rotation.x = Math.PI / 2;
      coreGroup.add(coreCrystal, coreRing);
      coreGroup.position.set(0, 2.7, 0);
      group.add(coreGroup);
      destructibles.push({
        id: `${id}_core`,
        buildingId: id,
        mesh: coreGroup,
        x,
        y: 2.7,
        z,
        hp: 85,
        destroyed: false,
        kind: 'core',
      });

      // Register Enterable Interior Zone for HUD ("INSIDE: CELESTIAL GRAND HOTEL")
      enterableZones.push({
        id,
        name,
        minX: x - w * 0.46,
        maxX: x + w * 0.46,
        minY: 0,
        maxY: lobbyH,
        minZ: z - d * 0.46,
        maxZ: z + d * 0.46,
      });

      // Upper Building Shaft & Architectural Crown above the enterable lobby!
      const upperH = Math.max(14, h - lobbyH);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, upperH * 0.72, d * 0.94), primaryMat);
      upper.position.set(0, lobbyH + upperH * 0.36, 0);
      upper.castShadow = !isSoftwareGl;
      upper.receiveShadow = true;
      group.add(upper);

      // Unique Landmark Crown per Archetype!
      const crownBaseY = lobbyH + upperH * 0.72;
      const crownH = upperH * 0.28;
      if (archetype === 'grand_bank') {
        // Grand Classical Columns at front + Oxidized Copper Dome!
        for (let ci = -2; ci <= 2; ci++) {
          if (ci === 0) continue;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.78, lobbyH, 10), marbleMat);
          if (doorFace === '-x') col.position.set(-w * 0.5 - 0.5, lobbyH * 0.5, ci * 3.4);
          else if (doorFace === '+x') col.position.set(w * 0.5 + 0.5, lobbyH * 0.5, ci * 3.4);
          else col.position.set(ci * 3.4, lobbyH * 0.5, d * 0.5 + 0.5);
          group.add(col);
        }
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(Math.min(w, d) * 0.34, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          copperDomeMat,
        );
        dome.position.set(0, crownBaseY, 0);
        group.add(dome);
      } else if (archetype === 'artdeco_hotel') {
        // Iconic Miami Vice stepped Art-Deco crown + glowing pink/cyan roof neon band!
        const tier2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, crownH, d * 0.72), viceMat);
        tier2.position.set(0, crownBaseY + crownH * 0.5, 0);
        group.add(tier2);
        const decoBand = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, 0.75, d * 0.76), neonPinkMat);
        decoBand.position.set(0, crownBaseY + crownH - 0.5, 0);
        group.add(decoBand);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 9.5, d * 0.45), marbleMat);
        fin.position.set(0, crownBaseY + crownH + 4.5, 0);
        group.add(fin);
      } else if (archetype === 'neon_arcade' || archetype === 'brick_bistro') {
        // Classic stone cornice + wooden rooftop water tower + neon roof sign!
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.9, 1.2, d + 0.9), seawallMat);
        cornice.position.set(0, crownBaseY + 0.6, 0);
        group.add(cornice);
        const roofSign = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, 3.8, 0.5), accentNeon);
        roofSign.position.set(0, crownBaseY + 3.8, 0);
        if (doorFace === '-x' || doorFace === '+x') roofSign.rotation.y = Math.PI / 2;
        group.add(roofSign);
      } else {
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.32, w * 0.44, crownH + 6, 8), primaryMat);
        crown.position.set(0, crownBaseY + (crownH + 6) * 0.5, 0);
        group.add(crown);
      }

      // Upper tower solid collider (leaving lobby open!)
      grid.insert({
        id: `${id}_upper`,
        minX: x - w * 0.47,
        maxX: x + w * 0.47,
        minY: lobbyH,
        maxY: h,
        minZ: z - d * 0.47,
        maxZ: z + d * 0.47,
        tag: 'building',
        buildingId: id,
        destructible: true,
      });
    } else {
      // =====================================================================
      // UNIQUE NON-ENTERABLE ARCHITECTURAL ARCHETYPES (Zero Clone Boxes!)
      // =====================================================================
      const podiumH = Math.min(11, h * 0.22);
      const podium = new THREE.Mesh(new THREE.BoxGeometry(w, podiumH, d), archetype === 'brick_bistro' ? brickMat : steelMat);
      podium.position.set(0, podiumH * 0.5, 0);
      podium.receiveShadow = true;
      group.add(podium);

      const canopyTrim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.65, 0.55, d + 0.65), accentNeon);
      canopyTrim.position.set(0, podiumH - 0.3, 0);
      group.add(canopyTrim);

      if (archetype === 'octagonal_spire' || archetype === 'apex_citadel') {
        const shaftH = h * 0.65;
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.48, w * 0.54, shaftH, 8),
          glassTowerMat,
        );
        shaft.rotation.y = Math.PI / 8;
        shaft.position.set(0, podiumH + shaftH * 0.5, 0);
        shaft.castShadow = !isSoftwareGl;
        shaft.receiveShadow = true;
        group.add(shaft);

        const crownH = Math.max(8, h - podiumH - shaftH);
        const crown = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.26, w * 0.45, crownH, 8),
          glassTowerMat,
        );
        crown.rotation.y = Math.PI / 8;
        crown.position.set(0, podiumH + shaftH + crownH * 0.5, 0);
        group.add(crown);

        const spireH = archetype === 'apex_citadel' ? 42 : 22;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(1.1, spireH, 8), steelMat);
        spire.position.set(0, h + spireH * 0.5, 0);
        group.add(spire);

        const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.36, 0.32, 8, 24), accentNeon);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, podiumH + shaftH + 1, 0);
        group.add(ring);
      } else if (archetype === 'artdeco_hotel') {
        const shaftH = h * 0.58;
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, shaftH, d * 0.92), viceMat);
        shaft.position.set(0, podiumH + shaftH * 0.5, 0);
        shaft.castShadow = !isSoftwareGl;
        shaft.receiveShadow = true;
        group.add(shaft);

        const stepH = h - podiumH - shaftH;
        const step1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, stepH * 0.6, d * 0.7), viceMat);
        step1.position.set(0, podiumH + shaftH + stepH * 0.3, 0);
        const step2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.44, stepH * 0.45, d * 0.44), viceMat);
        step2.position.set(0, podiumH + shaftH + stepH * 0.78, 0);
        const neonCap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, 0.6, d * 0.74), neonCyanMat);
        neonCap.position.set(0, podiumH + shaftH + stepH * 0.6, 0);
        group.add(step1, step2, neonCap);
      } else if (archetype === 'brick_bistro') {
        const bodyH = h - podiumH;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.95, bodyH, d * 0.95), brickMat);
        body.position.set(0, podiumH + bodyH * 0.5, 0);
        body.castShadow = !isSoftwareGl;
        body.receiveShadow = true;
        group.add(body);
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 1.1, 1.3, d + 1.1), seawallMat);
        cornice.position.set(0, h - 0.5, 0);
        group.add(cornice);
      } else {
        // Stepped Limestone / Glass Skyscraper with offset penthouse terrace
        const shaftH = h * 0.62;
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, shaftH, d * 0.92), primaryMat);
        shaft.position.set(0, podiumH + shaftH * 0.5, 0);
        shaft.castShadow = !isSoftwareGl;
        shaft.receiveShadow = true;
        group.add(shaft);

        const crownH = Math.max(6, h - podiumH - shaftH);
        const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, crownH, d * 0.68), primaryMat);
        crown.position.set(w * 0.06, podiumH + shaftH + crownH * 0.5, -d * 0.06);
        group.add(crown);

        const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.75, d * 0.72), accentNeon);
        roofTrim.position.set(w * 0.06, h - 0.5, -d * 0.06);
        group.add(roofTrim);
      }

      grid.insert({
        id: `${id}_box`,
        minX: x - w * 0.48,
        maxX: x + w * 0.48,
        minY: 0,
        maxY: h,
        minZ: z - d * 0.48,
        maxZ: z + d * 0.48,
        tag: 'building',
        buildingId: id,
        destructible: true,
      });
    }

    if (h >= 55 && h <= 115 && buildings.length % 4 === 0) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.4, 16), neonCyanMat);
      pad.position.set(0, h + 0.25, 0);
      group.add(pad);
      launchPads.push({ x, y: h + 0.3, z, radius: 3.6 });
    }

    const rubbleGroup = makeRubblePile(x, z, w, d);
    root.add(group);
    buildings.push({
      id,
      name,
      group,
      rubbleGroup,
      x,
      z,
      w,
      d,
      h,
      hp: Math.round(180 + h * 2.6),
      maxHp: Math.round(180 + h * 2.6),
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 1,
      fallAxisZ: 0,
      district,
      enterable,
    });
    buildingFootprints.push({ x, z, w, d, district });
  };

  // =========================================================================
  // ICONIC GRAND AVENUE ENTERABLE LANDMARKS (Right in front of Spawn!)
  // =========================================================================
  addLandmarkBuilding({
    id: 'celestial_grand_hotel',
    name: 'CELESTIAL GRAND HOTEL',
    x: 34,
    z: 58,
    w: 28,
    d: 28,
    h: 72,
    archetype: 'artdeco_hotel',
    enterable: true,
    doorFace: '-x',
  });
  addLandmarkBuilding({
    id: 'starlight_arcade',
    name: 'STARLIGHT NEON ARCADE',
    x: -34,
    z: 58,
    w: 28,
    d: 28,
    h: 54,
    archetype: 'neon_arcade',
    enterable: true,
    doorFace: '+x',
  });
  addLandmarkBuilding({
    id: 'midtown_first_bank',
    name: 'MIDTOWN FIRST BANK',
    x: 34,
    z: 102,
    w: 26,
    d: 26,
    h: 48,
    archetype: 'grand_bank',
    enterable: true,
    doorFace: '-x',
  });
  addLandmarkBuilding({
    id: 'brownstone_bistro',
    name: 'BROWNSTONE ESPRESSO & LOUNGE',
    x: -34,
    z: 102,
    w: 26,
    d: 26,
    h: 42,
    archetype: 'brick_bistro',
    enterable: true,
    doorFace: '+x',
  });

  // Hero North Midtown Skyline Landmarks (Enterable Glass Atriums + Octagonal Citadel Spire)
  addLandmarkBuilding({
    id: 'apex_citadel',
    name: 'CELESTIAL CITADEL SPIRE',
    x: 0,
    z: -172,
    w: 36,
    d: 36,
    h: 152,
    archetype: 'apex_citadel',
    enterable: false,
  });
  addLandmarkBuilding({
    id: 'obsidian_atrium',
    name: 'APEX GLASS ATRIUM',
    x: -54,
    z: -46,
    w: 30,
    d: 28,
    h: 92,
    archetype: 'glass_atrium',
    enterable: true,
    doorFace: '+z',
  });
  addLandmarkBuilding({
    id: 'amethyst_exchange',
    name: 'AMETHYST TOWER LOBBY',
    x: 54,
    z: -46,
    w: 30,
    d: 28,
    h: 98,
    archetype: 'artdeco_hotel',
    enterable: true,
    doorFace: '+z',
  });

  // Midtown varied city blocks (every block mixes Art-Deco, Brick, Octagonal Glass & Limestone!)
  const midtownArchetypes: LandmarkArchetype[] = [
    'octagonal_spire',
    'artdeco_hotel',
    'brick_bistro',
    'stepped_condo',
    'glass_atrium',
  ];
  const midtownBlocks = [-182, -60, 60, 182];
  let bIdx = 0;
  for (const bx of midtownBlocks) {
    for (const bz of midtownBlocks) {
      if (Math.abs(bx) < 35 && Math.abs(bz) < 120) continue;
      if (Math.abs(bx) === 60 && bz === -60) continue;
      if (Math.abs(bx) === 182 && bz === -182) continue; // Keep North Waterfront Park hills open & green!

      const subOffsets = [
        [-15, -14],
        [15, 14],
      ];
      for (const [ox, oz] of subOffsets) {
        const px = bx + ox;
        const pz = bz + oz;
        if (Math.abs(px) < 22 || Math.abs(pz) < 22) continue;
        if (Math.abs(px - 120) < 22 || Math.abs(px + 120) < 22) continue;
        if (Math.abs(pz - 120) < 22 || Math.abs(pz + 120) < 22) continue;

        const w = 20 + rng() * 10;
        const d = 20 + rng() * 10;
        const distCenter = Math.hypot(px, pz);
        const arch = midtownArchetypes[bIdx % midtownArchetypes.length];
        const h =
          arch === 'brick_bistro'
            ? 28 + rng() * 24
            : Math.max(36, 114 - distCenter * 0.25 + rng() * 38);
        addLandmarkBuilding({
          id: `mid_${bIdx}`,
          name: `MIDTOWN TOWER ${bIdx + 1}`,
          x: px,
          z: pz,
          w,
          d,
          h,
          archetype: arch,
        });
        bIdx++;
      }
    }
  }

  // =========================================================================
  // 5. VICE NEON STRIP & PALM BEACH (EAST ISLAND)
  // =========================================================================
  const viceCoords: Array<[number, number, number, number, number, boolean, string]> = [
    [455, -145, 28, 22, 46, false, 'CORAL PALMS CONDOS'],
    [455, -75, 28, 24, 58, true, 'OCEANVIEW VICE RESORT'],
    [455, 75, 28, 24, 50, false, 'MALIBU NEON CLUB'],
    [455, 145, 26, 22, 42, false, 'SUNSET SUITES'],
    [515, -145, 24, 22, 38, false, 'FLAMINGO PLAZA'],
    [515, -75, 26, 24, 66, false, 'STARFISH HOTEL'],
    [515, 75, 26, 24, 60, true, 'VICE ARCADE CASINO'],
    [515, 145, 24, 22, 36, false, 'BOARDWALK INN'],
    [592, -110, 22, 24, 34, false, 'BEACHFRONT PAVILION'],
    [592, 110, 22, 24, 34, false, 'SURF SIDE LOUNGE'],
  ];
  viceCoords.forEach(([vx, vz, vw, vd, vh, isEnt, vName], idx) => {
    addLandmarkBuilding({
      id: `vice_${idx}`,
      name: vName,
      x: vx,
      z: vz,
      w: vw,
      d: vd,
      h: vh,
      archetype: idx % 3 === 2 ? 'neon_arcade' : 'artdeco_hotel',
      enterable: isEnt,
      doorFace: '+x',
      district: 'VICE STRIP',
    });
  });

  // Curved Graceful Vice City Palm Trees (Trunk + 5 arching palm fronds per tree!)
  const palmPositions: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 24) {
    if (Math.abs(z) < 22) continue;
    palmPositions.push([576, z], [610, z]);
  }
  const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6f533b, roughness: 0.9 });
  const palmFrondMat = new THREE.MeshStandardMaterial({ color: 0x2d8a4b, roughness: 0.68, side: THREE.DoubleSide });
  const palmTrunkGeo = new THREE.CylinderGeometry(0.2, 0.42, 9.8, 7);
  const palmFrondGeo = new THREE.ConeGeometry(0.95, 4.4, 4);
  palmFrondGeo.scale(1, 1, 0.22);

  const trunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmPositions.length);
  const frondInst = new THREE.InstancedMesh(palmFrondGeo, palmFrondMat, palmPositions.length * 5);
  palmPositions.forEach(([px, pz], i) => {
    const scale = 0.85 + (i % 4) * 0.12;
    const lean = (i % 2 === 0 ? 1 : -1) * 0.11;
    dummy.position.set(px, 4.8 * scale, pz);
    dummy.rotation.set(0.06, i * 1.1, lean);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    const topX = px - Math.sin(lean) * 4.8 * scale;
    const topY = 9.5 * scale;
    for (let f = 0; f < 5; f++) {
      const ang = (f / 5) * Math.PI * 2 + i * 0.5;
      dummy.position.set(topX + Math.cos(ang) * 1.5 * scale, topY, pz + Math.sin(ang) * 1.5 * scale);
      dummy.rotation.set(Math.sin(ang) * 1.15, -ang, -Math.cos(ang) * 1.15);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      frondInst.setMatrixAt(i * 5 + f, dummy.matrix);
    }
  });
  root.add(trunkInst, frondInst);

  // =========================================================================
  // 6. OAKWOOD HILLS SUBURBS (WEST ISLAND - Seated flush on rolling hills!)
  // =========================================================================
  const houseCoords: Array<[number, number]> = [
    [-465, -145], [-465, -75], [-465, 75], [-465, 145],
    [-520, -145], [-520, -75], [-520, 75], [-520, 145],
    [-605, -120], [-605, -45], [-605, 45], [-605, 120],
  ];
  const houseColors = [0xe8dfd5, 0xcad9e0, 0xe5d3be, 0xd4dec8];
  houseCoords.forEach(([hx, hz], idx) => {
    const baseY = getTerrainHeight(hx, hz);
    const hGroup = new THREE.Group();
    hGroup.position.set(hx, baseY, hz);

    const w = 14;
    const d = 12;
    const wallH = 6.8;
    const hMat = suburbWallMat.clone();
    hMat.color.setHex(houseColors[idx % houseColors.length]);

    // Deep stone foundation plinth so hillside houses never float on slopes
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 5.5, d + 0.6), seawallMat);
    plinth.position.y = -2.4;
    hGroup.add(plinth);

    const body = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), hMat);
    body.position.y = wallH * 0.5;
    body.castShadow = !isSoftwareGl;
    body.receiveShadow = true;
    hGroup.add(body);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(10.8, 4.4, 4), suburbRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = wallH + 2.2;
    hGroup.add(roof);

    const porch = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.35, 2.8), steelMat);
    porch.position.set(0, 3.2, d * 0.5 + 1.2);
    hGroup.add(porch);

    const door = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 2.8, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x5c2e28, roughness: 0.7 }),
    );
    door.position.set(0, 1.4, d * 0.5 + 0.05);
    hGroup.add(door);

    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffe2a8,
      emissive: 0xffc66e,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    emissiveMaterials.push(winMat);
    for (const sx of [-4, 4]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.7, 0.2), winMat);
      win.position.set(sx, 4.4, d * 0.5 + 0.05);
      hGroup.add(win);
    }

    const rubbleGroup = makeRubblePile(hx, hz, w, d);
    rubbleGroup.position.y = baseY;
    root.add(hGroup);
    const id = `house_${idx}`;
    grid.insert({
      id: `${id}_box`,
      minX: hx - w * 0.5,
      maxX: hx + w * 0.5,
      minY: baseY,
      maxY: baseY + wallH + 3,
      minZ: hz - d * 0.5,
      maxZ: hz + d * 0.5,
      tag: 'building',
      buildingId: id,
      destructible: true,
    });
    buildings.push({
      id,
      name: `OAKWOOD ESTATE ${idx + 1}`,
      group: hGroup,
      rubbleGroup,
      x: hx,
      z: hz,
      w,
      d,
      h: wallH + 4,
      hp: 130,
      maxHp: 130,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'OAKWOOD SUBURBS',
      enterable: false,
    });
    buildingFootprints.push({ x: hx, z: hz, w, d, district: 'oakwood' });
  });

  // =========================================================================
  // 7. HARBOR INDUSTRIAL DOCKS (SOUTH ISLAND - Enterable Reactor Depot & Cranes)
  // =========================================================================
  addLandmarkBuilding({
    id: 'harbor_terminal',
    name: 'HARBOR COMMAND TERMINAL',
    x: 0,
    z: 576,
    w: 42,
    d: 26,
    h: 52,
    archetype: 'harbor_depot',
    enterable: true,
    doorFace: '+z',
    district: 'HARBOR DOCKS',
  });
  addLandmarkBuilding({
    id: 'harbor_west_warehouse',
    name: 'HARBOR REACTOR DEPOT',
    x: -135,
    z: 490,
    w: 36,
    d: 28,
    h: 28,
    archetype: 'harbor_depot',
    enterable: true,
    doorFace: '+x',
    district: 'HARBOR DOCKS',
  });
  addLandmarkBuilding({
    id: 'harbor_east_warehouse',
    name: 'EAST CARGO HANGAR',
    x: 135,
    z: 490,
    w: 36,
    d: 28,
    h: 28,
    archetype: 'harbor_depot',
    enterable: false,
    district: 'HARBOR DOCKS',
  });

  const containerColors = [0xb93832, 0x24628f, 0xd48d28, 0x2d7a56];
  const containerGeo = new THREE.BoxGeometry(11, 4.2, 4.5);
  const containerCoords: Array<[number, number, number]> = [
    [-75, 480, 0], [-75, 492, 0], [-75, 486, 4.2],
    [75, 480, 0], [75, 492, 0], [75, 486, 4.2],
    [-110, 390, 0], [110, 390, 0],
  ];
  containerCoords.forEach(([cx, cz, cy], i) => {
    const mat = new THREE.MeshStandardMaterial({
      color: containerColors[i % containerColors.length],
      roughness: 0.65,
      metalness: 0.35,
    });
    const m = new THREE.Mesh(containerGeo, mat);
    m.position.set(cx, cy + 2.1, cz);
    m.castShadow = !isSoftwareGl;
    m.receiveShadow = true;
    root.add(m);
    grid.insert({
      id: `container_${i}`,
      minX: cx - 5.5,
      maxX: cx + 5.5,
      minY: cy,
      maxY: cy + 4.2,
      minZ: cz - 2.25,
      maxZ: cz + 2.25,
      tag: 'prop',
    });
  });

  const craneMat = new THREE.MeshStandardMaterial({ color: 0xe39e25, roughness: 0.45, metalness: 0.55 });
  for (const cx of [-165, 165]) {
    const crane = new THREE.Group();
    crane.position.set(cx, 0, 565);
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 38, 2.2), craneMat);
    leg1.position.set(-6, 19, 0);
    const leg2 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 38, 2.2), craneMat);
    leg2.position.set(6, 19, 0);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(36, 2.4, 3.2), craneMat);
    boom.position.set(0, 38, 0);
    crane.add(leg1, leg2, boom);
    root.add(crane);
  }

  // =========================================================================
  // 8. SKYLINE WIND TUNNELS — Sleek Glowing Ring Portals (ZERO giant grey fog tubes!)
  // =========================================================================
  const tunnelSpecs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(0, 42, 125), new THREE.Vector3(0, 56, -135)],
    [new THREE.Vector3(160, 34, 0), new THREE.Vector3(410, 36, 0)],
    [new THREE.Vector3(-160, 34, 0), new THREE.Vector3(-410, 36, 0)],
    [new THREE.Vector3(0, 38, 175), new THREE.Vector3(0, 40, 415)],
    [new THREE.Vector3(-120, 48, 140), new THREE.Vector3(-120, 56, -140)],
    [new THREE.Vector3(120, 48, -140), new THREE.Vector3(120, 56, 140)],
  ];
  const tunnelRingMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const ringGeo = new THREE.TorusGeometry(4.8, 0.14, 6, 20);

  for (const [start, end] of tunnelSpecs) {
    const dir = new THREE.Vector3().subVectors(end, start);
    const length = dir.length();
    dir.normalize();
    const tGroup = new THREE.Group();
    const ringCount = Math.max(4, Math.floor(length / 44));
    for (let r = 0; r <= ringCount; r++) {
      const rm = new THREE.Mesh(ringGeo, tunnelRingMat);
      rm.position.copy(start).addScaledVector(dir, (r / ringCount) * length);
      rm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      tGroup.add(rm);
    }
    root.add(tGroup);
    windTunnels.push({ start, end, dir, length, radius: 6.2, mesh: tGroup });
  }

  // =========================================================================
  // 9. LUSH MULTI-CLUSTER ORGANIC TREES (NO LOLLIPOP BALLS!), CURBS & BILLBOARDS
  // =========================================================================
  const curbGeo = new THREE.BoxGeometry(0.68, 0.24, 486);
  for (const cx of [-11.3, 11.3]) {
    const curb = new THREE.Mesh(curbGeo, seawallMat);
    curb.position.set(cx, 0.12, 0);
    root.add(curb);
  }

  const treeCoords: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 28) {
    if (Math.abs(z) < 22 || Math.abs(z - 120) < 22 || Math.abs(z + 120) < 22) continue;
    // Keep doorways of Celestial Grand Hotel & Starlight Arcade crystal-clear!
    if (Math.abs(z - 58) < 12 || Math.abs(z - 102) < 12) continue;
    treeCoords.push([-16.2, z], [16.2, z]);
  }
  // Add lush park trees across North Midtown Hills & Oakwood Hills!
  const parkTrees: Array<[number, number]> = [
    [-165, -178], [-192, -196], [-152, -206], [165, -178], [192, -196], [152, -206],
    [-448, -110], [-492, -110], [-448, 110], [-492, 110], [-585, -80], [-585, 80],
    [-64, 174], [64, 174], [-86, 188], [86, 188],
  ];
  for (const pt of parkTrees) treeCoords.push(pt);

  const planterGeo = new THREE.BoxGeometry(2.35, 0.48, 2.35);
  const tTrunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.7, 7);
  const tLobeGeo = new THREE.DodecahedronGeometry(1.48, 1);
  const tCrownMat = new THREE.MeshStandardMaterial({ color: 0x357a49, roughness: 0.84, flatShading: true });

  const planterInst = new THREE.InstancedMesh(planterGeo, seawallMat, treeCoords.length);
  const tTrunkInst = new THREE.InstancedMesh(tTrunkGeo, palmTrunkMat, treeCoords.length);
  const tCrownInst = new THREE.InstancedMesh(tLobeGeo, tCrownMat, treeCoords.length * 4);
  const tintColor = new THREE.Color();

  const lobeOffsets: Array<[number, number, number, number]> = [
    [0, 5.1, 0, 1.08],
    [1.15, 4.35, 0.45, 0.86],
    [-1.08, 4.45, -0.4, 0.88],
    [0.15, 4.25, -1.05, 0.82],
  ];

  treeCoords.forEach(([tx, tz], i) => {
    const ty = getTerrainHeight(tx, tz);
    const sc = 0.86 + (i % 4) * 0.11;
    const isSidewalk = Math.abs(tx) < 22 && ty < 0.1;

    dummy.position.set(tx, ty + (isSidewalk ? 0.24 : -5), tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(isSidewalk ? 1 : 0.001);
    dummy.updateMatrix();
    planterInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, ty + 1.85 * sc, tz);
    dummy.rotation.set(0, i * 0.7, (i % 2 === 0 ? 1 : -1) * 0.04);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    tTrunkInst.setMatrixAt(i, dummy.matrix);

    const rotY = i * 1.37;
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    for (let l = 0; l < 4; l++) {
      const [ox, oy, oz, lsc] = lobeOffsets[l];
      const rx = (ox * cosY - oz * sinY) * sc;
      const rz = (ox * sinY + oz * cosY) * sc;
      dummy.position.set(tx + rx, ty + oy * sc, tz + rz);
      dummy.rotation.set(l * 0.6, rotY + l, l * 0.4);
      dummy.scale.set(sc * lsc * 1.12, sc * lsc * 0.82, sc * lsc * 1.05);
      dummy.updateMatrix();
      tCrownInst.setMatrixAt(i * 4 + l, dummy.matrix);
      // Darker lower lobes, sunlit brighter top crown -> instant organic tree depth & AO!
      tintColor.setHSL(0.34 + ((i + l) % 3) * 0.025, 0.45, l === 0 ? 0.34 : 0.24 + (l % 2) * 0.04);
      tCrownInst.setColorAt(i * 4 + l, tintColor);
    }
  });
  if (tCrownInst.instanceColor) tCrownInst.instanceColor.needsUpdate = true;
  root.add(planterInst, tTrunkInst, tCrownInst);

  // Glowing Neon Billboards mounted onto Grand Avenue landmarks
  const billboardSpecs: Array<[number, number, number, number, THREE.Material]> = [
    [-19.5, 22, 58, Math.PI / 2, neonCyanMat],
    [19.5, 25, 58, -Math.PI / 2, neonPinkMat],
    [-38.8, 24, -46, Math.PI / 2, neonVioletMat],
    [38.8, 28, -46, -Math.PI / 2, neonCrimsonMat],
  ];
  for (const [bx, by, bz, ry, mat] of billboardSpecs) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(14, 5.0, 0.4), steelMat);
    frame.position.set(bx, by, bz);
    frame.rotation.y = ry;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(13, 4.1), mat);
    screen.position.set(0, 0, 0.24);
    frame.add(screen);
    root.add(frame);
  }

  // Street Lamps
  const lampCoords: Array<[number, number]> = [];
  for (let z = -210; z <= 210; z += 42) {
    if (Math.abs(z) < 20 || Math.abs(z - 120) < 20 || Math.abs(z + 120) < 20) continue;
    lampCoords.push([-12.4, z], [12.4, z]);
  }
  for (let x = -210; x <= 210; x += 42) {
    if (Math.abs(x) < 20 || Math.abs(x - 120) < 20 || Math.abs(x + 120) < 20) continue;
    lampCoords.push([x, -12.4], [x, 12.4]);
  }
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.6, 6);
  const bulbGeo = new THREE.SphereGeometry(0.36, 8, 8);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffdf9e });
  const poleInst = new THREE.InstancedMesh(poleGeo, steelMat, lampCoords.length);
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, lampCoords.length);
  lampCoords.forEach(([lx, lz], i) => {
    dummy.position.set(lx, 3.8, lz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lx, 7.75, lz);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(poleInst, bulbInst);

  // =========================================================================
  // 10. URBAN STREET PROPS (Crosswalks, Traffic Signals, Benches, Destructible
  //     Hydrants & Food Carts, Bus Shelters, Rooftop Water Towers & Birds)
  // =========================================================================
  const stripeCoords: Array<[number, number, boolean]> = [];
  const crosswalkHubs: Array<[number, number]> = [
    [0, 0], [0, 120], [0, -120], [-120, 0], [120, 0],
  ];
  for (const [ix, iz] of crosswalkHubs) {
    for (let s = -8; s <= 8; s += 2.6) {
      stripeCoords.push([ix + s, iz + 13.5, false], [ix + s, iz - 13.5, false]);
      stripeCoords.push([ix + 13.5, iz + s, true], [ix - 13.5, iz + s, true]);
    }
  }
  for (let s = -8.5; s <= 8.5; s += 2.4) {
    stripeCoords.push([s, 72, false]);
  }
  const stripeGeo = new THREE.PlaneGeometry(1.15, 3.6);
  stripeGeo.rotateX(-Math.PI / 2);
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe8edf5 });
  const stripeInst = new THREE.InstancedMesh(stripeGeo, stripeMat, stripeCoords.length);
  stripeCoords.forEach(([sx, sz, rot], i) => {
    dummy.position.set(sx, 0.045, sz);
    dummy.rotation.set(0, rot ? Math.PI / 2 : 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    stripeInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(stripeInst);

  // 4-Way Cantilever Traffic Signal Poles
  const signalGreenMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
  const signalRedMat = new THREE.MeshBasicMaterial({ color: 0xfb7185 });
  for (const [ix, iz] of crosswalkHubs) {
    for (const [ox, oz, ry] of [[-12.2, 12.2, 0], [12.2, -12.2, Math.PI]]) {
      const sig = new THREE.Group();
      sig.position.set(ix + ox, 0, iz + oz);
      sig.rotation.y = ry;
      const vPole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 6.8, 6), steelMat);
      vPole.position.y = 3.4;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.16, 0.16), steelMat);
      arm.position.set(2.7, 6.4, 0);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.35, 0.42), steelMat);
      box.position.set(4.5, 6.0, 0);
      const lampG = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), signalGreenMat);
      lampG.position.set(4.5, 5.65, 0.22);
      const lampR = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), signalRedMat);
      lampR.position.set(4.5, 6.3, -0.22);
      sig.add(vPole, arm, box, lampG, lampR);
      root.add(sig);
    }
  }

  // Sidewalk Benches & Destructible Fire Hydrants
  const benchCoords: Array<[number, number, number]> = [];
  const hydrantCoords: Array<[number, number]> = [];
  for (let z = -180; z <= 180; z += 24) {
    if (Math.abs(z) < 18 || Math.abs(z - 120) < 18 || Math.abs(z + 120) < 18) continue;
    if (Math.abs(z - 58) < 9 || Math.abs(z - 102) < 9) continue;
    benchCoords.push([-14.2, z + 6, Math.PI / 2], [14.2, z + 6, -Math.PI / 2]);
    hydrantCoords.push([-11.9, z - 4], [11.9, z - 4]);
  }
  const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x7a4f34, roughness: 0.78 });
  const benchSeatGeo = new THREE.BoxGeometry(2.2, 0.16, 0.65);
  const benchBackGeo = new THREE.BoxGeometry(2.2, 0.52, 0.12);
  const benchSeatInst = new THREE.InstancedMesh(benchSeatGeo, benchWoodMat, benchCoords.length);
  const benchBackInst = new THREE.InstancedMesh(benchBackGeo, benchWoodMat, benchCoords.length);
  benchCoords.forEach(([bx, bz, ry], i) => {
    dummy.position.set(bx, 0.52, bz);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    benchSeatInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(bx + Math.sin(ry) * -0.28, 0.86, bz + Math.cos(ry) * -0.28);
    dummy.updateMatrix();
    benchBackInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(benchSeatInst, benchBackInst);

  const hydrantGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.88, 8);
  const hydrantMat = new THREE.MeshStandardMaterial({ color: 0xd9383a, roughness: 0.42, metalness: 0.35 });
  hydrantCoords.forEach(([hx, hz], i) => {
    const hMesh = new THREE.Mesh(hydrantGeo, hydrantMat);
    hMesh.position.set(hx, 0.44, hz);
    root.add(hMesh);
    if (Math.abs(hz) < 130) {
      destructibles.push({
        id: `hydrant_${i}`,
        mesh: hMesh,
        x: hx,
        y: 0.44,
        z: hz,
        hp: 25,
        destroyed: false,
        kind: 'hydrant',
      });
    }
  });

  // Illuminated Bus Shelters & Destructible Street Food Carts
  const shelterGlassMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    roughness: 0.15,
    metalness: 0.5,
    transparent: true,
    opacity: 0.48,
  });
  const busStopSpots: Array<[number, number, number]> = [
    [-14.8, 36, Math.PI / 2],
    [14.8, 86, -Math.PI / 2],
    [-14.8, -52, Math.PI / 2],
    [14.8, -88, -Math.PI / 2],
  ];
  for (const [bx, bz, ry] of busStopSpots) {
    const sh = new THREE.Group();
    sh.position.set(bx, 0, bz);
    sh.rotation.y = ry;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 1.85), steelMat);
    roof.position.set(0, 2.75, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.6, 0.1), shelterGlassMat);
    back.position.set(0, 1.35, -0.82);
    const adPanel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 1.4), neonCyanMat);
    adPanel.position.set(2.05, 1.4, 0);
    sh.add(roof, back, adPanel);
    root.add(sh);
  }

  const cartColors = [0xf59e0b, 0xec4899, 0x10b981, 0x3b82f6];
  const cartSpots: Array<[number, number]> = [
    [-17.2, 74], [17.2, 74], [-17.2, 26], [17.2, -28], [17.2, 112], [-17.2, -74],
  ];
  cartSpots.forEach(([cx, cz], idx) => {
    const cart = new THREE.Group();
    cart.position.set(cx, 0, cz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.15, 1.25), steelMat);
    body.position.y = 0.72;
    const canopyMat = new THREE.MeshStandardMaterial({ color: cartColors[idx % cartColors.length], roughness: 0.55 });
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.65, 4), canopyMat);
    canopy.rotation.y = Math.PI / 4;
    canopy.position.y = 2.45;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), steelMat);
    pole.position.y = 1.65;
    cart.add(body, pole, canopy);
    root.add(cart);
    destructibles.push({
      id: `cart_${idx}`,
      mesh: cart,
      x: cx,
      y: 1.1,
      z: cz,
      hp: 35,
      destroyed: false,
      kind: 'cart',
    });
  });

  // Rooftop Wooden Water Towers & HVAC units
  const waterTowerWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.85 });
  const hvacMat = new THREE.MeshStandardMaterial({ color: 0x566070, roughness: 0.55, metalness: 0.45 });
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.district !== 'MIDTOWN' || b.h < 35) continue;
    const hvac = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.8, 3.2), hvacMat);
    hvac.position.set(b.w * 0.16, b.h + 0.9, -b.d * 0.16);
    b.group.add(hvac);
    if (i % 3 === 0) {
      const wt = new THREE.Group();
      wt.position.set(-b.w * 0.18, b.h, b.d * 0.16);
      const legs = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 2.2, 6), steelMat);
      legs.position.y = 1.1;
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 3.1, 10), waterTowerWoodMat);
      tank.position.y = 3.6;
      const roofCone = new THREE.Mesh(new THREE.ConeGeometry(1.65, 1.2, 10), steelMat);
      roofCone.position.y = 5.75;
      wt.add(legs, tank, roofCone);
      b.group.add(wt);
    }
  }

  // Soaring Skyline Birds
  const birdCount = 24;
  const birdGeo = new THREE.ConeGeometry(0.24, 0.72, 4);
  birdGeo.rotateX(Math.PI / 2);
  const birdMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
  const birdInst = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
  birdInst.frustumCulled = false;
  const birdOrbits = Array.from({ length: birdCount }, (_, i) => ({
    cx: i < 16 ? ((i % 4) - 1.5) * 45 : 540,
    cz: i < 16 ? (Math.floor(i / 4) - 1.5) * 55 : (i - 20) * 35,
    y: 26 + (i % 5) * 11,
    r: 18 + (i % 4) * 12,
    speed: 0.35 + (i % 3) * 0.12,
    phase: i * 1.17,
  }));
  root.add(birdInst);

  // =========================================================================
  // INTERIOR DETECTION & CATASTROPHIC BUILDING COLLAPSE PHYSICS
  // =========================================================================
  const getInteriorAt = (px: number, py: number, pz: number): EnterableZone | null => {
    for (let i = 0; i < enterableZones.length; i++) {
      const z = enterableZones[i];
      if (
        px >= z.minX && px <= z.maxX &&
        py >= z.minY && py <= z.maxY &&
        pz >= z.minZ && pz <= z.maxZ
      ) {
        const b = buildings.find((item) => item.id === z.id);
        if (b && !b.collapsed) return z;
      }
    }
    return null;
  };

  const damageBuilding = (id: string, amount: number, impactX: number, impactZ: number): boolean => {
    const b = buildings.find((item) => item.id === id);
    if (!b || b.collapsed) return false;
    b.hp -= amount;
    // Heavy structural recoil shudder
    b.group.position.x = b.x + (Math.random() - 0.5) * 0.75;
    b.group.position.z = b.z + (Math.random() - 0.5) * 0.75;
    if (b.hp <= 0) {
      b.collapsed = true;
      b.rubbleGroup.visible = true;
      const dx = b.x - impactX;
      const dz = b.z - impactZ;
      const len = Math.hypot(dx, dz) || 1;
      b.fallAxisX = dz / len;
      b.fallAxisZ = -dx / len;
      grid.removeByBuildingId(b.id);
      return true;
    }
    return false;
  };

  const update = (
    dt: number,
    elapsed: number,
    onDebrisBurst: (x: number, y: number, z: number, count: number, color: number, explosive?: boolean) => void,
  ) => {
    tunnelRingMat.opacity = 0.24 + Math.sin(elapsed * 3.2) * 0.12;

    for (let i = 0; i < birdCount; i++) {
      const o = birdOrbits[i];
      const a = o.phase + elapsed * o.speed;
      const bx = o.cx + Math.cos(a) * o.r;
      const bz = o.cz + Math.sin(a) * o.r;
      const by = o.y + Math.sin(elapsed * 2.2 + i) * 1.4;
      dummy.position.set(bx, by, bz);
      dummy.rotation.set(0, -a, Math.sin(elapsed * 12 + i) * 0.35);
      dummy.scale.set(1.4, 0.35, 1.0);
      dummy.updateMatrix();
      birdInst.setMatrixAt(i, dummy.matrix);
    }
    birdInst.instanceMatrix.needsUpdate = true;

    for (const prop of destructibles) {
      if (!prop.destroyed && prop.kind === 'core') {
        prop.mesh.rotation.y = elapsed * 2.2;
        prop.mesh.position.y = 2.7 + Math.sin(elapsed * 3.4) * 0.25;
      }
    }

    // Multi-stage catastrophic toppling + pancake demolition with chain fireballs!
    for (const b of buildings) {
      if (!b.collapsed || b.collapseProgress >= 1) continue;
      const prev = b.collapseProgress;
      b.collapseProgress = Math.min(1, b.collapseProgress + dt * 0.42);
      const ease = b.collapseProgress * b.collapseProgress;
      const tilt = ease * (Math.PI * 0.46);
      b.group.rotation.set(b.fallAxisX * tilt, 0, b.fallAxisZ * tilt);
      b.group.position.x = b.x + (Math.random() - 0.5) * (1 - ease) * 1.4;
      b.group.position.z = b.z + (Math.random() - 0.5) * (1 - ease) * 1.4;
      b.group.position.y = -ease * (b.h * 0.68);
      b.rubbleGroup.scale.setScalar(0.35 + ease * 0.72);

      // Floor-by-floor explosive fireball chain reactions as the skyscraper collapses!
      if (Math.floor(prev * 7) !== Math.floor(b.collapseProgress * 7)) {
        const blastY = Math.max(2.5, b.h * (1 - ease) * 0.48);
        onDebrisBurst(
          b.x + (Math.random() - 0.5) * b.w * 0.5,
          blastY,
          b.z + (Math.random() - 0.5) * b.d * 0.5,
          18,
          0x64748b,
          true,
        );
      }
      if (b.collapseProgress >= 1) {
        b.group.visible = false;
      }
    }
  };

  return {
    root,
    buildings,
    enterableZones,
    windTunnels,
    launchPads,
    destructibles,
    wetMaterials,
    emissiveMaterials,
    buildingFootprints,
    getInteriorAt,
    damageBuilding,
    update,
    dispose: () => {
      scene.remove(root);
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    },
  };
}
