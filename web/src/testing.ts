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
    },
    squad: {
      members: 3,
      movement: "foot",
      speed_cm_s: 400,
      accel_cm_s2: 1600,
      turn_deg_s: 540,
      radius_cm: 35,
      spacing_cm: 150,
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
