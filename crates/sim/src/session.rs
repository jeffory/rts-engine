//! A running battle: the world, its command queue, its log and its hashes.
//! Native tools and the browser both drive the simulation through this.

use crate::attacker::THINK_TICKS;
use crate::chronicle::{Chronicle, MatchReport};
use crate::command::{Command, PlayerId};
use crate::commander::Commander;
use crate::data::GameData;
use crate::hash::state_hash;
use crate::map::MapDef;
use crate::scenario::{Assertion, Scenario};
use crate::terrain::Terrain;
use crate::view::View;
use crate::world::{Event, Outcome, World};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use core::cell::OnceCell;
use serde::{Deserialize, Serialize};

/// The state is hashed at tick 0 and then every this many ticks.
pub const HASH_INTERVAL: u32 = 100;

pub struct Session {
    scenario: Scenario,
    seed: u64,
    world: World,
    /// Keyed by tick, player, then submission order. Order between players
    /// therefore never depends on whose message arrived first.
    pending: BTreeMap<(u32, PlayerId, u32), Command>,
    submitted: u32,
    log: Vec<Command>,
    hashes: Vec<(u32, u64)>,
    /// What happened since `take_events`. Not part of the state.
    events: Vec<(u32, Event)>,
    /// Built when somebody asks for it. Not part of the state.
    map: OnceCell<Terrain>,
    /// Whose battle is shown. Without one everything is. Not part of the state.
    view: Option<View>,
    /// See `foresee`, with the tick and the number of commands it was made for.
    foreseen: Option<((u32, u32), World)>,
    /// Not part of the state.
    chronicle: Chronicle,
    /// Whoever the computer plays in a match. What they remember is not part of
    /// the state either, because their orders are in the log.
    commanders: Vec<Commander>,
}

/// More events than this are forgotten. Nobody is looking.
const MOST_EVENTS: usize = 4_096;

/// Initial state, seed and command log. The hashes let a replay be checked.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Replay {
    pub scenario: Scenario,
    pub seed: u64,
    pub ticks: u32,
    pub commands: Vec<Command>,
    pub hashes: Vec<(u32, String)>,
}

#[derive(Serialize)]
pub struct Report {
    pub scenario: String,
    pub seed: u64,
    pub tick: u32,
    pub passed: bool,
    /// Nothing if it goes on, or cannot be won.
    pub outcome: Option<Outcome>,
    pub players: Vec<PlayerReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skirmish: Option<MatchReport>,
    pub assertions: Vec<AssertionReport>,
    pub hashes: Vec<(u32, String)>,
}

#[derive(Serialize)]
pub struct PlayerReport {
    pub player: PlayerId,
    /// Everyone who has been on the map, late arrivals and new people included.
    pub started: u32,
    pub lost: u32,
}

#[derive(Serialize)]
pub struct AssertionReport {
    pub assertion: Assertion,
    pub passed: bool,
}

impl Session {
    pub fn from_json(data: &str, scenario: &str, seed: Option<u64>) -> Result<Session, String> {
        let data = GameData::from_json(data)?;
        Session::new(&data, Scenario::from_json(scenario)?, seed)
    }

    /// Uses the scenario's own seed unless another is given.
    pub fn new(data: &GameData, scenario: Scenario, seed: Option<u64>) -> Result<Session, String> {
        let seed = seed.unwrap_or(scenario.seed);
        let world = scenario.build(data, seed)?;
        let sides = scenario.skirmish.iter().flat_map(|def| &def.sides);
        let computers = sides.filter(|side| side.computer);
        let commanders = computers
            .map(|side| Commander::on_level(side.player, side.plays.clone()))
            .collect();
        let mut session = Session {
            hashes: alloc::vec![(0, state_hash(&world))],
            scenario,
            seed,
            world,
            pending: BTreeMap::new(),
            submitted: 0,
            log: Vec::new(),
            events: Vec::new(),
            map: OnceCell::new(),
            view: None,
            foreseen: None,
            chronicle: Chronicle::default(),
            commanders,
        };
        session.chronicle.watch(&session.world);
        for command in session.scenario.commands.clone() {
            session.submit(command)?;
        }
        Ok(session)
    }

