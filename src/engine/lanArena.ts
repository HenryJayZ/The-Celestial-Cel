/**
 * LAN PVP arena renderer.
 *
 * A compact, self-contained cosmic arena that reuses the game's Cel rig,
 * animation system and laser/beam materials. It is deliberately independent of
 * the 8k-line open-world engine: the LAN match needs a flat, deterministic
 * playspace, not city collision, and coupling the two would put the single-
 * player game at risk.
 *
 * Everything expensive is pooled: remote Cel rigs, impact sprites, shockwave
 * rings and respawn beams. HUD state never touches this module per packet.
 */

import * as THREE from 'three';
import { createVillainRig, VillainRig } from './villainRig';
import { CityTextures } from './textures';
import { LanClient } from '../net/lanClient';
import {
  LAN_ARENA_RADIUS,
  LAN_PLAYER_COLORS,
  NetEvent,
  PLAYER_ANIM,
  PlayerSnapshot,
  RoomConfig,
} from '../net/protocol';
import { MoveState } from '../net/movement';
import { InterpolatedPlayer } from '../net/snapshotBuffer';

export interface LanArenaStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  remoteCount: number;
  activeVfx: number;
  pixelRatio: number;
  quality: 'low' | 'high';
  active: boolean;
  paused: boolean;
  mobileMode: boolean;
}

export interface LanArenaAPI {
  dispose: () => void;
  setActive: (active: boolean) => void;
  setPaused: (paused: boolean) => void;
  setMobileMode: (mobile: boolean) => void;
  requestPointerLock: () => void;
  setMove: (x: number, y: number) => void;
  addLook: (dx: number, dy: number) => void;
  setHeld: (action: 'jump' | 'crouch' | 'laser' | 'beam' | 'parry' | 'sprint', active: boolean) => void;
  toggleFlight: () => void;
  action: (kind: 'melee' | 'smash' | 'dodge') => void;
  handleEvent: (event: NetEvent) => void;
  getStats: () => LanArenaStats;
  isPointerLocked: () => boolean;
}

interface AvatarVisual {
  playerId: number;
  rig: VillainRig;
  ring: THREE.Mesh;
  label: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelTexture: THREE.CanvasTexture;
  labelHp: number;
  labelName: string;
  labelTeam: number;
  color: number;
  prevX: number;
  prevZ: number;
  speed: number;
  alive: boolean;
  visible: boolean;
}

interface ImpactParticle {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
  baseScale: number;
  vy: number;
  vx: number;
  vz: number;
}

interface RingFx {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  from: number;
  to: number;
  y: number;
}

interface BeamFx {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

/** Only the three textures the Cel rig needs, generated locally. */
function createArenaTextures(renderer: THREE.WebGLRenderer): CityTextures {
  const [suit, sctx] = makeCanvas(512, 512);
  const grad = sctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#3b1d63');
  grad.addColorStop(0.55, '#2a1248');
  grad.addColorStop(1, '#431f6e');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 512, 512);
  sctx.strokeStyle = 'rgba(216, 180, 254, 0.16)';
  sctx.lineWidth = 2;
  for (let i = 0; i < 12; i += 1) {
    sctx.beginPath();
    sctx.moveTo(0, i * 44);
    sctx.lineTo(512, i * 44 + 40);
    sctx.stroke();
  }
  sctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  for (let i = 0; i < 18; i += 1) {
    sctx.beginPath();
    sctx.moveTo(i * 30, 0);
    sctx.lineTo(i * 30 + 22, 512);
    sctx.stroke();
  }
  sctx.fillStyle = 'rgba(12, 7, 22, 0.35)';
  for (let y = 0; y < 512; y += 64) {
    for (let x = 0; x < 512; x += 64) {
      if ((x / 64 + y / 64) % 2 === 0) sctx.fillRect(x, y, 64, 64);
    }
  }

  const [normal, nctx] = makeCanvas(256, 256);
  nctx.fillStyle = '#8080ff';
  nctx.fillRect(0, 0, 256, 256);
  nctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  nctx.lineWidth = 2;
  for (let i = 0; i < 10; i += 1) {
    nctx.beginPath();
    nctx.moveTo(0, i * 28);
    nctx.lineTo(256, i * 28 + 12);
    nctx.stroke();
  }

  const [shadow, shctx] = makeCanvas(128, 128);
  const radial = shctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  radial.addColorStop(0, 'rgba(0,0,0,0.92)');
  radial.addColorStop(0.6, 'rgba(0,0,0,0.4)');
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  shctx.fillStyle = radial;
  shctx.fillRect(0, 0, 128, 128);

