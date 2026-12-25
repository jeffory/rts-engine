# RTS engine slice

The brief is in `rts-engine-prompt.md`. Design choices and reasons are in `docs/decisions.md`.

Needs Rust (through `rustup`, which reads `rust-toolchain.toml`) and Node 22.12 or later.

```
scripts/build.sh            build the headless runner and the WASM module
npm --prefix web run dev    play in the browser (add ?scenario=NAME to pick one)
scripts/check.sh            everything that must pass before a commit
scripts/qa.sh               browser and frame-rate tests, with screenshots in
                            web/test-results (stop the dev server first)
scripts/prepare-model.sh    turn a generated GLB into a game model

target/release/sim-cli run scenarios/crossing.json
target/release/sim-cli check scenarios/crossing.json     (with several seeds)
target/release/sim-cli replay saved.replay.json
```

## Controls

| Input | What it does |
| --- | --- |
| Arrow keys, or the pointer at a screen edge | Move the camera |
| Q and E, or drag with the middle button | Turn the camera |
| Wheel | Zoom |
| Click, or drag a box | Select your units |
| Shift with a click or box | Add to the selection. A click on a selected unit removes it |
| Double-click | Select all units of that type on screen |
| Shift and 1 to 9 | Save the selection as a group |
| 1 to 9 | Select a group. Twice in a row also moves the camera there |
| Right-click | Move. With Shift, after the orders already given |
| Right-click on an enemy | Attack that unit |
| A, then click | Attack-move: stop to fight whoever they meet on the way |
| S | Stop |
| D, then drag | Plan a trench, with engineers selected. Red crosses mark what cannot be dug |
| Enter | Dig the planned trench. With Shift, after the orders already given |
| Right-click on an unfinished trench | Send the selected engineers to go on with it |
| Delete, over an unfinished trench | Give the plan up. What has been dug stays |
| B, then press, drag and let go | Build a bunker, with engineers selected. Drag towards what it should face. The dashed line shows where those inside can shoot |
| Right-click on a bunker | The nearest infantry squad goes in. Engineers finish or mend it. If the enemy holds it, attack |
| Click on a bunker | Select your squad inside. Any order to move brings it out |
| Delete, over an unfinished bunker | Give it up |
| Escape | Put the current tool away, or clear the selection |

With infantry selected, dots at the cursor show where each soldier would take position. The greener and fuller the dot, the better the cover.

Development builds have a panel at the bottom left with overlays and, in the default `sandbox` scenario, a choice of shells to drop with a click.

In development builds, `window.rts` in the browser console loads scenarios, pauses, steps, sends commands, moves the camera and reads state.
