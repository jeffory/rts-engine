# Browser RTS

A real-time strategy game for the browser, with trenches, cover and bunkers. It began as an engine slice, which is finished, and is now being made into the full game.

The brief is in `rts-engine-prompt.md`. Design choices and reasons are in `docs/decisions.md`.

Needs Rust (through `rustup`, which reads `rust-toolchain.toml`) and Node 22.12 or later.

```
scripts/build.sh            build the headless runner and the WASM module
npm --prefix web run dev    play in the browser (?scenario=NAME opens one at once)
scripts/check.sh            everything that must pass before a commit
scripts/soak.sh             battles of 400 for 20 minutes, watching memory
scripts/qa.sh               browser and frame-rate tests, with screenshots in
                            web/test-results
scripts/prepare-model.sh    turn a generated GLB into a game model
scripts/prepare-things.sh   join generated GLBs into the things inside a structure
scripts/prepare-sounds.sh   cut generated recordings into the sounds of the game

target/release/sim-cli run scenarios/crossing.json
target/release/sim-cli check scenarios/crossing.json     (with several seeds)
target/release/sim-cli replay saved.replay.json
target/release/sim-cli play scenarios/match-swarm.json     (the computer against itself)
```

## Hosting

GitHub Actions runs `scripts/check.sh` and builds the page for every pull request. When `main` changes, it also puts the page on Cloudflare (`.github/workflows/check-and-deploy.yml` and `wrangler.jsonc`). The repository needs two secrets for that: `CLOUDFLARE_API_TOKEN`, made from the "Edit Cloudflare Workers" template, and `CLOUDFLARE_ACCOUNT_ID`. The browser tests in `scripts/qa.sh` need a GPU and are not part of it. The page shows at the bottom left when it was built.

## The battle

The page opens on a start screen with four battles, seen from low down on the field itself. The arrow keys or a click choose one, and Enter or Begin glides straight into it. Nothing happens on the field before that. `?scenario=NAME` in the address skips the start screen, and opens every other scenario too.

In the first one, `hold-the-gap`, eight waves come from the north, and the marked post has to be yours when the last one is beaten. The first arrives after 100 seconds, which is about what a trench and a bunker take. The scale at the top shows all waves that are still to come, and what the next one brings. Point at a kind there to see which of your units stop it. Help arrives from the south with most waves and walks to the post by itself.

The battle is lost when the enemy has had the post to themselves for 20 seconds in all, or when none of your units are left.

In the second one, `take-the-gap`, you attack. The enemy has the post, with riflemen in a bunker, a machine gun in the trench west of it and more rifles in the one to the east, and you have three rifle squads and a mortar. Drive them off, or have the post to yourself for 15 seconds. Nobody else comes, so take your time. Running straight at the gun fails.

The third one is a match, in which you choose both sides, see "A match" below. The fourth is the sandbox.

You see only what your own people see. The sun falls on that ground, and a thin pale line goes round it. The rest lies in cool shade, and enemies there are not shown. Hills, ruins, wrecks and bunkers block the view the way they block shots. The computer opponent has to go by the same rule.

- Soldiers see 65 metres, scout cars 90 and tanks 50. A tank shoots 60 metres, so it needs others who spot for it.
- Everybody shoots at whatever one of you sees, as long as they have a clear shot themselves.
- An enemy who goes out of sight leaves a mark with what it is and how long ago that was. It runs out after half a minute, and goes at once when somebody looks at the place again.
- Ground, trenches and bunkers out of sight are shown the way you saw them last. If you send people into a bunker that has fallen since, or to mend something that needs no mending any more, they go there and find out.
- A red arc beside your units, with an arrowhead, means that they are shot at from out of sight, from about there.

Some things that help:

