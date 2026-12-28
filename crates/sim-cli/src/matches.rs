//! The computer against itself in a match, over many seeds: who wins, how long
//! that takes, and whether anything stands still for long.

use crate::stand_in::StandIn;
use serde_json::{Value, json};
use sim::TICK_RATE;
use sim::command::{Command, PlayerId, UnitId};
use sim::data::GameData;
use sim::fx::Fx;
use sim::scenario::Scenario;
use sim::session::Session;
use sim::structure::StructureId;
use sim::world::{Camp, Entity, Event, Unit, World};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

/// How one of them went.
struct Played {
    seed: u64,
    /// Nobody if it did not end, or if they fell together.
    winner: Option<PlayerId>,
    over: bool,
    seconds: u32,
    /// The longest time in which nobody died and no point changed hands.
    lull: u32,
    /// The longest time in which a side had nobody who could take a point.
    helpless: u32,
    slowest_us: f64,
    /// Of everything at the end. Two versions that play alike have the same.
    hash: u64,
    /// When somebody first came close to each base, in seconds.
    visited: Vec<Option<u32>>,
    /// Heads and vehicles of each side at these minutes.
    grown: Vec<Vec<[usize; 2]>>,
    /// When each side reached each of its levels, if it learns together.
    learned: Vec<Vec<u32>>,
    /// Whose, of which kind, and for how many seconds it has been in fights.
    lives: Vec<(PlayerId, String, u32)>,
    report: Value,
}

/// When it looks how large the sides are, in minutes.
const LOOKS_AT: [u32; 4] = [5, 9, 13, 17];
/// Comes before the kind of unit that somebody trains and no other.
const ONLY: &str = "only=";
/// Whoever is this close to a base attacks it.
const AT_BASE_M: i32 = 40;
/// Whatever is not over by then has no end.
const MINUTES: u32 = 60;

pub fn play(data: &str, scenario: &str, options: &[&str]) -> Result<bool, String> {
    let (mut seeds, mut sides, mut quiet, mut trace) = (20, None, false, false);
    let (mut minutes, mut level) = (MINUTES, None);
    let mut scenario = Scenario::from_json(scenario)?;
    let mut options = options.iter();
    while let Some(option) = options.next() {
        match *option {
            "--quiet" => quiet = true,
            "--trace" => trace = true,
            "--seed" => {
                let first = options.next().and_then(|n| n.parse().ok());
                scenario.seed = first.ok_or("--seed needs a number")?;
            }
            "--seeds" => {
                let count = options.next().and_then(|n| n.parse().ok());
                seeds = count.ok_or("--seeds needs a number")?;
            }
            "--minutes" => {
                let most = options.next().and_then(|n| n.parse().ok());
                minutes = most.ok_or("--minutes needs a number")?;
            }
            "--sides" => sides = Some(options.next().ok_or("--sides needs names")?),
            "--level" => level = Some(options.next().ok_or("--level needs a name")?),
            other => return Err(format!("unknown option {other}")),
        }
    }
    scenario.ticks = minutes * 60 * TICK_RATE as u32;
    let data = GameData::from_json(data)?;
    let def = scenario.skirmish.as_mut().ok_or("this is no match")?;
    let names = sides.iter().flat_map(|names| names.split(','));
    let names: Vec<Option<&str>> = names
        .map(Some)
        .chain(std::iter::repeat_n(None, 9))
        .collect();
    let mut people = Vec::new();
    for (side, name) in def.sides.iter_mut().zip(names) {
        let (who, name) = match name.map(|name| name.split_once(':').unwrap_or((name, ""))) {
            Some((who @ ("nobody" | "person" | "careless" | "reader"), name)) => (who, name),
            Some((who, name)) if who.starts_with(ONLY) => (who, name),
            other => ("", other.map_or("", |(name, _)| name)),
        };
        side.computer = who.is_empty();
        if !name.is_empty() {
            name.clone_into(&mut side.side);
        }
        side.plays = level.filter(|_| side.computer).map(|&name| name.into());
        match who {
            "person" => people.push(StandIn::new(side.player)),
            "careless" => people.push(StandIn::careless(side.player)),
            "reader" => people.push(StandIn::reader(side.player, &data)),
            only if only.starts_with(ONLY) => {
                let kind = &only[ONLY.len()..];
                let trains = data.side(&side.side);
                let unit = data
                    .find_unit(kind)
                    .filter(|&unit| trains.is_some_and(|trains| trains.has(unit)))
                    .ok_or(format!("{} cannot train any {kind}", side.side))?;
                people.push(StandIn::only(side.player, unit));
            }
            _ => {}
        }
    }
    let (next, all) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    std::thread::scope(|scope| {
        for _ in 0..threads.min(seeds) {
            scope.spawn(|| {
                loop {
                    let n = next.fetch_add(1, Ordering::Relaxed);
                    if n >= seeds {
                        return;
                    }
                    let played =
                        play_one(&data, &scenario, &people, scenario.seed + n as u64, trace);
                    if let (Ok(played), false) = (&played, quiet) {
                        println!("{}", line(played));
                    }
                    all.lock().expect("no match panicked").push(played);
                }
            });
        }
    });
    let all = all.into_inner().expect("no match panicked");
    let all = all.into_iter().collect::<Result<Vec<_>, _>>()?;
    println!("{}", summary(&all));
    Ok(all.iter().all(|played| played.over))
}

