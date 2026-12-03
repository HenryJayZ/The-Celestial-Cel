import * as THREE from 'three';
import { SpatialHashGrid } from '../game/spatialGrid';
import { BRIDGES, BridgeSpec, createSeededRng, evalBridgeProfile, ISLAND_BOUNDS } from '../game/worldMath';
import { CityTextures } from './textures';

export interface DestructibleBuilding {
  id: string;
  group: THREE.Group;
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
}

export interface WindTunnel {
  start: THREE.Vector3;
  end: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  radius: number;
  mesh: THREE.Mesh;
}

export interface LaunchPad {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface DestructibleProp {
  id: string;
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  hp: number;
  destroyed: boolean;
  kind: 'core' | 'glass' | 'crate';
}

export interface CityWorld {
  root: THREE.Group;
  buildings: DestructibleBuilding[];
  windTunnels: WindTunnel[];
  launchPads: LaunchPad[];
  destructibles: DestructibleProp[];
  wetMaterials: THREE.MeshStandardMaterial[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }>;
  damageBuilding: (id: string, amount: number, impactX: number, impactZ: number) => boolean;
  update: (dt: number, elapsed: number, onDebrisBurst: (x: number, y: number, z: number, count: number, color: number) => void) => void;
  dispose: () => void;
}

/**
 * Builds a seamless extruded bridge deck + guardrails + piers + cables
 * that follows evalBridgeProfile(spec, c) with exact mathematical continuity.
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
    const yTop = prof.y + 0.04; // Avoid Z-fighting at ground seam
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

  // Structural girder underside & concrete side barriers along bridge profile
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

    // Underside box girder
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

    // Guardrails on both edges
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

    // Add thin collision strips for the bridge side walls so players don't fall off casually while running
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

  // Concrete piers extending down into the seabed (Y = -12)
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

  // Iconic suspension/arch towers & illuminated cables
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

  // Sweeping catenary suspension cables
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
      const peak = Math.max(
        Math.exp(-(d1 * d1) / 900),
        Math.exp(-(d2 * d2) / 900),
      );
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
  const rng = createSeededRng(202607);
  const root = new THREE.Group();
  scene.add(root);

  const buildings: DestructibleBuilding[] = [];
  const windTunnels: WindTunnel[] = [];
  const launchPads: LaunchPad[] = [];
  const destructibles: DestructibleProp[] = [];
  const wetMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];
  const buildingFootprints: Array<{ x: number; z: number; w: number; d: number; district: string }> = [];

  // Shared high-craft PBR materials
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.asphaltMap,
    roughnessMap: textures.asphaltRoughness,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughness: 0.72,
    metalness: 0.12,
  });
  wetMaterials.push(roadMat);

  const bridgeRoadMat = roadMat.clone();
  bridgeRoadMat.map = textures.asphaltMap;
  wetMaterials.push(bridgeRoadMat);

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.sidewalkMap,
    normalMap: textures.sidewalkNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.82,
    metalness: 0.05,
  });

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x3b633c,
    roughness: 0.92,
    metalness: 0.0,
  });

  const sandMat = new THREE.MeshStandardMaterial({
    color: 0xdec49b,
    roughness: 0.9,
    metalness: 0.0,
  });

  const seawallMat = new THREE.MeshStandardMaterial({
    color: 0x454954,
    roughness: 0.85,
    metalness: 0.08,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x2c3242,
    roughness: 0.38,
    metalness: 0.75,
  });

  const glassTowerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.glassTowerMap,
    normalMap: textures.glassTowerNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    emissive: 0xffffff,
    emissiveMap: textures.glassTowerEmissive,
    emissiveIntensity: 0.85,
    roughness: 0.24,
    metalness: 0.65,
  });
  emissiveMaterials.push(glassTowerMat);

  const limestoneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.limestoneMap,
    normalMap: textures.limestoneNormal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    emissive: 0xffffff,
    emissiveMap: textures.limestoneEmissive,
    emissiveIntensity: 0.85,
    roughness: 0.74,
    metalness: 0.1,
  });
  emissiveMaterials.push(limestoneMat);

  const viceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.viceArtDecoMap,
    emissive: 0xffffff,
    emissiveMap: textures.viceArtDecoEmissive,
    emissiveIntensity: 1.05,
    roughness: 0.52,
    metalness: 0.2,
  });
  emissiveMaterials.push(viceMat);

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
    emissiveIntensity: 2.1,
    roughness: 0.2,
    metalness: 0.1,
  });
  const neonCrimsonMat = new THREE.MeshStandardMaterial({
    color: 0xff3b5c,
    emissive: 0xff244c,
    emissiveIntensity: 2.4,
    roughness: 0.2,
    metalness: 0.1,
  });

  // =========================================================================
  // 1. FOUR COASTAL ISLAND LANDMASSES WITH SEAWALLS (grounded into ocean)
  // =========================================================================
  const addIslandSlab = (
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    topMat: THREE.Material,
  ) => {
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cz = (bounds.minZ + bounds.maxZ) * 0.5;
    const slabH = 12;

    const base = new THREE.Mesh(new THREE.BoxGeometry(w, slabH, d), seawallMat);
    base.position.set(cx, -slabH * 0.5 - 0.04, cz);
    base.receiveShadow = true;
    root.add(base);

    const top = new THREE.Mesh(new THREE.PlaneGeometry(w, d), topMat);
    top.rotation.x = -Math.PI / 2;
    top.position.set(cx, -0.02, cz);
    top.receiveShadow = true;
    root.add(top);
  };

  addIslandSlab(ISLAND_BOUNDS.midtown, sidewalkMat);
  addIslandSlab({ ...ISLAND_BOUNDS.vice, maxX: 620 }, sidewalkMat);
  addIslandSlab(ISLAND_BOUNDS.oakwood, grassMat);
  addIslandSlab(ISLAND_BOUNDS.harbor, harborConcreteMat);

  // Vice Beach sloped sandy shore east of x = 620
  const beachGeo = new THREE.PlaneGeometry(54, 450);
  beachGeo.rotateX(-Math.PI / 2);
  const beachMesh = new THREE.Mesh(beachGeo, sandMat);
  beachMesh.position.set(646, -1.6, 0);
  beachMesh.rotation.z = -Math.atan(3.2 / 50);
  beachMesh.receiveShadow = true;
  root.add(beachMesh);

  // =========================================================================
  // 2. ROAD NETWORK ACROSS ALL 4 DISTRICTS (offset Y = +0.02, zero Z-fight)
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
    m.position.set(cx, 0.02, cz);
    m.receiveShadow = true;
    root.add(m);
  };

  // Midtown avenues (N-S & E-W)
  for (const x of [-120, 0, 120]) addRoadStrip(x, 0, 22, 494, false);
  for (const z of [-120, 0, 120]) addRoadStrip(0, z, 22, 494, true);

  // Vice Strip roads (Ocean Drive + cross boulevards)
  addRoadStrip(485, 0, 22, 270, true);
  addRoadStrip(415, 0, 20, 440, false);
  addRoadStrip(555, 0, 22, 440, false);

  // Oakwood Suburbs roads
  addRoadStrip(-485, 0, 20, 270, true);
  addRoadStrip(-420, 0, 18, 430, false);
  addRoadStrip(-560, 0, 18, 430, false);

  // Harbor Docks roads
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
  // 4. MIDTOWN SKYSCRAPERS (Composite multi-tier towers + collapse physics)
  // =========================================================================
  const addSkyscraper = (
    id: string,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    style: 'glass' | 'limestone' | 'apex_spire' | 'vice' | 'harbor',
    enterable = false,
  ) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const primaryMat =
      style === 'glass' || style === 'apex_spire'
        ? glassTowerMat
        : style === 'vice'
          ? viceMat
          : style === 'harbor'
            ? harborConcreteMat
            : limestoneMat;

    const podiumH = Math.min(12, h * 0.22);

    if (enterable) {
      // Enterable ground lobby with solid jamb walls & wide open doorway on +Z
      const wallT = 1.4;
      const lobbyH = 8.5;
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(w, lobbyH, wallT), primaryMat);
      backWall.position.set(0, lobbyH * 0.5, -d * 0.5 + wallT * 0.5);
      group.add(backWall);

      const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, lobbyH, d), primaryMat);
      leftWall.position.set(-w * 0.5 + wallT * 0.5, lobbyH * 0.5, 0);
      group.add(leftWall);

      const rightWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, lobbyH, d), primaryMat);
      rightWall.position.set(w * 0.5 - wallT * 0.5, lobbyH * 0.5, 0);
      group.add(rightWall);

      // Front jambs flanking an 8m open entrance
      const jambW = Math.max(2.5, (w - 8) * 0.5);
      for (const side of [-1, 1]) {
        const jamb = new THREE.Mesh(new THREE.BoxGeometry(jambW, lobbyH, wallT), primaryMat);
        jamb.position.set(side * (w * 0.5 - jambW * 0.5), lobbyH * 0.5, d * 0.5 - wallT * 0.5);
        group.add(jamb);
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(w, 2.2, wallT), steelMat);
      lintel.position.set(0, lobbyH - 1.1, d * 0.5 - wallT * 0.5);
      group.add(lintel);

      // Polished lobby marble floor + glowing villain-targetable power core inside
      const marble = new THREE.Mesh(
        new THREE.PlaneGeometry(w - 2.6, d - 2.6),
        new THREE.MeshStandardMaterial({ color: 0xded9e8, roughness: 0.18, metalness: 0.15 }),
      );
      marble.rotation.x = -Math.PI / 2;
      marble.position.y = 0.06;
      group.add(marble);

      const coreMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.4, 1),
        neonCrimsonMat,
      );
      coreMesh.position.set(0, 2.4, 0);
      group.add(coreMesh);
      destructibles.push({
        id: `${id}_core`,
        mesh: coreMesh,
        x,
        y: 2.4,
        z,
        hp: 100,
        destroyed: false,
        kind: 'core',
      });

      // Upper shaft starting above lobby ceiling
      const upperH = h - lobbyH;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, upperH, d * 0.94), primaryMat);
      upper.position.set(0, lobbyH + upperH * 0.5, 0);
      upper.castShadow = !isSoftwareGl;
      upper.receiveShadow = true;
      group.add(upper);

      // Add separate wall colliders so Cel can walk/fly straight into the lobby!
      grid.insert({ id: `${id}_wB`, minX: x - w * 0.5, maxX: x + w * 0.5, minY: 0, maxY: lobbyH, minZ: z - d * 0.5, maxZ: z - d * 0.5 + wallT, tag: 'wall', buildingId: id });
      grid.insert({ id: `${id}_wL`, minX: x - w * 0.5, maxX: x - w * 0.5 + wallT, minY: 0, maxY: lobbyH, minZ: z - d * 0.5, maxZ: z + d * 0.5, tag: 'wall', buildingId: id });
      grid.insert({ id: `${id}_wR`, minX: x + w * 0.5 - wallT, maxX: x + w * 0.5, minY: 0, maxY: lobbyH, minZ: z - d * 0.5, maxZ: z + d * 0.5, tag: 'wall', buildingId: id });
      grid.insert({ id: `${id}_upper`, minX: x - w * 0.47, maxX: x + w * 0.47, minY: lobbyH, maxY: h, minZ: z - d * 0.47, maxZ: z + d * 0.47, tag: 'building', buildingId: id });
    } else {
      // Multi-tier sculpted skyscraper: podium w/ glowing storefront glazing + main shaft + setback crown + spire
      const podium = new THREE.Mesh(new THREE.BoxGeometry(w, podiumH, d), steelMat);
      podium.position.set(0, podiumH * 0.5, 0);
      podium.receiveShadow = true;
      group.add(podium);

      // Street-level illuminated storefront band & canopy cornice
      const storefront = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.16, Math.min(4.6, podiumH * 0.48), d + 0.16),
        primaryMat,
      );
      storefront.position.set(0, Math.min(3.2, podiumH * 0.36), 0);
      group.add(storefront);

      const canopyTrim = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.45, 0.45, d + 0.45),
        style === 'vice' ? neonCyanMat : style === 'apex_spire' ? neonCrimsonMat : neonVioletMat,
      );
      canopyTrim.position.set(0, podiumH - 0.35, 0);
      group.add(canopyTrim);

      const shaftH = h * 0.62;
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, shaftH, d * 0.92), primaryMat);
      shaft.position.set(0, podiumH + shaftH * 0.5, 0);
      shaft.castShadow = !isSoftwareGl;
      shaft.receiveShadow = true;
      group.add(shaft);

      const crownH = Math.max(6, h - podiumH - shaftH);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, crownH, d * 0.72), primaryMat);
      crown.position.set(0, podiumH + shaftH + crownH * 0.5, 0);
      crown.castShadow = !isSoftwareGl;
      group.add(crown);

      // Rooftop mechanical penthouse + glowing architectural trim band
      const roofTrim = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.75, 0.9, d * 0.75),
        style === 'vice' ? neonCyanMat : style === 'apex_spire' ? neonCrimsonMat : neonVioletMat,
      );
      roofTrim.position.set(0, h - 0.6, 0);
      group.add(roofTrim);

      if (h > 65 || style === 'apex_spire') {
        const spireH = style === 'apex_spire' ? 42 : 18;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(1.1, spireH, 8), steelMat);
        spire.position.set(0, h + spireH * 0.5, 0);
        group.add(spire);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 10), neonCrimsonMat);
        beacon.position.set(0, h + spireH, 0);
        group.add(beacon);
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

    // Rooftop Slingshot Launch Pad on tall towers
    if (h >= 55 && h <= 110 && buildings.length % 4 === 0) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 0.4, 16), neonCyanMat);
      pad.position.set(0, h + 0.25, 0);
      group.add(pad);
      launchPads.push({ x, y: h + 0.3, z, radius: 3.6 });
    }

    root.add(group);
    buildings.push({
      id,
      group,
      x,
      z,
      w,
      d,
      h,
      hp: Math.round(240 + h * 4),
      maxHp: Math.round(240 + h * 4),
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 1,
      fallAxisZ: 0,
      district: style === 'vice' ? 'VICE STRIP' : style === 'harbor' ? 'HARBOR DOCKS' : 'MIDTOWN',
    });
    buildingFootprints.push({ x, z, w, d, district: style });
  };

  // Hero Landmark: Apex Villain Citadel Spire straight ahead of spawn (visible immediately!)
  addSkyscraper('apex_citadel', 0, -172, 34, 34, 146, 'apex_spire', false);
  // Enterable Obsidian Plaza & Amethyst Tech Hub flanking Grand Avenue
  addSkyscraper('obsidian_plaza', -54, -46, 30, 28, 86, 'glass', true);
  addSkyscraper('amethyst_hub', 54, -46, 30, 28, 94, 'glass', true);

  // Midtown city blocks (respecting avenues at -120, 0, 120)
  const midtownBlocks = [-182, -60, 60, 182];
  let bIdx = 0;
  for (const bx of midtownBlocks) {
    for (const bz of midtownBlocks) {
      // Leave Grand Central Spawn Plaza (0, 84) and boss arena (0, -95) clear!
      if (Math.abs(bx) < 35 && Math.abs(bz) < 120) continue;
      if (Math.abs(bx) === 60 && bz === -60) continue; // Already placed enterable towers

      // Subdivide each block into 2 varied sculpted towers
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
        const h = Math.max(32, 110 - distCenter * 0.25 + rng() * 36);
        addSkyscraper(`mid_${bIdx++}`, px, pz, w, d, h, rng() > 0.38 ? 'glass' : 'limestone', false);
      }
    }
  }

  // =========================================================================
  // 5. VICE NEON STRIP & PALM BEACH (EAST ISLAND)
  // =========================================================================
  const viceCoords = [
    [455, -145, 28, 22, 46],
    [455, -75, 26, 22, 54],
    [455, 75, 28, 24, 48],
    [455, 145, 26, 22, 42],
    [515, -145, 24, 22, 38],
    [515, -75, 26, 24, 62],
    [515, 75, 26, 24, 58],
    [515, 145, 24, 22, 36],
    [592, -110, 22, 24, 34],
    [592, 110, 22, 24, 34],
  ];
  viceCoords.forEach(([vx, vz, vw, vd, vh], idx) => {
    addSkyscraper(`vice_${idx}`, vx, vz, vw, vd, vh, 'vice', false);
  });

  // Palm Trees along Vice Ocean Drive (instanced trunks + lush fronds)
  const palmPositions: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 26) {
    if (Math.abs(z) < 22) continue;
    palmPositions.push([576, z], [612, z]);
  }
  const palmTrunkGeo = new THREE.CylinderGeometry(0.24, 0.42, 9.5, 7);
  const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6f533b, roughness: 0.9 });
  const palmLeafGeo = new THREE.ConeGeometry(3.4, 2.2, 6);
  const palmLeafMat = new THREE.MeshStandardMaterial({ color: 0x2f8a48, roughness: 0.72 });

  const trunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmPositions.length);
  const leafInst = new THREE.InstancedMesh(palmLeafGeo, palmLeafMat, palmPositions.length);
  const dummy = new THREE.Object3D();
  palmPositions.forEach(([px, pz], i) => {
    const scale = 0.85 + (i % 4) * 0.12;
    dummy.position.set(px, 4.7 * scale, pz);
    dummy.rotation.set(0.06, i * 1.1, 0.08);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(px + 0.4 * scale, 9.4 * scale, pz);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(scale * 1.1, scale * 0.75, scale * 1.1);
    dummy.updateMatrix();
    leafInst.setMatrixAt(i, dummy.matrix);
  });
  root.add(trunkInst, leafInst);

  // =========================================================================
  // 6. OAKWOOD SUBURBS (WEST ISLAND - Pitched-roof 2-story homes + trees)
  // =========================================================================
  const houseCoords: Array<[number, number]> = [
    [-465, -145], [-465, -75], [-465, 75], [-465, 145],
    [-520, -145], [-520, -75], [-520, 75], [-520, 145],
    [-605, -120], [-605, -45], [-605, 45], [-605, 120],
  ];
  const houseColors = [0xe8dfd5, 0xcad9e0, 0xe5d3be, 0xd4dec8];
  houseCoords.forEach(([hx, hz], idx) => {
    const hGroup = new THREE.Group();
    hGroup.position.set(hx, 0, hz);

    const w = 14;
    const d = 12;
    const wallH = 6.8;
    const hMat = suburbWallMat.clone();
    hMat.color.setHex(houseColors[idx % houseColors.length]);

    const body = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), hMat);
    body.position.y = wallH * 0.5;
    body.castShadow = !isSoftwareGl;
    body.receiveShadow = true;
    hGroup.add(body);

    // Pitched gable roof using 4-sided pyramid/cone rotated 45 deg
    const roof = new THREE.Mesh(new THREE.ConeGeometry(10.8, 4.4, 4), suburbRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = wallH + 2.2;
    hGroup.add(roof);

    // Front porch overhang + warm lit windows + doorway frame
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

    root.add(hGroup);
    const id = `house_${idx}`;
    grid.insert({
      id: `${id}_box`,
      minX: hx - w * 0.5,
      maxX: hx + w * 0.5,
      minY: 0,
      maxY: wallH + 3,
      minZ: hz - d * 0.5,
      maxZ: hz + d * 0.5,
      tag: 'building',
      buildingId: id,
      destructible: true,
    });
    buildings.push({
      id,
      group: hGroup,
      x: hx,
      z: hz,
      w,
      d,
      h: wallH + 4,
      hp: 160,
      maxHp: 160,
      collapsed: false,
      collapseProgress: 0,
      fallAxisX: 0,
      fallAxisZ: 1,
      district: 'OAKWOOD SUBURBS',
    });
    buildingFootprints.push({ x: hx, z: hz, w, d, district: 'oakwood' });
  });

  // =========================================================================
  // 7. HARBOR INDUSTRIAL DOCKS (SOUTH ISLAND - Containers, Cranes & Reactor)
  // =========================================================================
  addSkyscraper('harbor_terminal', 0, 576, 42, 24, 52, 'harbor', false);
  addSkyscraper('harbor_west_warehouse', -135, 490, 36, 28, 28, 'harbor', false);
  addSkyscraper('harbor_east_warehouse', 135, 490, 36, 28, 28, 'harbor', false);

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

  // Harbor Gantry Cranes (iconic industrial silhouette)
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
  // 8. SKYLINE WIND TUNNELS (Glowing translucent flight & glide speed corridors)
  // =========================================================================
  const tunnelSpecs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(0, 38, 125), new THREE.Vector3(0, 52, -135)],          // Grand Midtown Spine
    [new THREE.Vector3(160, 32, 0), new THREE.Vector3(410, 34, 0)],           // Midtown -> Vice Strip
    [new THREE.Vector3(-160, 32, 0), new THREE.Vector3(-410, 34, 0)],         // Midtown -> Oakwood
    [new THREE.Vector3(0, 36, 175), new THREE.Vector3(0, 38, 415)],           // Midtown -> Harbor
    [new THREE.Vector3(-120, 48, 140), new THREE.Vector3(-120, 56, -140)],    // West Midtown Skyway
    [new THREE.Vector3(120, 48, -140), new THREE.Vector3(120, 56, 140)],      // East Midtown Skyway
  ];
  const tunnelMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  for (const [start, end] of tunnelSpecs) {
    const dir = new THREE.Vector3().subVectors(end, start);
    const length = dir.length();
    dir.normalize();
    const geo = new THREE.CylinderGeometry(5.5, 5.5, length, 14, 1, true);
    const mesh = new THREE.Mesh(geo, tunnelMat);
    mesh.position.copy(start).addScaledVector(dir, length * 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    root.add(mesh);
    windTunnels.push({ start, end, dir, length, radius: 6.2, mesh });
  }

  // =========================================================================
  // 9. STREET LAMPS, BOULEVARD TREES, CURBS & NEON BILLBOARDS (Dense GTA Street Life!)
  // =========================================================================
  // Add closer mid-rise towers framing Grand Avenue near spawn (Z = 56) so left & right feel like a true Manhattan canyon
  addSkyscraper('grand_west_1', -34, 58, 26, 26, 78, 'glass', false);
  addSkyscraper('grand_east_1', 34, 58, 26, 26, 84, 'limestone', false);
  addSkyscraper('grand_west_2', -34, 102, 24, 24, 64, 'limestone', false);
  addSkyscraper('grand_east_2', 34, 102, 24, 24, 70, 'glass', false);

  // Raised concrete road curbs along Grand Central Avenue
  const curbGeo = new THREE.BoxGeometry(0.65, 0.24, 490);
  for (const cx of [-11.3, 11.3]) {
    const curb = new THREE.Mesh(curbGeo, seawallMat);
    curb.position.set(cx, 0.12, 0);
    root.add(curb);
  }

  // Midtown Boulevard Trees in stone planters along Grand Avenue
  const treeCoords: Array<[number, number]> = [];
  for (let z = -195; z <= 195; z += 28) {
    if (Math.abs(z) < 22 || Math.abs(z - 120) < 22 || Math.abs(z + 120) < 22) continue;
    treeCoords.push([-16.5, z], [16.5, z]);
  }
  const planterGeo = new THREE.BoxGeometry(2.4, 0.55, 2.4);
  const tTrunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 3.8, 7);
  const tCrownGeo = new THREE.IcosahedronGeometry(2.35, 1);
  const tCrownMat = new THREE.MeshStandardMaterial({ color: 0x2c6e49, roughness: 0.82 });

  const planterInst = new THREE.InstancedMesh(planterGeo, seawallMat, treeCoords.length);
  const tTrunkInst = new THREE.InstancedMesh(tTrunkGeo, palmTrunkMat, treeCoords.length);
  const tCrownInst = new THREE.InstancedMesh(tCrownGeo, tCrownMat, treeCoords.length);
  const tintColor = new THREE.Color();
  treeCoords.forEach(([tx, tz], i) => {
    const sc = 0.85 + (i % 4) * 0.11;
    dummy.position.set(tx, 0.28, tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    planterInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 2.1 * sc, tz);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    tTrunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 4.7 * sc, tz);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(sc * 1.15, sc * 0.95, sc * 1.15);
    dummy.updateMatrix();
    tCrownInst.setMatrixAt(i, dummy.matrix);
    tintColor.setHSL(0.36 + (i % 3) * 0.03, 0.42, 0.28 + (i % 2) * 0.06);
    tCrownInst.setColorAt(i, tintColor);
  });
  if (tCrownInst.instanceColor) tCrownInst.instanceColor.needsUpdate = true;
  root.add(planterInst, tTrunkInst, tCrownInst);

  // Glowing Holographic Neon Billboards mounted onto Grand Avenue towers
  const billboardSpecs: Array<[number, number, number, number, THREE.Material]> = [
    [-20.8, 22, 58, Math.PI / 2, neonCrimsonMat],
    [20.8, 26, 58, -Math.PI / 2, neonCyanMat],
    [-38.8, 24, -46, Math.PI / 2, neonVioletMat],
    [38.8, 28, -46, -Math.PI / 2, neonCrimsonMat],
  ];
  for (const [bx, by, bz, ry, mat] of billboardSpecs) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(14, 5.2, 0.4), steelMat);
    frame.position.set(bx, by, bz);
    frame.rotation.y = ry;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(13, 4.3), mat);
    screen.position.set(0, 0, 0.24);
    frame.add(screen);
    root.add(frame);
  }

  // Street Lamps (composite poles + arm + glowing lanterns)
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
  // BUILDING DAMAGE & RIGID-BODY TOPPLING COLLAPSE
  // =========================================================================
  const damageBuilding = (id: string, amount: number, impactX: number, impactZ: number): boolean => {
    const b = buildings.find((item) => item.id === id);
    if (!b || b.collapsed) return false;
    b.hp -= amount;
    // Slight structural tremor on impact
    b.group.position.x = b.x + (Math.random() - 0.5) * 0.45;
    b.group.position.z = b.z + (Math.random() - 0.5) * 0.45;
    if (b.hp <= 0) {
      b.collapsed = true;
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
    onDebrisBurst: (x: number, y: number, z: number, count: number, color: number) => void,
  ) => {
    // Pulse wind tunnels gently
    tunnelMat.opacity = 0.12 + Math.sin(elapsed * 2.8) * 0.05;

    // Spin interior power cores
    for (const prop of destructibles) {
      if (!prop.destroyed && prop.kind === 'core') {
        prop.mesh.rotation.y = elapsed * 2.1;
        prop.mesh.position.y = 2.4 + Math.sin(elapsed * 3.2) * 0.25;
      }
    }

    // Animate toppling collapsed buildings
    for (const b of buildings) {
      if (!b.collapsed || b.collapseProgress >= 1) continue;
      const prev = b.collapseProgress;
      b.collapseProgress = Math.min(1, b.collapseProgress + dt * 0.38);
      const ease = b.collapseProgress * b.collapseProgress;
      const tilt = ease * (Math.PI * 0.48);
      b.group.rotation.set(b.fallAxisX * tilt, 0, b.fallAxisZ * tilt);
      b.group.position.y = -ease * (b.h * 0.65);

      if (Math.floor(prev * 6) !== Math.floor(b.collapseProgress * 6)) {
        onDebrisBurst(b.x, Math.max(2, b.h * (1 - ease) * 0.4), b.z, 12, 0x6b7280);
      }
      if (b.collapseProgress >= 1) {
        b.group.visible = false;
      }
    }
  };

  return {
    root,
    buildings,
    windTunnels,
    launchPads,
    destructibles,
    wetMaterials,
    emissiveMaterials,
    buildingFootprints,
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
