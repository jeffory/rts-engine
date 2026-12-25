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

target/release/sim-cli run scenarios/moving-dots.json
target/release/sim-cli replay saved.replay.json
```

Arrow keys or the screen edges move the camera, Q and E or a middle-button drag turn it, and the wheel zooms. In the default `sandbox` scenario, clicking the ground drops a shell.

In development builds, `window.rts` in the browser console loads scenarios, pauses, steps, sends commands, moves the camera and reads state.
