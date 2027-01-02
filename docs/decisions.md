# Decision log

Newest milestone last. Each entry gives the choice, the alternatives and why.

## From slice to full game

Decided by the project owner on 25 December 2026, after the seven milestones of the slice.

**We go on with this code and make the full game from it.** The brief says what is not built yet. The order of those parts is still open.

**All unit models of the slice are made again.** The style is grounded sci-fi, set around the year 2150, like Starship Troopers and The Expanse. That got lost in the prompts for the first concept pictures, so the first models looked like the Second World War. New concept art therefore comes first, and the direction belongs in every prompt. The low sun, the dust and the timber-lined trenches stay as chosen.

**The looks of the armies and the creature.** The project owner chose them from concept pictures, compared in the browser at full size and at the size they have in the game.

- **The present army is line infantry:** olive hard-shell armour over fatigues, sealed helmets with a narrow visor, and vehicles that are low, faceted wedges with small unmanned turrets. Every unit of it gets this look, the vehicles included.
- **The second human power is a frontier army:** miners and builders in work frames, welded plate in faded yellow, and converted digging machines. It is not being built yet.
- **The creature is pale:** a cracked bone hood with nothing to see inside, a thin grey body, four thin pointed legs and two long bone blades. It still scuttles. A dark one that is half spider and half mantis got lost against the ground at playing size, and one with a stone shell looked like a crab.

A third army, crews from ships in armoured pressure suits, was not chosen.

**Tripo 3D is the first choice for the models.** The project owner finds its models much better than those made locally, which is how the first set was made. The whole present army and the creature now come from it, in the new style.

What the models taught us to ask of new ones:

- **Soldiers:** the weapon is a piece of its own and the arms are clear of the body. In the first set they were one piece, so nobody could let go of anything, and the engineer aimed with the shovel.
- **Vehicles:** turret, gun and wheels are loose pieces, so that each can turn. Both vehicles have that. The tracks of the tank stay still, and are mostly hidden behind its skirts.
- **Creature:** all four legs and both blades clear of the body and of each other. The new one has that. On the first one the skin stretched where the hind legs met the body.
- **All:** few triangles from the start. Soldiers have 3,000 to 3,300 with what they carry, the creature 1,400, and the vehicles 3,800 to 4,200. The frame rate holds with those. Measure again if new ones have more.
- **All:** keep the original files. Those of the first set are not in the repository.

New models also need their joints measured, see "Things to remember".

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

**The look, chosen by the project owner from browser mockups:** low sun and dust, timber-lined trenches, and generated models for units. The last one replaces "simple shapes" in the brief. The models came without a skeleton. Soldiers have since been given joints, see "After the slice".

**Ground is whole centimetres in 1 m cells, with a surface type per cell.** The surface decides colour, scattered stones and whether a step is drawn as a wall or a slope. Ruin walls are cells of tall masonry, not objects. Movement, line of sight and cover will then treat them like any other ground.

**Each chunk has a version number, not a dirty flag.** The renderer, pathfinding and cover each remember the last number they saw. With one flag, the first to clear it would hide the change from the others.

**A shell pulls the ground towards its own bowl shape.** It digs at once, and fills anything already deeper by a third. The first rule only subtracted height, so shelling a trench made it deeper. Now a mortar shell knocks a trench in. Steps over 100 cm then slump by a quarter of the excess.

**Terrain meshes are built in their own worker.** A chunk takes about 3 ms to build, and one shell can touch four. All the chunks of a batch are swapped in together, or their borders would disagree for a frame. The cost is that a crater appears 50 to 85 ms after its tick, which explosion effects in milestone 5 will cover.

**`explode` and `spawn` are ordinary commands that only sandbox scenarios obey.** A separate debug entry point would bypass replays and hashes. A unit dropped by `spawn` waits where it is, unless it is of a kind that charges: that sets off for the nearest enemy, so that creatures can be tried against a trench with one click.

**All data files travel as one bundle, keyed by file name.** Adding a file needs no new plumbing in the WASM module, the runner or the page.

**Arrow keys and screen edges move the camera, Q and E turn it.** WASD would take letters that orders need. The project owner asked for WASD after playing, see "After the slice".

**Generated models go through `scripts/prepare-model.sh`.** It cuts the triangles, leaves out specks smaller than 3.5 cm, adds normals, shrinks the texture and sets real size and facing. The usual command-line tool stopped at 6,400 triangles for the first tank, because generated models are cut into many texture islands. Team colour is painted on upper surfaces in the shader, so one model serves every player. There is no separate distant version: the frame rate holds without one.

**Frame timing is read from the clock, not from the animation callback.** The time Chrome passes to the callback is when the frame was due. A 30 ms stall on every crater did not show in it at all. One test checks that the timing notices a stall.

**A frame is late if it begins more than 25 ms after the one before, or if its work does not fit into one refresh.** Until December 2026 the clock was read after the page had done its work for a frame. So when one frame needed 5 ms and the next 15, that looked like a gap of 27 ms, although both began on time and nothing was dropped. In battles of 400 frames began at most 21 ms apart while the tests saw up to 25, right at their limit, and one or two of the 14 tests failed in about half of the runs, each time others. An empty page that works for 5 ms and now and then for 15 shows it, and is a test now. Another one checks that work of 20 ms still counts.

**Browser tests use Vulkan.** The OpenGL flag used in milestone 1 holds headless Chrome at 30 fps even on an empty page, so frame rates measured with it say nothing.

## Milestone 3: movement

**Flow fields, one per destination and movement class.** A field holds the travel time to the destination from every cell of the map, so 200 units with one order share one search. The alternatives were a path search per unit, which costs most exactly when a large group gets an order, and a coarse graph of map sectors, which has to be repaired after every crater. Times spread like a wave (the fast marching method), so routes run at any angle and not just in eight directions.

**Field work is limited to 24,000 cells per tick.** A whole field is 65,536 cells. When the ground changes, the old field stays in use until the new one is complete, so nobody stops to wait. The limit is a count because a time limit would differ between machines and break determinism. A unit that gets a new order sets off at once if the way is clear, before its field is ready.

**Movement classes are data (`movement.json`).** A class says how steep a step it can take, how steep a wall it can climb and at what cost, its speed in a trench, and how much room it needs. Infantry climb trench walls, heavy vehicles cross them slowly, light vehicles cannot. No code mentions a unit type.

**Bare rock is judged by its true slope.** Judged one direction at a time, a cliff looks level to someone walking along its face, and squads crossed the ridge sideways. Rock that is shelled stays rock, so the ridge cannot be opened by accident.

**Anyone in a hole they could not leave may scramble out over earth.** A heavy crater is too steep for a vehicle, and one caught inside would be stuck for good. This does not apply to masonry or rock. The limit is a hole of 150 cells.

**Whoever has no other way out may go down over rock, but never up.** A shell can blow away the ground beside someone who stands on rock at the foot of the ridge. Then they are on a ledge, a metre or more above the crater and too steep on every side, and stood there for good. Almost all failures of `passing` were of this kind. Down is enough, because a ledge is above something. Up would let them climb the ridge, or out of a pit of rock. As long as a way out leads over earth, they take that one, however far it is, and nobody can push them over the edge either. Turning rock to earth where a shell hits it was the other choice, but then shells could open the ridge.

**A group keeps its arrangement, and every member gets a place of its own.** Places are free of other claims and in a straight line from where the route ends. A claim is the place that a soldier of the same player has or goes to. An enemy only takes up the room where it is. Otherwise a squad with orders to storm a trench would keep the defenders out of all the good places there while it is still far away, and the preview would give away where it goes. Close to its place, a unit that cannot see it searches for a short way round, limited to 1,500 cells and six searches per tick. The flow field leads to the end of the route and not to each place.

**Avoidance is leaning away and pushing apart.** People and vehicles steer around others ahead of them, and overlapping bodies are then moved apart by weight, in three rounds. Two that meet head on pick sides from their directions, or both would dodge the same way. Units standing about give way to their own side. ORCA and similar methods, which predict collisions, solve a small optimisation problem per unit. That is harder to get right in fixed point, and dense crowds in narrow gaps are a known weakness of theirs. They were not tried here.

**Units settle nearby when their place cannot be reached.** Once a second each one checks if it has less far to go than before. If not, it accepts a wider distance, and after ten checks it gets a new place. An army sent into a corner comes to rest and does not jitter.

**A scenario can ask for several seeds, and `sim-cli check` runs them all.** The two-army scenario passed with seed 1 and failed with half of the others, so a single seed proves little. `crossing` is the gate for this milestone, 200 entities through the gap. `passing` is harder: 400 entities in opposite directions, with 24 shells landing in the gap. Both ran clean over 40 seeds, and `check.sh` runs 8 of each.

**The scenario `moving-dots` allows more room around its two destinations, 35 m where it was 9 m.** It dates from before units had bodies, when an army could stand on one point.

**Routes are read from the simulation on request.** The page asks about eight times a second for the units it shows, and draws order lines and the debug overlay from the same answer. In every snapshot they would cost time that nobody uses.

**Order markers do not wait for the simulation.** The page draws the marker in the frame after the click. A browser test checks this while the battle is paused.

**Control groups are saved with Shift and a number.** Browsers keep Ctrl and a number for their tabs. Ctrl works too where the browser passes it on.

**Attack-move is left to milestone 5.** Without weapons it would be the same as a move.

Known limits:

- Routes hug the corners of the gap, because the shortest ones do, so a big group queues at both corners while the middle is less full. Making cells near obstacles cost more was tried at four strengths. At best the crossing took 7% less time. With two armies passing, half of the units arrived later at every strength, and the slowest of 8 runs got slower. Routes that react to crowding would solve it.

## Milestone 4: digging

**A trench plan is part of the simulation.** It outlives the order that made it, so digging can stop, start again, and be taken over by another squad. Had the plan been part of the squad's order, the work would be forgotten with the next order. Plans belong to a player, who can have 64 at a time.

**A plan is a row of sections about one metre long, and progress is read from the ground.** A section is done when its cells are at trench depth, or less than 20 cm above it. Nothing else records how far the work has come, so a shell that lands in a half-dug trench cannot leave the plan and the ground disagreeing. A finished trench is the same, cell for cell, as one placed by a map file.

**Sections go down in steps of 20 cm.** Every change of the ground costs route repairs and a rebuilt terrain chunk. In steps of one tick's work there would be 20 changes a second for each digger. In steps of 20 cm there are one or two.

**Two people can work on a section, and they spread out first.** This is for those who come from the open. For those in a trench see "Digging on from a trench" below. Each one takes the nearest section where nobody digs yet, and doubles up only when none is left. More diggers finish sooner until the trench is full of them.

**The rules for where digging is possible exist once, in the simulation.** While the line is dragged, the page asks the simulation what the trench would be, and draws the answer. The same function lays out the real plan, so the preview cannot promise something else. The alternative, a copy of the rules in TypeScript, would have to be kept in step by hand.

**Sections that cannot be dug are skipped, and the rest is dug.** Refusing the whole line because it touches a ruin would mean drawing it again in pieces. The preview marks them with a red cross, so that they differ in shape as well as in colour.

**All questions from the page go through one read-only call.** It answers with routes, plans and previews now, and can answer with cover quality in the next milestone. Each snapshot carries a count of changes to plans, and the page asks for the plans when that count moves.

**Digging is a number in the unit data (`digs_cm_s`).** Any unit that has it can dig. No code asks whether a unit is an engineer.

**Infantry climb out of a trench only when that is where they are going.** Before, people who stepped aside for each other in a trench were pushed up its wall and stood outside. Now a push along or against the wall slides along it.

**Every shader is compiled while the page loads.** Three.js compiles a shader when it first draws a mesh that needs it. The first timber wall on a map without trenches cost 16 ms in one frame, and that frame came late. Meshes for units and marks now stay in the scene while they are empty, and a speck of timber, grass and stone is always drawn. A browser test counts shaders and fails if one is added during a battle.

**The scenario `digging` is the gate for this milestone.** A light vehicle drives towards the nearer of two gaps in a rock wall while four squads dig a trench across it. At tick 270, 35 m short of it, the strip not yet dug has become too narrow for the vehicle, and it turns off to the other gap, 120 m further east. A heavy vehicle then crosses the trench and a rifle squad is sent into it. It passed with 40 seeds, and `check.sh` runs 8. A browser test checks that the route goes through the near gap first and through the far one afterwards.

Known limits:

- A section is blocked if any of its cells is, so a trench ends up to a metre short of a wall.
- A trench cannot be filled in again on purpose. Shelling collapses it.

## Milestone 5: cover and combat

**Cover is read from the height of the ground, in eight directions.** For each direction, a cell knows how far the ground rises within three metres. Fire from there is reduced by up to 80%, depending on how much of a standing person the rise hides. It was 75% at first (see "Attacks close in, and trenches are worth more"). Trenches, craters, spoil heaps and ruins all protect in the same way, and nothing in the map or the code marks a place as cover. A trench attacked from its end offers nothing, because the ground does not rise in that direction. The map is brought up to date only around cells that changed.

**Cover counts for nothing within three metres.** Someone standing on the edge of a trench otherwise met half the protection of someone far away.

**Someone behind cover can look over it, up to 2.4 m.** Without this rule a person in a trench could neither see nor shoot. The line of sight is the same in both directions, so nobody can fire at someone who could not fire back, except with a mortar.

**Hits are decided when the shot is fired.** The chance depends on distance, cover, movement and suppression. Bullets as moving objects would cost far more, and a player cannot see the difference. Only mortar shells take time to land. All hits of a tick are applied together, so the order in which soldiers are stored gives no side an advantage. Scenario `even-fight` checks this: the first player wins 19 of 40.

**Suppression belongs to the squad and runs from 0 to 1000.** Every shot frightens those near where it goes, hit or miss. From 400 a squad moves and shoots worse. From 800 it is pinned, until it falls below 500. A pinned squad does not go closer to a known enemy, but it can crawl back or into cover.

**Positions are chosen by protection minus distance.** Each soldier looks at the free cells within six metres of the place they would have in formation. Each metre costs as much as four percent of protection. Known enemies count, and before any are known, the enemy is expected ahead. A soldier who has settled moves only for a clear improvement, so squads do not shuffle about. A new order always overrides this.

**The preview at the cursor and the real order share the same code.** The small random offsets that make squads look natural come from the battle's seed and the soldier's number, not from the running random generator. The preview would otherwise promise other places than the ones taken.

**Weapons are data, and belong to members in order.** A squad lists its weapons with the most important first. When the machine gunner dies, the next soldier takes over the gun. Setting up, arcs, bursts, blasts and indirect fire are properties that any weapon can have.

**A mortar needs someone on its side who sees the target.** It fires over hills, but not at what nobody sees.

**Attack-move stops a squad once it has a target, and it goes on two seconds after the last one.** Infantry goes on until most of it has one (see "Attacks close in, and trenches are worth more"). An order to attack one enemy follows it until it is dead.

**Things to see travel with the snapshot as events.** Shots, launches, blasts and deaths are kept from every tick, also from those that no snapshot was taken after. They are not part of the hashed state. Smoke, dirt, flashes and tracers move on the graphics card, so the page only writes a few numbers for each when it starts.

**Scenarios can ask for a share of seeds.** `pass_percent` gives the least and the most, because "wins 80% of the time" is a fact about many battles. `truce` stops all shooting in the scenarios about movement.

**The gates for this milestone, each over 40 seeds:**

| Scenario | What has to happen | Wanted | Measured |
| --- | --- | --- | --- |
| `entrenched` | A rifle squad in a trench beats an equal one from the front | at least 80% | 100% |
| `enfiladed` | The same trench attacked along its length | 30 to 70% | 40% |
| `frontal-assault` | A machine gun pins two rifle squads and keeps them 25 m away | at least 80% | 100% |
| `flanked` | The same squads, one from the side, destroy it | at least 80% | 100% |
| `crater-cover` | A squad sent beside a fresh crater gets into it | always | 100% |
| `siege-rifles` | Two rifle squads fail to move one out of its trench | at least 80% | 97% |
| `siege-mortar` | One rifle squad and a mortar succeed | at least 80% | 100% |

**A detour is given up only with room to spare.** Combat changed where units stop, and that uncovered three faults in how they get round corners. A tank that could only just see past a corner kept changing its mind and turned on the spot. The next corner could be out of sight from a hand's breadth beside the last one. Stretches longer than 40 m were never accepted. Whoever makes no headway for two seconds now also stops dodging and pushes through friends who are parked in the way. `passing` now runs clean with 120 seeds.

Known limits:

- Vehicles give no cover to infantry, because cover comes from the ground.
- Wrecks were only a picture until milestone 7.
- A squad fires at what its members see for themselves. There is no fog of war, so the player sees every enemy.
- Soldiers do not throw grenades. Two rifle squads cannot clear a trench from the front. (With help they do, see "Charging into a trench" below.)

## Milestone 6: bunkers and swarm

**A finished structure is part of the ground.** Its cells become as high as its roof, with a surface of their own. Routes, lines of sight and cover for those outside then work without a line of new code, because all of them already read the ground. The alternative, solid objects next to the heightfield, would have needed its own rule in each of those systems.

**A structure is data (`data/structures.json`).** Size, health, armour, building time and the ports are numbers there. No code mentions a bunker. The page builds the model from the same numbers, so the slits are where the simulation has its ports.

**The door is data as well, on any wall** (`door` in `data/structures.json`). It used to be in the middle of the back, in the simulation and in the model, and other buildings will have theirs elsewhere. There is one for each structure. A second would need a rule for who takes which, and nothing needs that yet. The data is refused if a port is less than a metre beside the door, because the two would be one hole. A structure without room for anybody needs no door and gets none. One with room gets it in the middle of the back if the data does not say. Nothing changes for the bunker, and all scenarios have the same hashes as before.

**Someone inside stands at a port, just outside the wall.** Shots start there and are aimed there. That is what lets the normal rules for sight and hits apply to a garrison. The person takes up no room and is not drawn. (In a fight inside this is different, see "Clearing a structure" below.)

**What protects a garrison:**

| Attacker | Effect on those inside |
| --- | --- |
| In front of a port, within its 90 degrees | 90% of hits are kept off |
| Anywhere else | Cannot hit them |
| Within 2.5 m of the walls | Full effect. This is the close assault |
| Has a weapon that breaks the armour | Shoots at the wall instead, until the structure falls |

When it falls, everyone inside is hurt or killed, and rubble is left that gives a little cover. Those inside hit attackers at the wall with less than half their normal aim.

**Attacking a garrison means what the weapons allow.** A tank stops at a distance and breaks the walls. A rifle squad has nothing that does, so the same order makes it run right up to them, and since "Clearing a structure" below it goes in.

**Whoever is inside uses it.** A structure has no lasting owner once it is finished, and a flag shows who holds it. One unit fits inside. The door is at the back, and one person at a time goes through it. An order to move, dig or build brings the squad out again. Orders to attack or stop do not.

**The swarm is two new properties that any unit can have.** `charges_cm` makes its members run at enemies within that distance. `melee` on a weapon means it hits only what is within reach. Cover does not help against it, because cover counts for nothing within three metres. That it ignores cover itself is only `uses_cover` being absent.

**A test guards the gate for this milestone.** `crates/sim-cli/tests/content.rs` reads every name in `data/` and fails if one appears in the code of the simulation. The swarm therefore cannot get code of its own without somebody noticing.

**Members of a pack who see no enemy follow those who do.** Men in a trench cannot be seen from further back. Half of a pack used to stand still there while the other half was shot.

**The bunker is placed with one drag.** Press where it goes, drag towards the enemy, let go. The simulation is asked whether it fits, as for trenches. There is no confirming click, because the outline and the arcs of fire are already on screen before the button is pressed.

**A right-click on a bunker does what makes sense.** The nearest squad that fits goes in, engineers finish or mend it, and an enemy garrison is attacked. A structure also hides whoever is behind it from clicks.

**The gates for this milestone, each over 40 seeds:**

| Scenario | What has to happen | Wanted | Measured |
| --- | --- | --- | --- |
| `bunker-build` | Engineers build it, one squad goes in and out, another goes in | always | 100% |
| `bunker-holds` | A garrison beats twice as many riflemen from the front | at least 80% | 100% |
| `bunker-stormed` | One rifle squad clears it from behind and leaves it standing | at least 80% | 100% |
| `bunkers-in-a-row` | One rifle squad clears two from behind, the second without a grenade | at least 80% | 95% |
| `bunker-broken` | A tank brings it down | at least 80% | 100% |
| `swarm-trench` | Two packs overrun a squad in a trench | at least 80% | 100% |
| `swarm-bunker` | Three packs clear a bunker | at least 80% | 100% |

Known limits:

- Nobody attacks an empty bunker, so one that is left behind can only be used, not removed.
- Mortars do nothing to a bunker or to those inside.
- Building takes time but no material, because there is no economy yet. A player can have 12 structures.

## Milestone 7: playable battle

**A wreck is part of the ground, like a structure.** The brief wants wrecks to give cover through the same system as trenches, so the cells under a dead vehicle rise by 1.3 m and get a surface of their own. Cover, sight and routes needed no other change. Nothing can dig a wreck up or blow it away. After 16 wrecks the oldest is cleared, so that a long battle cannot close the gap. The model is drawn at the height of the ground below, and the drawn terrain leaves the raised cells out.

**A wreck is as long and wide as the hull that the player sees,** and lies the same way (`wreck_cm` in `data/units.json`). At first it was round, with 80% of the radius that the vehicle needs to drive. A tank is 5.6 m long, so soldiers who took cover behind a wreck stood in its ends.

**Waves, the post and the end of a battle are part of the simulation.** They have to be in the state hash and in replays. A scenario lists its waves with a tick and the units they bring, for either side. `hold` names the post and how long the enemy may have it. Alternatives were a script on the page, which could not be replayed, or in the runner, which would have to exist twice.

**The computer opponent sits outside the state and gives normal commands.** Once a second it sends whoever has nothing to do at the post, and from there at enemies within 40 m. Its orders go into the command log like a player's, and a replay plays them from there. This is where a better opponent would go later. It has no plan, no reserves and no retreat, as the brief asks.

**A battle is lost by losing the post, not only by losing everybody.** Otherwise a player could win by hiding. The time the enemy has had the post counts down again when nobody hostile is there.

**Help walks to the post by itself.** It used to stand at the edge of the map until somebody noticed. The waves are stronger to make up for it.

**Nobody arrives while the map holds 400.** The wave comes when there is room, because the budget only covers that many.

**Changes to weapons, found by counting what killed the defenders:**

| Change | Why |
| --- | --- |
| A tank shell that misses someone in cover hits the bank in front | It used to land anywhere within 2.5 m, often inside the trench. Tanks killed people in trenches about as fast as those in the open |
| Cover counts for 85% against tank shells, not 60% | The same. They come in flat, unlike mortar shells |
| One engineer in each squad has a launcher that reaches 62 m | Only tanks could stop a tank, and one that stood 54 m away could shoot a whole trench empty. A launcher has to reach further than the tank stops |

All scenarios of milestones 5 and 6 were measured again and still hold.

**How hard it is.** Three scripted players who never react to anything. These numbers are from before the fog of war, and its section has newer ones:

| Player | Wins |
| --- | --- |
| Gives no orders | 6 of 40 |
| Stands in the gap without digging | 8 of 40 |
| Digs one trench and builds one bunker | 177 of 240 |

`hold-the-gap` and `gap-held` check the first and the last with 20 seeds each (`hold-the-gap` with 40 by now), which is also the gate that the battle can be both won and lost. A person who moves tanks to where they are needed should do better than the third.

**A scenario can be `like` another.** It then takes everything from that which it does not say itself. `gap-held` is the battle plus the orders of a player, and cannot drift away from it.

**The performance budget, measured on a Ryzen AI 9 HX 370 with its built-in Radeon 890M.** That is an integrated GPU, but one of the fastest. Slower ones have not been tried.

| What | Budget | Measured |
| --- | --- | --- |
| Tick in WASM, in the browser, `big-battle` | 10 ms on average | 1.8 to 2.2 ms |
| The same, 99th percentile | 25 ms | 5.8 ms |
| Frames at 1080p, `big-battle` | 60 a second | 60, none late in 12 seconds. 143 a second without the limit |
| Frames at 1080p, last wave of `gap-held` | 60 a second | 60, see below. 154 a second without the limit |
| Memory over 20 minutes of battles of 400 | no steady growth | 217 MB after 1 minute, 217 MB after 20, never above 223 in between |

- `big-battle` starts with 400 and has 239 left after its 1200 ticks, so the average covers fewer than 400. The first 400 ticks, with 380 or more, are the march and the first shots.
- The slowest tick, 20 to 30 ms, is the one in which 68 units get their first order at once. It runs in the worker and holds up no frame.
- Two of 26 runs of the last wave had a late frame: one came just over 25 ms after the one before, and one after 206 ms in which no script was running. Another program was using a quarter of the GPU at the time, and an empty page had a gap of 179 ms in the same conditions. The page's own work took at most 5.3 ms in a frame.

**The memory test plays one battle of 400 after the other.** A single battle cannot keep 400 people fighting for 20 minutes, because they die, and with a steady stream of replacements one side soon fills the map. The simulation alone was also run for 20 minutes without a break. It needed 11.4 MB from minute 8 to the end.

**The memory test fixes the size of the engine's reserve for new objects.** The first run failed its limit of 5% growth. The engine enlarges that reserve in steps of many megabytes, and one step came late. What the page itself held did not change. The limit stayed as it was, and the test now also watches what the page holds.

Known limits:

- Enemies who stop far away have to be hunted down after the last wave. A mortar squad is usually the last.
- Tanks have no weapon against creatures right next to them. They need infantry around them.
- When an attack-move stops for an enemy, those in the back who are out of range wait there. They do not look for a place to shoot from.
- The attacker goes straight for the post. It does not try to get round a strong position.

## After the slice

**WASD moves the camera, so three orders have other keys.** Attack-move is F, stop is X and digging is T. The keys go by their place on the keyboard, so they work on other layouts too.

**The right button gives its order when it is let go.** Only then is it clear that it was a click and not a drag. Moving more than 6 pixels makes it a drag, which does not put a tool away. With nobody selected it moves the camera, and the ground stays under the mouse. With units selected it is an order (see "Which way units look"). The alternative, scrolling faster the further one drags, is quicker over long distances, but the edges of the screen and the keys do that already.

**Health is one bar for each unit and not for each soldier.** Squads are what the player commands, and eight bars in a trench would hide it. It is drawn in whole pixels by one draw call.

**Soldiers get their joints when the page loads.** It works out which bone carries which point: hips, back, head, three for each leg and each arm, and one for each thing they carry. Only the places of the joints are measured by hand (`web/src/render/soldier/rig.ts`). The alternative was a rigging service or Blender for each model, which would have to be done again whenever one is replaced.

**Movements are calculated, not recorded.** A pose is a few dozen numbers, such as how low the hips are and where each foot stands. The knees follow from that. Feet therefore stay where they were put at any speed and on any slope, any two poses can be mixed, and a soldier falls from what it was just doing. Recorded clips would slide at every speed but one. The project owner chose the movements from a preview in the browser.

**The simulation knows nothing of this.** What a soldier is seen doing follows from its speed, from being suppressed, pinned or at work, and from the shots it fires. Nothing was added to the snapshot, and results do not depend on it.

**Bones reach the graphics card as a texture, with only the rows in use sent.** All copies of a model are still one draw call, and one more for the shadows. Three.js can bend a model by bones, but only one copy for each draw call.

**In a trench nobody lies down.** They stand to fire over the edge, get on one knee when pinned, and slump down when they die. The preview had them kneel to fire, but the bank is higher than that. The carrier of a mortar never lies down either, and kneels beside the tube instead.

**The creatures scuttle.** They run low and level on six points, three at a time, with the blades stabbing the ground as a third pair of legs. The project owner saw this and a bounding run like that of a big cat next to each other in the browser, and found the scuttle far creepier.

**Creatures have 20 bones, and soldiers 16, or 17 with a tool.** All use the same code for drawing, for choosing a pose and for falling (`web/src/render/figures.ts`). Their joints, poses and movements are their own, because six limbs of three parts each, and a hood that tilts on the body, have little in common with a soldier. The number of bones is given to the shaders as a value, so that the shadows of all models still share one program.

**A blow is added to whatever the creature does.** It strikes while running, as the simulation lets it, and the legs go on. Afterwards the blades stay up for a while if it stands.

**Creatures tilt over edges, and soldiers do not.** They go into a trench head first and come out of it nose up, at up to 45 degrees. Their tilt follows the ground a little late, because the ground at the edge of a trench changes within one step. What a wall beside them does is left out, or they would lean against the air.

**The hood of the creature is dark at the front.** From the side, and from as high as the game is played, it looks much the same at both ends. The project owner wanted the front rim darker for that. The shader does it (`snout` in `web/src/render/unit-view.ts`), and the model stays as it was made.

**Dead creatures slump onto one flank, or lie on their backs.** Lying flat on their bellies, which was the first try, they looked as if they were still crouching to attack. In a trench they fold up, so that no leg sticks into a wall. With the body that low the knees would go into the ground, so they swing outwards instead.

**Turrets turn apart from the hull, and it matters in a fight.** A vehicle with `turret_deg_s` in `data/units.json` aims with its turret and fires once that points at the target, to within 8 degrees. The hull goes where it is driving, and a parked tank no longer swings round as a whole. Coming at a tank from behind now buys time: its turret needs 3.6 seconds for half a turn. Vehicles without the setting turn all of themselves, as before.

**A turret prefers targets it already points at.** One behind it counts half as much as an equal one in front. Without this it swings to and fro between two enemies and rarely fires. With nobody to aim at it looks ahead while driving, and stays as it is when parked.

**Turrets hardly change who wins.** The scripted player won `gap-held` in 65 of 100 battles, and in 68 before. That is within chance.

**The snapshot has a column for the turret.** Its direction is part of the simulation, so the page cannot work it out as it does the poses of soldiers. For everyone without a turret it repeats the way they face.

**Vehicles have a bone for the hull, the turret, the gun and each wheel.** The generated models consist of many loose pieces, so whole pieces go to one part or another by where they are (`web/src/render/vehicle/rig.ts`). Nothing is cut, and nothing had to be prepared in Blender. A shot throws the gun back, and a wreck keeps its turret the way it was.

**Wheels roll by the distance driven, and the front ones steer by how sharply it turns.** The page works out both from where the vehicle is, as it does for the feet of soldiers. The simulation has no wheels.

## Digging on from a trench

**A unit decides once whether it digs from inside.** It does if at least half of it is in a finished trench when it begins the order, and the plan joins that trench. Its people then stay below ground until the order is over. Others dig from above, as before. If each person decided anew for every section, a squad that came from the open would climb down into its own work halfway, and all four would crowd at one end.

**From inside, up to four dig at one end, in two rows.** A trench is two or three metres wide, so only two or three can stand at the end itself. The row behind digs as well, or half of each squad would stand idle. A test fails if digging from inside takes more than one and a half times as long as from above.

**Whoever finds no place waits close behind, and the order goes on for them.** Two squads in one trench therefore follow each other, and the second takes over when the first is sent away. Those who wait look for a place four times a second and not in every tick. With ten squads in one trench, looking every tick had doubled the time for a tick.

**The half-dug part is a wall for those inside.** The step up to it is lower than the one they can take, so when people pushed past each other, some ended up standing on it, half out of cover.

**A trench that is joined keeps its timber.** The first section of a plan overlaps the trench it starts from. Digging it used to turn those cells back into loose earth for a moment, and people standing there were no longer in a trench.

**A chain is one plan with corners.** The simulation could already lay out a line with up to 32 points, so only the page had to change. Enter confirms all pieces, and Escape takes back the last one. Right-click still puts the tool away.

**Trenches are planned with clicks, and the line follows the mouse in between.** The project owner asked for this instead of dragging. Enter digs only what has been clicked, which is the part drawn filled in. The piece that the next click would add has only its outline. While there is just a start, Enter digs up to the mouse. A drag from the start still makes a piece, so that nobody who tries it ends up with a single point.

**The buttons stay at the last corner while the mouse goes on.** If they followed it, nobody could reach them. For the same reason only the buttons themselves catch the mouse, and the ground below the rest of the bubble can be clicked.

**Lines join planned trenches as well as finished ones.** A branch can be planned before anything is dug.

**The page notices from the preview that a line is too long.** The limit of 120 m exists only in the simulation. If the preview ends well short of the line, the bubble says that the trench cannot be any longer.

## Seeing work in progress

**Whatever is unfinished has a ring above it that fills up, with a hammer or a spade in the middle.** The project owner chose the ring over a bar with a number. A bunker looks complete long before it is: at 77% it has its roof. The dashed outline alone did not say how much was left. The ring is there without selecting anything, because it answers a question about the site and not about the engineers.

**The simulation says how much of a trench is dug.** Only it knows how deep a trench has to be and which parts cannot be dug. While any work is left it says less than 100.

**A hammer or a spade beside the mouse says what a right-click would do.** It appears when the selected engineers can build, repair or dig what is below the mouse, and gives the exact percentage. The outline turns white as well. The page asks the same function that carries out the click (`visit`), so the two cannot disagree. Engineers who would dig there show no places in cover.

## The minimap

**The page draws it from what it already has.** The simulation sends the ground and everybody's place anyway, so nothing was added to it. North is always at the top, however the camera is turned.

**The ground is a picture with one pixel for each cell, painted only where it changed.** The copy of the terrain on the page already says which cells a patch really changed. The picture is then scaled to whatever size the minimap has, so maps of any size work. Taking a picture of the real scene from above was the alternative. It would cost another pass on the graphics card for each change, and trenches two metres wide would be lost in it.

**The ground is drawn as contour lines, one for every 1.5 metres and a stronger one for every 5.** Trenches and walls are solid marks, and craters are lighter the deeper they are. Before that it was a coloured picture lit from the north-west, but that was a bright patch in the corner of the new interface, and units stood out less. The lines come from the ground as it was before the battle. If each shell moved them, they would twitch, and a crater would be a knot of small rings. Where the ground is almost level there are none, and on a cliff there is a faint tone, because lines would run together.

**It has two layers.** Ground and units are drawn about 15 times a second. The outline of what the camera sees has a layer of its own and is drawn whenever the camera has moved, because at 15 times a second it would lag behind the mouse during a drag.

**The outline is worked out on level ground.** It takes the height that the camera looks at. Following every hill would make the line jump at each cliff. Behind the ridge it can therefore be off by some metres.

**There is one mark for each unit, in the middle of its people.** One for each person was tried first. Between contour lines those were too small to tell from a dash. Squads are round and vehicles are not, enemies are arrowheads, and selected units are amber, so colour is never the only difference. No unit is named in the code.

**A red ring blinks around own units while they are shot at, and around a bunker that holds them.** Soldiers count as under fire while they are suppressed at all. Nothing frightens a tank, so losing health counts too, for two seconds. Enemies do not blink, as that would only distract.

**A left click moves the camera, or gives the order that waits for a place** (owner). After F, or after a click on Move or Patrol, it sends the units there, as in other games, and the camera stays. The mouse is a cross then. With Shift the next click is for the same order, and a second click on the same place lets each go as fast as it can, both as on the field. The order is given as soon as the button is pressed, so a drag is no more than a click. At first a left click only ever moved the camera, and whoever pressed F and clicked there lost sight of their units and had given no order.

**All other tools stay in use, and their clicks belong to the field.** To dig, build, throw or fire somebody has to see the place. Whom to guard cannot be said there either, as two marks are often only a pixel or two apart. A right-click there always sends the selected units, also with a tool in use, and gives its order as soon as the button is pressed. On the field it waits, because it could become a drag. Here it cannot.

**It sends units to a place and not after an enemy.** Two marks are often only a pixel or two apart, so a click could not say who is meant.

**An order is also marked on the minimap.** The mark on the ground is usually out of sight when the order is given there.

**The wheel zooms over it as well, and the edge of the screen does nothing behind it.** Otherwise the camera would slide away while somebody clicks near the border of the map.

**Its place and frame are one block in `web/src/sight/sight.css`.** The code never asks where it is or how large.

**What it cost with the coloured ground, in `big-battle` at 1920x1080 on the computer named above:**

| Milliseconds on the main thread | Median | 99th percentile | Worst |
| --- | --- | --- | --- |
| All scripts of a frame, without the minimap | 4.50 | 8.5 | 16.5 |
| All scripts of a frame, with it | 4.27 | 8.0 | 18.8 |
| The minimap alone, over all frames | 0.01 | 0.17 | 0.45 |
| The minimap alone, when it draws the units | 0.11 | 0.23 | 0.45 |
| Painting the ground after a change | 0.05 | 0.18 | 0.19 |

These are eight runs of 12 seconds each way, in turns. The first two rows differ by less than one run does from the next. None of the 5,760 frames with the minimap came late. In two earlier rounds of ten runs each way, while other programs kept the processor busy, 104 of 7,068 frames came late with it and 16 of 7,170 without. Most of the 104 were in two runs, and the minimap alone never took more than 3.5 ms. Painting the whole map takes 7 to 10 ms, once, while a battle loads.

## Which way units look

**With units selected, dragging with the right button sends them to where the drag began, looking the way of the drag.** With nobody selected it moves the camera, as before. The project owner decided this. The keys and the edges of the screen always move the camera, also during such a drag. The other choices were to hold down a key such as Alt, or to move the camera with another button. The middle one already turns it.

**A right-click without dragging is the order it always was.** A drag shorter than 16 pixels is a click as well, because a hand is never quite still.

**A drag that begins on an enemy or a structure does what a click there does.** Attacking, going in and building have no direction to choose, and an order to move into a bunker's wall would help nobody. No arrow appears, so it is clear that the drag adds nothing.

**While a tool is in use, dragging with the right button still moves the camera.** Planning a long trench needs that, and the tool has the mouse until it is put away.

**Attack-move takes a direction with the left button.** Press F, then press, drag and let go, as for a bunker. F and a click still work. The order is now sent when the button is let go.

**Escape during the drag takes it back and keeps the selection.** So does starting a tool.

**The direction is a point in the `Move` command, `towards_cm`.** Bunkers already work that way, and a point needs no angles. It may be left out. Commands without it are written, read and carried out exactly as before.

**A new part of the state counts in the hash only where it is used** (`Added` in `crates/sim/src/hash.rs`). Otherwise every replay from before would have failed its check, although nothing in it went differently.

**Squads stand in ranks across the direction, up to five abreast.** Several units stand side by side, up to eight in a row, and further rows go behind. They keep the order from left to right in which they stood, so that they do not cross on the way. Without a direction units gather as they always did.

**A line that a wall or a cliff cuts short closes up.** A row of eight units can be longer than the open ground there. Whoever finds no place looks again halfway to the middle, and then in the middle. Without that, between a tenth and a fifth of all orders with eight units on the first map put soldiers on top of each other.

**Soldiers look for cover against that direction as long as they know of no enemy.** A known enemy matters more. Their places may then lie beside the line, because cover is worth more than a straight rank.

**The direction counts once they are there.** Whoever stops on an attack-move to fight looks at the enemy. Turrets and soldiers turn to a target wherever it is, and back when there has been none for two seconds. Without that wait they would turn away after every enemy who falls. A hull with a turret does not need to wait, so it always shows its front to the side it was told.

**A machine gun is set up along the direction, and prefers targets in its arc.** If someone comes from another side it still turns, which takes as long as setting it up always did. Holding its side at all costs would let it be shot from behind without an answer.

**The preview shows where each one will stand, and which way.** The simulation answers with the function that also carries out the order, so the page works out nothing itself. Vehicles are shown only during such a drag, since they have no cover to compare. Marks for places in a trench hang level with the earth beside it, because its near side would hide them. In a narrow trench soldiers push each other up to a metre away from their marks. That is so without a direction too.

**The preview now knows the cover at the ends of a long line.** It used to look only near the middle and said 0% for anyone further out.

## Where an attack ends

**The route of an attack ends where the unit will stop and open fire.** It used to lead right up to the enemy, with a ring for each soldier around them, although nobody was going there. Behind a ridge it goes on to where the enemy can be seen. A unit that can fire from where it stands shows no route. Those who really go up to the enemy still show it: creatures, squads that storm a bunker, and anyone whose weapons cannot hurt the target.

**The hint asks the rule by which soldiers choose their targets.** A unit stops on its way as soon as one of its soldiers aims at the enemy it was sent after, and infantry once most of them do. So the simulation puts one soldier for each kind of weapon in the unit on a point of the way, and asks whom he would aim at (`choose_among` in `crates/sim/src/world/combat.rs`). Range, line of sight, spotters for mortars and own troops too close to the blast all count without being named again. A formula of its own for range and sight was the alternative, and it would sooner or later say something else than the soldiers do. For infantry it also knows how far behind the first each of them walks, and so where enough of them can fire. Tests compare the end of the hint with where the unit then stops.

**It looks every two metres, and skips what is out of range.** Whoever is 80 metres too far away has at least 80 metres to go, whichever way that leads. Searching from the enemy backwards, or halving the way again and again, would need fewer looks. But a line of fire can open, close behind a rock, and open again, and the unit stops the first time.

**How well it agrees was measured on the first map with the real units,** in 80 attacks at random for each kind. When the order is given, the hint is off by one to three metres in the middle case, and by less than six in nine out of ten. The worst was 29 metres, for a tank that then took another way round the ridge. The hint is asked for again all the time, and the last one before they stop was never more than 8.5 metres off. Since rifle squads close in, their hint is off by 1.9 metres in the middle case and by less than 4.5 in nine out of ten. In the same 80 attacks it was 3.4 and 6.2 before. Against the hands of the guild, whom rifles can hurt only from the side, it is 2.3 and 8.3, and was 3.3 and 7.4.

**An arrowhead at its end points at the enemy, and a gun sight lies on the ground around them.** The route no longer reaches the enemy, so without that nobody could tell who is meant. The sight is red, as the marks of all attacks are, and closes in on them when the order is given. There is one for each enemy unit, however many attack it. A ring for each of its soldiers was the alternative, but those look like the rings of a selection. If the enemy is in a bunker, the bunker is outlined in red instead. Where the ground is much higher or lower than in the middle of the sight, parts of it are left out, because it would otherwise climb up a cliff.

**What the query costs, in `big-battle`, with all 34 units of a player selected:**

| Milliseconds in the module that the page uses, median | Before | Now |
| --- | --- | --- |
| On their way as the scenario begins, second 1 / 5 / 10 | 0.34 / 0.25 / 0.15 | 0.15 / 0.07 / 0.07 |
| All attack the same enemy | 3.95 / 3.51 / 0.99 | 3.12 / 2.79 / 1.08 |
| Each attacks one of its own | 0.30 / 1.73 / 0.98 | 1.07 / 1.77 / 1.38 |

Closing in added about a tenth. With all 34 attacking and everybody in sight, one answer took 0.6 to 1.15 ms before and takes 0.75 to 1.2 now, outside the browser. The ticks take as long as before.

The page asks about eight times a second, and not on the thread that draws. The first version took ten times as long as before. Four things made up for that. It looks for a clear line before it works out how good a target is. What the spotters of a mortar see is remembered for the length of one question. A line of fire is checked at every eighth point first, since most lines that are blocked are blocked by something large; this gives the same answers and helps the battle as well. And whether the way ahead is straight from here on is looked at every two metres instead of every half.

Known limits:

- Queued orders are drawn as straight lines, as before. Their attacks end where the enemy would be in sight from that line.
- For a mortar, the hint counts on those who see the enemy now. If they move away, it changes.
- A squad's route is drawn for its first soldier. Another one may see the enemy a little earlier.
- Infantry that finds good cover on the way stops there, and the hint does not know that beforehand.

## The interface: Sight

**The whole interface looks like a gun sight: pale marks cut into dark glass, without panels or boxes.** The project owner chose it on 26 December 2026 from three mockups that could be tried in the browser, because it feels the most immersive. So the battlefield stays as clear as possible, and that comes first when things have to be weighed against each other. Amber is only for what is in use. Red is only for danger.

**Its weakness is readability, so the glass is dark right behind the marks, and only while there are any.** With nothing selected the lower edge is clear. Shade over the whole edge would have been simpler, but the picture is what the player came for. On bright sand every text has a contrast of at least 5 to 1, without counting the dark edge of the letters. Fewer than one pixel in 200 is brighter than that sand. On the very brightest stone the large countdown still has 3.5 and small text 4.2. In front of a white flash it can fall to 2.5 for a moment. This was measured at 1920x1080 and 1366x768.

**Portraits stand on the lower edge, large for one unit and in a row for several.** Each soldier has a part of the scale below, a wound shortens it, and a cross is somebody who has died. If they do not fit, they are put together by kind. How many fit is worked out from the width of the window.

**Portraits are files of their own, and which kind of unit has which is beside its other looks** (`FACES` in `web/src/render/unit-view.ts`). All of them are equally high, and the figures stand on the lower edge in the same scale. One size in the styles therefore fits all, and a file with the same name replaces a portrait. They are 464 pixels high, twice what is shown at most on a screen of 1080 lines, and are loaded with the page. They are not equally wide. The words beside a lone portrait begin where the picture ends, because a fixed place for it let the machine gunner cover their first letters.

**One picture stands for what a unit is doing, the most urgent one:** pinned down, then under fire, digging, building, idle. Three at once could not be read at this size. A lone unit says it in words as well, with how far its work has come.

**Every snapshot says what each unit was told to do.** The page cannot tell somebody who is walking from somebody on the way to dig. Three bits of a word that was there already are enough, and nothing gets larger. How far the work has come is asked for twice a second, and only while one unit is selected.

**Idle and under fire last two seconds at least.** Between two shots, or between two sections of a trench, a unit has nothing to do for a moment. The words would flicker.

**The time scale is as long as the battle.** All waves are on it from the start, and it is divided into minutes. In the mockup it was always eight minutes long, and the last waves would have been missing.

**The groups are on a scale at the left, and only their numbers are left of it until the player wants to see more.** In full, a group shows what most of it is, how many units it has and what is left of all of them together. That is looked at now and then, but it hid 4 to 6% of the picture all the time. The numbers hide about 0.1%. They are a quarter smaller then, and each stays where it is in the whole list, so nothing jumps when the rest comes back. This was chosen in a mockup with a real battle behind it. The alternatives were numbers in full size that were more see-through, which were hard to read on light sand, and numbers of which only the outlines were left.

**The mouse opens the list by resting on a number, and so does a tap of Ctrl.** The mouse rests when it has not moved for an eighth of a second. It does not open the list on its way past, at the edge of the screen where it moves the camera, while a button is down or while a tool is in use. The whole list then keeps itself open for as long as the mouse is on it. A tap of Ctrl opens it for four seconds, and a second one closes it. Ctrl is right below the hand that moves the camera, and alone it does nothing in any browser. It only counts as a tap if it goes up again within half a second and nothing else is pressed meanwhile. Keys that were held before, such as the ones for the camera, do not matter.

**Clicks go to the ground behind the numbers.** A box can begin there, and an order can end there. After such a click the mouse has to rest for longer before the list opens. Only the mark for idle engineers can be clicked at all times, because it is there for that.

**A group that is being shot at stands out in both forms,** because it may be far outside the picture. In the list it turns red and has a blinking burst. Among the numbers it is dark on a red tag, like the plate of a post in danger. A red number alone was too easy to miss. The whole line instead would have come and gone all through a fight.

**A group that has just been saved shows its line for two seconds.** That is the answer to the key, and it says who is in it.

**Groups that are not there take no room.** They used to be small ticks, so that each number kept its place. Now a number moves down when one before it is saved. That only happens when the player does it, and nine lines are too much for three groups.

**Idle engineers have a mark below the groups, and the full stop goes from one to the next.** Each press selects one unit and moves the camera there. Selecting all of them at once would send every squad to the same work. Engineers in a bunker or under fire are not idle, nor are those who stopped less than two seconds ago. The mark is hidden when nobody is idle. While only the numbers of the groups are there, it is their picture and the key, without how many they are.

**During a battle the browser asks before it leaves the page while Ctrl is down.** Ctrl with W closes the tab, W moves the camera, and no page can prevent that. The question only comes then. The buttons of the browser close or reload the page without one, and so does everything once the battle is won or lost. Ctrl with R asks too, because it would end the battle just as well. It was tried in Chrome 159 and Firefox 162 on Linux. Browsers only ask if the player has clicked somewhere on the page before.

**The battle is paused behind that question.** Nobody can see it properly there or give an order. Whoever stays goes on with Space, as after leaving the tab, because they have to look first. The simulation is in a worker, which still gets the message while the browser asks. In both browsers a battle was no more than five ticks further after five seconds of the question, instead of a hundred.

**A key that was held before Ctrl is kept from the browser.** Otherwise a tap of Ctrl while D moves the camera sets a bookmark in Firefox, because the D goes on repeating. A shortcut that is really meant begins with Ctrl, and works as always.

Known limit: **in Firefox, a tap of Ctrl while W is held down closes the tab without a question.** Firefox takes the repeating W for Ctrl with W, and the next repetition for a second wish to close, which it obeys at once. A page that always wants the question is closed in the same way, so this one can do nothing about it. With Q, Firefox asks whether it should quit, and the battle goes on behind that question. Browsers keep these two for themselves, so the page never hears of them. It was seen on Linux with X11. Chrome does neither. In Firefox, nothing happens to the page while the arrow up is held or the mouse moves the camera at the edge of the screen, and the list opens as it should.

**Orders that nobody selected can carry out are crossed out and stay in their places.** They used to disappear. Then the ones beside them moved, and a click could hit the wrong one. The button for firing at a place is hidden instead, but keeps its room (see "Firing at a place").

**A click on a button leaves the keyboard with the battle.** Otherwise W, A, S and D would do nothing after it, and Enter would press the button again and not dig the trench. The buttons can still be reached with Tab.

**A second click on a portrait does what the first one was for.** The first click of a double click already selects only that unit, and the row would close up under the mouse. It therefore stays as it is for 0.4 seconds.

**K opens the list of all keys, with a way to start again.** Escape was the alternative, but it already takes back a step, puts a tool away and clears the selection. R starts again only while the list is open or the battle is over. The list is on a page of its own now, and Escape opens a menu once it has nothing else to do (see "Start screen, menu and keys").

**The page is made once, and afterwards only what has changed is written.** Whatever moves does so with a transform, which needs no layout. What is shown about units is brought up to date about seven times a second.

**Below a width of 1,150 pixels the interface gets a shorter form.** That is a laptop with the page at 125% or 150%. Text cannot shrink any further there, so the names below orders and portraits go, and so does the briefing. Names still appear when the mouse rests on something. A test looks at six sizes and fails if anything covers anything else.

**It costs about as much as the old interface.** In `big-battle` at 1920x1080, with all own units selected and five groups, all scripts of a frame take 4.1 ms on average with the old one and 4.2 ms with this one. That is from eleven runs of 12 seconds each way, in turns. The difference of 0.16 ms is no larger than its own uncertainty, as single runs of either lie between 3.8 and 4.9 ms. The interface and the minimap alone take 0.83 and 0.85 ms of that. None of the 7,920 frames on each side came late.

**The font is D-DIN, under the SIL Open Font License.** It comes from signs and technical drawings. It is in the repository, so the page asks no other server. No text is smaller than 12 pixels.

## The rifleman of 2150

**The body and the rifle are two models from Tripo, joined in one file.** The body was made from a front and a back view with its arms spread, and the rifle from a picture of its own. `scripts/prepare-model.sh` with `--item` hangs the rifle in the air in front of the body and puts both textures in one picture, so a soldier is still one draw call.

**The hands hold the weapon, and the elbows follow.** A pose still only says where the weapon points. Each hand has its place on the weapon, and the arm is worked out from there in the way that the knee follows from the foot. An arm that is too short brings its shoulder along by up to 12 cm. The fingers of the model are open, and are bent around a handle when it is loaded.

**The weapon is held so that aiming is exact.** Where it lies at rest follows from what aiming does to the back and the arms (`aiming` in `rig.ts`), which has to match `aim` in `MANNERS`. A test compares the two.

**He is 12% broader than Tripo made him.** With real proportions he looked thin from the height of the game camera. `--broad` does this while the model is prepared, and the others have it as well.

**He costs about 8% more per frame than the one before.** That is for a battle of 400, drawn as fast as the computer can: 140 frames per second instead of 152. Cutting him from 3,000 to 2,000 triangles gained 2%, so he keeps them.

**To throw, the right hand lets go and the left one keeps the weapon.** The other way was to put the weapon on the back, but that takes longer than the throw, and the arm hides the weapon anyway. The hand goes round its shoulder on a circle, so a pose has only three more numbers for it: whether it throws, where on the circle it is, and how far the arm is stretched (`web/src/render/soldier/throw-moves.ts`). The arm goes back for a third of a second, and 0.6 s after the start the thing leaves the hand, above the head. Whatever is thrown has to appear there and then, so the time is a constant that others read. After 1.25 s both hands are back.

**Only the upper body throws, so it works on the run too.** Whoever stands takes a step into it. Under fire they do it on one knee, and those who lie come up that far, because nobody throws well from their belly. In a trench they throw over the edge, and when pinned only the arm comes above it. Nobody lets go of a gun that is set up. The movement knows nothing of what is thrown, so smoke and grenades can share it.

**Not yet:** nobody reloads, and the dead keep hold of the rifle. The magazine is a loose piece of the model, so it can get a bone of its own.

## The rest of the present army

**All soldiers share one set of joints.** Tripo gave the gunner, the engineer and the carrier of the mortar the build of the rifleman, so hips, knees and shoulders are where his are. What is on their backs moves the middle of the model, and that is measured for each.

**Engineers carry two things, and swap them.** The shovel is on the back while they fight and in their hands while they dig, and the weapon is then on the back. It changes over at once, in the middle of getting into the pose, which nobody notices at playing size. The one with the launcher is a model of its own, with the same body.

**The mortar stands on the ground.** It is carried while its squad walks, and is set down beside the front knee of its carrier when they stop. The tube turns towards the target on its plate. After a shot the carrier covers both ears. When the carrier dies it stays standing.

**Planks and shells are not painted in the team colour.** They are as high as the helmet, so they would get it (`paintBack` in `web/src/render/unit-view.ts`). The drum that the gunner had at first kept it, because it told from above whose gun that was.

**Everything on the back goes with the chest.** The planks and shells are as high as the head, so going by height alone they would bend as it turns. Loose pieces behind the body are told apart by that, and the shells of the mortar, which are one with the body, by how far back they are.

**The new army costs the graphics card no more than the old one.** With 400 units on the move it takes 7.5 to 7.6 ms per frame, and it took 7.3 to 7.6 ms before, at the same clock of about 1,750 MHz. Under shellfire it is 6.4 ms instead of 6.5 ms. A frame has 16.7 ms.

**It costs the page 0.3 ms more per frame,** 4.3 instead of 4.0 ms with 400 units, because soldiers have 16 bones instead of 10. Some runs of the frame-rate tests had late frames, more of them with the new army, and this was measured to find out why. In 18 runs by turns, old and new, no frame was late in either. The late ones came from other programs that were busy at the time.

## Tanks over trenches

**A tank lies on the highest points below its tracks.** It used to be drawn at the average height of five points, and over a trench some of those were on the floor. Now the ground is looked at along both tracks, and the hull lies where it tips neither way, as a stiff body would (`web/src/render/tracks.ts`). It climbs the bank, crosses level at the height of the banks, and comes down on the other side. The tracks curve up at their ends, so it gets onto things gradually.

**For a vehicle, a trench is as high as its banks.** This is the same for a trench that is only half dug. Without it, the front of the tank fell into a trench three cells wide for a moment before it reached the far side, and a tank driving along the edge would have rolled in. The simulation lets it drive there, so it has to look possible. Craters are followed down to the bottom. Walls and buildings next to it do not count.

**How it lies is mixed with how it would lie a little further ahead and back.** A stiff body tips over an edge in no time at all, which looks like a fault. A short delay of 0.05 seconds takes out what is left of the rattle, and when the ground below it is blown away, it drops at a limited speed. The alternative was the delay alone, but one long enough to hide the tipping also lets the tracks sink into the bank.

**It rocks on the way over.** The project owner liked the speed of the crossing, and asked for a bumpier one that explains why the tank slows down. A stiff body as long as a tank crosses a trench without a stir, because its nose is on the far bank before its middle leaves the near one. So it is tipped towards the half that hangs over the trench: five to six degrees nose down, and about four nose up once the tail hangs there. Its tilt also swings past the end a little before it stops. Only the picture changes, and the simulation does not know about it.

**Springs below every wheel were tried and dropped.** They rocked as much, but the tracks sank more than 20 cm into the banks, or jumped by 6 to 8 cm within a frame when stops held them up.

**How long the tracks are and how far apart is written with the look of the unit** (`tracks` in `web/src/render/unit-view.ts`). A new model of a tank may need other numbers. Whatever has none, such as the light vehicle, is placed as before.

**A tank no longer stops at a trench, and drives over it at half speed.** It used to stand still for 0.55 seconds at each wall, as infantry do when they climb, and went at a quarter of its speed in between. The standing still was what looked stuck. `climb_cost_cm` is now 0 for tracks, and `trench_speed_percent` is 50 where it was 25. At 60 or 70 the trench costs hardly more than its banks do.

| Tank on level ground | Before | Now |
| --- | --- | --- |
| Time lost to a trench, straight across | 3.5 to 3.9 s | 1.1 s |
| The same, at an angle | 3.5 to 4.5 s | 1.1 to 1.6 s |
| Of that, standing still | 1.1 to 1.2 s | none |
| Largest change of height within a frame, straight across | 2.1 m | 2 cm |

**Who wins does not change by more than chance explains.**

| Scenario | Seeds | Passed before | Passes now |
| --- | --- | --- | --- |
| `crossing` | 40 | 40 | 40 |
| `passing` | 40 | 40 | 40 |
| `digging` | 40 | 40 | 40 |
| `hold-the-gap` | 120 | 97 | 98 |
| `gap-held` | 120 | 76 | 77 |

**A trench wall is no climb for a tank.** The project owner saw a tank turn a full circle before it crossed. Trench walls were still climbs in its map of the ground, although they no longer cost it any time. So the way across did not count as clear, and it was led over the trench from one exact point to the next. Half a metre beside such a point, it turned round on the spot to get there. Now a climb that costs nothing is ordinary ground (`survey()` in `crates/sim/src/nav.rs`).

**A tank drives over the heads of those in a trench.** Seven riflemen in the trench used to push it aside together, and could hold it there for good. They stand half a metre lower than the banks that carry the tank, so now neither is in the other's way. The tank does not hurt them. On open ground everybody makes way as before.

This is from 110 drives across the trenches of the sandbox for each row. Wasted turning is how far the hull turns beyond what its change of direction takes.

| | Before | Now |
| --- | --- | --- |
| Wasted turning, nobody in the trench, half of all drives | up to 128° | up to 48° |
| The same with soldiers in the trench | up to 182° | up to 48° |
| The same with soldiers, nine in ten drives | up to 985° | up to 176° |
| Not there after 45 seconds, of all 330 | 22 | none |

**The scripted player of `gap-held` keeps its first tank behind the trench now.** Its order was to stand 3 m in front of the trench. In 63 of 64 battles the tank never got there: it stood on the trench to the end, held by its own soldiers. Now it gets there every time, and that is a bad place. So the order was changed, not the weapons. The share of battles that has to be won is the same as before. Each row is 240 battles.

| Orders | Battles won |
| --- | --- |
| In front of the trench, but stuck on it, as it used to be | 162 |
| Both tanks in front of the trench | 126 |
| The first behind it, the second in front, as it is now | 177 |
| Both behind it | 215 |

**A wreck keeps lying the way the tank lay.** Its cells hide the trench below it, so it cannot be worked out again.

Known limits:

- A tank that drives lengthwise over a trench floats on it as if on planks. It is about as wide as the trench, so that shows mostly from low down.
- A tank that comes at a trench at a flat angle turns to cross it more directly, and slows down for that turn while it is on top of it.

## A ledge to shoot from

**A ledge runs along both walls of a trench, one metre above the floor.** From the floor to the top of the bank it is 2.3 m, so nobody could see over it, let alone shoot. Real trenches have a fire step for that. The project owner chose it from five options that were built in the browser: this one, boxes under each soldier, a walkway of planks, and nothing but the ledge. Every four or five metres something half as high stands in front of it to get up by, which is a crate, a few sandbags or a board on two posts.

**The mesher builds it from the same lines as the boards on the walls.** So it needs no rules of its own: it is there once a trench is finished, it goes together with the walls when a shell breaks them, and it adds no draw call and no shader. Its corners are cut like a picture frame. The walls just outside a chunk are looked at for that, so two chunks agree about a corner that lies between them. Where a trench has only one cell left there is no room for it.

**The low steps are laid out so that none is beside or opposite another.** They stand in every cell where x + 2z can be divided by five. That holds for trenches in any direction, and each chunk can work it out alone. The first try counted along the wall instead, and that went wrong where a wall runs diagonally.

**Nothing lies on top of the ledge.** The picture that was chosen had boxes and sandbags up there, but soldiers stand wherever the simulation puts them, and would stand inside those. What varies instead are the low steps, the shades and gaps of the planks, and here and there a board is missing.

**The floor between both sides is about 0.75 m wide, and 0.4 m beside a low step.** That is enough for one at a time. Making trenches wider would change cover and what fits over them.

**The simulation knows nothing of the ledge.** It has no heights for people, and its rules for cover already say that someone in a trench can shoot over the bank. So only the picture was wrong, and only the picture is changed. State hashes and the results of all scenarios stay as they were.

**Whoever stays in a trench stands on the ledge, also when nothing happens.** Then they are up there in time for the first shot, and the player can see that a trench is manned. They get up after a third of a second without moving, which takes 0.8 seconds in two steps, and turn to the wall for it. Without that turn they rose sideways and seemed to float. Whoever sets off gets down, because the floor is where there is room to pass others. Only those who go over the top climb out straight from the ledge. Engineers who dig, carriers of a mortar and creatures stay on the floor.

**A mortar stands on the floor along the trench.** Its plate is beside the front knee, so whoever knelt towards the target had it inside the ledge. Now the carrier kneels lengthwise, whichever way round is nearer to the target.

**They choose the wall in front of them, but not at any price.** Nearer is better, looking towards it is better, and somebody else in that place is worse. In a trench of the usual width that puts most of a squad at the front, and the rest shoot across from the ledge behind. They ask again once a second and go over by way of the floor, so a new target on the other side is no jump.

**They are drawn a little beside the place that the simulation has for them.** On the ledge that is towards the wall, and along it by up to 0.9 m if two would stand in the same place. In `big-battle` it is 0.3 m for half of them and less than 1.2 m for nearly all. Everything that belongs to someone therefore asks where they are drawn: rings, health bars, clicks, muzzle flashes and tracers.

**Pinned soldiers stay up there, crouch or sit below the edge, and hold only the weapon over it to shoot.** In `big-battle` seven of ten shots from trenches come from pinned soldiers, so this is what is seen most. Climbing down and up again for each would take longer than the pause between two shots. For the same reason those who reload only duck: with a launcher after every shot, with a rifle after every fifth.

**They duck while a vehicle drives over them.** A tank crosses a trench at the height of the banks, and someone standing on the ledge would stick out of its floor. Everyone within 4.4 m of the middle of a vehicle goes below the edge until it is past.

**The dead slide down to the floor.** They come to rest against the front of the ledge with the legs along the trench. Left on the ledge, they would hang in the air as soon as a shell takes it away.

**The flash is at the muzzle whenever that is above the bank.** Before, a shot from a trench began 25 cm above the edge whatever the figure did. That remains only for those who are seen to shoot from further down, on their way up for example.

## Sound

**The sounds are generated, by three models.** The project owner asked for Comfy Cloud. Four models made the same rifle shot, tank gun and explosion, and they were compared by measuring and by looking at their spectra. Pika SFX makes the cleanest single shots, impacts and cries. ElevenLabs v3 lets a sound die away naturally, and is best at spades, hammers and anything that goes on. Mirelo SFX 2.0 made one good tank gun and one good explosion. Stable Audio 3 cost least, but its shots were clipped or cut off, so none of it is used.

**Nobody has listened while they were chosen.** They were judged by their beginning, length, loudness, clipping and spectrum. That finds a late or distorted shot, but not an ugly one. `sources.json` therefore names every recording, so that one sound can be exchanged alone.

**A shot begins within 6 ms.** A recording often starts with silence. The script cuts it off, and the page skips what an MP3 decoder adds in front. Horns and whistles may swell.

**All files are MP3 with one channel.** Every browser decodes MP3. Opus would be smaller, but older versions of Safari do not take it in every container. The page decides what comes from the left and the right, so a second channel would be wasted. The 130 files have 2.3 MB in all, and are loaded once the battle is on the screen.

**Loops hide their seam in the file.** MP3 adds silence at both ends. Each loop file therefore has 0.1 seconds more on either side than is played. Every loop runs twice, half a round apart, once for each ear, so it is wide without a second channel.

**What is heard is decided apart from playing it.** `web/src/audio` has a part that knows nothing of Web Audio, and is tested: how loud something is from where the camera looks, on which side, and whether it gets one of the 32 voices. The nearest and most important come first. An explosion takes the place of a rifle, and never the other way round. `speaker.ts` only does what it is told.

**Of each sound only a few are heard at once, and each further one is quieter.** 400 units fire about 50 times a second. At first that was an even roar, whose level stayed within 4.5 dB for most of the time. Now it is 7 dB, with fewer voices for small arms and with distance that counts for more than in reality. Everything below 45 Hz is cut from the files, because it only added up to a rumble.

**A compressor and a limiter keep it from clipping.** 30 seconds of `big-battle` peak at -5.4 dBFS at full volume. Browsers turn up what goes through a compressor by a fixed amount, which made quiet moments louder than they should be. That is taken back.

**Distant explosions have recordings of their own.** From 75 metres on, with the height of the camera, a dull boom is played. Muffling the near one sounds like a blanket, not like distance.

**The page listens to the simulation, and the simulation knows nothing of it.** Shots, hits and explosions come from the events of the snapshots. Spades, hammers, engines and creatures follow from what the units on the screen are doing.

**Digging and building sound by the strokes, not as a loop.** Each engineer has a stroke of its own, and a few of them together sound like people at work. Whoever builds hammers five times out of eight, sets a timber down twice and saws once. Each one is a stroke ahead of the next, so that no two of them saw in step.

**The sound starts without speakers and gets them a moment later.** Browsers allow sound only after the first click or key press. Asking for the speakers then held the page up for 50 to 140 ms, and dropped frames once per visit. Chrome can make an audio context that is connected to nothing, which takes 1 to 5 ms, and connect it in the background within about 100 ms. Nothing is played before that, because it would be lost. To make the context while the page loads would also have been quick at the first click, but Chrome complains about that in the console each time. Browsers that cannot choose their speakers start as before.

**The sound card is let go while the page is hidden or muted.** The context is suspended then. While the battle is paused only the loops fall silent, because the page still answers clicks.

**The volume is kept apart from what shows it.** `Volume` holds the setting, remembers it and tells whoever watches. The button at the top right is a plain one for now, and the new interface can replace it without touching the sound.

## Engineers go on by themselves

**Whoever has finished building or digging goes on to unfinished bunkers and trenches nearby, and whoever was sent to repair goes on to damaged ones.** (Trenches count as damaged since "Trenches that were shelled" below.) The project owner decided this, and that nobody changes from one to the other by themselves. So builders leave a damaged bunker alone, even right beside them.

**An order now says whether it is a repair.** Building and repairing are still the same work. But a bunker that is finished in the meantime looks the same as one that was damaged, so the order has to remember what the player meant.

**A squad remembers the last work that a player sent it to, and forgets it with any other order.** That is all there is to it: a squad that was told to stop, to move or to go inside has nothing to go on from, and stays. A queued move after a bunker works like that too.

**They stay ready for more, and do not only look once.** A squad that finds nothing goes to work that turns up later, such as a bunker that is hit again or a trench that is planned beside it. The alternative was to end it as soon as nothing is left. Then a repair squad would stand beside a bunker that was hit ten seconds too late, and this is just what the player should not have to notice.

**Nearby is 40 metres from where the player sent them** (`goes_on_cm` in `data/units.json`). It is not measured from the last thing they built, or they would wander across the map. From a trench it is measured along all of it. A trench counts if any unfinished part of it is that close, and is then dug to its end.

**Work is under fire while an enemy has it in range who shot at somebody on our side, or was shot at, in the last 20 seconds.** Squads already remember those enemies and forget them when they are dead, so this costs nothing new. It works for places where nobody is at the moment, and the last thing a dead squad saw counts as well. Counting shots that land near the work was the other choice. It would call a bunker quiet as soon as the squad there had run away.

**They leave what they found themselves if they are shot at there, and an order from the player holds under fire.** They stop where they are and take cover like anybody without orders. When the enemy is dead or has not been seen for 20 seconds, they go back.

**Free squads go where the fewest others work, and of that to the nearest.** So they spread first, and help each other when there is less work than squads. They look one after the other, never all at the same moment. Nobody changes to something else before the work is finished, so two squads cannot swap places. No more go to a bunker than there is room for around its walls.

**An order given with Shift comes after what they found.** They seem to be at work like any other squad, and Shift means "after that". Any other order takes them away at once.

**The line that says what a squad does calls it another one:** "Building another bunker, 40%". The hammer or the spade on the portrait and the route are the same as for an order.

**A free squad looks once a second, and only if it was sent to work before.** In that second it stands still, which looks like looking round. In `big-battle` a tick takes as long as before. With 25 free squads added to it, and 30 trenches near them that they cannot get to, it takes 1.05 ms instead of 1.03.

**Replays without building and digging stay valid.** What squads remember counts in the hash only for those who have something to remember. The new number in the data does not count by itself, but only once a squad uses it. In the scenarios only `bunker-build`, `digging` and `gap-held` have other hashes than before.

**Two scenarios check it:** in `more-building` a squad with one order finishes three bunkers and a trench, and leaves alone a damaged bunker and a plan that is too far away. In `more-repairs` a squad with one order mends four bunkers and does not touch an unfinished one.

Known limits:

- Nearby is a straight line. Work behind a cliff is reached by any way round, however long.
- An enemy who has not fired yet, and whom nobody has shot at, does not count. The first shots make them stop.

## Pausing, and how fast a battle goes

**Space pauses the battle and lets it go on, and it does so whatever has the focus.** It was free, it is the largest key, and other games use it for the same. A button that has the focus would take it, so the page looks at the key first. Enter still presses such a button. Only where something is typed or chosen from a list does Space keep its usual meaning.

**Leaving the tab pauses, and coming back does not go on.** Whoever comes back has to look first. The sign in the middle says which key goes on. It is no button, because it lies over the field, and during a pause orders are given there.

**During a pause the page shows what the battle will look like once the orders are obeyed, and the battle itself does not have them yet.** Orders take effect on the next tick, and during a pause that never comes. So the simulation makes a copy of itself (`Session::foresee`), gives the orders to that one, works out all ways there at once, and answers the page from it. In `big-battle` the route of a new order for all 34 of our units is there after about 15 ms. Routes, queued orders, planned trenches and bunkers, and what a unit is about to do all follow from that, without anything on the page that is only there for a pause. The alternative was to obey orders at once in the real battle. Then the order in which two players' commands count would depend on who is paused, and a replay would have to say when somebody paused.

**So neither a pause nor the speed is in a replay.** A test gives the same orders with and without a pause, and compares the hashes and the replays.

**Everything that the battle moves stands still, because it runs on the time of the battle.** That was so for effects, for the rocking of a tank and for sounds. Only the mark for being under fire went by the clock, and would have gone out during a pause. A test compares two pictures of a paused battle, and they are the same to the pixel. The small map still blinked where somebody was under fire, which that test only saw once grenades had changed its battle. In a pause it stays bright now. The camera, the marks for orders and the page go by the clock.

**There are four speeds: half, normal, double and four times, with plus and minus.** Eight times would be next, and nobody could follow that. Four times was only to stay if a battle of 400 is smooth with it, and it is. In `big-battle` at 1920x1080 it runs at the full 80 ticks a second. A tick takes 2.5 ms, and 3.9 ms at the 95th percentile, where 12.5 are allowed. In ten seconds each at normal, double and four times the speed none of 599 frames came late. On a computer that cannot keep up, the battle goes slower than it says and does not stutter.

**The two keys go by what is written on them, not by their place.** Everything else goes by the place, so that W, A, S and D lie together on every keyboard. Plus and minus are somewhere else on most of them. Where plus is above a digit, it stays with the groups, and there is the number pad or the page with the settings.

**The speed is shown only while it is not the usual one,** at the top right with a button for each direction. A click on the speed itself goes back to normal. The settings have all of it too, for those who do not know the keys.

**Starting again ends a pause and keeps the speed.** Whoever starts a battle wants it to run.

Things that can still change: the keys, the four speeds, and whether the tab should pause. In a battle between players over a network a pause needs rules of its own.

## Selecting the whole army

**G selects everybody who fights, wherever they are.** The key was free and lies between F and T, so the hand stays where it is. Engineers are left out, because they have other work, and the full stop finds those. "Who fights" is not a list of names: it is whoever can neither dig nor build.

**Whoever is inside a bunker is left out as well.** Any order to go somewhere brings them out, and there they are worth the most.

**Those in a trench are selected, the page says how many they are, and a second G leaves them out.** They are part of the army, and in an emergency everybody is needed. But a single right-click then empties the trenches. The choice was between three things:

- Never selecting them. Then "everybody" is a lie, and a player who wants them has to look for them one by one.
- Leaving them out first, and taking them with the second press. That is the safest, but in `hold-the-gap` nearly everybody ends up in a trench, and the key would seem to do nothing.
- Selecting them first, as it is now, and saying so above the orders, right where the player is about to click.

A squad counts as in a trench if at least half of it is. So does one whose gun is set up, wherever that is, because it would have to be packed up first. Otherwise a second G would take the machine guns away from the edge that they guard.

**Tab picks out one kind of the selected units, then the next, and Shift+Tab goes back.** The portraits of the others are dimmed, and the line above the orders says which kind it is. The buttons and tools that belong to a kind are for that one only, such as digging. Moving, attacking and stopping are still for everybody, as are right-clicks. Escape returns to all of them, and another Escape selects nobody. At first no kind is picked out, because all buttons then work as they always did.

**Tab only does this while units are selected and nothing on the page has the focus.** Otherwise it goes from button to button, as in any page. That holds for an open menu and the panel at the end of a battle too. Whoever plays without a mouse gets to the buttons by pressing Escape first.

Things that can still change: the key, whether the first press takes those in trenches along, and whether the kind that is picked out should be the only one that attacks.

## Group numbers on the units

**The numbers of a unit's groups are at the left end of its health bar, and show whenever the bar does:** for selected units and the one below the mouse. Numbers above everybody at all times would be in front of the soldiers, and the scale at the left says already how each group is doing. A unit in several groups shows all of them, the smallest first.

**While H is held, everybody shows health and numbers, the enemy's units too.** Letting go hides them again, so nobody has to remember to turn it off. Alt is what other games use for it. In a browser Alt opens menus together with other letters, and whoever goes to another window with Alt and Tab never tells the page that the key was let go. V stays free for showing ranges.

**The numbers are drawn with the bars and not by the page.** Elements of the page would have to be moved one by one in every frame. All digits are painted once into one small picture, in the font of the page, and the graphics card copies them from there in whole pixels. That happens when the page loads and not during a battle. The digits are pale with a dark edge, so they can be read on sand and on grass, and they do not depend on a colour.

Measured with 400 soldiers in `big-battle` at 1920x1080, everybody's bar on the screen and all nine numbers on each unit of the player: 1500 frames in 25 seconds, none late. The page works 5.1 ms on a frame while H is held, and 4.8 ms otherwise.

Things that can still change: the key, and whether the enemy's bars should show with it.

## The health of a bunker

**The mouse over a finished bunker shows its health above the roof, and above that the health, the numbers and the kind of whoever is inside.** Both also show while that squad is selected, and for all bunkers while H is held. An empty one shows only its own bar, and an unfinished one only its ring.

**The two bars differ in shape and not only in colour.** That of the bunker is half as wide again, has no parts and has the sign of a building at its left. That of the squad has one part for each soldier, like everywhere else. The kind is written in words, because nobody can see who is inside and the signs of the kinds are hard to tell apart at that size.

**They stand at a fixed place above the roof and not above the soldiers.** The squad's bar used to float over the middle of those inside, so it moved when one of them died or changed his place, and it would have run into the other bar.

**An enemy's bunker is red, and says who is inside as well.** It is red for whoever holds it now, and if nobody does, for whoever built it. When there is fog of war, it has to be decided what the player may know about it.

It works for every kind of structure, as all of them have a height and a health in the data. The same sign is used for all of them until there is a second kind.

## How far they can shoot

**A pale line on the ground goes round everything that the selected units can shoot at, with a soft glow on the inside.** The project owner chose this look from five in a mockup in the real game: dashes, this one, a tint over the whole area, the scale of a gun sight, and dark ground outside. The glow says which side is inside when only a piece of the line is in view.

**It is on the ground only while V is held or an order is aimed, and on the minimap for as long as anybody is selected.** This too is the owner's choice. The minimap shows it in amber, like the units that it belongs to. A right button that is held counts as aiming, but only after 150 milliseconds or once it is dragged. Otherwise every right-click would flash.

**All units have one line together, and so have all weapons of a squad.** Inside of it at least somebody can shoot. The mockup also had a line for each weapon. With five units it was hard to tell which line was whose. What the line leaves out is said beside the mouse: "32 m, only rifles".

**The minimap draws the last side of each outline by hand, without `closePath`.** Chromium looks at the whole path again in each such call, so the time grows with the square of the number of outlines. 400 of them took 1.1 ms to trace, and all in one frame, as the minimap draws in every fourth one. Now it is 0.1 ms. Those frames were the busiest of all with 400 units selected, and the frame-rate test for ranges failed because of them whenever the computer was slow. The pictures are the same but for a few pixels in the soft edge of a line.

**A mortar has a second, weaker ring round what is too close for it.** The soldiers beside the tube have rifles and cover that ground, so it does not lie outside of the range. But whoever places a mortar wants to know where its shells cannot go.

**The range counts from each soldier who carries the weapon,** as an attack does (see "Where an attack ends"). A circle round the middle of the squad would be simpler and wrong by several metres.

**Before an order, a second line in amber shows how far they could shoot from there.** The present one stays, but weaker. The places are those that the simulation answers for the cover preview, and it now says who would get which. That matters because a machine gunner reaches further than the riflemen beside him. The next answer takes up to 60 milliseconds, and meanwhile the outline moves along with the mouse. Over an enemy there is no such line, since a click there attacks.

**A machine gun's arc points the way in which the gun will be set up.** The simulation says that with the places: towards the drag, or the last enemy, or the way that the squad comes, and a little aside where the gun can be rested on an edge. The page only turns it along with the drag until the next answer is there. A test compares the answer with where the gun points in the end, also round a wall and after orders that were already given.

**In a bunker every weapon counts from its own opening and from every free one,** because whoever has nobody to shoot at goes to another opening. This replaces the arc that was always drawn 11 metres from the walls, which was only good for the direction. A bunker that is about to be built shows it for the weapons of the engineers who are selected, as nobody else is known to go in.

**The distance beside the mouse is there only together with the line on the ground,** and not while a direction is drawn, as the mouse is somewhere else then. It says "in range", "only rifles", "out of range", "too close" or "outside the arc". It is hidden where the hammer or the spade is beside the mouse.

**The page has no numbers of its own.** The simulation gives the range, the shortest range and the arc of every weapon, and the openings of every structure. The arc in degrees is kept only for the page and does not count in the hash, so old replays stay valid.

**The graphics card works the outline out once, into a small texture.** There is one point for each metre of the map, with how far it is to the edge. Everybody's range is drawn into it so that the nearest edge wins, and the ground's shader paints line and glow from that. It is drawn again only if somebody has moved. A line of small marks, like the rings under units, cannot follow a cliff, and it would first have to find out which edges lie inside of other ranges. A list of ranges in the ground's shader was good enough for the mockup, but there every pixel of the ground pays for every soldier.

**What it costs, in `big-battle` at 1080p with all 372 people selected:**

| Milliseconds for each frame, median | Graphics card | The page |
| --- | --- | --- |
| Before, all standing still | 5.8 | 5.5 |
| Now, nothing shown on the ground | 5.7 | 5.2 |
| V held | 5.9 | 5.6 |
| Before, in battle | 5.9 | 5.6 |
| Now, in battle, nothing shown on the ground | 5.8 | 5.7 |
| V held in battle, so the texture is new in every frame | 6.1 | 6.0 |
| The same with an order aimed for all of one's own | 6.4 | 6.2 |

With no range on the ground, the difference is smaller than that between two runs. The shader and the texture are used once while the battle loads, so that V needs nothing new the first time.

**The formula exists twice,** for the page in `web/src/ranges/reaches.ts` and for the graphics card in `web/src/render/range-field.ts`. The page needs it for the words beside the mouse. A browser test compares them at more than 700 points for a squad, several units, a mortar, a bunker and an order.

Known limits:

- The line is only about distance and arc. Ground behind a ridge or a wall lies inside of it, even if nobody can hit it from there.

## Making way for bunkers and trenches

**Your own vehicles and soldiers make way for a bunker by themselves, and vehicles do for a trench too.** The project owner decided this. Before, nobody moved, and at the end everyone was put outside the walls in one tick. A tank jumped several metres, and one that stood half on the edge stayed inside the wall.

**They leave when the engineers arrive, and not when the order is given.** Until then nothing is gained by it, and a tank may be needed where it is. From then on the place counts as work, until nobody has the order any more.

**Nobody is moved by the finished wall any more, because nobody is there.** Building begins once the site is clear and stops while somebody is on it. So the last bit of work is only ever done around an empty site. The other choice was to keep the jump and look for a better place to jump to, which still looks like a jump.

**Being in the way is a question of size.** Whoever is closer to the walls than their own radius is, and at least so far that the ground below them is still open to them when the wall stands. No unit is named. Soldiers can stand in a trench, so they stay, and engineers dig around them.

**A tank makes way for a trench although it can drive over one.** While it is dug, the ground would sink below the tracks step by step. When a section is finished it is ground like any other to a tank. If there is no other way out, it leaves over the finished part.

**They take the nearest place by the way there, with room for their size.** Not in a straight line, because the nearest place can be behind a wall. Places that others have or are going to do not count, and neither do places where somebody works.

**A vehicle that cannot cross trenches leaves to the side from which it can still get away.** The game looks at the map as it will be when all work is done. A side counts if it is at least a quarter as big as the biggest one. If the vehicle still has orders, only the side they lead to counts. Always taking the bigger half was the other choice. Then a light vehicle would drive round the end of a long trench only because the south of the map is a little bigger.

**Orders are kept.** Whoever is only passing drives on. Whoever stopped there to fight makes way, fights on from there, and goes on when the fight is over. Whoever was sent to that very place stops beside it.

**Vehicles go round a site as soon as work has begun, and round the part of a trench that is being dug.** The rest of a planned trench stays open. If all of it were closed, a vehicle would turn back in front of a gap that is still there for minutes. In `digging` the light vehicle now turns aside 45 metres earlier than before, and arrives three seconds sooner. Soldiers may walk over a site, and work waits for them for a moment.

**Work waits for an enemy, for someone who has no way out and for a wreck.** Of a trench only the part below them waits. A bunker cannot be planned there at all, as before with wrecks. A trench can, because the rest of it is worth digging.

**Engineers who can do nothing do not stand about while there is other work.** If whoever is in the way is not going to leave, they do something else nearby, as they do after an order. An order from the player is not forgotten for that: they come back after each piece of work, and it goes on when the place is clear. Work that they found themselves they simply leave.

**The player is told in words, in the places where work is shown already.** If several are in the way, the one who stays is named, and of those the biggest. Beside the mouse while planning: "A tank is in the way and will move", or "An enemy tank is in the way" with the red cross of a place that does not fit. For the selected squad: "Waiting for a tank to move". A cross on the plan and a red hammer above it mark work that is held up for good. No new marks had to be learned for this.

**Someone who found no way out looks again every two seconds.** Such a search looks at up to 3,000 cells, and no more than six are made in one tick. Where the map will be cut off later is worked out only when there is a choice between places. In `big-battle` a tick takes as long as before. With 20 squads who dig where 60 vehicles are parked it takes 0.94 ms instead of 0.79, and the longest one 9.6 ms instead of 5.3.

**Replays without building and digging stay valid.** In the scenarios only `bunker-build`, `digging`, `more-building` and `gap-held` have other hashes than before. `gap-held` is won as often: 344 of 480 battles instead of 350.

**The scenario `make-way` checks it all together:** a tank and riflemen on one site, a light vehicle on the line of a trench, and an enemy who drives onto another site and leaves later.

Known limits:

- Someone who is hemmed in only by other vehicles counts as stuck until those leave. They are not asked to.
- An enemy who drives over a site, or along a trench, holds up the work for as long as that takes, without a shot.

## Reverse gear and thinner armour behind

**A vehicle takes the way round that gets it there sooner.** It compares two times: turning round and driving ahead, and driving backwards at once. The speed in reverse is `reverse_cm_s` in `data/units.json`, about three fifths of the speed ahead. For a tank the two are even at about 20 metres straight behind it. So a short step back keeps the front to the enemy, and nobody has to learn anything for it. A fixed distance was the other choice, but the right one is another for each vehicle and each angle.

**It chooses once for each place it goes to.** It thinks again only where the way bends so far that it would have to turn by more than 110 degrees. Without that it could go back and forth where both ways take equally long. The project owner had noticed a tank that turned for no reason. So a test sends two vehicles to 70 places each, and allows no change of gear and hardly more turning than the way there needs.

**To back off further, drag with the right button and point back at the enemy.** The order was there already: go there, and look that way. A vehicle that is sent back from where it looks, and is to look there again, now drives there backwards, however far it is. So there is no new key. A key for it was the other choice, but the keyboard is filling up, and the player would have to say the same thing twice. A vehicle that already looks towards the place drives ahead and turns at the end.

**Whoever is sent to attack drives ahead.** A tank would otherwise come backwards at an enemy who is just out of range behind it. An attack-move with a direction is the exception. Dragged backwards, it is a fighting retreat.

**Everything that sends a vehicle somewhere gets this.** The gear is chosen where vehicles are steered (`crates/sim/src/world/driving.rs`), not where orders are given. Tanks that are pushed off their place back up to it too.

**A vehicle has a front, two sides and a back, a quarter of the circle each.** `side_armour` and `back_armour` may be left out, and are then like the front. What counts is where the shot was fired from, and how the hull stands. The turret does not matter. It is the same for shells that fly in a bow, so one that lands behind a tank does not hit its back.

**What gets through a thinner side does more harm, in proportion.** The tank gun and the launcher break the front of a tank already. Thinner sides alone would have changed nothing for them, and they are what tanks die of. So the harm is multiplied by the armour in front, divided by the armour there. The other choice was a front that those guns do not break, and half the health behind it. Then rockets would hardly hurt a tank from in front, and engineers would shoot at soldiers instead.

| Hits until a tank is gone | Front, and before from anywhere | Side | Back |
| --- | --- | --- | --- |
| Armour | 45 | 38 | 30 |
| Tank gun | 7 | 6 | 5 |
| Launcher | 4 | 4 | 3 |
| Autocannon | 90 | 43 | 19 |

**Machine guns and rifles still do nothing to a tank from any side.** Machine guns would begin to at a back of less than 28.

**An arc on the ground shows where a hit did more than it would have in front:** amber at a side, wider and red at the back. It jumps out from the hull and is gone after 1.7 seconds. A hit in front shows nothing, since there is nothing to learn from it. Enemies show it too, so the player sees that going round them pays. The side is sent with the shot, in a number that was unused, so the page does not work it out again. A word above the vehicle would say it more plainly, but in a large battle there would be too many of them.

**The sides of the tank are only a little thinner than its front.** Weaker sides help whoever stands and waits, because the attackers show theirs while they drive. With 34 and 28 instead of 38 and 30, `gap-held` went from 46 to 55 of 60 battles won. More health for the tank would have made up for that. But then its front would be better than before, and that is one more thing to balance.

**The blades of the creatures break less armour, 18 instead of 24.** With 24, a pack that got behind a tank destroyed it in ten of ten fights, where it had been none of ten before. Now they do nothing to it in front or at the side, and more than before at the back. Everybody else they strike has so little armour that nothing changes. This is one tank against packs that begin 20 metres away, ten fights for each number.

| Tanks lost | Before | Blades at 24 | Blades at 18 |
| --- | --- | --- | --- |
| One pack, from in front | 0 | 0 | 0 |
| One pack, from behind | 0 | 10 | 3 |
| Two packs, from in front | 2 | 9 | 0 |
| Two packs, from behind | 5 | 10 | 7 |
| Three packs, from in front | 7 | 10 | 5 |

**Who wins does not change by more than chance explains.**

| Scenario | Seeds | Passed before | Passes now |
| --- | --- | --- | --- |
| `crossing`, `passing` | 120 each | all | all |
| `gap-held` | 240 | 177 | 189 |
| `hold-the-gap` | 240 | 198 | 202 |
| 13 small battles | 40 each | | the same number in each |

With reverse gear and armour that is even all round, `gap-held` and `hold-the-gap` came out within one battle of 60 of what they were.

Known limits:

- Of several vehicles sent back together, those near the limit of 20 metres may reverse while the others turn round. A drag avoids that.
- A tank that stands still does not turn its front to an enemy who comes from the side. Only its turret does. The player has to do that.
- Shells of a mortar do more from behind as well, but show no arc.

## Alerts

**What happens elsewhere is a line above the minimap, a mark on it, and a sound.** The eye goes to the minimap anyway to see where it is, so the words stand next to it. The newest line is at the bottom, and there are three at most. The line about reinforcements used to be at the top in the middle. It is one of them now, because it is the same kind of news, and it can be clicked there.

**Nothing is said about what is on the screen.** A line also goes once its place has been in view for a second, however the player got there. A narrow strip along the edges of the screen does not count as seen, because half a squad at the edge is easy to miss.

**There are two levels, and they differ in shape, size, sound and time.** Attacks, reinforcements and finished work are pale words on glass, four corners on the minimap, and are there for 8 seconds. A lost unit, a bunker in danger and the enemy on the post are filled plates with a cut corner and larger words, a filled mark with an exclamation mark, and stay for 16 seconds. The plate is the one that a post in danger has already. An important line never makes way for an ordinary one.

**All losses are one line.** It counts up for as long as somebody falls every 16 seconds, wherever that is, and leads to the last place. The earlier places stay stops for the key. A swarm loses packs all over the map, and three lines about them left no room for anything else. A loss in another place is still heard, because for the Regulars a squad is a lot. The other idea was to count only kinds that are cheap, but then two sides would read the same thing in two ways.

**A building that is attacked keeps its line, whatever else happens.** It is the only news here about something that can still be saved. So these lines come first, then all other important ones, and then the rest. If three buildings are attacked at once, a loss is only heard.

**A fight is told once, and it is over when nobody was hit for 30 seconds.** It is a place with 40 metres around it, and it stays where it began. If it moved along with everybody who joins, a whole front would be one fight, and nobody would hear of its other end. Whoever comes under fire nearby is added to the line that is there, without a sound. A squad that runs away under fire takes its fight along. One that began before the player's eyes is known, and is not told when he looks away. The alternative was a time for each unit in which it says nothing more. Then five squads in one trench would say it five times.

**That is quiet enough.** `gap-held` lasts eleven minutes. With the camera at the post there are 6 alerts in it, all for reinforcements. From a corner where nothing of the battle can be seen there are 14: the same 6, another 6 for fights in eight waves, one for finished work and one for the only loss.

**A bunker is in danger when it is hit with less than half of it left.** That is also when it begins to smoke. It is told again only after it was mended to three quarters. When it falls, that takes the place of the warning. It is ours if we are inside, or if nobody is and we built it.

**Finished work is told when the engineers have nothing left to do, not for each piece.** They go on to nearby work by themselves, and a line for every bunker on the way would say what they do and not what the player has to do. Whoever is told to stop or to go elsewhere has nothing to report, and neither has a squad that finished nothing. The latch that is heard for each piece is now only heard when it is on the screen. It also closes for a repair.

**The post is told once each time it is taken.** The red plate at the upper left says so already, for as long as it lasts, but it cannot be clicked. The line leads there.

**C goes to the last alert, and again to the one before.** The letter stands on the line where it leads next. Whatever happened in the same place is one stop, so each press leads somewhere else. After the last of them it begins again, and a new alert is always first. The ten last ones are kept, also when their line is gone. Those about units who are still there go along with them. Space is what many games use for this, but it pauses here.

**The lines go by the clock and the fights by the battle.** At four times the speed a line can be read for as long as ever. During a pause no line goes away, except one that the player looks at. Orders during a pause show at once what will be done, and that is no news.

**It uses the sounds that are there.** An attack has the click of a radio, reinforcements the wooden marker, finished work the latch, a loss or a bunker in danger the dull buzz, and the post the horn. New ones would cost money, and these have to be judged by ear first. Of several alerts at once the most pressing one is heard. For 3 seconds after that only something more pressing is.

**It costs next to nothing.** In `big-battle` at 1920x1080 the page works 0.14 to 0.19 ms on it in a frame, and 0.6 ms at the 95th percentile. Four runs of 12 seconds each way, in turns, had 2 late frames of 2,884 with alerts and none of 2,884 without.

**A mark near the edge of the minimap is moved in until all of it shows.** Reinforcements arrive right at the edge of the map.

Things that can still change: the times, whether an attack needs a sound at all, and sounds of their own. The buzz also means that an order cannot be carried out, and the horn that a wave comes.

## Saved views

**U, I and O go back to a saved view, and with Shift they save one.** It keeps the place, the direction and the zoom. The camera glides there, and turns the shorter way round. The letters stand on the minimap where the views are, each on a dark disc, or an I would look like a line of the ground. A key without a view does not move anything and says how to save one.

**P goes to the post, without anything saved.** It keeps the direction and the zoom, because it is only about the place. Four keys in a row are easy to find, and P is the letter of the post.

**These four letters are in the same place on English, German and French keyboards, and no browser wants them.** They are used without Ctrl, Alt or the key for commands, so they work the same in Chrome and Firefox on Linux, Windows and Mac. The F keys are what other games use. On a Mac and on many laptops they change the brightness and the volume, F5 loads the page again, F11 fills the screen, and F3, F6, F7 and F12 belong to the browser too. Ctrl with digits changes the tab, and digits alone are the groups. Home and End are missing on small keyboards.

**Three views are enough, and a new battle forgets them.** The post, the groups, the alerts and the minimap lead to all else that matters. A view of one map means nothing on another.

**The list of keys scrolls when it does not fit.** It had room for one more row in a window of 911x512. Now there is always room, without smaller letters. The settings above stay in place, and the wheel moves the list and not the camera. The alternative was several pages, which hide what is on the others.

## Guns that are set up

**A gun is packed, being set up, ready or being packed up, and the simulation knows which.** It keeps one number per gun, from nothing to ready. It rises while the gunner stays and falls when he wants to leave. Whoever changes their mind halfway goes on from there. The figures and the marks on the screen only show that number. Before, a gun was ready some time after its carrier stood still, and could leave at once. Everything about this is in `crates/sim/src/world/guns.rs`.

**The whole team waits until the gun is packed up.** The alternative was to let the others go ahead, which leaves the gunner behind on his own. In a bunker nobody goes out before it is done, for the same reason.

**The times:**

| | Set up | Before | Pack up |
| --- | --- | --- | --- |
| Machine gun | 3 s | 2.2 s | 1.5 s |
| Mortar | 4 s | 2.5 s | 2.5 s |

With 3.5 and 2 s for the machine gun and 5 and 3 s for the mortar, the player of `gap-held` won only 56 of 100, and the scenario wants 60. (That was before the tank there stayed behind the trench, which makes it easier.) With 2.5 and 1.2 s nothing changed that could be measured, so nobody would notice the wait either.

**In a hurry it takes a third of the time to pack up.** That is when an enemy is within 15 m, or when the squad is under heavy fire. There is no order to retreat, so any order to move counts as one then. Leaving the gun behind was the alternative, but nobody could pick it up again later.

**One function decides which way a gun points** (`stance` in `front.rs`). That is the way the player told the team to look, as long as the target can be hit from there, and otherwise at the target. Those who were told nothing look to where the enemy was last seen, and without that they look ahead. In a bunker the gun points out of the port. To fire outside its arc the gun is set up again from the start.

**A gunner does not leave his gun for a small gain.** He moves to better cover only if it is much better (40 points instead of 12). Friends on foot who squeeze past him do not push him aside, as they do with others who stand about. Vehicles still do. When somebody is to build or dig where the gun stands, he packs it up, makes way like anybody else, and sets it up again beside the site.

**The snapshot did not grow.** How far the gun is and what is done about it fit into eight bits that were free in the column with the health. The way it points takes the place of the turret, which nobody on foot has.

**The legs of the machine gun have a bone.** They are folded under the barrel while it is carried, and swing out as it is set up. In the open its gunner lies down behind it. In a trench there is no room for that, so he stays on his feet. If there is a ledge, he climbs up with the gun first and begins to set it up there. Under heavy fire he goes below the edge like the others. The mortar comes off the shoulder onto its plate, its carrier turns the tube a little, and then kneels beside it. Packing up is the same backwards.

**A small ring over the gun fills up while it is set up, and empties while it is packed up.** It is like the one over a building site. It is only over the player's own guns, and only as long as something happens: the figures show whether a gun is packed or ready. The panel at the bottom says it in words.

**The arc of a selected machine gun is part of its range on the ground** (see "How far they can shoot"). It shows the way that the gun points, also while it is still being set up. The mortar can fire all round.

**All scenarios of combat were measured before and after,** over 40 seeds or more, and nothing else had to be changed for them to hold:

| Scenario | Wanted | Before | After |
| --- | --- | --- | --- |
| `hold-the-gap`, 300 seeds | 70 to 100% | 82% | 86% |
| `gap-held`, 200 seeds | 60 to 100% | 73% | 73% |
| `frontal-assault`, 80 seeds | 80 to 100% | 100% | 98% |
| `enfiladed` | 30 to 70% | 37% | 37% |
| `even-fight` | 35 to 65% | 47% | 47% |
| All others | | 100% | 100% |

**Soldiers who stand beside a trench now get into it under fire.** Before, they chose a place in there and then stood still, for as long as nobody gave them an order. A squad without an order has no route, and without one nobody looked for a way that has to be climbed. With guns this became worse, because the gunner packed up for it and never set up again. Such members now look for the way themselves, as all do at the end of a route. When this was measured, the defenders in `gap-held` won 74 of 100 with it, instead of 62, and `hold-the-gap` stayed where it was. The tank there did not stay behind the trench yet.

### Guns on edges

**A machine gun rests on whatever edge is in front of its gunner.** An edge is where the ground rises by 0.5 to 2.4 m within a metre, and then no further. So the banks of trenches, ruins, wrecks and the roofs of bunkers are all found in the same way, as cover is, and no map marks any place (`edge_cm` in `cover.rs`). A wall that goes on rising is no edge, because nobody could look over it.

**The gun is ready in 60% of the time there, and hits 1.2 times as often** (`rest` in `data/weapons.json`). Both can be felt: 1.8 s instead of 3 s to set up. It does not reach further, and does not protect its gunner better, since the edge itself already does that. What it gains is lost as soon as the edge is blown away.

**The player's direction comes first, and the edge second.** The gun is turned aside by up to 22 degrees to lie on an edge. It was 40 at first. Then an enemy a little to the other side was outside its arc, and the gun had to be set up again in the open while he came closer.

**The gunner gets the best place for the gun, and the others stand round him.** An edge is worth as much as 25% more protection when he chooses. He looks for one towards the front that the player chose by dragging, or else towards the last enemy, or else ahead. A squad therefore remembers which way that was, also long after a fight. With engineers or riflemen nothing changes.

**When the enemy comes from the other side, the gunner goes to the edge there.** Nobody leaves a gun that is ready for a slightly better place. But a gun that has to be turned round starts again anyway, so that is the moment to go. The longer he has worked on it, the more another place must offer. Before, he turned the gun where he stood and fired from the wrong bank, without an edge.

**A step of up to 5 m does not change where the enemy is expected.** Otherwise somebody who is moved a little to the back of the trench would look backwards from then on.

**The preview shows a short bar on the edge and a line the way the gun will point.** It takes the place of the arrow for that one soldier. The dots alone cannot say it, because two places with the same cover differ in this. A picture of a gun was the alternative, but it hides the ground that the player is judging.

**In a trench the gunner uses the ledge like everybody else.** He climbs up with the gun and stands it on the bank, 1.3 m above his feet. When he is pinned down or a vehicle drives over him he goes below the edge, and the gun stays up there and points where it did. The picture measures the edge from where he is drawn, because that is up to 0.9 m beside the place that the simulation has for him. Handling the gun comes before the poses of the ledge, and ducking under a vehicle before both.

**A wooden box is only there where nobody could reach the top.** That is a trench one cell wide, which has no room for a ledge, or the wall of a ruin that is higher than 1.45 m. The box is as high as he needs, is drawn only while somebody uses it, and all of them are one draw call. In five scenarios that ran for 100 seconds each there was not a single one. The alternatives were to make trenches shallower, which changes cover for everybody, or to lift him without a reason that can be seen. Behind a wreck he reaches the top from the ground, and behind something low he bends his knees or kneels. The simulation knows nothing of the box.

**The figure looks for the edge in the same heights as the simulation.** So the legs of the gun stand on it wherever it is and however high. When he is pinned down he ducks behind it and leaves the gun up there.

**One bit in the snapshot says that a gun is on an edge.** The flags are all in use, so it took the highest bit beside suppression, which is a percentage and never needs it.

**The advantage was chosen by measuring.** The duel is a machine gun squad in a trench against rifle squads that attack it from the front over 87 m of open ground. "Before" is the game before guns had to be set up, and "without" is this version without any gain from an edge:

| Scenario | Wanted | Before | Without | Hits x 1.2 | Hits x 1.3 |
| --- | --- | --- | --- | --- | --- |
| `hold-the-gap`, 300 seeds | 70 to 100% | 82% | 82% | 81% | 81% |
| `gap-held`, 200 seeds | 60 to 100% | 73% | 81% | 78% | 84% |
| Duel with 2 squads, 200 seeds | | | 78% | 99% | 100% |
| Duel with 3 squads, 200 seeds | | | 2% | 28% | 51% |
| Duel with 4 squads, 200 seeds | | | 0% | 2% | 7% |

In a large battle the edge decides little, and the differences there are hardly more than chance. For the one gun in front of which the enemy runs it decides a lot, and that is what it is for. It took 1.2 because one squad should not hold off three of them every other time. With 1.3 the 20 seeds that `check.sh` uses for `hold-the-gap` also gave only 60%, although 300 others gave 81%. The other sixteen scenarios of combat and movement give the same results as before over 40 seeds, but for `frontal-assault` with 97% instead of 100%.

These battles were fought before vehicles could reverse and had thinner armour behind. With that and with making way for sites, two of them were measured again over 240 seeds, without anything about guns and with all of it. The player of `gap-held` won 177 and now wins 192. The idle player of `hold-the-gap` lost 202 and now loses 182, which is 76%. So guns now help whoever defends a little. Both are within what is wanted, but `check.sh` looks at only 20 seeds of `hold-the-gap`, and with 76% these can fall below 70% by chance after some other change.

## Trenches that were shelled, and trenches side by side

**A trench whose floor was raised counts as damaged, and is dug out to its full depth.** The project owner decided this. A shell throws earth into a trench next to the place it hits. Those cells were still trench, so digging skipped them, but they counted as work that was left. The trench stayed at 95 to 99 percent for ever, and the engineers with it. Now digging lowers them like any others, always in whole steps that end exactly at the bottom.

**Such cells stay trench while they are dug out.** They keep their timber and their ledge, and whoever stands there stays in the trench. This is the rule from when a trench is joined to another one, and it still holds.

**Less than 20 cm of loose earth is no damage.** That is one step of digging. Otherwise every shell nearby would call for engineers, for something that hardly shows.

**Digging throws no earth where somebody else has begun to dig.** Two trenches three metres apart or less threw their banks onto each other's floor, each undoing the work of the other. It took only two squads. Banks are cover, so the rule should leave out as little of them as possible. Four were compared, each over 300 trenches with random shells. For the pairs both were dug in step, which is the worst case:

| No bank falls on | Pairs that never end | Bank of a new trench on shelled ground | Of one rebuilt after 24 shells |
| --- | --- | --- | --- |
| trenches (as before) | 25 to 400 cm apart | whole | 99% whole |
| any ground that is lower than it was | none | 39% whole | 53% whole |
| any ground that is half dug | none | 77% whole | 86% whole |
| what another plan is digging | none | whole | 99% whole |

**The last one leaves gaps only where the other trench will be.** The second is simpler, but it cannot tell a crater from a trench. Whoever digs in on shelled ground, which is where cover is needed most, would have got half a bank. "Begun" is noted for each section as somebody digs there. The height of the ground does not tell, again because of craters. A plan that nobody has begun gets the bank of its neighbour thrown over it, and is dug through that later.

**A finished trench stays known, so that it can be mended like a bunker.** Before, a plan was forgotten when it was finished. The page would have had to guess from the ground where a trench had been. Those that come with the map are known too, and anybody can mend any trench. What was dug of a plan that is given up counts as finished. Whoever plans a line over a finished trench gets one trench in the end, not two.

**A right-click with engineers mends a damaged trench.** The spade beside the mouse says "Repair 84%" there, the damaged part is outlined in white, and beside the portrait it says "Mending a trench". There is no ring above it and no outline while the mouse is elsewhere. A long battle leaves many holes, and the page would be full of marks for things that nobody asked for. Planning a line over the damage works as well. A mended trench counts as finished work, with the latch and the alert, just like a mended bunker.

**Those who dig or build leave damaged trenches alone, and those who mend go on to them,** within the same 40 metres as before. A squad that was sent to a trench goes on to damaged bunkers, and the other way round. If everybody mended by themselves, a squad that had just dug a trench would run back to it after every shell.

**Nobody tries for ever to get somewhere.** Whoever dug from inside a trench could be sent to a part that they cannot reach without climbing out. They stopped a few metres away, were too far away to dig, and set off again. Now their way through a trench uses only ground that they may step on. If there is none, they climb out and go over the top. Whoever still gets no closer tries three times, and then leaves that section to others for as long as the order lasts.

**Replays without digging stay valid.** Trenches of the map count in the hash only once somebody has worked on them, and have numbers of their own. In the scenarios only `digging`, `gap-held`, `make-way` and `more-building` have other hashes than before. A tick takes as long as before in `big-battle`, and 0.01 ms longer in `gap-held`.

**Battles are won about as often as before.** `gap-held` was won 354 times in 480, where it was 361. In one half of these it was 178 instead of 177, in the other 176 instead of 184. That is within chance.

| Trenches that are never finished | Before | Now |
| --- | --- | --- |
| 20 m, broken by one shell | 271 of 420 | 0 of 420, and 0 of 1,500 others |
| Hit by 3 to 24 shells, dug from inside or from above | 159 of 160 | 0 of 160, and 0 of 3,000 others |
| By itself, without shells | 0 of 80 | 0 of 80 |
| Two side by side, 1 to 2 m apart | 11 of 12 | 0 of 12 |
| Two side by side, 2.5 to 6 m apart | 0 of 32 | 0 of 32 |
| Many short ones up to 3 m apart, one squad each | all, from two squads on | none, with up to 64 squads |

**One test sends squads to trenches that were hit at random places,** half of them from inside, and fails if one is not finished. All faults of this kind so far were trenches that came close to being finished, and a test with a chosen place finds only the fault it was written for.

Known limits:

- A trench that is damaged says so only when engineers are selected and the mouse is on it.
- Loose earth of less than 20 cm stays in a trench that is mended. The ledge is slightly crooked there.
- Whoever mends a trench does not make good a bank that was blown away where the floor beside it is whole.

## What a click will do

**One function says what a click means, and both the sign and the orders come from it** (`deedsOf` in `web/src/deeds.ts`). It gets what is below the mouse and who is selected, and returns who does what. The first of these is the sign, and the click orders all of them. Before, only the work of engineers was shared like that. What `CommandInput` does now is to say where the mouse is and whether a click there would be an attack-move.

**The sign is about the button that gives the order.** That is the right one, and after F or a click on Move the left one. With nobody selected, with a tool in use and over the interface there is no sign, because a click gives no order there.

**How well they can hurt an enemy is one rule about the data: the share of its damage that a weapon does.** From half of it on it is "well", anything above nothing is "a little", and nothing is "not at all". These limits are in a file of their own (`crates/sim/src/effect.rs`), so that whatever else speaks about weapons and armour can use the same ones. `harm_ahead()` (`crates/sim/src/world/outlook.rs`) applies them to a selection and an enemy, with the same functions that the shots use, so nothing has to be kept in step. No unit or weapon is named.

- The side counts that the enemy turns to the shooter now. A tank that turns its back can change the answer.
- The best weapon of all selected units counts, against the member of the enemy that it hurts most.
- A weapon that the enemy is too close for does not count, as nobody backs off for it.
- Units inside a bunker shoot from there. An enemy whom no opening shows them is "not from where they are".
- Behind walls, weapons that break walls are measured by the walls. Units without one run right up to them, so theirs is measured by the people inside, and the sign says "only up close". Shells do not count for that.
- It is about armour, and not about cover, distance or numbers. Those change all the time, and the preview of cover and the ranges show them already.

With the present army this gives:

| | Soldiers | Scout car, from the front, the side, behind | Tank, from the front, the side, behind |
|---|---|---|---|
| Rifle | well | a little, a little, well | not at all |
| Machine gun | well | well | not at all |
| Mortar | well | well | a little, a little, well |
| Autocannon | well | well | a little, well, well |
| Launcher, tank gun | well | well | well |

Half was chosen because it lies in a gap of the present numbers: 49% is the most of the lower ones, and 68% the least of the upper ones. The alternative was how long it takes to destroy them. That depends on cover, on distance and on how many are left, so it would change all the time, and a player could not learn it.

**An attack that does nothing is still carried out.** The sign says so before the click. Refusing the order would take away a feint, and somebody else in the group may be able to hurt them later.

**The answer is asked for when the enemy or the selection changes, and then every five ticks.** It is kept together with the enemy it is about. Until the answer about another enemy is there, which takes a frame or two, only the sight is shown. If the answer for the same enemy changes, it has to come twice in a row. A tank that turns its hull to and fro would make it flicker otherwise.

**While the mouse rests, the enemy below it stays the same for as long as he can.** Soldiers walk, and there are gaps between them. So he still counts when his nearest soldier is up to two and a half times as far away as a first hit needs. The click uses the same choice, so it is also easier to hit somebody who walks. As soon as the mouse moves by more than four pixels, only what is really below it counts.

**"No way there" is asked for the whole map at once.** The simulation keeps a number for every connected piece of ground, for each way of moving. An order to a place on another piece ends at the nearest cell of the own one. So the sign asks for the cells of the own piece, as one bit each. That is 8 KB, and the answer for any place below the mouse is then there at once. It is asked for again every second, because shells and spades change the ground. Finding a way for every place would be the same answer for much more work.

- There is a way if they get within 3 m of the place, or within 3 m of a bunker's walls. A formation is wider than that, and the sign would flicker at every rock and wall.
- With several units selected there is a way if one of them has one.
- The sign is not shown over an enemy. Weapons reach over what nobody can cross.
- The click still sends them, as near as they can get, as it always did.

**What this costs.** With 200 units selected, the answer about an enemy takes the simulation up to 0.013 ms, and the one about the ground 0.6 to 2 ms, once a second. On the page a frame has become cheaper, although it does more: with 372 soldiers and vehicles and 34 squads selected, the work for the mouse and the selection takes 0.7 ms instead of 0.9. What is below the mouse was looked up up to five times in every frame, and now it is once.

**The signs follow the hammer and the spade: a pale picture on dark glass with an amber line.** A sign that is there all the time has to be small, so move and attack-move are pictures without words. The line is red where a click achieves nothing. For the effect there is a shot at an armour plate beside the sight: it goes through, gets stuck or bounces off. Words stand beside it only if something is wrong. Three ways were built in the browser to compare: this one, three bars like those for a signal, and a sight that is full, half full or struck through. The shot says what happens, and not only how much. The bars look like a number of something. The sight is the smallest of them, but at that size full and half full are hard to tell apart without the words.

## Going together

**Units that are ordered together go as fast as the slowest of them, and arrive together.** The project owner asked for this. Before, a scout car was there 20 seconds before the squads that it had set out with, and met the enemy alone.

**"Together" is part of the order, and the page decides when to set it** (`together` in `Action::Move`). An order without it works as before: each goes as fast as it can. So old scenarios, replays and the computer opponent are unchanged, and all 27 scenarios that were there before give the same hashes, byte for byte. A setting for the whole battle was the other choice. But then a scenario could not mix both, and the page could not offer both.

**The rule remembers nothing.** In every tick, each group looks at how far everybody still has to go along the way. Those who are as far as the middle of the group go at the speed of the slowest. Whoever has less far to go than that goes slower, by a twentieth for each metre, but never slower than half. Whoever has further to go goes faster, if they can. So a gap closes by itself, whether a corner opened it, a crowd, or a gun that had to be packed up. A unit belongs to the group for as long as this order is the one that it carries out. Any other order ends that, without anybody having to be told.

- **Nobody stands still to wait.** With that, those ahead would block a gap for those behind, and two units could wait for each other for ever. There is one exception, before an enemy building (see "Together against a building").
- **There is no leader.** He could be killed or get stuck, and all others with him.
- **A speed that is worked out once for the whole way** would be simpler. But it does not close a gap that opens on the way.
- 12, 20 and 35 metres for catching up, and 30, 50 and 70% for waiting were compared. Small groups arrive the same with all of them. In a crowd, more waiting costs time: with 12 metres `crossing` takes 70 seconds instead of 64, and with 30% one run took 71.

**Nobody waits for those who cannot keep up now:** pinned, stuck for two seconds, dead, still inside a bunker, stopped to fight on an attack-move, or busy with an earlier order such as digging. As soon as they go on, they belong to the group again. Nor does anybody wait for those who are more than 60 metres behind everybody else. A car at the front does not creep because a squad was called from the other end of the map. The two parts each keep together by themselves then.

**The others set off while a gun is still being packed up.** That takes 1.5 seconds for a machine gun and 2.5 for a mortar. The team is 6 or 10 metres behind then, and catches up on the way because the others are a little slower for it. Waiting at the start would mean that nothing moves for up to 2.5 seconds after a click, and that feels like an order that was not heard.

**With points on the way they stay together too.** Whoever still has to get to an earlier point counts as further back by that much. Nobody runs ahead at a corner of the route, and nobody stands at a point until all are there. A vehicle that goes backwards sets the pace with its speed in reverse. Its choice whether to turn round is the same as when it is alone.

**A mixed group of tank, scout car, rifle squad and machine gun,** over 100 metres:

| | Way | They are there after | Furthest that one was from all others |
| --- | --- | --- | --- |
| Each as fast as it can | straight | 21, 10, 26 and 29 s | 55 m |
| Together | straight | 29, 29, 30 and 29 s | 10 m |
| Each as fast as it can | round the ridge | 24, 11, 31 and 31 s | 58 m |
| Together | round the ridge | 31, 31, 32 and 32 s | 10 m |

**`crossing` and `passing` still run clean.** These are the squeezes through the gap with 60 units, and with two armies of 60 that go through each other. All orders in these files were given together here, and only the computer opponent went as before:

| Scenario passed | Each as fast as it can | Together |
| --- | --- | --- |
| `crossing` | 120 of 120 | 120 of 120 |
| `passing` | 478 of 480 | 476 of 480 |
| `frontal-assault` | 59 of 60 | 58 of 60 |
| `flanked` | 60 of 60 | 60 of 60 |
| `gap-held` | 50 of 60 | 50 of 60 |

An army takes longer together. In `crossing` the last ones are there after 64 seconds instead of 62, but half of them after 62 instead of 45. In `passing` it is 103 instead of 83 seconds for the last ones, and 110 instead of 102 in the slowest of 24 runs. `passing-together` is a new scenario, so that `check.sh` looks at the way that the page now uses.

**The computer opponent still sends everybody at their own speed.** `attacker.together` in a scenario changes that. It makes the opponent stronger, and then `gap-held` would need other numbers:

| Scenario passed | Opponent as now | Opponent together |
| --- | --- | --- |
| `hold-the-gap`, where an idle player has to lose | 50 of 60 | 51 of 60 |
| `gap-held`, where a player who digs in has to win | 50 of 60 | 40 of 60 |

**On the page, together is what a click does, and a second click on the same place lets each go as fast as it can.** That holds for a right-click, for an attack-move with F, and on the minimap. "Second" means within 0.32 seconds and 12 pixels, with the same units selected. The marker on the ground gets a second ring then. A second click is no new order to another place: it goes to exactly the place of the first. With Shift it changes the order that waits, and does not add one. A key to hold down was the other choice, but Shift, Ctrl and Alt all have a meaning already, here or in the browser.

- Dragging to say which way to look goes together as well. A click and then a drag from the same place lets each go as fast as it can, and look that way.
- After F, the second click still belongs to the order, and does not select anything. The sign beside the mouse shows attack-move for that long, as that is what the click does.
- One unit alone has no group, and nothing changes for it.

**It costs next to nothing.** To work out the speeds of 120 units takes 0.005 ms a tick. In `passing`, with 400 soldiers and vehicles, a tick takes 0.92 ms as before when nobody goes together. When all do, the average over the first 80 seconds is 1.27 ms, because all of them are still on the road by then. The slowest hundredth of the ticks takes 2.8 ms either way.

Known limits:

- Whoever clicks the same place many times, as many do in such games, sends each at its own speed without wanting to.
- An attack on a chosen enemy is not together. There everybody stops where they can shoot, and that is another place for each.
- Units that are up to 60 metres apart arrive at the same time. Those who are near the place already go there at half speed.
- Infantry climbs low walls that vehicles drive round. Then the group splits on the way, and still arrives together.
- Groups are not kept apart from others. Two groups in a narrow gap still push through each other.

### Together against a building

**Whoever is sent to tear something down goes as a group,** as with any other order to go somewhere. That holds for the player, for the computer and for the stand-in. Before, each went as fast as it could, so 14 packs and two breakers from the same base came to the building over 12 seconds, and the breakers last of all. `together` is part of the order here too, and on the page a second click on the same building lets each go as fast as it can.

**With that alone the breakers still came last,** and the packs over 8 seconds. Two things were in the way, and there is one rule against each:

- **Whoever is there first stops 65 metres from the walls,** until the last one is no more than 12 metres behind that line. No building shoots further than 60. The distance counts for each soldier and each creature by itself, so a pack that is strung out closes up at the line.
- **Whoever leads is not pushed aside any more.** In a crowd everybody leans away from everybody a little. A breaker has up to a dozen small ones around it, and all of these together cost it a good part of its speed. Now those who go along with it make room, and it goes straight on. This holds wherever a group goes.

| 14 packs and 2 breakers, 30 m from the main building. Seconds after the first: nine of ten / the last breaker | All start in the base | The same, with a point on the way | They have gathered in the middle |
| --- | --- | --- | --- |
| Each as fast as it can (12 starts) | 12.5 / 16.9 | 11.5 / 13.2 | 8.2 / 12.2 |
| Together, and nothing else (24) | 8.1 / 9.6 | 6.4 / 6.5 | 3.7 / 4.4 |
| Together, and not pushed aside (24) | 6.6 / 5.7 | 5.2 / 2.0 | 3.8 / 3.6 |
| Together, with both rules (48) | 3.4 / 2.4 | 3.1 / 1.6 | 3.2 / 2.3 |

The numbers are medians. With both rules nine of ten were there within 5 seconds in 143 of 144 starts. The first one comes one to eight seconds later for it.

**Whoever goes along with a leader measures the way to the same walls.** Those who can do nothing to a building go along and stop 15 metres away from it. A group compares how far each still has to go. As each counted the way to a place of their own, these people were 15 metres behind all the way, and the lead of the leader came on top of that. A driller team was 17 metres ahead of its hands in the middle of 96 cases, and not five or six. The stop at 65 metres could not make up for it, as nobody waits once somebody is shot at. Now it is 7 metres.

**This holds only where somebody leads** (`leads_cm`, and that unit tears down). A tank with riflemen has no lead in the data and goes as before, up to 17 metres ahead. That was an accident, but a good one: a hive shoots at everybody within 60 metres, and the tank does not notice its spikes. With the rule for all groups, two squads of riflemen were up to 9 metres ahead of their tank at that line, in eight starts. *Open:* whether a tank should lead by a few metres on purpose. That would also hold wherever a group goes, so it is a question of its own.

**Nobody waits under fire.** Once one of them was shot at within the last three seconds, all go on. Nor do they wait for whoever is stuck, or more than 60 metres behind the line. Whoever is already closer than 45 metres goes on as well: somebody who stands beside the walls does not go back or stop there.

**Those who wait say so.** A front that stops in the open looks like an order that was refused. So a unit says "Waiting for the others" where it says what it does. If several are selected, the line above the orders says it, such as "2 of them wait for the others". There is no new sign for it. On the way a unit says "Tearing down a building" now. Before, it said "Waiting for orders", although it had one.

- **The line was first measured by how far a unit still has to go,** on average over its members. That was wrong. A pack that was strung out only stopped when its first members were 17 metres from the middle of the building. Nine of ten came within 5 seconds in half of the starts from the base, and once it took them 25.
- **Waiting more on the way** (35, 25 or 10% of the speed instead of 50) made it worse in the one start that was tried. Those who creep ahead stand in the way of the breakers.
- **A line at 50 metres** is no better, and inside the range of the buildings.
- **Small ones push large ones less, by size,** did about as much as the rule for whoever leads. But it would hold for everybody, a tank among riflemen as well, and that is another question.
- **The large ones set off first** was not tried, because these two were enough.

| Wins of the stand-in against the computer, the same 192 matches each | Before | Now | More won, more lost |
| --- | --- | --- | --- |
| It plays the swarm | 57% | 50% | 25, 39 |
| It plays the Regulars | 42% | 53% | 50, 29 |

So it is the Regulars who gain by it. That is probably more than chance, and for the swarm it may be chance. Their army has slow and fast ones in it, so it may help them more to come together than packs that are all equally fast. That was not looked into. Both are close to 50 now, so nothing was balanced.

One unit alone has no group and never waits.

## Firing at a place

A player can order fire at a place, whether anybody is there or not. This is for trenches and slopes that nobody sees into, and for a bunker that stands empty. The rules are in `crates/sim/src/world/fire_at.rs`. `Z` and a button choose the place.

**Which weapons can do it is one property in the data: `at_places` in `data/weapons.json`.** The mortar, the tank gun and the launcher of the engineers have it. Their shells burst, so a shell that hits nobody still does something. A rifle, a machine gun or the autocannon would only spend its time on empty ground. The data is refused if a weapon without a blast has the property. No code names a unit, so taking it from the tank and the launcher means deleting two lines.

**One function works out what an order comes to** (`firing()`). It says whether a unit can fire at a place, or why not, and where its shells would land. The order, the preview at the mouse, the marks on the ground, the words in the panel and the gun before each shell all ask the same function. The page repeats no formula.

- The inner ring is where the shells land. For a mortar it grows with the distance, as its scatter does. For a gun that fires straight it is as far as a miss goes. A test fires 60 shells at each of four places, with a mortar and with a tank, and finds all of them inside.
- The outer ring is that and the blast. This is the danger area. Nobody fires while somebody of their own side is in it.
- A shell that flies straight stops at the first wall or hill, and the ring lies there. The sign then says "Something in the way". The order is still given, because the wall may fall.

**At a bunker they aim at its middle, and a straight shell hits the wall on the way there.** So the place that a click means is the bunker, wherever the mouse is on it. The sign has the same picture for the effect as over an enemy. A tank breaks an empty bunker this way (`scenarios/bunker-emptied.json`). A mortar has always done nothing to a bunker, and its sign now says "No effect".

**A place that is too far away is refused, and nobody goes closer.** An attack goes closer, because there is an enemy whom somebody sees. Here the place is often one that nobody sees, and the way there leads to the enemy. A mortar would also pack up its gun and set it up again, which takes six and a half seconds. The range is on the ground while the place is chosen, so the player knows before the click. Whoever wants them to go closer moves them first and holds Shift for the place. Then the range is counted from where they are going to be.

- "Too close" is anything nearer than the weapon can fire, and any place where the shell would hurt the one who fires it.
- With several units selected, those who can do it do, and the others go on with what they were told before. The sign says "Only 2 of 3".
- If their own side is there, the order is given and they wait. The others can still leave. The sign names them before the click.

**They fire until they get another order.** That is also so when a bunker has fallen, since they are not told what they hit. With fog of war it has to be so, since nobody may be there to see it fall. If other orders wait behind it, they go on after five shells, or when they could not fire for five seconds. Without these limits a queue would never go on. Five is about 20 seconds for a mortar.

**The gun stays on the place when an enemy comes near, unless nobody else in the unit can do anything about him.** The two riflemen of a mortar squad shoot at whoever comes, and the mortar goes on. A tank has only its gun. It answers an enemy who can hurt it from where he is, such as a tank or a launcher, and then goes on with the place. Riflemen do nothing to a tank, so it does not turn to them. The alternatives were to let the gun always go on, which would let a tank be shot to pieces while it fires at an empty bunker, and to let it always break off, so that one rifleman could keep a mortar from its work.

**A gun is set up facing the place, and a tank turns its turret and not its hull.** Looking for better cover never takes a gunner out of range. Those inside a bunker go to a free opening that faces the place, and what is lobbed cannot be fired from in there.

**The player sees why it has stopped in three places.** The panel says "Holding fire: rifle squad in danger", and this stands above "Under fire". The portrait in a row has a hand. The rings on the ground turn red, with the own soldiers inside. The snapshot has two orders for this: 6 fires at a place, 7 would but cannot.

**The key is Z.** It lies under the left hand, beside X for Stop. It was the only letter there that was free: Q, W, E, R, T, A, S, D, F, G, X, C, V and B are all in use. Like the others it goes by its place. On a German keyboard this key has a Y on it, and on a French one a W, while the button says Z everywhere.

**The button is hidden when nobody selected can do it, and its room stays empty.** It is the last in the row, so nobody sees that there is a gap, and the other buttons do not move. Digging and building are crossed out instead. To have this one crossed out as well is one line in `web/src/sight/orders.ts`.

**The tool asks before it orders.** A click asks the simulation about exactly that place. If nobody can fire there, there is the sound for "no", and the tool stays in use. Otherwise the order is given to those who were selected when the mouse was clicked, even if another key was pressed meanwhile.

**A second click on the same place soon after the first does nothing.** After an order to move, a second click lets each go as fast as it can. Here nobody goes anywhere, so there is nothing for it to mean. But the tool is put away after the first click, and the second one would select somebody or nobody. With Shift it would queue the same place twice. So the tool keeps it, by the same time and distance as for a move (`web/src/input/again.ts`).

**The player is told by what they know, and the shells go by what is there.** `firing()` gets the ground and the walls to go by as an argument (`Landscape`). For the order and the gun these are the real ones. For the signs and the rings they are the ones that the player has seen. Otherwise the ring for a tank would jump to a bunker that nobody has seen, or go on through one that has fallen unseen. See "Fog of war".

**What it costs.** With 400 people on the map, asking what an order would come to takes the simulation 0.02 ms for 34 selected units. The page asks at most every 60 ms while the mouse moves. With every gun of one side firing at a place, a tick takes as long as before.

A mortar squad that shells a trench 84 m away, behind a ridge, kills the squad in it in 55% of the battles after 30 seconds, in 80% after 45, in 92% after a minute and in all after two (`scenarios/blind-shelling.json`, 40 battles). That is without anybody who sees the place. The other scenarios give exactly the same results as before.

## Fog of war

A side sees only what its own people see. The project owner chose how that looks, what stays of enemies who go out of sight, and how far everybody sees, from a mockup in the real game (issue #18).

**Soldiers see 65 metres, scout cars 90 and tanks 50.** These are numbers in `data/units.json` (`sees_cm`). A tank shoots 60 metres, so it needs others who spot for it. Seeing as far as each one shoots was the first idea. Then nobody would ever need anybody else, and a scout car would be good for nothing. The owner was asked again about tanks once this was live, and 50 metres stay. With 60, a player who digs in at `gap-held` wins 35 % instead of 77, and one who does nothing at `hold-the-gap` loses 98 % (120 seeds), so the waves would have to be weaker.

**A side fires at whatever anybody on it sees.** The shooter still needs a free line of fire of their own, and only mortars do not, as before. So it is one question that is asked once for each enemy and side, and not once for each shooter.

**A cell is seen if a person who stood there would be.** Height and cover come from the same ground that stops shots, so hills, ruins, wrecks and structures hide what is behind them, and somebody deep in a trench or a crater looks over its edge. This makes sight a property of the ground. The page can therefore draw it, and nobody stands unseen on ground that is drawn as seen. The other way would have been to ask for each person whether their own head sticks out. That is a little more exact for creatures, which are lower than people, but nobody could see it coming.

**The rays of sight go from cell to cell, in whole numbers.** Every cell of a square around the eyes belongs to exactly one of them. So the question for one cell and the one for all of them, which is what the page draws, follow the same steps and always give the same answer. A test compares the two on rough ground. A ray also looks at both cells where it goes past a corner, or it would slip through between the cells of a slanting wall.

**Whoever is within three metres is always seen,** even behind a wall. Otherwise soldiers on both sides of one would not know of each other.

**In a structure they look out to all sides,** although they shoot only through the openings. A squad that did not notice who comes to its back door would look broken. Those inside are seen as soon as the structure is.

**Everybody is looked for five times a second, and counts as seen for 0.4 seconds.** Nobody flickers who walks along the edge of what is seen, and each tick does a quarter of the work.

**A side remembers for 30 seconds where it lost sight of an enemy unit.** The mark goes at once if somebody looks at the place again, and if the unit was seen to die. An order to attack somebody goes on to that place, and ends there if nobody is found. A new one can only be given against somebody in sight.

**All of this belongs to the state and to its hash.** Who is seen decides who is shot at. A battle without fog has the same hashes as before. Replays from before can only be played with the version that they are from.

**The computer opponent goes by what its people see, too.** Around the place that it wants, it goes for enemies in sight and for the marks of those who were, and has no other source. Before, it went through walls straight at whoever was nearest. It has no memory of its own: the marks are the same that a player gets, and its orders are in the replay like those of any player.

**What the page gets is made for one player.** The simulation leaves out enemies who are not seen, what they do, what is done to them, and what they were told to do. This way there is nothing to find for somebody who looks into the memory of the page, which will matter once people play against each other. To send everything and let the page hide it would have been less work.

**The ground, trenches and structures stay as they were seen last.** For structures the player's view keeps a copy of each and replaces it whenever somebody looks there. A side always knows its own plans, and its enemies see them once something of them stands there. Trenches that a map has from the beginning are unknown until somebody looks, also for those who dug them. To tell whose they are would need owners for the ground of a map, and whoever stands in one sees it anyway. Damage to a finished trench is offered for mending only where somebody has seen it, section by section. Engineers who look for more work by themselves go only to damage that their side can see at that moment.

**Whoever sees the ground when it changes knows how it is afterwards,** even if nobody can see it any more then. The floor of a deep crater is hidden from everybody further away as soon as it is there. Without this rule the player saw a crater with a plug of old ground in the middle.

**Whoever is shot at from the dark calls out.** The page gets an alarm with the unit and the way to the shooter, rounded to one of 16 directions. It comes at most every half second for each unit. The shot itself is told as well if it ends on ground in sight, but it begins 25 metres before its end, in that same rounded direction, and nobody's number is in it. So there are tracers coming out of the dark, and nobody can follow them back to a place. A shell can be heard coming in, but is not seen before it lands.

**Which ground is seen is worked out in a second worker, by the same Rust code.** No tick and no frame should wait for that. In `big-battle` one look takes 4.6 ms on average and 31 in the worst hundredth, and with 400 people on the player's own side 17 and 65. Ticks took 2.3 and 3.3 ms on average in the same battles, and no frame was late. The simulation sends it the eyes of the player and what has changed of the ground. It answers the page with a picture of what is seen, up to twenty times a second, and with the ground as the player knows it. The page never gets the real ground. What a player knows at the beginning is made from the world, which has just worked out where there is cover and where there are ways, and only trenches and structures are taken off again. So a battle loads about 40 ms slower than without fog. To work it all out again took 150. A copy of the rule in TypeScript or in a shader would have been the other way. Then there would be two of them to keep the same. A test lets both sides of the rule run through a battle with hills, ruins and craters, and compares them every tick for everybody.

**Some light falls around enemies in sight.** A tank sticks out behind a wall that hides the ground it is on. Without that light it would stand in the dark and be seen.

**The sign "No way there" goes by the ground as the player knows it.** It would otherwise tell of a hidden trench or bunker before anybody was near. The player's view keeps a grid for each way of moving, which starts from the map. A cell is taken over when somebody looks at it, and stays as it was seen last. A sixteenth of the map is looked at in each tick, so the sign is at most a second late. How well units could hurt an enemy is only said of one in sight.

**The rings for fire at a place go by the ground and the walls as the player knows them, too.** The view of the player keeps a copy of the ground for that, and takes it over in the same sixteenths. A bunker that fell unseen keeps its ring until somebody looks. What another player's units fire at is never told. The order is taken if it is possible the way things are, and also if it would be with a bunker that has fallen unseen, or without one that nobody has seen. Near the end of a gun's range that makes a difference, because it aims at the near wall. If they turn out to be too far away, they wait and go on to their next order like everybody who cannot fire at a place.

**An order to dig or to build is taken even if something is in the way that nobody has seen** (issue #49). To refuse it would tell of a hidden trench, bunker or wreck, and so would gaps in the line. So the preview, the plan and how much of it is done go by the ground as the player knows it. The engineers go there, and what cannot be done is left out as soon as somebody on their side sees that. A structure that cannot be there is given up. The rules are in `crates/sim/src/world/unseen.rs`.

- **The simulation decides this by what a side sees when it gives the order.** Who sees what is part of the state anyway, so a replay goes the same way, and it makes no difference who watches. What the player remembers is known only to their view, which is not part of the state. To write it into each order was the other choice. Then everybody who gives orders would have to know it, and the format of the replays would change.
- **Whatever the player knows to be impossible is refused by the page,** because the preview says so. An order that comes from somewhere else, over something that the side saw once and does not see now, is taken. The engineers walk there and look.
- If only part of a line is like that, they may go and look at a trench that the player remembers, after everything else is dug. That costs them a walk, and only if nobody sees it from where they dig.
- What is found counts as if it had been seen when the line was planned. So a metre of somebody else's wall counts as done. If there was nothing to do on all of the line, the plan disappears.

**An order to enter or mend a bunker is taken as long as nobody on that side has seen that it is pointless** (issue #52). It may have fallen, somebody else may be in it, or somebody has mended it. The same goes for a trench that others have mended. Before, the order was refused, and that told of it. Now they go there. The order is over as soon as somebody on their side sees how it is, or stands within three metres. The rules are in `crates/sim/src/world/missed.rs`.

- **The simulation keeps what some side did not see happen, and nothing else:** a copy of each bunker that fell, and for each metre of a trench or a low wall the sides that missed the change. In 44 scenarios no bunker falls unseen, so there it costs nothing and all hashes stay the same. The other way was to remember for every side how each structure looked last, as the player's view does. That would be the same thing twice, and all battles in fog would have other hashes.
- **It has no memory of what a side has seen of a bunker.** It asks whether anybody looks there now. The page does remember, and does not offer what is known to be pointless. An order that comes from somewhere else is taken, and they walk there and look.
- **An order for later is noted when somebody sees that it is pointless.** Otherwise they would walk to a bunker that everybody saw fall while they were busy elsewhere, only because nobody looks there any more when it is their turn.
- Nothing new tells the player why an order is over. The page shows what they find: rubble where the bunker was, or a trench without its marks of damage. If the bunker was their own and out of view, there is the line "Bunker destroyed". For a trench that others have mended the mark says that the work is finished, which is true, although it was somebody else's.

**A plan that nobody has begun is in no other side's way.** It cannot be seen, so a refusal would tell of it. Both sides can plan a bunker in the same place. Whoever begins first builds it, and the others give theirs up when they see it. Without fog plans are shown to everybody, and block each other as before.

**At most about 24 places are looked at in one tick.** These are the metres and sites that some side does not know yet. To see that somebody does not see a place takes longest, because everybody is asked. With 100 squads and a line of 118 m behind a ridge, all of it in one tick took 6 ms. Spread out it is 1.1 ms in each. Usually each place has its turn every five ticks. If there are more than 120 it takes a little longer.

**What still gives something away:** paths avoid trenches, craters and structures that the player has not seen yet, and so do the places shown for soldiers. Enemies who are not seen do not show in any of them. To look for ways on the ground as each player knows it would need a second set of maps for ways, and orders that fail when they meet the real ground. The maps would be cheap: 2.7 MB for each player on a map of 256 m, and 0.07 ms in a tick of `big-battle` with 1 ms at worst. The rules would not be. 22 files of the simulation ask for ways, people would have to learn what they run into, and every battle in fog would go differently. There is a smaller thing too. Structures and trenches are numbered whoever makes them, so the numbers of a player's own tell how many others there are, for somebody who looks into the memory of the page.

**`"fog": false` in a scenario turns it off,** and then everybody knows everything, as before. In a sandbox an order does the same, so that it is in the replay too. The sandbox starts without fog: people drop enemies there to look at them. `big-battle-seen` is `big-battle` without fog, to measure both. All other scenarios have fog, so that their gates measure the game as it is played. Browser tests about other things that look at enemies far away turn it off as they load the scenario, which only the development version can do.

**The waves of `hold-the-gap` are larger by three units.** With fog, a player who does nothing lost only 28% of the battles instead of 76%, and one who digs in won nearly all. The enemy used to know where everybody is. Now a tank with nobody in front of it shoots at nothing, and a mortar waits until somebody sees for it. The 5th wave has a second tank, the 6th a third scout car and the 7th a second mortar squad. These are kinds that the waves have already, so what is learnt about them stays true, and the list at the top says what comes. Later the 8th lost a tank, see "The machine gun team and its drone". `gap-held` gives the same squads the same orders as before. Only the numbers of those who come later have moved.

| 240 seeds, the first is 1001 | Before the fog | Fog, same waves | Fog, new waves |
| --- | --- | --- | --- |
| `hold-the-gap`, an idle player loses | 76% | 28% (60 seeds) | 84% |
| `gap-held`, a player who digs in wins | 80% | 100% (60 seeds) | 77% |

**Whoever is added to a wave starts in the same row as the first of its kind.** At first the second tank stood 8 metres further forward and in the middle. It drove in two seconds before the other one, met all of the defenders alone, and was dead after 39 seconds instead of 70. The third scout car did the same. That made 70% where another place a few metres away made 90%, which a battle with a real player would not repeat. In one row with the others the place matters little. Three sets of places, as far apart as the rows allow, gave 87, 84 and 81% in `hold-the-gap` and 79, 80 and 86% in `gap-held`, each over 120 seeds.

**The attackers in `bunker-stormed` start 5 metres nearer, 67 metres from the bunker instead of 72.** The scenario tests whether a squad storms a bunker, and not whether it sees one from far away. The order to attack comes after one second. The squad was about 66 metres from the garrison then, and soldiers see 65. In 45 of 240 battles nobody had seen the garrison by then, so the order was refused and the squad stood still. That made 81%, and from 5 metres further away it would have been 0%. The gate is the same as before. From the new place the bunker is stormed in all of 40 battles, as it was without fog.

**The look goes into the shaders of everything that stays where it is.** Ground, trench walls, stones and structures ask the same small picture of what is seen, so shade falls on all of them alike. It takes the sunlight away, and most of the colour. A dark veil over the whole picture was simpler, but made ground out of sight hard to read, and this game needs orders into it all the time. The thin line shows the edge where the ground is dark anyway. The clouds come from a texture that is there already.

**Ground comes into sight in a sixth of a second and leaves it in about half of one.** The picture comes once a tick in steps of a metre, and that would look like a flickering staircase. Every change is over after 0.7 seconds of real time, also during a pause, so that the picture stands still then and the edge is where it belongs. The clouds drift with the time of the battle. Enemies appear and vanish in a fifth of a second, in grains. Transparent figures would have to be drawn in order, and shadows would shine through them.

**A wreck that nobody saw burn is told of when somebody finds it.** The page draws wrecks from the events of battle, and the end of that vehicle was left out. Otherwise there would be an invisible obstacle.

**A click on an enemy bunker that is remembered sends the units there,** and they fight whoever they meet. Whether anybody is still inside is not known, so there is nobody to attack.

**Marks of lost enemies stand on the page above the ground, not on it.** They have to be found and read from far away and at any turn of the camera. The ring runs out in twelve pieces, so the time can be told without reading the number.

## Meeting where only one fits

**When two vehicles meet where there is room for only one, one of them backs out, with everybody behind it.** Before, both pushed for ever. It happened between two craters, in 2 of 1,920 battles of `passing` and `passing-together`. In a lane between two walls, no two vehicles ever got past each other.

**Only when nothing else has helped.** Both must have got no nearer to their places for eight seconds, and stand nose to nose. In the open they step round each other long before that. Three seconds were tried. Then dozens backed out in the middle of the crowd in every battle of `passing-together`, and the last ones arrived 20 seconds later. After ten seconds each looks for a new place and begins again, as before. Someone who stands nose to nose with another does not do that before the other has had enough too, or the two could miss each other every time. Soldiers can always squeeze past, so this is about vehicles only.

**The one with fewer behind it backs out, or else the smaller one, or else the one that has been on the map longer.** It is the same one whoever is asked first. If it finds no place to wait, the other one looks for one. To go by nothing but their numbers was the other choice. Then a column of five would back out for one car.

**It waits in the nearest place beside the way of the other, and goes on when they are past.** Those right behind the other get past as well. Its orders stay as they are. If either of them gets no further for six seconds, or the other stops for some reason, it goes on too, and they begin again. Its group does not wait for it, as with others who cannot keep up.

**Nobody backs out who is not on the way to where they were sent.** Whoever holds a place, has stopped to fight or is in a bunker is pushed aside a little if at all, as before, and goes back there afterwards. Nor does anybody back out for them. That was tried, and a truck went back and forth in front of a parked tank for ever, because the tank came back to its place each time.

**Each side goes only by what it sees or remembers.** Two vehicles have to see each other. In the row of the other, only those in sight count. Whoever backs out does not avoid an enemy out of sight, so a detour never tells of one. If it waits for an enemy who goes out of sight, it goes on when its side forgets where that was, and not when that enemy dies unseen.

**To keep one lane free, or to let only one side into a narrow place, was not tried.** Somebody would have to know which places are narrow, and every shell changes that.

Known limits:

- It takes its time. Two trucks that meet in a lane of 30 metres are both through after 26 seconds, and one alone after 7. Four tanks and three need almost two minutes.
- An enemy counts like one of your own. Two tanks that were told to move let each other past even while they shoot at each other.
- Whoever backs out for an enemy in sight keeps clear of the next 60 metres of that one's way. So the place where it waits can hint at where the enemy is going.

## Start screen, menu and keys

**The page opens on the battlefield itself, seen from low down.** The names of the battles stand on a scale at the left, in the manner of the groups, and Begin glides from there straight into the battle. Two other start screens were tried as mockups: a map on a table with all waves on a time scale, and the look through a gun sight that opens. The project owner chose this one. The scale of the waves from the map may come later.

**The battle behind the start screen is the one that begins.** It is loaded and paused before its first tick. So nothing moves, nothing is heard, no alert is given, and its replay is empty until Begin. It costs no second wait either: everything has been loaded and drawn by then, and all shaders are compiled. A picture or a film would have been quicker to show, but it is one more thing to make again whenever the map, the models or the light change.

**The fog lies over the start screen as it does over the battle.** The player sees what their own units see. In `hold-the-gap` the ground beyond the gap is in shade, and nobody is there yet. The sandbox starts without fog, so both sides can be seen.

**Three battles are offered,** `hold-the-gap`, `take-the-gap` and `sandbox`. All others are tests or need the address: `?scenario=NAME` begins at once and skips the start screen. What is said about a battle is read from its scenario, so the number of waves is never wrong. The first battle after opening the page has the luck that is written in its scenario, and each one after that has its own.

**Escape opens the menu when there is nothing left to put away.** First it takes back a step, puts a tool away and clears the selection, as before. In the sandbox it also puts away what a click would put on the field. Each step needs a press of its own, so nobody who holds the key runs through to the menu. K still leads straight to the settings and the keys.

**The battle stands still behind the menu, and goes on as it was.** Whoever had paused it before finds it paused. While a page is open, no key does anything in the battle: there is one switch for that, in `keys.ts`. The mouse does not reach the field either, not even beside the settings, where the buttons at the lower edge stay in sight. Space presses buttons there, although it is the key for a pause.

**Starting again and leaving ask once more.** The same button asks, and a second press or click does it. Escape takes the question back. Nothing is asked once the battle is won or lost, because there is nothing to lose any more.

**One module says which key does what** (`web/src/keys.ts`). Each thing that can be done has a name, a usual key and perhaps a second one. Whoever listens to keys asks what a key is for, and whatever names a key on the page asks for its name. Before that the letters stood in a dozen files, and the list was a text of its own. A test checks that everything in the table is in the list once.

**All keys can be changed, except those that mean the same everywhere:** the mouse, 1 to 9, Shift, the tap of Ctrl, the arrow keys and Escape. Nor can a key be chosen that belongs to the browser or the computer, and the page says why. Ctrl followed by W closes the page, so nothing goes together with Ctrl, except saving a group where the browser allows it.

**A key that is taken is swapped.** The page says what it does now and what would get which key, and asks. Leaving something without a key would only show in the middle of a battle.

**A key is called what is printed on it.** Keys go by their place, so the one for Z is a Y on a German keyboard. Chrome and Edge tell the page what is printed. Other browsers do not, so there the names are those of an English keyboard until a key has been pressed once, and are remembered from then on.

**What the browser remembers can be wrong, and the game starts all the same.** Only the keys that were changed are kept. So a key that gets another use in a later version changes for everybody who did not choose it themselves. An entry that cannot be read, or that names something that is gone, is left out. If a new thing has a key that the player has given to something else, it gets the key that became free.

**The speed of the camera can be seen while it is being chosen.** The camera moves to one side and back, and the page lets the field show through. Turning keeps its speed. The edges of the screen can be switched off, as they are in the way of whoever plays in a window.

**Less motion means no motion before the battle.** The camera on the start screen looks a little to the left and right, once in 70 seconds. Whoever has asked their system for less motion gets a still picture, no glide into the battle, and no trial of the camera speed.

**The sandbox has its choice of units and shells for everybody now,** at the upper left, where other battles show the post. It was in the panel for development, above the minimap, and the alerts covered it. The file for it is loaded with the first sandbox. The overlays stay in the panel for development, which is at the right below the corner now.

**The name of the game is the title of the page** (`web/index.html`), and the start screen reads it from there. For now it is "Untitled".

Things that can still change: the name, the battles, how far down the camera is on the start screen, and the speed of its glide. Settings for the size of the interface and for the colours of the sides may follow.

## Cards for units, waves and orders

Whoever rests the mouse on a portrait, on a kind in the coming wave or on a button for an order gets a card that says what it is good for. The project owner chose the looks from a mockup in the real game (issue #29): the scale for units and waves, and the drawing for orders.

**The simulation works out who is good against whom, and the page only puts it into words** (`crates/sim/src/merit.rs`). The signs beside the mouse and the cards both go by `Effect`, so they cannot tell different things about armour. A test compares them for every kind against every other one and against walls.

- "Useless": no weapon of the unit gets through on any side, and it cannot storm it either.
- "Strong": a weapon does well from the front, and the whole unit needs at most twice as long as the quickest kind that shoots.
- "Weak": everything in between. It says so if a thinner side or going right up to the walls makes the difference.

**Time has to count, or nearly everybody would be strong against nearly everybody.** A single launcher does well against soldiers, but it needs six and a half seconds to reload. The time is that of a whole unit against a whole unit in the open, half as far away as each weapon shoots. It includes setting up, bursts, how much of a squad one shell hits, and that shells that take long to land miss those who run all the time. Cover, distance and what is left of a unit stay out, because they change all the time.

**The limit of 2 lies in a gap.** The slowest who is still strong takes 1.88 times as long as the quickest (the mortar squad at scout cars), and the quickest who is not takes 2.10 times as long (engineers at soldiers). It was 1.8 until the machine gun got quicker. A tank would have become weak against scout cars then, though nothing about the tank had changed. So a small change of balance moves nobody across it. A larger one is meant to be noticed: a test has the whole list with the shipped data in it, and whoever changes `data/` sees there what that does to the cards. Trial battles of one unit against another in the open agree. In a minute, mortars took 98% of the health of a scout car, and 30% of that of carvers, against whom they are weak (the average of eight battles each).

| | Strong against | Weak against | Useless against |
|---|---|---|---|
| Rifle squad | soldiers, carvers | scout cars (better from behind), bunkers (up close) | tanks |
| Machine gun team | soldiers, carvers, scout cars | bunkers (up close) | tanks |
| Mortar squad | soldiers, scout cars | carvers, tanks (better from behind), bunkers (up close) | |
| Engineer squad | scout cars, tanks, bunkers | soldiers, carvers | |
| Scout car | scout cars | soldiers, carvers, tanks (better from the side), bunkers | |
| Tank | everybody | | |
| Carver pack | soldiers, carvers, scout cars | tanks (only from behind), bunkers (up close) | |

**Strong means that it does much harm, not that it wins.** A machine gun squad alone takes more than half of a carver pack with it, and dies. To say who wins would need cover, numbers and distance.

**Main buildings and buildings that shoot are on the cards too.** A match is won at them, so a player has to read who opens a hive before sending hands at it. The page only names those that the enemy in this match has. A building without ports can be useless to shoot at, because nobody can storm it.

**The sign beside the mouse says "No effect on its walls"** if none of those selected can do anything to the building below it. The click still sends them there, and they fight whoever they meet. Before, the sign was empty, and somebody could wait a long time beside a hive without knowing why.

**Bunkers are never "useless", only "weak, up close".** The mockup crossed them out for rifles. But any squad can storm a bunker through its ports, and the sign beside the mouse says so. The two must not contradict each other.

**All soldiers who can take the same are one target.** They are called "Soldiers" on a card, as long as nobody who takes cover is different. If a kind gets better armour or more health, the simulation makes two targets of them, and the cards name the kinds one by one.

**Nothing on a card names a kind in code.** What a kind is for is one sentence in `data/units.json` (`about`), left out of the hash because it changes no battle. Everything else follows from its numbers. So a new kind has a card as soon as it has data, a portrait and a mark. What only goes along with a unit, like the ammunition drone, has none, and no card names it as an enemy or as an answer. The card of its unit says what is lost with it. Even "Only engineer squads can do this" is made from who can.

**In a match, a card names only what the other side can have.** Cards name at most three units to beware of, the quickest first, and used to choose them from all that there are. So the breaker's card warned of carver packs, breakers and scout cars. A player with the swarm never meets the first two, and engineers and tanks, which do stop a breaker, came fourth and fifth and were left out. What the other side can train and build stands in its data (`metIn` in `web/src/sim/kinds.ts`). It tells nobody anything new, since the player knows from the start whom they play against. In other battles cards name everybody, as before.

**How far it sees stands on the same scale as how far it shoots.** Then nobody has to compare two numbers. If the first weapon of a unit reaches further than its eyes, a line says that others have to spot for it.

**The card of a wave says who of your own units stops it.** Only kinds that the player has on the map are named, the quickest first, and in red that none is good at it if that is so. All who are strong against it are there, five at a scout car. With only the quickest three, that card left out the tank, whose own card says that it is strong against scout cars. "Beware of" stays at three, because it is a warning and not a choice. It knows of nothing but what the scale at the top announces and the player's own units, so there is no way that it could tell of enemies whom nobody has seen.

**A card opens after 0.4 seconds of rest, or at once while the key for ranges is held.** The mouse passes over portraits all the time on its way to a click, and nothing should open then. Once one is open, the next portrait shows its own at once. A click, leaving and any other key close it, but not the keys for time and sound: whoever pauses may do so to read. After a click the mouse has to go 40 pixels away first, or the card would cover the battle that the player has just given an order for. The same key as for the ranges was taken because it asks the same question about the same units, and because nobody has to learn another one.

**No card opens while the mouse does something else:** while a box or an order is drawn, while the camera is pulled, and while a tool waits for a click on the battlefield. Not even the key for ranges opens one then. The same goes for the start screen, the menu and the settings, where the buttons for orders can still be seen.

**The keyboard alone is enough.** The focus counts like a mouse that rests. The large portrait of a single unit has become a button for that. The mouse still goes through it to the battlefield, and with the keyboard it brings the unit into view.

**The browser's own tooltips are gone from everything that has a card.** Both at once would cover each other. What they said about a click and Shift is the last line of the card, and what the unit does and its health the second one. Other buttons keep them.

**A card stands where there is room, and the words give way before the scale moves.** They become narrower, and then change sides, if the minimap, the alerts, the whole list of groups, the choice in the sandbox or the edge of the window are in the way. A browser test opens every card at six sizes of the window and looks whether it covers any of those or the panel.

**The card of somebody who can be trained stands on the whole panel.** It used to look only for the heads of selected units, of which there are none beside a building. So it stood on the lower edge of the window and covered the buttons, also the one that it was about. In a small window its scale moves to the left until all words fit, because above a panel it need not stand right above its button. What still has to be built is beside the name, where the card of a portrait says what a unit is doing. A browser test opens the card of everybody whom the three sides train, at six sizes of the window.

**In a small window the panel of a building is narrower,** from 1150 pixels down. The picture gives way, so that no tab is below the map, and the supplies grow to the left where the map is narrower than their numbers. If a window is lower than 560 pixels, the sign for a pause moves up in a match, and the highest cards fit below it. Elsewhere the scale of the waves or the choice in the sandbox is in that place.

**A card and the list of groups never open over each other.** A card keeps clear of the place of the whole list, also while only its numbers are left. Otherwise it would have to jump aside when a tap of Ctrl opens the list. The glass of a card is behind the list and behind the line that says that the battle is paused, so it dims neither.

**In the short form of the interface, a card is lower, and the coming wave has only pictures and numbers.** At 911 by 512 pixels there are 260 between that line and the heads of the portraits, and the longest card had 265. The names of four kinds ended outside of the screen. They are on the cards, as those of the orders are.

**A card costs next to nothing while none is open.** What is below the mouse is looked up when the mouse moves, and otherwise about seven times a second. A card is made when it opens, and not ahead. In a battle of 400, twelve cards in six seconds made no frame late, and the longest took 25 ms. A timing test repeats that.

## The machine gun team and its drone

A machine gun squad is two people and a drone that carries the ammunition (issue #46). Before, it was four people, of whom three had rifles. The project owner chose the drone from concept pictures, together with everything here that a player notices.

**The drone belongs to the unit and is not one of its people.** The data says what goes along with a kind of unit, which weapon it feeds, and how much longer that weapon takes to reload without it (`companion` in `data/units.json`). No code names the drone or the machine gun. It is an entity like any other, with its own kind, health, armour and way of moving, and only the last place in its unit is special. The other way would have been a number on the squad that says how much of the drone is left. Then it could not be hit, stand in the way, or be left behind.

**It never gets a weapon.** When somebody dies, the weapons are handed out again among the people only.

**Without the drone the gun takes 1.5 times as long to reload,** and that is all it does. The gun still works, so a team without it is worse and not useless.

**The second person has a rifle and takes over the gun if the first falls.** This is the rule that all squads have. The gun has to be set up again then.

**When both people are dead the drone shuts down in the same tick.** Otherwise it would stand about as a unit that can be selected and does nothing, and the enemy would go on shooting at it. The event of its death says whether it was hit or shut down, so that the page can show the two differently.

**The drone sees nothing.** With `sees_cm` 0 it does not count as eyes for its side. It would otherwise be a third look-out, and one that nobody minds losing. Enemies see it and shoot at it like at anybody else.

**It walks with the people and stands behind the gunner,** 1.7 m from him, on the side away from the second person. It looks for cover there as the people do. It moves like somebody on foot, so slopes and craters are the same to it as to the people. On the way through a field of craters it was never further than 1.7 m from the gunner.

**Nobody of the team stands in front of the barrels.** When the gunner turned to an enemy at the side, the second person stayed where he was, and the gun fired through him. Squads of four did that too, with one bullet in twenty in `hold-the-gap`. Now whoever is in the strip in front of the muzzle steps aside while the gun is being set up. The strip is four metres long and one person wide on both sides. The new place is outside of everything that the gun can hit without being turned round. So they move once, and not again for every target. The drone does the same (`lane.rs`). Nobody climbs for this. In a trench they only go along it, and where there is no room they stay. It is for the eye only: shots still pass through friends, as they do everywhere.

A known limit: in 2 of 24 battles of `hold-the-gap` one person stays close beside the gunner, in front of the muzzle. They probably cannot get out without climbing, which is not proved.

**In a trench it stands on the floor and leaves the edge to the people.** It would otherwise take the place of somebody who can shoot. From the side of its own army it is hidden by the bank then. The panel and the health bar still show it.

**People on their way step over it in a trench.** A trench is two metres wide at its narrowest. A squad of four came past an ordinary squad there in about 190 ticks, and past a team with a drone in about 270, because there was no way round it. With this rule it takes as long as past two people without a drone. In the open they walk around it.

**Into a bunker it goes along, but takes no opening and no room.** Nobody can hit it in there. When the walls come down it is outside like everybody else.

**The gun fires twice as fast, and each bullet does less.** It is a rotary gun now and has to look like one. A burst is 24 bullets in 1.2 seconds instead of 12, with 15 damage each instead of 26, and 28 suppression instead of 55. That is a sixth more damage in a second if everything hits, and as much suppression as before. What it can go through has not changed.

**Two people are weaker than four, and the gun does not make up for it.** The project owner decided that the waves should. Each over 240 seeds, the first of which is 1001:

| Scenario | Wanted | Four people | Two and the drone |
| --- | --- | --- | --- |
| `gap-held`, a player who digs in wins | 60 to 100% | 77.5% | 63.8% |
| `hold-the-gap`, an idle player loses | 70 to 100% | 84.6% | 83.3% |
| `frontal-assault` | 80 to 100% | 96.7% | 83.3% |
| `flanked` | 80 to 100% | 99.6% | 100% |

**So the 8th wave of `hold-the-gap` has one tank instead of two.** Of 72 lost battles of `gap-held`, 56 were lost after that wave, 11 after the 7th and 5 after the 6th. So only the last waves were looked at. Two carver packs fewer there made 66.7%, and a rifle squad fewer in the 7th together with a pack fewer in the 8th made 71.3%. The last tank of the wave is gone, and everything else stands where it was.

The change was then played once with 240 seeds that nothing had been chosen by, the first of which is 3001. A player who digs in wins 75.8% of `gap-held`, and an idle one loses 81.3% of `hold-the-gap`. With that many battles, both numbers can be off by about 5 points either way.

**In `frontal-assault` the two people who are missing make the difference, not the drone.** One gun has to stop two rifle squads there. The same 240 battles with one thing changed after the other:

| Who holds the position | Passed |
| --- | --- |
| Four people, the gun as it was | 96.7% |
| Two people, the gun as it was | 80.4% |
| Two people, the new gun | 85.4% |
| Two people, the new gun and the drone, without the slower reload | 83.3% |
| The team as it is | 83.3% |
| Four people, the new gun | 100% |

Two points up or down are chance with so many battles.

**That gate counts 240 seeds now and not 40.** Four people passed nearly always, and 40 battles were enough to see that. The team passes about 82 of 100, close to the 80 that are wanted, and 40 battles cannot tell the two apart. The limit has not changed.

**In the health bar the drone has a short part of its own, at the right end behind a gap.** The parts of a bar say how many soldiers there are. A third one of the same length would promise a third soldier. It is empty once the drone is lost, and does not go away, so that it can be seen from the bar what is missing. In the panel the drone stands as a small figure beside the two people and fills up with its health in the same way.

**The panel says in words that the drone is lost and that the gun is slow to reload.** Nobody would find that out by watching the gun, because the pause between two bursts is only 0.45 seconds long and becomes 0.7. The figure is crossed out in the same amber as the line. A mark above the unit was the alternative. There are several of those already, and they are for what somebody has to do something about at once. Nothing can be done about this one.

**The pause between two bursts is 0.45 seconds and not 0.9.** Two people were too weak. Two rifle squads that ran up to a gun in the open and attacked from there nearly always took it (issue #50), so the order to attack was the worst way to do it. The project owner chose more fire over more suppression. A burst cannot be denser, as one bullet leaves in each tick, so the pause is what can change. It is 28% more fire, and that counts twice: more bullets hit, and more frighten. 240 battles each:

| Pause | Suppression of a bullet | Taken after a run to 27 m | After a run to 45 m | `frontal-assault` passed | `gap-held` won | `hold-the-gap` lost |
| --- | --- | --- | --- | --- | --- | --- |
| 0.9 s | 28 | 93% | 40% | 80% | 76% | 77% |
| 0.9 s | 34 | 30% | 2% | 96% | 75% | 82% |
| 0.65 s | 28 | 59% | 6% | 97% | 73% | 84% |
| 0.45 s | 28 | 7% | 0% | 99% | 78% | 85% |
| 0.3 s | 28 | 1% | 0% | 100% | 78% | 81% |

Both sides have the same gun, so the main battles are about as hard as before. `gun-rushed` tests the run to 27 m. Smoke, a flank, a mortar and a tank still beat the gun.

**It is called a machine gun team now.** Two people are no squad. In the data it is still `machine_gun_squad`, because scenarios and replays name it so.

## The ammunition drone and the minigun

**The drone is a chest on four short legs, and the gun has long bare barrels.** The project owner chose both from concept pictures. The lid of the drone has the colour of its army, so it can be told from above whose it is.

**Nothing on the drone bends.** Tripo made it of loose pieces, and each belongs to one bone: the chest, one half of the lid, and for each leg a drum at the hip, a shin and a foot. The hip points at the foot, and the shin slides out of it like a piston, because legs this short would not reach the next step otherwise. The drums and the pistons were made anew. With few triangles those of Tripo did not stay round.

**A foot that is down stays where it is in the world.** For soldiers and creatures the pose follows from the distance gone, and that is only right for those who walk straight ahead. The drone turns on the spot, goes sideways and backwards, and is pushed by others. So each foot remembers where it stands (`web/src/render/drone/gait.ts`), and is lifted when its turn comes. Slowly it has one foot in the air, and from about 2 m/s two across from each other.

**Its steps are quick, because it has to keep up.** At the 3.8 m/s of the machine gun squad each leg takes more than four steps a second. Its legs are 34 cm long, so longer steps are not possible. The chest stays level meanwhile, and that is what makes it look heavy. At 1 to 1.5 m/s it walks as slowly as a tortoise should. How fast it goes is up to the simulation.

**In a trench it stays on the floor, lengthwise.** It is 1.15 m long and the floor between the ledges is only about 0.75 m wide. It goes backwards rather than turn round there. The ledges hide the outer parts of its chest and its legs.

**Shut down and destroyed look different.** Without its people it lies down on its belly, pushes its feet out to the front and to the back, and its colour fades. When it is destroyed it is black, lies on one corner, and half of its lid stands open. The page takes a death for the second, unless the event says `shutDown`.

**The barrels of the minigun are a new model on the gun from Tripo.** Tripo made only one of five barrels whole. The bundle is 25 cm across, much thicker than in the picture, with gaps through which the ground shows, as single barrels cannot be told apart from the normal height of the camera. The chute was made anew as well, because it had more triangles than the rest of the gun now has.

**The barrels turn two and a half times a second.** A real minigun turns ten times as fast or more, but a screen shows 60 pictures a second, and the five barrels would seem to stand still or go backwards. They get up to speed in a quarter of a second at the first shot, and run down in one second after the last. Between two bursts they slow down and do not stop.

**The gunner has the body of the rifleman.** The second person of the team has a rifle and takes the gun over when the gunner falls, and would otherwise turn into somebody else. The drum on the back of the gunner before is gone, because the drone carries the ammunition.

**The chute ends beside the gun.** A hose all the way to the drone would have to follow two things that move, and would go through whoever stands between them.

**A crowd of them costs about 2 ms more per frame than riflemen do.** That is for 400 on the move in the picture, a third of them drones and a third with the new gun: 14 instead of 12 ms, over four runs each by turns, waiting for the graphics card every time. Single runs differ by up to 2 ms as well. No frame came late with either. A battle will have far fewer drones.

**A page for looking at both is in `web/mock/`.** It uses the real view and real ground, and moves everybody by hand, so models can be judged before the simulation knows of them. It is not part of the game. Start it with `npx vite --config mock/vite.config.ts` in `web/`, and open `/mock/gun-team.html`. With `?crowd=133` there are 400 more of them, and with `?crowd=133&rifles` as many riflemen.

## Patrol and guard

Two orders for units that are to do something without being told again and again (issue #20). Both are ordinary commands, `patrol` and `guard`. So they are in replays and in the hash of the state, and any other order or Stop ends them. The rules are in `crates/sim/src/world/patrol.rs` and `guard.rs`. Nobody in the scenarios that were there before does either, and all 33 of them give the same hashes as before.

**A patrol is an attack-move that has another one after it.** Every leg is an ordinary attack-move with the list of all points attached. So routes, cover, fighting on the way and marching together are the same code, and whatever gets better there gets better here. An order of its own that sends out moves was the other choice. Then everything that asks "is this an attack-move?" would have to know both.

- The first point is where each unit stands when it gets the order, or where its last order ends. With Shift there can be more. From the last one they come back over all of them, and do not cut across.
- An order that waits behind a patrol is carried out from the next point on. Without that it would never be its turn.
- **Those who patrol together turn together.** Whoever is there waits for those who still get nearer. For those who do not get any nearer in 15 seconds, because they are stuck, pinned or fighting, nobody waits. The others go on, and whoever was left behind joins them again at the next turn. A second click on the same place lets each go on its own, as with a move.
- A drone that cannot come along does not keep its people from turning. They go on, and it follows if it can. With other orders everybody has to be there who can get there (see "Whoever is cut off").

**Whoever guards has a post in a ring around the other one, and a quarter of the ring stays free in front.** A tank is not to have anybody before its gun or under its tracks. In front is where the hull points, and for a set-up machine gun it is where that points. Around a bunker it is what its ports can see. The turret does not count, because it turns to every new enemy, and they would run round the tank all the time. Each squad gets the part of the ring that it is nearest to. If there are too many for one ring, there are more, and vehicles stand outside.

**What is in front of a set-up gun is one question for its own team and for its guards** (`lane.rs`). What they do about it stays different. Somebody of the team steps out of the four metres in front of the barrels. Guards get posts outside of everything that the gun covers, at any distance.

**A drone gets no post of its own and stays with its gunner.** With a post it stood on the other side of the tank, nine metres away. When its team guards somebody, it stands behind the gunner as everywhere else, and walks behind him on the outer side. When its team is guarded, the ring is around the two people, and there is room for the drone in it. If the drone counted for the middle, one that is left behind would pull the ring away from them.

**They look for places only when something has changed:** when the other one has stopped, turned by more than 60 degrees, moved by 2.5 metres or set up its gun. Then they also take cover, up to three metres beyond the ring. While it moves they do not look for anything. Twice a second each gets a point beside it, a little ahead of their post, and walks there. They take a real route only if they are more than 30 metres behind or cannot see their place.

**They fight from their posts and do not go after anybody.** An enemy within 10 metres of the one they guard counts four times as much for them as others, and one within 20 metres twice. One who aims at it counts twice on top of that. Creatures that guard may charge, but no further than 20 metres from it, and they come back.

**It does not wait for its guards.** A tank drives 5.2 metres a second and a squad walks 4.2, so they fall behind on a long way and catch up where it stops. To slow the tank down would change an order that somebody else was given. Whoever wants them to arrive together sends them together.

**If they cannot get to it, the order stays.** They go as near as they can and wait there. Every five seconds, and whenever it has moved, they try again. So they go on by themselves when a way opens. From a place that leads nowhere at all they do not move.

- Those who guard each other, also by way of others, would walk round each other for ever. They stop when they are 12 metres apart, and set off again at 20.
- Whoever guards leaves a bunker. Engineers who guard do not look for work.
- An order that waits behind a guard begins when the other one is dead. Without one they stay where they are.

**What it is worth.** A tank stands in the open, and creatures come at it. Two rifle squads guard it, or stand where it came from, 70 metres away. It survives in so many of 120 battles:

| Packs of 12 | From behind, guarded | Squads elsewhere | Obliquely from behind, guarded | Squads elsewhere | From the front, guarded | Squads elsewhere |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | 100% | 33% | 100% | 90% | 100% | 100% |
| 3 | 100% | 39% | 100% | 54% | 98% | 99% |
| 4 | 99% | 3% | 99% | 30% | 65% | 89% |

`scenarios/guard-tank.json` and `guard-sent.json` are four packs from behind: with guards the tank has to live, and without them it has to be lost.

**Against four packs straight from the front, guards make it worse.** Blades do nothing to the front of a tank. Alone, 50% of the creatures next to it stand there and achieve nothing. With guards beside it they spread around it, only 13% are in front, and the others get at its thin sides. The tank also holds its fire when a guard is within 3.2 metres of its target, because its shells burst. So guards belong to a tank whose sides or back are open.

**What it costs.** 20 tanks with 40 squads around them and 5 packs, 400 altogether: a tick takes 0.99 ms on average, against 0.91 when all of them march together. In a battle it is 1.05 ms both ways. The slowest hundredth takes 3.2 ms instead of 1.6, and 3.1 instead of 2.1 in the battle. The slowest tick of all takes 6 ms, and 13 on the march.

**On the page both are clicks after a key, like attack-move.** J and N were free, and the player can change both. The sign beside the mouse says whom a click would guard. Over anything else it says "Click on another unit of yours", and the click does nothing and is still waited for. There is a little room around the soldiers of a squad for that, since nothing else can be meant.

- A patrol shows a ring at each of its points and a pale line between them. Where the way ahead runs already, the line is left out, or there would be two side by side.
- Whom somebody guards has four arcs around it. The ring with a cross on each side is for those who are attacked, and it is red.
- The snapshot has two more orders, 8 and 9. The fourth bit for that is taken from the owner, who needs one of eight, because the companion has the others beside the kind.
- **In a small window the buttons for orders stand closer together,** 2.5 instead of 3.3 times the size of the letters. With that, eight take as much room as six did. Otherwise the row of portraits moved so far to the left that a card had no room beside the groups.

Known limits:

- Guards go by the hull of a tank. When it turns its turret to somebody behind it, they stand between the two. Nobody's shots are stopped by their own side, but it looks odd.
- Against mortars it is bad to stand close to a tank.

## Smoke that blocks the view

Issue #24. The rules are in `crates/sim/src/smoke.rs` and `crates/sim/src/world/smoke.rs`, the look in `web/src/render/smoke/`, and the order in `web/src/input/throw-tool.ts`. Who throws it and when is the same as for grenades: `crates/sim/src/world/throws.rs`.

**Smoke hides, and does not protect.** A cloud is a disc on the ground, 4.5 metres high. Three metres of it can be seen through and no more, in both directions, for sight and for the line of fire. Whoever shoots through less has a fifth less chance to hit for each metre. Shells, blasts and fire at a place need no aim, so nothing changes for them. A cloud spreads in 2.5 seconds, stays where it is, and goes in the last five. There is no wind, because nobody could plan with it.

**The line between two people is the same from both ends.** Whoever can shoot at somebody can be shot at by them. The three metres are what makes an edge of smoke worth something: whoever stands in it there sees out, and is hard to hit.

**Who carries smoke is data.** Any kind of unit gets it with `smoke` in `data/units.json`: how far, how many clouds, how large, for how long, and how long until the next time. No code names a unit. `stands` is for a mortar, which has to stay until the last shell has left. For now these are rifle squads and mortar squads.

**The nearest unit that is ready lays it, and the others keep theirs.** A place that is too far away is refused and nobody goes closer, as with fire at a place and for the same reason. With Shift the range is counted from where the earlier orders end.

**It interrupts nothing.** A squad throws while it runs, while it is pinned and out of a bunker. The moment when smoke is needed most is the one when nobody can move. Behind other orders it waits for its turn, for at most five seconds.

**The page is told of the smoke that the player's side sees, and of all its own.** Smoke of others that is still in the air is never told, and neither is how long theirs is going to last. Every cloud is looked for twice a second, at its middle and at eight points of its rim, and counts as seen for a second. To look at every second cell in every tick took 23 ms if a ridge hides 48 clouds from 270 people. Now it takes 0.8. To look at every third cell missed the near side of small clouds, and they flickered.

**Whoever has found an enemy in smoke does not take cover where the smoke hides them again.** A machine gun squad did. It stopped, went two metres back to the edge of a crater, saw nobody from there, packed up, went on, and began again, without end. Now units go in until they see somebody and fight there. This was watched with rifles, machine guns, tanks and creatures among craters, with orders and with the computer in command. In smoke that stays, nobody turns back more than once.

**Guards stay at their posts when smoke comes between them and the enemy.** They shoot at somebody else whom they see, even if the hidden one threatens more, and go back to that one when it clears. Nobody leaves a patrol or a guard to lay smoke.

**The computer does not use smoke yet.**

The snapshot tells of an order for smoke as number 10. That is only there while a unit waits for its turn, since smoke that is ordered directly is no order in the list.

What it is worth, in 60 battles each, against the machine gun with the short pause. Both rows of a pair have the same orders except for the smoke.

| Two rifle squads against a machine gun | It is taken | Lost of 16 |
| --- | --- | --- |
| In the open, attacking all the way (`gun-crossing`) | 0% | 16.0 |
| The same with one throw of each squad (`gun-crossing-smoke`) | 100% | 6.5 |
| In the open, running up to 27 metres first (`gun-rushed`) | 5% | 14.6 |
| The same with smoke | 98% | 7.0 |
| In a bunker, running up (`bunker-rushed`), with a mortar, so 19 | 0% | 16.0 |
| The same with smoke of that mortar (`bunker-rushed-smoke`) | 100% | 0.6 |

- In the open, smoke saves an attack, however it is ordered. Against the gun with the long pause whoever ran up first did not need any.
- Against a bunker neither running up nor the shells of the mortar help.
- Smoke helps creatures, who need no line of fire. Two squads hold against two packs in 82% of 60 battles, and in 2% with smoke 20 metres in front of them.

**The screen of the mortar has three clouds of 5 metres for 25 seconds,** and not four of 6 metres for 35 as at first. That is 23 metres wide instead of 34. It is no weaker for that. Each row is 240 battles against a bunker, half of them with a rifle squad beside it, with six combinations of place and time. The one without smoke is 40:

| Clouds | Taken | Lost of 19 |
| --- | --- | --- |
| None | 0% | 15.9 |
| 4 of 6 m, 35 s | 71% | 6.6 |
| 3 of 5 m, 25 s | 70% | 6.2 |
| 3 of 5 m, 18 s | 66% | 7.2 |
| 2 of 4 m, 25 s | 61% | 8.1 |

Size and time matter little. The place decides: 6 metres in front of the bunker works nearly always and 17 metres in front mostly fails, whatever the size. So numbers alone do not make it weak, only a rule would.

**It is a thick white bank with a line on the ground.** The project owner chose it from three looks in a mockup that could be played. The line is exactly where the smoke of the simulation ends, because the lumps above it cannot say that to half a metre. Smoke opens above our own people and above enemies whom we see, so nobody gets lost in it.

**One picture of the map from above says where smoke is** (`field.ts`). The graphics card paints it anew in every frame: how far each point is inside the edge, how much is left in the air, and who shows through. The ground takes the line from it, and the bank its shape. So twenty clouds that spread at once cost the page twenty rows of numbers. The bank is one rectangle around all smoke on the screen, and each point of it looks for the smoke along its own line. Many soft discs, as for dust, would have been simpler. But they have no edge, and they cost most where they lie on top of each other, which is when smoke fills the screen.

**The bank is worked out with half as many points each way, and then laid over the screen** (`march.ts` and `bank.ts`). Following the look through smoke is by far the most work in such a picture, and lumps of smoke are never as small as one point. What has to be sharp still is: the line at the edge is drawn on the screen itself, and so is whoever stands in front of the smoke. Each point of the screen takes the mean of the coarse ones around it, which also takes away the grain that was in thin smoke before. See "Forty squads that throw at once" for what it saves.

**Smoke lies on smoothed ground.** On the real ground it would sink into every trench and jump over every wall. The smoothing is done again piece by piece after a change, never all at once.

**Its shaders are compiled while the page loads.** The bank and its shadow are drawn from the first frame on, without any size.

**Smoke, the smoke of wrecks, dust and ground out of sight look different.** Ours is white and thick, stays low and has an edge. A wreck gives off a thin black column. Dust is brown and gone after a second. Ground out of sight is grey and has no height. This was looked at with all four in one picture.

**The key is R, for squads and mortars alike,** and the button is in the lower row with the other orders. While a unit waits, its picture on the button fills up and the seconds count down beside it. With several units selected it says how many are ready instead, because the next one that is ready does it. The key works while all of them wait. Then the sign at the mouse says when, as the player may be looking for the place already.

**A click that is refused keeps the tool.** The sign says why before the click: "Ready in 54 s" or "Too far away". With Shift the tool stays as well, for the next squad to lay the next piece of the screen.

**The card at the end of a battle ignores R for its first second.** There R means another battle. Whoever was about to lay smoke when the battle ended would begin a new one and never see how it went.

**It comes two seconds after the battle is decided.** In `take-the-gap` the last enemy mostly falls inside the bunker, in 34 of 39 battles with smoke. The card used to cover the field at that very moment, and nobody saw the end of the fight. The line about the post goes away at once, because it would be wrong by then. What the card says is from the moment of the decision. A pause does not count, so whoever stops the battle at the end can look at it for as long as they like. If it was decided during a pause already, the card comes at once.

**In a match it waits until the main building has come down, if that can be seen.** A hive takes 2.6 seconds to fall apart, so the two seconds were over before it lay there. Now they begin when nothing of it moves any more. This goes for a victory and for a defeat. If the building is not on the screen, the card comes after two seconds as before. The camera could have gone there instead, but it would have been torn away from whoever was still giving orders.

**The simulation is asked where the clouds would stand** (`throw_at`), and the page only draws the answer. A second copy of those rules in the page would be wrong sooner or later. The question and the one about waiting (`throw_waits`) change nothing and are about the player's own units only. Both are asked at most 20 and 4 times a second.

**The simulation says who throws it, and the page shows how.** At first the page made up the one who throws, because the simulation knew only the squad. Since there are grenades, an event names the person, the place and the time until it lands, and the page draws the movement and the flight so that they fit. This is told of our own units only. The smoke of an enemy begins where it lands, as the player is not told of it before. Whoever is not drawn, such as a squad in a bunker, does not throw.

**On the minimap smoke is a pale disc.** It has no line and lies below all marks. It shows the same clouds as the field does.

**Smoke is heard: the throw, a dull thud, the pop and then a hiss.** The throw is heard as it leaves the hand, and only from our own units, because the page is told of no other. The rest goes by the clouds that the player knows of. A cloud of others pops only if it is seen while it is still small. If it is found while it spreads, it hisses without a pop. If it stands already, it is silent, because nobody can tell since when. So nothing that is heard tells of smoke that is not seen.

**All clouds together are one loop that goes round silently from the start,** like the engines. A recording for each cloud would have needed a voice each, for eight seconds, and would have had to be stopped in a pause, in another battle and when the smoke goes out of sight. This way each cloud only says ten times a second how loud it is, and ends by saying nothing. Many of them come close to the level of the loop but never past it: ten hissing at once measure 3 dB less than one rifle and 6 dB less than two squads that fire.

**A hiss is at its loudest for 2.5 seconds, as long as the smoke spreads, and is gone after eight.** The cloud stays for more than twenty, but whatever made it is empty by then. These are seconds of the battle, so a faster one hisses for a shorter time.

**Whoever looks again after a change follows only the rays that go through it.** A cloud spreads and goes in 18 steps, and after each one everybody within reach looked at all their ground again. A crater did the same. Each cell belongs to one ray, so all others can stay as they were. In the battle of 400 with eight screens, a look while smoke spreads or goes took 18.0 ms (median, natively) and 22.0 at most. Now it takes 1.5 and 5.5. In the worker of the page, with the picture that it draws of it, that is 10.7 instead of 30, and 36 at most instead of 75. Without smoke the slowest twentieth fell from 14.1 to 1.2 natively, which is the craters. Smoke that only stands costs nothing, as nobody has to look again. To spread the looks over several ticks was the alternative, but then ground behind new smoke would stay lit for a moment.

**Battles without smoke cost what they did before,** 0.87 ms for a tick of `big-battle`, and have the same hashes. With 86 clouds at once a tick in the module of the page takes 1.7 ms instead of 1.5, and the picture of what is seen 22 instead of 16, in its own worker.

**Forty squads that throw at once leave a third of a frame free.** The timing test for that had late frames in some runs and none in others, on one and the same version. Two things came together, and both were found with profiles and with a list of which programs were busy in which second:

- *The slowest frame had 11 to 15 ms of work, of 16.7.* The page thread did work all the time, and waited for nothing. The slow frames came at the same moments of every run.
- *Something else ran beside the test.* A linter or a few unit tests take all cores for a second. Each frame of the page takes two to four times as long meanwhile. Two runs were watched in which frames were late, and all 9 of those lay in such a second. The empty page that is measured first cannot know that. So the timing tests now say how many cores were busy at once: two to four is the game alone.

In six runs each without a disturbance, by turns, the median frame went from 6.8 to 5.1 ms and the slowest from between 11 and 14 to between 9 and 11. Pictures of the same moments look the same. What was changed, by what it saved in the slowest frames:

- *The smoothed ground under the smoke, 2 to 3 ms.* It was done again for three pieces of the map in one frame after each crater. Now it is one piece at a time, and written so that the engine can make it fast, which is ten times as fast. If smoke lies across the crater as before, nothing is sent to the graphics card.
- *Compiled code that was thrown away, 3 to 4 ms in the two frames after the first throws.* The browser's engine notes what kind of number is in each field of an object. The direction of a throw began as 0, a whole number. The first throw of a battle put a fraction into it, and everything that was compiled for soldiers was void. Now it begins as a number that is none. Adding up in the `x` of an object that others use for places had the same effect when the tool was opened.
- *Who stands in smoke, 0.8 ms,* and who throws. Every person was compared with every cloud, and every throw went through all people several times. Both are still simple lists, but without square roots and only once a frame.
- *The height of the ground at a point, nearly 1 ms.* It is asked for thousands of times in a frame. If the four cells around a corner are nearly level, no wall can be between them, and that is so nearly everywhere. All battles gain from this.
- *Shadows of stones, 0.3 ms.* Three.js looked for a program again for each piece of the map, because ground and stones shared one material for shadows.
- *Where the picture is on the page, up to 1.5 ms.* To ask the page makes it lay itself out at once. The answer only changes with the window.

*On some days it still had late frames, and then it was the graphics card.* The page worked for 7 ms on the slowest frames, and then waited 40 to 70 for the card. This card is inside the processor and shares its power. When the computer is warm it runs at 1,000 to 1,200 MHz instead of 1,800 and more, just when it has the most to do. A picture full of smoke took it 18 ms then, of 16.7, and 8.6 since the bank is worked out with a quarter of the points. Without smoke the same picture takes 5.3.

*After hours of other work the processor slows down as well.* In the test with falling drones whole runs were slow, and in others of the same version nothing was. Nothing else was running then. At 90 to 100 degrees the cores of this laptop fell from 4,500 to 600 MHz for seconds, also the one that the page was on. So the timing tests also say how slow the busy cores were at worst. If that is below 1,500, let the computer cool down and repeat them.

A test that allows more was not wanted, as it would have hidden all of this. To spread the throws over several frames was not needed: many throws are cheap, only the first one was not.

## Taking the gap

The second battle (`scenarios/take-the-gap.json`) is the first one in which the player attacks. Three rifle squads and a mortar take the post from a rifle squad in a bunker, a machine gun in the trench west of it and another rifle squad in the one to the east. Nobody else comes to either side, and there is no time limit. The scripts below need two to three minutes. It is meant to take a person about five.

**It is there because smoke needs a gun that cannot be gone round.** In `hold-the-gap` the player waits behind cover and hardly needs any. The gap is narrow, the ground in front of it is open, and the gun covers all of it.

**Riflemen are in the bunker, and the machine gun is in a trench (owner).** At first it was the other way round. With smoke the grenade then mostly killed both gunners, and nobody saw the squad go in and fight. Now somebody is left after the grenade in 235 of 239 battles with smoke, and before it was 26 of 121. The gun and one rifle squad have changed places, and nobody was added.

**The gun and the other rifle squad are at the ends of the trenches that are next to the gap.** In the middle of its trench the gun dies from the shells that everybody sends there first, and the post was taken without smoke in 40 of 40 battles. At the end some of them live through it. With the riflemen one metre closer to the gap the way behind the ruins became too hard: 48% of 40 battles.

**The flag of the post stands beside the bunker,** 5.5 metres east of its middle. It used to stand in the middle, and hid the door from the south, just where the squad goes in. The ring reaches 14 metres instead of 12, so that the gun is still inside it.

**It uses the rules of holding a post, the other way round.** The computer is the one who holds, and it loses when the player has been alone on the post for 15 seconds, or when nobody of it is left. No rule was added for that. The page asks who holds the post and turns its words round: "The enemy holds the post". The flag has the colour of whoever holds it, and there is no alarm.

**The computer stays where it is.** It does not look for the player and does not go back to a trench it has lost. That makes the battle the same each time, and the player has time to look and to plan.

Scripted orders, 240 battles each that nothing had been chosen by, with the gun in the bunker and with the gun in the trench:

| How | Taken before | Lost of 27 | Taken now | Lost of 27 |
| --- | --- | --- | --- | --- |
| Everybody runs all the way (`take-the-gap-rushed`) | 0% | 27.0 | 0% | 27.0 |
| Mortar on both trenches, then on the gun, while the squads go up behind the ruins on both sides (`take-the-gap-careful`) | 92% | 17.1 | 82% | 17.5 |
| Mortar on both trenches, its smoke across the way, then shells on the gun, one more throw on the way (`take-the-gap-smoke`) | 99% | 2.9 | over 99% | 4.2 |
| The same without any smoke | 1% | 14.5 | 96% | 9.9 |
| The same without any smoke, but the first shells are aimed at the gun and at the riflemen, and not at the middle of each trench | | | 99% | 2.8 |

In both plans the last shells go where the gun is. That was the bunker before, and is the trench now. The orders of the rush have changed too: the mortar runs along, and does not stop to shell. If it does stop, it kills the gun from far away after the squads are dead, and then nobody can win. The post is not taken that way either (0%, with 24.0 lost).

**Smoke is worth less than it was.** Without it nearly nobody got through before, and now nearly everybody does, but with twice the losses. Shells do nothing to a gun in a bunker, but they kill one in a trench. So somebody who knows where it is and shells it for 40 seconds needs no smoke. That comes with a gun in a trench, wherever it stands there.

A player will do better or worse than these scripts. The first three are scenarios with a gate of their own. They show when a change to weapons, cover or smoke makes smoke useless here, or makes it the only way.

## Low walls

Engineers lay them, and they are chosen in the row for buildings. A map can have some from the beginning (`low_walls`).

**A low wall is quicker than a trench and worth less.** Engineers lay sandbags along a line, 90 cm high and one cell wide. A squad needs 10 seconds for 10 m, and 20 for as much trench. It protects both sides from each other, through the same rules as all other ground. A rifle squad attacked by two others never wins in the open, 30% of the time behind a wall and 97% in a trench (scenarios `outnumbered-open`, `-wall` and `-trench`, 40 seeds each).

**It is 90 cm high because of who has to get over it.** Light vehicles manage a step of 65 cm and tanks one of 105, so at this height the first go round and the second do not, without a new rule for finding ways. For cover the height matters less. In a trial with one squad on each side, those behind the wall won all 60 battles at 60, 75, 90 and 110 cm, and lost 2, 1.9, 1.4 and 1 of their 8 people.

**It is part of the ground, not a structure.** The surface of a cell says how many of its three layers are left and whether something has hit it (`terrain/low_wall.rs`). So cover, ways, craters and fog of war know about it without a rule of their own: a wall is seen, remembered and forgotten like a crater. As a structure it would have needed health, an owner and a place in every one of those.

**It is planned and laid like a trench.** It is a line cut into metres, and what is done is read from the ground. So several squads can work on it, it can be given up and gone on with, and damage can be mended by those who mend trenches. Both are the same kind of plan with the same numbers (`trench/laid.rs`). A kind of plan of its own would have meant every order, every ring and every rule about going on by themselves twice. It also means that engineers who have finished a wall go on to an unfinished trench nearby.

**A wall gives way to everything else.** That is the only rule for lines that cross. A wall leaves out rock, ruins, trenches, bunkers and wrecks, and goes on behind them. Whoever digs a trench or puts up a bunker where a wall stands takes it away there. The bank of a trench is not thrown over it. Nothing has to wait for anything else, and no trench is ever blocked by sandbags. The opposite, a trench that ends at a wall, would leave a gap in the better cover of the two.

**Tanks flatten it, those of its own side as well.** This belongs to the way they move (`flattens_walls` in `movement.json`), and costs them no time. Light vehicles go round. People and creatures climb over it. People lose 0.7 to 0.8 seconds, and creatures 0.3. A tank that spared the walls of its own side would have to go round them, and a long wall would lock it in.

**A side may have 120 m, and what is planned counts.** Without a limit there would soon be a wall everywhere, since they cost nothing. Of a finished wall only what still stands counts. While somebody mends it, all of it does, and gaps that would be too much stay open. Otherwise a side could lay a wall, flatten it, lay another one and mend the first. The numbers are in `data/works.json`.

**Engineers stand beside the wall, on the side they came from.** With a trench they stand on the line, but nobody can lay sandbags under their own feet. They take the far side only where there is no room on the near one.

**Soldiers make way for a wall too.** For a trench only vehicles do. Those of the own side step off the line, and an enemy who stands there, or a vehicle that has no way out, leaves a gap until they go. Nobody is sent to the top of a wall, and whoever comes to a stop there climbs down.

**Nobody is told of a wall that they have not seen.** The plan of a player may lie across one. How far it has come and how many metres are left is therefore worked out from the ground as that player last saw it. An order is not refused because of one either (see "Fog of war"). If a tank or a shell breaks a wall and nobody on its side sees that, it still counts as standing for the 120 m. Otherwise the next wall would get longer than its preview said.

**A machine gun rests on it,** and the ammunition drone leaves such places to the others. Those who guard a tank beside a wall stand behind it. Nothing had to be done for either.

**Whoever stands behind a wall stays there when smoke comes in front of it.** Neither side fires then, and they go on when it clears. This too came by itself.

**The snapshot has a number of its own for it, 11.** To the simulation it is an order to dig, and the number is only made for the page. So the line beside the portrait says "Laying sandbags" and not "Digging a trench".

**It costs next to nothing while it stands.** A tick of `big-battle` takes 0.89 ms on average, with 300 m of it and without. With eight more squads who lay 240 m at the same time it is 1.7 ms, and 2.3 ms if they dig trenches instead. The slowest single tick took less than 8 ms each time, and it may take 50.

**It looks like sandbags.** The project owner chose them over baskets filled with earth and over concrete plates, from a page with all three in the real game. Four courses lie there when it is finished, one and a half after the first layer and three after the second. A shell leaves gaps in the upper ones and some bags beside the wall. Where a tank was, the bags lie flat on the ground.

**The page works out where each bag lies from nothing but the cells,** since those are all that a player may know (`web/src/terrain/low-wall.ts`). So a wall that was broken out of sight needs no rule of its own: it stands there as it was last seen. The line through the cells is evened out over three of them each way, or a slanting wall would go in steps. The plan of the engineers has the true line, but whoever sees the wall of somebody else does not have that plan, and then the same wall would look different to both sides.

**Every bag is a copy of one shape,** and they are made together with the ground, away from the page's own thread. A wall has about 15 bags for each metre. A ready-made piece for every metre would have to be squeezed at slants and would open up in bends.

**The ground is drawn, and driven on, without the wall.** People climb over the bags as they lie there. Before that the whole ground rose beside a wall, and those behind it stood on a slope that nobody could see.

**Behind a wall soldiers kneel to shoot, and nobody lies down.** On their knees the weapon is just above it. A second row shoots over the first on its feet, until it is shot at. The pinned get down behind the wall and along it, and come up for a second whenever the simulation has them fire. They used to lie flat with their rifles in the bags. The simulation knows nothing of all this: for it they are as safe as before.

**They thud.** Each engineer who lays bags is heard stroke by stroke, like those who dig. So is a vehicle that drives onto flattened ones.

## Wire

Engineers lay it, and it is chosen in the row for buildings. A map can have some from the beginning (`wires`).

**Wire costs time and stops nobody.** People and creatures cross it at a quarter of their speed, those of the own side as well. It is 2 m deep, so a rifleman needs about two seconds instead of half of one, and a creature one. It gives no cover, and shots and sight pass through it. The project owner chose coils on stakes from a page that had other kinds too.

**What crossing does belongs to the way somebody moves** (`wire_speed_percent` in `movement.json`). It is 25 for people and creatures. It is 100 for tanks, which flatten it as they flatten sandbags. It is 0 for wheels, which means that they never enter it and go round. The code names no unit.

**Ways count the lost time.** A cell with wire is as slow as it is dear to the search for ways, so nobody needs a rule about when to go round. Whoever has a short way round takes it, and the others go through. Shortcuts between the points of a way do not cut across wire, or they would undo that choice.

**A gap draws nearly all creatures, and nowhere do they stand still.** 48 of them ran at people behind wire across the whole field. Without it the last one was past it after 143 ticks, with it after 209, and with a gap of 8 m after 173. Only 4 of the 48 went through the wire then. The longest that one of them made no headway was two seconds, in the crowd. So it pays to leave a gap in front of a machine gun, but it holds up fewer: two packs against a rifle squad and a machine gun in a trench lose 45% of 240 battles without wire, 90% with a closed line and 60% with a gap.

**Creatures who rest in front of wire run at those behind it.** They only look for prey that they can run at in a straight line, and wire bends every line. So people stood 20 m behind it and were left alone. For this one question wire now counts as open ground.

**A side may have 60 m, and a squad lays that in 69 seconds.** The wall has 120 m and needs 145. 60 m are one line in front of a trench with three squads, or two that are too short to matter. These are 240 battles each, with one line 15 m ahead of a trench:

| Attackers and defenders | without | with 60 m |
| --- | --- | --- |
| 2 packs, 2 units | 45% | 90% |
| 3 packs, 2 units | 0% | 0% |
| 3 packs, 3 units | 75% | 98% |
| 4 packs, 3 units | 0% | 9% |
| 6 rifle squads, 2 units | 88% | 90% |
| 7 rifle squads, 2 units | 30% | 35%, and 39% at 30 m ahead |
| 8 rifle squads, 2 units | 8% | 8%, and 9% at 30 m ahead |

So it turns a fight that could go either way, and wins none that is lost. Against people who shoot it is worth little, because they have no need to come close. 40 m would do the same against the creatures. With 80 m there is room for two lines as wide as the trench, and then the first and the third of these battles were won 60 times out of 60.

**It is part of the ground and planned like a wall,** so all of the chapter above holds for it: several squads, mending, the limit, what nobody has seen, and that it gives way to trenches, bunkers and rock. Where sandbags stand there is none either. `world/laying.rs` has the rules for both, and what differs is in `LineKind`. It is laid in two steps, stakes with a first coil and then the rest. Only finished wire catches anybody.

**Engineers stand 2 m beside the line,** and nobody is sent into it. Whoever comes to a stop there climbs out.

**One place says what the players of a scenario may lay** (`may_lay`). Walls ask it as well.

**It rattles, but not once for each creature.** Whoever climbs through is heard as they enter and every 0.9 seconds. 36 of them who cross together do so more than 36 times. The mixer plays at most two at once and one every 0.4 seconds, so fewer than six are heard. A vehicle is heard once as it drives onto the wire that it flattens, and again if it comes back over it.

**The coils are copies of a few shapes,** made together with the ground like the sandbags, from nothing but the cells. So wire that was broken out of sight stands there as it was last seen. A browser test looks at that for wire and sandbags, with the scenario `broken-unseen`.

## Mines

Engineers lay them, and they are chosen in the row for buildings, where they are called a minefield. A scenario can have some from the beginning (`mines`). The project owner chose the ones on four small legs from a page with other kinds.

**A mine goes off under enemies and never under its own side.** Whoever comes within 60 cm of it, measured from the edge of their body, sets it off. In 30 trials with each, one mine killed one or two people or creatures, and rarely three. Of the light vehicles 9 were destroyed and the others had a quarter of their health left at most. Tanks lost about 30%. All of this is in `data/`: the mine is a weapon that nobody carries, and `works.json` says which one. The blast itself hurts everybody near it, as every blast does. During a truce none goes off. The ammunition drone is too light for one (`sets_off_mines`).

**A mine is not part of the ground.** Walls and wire are, and so everybody who sees the ground learns of them. Mines are a list in the world, and each of them knows who has found it. A page only gets those that its player may know of. A test plays the same battle with and without mines of the enemy, and compares everything that a page is told or can ask for: snapshots, ways, places, previews and where people can get to. It must be the same to the last number until somebody steps on one.

**Engineers find them within 9 m** (`finds_mines_cm`), whether they look that way or not. Others find none, or it would be enough to walk up to them. Once found, the whole side knows of it and it gets a red ring. Our own have a white one.

**Those who know of mines go round them, and nobody has to do anything for that.** Each side that has found some gets movement grids of its own, on which the cells round a mine are as dear as almost 30 m of open ground. So they walk round a field, but if there is no way round they go through it, and nobody is ever locked in. People stop nowhere near one either. One set of grids for all would have shown the others where mines are.

**Engineers do not clear them.** The choice was between going round, clearing by hand, and an order for it. They go round like everybody else. Whoever wants a way through shells the field: a mine that a shell comes down on is gone, without going off. A mortar can do that now, from far away and with the order that it has already. An order for clearing would need a cursor, a key and rules for what happens under fire. It can come later without changing anything here.

**Mines before a door do not lock anybody out.** A squad that clears a bunker waits beside its door away from the mines that it knows of, and close to one only if there is no other room. Then it goes in, over a mine if one lies right at the doorstep. Whoever takes that last step still counts as outside for a mine. For shells they do not, but then a whole squad would have walked over a mine there without a sound. In 60 trials with four mines across the way, squads that knew of them lost 1.1 of their 8 people, and squads that did not 3.2. With eight in two rows it was 2.5 and 6.0, and 11 of the 60 that did not know failed. Without mines a squad loses 0.7.

**Nobody works beside a mine that they know of.** That part of a trench or a wall gets a red cross in the preview, and is left out if they find the mine later. Whoever digs or builds where one of their own lies takes it away.

**One place has room for one mine.** Mines lie 2.5 m apart, by turns 1 m on either side of the line. A second line over the first adds nothing. Several lines side by side are possible, and that is better against a pack (see below).

**Mines that went off unseen still count for those who knew of them,** until somebody looks at the place. It is the same with walls and bunkers.

**A side may have 12, and a squad lays them in 40 seconds.** 60 m of wire take 69, and 120 m of wall 145. But mines are used up. These are 240 battles each, with the line about 15 m ahead of a trench. Where there are both, the mines lie 6 m in front of the wire:

| Attackers and defenders | trench | wire | 12 mines | in 3 rows | wire and mines | mines in a gap of the wire |
| --- | --- | --- | --- | --- | --- | --- |
| 2 packs, 2 units | 45% | 90% | 98% | 100% | 100% | 100% |
| 3 packs, 3 units | 75% | 98% | 99% | 100% | 100% | 100% |
| 4 packs, 3 units | 0% | 9% | 25% | 57% | 84% | 100% |
| 5 packs, 4 units | 0% | 27% | 58% | 80% | 95% | 98% |
| 6 packs, 4 units | 0% | 0% | 2% | 6% | 45% | 46% |

So 12 mines are worth more than 60 m of wire for one attack, and after that they are gone. With wire and mines together a trench holds against about one pack more than without, and creatures that make for a gap in the wire run into the mines there.

**Against people who shoot, mines only pay where those stand to shoot.** Riflemen stop 50 to 60 m from a trench. Mines 15, 30 or 45 m ahead of it changed nothing at all, because nobody came that far before the fight was decided. The same 12 at 60 m won 95% instead of 88% against 6 squads, 59% instead of 30% against 7, and 12% instead of 8% against 8.

**The first mines were too good.** With 20 of them and a blast of 2.6 m, three units held against four packs in 60 battles out of 60, where they never do without. Creatures run in a crowd, and each mine killed four or five. More than eight in one line made no difference, because the crowd only crosses it in one place. So the blast got smaller and not only the number.

**A mine is planned like a wall, as one section of a line.** So several squads can work on it and a plan can be given up. Once a mine is in the ground it leaves the plan, and nobody mends it. The preview has the same layout as that of a wall. Its numbers are mines and not metres, and so the tool counts them one by one: "4 mines to lay". It shows a ring for each where it will lie.

**Rows of mines are not joined to each other.** The end of a trench or a wall jumps to another one that is up to 2.5 m away, so that no gap is left. With mines a second row close beside the first would have been pulled into it, and several rows are what helps against a pack.

**The page draws them as copies of one shape,** with a ring for each. It asks for them again when the number in the head of the snapshot changes, which also stands for the plans.

## Whoever is cut off

An order ended only when everybody was there. So one soldier or drone without a way, because of a wall, a bunker or a wreck, kept it open for good: the next order never began, a gun was never set up, and a bunker was never "entered" (issue #48). If it was the first of the squad, nobody even set out, because a unit was where its first member was. It also happened without anybody building a wall: in one of 30 battles of `guard-sent` a tank is wrecked beside a soldier, who then stands on the wreck and cannot get off. The rules are in `crates/sim/src/world/left_behind.rs`.

**Whoever has no way at all is left behind after three seconds, and the others go on.** They stay where they are, fight from there, and follow as soon as there is a way, to where the last order led. Each new order tries again with them. Stop ends it, and then they stay.

**Only the ground decides that, never the time.** Somebody who is slow, pinned, held up in a crowd, packing up a gun or letting a vehicle past has a way and is waited for, as long as it takes. The rule for patrols, which gives up on people after 15 seconds without getting nearer, would have been less work. But it gives up on all of those too, and then a squad would dig, build or enter without half of its people. The three seconds are there because something may be in the way for a moment only.

**The check uses what notices people who are stuck** (`stalled` and `settle_or_retry`). Once a second, it now also counts those whom the route does not reach, which is one look at a field that is there already. Only for those who are left does it look at the regions of the map, which have to be up to date for this.

**A unit is where most of its people are.** The first of them leads. If they are split in two halves, those with more room do, so that two people who are walled in do not decide for two in the open. A drone never decides it. Whoever guards the unit, attacks it or measures how far its smoke reaches goes by the same people.

**A unit of one is not left behind.** There is nobody to go on without it, and it is sent as near as it can get, as before. Nobody who guards is either: they look for a new way every few seconds anyway.

**All 44 scenarios keep their hashes.** Among 30 battles of each of them one changes, the one of `guard-sent` above. Among 240 battles each of `frontal-assault`, `gap-held` and `hold-the-gap` two change, both because an attacker stands on thrown-up earth from which no way leads on. As many pass as before: 193, 192 and 186.

**Somebody on top of a wreck stays there.** That is as it was. The others no longer wait for them, but only a shell or another change of the ground sets them free.

### Whoever is put where nobody gets about

A breaker could not get at a tank that stood in rock. It stopped about nine metres away and was shot. The breaker was not the reason: the tank had been put there in the sandbox. On the two maps that there are, breakers hit all of 80 tanks that had driven to a place at rock by themselves, but only 3 of 160 that had been put into it. In 24 matches no tank ever stood in rock. The rules are in `crates/sim/src/world/placing.rs`.

**Whoever is put somewhere from where they cannot get about begins at the nearest place from where they can.** This is so in the sandbox, for the units of a scenario, and for those who come later in one. Now all 160 are hit. Those who are trained had such a rule already.

**It is not enough that they can stand there.** The first version only asked that. But the top of a ridge is level enough for a tank, and two in three of the tanks stood up there, where nothing can follow.

**A part of the map counts if it is at least a tenth as large as the largest.** With only the largest, two scout cars of `big-battle-obstacles` would have begun 54 and 60 m away, because the obstacles there cut the map in two for wheels. On both maps, the tops of all ridges together are less than a tenth.

**Whoever can climb out over earth stays where they were put,** so that a squad can begin in a crater.

**Measurements of `big-battle` from before cannot be compared with later ones.** Eleven rifle squads of it and its three variants had stood on the ridge or in its side since the scenario was made, and nine of them could never leave it. Now the files put them into the open behind the ridge, in a row with the others, and a test says that nobody there has to be moved. In front of the ridge they would be in the fire at once, and 40 to 60 fewer would be alive at tick 300.

**The speed tests open that battle at another moment,** at tick 330 instead of 420, since more people die in it now. In fog it is 580: the squads on the ridge had been easy to see, and now most enemies come into sight later. How many there have to be is as before.

**A scout car of `repaired` begins beside a wreck.** It is dropped where the one before it lies. The other 65 scenarios keep their hashes.

**Not taken: a breaker that strikes into rock from further away.** That would be a rule for something that no match shows.

## Many buildings, and what kind of game it is

Decided by the project owner on 27 December 2026. For the menu there was a mockup in the real game, with 18 buildings and three ways to choose one.

**The main game is a traditional RTS,** in which a player builds up a base and an army. Holding the gap against waves was never meant to be the whole game. It was good for testing.

**The defence mode stays.** It could be used in a campaign for a single player. So nothing that is built for the main game may replace it or break it.

**Buildings are chosen in a row that takes the place of the orders.** B shows six of them at a time, with Base, Army and Defence above, and Tab goes on to the next group. Each building has a key of its own that works from every group. This covers the least of the battlefield, which comes first (see "The interface: Sight"), and names stay in sight. The alternatives were pictures of all of them along the lower edge, which looked best but filled it, and a ring around the mouse, which was the shortest way for the hand but covered the middle of the battlefield.

**The 18 buildings of the mockup are placeholders.** The project owner will come back with a stronger design. Until then nothing may depend on this list: a building is an entry in the data, and there can be more or fewer of them.

| Base | Army | Defence |
|---|---|---|
| Command post | Barracks | Bunker |
| Supply depot | Armoury | Sentry gun |
| Landing pad | Motor pool | Gun pit |
| Signal mast | Tank works | Watchtower |
| Aid station | Drone hangar | Tank traps |
| Repair yard | Laboratory | Minefield |

**Sandbags, wire and mines belong to the Defence group** (issue #23), and not to a second menu with a button of its own. Mines and the minefield are the same thing.

**What needs no economy is built first:** several kinds of buildings, the row to choose them, and engineers who put them up. Prices, income, what a building trains and what has to be there before it are not decided. The numbers in the mockup were only examples. They stay with the later goals (issues #15 to #17).

### How it is made

**A kind of building is an entry in `data/structures.json`** with its size, its health, a line about what it is for and how long one builder needs. The page adds a sign, a picture, a model and a place in the row (`web/src/buildings.ts`), all found by the name of the kind. The tests fail if one of them is missing. A kind without a model of its own is a plain block of the right size, so a new one can be tried with the entry alone.

**Without openings to shoot from, nobody goes inside.** Those fields are only for what people fight from, which so far is the bunker. A right-click on any other building is an order to walk there, and none of them does anything yet. The card says so: "So far it only stands in the way."

**A scenario can say what may be built** (`may_build`), which includes what is laid along a line, such as `low_wall`. `hold-the-gap` allows the bunker, sandbags, wire and mines, so its row has four entries and no other groups. Without the list everything may be built. Trenches can always be dug. The simulation refuses the rest, so it is no matter of what the page shows.

**In the defence mode everything may be built that helps to dig in, and nothing else (owner).** At first `hold-the-gap` allowed only the bunker, so that the battle stayed as it was. But sandbags, wire and mines were made for just such a battle. The other buildings do nothing yet, and would only stand in the way there. No wave had to change. A scripted player who digs in won 82% before. With 12 mines as well it is 85%, with all three there from the start 75%, and with all three laid by engineers 78%. All of that is well inside the gate of 60 to 100%. A player who does nothing has none of them, and loses 82% of 240 battles.

**A player may have twelve of each kind,** which was the limit for bunkers. Before, all buildings together would have counted. It only keeps the map from filling up while nothing has a price.

**The keys are rows of the keyboard:** 1 to 6 for Base, T to P for Army and Z to the full stop for Defence, as long as the row is shown. Comma and full stop have a small frame, because the words are too long beside each other on a small screen and the signs alone look like dust. They go by where a key is, so that nothing moves when a building is missing. W, A, S, D, Q and E still move the camera. Escape goes one step back at a time, from the place to the row and from there to the orders, because another building may fit where the first does not.

**What was chosen when the place was clicked is what gets built there, and by whom.** The simulation is asked once more whether it fits, and meanwhile the player can go on: put the tool away, take the next building or select somebody else. Before, whoever clicked for barracks and at once pressed B and Z got a bunker in that place, and with B alone they got nothing. Firing at a place and throwing always worked like this. Until the answer is there, a second click in the same place does nothing.

**The row looks at what is being placed whenever a key is pressed,** and not once per frame. Otherwise Escape, Escape and T in quick succession chose the barracks, and not the trench.

**The battles are the same as before.** All data is part of the hash of a battle, so each new entry changes every hash. A comparison that left the data out gave the same battles in all 57 scenarios with 6 seeds each, except where `may_build` was added, and there it was the same without that line.

**One tool plans whatever follows a line** (`web/src/input/line-tool.ts`). What is laid is a value that is handed in (`web/src/line-works.ts`): its words, how wide it is, which question shows it and which order makes it. These are the trench, which keeps its own order, sandbags, wire and mines. New lines join only to others of the same kind.

**The row shows what both sides know.** The simulation says which lines may be laid in a battle (`may_lay`), and the page leaves out those that it has no words and no tool for. So something new can be in the simulation first, as mines were.

**A side has 120 m of sandbags, 60 m of wire and 12 mines, and the tool says when they are used up,** before the first click if there are none left. Where a wall turns, two sections share their ground and count once, so sometimes a metre more is left than the line would suggest.

## Experience

Units that fight get better (issue #21). The rules are in `crates/sim/src/world/experience.rs`, and all numbers are in `data/experience.json`. Which kinds learn is in `data/units.json`.

**Time in a fight earns it.** A unit is in a fight while it fires at somebody or is fired at, and for five seconds after the last shot. Damage and kills were the other choices. With damage 92% of the tanks become veterans, with kills 68% and with time 30%, because a tank does the most of both. With time every kind gets there, also the engineers and those who hold a trench under fire. Shells on a place where nobody is teach nothing, or a mortar would become a veteran far away from everything.

**There are two levels, after 45 and 120 seconds.** In `hold-the-gap` the first unit gets there after about four minutes, and in a whole battle it happens about 19 times, 5 of them for the second level. With only one level it is 9 times, and most rifle squads never see it. With three it is 29 times, and then it is no news any more.

**Only the aim gets better,** by a fifth and then by two fifths. Lobbed shells never miss anybody by chance, so theirs land that much closer to the place instead. The ring that the player sees when they choose a place is smaller for them as well. Against an equal squad beginners win 48% and veterans 93%. Two other effects were tried, both before the machine gun got quicker. If veterans are harder to frighten, two squads of them take a machine gun in the open every time, and the gun is there to prevent just that. If they fire faster, a player who does nothing wins 42% of `hold-the-gap` instead of 26%.

**It belongs to the unit and not to its people.** Deaths change nothing, so a veteran squad of two is still one, and worth bringing back. When units can fall back and get new people, those are to know nothing, and the unit is to have the average. That is one number in one place then (`fought` in `Experience`), and a unit can also lose a level by it. It is not built yet.

**Soldiers and vehicles of both sides learn, creatures do not.** In a match the whole swarm learns instead (see "The swarm learns together"). Few enemies live long enough: three to five of them in a battle reach the first level, and almost none the second.

**The stripes of an enemy show where and as long as their health does,** which is with the mouse on them or with H held, and only while somebody sees them. The player has to be able to tell why a fight is lost, and it is one rule instead of two. Nobody could know more than that. So there is no word above an enemy who gets better and no line for it, the mark of one who went out of sight does not say it, and the page is not even told how far an enemy is to the next level.

**The stripes are beside the health and not always above every unit.** That was tried too. Late in a battle most of the player's units have some, and then the field is full of signs that ask for nothing.

**A new veteran off the screen gets a line above the minimap.** The first level does not. That would be 14 more lines in a battle, and none of them asks for anything.

**The page works out by itself who has just got better,** from the levels in two snapshots. An event would have been one more thing to hide from the other side.

**Beginners are not in the hash.** How long they have fought makes no difference yet. So battles in which nobody reaches a level keep the hashes that they had before, and all others change. That was compared for 40 battles of each scenario (5 to 20 of the long ones), with no exception. The first battle changes in 16 of the 45 scenarios that there were then, and in three more only later ones do.

**`fought_s` lets a unit in a scenario begin with some of it.** The tests need that, as nobody wants to wait two minutes for a veteran. No scenario uses it. Enemies who arrive as veterans would have been one way to make up for the better aim of the player. But nobody could see before the shooting why this wave is worse than the last one.

**The waves of `hold-the-gap` are larger by four units.** With experience and the waves of before, a player who does nothing lost only 63% of the battles, and one who digs in won 93%. So the enemy sends more: a rifle squad more in the 5th wave, one in the 7th, and one together with a carver pack in the 8th. Again these are kinds that the waves have already, the list at the top says it, and whoever is added starts in the same row as the first of its kind.

| Wave | Before | Now |
| --- | --- | --- |
| 5 | 4 rifle squads, 2 tanks, a machine gun team | **5** rifle squads, 2 tanks, a machine gun team |
| 7 | 3 rifle squads, 2 tanks, 2 mortar squads | **4** rifle squads, 2 tanks, 2 mortar squads |
| 8 | 4 carver packs, 2 rifle squads, a tank, a scout car | **5** carver packs, **3** rifle squads, a tank, a scout car |

| | Before experience | Experience, same waves | Experience, new waves |
| --- | --- | --- | --- |
| `hold-the-gap`, an idle player loses | 83% | 63% | 80% |
| `gap-held`, a player who digs in wins | 80% | 93% | 82% |

The first and the last column are the same 480 battles, which nothing had been chosen by, so both can be off by about 4 points. The one between is 120 and 240 battles. Also the wave after which a battle is lost is about the same as before. A pack more in the 6th wave as well was too much (87% and 73%), and a pack there instead of the rifle squad in the 5th too little for the player who digs in (79% and 85%).

**No gate had to move.** 240 battles each:

| Scenario | Passed before | Passed now | Gate |
| --- | --- | --- | --- |
| `frontal-assault` | 100% | 100% | 80 to 100% |
| `gun-rushed` | 92% | 92% | 80 to 100% |
| `outnumbered-trench` | 77% | 91% | 65 to 100% |
| `enfiladed` | 47% | 62% | 30 to 70% |
| `outnumbered-wall` | 36% | 47% | 20 to 60% |
| `even-fight` | 53% | 52% | 35 to 65% |
| `patrol` | 92% | 95% | 80 to 100% |
| `take-the-gap-smoke` | 94% | 94% | 80 to 100% |
| `take-the-gap-careful` | 80% | 73% | 60 to 100% |

Long fights around cover change, short ones do not. A single assault is over before anybody has learned enough. In `take-the-gap-careful` the machine gun, which was in the bunker then, and the squads in the ruins shoot at each other for so long that both are experienced before the bunker is stormed. That helps the gun more.

## Clearing a structure

Rifle squads clear a structure from the inside (issue #53). The rules are in `crates/sim/src/world/raid.rs` and `room.rs`, and all numbers are at the rifle squad in `data/units.json` under `clears`. The project owner tried a page with both ways, going in and shooting in from the door, and decided what is marked with "owner" here.

**An attack on whoever is inside is the order.** There is no button. That is what a right-click on a bunker with an enemy in it did before, and squads then stood around it and shot at the slits.

**The squad decides how (owner).** With four or more left they go in, otherwise they shoot in from the door. Three who go in are lost too often, and at the door they still do some good.

**They go in with a grenade or without one (owner).** With one ready they throw it first, and nobody waits for the next one, which takes 45 seconds. The grenade hurts everybody inside but those of the side that threw it.

**It has to be seen that the grenade works.** At first it did 60 damage to each, so nobody fell, and all of them stood there as before. Now it does between 30 and 130, so about a third of them fall with the flash. The others cover their heads and do nothing for 1.2 to 2.8 seconds.

**The attackers surprise those inside (owner).** Those inside look out. Once somebody is through the door, each of them needs between 0.5 and 1.3 seconds to notice, 0.9 on average. Until then they go on looking out, do not shoot and do not duck. This is a time and not a better chance to hit, because one can see a time: they turn round one after the other. Without it a squad loses 3.0 from behind instead of 0.6, and from the side it wins 57% instead of 99%.

**Who shoots at whom inside has a rule of its own.** Somebody at a slit counts as standing in front of the wall, which is right for a shot from outside and wrong for one from the same room. So inside there is a chance to hit and nothing else: 95% for those who come in and 60% for those who hold it. Everybody shoots again after 0.75 seconds instead of 1.5. Through the door they hit less, because neither side sees all of the other. What a unit has learned counts as everywhere else.

**It is fast.** At first a shot across the room hit in 60% of cases, and 1.5 seconds passed until the next. Then both sides stood two metres apart for four seconds and hardly anything happened. Now it is decided about three seconds after the first one is through the door.

**This is no general rule for short distances.** One was tried that lets every shot below 3 metres hit in 95% of cases. It changed seven scenarios, among them `hold-the-gap`, `gap-held`, `guard-tank`, `skirmish` and `swarm-trench`, in which nobody attacks a structure. So it holds only inside.

**All of the squad takes part (owner).** They go in one after the other, a quarter of a second apart. The first ones stop a step behind the door on both sides, and the next ones further in, where they look between those of the first row. Four go in at once. After that a place is only taken once nobody who holds the structure is within 1.55 metres of it, or they would stand nose to nose. Whoever has a friend in the line of fire takes another target. The places are worked out from the size of the room and the openings, so this works for each structure with a door. Who has no place in there yet shoots in past the door posts, or through the next opening. The others stand along the wall, and the last two on each side look outwards.

**Another order brings all of them out,** as does the end of the fight. They leave through the door, one after the other. An order for the next structure works as well. In `bunkers-in-a-row` a squad clears two.

**The roof goes away while the player's own people fight in there (owner).** That is also so when the enemy comes into a bunker of ours. A bunker that we only hold keeps its roof, because nothing happens in there, and a field of open boxes would be hard to read. It comes back 1.6 seconds after the last of them is out, or it would flicker.

**What an enemy squad does in a bunker that none of ours are in stays hidden,** apart from the dust and the sound.

**The explosion shows only as dust from the slits and the door (owner).** The simulation tells the page about the throw and the explosion with events of their own.

**The grenade goes in with a low arm (owner).** Whoever has the door on their right-hand side throws it. The hand goes past the hip and lets go below the chest after 0.55 seconds. For this throw the arm swings straight ahead, while the one over the head leans inwards. That one stays for smoke.

**The page draws those at the door up to half a metre from where they are.** The simulation keeps people a step away from walls. On the page they press their backs against the logs, and whoever shoots leans round the post.

**What is inside is only for the eye.** `web/src/render/things.ts` has a table with the things of each kind of structure. The bunker has barrels, a rack with rifles, boxes, a bunk, a table with a radar screen and a lamp. The simulation knows nothing of them. A test checks that they stand clear of everybody who shoots out or comes in, of the door and of the way between. The corners are free, and a strip across the middle between those at the front slits and those who come in. A structure without an entry is empty.

**All things of a bunker are one mesh with one texture,** made of six models from Tripo with `scripts/prepare-things.sh`. They have 6,400 triangles together and are drawn once for all open bunkers. As with the other models, the meshes are always in the scene and empty until they are needed, so that no shader is compiled in the middle of a battle.

**The light of the lamp is painted on.** It is a flat shape over the planks that is added to the picture, bright below the lamp and nothing at the walls. A real light would cost something in every pixel of the battle.

**The ground is left out inside open rooms.** The floor is as high as the ground below is on average, and that may differ by up to 1.2 metres. On a slope the ground came up through the planks. The shader of the ground leaves it out up to the walls, for up to eight open rooms.

**How it ends, over 240 battles each:**

| Who attacks, and what is inside | Without a grenade | Lost | With one | Lost |
| --- | --- | --- | --- | --- |
| One rifle squad from behind, against a rifle squad | 100% | 0.6 of 8 | 100% | 0.0 |
| The same from the side | 99% | 2.8 | 100% | 1.4 |
| The same from the front | 23% | 7.3 | 100% | 3.1 |
| Two from behind | 100% | 0.2 of 16 | 100% | 0.0 |
| Two from the front | 100% | 2.5 | 100% | 2.3 |
| One from behind, against a machine gun team | 100% | 0.0 of 8 | 100% | 0.0 |
| One from the front, against a machine gun team | 0% | 8.0 | 0% | 8.0 |
| Two from the front, against a machine gun team | 0% | 16.0 of 16 | 0% | 16.0 |

A machine gun kills whoever runs at it before they get to throw. Without a grenade the fight takes 3.1 seconds from behind, and nine of ten are over after 3.5. With one it is less than a second.

**From the front and without a grenade one squad wins less often than before, 23% instead of 58%.** The way there is the same as it was: of the eight, five arrive on average. Before, those five stood at the wall and shot in through the slits for 19 seconds. They hit with 54% of their shots, and the eight inside, who had to shoot down at the foot of their own wall, with only 20%. Now the five go in, where it is 74% against 42%, and everybody shoots twice as fast. So the walls no longer help those outside, and eight against five decides it. With six the squad wins 53%, with five 10%. This was left as it is: from the front the grenade or a second squad is needed, and from behind neither.

Left out:

- A better chance to hit instead of the surprise. It could lead to the same numbers, but nobody would see why.
- Going in only with a grenade. Then a squad would stand at the door for up to 45 seconds.
- Half of the squad going in and half staying at the door. That was on the page that the project owner tried, and those at the door looked as if they had nothing to do.

Known limits:

- Only rifle squads do this. Engineers and gun teams stand around a bunker and shoot at the slits, as before.
- Only squads with a grenade of their own throw one in, and only at the door or a slit. Grenades in the open have a chapter of their own, the next one.
- Those who fall inside may lie across a box or the bunk.

## Grenades

Issue #25. The project owner tried a page with them, and said yes to it as it was proposed. The rules are in `crates/sim/src/world/grenades.rs`, and all numbers are at the rifle squad in `data/units.json` under `grenades` and at the weapon `grenade`.

**A squad has one grenade, and the next after 45 seconds (owner).** It flies up to 25 metres, goes off 1.5 seconds after it has landed, and hurts everybody within 3 metres. Beside it that is a whole life, and at the edge nothing. A trench protects a little from one that lands in it, as from any blast. It is the same grenade that clears a bunker, so whoever has thrown it at a trench has none at the door.

**On an order they throw it anywhere, and by themselves only at those who cannot get away (owner).** These are pinned squads, people in a bunker, and creatures that come running. Everything else is up to the player. A squad that threw at whoever is near would never have one when it is needed. It also has to be worth it: at least three people are hurt, or all who are left of a unit, and five of those who come running. A few of them are better shot.

**Those who can run from it do.** They notice it 0.3 seconds after it lands, and run to the nearest place outside of the blast. Whoever is in a trench stays in it and runs along it, each to a cell of their own. They come back when it has gone off. Those who are pinned stay, and so does the crew of a gun that is set up, those in a bunker and creatures. So a grenade alone takes no trench, but it empties one for three seconds, and it kills those whom a machine gun has pinned.

**Friends wait outside.** Whoever is on their way through a place where one of their own or a known one lies stops in front of it. Otherwise a squad that throws while it runs would run into its own grenade.

**One at creatures is held back so that it goes off as it lands.** Nobody runs from it, and it is aimed at where they are going to be. With the fuse of the others they would be past it.

**Nobody throws where it would hurt their own side (owner).** That is the blast and one metre more. It is looked at when the order is given, while the order waits, and once more in the moment of the throw. Whoever cannot throw then keeps the grenade.

**It does nothing to vehicles (owner).** The numbers do that: it goes through 4 of armour, and the thinnest of a vehicle is 9.

**Nobody goes nearer for it.** A place that is too far away is refused, as for smoke and for fire at a place. With Shift the range is counted from where the earlier orders end.

**It interrupts nothing.** A squad throws while it runs, while it is pinned, and while it fights. Behind other orders it waits for at most five seconds.

**Through a slit it goes only from close by.** Whoever stands within 3 metres of an opening puts it through, on an order or without one. That is rare, because a squad that is told to attack a bunker storms it. The storm keeps its grenade for the door. What it does inside is as before.

**There is one way to throw something.** `world/throws.rs` knows who has what, who waits for how long, who has a hand free, and what has not left the hand yet. Smoke, a grenade in the open and one through a door all go through it, and tell the page so with one event. On the page it is one tool, one mark on the ground, one thing that flies and one list of sounds. Before there were three, one for each.

**Z throws a grenade, and Z fires at a place.** The two share a key and the last place in the row, and nobody can do both. If anybody selected can fire at places, which are mortars, tanks and engineers, then Z is for that, and the grenade is not offered. Whoever selects a gun together with rifles wants the gun, and rifle squads throw by themselves when it matters most. Tab picks out the rifle squads, and then Z is the grenade. A key of its own was the alternative, but there is none left under the left hand.

**The place is chosen as for smoke.** A ring is as wide as the blast, a line shows who throws, and a dashed ring how far they can. They are amber, and red if nobody can. The sign says why not: "Ready in 39 s", "Too far away", "Our own people are too close". The button fills up while a squad waits.

**Only a grenade beside the player's own people is marked (owner).** There is a red ring as wide as the blast, and one in it that closes in until it goes off. It appears as the grenade leaves the hand. If nobody has seen who threw it, it appears when it lies there. Once one is marked it stays so, even if everybody has run away. Grenades of one's own are not marked, and neither are those at others. The page of the trial had two other looks: a pale ring for all others as well, which is more on the ground than it is worth, and a sign above the people in danger instead of a ring, which does not say where to run.

**The ring lies level across a trench.** On the ground it would run down one wall and up the other. A slope is no trench, and there the ring lies on the ground.

**It comes down over the edge of a trench,** and drops onto the floor. In a straight arc it went through the wall.

**The sounds were there already:** the throw, the grenade that rolls, and the explosion of a small charge.

**The computer does not order any.** Its squads throw by themselves, by the same rules.

The snapshot has version 22. An order to throw one is number 15, which is only there while a unit waits for its turn. Two battles check it all, `grenade-pinned` and `grenade-dodged`. In the second one three grenades land beside each of two squads, one of them in a trench. If nobody ran, 10.3 of the 16 would fall. They run, and it is 0.5, most of them to rifles.

What they are worth, in 240 battles each:

| | Without | With |
| --- | --- | --- |
| One squad clears a trench that a machine gun pins, in 75 seconds (`grenade-pinned`) | 6%, 4.3 of 11 lost | 88%, 3.1 lost |
| The same with as much time as it takes | 100%, 5.3 of 11 lost | 100%, 2.9 lost |
| Two squads 23 m from a trench clear it on an order | 89%, 8.2 of 16 lost | 100%, 4.9 lost |
| Two squads that nobody tells to throw fail to take a trench (`siege-rifles`) | 99% | 99% |
| One squad beats a pack of creatures | 75%, 3.7 of 8 lost | 100%, nobody lost |
| Two packs overrun a squad in a trench (`swarm-trench`) | 100%, 8.3 of 24 creatures fall | 99%, 14.9 fall |
| Three packs kill a squad in a bunker (`swarm-bunker`). Nobody throws out of one | 100% | 100% |

So against people who shoot they decide little by themselves. Against creatures one of them is worth about a pack, once.

**The 6th wave of `hold-the-gap` has seven packs instead of five.** An idle player held the post more often with grenades, and lost only 73% of the battles. The gate begins at 70% and plays 20 of them, so it would have failed now and then by chance alone. In 240 battles each, the first of which is 1001 and then 9001:

| Scenario | Wanted | Before grenades | With them | Two more packs | Fresh seeds, same waves | Fresh seeds, two more packs |
| --- | --- | --- | --- | --- | --- | --- |
| `hold-the-gap`, an idle player loses | 70 to 100% | 84% | 73% | 83% | 79% | 86% |
| `gap-held`, a player who digs in wins | 60 to 100% | 80% | 78% | 80% | 88% | 85% |

One more pack in the 2nd or the 4th wave hardly changed anything for the idle player. But the one who digs in had not finished by then, and won 57% and 50% of 120 battles instead of 85%. One more in the 8th did nothing for either. In the 6th there are trenches to meet them, and whoever has none feels it.

**Wire and mines are now compared in a battle with three packs.** `swarm-gun` is to be a fight that can go either way, and `swarm-wire` and `swarm-mines` show what those two add to it. It was a rifle squad and a machine gun against two packs. With grenades they won 98% of those, so there was nothing left for wire to add. Now engineers stand beside them, and three packs come on a wider front:

| 240 battles | Trench only | With wire | With mines |
| --- | --- | --- | --- |
| Two packs, before there were grenades | 56% | 92% | 100% |
| Two packs, with grenades | 98% | 100% | 100% |
| Three packs, one squad more, with grenades | 66% | 89% | 99% |

The limits are the same as before, 20 to 70% and at least 80%. Two rifle squads and the gun would have been plainer, but they won 100% against three packs, 88% against four and 8% against five. The same two units as before, but with some experience, won between 45% and 69%. That works too, but a reader of the scenario would not see why they have it, and with the least experience wire only came to 82%, right at its limit. The scenario runs 100 battles instead of 40, because with 40 chance alone moves the result by 8 points. The tables under "Wire" and "Mines" are from before there were grenades.

Left out:

- A grenade for everybody. Gun teams and engineers have other things to do, and one more button.
- Squads that go nearer to throw. They would leave their cover for it.
- Throwing one back. It would look good, but nobody could plan with it.

## Falling back, new people and repairs

The project owner tried all of this on a page with the real battles, and chose small signs over the squads from three ways to show it (issues #28 and #27). The rules are in `data/fall_back.json`, `crates/sim/src/world/fall_back.rs`, `refill.rs` and `repair.rs`.

**Y sends units back to their own edge of the map.** People run 30% faster than usual, get up at once even when they are pinned down, and do not shoot. Any other order ends it. Until now a squad under fire could only be told to move, which it did slowly and not at all while it was pinned. These are 240 battles each, with one squad of eight on open ground that is given the order when it is pinned:

| Soldiers lost of 8 | stays | is told to move | falls back |
| --- | --- | --- | --- |
| Machine gun at 50 m | 7.6 | 2.5 | 1.5 |
| Two rifle squads at 30 m | 8.0 | 7.9 | 6.4 |
| Tank at 40 m, after 5 seconds | 8.0 | 1.4 | 0.8 |
| Creatures at 40 m, after 1 second | 0.1 | 1.3 | 7.7 |

Four of the eight have already fallen to the two rifle squads when they are pinned, so there it saves 1.6 of the four who are left.

**Nobody runs away from creatures.** They are faster than people, and whoever turns their back neither shoots nor throws a grenade. The card of the order says so. Making people faster than that would have made every fight harmless.

**Vehicles drive back at their usual speed and go on shooting.** That is their way of getting out of a fight already, with the front to the enemy if it is not far. It would be odd if a tank stopped shooting because it leaves.

**The edge is the one that a side has its back to.** Nobody has to put it into a scenario: the game takes the middle of a side's units and of all others, including those that come later, and the edge that lies the most away from the enemy. The place is 20 m from it, right behind the units, where there is room. In `hold-the-gap`, `take-the-gap` and `sandbox` that is the southern edge for the player and the northern one for the enemy, and a test says so. In `hold-the-gap` it is about 100 m from the post. That matters: in the trial new people came at the post itself, and 98% of the battles were won.

**They go round enemies that their side knows of.** Ground that such an enemy can see and reach counts as three times as far for them, and as five times close to him. Each side only goes by what it knows, so the way tells nobody about enemies that were not seen. If there is no way round they run past. Known mines are avoided in the same way as by everybody, and wire counts as the time that it costs, so they take a gap in their own wire if there is one.

**On the way they throw no grenades by themselves,** as they do not shoot either. They do run from one that lands beside them, and then go on.

**Shift+Y chooses another place,** for everybody who falls back from then on. Those who are already on their way go on to where they were sent. Twice in a row, it is the edge again. New people do not come there, as otherwise that place would be the trench itself. Whoever falls back to a place of the player's and runs straight at an enemy that is known can be pinned like everybody else. Otherwise the order would be the best way to charge.

**Whatever they were doing is dropped.** Whoever digs, builds or lays something leaves it, and the plan stays for others. A squad in a trench climbs out and runs. One in a bunker comes out through the door one by one, and a gun team packs up first, three times as fast under fire, as always. Those who storm a bunker come out again. Smoke and grenades that they were still to throw are not thrown, but the player can have them throw either while they run. The alternative was to refuse the order in some of these cases. But this is the order for when things have gone wrong, and it should always do something.

**New people come only at the edge.** A soldier takes 8 seconds and a drone 15, the people first. The wounded are treated there as well. Nobody comes within 5 seconds of a shot at the squad, or while an enemy is known within 40 m of the place. The time that they have already waited is not lost by that.

**At most 24 come in a battle, for all squads of a side together.** Without a limit the best way to play was to exchange squads all the time, and no loss counted. The place itself says how many are left, and beside the portrait stands why nobody comes. When the map is full, new people wait, and those of a wave that is about to arrive go first.

**They come after a side's first order to fall back, and not before.** So a squad that happens to begin near its edge does not get any for nothing, and all battles in which nobody falls back are the same as before to the last bit.

**What a squad has learned is shared out over its people.** With each new one who has learned nothing it gets less, and it can lose a stripe. Four veterans and four new people know half as much as eight veterans. A drone changes nothing about it. The alternatives were to keep everything, and then it would pay to have a veteran squad shot to pieces, as the last one would teach seven others for nothing. Or to lose everything, and then nobody would send veterans back.

**An arrow in the list of groups marks those who should go back.** A squad should if it has lost half of its people, and a vehicle with half of its health. It is not there while they go or are treated, nor for squads when nobody can come any more. Wounds alone do not count, or the arrow would be there after every fight.

**The row has ten places now.** On a small screen each of them is narrower than before, and the seconds until the next smoke ran into the picture beside them. So they go above the picture wherever a button has no room next to it, and no longer only below a certain width of the page.

**Engineers repair vehicles after a right-click on one.** It is an order of its own, as the one for buildings names a building. One person gives back 4 health a second, so four bring a tank from 30% to full in about 40 seconds, and one alone would need almost three minutes. They stand around it and leave its front free, so that it can drive on, and then they go after it. They work under fire, as they do on buildings, but not while they are pinned. Two squads are twice as fast.

**Vehicles never mend by themselves, not at the edge either.** The project owner wanted engineers to be needed for it. When a vehicle is whole they stop and do not look for another one. Buildings stay where they are and vehicles do not, so engineers who went after them by themselves would end up in the middle of a fight.

**What it is worth.** `gap-held` is played by a script that never sends anybody back. These are 480 battles each, half of them from seed 1 and half from 9001. In the other rows the player sends back squads that have lost half of their people, and brings them out again when they are whole. Between the waves means that no enemy is known within 70 m:

| `gap-held` | won | new people | lost |
| --- | --- | --- | --- |
| nobody falls back | 81% | 0 | 60.0 of 95.7 |
| squads fall back between the waves | 77% | 19.9 | 71.7 of 115.4 |
| squads fall back at once, also in the middle of a fight | 65% | 23.8 | 82.9 of 118.2 |
| engineers repair between the waves | 82% | 0 | 58.6 of 95.5 |
| both between the waves | 78% | 20.0 | 71.1 of 115.4 |

So new people do not decide the battle, which was the worry. They do not help this player either. Chance alone moves the difference between two of these numbers by 3 points, so 77 and 82% are hardly apart, but 20 more people should have shown. They come 100 m behind the trench, and a squad is missing there until it is back. The script also goes by a fixed rule, where a person would choose the moment. What falling back does for certain is in the first table: the squad lives.

Whoever sends squads back in the middle of a fight wins clearly less. It is not because creatures run them down: a player who stands against those, and only leaves people who shoot, won 60% of 240 battles. Most likely half a squad is worth more in the trench than on the way to the edge, but that was not measured. So the arrow in the list means that a squad should go back when there is time for it, and not at any price.

If it should be worth more in a long battle, the numbers to turn are the 8 seconds and the 24 in `data/fall_back.json`.

It does not save an idle player either. In 240 battles of `hold-the-gap` they lose 86% as before, 88% if they only send weak squads back between the waves, and 98% if they always do it at once.

**The computer does not fall back for now.** Its waves are there to be beaten, and one that came back at full strength would only make the battle longer. Its units have an edge already, so it can learn that later.

The snapshot has version 23. Falling back is order number 16, and repairing a vehicle 17. Battles in which nobody does either keep their hashes: 186 of 186 runs of the 62 scenarios are the same as before. When the whole side falls back in `big-battle`, the longest tick takes 7 ms instead of 3.5, and there are 50 ms for one.

Two small battles keep an eye on it. In `fall-back` two squads are caught in the open by two machine guns and a rifle squad. 37 of 40 times both are back at full strength in the end, and if they stay or only move, never. In `repaired` three scout cars attack a tank one after the other. It survives 40 of 40 times if engineers repair it in between, and 7 of 40 if not.

Known limits:

- Nobody is brought by a vehicle or walks on from off the map. New people appear 6 m from the edge and walk to their squad.

## Charging into a trench

An attack on a trench ends in a charge into it (issue #51, decided by the project owner). The rules are in `crates/sim/src/world/assault.rs`, and the numbers are at the rifle squad in `data/units.json` under `assaults`.

**The order that is called attack was the worst one.** Two rifle squads that attacked a squad in a trench, one behind the other, never took it and lost 14.4 of 16. With an order to move into the trench they took it in 87% of battles and lost 9.4. The reason is where they halt: as soon as the first two or three of the eight see somebody they can hit, the squad stops there, and shoots from open ground at people who stand behind a bank.

**The rule in one sentence:** squads that attack a trench charge into it together once there are two and a half of them for each one who could stop them, or one and a half from within 25 metres.

**Who counts.** On their side all squads that attack the same 15 metres of trench, and they go at the same moment. On the other side everybody whom they see within 30 metres of there and who can shoot. Those of them who are under heavy fire count a third. That was half until attacks closed in. A gun that has to be set up counts as twelve, and so does a vehicle. So a machine gun or a mortar helps twice: it kills some, and it keeps the others down. An enemy who is not seen does not count, because the squads cannot know of him.

**Two squads alone do not charge at fresh riflemen.** That is 16 against 8, and `siege-rifles` wants them to fail, as it always did. A trench has to be prepared: by a machine gun, a mortar, a third squad, from the end of the trench, or with smoke. The last is why the limit is lower from close by. Whoever comes out of smoke 20 metres from a trench is under fire whatever they do, and the way in is shorter than the way back.

**These rules were compared.** The first figure is how often the trench is taken, the second how many riflemen the attackers lose. The first three columns are 240 battles each, the others 40 of a first version, all before there were grenades:

| Who attacks a rifle squad in a trench | Nobody charges | 3 for each one, 1.5 up close | 2.5 for each one, 1.5 up close | 2 for each one | Once those inside are pinned | Once they are under heavy fire |
| --- | --- | --- | --- | --- | --- | --- |
| Two squads from the front (`siege-rifles`, has to fail) | fails | fails | fails | **gets through too often** | fails | fails |
| One squad and a machine gun | 4%, 2.7 of 8 | 66%, 3.1 | 78%, 3.4 | 43%, 6.8 | 35%, 6.8 | 43%, 6.8 |
| Two squads out of smoke | 4%, 15.8 of 16 | 85%, 8.2 | 85%, 8.3 | 33%, 12.4 | 8%, 15.7 | 8%, 15.7 |
| Three squads | 6%, 15.8 of 24 | 96%, 4.2 | 100%, 3.0 | 100%, 3.5 | 3%, 16.1 | 3%, 16.1 |

"Once those inside are pinned" is the easiest to say, but it does nothing for three squads or for smoke. It also sent one squad with two machine guns against two squads in a trench, and lost all 8 where the chosen rule loses 3.3. With two for each one `siege-rifles` and `outnumbered-trench` no longer hold.

**They shoot while they run.** With their weapons down three squads lost 10.6 instead of 5.0. They run at their usual speed, and slow down under heavy fire like everybody else.

**It ends when they are pinned down, or when they have become too few.** Too few is fewer than there are of those who could stop them, counted as above. In the last ten metres they go on whatever happens, because from there the trench is nearer than any other cover. Any other order ends it at once. Once inside they fight by the rules for trenches.

**Wire, sandbags and mines are nothing special.** They run through wire at the speed that wire allows, climb over sandbags, and go round mines that they know of.

**It holds for each order that attacks:** on a unit, attack-move and patrols, and for the squads of the computer. Those who guard somebody stay with them, and those who move go on moving. It does not hold for low walls and ruins, where there is nothing to jump into.

**The player sees it coming.** With the mouse on somebody in a trench the sign says "Will charge" or "Too few to charge". While they run, the line on the card says "Charging a trench", and a sign with an arrow into a trench stands above the squad. The snapshot has order 18 for it, which only their own side is told.

**What it changed** when it was built, with grenades. What came later is under "Attacks close in, and trenches are worth more". The missions and `siege-rifles` are 240 battles each, the others 60:

| | Without the charge | With it |
| --- | --- | --- |
| One squad and a machine gun take a trench from a squad | 3%, 2.8 of 10 lost | 83%, 3.0 lost |
| Two squads and a machine gun | 25%, 3.0 of 18 lost | 100%, 1.0 lost |
| The same across mines that nobody has found | 25%, 3.7 lost | 100%, 6.5 lost |
| Two squads out of smoke | 7%, 15.8 of 16 lost | 85%, 8.1 lost |
| Three squads | 10%, 16.1 of 24 lost | 100%, 2.5 lost |
| Two squads from the end of the trench | 100%, 4.6 of 16 lost | 100%, 2.3 lost |
| Two squads from the front fail (`siege-rifles`) | 99% | 99% |
| `take-the-gap-rushed` fails | 100% | 100% |
| `take-the-gap-careful` wins | 88% | 92% |
| `take-the-gap-smoke` wins | 99% | 99% |
| `hold-the-gap`, an idle player loses | 83% | 83% |
| `gap-held`, a player who digs in wins | 80% | 80% |

**Two battles check it,** over 40 seeds each. In `trench-charged` two squads and a machine gun have to take the trench and keep 12 of 16 riflemen in at least 80%. It is 100%, and was 15% without the charge. In `trench-not-charged` one squad and two machine guns face two squads in a trench, and have to stay away from it in at least 80%. That is 90%.

Left out:

- A button for it. The attack is the order, as with a bunker.
- Weapons down while they run, see above.

Known limits:

- A gun that nobody has seen does not count. With one 15 metres behind the trench they charged in 78% of battles and lost 15.2 of 18 instead of 11.9. That was measured before trenches were worth more.
- Two squads who come out of smoke in front of a machine gun in a trench take it in 5% of battles, as before.

## Attacks close in, and trenches are worth more

This is the rest of issue #51, decided by the project owner: squads that attack move in until most of them can shoot. In return a trench may be harder to win back.

**An attack used to stop too early.** It did so when the first of a squad had a target, about 52 metres away, and there 3 of the 8 could shoot. So an attack from far away was the worst order there was. Two fresh squads that moved into a trench instead, or attacked from 40 metres, took it almost always and lost 5 of 16. `siege-rifles` held because the attack stopped early, and not because the trench was strong.

**The rule in one sentence:** a squad that attacks goes on until six of ten of those who can hurt the enemy have a target, but no further than 15 metres from where it met them. It is in `crates/sim/src/world/closing.rs`, and the numbers are in `data/units.json` under `closes_in`. Now 6 or 7 of the 8 can shoot where it stops. That is only two or three metres further on, because most of it is those behind who catch up.

**They stop at once in these cases:**

- They are under heavy fire or pinned down.
- The ground there keeps 40% of the fire off most of them.
- The enemies there are more than those who close in. A gun that has to be set up counts as twelve, and so does a vehicle. So nobody walks into a machine gun because the last man sees nothing.
- They have gone 15 metres and still not enough of them see anybody, for example past a rock. Then those shoot who can.

If the enemy falls back, the squad goes after them as before. Once it has had nobody to shoot at for two seconds, the 15 metres begin again with the next one.

**It holds for each order that attacks:** on a unit, attack-move and patrols, and for the squads of the computer. Rifle squads and engineers do it, and the hands and riggers of the guild. Vehicles, machine guns, mortars and creatures do not: `closes_in` is not in their data, and a test makes sure that nobody has it who drives or sets up a weapon.

**How many are most was compared,** with the trenches as they are now. The first three rows are 40 battles each, the others 120:

| It goes on until so many can shoot | The first, as before | Half | Six of ten | Three quarters | All |
| --- | --- | --- | --- | --- | --- |
| `siege-rifles`, wants 80 to 100% | 100% | 95% | 95% | 92% | 95% |
| `outnumbered-wall`, wants 20 to 60% | **75%** | 37% | 30% | **15%** | **0%** |
| `outnumbered-trench` | 90% | 100% | 97% | 92% | 97% |
| Two squads attack one in the open | 100%, 4.5 of 16 lost | 100%, 1.6 | 100%, 1.8 | 100%, 1.7 | 100%, 1.4 |
| Two squads out of smoke take a trench | 93%, 8.7 lost | 93%, 8.8 | 90%, 8.9 | 88%, 9.3 | 89%, 9.0 |
| Two squads that attack a trench take it | 0% | 2% | 4% | 3% | 5% |

With three quarters or more a low wall protects nobody any longer. Half and six of ten are about the same. Six of ten was taken because with eight people it means five, which is what one calls most of them.

**If they did not mind being fewer, they would lose fights that they should avoid.** One squad and two machine guns against two squads in a trench (`trench-not-charged`) then stayed away in only 25% of battles. Now it is 90%.

**A trench is worth more, by three numbers:**

- Cover keeps off up to 80% instead of 75%, and all of that from a bank of 1.3 metres instead of 1.6.
- Behind cover, rifle fire frightens as much less as it hits less. Before, cover helped the nerves only a little more than half as much. Machine guns and all else frighten as before.
- Rifles hit someone who runs upright towards them half again as often. That is only for those who come closer, not for those who pass by, and not for creatures, who run bent. So an order to move into the trench is no way round the rule any more.

**And by two that help whoever prepares the attack:**

- Defenders under heavy fire count a third instead of half when squads decide whether to charge.
- Whoever aims badly because of heavy fire frightens others as much less. Before, people with their heads down kept a whole squad down.

Without the first of these two, one squad and a machine gun take a trench in only 41% of battles (`siege-one-gun` wants 80). Without the second one, `grenade-pinned` falls to 72% and wants 75.

**`hold-the-gap` is now played with 40 seeds instead of 20,** and the limit stays. With the first 20 it is just at its 70%, with 40 it is 82% and with 120 it is 84%. So the 20 told more about chance than about the battle.

**What it changes,** 240 battles each, in how many the trench is taken and how many of the attackers fall:

| Against one rifle squad in a trench | Before | Now |
| --- | --- | --- |
| Two squads attack, side by side | 0%, 15.2 of 16 lost | 3%, 15.7 lost |
| Two squads attack, one behind the other | 1%, 14.8 lost | 2%, 15.6 lost |
| They move to 40 m and attack from there, side by side | 100%, 4.8 lost | 6%, 15.7 lost |
| The same, one behind the other | 92%, 7.7 lost | 0%, 16.0 lost |
| They move into the trench, side by side | 99%, 4.7 lost | 57%, 13.0 lost |
| The same, one behind the other | 84%, 10.0 lost | 10%, 15.7 lost |
| They are sent past the trench, side by side | 98%, 5.0 lost | 0%, 16.0 lost |
| One squad and a machine gun | 86%, 2.9 of 10 lost | 100%, 3.6 lost |
| Two squads and a machine gun | 100%, 1.0 of 18 lost | 100%, 1.9 lost |
| One squad and a mortar | 100%, 1.0 of 11 lost | 100%, 2.1 lost |
| Three squads | 100%, 2.2 of 24 lost | 100%, 9.1 lost |
| Two squads out of smoke | 100%, 6.0 of 16 lost | 90%, 9.1 lost |
| Two squads who throw the smoke from out of range | 100%, 4.1 lost | 100%, 6.8 lost |
| Two squads from the end of the trench | 100%, 2.3 lost | 100%, 2.0 lost |
| One from the front and one from the end | 72%, 9.6 lost | 98%, 4.8 lost |
| Two squads and a machine gun against two squads in the trench | 2%, 7.2 of 18 lost | 67%, 11.0 lost |
| The same with a machine gun in the trench as well (120 battles) | 0%, 17.9 lost | 0%, 18.0 lost |
| In the open, one squad attacks another | 25%, 7.4 of 8 lost | 27%, 7.3 lost |
| In the open, two squads attack one | 100%, 4.4 of 16 lost | 100%, 1.7 lost |

**One row goes against the rest.** Two squads and a machine gun now take a trench from two squads in 67% of battles, and it was 2%. The gun keeps those inside down, and people with their heads down now count less and frighten less. It is accepted, because it costs 11 of 18, and those inside have no gun of their own. With one they hold the trench every time.

The missions, 120 battles each: `hold-the-gap` beats an idle player in 84% instead of 93, a player who digs in wins `gap-held` in 90% instead of 79, `take-the-gap-careful` wins in 85% instead of 86, and `-smoke` and `-rushed` stay at 100%.

**Matches are about as hard as before.** Against the computer's swarm the stand-in for a person wins 25 of 60 with the Regulars, which is 42%, and 47% before. With the guild it is 25 of 60 as well, and 40% before. In 60 matches six percent more or less is chance.

**Two new battles check it,** over 40 seeds each. In `siege-closer` two squads go up to 40 metres and attack from there, and have to fail in at least 80%. It is 85%, and was 0%. In `siege-one-gun` one squad and a machine gun have to take the trench in at least 80%. It is 100%.

**These were tried and left out:**

- Better aim for those who shoot from behind cover. `take-the-gap-careful` fell to 32% and wants 60, smoke helped in only 25 to 67% of battles, and a machine gun beat the creatures too often.
- Rifles that hit runners three quarters more often instead of half. An order to move into the trench then works in 21% of battles instead of 57%, but three squads lose 11 of 24 instead of 9.
- Only one of the two numbers for cover. With 80% alone a low wall is worth too little (`outnumbered-wall` 12%, wants 20), and with the 1.3 metres alone `siege-rifles` falls to 72%.
- Cover that keeps off 87% instead of calming more. `outnumbered-wall` falls to 10%, and `trench-not-charged` to 75%.

**Three older tests stood on the old numbers for cover,** and got other ground: a tower that is 3 metres higher, a bank of 70 centimetres instead of 90, and sappers who start 4 metres beside where they did. What they check is the same.

Known limits:

- An order to move into the trench, side by side, still takes it in 57% of battles. It costs 13 of 16, so nobody would choose it.
- A machine gun outside helps against two squads in a trench more than it did, see the table.
- Help costs more than before: a squad and a machine gun lose 3.6 of 10 instead of 2.9, and three squads 9.1 of 24 instead of 2.2.
- Whoever closes in does not know of a gun that nobody has seen.
- The squads of the computer do not prepare an attack on purpose. They are worth a little less against a trench than a player who does.

## A match

The main game is a match between two sides that each have a base (see "Many buildings, and what kind of game it is"). The first pairing is the Regulars against the swarm. The rules are a proposal that holds until the project owner decides otherwise, and all of their numbers are in `data/`.

**Two sides, seven points, one resource.** Each side starts with a main building, a few units and some supplies. The main building brings a little every minute, and each point on the map brings more. Whoever has a point to themselves for ten seconds takes it, and keeps it after leaving. Vehicles alone cannot take one, but they keep others from it. Whoever loses the main building has lost. If both fall in the same tick, both have lost.

**Sides are data.** `data/sides.json` says for each what it starts with, what it can build and train, and for how much. `data/skirmish.json` has what is the same for all. No side is named in the code, and `content.rs` watches over that. A swarm with ordinary builders needs no other code, and there is a test for it.

**Prices belong to a side, not to a kind.** Two sides can pay differently for the same thing. A second list of prices beside `units.json` would have been shorter, but the first exception would have broken it.

**The whole price is due at once.** Whatever is cancelled is paid back in full, even if its training has begun. A building that is given up brings back what is not in it yet. To pay bit by bit looks smoother, but then a queue can stop halfway for want of supplies, and nobody can say what something costs right now.

**Everybody can always go on.** The main building brings supplies and can train builders, so a side that has lost all its people comes back if it is given the time. Both sides have a test for this.

**A side has a limit for its heads:** 150 for the Regulars and 230 for the swarm. Soldiers, vehicles and drones count alike. A scenario whose sides could have more than 400 together is refused, because that is what 60 frames a second were measured with. With both sides full, a tick takes 0.4 ms on average here.

**Buildings can be torn down.** Until now, only a bunker with people in it was ever shot at. A match ends with a building, so there is an order for it (`raze`). Whoever has nobody to shoot at also fires at an enemy building in range. Both only exist in a match.

- **Walls are armour.** Blades get through a little, rifles through nests but not through a base. What a weapon cannot get through it does not shoot at.
- **People come first.** Nobody shoots at a wall while there is an enemy in range.
- **Those with blades stand all round it.** Whoever finds no room waits, and tries again every second.

**Builders can be used up, and buildings can grow.** Both are traits in the data (`used_up` and `grows`). The brood carrier walks somewhere, turns into the beginning of a nest, and the nest finishes itself. Only the first of several carriers does it. If it is beaten down before that, it is gone for good. The project owner has not decided yet whether the swarm builds like that at all.

**New people come out where there is room.** That is in front of the building. If another building stands there, they come out beside it, at the nearest place from which there is a way. They used to appear inside its walls and never got out again. Once the computer's Regulars had put a motor pool before the door of their barracks, up to 150 people stood in there, and the match had no end. To keep the place in front of a door free was the other idea, but a wreck can lie there as well, and a player would have to learn a rule for it.

**What only a match uses is not in the hash of other battles.** The state gets a stamp of that data only in a match. All 66 scenarios that were there before were run with the old program and with the new one, on the old data, and every hash was the same.

**An order's place in the list is part of the hash.** The new order first stood in the middle of `Order`, and a guard's hashes changed with it. New orders go to the end.

### Buildings in order

**Some buildings need another one first, and one creature needs two nests.** The project owner decided this for all three sides. The motor pool needs barracks, and the tank works a motor pool. The conversion yard needs a shift house. The hive trains breakers once two nests are grown. Bunkers, watchtowers and tank traps need nothing. This only holds in a match, so the defence, the sandbox and all scenarios without one are as they were.

**It is data.** Each side has `needs` in `data/sides.json`, for example `"tank_works": { "motor_pool": 1 }`. The key is a building or a unit, and behind it stands how many of which building it needs. One form does for both, and no side or building is named in the code. A name that does not exist, something that the side cannot have, a building that it cannot build, a number that nobody can reach and a ring of needs are refused when the data is read. Without that, a slip of the pen would lock something for good, and nobody would notice before a player did.

**What counts is finished, stands now and is one's own.** A site or a nest that still grows opens nothing.

**It is checked when the order is given, like the price.** What has been begun, stands or waits in a queue goes on if the other building falls. Only new ones are refused. The other way would have been to stop a queue as well, but then somebody who lost a nest would lose the breakers that they have paid for.

**It is not part of the hash of a match.** `needs` is left out of the stamp of the sides. A match in which nobody asks for something too early goes as it did before, and it can be shown for each match that this is so. A replay in which somebody did ends with another hash all the same, because nothing was built there.

**The computer goes the way step by step.** Its plans already name everything in this order. If it has lost its barracks, the next thing in the plan may be something that it cannot build now. It then asks what is missing on the way there, builds that first, and waits for as long as it is only not finished yet (`next_towards`). It keeps saving for it meanwhile. It does not think of what it cannot train, or it would save for a breaker for ever. The stand-ins in `sim-cli` ask the same question, and put whatever they have lost in a place where nothing else goes. No order of the computer or of a stand-in was refused for this in any of the matches below, and tests hold on to that.

**The build menu shows it as a chain.** An arrow leads from each building to the one that needs it, grey while that is locked and amber once it is open. A locked building is pale and keeps its price. Red is only for money, so something that is locked is never red, even if it is too expensive as well. The owner chose this from three looks. The other two were words in the place of the price, "needs barracks", and a small sign of the missing building on the picture. The arrow is part of the button that it leads to, so it needs no measuring and fits at every width. For that the two have to stand side by side in the row, and a test compares the row with the data.

**Whoever chooses a locked building is told why,** by click or key, in the same place where missing supplies are told: "Needs barracks first". Its card says it as well. In the panel of the hive, a locked breaker says "Needs 2 nests" in the place of its price, as a full queue does. The words are made from the data. If the barracks fall while a place for a motor pool is being looked for, the sign at the mouse says it too.

**Nothing here tells anybody what an enemy has.** The page only counts the player's own buildings, and the simulation only those of whoever gives the order.

**Open: barracks and then a motor pool, in one go with Shift.** Whoever wants to order a row of buildings that need each other is refused for now, because the first one does not stand yet when the second is ordered. To allow it, an order would have to wait for a building, and the price would be due at a time that nobody sees coming.

**The balance hardly moves, and no number of it was changed.** The plans already came in this order. The same seeds (101 to 196) were played before and after. Where every decision was the same as without the needs, the match ended with the same hash.

| Wins of the first one, 96 matches each | Before | Now | Same hash |
| --- | --- | --- | --- |
| Stand-in with the Regulars against the swarm | 54%, 9.7 min | 54%, 9.7 min | 84 |
| Stand-in with the Regulars against the guild | 65%, 11.5 min | 65%, 11.5 min | 96 |
| Stand-in with the swarm against the Regulars | 55%, 11.0 min | 55%, 11.0 min | 96 |
| Stand-in with the guild against the swarm | 22%, 6.8 min | 22%, 6.8 min | 95 |
| Careless with the Regulars against the swarm | 43%, 5.3 min | 43%, 5.3 min | 82 |
| Careless with the Regulars against the guild | 43%, 8.3 min | 43%, 8.3 min | 96 |
| Careless with the swarm against the Regulars | 6%, 15.6 min | 6%, 15.6 min | 92 |
| Careless with the guild against the swarm | 5%, 5.4 min | 5%, 5.4 min | 96 |
| Whoever read the cards, with the Regulars against the swarm | 89%, 8.2 min | 96%, 8.5 min | 0 |
| Whoever read the cards, with the Regulars against the guild | 84%, 12.6 min | 91%, 11.4 min | 16 |
| Whoever read the cards, with the swarm against the Regulars | 55%, 11.0 min | 55%, 11.0 min | 96 |
| Whoever read the cards, with the guild against the swarm | 49%, 7.5 min | 48%, 7.5 min | 84 |
| Easier: careless with the Regulars against the swarm | 80%, 7.5 min | 78%, 7.5 min | 53 |
| Easier: careless with the Regulars against the guild | 57%, 8.9 min | 57%, 8.9 min | 96 |
| Easier: careless with the swarm against the Regulars | 59%, 25.7 min | 59%, 25.7 min | 95 |
| Easier: careless with the guild against the swarm | 70%, 7.7 min | 70%, 7.8 min | 64 |
| Easier: stand-in with the Regulars against the swarm | 100%, 5.0 min | 100%, 5.0 min | 81 |
| The computer's Regulars against its swarm | 53%, 12.0 min | 53%, 11.9 min | 71 |
| The computer's Regulars against its guild | 80%, 10.3 min | 80%, 10.3 min | 96 |

- **Only whoever read the cards plays the Regulars another way from the start.** That stand-in used to begin the motor pool after 24 seconds, while its barracks were still going up. Now it waits until they stand. That alone makes it win 6 or 7 matches more in 96: with the computer free to build as before, it won just as many. Nobody has looked into why waiting is better for it.
- **The computer's swarm decides otherwise once it has lost nests.** With fewer than two it orders no more breakers. In all five matches that were looked at more closely it was after such a loss.
- **Open: two pairings are outside their limits, and were before this.** The stand-in with the guild wins 22% against the computer's swarm, where 45 to 70% is the aim. Careless Regulars win 78% against the easier swarm, and 45 to 70% is the aim there as well.

### Buildings that open one more unit

**Each side has one more building, and each of these trains one new unit.** The project owner chose what they are and what they are good for. The new building needs one that is there already, it trains nothing but its own unit, and whoever loses it keeps those units and gets no new ones.

| Side | Building, and what it needs | Unit | Good against | Stopped by |
| --- | --- | --- | --- | --- |
| Regulars | Drone hangar, one motor pool | Gun drones, three to a flight | Mortars, packs, engineers | Rifles, machine guns, nests |
| Swarm | Larder, two nests | Slinger, one large creature | Hands, machine guns, drones | Mortars, scout cars, tanks |
| Guild | Crusher, one conversion yard | Walker, one large machine | Packs, squads in trenches | Launchers, tanks, breakers |

**All of it is data and general rules.** No side, building or unit is named in the simulation. What is new there are two kinds of movement, two rules about who can be hit, and that a plan can build other things on a level. It is only part of a match. The defence, the lists of the sandbox and all scenarios without a match are as they were.

**Whoever hovers cannot be reached from the ground** (`hovers` in `data/movement.json`). A drone flies over trenches, wire and mines, and none of these does anything to it. It takes no cover and never stands in a trench, but it sees into one. Buildings and rocks still stop it. Two kinds of weapons do nothing to it:

- *Blades, drills and hammers.* Packs do not run at it, and go on to wherever they were sent. The swarm is not helpless, since slingers, nests and the hive shoot.
- *Shells that come down,* from mortars and charge throwers, and grenades. They burst on the ground, three metres below. At first they did hit, and three squads of mortars beat three flights of drones for the same price, whom they are meant to fear. Nobody lobs anything at a drone any more, so a mortar squad has only its two rifles.

**A hammer strikes a spot and harms everybody around it.** The game used to refuse a weapon for close quarters with a blast. The spot is where the one stands whom it strikes.

- *Its own side is spared,* people and buildings. That goes by the player and not by the side. There are no alliances in the game, and two players who both have the guild are enemies.
- *Nobody ducks from it.* In a trench it hits everybody around the spot, also from the rim, and sandbags do not help. That is what the walker is for.
- *A bunker does protect,* until its walls have fallen. The blow harms the walls first.
- *It does not reach a drone.*

**The slinger stays behind the packs** (`leads_cm` in `data/units.json`, which makes the breaker walk ahead, can now be less than nothing). It throws straight, so cover helps against it, but it is tall enough to throw over sandbags and over its own packs. Without orders it does not run at whoever shoots, as packs do.

**The new building stands instead of another one, and not beside it.** Nobody can pay for more than three buildings that train somebody at the same time. Whatever comes fourth is hardly ever built. So the hangar competes with the tank works, and the crusher with a second conversion yard. That is the choice that a player has.

**The build menu forks where one building opens two.** The tank works and the drone hangar both need a motor pool. The hangar stands behind the tank works, and its arrow goes over them. The look that the owner chose stays as it is.

**For a carrier the nest is chosen at once, as before,** so that B and a click still put one up. The key below the larder chooses that instead, and Tab is not needed. *Not taken:* to ask first, since nearly everything that a carrier turns into is a nest.

**The menu only offers what those who are selected can lay.** Sandbags, wire and mines need somebody who digs. For riggers and carriers the whole group is left out, and with only one group there is no Tab either.

**In small windows five buildings that train somebody need more room.** Below 1500 pixels the words "Tab the next" are left out beside five of them, and up to 1000 pixels the picture of the building as well. The sentence on the card of the breaker is shorter, because the line about gun drones had pushed the card over the word "Paused".

**On "Easier" the computer builds none of them,** so that this level stays what it was. `builds` in a plan can be different on each level now. On the other two levels each side trains its own new unit, and answers those of the others: engineers and scout cars, breakers, drillers, haulers and hands.

**What the cards say about them,** worked out from the data as for all others:

| | Strong against | Weak against | Useless against |
| --- | --- | --- | --- |
| Gun drones | carvers, brood carriers, riggers | hands, charge throwers, haulers, nests, and from the side breakers, slingers and drillers | walkers, roadheaders, hive, headquarters |
| Slinger | soldiers, gun drones, scout cars, riggers, hands, charge throwers, haulers | drillers, walkers, roadheaders, bunkers (up close) | tanks, command post, headquarters |
| Walker | soldiers, carvers, brood carriers, breakers, slingers | gun drones, scout cars, tanks (better from the side), bunkers, command post, hive, nests | |

**In the open, for about the same price, most of that comes true.** 24 fights each, in which both sides attack. The numbers are the percentages of people that are left:

| | Wins against | Loses against |
| --- | --- | --- |
| Gun drones | packs 100 to 0, mortars 99 to 0, charge throwers 100 to 0, machine guns 42 to 13, slingers 38 to 14 | riflemen 0 to 81, engineers 0 to 69, hands 0 to 100 |
| Slinger | machine guns that are set up 90 to 4, scout cars 64 to 3 | mortars 0 to 41, hands 0 to 76, tanks 0 to 100 |
| Walker | 5 packs 63 to 20, three against 16 packs 89 to 3, riflemen in a trench 100 to 0, slingers 100 to 0 | engineers 0 to 97, breakers 0 to 98 |

- For the same price, hands take that trench as well, but only half of them are left.
- A slinger does not clear a trench. The riflemen in it never reach it, but after two minutes 79% of them are still there, and 46% behind sandbags.
- **Open: three things that the owner chose are not so.** Engineers stop drones instead of fearing them. Scout cars do not stop slingers. And slingers lose to hands who walk up to them, though the card calls them strong against hands. It only asks how long somebody needs to shoot them, and not who gets to whom.

**Most pairings go as before, and three of `reader` do not.** 96 matches each on "Normal", with the same seeds (101 to 196) before and after:

| The player, and the computer | Who plays | Before | Now |
| --- | --- | --- | --- |
| The Regulars, against the swarm | `person` | 54%, 9.7 min | 58%, 10.4 min |
| The Regulars, against the swarm | `reader` | 96%, 8.5 min | 83%, 10.0 min |
| The Regulars, against the swarm | `careless` | 43%, 5.3 min | 51%, 5.8 min |
| The Regulars, against the guild | `person` | 65%, 11.5 min | 66%, 11.5 min |
| The Regulars, against the guild | `reader` | 91%, 11.4 min | 78%, 12.0 min |
| The Regulars, against the guild | `careless` | 43%, 8.3 min | 34%, 7.8 min |
| The swarm, against the Regulars | `person` and `reader` | 55%, 11.0 min | 59%, 11.2 min |
| The swarm, against the Regulars | `careless` | 6%, 15.6 min | 5%, 16.0 min |
| The guild, against the swarm | `person` | 22%, 6.8 min | 18%, 6.7 min |
| The guild, against the swarm | `reader` | 48%, 7.5 min | 63%, 6.4 min |
| The guild, against the swarm | `careless` | 5%, 5.4 min | 0%, 5.7 min |

- **With the swarm nobody is worse off.** At first it won 41% instead of 55%. To find out why, the same matches were played without the hangar of the computer (31%), without the larder of the stand-in (60%), and without both (55%, and each match had the same winner as before). So the stand-in only bought badly: it put up a larder as soon as it had three nests, and more packs would have been worth more. Now it waits until it has seen somebody whom packs cannot get at, because they hover or stand in a trench, and trains one slinger for each of them. On 96 seeds on which nothing was chosen (4001 to 4096) it wins 51%, and before it was 51% as well.
- **Whoever reads the cards wins 13 points less with the Regulars, and 15 more with the guild against the swarm.** The aim was no more than 10. With the Regulars it had won nearly always, so that is closer to the middle now. Nothing was done about either.
- **No match is much shorter.** The median is above five minutes everywhere.
- **Nobody wins with the new unit alone.** Whoever trains nothing but drones, slingers or walkers won none of 48 matches, in each of the four pairings.

On those new seeds the others came out like this:

| The player, and the computer | `person` | `reader` |
| --- | --- | --- |
| The Regulars, against the swarm | 63%, 10.8 min | 82%, 10.0 min |
| The Regulars, against the guild | 66%, 10.6 min | 83%, 11.8 min |
| The swarm, against the Regulars | 51%, 11.3 min | the same |
| The guild, against the swarm | 21%, 7.3 min | 61%, 6.4 min |

**On "Harder" `reader` still wins between 30 and 60%.** 96 matches each on seeds 4001 to 4096:

| The computer, and the player | Before | Now |
| --- | --- | --- |
| The swarm, against the Regulars | 35%, 8.3 min | 26%, 8.9 min |
| The same on seeds 3001 to 3096 | 33%, 9.4 min | 40%, 9.6 min |
| The swarm, against the guild | 39%, 7.6 min | 53%, 7.0 min |
| The Regulars, against the swarm | 32%, 11.9 min | 39%, 12.2 min |
| The Regulars, against the guild | 42%, 9.3 min | 41%, 8.7 min |
| The guild, against the Regulars | 44%, 11.5 min | 51%, 11.9 min |

The first line is outside, so that pairing was played on 96 more. Together it is 34% before and 33% now. The guild against the swarm moved most, as on "Normal".

**On "Easier" the computer plays exactly as before.** 48 matches of each of five pairings end with the same winner. For three of them that takes a stand-in that buys what it bought before. A plan against one side replaces the usual level, and because of that the easier swarm grew a larder against the guild at first. A test holds on to it for all pairings now. The player has more to choose from, though, and that shows: careless Regulars win 48 of 48 against the easier swarm instead of 38, and a careless guild 21 instead of 35. The Regulars do not win by their drones. Without them it is 48 as well. They no longer save up for tank works, and have more squads instead. The guild puts up a crusher before its third shift house, and misses the hands.

**What was tried and not taken** (48 matches each, unless it says otherwise):

- *A stand-in that puts up the new building early.* The one with the Regulars then won 21 to 27% against the swarm, and the one with the guild 4 to 21%.
- *A cheaper walker* (120 and 130 instead of 160): 13 to 23% with the guild against the swarm.
- *A swarm that attacks the guild later, with fewer, or has a smaller army:* 15, 6 and 10%.
- *Stronger drones* (120 health and 12 damage): 21% with the Regulars, so it was not that.
- *A dearer and weaker slinger* (85 supplies, 150 health): the stand-in with the swarm won 33% of 96.
- *Mortars as the computer's answer to slingers:* the stand-in with the swarm won 28%. So it only answers with scout cars.

**The stand-in with the guild lost too often against the swarm,** until packs were called from further away (see "How far away packs are called from"). It won 18%, and 40 to 60% was the aim. Before, it was 22%, which is no difference with 96 matches. The matches are over after less than seven minutes. By then it can pay for three buildings, and the crusher would be the third or fourth, so hardly any walkers are trained. Whoever reads the cards wins 63%, so the guild itself can do it. But their crusher comes too late as well. What helps them is probably that the swarm now pays for slingers. So the walker has shown what it can do in the fights above, and hardly in a match.

**Riggers lay no sandbags, wire or mines.** The project owner decided to leave it so (see "The guild has no trenches").

### The model of the gun drone

**It is a ring with a rotor in it: one model from Tripo that was taken apart, with 2,579 triangles and one picture of 1024 by 512.** The project owner chose it from three concept pictures. In the model that came out of it, the ring was oval and hung askew, and the hub was not in its middle. So the ring is made anew, exactly round, with the picture of Tripo's ring around it. The better half of the body and the better gun are there twice, as in a mirror. Its hub, blades and rear struts are plain shapes.

**It is 1.5 metres across.** With 1.35 it was a dot with a hole at the usual height of the camera, and next to a soldier the larger one still looks right.

**Its shadow is that of a flatter drone.** The sun is low, and hardly any light came through the ring. On the ground there was a dark patch, and not a ring. For the shadow everything has 30% of its height (`shadowTall` in `web/src/render/unit-material.ts`).

**The blades are a blur, with two streaks that go round 2.3 times a second.** Real ones are so fast that at 60 pictures a second they flicker, seem to stand still or run backwards. The streaks can be followed with the eye, and the faint disc between them says that it is fast. That is one more draw call for all drones together. Once a drone is shot down, one sees its two real blades, and they come to a stop.

**It leans the way it is pushed.** The lean follows from how fast it flies and how much that changes, on the map and not as seen from the drone. So it leans forward to set off, back to brake, and into every turn, and nothing has to know which of them it is.

**Those of one flight hang 24 centimetres above each other, and none moves like the next.** When many are sent to one place, some stand closer than their rings are wide. In the rules a drone is one metre across, and that stays so. With the steps, no ring cuts into another.

**It looks at whom it shoots at, while it flies anywhere.** In the rules a drone on the move shoots to all sides without a turret. In the picture it turns there and flies sideways. The guns point up and down at the target as well, however much the ring leans, and fire by turns. Shots at a drone end at the drone, and not a metre above the ground like those at everybody else.

**It flies level.** It keeps three metres to the height of the edges around it, so over a trench or a crater it hardly sinks (`web/src/render/aloft.ts`). Over the roof of a bunker it rises a little. Its health bar is above it, and the mouse finds it where it is seen. The ring that says it is selected lies on the ground, as with everybody.

**When it is shot down, it turns over, falls and lies there like all other dead.** Some lie on their backs. The page looks at the ground below once and tries out how the wreck gets as low as it can without a part of it in the earth (`web/src/render/gun-drone/landing.ts`). Off a wall it slides down. Between the two ledges of a trench there is less than a metre, so there it leans, with its lower edge on the floor. *Not taken:* wrecks that stay for as long as those of tanks. Those are cover in the rules, and this one is not.

**Only one of them begins to fall in each frame.** Between the ledges of a trench hardly anything fits, and to try out all of it took 3 to 8 ms for each wreck. Four that were hit at once made a frame of 32 to 43 ms. Now fewer ways are tried, whatever is no better than the best one is given up early, and the others fly on for a frame or two. That is 12 to 14 ms in the same battle, with 120 drones over seven trenches and 168 riflemen, and there is a speed test for it. *Tried without use:* to look up the ledges faster, and to do it once while the page loads.

**The outer half of the ring has the colour of the player,** on top and at the side. In the picture that was a narrow band at the side, and from above nobody would see it.

### The computer in a match

**The computer is one more player.** Once a second, `commander.rs` looks at the battle and gives commands, the same ones that the page sends. It pays the same prices, gets no supplies as a present, and knows enemies and their buildings only from what its people see or have seen. Main buildings and points are on everybody's map. Its commands go into the replay like all others, so a replay needs no computer player.

**How it plays is data.** Each side has a `plan` in `data/sides.json`: what it builds in which order, how many of each unit it wants compared to the others, how many points it goes for at once, when it attacks and in how many groups. The code knows no side. The swarm attacks with eight units, or after 90 seconds with whatever it has, and keeps nobody at home. A large attack splits into up to three groups of at least seven units, a small one stays together. The Regulars wait four minutes or for eight units, go in two groups and keep two units back. `attacker.rs` stays for the battles that are not a match.

**The swarm leaves the middle alone at first.** For 110 seconds it only takes the points on its own side, and its first attack arrives after about three minutes (85 seconds and two minutes before its nests could shoot and the swarm could learn). It used to be in the middle after 40 seconds, and a person needs about 90 to build a barracks and send people out. Both times are numbers in the plan (`settles_s` and `strikes_from_s`).

**It helps itself out of trouble, or a match has no end.** These rules all come from watching it play against itself:

- **Two rounds in each queue, and no more.** The price is due at once, so a long queue is money that lies there.
- **People come before buildings while it has few of them.** After that it saves for the next building first. A building that nobody can finish is given up for its supplies.
- **More go to a point where the last ones fell,** up to five units at once.
- **Groups wait for each other.** Each goes to a point on the way, and they attack the base together once all are there. Nobody waits longer than the plan says. Without that they came one after the other, and five squads who only stood there held a base for half an hour.
- **A group that was beaten off makes the next attack larger,** and gives it more time. Tearing something down makes it bold again. At a fixed size, some matches went back and forth for 40 minutes.
- **Whoever can shoot from where they are stays there** when the base is attacked. They used to run at the enemy and out of their cover.
- **A side that is full attacks with everybody.** Nobody else can come, so waiting makes no attack any larger. Those who held points or stayed at home go as well. They are not called back either, not even for the main building. Against somebody who attacked it without a pause, all of them used to be called home and sent out again every second.
- **An attack is only called off for the main building.** An enemy near a nest used to turn round everybody who passed by. One of them was a scout car inside a wreck, where nobody could get at it, and it held up 200 creatures for 40 minutes. A wreck is no longer left where somebody has no room to step aside.

**`sim-cli play` lets it play against itself** over many seeds. It says who won and when, for how long nothing happened, and whether a side was left without anybody who can take a point. A match that is not over after an hour counts as one without an end, and the command fails. With `--sides nobody,swarm`, one side does nothing, which shows whether an attack is worth anything by itself.

### An easier computer

**Beside "Normal" there is "Easier".** The owner found the game hard, and whoever plays for the first time has nobody else to practise with. A third level, "Harder", came later and has its own section below. The row stands on the start screen below the two sides, and the browser remembers the choice. "Normal" is what it was.

**The easier computer plays the same game, only less well.** It takes longer before its first attack, sends a limited number at once, leaves time between two attacks, goes for fewer points at a time, gives its orders every four seconds, and wants no more than a certain number of people. It pays the same prices and earns the same. What it does not spend stays with it, as with a beginner. Handing it less would have been the simplest way, but then a player would learn to beat somebody who cannot exist. Its units fight as well as ever, so a mistake still costs something.

**Only attacking later and with fewer made it harder.** The stand-in with the swarm won 17% against that instead of 52%, and the careless player 4% instead of 19%. Small attacks lose few people, so the whole army stood at home and nobody got into the base. That is why the size of the army is limited as well (`heads_most`).

**It is data.** The `plan` of a side has `levels`, and each of them names only the numbers that differ. A scenario says with `plays` which one a side uses, so a replay knows it as well. A level that the side does not have is refused when the match starts.

**Whoever is careless should win about every other match, and whoever does nothing should still have a base after five minutes.** Careless is somebody who sends every unit off alone as soon as it is there.

| Who plays | Wins against "Easier", 48 matches each | Median | Wins against "Normal" |
| --- | --- | --- | --- |
| The swarm, careless | 60% | 29.8 min | 15% of 48 |
| The swarm, the stand-in | 92% | 5.1 min | 43% of 240 |
| The Regulars, careless | 58%, and 78% of 96 today | 8.8 min, and 7.5 today | 29% of 24, and 43% of 96 today |
| The Regulars, the stand-in | 100% | 5.3 min | 41% of 240 |
| The swarm, and does nothing (24 matches) | the hive falls after 6:48 at the earliest | 7.9 min | |
| The Regulars, and do nothing (24 matches) | the command post falls after 9:36 at the earliest | 15.9 min | |

- **How large the army may be decides almost everything.** With at most 80 Regulars the careless player won 21%, with 65 about every other match, and with 55 nearly all (24 matches each). The swarm wants at most 60 creatures and sends three packs at a time. With eight at a time the careless player won 17%.
- **Open: careless Regulars win too often against the easier swarm.** The 58% belong to an older version. Before buildings had an order it was 77 of 96 matches (80%, seeds 101 to 196), and with it 75 (78%). The aim is every other match. No number was changed for it yet.
- **A careless swarm wins slowly.** It holds most of the points, and sends its packs one by one into a base that defends itself. Three of the 48 matches were not over after an hour.
- **The easier guild is easier in other ways.** With the numbers of the Regulars the careless player won 47 of 48 matches against it, and with 80 people instead of 55 still 46. It is slow and has little, so it cannot make up for five minutes at home, and small attacks with pauses between them are wasted. So it settles as long as on "Normal", comes a minute later, sends at most eight units and wants at most 90 people. The careless player wins 59% then (96 matches), and the first attack is at their base after five minutes.
- **The careless player used to send the engineers as well,** and so never had any barracks with the Regulars. In `sim-cli` those who build stay at home now.

### A harder computer

**It has nothing that a player has not.** It pays the same prices, earns the same, sees only what its units see and gives the orders that a player gives. A level can only change numbers of the plan and what the plan wants to train, so there is no place in the data where a present could stand. The start screen says so: "Earns no more, but plays better". Words about how it plays would have been nicer, such as "Looks first, and comes in force", but they are not true for every pairing.

**First came the question why "Normal" loses.** Twelve matches of each pairing were traced (before buildings had an order), and most of the computer's dead fell one after the other. Against the Regulars its swarm lost half of them on the way to points where the player already stood in force. The Regulars lost 33 of 100 at the middle against the swarm, and the guild 28. Against the guild the Regulars lost most at home, 38 of 100.

**No new rule was needed for that.** The words were there already. `outnumbers` lets it go for a point only with so many units for each enemy that it knows of there, and somewhere else otherwise. Only the swarm used it, against the guild. `strikes_with` and `strikes_after_s` make it wait until more are together. `settles_s` says how long it keeps to its own side. New is only that a level can want other units (`wants`), in the same way as a plan does.

| Against | What is different on "Harder" |
| --- | --- |
| The swarm, played by the computer's Regulars | It looks before it goes for a point (2 to 1), attacks with 12 instead of 8, and wants 6 squads of riflemen for 1 scout car instead of 5 for 2 |
| The Regulars, by its swarm | It looks (2 to 1), leaves its side after 60 s instead of 110, attacks from 3:00 instead of 2:30 on, with 12 instead of 8, and waits up to five minutes for them |
| The Regulars, by its guild | It looks (1 to 1), leaves its side after 20 s instead of 125, attacks with 9 instead of 6, and waits up to eight minutes for them |
| The guild, by its Regulars | It wants 8 machine guns for 2 squads of riflemen, instead of 3 for 5 |
| The guild, by its swarm | Packs run to help from 55 m instead of 60 (65 when this was measured) |

**These are the numbers that count.** 96 matches each on seeds that nothing was chosen on: 2001 to 2096 for the swarm and the guild, and 3001 to 3096 for the Regulars. `reader`, `person` and `careless` are the stand-ins of `sim-cli`. With the swarm, `reader` and `person` play the same.

| The computer, and the player | Who plays | Wins against "Normal" | Wins against "Harder" |
| --- | --- | --- | --- |
| The swarm, against the Regulars | `reader` | 91%, 8:01 | 48%, 8:20 |
| The swarm, against the Regulars | `person` | 58%, 9:28 | 5%, 5:56 |
| The swarm, against the Regulars | `careless` | 33%, 5:19 | 31%, 5:13 |
| The swarm, against the guild | `reader` | 53%, 6:50 | 35%, 7:56 |
| The swarm, against the guild | `person` | 24%, 6:52 | 14%, 6:57 |
| The swarm, against the guild | `careless` | 8%, 5:27 | 2%, 5:28 |
| The Regulars, against the swarm | `reader` | 52%, 11:34 | 43%, 11:35 |
| The Regulars, against the swarm | `careless` | 8% of 48, 14:51 | 0% of 48, 16:35 |
| The Regulars, against the guild | `reader` | 49%, 8:55 | 35%, 10:34 |
| The Regulars, against the guild | `person` | 27%, 10:13 | 18%, 10:38 |
| The Regulars, against the guild | `careless` | 74%, 11:28 | 42%, 12:55 |
| The guild, against the Regulars | `reader` | 86%, 12:10 | 47%, 11:03 |
| The guild, against the Regulars | `person` | 57%, 10:46 | 10%, 8:01 |
| The guild, against the Regulars | `careless` | 48%, 8:17 | 43%, 7:10 |

And how the matches of `reader` go. The computer must not seem asleep while it waits for more units:

| The computer, and the player | Level | Points it holds after 3 and 5 min | First attack sent | Three of its units at the base | Not over after 25 min |
| --- | --- | --- | --- | --- | --- |
| The swarm, against the Regulars | Normal | 5.0 and 4.7 | 2:31 | 3:02 | 0 |
| The swarm, against the Regulars | Harder | 5.1 and 5.2 | 5:01 | 3:02 | 0 |
| The swarm, against the guild | Normal | 5.4 and 5.9 | 4:01 | 4:12 | 0 |
| The swarm, against the guild | Harder | 5.6 and 6.2 | 4:01 | 4:15 | 0 |
| The Regulars, against the swarm | Normal | 4.0 and 3.3 | 3:03 | 12:43 | 2 |
| The Regulars, against the swarm | Harder | 3.8 and 3.3 | 4:01 | 11:26 | 0 |
| The Regulars, against the guild | Normal | 2.1 and 3.3 | 2:18 | 8:22 | 0 |
| The Regulars, against the guild | Harder | 2.0 and 3.1 | 2:18 | 9:18 | 0 |
| The guild, against the Regulars | Normal | 3.1 and 5.0 | 3:01 | 4:19 | 1 |
| The guild, against the Regulars | Harder | 5.5 and 5.0 | 5:14 | 5:14 | 2 |

- **The aim was that `reader` wins 35 to 60%,** and with the swarm 30 to 45% and at least ten points less often than on "Normal". With the guild `reader` stands at the lower end twice, at 35%. What was missed stands below as open.
- **Chosen and confirmed are two things.** On the seeds on which it was chosen, a first plan of the Regulars brought `reader` from 51% to 38% with the swarm. On new seeds it was 45% and 51%, so "Harder" was not harder at all. Another plan against the guild fell from 39% to 24%. Both were thrown away, their seeds were added to those for choosing, and the next choice was made on 192 matches and confirmed on new seeds again.
- **Whoever does nothing still has a base after three minutes,** in all five pairings. A test in `stand_in.rs` holds on to that.
- **"Easier" and "Normal" are as they were.** 24 matches of each pairing on both levels end with the same hash as before.

What was tried and not taken:

- **How early the guild goes out decides nearly everything.** When it left its side at once, `reader` won 21% of 48, after 20 s 44%, after 40 s 54% and after 60 s 75%.
- **Two minutes at home make the Regulars too strong for the guild.** `reader` won 0 to 2% with four such plans, whatever they trained. Going for one point at a time instead of two did nearly the same (4 to 15% with three plans).
- **Against the Regulars the swarm still runs to help from 70 m.** With 40 m `reader` won as rarely as wanted (39%), but `careless` won 50%, and 27% with 70 m on the same 48 seeds. His squads come to the hive one by one, and too few packs came to help. The numbers of one kind of player hide such a thing.
- **Looking first does not help the Regulars against the guild.** With that and larger attacks `careless` won 85% instead of 73%, and the computer held even fewer points after five minutes.
- **Three units for each enemy are too many.** With that against the guild, `reader` won 75%, a quarter of the matches before 4:30.

**Open: against the swarm the computer's Regulars are nine points harder, and not ten.** `reader` wins 43% there, which is inside the aim, but "Normal" has 52% on the same seeds.

**Open: a careless guild beats the computer's Regulars too often, on "Normal" and on "Harder".** Somebody who sends his hands off one by one wins more often there than `reader` does. On "Normal" it is 74%, and nothing was changed there. After three minutes he holds about five of the seven points. In the match that was traced, single squads of riflemen met single squads of hands at the points in the first minute, and died there. On "Harder" the machine guns bring it down to 42%, and the aim was 35. Every plan that made `careless` weaker made `reader` weaker too, so more machine guns are no way out.

**Open: against the guild that army is mostly machine guns,** 64 of 100 units after five minutes and 58 after ten. On "Normal" they are 45 and 37. The card of the hands warns of them, so a player can see why. Roadheaders do not mind them.

**Open: for careless Regulars "Harder" is hardly harder.** They win 31% against the swarm instead of 33%, and 43% against the guild instead of 48%. The aim was nearly never. Most of what changed is about not running into somebody who stands in force, and a careless player never stands in force. Half of the matches against the swarm are over after about five minutes. `person` and `reader`, who keep their units together, notice the level clearly.

### The balance of a match

**Nothing about the balance is decided with fewer than 48 matches, and the same seeds are played before and after.** 24 matches said twice that a change does nothing, and 48 showed that it did. Even 48 can mislead: with one plan of the guild the stand-in won 23 of 48, and 14 of the next 48. Whoever takes the best of several plans on the same matches flatters it, so the one that is taken is played once more, on 96 seeds that none of them has seen, and those are the numbers that count. Every pairing that a changed number can touch is played: two for the plan of the Regulars, three for that of the guild.

**A plan can have other numbers against one side** (`against` in the plan, beside `levels`). With three sides, a number that helped the swarm against the guild kept upsetting its matches against the Regulars. Now each pairing can be put right by itself. The plan comes first, then what it says about the opponent, then the level, which has the last word. A level can be another one against that side, and is then used instead of the usual one. What a side wants to train (`wants`) can be different in the same way. The name of the opponent stands in the data only, and one that does not exist is refused. In `sim-cli play` each match prints the hash of its end, so nobody has to measure whether the other pairings have moved. With other numbers for the swarm against the guild, 144 matches of the Regulars against the swarm and the guild ended with the same hash as before, on both levels.

This is a first version. The numbers were found by letting the computer play, and the matches of real people will say more.

**A person is not the computer.** The computer's Regulars keep most of their people together at home, and a person need not play like that. So `sim-cli play` has a stand-in for a person (`--sides person,swarm`, in `stand_in.rs`): it puts one unit at each of the four nearest points, trains without a pause, builds from what is left over, and attacks whenever twelve units are together. It never digs, falls back or picks a target. It can play the swarm as well, with one nest at home and one behind each point that it holds. It asks the data whether builders are used up, and not which side it is.

| Who plays the Regulars against the swarm, 240 matches each | They win | Median, and 10% to 90% |
| --- | --- | --- |
| The stand-in, now | 41% | 9.7 min, 6.5 to 15 |
| The stand-in, before nests shot | 45% | 8.4 min, 5.6 to 12.7 |
| The computer | 60% | 10.6 min, 5.3 to 14.9 |
| The stand-in, since nests shoot (120 matches) | 47% | 9.1 min, 5.4 to 13.1 |
| The stand-in, before there were breakers | 43% | 8.3 min, 5.5 to 12.1 |
| The computer, before that | 68% | 12.1 min, 5.3 to 16.6 |
| The stand-in, before packs answered fire | 52% | 9.5 min, 7.6 to 13.1 |
| The computer, before packs answered fire | 89% | 12.1 min, 8.6 to 18.5 |
| The stand-in, attacking with 9 units (60 matches, first version) | 43% | 8.3 min, 5.8 to 10.4 |
| The stand-in, attacking with 14 units (60 matches, first version) | 72% | 10.0 min, 7.7 to 12.8 |
| Nobody (24 matches, first version) | 0% | 3.8 min, 3.6 to 3.9 |

| Who plays the swarm against the computer's Regulars | They win | Median, and 10% to 90% |
| --- | --- | --- |
| The stand-in, now (240 matches) | 43% | 10.4 to 10.9 min, 6 to 15.5 |
| The stand-in, before nests shot and the swarm learned (240 matches) | 55% | 8.8 min, 5.1 to 12.9 |
| The stand-in, before there were breakers (240 matches) | 53% | 8.9 min, 5.1 to 12.9 |
| The stand-in, before packs answered fire (240 matches) | 48% | 8.3 min, 4.7 to 12.7 |
| The same, attacking with 6 packs (60 matches) | 23% | 8.8 min, 4.5 to 10.8 |
| The same, attacking with 9 packs (60 matches) | 28% | 9.8 min, 4.7 to 13.3 |
| The same, attacking with 14 packs (60 matches) | 57% | 8.1 min, 5.3 to 13.5 |
| Nobody (24 matches) | 0% | 3.6 min, 3.5 to 3.7 |

**What the stand-in does matters as much as the prices.** With the Regulars, there are 29 points between attacks of 9 and of 14 units, and with the swarm as many again. So the table says that the match is open, and not how often a certain person will win.

**A second stand-in reads the cards.** The one that is called person trains by a fixed list, whoever it is up against, so it cannot say how well a side does in the hands of somebody who chooses. `--sides reader:guild,swarm` uses only what the page tells a player. For each armed enemy that it has seen, it wants one unit of the kind that their card names first under "Stopped by". It passes over a kind whose own card says "Beware of" that enemy. If all of them are warned, it takes the first, and somebody who does a little if nobody does well. If none of those it has seen is alive any more, it expects more of the same. It reads the card of the enemy's main building as well: for every four enemies it knows of, it wants one unit that does well against that. Without this it stood before a hive with nothing but hands.

**Whoever it can pay now is trained.** Only when there are four others for each unit from the dearer buildings is the next one of those due, and then everybody waits until it is paid. Without the second half such a unit never came with little income. Without the first a shift house stood still for a whole match, because one roadheader after the other was saved for. It trains a second unit that builds once all its queues are full and there is still enough left for the next building. The first stand-in stays as it is, so that the old numbers can be compared.

**Somebody who trains only one kind shows whether the others are needed.** `--sides only=hand_squad:guild,swarm` trains nothing else, and builds only what trains it. If that wins nearly every match, the unit is too good, however even the other numbers are.

**How a match goes.** The first attack of the swarm reaches a base after three minutes in the middle. The Regulars have about 60 people from minute 5 on, with up to four vehicles. The swarm has 95 to 115 in minute 5, and between 30 and 90 after that. None of the matches in these tables went on for ever. The longest took 33 minutes, one of the computer against itself.

**What made the difference:**

- **More from the points** (90 a minute each and 120 for the one in the middle, instead of 40 and 60). Before that, the Regulars had 22 to 38 people all the time and could hardly pay for a tank.
- **The swarm has to be able to spend what it earns.** It sat on up to 2,800 supplies, because its few nests trained too slowly, and then a lower price changed nothing. Its training times were cut to a half and a third.
- **Large attacks are worth more than many small ones.** Against the computer's Regulars, eight units in one group win far more often than in two or three.
- **Training before building.** The computer's Regulars began the tank works in the second minute, with one barracks, and lost three of four matches. Now they build from what is left until they have 60 people.

**The computer's Regulars had to learn to defend themselves.** When a person first had the swarm, the stand-in won 68% of the matches, and half of them were over after five minutes. The Regulars put up a motor pool while they still had only one barracks. Three things in their plan were changed. The second barracks comes before the motor pool and the tank works last, there are two squads of engineers and not one, and three points are taken at once and not two. The first two keep an early attack out. The third spreads them a little, or they would win almost four of five matches. No price changed, and the plan of the swarm did not either, so whoever plays the Regulars has the same opponent as before. Only the computer against itself is no longer even. That is no match that anybody plays, and a plan for each opponent would be needed to have both.

- **Not taken: riflemen from the command post,** so that a side without barracks can still defend itself. The stand-in then won 3 to 15% with the swarm and 98% with the Regulars.
- **Not taken: more people for the Regulars at the start.** The computer gets nothing as a present, and the README says so.

**A carver pack cost 26 from then on, wherever it is trained.** Now it is 30, because the swarm learns (see "The swarm learns together"). It was 23 from the hive and 24 from a nest. Since packs without orders go for whoever shoots at them, an army of the Regulars no longer gets near a nest for nothing. With the old prices the stand-in won 75% with the swarm and 23% with the Regulars, so both had moved the same way, and one price puts both back. These are 60 matches each, always the same ones, and the first row is 240 other ones:

| A pack costs, from the hive and from a nest | The stand-in wins with the swarm | With the Regulars |
| --- | --- | --- |
| 26, 26 (240 matches) | 53%, 8.9 min | 43%, 8.3 min |
| 23, 24 | 75%, 6.0 min | 23%, 7.3 min |
| 25, 26 | 60%, 8.4 min | 47%, 8.5 min |
| 26, 27 | 38%, 9.3 min | 50%, 8.5 min |
| 29, 30 | 20%, 8.3 min | 87%, 8.9 min |
| 23, 24, but they go only 60 metres | 77%, 6.0 min | 68%, 9.6 min |

- **The price matters a lot.** One more for a pack is worth about ten points here. Packs are all that the swarm buys, so it has that many fewer of them.
- **Not taken: 60 metres instead of 80.** Machine guns and rocket launchers reach further than that, so packs would stand still again under their fire. It also helps only one of the two pairings.

What to try next: a main building that lasts longer, since many matches end with the first attack that gets through; and something for the swarm against tanks, because time is on the side of the Regulars (see "The breaker").

### A match on the page

Everything that shows a match is in `web/src/match`, `render/point-marks.ts` and `minimap/points.ts`. What it does is described here, and what it looks like in "The look of a match".

**A chosen building stands where selected units do,** and there are never both. Orders and training have the same place on the screen and the same row of keys, so nobody has to look elsewhere. A list of all buildings at the edge would save the way to them, but it covers more of the battle. Tab goes from one kind of training building to the next instead, and chooses the first one if nothing is selected.

**The right mouse button sets where new units go,** as it sends units. Dragging the ground with it only works while nothing is chosen.

**What cannot be paid yet says when it can be,** "300 in 0:40" and not only in red. Nobody has to do sums with the income. It can still be pointed at for its card, and a click on it makes the sound for a refusal.

**A point is a ring on the ground and a sign over it.** The ring has the size in which people count. The minimap shows the same signs in small, and both bases from the beginning, because the simulation tells everybody where they are.

**The sign for tearing down only comes for those who can do it.** The page gets a list from the simulation of who can hurt which building. Riflemen at the hive first had the sign as well, and then stood still because their order was refused. Now they go there and fight.

**Placeholders for the swarm.** The hive and the nest were blocks made in code like all other buildings, and the brood carrier was the present creature at more than twice its size. All three have models of their own now (see "The hive and the nest" and "The model of the brood carrier").

**Sandbags, wire and mines cost nothing in a match either.** They only have their limits for each side. Prices for them need a price for each metre, and that is left for later.

### A match that is only watched

**The computer can play both sides, and the owner wants to see how they do it.** On the start screen a skirmish has the choice "Play" or "Watch". The two sides and the level are chosen as always, and the level is that of both. `?scenario=match-swarm:regulars,swarm&watch` leads straight into one.

**Only whoever watches has no fog.** Each side still knows only what its own units have seen, or it would not be the opponent that one plays against. So the fog stays in the simulation, and the page is told of none: without `watch_as`, snapshots, events and answers contain everything (`write_eyes`, `write_snapshot`). *Not taken:* lifting the fog as the sandbox does. Both sides would then see each other from the first second.

**A match is watched if the computer plays every side of it.** That is all that the page asks (`isWatched`). No rule of the game knows about it, and a replay of such a match is like any other.

**Nobody can be selected, and the page sends no orders.** There is one place for each of the two (`Selection.closed` and `Player.#order`), so no key or button was forgotten. Alerts, the fall-back point and the news for one side are off as well, since nothing there belongs to whoever watches.

**Everything is told by the names of the sides.** "Ours" and "Theirs" mean nothing to somebody who has no side. The colours stay as they are: the one in the south is pale on the map, and the one in the north red.

**Above the minimap is a row for each side** with its points, supplies and people. One's own supplies stand there otherwise. The speed is always shown in the corner, because there is little else to do.

**Each match is another one.** Without anybody who gives orders, the same seed gives the same match to the last shot. A link would have shown that one every time, so it takes a new seed as the start screen does.

**The computer's guild against the swarm can be watched, although it cannot be chosen as an opponent.** It lost 48 of 48, nine in ten of them within eight minutes. Whoever is curious may see that. Between the others it was less clear, with 48 matches for each place, on Normal: the swarm won 36 in the north and 23 in the south against the Regulars, who won 37 in the south and 32 in the north against the guild.

### The look of a match

The project owner chose it from a mock-up in the browser, which had three versions of each part side by side.

**Supplies stand right above the map.** The points are on the map and what they bring is above it, so one look is enough. The alerts moved up to make room, and nothing moves in battles without supplies. The other versions were a place in the upper left corner, which is far from the map, and a scale in the middle with all prices on it, which took much of the view.

**What is spent falls out of the sum, and what comes back rises into it.** For two seconds the change stands beside the sum. Several orders in a row are told as one sum, because their prices were written over each other. The simulation says for that how much has been paid so far (snapshot version 28). The page only sees whole supplies, and what comes in between two looks would have made some changes one too small. Nothing about the battle itself is new, so all hashes stay the same.

**Whoever wants too much reads there what is missing,** "135 short, in 0:45", on the plate of whatever is in danger. It comes for units, for buildings in the row and for a place that is clicked, with the sound for a refusal. The buttons say when it can be paid as well, but whoever uses the keys does not look at them.

**The army is full once nobody fits in any more.** Then its bar and its number are red. With 229 of 230 people there is no room for two packs, and a bar that is not quite full would have hidden that.

**A sign over a point is a hexagon, and nothing else on the page is one.** It is a crate seen from its corner, because points bring supplies. A pale crate is ours, a red one with a fang is theirs, and an empty hexagon is nobody's. While a point is taken, the rim fills clockwise and the new sign rises in the old one. If both sides have people there, it is half of each, with shots between them. So whoever cannot tell the colours apart still sees the difference. The flags on their poles are gone, as they said the same less clearly.

**The ring says it as well,** for whoever looks at the ground: unbroken if it is ours, with teeth if it is theirs, and dashes if it is nobody's. While somebody takes it, that much of it has their pattern. While two fight over it, six parts change between them.

**The name comes when somebody asks for it.** It is there with the mouse in the ring, and for all points while H is held, as for units. Seven names and incomes all the time covered a good part of the field. What happens there is always written, "Ours in 6 s". The words stand above the sign and not below it, where they covered whoever stood on the point.

**Alerts about points say what to do.** "Losing the East quarry / Send somebody" and "Old pumps are lost / −90 a minute". They stand above the supplies like all the others, and C leads there. The names come from the scenario and may be in the singular or the plural, so the words are put together by a small function that has tests for all seven.

**Nothing is hidden about points.** The mock-up also had a point that was last seen a while ago. The simulation tells everybody who has which one, so there is no such state.

**Whatever has to be drawn is drawn once.** The ring of each point has a buffer of its own, which only changes when the point or the ground does. All of them are there from the beginning, so no shader has to be compiled in the middle of a battle. A sign only moves with the camera, and its size is never asked for.

**The queue of a building is five places in its panel.** So it is always seen how many more fit in. The first one fills up while somebody is trained, and says when they are ready. With the mouse on a place there is a cross and the price that comes back, and a click takes out whoever stands there. It is the whole price, as before. The other versions in the mock-up were a row of portraits and a scale of time.

**All kinds of buildings that train somebody stand in a row above,** with how many wait in all buildings of that kind, and a thin line for whoever is ready first. The main building is the first, and the others have the same order as in the row for putting them up. They used to go by price, which was the same until the drone hangar cost less than the motor pool that it needs. A click or Tab goes there. So nobody has to go round the base to see where nobody is trained. It is the same row as the one for groups of buildings.

**Several buildings have one place each instead of a queue.** It shows whom that one trains and how many wait there, and a click chooses only this one. Six nests fit in one line.

**What is too expensive fills up.** Its sign is bright from below for as much as there are supplies, with "in 0:23" beside the red price. The row of buildings to put up looks the same now. A full queue and a full army are no question of supplies, so the price goes, and "Queue full" or "Army full" stands there.

**The end shows how a match went.** Points over time are two areas on one line of time, ours upwards and theirs downwards, so its shape says who was ahead and when that changed. With two lines, as before, one covered the other whenever both had equally many. Up to two moments are written on it, when it turned round and what it was like before that. With the mouse on it, it says how many points both had then.

**Up to three things are told below it, and only things that have happened:** the unit that has killed the most, how close it was for the main building that still stands, and the point that was held the longest. If there are fewer, a point that has changed hands again and again takes the place. A match in which nothing of it is worth telling has no such row. The mock-up had more of them, such as the metres that were dug and who was the last one standing. The simulation does not count those, and each would need a count of its own.

**The simulation counts kills for each unit, and does nothing with them.** Every wound knows which unit it comes from. Mines, nests and the hive are no units, so what they kill is nobody's. The number is left out of the state, as all that follows from it is a sentence, so all hashes stay the same. The report also has the time of every change of a point, and how little was left of each main building.

**What the fog hid stays hidden, but for one number.** The best unit is only the player's own. Whoever lost reads how much was left of the enemy's main building at the worst moment. It is over then, and to know that it was close is worth more than the secret.

**What the mock-up had and the game does not.** It was there to choose a look, and some of its rules and numbers were made up. Besides what is said above, these were left out:

- Whoever is taken out of the queue during the training brings back only a part of the price there. In the game it is always the whole price.
- Sandbags, wire and mines have prices for each metre. They still cost nothing.
- "First tank" is a moment on the line of time. The report knows when a point was taken, but not when somebody was trained.
- "Creatures killed" and "People lost" only fit one side. It says "Enemies killed" and "Your losses", which fits all of them.

### The swarm for a player

**A side is chosen within "Skirmish", on the start screen.** One line below the name says "You play", with both sides beside it. The words, the names on the field and the camera change with it. Left and Right choose the side, Up and Down the battle. A name for each side in the list was the alternative, and with a third side there would have been three names for one kind of battle.

**Each pairing is a scenario of its own,** `match-swarm` and `match-regulars`, named after the opponent. The page always plays for player 0, and the address can open either one. The player is in the south in both, so that north is up on the screen and on the minimap. A switch in one scenario would have had to turn the sides round while loading, for the page and for `sim-cli`.

**Whoever turns into a building does so once.** Several brood carriers can be selected together, and each new nest goes to one that is not on its way to another. With Shift there has to be one like that, or the order is refused before anything is paid. Before, the nearest one was sent every time, and the first nest stayed a plan that was paid for.

**A brood carrier that is sent to another place gives up the first one,** and its price comes back. It can only turn into one nest, so nobody would ever come to the other. The plan stays if somebody else still goes there. Engineers keep all their plans, as they can build one after the other.

**Falling back is something that a kind of unit can be without** (`falls_back` in `units.json`). The swarm does not hide and gets no new people at the edge of the map, so an order to run there would only take it out of the fight. It would run no faster than it always does.

**The data say which orders there are.** The page asks of every kind of unit whether it has weapons, digs, builds, throws, fires at places and falls back. An order that no unit of the player's side can ever carry out has no button, and the others move together. An order that only the selected units cannot carry out stays there and is crossed out, as before. So a swarm has six buttons instead of ten, and a third side will get its own without new code.

**Whoever has no weapon is not sent to fight.** A brood carrier has no attack-move, patrol or guard, and with an enemy below the mouse the sign says that they have no weapons. It still goes along when it is selected together with others and they attack-move somewhere. The simulation lets unarmed units guard and attack, since trucks do so in older scenarios, so this is decided on the page.

**A nest is placed like a building, but without a row to choose from.** B, or the button with the sign of a nest and its price, goes straight to choosing the place, because it is the only thing that the swarm builds. As soon as a side builds two things, the row comes back by itself. The preview shows the size of the nest, and turns red where it does not fit or cannot be paid. A single click is enough, as it hardly matters which way a nest faces. With Shift the next one can be placed, for as long as there is a carrier left for it.

**What has grown by itself is told.** Engineers report that they are finished, but nobody stands beside a nest. So there is a line for it, with the same quiet sound. A carrier that has turned into a nest is not told as a loss. The page only knows that a unit is gone, so it waits two seconds for a building to begin in the same place.

**The words fit both sides.** The end says which main building has fallen, a nest grows and is not built, and a creature has health and no hull. "People lost" is now "Your losses", as in the other battles. The hive, the nest and the brood carrier have signs of their own.

**Several buildings of one kind can be chosen together,** with a double click, and Tab always chooses all of a kind. Every order to train goes where the queue is over soonest, and with Shift it is five at once. A swarm soon has six nests, and a carver pack takes nine seconds, so nobody could click on one after the other. The same rule holds for two barracks. A panel that trains wherever there is room, with no building chosen, would have needed a second place on the screen, and nobody could say where new units come from.

**It is all of them on the map, and not only those in view as with units.** Nests stand beside points far from each other, and hardly ever are two of them in view. Where new units go is set for all of them with one click, which is how a swarm gathers. Whoever wants only one nest clicks on it, on the field or in the row of chosen ones.

### Packs that go for whoever shoots

**A pack without orders goes for whoever shoots at it, and comes back.** It used to run only at enemies within 26 metres. A rifle reaches 50 and a machine gun 65, so packs beside a nest stood there and were shot one after the other, unless the player saw it in time. Now they also go when a unit or a building of their side within 30 metres of them is shot at. This is a property of a kind of unit (`answers_fire` in `units.json`, rules in `crates/sim/src/world/sally.rs`), and only the carver pack has it. Whoever has a gun answers fire from where they are, so soldiers do not need it.

**They go only for somebody whom their side sees and whom they can hurt from there.** A mortar that nobody sees fires on, and they stand still under its shells. To run where the shells come from would tell the player what the fog hides. Against a scout car blades do all their damage. Against a tank they do nothing in front or at the side, so nobody runs at one, unless it has its back to them. Whoever is within 26 metres is still attacked in any case. If no way leads to the enemy, they stay as well.

**They go no further than 80 metres from their place.** That is a little more than any gun reaches that needs to see its target. An enemy who gets further away is given up, and they go home. The place is remembered until they are back there, so somebody who comes again and again always starts from the same 80 metres. If they had to turn round because their way was too long, they do not listen to anybody before they are home.

**Three packs at most come to help against the same enemy.** Those who are shot at themselves always go. Otherwise one scout car would draw a whole army 80 metres out of its base. If there are more enemies, the next packs go for the next ones.

**An order comes first, at once.** It replaces what they do by themselves, also with Shift, since nobody gave them the order that they have. Then their old place is forgotten. Units that move, guard, patrol, attack or tear something down only do what they did before.

**Stop means that they hold their place.** Until their next order they run only at those who come within 26 metres of it, and go back. No new button is needed for that: Stop already said that they stay where they are, and its card now says this too. Whoever is to stay close to something guards it, which holds them within 20 metres as before.

**It also goes for those who stand on a point.** It stays with their side when they leave, and they come back. The computer knows about it: a pack that takes a point and goes for somebody is not replaced by the next one, and one that is part of an attack is sent on and does not go home. Otherwise it would have turned round halfway to the enemy.

**They give themselves an ordinary attack-move.** So they find their way, fight whoever they meet and show their route like all others, and the page needed nothing new. To make them charge over 80 metres was the other idea. Whoever charges looks at everybody around them in every tick, and runs straight at them.

**What it is worth.** One unit of the Regulars opens fire on packs without orders. These are 20 battles each, 40 seconds long, and before, not one enemy fell in any of them:

| Who shoots, and from where | 1 pack, before and now | 2 packs | 3 packs |
| --- | --- | --- | --- |
| Rifle squad, 45 m: creatures lost | 100%, 100% | 95%, 66% | 66%, 38% |
| Machine gun squad, 45 m | 100%, 42% | 99%, 21% | 77%, 13% |
| Machine gun squad, 60 m | 100%, 64% | 71%, 29% | 48%, 19% |
| Scout car, 45 m | 78%, 23% | 40%, 10% | 27%, 6% |

Now nearly all of these enemies are dead at the end, but not the rifle squad that shoots at a single pack. That one does not get there. It would die in its place as well.

**It costs next to nothing.** Nobody looks for attackers. The shots of a tick are known anyway, and only units that have the property and nothing to do are compared with them. With 400 people, half of them packs under fire, a tick takes 0.27 ms on average instead of 0.26 if nobody may go. When all 17 packs set off, the longest tick is 1.7 ms instead of 0.9. In `big-battle` the longest is 7.5 ms, with and without this.

- All 68 scenarios have the same hashes as before with the old data. With the new data only `match-swarm` and `match-regulars` have others. In all other battles the packs always have an order, so `hold-the-gap` and `gap-held` are what they were.
- Around a long obstacle they may run up to 80 metres and turn back without having got at anybody.

### The breaker

**One big creature goes first against tanks and bunkers, and the packs follow.** Blades do nothing to a tank from the front or the side, so a tank could stand in the middle of a swarm and shoot. The breaker has two hammers. Four blows that hit break a tank from the front or the side, three from behind, and six a bunker. The hive trains it, one at a time, for 75, which is a little less than three packs cost. The project owner chose its look from three that were drawn: two hammers of bone beside a hood.

**It is a unit like all others, made from data.** Armour by side, claws, running at enemies, tearing down and answering fire were there. Three things were missing. Each is a rule or a property for any unit:

- **`leads_cm`: the others let it walk ahead.** Units that are sent together arrive together. Whoever leads counts as so much further back, so the others slow down until it is that far ahead, and it gets a place in the first row. It does not lean away from those who go along either, they keep their distance from it (see "Together against a building"). The table below shows what that costs.
- **A blow that breaks walls hits the walls.** Claws reached the people inside through a bunker that they could have broken. Now whoever can break it does that first, and those inside are in danger once it falls.
- **A heavy blow is not wasted on somebody small.** Those who run at enemies take whoever is closest. So the breaker hammered at riflemen while a tank stood beside them. Now an enemy counts as up to 15 metres further away, by how much of the blow is more than they can take. Blades never do too much, so packs choose as before.

| Two packs and a breaker against a tank, 60 battles each | They win | Creatures lost |
| --- | --- | --- |
| It does not lead | 98% | 82% |
| 6 metres ahead | 98% | 69% |
| 9 metres (now) | 85% | 43% |
| 12 metres | 60% | 51% |

So 9 metres is a trade: the tank wins one battle in seven, and half as many creatures die. With 12 the breaker is alone for too long.

**It is slow against people, and that is on purpose.** It strikes once in 3.2 seconds, and one person at a time. A rifle squad that stands still does lose to it, since rifles do nothing to it from the front. But with the 60 metres that it walks this takes 35 to 45 seconds. Two packs are done in less than 20, and cost 52 at that time.

**Two squads of engineers stop it.** They cost 80, and it lost all 60 battles against them. Its card says so. Rifles do nothing to it in front, a little at the side and a lot from behind. A tank with a rifle squad stops it as well, if no packs come along.

**Its sides may not be much thinner than its front.** A hit through a thinner side does more harm, in proportion (see "Reverse gear and thinner armour behind"). With 22 in front and 9 at the sides, four fifths of the harm that it took from the computer's Regulars came from rifles and machine guns, and only 3% from launchers and tanks (16 matches). Whoever walks ahead is shot at from all sides. It has 24, 14 and 8 now.

**It takes no points,** like vehicles. Before, single breakers were left standing at points.

| A breaker alone, and with packs at 26 each. 60 battles each, 60 metres apart, and the Regulars stand still | A breaker (75) | Two packs (52) | A breaker and two packs (127) | Four packs (104) |
| --- | --- | --- | --- | --- |
| Tank (180) | 87%, loses 13% | 0%, loses 100% | 85%, loses 43% | 38%, loses 84% |
| Tank and rifle squad (230) | 10%, loses 90% | 0%, loses 99% | 83%, loses 84% | 40%, loses 89% |
| Tank and engineers (220) | 0%, loses 100% | 0%, loses 94% | 58%, loses 84% | 37%, loses 88% |
| Scout car (90) | 100%, loses 0% | 100%, loses 11% | 100%, loses 8% | 100%, loses 6% |
| Rifle squad (50) | 100%, loses 0% | 100%, loses 56% | 100%, loses 54% | 100%, loses 26% |
| Machine gun squad (50) | 100%, loses 0% | 100%, loses 29% | 100%, loses 36% | 100%, loses 16% |
| Engineers with a launcher (40) | 88%, loses 12% | 100%, loses 26% | 100%, loses 20% | 100%, loses 12% |
| Two squads of engineers (80) | 0%, loses 100% | 100%, loses 50% | 100%, loses 42% | 100%, loses 23% |
| Bunker with riflemen (110) | 93%, loses 7% | 100%, loses 14% | 100%, loses 17% | 100%, loses 7% |
| The same bunker and a tank (290) | 2%, loses 98% | 2%, loses 92% | 83%, loses 72% | 20%, loses 95% |

A cell says how often the swarm wins, and how much of it is lost. The bunker is lost only with everybody in it.

**A tank is still worth its price.** With riflemen or engineers beside it, it stops a breaker that comes alone, and a breaker with two packs loses most of its creatures against them.

**The plan of a side can answer what it has seen.** In `data/sides.json` it has `answers`: a unit, how many of it, and what they are an answer to. Once the computer has seen such a unit or building, it trains them for the rest of the match. With `after_s` it does so from some time on in any case. The swarm answers tanks and bunkers with breakers, one for eight packs, and after four minutes always, so that a person meets them. The Regulars answer breakers with engineers, and those whom they do not need for building fight.

**More of them make the swarm weaker.** That was the surprise. A breaker costs nearly as much as three packs, and an army of the Regulars is mostly people. These are 60 matches each, always the same ones. Only the last breaker had sides about as strong as now, and it changed nothing:

| When breakers are trained | The stand-in wins with the swarm | With the Regulars |
| --- | --- | --- |
| Never | 52% | 42% |
| One for four packs from the start, for 80 | 5% | 85% |
| One for eight packs, or for the stand-in one for each vehicle seen, for 56 | 35% | 60% |
| One for eight packs, or for the stand-in one for each vehicle that is still about, for 60, with armour 26, 14 and 8 | 32% | not measured |

- So the stand-in trains one only for a vehicle that is still about and that blades do nothing to from the front, and never more than one for four other units. Scout cars are no reason for one: packs tear those up.
- **It does not win more matches with them.** Against Regulars who build tanks early and want four of them, the stand-in won 52% without breakers and 50% with them (60 matches each). The stand-in sends everybody at once and picks no target. So the gain in the table of duels is there for a person who sends a breaker at a tank, but no match has shown it yet.
- Eight plans for the computer's swarm were tried on the same 60 matches. If it also answered scout cars, the stand-in won 73% with the Regulars. With the other seven it was 37 to 45%, which is no more than chance between them. The plan was taken because breakers come early in it. Its groups wait for each other now (`together`), since a breaker is slower than a pack. That alone made no difference that these matches could show.

The plan was then played on 240 other matches, and so was the data from before:

| 240 matches each: wins, median, and 10% to 90% | Before | With breakers |
| --- | --- | --- |
| The stand-in with the swarm | 53%, 8.9 min (5.1 to 12.9) | 55%, 8.8 min (5.1 to 12.9) |
| The stand-in with the Regulars | 43%, 8.3 min (5.5 to 12.1) | 45%, 8.4 min (5.6 to 12.7) |
| The computer's Regulars against its swarm | 68%, 12.1 min (5.3 to 16.6) | 60%, 10.6 min (5.3 to 14.9) |

Nothing went on for ever. For the stand-ins, two points are less than chance alone makes of 240 matches, so the balance is what it was, and not closer to 50 on the whole. The computer's swarm did better against the computer's Regulars, by eight points. That is probably more than chance, but not certain, and which of the two changes in its plan did it was not measured.

**Not taken: more health.** With 900 it beat a tank in all 60 battles without any help, and then nobody needs the packs.

**Large creatures are no vehicles.** The page took everybody with a radius of more than a metre for one. So a brood carrier sounded like a tank and died in a burning wreck. Now it asks whether a unit steers.

The list of units is part of the hash, so with the new data every scenario has another one, although nobody in them is a breaker. With the old data all 68 hashes are the same as before. With the new data the reports of 67 are the same as before in everything but the hashes and the time they took, and only `match-swarm` comes out differently.

### Large creatures take up as much room as their bodies

The breaker and the brood carrier were half as wide for the simulation as they look. So others walked through them. Beside the hive somebody was inside a standing breaker 71% of the time, and inside a carrier 49%.

**The radii are measured on the models:** 190 cm for the breaker instead of 120, and 180 cm for the brood carrier instead of 110. The models are 214 and 202 cm to their widest points, but those are the tips of legs. The distances that they keep in a group grew with them, from 350 to 500 and from 300 to 460 cm.

**They still get everywhere.** On `three_ways` both reach the same 148 of 150 places as before (the other two are inside the main buildings), and on `broken_ridge` all 79. That has to be so, because the ground that is open to creatures does not depend on how wide they are. The narrowest way there has 1.0 m to each side of the middle, so they brush against rock there. A breaker reaches all 22 kinds of buildings, from two sides each, and hits as early as before. It takes somewhat longer for the people in a trench: 35 seconds instead of 27 against riflemen who do not shoot.

**Whoever builds stands clear of the walls with the whole body.** Builders stood 1.1 m from the walls. The wider brood carrier was on its own site there, so it was in its own way and waited for itself for ever. No nest after the first was built, and the swarm won 6 of 48 matches instead of 22. Now the place depends on the width, and somebody 5 m wide can build as well.

| Wins of the stand-in against the computer, 48 matches each | Before | Now |
| --- | --- | --- |
| It plays the swarm | 46% | 52% |
| It plays the Regulars | 58% | 54% |

Both are within chance. Of the same matches it won 10 more and 7 fewer with the swarm, and 13 more and 15 fewer with the Regulars. Attacks on trenches end as before.

On the page the ring below a large creature is wider as well, and so is the place where a click selects it.

### The hive and the nest

**The looks are the owner's.** The hive is a ring of huge ribs around a black pit. The nest is a bed full of pods, some of them open. Of several concept pictures these two were chosen, the hive because its outline is the strongest from above.

**Both are put together in the page from five parts:** a mound and a rib, a bed and two kinds of pods (`web/src/render/brood-model.ts`). Tripo first made each building in one piece from its picture. Those were good to measure from, but a single mesh cannot grow, and nothing can break off it. Every part got its own picture and its own model, and has far more detail for the same number of triangles. The hive has 5,889 and the nest 2,991. All parts share one picture of 2048 x 2048, and the file has 0.9 MB.

**They are as large as the ground they block,** and higher than the simulation thinks: the hive is 12 m high instead of 6, the nest 3.9 instead of 3.2. The ribs are thin and there is nothing above the pit, so the lower numbers are fairer for whoever shoots past. The rules were not changed for the looks.

**How far a nest is can be seen from its pods.** While it grows, a ring of teeth comes first, then the bed, and then one pod after the other, in an order that jumps around. Pods swell and never keep quite still, and the faster they grow, the more they move. A nest that is half done has about half of its pods. The placeholder came out of the ground as a whole, and one could not tell a tenth from a third.

**Damage takes parts away.** Ribs break one after the other along a jagged edge and fall along the ring, and pods burst and go flat. When the health goes up again, they grow back. A shader that paints cracks was the alternative, and cannot be seen from the height of the game camera.

**A destroyed one falls apart and stays there.** All that still stands breaks within a second or two, the mound sinks in, and the ribs come to rest on it. Where each of them lies is worked out once while loading, from the shape of the mound. The dust of a collapse now goes by the size of the building, which holds for all of them.

**Everything that moves is one bone.** All hives are one draw call and all nests another, with the bones in a texture as for creatures. Whether something is broken is only another matrix. So there is one shader for each kind, it is compiled while the battle loads, and nothing new is needed when one falls. Nineteen more nests in front of the camera took one millisecond more for each frame, 6.7 instead of 5.7.

**They lean with the ground, and earth covers the edge.** The floor follows the slope while the walls stay upright. A ring of dug earth in the material of the ground goes from the rim down to below the surface, so that there is no gap on a slope and no floating edge. Cutting the building out of the terrain, as with bunkers, needs a flat floor.

**The colour of the player is on the tips of the ribs and the caps of the open pods.** That is what one sees from above. The rest keeps the colours of the pictures.

**New creatures push up out of the ground beside their building.** The simulation puts them down at its edge, and there they used to appear from nothing. Letting them walk out of the pit would show them in a place where they are not. Only the player's own do this. Nobody can tell whether an enemy is new or has just come into sight. How deep they begin goes by the height of their model. With the same depth for all, a breaker stood there more than half out of the ground at once.

**The preview while placing a nest has the shape of a grown one.** Only its front is drawn, or all twelve pods would shine through each other. The box that was there before said nothing about what one gets.

**Nests are turned, each a little further than the last.** The simulation has them all facing the same way, and twenty of them looked like copies. They are round, so it changes nothing.

### The model of the breaker

**It is one model from Tripo, 3.8 metres high, with 3,964 triangles and one texture of 1024.** The way there has two steps. The large model of the version HD 3.5 comes first, from the one picture that the project owner chose. Then Tripo's own reduction makes about 4,000 triangles of it and bakes the texture again. A model that was made with 5,000 triangles from the start was good, but had a plain back without the spine and the ribs. Our own reduction of the large one left dark smears on the hood.

**Its feet stay where they are on the ground.** It walks as the drone does: each foot has a place in the world, and is lifted once the body has gone too far from it. That part is shared now (`web/src/render/gait.ts`), and whoever walks like that only says where its feet belong and how fast it steps. The breaker has it twice, for its four small legs and for its two hammers, on which it leans. So it has large, heavy steps and small, quick ones below them. The other way, a walk that follows from the distance gone, is right for those who walk straight ahead, but the breaker turns on the spot in front of a tank.

**The harm comes first, and the hammers land a tenth of a second later.** The simulation tells of a blow at the moment of the harm, and nobody knows before when that will be, since the pause is 2.4 to 4 seconds long. So the hammers go up as soon as an enemy is near and wait there, trembling. When the harm is done they come down within 0.1 seconds. Dust, sparks and the sound wait for the same tenth. The other choice was to tell the page of a blow early, but then a blow that is not struck in the end has to be taken back.

- **Both, right, both, left.** Always the same blow looked like a machine. For somebody beside it, it takes the hammer on that side.
- **They land on what is there.** The page knows how high a tank, a wall and a soldier are, and how far away the edge is (`web/src/render/at-hand.ts`). On metal there are sparks, on the ground there is dirt.
- **It leans back from what it hits.** In the simulation it stands close to a tank, partly inside of its hull, because the circle of a tank is smaller than the tank is long. So it is drawn up to 1.1 metres further back while it strikes, and steps there. The rules are not touched by that.
- **It sounds like a hit on a bunker,** and is heard at the target.

**It falls forward onto its hood, or to one side,** in 1.2 seconds, and lies there like the others. Which way it goes depends on its number, so that several do not fall alike.

**It has the colour of bone that the small one has, and the team shows on the ring below it,** as with the other creatures. No part of it is painted, or it would not look like the picture any more.

**The marks and the picture on the card show the hood and both hammers.** They are what tells it apart from everybody else, also from straight above.

### The model of the brood carrier

**It came about the same way,** from the picture that the project owner chose: 4.1 metres high, 3,968 triangles, one texture of 1024. It has a body with a small hood, a soft sac on it that is larger than all the rest, and four legs like pillars.

**The sac is what makes it look slow and soft.** It is one bone that can be pressed flat and gets wider by that, and it hangs on springs. Each foot that comes down shakes it, it swings on when the carrier stops, and it breathes while nothing happens. The simulation knows nothing of that. The other choice was a surface that is calculated point by point, which costs more and shows no more from the height of the game camera.

**It puts one foot after the other, about one and a half steps a second for each.** With 3.3 metres per second it is not that slow in the rules. Long steps make it look slow all the same. The haunches swing to the side, and only then do the pillars bend at the knee.

**It walks to the middle of the nest and sits down there.** For the simulation it is gone as soon as it stands at the edge, more than four metres from the middle, and the nest begins. So the page takes it over from there (`web/src/render/settler.ts`): it goes on to the middle, where the bed of the nest is already spreading, and sits down in it. Then its sac empties and gets flat, just before the first pods come up in the same place. Nobody can select it or shoot at it any more, as there is only the nest. The rules are not touched. The other choice was that the simulation lets it walk all the way, but then every match would go differently.

- The page knows it by the plan of the same side that it stands next to. A carrier of the enemy that goes out of sight beside a nest that is already there only fades, as before.
- If the nest is beaten down meanwhile, it sinks within two seconds.

**When it dies, the sac goes slack.** The legs give way first, then the body comes down between them, and the sac gets flat and wide over it.

### The model of the slinger

**It is one model from Tripo, about 4 metres high with its tail, with 4,024 triangles and one texture of 1024.** It was made like the breaker: the large model from the picture that the project owner chose, then Tripo's own reduction. Its limbs and its tail are thicker than in the picture, because they were thinner than a pixel at the usual height of the camera.

**It stands lower than in the model.** There its legs are almost straight, and a leg like that cannot take a step. So the body hangs a third of a metre lower and the knees stick out. The feet stay where they are on the ground, with the gait of the breaker.

**The tail has ten joints and a few shapes:** held, drawn back, thrown, flung out and limp. What is between them is mixed joint by joint, and the tip comes later than the root. That makes it a whip. The other way was a simulated rope, but then nobody knows where the fork is at the moment of the throw.

**It draws back as soon as an enemy is within its reach.** The simulation tells of a throw at the moment of the harm, as with the hammers of the breaker. The tail whips forward then, and the lance leaves the fork 0.18 seconds later. It is a thing of its own, as long as the one in the fork, and flies at 95 metres per second. So the harm is done up to 0.8 seconds before the lance arrives. The spikes of the nests have always done the same.

**A new lance grows out of the fork.** It begins about a second after the throw and is whole after 2.7, and the pause is 5 seconds. So one can see who has just thrown. If it pulled one up from somewhere, it would need a store of them, and the picture has none.

**It falls onto a side or onto its belly, and the tail comes down after it,** in a hook, so that it does not lie there like a stick. Each piece of the tail ends on the ground that is there. What kills a slinger is often a shell, and in its crater a tail that only lay level was under the edge. Like the other creatures it is not painted, and the team is on the ring below it.

### Nests that shoot

**The nest and the hive shoot spikes of bone (owner).** The owner played the swarm and found it really hard: packs die too fast, and nothing is safe where they are not. So both buildings now shoot by themselves at enemies that their side sees, up to 60 metres away and with a free line of fire. They do it only once they are fully grown, and they need no orders.

**Any building can have a weapon.** In `data/structures.json` it has a `gun`, with a weapon from `data/weapons.json` and the point from which it shoots. Nothing in the code knows a nest by its name (`crates/sim/src/world/armed.rs`). The point is in the data because it belongs to the model: the spikes start above the middle, high enough to come out over the pods and over the edge of the pit. A weapon that has to be set up, throws in a high curve, bursts or strikes from close up is refused when the data are read, since nobody has needed one yet. The sentry gun can use the same rule, but it still has no weapon. It is one of the placeholders, and the owner wants to decide about those.

**Why 60 metres.** Rifles reach 50. With 50 for the spikes as well, everybody could stand far enough away, and nests did not kill one soldier in any of the trials. Machine guns reach 65, mortars and tanks more. Those are the answer to a nest, and its card says what it is strong and weak against. With 70 a mortar was the only one left on foot. A machine gun died after 11 seconds, and three nests side by side stopped four rifle squads in 9 battles of 12 and two machine guns in all of them. Every nest is to have a counter that a player can find, also without vehicles.

| Against one nest without packs, on open ground, 12 battles each | The nest falls | Attackers left |
| --- | --- | --- |
| One rifle squad | never, 80% of it is left | none, after 42 s |
| One squad of engineers | never, 82% left | none, after 21 s |
| Two rifle squads | never, 20% left | none, after 85 s |
| Three rifle squads | after 44 s | 67% |
| Four rifle squads | after 30 s | 84% |
| One machine gun | after 39 s | all |
| One scout car | after 31 s | it has 35% of its health |
| One tank | after 69 s | it is not scratched |

**A machine gun does only a quarter of its harm to walls.** It used to need 11 seconds for a nest, so that was gone before its owner had read the warning. Now it needs 39, which is enough to send packs. With one in front of the nest, the gun was lost in 11 battles of 12. How much of its harm walls take can be said of any weapon, with `walls_percent` in `data/weapons.json`. More armour for the nest would have stopped rifles before it stopped the gun, and with enough health for that a tank would have needed three times as long. Only nests and the hive notice it, as a machine gun gets through no other walls. It now does nothing to a hive, and did next to nothing before.

**Nests are no wall of guns.** Three of them side by side do stop four rifle squads one time in four, but not a tank, and two machine guns take one in 21 seconds. Each costs 80 with the brood carrier that turns into it, and stays where it is.

**The computer's swarm pays for its spikes.** It grows nests beside the points that it takes, so with spikes it held them much more easily, and the stand-in for a person with the Regulars won only 27% of its matches (45% before). The swarm of a person is to stay as it is, so only the plan of the computer changed: four nests instead of five, a first attack after two and a half minutes instead of two, and up to two minutes between attacks instead of 45 seconds.

| The stand-in with the Regulars against the computer's swarm | It wins | Median |
| --- | --- | --- |
| Nests shoot, the plan as before (48 matches) | 27% | 8.1 min |
| The weaker machine gun as well (60) | 25% | 8.0 min |
| First attack later, up to 90 seconds between attacks (120) | 36% | 9.3 min |
| **The same with four nests and up to 120 seconds (120)** | **47%** | **9.1 min** |
| Three nests, up to 75 seconds (48) | 48% | 8.8 min |
| Nests only at its base (48) | 100% | 8.1 min |

*Not taken:* three nests, as the swarm is to come in large numbers. And a stand-in that sends two more squads to a point with a nest: it won 6% of 48 against the plan as before, probably because those squads are missing at home.

**Whoever is hit is pinned down a little and knows where it came from.** A spike frightens like three bullets of a rifle. The building counts as a threat from then on, and if it is out of sight, the red arc shows the direction. The enemy learns no more than that: if they have not seen the nest yet, they see only the last 25 metres of the shot.

**They go for whoever is hit best:** somebody close, in the open, and harmed by them. Spikes do nothing to a tank, so a tank does not draw them away from the soldiers beside it.

**Creatures without orders go for a building that shoots at them,** by the rule for units that shoot at them. Otherwise they would stand below a sentry gun and die.

**The computer sends two more to a point that a known nest reaches.** It used to send single squads to points, one after the other, and each would now have died there.

**One can see it before it is too late.** The range is an outline on the ground when a nest is chosen or being placed, like that of units. The sign beside the mouse says "It shoots up to 60 m" to whoever is about to attack one. The spikes are pale, slower than bullets, and stay in the ground for some seconds, so one still sees where they came from. The sound is the one of a stake that is driven in.

With the data from before, all 68 hashes are the same.

### The swarm learns together

**What one creature lives through makes all of them better (owner).** The owner missed that creatures gain experience, because they die too fast for it. That is so: a pack is in fights for 10 seconds in the middle, and one in 40 gets to the 45 seconds that a squad needs for its first level. So experience belongs to the whole side here. The seconds that each unit spends in fights are added up and stay when it dies. At certain sums all creatures get better at once, also those that hatch later.

**It is data.** A side in `data/sides.json` can have `learns_together`: how much one unit can add, and what each level is called, needs and gives. The rules are in `crates/sim/src/world/together.rs`. The code knows no side by its name.

**Two levels, after 400 and 1300 seconds of all units together.** With the stand-in the first one came after 4:20 in the middle (3:30 to 4:50 in most matches), and 5 matches in 100 were over before it. The second came after 9:15, in every other match. Whoever fights more gets there sooner, and whoever waits at home gets nothing.

**No unit adds more than 30 seconds.** Otherwise two packs in a fight without an end would be worth more than an army. Dying adds nothing. A pack that lives for 30 seconds is worth twice as much as one that dies after 15, so nobody gains by sending them away to die.

**One hit in ten does nothing, and later one in five.** The first idea was less harm by each hit. But a carver has 55 health and a bullet does 30, so with 15% less it needs three hits instead of two, and there is no step in between. A share of the hits can be as small as one likes. A better aim was worth less and is nothing that one sees.

**A pack costs 30 now instead of 26, and that pays for it.** Creatures have to run through fire before they can bite, so a few more who arrive change a lot. That is why even 6% was far too strong at the old price.

| The stand-in with the swarm against the computer's Regulars, always the same 48 matches | It wins | Median |
| --- | --- | --- |
| No levels, a pack costs 26 | 50% | 9.8 min |
| 15% and then 40% less harm by each hit, 26 | 100% | 6.6 min |
| Hits 20% and then 60% more often, 26 | 77% | 9.3 min |
| 6% and then 12% of the hits do nothing, 26 | 88% | 7.5 min |
| 10% and 20%, 26 | 85% | 7.9 min |
| 10% and 20%, 28 | 73% | 10.3 min |
| **10% and 20%, 30** | **52%** | **10.5 min** |
| **The same with riflemen who close in, 240 other matches** | **43%** | **10.4 to 10.9 min** |

If the swarm is still too hard for a person, a price of 29 is the first thing to try. One supply more or less was worth about ten matches in a hundred.

**By the clock a pack lives no longer than before,** 10 seconds in fights in the middle. There are fewer of them (149 creatures after five minutes instead of 176), and they are tougher later on. What the player gets is that nothing is lost any more when a pack dies. Somebody who sends every pack off alone as soon as it is there won 19% of 48 matches with it, and 6% of the same ones without. Now that riflemen close in, it is 15%.

**The computer's swarm learns the same way, and its plan was set again.** With packs at 30 and the plan from "Nests that shoot" it had become too weak. When it goes for the points in the middle counts for more than when it attacks, as the table shows. So the plan has two numbers for that now. It leaves the middle alone for 110 seconds, and attacks no base before 150, so there is time for a barracks. From then on it attacks every 90 seconds at the latest, instead of every 120.

| The stand-in with the Regulars against the computer's swarm, 48 matches each | It wins | Median |
| --- | --- | --- |
| The plan from "Nests that shoot" | 65% | 9.7 min |
| In the middle from 100 s, attacks from 150 s and every 75 s | 35% | 10.4 min |
| **In the middle from 110 s, attacks from 150 s and every 90 s** | **46%** | **10.7 min** |
| In the middle from 120 s, attacks from 150 s and every 75 s, five nests | 65% | 10.8 min |
| In the middle from 150 s, attacks every 75 s, five nests | 98% | 7.0 min |
| **The plan that was taken, with riflemen who close in, 240 other matches** | **41%** | **9.7 min** |
| The guild against it, with riflemen who close in | 60% | 6.1 min |

**The player hears of it once and can look it up at any time.** A line above the minimap and a sound say that the swarm got a level, and what it gives. Beside the supplies stands how far it is to the next one. All creatures have the stripes that the Regulars have, and the card of a unit says in one sentence how the swarm learns.

- **Not taken: packs that wait beside a nest** and leave an enemy alone who is out of reach of its spikes. The hive of somebody who does nothing fell just as early (after 3.7 minutes instead of 3.8), and the stand-in won as often as before. The pack that was shot at went alone, and the others watched.

### The mining guild

The third side. Its people wear work frames and its machines used to dig. It has six kinds of units, of which the three kinds of people still have placeholder bodies, and four buildings (see "The buildings of the mining guild" and "The larder and the crusher"). The project owner has confirmed their looks and jobs, and one rule: **each big machine has one gun, but the digging end is the weapon that counts.**

| | What it does | What stops it |
| --- | --- | --- |
| Hand, six to a squad | One bolt kills a soldier, but it shoots slowly and not far, and does nothing to a main building | Packs, machine guns, mortars and tanks from further away |
| Driller, three | Walks up to a bunker or a building behind its shield and drills it open | Many rifles at once, and whatever comes from the side |
| Rigger, three | Builds and repairs | Everything |
| Charge thrower | Throws a whole blasting charge over a wall, into a trench or a bunker | Mortars, which reach twice as far |
| Hauler | Quick, and fires from the ore bed | Tanks, many packs |
| Roadheader | Drives right up and cuts, and fires its short gun on the way | Engineers with launchers, breakers |

**A machine can have a second weapon now.** A unit had one weapon for each of its members, and a vehicle has one member. `side_weapon` is a gun that fires by itself at whatever it reaches, also while the machine drives to where its first weapon is of use. Which targets it goes for, how close it gets and whom its card calls it good against all come from the first weapon. Any unit with a turret can have one. *Not taken:* a gunner as a second member. He could have been killed on his own, and everything that counts heads would have counted him.

**`fright_percent` says how much heavy fire frightens somebody.** Hands take a fifth of what a rifleman takes, so a machine gun slows them down but does not pin them. They could have been made immune like creatures, but then machine guns would be of no use against the guild at all.

**A bolt kills a soldier, and is wasted on a carver.** It used to do 55, which is just what a carver has, so every hit killed one, and a soldier needed two. The stand-in then won all matches against the swarm and hardly any against the Regulars. Now it does 100, and there are 2.1 seconds between two shots. That is worth more than before against soldiers, and much less against many small creatures.

**A bolt does a tenth of its damage to a building** (`walls_percent`, which the machine gun has as well). Before, somebody who trained nothing but hands won every match against the swarm, in about four minutes. Hands do not stop packs any better than riflemen do for the same price, but twenty squads of them shot down the hive from a distance. Now four squads do nothing to a hive, and nothing to the main building of any other side. *Not taken:* a higher price, a longer training and a longer pause between two bolts. With each of the first two, hands alone still won 16 of 16, and the third made the guild too weak against the Regulars.

**Hands have armour, and it lets a third of a rifle bullet through in front,** and at the sides as well, and all of it from behind. It was 16 in front at first, which is twice the penetration of a rifle, so the most common weapon did nothing at all to them. Slow but hard to stop does not mean that nobody can stop them. With 12, three squads of hands still win against three of riflemen in the open and lose 5%, and 40% if the others are in a trench. Machine guns now do all of their damage. For the same price, four squads of hands that attack four machine guns lose 62% of their people, and all of them if the machine guns come to them. Blades go through all of it, so these numbers only change the matches against the Regulars. *Not taken:* the same armour all around. The guild did better with it, but then riflemen could do nothing at all.

**The computer's Regulars answer hands with machine guns, and go for two points at a time instead of three.** The second mattered more. In matches that were over in four minutes, their first squads had died one by one at three points, and hardly anybody was at home when the guild came. It also made them weaker against the swarm, which was seen only after the release: the stand-in with the swarm won 33 of 48 matches against them, and 16 of the same 48 before. Since large creatures have their full width and whoever tears something down goes as a group, it is 23. *Not taken:* that they attack with eleven units instead of eight. It would have made up for that, but it is no longer needed, and the swarm is hard enough to play. *Not taken either:* that they stay in their own half for the first minute. No match was over before 7.5 minutes then, but the stand-in won none of 16 with the guild.

| The stand-in with the guild, seeds from 101 on | It won before | Median | It wins now | Median |
| --- | --- | --- | --- | --- |
| It reads the cards, against the Regulars | 9 of 16 | 7.1 min, 3.2 to 12.9 | **24 of 48** | **10.6 min, 4.1 to 20.4** |
| It reads the cards, against the swarm | 16 of 16 | 3.2 min, 2.9 to 4.5 | 16 of 16 | 3.7 min, 3.0 to 5.9 |
| It trains only hands, against the swarm | 16 of 16 | 3.6 min, 3.4 to 5.3 | 0 of 48 | nobody had won after 30 min |
| It trains only hands, against the Regulars | 0 of 16 | 8.6 min, 7.3 to 11.2 | 0 of 16 | 9.5 min, 8.1 to 10.7 |

| The plan of the computer's Regulars, the same 48 seeds each | The guild that reads the cards wins | The stand-in with the swarm wins |
| --- | --- | --- |
| Three points at a time, attacks with 8, before those two changes | | 16, 10.7 min |
| Two points at a time, attacks with 8, before them | 20, 10.3 min | 33, 10.3 min |
| **Two points at a time, attacks with 8, now** | **30, 6.7 min, none under 3.9** | **23, 10.9 min** |
| Two points at a time, attacks with 11, now | 22, 10.7 min, none under 4.4 | 20, 12.3 min |

**The swarm still starts with 100 supplies.** Its matches against the guild were far too short at first, and more money was the first idea against that. Something else solved it in the end (see "The computer's swarm against the guild"). After two minutes the guild has spent about 1100 supplies and the swarm 490, as it starts with less and leaves the middle alone for 110 seconds. It has nine packs then, and three when the drillers reach the hive. More money helps against the guild, but too little, and it upsets the matches against the Regulars:

| The swarm starts with | The guild that reads the cards against it | The stand-in with the Regulars against it | The stand-in with the swarm against the Regulars |
| --- | --- | --- | --- |
| 100 | 16 of 16, 3.7 min | 41 of 72 | 45 of 72 |
| 150 | 16 of 16, 4.8 min | 28 of 48 | 32 of 48 |
| 200 | 32 of 32, 4.5 and 5.1 min | 23 of 72 | 49 of 72 |
| 300 | 13 of 16, 5.0 min | 4 of 24 | 19 of 24 |
| 200, and in the middle from 60 s | 16 of 16, 4.8 min | 0 of 24 | |
| 300, and in the middle from 60 s | 14 of 16, 5.6 min | 0 of 24 | |

*Not taken either,* as they made no difference: that packs come home from 120 metres away instead of 70, that they go for two points at a time, that they stay at home for four minutes, and that they go for points in threes.

**The walls are opened by people and machines that go there.** The drill and the cutter are weapons for close quarters like blades, but go through bunkers. So the guild needs no rule of its own for walls: `raze` sends them, and what is in their way is shot at from the side. The charge thrower is a mortar whose shell counts cover for only a third. The drill does half of its damage to buildings. One team opens an empty bunker in 17 seconds, and a command post in 47. With all of its damage it was 8 and 23, and two teams had a command post down in 11.

**The card of the hauler is too modest, and that is left open.** It calls the hauler weak against all soldiers and scout cars, but two of them beat three squads of riflemen for the same price without a loss. Guns that hit more often (70% close by instead of 50%, and 30% far away instead of 20%) would make the card say "Strong", and no other word on any card would change. *Not taken:* whoever reads the cards then brings haulers against the Regulars. While those attacked with eleven units, that won 31 of 96 matches instead of 49 of the same 96. While they attacked with eight, it was 18 instead of 20 of 48, so this can be looked at again. *Not taken either,* as they gave nobody a reason to bring them: a drill that strikes half as often and twice as hard, and more armour at the back of the roadheader.

**The guild has no trenches, bunkers or launchers, and lays nothing on the ground either.** This used to say that its riggers put up sandbags, wire and mines. They never could: whoever lays those has to be able to dig, and riggers cannot. The build menu offered them all the same, and now only does so if somebody who is selected can dig. Digging would be one word in the data, but whoever digs in is like the Regulars again. *Not taken:* sandbags, wire and mines for riggers without trenches. That would need a rule of its own, and the project owner decided to leave riggers as they are.

**Units and buildings say themselves that they belong to matches only** (`only_in_matches`). The sandbox and the cards used to leave out whoever is used up by building, which was right for the brood carrier and for nobody else.

**What counts as quick is measured by one's own side.** A card says that somebody is good against something if they need at most twice as long as the quickest who shoots at it. With hands in the list, everybody else would have looked slow, on the cards of a match without any guild as well. Whoever does not shoot only has to keep up with the slowest of the other sides' quickest. That was the rule for the swarm, which had nobody who shoots. Since the slinger, packs would have been measured by one large creature that throws every five seconds, and would have looked quick at everything. So whoever runs up has to keep up with the quicker one of two: the quickest who shoots on its own side, and the slowest of the other sides' quickest. No entry that was there before has changed.

**The machines are put together from two sources** (`scripts/prepare-machine.sh`). The hulls come from Tripo, made after the pictures that the project owner chose. Whatever is round or straight is an exact shape: the drum with its picks, the tyres, the barrels, the tube, the boom and the tracks. The surfaces of those are cut from pictures of the same Tripo models, so both look alike. With 4,000 triangles, Tripo's own wheels were oval, its drum was a lump with shards, and both would have wobbled as soon as they turned. *Not taken:* more triangles, which made the rest better and the round parts hardly.

**One half of the roadheader is the other half in a mirror.** Its right side was torn in the model, and its left side was clean.

**The parts have names in the file, and the joints are numbers** (`MACHINES` in `web/src/render/vehicle/machines.ts`). Tripo cuts its models into parts, and those tell which part of a machine each triangle belongs to. The older vehicles are taken apart by the place of their loose pieces, which would not have worked for machines with as many parts as these.

**The arm of the roadheader only goes up and down.** The whole machine turns towards what it cuts, as the rules say. At rest the boom is raised, so that its shadow tells what it is. It comes down when somebody is close, to the height of whatever it cuts, and the drum turns from then on. Each blow of the rules is a bite into the target, with the machine leaning in.

**Tracks move link by link.** Each side has four runs, and each run slides by one link and jumps back, which nobody can see because all links look the same. Turning on the spot moves the two sides in opposite directions. The tank of the Regulars has tracks that stand still, as they are hidden behind plates.

**The charge thrower lowers its tube and lifts its legs while it drives.** Both take as long as setting up does in the rules, so whoever sees the tube come up knows how much time is left.

**The colour of the player is on a few plates of each machine**, on the pixels between given edges and not on whole triangles, which are large on these hulls. Barrels stay dark, because they show where a machine aims.

**One sees the inside of a machine and not through it.** Its surfaces are drawn from both sides. Where two parts of the hull meet there are small gaps, and the ground behind them would shine through as bright spots.

**The people of the guild have bodies of their own.** Tripo made them after the pictures that the project owner chose, with spread arms and nothing in their hands. They have the joints of the soldiers with numbers of their own, so they walk, aim, dig, lie and fall as those do. The guns were made alone. They hang in front of the body in the file, like the weapons of the soldiers. The drill, its shield, the crane and the spade are exact shapes, for the same reasons as the wheels.

**A detailed model is made simpler without its picture** (`web/tools/repaint.ts`). Tripo cuts its texture into thousands of islands. With 1,500 triangles instead of a million the colours of one island run into the next, and the body looks smeared. So only the shape is made simpler, and then it is laid out flat anew. Each pixel of the new picture gets the colour of the nearest place on the detailed model. The hands count as larger than they are meanwhile, or nothing would be left of their fingers. *Not taken:* the reduction that Tripo offers. The hand comes from there and looks as good, but each try costs credits.

**The boxes over the shoulders of a hand belong to the chest, and the struts from them to the arms are held at their ends only.** They are exact shapes and stay straight, however the arms bend. Those that came with the model had points in between and bent like rubber.

**They are brown and ochre, and only a few parts have the colour of the player:** the boxes of a hand, the pack of a driller and the upper edge of his shield, the bottle and the shoulder plates of a rigger. The player sees them from above and behind most of the time. The hand was nearly black there, so his pack has a broad ochre plate. The vest of the rigger was orange like in the picture that was chosen, but that is too close to the red of the other side, so it is ochre as well. Both are only painted over in the pictures of the models (`web/tools/coat.ts`), and what was there shows through as light and dark.

**Hands stand wider than others** (`astride` in `web/src/render/soldier/rig.ts`), as their feet are plates of 40 centimetres. In the stance of the soldiers one plate stood on the other.

**The driller holds the drill in front of the belly and leans on it.** The shield is on the drill, so it is always between him and what he goes for. It may stand on the ground when he crouches or lies, but it does not go into it: the whole drill is lifted by so much (`keel` in `rig.ts`). Only the head turns.

**The crane of the rigger reaches no further ahead than the mask on his face.** With a longer one he would look better on his feet, but it would be in the ground as soon as he lies.

**One field, and the sides are chosen when the match starts.** A name such as `match-swarm:guild,regulars` is the scenario file with other sides in it. The simulation gets the finished text, as from any file, so a replay needs nothing else. *Not taken:* a file for each pairing. There are six by now, and all but two lines would be the same.

**Nobody fights their own side.** Two swarms may have 460 heads together, and the page is made for 400. Two guilds would be possible, but then only the colour would tell the two apart, and the start screen would have to say why the swarm cannot do it. Whoever chooses the side of the other gives them their own.

### The model of the walker

**It is one model from Tripo that was taken apart, with 4,661 triangles and one picture of 1024 by 1536.** The model came in one piece. Bent like a skin, its steel would look like rubber. So the tool for the machines can now cut a part off along planes, and use it several times (`web/tools/cuts.ts`). The best leg is there four times, twice of them as in a mirror, and each has four times the pixels. The other machines come out of the tool as before. Two of them were made again to see that, and not one byte was different.

**Every foot has a place on the ground, and steps high.** It is lifted by up to a metre. When it is slow, one foot goes after the other. When it is in a hurry, it is always two across from each other. Every foot that comes down raises dust and shakes the machine a little.

**No foot comes down in a trench or on sandbags.** It looks for firm ground beside them, and stays there until its next step. The hull stays level above that. Tanks tilt over a trench, but whoever has legs has them for that.

**The gun on the roof turns by itself.** So it can shoot at somebody at the side while the hammer waits for whoever is in front. The cab with the arm turns after it, and at once when there is a blow to strike.

**The hammer goes up when an enemy is near, and lands a tenth of a second after the harm,** for the same reasons as those of the breaker. It lands between 2.7 and 4.7 metres in front of the middle. The arm reaches no further, and closer in are its own feet.

**The blow shakes the ground.** A ring of dust runs out as far as the harm reaches, and dirt jumps up inside of it. The view moves up and down by up to 9 centimetres for less than half a second (`web/src/render/tremors.ts`). Half of that is left 18 metres away, and many blows at once come to 16 centimetres at most. More looked good once, but there may be ten of them on the field, and whoever gives orders needs a view that stands still. This is for every weapon that strikes and has a blast. The breaker has none, and no such weapon has the explosion of a shell.

**It is painted in the colour of the player on the roof of the cab and on its four thighs.** From above, those are what one sees.

**It becomes a wreck.** The legs give way, the hull comes down between them, and the hammer falls in front of it. It is burnt, it smokes, and it stays as long as the wrecks of the tanks.

**One hears its feet, and the engine of the scout car.** That of the tanks belongs to something on tracks. All of its sounds are from those that were there.

### The computer plays the mining guild

**Its plan is data like the others.** It takes the points on its own side, goes for more after 125 seconds, and its first attack can be at the base of the Regulars after four minutes. Half of its people are hands. It trains more drillers once it has seen a tank, a breaker or a bunker.

**Its riggers repair** (`repairs` in the plan). Whoever can build and has nothing to do goes to the nearest building that is damaged, as long as no enemy is at any of them. The other two sides do not do it, so they play as before.

**Whoever wins against a stand-in for a person is not yet an opponent.** The first plan looked right: the stand-in won 49 of 96 matches with the Regulars and 63 of 96 with the swarm. But the careless player, who sends every unit off alone as soon as it is there, won 48 of 48 with the Regulars and 39 of 48 with the swarm. The stand-in only goes for its four nearest points. The careless one takes six or seven, while the guild still settled at home. From now on each plan is measured against both, and the careless player has to win less often than the stand-in.

**Once its enemies hold five points, it settles no longer, and five units go for a point together** (`hurries_at` and `hurries_with`). Everybody can see on the map who holds a point, so it knows nothing that a player would not know. The stand-in never holds more than four, and its matches stay as they were.

These were played before large creatures had their full width and before groups waited for each other, and it settled for 110 seconds:

| Who wins against the computer's guild, the same 48 seeds | Stand-in, Regulars | Careless, Regulars | Stand-in, swarm | Careless, swarm |
| --- | --- | --- | --- | --- |
| It settles, whatever happens | 29 | 48 | 29 | 39 |
| From five points on, three go together | 29 | 7 | 29 | 46 |
| **From five points on, five go together** | **29** | **22** | | 37 |
| The same, and only those within 50 m come home to help | 27 | 33 | 34 | 48 |
| The same as in bold, and from the beginning nobody goes for a point alone | 19 | 22 | 43 | 30 |

**How long it settles decides how strong it is.** With groups that wait for each other, the plan in bold was too hard for the stand-in, and no harder for the careless player. If it settles for longer, the stand-in wins much more often. The careless one does not. A third of them hold five points after two minutes and three quarters after three, and then the guild comes for them anyway. The stand-in never held five in any of 96 matches.

This was before the machines came with their people, see below:

| Who wins against the computer's guild with the Regulars, 96 matches each | Stand-in | Careless |
| --- | --- | --- |
| It settles for 110 s | 39% | 40% |
| The same, with six hands to a driller instead of 5.5 | 34% | 48% |
| It settles for 150 s | 83% | 27% |
| It settles for 125 s | 62% | 34% |
| **It settles for 125 s, on seeds that none of these had seen** | **60%, 11.3 min** | **36%, 8.1 min** |
| Easier, chosen on the same seeds as the first four | | 53% |
| **Easier, on the new seeds** | 92%, 8.6 min | **59%, 8.6 min** |

**Machines arrive with their people.** Drillers and roadheaders came to the base of the Regulars before their hands, and were shot at alone. A machine counts as alone here if it is within 60 metres of the command post and no hands are within 30 metres of it, or only some that are more than 12 metres further back. Two causes could be cured without telling anybody to stand still:

- **The hands were kept behind** by how a group measures its way. See "Together against a building".
- **Some groups had no hands.** The guild attacks in two groups, and an attack is often four or five units. With `column_people` in the plan each group has at least that many units who can take a point and do not walk ahead of others. If there are too few of them, all go in one group. Only the guild has it, with 1.

| Machines that were alone for 5 seconds or more, in 48 matches of the stand-in with the Regulars | Before | Now |
| --- | --- | --- |
| All | 70 of 172 | 44 of 152 |
| Their hands were kept behind | 25 | 6 |
| Their group had no hands | 7 | 2 |
| They were sent to a point, or to help | 21 | 18 |
| Their hands stopped to shoot | 8 | 12 |
| Their hands died on the way | 5 | 2 |
| Anything else | 4 | 4 |

At the first attack, 21 of 42 machines were alone for that long before, and 12 of 33 are now.

- *Not taken:* **adding 15 metres to the way of those who stop short.** It looked better in this count, with 7 of 42 at the first attack. But it counts too much on many ways, so whoever leads is held back too far. In six starts on the real map a driller team was up to 10 metres behind the nearest hands with it, 60 metres from the walls. As it is now, it was up to 6 metres behind them in four of eight starts, and 7 to 11 ahead in the others.
- *Not taken:* **larger groups** (`column_units` of 4 or 6) for the guild. Then the usual attack goes one way instead of two. In the two plans that were played with both, the careless player won more often than the stand-in.
- *Open:* a machine that is sent to a point close to the base goes there by itself. One of these points is 59 metres from the command post.
- *Open:* hands stop as soon as they have somebody to shoot at, and the machine goes on.

**It still settles for 125 seconds.** With 118 the two players came too close together: 61% for the stand-in and 52% for the careless one, against 65% and 46% with 125. These four were played while the rule for the way still held for tanks as well. The final rules were played on seeds that nothing was chosen on:

| Who wins against the computer's guild with the Regulars, 96 matches each | Stand-in | Careless |
| --- | --- | --- |
| Normal | 64%, 11.2 min | 45%, 8.0 min |
| Easier | 92%, 8.2 min | 53%, 8.4 min |

Nothing changed for whoever has nobody that leads. Of the matches between the Regulars and the swarm all have the same hash as before. The other two pairings only changed because the player's own drillers go with their hands now. The word in the plan changes neither of them.

| 96 matches each on Normal, the same seeds | Before | Now | Same hash |
| --- | --- | --- | --- |
| Stand-in with the swarm against the Regulars | 55% | 55% | 96 |
| Careless with the swarm against the Regulars | 6% | 6% | 96 |
| Stand-in with the Regulars against the swarm | 54% | 54% | 96 |
| Whoever read the cards, with the Regulars against the swarm | 89% | 89% | 96 |
| Whoever read the cards, with the guild against the swarm | 49% | 49% | 1 |
| Stand-in with the guild against the swarm | 22% | 22% | 11 |

**The computer's guild is not offered to the swarm.** No plan held against both players there. For the same price packs beat each unit of the guild and each mix that was tried. Two squads of hands beat two packs without a loss, but one squad alone dies. So the guild loses its first squad at a point after about a minute, and has two thirds of the money of the swarm after two. If nobody goes alone, it is too slow, and the stand-in wins nearly always. What is missing is somebody who stops many small creatures. The guild may get that with its other machines. *Not taken:* offering it all the same, as an opponent that somebody careless beats three times in four teaches nobody anything.

Three more plans were tried once the numbers could hold against the swarm only, 48 matches each:

| Who wins against the computer's guild with the swarm | Stand-in | Careless |
| --- | --- | --- |
| The plan as against the Regulars | 22 | 38 |
| It looks who is at a point before it goes there | 26 | 38 |
| The same, and goes for four points at once from the beginning | 0 | 48 |
| The same, for two at once, and in pairs as soon as the swarm has a point | 2 | 45 |

If it goes out early, it has five points before the stand-in comes, and wins. The careless player meets its squads alone, with two packs. In the match that was looked at, nobody of the guild was left after three minutes.

### The computer's swarm against the guild

**It looks who is at a point before it goes there** (`outnumbers` in the plan). Whoever read the cards and played the guild won 48 of 48 matches against the computer's swarm, in 4.2 minutes. It was not only a lack of money. The swarm spent 1,420 supplies in the middle of these matches, and killed 50 people with that. In a match that was written down every ten seconds, the guild had ten squads at the crossing after three minutes, and the swarm kept sending one or two packs into them. Now it wants two units for each enemy unit that it knows of at a point, or goes somewhere else. It knows what a player knows: whom its people see, and for 30 seconds where they saw somebody. Only the swarm does this, and only against the guild, as the owner finds the swarm hard enough and its matches against the Regulars are even.

**It goes for points from the beginning,** and attacks after four minutes, with 14 packs. Alone, neither helped. It had the money then, and wasted the packs.

**How far away packs are called from decides how strong it is.** Whoever is called from far away runs into the squads one after the other. With 150 metres the guild won 47 of 48.

| Packs come to help from | Whoever reads the cards wins with the guild | Median |
| --- | --- | --- |
| 45 m | 31% of 48 | 7.6 min |
| 50 m | 33% of 96 | 7.8 min |
| 55 m | 33% of 96 | 7.4 min |
| 60 m | 42% of 192 | 7.4 min |
| **65 m** | **48% of 192** | **7.3 min** |
| 70 m | 64% of 192 | 6.6 min, and one in 14 is over before 4:30 |

With 60 metres it was 52% on the first 96 seeds, and 31% on the next 96. So it was measured on 192 from then on. *When slingers came it was 60 metres,* as whoever reads the cards won too often with 65 (see "Buildings that open one more unit").

**Now it is 72 metres on "Normal", so that the stand-in wins about every second match with the guild.** Before, it won 23%, and lost its squads one by one in the first three minutes. The swarm had nearly all points then, and twice the supplies. Called from further away, packs arrive one after the other again, and the guild keeps two or three points. "Easier" and "Harder" stay as they are. The same 192 matches, with tunnels:

| Who plays the guild | 60 m | 70 m | **72 m** |
|---|---|---|---|
| The stand-in | 21% | 37% | **51%** |
| Whoever reads the cards | 68% | 79% | **84%** |
| Whoever sends hands off one by one | 1 of 48, without tunnels | 4 of 96 | **5 of 96** |

- **Whoever reads the cards wins more often as well,** and 38 of 192 matches were over before 4:30, where it was 18. "Harder" is there for them, with 60%.
- *Not taken:* **three of its own for each enemy at a point** instead of two (`outnumbers`). The stand-in won 44% and whoever reads the cards 88% of 48. Together with 68 metres it was 52 and 92%.
- *Not taken:* **a later first attack,** with 20 packs instead of 14. The stand-in won 17%. The match is decided at the points before that.
- *Not taken:* **waiting two minutes before it goes for points.** It helped the others and not the stand-in: 27% for that, 94% for whoever reads the cards and 56% for whoever sends hands off one by one, of 48 each and without tunnels.

| Who plays the guild against the computer's swarm | Wins before, 48 matches | Wins now, 96 seeds that no plan had seen |
| --- | --- | --- |
| Whoever reads the cards | 100%, 4.2 min | 59%, 6.8 min |
| The stand-in | 31%, 7.0 min | 29%, 6.9 min |
| The careless player | 81%, 4.7 min | none, 5.4 min |
| On "Easier", the careless player | | 67%, 7.3 min |
| On "Easier", whoever does nothing (24 matches) | | the headquarters falls after 6:30 at the earliest |

Five of those 96 matches were over before 4:30, the shortest after 3.7 minutes. Whoever brings ten squads after three minutes can still win early.

**On "Easier" only the size of the army is different,** 66 creatures at most. Against the guild the usual easier swarm lost 96 of 96 matches, half of them before 4:30, because it stays at home for four minutes. With 72 creatures the careless player won 39%, on seeds that had not been used for the choice.

*Not taken:* that more packs stay at home, that it goes for one or two points at a time or for five, that it builds its nests beside the hive, that it builds sooner or later, and that it attacks sooner or with 20. None of these did better in 48 matches each. That a pack turns around when it sees too many was not needed any more.

**Still open:** with the Regulars, the one that reads the cards won 16 of 16 against the computer's swarm.

### The computer's Regulars dig in

**The computer digs trenches and mans a bunker when it plays the Regulars.** The project owner asked for both. All of it is in the plan of a side, and no code names a bunker or a machine gun, so that other sides can use it.

**Whoever has nothing to build digs** (`digs_at_points_m` and `digs_at_home_m`, the length of a trench). It lies across the way to the enemy, ahead of each point that it holds on its own half of the map, or ahead of where new people wait. One builder stays free as long as there is something to build. Nobody digs while a base is attacked or where enemies are seen. Trenches that were shelled are mended, but nobody is sent to the same one more than five times before it is done.

**A building that people go into stands where new people wait, and faces the enemy.** It is an entry in `builds` like any other. Whichever free unit shoots furthest goes in, which is a machine gun team most of the time. The crew stays when the others attack or are called to defend something, and counts as one of those who stay at home (`keeps_home`). So attacks do not get smaller. *Not taken:* that the crew comes out when everybody attacks, or before the bunker falls.

**The bunker comes after the tank works.** Before them it was there after 3 to 5 minutes, and the computer's swarm, which attacks from 2:30 on, lost its first attacks to it and never recovered: the Regulars won 134 of 192 matches between the two computers instead of 85. Those who play the swarm by a script attack later and hardly noticed it.

**On the normal level it digs only against the guild.** Creatures have to come close, so trenches are worth more against them than anything that was tried could make up for: attacks that come later or sooner, one or three points at a time, a smaller army and slower decisions. Against the guild, two things make up for them. The computer decides every 3 seconds, and hands bring it half as many more machine guns as before.

| Who wins against the computer's Regulars, the same 192 seeds | The stand-in with the swarm | The guild that reads the cards |
|---|---|---|
| Before | 52% | 37% |
| Trenches against both, no bunker, nothing to make up for them | 40% | 30% |
| Trenches against both, the bunker last, slower, fewer machine guns | 39% | 42% |
| **Trenches only against the guild, the bunker after the tank works** | **61%** | **38%** |

**On the harder level it digs against everybody.** The stand-in with the swarm wins 35% of 192 matches there instead of 40%, and the guild that reads the cards 29% instead of 28%. **On the easier level there is neither a trench nor a bunker,** and its matches end as before, seed by seed. A level can have `answers` of its own for that.

**Still open:** packs that look for something to tear down go to the nearest building, even to a bunker that they can do nothing to, and stay there. Putting that right changes the easier level as well, which the project owner wants to look at first.

### Tunnels and the delver

**The swarm goes below what it cannot get over.** Creatures have to come close, so trenches and bunkers are worth more against them than against anybody else, and all they could do was run at them. Now a delver digs a tunnel mouth at home and another one elsewhere, and whoever goes in at one comes out at the other. The project owner asked for it and chose the looks of both.

**All mouths of a side belong together, and one clicks where they are to come out.** A right-click on a mouth sends the chosen creatures down at the nearest one and up at that one. If that one is the nearest itself, they come up at the newest of the others, so that a click on the mouth beside them does what one expects. Whoever is below is at none of them. A second click on the same mouth therefore changes nothing, and with a click on another one they turn round below and go there. *Not taken:* pairs of mouths, where nobody knows after the second pair which belongs to which. *Not taken either:* that creatures use tunnels by themselves whenever that is shorter. One could not tell any more where an attack will come from, and finding the way for 400 would have to know of it.

**The second mouth is opened from below.** The delver goes down at the nearest mouth, digs its way at 5 metres a second and opens the new one from there. Nobody sees it until the ground breaks open. From then on it takes 12 seconds, everybody can see the mouth and it can be shot to pieces. So there is a surprise, and a moment to answer it. *Not taken:* a delver that walks there and digs behind the enemy, which is easy to stop and nothing new to look at.

**Below the ground nobody sees, is seen or is hit.** They go straight and at 12 metres a second, whatever is above. They hold no point and keep nobody from taking it, and somebody who watches them go in learns neither where they are going nor how many come out there. They still count as people of their side, and as a unit one can give a new order to once they are up again. If the mouth falls where they were to come up, they turn to the nearest other one. If there is none left, they dig themselves out where it was, because nobody should lose an army to one shell on a mouth.

**A mouth is a narrow place.** Units go in one after the other, the next one once the last has gone down, and nobody comes up before the whole unit is below. At first everybody went at once. Twelve packs then blocked each other at the way out, and those who came up were pushed back in.

**Only a delver digs mouths, and it builds nothing else.** So B is enough to place one, and there is no menu with a single picture in it. It cannot fight. *Not taken:* the brood carrier as a digger, which is used up by whatever it builds.

**Buildings can send their new creatures through.** A right-click on a mouth with a nest chosen does it, like any other place for new units.

**None of this names the swarm.** `uses_tunnels` and `digs_tunnels` belong to a kind of unit, `tunnel` with its two speeds to a kind of building. Another side gets tunnels with a few lines in its files.

**The computer digs one mouth where its people gather and one near the enemy's base** (`tunnels_from_s`, `tunnels_out_m`), behind it if there is room, and never where it knows of somebody. A part of each attack goes that way and comes from behind while the others come from the front. Four places take turns, or one could wait at the one from last time. If a mouth is lost, it digs another, and if somebody stands where one is to open, it gives that up and tries the next place. It chooses only by the buildings that it has seen. The others are found by the digger, who then turns back.

**Everybody has an answer to a mouth at their base.** An alert says that one opens and shows where. The computer sends up to three units from nearby to tear it down, and so do the stand-ins that play carefully. A mouth of its own near the enemy does not count as a building under attack. At first it did, and the whole army stood there to defend it.

**It begins to dig after five minutes, so that a match stays about as hard as it was.** From 3:20 on it was too hard for the Regulars, above all on "Harder". With seven minutes it came out like five, and one would see fewer tunnels. The same 192 matches with and without tunnels:

| Who plays against the computer's swarm | Wins without tunnels | **With tunnels from 5:00 on** |
|---|---|---|
| Normal: the stand-in with the Regulars | 57% | **55%** |
| Normal: the Regulars that read the cards | 83% | **77%** |
| Normal: the stand-in with the guild | 23% | **21%** |
| Normal: the guild that reads the cards | 69% | **68%** |
| Harder: the stand-in with the Regulars | 14% | **16%** |
| Harder: the Regulars that read the cards | 36% | **34%** |
| Harder: the stand-in with the guild | 14% | **11%** |
| Harder: the guild that reads the cards | 60% | **60%** |

Only the second row is more than chance: 20 matches were lost instead of won, and 8 won instead of lost. From 3:20 on, these eight were 56, 62, 19, 58, 8, 12, 10 and 58% of 48 matches each.

**On the easier level it digs none,** and 96 matches of six pairings go as before, minute by minute.

**Whoever hurries to dig behind the enemy loses more often.** The computer's swarm attacked the computer's Regulars early, with five units after two minutes. It won 22 of 48 matches, and 6 of 48 when it dug a tunnel for that as soon as it could. Supplies for a delver and two mouths are missing in the first fight. So there is no rule about how close to a base a mouth may be.

### The looks of the delver and the tunnel mouth

**The delver is one model from Tripo, made from the picture that the project owner chose,** with 5,000 triangles and one texture of 1024. It is about 4.6 metres long without its shovels, 3 metres wide across them, and as high as a man. It walks on four short legs and carries its shovels in front. *Not taken:* the arms as a third pair of legs. It then looked like any other crawling creature, and one did not see what the shovels are for. Dying, it falls flat on its belly, or on its side and curled up like a grub.

**Earth flies when a shovel comes up, and from where it is.** One arm goes into the ground while the other throws, and a round takes 1.7 seconds. The animation itself says when (`scoops` in `web/src/render/delver/figures.ts`), and each shovel is heard with the recording of a spade.

**The tunnel mouth is made in code: a steep heap of earth, open to the front, with five pairs of tusks over it** (`web/src/render/mouth-shapes.ts`). The project owner chose the look from a concept picture. Its surface comes from places in the picture of `brood.glb` that were there already, so no file has grown. It has 3,234 triangles, a little more than the nest, and all mouths together are one draw call. The player's colour is on the upper part of the tusks. When it is destroyed, the tusks fall in and rubble fills the hole, so that nothing black is left that looks like a way in.

**The hole is black and not a hole in the ground.** Its floor lies just above the real ground, goes under a roof of earth at the back, and gets darker inwards. From above and from all sides it looks deep. *Not taken:* cutting the terrain. The simulation would have to know that hole, and shots and steps would find it. Grass and stones make way while it is dug (`web/src/render/clearings.ts`), because the ground only counts as built on once a building is finished. Under the others nobody noticed, but here grass stood in the dark.

**For the simulation somebody is below as soon as they are at the mouth, and the page shows how they get there.** They run into the hole at the speed they had, tilt forward and sink into the dark. Whoever comes out climbs up there, and catches up within a few metres with where the simulation has them (`web/src/render/passing.ts`, `passages.ts`). This only moves the figure that is drawn and knows nothing about its legs, so it works for every creature that may use tunnels. Nobody is heard down there, and nobody can be pointed at.

**An enemy who goes in just disappears from what the page is told.** If that happens in front of a mouth of theirs, the page lets it run in. If somebody new appears in front of one, they climb out. Whoever comes up where there is no mouth breaks through the ground with clods and a tremor, but only one's own creatures do. Of an enemy the page does not learn that it was below, so it fades in like anybody who comes into sight.

**The page finds out by itself that a mouth is opened from below: it grows, and nobody digs at it** (`web/src/render/openings.ts`). Whoever opens it is at work too and in the same place, but has the flag for being inside. *Not taken:* another number in the snapshot, since all that is needed is there. The ground swells to a mound and shakes, breaks open at a third, and then the tusks come through. The mound is the rubble that also fills a destroyed mouth, so it needs no triangles of its own. Before anybody has begun, only the outline is there.

**The rumble is the recording of an explosion far away, played quietly.** Almost all of it is below 150 hertz, and it lasts 2.6 seconds, so two or three become one. When the ground breaks open, one hears a building collapse. *Not taken:* a new sound.

### The buildings of the mining guild

**The looks are the owner's.** The headquarters is a winding tower on an armoured house, because the guild sits on its own mine. The shift house has a shaft with a cage in it, and in the conversion yard a crane stands over a digging machine. All three were chosen from concept pictures.

**They are put together in the page from models by Tripo and simple shapes made in code** (`web/src/render/guild-parts.ts`). Tripo made the houses, the tower, the crane, the shed, the deck with its tools, the machine, the cage and the ring of the shaft. Wheels, ropes, struts, lamps and foundations are made in code, as they are thin or plain, and a generated model spends too many triangles on them or gets them crooked. They take their surface from even places in the same picture. The headquarters has 6,280 triangles, the shift house 3,091 and the yard 4,591. All of it shares one picture of 2048 x 2560, and the file has 1.6 MB. With 21 of these buildings in the picture no frame comes late at 60 per second. As fast as it can, a frame takes 8.5 ms instead of 5. Almost all of that is drawing them, and neither shadows nor worn paint make much of a difference.

**A house of the guild is bolted together, and does not come out of the ground as a whole.** The houses are one piece from Tripo. While loading, the page cuts them into bays of wall and plates of roof (`web/src/render/mesh-cut.ts`). First there is the slab, then the frame, then one wall after the other is tipped up, from the back to the front, then the plates of the roof swing over, and what turns or shines comes last. So one sees from far away whether it is a quarter or three quarters done.

**Nothing hangs in the air, not even on its way.** At first, wheels, roof plates and the beam of the crane came down from above, and for two seconds they hung there by themselves. Now each part swings, slides or unfolds from something that already stands. The beam comes down like a drawbridge. The strut of the tower and the legs of the crane first came up from outside, and swept through whatever stood beside them. Now they come up from the inside. Only walls and the bays of the shed lie outside for a moment, flat on the ground, before they are tipped up. A test goes through all moments of building and many kinds of damage, and names every part that touches nothing. It also found a chimney that stayed up when the roof below it had broken off.

**The tower stands until the end, and then it falls.** With the damage, walls, roof plates and lamps come off in any order. The frame, the tower, the shaft and the crane hold, because a building without its tower would look destroyed while it still works. When it is destroyed, the walls go first. Then the tower tips over towards its ropes, bends in two places and lies down across the house, 3.5 seconds after the last hit. Dust rises where it lands. In a match that is the end, and the card waits for it.

**Three things move while they stand, and each means something.** The wheels of the tower turn once the headquarters is finished, and as long as it is not badly damaged. The cage goes down when somebody is trained and is up again when they come out. The crane only moves while a machine is made. All of it is a matrix for each part, so there is no other shader and nothing to load. For buildings of the enemy only the wheels turn, since the page does not know what is trained there.

**The colour of the player is on a few plates on the roofs and on top of the crane.** It is the first thing that one sees from above. A whole roof in it was too much, and the guild is known by its ochre. Even colour with straight edges looked like a sticker on such worn roofs, so it is scratched and comes off at the rim. The shader does that, as the picture is the same for both players. From far away the scratches fade out, or they would flicker.

**The slab is level and reaches 1.9 metres into the ground.** The rules allow 1.2 metres of difference in height below a building. A house with walls and rails cannot lean with the slope as a nest does. So the slab is as high as the highest ground below it needs, and one sees its side where the ground is lower.

**The code for the hive and the nest now serves both.** What was about pods and ribs stayed in `brood-model.ts`. When a part comes, what breaks off, how bones are written and how all of it is painted are in files of their own, and a building only says what its parts are (`moving-model.ts`). The buildings of the Regulars can use it as well. *Not taken:* a copy for the guild, which would have been quicker, and wrong in two places with every mistake.

### The larder and the crusher

**The looks are the owner's, chosen from concept pictures.** The larder is a cage of ribs over a heap of scrap in slime, with a rim of ochre earth. The crusher is a hopper full of ore on a frame. Below it is a drum with a flywheel, and a belt takes the ore to a cart.

**Only two parts are models by Tripo: the heap of scrap and the drum on its base.** All the rest is made in code: basin, ribs, bubbles (`web/src/render/larder-shapes.ts`), hopper, frame, belt, cart, wheels and ore (`crusher-parts.ts`, `guild-shapes.ts`). It takes its surface from flat pictures of an empty basin, bones, a hopper wall, a cart wall and ore, which lie beside the pictures of the models in `brood.glb` and `guild.glb`. The larder has 4,782 triangles and the crusher 4,211, so both are between the nest and the headquarters, and each kind is one draw call. The picture of the swarm's buildings grew from 2048 x 2048 to 2048 x 3072, and the guild's from 2048 x 2560 to 2048 x 3584. *Not taken:* a third model for the ore. Lumps made in code look right from the usual height.

**The heap of scrap has a dark core.** The model consists of loose plates, and one could see through between them.

**The ore is a steep mound and not a full hopper.** At first it was a flat square up to the rim. When walls broke off, it hung there in the air. Now it stands on what is left of the walls.

**When the larder falls, its ribs find a second place to lie.** Broken ribs come to rest on the heap. When all of it is destroyed, the heap becomes half as high, and the ribs would have stayed where it was. So the page also calculates how they lie on the low heap, and they sink from one to the other.

**The walls of the hopper come up folded and open.** Swinging up from outside, they swept through whatever stood beside the crusher.

**The wheel and the belt of the crusher always run while it stands and is not badly damaged.** So one sees that it is finished. The clods on the belt are seven parts of the same model, and each goes round from the chute to the cart by its own clock. *Not taken:* running only while something is trained. The page does not know that about buildings of the enemy.

**The colour of the player lies on the deck of the crusher and on the sides of its hopper.** On the narrow rims nothing was left of it, because paint wears off near its edges. On the larder it is on the upper half of the ribs. Only the tips, as on the hive, were too faint, since these ribs are thin.

### Every side against tanks, and guns that need nobody

**Each side gets one unit that is there for tanks, and the Regulars and the guild get guns that shoot by themselves.** Before, the swarm and the guild had to touch a tank to hurt it. The project owner chose the units and what they are like: the Regulars balanced and somewhat defensive, the swarm fast, the guild powerful and slow.

| Side | What is new | Where | How it works |
| --- | --- | --- | --- |
| Regulars | Missile team, 50 | Barracks | One launcher and two rifles. Sets up for 2.5 seconds and reaches 70 metres |
| Regulars | Sentry gun, 60 | Needs barracks | Shoots fast at whoever comes within 55 metres, and does nothing to a tank |
| Regulars | Gun pit, 90 | Needs a motor pool | One heavy shot every 4 seconds, 65 metres far |
| Swarm | Latchers, 45 | Nest | Four that climb on a machine and cut its back |
| Guild | Rod gun, 110 | Conversion yard | One rod through any armour every 8 seconds, 70 metres far, after 3 seconds of setting up |
| Guild | Rivet tower, 60 | Needs a shift house | Like the sentry gun, 50 metres far, over walls |

**The engineers no longer have a launcher.** They have a fourth rifle instead. They were the best soldiers against tanks, dug, built and repaired, and cost 40, so nobody needed anything else against a breaker. *Not taken:* rifle squads that can be given a launcher. Then every squad could do everything, and there would be nothing to scout for.

**The Regulars start with a missile team.** At first it came on top of everybody else. Now it takes the place of one of three rifle squads (see "Aircraft, and matches that last long enough for them"). Without it, whoever reads the cards won 63 of 96 matches as the guild against the computer's Regulars, and 32 before. Now that is 50 of 96. The same stand-in as Regulars won 19 of 96 against the swarm on "Harder" without it, and 28 with it. *Tried and dropped:* that the computer answers only breakers and walkers with missile teams. Then the guild won 90 of 96, because nobody stopped its roadheaders.

**The missile team has three people and not two.** With two it died to any pack that got close, and whoever reads the cards trains many of them. That stand-in won 52 of 96 matches against the swarm with two people, 51 of 96 with two for 40 instead of 50, and 66 of 96 with three.

**Latchers hold on to the machine** (`clings` in `data/units.json`, `world/clinging.rs`).

- *There are six places on a machine,* over the back first. Whoever holds on goes along with it, takes up no room, sets off no mines and is not pushed.
- *They hit it as from behind,* whichever way it turns, because they are on top of it. That is why they are good against everything with a thick front.
- *It cannot shoot at those on its own back.* Whoever has rifles or a machine gun can, and so one squad beside a tank is enough. Nobody fires a shell there, as it would hurt the machine as well. So two tanks side by side do not help each other, and lose to two packs in three of four fights.
- *They get off when they are sent somewhere else, or when the machine is gone.* An attack-move, an order to tear something down and guarding are no reasons to let go: with all three they fight on the way.
- *They do not climb on people, or on what hovers.* The machine has to be at least 1.3 metres in radius.
- *The pack goes for the machine that it was sent at.* At first, one of them met another machine on the way and all of them stayed with that.

**A gun that stands by itself is a building with a weapon,** which nests already were. So there are no new rules for the three of them. The computer puts whatever shoots and trains nobody where its bunkers go, on the side towards the enemy, and not behind the main building.

**Whoever the computer trains only as an answer to somebody does not go into its bunker.** The one who shoots furthest goes in there and stays, and that would have been the missile team instead of a machine gun.

**On "Easier" the computer has none of it,** except for the missile team, since its engineers have lost their launchers there too. It answers a breaker or a walker with it, as it did with engineers before. A test holds that against each opponent. It found that the swarm has an easier level of its own against the guild, on which it would have trained latchers.

**In fights at close to the same price, this is how it goes.** 24 each. The first group stands and waits, and the other one attacks:

| | Holds against | Falls to |
| --- | --- | --- |
| Missile teams | 3 against a tank 92%, 3 against a roadheader 88%, 2 against a breaker and 3 against a walker 100% | a pack 0%, a rifle squad 42% |
| Rod gun | a scout car 100%, 2 against a roadheader 100% | a pack 0%, 2 rifle squads 0%, a tank by itself 29% |
| A tank | one pack of latchers 50%, two with a rifle squad beside it 100% | two packs of latchers 4% |
| Gun pit | a tank 83%, a breaker 71% | 2 packs 0% |
| Sentry gun | a pack 100% | 2 packs 38%, a tank 0% |
| Rivet tower | a pack 100% | 2 packs 25%, a tank 0% |

**Five scenarios hold the most important of that:** `tank-stopped`, `tank-boarded`, `tank-freed`, `pit-stops-tank` and `digger-pierced`.

**The looks were stand-ins at first,** in this step and the two after it: plain boxes, and soldiers that were there already. The project owner chose the looks from pictures before any models were made (see "Models for the new units").

**A card leaves out what experience does if the window is lower than 560 pixels.** With the new lines about what a unit is good against, three cards covered the sign that says "Paused" there.

**The matches stay about as they were.** Each number is how many of 100 matches the stand-in wins. "Now" is from 96 seeds that none of the changes were tried on (3001 to 3096). "Before" is the version without these units, with those and 96 more, and with 96 others where there is a star:

| The stand-in | against the computer's | Before | Now |
| --- | --- | --- | --- |
| Regulars, plays a mix | swarm | 55 | 61 |
| Regulars, reads the cards | swarm | 77 | 79 |
| Guild, plays a mix | swarm | 51 | 56 |
| Guild, reads the cards | swarm | 84 | 82 |
| Regulars, reads the cards | swarm, "Harder" | 34 | 31 |
| Guild, reads the cards | swarm, "Harder" | 60 | 59 |
| Guild, reads the cards | Regulars | 33* | 47 |
| Swarm, plays a mix | Regulars | 64* | 61 |
| Regulars, plays a mix | swarm, "Easier" | 100* | 100 |

The guild gained the most. That is not its rod gun, of which hardly any was trained. The engineers of the Regulars no longer fire rockets at its machines, and without the missile team at the start it would have been more still (see above). *One pairing was missing here:* whoever plays a mix as the Regulars won 24 of 48 matches against the guild before these units, and 37 with them. The next section puts that right.

**In "Hold the gap" the missile team waits behind the post.** Among the others at the post it stopped the tanks by itself, and a player who did nothing lost only 70 of 100 battles, instead of 89 before. Now it stands 18 metres behind them, and has to be sent forward. Whoever does nothing loses 94 of 100, and whoever digs in wins 88, as before. More enemies in the last wave made no difference, since it is over by then, and a third tank in the fifth made it hopeless.

**Without the rockets of the engineers, packs get through a little more often.** With only a trench 51 of 100 battles are won (60 before), with wire 84 (87) and with mines 96 (98), of 300 each. The limit of `swarm-wire` is 75 now instead of 80.

### Aircraft, and matches that last long enough for them

**Each side gets one aircraft and one unit against them, all at once, so that nobody is helpless.** The project owner chose what each is for.

| Side | What is new | Where | How it works |
| --- | --- | --- | --- |
| Regulars | Gunship, 200 | Landing pad, 180, needs a motor pool | Four rockets every 9 seconds, 55 metres far, for machines and buildings |
| Regulars | Flak car, 80 | Motor pool | Quick twin guns, 60 metres far, two and a half times as good against what flies |
| Swarm | Flock, 50 | Roost, 80, needs two nests | Ten small flyers that dive on whoever cannot shoot upwards well |
| Swarm | Quillback, 50 | Larder | Two that run with the packs, 55 metres far |
| Guild | Lifter, 220 | Hoist, 160, needs a conversion yard | Slow. Drops a charge every 5 seconds on whatever is right below |
| Guild | Scrap thrower, 100 | Conversion yard | One burst every 4 seconds, 40 metres far, that hits everybody in the air within 5.5 metres |

**They hover like helicopters.** They have no fuel and no ammunition to look after, turn where they are and stop where they are told. The project owner decided that.

**Flying is a way to move, like feet and tracks** (`"flies"` in `data/movement.json`). Every place on the map is open to it, at full speed. The other rules follow from that, and no side or unit is named in the code:

- *Those in the air and those on the ground are in different layers.* They do not push each other, take no room from each other, and nobody up there is in the way of a building. Two in the air keep apart.
- *What a weapon does up there is a number of its own,* `high_percent`. A rifle and a machine gun do three tenths of their harm, and what is there for it one and a half times or more. The default is nothing, so tank guns, launchers, blades, drills and falling shells reach nobody up there.
- *A burst up there harms nobody below, and one on the ground nobody above.*
- *They look from 12 metres above the ground.* So they see over walls and are seen over them, and shoot into trenches from above, by the rules that were there.
- *They take no points, go into no buildings and set off no mines.* The data is refused if somebody who flies is said to.

Gun drones stay as they are: low, over trenches and wire, and in reach of whatever can shoot at them.

**Whatever goes off on the ground does not mind who flies above it.** At first a mortar held its fire while a flock of its own side was over the target, and a lifter did so for its own sake. It hovered over a small building for ever and dropped nothing. Those inside a bunker were also safe from it, since it counted as somebody who leans on the wall and shoots in through the slits.

**A lifter's charge is a shell that falls.** It has a very short range and a fixed time to fall, so whoever walks on is not hit. At first a lifter flew past those it was sent at and never dropped anything. Now it goes after them like creatures do.

**A unit that is drawn high up is also clicked there.** Its ring is at its height, its bar above it, and its shadow is on the ground below. One that is shot down spins and falls. A flock comes down to bite and goes up again.

**Flocks pick whoever can do them little harm** (`picks_harmless` in `data/units.json`). Somebody whose shots hurt them looks up to 40 metres further away. Without that, they dived on the nearest people they saw, which were rifle squads, and were shot. A flock wins 17 of 24 fights against a rifle squad of the same price, but only a third of it is left. Against mortars, engineers and missile teams it wins them all and loses hardly anybody.

**The three main buildings shoot, and are two and a half times as tough as before.** The project owner wants matches of about 15 minutes instead of 7 to 12, so that there is time for aircraft. Three things were tried for that:

- *Only tougher buildings, or more supplies.* Both hardly changed the length. A match is over when an army is lost, and the building falls soon after.
- *Guns on the main buildings.* They stop the first few squads that slip past the army. Together with more health, that made the matches longer.
- *Larger attacks of the swarm.* No better.

They reach 60 metres and do nothing to a tank, a breaker or a roadheader, so there is always something that opens a base. The gun of the command post had enough penetration for the hands of the guild at first. With that the guild won 1 of 24 matches against the Regulars, since it has to walk up to everything it breaks.

**The missile team at the start takes the place of a rifle squad.** When it came on top of three of them, in the step before, whoever plays a mix as the Regulars won 37 of 48 matches against the guild, and 24 of the same 48 before that step. That pairing was missing in the table there. With a missile team instead of the third rifle squad it is even again.

**The five matches that a player can choose are close to even now, and 10 to 16 minutes long in the middle.** 96 matches each, on seeds that nothing was chosen on (4001 to 4096, and 5001 to 5096 for the Regulars against the swarm). "Before" is the section above, and 48 matches where there is a star:

| The stand-in | against the computer's | Before | Now |
| --- | --- | --- | --- |
| Regulars, plays a mix | swarm | 61%, 10 min | 55%, 13 min |
| Regulars, plays a mix | guild | 77%*, 11 min | 53%, 14 min |
| Swarm, plays a mix | Regulars | 61%, 12 min | 48%, 16 min |
| Guild, plays a mix | Regulars | 27%*, 10 min | 49%, 11 min |
| Guild, plays a mix | swarm | 56%, 7 min | 44%, 10 min |
| Regulars, reads the cards | swarm | 79%, 8 min | 90%, 11 min |
| Guild, reads the cards | swarm | 82%, 5 min | 83%, 5 min |
| Guild, reads the cards | Regulars | 47%, 8 min | 63%, 8 min |

Two numbers of the swarm's plan changed for that. It goes out after 90 seconds instead of 110, and against the guild it goes for a point only with three units for each enemy it knows of there, instead of two.

**Aircraft were a waste for the computer's swarm at first.** It won 13 of 24 matches without a roost, and 6 with one. They cost 50 now, take 16 seconds, and pick their prey. Now a roost makes hardly any difference: 17 of 48 with one, and 19 without.

- **Solved on "Harder" in the next section: whoever trains almost nothing but riflemen beats the swarm too often,** on "Harder" as well (42 of 48, and 31 of 100 before). That is what whoever reads the cards does. Riflemen alone held the swarm off for an hour in 45 of 48 matches before any of this, so it is not new, but the first push used to break them now and then. The guns of the command post stop that push. In fights at the same price only packs by themselves or flocks beat six rifle squads. With a breaker, slingers or quillbacks among them they lose all 24. Five other plans for "Harder" brought it to 24 to 29 of 32. The burster is meant for exactly that, so "Harder" is looked at again once it is there.
- **Solved in the next section: "Harder" is easier than it was in the other pairings too,** since the main building of the player shoots. Whoever reads the cards wins 38 of 48 with the guild against the swarm, 32 with the guild against the Regulars, and 16 with the swarm.
- **Open: whoever reads the cards and plays the guild still beats the swarm in five minutes.** A sharper gun for the hive made the other matches longer, but then the swarm won 25 of 32 of them.

**"Easier" has no aircraft, but its main buildings shoot as well.** So a careless swarm lost its packs one by one at the command post, and won 14 of 48 matches instead of 59 of 100. The easier Regulars have at most 60 people now instead of 65, and it wins 27 of 48. The limit is very sensitive: with 55 it won 29 of 32. The other four are as easy as before or easier: a careless guild wins 48 of 48 against the Regulars and 40 against the swarm, and careless Regulars win 42 against the swarm and 31 against the guild.

**In fights at close to the same price, this is how it goes.** 24 each:

| | Wins against | Loses to |
| --- | --- | --- |
| Gunship | a tank, a breaker and 3 rifle squads 100%, 3 machine guns 67% | a flak car 25%, 2 quillbacks 12%, a scrap thrower 33% |
| Lifter | 3 rifle squads 100% | 2 flak cars 0%, 3 quillbacks 12% |
| Flock | mortars, engineers, missile teams, riggers, charge throwers and a machine gun 100%, a rifle squad 71% | hands 0%, 2 against a flak car 0%, 3 against a scrap thrower 0% |
| Flak car | a rifle squad 100% | 2 rifle squads 0%, a pack 0% |

At first the flak car had armour 15 at the front, and rifles did nothing to it. Now it has 12, like the scout car. Close to packs it is as weak as that one, so it belongs beside infantry. There it kills a third of a pack before it falls, and a scout car a quarter. *Tried and dropped:* more damage against those on the ground. Then whoever reads the cards trained ten of them against the swarm and won every match.

**Seven scenarios hold the most important of that:** `flock-shot-down`, `flock-on-mortars`, `scrap-against-flocks`, `gunship-against-tanks`, `gunship-shot-down`, `lifter-over-rifles` and `lifter-shot-down`.

### Those who blow themselves up, and the biggest machine

**The swarm gets bursters and the guild an excavator.** The project owner chose what each is for: a burster runs into a trench or sandbags and blows up, and the excavator is the biggest machine in the game, one at a time, and crushes walls.

| Side | What is new | Where | How it works |
| --- | --- | --- | --- |
| Swarm | Burster, 40 | Hive, needs a nest | Five that run at people and go off among them |
| Guild | Excavator, 400 | Crusher | A wheel of buckets for walls and machines, a deck gun for people, and three and a half times the health of a tank |

**Going off is a word in the data of a weapon** (`spends_itself` in `data/weapons.json`). Whoever strikes with it dies of it, and no enemy gets the credit for that death. It is refused for a weapon that does not strike or has no blast. These rules come with it:

- *It goes off where its owner stands,* and not where the blow lands. So it reaches into a trench only from its edge or from inside.
- *Its own side is not hurt,* like with every other blast of a blow.
- *Whoever is shot first does not go off.* Otherwise shooting them would help them as soon as they are close.
- *Nobody goes off at a building by themselves.* Four of them would be gone for a wall that a breaker takes down for nothing. They would if they were told to, but at present they scratch only the buildings of the swarm itself.
- *Nobody goes off for people behind walls.* Their blast does not get in there. At first 15 of them ran at a manned bunker and were gone, and nobody inside had a scratch. Now they run on to the next ones.
- *Whoever knows of the death is told of the blast.* In the fog, the player is told of a blast only where they see the ground. The last of a pack was often the only one who saw it, and then lay there dead and whole, without a sound.
- *The card counts one blow for each of them.* At first it called them good against tanks, since it added up their blows for a minute.

**On the page, whoever goes off leaves no body** (`web/src/render/spent.ts`). The simulation says that somebody died, and the page sees from a blast of the same weapon in the same place that it was their own. Whoever was shot falls down like everybody else.

**How many of a kind a side can have is a number in its data** (`most` in `data/sides.json`). Those who are being trained count as well. The button says "One at a time" then.

**The excavator has a way of moving of its own** (`heavy_tracks` in `data/movement.json`). It needs twice the room of a tank on each side, drives over sandbags and wire, and fills the trenches that it drives over (`fills_trenches`), but no craters, not even those in a trench. Only what is behind its middle is filled, or it would stand on earth that is not there yet. Whoever was in there stands on top then, and can dig the trench again. A test drives it from both bases to every point and to the other base.

**The computer saves for the excavator only once it has an army.** It trains whatever it lacks most, and waits if that is too dear. So it trained nobody at all while it saved, and was often dead before it had the 400. Now it thinks of a kind that it can only have so many of once it has enough people who fight (`saves_for_few_with`). With 60, as for a building, it never got one in 48 matches. With 30 it asks for one in about a quarter of those that last ten minutes, and loses some of these before it is ready.

**A burster has 140 health, so that one pack of them is an even fight for a rifle squad that costs a little more.** With 120, most are shot on the way, and with 160 they win nearly everything. At close to the same price, 48 fights each:

| | Wins against | Loses to |
| --- | --- | --- |
| 1 group of bursters | a machine gun 100%, or 77% if it is dug in | a rifle squad 50%, dug in or not |
| 2 groups | a rifle squad and a machine gun 92% | a tank, a gun drone and hands 0% |
| 6 carver packs and 3 groups | 6 rifle squads 77% | 6 rifle squads that are dug in 19% |
| 8 carver packs and 9 groups | 12 rifle squads 73% | |
| Excavator | 12 carver packs 96%, 8 rifle squads 88% | 2 gunships and 3 latcher packs 0%, 3 rod guns 4%, 4 breakers 12%, 4 missile teams 42% |

Two groups with one pack beat two rifle squads in a trench in 98%, and one pack alone never beats a rifle squad. That is what the project owner wanted them for.

**How long the computer waits before it goes for more points decides how hard it is** (`settles_s`), and not how large its attacks are or what it trains. Whoever reads the cards takes those points with riflemen meanwhile, and has twice the income from then on. Larger attacks, more nests, more and tougher bursters left that player at 27 to 32 wins of 32 against the swarm. A wait of 20 seconds instead of 90 made it 7 of 48. But whoever plays a mix is hurt much more by it, and wins none then. So:

- On "Normal" the wait is only a little shorter: 80 seconds for the swarm instead of 90, and 100 for the guild instead of 125. That makes up for the new units.
- On "Harder" it is 25 seconds for the swarm, and none for the guild, which also attacks after two minutes. The swarm also builds five nests first, and answers riflemen and machine guns with many bursters. Against the guild it goes for a point with two units for each enemy there again, and not with three.

**This is how the matches go.** 96 each, on seeds that nothing was chosen on (8001 to 8096). "Before" is the section above, with 48 matches where there is a star. Nobody had measured the card reader with the Regulars against the guild:

| The stand-in | against the computer's | "Normal" before | "Normal" now | "Harder" before | "Harder" now |
| --- | --- | --- | --- | --- | --- |
| Regulars, plays a mix | swarm | 55%, 13 min | 48%, 13 min | | |
| Regulars, plays a mix | guild | 53%, 14 min | 46%, 15 min | | |
| Swarm, plays a mix | Regulars | 48%, 16 min | 62%, 16 min | 33%* | 49% |
| Guild, plays a mix | Regulars | 49%, 11 min | 44%, 12 min | | |
| Guild, plays a mix | swarm | 44%, 10 min | 58%, 9 min | | |
| Regulars, reads the cards | swarm | 90%, 11 min | 98%, 11 min | 88%* | 57%, 16 min |
| Regulars, reads the cards | guild | | 96%, 9 min | | 33%, 10 min |
| Guild, reads the cards | swarm | 83%, 5 min | 82%, 5 min | 79%* | 50%, 9 min |
| Guild, reads the cards | Regulars | 63%, 8 min | 60%, 9 min | 67%* | 62%, 8 min |

- **Open: on "Normal", massed riflemen still win nearly every match** against the swarm and the guild. Nothing that was tried changes that without making it too hard for a mixed army. Whoever finds that out can play on "Harder".

**"Easier" has neither of the two.** A careless player wins 91% with the Regulars against the swarm and loses none, 86% with the guild against the swarm, 71% with the Regulars against the guild, 100% with the guild against the Regulars, and 60% with the swarm.

**Four scenarios hold the most important of that:** `burst-in-the-trench`, `bursters-shot`, `excavator-through-bunker` and `excavator-boarded`.

### A look for the soldiers of the Regulars

**The project owner found them too plain and chose the look "Field kit" from pictures.** Their pictures were nearly one grey-brown, the colour of the player was a soft stain over helmet and shoulders, and all eight of a squad were the same. The models themselves had everything: plates on chest, shoulders, knees and shins, and pockets. So there are no new models.

**A tool paints the pictures part by part** (`web/tools/uniform.ts`): light olive plates, dark cloth, a leather belt, dark gloves, a dark visor, and dust near the ground. It decides by the place on the body and the way the surface faces, and knows three builds: the rifleman, who is the machine gunner and the missile carrier as well, the carrier of the mortar, and the engineer. What was in the picture still shows as seams and folds. It has to start from the pictures as Tripo made them, which are in the history of the repository before this change, or the folds are painted twice.

**The colour of the player has straight edges now:** a broad stripe over the helmet and both shoulders. In the picture that was chosen only one shoulder had it. From the height of the game camera that looked like too little, as both sides of a match can be Regulars.

**Nobody in a squad wears the same as the seven others** (`web/src/render/soldier/kit.ts`). There are packs, rolled mats, a radio with its aerial, a larger pack, a bag on a strap, goggles and pouches, in eight sets that go by the number of the soldier. All pieces are part of the one model, and the shader leaves out what somebody does not wear, so a squad is still one draw call and the shadows and the fallen are right by themselves. *Not taken:* a model for each set, which would be eight draw calls. Engineers differ by their planks. How deep a pack is decides how somebody sits with the back to a wall, so that it does not go into it.

**The missile carrier has the body of the rifleman** (`web/tools/change-body.ts`). It was that of an engineer with planks and a spade, from the time when engineers had launchers. The two others of the team carry rockets with red tips on their backs, as in the picture that was chosen. The red is dark, because bright red is the colour of the other side.

### Models for the new units

**All twelve new units and buildings have the looks that the project owner chose from pictures.** Tripo made eleven of them from those pictures, and the rivet tower is made in code. Nothing is left of the plain boxes that stood in for them. Their portraits, and the picture of the tower among the buildings, are cut out of the same pictures, except for that of the missile team. It was drawn with black outlines, and looked like a comic beside the others.

**All soldiers of the Regulars have portraits in the new uniform,** as realistic as the other portraits. Their helmets are about equally high, so that a row of them looks like one army. The machine gunner is cut off below the belt for that, because the whole picture would have made that helmet a quarter smaller.

**The flak car, the rod gun, the scrap thrower and the excavator are machines in parts.** All four are in `MACHINES` with a mesh for each thing that moves. Some things are made from exact shapes, because a generated model with fewer triangles has them bent or torn: wheels, tracks, barrels, the coils of the rod gun, and the railings and the mast of the excavator.

- The barrels of the flak car and of the scrap thrower point up, so a shot throws them back along themselves (`along`). They fire in turn (`muzzles`), and the dish of the flak car goes round as long as it lives.
- The rod gun has no turret, as it has none in the simulation. It holds its barrel a little higher while it drives.
- The wheel of the excavator is more than four metres high. It turns more slowly than the drum of the roadheader and never comes so low that it touches the ground (`rate` and `lowest` of its arm). The mast goes up and down with the arm, and its stays end inside the house, so that nobody sees them slide.
- The box at the back of the scrap thrower ends above the tracks. In the generated model it hung lower, and would have gone through them whenever the turret turns.
- The teal of the flak car in the generated picture is painted over with its own green (`coat` with `faint`), and the page paints the same places in the colour of the side.

**The gunship, the lifter and the flock fly with parts that move** (`web/src/render/aircraft/rig.ts`). What belongs to a fan, a wing or a claw is found by where it is in the model.

**The latcher, the quillback and the burster share one way to move** (`web/src/render/beast`), with a body, a head, a tail and four legs that are bent by the same code. What differs is in two tables: where the joints are (`BEASTS`) and how each of them behaves (`MANNERS`). The feet stay where they are while the body passes over them, as with the breaker.

- The quillback raises its quills once an enemy is near enough for a shot, and the burster swells before it reaches somebody. So one sees what they are about to do.
- Latchers on a tank hold on with their claws and saw with their heads.
- They were simplified here from the large models. The ones that Tripo makes with few triangles had lost their faces. Ten latchers are on the screen at once, so they have 1,800 triangles and the quillback 3,000.

**The launcher is 1.45 m long, and a quarter thicker than it was made.** Thinner ones looked like a pipe from the height of the camera. `prepare-model.sh --item` takes a fifth number for that.

**The rocket is gone from the tube after the shot,** until the carrier has loaded again. It is one of the pieces that the shader can leave out (`LOADED` in `soldier/kit.ts`), like the packs. So an enemy can see whether a team has just fired.

**The rivet tower is one of the guild's buildings in parts** (`web/src/render/rivet-tower-parts.ts`), put together by the crew and falling apart like the others. Its house turns to what it shoots at. The simulation has no direction for a building's gun, so the page takes it from the shots (`react` in `structure-view.ts`), and the first rivets leave while the house still turns. *Not taken:* a model from Tripo. It would have come in one piece, and beams as thin as these get torn.

### The roost, the hoist and the landing pad

**The looks are the owner's, chosen from nine pictures.** The roost is a tree of bone with flyers that hang from its arms. The hoist is a headframe over a shaft, with a cage full of fuel drums and a deck for the lifters. The landing pad lies behind walls against splinters, with a control box, a fuel tank and rockets beside it. Nothing is left of the boxes that stood in for them, and their pictures in the row of buildings are cut out of the same pictures.

**Each is one model from Tripo that was cut into its parts.** So they are put together, fall apart and move like the other buildings in parts. The ropes, the slabs, the lamps and the railings of the hoist are made in code, as they are thin or plain. The roost has 5,796 triangles, the hoist 5,452 and the landing pad 5,401. Each has a file of its own with its own picture, and not a place in `guild.glb` or `brood.glb`, so nothing that was there had to be measured again. The three files have 2.1 MB together.

**The landing pad is the first building of the Regulars that is not a placeholder.** Its walls are lower than in the picture, because the simulation counts it as 2.4 metres high, and shots go over it.

**The roost pushes up out of its mound like the hive, and opens like a hand.** Then the claws fold out, and the flyers come last. When it is hit, one claw after the other breaks off, and whoever hung there flies away. The trunk stands until the end, as the tower of the headquarters does.

**The cage of the hoist goes down when a lifter is trained, and comes up with it.** That is the same sign as in the shift house.

**The player's colour is on the claws, in the ring on the deck, and on plates round the pad.** Soldiers look after their paint, so less of it has come off there than on the roofs of the guild.

**One piece of code builds all buildings in parts that do not belong to the hive's family** (`assembled-model.ts`). It was called after the guild before. What each consists of is in `hoist-parts.ts`, `landing-pad-parts.ts` and `roost-parts.ts`, and `assembled-kinds.ts` lists them. The earth that the hive throws up around itself is in a file of its own now (`earth-skirt.ts`), as the roost has it too.

## Things to remember

- Snapshot buffers go back to the worker once a newer one is shown. Read what you need from a snapshot before waiting for anything.
- After a change to movement, run `sim-cli check` on `crossing`, `passing` and `passing-together` with more seeds than the scenario files ask for. Failures of one seed in ten are common, and 8 seeds can miss them.
- In a browser test, choose the tick for a half-finished state with care. All four members of a squad finish their sections at almost the same moment, and then nothing is half dug.
- In a browser test, let the camera come to rest before clicking on the ground (`cameraStill` in `web/e2e/battle.ts`). It glides to the height of the ground for more than a second. A fixed wait worked until the computer was a little slower, and then a route went another way round.
- When frame-rate tests fail, look at the clock of the graphics card first (`pp_dpm_sclk` in `/sys/class/drm`). A graphics card inside the processor shares its power. While another program was compiling, the clock fell from 1,800 to 900 MHz, a frame took twice as long, and frames came late.
- Do not hide a mesh until it is needed for the first time. Leave it visible with a count of 0 (see `web/src/render/instances.ts`), or its shader is compiled in the middle of a battle.
- Browser tests pass flags that make headless Chrome use the real GPU. Without them it renders in software at about 130 ms a frame, and any frame-rate result is meaningless.
- One frame of about 150 ms that only comes when all timing tests run, and always in the same one, is Chrome and not the game. Two minutes after its start it collects facts about WebGPU (`CollectDawnInfo`), and an empty page stands still then as well. The tests start it with `--collect-dawn-info-eagerly`, so that it does this at once. (`--skip-dawn-info` does not prevent it.) A trace from `browser.startTracing` shows such things by name.
- The performance tests first time an empty page. If that already drops frames, they stop and say so. Another program using the GPU is the usual cause.
- Vite refuses to start twice with the same cache. The browser tests have their own (`web/e2e/vite.config.ts`), so they run next to `npm run dev`. Editing files does not reload their pages. Frame times still suffer if a battle is on the screen meanwhile.
- The original generated models are not in the repository, only the prepared ones.
- The parts of the guild's buildings are placed by numbers in `web/src/render/guild-parts.ts`, `crusher-parts.ts` and `rivet-tower-parts.ts`, and the parts made in code take their surface from places in the picture (`guild-shapes.ts`). Both belong to the present `guild.glb`. Another order of its parts puts other colours in those places, so new ones go to the end. The same is true for `larder-shapes.ts` and `brood.glb`.
- The numbers in `hoist-parts.ts`, `landing-pad-parts.ts` and `roost-parts.ts` belong to the present files of the same names. Names of parts in such a file must have no spaces, because the loader turns them into underscores.
- A new kind of structure is empty inside until it has an entry in `THINGS` (`web/src/render/things.ts`). Another floor plan has other free corners. The test there says what is in the way.
- A new soldier model needs its joints in `MEASURED` (`web/src/render/soldier/rig.ts`) and an entry in `MANNERS` (`moves.ts`). Make it with spread arms and without a weapon, and give that to `prepare-model.sh` as an `--item`. There can be two, and the second is a tool. The people of the guild were made by `prepare-machine.sh` instead, with everything in one part that is called `body`. The tests there run over all models, and notice feet that slide or belong to the wrong leg, guns that point elsewhere, and parts that sink into the ground.
- The joints of the creature (`web/src/render/creature/rig.ts`) belong to the present model. Another one needs them measured again. The dark inside of the hood belongs to the body and not to the blades beside it, or it tears when they are raised. The tests cannot tell whether a pose looks alive or dead, so look at pictures from the height of the game camera.
- A new vehicle model with a turret needs an entry in `MEASURED` (`web/src/render/vehicle/rig.ts`). Prepare it with as many triangles as it has. Simplifying may join or drop loose pieces, and the turret, the gun and the wheels are found by them.
- A machine of the guild, and the flak car, has its parts by name in its file, and its joints in `MACHINES` (`web/src/render/vehicle/machines.ts`). `prepare-machine.sh` makes the file from a recipe, which lies with the original models. The tests there notice a gun that sweeps through the hull, links that do not follow each other, and a drum that is not round.
- The joints of the breaker (`web/src/render/breaker/rig.ts`) belong to the present model, and so do the corners of its hammers, by which it finds the ground. Another model needs them measured again.
- The same goes for the brood carrier (`web/src/render/carrier/rig.ts`). A test there measures how far the surface is stretched, and finds points that hang on the wrong leg.
- The joints of the delver (`web/src/render/delver/rig.ts`) belong to the present model as well. Its hind legs begin close to its belly. If they take a strip of it along, the surface tears by half a metre when it dies.
- The parts of the drone (`web/src/render/drone/rig.ts`) are found by where they are. Another model needs its numbers measured again, and has to be prepared with as many triangles as it has.
- The parts of the hive, the nest and the larder are placed by the numbers in `LAYOUTS` (`web/src/render/brood-parts.ts`), which belong to the present models. `prepare-things.sh` made them with `--seams 8`. With less, simplifying pulls the texture over the edges of its islands, and black shards show up on the ribs.
- A new recording needs an entry in `sources.json` and a run of `prepare-sounds.sh`. A test compares the files with that list.
- The `explode` command of the sandbox only changes the ground. It gives no event, so it makes no sound. For a test of an explosion use a battle with mortars.
- `check.sh` does not run the browser tests, because they need a GPU. Run `qa.sh` as well before finishing a milestone. `soak.sh` takes 20 minutes and is worth it after changes to buffers, workers or meshes.
- A picture of a grenade in the browser needs small steps. The page shows what is thrown only if it gets the event in time, so after a jump of many ticks nothing flies.
- After a change to weapons, cover or waves, measure `hold-the-gap` and `gap-held` over 40 seeds or more. The 20 in the files only notice a large shift.

## Hosting

**GitHub Actions builds the page and Cloudflare Workers serves it as static files.** Cloudflare can also build from the repository, but its list of installed tools does not include Rust, and the checks should decide whether something goes online. The page needs no server.

**The job that deploys builds nothing.** It gets the finished files from the job that checked them. Packages and build scripts therefore never run where the Cloudflare token is.

**The page says when it was built,** at the bottom left, in the time of whoever reads it. The browser may still show an older version for a while after a change went online, and the project owner wants to see which one it is. A development server shows "Development version" there, because its files change all the time.
