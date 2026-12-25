/**
 * Milestone 1 view: entities as plain markers on a flat plane. It exists to
 * prove the path from worker to screen. Milestone 2 replaces the ground.
 */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";

const MAX_ENTITIES = 1024;
const TEAM_COLOURS = [0x4d8b9d, 0xb0452f] as const;

export interface CameraPose {
  /** Point on the ground the camera looks at, in metres. */
  x: number;
  z: number;
  distance: number;
  /** Degrees around the vertical axis. */
  heading: number;
  /** Degrees above the horizon. */
  pitch: number;
}

export class View {
  camera: CameraPose = { x: 128, z: 128, distance: 260, heading: 0, pitch: 55 };

  readonly #renderer: THREE.WebGLRenderer;
  readonly #scene = new THREE.Scene();
  readonly #lens = new THREE.PerspectiveCamera(38, 1, 1, 1000);
  readonly #markers: THREE.InstancedMesh;
  readonly #matrix = new THREE.Matrix4();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));
  #ground: THREE.Object3D | undefined;

  constructor(container: HTMLElement) {
    this.#renderer = new THREE.WebGLRenderer({ antialias: true });
    container.append(this.#renderer.domElement);
    this.#scene.background = new THREE.Color(0x2a2721);
    const sun = new THREE.DirectionalLight(0xffe2bd, 2.6);
    sun.position.set(-60, 80, -40);
    this.#scene.add(sun, new THREE.HemisphereLight(0xcfc6b4, 0x4a3f31, 1.4));

    const marker = new THREE.CapsuleGeometry(0.45, 0.9, 3, 8).translate(0, 0.9, 0);
    const material = new THREE.MeshLambertMaterial();
    this.#markers = new THREE.InstancedMesh(marker, material, MAX_ENTITIES);
    this.#markers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.#markers.frustumCulled = false;
    this.#markers.count = 0;
    this.#scene.add(this.#markers);

    new ResizeObserver(() => this.#resize(container)).observe(container);
    this.#resize(container);
  }

  setMap(size: number): void {
    if (this.#ground) this.#scene.remove(this.#ground);
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x8d7e66 }),
    );
    const grid = new THREE.GridHelper(size, size / 32, 0x5f5444, 0x75684f);
    grid.position.y = 0.02;
    this.#ground = new THREE.Group().add(plane, grid);
    this.#ground.position.set(size / 2, 0, size / 2);
    this.#scene.add(this.#ground);
  }

  /** `sizes` is the marker scale for each unit kind number. */
  render(frame: Frame, sizes: readonly number[]): void {
    const count = Math.min(frame.count, MAX_ENTITIES);
    for (let i = 0; i < count; i++) {
      const packed = frame.packed[i] ?? 0;
      const size = sizes[packed & 0xffff] ?? 1;
      this.#matrix.makeScale(size, size, size);
      this.#matrix.setPosition(frame.x[i] ?? 0, 0, frame.z[i] ?? 0);
      this.#markers.setMatrixAt(i, this.#matrix);
      const colour = this.#colours[(packed >>> 16) % this.#colours.length];
      if (colour) this.#markers.setColorAt(i, colour);
    }
    this.#markers.count = count;
    this.#markers.instanceMatrix.needsUpdate = true;
    if (this.#markers.instanceColor) this.#markers.instanceColor.needsUpdate = true;
    this.#aim();
    this.#renderer.render(this.#scene, this.#lens);
  }

  #aim(): void {
    const { x, z, distance, heading, pitch } = this.camera;
    const [h, p] = [THREE.MathUtils.degToRad(heading), THREE.MathUtils.degToRad(pitch)];
    const flat = Math.cos(p) * distance;
    this.#lens.position.set(x + Math.sin(h) * flat, Math.sin(p) * distance, z + Math.cos(h) * flat);
    this.#lens.lookAt(x, 0, z);
  }

  #resize(container: HTMLElement): void {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    this.#renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.#renderer.setSize(width, height);
    this.#lens.aspect = width / height;
    this.#lens.updateProjectionMatrix();
  }
}
