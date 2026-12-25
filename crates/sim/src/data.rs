//! Content definitions, loaded from the JSON files in `data/`.

use crate::TICK_RATE;
use crate::fx::Fx;
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde::Deserialize;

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
}

impl GameData {
    pub fn from_json(units: &str) -> Result<GameData, String> {
        let defs: BTreeMap<String, UnitDef> =
            serde_json::from_str(units).map_err(|e| format!("unit data: {e}"))?;
        let mut units = Vec::new();
        for (name, def) in defs {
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
        Ok(GameData { units })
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
        let data = GameData::from_json(include_str!("../../../data/units.json")).unwrap();
        let rifles = data.unit(data.find_unit("rifle_squad").unwrap());
        assert_eq!(rifles.members, 8);
        assert_eq!(rifles.speed_per_tick, Fx::from_cm(21));
        assert!(data.find_unit("no_such_unit").is_none());
    }

    #[test]
    fn a_misspelt_field_is_an_error_not_a_silent_default() {
        let bad = r#"{"a":{"members":1,"speed_cm_s":100,"spacing_cm":100,"sped":1}}"#;
        assert!(GameData::from_json(bad).unwrap_err().contains("sped"));
    }

    #[test]
    fn units_need_at_least_one_member() {
        let bad = r#"{"a":{"members":0,"speed_cm_s":100,"spacing_cm":100}}"#;
        assert!(GameData::from_json(bad).unwrap_err().contains("members"));
    }
}