    pub fn world(&self) -> &World {
        &self.world
    }

    pub fn hashes(&self) -> &[(u32, u64)] {
        &self.hashes
    }

    /// From now on events are only those that this player gets to know of.
    pub fn watch_as(&mut self, player: PlayerId) {
        let view = View::new(player, &self.world);
        self.view = Some(view.starting_with(&self.world, self.map()));
    }

    pub fn view(&self) -> Option<&View> {
        self.view.as_ref()
    }

    /// The ground as it was before anybody dug or built, which is what all sides
    /// know when the battle begins.
    pub fn map(&self) -> &Terrain {
        self.map.get_or_init(|| {
            let map = MapDef {
                trenches: Vec::new(),
                ..self.scenario.map.clone()
            };
            let map = map.build(self.world.data().maps());
            map.expect("it was built before, with trenches")
        })
    }

    /// What happened since the last time this was asked, each with its tick.
    pub fn take_events(&mut self) -> Vec<(u32, Event)> {
        core::mem::take(&mut self.events)
    }

    pub fn hash(&self) -> u64 {
        state_hash(&self.world)
    }

    /// The world as it is, but with everything that was ordered for the next
    /// tick, and with the way that everyone is about to take. It is for showing
    /// a battle that stands still. The real one gets its orders when it goes on.
    pub fn foresee(&mut self) -> &World {
        let now = self.world.tick();
        let ordered = || {
            self.pending
                .iter()
                .take_while(|((tick, ..), _)| *tick <= now)
        };
        if ordered().next().is_none() && !self.world.seeks_ways() {
            return &self.world;
        }
        let made_for = (now, self.submitted);
        if self.foreseen.as_ref().is_none_or(|(f, _)| *f != made_for) {
            let mut world = self.world.clone();
            for ((_, player, _), command) in ordered() {
                world.apply(*player, &command.action);
            }
            world.find_ways();
            self.foreseen = Some((made_for, world));
        }
        self.foreseen
            .as_ref()
            .map_or(&self.world, |(_, world)| world)
    }

    /// What to show, and to whom: `foresee` while the battle stands still.
    pub fn shown(&mut self, still: bool) -> (&World, Option<&View>) {
        if still {
            self.foresee();
        }
        let ahead = self.foreseen.as_ref().filter(|_| still);
        let world = ahead.map_or(&self.world, |(_, world)| world);
        (world, self.view.as_ref())
    }

    /// Queues a command for its tick. Fails if that tick has already run.
    pub fn submit(&mut self, command: Command) -> Result<(), String> {
        let now = self.world.tick();
        if command.tick < now {
            return Err(format!("command for tick {} at tick {now}", command.tick));
        }
        let key = (command.tick, command.player, self.submitted);
        self.submitted += 1;
        self.pending.insert(key, command);
        Ok(())
    }

    pub fn run(&mut self, ticks: u32) {
        for _ in 0..ticks {
            self.step();
        }
    }

    pub fn step(&mut self) {
        self.foreseen = None;
        self.command_attacker();
        self.command_matches();
        while let Some(entry) = self.pending.first_entry() {
            if entry.key().0 > self.world.tick() {
                break;
            }
            let command = entry.remove();
            self.world.apply(command.player, &command.action);
            self.log.push(command);
        }
        self.world.step();
        self.chronicle.watch(&self.world);
        if self.events.len() > MOST_EVENTS {
            self.events.clear();
        }
        let tick = self.world.tick();
        let events = self.world.events().iter();
        if let Some(view) = &mut self.view {
            view.look(&self.world);
            let told: Vec<Event> = events.filter_map(|e| view.tell(&self.world, e)).collect();
            let told = told.into_iter().chain(view.find_wrecks(&self.world));
            self.events.extend(told.map(|e| (tick, e)));
        } else {
            self.events.extend(events.map(|e| (tick, e.clone())));
        }
        if self.world.tick().is_multiple_of(HASH_INTERVAL) {
            self.hashes.push((self.world.tick(), self.hash()));
        }
    }