- Rest the mouse on a portrait, on a kind in the next wave or on an order. After 0.4 seconds a card says what it is good for: how far it shoots and sees, whom it is strong, weak and useless against, and what to beware of.
- Rifles and machine guns do nothing to a tank. Missile teams are there for that: a launcher and two rifles, which reach as far as a tank gun. They kneel down for two and a half seconds before the first shot, so have them in place before the tank comes, and keep somebody beside them against infantry. Your own tanks do the rest.
- To clear a bunker, order a rifle squad to attack it, and come from behind. They throw a grenade in through the door and go in after it. It kills some of those inside, and the others can do nothing for about two seconds. The next grenade takes 45 seconds, and without one they go in at once. Those inside look out and need about a second to turn round, so it is over within a few seconds. With fewer than four left, a squad shoots in from the door instead. The roof is gone while your people fight in there, so that you see it. Any other order brings them out again. From the front it costs far more, and a machine gun in there stops them.
- Squads that attack do not stop when the first of them can shoot. They go on until most of them can, but at most 15 metres further. They stay where they are under heavy fire, in good cover, and if the enemies there are more than they are. In front of a machine gun they stop at once.
- To take a trench, first keep those in it down with a machine gun, a mortar or more rifles. Rifle squads that attack it charge into it together as soon as there are two and a half of them for each one who could stop them. Defenders under heavy fire count a third, and a machine gun counts as twelve. From within 25 metres, for example out of smoke, one and a half are enough. The sign beside the mouse says beforehand whether they will charge, and a small sign stands above each squad that does. Any other order ends it, and whoever is pinned down on the way stops there. Two squads alone in front of fresh riflemen stay outside and lose. Do not order them to run into the trench instead: whoever runs at rifles is hit more often.
- Vehicles have thinner armour at the sides and the thinnest at the back, and a hit there does more. An arc on the ground shows it: amber at the side, red at the back. So keep the front of your tanks to the enemy, and send something round to the back of theirs.
- Vehicles sent a short way back reverse, which is slower than driving ahead. To make one back off further, drag with the right button and point back at the enemy.
- A trench keeps off most of the fire from the front. It does not stop the creatures, which jump in, so shoot them before they get there.
- Soldiers who stay in a trench stand on the ledge along its walls and shoot over the edge. Under heavy fire they go below it and hold only their weapons up. On their way they use the floor.
- Wrecks give cover and block the way like walls do.
- A trench stops light vehicles. Tanks drive over it, and only lose about a second.
- Smoke blocks the view for both sides, and so all aimed fire. Rifle squads throw it 30 metres and are ready again after a minute, and mortars fire a wider screen from far away. Put it in front of a gun and cross behind it. A white line on the ground shows where it ends. It stops no shells, and it helps creatures, who need no line of fire.
- Every rifle squad has a grenade, and the next one after 45 seconds. Press Z and click on a place within 25 metres. It goes off a second and a half after it lands, and whoever is not pinned runs from it, along the trench if they are in one. So pin them first: a machine gun that fires at a trench, and a grenade into it. Without an order your squads throw only at those who cannot get away, which are pinned squads, people in a bunker whom they can reach through a slit, and creatures that come running. Nobody throws where it would hurt your own side, and vehicles do not notice it.
- A red ring that closes in is a grenade of the enemy beside your people. They run from it by themselves, unless they are pinned or have a gun that is set up.
- Squads that are shot at or have lost many people should fall back, with Y. They get up at once, even when they are pinned down, run to your edge of the map and do not shoot on the way. There the wounded are treated and new people come, one every 8 seconds, and a drone in 15. Nobody comes within 5 seconds of a shot, or with a known enemy within 40 metres. At most 24 come in a battle for all of your squads together, and the place says how many are left. Send them between two attacks if you can, because the others have to hold without them. Creatures run faster than your people do: from those, stand and fight.
- Vehicles do not mend by themselves. Right-click on one with engineers selected, and they repair it: a tank with a third of its health is whole again in about 40 seconds. They work under fire as well, but not while they are pinned down, so drive it out of the fight first.
- Machine guns and mortars have to be set up before they fire, and packed up before their team can leave. A ring over the gun shows how far that is. Under heavy fire, or with an enemy close by, packing goes three times as fast. Hold V to see the arc that a selected machine gun covers.
- A machine gun team is two people and a drone with the ammunition. The second person has a rifle, and takes over the gun if the first one falls. Without the drone the gun takes one and a half times as long to reload. Without its people the drone shuts down.
- Send machine guns to the edge of a trench, a ruin or a wreck. They rest on it, are ready sooner and hit more often. The preview marks that edge with a short bar.
- Units that fight get better. After 45 seconds in fights a unit is experienced and hits a fifth more often, and after two minutes it is a veteran and hits two fifths more often. One or two stripes beside its health, on its portrait and at its group show that. It belongs to the unit, so a veteran squad of two people is still one. New people have not learned anything yet, and it is shared out over all of them. The enemy's units learn as well. Creatures learn in another way, all of them together (see "A match"). Hold H to see it of everybody in sight.

