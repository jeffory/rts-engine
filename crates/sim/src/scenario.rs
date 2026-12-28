//! Scripted test battles.

use crate::TICK_RATE;
use crate::attacker::AttackerDef;
use crate::command::{Command, PlayerId, UnitId};
use crate::data::GameData;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::map::MapDef;
use crate::structure::{Site, Structure};
use crate::trench::LineKind;
use crate::world::{Arrival, Entity, HoldDef, Outcome, SkirmishDef, World};
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scenario {
    pub name: String,
    /// What the player is told at the start.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub briefing: String,
    pub seed: u64,
    /// How many seeds `sim-cli check` tries, counting up from `seed`.
    #[serde(default = "one")]
    pub seeds: u32,
    /// The least and the most of those runs, in percent, in which all
    /// assertions have to hold.
    #[serde(default = "always")]
    pub pass_percent: [u32; 2],
    /// How long a headless run lasts.
    pub ticks: u32,
    pub map: MapDef,
    /// Allows commands that exist for testing, such as `explode`.
    #[serde(default)]
    pub sandbox: bool,
    /// Nobody shoots. For tests that are about something else.
    #[serde(default)]
    pub truce: bool,
    /// Each side only knows of the enemies that it sees. Without it everybody is
    /// seen by everybody, for tests that are about something else.
    #[serde(default = "yes")]
    pub fog: bool,
    /// Unit ids follow this order, starting at 0.
    pub units: Vec<UnitPlacement>,
    /// Finished ones that stand there from the start.
    #[serde(default)]
    pub structures: Vec<StructurePlacement>,
    /// The same for mines.
    #[serde(default)]
    pub mines: Vec<MineLine>,
    /// The kinds of structures that can be built in this battle, and what can be
    /// laid along a line. Without it all. Trenches can always be dug.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub may_build: Option<Vec<String>>,
    /// Units that arrive during the battle.
    #[serde(default)]
    pub waves: Vec<WaveDef>,
    /// Makes it a battle that can be won and lost.
    #[serde(default)]
    pub hold: Option<HoldDef>,
    /// Makes it a match between sides with a base.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skirmish: Option<SkirmishDef>,
    /// The computer gives the orders for this player.
    #[serde(default)]
    pub attacker: Option<AttackerDef>,
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub assertions: Vec<Assertion>,
}

fn one() -> u32 {
    1
}

fn a_hundred() -> i32 {
    100
}