    /// Lets the computer opponent give its orders, like any other player.
    fn command_attacker(&mut self) {
        let tick = self.world.tick();
        let Some(attacker) = &self.scenario.attacker else {
            return;
        };
        if !tick.is_multiple_of(THINK_TICKS) {
            return;
        }
        let player = attacker.player;
        for action in attacker.orders(&self.world) {
            let command = Command {
                tick,
                player,
                action,
            };
            self.submit(command).expect("this tick has not run yet");
        }
    }

    /// The same for those who play a match.
    fn command_matches(&mut self) {
        let tick = self.world.tick();
        if !tick.is_multiple_of(THINK_TICKS) {
            return;
        }
        let mut commanders = core::mem::take(&mut self.commanders);
        for commander in &mut commanders {
            for action in commander.orders(&self.world) {
                let player = commander.player();
                let command = Command {
                    tick,
                    player,
                    action,
                };
                self.submit(command).expect("this tick has not run yet");
            }
        }
        self.commanders = commanders;
    }

    /// For tests that change a battle from outside.
    #[cfg(test)]
    pub fn world_mut(&mut self) -> &mut World {
        &mut self.world
    }

    pub fn replay_json(&self) -> String {
        let mut skirmish = self.scenario.skirmish.clone();
        for side in skirmish.iter_mut().flat_map(|def| &mut def.sides) {
            side.computer = false;
        }
        let replay = Replay {
            scenario: Scenario {
                commands: Vec::new(),
                // Its orders are in the log.
                attacker: None,
                skirmish,
                ..self.scenario.clone()
            },
            seed: self.seed,
            ticks: self.world.tick(),
            commands: self.log.clone(),
            hashes: hex(&self.hashes),
        };
        serde_json::to_string(&replay).expect("a replay always serialises")
    }

    /// Runs a replay and compares every recorded hash. Returns the tick count.
    pub fn verify_replay(data: &str, replay: &str) -> Result<u32, String> {
        let replay: Replay = serde_json::from_str(replay).map_err(|e| format!("replay: {e}"))?;
        let data = GameData::from_json(data)?;
        let mut session = Session::new(&data, replay.scenario, Some(replay.seed))?;
        for command in replay.commands {
            session.submit(command)?;
        }
        session.run(replay.ticks);
        let actual = hex(&session.hashes);
        for (expected, actual) in replay.hashes.iter().zip(&actual) {
            if expected != actual {
                return Err(format!("replay differs at tick {}", expected.0));
            }
        }
        if replay.hashes.len() != actual.len() {
            return Err(String::from("replay has the wrong number of hashes"));
        }
        Ok(replay.ticks)
    }

    pub fn report(&self) -> Report {
        let alive = count_by_player(&self.world);
        let mut started: BTreeMap<PlayerId, u32> = BTreeMap::new();
        for unit in self.world.units() {
            let members = self.world.data().unit(unit.kind).members;
            *started.entry(unit.owner).or_insert(0) += u32::from(members);
        }
        for (&player, started) in &mut started {
            *started += self.world.came(player);
        }
        let assertions: Vec<_> = self
            .scenario
            .assertions
            .iter()
            .map(|a| AssertionReport {
                assertion: a.clone(),
                passed: a.holds(&self.world),
            })
            .collect();
        Report {
            scenario: self.scenario.name.clone(),
            seed: self.seed,
            tick: self.world.tick(),
            passed: assertions.iter().all(|a| a.passed),
            outcome: self.world.battle().and_then(|b| b.outcome),
            players: started
                .iter()
                .map(|(&player, &started)| PlayerReport {
                    player,
                    started,
                    lost: started
                        - alive.get(&player).copied().unwrap_or(0)
                        - self.world.turned_into_buildings(player),
                })
                .collect(),
            skirmish: self.chronicle.report(&self.world),
            assertions,
            hashes: hex(&self.hashes),
        }
    }

    pub fn scenario(&self) -> &Scenario {
        &self.scenario
    }
}

/// JSON numbers cannot hold 64 bits exactly in a browser, so hashes travel as text.
fn hex(hashes: &[(u32, u64)]) -> Vec<(u32, String)> {
    hashes
        .iter()
        .map(|&(t, h)| (t, format!("{h:016x}")))
        .collect()
}

