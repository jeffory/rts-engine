//! Content definitions, loaded from the JSON files in `data/`.

use crate::TICK_RATE;
use crate::fx::Fx;
use crate::map::MapDef;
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
    speed_cm_s: i32,
    spacing_cm: i32,
}

#[derive(Clone, Hash, Debug)]
pub struct UnitKind {
    pub name: String,
    pub members: u16,
    pub speed_per_tick: Fx,
    /// Distance between neighbours in formation.
    pub spacing: Fx,
}

#[derive(Clone, Hash, Debug)]
pub struct GameData {
    units: Vec<UnitKind>,
    maps: BTreeMap<String, MapDef>,
}

impl GameData {
    pub fn from_json(files: &str) -> Result<GameData, String> {
        let files: Files = serde_json::from_str(files).map_err(|e| format!("data: {e}"))?;
        let mut units = Vec::new();
        for (name, def) in files.units {
            if def.members == 0 || def.speed_cm_s < 0 || def.spacing_cm <= 0 {
                return Err(format!(
                    "unit data: {name}: members and spacing_cm must be positive, speed_cm_s not negative"
                ));
            }
            units.push(UnitKind {
                members: def.members,
                speed_per_tick: Fx::from_cm(def.speed_cm_s) / Fx::from_int(TICK_RATE),
                spacing: Fx::from_cm(def.spacing_cm),
                name: name.to_string(),
            });
        }
        Ok(GameData {
            units,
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

    #[test]
    fn a_misspelt_field_is_an_error_not_a_silent_default() {
        let bad = r#"{"units":{"a":{"members":1,"speed_cm_s":100,"spacing_cm":100,"sped":1}}}"#;
        assert!(GameData::from_json(bad).unwrap_err().contains("sped"));
    }

    #[test]
    fn units_need_at_least_one_member() {
        let bad = r#"{"units":{"a":{"members":0,"speed_cm_s":100,"spacing_cm":100}}}"#;
        assert!(GameData::from_json(bad).unwrap_err().contains("members"));
    }
}
