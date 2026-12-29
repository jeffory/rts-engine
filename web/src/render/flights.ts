/** How fast shots fly on the screen, in metres per second, for eyes and ears alike. */

const BULLET = 260;
const SPEEDS: Readonly<Record<string, number>> = { spikes: 95, bone_lance: 95 };

export const speedOf = (weapon: string | undefined): number => SPEEDS[weapon ?? ""] ?? BULLET;
