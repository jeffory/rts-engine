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
    /// How much of its usual damage a shot of those who come in does.
    harm_percent: i32,
    /// What keeps shots through the door off those inside, once they know, and
    /// off those who shoot in.
    walls_percent: i32,
    frame_percent: i32,
    /// For so long, on average, those inside go on looking out after somebody
    /// has come in behind them.
    surprise_ms: i32,
    grenade: Option<GrenadeDef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GrenadeDef {
    /// Until a squad has the next one ready.
    wait_s: i32,
    /// From the beginning of the throw until it goes off.
    fuse_ms: i32,
    /// To everybody inside, and how much it frightens them.
    damage: i32,
    suppression: i32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct ClearsKind {
    pub least_inside: usize,
    pub hit: i32,
    pub hit_back: i32,
    pub harm: i32,
    pub walls: i32,
    pub frame: i32,
    /// In ticks.
    pub surprise: u32,
    pub grenade: Option<GrenadeKind>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct GrenadeKind {
    /// Both in ticks.
    pub wait: u32,
    pub fuse: u32,
    pub damage: i32,
    pub suppression: i32,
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
            && (0..=1_000).contains(&def.harm_percent)
            && (0..=10_000).contains(&def.surprise_ms);
        if !sound {
            return Err(String::from("clears: out of range"));
        }
        let ticks = |ms: i32| (ms * TICK_RATE / 1_000) as u32;
        let grenade = def.grenade.map(|it| {
            // Whoever throws it has to get out of the way first.
            let sound = (0..=600).contains(&it.wait_s)
                && (1_000..=10_000).contains(&it.fuse_ms)
                && (0..=1_000).contains(&it.damage)
                && (0..=1_000).contains(&it.suppression);
            sound.then(|| GrenadeKind {
                wait: (it.wait_s * TICK_RATE) as u32,
                fuse: ticks(it.fuse_ms),
                damage: it.damage,
                suppression: it.suppression,
            })
        });
        let grenade = match grenade {
            Some(None) => return Err(String::from("clears: grenade: out of range")),
            other => other.flatten(),
        };
        Ok(ClearsKind {
            least_inside: usize::from(def.least_inside),
            hit: def.hit_percent,
            hit_back: def.hit_back_percent,
            harm: def.harm_percent,
            walls: def.walls_percent,
            frame: def.frame_percent,
            surprise: ticks(def.surprise_ms),
            grenade,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::format;

    fn clears(surprise_ms: i32, grenade: &str) -> Result<ClearsKind, String> {
        let def = format!(
            r#"{{ "least_inside": 4, "hit_percent": 60, "hit_back_percent": 30,
                "harm_percent": 150, "walls_percent": 50, "frame_percent": 75,
                "surprise_ms": {surprise_ms}{grenade} }}"#
        );
        ClearsKind::new(serde_json::from_str(&def).unwrap())
    }

    #[test]
    fn times_are_ticks_and_a_grenade_is_optional() {
        let without = clears(900, "").unwrap();
        assert_eq!((without.surprise, without.grenade), (18, None));
        let with =
            r#", "grenade": { "wait_s": 45, "fuse_ms": 2200, "damage": 60, "suppression": 250 }"#;
        let grenade = clears(900, with).unwrap().grenade.unwrap();
        assert_eq!((grenade.wait, grenade.fuse), (900, 44));
    }

    #[test]
    fn what_makes_no_sense_is_refused() {
        assert!(clears(-1, "").is_err());
        let at_once =
            r#", "grenade": { "wait_s": 45, "fuse_ms": 0, "damage": 60, "suppression": 250 }"#;
        assert!(clears(900, at_once).is_err());
    }
}
