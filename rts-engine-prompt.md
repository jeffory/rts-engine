# A browser RTS

## What we're making

A real-time strategy game that runs in the browser. It has the pace and readability of mid-2000s base-building RTS games, plus infantry that use cover, trenches dug into the actual terrain, and bunkers you garrison. The style is grounded sci-fi, set around the year 2150: equipment that could have grown out of today's, like in Starship Troopers and The Expanse, and nothing that looks like the Second World War. The tone is gritty and military: worn hardware, ballistic weapons, mud, dust, no energy shields or magic. All names, units and art must be original.

The finished game will have three asymmetric factions:

- **Two human powers** that fight with squads, cover, suppression, trenches and bunkers, but in different styles. One is an army of line infantry in olive hard-shell armour. The other is a frontier army of miners and builders in work frames, with converted digging machines.
- **One alien swarm** that ignores cover, wins by mass and speed, and tunnels.

The economy will be territory control: capture points generate income, with light base building.

**Where it stands (25 December 2026).** This began as an engine slice with one map, one human test faction and placeholder art. All seven milestones of the slice are done, and we are going on to make the full game from it. What this document says about the slice now describes what exists. The decisions, architecture, determinism, testing and performance rules hold for everything that follows.

## Decisions already made

Do not revisit these without asking.

| Area | Decision |
|---|---|
| Simulation | Rust, compiled to WASM for the browser and natively for tests |
| Client | TypeScript and Three.js, strict mode, bundled with Vite |
| Opponents | AI now, multiplayer later, so the simulation is deterministic from the first commit |
| Scale | 400 live entities in total. Each soldier and each vehicle counts as one |
| Terrain | Deformable at runtime: dug trenches and shell craters |
| Infantry | Ordered as squads. Soldiers find their own cover near the destination |
| Scripts | Bash. Do not add Python |
| Models | All unit models are made again for the full game: new concept art first, then 3D models, with Tripo 3D as the first choice. The present ones are placeholders |

Check current documentation for library versions and APIs instead of relying on memory.

## Architecture

```
crates/sim        Pure simulation. No browser, clock, file or network access
crates/sim-wasm   Thin WASM bindings
crates/sim-cli    Headless runner for scenarios, replays and benchmarks
web/              Renderer, input, camera, UI
data/             Unit, weapon, structure and map definitions
scenarios/        Scripted test battles
scripts/          Bash entry points for build, test, bench and QA
```

Rules that hold everywhere:

1. **Commands are the only way in.** Player input, AI and replays all submit the same serialisable commands, each stamped with a player and a tick. The client never changes simulation state directly.
2. **The simulation never knows it is being drawn.** It ticks at a fixed 20 Hz. The renderer interpolates between snapshots at display rate.
3. **The simulation runs in a Web Worker.** Send compact typed-array snapshots with transferable buffers, not per-entity objects.
4. **Content is data.** Units, weapons, armour, structures and faction traits come from `data/`. No faction-specific branches in simulation code. Use composable traits such as `uses_cover`, `can_dig` and `can_garrison`.

### Determinism

- Use fixed-point maths for all simulation state. No floats in `crates/sim`.
- Use one seeded random generator stored in the simulation state.
- Never depend on hash map iteration order, wall-clock time or thread timing.
- Hash the full state at a regular interval. The same scenario and seed must give identical hashes natively and in WASM.
- A replay is the initial state, the seed and the command log.

## Systems

### Terrain

- Use a heightfield with cells of about 1 m on a map of about 256 x 256 m. Store the original height, current height and surface type per cell.
- Split it into chunks. A change marks only the affected chunks dirty for meshing, pathfinding and cover.
- Digging lowers cells to a fixed trench depth and piles the spoil as a low parapet. Limit how deep any cell can go.
- Explosions leave craters whose size depends on the weapon. Repeated shelling can collapse a trench.
- Trenches must read clearly from the RTS camera. If a plain heightfield mesh makes the walls look like soft ditches, add wall geometry along steep edges.

### Digging

- The player drags a line, sees a preview of the trench with invalid sections marked, and confirms.
- Engineers dig it progressively. A half-dug trench gives partial cover.
- Digging can be interrupted and resumed, and several engineers speed it up.

### Movement

- Pathfinding must handle group orders for the full entity count and terrain that changes mid-battle. Choose the approach (flow fields, hierarchical search or a mix) and record why in the decision log.
- Passability depends on slope and movement class. Infantry can enter trenches and move along them. Light vehicles cannot cross a trench. Heavy tracked vehicles can, slowly.
- Units affected by a terrain change repath without a visible stall. Spread the work over several ticks if needed.
- Groups keep loose formation, do not jam in gaps and do not jitter on arrival.

### Cover and combat