fn play_one(
    data: &GameData,
    scenario: &Scenario,
    people: &[StandIn],
    seed: u64,
    trace: bool,
) -> Result<Played, String> {
    let mut people = people.to_vec();
    let mut session = Session::new(data, scenario.clone(), Some(seed))?;
    let (mut quiet_since, mut lull, mut helpless, mut slowest_us) = (0, 0, 0, 0.0_f64);
    let mut alone_since = Vec::new();
    let mut owners = Vec::new();
    let (mut visited, mut grown) = (Vec::new(), Vec::new());
    let mut learned: Vec<Vec<u32>> = Vec::new();
    for _ in 0..scenario.ticks {
        for person in &mut people {
            for action in person.orders(session.world()) {
                session.submit(Command {
                    tick: session.world().tick(),
                    player: person.player(),
                    action,
                })?;
            }
        }
        let start = std::time::Instant::now();
        session.step();
        slowest_us = slowest_us.max(start.elapsed().as_secs_f64() * 1e6);
        let world = session.world();
        let now = world.skirmish().ok_or("no match")?;
        let tick = world.tick();
        let owned: Vec<_> = now.points().iter().map(|point| point.owner).collect();
        let died = |event: &Event| matches!(event, Event::Death { .. } | Event::Collapse { .. });
        if owned != owners || world.events().iter().any(died) {
            (owners, quiet_since) = (owned, tick);
        }
        lull = lull.max(tick - quiet_since);
        alone_since.resize(now.camps().len(), tick);
        for (camp, since) in now.camps().iter().zip(&mut alone_since) {
            if has_people(world, camp.player) {
                *since = tick;
            }
            helpless = helpless.max(tick - *since);
        }
        visited.resize(now.camps().len(), None);
        for (camp, visited) in now.camps().iter().zip(&mut visited) {
            if visited.is_none() && tick.is_multiple_of(TICK_RATE as u32) {
                *visited = is_attacked(world, camp).then_some(tick / TICK_RATE as u32);
            }
        }
        learned.resize(now.camps().len(), Vec::new());
        for (camp, learned) in now.camps().iter().zip(&mut learned) {
            let (level, _) = world.level_of_side(camp.player).unwrap_or_default();
            learned.resize(usize::from(level), tick / TICK_RATE as u32);
        }
        if LOOKS_AT
            .iter()
            .any(|minute| tick == minute * 60 * TICK_RATE as u32)
        {
            let sizes = now.camps().iter();
            grown.push(sizes.map(|camp| size_of(world, camp.player)).collect());
        }
        if trace && tick.is_multiple_of(60 * TICK_RATE as u32) {
            print_minute(world);
        }
        if now.is_over() {
            break;
        }
    }
    let now = session.world().skirmish().ok_or("no match")?;
    let rate = TICK_RATE as u32;
    Ok(Played {
        seed,
        winner: now.winner(),
        over: now.is_over(),
        seconds: session.world().tick() / rate,
        lull: lull / rate,
        helpless: helpless / rate,
        slowest_us,
        hash: session.hash(),
        visited,
        grown,
        learned,
        lives: lives(session.world()),
        report: json!(session.report().skirmish),
    })
}

