//! When squads of a kind that attack a trench charge into it.
//! `world::assault` is what comes of it.

use crate::fx::Fx;
use alloc::string::String;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AssaultDef {
    /// So many of them for everyone who could stop them, in percent.
    odds_percent: i32,
    /// This is enough for those who are this close.
    close_odds_percent: i32,
    close_cm: i32,
    /// How much somebody counts who has their head down.
    low_percent: i32,
    /// For how many people a gun counts that has to be set up, or a vehicle.
    gun_counts: i32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct AssaultKind {
    pub odds: i32,
    pub close_odds: i32,
    pub close: Fx,
    pub low: i32,
    pub gun: i32,
}

impl AssaultKind {
    pub fn new(def: AssaultDef) -> Result<AssaultKind, String> {
        let sound = (1..=def.odds_percent).contains(&def.close_odds_percent)
            && def.odds_percent <= 10_000
            && (0..=10_000).contains(&def.close_cm)
            && (0..=100).contains(&def.low_percent)
            && (1..=100).contains(&def.gun_counts);
        if !sound {
            return Err(String::from("assaults: out of range"));
        }
        Ok(AssaultKind {
            odds: def.odds_percent,
            close_odds: def.close_odds_percent,
            close: Fx::from_cm(def.close_cm),
            low: def.low_percent,
            gun: def.gun_counts,
        })
    }

    /// Whether that many may go for others who count for so much, in percent
    /// of one.
    pub fn dares(&self, ours: usize, theirs: i32, close: bool) -> bool {
        let odds = if close { self.close_odds } else { self.odds };
        ours > 0 && ours as i32 * 10_000 >= odds * theirs
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::format;

    fn assaults(odds: i32, close: i32) -> Result<AssaultKind, String> {
        let def = format!(
            r#"{{ "odds_percent": {odds}, "close_odds_percent": {close}, "close_cm": 2500,
                "low_percent": 50, "gun_counts": 12 }}"#
        );
        AssaultKind::new(serde_json::from_str(&def).unwrap())
    }

    #[test]
    fn it_takes_fewer_from_close_by() {
        let kind = assaults(250, 150).unwrap();
        assert!(!kind.dares(16, 800, false));
        assert!(kind.dares(16, 800, true));
        assert!(kind.dares(20, 800, false));
        assert!(!kind.dares(8, 800, true));
        assert!(kind.dares(1, 0, false), "nobody could stop them");
        assert!(!kind.dares(0, 0, false), "nobody is there to go");
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        assert!(assaults(0, 0).is_err());
        assert!(assaults(150, 250).is_err(), "it would take more close by");
    }
}
