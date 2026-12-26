/** The speaker at the upper right, with a slider that opens. */

import type { Volume } from "../audio/volume.ts";
import { make, makeButton, press } from "./dom.ts";
import { Flap } from "./flap.ts";
import { hint } from "./key-hint.ts";

export function volumeMark(volume: Volume): HTMLElement {
  const flap = new Flap("Sound", "speaker", "sound");
  const slider = make("input");
  Object.assign(slider, { type: "range", min: 0, max: 100, step: 1 });
  const share = make("output");
  const mute = makeButton("mute", "Mute", hint("sound"));
  flap.panel.classList.add("volume");
  flap.panel.append(make("label", "", "Volume", slider), share, mute);

  const show = () => {
    const silent = volume.muted || volume.volume === 0;
    slider.valueAsNumber = volume.volume;
    slider.style.setProperty("--h", `${volume.volume}%`);
    share.textContent = `${volume.volume}%`;
    flap.panel.classList.toggle("silent", silent);
    press(mute, volume.muted);
    flap.picture = silent ? "muted" : "speaker";
  };
  volume.watch(show);
  show();

  mute.addEventListener("click", () => volume.change({ muted: !volume.muted }));
  // Whoever moves the slider wants to hear something.
  slider.addEventListener("input", () => {
    volume.change({ volume: slider.valueAsNumber, muted: false });
  });
  // Otherwise the arrow keys would go on moving it, and not the camera.
  slider.addEventListener("pointerup", () => setTimeout(() => slider.blur()));
  return flap.element;
}