`?scenario=gap-held` is the same battle with a scripted player who digs in. It is there for the tests, and shows one way to do it.

## A match

You are in the south, and the computer is in the north. Whoever loses the main building has lost: the command post of the Regulars, the hive of the swarm, or the headquarters of the mining guild. On the start screen you choose your side and the one against you, below the name "Skirmish". The arrow keys Left and Right change yours, and with Shift the other one. Nobody plays against their own side, and the computer plays the guild only against the Regulars so far.

If you choose "Watch" instead of "Play", the computer plays both sides. You see everything, but each side still only knows what it has seen itself. How both of them stand is above the minimap, and + and − set the speed.

- **Supplies pay for everything.** What you have, what comes in every minute and how many people you have stand above the minimap. If something costs too much, it says there how much is missing and when you will have it. The command post brings a little, and each of the seven points on the map brings more. Supplies come in for as long as you hold a point, whether anybody is there or not.
- **To take a point,** have your own people inside its ring for ten seconds, with no enemy there. Over each point is a sign: a pale crate is yours, a red one with a fang is theirs, and an empty hexagon is nobody's. The minimap has the same signs. The ring and the rim of the sign fill up while somebody takes it. Point at a ring, or hold H, to see what a point is called and what it brings. Vehicles alone cannot take one, but they keep the enemy from it. When a match is over, you see how many points each of you had at any time.
- **To train units,** click on a building of yours. The buttons at the bottom, or the keys R and T and so on, put a unit into its queue, which holds five. The price is due at once. The first place fills up until the unit is ready. A click on a place in the queue cancels it, or Delete the last one, and you get everything back. Above the buttons are all kinds of buildings that train somebody, with how many wait in each. With Shift it is up to five at once. Right-click on the ground to choose where new units go. A double click chooses all buildings of that kind, wherever they are, and each unit is then trained where the queue is over soonest. Tab does the same with the next kind of building, also if none is chosen yet.
- **To build,** select engineers and press B as always. Each building shows its price, and one that you cannot pay yet shows how long that will take. Some need another one first: the motor pool needs barracks, and both the tank works and the drone hangar need a motor pool. An arrow leads from one to the next, and what you cannot build yet is pale. The barracks train infantry and missile teams, the motor pool scout cars, the tank works tanks and the drone hangar gun drones. A sentry gun and a gun pit shoot by themselves, see below. The other buildings are not part of a match yet. If you lose a building, you keep the units it has trained, but get no more of them.
- **Gun drones** come three to a flight. They hover over trenches, wire and mines, and no blade or mortar shell reaches them. Send them at mortars, charge throwers and packs. Rifles, hands and the spikes of a nest bring them down fast.
- **Defences** need nobody inside and shoot at whoever comes close. A sentry gun is quick to build and stops a pack of creatures or a squad, but tanks shell it from further away. A gun pit stops a tank or a breaker, but creatures run past its slow gun. Packs get at both as soon as there are two of them, so put people beside them. The mining guild has a rivet tower, which is like a sentry gun and shoots over walls. While you place one, a circle shows how far it shoots.
- **To tear down an enemy building,** right-click on it with tanks, missile teams, mortars or scout cars. Rifles and machine guns do nothing to a hive, and the sign beside the mouse says so: "No effect on its walls". Both the hive and the nests shoot bone spikes at everybody up to 60 metres away. One or two squads of riflemen die there, and three take a nest. A machine gun can stand further away than the spikes reach, but needs more than half a minute for a nest. Tanks do not notice the spikes. Those who are sent together go as a group. Whoever is there first stops 65 metres away, and the panel says that they wait for the others, until the last one has come or somebody shoots at them. A second click sends each as fast as it can. Whoever has nobody to shoot at fires at buildings in range by themselves.
- **With the swarm,** the hive trains carver packs, brood carriers and breakers. A breaker is one big creature with hammers. It breaks tanks, bunkers and other buildings, which blades hardly scratch, but it is slow to kill people, so send packs with it. They let it walk a little ahead. The hive can only train one while you have two nests that are grown. To grow a nest, select a brood carrier, press B and click where it is to be. With two nests that are grown, it can also turn into a larder, which trains slingers: press B and then the key below the larder. The carrier goes there, sits down and turns into it, and the nest then grows by itself, pod by pod, and trains more packs. Once it is grown it shoots spikes by itself, as the hive does. That keeps single squads away, but not a tank or a machine gun, so keep some packs beside it. A circle on the ground shows how far it shoots while you place it and when you click on it. The swarm tears buildings down with its blades. It cannot dig, build cover or fall back, so there are no buttons for that. A slinger is one large creature that throws bone lances 60 metres far, over your own packs and over sandbags. It stays behind the packs and does not run at anybody. It is good against machine guns and other soldiers whom your packs keep busy. Keep it away from mortars and tanks. A pack without orders goes for whoever shoots at it, or at a unit or building close to it, and comes back afterwards. It goes no further than 80 metres, and stays where it is if you cannot see who shoots. After Stop it holds its place until its next order.
- **Latchers** come from a nest, four at a time. They run up to a tank or another machine, climb on it and cut it open where its armour is thin, and the machine cannot shoot at those on its own back. Two packs of them take a tank that is alone. Whoever has rifles or a machine gun can shoot them off, so with one squad beside it the tank is safe. Tanks, launchers and mortars do not fire at them there, since the shell would hit your own machine too. In a fight with people they lose to any squad, and gun drones are out of their reach.
- **The swarm digs tunnels.** Once you have a nest, the hive can train a delver: one large creature that does not fight. Select it, press B and click where a tunnel mouth is to be. It digs the first one from above. For the next one it goes down at the nearest mouth, digs its way there where nobody sees it, and opens it from below. Everybody can see that mouth then, and shoot at it. Right-click on a mouth with creatures selected, and they go in at the nearest one and come out at that one. If they are at that one already, they come out at the newest of the others. On the way nobody sees them or hits them, and they are faster than above, whatever is in between. They go in and come out one after another, so a mouth is a bad place to fight. All mouths belong together, and you can have as many as you can pay. If the one falls where they were to come out, they turn to another one. Send the new creatures of a hive or a nest to a mouth, and they go through on their own.
- **The whole swarm learns together.** What any creature lives through in fights counts for all of them, also after its death. After about four minutes the swarm is toughened and shrugs off one hit in ten, and much later it is hardened and shrugs off one in five. That goes for everybody who is there and everybody who hatches later, and they have stripes for it like experienced soldiers. How far it is to the next level stands beside your supplies. Whoever fights more gets there sooner. The computer's swarm learns as well.
- **With the mining guild,** you have few people, and slow ones, but they are hard to stop. All of them have to get close. The headquarters trains riggers, who build and repair. The shift house trains hands, drillers and charge throwers. The conversion yard needs a shift house first, and trains haulers, roadheaders and rod guns. A rod gun shoots a drill rod through any armour from 70 metres away. It has to stop and put down its feet first, shoots every eight seconds at one target, and is lost once infantry or packs get to it. The crusher needs a conversion yard, and trains walkers. A walker steps over trenches and sandbags, and its hammer hits everybody around the spot, also in a trench, but none of your own. It is good against packs and squads in trenches, and bad against launchers, tanks and breakers. A bolt from a hand kills a soldier, but against many carvers it is slow, and it does nothing to a hive, a command post or a headquarters. Send drillers and roadheaders at a bunker or a building with a right-click: they go right up to it and open it. Send hands along with them, and they stay a few metres behind. Hands walk through the fire of rifles, but beware of machine guns. The roadheader fires its short gun on the way. A charge thrower throws over walls and into trenches, half as far as a mortar. The guild digs no trenches and has no bunkers. The cage of the shift house goes down while somebody is trained there, and the crane of the yard moves while a machine is made.
- **You can have 150 people,** with vehicles and drones counted as one each. The swarm can have 230 and the guild 130.

