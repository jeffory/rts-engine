//! Content definitions, loaded from the JSON files in `data/`.

use crate::TICK_RATE;
use crate::fx::{Fx, Turn};
use crate::map::MapDef;
use crate::nav::{ClassDef, ClassId, MoveClass};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde::Deserialize;

/// Everything in `data/`, joined by whoever loads it into one object with a
/// key per file.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Files {
    units: BTreeMap<String, UnitDef>,
    movement: BTreeMap<String, ClassDef>,
    #[serde(default)]
    maps: BTreeMap<String, MapDef>,
}

/// Index into the unit table. Kinds are numbered in name order.
pub type UnitKindId = u16;

/// Quantities carry their unit in the field name and are whole numbers, so
/// loading data never involves a float.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UnitDef {
    members: u16,
    /// Name of a movement class.
    movement: String,
    /// Can only go the way it faces, like a vehicle.
    #[serde(default)]
    steers: bool,
    speed_cm_s: i32,
    accel_cm_s2: i32,
    turn_deg_s: i32,
    /// Size of the space one member takes up.
    radius_cm: i32,
    spacing_cm: i32,
    /// How much deeper one member makes a metre of trench per second. Units
    /// without this cannot dig.
    #[serde(default)]
    digs_cm_s: i32,
}

#[derive(Clone, Hash, Debug)]
pub struct UnitKind {
    pub name: String,
    pub members: u16,
    pub movement: ClassId,
    pub steers: bool,
    pub speed_per_tick: Fx,
    /// Most that the speed changes in one tick.
    pub accel_per_tick: Fx,
    pub turn_per_tick: Turn,
    pub radius: Fx,
    /// Distance between neighbours in formation.
    pub spacing: Fx,
    /// In metres. Zero if it cannot dig.
    pub digs_per_tick: Fx,
}

#[derive(Clone, Hash, Debug)]
pub struct GameData {
    units: Vec<UnitKind>,
    classes: Vec<MoveClass>,
    maps: BTreeMap<String, MapDef>,
}

impl GameData {
    pub fn from_json(files: &str) -> Result<GameData, String> {
        let files: Files = serde_json::from_str(files).map_err(|e| format!("data: {e}"))?;
        let classes: Vec<MoveClass> = files
            .movement
            .into_iter()
            .map(|(name, def)| MoveClass { name, def })
            .collect();
        for class in &classes {
            let def = &class.def;
            let sound = def.max_step_cm > 0
                && (0..=1_000).contains(&def.climb_cost_cm)
                && (10..=100).contains(&def.trench_speed_percent)
                && (0..=4).contains(&def.clearance_m);
            if !sound {
                return Err(format!("movement data: {}: out of range", class.name));
            }
        }
        let mut units = Vec::new();
        for (name, def) in files.units {
            // Half a cell per tick, so that nothing jumps over a wall.
            let fastest = 50 * TICK_RATE;
            let positive = [
                i32::from(def.members),
                def.speed_cm_s,
                def.accel_cm_s2,
                def.turn_deg_s,
                def.radius_cm,
                def.spacing_cm,
            ];
            if !(0..=400).contains(&def.digs_cm_s) {
                return Err(format!("unit data: {name}: digs_cm_s must be 0 to 400"));
            }
            if positive.iter().any(|&v| v <= 0) || def.speed_cm_s > fastest * 6 / 5 {
                return Err(format!(
                    "unit data: {name}: members and sizes must be positive, and speed_cm_s at most {}",
                    fastest * 6 / 5
                ));
            }
            let movement = classes
                .iter()
                .position(|c| c.name == def.movement)
                .ok_or_else(|| format!("unit data: {name}: no movement called {}", def.movement))?;
            units.push(UnitKind {
                members: def.members,
                movement: movement as ClassId,
                steers: def.steers,
                speed_per_tick: Fx::from_cm(def.speed_cm_s) / Fx::from_int(TICK_RATE),
                accel_per_tick: Fx::from_cm(def.accel_cm_s2) / Fx::from_int(TICK_RATE * TICK_RATE),
                turn_per_tick: Turn::from_degrees(def.turn_deg_s, TICK_RATE),
                radius: Fx::from_cm(def.radius_cm),
                spacing: Fx::from_cm(def.spacing_cm),
                digs_per_tick: Fx::from_cm(def.digs_cm_s) / Fx::from_int(TICK_RATE),
                name: name.to_string(),
            });
        }
        Ok(GameData {
            units,
            classes,
            maps: files.maps,
        })
    }

    pub fn find_unit(&self, name: &str) -> Option<UnitKindId> {
        self.units
            .iter()
            .position(|u| u.name == name)
            .map(|i| i as UnitKindId)
    }

    pub fn unit(&self, id: UnitKindId) -> &UnitKind {
        &self.units[usize::from(id)]
    }

    pub fn maps(&self) -> &BTreeMap<String, MapDef> {
        &self.maps
    }

    pub fn classes(&self) -> &[MoveClass] {
        &self.classes
    }

    pub fn units(&self) -> &[UnitKind] {
        &self.units
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Fx;

    #[test]
    fn shipped_unit_data_loads() {
        let data = GameData::from_json(concat!(
            r#"{"units":"#,
            include_str!("../../../data/units.json"),
            r#","movement":"#,
            include_str!("../../../data/movement.json"),
            r#","maps":"#,
            include_str!("../../../data/maps.json"),
            "}"
        ))
        .unwrap();
        assert!(data.maps().contains_key("broken_ridge"));
        let rifles = data.unit(data.find_unit("rifle_squad").unwrap());
        assert_eq!(rifles.members, 8);
        assert_eq!(rifles.speed_per_tick, Fx::from_cm(21));
        assert!(data.find_unit("no_such_unit").is_none());
    }

    fn with_unit(fields: &str) -> Result<GameData, String> {
        GameData::from_json(&format!(
            r#"{{"units":{{"a":{{"speed_cm_s":100,"accel_cm_s2":100,"turn_deg_s":90,"radius_cm":30,"spacing_cm":100,{fields}}}}},
            "movement":{{"foot":{{"max_step_cm":110,"climb_step_cm":260,"climb_cost_cm":220,"trench_speed_percent":85,"clearance_m":0}}}}}}"#
        ))
    }

    #[test]
    fn a_misspelt_field_is_an_error_not_a_silent_default() {
        assert!(with_unit(r#""members":1,"movement":"foot""#).is_ok());
        let bad = with_unit(r#""members":1,"movement":"foot","sped":1"#);
        assert!(bad.unwrap_err().contains("sped"));
    }

    #[test]
    fn units_need_members_and_a_movement_class_that_exists() {
        let none = with_unit(r#""members":0,"movement":"foot""#);
        assert!(none.unwrap_err().contains("members"));
        let hover = with_unit(r#""members":1,"movement":"hover""#);
        assert!(hover.unwrap_err().contains("hover"));
    }
}
