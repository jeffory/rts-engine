//! How a kind of unit gets people out of a structure: through the door, or by
//! shooting in from there. `world::raid` is what comes of it.

use crate::TICK_RATE;
use alloc::string::String;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClearsDef {
    /// With fewer left than this nobody goes in, and they shoot in from the door.
    least_inside: u16,
    /// The chance of a shot across a room, for those who come in and for those
    /// who were there.
    hit_percent: i32,
    hit_back_percent: i32,
    /// How much of the usual time passes between two shots across a room.
    reload_percent: i32,
    /// What keeps shots through the door off those inside, once they know, and
    /// off those who shoot in.
    walls_percent: i32,
    frame_percent: i32,
    /// For so long, on average, those inside go on looking out after somebody
    /// has come in behind them.
    surprise_ms: i32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct ClearsKind {
    pub least_inside: usize,
    pub hit: i32,
    pub hit_back: i32,
    pub reload: i32,
    pub walls: i32,
    pub frame: i32,
    /// In ticks.
    pub surprise: u32,
}

impl ClearsKind {
    pub fn new(def: ClearsDef) -> Result<ClearsKind, String> {
        let shares = [
            def.hit_percent,
            def.hit_back_percent,
            def.walls_percent,
            def.frame_percent,
        ];
        let sound = shares.iter().all(|share| (0..=100).contains(share))
            && (1..=100).contains(&def.reload_percent)
            && (0..=10_000).contains(&def.surprise_ms);
        if !sound {
            return Err(String::from("clears: out of range"));
        }
        Ok(ClearsKind {
            least_inside: usize::from(def.least_inside),
            hit: def.hit_percent,
            hit_back: def.hit_back_percent,
            reload: def.reload_percent,
            walls: def.walls_percent,
            frame: def.frame_percent,
            surprise: (def.surprise_ms * TICK_RATE / 1_000) as u32,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::format;

    fn clears(surprise_ms: i32) -> Result<ClearsKind, String> {
        let def = format!(
            r#"{{ "least_inside": 4, "hit_percent": 60, "hit_back_percent": 30,
                "walls_percent": 50, "frame_percent": 75,
                "reload_percent": 40, "surprise_ms": {surprise_ms} }}"#
        );
        ClearsKind::new(serde_json::from_str(&def).unwrap())
    }

    #[test]
    fn times_are_ticks() {
        assert_eq!(clears(900).unwrap().surprise, 18);
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        assert!(clears(-1).is_err());
    }
}