The swarm takes the points on its side first, and its first attack comes after about three minutes. From then on it attacks every minute and a half at the latest, from several sides once it is large, and grows nests beside its points. Once it has seen a tank or a bunker, and after four minutes in any case, it trains breakers as well, for as long as it has two nests. Two missile teams stop one with their launchers. Rifles do nothing to it from the front. Once it has seen a tank, it also sends latchers. After five minutes it also starts to dig a tunnel to your base, and a part of each attack comes out there. An alert tells you when a mouth opens close to one of your buildings. Tear it down with a right-click. Against the guild it plays differently: it goes for points everywhere from the beginning, but not where it has seen many of you, and sends its first attack after four minutes. The Regulars want barracks first, and tanks later. Their first attack can be at your hive after three minutes if you leave them alone, and much later if you keep them busy at home. The guild takes the points on its side, and can come with hands, drillers and machines after four minutes. If you take most of the points, it comes for them earlier, and with several squads at once. Its riggers repair what you have damaged, unless you stay. If that is too much, choose "Easier" beside "Level" on the start screen. The computer then comes later, sends fewer at once, keeps a smaller army, trains no gun drones, slingers, latchers, walkers or rod guns, builds no guns that shoot by themselves, and digs no tunnels.

If you win too often, choose "Harder". The computer then has no more than on "Normal", but does more with it. It loses fewer units one by one: it goes for a point only with at least as many as it knows of there, or else somewhere else, and it attacks your base with more at once, so its first attack can come later. Its swarm and its guild also want the middle of the map much sooner. Only if you play the guild it is different. The Regulars then train many machine guns and few riflemen, which is bad for hands, but a roadheader does not mind it. The packs of the swarm hold on to their points when others need help far away. On every level it plays by the same rules as you: it pays the same prices, sees only what its units see, and gets nothing as a present.

