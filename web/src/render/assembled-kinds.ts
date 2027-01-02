/** All buildings that are put together from parts of their own. */

import type { Design } from "./guild-kit.ts";
import { GUILD } from "./guild-parts.ts";
import { HOIST } from "./hoist-parts.ts";
import { LANDING_PAD } from "./landing-pad-parts.ts";
import { ROOST } from "./roost-parts.ts";

export type AssembledKind = keyof typeof GUILD | "hoist" | "landing_pad" | "roost";

export const DESIGNS: Readonly<Record<AssembledKind, Design>> = {
  ...GUILD,
  hoist: HOIST,
  landing_pad: LANDING_PAD,
  roost: ROOST,
};