fn is_attacked(world: &World, camp: &Camp) -> bool {
    let near = Fx::from_int(AT_BASE_M);
    let mut all = world.entities().iter();
    all.any(|e| {
        let theirs = world.units()[usize::from(e.unit.0)].owner != camp.player;
        theirs && (e.pos - camp.base).length() <= near
    })
}

/// Everybody who fights, the dead included.
fn lives(world: &World) -> Vec<(PlayerId, String, u32)> {
    let data = world.data();
    let armed = |u: &&Unit| !data.unit(u.kind).weapons.is_empty();
    let all = world.units().iter().filter(armed);
    let life = |u: &Unit| {
        let seconds = world.time_in_fights(u.id) / TICK_RATE as u32;
        (u.owner, data.unit(u.kind).name.clone(), seconds)
    };
    all.map(life).collect()
}

fn size_of(world: &World, player: PlayerId) -> [usize; 2] {
    let mine = world.units().iter().filter(|u| u.owner == player);
    let vehicles = mine.filter(|u| !u.members.is_empty() && world.data().unit(u.kind).steers);
    [world.heads(player), vehicles.count()]
}

/// What each side has at this moment, in a line each.
fn print_minute(world: &World) {
    let Some(now) = world.skirmish() else {
        return;
    };
    for camp in now.camps() {
        let mut units = BTreeMap::new();
        let mine = world.units().iter().filter(|u| u.owner == camp.player);
        for unit in mine.filter(|u| !u.members.is_empty()) {
            let name = &world.data().unit(unit.kind).name;
            *units.entry(name.clone()).or_insert(0) += 1;
        }
        let mut buildings = BTreeMap::new();
        for s in world.structures().iter().filter(|s| s.owner == camp.player) {
            let name = &world.data().structure(s.kind).name;
            let percent = world.data().structure(s.kind).percent(s.health);
            let all: &mut Vec<i32> = buildings.entry(name.clone()).or_default();
            all.push(percent);
        }
        let mut at_base = BTreeMap::new();
        let near = |e: &&Entity| (e.pos - camp.base).length() <= Fx::from_int(AT_BASE_M);
        let near: BTreeSet<UnitId> = world
            .entities()
            .iter()
            .filter(near)
            .map(|e| e.unit)
            .collect();
        for unit in near.iter().map(|id| &world.units()[usize::from(id.0)]) {
            if unit.owner != camp.player {
                let name = &world.data().unit(unit.kind).name;
                *at_base.entry(name.clone()).or_insert(0) += 1;
            }
        }
        // What each building trains, those that stand still too.
        let own = |s: &StructureId| world.structures().iter().any(|b| b.id == *s && b.finished);
        let schools = now.schools().iter();
        let schools = schools.filter(|s| s.owner == camp.player && own(&s.structure));
        let queued: Vec<Vec<&str>> = schools
            .map(|s| {
                s.queue
                    .iter()
                    .map(|&unit| world.data().unit(unit).name.as_str())
                    .collect()
            })
            .collect();
        let points = now.points().iter();
        println!(
            "{}",
            json!({
                "minute": world.tick() / (60 * TICK_RATE as u32),
                "player": camp.player,
                "points": points.filter(|p| p.owner == Some(camp.player)).count(),
                "supplies": camp.supplies(),
                "spent": camp.spent,
                "heads": world.heads(camp.player),
                "units": units,
                "buildings": buildings,
                "queued": queued,
                "at_base": at_base,
            })
        );
    }
}

fn has_people(world: &World, player: PlayerId) -> bool {
    let mut mine = world.units().iter().filter(|u| u.owner == player);
    mine.any(|u| !u.members.is_empty() && world.data().unit(u.kind).takes_points.0)
}