## Controls

| Input | What it does |
| --- | --- |
| W, A, S and D, the arrow keys, or the pointer at a screen edge | Move the camera |
| Drag with the right button, with nobody selected | Move the camera, as if pulling the ground along |
| Q and E, or drag with the middle button | Turn the camera |
| Wheel | Zoom |
| Click on the minimap, or drag over it | Move the camera there. After F, or after a click on Move or Patrol, a click gives that order there |
| Right-click on the minimap | Send the selected units there. With Shift, after the orders already given |
| C, or a click on the line of an alert | Move the camera to where the last alert came from. C again goes to the one before |
| P | Move the camera to the post |
| Shift with U, I or O | Save the view, with its direction and zoom. Three can be saved, until the next battle |
| U, I and O | Go back to a saved view. The minimap shows the letters where they are |
| Click, or drag a box | Select your units |
| Click on a portrait | Select only that unit, or all units of that kind if they are put together. With Shift, leave it out. A double click also moves the camera there |
| Shift with a click or box | Add to the selection. A click on a selected unit removes it |
| Double-click | Select all units of that type on screen |
| Shift and 1 to 9 | Save the selection as a group |
| 1 to 9, or a click on the group at the left | Select a group. Twice in a row also moves the camera there |
| Tap Ctrl, or rest the mouse on the numbers at the left | Show the groups in full. After a tap that lasts for four seconds, and a second tap ends it |
| G | Select everybody who fights, without engineers and without those in a bunker. Again: without those in trenches or at guns that are set up |
| Tab | With several kinds selected, pick out one of them, then the next. Shift and Tab goes back. The buttons for digging and building are then for that kind only |
| Hold H | Show the health, the stripes and the group numbers of everybody |
| . (full stop), or a click on the mark for idle builders | Select the next engineers or brood carriers who have nothing to do, and move the camera there |
| Right-click | Move. Several units go together, as fast as the slowest of them. With Shift, after the orders already given |
| Right-click twice on the same place | Each goes there as fast as it can. The same after F with two clicks of the left button, and on the minimap |
| Drag with the right button | Move to where the drag began, and look the way of the drag. An arrow and marks on the ground show where each one will stand. A vehicle that is sent back, but is to go on looking ahead, drives there backwards. With Shift, after the orders already given |
| Right-click on an enemy | Attack that unit. The route ends with a red arrowhead where they will stop and open fire, and a red sight lies around the enemy |
| F, then click | Attack-move: stop to fight whoever they meet on the way. Drag to choose which way they look there |
| J, then click | Patrol: go back and forth between here and there until another order, and fight whoever they meet. With Shift, one more point for each click, and they come back over all of them. The route shows while they are selected |
| N, then click on one of your units | Guard it: stand around it, go where it goes and shoot first at what threatens it. That ends when it is lost. The sign beside the mouse names the unit, and four arcs lie around it while its guards are selected |
| Z, then click | Fire at a place, whether anybody is seen there or not, until the next order. For mortars, tanks and missile teams. The inner ring is where the shells land, and the dashed one is how far they do harm. With Shift, after the orders already given |
| Z, then click, with rifle squads selected | Throw a grenade there. The nearest squad that has one does it. The small ring is as wide as its blast, and the dashed one is how far they can throw. Both are red if nobody can. If a mortar, a tank or a missile team is selected too, Z is for those. Tab picks out the rifle squads |
| R, then click | Lay smoke across the way there, with rifle squads or mortars selected. Drag to turn it. The nearest unit that is ready does it. The sign beside the mouse says if it is too far away, or how long they still have to wait. With Shift, after the orders already given, and the tool stays for the next one |
| X | Stop |
| Y | Fall back to your edge of the map. Vehicles drive there and go on shooting. Any other order ends it. With Shift, choose another place with a click, for everybody who falls back from then on, and Shift and Y twice is the edge again. New people come only to the edge |
| V, held | Show on the ground how far the selected units can shoot. Over a portrait, a kind in the next wave or an order, open its card at once |
| T, then click | Plan a trench, with engineers selected. The first click sets its start and each further one a corner or the end. Red crosses mark what cannot be dug, or not yet |
| Enter | Dig the planned trench. With Shift, after the orders already given. Engineers in a trench that it joins dig on from in there |
| Right-click on an unfinished or damaged trench | Send the selected engineers to go on with it, or to dig it out again |
| Delete, over an unfinished trench | Give the plan up. What has been dug stays |
| B | Choose what to build, with engineers selected. The buildings take the place of the orders, and Tab shows the next group of them. B or Escape goes back to the orders. For a brood carrier the nest is chosen already, so a click puts it there. The key below the larder chooses that instead. A delver opens tunnel mouths and nothing else |
| The key below a building or a click on it, then press, drag and let go | Put it up there. Drag towards what it should face. Escape goes back to choosing. For a bunker, the amber outline shows what these engineers could shoot at from inside |
| Right-click on a bunker | The nearest infantry squad goes in. Engineers finish or mend it. If the enemy holds it, attack |
| Right-click on a tunnel mouth | The selected creatures go through the tunnel and come out there, or at the newest other mouth if they are at that one already. On one of the enemy: tear it down |
| Right-click on a damaged vehicle of yours | Engineers repair it, and go after it if it drives on. The hammer beside the mouse says how much of its health is left. With Shift, after the orders already given |
| Click on a bunker | Select your squad inside. Any order to move brings it out |
| Click on another building of yours, in a match | Choose it, to train units there. Escape lets go of it. A double click chooses all of that kind, and a click on one of them at the bottom only that one |
| Right-click on an enemy building, in a match | Tear it down, for those who have something that goes through its walls. The others go there and fight whoever they meet |
| Delete, over an unfinished building | Give it up |
| Escape | Take back the last piece of a planned trench, take back an order while dragging, put the current tool away, return to all kinds of the selected units, or clear the selection. When there is nothing of that left, open the menu |
| Space | Pause, and go on. Meanwhile the camera moves, and orders can be given and show at once. Leaving the tab pauses too |
| + and - | Faster and slower: half, normal, double and four times the speed. The mark at the top right shows it while it is not normal, and a click on it goes back |
| M | Sound off, and on again. The speaker at the top right opens a slider for the volume |
| The mark at the top right | Open the menu, like Escape: go on, start again (R), settings and keys (K) or leave (L) to the start screen. The battle stands still meanwhile. Starting again and leaving ask once more, as long as the battle is not over |
| K | Open the settings: volume, speed of the camera, whether the screen edges move it, speed of the battle, and all keys |

