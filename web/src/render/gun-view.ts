/** A ring over each gun that is being set up or packed up. */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import { Gun, gunIn, gunUpIn, ownerIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { WhereDrawn } from "./trench-places.ts";

const MOST_RINGS = 256;
/** In pixels of the page: across, and how far above the health of the squad. */
const [RING, GAP] = [30, 16];
const HEADROOM_M = 2.4;
/** The same gold as over what is being built, and paler while packing up. */
const [SETTING_UP, PACKING_UP] = [0xf0c35a, 0xd8d2c2];

export class GunView {
  readonly object: THREE.InstancedMesh;
  readonly #page = new THREE.Vector2(1, 1);
  readonly #ground: TerrainField;
  readonly #player: number;

  constructor(ground: TerrainField, player: number) {
    this.#ground = ground;
    this.#player = player;
    const shape = new THREE.PlaneGeometry(2, 2);
    this.object = new THREE.InstancedMesh(shape, ringMaterial(this.#page), MOST_RINGS);
    prepareInstances(this.object);
    this.object.renderOrder = 101;
  }

  /** Guns with a ring over them now. */
  get rings(): number {
    return this.object.count;
  }

  /** `size` is that of the page and `ratio` the real pixels in each of its own. */
  update(
    frame: Frame,
    lens: THREE.PerspectiveCamera,
    size: { width: number; height: number },
    ratio: number,
    whereDrawn: WhereDrawn,
  ): void {
    this.#page.set(size.width * ratio, size.height * ratio);
    this.object.count = 0;
    for (let i = 0; i < frame.count; i++) {
      const state = frame.state[i] ?? 0;
      const gun = gunIn(state);
      if (gun === Gun.packed || gun === Gun.ready) continue;
      if (ownerIn(frame.packed[i] ?? 0) !== this.#player) continue;
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      const at = whereDrawn(frame.ids[i] ?? -1) ?? { x, y: this.#ground.heightAt(x, z), z };
      this.#ring(at, gunUpIn(state), gun === Gun.settingUp ? SETTING_UP : PACKING_UP, lens, ratio);
    }
    uploadInstances(this.object);
  }

  #ring(
    { x, y, z }: { x: number; y: number; z: number },
    done: number,
    hex: number,
    lens: THREE.PerspectiveCamera,
    ratio: number,
  ): void {
    const mesh = this.object;
    if (mesh.count === MOST_RINGS) return;
    point.set(x, y + HEADROOM_M, z).project(lens);
    if (point.z > 1) return;
    const [left, top] = [((point.x + 1) / 2) * this.#page.x, ((1 - point.y) / 2) * this.#page.y];
    const radius = Math.round((RING * ratio) / 2);
    const middle = Math.round(top - GAP * ratio) - radius;
    // How far it has come goes along as the third scale.
    matrix.makeScale(radius, radius, done).setPosition(Math.round(left), middle, 0);
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count, colour.setHex(hex));
    mesh.count++;
  }
}

const point = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const colour = new THREE.Color();

/** A dark plate with a ring that fills clockwise, and in it a gun on two legs. */
function ringMaterial(page: THREE.Vector2): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { page: { value: page } },
    vertexShader: `
      uniform vec2 page;
      varying vec2 vAt;
      varying float vDone;
      varying vec3 vColour;
      void main() {
        vec4 at = instanceMatrix * vec4(position.xy, 0.0, 1.0);
        gl_Position = vec4(at.x / page.x * 2.0 - 1.0, 1.0 - at.y / page.y * 2.0, 0.0, 1.0);
        // Down the page is down in the picture.
        vAt = vec2(position.x, -position.y);
        vDone = instanceMatrix[2][2];
        vColour = instanceColor;
      }`,
    fragmentShader: `
      varying vec2 vAt;
      varying float vDone;
      varying vec3 vColour;
      float line(vec2 a, vec2 b) {
        vec2 ab = b - a;
        float along = clamp(dot(vAt - a, ab) / dot(ab, ab), 0.0, 1.0);
        return length(vAt - a - ab * along);
      }
      void main() {
        float out_ = length(vAt);
        float soft = fwidth(out_);
        float plate = 1.0 - smoothstep(1.0 - soft, 1.0, out_);
        float ring = 1.0 - smoothstep(0.11 - soft, 0.11 + soft, abs(out_ - 0.79));
        float turn = fract(atan(vAt.x, vAt.y) / 6.2831853);
        vec3 track = vec3(0.103, 0.077, 0.044);
        vec3 dark = vec3(0.0103, 0.008, 0.0056);
        vec3 pale = vec3(0.93, 0.84, 0.63);
        float legs = min(line(vec2(0.0, 0.1), vec2(-0.26, -0.36)), line(vec2(0.0, 0.1), vec2(0.26, -0.36)));
        float gun = min(legs, line(vec2(-0.4, 0.2), vec2(0.4, 0.2)) - 0.03);
        float drawn = 1.0 - smoothstep(0.075 - soft, 0.075 + soft, gun);
        vec3 paint = mix(dark, mix(track, vColour, step(turn, vDone)), ring);
        paint = mix(paint, pale, drawn);
        float alpha = plate * mix(0.82, 1.0, max(ring, drawn));
        gl_FragColor = vec4(paint, alpha);
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
}
