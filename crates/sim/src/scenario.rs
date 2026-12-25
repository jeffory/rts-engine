//! Scripted test battles.

use crate::command::{Command, PlayerId, UnitId};
use crate::data::GameData;
use crate::fx::{Fx, Vec2};
use crate::map::MapDef;
use crate::world::World;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scenario {
    pub name: String,
    pub seed: u64,
    /// How many seeds `sim-cli check` tries, counting up from `seed`.
    #[serde(default = "one")]
    pub seeds: u32,
    /// How long a headless run lasts.
    pub ticks: u32,
    pub map: MapDef,
    /// Allows commands that exist for testing, such as `explode`.
    #[serde(default)]
    pub sandbox: bool,
    /// Unit ids follow this order, starting at 0.
    pub units: Vec<UnitPlacement>,
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub assertions: Vec<Assertion>,
}

fn one() -> u32 {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnitPlacement {
    pub player: PlayerId,
    pub kind: String,
    pub at_cm: [i32; 2],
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
}

impl Scenario {
    pub fn from_json(json: &str) -> Result<Scenario, String> {
        serde_json::from_str(json).map_err(|e| format!("scenario: {e}"))
    }

    pub fn build(&self, data: &GameData, seed: u64) -> Result<World, String> {
        let mut world = World::new(data.clone(), self.map.build(data.maps())?, seed);
        if self.sandbox {
            world.allow_sandbox();
        }
        for unit in &self.units {
            let kind = data
                .find_unit(&unit.kind)
                .ok_or_else(|| format!("scenario: no unit kind called {}", unit.kind))?;
            world.spawn_unit(unit.player, kind, Vec2::from_cm(unit.at_cm));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::testing::DATA;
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
    fn a_scenario_can_use_a_map_from_the_data_files() {
        let json = r#"{"name":"t","seed":1,"ticks":1,"map":{"base":"field"},"units":[]}"#;
        let data = r#"{"units":{},"movement":{},"maps":{"field":{"size_m":96}}}"#;
        let world = Scenario::from_json(json)
            .unwrap()
            .build(&GameData::from_json(data).unwrap(), 1)
            .unwrap();
        assert_eq!(world.terrain().size(), 96);
    }
}