These are the keys at the beginning. Nearly all of them can be changed in the settings, with a click on the key there. If the new one is taken, the page says by what and offers to swap the two. The mouse, 1 to 9, Shift, Ctrl, the arrow keys and Escape stay as they are. The buttons and hints always show the key that is in use. The browser remembers all settings.

The minimap at the bottom right shows the ground, everybody on it, buildings and the post. The pale frame is what the camera sees. Ground that you see is lighter. Your units are pale, squads round and vehicles square, and amber while they are selected. Enemies are red arrowheads, and hollow ones are where enemies were lost out of sight. A red ring blinks around your units while they are being shot at. After F, or after a click on Move or Patrol, a click there sends the selected units to that place. All other tools stay in use, and the click moves the camera.

While V is held or an order is aimed, a pale outline on the ground goes round everything that the selected units can shoot at. An order is aimed after F or a click on Move, or while the right button is held. Then an amber outline shows how far they could shoot from where the mouse is. Below the sign beside the mouse is how far away that is from the nearest of them, and whether they can shoot that far. Units in a bunker shoot only where it has openings, and a machine gun only in its arc. A fainter ring round a mortar is where the enemy is too close for it. The minimap has the same outlines for as long as units are selected.

Lines above the minimap say what happens outside the screen: units under attack or lost, a building in danger, the enemy on the post, reinforcements, and engineers who have finished all their work. Each has a mark on the minimap, and four pale corners there are an ordinary alert. The important ones are red plates, and red diamonds with an exclamation mark on the minimap. A fight is reported once, and not again until it was quiet for half a minute. A line goes when you have looked at the place, and none goes during a pause.

