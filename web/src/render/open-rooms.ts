/**
 * Leaves out the ground inside structures without a roof. Their floor is as
 * high as the ground below is on average, so on a slope that would stick out of
 * the planks. The mesh of the ground is too coarse to end at a wall.
 */

import * as THREE from "three";

/** With more than that open, the ground may stick out of the floor of some. */
const MOST = 8;
/** The planks end here, a little before the middle of the walls. */
const WALLS_M = 0.2;

export interface Room {
  x: number;
  z: number;
  heading: number;
  halfWidth: number;
  halfDepth: number;
}

export class OpenRooms {
  readonly uniforms = {
    roomCount: { value: 0 },
    /** Its middle, then which way its right side is. */
    roomAt: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) },
    roomHalf: { value: Array.from({ length: MOST }, () => new THREE.Vector2()) },
  };

  show(rooms: readonly Room[]): void {
    const { roomCount, roomAt, roomHalf } = this.uniforms;
    roomCount.value = Math.min(MOST, rooms.length);
    rooms.slice(0, MOST).forEach(({ x, z, heading, halfWidth, halfDepth }, i) => {
      roomAt.value[i]?.set(x, z, Math.cos(heading), Math.sin(heading));
      roomHalf.value[i]?.set(halfWidth - WALLS_M, halfDepth - WALLS_M);
    });
  }

  /** The same as `ROOM_FUNCTIONS` has it. */
  isIn(x: number, z: number): boolean {
    const { roomCount, roomAt, roomHalf } = this.uniforms;
    return roomAt.value.slice(0, roomCount.value).some((at, i) => {
      const [dx, dz, half] = [x - at.x, z - at.y, roomHalf.value[i]];
      const [right, back] = [dx * at.z + dz * at.w, dz * at.z - dx * at.w];
      return half !== undefined && Math.abs(right) < half.x && Math.abs(back) < half.y;
    });
  }
}

export const ROOM_FUNCTIONS = /* glsl */ `
uniform int roomCount;
uniform vec4 roomAt[${MOST}];
uniform vec2 roomHalf[${MOST}];
bool inOpenRoom(vec2 place) {
  for (int i = 0; i < roomCount; i++) {
    vec2 away = place - roomAt[i].xy, right = roomAt[i].zw;
    vec2 at = vec2(dot(away, right), away.y * right.x - away.x * right.y);
    if (all(lessThan(abs(at), roomHalf[i]))) return true;
  }
  return false;
}`;
