//! Thin WASM bindings. The browser worker and the Node test runner both use
//! these exports, and the module imports nothing from its host.
//!
//! Text goes in through one shared input buffer: the host calls `input`,
//! copies UTF-8 bytes to the returned address, then calls the export that
//! consumes them. Results come back through one shared output buffer. The
//! host must copy it before the next call.

use serde_json::{Value, json};
use sim::TICK_RATE;
use sim::armour::Side;
use sim::command::{Action, Command, PlayerId};
use sim::data::{GameData, UnitKind};
use sim::effect::Effect;
use sim::experience::Together;
use sim::fx::{Fx, Vec2};
use sim::known::KnownGround;
use sim::merit::{self, Catch, Target, What};
use sim::query::{Query, answer};
use sim::session::Session;
use sim::sides::Goal;
use sim::snapshot::{Sight, read_eyes, read_terrain, write_eyes, write_snapshot, write_terrain};
use sim::structure::{Gun, Site};
use sim::terrain::Terrain;
use sim::trench::LineKind;
use sim::view::View;
use sim::world::{World, places_in};
use std::cell::RefCell;

#[derive(Default)]
struct Host {
    session: Option<Session>,
    /// The battle is paused. What is ordered shows at once.
    still: bool,
    input: Vec<u8>,
    text: String,
    snapshot: Vec<i32>,
    terrain: Vec<i32>,
    /// Version of each terrain chunk the host already has.
    terrain_seen: Vec<u32>,
    answer: Vec<i32>,
    /// See `ground`.
    ground: Option<KnownGround>,
    eyes: Vec<i32>,
    picture: Vec<u8>,
}

thread_local! {
    static HOST: RefCell<Host> = RefCell::default();
}

/// Kept apart from `HOST`, which may be borrowed when a panic happens.
static PANIC: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

fn with<R>(f: impl FnOnce(&mut Host) -> R) -> R {
    HOST.with_borrow_mut(f)
}

impl Host {
    fn input_text(&self, from: usize, to: usize) -> Result<&str, String> {
        let bytes = self.input.get(from..to).ok_or("input range")?;
        std::str::from_utf8(bytes).map_err(|e| e.to_string())
    }

    fn session(&mut self) -> &mut Session {
        self.session.as_mut().expect("no scenario loaded")
    }

    /// The world to show, which is not always the one that goes on.
    fn shown(&mut self) -> (&World, Option<&View>) {
        let still = self.still;
        self.session().shown(still)
    }

    /// The input as numbers.
    fn input_words(&self) -> Vec<i32> {
        let (words, _) = self.input.as_chunks();
        words.iter().map(|&word| i32::from_le_bytes(word)).collect()
    }

    fn ground(&mut self) -> &mut KnownGround {
        self.ground.as_mut().expect("no ground")
    }