  const suitMap = new THREE.CanvasTexture(suit);
  suitMap.colorSpace = THREE.SRGBColorSpace;
  suitMap.wrapS = suitMap.wrapT = THREE.RepeatWrapping;
  const suitNormal = new THREE.CanvasTexture(normal);
  suitNormal.wrapS = suitNormal.wrapT = THREE.RepeatWrapping;
  const shadowTex = new THREE.CanvasTexture(shadow);
  for (const tex of [suitMap, suitNormal, shadowTex]) {
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  return {
    villainSuitMap: suitMap,
    villainSuitNormal: suitNormal,
    contactShadowTex: shadowTex,
    setAnisotropy: (value: number) => {
      const aniso = Math.min(8, Math.max(1, value));
      suitMap.anisotropy = aniso;
      suitNormal.anisotropy = aniso;
      shadowTex.anisotropy = aniso;
    },
    dispose: () => {
      suitMap.dispose();
      suitNormal.dispose();
      shadowTex.dispose();
    },
  } as unknown as CityTextures;
}

function createGridTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  const bg = ctx.createRadialGradient(512, 512, 20, 512, 512, 512);
  bg.addColorStop(0, '#1b0f31');
  bg.addColorStop(0.45, '#120a23');
  bg.addColorStop(1, '#08050f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 1024);
  ctx.translate(512, 512);
  ctx.strokeStyle = 'rgba(168, 85, 247, 0.22)';
  ctx.lineWidth = 2;
  for (let r = 54; r <= 500; r += 54) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)';
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 70, Math.sin(a) * 70);
    ctx.lineTo(Math.cos(a) * 500, Math.sin(a) * 500);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 61, 97, 0.5)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 210, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(216, 180, 254, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 86, 0, Math.PI * 2);
  ctx.stroke();
  // Celestial crest at the centre.
  ctx.fillStyle = 'rgba(255, 43, 87, 0.6)';
  ctx.beginPath();
  ctx.moveTo(0, -46);
  ctx.lineTo(34, 26);
  ctx.lineTo(-34, 26);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(236, 230, 246, 0.7)';
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function createGlowTexture(inner: string, outer: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, inner);
  grad.addColorStop(1, outer);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createNebulaTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
  grad.addColorStop(0, 'rgba(168, 85, 247, 0.34)');
  grad.addColorStop(0.4, 'rgba(76, 29, 149, 0.2)');
  grad.addColorStop(0.7, 'rgba(14, 116, 144, 0.1)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function playerColor(id: number, config: RoomConfig): number {
  if (config.teams) return id % 2 === 0 ? 0xff3d61 : 0x38bdf8;
  return LAN_PLAYER_COLORS[(Math.max(1, id) - 1) % LAN_PLAYER_COLORS.length];
}

function teamColor(team: number): number {
  return team === 0 ? 0xff3d61 : 0x38bdf8;
}

function animStateFor(animId: number, alive: boolean): Parameters<VillainRig['updateAnimation']>[0]['animState'] {
  if (!alive) return 'fallen';
  switch (animId) {
    case PLAYER_ANIM.melee:
      return 'melee_1';
    case PLAYER_ANIM.beamFire:
      return 'super_laser_fire';
    case PLAYER_ANIM.beamCharge:
      return 'super_laser_charge';
    case PLAYER_ANIM.fly:
      return 'fly_cruise';
    case PLAYER_ANIM.parry:
      return 'parry';
    case PLAYER_ANIM.run:
      return 'run';
    default:
      return 'idle';
  }
}