fn always() -> [u32; 2] {
    [100, 100]
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnitPlacement {
    pub player: PlayerId,
    pub kind: String,
    pub at_cm: [i32; 2],
    /// Seconds that it has been in fights before this one.
    #[serde(default)]
    pub fought_s: u16,
}

impl UnitPlacement {
    /// The same in ticks.
    fn fought(&self) -> u32 {
        u32::from(self.fought_s) * TICK_RATE as u32
    }
}

/// Mines along a line, as when somebody lays them.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MineLine {
    pub player: PlayerId,
    pub line_cm: Vec<[i32; 2]>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WaveDef {
    pub tick: u32,
    pub units: Vec<UnitPlacement>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StructurePlacement {
    pub player: PlayerId,
    pub kind: String,
    pub at_cm: [i32; 2],
    pub towards_cm: [i32; 2],
    /// How much of its health is left.
    #[serde(default = "a_hundred")]
    pub percent: i32,
}

/// Something that must hold when the run ends.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Assertion {
    /// Every member of these units is within the radius.
    UnitsNear {
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        radius_cm: i32,
    },
    /// Every unit has finished its orders.
    AllIdle,
    /// The ground here has been lowered by an amount in this range.
    GroundDepth {
        at_cm: [i32; 2],
        min_cm: i32,
        max_cm: i32,
    },
    /// This player has someone left and nobody else does.
    Wins { player: PlayerId },
    /// How the battle ended.
    Outcome(Outcome),
    /// Every member of these units is dead.
    Destroyed { units: Vec<UnitId> },
    /// At least this many members of these units are alive, taken together.
    Alive { units: Vec<UnitId>, min: u32 },
    /// None of these units has a member within the radius.
    KeptAway {
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        radius_cm: i32,
    },
    /// Everyone left of these units is inside a structure.
    Garrisoned { units: Vec<UnitId> },
    /// Whether there is a finished structure at a point.
    Standing { at_cm: [i32; 2], standing: bool },
    /// Whether there is one that is not even damaged.
    Whole { at_cm: [i32; 2], whole: bool },
    /// So many mines of a player are in the ground.
    MinesLeft {
        player: PlayerId,
        min: usize,
        max: usize,
    },
    /// Each of these units is pinned down, or dead.
    Stopped { units: Vec<UnitId> },
    /// What the ground keeps off the members of a unit when someone standing at
    /// a point fires at them, on average.
    Protected {
        unit: UnitId,
        from_cm: [i32; 2],
        min_percent: i32,
    },
}

impl Scenario {
    pub fn from_json(json: &str) -> Result<Scenario, String> {
        serde_json::from_str(json).map_err(|e| format!("scenario: {e}"))
    }

    pub fn build(&self, data: &GameData, seed: u64) -> Result<World, String> {
        let mut world = World::new(data.clone(), self.map.build(data.maps())?, seed);
        for line in self.map.all_trenches(data.maps()) {
            world.note_trench(line);
        }
        for line in self.map.all_low_walls(data.maps()) {
            world.note_laid(LineKind::LowWall, line);
        }
        for line in self.map.all_wires(data.maps()) {
            world.note_laid(LineKind::Wire, line);
        }
        for MineLine { player, line_cm } in &self.mines {
            world.lay_mines(*player, line_cm);
        }
        if self.sandbox {
            world.allow_sandbox();
        }
        if self.truce {
            world.declare_truce();
        }
        for structure in &self.structures {
            let name = &structure.kind;
            let kind = data
                .find_structure(name)
                .ok_or_else(|| format!("scenario: no structure called {name}"))?;
            let [at, towards] = [structure.at_cm, structure.towards_cm].map(Vec2::from_cm);
            let id = world
                .place_structure(structure.player, kind, Site::new(at, towards))
                .ok_or_else(|| {
                    format!("scenario: no room for a {name} at {:?}", structure.at_cm)
                })?;
            if !(1..=100).contains(&structure.percent) {
                return Err(format!("scenario: {name}: percent must be 1 to 100"));
            }
            world.wear_down(id, structure.percent);
        }
        if let Some(names) = &self.may_build {
            let (mut built, mut laid) = (Vec::new(), Vec::new());
            for name in names {
                match (data.find_structure(name), LineKind::named(name)) {
                    (Some(kind), _) => built.push(kind),
                    (None, Some(kind)) => laid.push(kind),
                    _ => return Err(format!("scenario: nothing to build called {name}")),
                }
            }
            world.restrict_building(built);
            world.restrict_laying(laid);
        }
        let find = |name: &str| {
            data.find_unit(name)
                .ok_or_else(|| format!("scenario: no unit kind called {name}"))
        };
        let mut grounds = Vec::new();
        for unit in &self.units {
            let kind = find(&unit.kind)?;
            let at = world.place_for(kind, Vec2::from_cm(unit.at_cm), &mut grounds);
            let id = world.spawn_unit(unit.player, kind, at);
            world.season(id, unit.fought());
        }
        let mut arrivals = Vec::new();
        for (wave, def) in self.waves.iter().enumerate() {
            for unit in &def.units {
                let kind = find(&unit.kind)?;
                arrivals.push(Arrival {
                    tick: def.tick,
                    wave: wave as u16,
                    owner: unit.player,
                    kind,
                    at: world.place_for(kind, Vec2::from_cm(unit.at_cm), &mut grounds),
                    fought: Added(Some(unit.fought()).filter(|&ticks| ticks > 0)),
                });
            }
        }
        world.expect(arrivals);
        if let Some(skirmish) = &self.skirmish {
            world.begin_skirmish(skirmish)?;
        }
        world.find_homes();
        if let Some(hold) = &self.hold {
            world.begin_battle(hold);
        }
        if self.fog {
            world.raise_fog();
        }
        Ok(world)
    }
}

impl Assertion {
    pub fn holds(&self, world: &World) -> bool {
        match self {
            Assertion::UnitsNear {
                units,
                at_cm,
                radius_cm,
            } => {
                let (centre, radius) = (Vec2::from_cm(*at_cm), Fx::from_cm(*radius_cm));
                units.iter().all(|id| {
                    let mut members = world.entities().iter().filter(|e| e.unit == *id).peekable();
                    members.peek().is_some() && members.all(|e| (e.pos - centre).length() <= radius)
                })
            }
            Assertion::Wins { player } => {
                let owner = |e: &Entity| world.units()[usize::from(e.unit.0)].owner;
                let mut all = world.entities().iter().peekable();
                all.peek().is_some() && all.all(|e| owner(e) == *player)
            }
            Assertion::Outcome(outcome) => world.battle().and_then(|b| b.outcome) == Some(*outcome),
            Assertion::Destroyed { units } => {
                !world.entities().iter().any(|e| units.contains(&e.unit))
            }
            Assertion::Alive { units, min } => {
                let people = world.entities().iter().filter(|e| !e.is_companion());
                let alive = people.filter(|e| units.contains(&e.unit));
                alive.count() >= *min as usize
            }
            Assertion::KeptAway {
                units,
                at_cm,
                radius_cm,
            } => {
                let (centre, radius) = (Vec2::from_cm(*at_cm), Fx::from_cm(*radius_cm));
                let mut mine = world.entities().iter().filter(|e| units.contains(&e.unit));
                mine.all(|e| (e.pos - centre).length() > radius)
            }
            Assertion::Garrisoned { units } => units.iter().all(|id| {
                let mut members = world.entities().iter().filter(|e| e.unit == *id).peekable();
                members.peek().is_some() && members.all(|e| e.berth.is_some() && !e.is_raider())
            }),
            Assertion::Standing { at_cm, standing } => {
                finished_at(world, *at_cm).is_some() == *standing
            }
            Assertion::Whole { at_cm, whole } => {
                let here = finished_at(world, *at_cm);
                here.is_some_and(|s| s.health == world.data().structure(s.kind).health) == *whole
            }
            Assertion::MinesLeft { player, min, max } => {
                let laid = world.mines(None).filter(|m| m.owner == *player);
                (*min..=*max).contains(&laid.count())
            }
            Assertion::Stopped { units } => units.iter().all(|id| {
                let unit = world.units().get(usize::from(id.0));
                unit.is_some_and(|u| u.pinned || u.members.is_empty())
            }),
            Assertion::Protected {
                unit,
                from_cm,
                min_percent,
            } => world
                .protection_of_unit(*unit, Vec2::from_cm(*from_cm))
                .is_some_and(|p| p >= *min_percent),
            Assertion::AllIdle => world.units().iter().all(|u| world.unit_is_idle(u.id)),
            Assertion::GroundDepth {
                at_cm,
                min_cm,
                max_cm,
            } => {
                let terrain = world.terrain();
                let [x, z] = at_cm.map(|cm| (cm.max(0) / 100) as usize);
                x < terrain.size()
                    && z < terrain.size()
                    && (*min_cm..=*max_cm)
                        .contains(&(terrain.original_cm(x, z) - terrain.height_cm(x, z)))
            }
        }
    }
}

fn finished_at(world: &World, at_cm: [i32; 2]) -> Option<&Structure> {
    let at = Vec2::from_cm(at_cm);
    world.structures().iter().find(|s| {
        let kind = world.data().structure(s.kind);
        s.finished && s.site.distance(kind, at) == Fx::ZERO
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::terrain::{LOW_WALL_CM, TRENCH_DEPTH_CM};
    use crate::testing::DATA;
    use crate::testing::battle::{run, school};
    use alloc::string::String;

    fn scenario(body: &str) -> Result<Scenario, String> {
        Scenario::from_json(&alloc::format!(
            r#"{{"name":"t","seed":1,"ticks":100,"map":{{"size_m":256}},{body}}}"#
        ))
    }

    #[test]
    fn builds_a_world_with_the_listed_units() {
        let s = scenario(r#""units":[{"player":1,"kind":"truck","at_cm":[100,200]}]"#).unwrap();
        let world = s
            .build(&GameData::from_json(DATA).unwrap(), s.seed)
            .unwrap();
        assert_eq!(world.entities().len(), 1);
        assert_eq!(world.units()[0].owner.0, 1);
    }

    #[test]
    fn units_can_begin_or_arrive_with_what_they_learned_elsewhere() {
        let s = scenario(
            r#""units":[{"player":0,"kind":"squad","at_cm":[3000,3000],"fought_s":7},
                {"player":0,"kind":"squad","at_cm":[6000,3000]}],
            "waves":[{"tick":10,"units":[
                {"player":0,"kind":"truck","at_cm":[9000,3000],"fought_s":12},
                {"player":0,"kind":"beasts","at_cm":[3000,9000],"fought_s":12}]}]"#,
        );
        let school = school();
        let mut world = s.unwrap().build(school.data(), 1).unwrap();
        run(&mut world, 11);
        let levels = [0, 1, 2, 3].map(|unit| world.level_of(UnitId(unit)));
        assert_eq!(levels, [1, 0, 2, 0], "beasts do not learn");
    }

    #[test]
    fn there_is_fog_unless_a_scenario_says_otherwise() {
        let units = r#""units":[{"player":0,"kind":"squad","at_cm":[1000,1000]},
            {"player":1,"kind":"squad","at_cm":[20000,20000]}]"#;
        let data = GameData::from_json(DATA).unwrap();
        let sees = |more: &str| {
            let s = scenario(&alloc::format!("{units}{more}")).unwrap();
            s.build(&data, 1).unwrap().sees_unit(PlayerId(0), UnitId(1))
        };
        assert!(!sees(""));
        assert!(sees(r#","fog":false"#));
    }

    #[test]
    fn an_unknown_unit_kind_is_reported_by_name() {
        let s = scenario(r#""units":[{"player":0,"kind":"hovercraft","at_cm":[0,0]}]"#).unwrap();
        let err = s.build(&GameData::from_json(DATA).unwrap(), 1).unwrap_err();
        assert!(err.contains("hovercraft"));
    }

    #[test]
    fn unknown_fields_are_rejected() {
        assert!(
            scenario(r#""units":[],"unitz":[]"#)
                .unwrap_err()
                .contains("unitz")
        );
    }

    #[test]
    fn ground_depth_is_measured_from_the_original_height() {
        let s = scenario(r#""units":[],"sandbox":true"#).unwrap();
        let data = GameData::from_json(DATA).unwrap();
        let mut world = s.build(&data, 1).unwrap();
        let deep = |min_cm| Assertion::GroundDepth {
            at_cm: [5_050, 5_050],
            min_cm,
            max_cm: 200,
        };
        assert!(!deep(50).holds(&world));
        world.apply(
            PlayerId(0),
            &crate::command::Action::Explode {
                at_cm: [5_050, 5_050],
                radius_cm: 300,
                depth_cm: 100,
            },
        );
        assert!(deep(50).holds(&world));
        assert!(!deep(150).holds(&world));
    }

    #[test]
    fn battles_are_judged_by_who_is_left() {
        let units = r#""units":[{"player":0,"kind":"squad","at_cm":[5000,5000]},
            {"player":1,"kind":"truck","at_cm":[20000,20000]}]"#;
        let mut world = scenario(units)
            .unwrap()
            .build(&GameData::from_json(DATA).unwrap(), 1)
            .unwrap();
        let holds =
            |w: &World, json: &str| serde_json::from_str::<Assertion>(json).unwrap().holds(w);
        let (wins, gone) = (r#"{"wins":{"player":0}}"#, r#"{"destroyed":{"units":[1]}}"#);
        assert!(!holds(&world, wins) && !holds(&world, gone));
        world.kill(UnitId(1));
        assert!(holds(&world, wins) && holds(&world, gone));
        assert!(holds(&world, r#"{"stopped":{"units":[1]}}"#));
        assert!(!holds(&world, r#"{"stopped":{"units":[0]}}"#));
        assert!(holds(&world, r#"{"alive":{"units":[0,1],"min":4}}"#));
        assert!(!holds(&world, r#"{"alive":{"units":[0,1],"min":5}}"#));
        let away = r#"{"kept_away":{"units":[0,1],"at_cm":[5000,9000],"radius_cm":3000}}"#;
        assert!(holds(&world, away));
        assert!(!holds(&world, &away.replace("3000", "5000")));
        let open = r#"{"protected":{"unit":0,"from_cm":[5000,9000],"min_percent":1}}"#;
        assert!(!holds(&world, open));
    }

    #[test]
    fn a_battle_can_say_what_may_be_built() {
        let data = GameData::from_json(DATA).unwrap();
        let build = |more: &str| {
            let body = alloc::format!(r#""units":[]{more}"#);
            scenario(&body).unwrap().build(&data, 1)
        };
        let [hut, shed] = ["hut", "shed"].map(|name| data.find_structure(name).unwrap());
        let all = build("").unwrap();
        assert!(all.may_build(hut) && all.may_build(shed));
        let some = build(r#","may_build":["hut"]"#).unwrap();
        assert!(some.may_build(hut) && !some.may_build(shed));
        assert!(all.may_lay(LineKind::LowWall) && !some.may_lay(LineKind::LowWall));
        let both = build(r#","may_build":["low_wall","hut"]"#).unwrap();
        assert!(
            both.may_lay(LineKind::LowWall)
                && !both.may_lay(LineKind::Wire)
                && both.may_build(hut)
                && !both.may_build(shed)
        );
        let only = build(r#","may_build":["low_wall"]"#).unwrap();
        assert!(only.may_lay(LineKind::LowWall) && !only.may_build(hut));
        let wrong = build(r#","may_build":["castle"]"#).unwrap_err();
        assert!(wrong.contains("castle"));
    }

    #[test]
    fn a_structure_can_be_damaged_from_the_start() {
        let at = |x: i32, more: &str| {
            alloc::format!(
                r#"{{"player":0,"kind":"hut","at_cm":[{x},5000],"towards_cm":[{x},0]{more}}}"#
            )
        };
        let (sound, damaged) = (at(5_000, ""), at(9_000, r#","percent":40"#));
        let data = GameData::from_json(DATA).unwrap();
        let build = |list: &str| {
            let body = alloc::format!(r#""units":[],"structures":[{list}]"#);
            scenario(&body).unwrap().build(&data, 1)
        };
        let world = build(&alloc::format!("{sound},{damaged}")).unwrap();
        assert_eq!(world.structures()[1].health, Fx::from_int(160));
        let holds = |x: i32, whole: bool| {
            let json = alloc::format!(r#"{{"whole":{{"at_cm":[{x},5000],"whole":{whole}}}}}"#);
            serde_json::from_str::<Assertion>(&json)
                .unwrap()
                .holds(&world)
        };
        assert!(holds(5_000, true) && !holds(5_000, false));
        assert!(holds(9_000, false) && !holds(9_000, true));
        assert!(holds(7_000, false), "nothing is there");
        assert!(build(&at(5_000, r#","percent":0"#)).is_err());
    }

    #[test]
    fn a_scenario_can_use_a_map_from_the_data_files() {
        let json = r#"{"name":"t","seed":1,"ticks":1,"map":{"base":"field"},"units":[]}"#;
        let data = r#"{"units":{},"movement":{},"maps":{"field":{"size_m":96}}}"#;
        let world = Scenario::from_json(json)
            .unwrap()
            .build(&GameData::from_json(data).unwrap(), 1)
            .unwrap();
        assert_eq!(world.terrain().size(), 96);
    }

    #[test]
    fn mines_can_be_there_from_the_beginning() {
        let line = "[[2000, 2000], [3000, 2000]]";
        let json = format!(
            r#"{{"name":"t","seed":1,"ticks":1,"map":{{"size_m":64}},"units":[],
            "mines":[{{"player":1,"line_cm":{line}}}]}}"#
        );
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let world = Scenario::from_json(&json).unwrap().build(&data, 1).unwrap();
        let known = |player| world.mines(player).count();
        assert_eq!(
            [None, Some(PlayerId(0)), Some(PlayerId(1))].map(known),
            [4, 0, 4]
        );
    }

    #[test]
    fn wire_of_a_map_is_there_from_the_beginning_and_can_be_mended() {
        let data = GameData::from_json(DATA).unwrap();
        let line = "[[2000,2000],[3000,2000]]";
        let json = format!(
            r#"{{"name":"t","seed":1,"ticks":1,"map":{{"size_m":64,"wires":[{line}]}},"units":[]}}"#
        );
        let mut world = Scenario::from_json(&json).unwrap().build(&data, 1).unwrap();
        assert!(world.terrain().surface(25, 20).is_wire());
        assert_eq!(world.trenches_to_dig().count(), 0);
        world.allow_sandbox();
        let blast = Action::Explode {
            at_cm: [2_500, 2_000],
            radius_cm: 180,
            depth_cm: 55,
        };
        assert!(world.apply(PlayerId(0), &blast));
        let damaged: Vec<_> = world.trenches_to_dig().map(|p| p.laid()).collect();
        assert_eq!(damaged, [Some(LineKind::Wire)]);
    }

    #[test]
    fn low_walls_of_a_map_stand_from_the_beginning_and_can_be_mended() {
        let json = r#"{"name":"t","seed":1,"ticks":1,"sandbox":true,"units":[],
            "map":{"base":"field","low_walls":[[[2000,6050],[3000,6050]]]}}"#;
        let data = r#"{"units":{},"movement":{},
            "maps":{"field":{"size_m":96,"trenches":[[[2550,1000],[2550,3000]]],
                "low_walls":[[[2000,2050],[3000,2050]]]}}}"#;
        let data = GameData::from_json(data).unwrap();
        let mut world = Scenario::from_json(json).unwrap().build(&data, 1).unwrap();
        let height = |x: usize, z: usize| world.terrain().height_cm(x, z);
        assert_eq!([height(22, 20), height(22, 60)], [LOW_WALL_CM; 2]);
        assert_eq!(height(25, 20), -TRENCH_DEPTH_CM, "the trench comes first");
        assert_eq!(world.trenches_to_dig().count(), 0);
        let blast = Action::Explode {
            at_cm: [2_250, 6_050],
            radius_cm: 180,
            depth_cm: 55,
        };
        assert!(world.apply(PlayerId(0), &blast));
        let mut damaged = world.trenches_to_dig();
        assert!(
            damaged
                .next()
                .is_some_and(|p| p.laid() == Some(LineKind::LowWall))
                && damaged.next().is_none()
        );
    }

    #[test]
    fn trenches_of_a_map_and_of_its_base_are_known_so_that_they_can_be_mended() {
        let json = r#"{"name":"t","seed":1,"ticks":1,"sandbox":true,"units":[],
            "map":{"base":"field","trenches":[[[2000,6050],[3000,6050]]]}}"#;
        let data = r#"{"units":{},"movement":{},
            "maps":{"field":{"size_m":96,"trenches":[[[2000,2050],[3000,2050]]]}}}"#;
        let data = GameData::from_json(data).unwrap();
        let mut world = Scenario::from_json(json).unwrap().build(&data, 1).unwrap();
        for (known, z) in [2_050, 6_050].into_iter().enumerate() {
            assert_eq!(world.trenches_to_dig().count(), known);
            let blast = Action::Explode {
                at_cm: [2_500, z],
                radius_cm: 180,
                depth_cm: 55,
            };
            assert!(world.apply(PlayerId(0), &blast));
        }
        assert_eq!(world.trenches_to_dig().count(), 2);
    }
}
