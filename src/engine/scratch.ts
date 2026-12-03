import * as THREE from 'three';

/**
 * Pre-allocated Zero-GC scratch objects shared across physics, animation,
 * and rendering loops to keep frame times rock-solid.
 */
export const Scratch = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  v5: new THREE.Vector3(),
  v6: new THREE.Vector3(),
  up: new THREE.Vector3(0, 1, 0),
  fwd: new THREE.Vector3(0, 0, -1),
  right: new THREE.Vector3(1, 0, 0),
  q1: new THREE.Quaternion(),
  q2: new THREE.Quaternion(),
  e1: new THREE.Euler(0, 0, 0, 'YXZ'),
  m1: new THREE.Matrix4(),
  c1: new THREE.Color(),
  dummy: new THREE.Object3D(),
};
