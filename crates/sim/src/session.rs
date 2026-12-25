//! A running battle: the world, its command queue, its log and its hashes.
//! Native tools and the browser both drive the simulation through this.

use crate::command::{Command, PlayerId};
use crate::data::GameData;
use crate::hash::state_hash;
use crate::scenario::{Assertion, Scenario};
use crate::world::{Event, World};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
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
    started: BTreeMap<PlayerId, u32>,
    /// What happened since `take_events`. Not part of the state.
    events: Vec<(u32, Event)>,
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
    pub players: Vec<PlayerReport>,
    pub assertions: Vec<AssertionReport>,
    pub hashes: Vec<(u32, String)>,
}

#[derive(Serialize)]
pub struct PlayerReport {
    pub player: PlayerId,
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
        let mut session = Session {
            started: count_by_player(&world),
            hashes: alloc::vec![(0, state_hash(&world))],
            scenario,
            seed,
            world,
            pending: BTreeMap::new(),
            submitted: 0,
            log: Vec::new(),
            events: Vec::new(),
        };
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

    /// What happened since the last time this was asked, each with its tick.
    pub fn take_events(&mut self) -> Vec<(u32, Event)> {
        core::mem::take(&mut self.events)
    }

    pub fn hash(&self) -> u64 {
        state_hash(&self.world)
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
        while let Some(entry) = self.pending.first_entry() {
            if entry.key().0 > self.world.tick() {
                break;
            }
            let command = entry.remove();
            self.world.apply(command.player, &command.action);
            self.log.push(command);
        }
        self.world.step();
        if self.events.len() > MOST_EVENTS {
            self.events.clear();
        }
        let tick = self.world.tick();
        let events = self.world.events().iter().cloned();
        self.events.extend(events.map(|e| (tick, e)));
        if self.world.tick().is_multiple_of(HASH_INTERVAL) {
            self.hashes.push((self.world.tick(), self.hash()));
        }
    }

    pub fn replay_json(&self) -> String {
        let replay = Replay {
            scenario: Scenario {
                commands: Vec::new(),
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
            players: self
                .started
                .iter()
                .map(|(&player, &started)| PlayerReport {
                    player,
                    started,
                    lost: started - alive.get(&player).copied().unwrap_or(0),
                })
                .collect(),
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

fn count_by_player(world: &World) -> BTreeMap<PlayerId, u32> {
    let mut counts = BTreeMap::new();
    for entity in world.entities() {
        let owner = world.units()[usize::from(entity.unit.0)].owner;
        *counts.entry(owner).or_insert(0) += 1;
    }
    counts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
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
}
