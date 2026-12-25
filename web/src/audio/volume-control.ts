/** A speaker at the top right with a slider that opens. */

import { icon } from "../icons.ts";
import type { Volume } from "./volume.ts";

export function showVolumeControl(volume: Volume): void {
  const root = document.createElement("section");
  const button = document.createElement("button");
  const panel = document.createElement("div");
  const slider = document.createElement("input");
  const mute = document.createElement("button");
  const label = document.createElement("label");
  root.id = "sound";
  for (const each of [button, mute]) each.type = "button";
  button.setAttribute("aria-label", "Sound");
  Object.assign(slider, { type: "range", min: 0, max: 100, step: 1 });
  mute.textContent = "Mute (M)";
  label.append("Volume", slider);
  panel.append(label, mute);
  root.append(panel, button);

  const open = (on: boolean) => {
    panel.hidden = !on;
    button.setAttribute("aria-expanded", String(on));
  };
  const show = () => {
    slider.valueAsNumber = volume.volume;
    mute.setAttribute("aria-pressed", String(volume.muted));
    button.replaceChildren(icon(volume.muted || volume.volume === 0 ? "muted" : "speaker"));
  };
  open(false);
  show();
  volume.watch(show);
  document.body.append(root);

  button.addEventListener("click", () => open(Boolean(panel.hidden)));
  mute.addEventListener("click", () => volume.change({ muted: !volume.muted }));
  // Whoever moves the slider wants to hear something.
  slider.addEventListener("input", () =>
    volume.change({ volume: slider.valueAsNumber, muted: false }),
  );
  // Otherwise the next Enter or arrow key would go here and not to the battle.
  root.addEventListener("pointerup", () => {
    setTimeout(() => (document.activeElement as HTMLElement | null)?.blur());
  });
  const outside = ({ target }: Event) => {
    if (!root.contains(target as Node)) open(false);
  };
  addEventListener("pointerdown", outside, { capture: true });
}
