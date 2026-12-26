/** Makes the lumps of the smoke once, next to everything else that is loaded. */

import { lumps } from "./lumps.ts";

const made = lumps();
postMessage(made, { transfer: [made.buffer] });
