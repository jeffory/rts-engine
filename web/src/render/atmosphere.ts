/** Low sun and dust: light, shadows, haze and sky colour. */

import * as THREE from "three";

export const SUN_DIRECTION = new THREE.Vector3(-58, 34, -34).normalize();
const HAZE = 0xc2ad90;
const HAZE_DENSITY = 0.0062;
/** From here outwards the haze thins, so zooming out does not white the map out. */
const HAZE_FULL_AT_M = 62;
const SHADOW_MAP = 4096;
/** Shadow sizes go up in steps, so zooming does not make edges crawl. */
const SHADOW_STEP_M = 12;
const SHADOW_DEPTH_M = 260;

export class Atmosphere {
  readonly #scene: THREE.Scene;
  readonly #sun = new THREE.DirectionalLight(0xffd3a3, 4.4);
  readonly #haze = new THREE.FogExp2(HAZE, HAZE_DENSITY);
  readonly #toLight = new THREE.Matrix4();
  readonly #fromLight = new THREE.Matrix4();
  readonly #corner = new THREE.Vector3();
  readonly #centre = new THREE.Vector3();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.#scene = scene;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;

    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.#sun.shadow.bias = -0.00004;
    this.#sun.shadow.normalBias = 0.02;
    scene.add(this.#sun, this.#sun.target, new THREE.HemisphereLight(0xcbb592, 0x5e4530, 0.85));
    scene.fog = this.#haze;
    scene.background = new THREE.Color(HAZE);
    scene.environment = skyLight(renderer);
    scene.environmentIntensity = 0.35;

    this.#toLight.lookAt(SUN_DIRECTION, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    this.#fromLight.copy(this.#toLight);
    this.#toLight.invert();
  }

  /** Fits the shadows to what the camera can see of the ground. */
  follow(lens: THREE.PerspectiveCamera, target: THREE.Vector3): void {
    const distance = lens.position.distanceTo(target);
    this.#haze.density = HAZE_DENSITY * Math.min(1, HAZE_FULL_AT_M / distance);

    const furthest = distance * 2.1;
    const bounds = new THREE.Box2();
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const ray = this.#corner.set(x, y, 0.5).unproject(lens).sub(lens.position).normalize();
      const toGround = ray.y < 0 ? (target.y - lens.position.y) / ray.y : furthest;
      const seen = ray.multiplyScalar(Math.min(toGround, furthest)).add(lens.position);
      seen.applyMatrix4(this.#toLight);
      bounds.expandByPoint(new THREE.Vector2(seen.x, seen.y));
    }
    const size = bounds.getSize(new THREE.Vector2());
    // Room for things that stand above the ground plane and lean into view.
    const half = Math.ceil((Math.max(size.x, size.y) / 2 + 8) / SHADOW_STEP_M) * SHADOW_STEP_M;
    // Moving by whole shadow pixels keeps shadow edges still while panning.
    const pixel = (2 * half) / SHADOW_MAP;
    const middle = bounds.getCenter(new THREE.Vector2());
    this.#centre.copy(target).applyMatrix4(this.#toLight);
    this.#centre.x = Math.round(middle.x / pixel) * pixel;
    this.#centre.y = Math.round(middle.y / pixel) * pixel;
    this.#centre.applyMatrix4(this.#fromLight);

    this.#sun.target.position.copy(this.#centre);
    this.#sun.position
      .copy(SUN_DIRECTION)
      .multiplyScalar(SHADOW_DEPTH_M / 2)
      .add(this.#centre);
    const camera = this.#sun.shadow.camera;
    if (camera.right !== half) {
      Object.assign(camera, { left: -half, right: half, top: half, bottom: -half });
      Object.assign(camera, { near: 1, far: SHADOW_DEPTH_M });
      camera.updateProjectionMatrix();
    }
  }

  /** Leaves out the haze, for looking at the whole map in tests. */
  set clear(on: boolean) {
    this.#scene.fog = on ? null : this.#haze;
  }
}

/** Soft light from a sky that is grey overhead and warm at the horizon. */
function skyLight(renderer: THREE.WebGLRenderer): THREE.Texture {
  const dome = new THREE.SphereGeometry(50, 24, 16);
  const [overhead, horizon] = [new THREE.Color(0x9aa3a6), new THREE.Color(0xd9b68a)];
  const heights = dome.getAttribute("position");
  const colours = new Float32Array(heights.count * 3);
  const colour = new THREE.Color();
  for (let i = 0; i < heights.count; i++) {
    const y = heights.getY(i);
    colour.lerpColors(horizon, overhead, THREE.MathUtils.clamp(y / 40, 0, 1));
    if (y < -4) colour.multiplyScalar(0.25);
    colour.toArray(colours, i * 3);
  }
  dome.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(new THREE.Scene().add(new THREE.Mesh(dome, material)));
  generator.dispose();
  dome.dispose();
  material.dispose();
  return texture;
}