export function createLanArena(
  container: HTMLElement,
  client: LanClient,
  options: { isMobile?: boolean; onRequestPause?: () => void } = {},
): LanArenaAPI {
  const mobile = Boolean(options.isMobile);
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const lowPower = mobile || coarse || (navigator.hardwareConcurrency ?? 8) <= 4;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05030b);
  scene.fog = new THREE.FogExp2(0x0a0616, 0.006);

  const camera = new THREE.PerspectiveCamera(70, 1, 0.08, 2400);
  camera.position.set(0, 3.2, 32);

  const renderer = new THREE.WebGLRenderer({
    antialias: !lowPower,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.setPixelRatio(Math.min(lowPower ? 1.35 : 2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;';
  renderer.domElement.dataset.lanArena = 'true';
  container.appendChild(renderer.domElement);

  const textures = createArenaTextures(renderer);

  // -------------------------------------------------------------------------
  // Lights & environment
  // -------------------------------------------------------------------------
  scene.add(new THREE.HemisphereLight(0x9c7bff, 0x0a0616, 1.05));
  const keyLight = new THREE.DirectionalLight(0xffd9f2, 1.5);
  keyLight.position.set(28, 46, 22);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
  rimLight.position.set(-34, 22, -28);
  scene.add(rimLight);
  const coreLight = new THREE.PointLight(0xff2b57, 140, 90, 2);
  coreLight.position.set(0, 8, 0);
  scene.add(coreLight);
  const rimLightA = new THREE.PointLight(0xa855f7, 80, 70, 2);
  rimLightA.position.set(0, 1.5, -LAN_ARENA_RADIUS);
  scene.add(rimLightA);
  const rimLightB = new THREE.PointLight(0x38bdf8, 80, 70, 2);
  rimLightB.position.set(0, 1.5, LAN_ARENA_RADIUS);
  scene.add(rimLightB);

  const disposables: Array<{ dispose: () => void }> = [];
  const addLater = (object: THREE.Object3D) => {
    scene.add(object);
    return object;
  };

  // Starfield
  const starCount = lowPower ? 900 : 2200;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const r = 300 + Math.random() * 900;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    starPos[i * 3 + 1] = Math.abs(Math.cos(phi)) * r * 0.75 - 80;
    starPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    const tint = Math.random();
    starCol[i * 3] = tint > 0.8 ? 1 : tint > 0.55 ? 0.68 : 0.85;
    starCol[i * 3 + 1] = tint > 0.8 ? 0.55 : tint > 0.55 ? 0.95 : 0.85;
    starCol[i * 3 + 2] = tint > 0.8 ? 0.95 : 1;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: lowPower ? 1.5 : 1.1,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    sizeAttenuation: true,
  });
  addLater(new THREE.Points(starGeo, starMat));
  disposables.push(starGeo, starMat);

  // Nebula sprites
  const nebulaTex = createNebulaTexture();
  for (let i = 0; i < 3; i += 1) {
    const mat = new THREE.SpriteMaterial({
      map: nebulaTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set((i - 1) * 380, 110 + i * 60, -720 - i * 120);
    sprite.scale.set(760, 520, 1);
    addLater(sprite);
  }
  disposables.push(nebulaTex);

  // Platform
  const gridTex = createGridTexture();
  const platformTop = new THREE.Mesh(
    new THREE.CircleGeometry(LAN_ARENA_RADIUS, 96),
    new THREE.MeshStandardMaterial({
      map: gridTex,
      emissiveMap: gridTex,
      emissive: 0x8b5cf6,
      emissiveIntensity: 0.3,
      color: 0x6f5b8f,
      roughness: 0.62,
      metalness: 0.35,
    }),
  );
  platformTop.rotation.x = -Math.PI / 2;
  platformTop.position.y = 0.01;
  addLater(platformTop);
  disposables.push(gridTex, platformTop.geometry, platformTop.material as THREE.Material);

  const platformSide = new THREE.Mesh(
    new THREE.CylinderGeometry(LAN_ARENA_RADIUS, LAN_ARENA_RADIUS * 0.94, 3.4, 96, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0x120b21,
      roughness: 0.5,
      metalness: 0.7,
      emissive: 0x3b0764,
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    }),
  );
  platformSide.position.y = -1.7;
  addLater(platformSide);
  disposables.push(platformSide.geometry, platformSide.material as THREE.Material);

  const rimMat = new THREE.MeshBasicMaterial({ color: 0xff2b57, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(LAN_ARENA_RADIUS - 0.4, 0.22, 8, 128), rimMat);
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.16;
  addLater(rim);
  disposables.push(rim.geometry, rimMat);

  const rim2Mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending });
  const rim2 = new THREE.Mesh(new THREE.TorusGeometry(LAN_ARENA_RADIUS - 1.6, 0.05, 6, 128), rim2Mat);
  rim2.rotation.x = -Math.PI / 2;
  rim2.position.y = 0.42;
  addLater(rim2);
  disposables.push(rim2.geometry, rim2Mat);

  for (const radius of [18, 36, 52]) {
    const mat = new THREE.MeshBasicMaterial({
      color: radius === 36 ? 0xa855f7 : 0x6d28d9,
      transparent: true,
      opacity: radius === 36 ? 0.35 : 0.22,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.035, 4, 96), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    addLater(ring);
    disposables.push(ring.geometry, mat);
  }

  // Perimeter monoliths with neon seams
  const monolithMat = new THREE.MeshStandardMaterial({
    color: 0x160e28,
    roughness: 0.42,
    metalness: 0.75,
    emissive: 0x240b3f,
    emissiveIntensity: 0.5,
  });
  const seamMat = new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending });
  const monolithGeo = new THREE.BoxGeometry(1.1, 9, 3.6);
  const seamGeo = new THREE.BoxGeometry(0.92, 0.08, 3.62);
  for (let i = 0; i < 8; i += 1) {
    const angle = (i / 8) * Math.PI * 2;
    const monolith = new THREE.Mesh(monolithGeo, monolithMat);
    monolith.position.set(Math.sin(angle) * 56, 4.5, -Math.cos(angle) * 56);
    monolith.rotation.y = angle + Math.PI;
    addLater(monolith);
    for (let s = 0; s < 4; s += 1) {
      const seam = new THREE.Mesh(seamGeo, seamMat);
      seam.position.set(0, -3 + s * 2, 0);
      monolith.add(seam);
    }
  }
  disposables.push(monolithGeo, seamGeo, monolithMat, seamMat);

  // Central beacon
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x2b1145,
    emissive: 0xff2b57,
    emissiveIntensity: 1.35,
    roughness: 0.3,
    metalness: 0.5,
  });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.1, 15, 16, 1, true), beaconMat);
  beacon.position.y = 7.5;
  addLater(beacon);
  disposables.push(beacon.geometry, beaconMat);
  const beaconRings: THREE.Mesh[] = [];
  const beaconRingMat = new THREE.MeshBasicMaterial({ color: 0xffd1dc, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending });
  for (let i = 0; i < 4; i += 1) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4 + i * 1.1, 0.055, 6, 64), beaconRingMat);
    ring.position.y = 4 + i * 2.6;
    ring.rotation.x = Math.PI / 2;
    addLater(ring);
    beaconRings.push(ring);
  }
  disposables.push(beaconRingMat);

  // Floating shards
  const shardGeo = new THREE.OctahedronGeometry(1, 0);
  const shardMat = new THREE.MeshStandardMaterial({
    color: 0x2b1447,
    emissive: 0x7c3aed,
    emissiveIntensity: 0.55,
    roughness: 0.4,
    metalness: 0.6,
  });
  const shards: THREE.Mesh[] = [];
  const shardCount = lowPower ? 12 : 26;
  for (let i = 0; i < shardCount; i += 1) {
    const mesh = new THREE.Mesh(shardGeo, shardMat);
    const angle = Math.random() * Math.PI * 2;
    const radius = 16 + Math.random() * 42;
    mesh.position.set(Math.sin(angle) * radius, 2 + Math.random() * 16, -Math.cos(angle) * radius);
    const scale = 0.35 + Math.random() * 1.2;
    mesh.scale.setScalar(scale);
    mesh.userData.spin = (Math.random() - 0.5) * 0.5;
    mesh.userData.baseY = mesh.position.y;
    addLater(mesh);
    shards.push(mesh);
  }
  disposables.push(shardGeo, shardMat);

  // Ambient dust
  const dustGeo = new THREE.BufferGeometry();
  const dustCount = lowPower ? 120 : 320;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * LAN_ARENA_RADIUS;
    dustPos[i * 3] = Math.sin(angle) * radius;
    dustPos[i * 3 + 1] = Math.random() * 14;
    dustPos[i * 3 + 2] = -Math.cos(angle) * radius;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xd8b4fe,
    size: 0.13,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dust = addLater(new THREE.Points(dustGeo, dustMat));
  disposables.push(dustGeo, dustMat);

  // -------------------------------------------------------------------------
  // Local Avatar
  // -------------------------------------------------------------------------
  const localRig = createVillainRig(scene, textures, false);
  const localRingMat = new THREE.MeshBasicMaterial({
    color: playerColor(client.selfId || 1, client.config),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
  });
  const localRing = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.95, 40), localRingMat);
  localRing.rotation.x = -Math.PI / 2;
  addLater(localRing);
  disposables.push(localRing.geometry, localRingMat);

  // -------------------------------------------------------------------------
  // Remote avatar pool
  // -------------------------------------------------------------------------
  const remotePool: AvatarVisual[] = [];
  const remoteById = new Map<number, AvatarVisual>();
  const MAX_REMOTE = 7;

  function createRemoteVisual(playerId: number): AvatarVisual {
    const rig = createVillainRig(scene, textures, false);
    const color = playerColor(playerId, client.config);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.95, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    addLater(ring);
    const [canvas, ctx] = makeCanvas(256, 64);
    const labelTexture = new THREE.CanvasTexture(canvas);
    labelTexture.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthWrite: false, depthTest: true }),
    );
    label.scale.set(2.9, 0.72, 1);
    label.position.y = 2.75;
    addLater(label);
    const visual: AvatarVisual = {
      playerId,
      rig,
      ring,
      label,
      labelCanvas: canvas,
      labelTexture,
      labelHp: -1,
      labelName: '',
      labelTeam: -1,
      color,
      prevX: NaN,
      prevZ: NaN,
      speed: 0,
      alive: true,
      visible: false,
    };
    drawLabel(visual, client.players.find((p) => p.id === playerId)?.name ?? 'CEL', 100, client.config.teams ? 0 : playerId);
    rig.root.visible = false;
    ring.visible = false;
    label.visible = false;
    remotePool.push(visual);
    return visual;
  }

  function drawLabel(visual: AvatarVisual, name: string, hp: number, team: number): void {
    const ctx = visual.labelCanvas.getContext('2d');
    if (!ctx) return;
    const w = visual.labelCanvas.width;
    const h = visual.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8, 5, 16, 0.82)';
    ctx.beginPath();
    const cut = 9;
    ctx.moveTo(cut, 4);
    ctx.lineTo(w - cut, 4);
    ctx.lineTo(w - 4, cut);
    ctx.lineTo(w - 4, h - 4);
    ctx.lineTo(cut, h - 4);
    ctx.lineTo(4, h - cut);
    ctx.lineTo(4, 22);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(${(visual.color >> 16) & 255}, ${(visual.color >> 8) & 255}, ${visual.color & 255}, 0.62)`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#f5f0ff';
    ctx.font = '700 20px "Barlow Condensed", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(name.slice(0, 14).toUpperCase(), 12, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(12, 38, w - 24, 8);
    const pct = clamp(hp / 100, 0, 1);
    ctx.fillStyle = hp > 55 ? '#34d399' : hp > 25 ? '#fbbf24' : '#ff3d61';
    ctx.fillRect(12, 38, (w - 24) * pct, 8);
    if (client.config.teams) {
      ctx.fillStyle = team === 0 ? '#ff3d61' : '#38bdf8';
      ctx.fillRect(12, 50, 34, 4);
    }
    visual.labelTexture.needsUpdate = true;
    visual.labelHp = hp;
    visual.labelName = name;
    visual.labelTeam = team;
  }

  function ensureRemote(playerId: number): AvatarVisual {
    let visual = remoteById.get(playerId);
    if (visual) return visual;
    const unused = remotePool.find((v) => !remoteById.has(v.playerId) || v.playerId === 0);
    visual = unused && unused.playerId === 0 ? unused : remotePool.length < MAX_REMOTE ? createRemoteVisual(playerId) : undefined;
    if (!visual) {
      // Recycle the visual whose owner has been gone the longest.
      visual = remotePool[0];
      remoteById.delete(visual.playerId);
    }
    visual.playerId = playerId;
    visual.color = playerColor(playerId, client.config);
    (visual.ring.material as THREE.MeshBasicMaterial).color.setHex(visual.color);
    visual.prevX = NaN;
    visual.prevZ = NaN;
    visual.visible = true;
    remoteById.set(playerId, visual);
    return visual;
  }

  // Pre-warm two rigs so the first 1v1 never hitches, then grow on demand.
  createRemoteVisual(0);
  createRemoteVisual(0);

  // -------------------------------------------------------------------------
  // VFX pools
  // -------------------------------------------------------------------------
  const glowTex = createGlowTexture('rgba(255,255,255,0.95)', 'rgba(255,60,120,0)');
  const impactPool: ImpactParticle[] = [];
  const IMPACT_COUNT = lowPower ? 16 : 32;
  for (let i = 0; i < IMPACT_COUNT; i += 1) {
    const material = new THREE.SpriteMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    addLater(sprite);
    impactPool.push({
      sprite,
      material,
      life: 0,
      maxLife: 0.32,
      baseScale: 1,
      vx: 0,
      vy: 0,
      vz: 0,
    });
  }
  let impactCursor = 0;

  const ringPool: RingFx[] = [];
  const RING_COUNT = lowPower ? 4 : 8;
  for (let i = 0; i < RING_COUNT; i += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    addLater(mesh);
    ringPool.push({ mesh, material, life: 0, maxLife: 0.5, from: 0.5, to: 4, y: 0 });
  }
  let ringCursor = 0;

  const beamPool: BeamFx[] = [];
  for (let i = 0; i < 4; i += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 16, 12, 1, true), material);
    mesh.visible = false;
    addLater(mesh);
    beamPool.push({ mesh, material, life: 0, maxLife: 1 });
  }
  let beamCursor = 0;

  function spawnImpact(x: number, y: number, z: number, color: number, scale = 1): void {
    const p = impactPool[impactCursor++ % impactPool.length];
    p.sprite.position.set(x, y, z);
    p.sprite.visible = true;
    p.material.color.setHex(color);
    p.material.opacity = 0.95;
    p.baseScale = 0.6 * scale;
    p.life = p.maxLife;
    p.vx = (Math.random() - 0.5) * 3.5;
    p.vy = 1.5 + Math.random() * 3;
    p.vz = (Math.random() - 0.5) * 3.5;
  }

  function spawnRing(x: number, z: number, color: number, from = 0.6, to = 5.5, y = 0.12): void {
    const ring = ringPool[ringCursor++ % ringPool.length];
    ring.mesh.position.set(x, y, z);
    ring.mesh.visible = true;
    ring.material.color.setHex(color);
    ring.material.opacity = 0.9;
    ring.life = ring.maxLife;
    ring.from = from;
    ring.to = to;
    ring.y = y;
  }

  function spawnBeam(x: number, y: number, z: number, color: number): void {
    const beam = beamPool[beamCursor++ % beamPool.length];
    beam.mesh.position.set(x, y + 8, z);
    beam.mesh.visible = true;
    beam.material.color.setHex(color);
    beam.material.opacity = 0.75;
    beam.life = beam.maxLife;
  }

  // Event-driven beam endpoints (server-authoritative hit points).
  const recentHitPoint = new Map<number, { x: number; y: number; z: number; until: number }>();

  function handleEvent(event: NetEvent): void {
    const now = performance.now();
    if (event.kind === 'hit' || event.kind === 'beam') {
      const color = playerColor(event.attacker || 1, client.config);
      spawnImpact(event.x, event.y, event.z, color, event.weapon === 'beam' ? 2.4 : 1.25);
      if (event.attacker) recentHitPoint.set(event.attacker, { x: event.x, y: event.y, z: event.z, until: now + 180 });
      if (event.target === client.selfId) trauma = Math.min(1, trauma + 0.25);
    } else if (event.kind === 'kill') {
      spawnRing(event.x, event.z, playerColor(event.target || 1, client.config), 0.4, 9, 0.1);
      spawnImpact(event.x, event.y + 1, event.z, 0xff3d61, 3.2);
      if (event.target === client.selfId) trauma = 1;
    } else if (event.kind === 'respawn') {
      spawnBeam(event.x, event.y, event.z, playerColor(event.target || 1, client.config));
      spawnRing(event.x, event.z, playerColor(event.target || 1, client.config), 0.3, 3.2, 0.1);
    } else if (event.kind === 'smash') {
      spawnRing(event.x, event.z, 0xfbbf24, 0.5, 7.5, 0.12);
    } else if (event.kind === 'dodge') {
      spawnRing(event.x, event.z, 0x38bdf8, 0.4, 2.4, 0.1);
    } else if (event.kind === 'parry') {
      spawnRing(event.x, event.z, 0xc084fc, 0.4, 3.2, 1.2);
    }
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------
  const keys = new Set<string>();
  let active = false;
  let paused = false;
  let pointerLocked = false;
  let mobileMode = mobile;
  let mobileMoveX = 0;
  let mobileMoveY = 0;
  let trauma = 0;
  let wasPointerLocked = false;
  let deathCameraPos = new THREE.Vector3();

  const canvas = renderer.domElement;
  const tryPointerLock = () => {
    if (mobileMode) return;
    try {
      const result = canvas.requestPointerLock?.() as unknown;
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {
          /* pointer lock can be denied in headless/embedded contexts */
        });
      }
    } catch {
      /* ignore */
    }
  };

  const applyKeyboardMove = () => {
    if (mobileMode) return;
    let x = 0;
    let y = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
    client.setMove(x, y);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!active || paused) return;
    if (event.code === 'Escape') {
      if (pointerLocked) document.exitPointerLock?.();
      options.onRequestPause?.();
      return;
    }
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyE', 'KeyQ', 'KeyC', 'ShiftLeft', 'ControlLeft'].includes(event.code)) {
      event.preventDefault();
    }
    if (keys.has(event.code)) return;
    keys.add(event.code);
    switch (event.code) {
      case 'Space':
        client.setHeld('jump', true);
        break;
      case 'ShiftLeft':
        client.setHeld('sprint', true);
        break;
      case 'ControlLeft':
        client.setHeld('crouch', true);
        break;
      case 'KeyF':
        client.toggleFlight();
        break;
      case 'KeyE':
        client.requestAction('melee');
        break;
      case 'KeyQ':
        client.requestAction('smash');
        break;
      case 'KeyC':
        client.setHeld('parry', true);
        break;
      default:
        break;
    }
    if (!pointerLocked && !mobileMode && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(event.code)) {
      tryPointerLock();
    }
    applyKeyboardMove();
  };

  const onKeyUp = (event: KeyboardEvent) => {
    keys.delete(event.code);
    switch (event.code) {
      case 'Space':
        client.setHeld('jump', false);
        break;
      case 'ShiftLeft':
        client.setHeld('sprint', false);
        break;
      case 'ControlLeft':
        client.setHeld('crouch', false);
        break;
      case 'KeyC':
        client.setHeld('parry', false);
        break;
      default:
        break;
    }
    applyKeyboardMove();
  };

  const onPointerLockChange = () => {
    pointerLocked = document.pointerLockElement === canvas;
    // Do NOT pause the match when pointer lock is lost. Alt-tabbing, opening
    // the app switcher, or a phone touching its own controls must never freeze
    // a live PVP match (and two local browser windows can steal focus). Escape
    // still opens the pause menu explicitly in onKeyDown.
    wasPointerLocked = pointerLocked;
  };

  const onMouseMove = (event: MouseEvent) => {
    if (!active || paused || !pointerLocked || mobileMode) return;
    client.addLook(event.movementX || 0, event.movementY || 0, 0.0022);
  };

  const onMouseDown = (event: MouseEvent) => {
    if (!active || paused || mobileMode) return;
    if (!pointerLocked) {
      tryPointerLock();
      return;
    }
    if (event.button === 0) client.setHeld('laser', true);
    else if (event.button === 2) client.setHeld('beam', true);
    else if (event.button === 1) client.requestAction('melee');
  };

  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 0) client.setHeld('laser', false);
    else if (event.button === 2) client.setHeld('beam', false);
  };

  const onContextMenu = (event: Event) => event.preventDefault();

  const onBlur = () => {
    // Touch controls have explicit pointerup handlers; a phone browser may
    // blur when the app switcher opens without cancelling a held action. Do
    // not wipe touch state. Desktop keyboard state must clear to avoid stuck
    // keys when the player alt-tabs.
    if (mobileMode) return;
    keys.clear();
    client.clearHeld();
    client.setMove(0, 0);
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  canvas.addEventListener('contextmenu', onContextMenu);

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------
  const clock = new THREE.Clock();
  let fps = 60;
  let disposed = false;
  let elapsed = 0;
  let localWasAlive = true;
  let localDeathPos = new THREE.Vector3();
  let lastHudPhase = client.phase;
  const cameraTarget = new THREE.Vector3();
  const desiredCam = new THREE.Vector3();

  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  function localAnim(local: MoveState, self: PlayerSnapshot | null): { anim: Parameters<VillainRig['updateAnimation']>[0]['animState']; speed: number; alive: boolean } {
    const alive = !self || (self.state & 1) !== 0;
    const speed = Math.hypot(local.vx, local.vz);
    if (!alive) return { anim: 'fallen', speed: 0, alive };
    const action = client.lastAction;
    if (performance.now() - action.at < 320 && action.kind === 'melee') return { anim: 'melee_1', speed, alive };
    if (performance.now() - action.at < 420 && action.kind === 'smash') return { anim: 'melee_4_slam', speed, alive };
    if (performance.now() - action.at < 280 && action.kind === 'dodge') return { anim: 'roll', speed, alive };
    if (local.beamActive) return { anim: 'super_laser_fire', speed, alive };
    if (local.beamCharge > 0.05) return { anim: 'super_laser_charge', speed, alive };
    if (local.parryTimer > 0) return { anim: 'parry', speed, alive };
    if (local.flying) return { anim: speed > 24 ? 'fly_boost' : 'fly_cruise', speed, alive };
    if (speed > 0.6) return { anim: 'run', speed, alive };
    return { anim: 'idle', speed, alive };
  }

  function updateLocalAvatar(local: MoveState, dt: number, nowMs: number): void {
    const self = client.getSelfSnapshot();
    const alive = !self || (self.state & 1) !== 0;
    const info = localAnim(local, self);
    localRig.root.position.set(local.x, local.y, local.z);
    localRing.position.set(local.x, 0.04, local.z);
    localRing.visible = alive;
    (localRing.material as THREE.MeshBasicMaterial).color.setHex(playerColor(client.selfId || 1, client.config));
    if (!localWasAlive && alive) {
      spawnBeam(local.x, local.y, local.z, playerColor(client.selfId || 1, client.config));
      spawnRing(local.x, local.z, playerColor(client.selfId || 1, client.config), 0.3, 3.2);
    }
    if (localWasAlive && !alive) {
      localDeathPos.set(local.x, local.y, local.z);
      spawnRing(local.x, local.z, 0xff3d61, 0.4, 9);
    }
    localWasAlive = alive;

    localRig.updateAnimation({
      dt,
      elapsed,
      animState: info.anim,
      speed: info.speed,
      vx: local.vx,
      vy: local.vy,
      vz: local.vz,
      yaw: local.yaw,
      pitch: local.pitch,
      floorY: 0,
      grounded: local.grounded,
      chargePct: local.beamCharge,
      isGliding: false,
      isSonicBoom: info.speed > 34,
      isFirstPerson: false,
      isDriving: false,
      parryActive: local.parryTimer > 0,
      laserActive: false,
      meleeTimer: 0,
      isHealing: false,
      inSpace: true,
    });

    const eyeY = local.y + 1.5;
    const dirX = -Math.sin(local.yaw) * Math.cos(local.pitch);
    const dirY = Math.sin(local.pitch);
    const dirZ = -Math.cos(local.yaw) * Math.cos(local.pitch);
    const hitPoint = recentHitPoint.get(client.selfId);
    const target =
      hitPoint && hitPoint.until > nowMs
        ? new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z)
        : new THREE.Vector3(local.x + dirX * 55, eyeY + dirY * 55, local.z + dirZ * 55);
    const laserBit = (self?.state ?? 0) & 4;
    localRig.setLaserBeams(false, target, 0);
    if (laserBit) {
      localRig.setLaserBeams(true, target, 0.85);
    }
    if (local.beamCharge > 0.05 && !local.beamActive) {
      localRig.setSuperLaser('charge', target, local.beamCharge);
    } else if (local.beamActive) {
      localRig.setSuperLaser('fire', target, 1);
    } else {
      localRig.setSuperLaser('off', target, 0);
    }
  }

  function updateRemoteAvatars(dt: number, nowMs: number): void {
    const remotes = client.getRemotePlayers();
    const seen = new Set<number>();
    for (const remote of remotes) {
      seen.add(remote.id);
      const visual = ensureRemote(remote.id);
      const name = client.players.find((p) => p.id === remote.id)?.name ?? 'CEL';
      const team = remote.team;
      if (Math.abs(visual.labelHp - remote.hp) > 1 || visual.labelName !== name || visual.labelTeam !== team) {
        drawLabel(visual, name, Math.max(0, Math.round(remote.hp)), team);
      }
      visual.alive = remote.alive;
      visual.rig.root.visible = true;
      visual.ring.visible = remote.alive;
      visual.label.visible = remote.alive;
      if (!remote.alive) {
        visual.rig.root.visible = true;
        visual.ring.visible = false;
        visual.label.visible = false;
      }

      if (!Number.isFinite(visual.prevX)) {
        visual.prevX = remote.x;
        visual.prevZ = remote.z;
      }
      const dx = remote.x - visual.prevX;
      const dz = remote.z - visual.prevZ;
      if (dt > 0) visual.speed = Math.hypot(dx, dz) / Math.max(dt, 0.001);
      visual.prevX = remote.x;
      visual.prevZ = remote.z;

      visual.rig.root.position.set(remote.x, remote.y, remote.z);
      visual.ring.position.set(remote.x, 0.04, remote.z);
      (visual.ring.material as THREE.MeshBasicMaterial).color.setHex(remote.alive ? visual.color : 0x555555);
      (visual.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(elapsed * 3.2) * 0.2;
      visual.label.position.set(remote.x, remote.y + 2.85, remote.z);

      const animState = animStateFor(remote.anim, remote.alive);
      visual.rig.updateAnimation({
        dt,
        elapsed,
        animState,
        speed: visual.speed,
        vx: 0,
        vy: 0,
        vz: -visual.speed,
        yaw: remote.yaw,
        pitch: remote.pitch,
        floorY: 0,
        grounded: remote.grounded,
        chargePct: remote.beamCharge,
        isGliding: false,
        isSonicBoom: visual.speed > 34,
        isFirstPerson: false,
        isDriving: false,
        parryActive: remote.parry,
        laserActive: false,
        meleeTimer: 0,
        isHealing: false,
        inSpace: true,
      });

      const eyeY = remote.y + 1.5;
      const dirX = -Math.sin(remote.yaw) * Math.cos(remote.pitch);
      const dirY = Math.sin(remote.pitch);
      const dirZ = -Math.cos(remote.yaw) * Math.cos(remote.pitch);
      const hitPoint = recentHitPoint.get(remote.id);
      const target =
        hitPoint && hitPoint.until > nowMs
          ? new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z)
          : new THREE.Vector3(remote.x + dirX * 60, eyeY + dirY * 60, remote.z + dirZ * 60);
      if (remote.laser) visual.rig.setLaserBeams(true, target, 0.85);
      else visual.rig.setLaserBeams(false, target, 0);
      if (remote.beamFiring) visual.rig.setSuperLaser('fire', target, 1);
      else if (remote.beamCharge > 0.05) visual.rig.setSuperLaser('charge', target, remote.beamCharge);
      else visual.rig.setSuperLaser('off', target, 0);
    }
    for (const [id, visual] of remoteById) {
      if (seen.has(id)) continue;
      visual.rig.root.visible = false;
      visual.ring.visible = false;
      visual.label.visible = false;
      remoteById.delete(id);
      visual.playerId = 0;
    }
  }

  function updateVfx(dt: number): void {
    for (const p of impactPool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        p.material.opacity = 0;
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      p.vy -= 9 * dt;
      p.material.opacity = (1 - t) * 0.95;
      const s = p.baseScale * (0.4 + t * 1.6);
      p.sprite.scale.set(s, s, 1);
    }
    for (const ring of ringPool) {
      if (ring.life <= 0) continue;
      ring.life -= dt;
      if (ring.life <= 0) {
        ring.mesh.visible = false;
        ring.material.opacity = 0;
        continue;
      }
      const t = 1 - ring.life / ring.maxLife;
      const radius = ring.from + (ring.to - ring.from) * Math.sqrt(t);
      ring.mesh.scale.setScalar(radius);
      ring.mesh.position.y = ring.y;
      ring.material.opacity = (1 - t) * 0.85;
    }
    for (const beam of beamPool) {
      if (beam.life <= 0) continue;
      beam.life -= dt;
      if (beam.life <= 0) {
        beam.mesh.visible = false;
        beam.material.opacity = 0;
        continue;
      }
      const t = 1 - beam.life / beam.maxLife;
      beam.mesh.scale.set(1 - t * 0.5, 1 + t * 0.2, 1 - t * 0.5);
      beam.material.opacity = (1 - t) * 0.75;
    }
  }

  function updateCamera(dt: number, local: MoveState, alive: boolean): void {
    const yaw = local.yaw;
    const pitch = local.pitch;
    const cosP = Math.cos(pitch);
    const dist = local.flying ? 8.2 : 6.4;
    const shoulder = 0.55;

    if (!alive) {
      deathCameraPos.lerp(new THREE.Vector3(localDeathPos.x, localDeathPos.y + 4.5, localDeathPos.z + 7.5), 1 - Math.exp(-2.4 * dt));
      camera.position.copy(deathCameraPos);
      camera.lookAt(localDeathPos.x, localDeathPos.y + 0.7, localDeathPos.z);
      return;
    }

    const pivotX = local.x + Math.cos(yaw) * shoulder;
    const pivotY = local.y + 1.5;
    const pivotZ = local.z - Math.sin(yaw) * shoulder;
    desiredCam.set(
      pivotX + Math.sin(yaw) * cosP * dist,
      pivotY + 1.1 - Math.sin(pitch) * dist * 0.62,
      pivotZ + Math.cos(yaw) * cosP * dist,
    );
    desiredCam.y = Math.max(0.7, desiredCam.y);
    const damping = 1 - Math.exp(-12 * dt);
    camera.position.lerp(desiredCam, damping);
    cameraTarget.set(
      local.x - Math.sin(yaw) * 16,
      pivotY + Math.sin(pitch) * 12,
      local.z - Math.cos(yaw) * 16,
    );
    camera.lookAt(cameraTarget);
    camera.fov += ((local.flying ? 74 : 68) - camera.fov) * Math.min(1, dt * 4);
    camera.updateProjectionMatrix();
    if (trauma > 0.001) {
      const shake = trauma * trauma * 0.4;
      camera.position.x += (Math.random() - 0.5) * shake;
      camera.position.y += (Math.random() - 0.5) * shake;
      camera.rotation.z += (Math.random() - 0.5) * shake * 0.1;
      trauma = Math.max(0, trauma - dt * 2.4);
    }
  }

  function frame(): void {
    if (disposed) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, clock.getDelta());
    elapsed += dt;
    fps += (1 / Math.max(dt, 0.001) - fps) * 0.08;
    const nowMs = performance.now();

    client.update(dt, nowMs);
    const local = client.getLocalRenderState();
    const self = client.getSelfSnapshot();
    const alive = !self || (self.state & 1) !== 0;

    updateLocalAvatar(local, dt, nowMs);
    updateRemoteAvatars(dt, nowMs);
    updateVfx(dt);
    updateCamera(dt, local, alive);

    // Idle ambience
    const t = elapsed;
    platformTop.rotation.z = Math.sin(t * 0.04) * 0.02;
    beacon.rotation.y = t * 0.4;
    coreLight.intensity = 120 + Math.sin(t * 2.4) * 30;
    for (let i = 0; i < beaconRings.length; i += 1) {
      beaconRings[i].rotation.z = t * (0.5 + i * 0.16);
    }
    for (const shard of shards) {
      shard.rotation.x += dt * (shard.userData.spin ?? 0.2);
      shard.rotation.y += dt * 0.35;
      shard.position.y = (shard.userData.baseY ?? 4) + Math.sin(t * 0.8 + shard.position.x * 0.1) * 0.6;
    }
    dust.rotation.y = t * 0.01;
    rim.rotation.z = t * 0.06;

    renderer.render(scene, camera);

    if (lastHudPhase !== client.phase) {
      lastHudPhase = client.phase;
      if (client.phase === 'playing') trauma = Math.min(1, trauma + 0.35);
    }
  }
  requestAnimationFrame(frame);

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  return {
    dispose: () => {
      disposed = true;
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('contextmenu', onContextMenu);
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
      for (const visual of remotePool) {
        visual.rig.dispose();
        visual.ring.geometry.dispose();
        (visual.ring.material as THREE.Material).dispose();
        visual.labelTexture.dispose();
        (visual.label.material as THREE.Material).dispose();
      }
      localRig.dispose();
      localRing.geometry.dispose();
      localRingMat.dispose();
      for (const p of impactPool) {
        (p.sprite.material as THREE.Material).dispose();
      }
      for (const ring of ringPool) {
        ring.mesh.geometry.dispose();
        ring.material.dispose();
      }
      for (const beam of beamPool) {
        beam.mesh.geometry.dispose();
        beam.material.dispose();
      }
      glowTex.dispose();
      for (const item of disposables) item.dispose();
      textures.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) container.removeChild(renderer.domElement);
    },
    setActive: (value) => {
      active = value;
      if (!value) {
        client.clearHeld();
        client.setMove(0, 0);
        keys.clear();
      }
    },
    setPaused: (value) => {
      paused = value;
      client.setPaused(value);
      if (value) {
        keys.clear();
        client.clearHeld();
        client.setMove(0, 0);
      }
    },
    setMobileMode: (value) => {
      mobileMode = value;
      client.clearHeld();
      client.setMove(0, 0);
    },
    requestPointerLock: () => {
      tryPointerLock();
    },
    setMove: (x, y) => {
      if (!active || paused) return;
      mobileMoveX = x;
      mobileMoveY = y;
      client.setMove(x, y);
    },
    addLook: (dx, dy) => {
      if (!active || paused) return;
      client.addLook(dx, dy, 0.0026);
    },
    setHeld: (action, value) => {
      if (!active || paused) return;
      client.setHeld(action, value);
      if (action === 'parry' && value) client.requestAction('dodge');
    },
    toggleFlight: () => {
      if (!active || paused) return;
      client.toggleFlight();
    },
    action: (kind) => {
      if (!active || paused) return;
      client.requestAction(kind);
    },
    handleEvent,
    getStats: () => ({
      fps: Math.round(fps),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      remoteCount: remoteById.size,
      activeVfx: impactPool.filter((p) => p.life > 0).length + ringPool.filter((r) => r.life > 0).length,
      pixelRatio: renderer.getPixelRatio(),
      quality: lowPower ? 'low' : 'high',
      active,
      paused,
      mobileMode,
    }),
    isPointerLocked: () => pointerLocked,
  };
}