Selected units stand at the bottom with a portrait, their health and what they are doing or suffering: idle, digging, building, falling back, under fire or pinned down. The drone of a machine gun team stands beside its two people, and an amber line says when it is lost and the gun is slow to reload. If there are too many for the row, they are put together by kind. The orders beside them can be clicked, and show their keys. The ones that nobody selected can carry out are crossed out, and the one for firing at a place is hidden.

Saved groups are at the left. Usually only their numbers are there, and clicks go to the ground behind them. In full, each shows what most of it is, how many units it has and what is left of their health. The number of a group that is being shot at is on a red tag. An amber arrow beside it means that some of the group should fall back: a squad that has lost half of its people, or a vehicle with half of its health. Below them is a mark while engineers have nothing to do.

Ctrl together with W closes the page. During a battle the browser asks first, if you have clicked on the page before, and the battle is paused. In Firefox, do not tap Ctrl while W is held down: that closes the page without a question.

Units that are sent somewhere together stay together and arrive together. Those ahead slow down until the others have caught up, but nobody waits for those who are pinned, stuck, fighting or far behind. If a wall or a wreck leaves somebody of a squad without any way, the others go on without them, and they follow as soon as there is one. A second ring round the marker on the ground means that each goes as fast as it can. When two vehicles meet where only one fits and cannot get past each other, one of them backs out and waits until the other is through.