    /// Stores an error for the host to read. Returns 1 for success, 0 for failure.
    fn finish(&mut self, result: Result<(), String>) -> u32 {
        self.text = result.as_ref().err().cloned().unwrap_or_default();
        u32::from(result.is_ok())
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn init() {
    std::panic::set_hook(Box::new(|info| {
        if let Ok(mut message) = PANIC.lock() {
            *message = info.to_string();
        }
    }));
}

#[unsafe(no_mangle)]
pub extern "C" fn panic_ptr() -> *const u8 {
    PANIC.lock().map_or(std::ptr::null(), |m| m.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn panic_len() -> usize {
    PANIC.lock().map_or(0, |m| m.len())
}

#[unsafe(no_mangle)]
pub extern "C" fn input(len: usize) -> *mut u8 {
    with(|h| {
        h.input.clear();
        h.input.resize(len, 0);
        h.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn text_ptr() -> *const u8 {
    with(|h| h.text.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn text_len() -> usize {
    with(|h| h.text.len())
}

/// Input: game data JSON, then scenario JSON starting at `split`.
/// The scenario's own seed is used unless `override_seed` is 1.
#[unsafe(no_mangle)]
pub extern "C" fn load(split: usize, len: usize, override_seed: u32, seed: u64) -> u32 {
    with(|h| {
        let result = (|| {
            let (data, scenario) = (h.input_text(0, split)?, h.input_text(split, len)?);
            Session::from_json(data, scenario, (override_seed == 1).then_some(seed))
        })();
        let result = result.map(|session| {
            h.session = Some(session);
            h.terrain_seen.clear();
        });
        h.finish(result)
    })
}

/// From now on snapshots, events and answers contain only what this player can
/// know. Call it right after `load`.
#[unsafe(no_mangle)]
pub extern "C" fn watch_as(player: u8) {
    with(|h| h.session().watch_as(PlayerId(player)));
}

/// Input: one action as JSON. It is stamped with the next tick to run.
#[unsafe(no_mangle)]
pub extern "C" fn command(len: usize, player: u8) -> u32 {
    with(|h| {
        let action = h
            .input_text(0, len)
            .and_then(|t| serde_json::from_str::<Action>(t).map_err(|e| e.to_string()));
        let result = action.and_then(|action| {
            let session = h.session();
            session.submit(Command {
                tick: session.world().tick(),
                player: PlayerId(player),
                action,
            })
        });
        h.finish(result)
    })
}

/// Says whether the battle is paused. Snapshots and answers then already
/// contain what was ordered for the next tick. The battle itself does not.
#[unsafe(no_mangle)]
pub extern "C" fn stand_still(on: u32) {
    with(|h| h.still = on == 1);
}

#[unsafe(no_mangle)]
pub extern "C" fn step(ticks: u32) {
    with(|h| h.session().run(ticks));
}

#[unsafe(no_mangle)]
pub extern "C" fn tick() -> u32 {
    with(|h| h.session().world().tick())
}

/// Writes the renderer snapshot. Returns its length in 32-bit words.
#[unsafe(no_mangle)]
pub extern "C" fn snapshot() -> usize {
    with(|h| {
        let mut out = std::mem::take(&mut h.snapshot);
        let events = h.session().take_events();
        let (world, view) = h.shown();
        write_snapshot(world, view, &events, &mut out);
        h.snapshot = out;
        h.snapshot.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn snapshot_ptr() -> *const i32 {
    with(|h| h.snapshot.as_ptr())
}

/// Writes the terrain chunks that changed since the last call. The first call
/// after `load` writes all of them. Returns the length in 32-bit words, or 0
/// if nothing changed.
#[unsafe(no_mangle)]
pub extern "C" fn terrain() -> usize {
    with(|h| {
        let session = h.session.as_ref().expect("no scenario loaded");
        let ground = session.world().terrain();
        match write_terrain(ground, &mut h.terrain_seen, &mut h.terrain) {
            0 => 0,
            _ => h.terrain.len(),
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn terrain_ptr() -> *const i32 {
    with(|h| h.terrain.as_ptr())
}

/// Writes the ground as it is on the map, in the format of `terrain`. That is
/// what everybody knows of it when the battle begins.
#[unsafe(no_mangle)]
pub extern "C" fn map() -> usize {
    with(|h| {
        let session = h.session.as_ref().expect("no scenario loaded");
        write_terrain(session.map(), &mut Vec::new(), &mut h.terrain);
        h.terrain.len()
    })
}

/// Writes what `look` needs for the player of `watch_as`, or to see all of the
/// ground without one. Returns its length in 32-bit words.
#[unsafe(no_mangle)]
pub extern "C" fn eyes() -> usize {
    with(|h| {
        let mut out = std::mem::take(&mut h.eyes);
        let (world, view) = h.shown();
        write_eyes(world, view, &mut out);
        h.eyes = out;
        h.eyes.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn eyes_ptr() -> *const i32 {
    with(|h| h.eyes.as_ptr())
}

/// To look at the ground takes longer than a tick should. So another instance of
/// this module does it, on another thread. It knows no battle, but gets from the
/// first one what `map`, `terrain` and `eyes` have written.
///
/// Input: the map. This begins another battle.
#[unsafe(no_mangle)]
pub extern "C" fn begin_ground() -> u32 {
    with(|h| {
        let mut map = Terrain::flat(sim::terrain::CHUNK);
        let result = read_terrain(&h.input_words(), &mut map);
        h.ground = Some(KnownGround::new(map));
        h.terrain_seen.clear();
        h.finish(result)
    })
}

/// Input: what `terrain` has written.
#[unsafe(no_mangle)]
pub extern "C" fn change_ground() -> u32 {
    with(|h| {
        let words = h.input_words();
        let result = read_terrain(&words, h.ground().terrain_mut());
        h.ground().update();
        h.finish(result)
    })
}

/// Input: what `eyes` has written.
#[unsafe(no_mangle)]
pub extern "C" fn look() -> u32 {
    with(|h| {
        let eyes = read_eyes(&h.input_words()).ok_or_else(|| String::from("no eyes"));
        let result = eyes.map(|Sight { eyes, met, smoke }| {
            h.ground().fill(smoke);
            h.ground().look(eyes.as_deref(), &met);
        });
        h.finish(result)
    })
}

/// The same as `terrain`, but for the ground as the player knows it.
#[unsafe(no_mangle)]
pub extern "C" fn known_terrain() -> usize {
    with(|h| {
        let ground = h.ground.as_ref().expect("no ground");
        match write_terrain(ground.known(), &mut h.terrain_seen, &mut h.terrain) {
            0 => 0,
            _ => h.terrain.len(),
        }
    })
}

/// Writes how well each cell is seen. See `KnownGround::picture`. Returns the
/// length in bytes.
#[unsafe(no_mangle)]
pub extern "C" fn picture() -> usize {
    with(|h| {
        let mut out = std::mem::take(&mut h.picture);
        h.ground().picture(&mut out);
        h.picture = out;
        h.picture.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn picture_ptr() -> *const u8 {
    with(|h| h.picture.as_ptr())
}

/// Input: a `Query` as JSON. Returns 1 if it was understood. The answer is then
/// at `answer_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn query(len: usize) -> u32 {
    with(|h| {
        let query = h
            .input_text(0, len)
            .and_then(|t| serde_json::from_str::<Query>(t).map_err(|e| e.to_string()));
        let result = query.map(|query| {
            let mut out = std::mem::take(&mut h.answer);
            let (world, view) = h.shown();
            answer(world, view, &query, &mut out);
            h.answer = out;
        });
        h.finish(result)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn answer_ptr() -> *const i32 {
    with(|h| h.answer.as_ptr())
}

/// In 32-bit words.
#[unsafe(no_mangle)]
pub extern "C" fn answer_len() -> usize {
    with(|h| h.answer.len())
}

/// Puts the run report in the text buffer as JSON.
#[unsafe(no_mangle)]
pub extern "C" fn report() {
    with(|h| {
        let report = h.session().report();
        h.text = serde_json::to_string(&report).expect("a report always serialises");
    });
}

/// Puts a replay of everything so far in the text buffer as JSON.
#[unsafe(no_mangle)]
pub extern "C" fn replay() {
    with(|h| h.text = h.session().replay_json());
}

/// Puts the current state hash in the text buffer as hex.
#[unsafe(no_mangle)]
pub extern "C" fn hash() {
    with(|h| h.text = format!("{:016x}", h.session().hash()));
}

fn about_unit(data: &GameData, unit: &UnitKind) -> Value {
    let carried = unit.weapons.chunk_by(|a, b| a == b);
    let mut carried: Vec<_> = carried.map(|some| (some[0], some.len())).collect();
    carried.extend(
        unit.beside
            .0
            .map(|weapon| (weapon, usize::from(unit.members))),
    );
    let armour = [Side::Front, Side::Flank, Side::Back].map(|side| unit.armour.at(side));
    json!({
        "name": unit.name,
        "about": unit.about.0,
        "radius_cm": unit.radius.to_cm(),
        "digs": unit.digs_per_tick > Fx::ZERO,
        "uses_cover": unit.uses_cover,
        "members": unit.members,
        "companion": unit.companion.0.as_ref().map(|it| it.kind),
        "unfed_reload_percent": unit.companion.0.as_ref().map_or(100, |it| it.unfed_reload),
        "can_build": unit.can_build,
        "repairs": unit.repairs.0 > 0,
        "steers": unit.steers,
        "movement": data.classes()[usize::from(unit.movement)].name,
        "used_up": unit.is_used_up(),
        "only_in_matches": unit.only_in_matches.0,
        "falls_back": unit.falls_back.0,
        "answers_fire": unit.answers.0.is_some(),
        "can_garrison": unit.can_garrison,
        "uses_tunnels": unit.uses_tunnels.0,
        "digs_tunnels": unit.digs_tunnels.0,
        "fires_at_places": unit.weapons.iter().any(|&w| data.weapon(w).at_places.0),
        "smoke": unit.smoke.0.is_some(),
        "grenades": unit.grenades.0.map(|grenades| {
            let weapon = data.weapon(grenades.weapon);
            json!({
                "range_cm": weapon.range.to_cm(),
                "blast_cm": weapon.blast.map_or(0, |blast| blast.radius.to_cm()),
                "wait_s": grenades.wait / TICK_RATE as u32,
            })
        }),
        "sees_m": unit.sees.0,
        "charges_cm": unit.charge.to_cm(),
        "clings": unit.clings.0,
        "picks_harmless": unit.picks_harmless.0,
        "assault_percent": unit.assaults.0.map_or(0, |it| it.odds),
        "assault_low_percent": unit.assaults.0.map_or(100, |it| it.low),
        "learns": unit.learns.0,
        "armour": armour,
        "weapons": carried,
    })
}

fn effect_name(effect: Effect) -> &'static str {
    match effect {
        Effect::Nothing => "nothing",
        Effect::Little => "little",
        Effect::Well => "well",
    }
}

/// What a structure shoots with by itself, and what that does to each target.
fn about_gun(data: &GameData, gun: Gun, targets: &[Target]) -> Value {
    let weapon = data.weapon(gun.weapon);
    let [right, front] = gun.at.to_cm();
    let harms = targets
        .iter()
        .map(|target| merit::effect_on(data, weapon, &target.what).map(effect_name));
    json!({
        "weapon": gun.weapon,
        "at_cm": [right, front, gun.up_cm],
        "harms": harms.collect::<Vec<_>>(),
    })
}

fn about_target(target: &Target) -> Value {
    let by: Vec<_> = target
        .by
        .iter()
        .map(|merit| {
            let effect = effect_name(merit.effect);
            let catch = merit.catch.map(|catch| match catch {
                Catch::Only(Side::Back) => "only_back",
                Catch::Only(_) => "only_side",
                Catch::Better(Side::Back) => "better_back",
                Catch::Better(_) => "better_side",
                Catch::UpClose => "up_close",
            });
            json!({ "kind": merit.kind, "effect": effect, "catch": catch })
        })
        .collect();
    let (kinds, structure) = match &target.what {
        What::Units(kinds) => (kinds.as_slice(), None),
        What::Structure(id) => (&[][..], Some(id)),
    };
    json!({ "kinds": kinds, "structure": structure, "by": by })
}

/// The sides and the points of a match, with everything that does not change
/// while it goes on. Kinds are numbers, as everywhere else.
fn about_lessons(learns: &Together) -> Vec<Value> {
    let levels = learns.levels.iter().map(|level| {
        json!({
            "name": level.name.0,
            "after_s": level.after / TICK_RATE as u32,
            "hit_percent": level.hit_percent,
            "shrugs_off_percent": level.shrugs_off_percent,
        })
    });
    levels.collect()
}

fn about_match(session: &Session) -> Option<Value> {
    let (now, def) = (
        session.world().skirmish()?,
        session.scenario().skirmish.as_ref()?,
    );
    let sides = now
        .camps()
        .iter()
        .zip(&def.sides)
        .filter_map(|(camp, def)| {
            let side = session.world().side_of(camp.player)?;
            let needs = |goal: Goal| {
                let needs = side.needs_of(goal).iter();
                needs
                    .map(|need| json!({ "structure": need.kind, "count": need.count }))
                    .collect::<Vec<_>>()
            };
            let trains = side.trains().iter().map(|(kind, courses)| {
                let courses = courses.iter().map(|course| {
                    json!({
                        "unit": course.unit,
                        "supplies": course.supplies,
                        "seconds": course.ticks / TICK_RATE as u32,
                        "count": course.count,
                        "most": course.most.0,
                        "needs": needs(Goal::Unit(course.unit)),
                    })
                });
                json!({ "structure": kind, "units": courses.collect::<Vec<_>>() })
            });
            let builds = side.builds().iter();
            let builds = builds.map(|&(kind, price)| {
                json!({
                    "structure": kind,
                    "supplies": price,
                    "needs": needs(Goal::Structure(kind)),
                })
            });
            Some(json!({
                "player": camp.player,
                "side": side.name,
                "about": side.about.0,
                "computer": def.computer,
                "base_cm": camp.base.to_cm(),
                "main": side.main,
                "most_heads": side.most_heads,
                "builds": builds.collect::<Vec<_>>(),
                "trains": trains.collect::<Vec<_>>(),
                "learns": side.learns.0.as_ref().map(about_lessons),
            }))
        });
    let points = now.points().iter().zip(&def.points).map(|(point, def)| {
        json!({ "name": def.name, "at_cm": point.at.to_cm(), "income": point.income })
    });
    let rules = &session.world().data().sides().rules;
    Some(json!({
        "sides": sides.collect::<Vec<_>>(),
        "points": points.collect::<Vec<_>>(),
        "radius_cm": rules.radius_cm,
        "take_s": rules.take_s,
        "most_queued": rules.most_queued,
    }))
}

/// Puts what the renderer needs to know once per battle in the text buffer.
#[unsafe(no_mangle)]
pub extern "C" fn info() {
    with(|h| {
        let session = h.session();
        let data = session.world().data();
        let kinds: Vec<_> = data.units().iter().map(|u| about_unit(data, u)).collect();
        let targets = merit::targets(data);
        let weapons: Vec<_> = session
            .world()
            .data()
            .weapons()
            .iter()
            .map(|w| {
                serde_json::json!({
                    "name": w.name,
                    "range_cm": w.range.to_cm(),
                    "min_range_cm": w.min_range.to_cm(),
                    "arc_deg": w.arc_deg.0,
                    "blast_cm": w.blast.as_ref().map_or(0, |b| b.radius.to_cm()),
                    "melee": w.melee,
                    "spends_itself": w.spends_itself.0,
                    "at_places": w.at_places.0,
                    "lobs": w.lob.is_some(),
                    "setup_ms": i32::from(w.setup) * 1_000 / TICK_RATE,
                })
            })
            .collect();
        let structures: Vec<_> = session
            .world()
            .data()
            .structures()
            .iter()
            .enumerate()
            .map(|(id, s)| {
                let [half_width, half_depth] = s.half.to_cm();
                // To the right and to the front of its middle, then the way it
                // faces, which is also to the right and the front.
                let opening = |(at, way): (Vec2, Vec2)| {
                    let ([x, z], [right, front]) = (at.to_cm(), way.to_cm());
                    [x, z, right / 100, front / 100]
                };
                // The same for a structure in the middle of the map that faces north.
                let north = Site::new(Vec2::ZERO, Vec2::from_cm([0, -100]));
                let places = places_in(north, s).into_iter().map(|p| {
                    let [x, z] = p.to_cm();
                    [x, -z]
                });
                let razed_by = data.selectable().map(|(unit, _)| unit);
                let razed_by =
                    razed_by.filter(|&unit| session.world().kind_can_raze(unit, id as u8));
                serde_json::json!({
                    "name": s.name,
                    "about": s.about.0,
                    "may_build": session.world().may_build(id as u8),
                    "only_in_matches": s.only_in_matches.0,
                    "build_s": s.build_s.0,
                    "grows": s.grows(),
                    "tunnel": s.tunnel.0.is_some(),
                    "width_cm": half_width * 2,
                    "depth_cm": half_depth * 2,
                    "height_cm": s.height_cm,
                    "port_height_cm": s.port_height_cm,
                    "port_arc_deg": s.arc_deg,
                    "ports": s.ports().iter().copied().map(opening).collect::<Vec<_>>(),
                    "door": s.door().map(opening),
                    "places": places.collect::<Vec<_>>(),
                    "razed_by": razed_by.collect::<Vec<_>>(),
                    "gun": s.gun.0.map(|gun| about_gun(data, gun, &targets)),
                })
            })
            .collect();
        let lessons = &session.world().data().lessons().levels;
        let levels: Vec<_> = lessons
            .iter()
            .map(|l| {
                let after_s = l.after / TICK_RATE as u32;
                json!({ "name": l.name, "after_s": after_s, "hit_percent": l.hit_percent })
            })
            .collect();
        let laid = LineKind::ALL.into_iter();
        let laid = laid.filter(|&kind| session.world().may_lay(kind));
        let may_lay: Vec<_> = laid.map(LineKind::name).collect();
        h.text = serde_json::json!({
            "weapons": weapons,
            "levels": levels,
            "structures": structures,
            "may_lay": may_lay,
            "map_size_m": session.world().terrain().size(),
            "unit_kinds": kinds,
            "targets": targets.iter().map(about_target).collect::<Vec<_>>(),
            "sandbox": session.scenario().sandbox,
            "hold": session.scenario().hold,
            "skirmish": about_match(session),
            "briefing": session.scenario().briefing,
        })
        .to_string();
    });
}
