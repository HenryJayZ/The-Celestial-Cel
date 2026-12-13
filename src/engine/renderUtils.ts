import * as THREE from 'three';

/**
 * Set a culled entity group's visibility and freeze its entire transform tree
 * while hidden. Three.js updates matrices for invisible objects too, which is
 * wasted work for the hundreds of off-screen vehicles, pedestrians and enemies.
 * Transitions are cheap; per-frame checks are property comparisons only.
 */
export function setCulledGroupVisible(group: THREE.Object3D, visible: boolean): void {
  if (group.visible === visible && group.userData.matrixActive === visible) return;
  group.visible = visible;
  group.userData.matrixActive = visible;
  group.traverse((obj) => {
    obj.matrixAutoUpdate = visible;
    obj.matrixWorldNeedsUpdate = true;
  });
}
