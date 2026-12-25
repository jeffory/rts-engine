# Decision log

Newest milestone last. Each entry gives the choice, the alternatives and why.

## Design, before milestone 1

These are the plan. An entry is revised here if building it proves it wrong.

**Height belongs to the cell, not to the corner.** The mesher blends corners only between cells of similar height and adds a vertical wall where the step is steep. A plain corner heightfield turns a 1 m wide trench wall into a 45 degree slope, which reads as a ditch. The look test in the browser confirmed this. Smoothing the outline of the walls removes the staircase effect on diagonal trenches.

**Flow fields for pathfinding, one per destination and movement class.** A* per entity repeats nearly the same search for every soldier in a group. A sector hierarchy on top is more code and more to invalidate when terrain changes. It is the fallback if whole-map fields cost too much. Work is limited by cells expanded per tick, never by milliseconds, because a time limit would give different results on different machines.

**Cover is cached per cell in 8 directions, measured from terrain and object height.** Trenches, craters, walls and wrecks need no code of their own. A trench protects across its width and not along its length because of its shape, so flanking needs no special rule.

## Milestone 1: foundation

**`crates/sim` is `no_std`.** Clocks, files, threads and `HashMap` then fail to compile. The alternative was lint rules and review, which miss things.

**Floats are banned by lint in `crates/sim`.** `float_arithmetic` and `disallowed_types` are errors there. Data files use whole numbers with the unit in the name, such as `speed_cm_s`, so loading never touches a float either.

**Our own 16.16 fixed-point type instead of the `fixed` crate.** We need about ten operations. Multiplication and division round towards zero: the usual shift rounds towards minus infinity and would slightly favour one side of the map.

**Overflow checks stay on in release builds.** An overflow stops the run. Wrapping would corrupt it silently.

**The state hash uses `#[derive(Hash)]` with our own hasher.** New fields are covered automatically. The hasher widens every integer to 64 bits, because lengths and enum tags are 32-bit in WASM and 64-bit natively.

**No `wasm-bindgen`.** The bindings are about fifteen plain exports with one text buffer in and one out. This needs no matching command-line tool, the module imports nothing from its host (a test checks this), and Node and the browser load the same file through the same wrapper.

**Commands and replays are JSON. Snapshots are binary.** Commands are rare and worth being able to read. Snapshots are sent 20 times a second.

**Commands in the same tick run in player order, then submission order.** Networked clients can receive them in different orders and must still agree.

**A player orders units, not entities.** A unit is a squad or one vehicle. Soldiers and vehicles are entities.

**A replay stores the scenario setup, not a dump of the state.** Setup plus seed rebuilds the initial state exactly. The recorded hash at tick 0 proves that it did. A replay is only valid with the unit data it was recorded with, and a mismatch shows up as a difference at tick 0.

**Playback runs one tick behind the newest snapshot.** This adds up to 50 ms before an order is seen to take effect. Order feedback has to be drawn by the client at once, which milestone 3 does.

**Biome instead of ESLint and Prettier.** `typescript-eslint` 8.77 supports TypeScript below 6.1 only, and the current release is 7.1. Biome does both jobs without depending on the compiler version.

**Toolchain and package versions are pinned exactly.** A compiler update should be a deliberate commit with the hashes checked.

## Milestone 2: terrain and camera

**The look, chosen by the project owner from browser mockups:** low sun and dust, timber-lined trenches, and generated models for units. The last one replaces "simple shapes" in the brief. The models have no skeleton, so soldiers do not animate.

**Ground is whole centimetres in 1 m cells, with a surface type per cell.** The surface decides colour, scattered stones and whether a step is drawn as a wall or a slope. Ruin walls are cells of tall masonry, not objects. Movement, line of sight and cover will then treat them like any other ground.

**Each chunk has a version number, not a dirty flag.** The renderer, pathfinding and cover each remember the last number they saw. With one flag, the first to clear it would hide the change from the others.

**A shell pulls the ground towards its own bowl shape.** It digs at once, and fills anything already deeper by a third. The first rule only subtracted height, so shelling a trench made it deeper. Now a mortar shell knocks a trench in. Steps over 100 cm then slump by a quarter of the excess.

**Terrain meshes are built in their own worker.** A chunk takes about 3 ms to build, and one shell can touch four. All the chunks of a batch are swapped in together, or their borders would disagree for a frame. The cost is that a crater appears 50 to 85 ms after its tick, which explosion effects in milestone 5 will cover.

**`explode` is an ordinary command that only sandbox scenarios obey.** A separate debug entry point would bypass replays and hashes.

**All data files travel as one bundle, keyed by file name.** Adding a file needs no new plumbing in the WASM module, the runner or the page.

**Arrow keys and screen edges move the camera, Q and E turn it.** WASD would take letters that orders need.

**Generated models go through `scripts/prepare-model.sh`.** It cuts the triangles (soldier 5,000 to 1,200, heavy vehicle 12,000 to 3,900), adds normals, shrinks the texture and sets real size and facing. The usual command-line tool stopped at 6,400 triangles for the tank, because generated models are cut into many texture islands. Team colour is painted on upper surfaces in the shader, so one model serves every player. There is no separate distant version: the frame rate holds without one.

**Frame timing is read from the clock, not from the animation callback.** The time Chrome passes to the callback is when the frame was due. A 30 ms stall on every crater did not show in it at all. One test checks that the timing notices a stall.

**Browser tests use Vulkan.** The OpenGL flag used in milestone 1 holds headless Chrome at 30 fps even on an empty page, so frame rates measured with it say nothing.

## Things to remember

- Entities are found by scanning in `begin_order`. This is fine for 400, and should change when squads get member lists in milestone 3.
- There is no spacing between units yet. Whole armies sent to one point overlap until milestone 3.
- Browser tests pass flags that make headless Chrome use the real GPU. Without them it renders in software at about 130 ms a frame, and any frame-rate result is meaningless.
- The performance tests first time an empty page. If that already drops frames, they stop and say so. Another program using the GPU is the usual cause.
- Vite refuses to start twice in one project. Stop `npm run dev` before running `qa.sh`.
- The original generated models are not in the repository, only the prepared ones.
- `check.sh` does not run the browser tests, because they need a GPU. Run `qa.sh` as well before finishing a milestone.
