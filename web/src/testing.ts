/** Unit data for tests, so that balancing the real units breaks none of them. */

import { joinData } from "./sim/module.ts";

export const TEST_FILES = {
  units: JSON.stringify({
    sappers: {
      members: 3,
      movement: "foot",
      speed_cm_s: 400,
      accel_cm_s2: 1600,
      turn_deg_s: 540,
      radius_cm: 35,
      spacing_cm: 150,
      digs_cm_s: 40,
      can_build: true,
      health: 100,
      uses_cover: true,
      suppressible: true,
      weapons: [["rifle", 3]],
    },
    squad: {
      can_garrison: true,
      members: 3,
      movement: "foot",
      speed_cm_s: 400,
      accel_cm_s2: 1600,
      turn_deg_s: 540,
      radius_cm: 35,
      spacing_cm: 150,
      health: 100,
      uses_cover: true,
      suppressible: true,
      weapons: [["rifle", 3]],
    },
    truck: {
      members: 1,
      movement: "wheels",
      steers: true,
      speed_cm_s: 1000,
      accel_cm_s2: 700,
      turn_deg_s: 150,
      radius_cm: 150,
      spacing_cm: 400,
      health: 300,
      armour: 5,
    },
  }),
  structures: JSON.stringify({
    hut: {
      width_cm: 400,
      depth_cm: 400,
      height_cm: 210,
      health: 400,
      armour: 50,
      build_s: 20,
      protection_percent: 80,
      port_height_cm: 120,
      port_arc_deg: 90,
      ports: [{ side: "front" }, { side: "left", offset_cm: 50 }, { side: "right" }],
    },
  }),
  weapons: JSON.stringify({
    rifle: {
      range_cm: 5000,
      near_percent: 60,
      far_percent: 20,
      reload_ms: 1000,
      damage: 30,
      penetration: 10,
      suppression: 20,
    },
    mortar: {
      range_cm: 9000,
      near_percent: 100,
      far_percent: 100,
      reload_ms: 4000,
      damage: 100,
      penetration: 20,
      blast: { radius_cm: 400, crater_radius_cm: 200, crater_depth_cm: 60, cover_percent: 50 },
      lob: { shell_cm_s: 3000, scatter_cm: 100 },
    },
  }),
  movement: JSON.stringify({
    foot: {
      max_step_cm: 110,
      climb_step_cm: 260,
      climb_cost_cm: 220,
      trench_speed_percent: 85,
      clearance_m: 0,
    },
    wheels: {
      max_step_cm: 65,
      climb_step_cm: 0,
      climb_cost_cm: 0,
      trench_speed_percent: 100,
      clearance_m: 1,
    },
  }),
};

export const TEST_DATA = joinData(TEST_FILES);
