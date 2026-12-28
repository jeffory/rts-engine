//! How close a unit of a kind goes to those it attacks before it stops to
//! shoot. `world::closing` is what comes of it.

use crate::fx::Fx;
use alloc::string::String;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClosingDef {
    /// It stops once so many of its people, in percent, have somebody to shoot
    /// at.
    percent: i32,
    /// Or once it has come this far since the first of them had.
    most_cm: i32,
    /// Or where the ground keeps so much of the fire off them, in percent.
    cover_percent: i32,
    /// Or if the enemies there are more than those who go closer. For how many
    /// people a gun counts that has to be set up, or a vehicle.
    gun_counts: i32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct ClosingKind {
    pub percent: i32,
    pub most: Fx,
    pub cover: i32,
    pub gun: i32,
}

impl ClosingKind {
    pub fn new(def: ClosingDef) -> Result<ClosingKind, String> {
        let sound = (1..=100).contains(&def.percent)
            && (0..=5_000).contains(&def.most_cm)
            && (1..=100).contains(&def.cover_percent)
            && (1..=100).contains(&def.gun_counts);
        if !sound {
            return Err(String::from("closes_in: out of range"));
        }
        Ok(ClosingKind {
            percent: def.percent,
            most: Fx::from_cm(def.most_cm),
            cover: def.cover_percent,
            gun: def.gun_counts,
        })
    }

    /// Whether so many of them are enough to stop for.
    pub fn is_enough(&self, shooting: usize, all: usize) -> bool {
        shooting as i32 * 100 >= self.percent * all as i32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::testing::SHIPPED;
    use alloc::format;

    fn closes_in(percent: i32, most: i32) -> Result<ClosingKind, String> {
        let def = format!(
            r#"{{ "percent": {percent}, "most_cm": {most}, "cover_percent": 40, "gun_counts": 12 }}"#
        );
        ClosingKind::new(serde_json::from_str(&def).unwrap())
    }

    #[test]
    fn it_takes_so_many_of_them() {
        let kind = closes_in(60, 1_500).unwrap();
        let least = |all| (0..=all).find(|&n| kind.is_enough(n, all)).unwrap();
        assert_eq!([1, 2, 3, 4, 5, 8].map(least), [1, 2, 2, 3, 3, 5]);
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        for (percent, most) in [(0, 1_500), (101, 1_500), (60, -1), (60, 6_000)] {
            assert!(closes_in(percent, most).is_err(), "{percent}, {most}");
        }
    }

    #[test]
    fn nobody_carries_a_gun_closer_that_has_to_be_set_up() {
        let data = GameData::from_json(SHIPPED).unwrap();
        let closers = data
            .units()
            .iter()
            .filter(|kind| kind.closes_in.0.is_some());
        assert!(closers.clone().count() > 0);
        for kind in closers {
            let sets_up = kind.weapons.iter().any(|&w| data.weapon(w).setup > 0);
            assert!(!sets_up && !kind.steers, "{}", kind.name);
            assert!(kind.uses_cover, "{} does not shoot from afar", kind.name);
        }
    }
}
