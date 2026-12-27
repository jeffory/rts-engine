//! What a kind of unit has to throw that goes off, as it is in the data. When it
//! does that and to whom is in `world::grenades`.

use crate::TICK_RATE;
use crate::weapon::{Weapon, WeaponId};
use alloc::format;
use alloc::string::String;
use core::ops::RangeInclusive;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GrenadesDef {
    /// What it does in the open. Has to be one that is lobbed and goes off.
    weapon: String,
    /// Until a squad has the next one ready.
    wait_s: i32,
    /// From when it comes down until it goes off, and until people notice it.
    fuse_ms: i32,
    notice_ms: i32,
    /// A squad throws one without being told if it hurts at least so many people,
    /// or all that are left of a unit. For those that come running it is `crowd`.
    least: i32,
    crowd: i32,
    inside: InsideDef,
}

/// One that goes off inside a structure, which hurts nobody of the side that it
/// is from.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InsideDef {
    /// From the beginning of the throw until it goes off.
    fuse_ms: i32,
    /// To everybody inside on average, and how much more or less one of them may
    /// get. Then how much it frightens them.
    damage: i32,
    damage_spread: i32,
    suppression: i32,
    /// For so long, on average, they do nothing at all.
    daze_ms: i32,
}

/// The same with times in ticks.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct GrenadesKind {
    pub weapon: WeaponId,
    pub wait: u32,
    pub fuse: u32,
    pub notice: u32,
    pub least: usize,
    pub crowd: usize,
    pub inside: Inside,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Inside {
    pub fuse: u32,
    pub damage: i32,
    pub spread: i32,
    pub suppression: i32,
    pub daze: u32,
}

impl GrenadesKind {
    pub fn new(def: GrenadesDef, weapons: &[Weapon]) -> Result<GrenadesKind, String> {
        let thrown = |w: &Weapon| w.name == def.weapon && w.blast.is_some() && w.lob.is_some();
        let weapon = weapons.iter().position(thrown);
        let weapon = weapon.ok_or_else(|| format!("grenades: cannot throw a {}", def.weapon))?;
        let inside = def.inside;
        let ranges: [(&str, i32, RangeInclusive<i32>); 10] = [
            ("wait_s", def.wait_s, 0..=600),
            ("fuse_ms", def.fuse_ms, 0..=10_000),
            ("notice_ms", def.notice_ms, 0..=10_000),
            ("least", def.least, 1..=100),
            ("crowd", def.crowd, 1..=100),
            // Whoever throws it has to get out of the way first.
            ("inside: fuse_ms", inside.fuse_ms, 1_000..=10_000),
            ("inside: damage", inside.damage, 0..=1_000),
            // More than that would heal some.
            (
                "inside: damage_spread",
                inside.damage_spread,
                0..=inside.damage,
            ),
            ("inside: suppression", inside.suppression, 0..=1_000),
            ("inside: daze_ms", inside.daze_ms, 0..=10_000),
        ];
        for (name, value, range) in ranges {
            if !range.contains(&value) {
                let (least, most) = (range.start(), range.end());
                return Err(format!("grenades: {name} must be {least} to {most}"));
            }
        }
        let ticks = |ms: i32| (ms * TICK_RATE / 1_000) as u32;
        Ok(GrenadesKind {
            weapon: weapon as WeaponId,
            wait: (def.wait_s * TICK_RATE) as u32,
            fuse: ticks(def.fuse_ms),
            notice: ticks(def.notice_ms),
            least: def.least as usize,
            crowd: def.crowd as usize,
            inside: Inside {
                fuse: ticks(inside.fuse_ms),
                damage: inside.damage,
                spread: inside.damage_spread,
                suppression: inside.suppression,
                daze: ticks(inside.daze_ms),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::testing::DATA;

    fn grenades(weapon: &str, fuse_ms: i32, spread: i32) -> Result<GrenadesKind, String> {
        let def = format!(
            r#"{{ "weapon": "{weapon}", "wait_s": 45, "fuse_ms": 1500, "notice_ms": 300,
                "least": 3, "crowd": 5, "inside": {{ "fuse_ms": {fuse_ms}, "damage": 60,
                "damage_spread": {spread}, "suppression": 250, "daze_ms": 1800 }} }}"#
        );
        let data = GameData::from_json(DATA).unwrap();
        GrenadesKind::new(serde_json::from_str(&def).unwrap(), data.weapons())
    }

    #[test]
    fn times_are_ticks() {
        let kind = grenades("mortar", 2_200, 40).unwrap();
        assert_eq!((kind.wait, kind.fuse, kind.notice), (900, 30, 6));
        assert_eq!((kind.inside.fuse, kind.inside.daze), (44, 36));
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        assert!(grenades("mortar", 0, 40).is_err(), "it goes off at once");
        let healing = grenades("mortar", 2_200, 80).unwrap_err();
        assert!(healing.contains("damage_spread"), "{healing}");
        for weapon in ["rifle", "cannon", "stone"] {
            assert!(grenades(weapon, 2_200, 40).unwrap_err().contains(weapon));
        }
    }
}
