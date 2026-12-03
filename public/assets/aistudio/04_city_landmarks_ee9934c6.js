// O(1) SpatialHashGrid, 26 Enterable/Destructible Furnished Multi-Floor Buildings, Outer Skyline & Landmarks

class SpatialHashGrid {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.items = [];
    this._stamp = 0;
    this._queryBuf = [];
  }

  _key(cx, cz) {
    return (cx + 512) * 1024 + (cz + 512);
  }

  insert(box) {
    box.id = this.items.length;
    box._qStamp = 0;
    box.broken = !!box.broken;
    this.items.push(box);

    const minCx = Math.floor(box.minX / this.cellSize);
    const maxCx = Math.floor(box.maxX / this.cellSize);
    const minCz = Math.floor(box.minZ / this.cellSize);
    const maxCz = Math.floor(box.maxZ / this.cellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = this._key(cx, cz);
        let arr = this.cells.get(k);
        if (!arr) { arr = []; this.cells.set(k, arr); }
        arr.push(box);
      }
    }
    return box;
  }

  queryAABB(minX, maxX, minZ, maxZ) {
    this._stamp++;
    const out = this._queryBuf;
    out.length = 0;
    const minCx = Math.floor(minX / this.cellSize);
    const maxCx = Math.floor(maxX / this.cellSize);
    const minCz = Math.floor(minZ / this.cellSize);
    const maxCz = Math.floor(maxZ / this.cellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const arr = this.cells.get(this._key(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!b.broken && b._qStamp !== this._stamp) {
            b._qStamp = this._stamp;
            out.push(b);
          }
        }
      }
    }
    return out;
  }

  raycastSegment(p0, p1, pad = 0.35) {
    const minX = Math.min(p0.x, p1.x) - pad, maxX = Math.max(p0.x, p1.x) + pad;
    const minZ = Math.min(p0.z, p1.z) - pad, maxZ = Math.max(p0.z, p1.z) + pad;
    const candidates = this.queryAABB(minX, maxX, minZ, maxZ);
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    let bestT = 1.0;

    for (let i = 0; i < candidates.length; i++) {
      const b = candidates[i];
      if (b.isGlass || b.noCamBlock) continue; // Camera sees cleanly through glass!
      let tmin = 0.0, tmax = bestT;
      const checkAxis = (o, d, bmin, bmax) => {
        if (Math.abs(d) < 1e-6) return o >= bmin && o <= bmax;
        let t1 = (bmin - o) / d, t2 = (bmax - o) / d;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        return tmin <= tmax;
      };
      if (!checkAxis(p0.x, dx, b.minX - pad, b.maxX + pad)) continue;
      if (!checkAxis(p0.y, dy, b.minY - pad, b.maxY + pad)) continue;
      if (!checkAxis(p0.z, dz, b.minZ - pad, b.maxZ + pad)) continue;
      if (tmin > 0 && tmin < bestT) bestT = tmin;
    }
    return bestT;
  }

  // Exact Swept Minkowski Capsule/AABB Hit Test (guarantees ZERO wall tunneling at any speed!)
  raycastHeroSweep(p0, p1, rad = 0.6, height = 1.82, ignoreGlass = false) {
    const minX = Math.min(p0.x, p1.x) - rad, maxX = Math.max(p0.x, p1.x) + rad;
    const minZ = Math.min(p0.z, p1.z) - rad, maxZ = Math.max(p0.z, p1.z) + rad;
    const candidates = this.queryAABB(minX, maxX, minZ, maxZ);
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;

    let bestT = 1.0, bestNx = 0, bestNy = 0, bestNz = 0, bestBox = null;

    for (let i = 0; i < candidates.length; i++) {
      const b = candidates[i];
      if (b.broken || (ignoreGlass && b.isGlass)) continue;

      const x0 = b.minX - rad, x1 = b.maxX + rad;
      const y0 = b.minY - height, y1 = b.maxY;
      const z0 = b.minZ - rad, z1 = b.maxZ + rad;

      // Skip if already strictly inside (handled by overlap push-out)
      if (p0.x > x0 && p0.x < x1 && p0.y > y0 && p0.y < y1 && p0.z > z0 && p0.z < z1) continue;

      let tmin = 0.0, tmax = bestT;
      let hitNx = 0, hitNy = 0, hitNz = 0;

      const testAxis = (o, d, bmin, bmax, nx, ny, nz) => {
        if (Math.abs(d) < 1e-7) return o >= bmin && o <= bmax;
        let t1 = (bmin - o) / d, t2 = (bmax - o) / d;
        let sgn = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sgn = 1; }
        if (t1 > tmin) {
          tmin = t1;
          hitNx = nx * sgn; hitNy = ny * sgn; hitNz = nz * sgn;
        }
        tmax = Math.min(tmax, t2);
        return tmin <= tmax;
      };

      if (!testAxis(p0.x, dx, x0, x1, 1, 0, 0)) continue;
      if (!testAxis(p0.y, dy, y0, y1, 0, 1, 0)) continue;
      if (!testAxis(p0.z, dz, z0, z1, 0, 0, 1)) continue;

      if (tmin >= 0 && tmin < bestT) {
        bestT = tmin;
        bestNx = hitNx; bestNy = hitNy; bestNz = hitNz;
        bestBox = b;
      }
    }
    return bestBox ? { t: bestT, nx: bestNx, ny: bestNy, nz: bestNz, box: bestBox } : null;
  }
}

