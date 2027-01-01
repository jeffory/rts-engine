/** How fast shots fly on the screen, in metres per second, for eyes and ears alike. */

const BULLET = 260;
const BONE = 95;
const SPEEDS: Readonly<Record<string, number>> = {
  spikes: BONE,
  hive_spikes: BONE,
  quills: BONE,
  bone_lance: BONE,
};

export const speedOf = (weapon: string | undefined): number => SPEEDS[weapon ?? ""] ?? BULLET;
