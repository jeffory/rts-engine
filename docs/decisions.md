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

## Things to remember

- Entities are found by scanning in `begin_order`. This is fine for 400, and should change when squads get member lists in milestone 3.
- There is no spacing between units yet. Whole armies sent to one point overlap until milestone 3.
- Browser tests pass flags that make headless Chrome use the real GPU. Without them it renders in software at about 130 ms a frame, and any frame-rate result is meaningless.
- `check.sh` does not run the browser tests, because they need a GPU. Run `qa.sh` as well before finishing a milestone.