fn line(played: &Played) -> Value {
    let sides = played.report["sides"].as_array().into_iter().flatten();
    let sides = sides.map(|side| {
        let points = side["points"].as_array().into_iter().flatten();
        let points: Vec<u64> = points.step_by(6).filter_map(Value::as_u64).collect();
        json!([
            side["side"],
            side["spent"],
            side["killed"],
            points.iter().map(u64::to_string).collect::<String>()
        ])
    });
    json!({
        "seed": played.seed,
        "winner": played.winner,
        "over": played.over,
        "time": format!("{}:{:02}", played.seconds / 60, played.seconds % 60),
        "lull_s": played.lull,
        "helpless_s": played.helpless,
        "at_base_s": played.visited,
        "heads_and_vehicles": played.grown,
        "slowest_us": played.slowest_us.round(),
        "hash": format!("{:016x}", played.hash),
        "sides_spent_killed_points_per_minute": sides.collect::<Vec<_>>(),
    })
}

fn sorted(numbers: impl Iterator<Item = usize>) -> Vec<usize> {
    let mut numbers: Vec<usize> = numbers.collect();
    numbers.sort_unstable();
    numbers
}

fn summary(all: &[Played]) -> Value {
    let mut minutes: Vec<f64> = all.iter().map(|p| f64::from(p.seconds) / 60.0).collect();
    minutes.sort_by(f64::total_cmp);
    let at = |share: f64| {
        let last = minutes.len().saturating_sub(1) as f64;
        minutes.get((last * share).round() as usize).copied()
    };
    let wins = |player: u8| {
        all.iter()
            .filter(|p| p.winner == Some(PlayerId(player)))
            .count()
    };
    let at_base = [0, 1].map(|side| {
        let at = all.iter().filter_map(|p| *p.visited.get(side)?);
        let at = sorted(at.map(|s| s as usize));
        [at.first().copied(), at.get(at.len() / 2).copied()]
    });
    let grown = LOOKS_AT.iter().enumerate().map(|(n, minute)| {
        let grown = || all.iter().filter_map(move |p| p.grown.get(n));
        let median = |side: usize, what: usize| {
            let sizes = sorted(grown().map(|sides| sides[side][what]));
            sizes.get(sizes.len() / 2).copied()
        };
        let sides = [0, 1].map(|side| [median(side, 0), median(side, 1)]);
        json!({ "minute": minute, "matches": grown().count(), "sides": sides })
    });
    let mut fights: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (player, kind, seconds) in all.iter().flat_map(|p| &p.lives) {
        let key = format!("{} {kind}", player.0);
        fights.entry(key).or_default().push(*seconds as usize);
    }
    let fights: BTreeMap<String, Value> = fights
        .into_iter()
        .map(|(key, seconds)| {
            let seconds = sorted(seconds.into_iter());
            let at = |tenths: usize| seconds[(seconds.len() - 1) * tenths / 10];
            let last = |least: usize| {
                let long = seconds.iter().filter(|&&s| s >= least).count();
                (long * 1_000 / seconds.len()) as f64 / 10.0
            };
            let spread = [at(1), at(5), at(9)];
            let count = seconds.len() / all.len().max(1);
            (key, json!({ "in_a_match": count, "10_50_90": spread, "percent_45_120": [last(45), last(120)] }))
        })
        .collect();
    // For each side and each level: in how many matches it got there, and when.
    let learned = [0, 1].map(|side| {
        let of = |p: &Played| p.learned.get(side).map_or(0, Vec::len);
        let levels = 0..all.iter().map(of).max().unwrap_or(0);
        let levels = levels.map(|level| {
            let at = all.iter().filter_map(|p| p.learned.get(side)?.get(level));
            let at = sorted(at.map(|&s| s as usize));
            let spread = [1, 5, 9].map(|tenths| at[(at.len() - 1) * tenths / 10]);
            json!({ "matches": at.len(), "after_s_10_50_90": spread })
        });
        levels.collect::<Vec<_>>()
    });
    json!({
        "levels_of_sides": learned,
        "seconds_in_fights": fights,
        "matches": all.len(),
        "wins": [wins(0), wins(1)],
        "without_an_end": all.iter().filter(|p| !p.over).count(),
        "fell_together": all.iter().filter(|p| p.over && p.winner.is_none()).count(),
        "minutes_least_10_50_90_most": [at(0.0), at(0.1), at(0.5), at(0.9), at(1.0)],
        "at_base_s_least_and_median": at_base,
        "heads_and_vehicles_in_the_middle": grown.collect::<Vec<_>>(),
        "longest_lull_s": all.iter().map(|p| p.lull).max(),
        "longest_helpless_s": all.iter().map(|p| p.helpless).max(),
    })
}
