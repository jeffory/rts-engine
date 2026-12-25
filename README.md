# RTS engine slice

The brief is in `rts-engine-prompt.md`. Design choices and reasons are in `docs/decisions.md`.

Needs Rust (through `rustup`, which reads `rust-toolchain.toml`) and Node 22.12 or later.

```
scripts/build.sh            build the headless runner and the WASM module
npm --prefix web run dev    play in the browser (add ?scenario=NAME to pick one)
scripts/check.sh            everything that must pass before a commit
scripts/qa.sh               browser tests, with screenshots in web/test-results

target/release/sim-cli run scenarios/moving-dots.json
target/release/sim-cli replay saved.replay.json
```

In development builds, `window.rts` in the browser console loads scenarios, pauses, steps, sends commands, moves the camera and reads state.