- **Cover is directional and derived from the world.** Work it out from terrain height and nearby objects. Trenches, craters, walls and wrecks should all give cover through the same system, never through hand-placed cover markers.
- On arrival, or when shot at, each soldier picks a free position near the ordered point. Score positions by protection from known threats, distance and squad cohesion. Two soldiers never claim the same spot.
- Auto-cover never overrides the player. Soldiers stay within a small radius of the order, and a move order always breaks them out.
- Cover reduces incoming fire from the protected side. Flanking fire ignores it, and explosives reduce it.
- Incoming fire builds suppression. Suppressed squads move and shoot worse, and pinned squads stop advancing. It recovers when the fire stops.
- Line of sight and line of fire both use the current terrain.

### Bunkers

- Engineers build them. A squad can enter, fire through ports with limited arcs, and leave.
- Occupants are well protected until the bunker is destroyed or cleared by close assault.

### Controls and camera

- Angled perspective camera with edge and keyboard pan, zoom and rotation.
- Box select, shift-add, double-click to select a type, control groups, attack-move, stop and queued orders.
- When infantry are selected, show the cover quality of the positions they would take at the cursor.
- Orders get visible feedback on the next rendered frame, even though the simulation applies them on a later tick.

## Slice content

- **Human test faction:** rifle squad, machine-gun squad (strong suppression, must set up), engineer squad, light vehicle, heavy tracked vehicle, and a mortar that makes craters.
- **Swarm stand-in:** one fast melee creature that ignores cover. It exists to prove that a very different faction works through data and traits alone.
- **Map:** open ground, a ridge, some ruins, and a chokepoint worth fortifying.
- **Opponent:** a simple scripted attacker that sends waves. No strategic AI.
- **Art:** simple shapes with distinct silhouettes, readable team colours and a muted, dusty palette. Put effort into terrain, lighting, tracers, dirt and impacts, because they carry the mood. The slice got generated models instead of simple shapes in the end. They are placeholders as well.

## Not built yet

Economy, capture points, base building, tech trees, fog of war, tunnelling, multiplayer networking, campaign, audio, menus, and the other factions.

The slice left these out on purpose. They can now be planned, but their order is not decided, so agree on it before starting one. Do not write speculative code for the ones that come later. If a choice you make now would block one of them, note it in the decision log.

## Testing without a human

Build this first, because every later milestone depends on it.

- `sim-cli` runs a scenario at full speed and outputs JSON: outcome, casualties, timings and state hashes.
- Scenario files define the map, units, timed commands and assertions.
- In development builds, expose a debug API in the browser to load a scenario, pause, step ticks, issue commands, move the camera and read state.
- Browser tests use that API to run scenarios and take screenshots. **Open and look at the screenshots** before calling any visual work done.
- Add toggleable overlays for paths, cover values, claimed positions, lines of fire, suppression and dirty chunks.
- `scripts/check.sh` runs formatting, lints, unit tests, scenarios and the native/WASM hash comparison.

## Milestones

These are the milestones of the slice, and all seven are done. Their gates still hold, so later work must not break them. The milestones of the full game are not written yet.

Work in order. Commit after each one, with `scripts/check.sh` passing.

1. **Foundation.** Workspace, worker loop, snapshots, commands, replays, test harness. *Gate: a scenario of moving dots gives matching native and WASM hashes over 10,000 ticks.*
2. **Terrain and camera.** Rendering, chunk updates, craters. *Gate: 50 craters in quick succession cause no visible hitch.*
3. **Movement.** Selection, orders, pathfinding, avoidance. *Gate: 200 mixed entities cross the map through the chokepoint and all arrive.*
4. **Digging.** Preview, progressive digging, trench movement. *Gate: a trench dug across a vehicle's route makes it reroute, while infantry can enter and use the trench.*
5. **Cover and combat.** Cover, suppression, weapons, damage. *Gate: the combat scenarios below pass.*
6. **Bunkers and swarm.** Garrisons and the melee creature. *Gate: the swarm needs no faction-specific simulation code.*
7. **Playable battle.** Wave defence on the full map, with tuning and visual polish. *Gate: the performance budget is met, and the battle can be both won and lost.*

### Combat scenarios

Run each over many seeds and assert on the averages.

- Equal rifle squads, one entrenched and one in the open: the entrenched squad wins at least 80% of the time.
- The same trench attacked along its length: that advantage mostly disappears.
- A machine-gun squad pins a frontal assault, but loses to a simultaneous flank.
- A squad ordered beside a fresh crater uses it as cover.
- Mortar fire dislodges an entrenched squad that rifles cannot.

## Performance budget

Measure with 400 entities in combat while the terrain is being deformed.

- Simulation tick in WASM: 10 ms average, 25 ms at the 99th percentile.
- Rendering: 60 fps at 1080p on a modern laptop's integrated GPU. Use instancing for units and effects.
- No steady memory growth over a 20-minute battle.

If you can't measure one of these on the hardware you have, say so. Do not estimate it.

## How to work

- Keep `docs/decisions.md` with short entries: the choice, the alternatives and why.
- Make reasonable calls on small details yourself and log them. Ask before changing a decision in this document, or if a gate looks unachievable.
- Never weaken a test or a gate to make it pass.
- Prefer simple code that can be replaced over general frameworks.
- When a milestone is finished, report how to run it, the results against each gate and budget, known problems, and what you would tackle next.

