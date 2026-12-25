/**
 * Meshes that draw many coloured copies of one shape, refilled as things move.
 *
 * They stay in the scene while empty. Three.js compiles a shader when it first
 * comes across a visible mesh, which takes longer than a frame. This way that
 * happens while the page loads, and not when the first tank drives into view.
 */

import * as THREE from "three";

export function prepareInstances(mesh: THREE.InstancedMesh): void {
  const capacity = mesh.instanceMatrix.count;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Having colours or not makes a difference to the shader.
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  // The bounds would have to be worked out again after every change.
  mesh.frustumCulled = false;
  mesh.count = 0;
}

/** Call when the copies have been filled in. */
export function uploadInstances(mesh: THREE.InstancedMesh): void {
  if (mesh.count === 0) return;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
