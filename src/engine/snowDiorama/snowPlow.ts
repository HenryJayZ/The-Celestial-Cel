import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlowTexture } from './dioramaTextures';

export interface PlowInput {
  throttle: number;
  steer: number;
  brake: boolean;
  boost: boolean;
}

export interface PlowState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  moved: number;
}

export interface SnowPlowRig {
  group: THREE.Group;
  state: PlowState;
  update: (
    dt: number,
    time: number,
    input: PlowInput,
    obstacles: Float32Array,
    innerRadius: number,
    outerRadius: number,
  ) => PlowState;
  reset: () => void;
}

const START_X = 0.2;
const START_Z = 12.7;
const START_YAW = Math.PI * 0.5;
const MAX_FORWARD = 4.5;
const MAX_REVERSE = 2.2;
const ACCEL = 5.4;
const REVERSE_ACCEL = 3.4;
const BRAKE = 8.5;
const DRAG = 1.15;
const TURN_RATE = 1.55;

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('Snowplow geometry merge failed');
  for (const part of parts) part.dispose();
  return merged;
}

export function createSnowPlow(): SnowPlowRig {
  const group = new THREE.Group();
  group.name = 'snowplow';
  group.position.set(START_X, 0, START_Z);
  group.rotation.y = START_YAW;
  group.scale.setScalar(1.28);

  const bodyRig = new THREE.Group();
  group.add(bodyRig);

  const orange = new THREE.MeshStandardMaterial({ color: 0xe4633c, roughness: 0.52, metalness: 0.22 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1f242e, roughness: 0.86, metalness: 0.18 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc3cedb, roughness: 0.34, metalness: 0.68 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x8fd3f2,
    emissive: 0x2f7da8,
    emissiveIntensity: 0.75,
    roughness: 0.16,
    metalness: 0.2,
  });
  const snow = new THREE.MeshStandardMaterial({ color: 0xeff7ff, roughness: 0.85 });
  const warmEmissive = new THREE.MeshBasicMaterial({ color: 0xffe6b0, toneMapped: false });
  const amberEmissive = new THREE.MeshBasicMaterial({ color: 0xffb454, toneMapped: false });

  // Treads / tracks.
  const treadParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const tread = new THREE.BoxGeometry(0.34, 0.4, 1.95);
    tread.translate(side * 0.62, 0.22, 0);
    treadParts.push(tread);
    for (let i = 0; i < 4; i++) {
      const roller = new THREE.CylinderGeometry(0.14, 0.14, 0.38, 8);
      roller.rotateZ(Math.PI / 2);
      roller.translate(side * 0.62, 0.18, -0.72 + i * 0.48);
      treadParts.push(roller);
    }
    const fender = new THREE.BoxGeometry(0.42, 0.1, 2.0);
    fender.translate(side * 0.62, 0.47, 0);
    treadParts.push(fender);
  }
  const treads = new THREE.Mesh(mergeParts(treadParts), dark);
  bodyRig.add(treads);

  // Chassis + engine hood.
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.34, 1.82), dark);
  chassis.position.set(0, 0.58, -0.02);
  bodyRig.add(chassis);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.56, 0.82), orange);
  hood.position.set(0, 0.98, 0.48);
  bodyRig.add(hood);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.3, 0.24), steel);
  nose.position.set(0, 0.82, 0.93);
  bodyRig.add(nose);

  // Cab with lit glass and snow-capped roof.
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.62, 0.86), orange);
  cab.position.set(0, 1.05, -0.32);
  bodyRig.add(cab);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.38, 0.06), glass);
  windshield.position.set(0, 1.14, 0.115);
  bodyRig.add(windshield);
  const sideGlassL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.52), glass);
  sideGlassL.position.set(-0.51, 1.12, -0.34);
  bodyRig.add(sideGlassL);
  const sideGlassR = sideGlassL.clone();
  sideGlassR.position.x = 0.51;
  bodyRig.add(sideGlassR);
  const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.1, 0.9), snow);
  roofSnow.position.set(0, 1.41, -0.32);
  bodyRig.add(roofSnow);

  // V-blade, angled so it reads as a real plow from the isometric camera.
  const bladeParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.BoxGeometry(1.24, 0.72, 0.12);
    wing.rotateY(side * -0.36);
    wing.translate(side * 0.55, 0.52, 1.16 + (side === 1 ? 0.07 : 0));
    bladeParts.push(wing);
  }
  const bladeLip = new THREE.BoxGeometry(2.2, 0.09, 0.18);
  bladeLip.translate(0, 0.16, 1.28);
  bladeParts.push(bladeLip);
  const blade = new THREE.Mesh(mergeParts(bladeParts), steel);
  bodyRig.add(blade);

  const supportParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.BoxGeometry(0.1, 0.1, 0.95);
    arm.rotateY(side * -0.22);
    arm.translate(side * 0.42, 0.48, 0.78);
    supportParts.push(arm);
  }
  const supports = new THREE.Mesh(mergeParts(supportParts), dark);
  bodyRig.add(supports);

  // Lights: headlight housings plus a soft glowing cone pair.
  const lightsParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const lamp = new THREE.BoxGeometry(0.17, 0.14, 0.08);
    lamp.translate(side * 0.4, 0.94, 1.0);
    lightsParts.push(lamp);
  }
  const lights = new THREE.Mesh(mergeParts(lightsParts), warmEmissive);
  bodyRig.add(lights);

  const beamParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const cone = new THREE.ConeGeometry(0.75, 7.2, 16, 1, true);
    cone.rotateX(Math.PI / 2);
    cone.translate(side * 0.4, 0.94, 4.55);
    beamParts.push(cone);
  }
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe4ae,
    transparent: true,
    opacity: 0.075,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beams = new THREE.Mesh(mergeParts(beamParts), beamMat);
  bodyRig.add(beams);

  // Rear exhaust and rotating amber beacon.
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.9, 6), dark);
  exhaust.position.set(-0.42, 1.5, -0.72);
  bodyRig.add(exhaust);
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.09, 10), dark);
  beaconBase.position.set(0, 1.48, -0.3);
  bodyRig.add(beaconBase);
  const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.13, 0.2), amberEmissive);
  beacon.position.set(0, 1.58, -0.3);
  bodyRig.add(beacon);
  const beaconGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createGlowTexture(64),
      color: 0xffb15a,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  beaconGlow.position.set(0, 1.6, -0.3);
  beaconGlow.scale.setScalar(1.7);
  bodyRig.add(beaconGlow);

  // Soft grounded shadow (no real-time shadow maps in the diorama).
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1.55, 24),
    new THREE.MeshBasicMaterial({
      color: 0x06101e,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.09;
  shadow.renderOrder = 1;
  group.add(shadow);

  // One spot light gives the blade a believable warm pool of light.
  const headlight = new THREE.SpotLight(0xffdba4, 22, 17, 0.62, 0.85, 1.55);
  headlight.position.set(0, 1.15, 0.6);
  const headlightTarget = new THREE.Object3D();
  headlightTarget.position.set(0, 0.2, 7.2);
  bodyRig.add(headlight);
  bodyRig.add(headlightTarget);
  headlight.target = headlightTarget;

  const state: PlowState = {
    x: START_X,
    z: START_Z,
    yaw: START_YAW,
    speed: 0,
    moved: 0,
  };

  const reset = (): void => {
    state.x = START_X;
    state.z = START_Z;
    state.yaw = START_YAW;
    state.speed = 0;
    state.moved = 0;
    group.position.set(START_X, 0, START_Z);
    group.rotation.y = START_YAW;
    bodyRig.rotation.set(0, 0, 0);
  };

  const update = (
    dt: number,
    time: number,
    input: PlowInput,
    obstacles: Float32Array,
    innerRadius: number,
    outerRadius: number,
  ): PlowState => {
    const throttle = Math.max(-1, Math.min(1, input.throttle));
    let steer = Math.max(-1, Math.min(1, input.steer));
    if (input.boost) steer *= 1.15;

    const speedRatio = Math.min(1, Math.abs(state.speed) / MAX_FORWARD);
    const steeringGrip = 0.32 + speedRatio * 0.78;
    const reversing = state.speed < -0.1;
    state.yaw += steer * TURN_RATE * steeringGrip * dt * (reversing ? -1 : 1);

    if (input.brake) {
      state.speed += Math.sign(-state.speed) * Math.min(Math.abs(state.speed), BRAKE * dt);
    } else if (throttle > 0.01) {
      state.speed = Math.min(MAX_FORWARD * (input.boost ? 1.06 : 1), state.speed + ACCEL * throttle * dt);
    } else if (throttle < -0.01) {
      state.speed = Math.max(-MAX_REVERSE, state.speed + REVERSE_ACCEL * throttle * dt);
    } else {
      const drop = Math.min(Math.abs(state.speed), DRAG * dt);
      state.speed -= Math.sign(state.speed) * drop;
    }

    const fx = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    let nx = state.x + fx * state.speed * dt;
    let nz = state.z + fz * state.speed * dt;

    const radius = Math.hypot(nx, nz);
    if (radius > outerRadius) {
      const k = outerRadius / radius;
      nx *= k;
      nz *= k;
      state.speed *= 0.35;
    } else if (radius < innerRadius) {
      const k = innerRadius / Math.max(0.0001, radius);
      nx *= k;
      nz *= k;
      state.speed *= 0.35;
    }

    let hit = false;
    for (let i = 0; i < obstacles.length; i += 3) {
      const ox = obstacles[i];
      const oz = obstacles[i + 1];
      const or = obstacles[i + 2] + 0.52;
      const dx = nx - ox;
      const dz = nz - oz;
      if (dx * dx + dz * dz < or * or) {
        hit = true;
        break;
      }
    }
    if (hit) {
      nx = state.x;
      nz = state.z;
      state.speed *= -0.08;
    }

    const dxTotal = nx - state.x;
    const dzTotal = nz - state.z;
    state.moved = Math.hypot(dxTotal, dzTotal);
    state.x = nx;
    state.z = nz;

    group.position.set(state.x, 0, state.z);
    group.rotation.y = state.yaw;

    // Suspension lean + rumble makes the little plow feel physical.
    const speedNorm = state.speed / MAX_FORWARD;
    bodyRig.rotation.z = THREE.MathUtils.lerp(bodyRig.rotation.z, -steer * 0.055 * steeringGrip, dt * 10);
    bodyRig.rotation.x = THREE.MathUtils.lerp(bodyRig.rotation.x, -speedNorm * 0.035, dt * 8);
    bodyRig.position.y = Math.sin(time * 11.5) * 0.012 * speedRatio;

    beacon.rotation.y = time * 5.2;
    beaconGlow.material.opacity = 0.5 + Math.sin(time * 6.4) * 0.22;
    headlight.intensity = 20 + speedNorm * 8;

    return state;
  };

  return { group, state, update, reset };
}