function safeMergeGeometries(geoms) {
  const normalized = [];
  for (const g of geoms) {
    if (!g) continue;
    const ng = g.index ? g.toNonIndexed() : g.clone();
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    for (const k of Object.keys(ng.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
    }
    normalized.push(ng);
  }
  const merged = BufferGeometryUtils.mergeGeometries(normalized, false);
  for (const ng of normalized) ng.dispose();
  return merged;
}

class ManhattanCityBuilder {
  constructor(scene, pbrFactory) {
    this.scene = scene;
    this.pbr = pbrFactory;
    this.grid = new SpatialHashGrid(64);
    this.buildings = [];        // Enterable furnished buildings metadata
    this.stairRamps = [];       // { minX, maxX, minZ, maxZ, y0, y1, axis: 'z'|'x' }
    this.destructibles = [];    // { kind: 'glass'|'wall'|'prop'|'core', pos, radius, box, mesh, index, broken }
    this.hydrants = [];
    this.pointAnchors = [];
    this.indoorSlots = [];      // { pos, floorY, kind, bIdx } for indoor NPCs!
    this.signalMaterials = null;
    this.onShatter = null;      // Hooked by livingWorld/combat to spawn debris & explosions!

    this._buildStreetsAndSidewalks();
    this._buildEnterableFurnishedManhattan();
    this._buildOuterSkylineAndBridge();
    this._buildStreetDetails();
  }

  _buildStreetsAndSidewalks() {
    const sidewalkMat = this.pbr.buildSidewalkMaterial();
    const asphaltMat = this.pbr.buildAsphaltMaterial();

    // Main Island Sidewalk Deck (covers full enterable Manhattan grid X=-320..320)
    const island = new THREE.Mesh(new THREE.BoxGeometry(740, 12, 780), sidewalkMat);
    island.position.set(0, -6, 35);
    island.receiveShadow = true;
    this.scene.add(island);

    // Harbor Seawall Granite Edge
    const seawallMat = new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.9 });
    const seawall = new THREE.Mesh(new THREE.BoxGeometry(746, 4, 786), seawallMat);
    seawall.position.set(0, -2.4, 35);
    this.scene.add(seawall);

    // South Waterfront Terminal Pier (for Mission 3 / Eclipse Vortex)
    const pier = new THREE.Mesh(new THREE.BoxGeometry(190, 14, 190), sidewalkMat);
    pier.position.set(0, -7, -640);
    pier.receiveShadow = true;
    this.scene.add(pier);

    // North-South Avenues
    const aveGeo = new THREE.PlaneGeometry(CITY_CFG.aveWidth, 720);
    aveGeo.rotateX(-Math.PI / 2);
    for (const ax of [-312, -208, -104, 0, 104, 208, 312]) {
      const road = new THREE.Mesh(aveGeo, asphaltMat);
      road.position.set(ax, 0.04, 35);
      road.receiveShadow = true;
      this.scene.add(road);
    }

    // East-West Cross Streets
    const crossMat = asphaltMat.clone();
    crossMat.map = asphaltMat.map.clone();
    crossMat.map.repeat.set(1, 14);
    crossMat.map.needsUpdate = true;
    const crossGeo = new THREE.PlaneGeometry(24, 680);
    crossGeo.rotateX(-Math.PI / 2);
    crossGeo.rotateY(Math.PI / 2);
    for (const cz of [350, 240, 120, 0, -120, -240]) {
      const r = new THREE.Mesh(crossGeo, crossMat);
      r.position.set(0, 0.045, cz);
      r.receiveShadow = true;
      this.scene.add(r);
    }

    // Crosswalks
    const cwGeo = new THREE.PlaneGeometry(2.0, 4.8).rotateX(-Math.PI / 2);
    const cwMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1 });
    const cwMats = [];
    for (const cz of [240, 120, 0, -120, -240]) {
      for (const ax of [-104, 0, 104]) {
        for (let s = -3; s <= 3; s++) {
          for (const dz of [-14, 14]) {
            Scratch.dummy.position.set(ax + s * 4.0, 0.06, cz + dz);
            Scratch.dummy.rotation.set(0, 0, 0);
            Scratch.dummy.scale.set(1, 1, 1);
            Scratch.dummy.updateMatrix();
            cwMats.push(Scratch.dummy.matrix.clone());
          }
        }
      }
    }
    const cwMesh = new THREE.InstancedMesh(cwGeo, cwMat, cwMats.length);
    for (let i = 0; i < cwMats.length; i++) cwMesh.setMatrixAt(i, cwMats[i]);
    cwMesh.instanceMatrix.needsUpdate = true;
    cwMesh.computeBoundingSphere();
    this.scene.add(cwMesh);
  }

  _buildEnterableFurnishedManhattan() {
    const rng = createRng(77229);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const glassMat = this.pbr.buildDestructibleGlassMaterial();
    const breakWallMat = this.pbr.buildBreakableWallMaterial();
    const marbleMat = this.pbr.buildInteriorFloorMaterial('marble');
    const woodMat = this.pbr.buildInteriorFloorMaterial('wood');
    const roofMat = this.pbr.buildRoofMaterial();

    // Instance pools for structure + rich interior furniture
    const structBuckets = [[], [], [], []]; // 4 exterior architectural styles
    const marbleFloorMats = [], woodFloorMats = [], stairMats = [];
    const glassEntries = [], breakWallEntries = [];
    const deskMats = [], monitorMats = [], chairMats = [], sofaMats = [], tableMats = [], lightStripMats = [], plantPotMats = [], plantLeafMats = [];
    const crateEntries = [], coreEntries = [];

    // ALL Manhattan City Blocks are Enterable, Multi-Floor, Destructible & Furnished! (Zero fake solid blocks!)
    const plotXs = [-260, -156, -52, 52, 156, 260];
    const plotZs = [290, 180, 60, -60, -180, -280];
    const specs = [];
    let bIdx = 0;

    for (const px of plotXs) {
      for (const pz of plotZs) {
        if (pz === -280 && Math.abs(px) > 100) continue; // Keep waterfront open on bridge flanks
        const themes = ['office', 'cafe', 'residence', 'gallery'];
        specs.push({
          idx: bIdx++,
          x: px,
          z: pz,
          w: 44,
          d: pz === -280 ? 34 : 52,
          floors: 3,
          upperH: 20 + Math.floor(rng() * 48),
          style: bIdx % 4,
          theme: themes[bIdx % themes.length],
          doorSide: px < 0 ? 1 : -1,
          name: (px === -52 && pz === 60) ? 'OBSIDIAN PLAZA TOWER' : (px === 52 && pz === -60) ? 'AMETHYST TECH HUB' : `MANHATTAN BLDG ${bIdx}`
        });
      }
    }
    // Landmark Waterfront Terminal Buildings (Z = -638)
    specs.push({ idx: bIdx++, x: 0, z: -642, w: 46, d: 48, floors: 3, upperH: 48, style: 1, theme: 'office', doorSide: 0, doorFrontZ: 1, name: 'HARBOR TERMINAL' });
    specs.push({ idx: bIdx++, x: -58, z: -635, w: 36, d: 42, floors: 2, upperH: 24, style: 2, theme: 'cafe', doorSide: 1, name: 'PIER CAFE' });

    const floorH = 5.5;

    for (const b of specs) {
      b.structuralHp = 100;
      b.collapsing = false;
      b.collapsed = false;
      b.tiltAngle = 0;
      b.tiltVel = 0;
      b.tiltAxis = new THREE.Vector3(1, 0, 0);
      b.dropY = 0;
      b.dropVel = 0;
      b.boxes = [];
      b.parts = [];
      this.buildings.push(b);
      const hx = b.w * 0.5, hz = b.d * 0.5;
      const furnH = b.floors * floorH;

      const pushStruct = (px, py, pz, sx, sy, sz) => {
        Scratch.dummy.position.set(px, py, pz);
        Scratch.dummy.rotation.set(0, 0, 0);
        Scratch.dummy.scale.set(sx, sy, sz);
        Scratch.dummy.updateMatrix();
        const idx = structBuckets[b.style].length;
        structBuckets[b.style].push(Scratch.dummy.matrix.clone());
        b.parts.push({ kind: 'struct', style: b.style, index: idx, pos: new THREE.Vector3(px, py, pz), scale: new THREE.Vector3(sx, sy, sz), rotX: 0 });
      };

      const pushFloor = (poolArr, kind, px, py, pz, sx, sy, sz, rotX = 0) => {
        Scratch.dummy.position.set(px, py, pz);
        Scratch.dummy.rotation.set(rotX, 0, 0);
        Scratch.dummy.scale.set(sx, sy, sz);
        Scratch.dummy.updateMatrix();
        const idx = poolArr.length;
        poolArr.push(Scratch.dummy.matrix.clone());
        Scratch.dummy.rotation.set(0, 0, 0);
        b.parts.push({ kind, index: idx, pos: new THREE.Vector3(px, py, pz), scale: new THREE.Vector3(sx, sy, sz), rotX });
      };

      // 1. Structural Corner Columns
      const colW = 2.6;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cx = b.x + sx * (hx - colW * 0.5);
          const cz = b.z + sz * (hz - colW * 0.5);
          pushStruct(cx, furnH * 0.5, cz, colW, furnH, colW);
          b.boxes.push(this.grid.insert({ minX: cx - colW * 0.5, maxX: cx + colW * 0.5, minY: 0, maxY: furnH, minZ: cz - colW * 0.5, maxZ: cz + colW * 0.5, buildingRef: b }));
        }
      }

      // 2. Multi-Floor Slabs & Stairs
      const stairX = b.x - (b.doorSide || 1) * (hx - 5.5);
      const stairZMin = b.z - hz + 3;
      const stairZMax = b.z - hz + 17;

      for (let fl = 0; fl <= b.floors; fl++) {
        const fy = fl * floorH;
        const isRoof = fl === b.floors;

        if (fl > 0) {
          const mainW = b.w - 9.0;
          const mainCx = b.x + (b.doorSide || 1) * 4.5;
          const isM = fl === 1 || b.theme === 'office';
          pushFloor(isM ? marbleFloorMats : woodFloorMats, isM ? 'marble' : 'wood', mainCx, fy - 0.2, b.z, mainW, 0.4, b.d);
          b.boxes.push(this.grid.insert({ minX: mainCx - mainW * 0.5, maxX: mainCx + mainW * 0.5, minY: fy - 0.4, maxY: fy, minZ: b.z - hz, maxZ: b.z + hz, buildingRef: b }));

          const stripD = b.d - 16;
          if (stripD > 2) {
            const stripCx = b.x - (b.doorSide || 1) * (hx - 4.5);
            const stripCz = b.z + 8;
            pushFloor(fl === 1 ? marbleFloorMats : woodFloorMats, fl === 1 ? 'marble' : 'wood', stripCx, fy - 0.2, stripCz, 9.0, 0.4, stripD);
            b.boxes.push(this.grid.insert({ minX: stripCx - 4.5, maxX: stripCx + 4.5, minY: fy - 0.4, maxY: fy, minZ: stripCz - stripD * 0.5, maxZ: stripCz + stripD * 0.5, buildingRef: b }));
          }

          for (const sideZ of [-hz, hz]) pushStruct(b.x, fy, b.z + sideZ, b.w, 0.85, 0.7);
          for (const sideX of [-hx, hx]) pushStruct(b.x + sideX, fy, b.z, 0.7, 0.85, b.d);
        }

        if (!isRoof) {
          const y0 = fy, y1 = fy + floorH;
          const rampLen = Math.hypot(12, floorH);
          const pitch = Math.atan2(floorH, 12);
          pushFloor(stairMats, 'stair', stairX, (y0 + y1) * 0.5, (stairZMin + stairZMax) * 0.5, 5.2, 0.35, rampLen, -pitch);
          this.stairRamps.push({ minX: stairX - 2.8, maxX: stairX + 2.8, minZ: stairZMin, maxZ: stairZMax, y0, y1, buildingRef: b });
        }
      }

      // 3. Exterior Destructible Glass Window Bays & Breakable Wall Panels on ALL floors!
      for (let fl = 0; fl < b.floors; fl++) {
        const yMid = fl * floorH + floorH * 0.5;
        const paneH = floorH - 0.9;

        // Left & Right X Faces (3 wide bays along Z)
        for (const sgnX of [-1, 1]) {
          const wx = b.x + sgnX * hx;
          const isEntranceSide = (fl === 0 && sgnX === b.doorSide);
          for (let bay = -1; bay <= 1; bay++) {
            const bz = b.z + bay * (b.d * 0.28);
            const bayLen = b.d * 0.26;
            if (isEntranceSide && bay === 0) {
              // OPEN WALK-IN LOBBY DOORWAY! (Zero glass barrier so Cel & NPCs walk straight inside!)
              continue;
            }
            if (fl > 0 && bay === -1 && sgnX === b.doorSide) {
              // Breakable Concrete Breach Panel!
              Scratch.dummy.position.set(wx, yMid, bz);
              Scratch.dummy.rotation.set(0, 0, 0);
              Scratch.dummy.scale.set(0.5, paneH, bayLen);
              Scratch.dummy.updateMatrix();
              const box = this.grid.insert({ minX: wx - 0.4, maxX: wx + 0.4, minY: yMid - paneH * 0.5, maxY: yMid + paneH * 0.5, minZ: bz - bayLen * 0.5, maxZ: bz + bayLen * 0.5, isBreakable: true });
              breakWallEntries.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(wx, yMid, bz), box, kind: 'wall', radius: 5.0 });
            } else {
              // Shatterable Clear Glass Window Pane!
              Scratch.dummy.position.set(wx, yMid, bz);
              Scratch.dummy.rotation.set(0, 0, 0);
              Scratch.dummy.scale.set(0.24, paneH, bayLen);
              Scratch.dummy.updateMatrix();
              const box = this.grid.insert({ minX: wx - 0.3, maxX: wx + 0.3, minY: yMid - paneH * 0.5, maxY: yMid + paneH * 0.5, minZ: bz - bayLen * 0.5, maxZ: bz + bayLen * 0.5, isGlass: true, isBreakable: true });
              glassEntries.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(wx, yMid, bz), box, kind: 'glass', radius: 4.5 });
            }
          }
        }

        // Front & Back Z Faces (2 wide bays along X)
        for (const sgnZ of [-1, 1]) {
          const wz = b.z + sgnZ * hz;
          const isFrontDoor = (fl === 0 && b.doorFrontZ && sgnZ === b.doorFrontZ);
          for (const bay of [-0.5, 0.5]) {
            const bx = b.x + bay * (b.w * 0.42);
            const bayLen = b.w * 0.40;
            if (isFrontDoor && bay < 0) continue; // Open Harbor Terminal entrance!
            Scratch.dummy.position.set(bx, yMid, wz);
            Scratch.dummy.rotation.set(0, 0, 0);
            Scratch.dummy.scale.set(bayLen, paneH, 0.24);
            Scratch.dummy.updateMatrix();
            const box = this.grid.insert({ minX: bx - bayLen * 0.5, maxX: bx + bayLen * 0.5, minY: yMid - paneH * 0.5, maxY: yMid + paneH * 0.5, minZ: wz - 0.3, maxZ: wz + 0.3, isGlass: true, isBreakable: true });
            glassEntries.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(bx, yMid, wz), box, kind: 'glass', radius: 4.5 });
          }
        }

        // 4. FULLY FURNISH EVERY FLOOR (Desks, Monitors, Chairs, Sofas, Tables, Lights, Plants, Crates, Power Cores!)
        const floorY = fl * floorH;
        // Ceiling warm interior recessed light strips
        for (const lx of [-hx * 0.4, hx * 0.35]) {
          Scratch.dummy.position.set(b.x + lx, floorY + floorH - 0.45, b.z);
          Scratch.dummy.scale.set(1.6, 0.14, b.d * 0.55);
          Scratch.dummy.updateMatrix();
          lightStripMats.push(Scratch.dummy.matrix.clone());
        }

        // Populate 4 furnished zones per floor (avoiding stairwell corner!)
        const zones = [
          { x: b.x + 8, z: b.z + 10 },
          { x: b.x + 8, z: b.z - 10 },
          { x: b.x - 4, z: b.z + 12 },
          { x: b.x + 12, z: b.z }
        ];
        for (let zi = 0; zi < zones.length; zi++) {
          const zn = zones[zi];
          if (b.theme === 'office' || fl > 0) {
            // Office Desk + Dual Monitor + Swivel Chair + Indoor NPC Slot!
            Scratch.dummy.position.set(zn.x, floorY + 0.45, zn.z);
            Scratch.dummy.rotation.set(0, zi * 1.57, 0);
            Scratch.dummy.scale.set(2.4, 0.82, 1.15);
            Scratch.dummy.updateMatrix();
            deskMats.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(zn.x, floorY + 0.45, zn.z), kind: 'furniture', radius: 1.8, broken: false });

            Scratch.dummy.position.set(zn.x, floorY + 1.18, zn.z);
            Scratch.dummy.scale.set(1.4, 0.58, 0.12);
            Scratch.dummy.updateMatrix();
            monitorMats.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(zn.x, floorY + 1.18, zn.z), kind: 'glass', radius: 1.4, broken: false });

            Scratch.dummy.position.set(zn.x, floorY + 0.48, zn.z + 1.05);
            Scratch.dummy.scale.set(0.75, 0.95, 0.75);
            Scratch.dummy.updateMatrix();
            chairMats.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(zn.x, floorY + 0.48, zn.z + 1.05), kind: 'furniture', radius: 1.4, broken: false });

            this.indoorSlots.push({ pos: new THREE.Vector3(zn.x, floorY + 0.05, zn.z + 1.4), floorY, kind: 'worker', bIdx: b.idx });
          } else {
            // Lounge / Cafe / Lobby Sofa + Coffee Table + Potted Plant!
            Scratch.dummy.position.set(zn.x, floorY + 0.45, zn.z - 1.2);
            Scratch.dummy.rotation.set(0, 0, 0);
            Scratch.dummy.scale.set(3.2, 0.85, 1.2);
            Scratch.dummy.updateMatrix();
            sofaMats.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(zn.x, floorY + 0.45, zn.z - 1.2), kind: 'furniture', radius: 1.9, broken: false });

            Scratch.dummy.position.set(zn.x, floorY + 0.28, zn.z + 0.6);
            Scratch.dummy.scale.set(2.0, 0.48, 1.1);
            Scratch.dummy.updateMatrix();
            tableMats.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(zn.x, floorY + 0.28, zn.z + 0.6), kind: 'furniture', radius: 1.6, broken: false });

            this.indoorSlots.push({ pos: new THREE.Vector3(zn.x + 1.8, floorY + 0.05, zn.z + 0.5), floorY, kind: 'patron', bIdx: b.idx });
          }

          if (zi === 0) {
            // Potted Interior Plant
            const px = b.x + (b.doorSide || 1) * (hx - 4.5), pz = b.z + hz - 5;
            Scratch.dummy.position.set(px, floorY + 0.45, pz);
            Scratch.dummy.rotation.set(0, 0, 0);
            Scratch.dummy.scale.set(0.85, 0.9, 0.85);
            Scratch.dummy.updateMatrix();
            plantPotMats.push(Scratch.dummy.matrix.clone());

            Scratch.dummy.position.set(px, floorY + 1.5, pz);
            Scratch.dummy.scale.set(1.2, 1.3, 1.2);
            Scratch.dummy.updateMatrix();
            plantLeafMats.push(Scratch.dummy.matrix.clone());
          }
        }

        // Destructible Interior Crates & Explosive Power Cores inside select buildings!
        if (fl === 0 || b.idx % 2 === 0) {
          const cx = b.x - 2, cz = b.z + 2;
          Scratch.dummy.position.set(cx, floorY + 0.65, cz);
          Scratch.dummy.rotation.set(0, 0.3, 0);
          Scratch.dummy.scale.set(1.3, 1.3, 1.3);
          Scratch.dummy.updateMatrix();
          crateEntries.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(cx, floorY + 0.65, cz), kind: 'prop', radius: 2.2, broken: false });
        }
        if (b.idx === 1 || b.idx === 5 || b.idx >= 18) {
          const pcx = b.x + 10, pcz = b.z - 14;
          Scratch.dummy.position.set(pcx, floorY + 0.85, pcz);
          Scratch.dummy.rotation.set(0, 0, 0);
          Scratch.dummy.scale.set(0.95, 1.5, 0.95);
          Scratch.dummy.updateMatrix();
          coreEntries.push({ matrix: Scratch.dummy.matrix.clone(), pos: new THREE.Vector3(pcx, floorY + 0.85, pcz), kind: 'core', radius: 2.5, broken: false });
        }
      }

      // 5. Upper Skyscraper Tower Shaft above Furnished Floors
      const upH = b.upperH;
      const upY = furnH + upH * 0.5;
      const towerIdx = structBuckets[b.style].length;
      Scratch.dummy.position.set(b.x, upY, b.z);
      Scratch.dummy.rotation.set(0, 0, 0);
      Scratch.dummy.scale.set(b.w - 3, upH, b.d - 3);
      Scratch.dummy.updateMatrix();
      structBuckets[b.style].push(Scratch.dummy.matrix.clone());
      b.parts.push({ kind: 'struct', style: b.style, index: towerIdx, pos: new THREE.Vector3(b.x, upY, b.z), scale: new THREE.Vector3(b.w - 3, upH, b.d - 3), rotX: 0 });
      b.boxes.push(this.grid.insert({ minX: b.x - (b.w - 3) * 0.5, maxX: b.x + (b.w - 3) * 0.5, minY: furnH, maxY: furnH + upH, minZ: b.z - (b.d - 3) * 0.5, maxZ: b.z + (b.d - 3) * 0.5, buildingRef: b }));
      this.pointAnchors.push({ pos: new THREE.Vector3(b.x, furnH + upH + 1.5, b.z), label: 'ROOFTOP' });
      this.pointAnchors.push({ pos: new THREE.Vector3(b.x + (b.doorSide || 1) * hx, furnH + 1, b.z), label: 'BALCONY' });
    }

    // Bake Structural Building Parts (kept dynamic-ready for rigid-body building collapse!)
    this.structMeshes = [];
    for (let s = 0; s < 4; s++) {
      const list = structBuckets[s];
      if (!list.length) { this.structMeshes.push(null); continue; }
      const mat = this.pbr.buildArchitectureMaterial(s, 1, 2);
      const im = new THREE.InstancedMesh(unitBox, [mat, mat, roofMat, mat, mat, mat], list.length);
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      this.scene.add(im);
      this.structMeshes.push(im);
    }

    const spawnStaticInst = (geo, mat, arr, cast = false, recv = true) => {
      if (!arr.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, arr.length);
      im.castShadow = cast; im.receiveShadow = recv; im.frustumCulled = false;
      for (let i = 0; i < arr.length; i++) im.setMatrixAt(i, arr[i]);
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      this.scene.add(im);
      return im;
    };

    this.marbleMesh = spawnStaticInst(unitBox, marbleMat, marbleFloorMats, false, true);
    this.woodMesh = spawnStaticInst(unitBox, woodMat, woodFloorMats, false, true);
    this.stairMesh = spawnStaticInst(unitBox, new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7, metalness: 0.35 }), stairMats, false, true);

    // Destructible Interior Furniture & Fixtures!
    const registerDestr = (entries, mat, geo = unitBox) => {
      if (!entries.length) return;
      const im = new THREE.InstancedMesh(geo, mat, entries.length);
      im.frustumCulled = false;
      im.castShadow = true; im.receiveShadow = true;
      for (let i = 0; i < entries.length; i++) {
        im.setMatrixAt(i, entries[i].matrix);
        entries[i].mesh = im;
        entries[i].index = i;
        this.destructibles.push(entries[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
    };

    registerDestr(deskMats, new THREE.MeshStandardMaterial({ color: 0x4b3626, roughness: 0.65 }));
    registerDestr(monitorMats, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    registerDestr(chairMats, new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 }));
    registerDestr(sofaMats, new THREE.MeshStandardMaterial({ color: 0x4c1d95, roughness: 0.85 }));
    registerDestr(tableMats, new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.55 }));
    spawnStaticInst(unitBox, new THREE.MeshBasicMaterial({ color: 0xffe8b8 }), lightStripMats, false, false);
    spawnStaticInst(new THREE.CylinderGeometry(0.45, 0.35, 0.9, 8), new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.7 }), plantPotMats, false, true);
    spawnStaticInst(new THREE.DodecahedronGeometry(0.75, 0), new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.8 }), plantLeafMats, false, true);

    registerDestr(glassEntries, glassMat);
    registerDestr(breakWallEntries, breakWallMat);
    registerDestr(crateEntries, new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.85 }));
    registerDestr(coreEntries, new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 1.2, roughness: 0.25 }));
  }

  _buildOuterSkylineAndBridge() {
    // Non-blocking distant island silhouettes ONLY far across the water (>500m away) so EVERY building on Manhattan is 100% enterable!
    const bridgeMat = this.pbr.buildBridgeSteelMaterial();
    const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(32, 3, 290), this.pbr.buildAsphaltMaterial());
    deckMesh.position.set(0, CITY_CFG.bridgeDeckY, -445);
    deckMesh.receiveShadow = true;
    this.scene.add(deckMesh);

    const rampN = new THREE.Mesh(new THREE.BoxGeometry(30, 2.5, 95), new THREE.MeshStandardMaterial({ color: 0x282d38, roughness: 0.85 }));
    rampN.position.set(0, CITY_CFG.bridgeDeckY * 0.5 - 0.8, -280);
    rampN.rotation.x = Math.atan2(CITY_CFG.bridgeDeckY, 90);
    this.scene.add(rampN);

    const rampS = new THREE.Mesh(new THREE.BoxGeometry(30, 2.5, 95), new THREE.MeshStandardMaterial({ color: 0x282d38, roughness: 0.85 }));
    rampS.position.set(0, CITY_CFG.bridgeDeckY * 0.5 - 0.8, -588);
    rampS.rotation.x = -Math.atan2(CITY_CFG.bridgeDeckY, 90);
    this.scene.add(rampS);

    const parts = [];
    for (const tz of [-385, -505]) {
      const l = new THREE.BoxGeometry(6, 125, 7); l.translate(-16, 62.5, tz);
      const r = new THREE.BoxGeometry(6, 125, 7); r.translate(16, 62.5, tz);
      const top = new THREE.BoxGeometry(38, 8, 7); top.translate(0, 118, tz);
      parts.push(l, r, top);
      this.grid.insert({ minX: -19, maxX: -13, minY: 0, maxY: 125, minZ: tz - 4, maxZ: tz + 4 });
      this.grid.insert({ minX: 13, maxX: 19, minY: 0, maxY: 125, minZ: tz - 4, maxZ: tz + 4 });
      this.pointAnchors.push({ pos: new THREE.Vector3(0, 120, tz), label: 'BRIDGE TOWER' });
    }
    for (const sx of [-16, 16]) {
      const pts = [];
      for (let i = 0; i <= 20; i++) {
        const z = lerp(-310, -575, i / 20);
        const mid = (z + 445) / 60;
        const y = z > -385 ? lerp(118, 34, clamp((z + 385) / 75, 0, 1) ** 2)
          : z < -505 ? lerp(118, 34, clamp((-505 - z) / 70, 0, 1) ** 2)
          : lerp(42, 118, clamp(mid * mid, 0, 1));
        pts.push(new THREE.Vector3(sx, y, z));
        if (i % 2 === 1 && y > 38) {
          const rod = new THREE.CylinderGeometry(0.16, 0.16, y - 30, 5);
          rod.translate(sx, 30 + (y - 30) * 0.5, z);
          parts.push(rod);
        }
      }
      parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.7, 7, false));
    }
    const bridgeMesh = new THREE.Mesh(safeMergeGeometries(parts), bridgeMat);
    bridgeMesh.castShadow = true;
    this.scene.add(bridgeMesh);
    for (const p of parts) p.dispose();
  }

  _buildStreetDetails() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.8 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe4b5 });
    const hydrantMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.4 });
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.85 });
    const trashMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.6 });
    const nsMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const ewMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    this.signalMaterials = { ns: nsMat, ew: ewMat };

    const poles = [], bulbs = [], hyds = [], benches = [], bins = [], nsL = [], ewL = [];
    for (const ax of [-104, 0, 104]) {
      for (let z = -290; z <= 280; z += 36) {
        if ([240, 120, 0, -120, -240].some((cz) => Math.abs(z - cz) < 20)) continue;
        for (const sgn of [-1, 1]) {
          const sx = ax + sgn * 17.6;
          Scratch.dummy.position.set(sx, 0, z);
          Scratch.dummy.rotation.set(0, 0, 0);
          Scratch.dummy.scale.set(1, 1, 1);
          Scratch.dummy.updateMatrix();
          poles.push(Scratch.dummy.matrix.clone());

          Scratch.dummy.position.set(sx - sgn * 1.4, 7.2, z);
          Scratch.dummy.updateMatrix();
          bulbs.push(Scratch.dummy.matrix.clone());

          if (Math.abs(z % 72) < 18) {
            const hx = ax + sgn * 16.9;
            Scratch.dummy.position.set(hx, 0, z + 6);
            Scratch.dummy.updateMatrix();
            hyds.push(Scratch.dummy.matrix.clone());
            this.hydrants.push({ pos: new THREE.Vector3(hx, 0.6, z + 6), cooldown: 0 });
          } else {
            Scratch.dummy.position.set(ax + sgn * 19.2, 0.45, z + 6);
            Scratch.dummy.updateMatrix();
            benches.push(Scratch.dummy.matrix.clone());

            Scratch.dummy.position.set(ax + sgn * 18.0, 0.55, z + 9);
            Scratch.dummy.updateMatrix();
            bins.push(Scratch.dummy.matrix.clone());
          }
        }
      }
      for (const cz of [240, 120, 0, -120, -240]) {
        Scratch.dummy.position.set(ax + 17.5, 6.2, cz + 12.4);
        Scratch.dummy.updateMatrix();
        nsL.push(Scratch.dummy.matrix.clone());
        Scratch.dummy.position.set(ax + 17.0, 6.2, cz + 12);
        Scratch.dummy.updateMatrix();
        ewL.push(Scratch.dummy.matrix.clone());
      }
    }

    const addInst = (g, m, arr) => {
      if (!arr.length) return;
      const im = new THREE.InstancedMesh(g, m, arr.length);
      for (let i = 0; i < arr.length; i++) im.setMatrixAt(i, arr[i]);
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      this.scene.add(im);
    };
    addInst(new THREE.CylinderGeometry(0.12, 0.18, 7.4, 7).translate(0, 3.7, 0), poleMat, poles);
    addInst(new THREE.SphereGeometry(0.35, 8, 8), bulbMat, bulbs);
    addInst(new THREE.CylinderGeometry(0.28, 0.32, 1.1, 8).translate(0, 0.55, 0), hydrantMat, hyds);
    addInst(new THREE.BoxGeometry(1.1, 0.8, 2.4), benchMat, benches);
    addInst(new THREE.CylinderGeometry(0.36, 0.32, 1.1, 8), trashMat, bins);
    addInst(new THREE.SphereGeometry(0.3, 8, 8), nsMat, nsL);
    addInst(new THREE.SphereGeometry(0.3, 8, 8), ewMat, ewL);
  }

  getFloorHeightAt(x, z, curY) {
    let bestY = 0.05;
    // Harbor Bridge Ramp & Deck
    if (z < -230 && z > -635 && Math.abs(x) < 16) {
      if (z > -315) bestY = Math.max(bestY, lerp(0.05, CITY_CFG.bridgeDeckY + 1.5, clamp((-230 - z) / 85, 0, 1)));
      else if (z > -565) bestY = Math.max(bestY, CITY_CFG.bridgeDeckY + 1.5);
      else bestY = Math.max(bestY, lerp(CITY_CFG.bridgeDeckY + 1.5, 0.05, clamp((-565 - z) / 70, 0, 1)));
    }
    // Walkable Stair Ramps inside buildings
    for (let i = 0; i < this.stairRamps.length; i++) {
      const s = this.stairRamps[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        if (curY >= s.y0 - 1.2 && curY <= s.y1 + 1.4) {
          const t = clamp((z - s.minZ) / (s.maxZ - s.minZ), 0, 1);
          const rampY = lerp(s.y0, s.y1, t);
          if (rampY > bestY) bestY = rampY;
        }
      }
    }
    return bestY;
  }

  isInsideBuilding(x, y, z) {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (x >= b.x - b.w * 0.5 && x <= b.x + b.w * 0.5 && z >= b.z - b.d * 0.5 && z <= b.z + b.d * 0.5 && y < b.floors * 5.5) {
        return b;
      }
    }
    return null;
  }

  shatterRadius(origin, radius, triggerPower = false) {
    let hitCount = 0;
    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (d.broken) continue;
      const distSq = origin.distanceToSquared(d.pos);
      const r = d.radius + radius;
      if (distSq <= r * r) {
        if (d.kind === 'wall' && !triggerPower) continue; // Solid cracked walls need high speed or Kinetic Strike!
        d.broken = true;
        if (d.box) d.box.broken = true;
        Scratch.dummy.scale.set(0, 0, 0);
        Scratch.dummy.updateMatrix();
        d.mesh.setMatrixAt(d.index, Scratch.dummy.matrix);
        d.mesh.instanceMatrix.needsUpdate = true;
        hitCount++;
        if (this.onShatter) this.onShatter(d);
      }
    }
    return hitCount;
  }

  damageBuilding(b, impactPos, impactDir, dmg, world, audio, uiCallbacks) {
    if (!b || b.collapsing || b.collapsed) return;
    b.structuralHp -= dmg;
    if (world) world.spawnBurst(impactPos, 22, 0x64748b, 6, 18, 4, 0.7, 1.0, -24);

    if (b.structuralHp <= 0) {
      b.collapsing = true;
      b.tiltAngle = 0.05;
      b.tiltVel = 0.24;
      const ix = impactDir ? impactDir.x : 0, iz = impactDir ? impactDir.z : -1;
      b.tiltAxis.set(-iz, 0, ix);
      if (safeNormalize(b.tiltAxis, 1, 0, 0) === 0) b.tiltAxis.set(1, 0, 0);

      // Disable standing walls/slabs & insert walkable concrete rubble mound!
      for (const box of b.boxes) box.broken = true;
      this.grid.insert({ minX: b.x - b.w * 0.45, maxX: b.x + b.w * 0.45, minY: 0, maxY: 3.4, minZ: b.z - b.d * 0.45, maxZ: b.z + b.d * 0.45 });
      this.shatterRadius(new THREE.Vector3(b.x, 8, b.z), 36, true);

      if (world) world.triggerPanic(new THREE.Vector3(b.x, 2, b.z));
      if (audio) audio.playSlingshotBoom();
      if (uiCallbacks) uiCallbacks.awardTrick(`${b.name} COLLAPSED!`, 2000, true);
    }
  }

  update(dt, world, audio) {
    let anyStructDirty = false, anyMarbleDirty = false, anyWoodDirty = false, anyStairDirty = false;
    const pivot = Scratch.v[10], qTilt = Scratch.q[1], localOff = Scratch.v[11], localRot = Scratch.q[2];

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (!b.collapsing || b.collapsed) continue;

      const H = b.floors * 5.5 + b.upperH;
      // Inverted-pendulum physical toppling angular acceleration: alpha = (1.5 * g / H) * sin(theta)
      const angAccel = (1.5 * 20.6 / Math.max(H, 18)) * Math.sin(Math.max(b.tiltAngle, 0.08));
      b.tiltVel += angAccel * dt;
      b.tiltAngle += b.tiltVel * dt;
      if (b.tiltAngle > 0.28) {
        b.dropVel -= 14.5 * dt;
        b.dropY += b.dropVel * dt;
      }

      pivot.set(b.x, 0, b.z);
      qTilt.setFromAxisAngle(b.tiltAxis, b.tiltAngle);

      if (world && Math.random() < 0.65) {
        const dustPos = Scratch.v[12].set(b.x + (Math.random() - 0.5) * b.w, 3 + Math.random() * 14, b.z + (Math.random() - 0.5) * b.d);
        world.spawnBurst(dustPos, 5, 0x64748b, 4, 14, 4, 1.4, 1.3, -18);
      }

      const done = b.tiltAngle >= 1.42 || b.dropY <= -H * 0.85;

      for (const p of b.parts) {
        let targetMesh = null;
        if (p.kind === 'struct') { targetMesh = this.structMeshes[p.style]; anyStructDirty = true; }
        else if (p.kind === 'marble') { targetMesh = this.marbleMesh; anyMarbleDirty = true; }
        else if (p.kind === 'wood') { targetMesh = this.woodMesh; anyWoodDirty = true; }
        else if (p.kind === 'stair') { targetMesh = this.stairMesh; anyStairDirty = true; }
        if (!targetMesh) continue;

        if (done) {
          Scratch.dummy.scale.set(0, 0, 0);
          Scratch.dummy.updateMatrix();
          targetMesh.setMatrixAt(p.index, Scratch.dummy.matrix);
        } else {
          localOff.copy(p.pos).sub(pivot).applyQuaternion(qTilt).add(pivot);
          localOff.y += b.dropY;
          Scratch.e[1].set(p.rotX, 0, 0);
          localRot.setFromEuler(Scratch.e[1]).premultiply(qTilt);
          Scratch.dummy.position.copy(localOff);
          Scratch.dummy.quaternion.copy(localRot);
          Scratch.dummy.scale.copy(p.scale);
          Scratch.dummy.updateMatrix();
          targetMesh.setMatrixAt(p.index, Scratch.dummy.matrix);
        }
      }

      if (done) {
        b.collapsing = false;
        b.collapsed = true;
        // Spawn permanent 3D concrete rubble mound on the block!
        const rubbleMat = this.pbr.buildRoofMaterial();
        const mound = new THREE.Mesh(new THREE.DodecahedronGeometry(b.w * 0.48, 1), rubbleMat);
        mound.scale.set(1.0, 0.22, 1.15);
        mound.position.set(b.x, 1.2, b.z);
        mound.receiveShadow = true;
        this.scene.add(mound);
        if (world) world.spawnBurst(new THREE.Vector3(b.x, 4, b.z), 48, 0x94a3b8, 10, 32, 12, 1.6, 1.5, -22);
        if (audio) audio.playSlingshotBoom();
      }
    }

    if (anyStructDirty) for (const im of this.structMeshes) if (im) im.instanceMatrix.needsUpdate = true;
    if (anyMarbleDirty && this.marbleMesh) this.marbleMesh.instanceMatrix.needsUpdate = true;
    if (anyWoodDirty && this.woodMesh) this.woodMesh.instanceMatrix.needsUpdate = true;
    if (anyStairDirty && this.stairMesh) this.stairMesh.instanceMatrix.needsUpdate = true;
  }
}