/// Only the people, like `members` in the data.
fn count_by_player(world: &World) -> BTreeMap<PlayerId, u32> {
    let mut counts = BTreeMap::new();
    for entity in world.entities().iter().filter(|e| !e.is_companion()) {
        let owner = world.units()[usize::from(entity.unit.0)].owner;
        *counts.entry(owner).or_insert(0) += 1;
    }
    counts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
    use crate::fx::{Fx, Vec2};
    use crate::query::STRUCTURE_WORDS;
    use crate::testing::DATA;
    use alloc::format;
    use alloc::string::String;
    use alloc::vec;

    fn json(extra: &str) -> String {
        format!(
            r#"{{"name":"t","seed":5,"ticks":300,"map":{{"size_m":256}},
            "units":[{{"player":0,"kind":"squad","at_cm":[2000,2000]}},
                     {{"player":1,"kind":"squad","at_cm":[8000,8000]}}],
            "commands":[{{"tick":10,"player":0,"action":{{"move":{{"units":[0],"to_cm":[6000,2000]}}}}}}]{extra}}}"#
        )
    }

    fn session(seed: Option<u64>) -> Session {
        Session::from_json(DATA, &json(""), seed).unwrap()
    }

    fn move_unit(tick: u32, player: u8, unit: u16, to_cm: [i32; 2]) -> Command {
        Command {
            tick,
            player: PlayerId(player),
            action: Action::Move {
                units: vec![UnitId(unit)],
                to_cm,
                queue: false,
                attack: false,
                towards_cm: None,
                together: false,
            },
        }
    }

    #[test]
    fn commands_take_effect_on_their_tick_and_not_before() {
        let mut s = session(None);
        let start = s.world().entities()[0].pos;
        s.run(10);
        assert_eq!(s.world().entities()[0].pos, start);
        s.run(1);
        assert_ne!(s.world().entities()[0].pos, start);
    }

    #[test]
    fn late_commands_are_refused() {
        let mut s = session(None);
        s.run(20);
        assert!(s.submit(move_unit(19, 0, 0, [0, 0])).is_err());
        assert!(s.submit(move_unit(20, 0, 0, [0, 0])).is_ok());
    }

    #[test]
    fn new_people_count_as_having_been_there() {
        let mut s = session(None);
        s.world.find_homes();
        s.world.thin_out(UnitId(0), 1);
        let of_mine = |s: &Session| {
            let players = s.report().players;
            let mine = players.iter().find(|p| p.player == PlayerId(0));
            mine.map(|p| (p.started, p.lost)).unwrap()
        };
        assert_eq!(of_mine(&s), (4, 3));
        let units = vec![UnitId(0)];
        s.world.apply(PlayerId(0), &Action::FallBack { units });
        for _ in 0..2_000 {
            s.world.step();
        }
        assert_eq!(of_mine(&s), (7, 3));
    }

    #[test]
    fn arrival_order_between_players_does_not_matter() {
        // Two networked clients can receive the same tick's commands in
        // different orders. The result must be the same.
        let (a, b) = (
            move_unit(5, 0, 0, [9_000, 100]),
            move_unit(5, 1, 1, [100, 9_000]),
        );
        let mut first = session(None);
        first.submit(a.clone()).unwrap();
        first.submit(b.clone()).unwrap();
        let mut second = session(None);
        second.submit(b).unwrap();
        second.submit(a).unwrap();
        first.run(100);
        second.run(100);
        assert_eq!(first.hash(), second.hash());
    }

    #[test]
    fn same_seed_same_hashes_and_different_seed_different_hashes() {
        let run = |seed| {
            let mut s = session(Some(seed));
            s.run(300);
            s.hashes().to_vec()
        };
        assert_eq!(run(1), run(1));
        assert_ne!(run(1).last(), run(2).last());
        assert_eq!(
            run(1).iter().map(|h| h.0).collect::<vec::Vec<_>>(),
            [0, 100, 200, 300]
        );
    }

    #[test]
    fn a_replay_reproduces_a_session_including_live_commands() {
        let mut s = session(Some(77));
        s.run(50);
        s.submit(move_unit(50, 1, 1, [3_000, 3_000])).unwrap();
        s.run(250);
        let saved = s.replay_json();
        assert_eq!(Session::verify_replay(DATA, &saved), Ok(300));
    }

    #[test]
    fn a_replay_contains_the_way_that_units_were_told_to_look() {
        let mut told = move_unit(0, 1, 1, [7_000, 8_000]);
        let Action::Move { towards_cm, .. } = &mut told.action else {
            unreachable!()
        };
        *towards_cm = Some([7_000, 9_000]);
        let mut s = session(None);
        s.submit(told).unwrap();
        s.run(300);
        let south = Vec2::from_cm([0, 100]);
        let squad = || s.world().entities().iter().filter(|e| e.unit == UnitId(1));
        assert!(squad().all(|e| e.facing.dot(south) > Fx::from_cm(99)));
        let saved = s.replay_json();
        assert!(saved.contains(r#""towards_cm":[7000,9000]"#));
        assert_eq!(Session::verify_replay(DATA, &saved), Ok(300));
        let without = saved.replace(r#","towards_cm":[7000,9000]"#, "");
        assert_ne!(without, saved);
        assert!(Session::verify_replay(DATA, &without).is_err());
    }

    #[test]
    fn a_battle_with_waves_and_an_attacker_replays_from_its_log() {
        let scenario = r#"{"name":"t","seed":5,"ticks":900,"map":{"size_m":128},
            "units":[{"player":0,"kind":"squad","at_cm":[6000,9000]}],
            "waves":[{"tick":50,"units":[{"player":1,"kind":"beasts","at_cm":[6000,2000]}]},
                     {"tick":90,"units":[{"player":1,"kind":"beasts","at_cm":[6000,2000]}]}],
            "hold":{"player":0,"at_cm":[6000,9000],"radius_cm":1000,"seconds":10},
            "attacker":{"player":1,"goal_cm":[6000,9000]}}"#;
        let mut s = Session::from_json(DATA, scenario, None).unwrap();
        s.run(900);
        assert!(s.log.iter().any(|c| c.player == PlayerId(1)));
        let report = s.report();
        assert!(report.outcome.is_some());
        let started: Vec<u32> = report.players.iter().map(|p| p.started).collect();
        assert_eq!(started, [4, 12]);
        assert_eq!(Session::verify_replay(DATA, &s.replay_json()), Ok(900));
    }

    #[test]
    fn orders_can_be_foreseen_while_the_battle_stands_still() {
        // There is a way round only in the east.
        let map = r#""map":{"size_m":128,"ridges":[{"line_cm":[[-1000,4000],[5000,4000]],"height_cm":900,"width_cm":900,"flank_cm":200}]}"#;
        let json = json("").replace(r#""map":{"size_m":256}"#, map);
        let fresh = || Session::from_json(DATA, &json, None).unwrap();
        let (mut s, mut other) = (fresh(), fresh());
        let way = |world: &World| world.route_ahead(UnitId(0)).way;
        for session in [&mut s, &mut other] {
            session.run(5);
        }
        assert!(way(s.foresee()).is_empty(), "nothing was ordered yet");
        let mut again = move_unit(5, 0, 0, [4_000, 6_000]);
        let Action::Move { queue, .. } = &mut again.action else {
            unreachable!()
        };
        *queue = true;
        for command in [move_unit(5, 0, 0, [1_000, 6_000]), again] {
            for session in [&mut s, &mut other] {
                session.submit(command.clone()).unwrap();
            }
            let before = s.hash();
            let way = way(s.foresee());
            assert!(way.iter().any(|p| p.x > Fx::from_int(49)), "{way:?}");
            assert_eq!(s.hash(), before, "it is only a look ahead");
            assert!(s.world().units()[0].orders.is_empty());
        }
        let last = *way(s.foresee()).last().unwrap();
        assert!((last - Vec2::from_cm([4_000, 6_000])).length() < Fx::from_int(3));
        for session in [&mut s, &mut other] {
            session.run(300);
        }
        assert_eq!(s.hashes(), other.hashes());
        assert_eq!(s.replay_json(), other.replay_json());
        assert_eq!(Session::verify_replay(DATA, &s.replay_json()), Ok(305));
    }

    #[test]
    fn a_tampered_replay_reports_the_first_tick_that_differs() {
        let mut s = session(None);
        s.run(300);
        let mut replay: Replay = serde_json::from_str(&s.replay_json()).unwrap();
        replay.commands[0] = move_unit(110, 0, 0, [6_000, 2_000]);
        let tampered = serde_json::to_string(&replay).unwrap();
        let err = Session::verify_replay(DATA, &tampered).unwrap_err();
        assert!(err.contains("tick 100"), "{err}");
    }

    #[test]
    fn assertions_are_checked_against_the_final_state() {
        let check = |radius: i32| {
            let extra = format!(
                r#","assertions":[{{"units_near":{{"units":[0],"at_cm":[6000,2000],"radius_cm":{radius}}}}}]"#
            );
            let mut s = Session::from_json(DATA, &json(&extra), None).unwrap();
            s.run(300);
            s.report().assertions[0].passed
        };
        assert!(check(400));
        assert!(!check(1));
    }

    #[test]
    fn the_report_counts_entities_and_losses_per_player() {
        let mut s = session(None);
        s.run(300);
        let report = s.report();
        assert_eq!(report.tick, 300);
        assert_eq!(report.players.len(), 2);
        assert_eq!((report.players[1].started, report.players[1].lost), (4, 0));
    }

    #[test]
    fn to_watch_a_battle_changes_nothing_about_it() {
        let gap = r#"{"name":"t","seed":5,"ticks":900,"map":{"size_m":128},
            "units":[{"player":0,"kind":"squad","at_cm":[6000,9000]},
                     {"player":1,"kind":"squad","at_cm":[6000,1000]}],
            "commands":[{"tick":10,"player":1,"action":{"move":{"units":[1],"to_cm":[6000,8000]}}}]}"#;
        let run = |player: Option<u8>| {
            let mut s = Session::from_json(DATA, gap, None).unwrap();
            if let Some(player) = player {
                s.watch_as(PlayerId(player));
            }
            s.run(900);
            (s.hashes().to_vec(), s.replay_json(), s.take_events().len())
        };
        let (all, mine) = (run(None), run(Some(0)));
        assert_eq!((&all.0, &all.1), (&mine.0, &mine.1));
        assert!(all.2 > 20);
        // Somebody who has nobody there hears of nothing.
        assert_eq!(run(Some(5)).2, 0);
        assert_eq!(Session::verify_replay(DATA, &mine.1), Ok(900));
    }

    #[test]
    fn a_plan_made_while_the_battle_stands_still_is_shown_at_once() {
        let json = json("").replace("squad", "sappers");
        let mut s = Session::from_json(DATA, &json, None).unwrap();
        s.watch_as(PlayerId(0));
        s.run(5);
        let plans = |s: &mut Session, still: bool| {
            let (world, view) = s.shown(still);
            let mut out = Vec::new();
            view.unwrap().write_structures(world, &mut out);
            out.len() / STRUCTURE_WORDS
        };
        let build = Action::Build {
            units: vec![UnitId(0)],
            kind: "hut".into(),
            at_cm: [3_000, 3_000],
            towards_cm: [6_000, 3_000],
            queue: false,
        };
        let command = Command {
            tick: 5,
            player: PlayerId(0),
            action: build,
        };
        s.submit(command).unwrap();
        assert_eq!([plans(&mut s, false), plans(&mut s, true)], [0, 1]);
        s.step();
        assert_eq!(plans(&mut s, false), 1);
    }

    #[test]
    fn the_map_does_not_tell_of_trenches_that_were_dug_before_the_battle() {
        let map = r#""map":{"size_m":128,"trenches":[[[2000,9000],[8000,9000]]]}"#;
        let json = json("").replace(r#""map":{"size_m":256}"#, map);
        let s = Session::from_json(DATA, &json, None).unwrap();
        let depth = |t: &Terrain| t.height_cm(50, 90) - t.original_cm(50, 90);
        assert!(depth(s.world().terrain()) < -50);
        assert_eq!(depth(s.map()), 0);
        assert_eq!(s.map().size(), 128);
    }
}