Units show their health while they are selected or under the mouse. A squad's bar has one part for each soldier. The dim end of a part is a wound, and the black end of the bar is those who have died. The short part at the right of a machine gun team is its drone. The numbers beside it are the groups that the unit is in. A small sign above a squad has an arrow while it falls back. While new people come it says how many it has, such as "4 of 8", and a line below that grows until the next one is there. The mouse over a finished bunker shows two bars: the wide one with the small bunker beside it is the health of the bunker, and the one above it is that of the squad inside, with its name.

Nobody fires at a place that is too close or too far away, and the sign beside the mouse says so before the click. Nobody fires either while your own units are inside the dashed ring. The rings turn red then, and the line beside the portrait says who is in danger. They go on as soon as everybody has left. Fire at the middle of an empty bunker breaks its walls if the weapon is strong enough: a tank or a launcher is, and a mortar is not.

There are 17 kinds of buildings so far, in the groups Base, Army and Defence, and they are placeholders. Outside a match only the bunker, the sentry gun and the gun pit do something. The others stand in the way of shots, views and vehicles, and cost nothing but the time of the engineers. A player can have twelve of each kind. Sandbags, wire and mines are in the Defence group too, and are laid corner by corner like a trench. Sandbags give cover from either side, up to 120 m for each player. Wire slows people and creatures down, up to 60 m. Each player can have 12 mines, which go off under enemies and never under their own side. Yours have a white ring. Only engineers find those of the enemy, from 9 metres away, and from then on they have a red ring for you and your units go round them. Shells clear them. In `hold-the-gap` there are only the bunker, sandbags, wire and mines.

With units selected, a sign beside the mouse shows what a click will do: move, attack, attack-move, go into a bunker, build, repair or dig. "No way there" means that they cannot get there and will stop as near as they can. Over an enemy, a shot at an armour plate shows how well the selected units can hurt him. If it goes through, they do well. If it gets stuck, they do little, and if it bounces off, nothing at all. The best of them counts, and so does the side that a vehicle turns to them.

Every unfinished trench and building of yours has a ring above it that fills up as the work goes on. The hammer and the spade beside the mouse also say how far it has come. A trench that shells have broken or partly filled with earth has no ring, but the spade shows there too.

Engineers who have finished a building or a trench go on by themselves to whatever else is unfinished within 40 metres of where you sent them. Those you sent to repair a building or a trench go on to other damaged ones. They keep away from work that is under fire until it is quiet. To make them stay where they are, press X or move them.

Your vehicles and soldiers make way by themselves when engineers arrive to build where they stand, and vehicles do for a trench too. While you plan, a line beside the mouse says if somebody is in the way, and whether they will move. Nothing can be built on an enemy, on a wreck or on a vehicle that has no way out. A trench can be planned there, but the part below them has to wait. If something is in the way that you have not seen, nobody tells you: the engineers go there, and leave out what cannot be dug or built once somebody sees it. If engineers cannot go on because of somebody, the line beside their portrait says who it is, and the hammer or spade above the work turns red.

With infantry selected, dots at the cursor show where each soldier would take position. The greener and fuller the dot, the better the cover. Soldiers who were told which way to look seek cover against that side, and machine guns are set up facing it.

In the sandbox, a choice at the upper left puts shells and units of either side on the field with a click, until Escape or "Nothing" ends it. Creatures attack as soon as they land. The sandbox starts without fog of war, and a tick beside the choice turns it on.

Development builds have a panel below the mark for the menu, with numbers and overlays.

In development builds, `window.rts` in the browser console loads scenarios, pauses, steps, sends commands, moves the camera, and reads state, the alerts and what is being heard.

## Sounds

There is sound from the first click or key on, because browsers do not allow it earlier. The browser remembers the volume.

All sounds were generated for this game on Comfy Cloud, with ElevenLabs Sound Effects v3, Pika SFX and Mirelo SFX 2.0. `web/src/audio/sounds/sources.json` says for each which model made it, from which words, and which part of the recording it is. `scripts/prepare-sounds.sh` cuts them from the recordings, which are not in the repository.
