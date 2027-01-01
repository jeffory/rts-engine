//! What weapons do, loaded from `data/weapons.json`.

use crate::TICK_RATE;
use crate::fx::{Fx, Turn, Vec2};
use crate::hash::{Added, Unhashed};
use alloc::format;
use alloc::string::String;
use serde::Deserialize;

/// Index into the weapon table. Weapons are numbered in name order.
pub type WeaponId = u8;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WeaponDef {
    range_cm: i32,
    /// Cannot hit anything closer than this.
    #[serde(default)]
    min_range_cm: i32,
    /// Chance to hit someone without cover, close by and at full range.
    near_percent: i32,
    far_percent: i32,
    /// Shots fired one after the other before it has to reload.
    #[serde(default = "one")]
    burst: u16,
    #[serde(default)]
    burst_gap_ms: i32,
    reload_ms: i32,
    /// Out of the health in the unit data.
    damage: i32,
    /// Compared with a unit's armour. See `Weapon::effect_on`.
    penetration: i32,
    /// How much one shot frightens those near where it goes. At 1000 a squad
    /// has had all it can take.
    #[serde(default)]
    suppression: i32,
    #[serde(default = "three_metres")]
    suppression_radius_cm: i32,
    /// How much of the protection that cover gives also helps the nerves, in
    /// percent.
    #[serde(default = "three_fifths")]
    cover_calms_percent: i32,
    /// How often it hits people who run at it, in percent of what is usual.
    #[serde(default = "as_usual")]
    runners_percent: i32,
    /// How well it can be fired on the move. Zero means not at all.
    #[serde(default)]
    moving_percent: i32,
    /// Has to be set up after every move, and again to fire outside its arc.
    #[serde(default)]
    setup_ms: i32,
    /// How long its carrier then takes to pack it up before walking away.
    #[serde(default)]
    pack_ms: i32,
    #[serde(default = "all_round")]
    arc_deg: i32,
    /// For guns that can be rested on an edge: what that is good for.
    #[serde(default)]
    rest: Option<RestDef>,
    #[serde(default)]
    blast: Option<BlastDef>,
    #[serde(default)]
    lob: Option<LobDef>,
    /// Can be ordered to fire at a place where nobody is. Only for shells that
    /// go off there.
    #[serde(default)]
    at_places: bool,
    /// How much of that harm it does to the walls of a structure.
    walls_percent: Option<i32>,
    /// Claws and the like. The range counts from the edge of the target's
    /// body, and only what can be walked up to can be reached.
    #[serde(default)]
    melee: bool,
    /// Whoever strikes with it goes off right where they are, and is dead then. Only
    /// for a blow with a blast.
    #[serde(default)]
    spends_itself: bool,
    /// How much of its harm it does to whoever flies, in percent, and more than all of
    /// it if it is made for that. Zero means that it cannot be pointed up there.
    #[serde(default)]
    high_percent: i32,
}

/// Both in percent of what they are without an edge.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RestDef {
    setup_percent: i32,
    hit_percent: i32,
}

/// For shells that go off where they land.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BlastDef {
    radius_cm: i32,
    crater_radius_cm: i32,
    crater_depth_cm: i32,
    /// How much of the usual protection cover gives against it.
    cover_percent: i32,
}

/// For weapons that fire over obstacles at what somebody else can see.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LobDef {
    shell_cm_s: i32,
    /// How far off it can land, at full range.
    scatter_cm: i32,
    /// It takes at least this long, also to right below.
    #[serde(default)]
    least_ms: i32,
}

fn one() -> u16 {
    1
}

fn three_metres() -> i32 {
    300
}

fn three_fifths() -> i32 {
    60
}

fn as_usual() -> i32 {
    100
}

fn all_round() -> i32 {
    360
}

#[derive(Clone, Hash, Debug)]
pub struct Weapon {
    pub name: String,
    pub range: Fx,
    pub min_range: Fx,
    near_percent: i32,
    far_percent: i32,
    pub burst: u16,
    pub burst_gap: u16,
    pub reload: u16,
    pub damage: i32,
    penetration: i32,
    pub suppression: i32,
    pub suppression_radius: Fx,
    cover_calms: Unhashed<i32>,
    pub runners_percent: Unhashed<i32>,
    pub moving_percent: i32,
    /// In ticks.
    pub setup: u16,
    pub pack: u16,
    /// Cosine of half its arc.
    pub arc: Fx,
    /// The same arc for the page, whole and in degrees.
    pub arc_deg: Unhashed<i32>,
    pub rest: Option<Rest>,
    pub blast: Option<Blast>,
    pub lob: Option<Lob>,
    pub at_places: Unhashed<bool>,
    pub melee: bool,
    pub spends_itself: Unhashed<bool>,
    walls_percent: Added<i32>,
    pub high_percent: Unhashed<i32>,
}

/// What resting it on an edge is good for.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Rest {
    /// In ticks, instead of `Weapon::setup`.
    pub setup: u16,
    pub hit_percent: i32,
}

#[derive(Clone, Copy, Hash, Debug)]
pub struct Blast {
    pub radius: Fx,
    pub crater_radius_cm: i32,
    pub crater_depth_cm: i32,
    pub cover_percent: i32,
}

#[derive(Clone, Copy, Hash, Debug)]
pub struct Lob {
    pub speed_per_tick: Fx,
    pub scatter: Fx,
    /// In ticks.
    pub least: Unhashed<u16>,
}

impl Weapon {
    pub fn new(name: String, def: WeaponDef) -> Result<Weapon, String> {
        let percent = [
            def.near_percent,
            def.far_percent,
            def.moving_percent,
            def.blast.as_ref().map_or(0, |b| b.cover_percent),
        ];
        let sound = percent.iter().chain(&def.walls_percent).all(|p| (0..=100).contains(p))
            && (50..=20_000).contains(&def.range_cm)
            && (0..def.range_cm).contains(&def.min_range_cm)
            && (1..=100).contains(&def.burst)
            && (50..=60_000).contains(&def.reload_ms)
            && (0..=60_000).contains(&def.burst_gap_ms)
            && (0..=60_000).contains(&def.setup_ms)
            && (0..=60_000).contains(&def.pack_ms)
            && def.rest.as_ref().is_none_or(|r| {
                (1..=100).contains(&r.setup_percent) && (100..=1_000).contains(&r.hit_percent)
            })
            // Half of it is worked out with `Turn`, which ends at 45 degrees.
            && ((1..=90).contains(&def.arc_deg) || def.arc_deg == 360)
            && (0..=100_000).contains(&def.damage)
            && (0..=1_000).contains(&def.suppression)
            && (0..=2_000).contains(&def.suppression_radius_cm)
            && (0..=100).contains(&def.cover_calms_percent)
            && (100..=1_000).contains(&def.runners_percent)
            && def.blast.as_ref().is_none_or(|b| {
                (1..=1_500).contains(&b.radius_cm)
                    && (0..=1_500).contains(&b.crater_radius_cm)
                    && (0..=250).contains(&b.crater_depth_cm)
            })
            && !(def.melee && def.lob.is_some())
            && (0..=1_000).contains(&def.high_percent)
            && !(def.high_percent > 0 && (def.melee || def.lob.is_some()))
            && !(def.at_places && def.blast.is_none())
            && !(def.spends_itself && !(def.melee && def.blast.is_some()))
            && def.lob.as_ref().is_none_or(|l| {
                (100..=20_000).contains(&l.shell_cm_s)
                    && (0..=2_000).contains(&l.scatter_cm)
                    && (0..=10_000).contains(&l.least_ms)
            });
        if !sound {
            return Err(format!("weapon data: {name}: out of range"));
        }
        let ticks = |ms: i32| (ms * TICK_RATE / 1_000) as u16;
        Ok(Weapon {
            name,
            melee: def.melee,
            spends_itself: Unhashed(def.spends_itself),
            walls_percent: Added(def.walls_percent),
            high_percent: Unhashed(def.high_percent),
            at_places: Unhashed(def.at_places),
            range: Fx::from_cm(def.range_cm),
            min_range: Fx::from_cm(def.min_range_cm),
            near_percent: def.near_percent,
            far_percent: def.far_percent,
            burst: def.burst,
            burst_gap: ticks(def.burst_gap_ms).max(1),
            reload: ticks(def.reload_ms).max(1),
            damage: def.damage,
            penetration: def.penetration,
            suppression: def.suppression,
            suppression_radius: Fx::from_cm(def.suppression_radius_cm),
            cover_calms: Unhashed(def.cover_calms_percent),
            runners_percent: Unhashed(def.runners_percent),
            moving_percent: def.moving_percent,
            setup: ticks(def.setup_ms),
            pack: ticks(def.pack_ms),
            rest: def.rest.map(|r| Rest {
                setup: ticks(def.setup_ms * r.setup_percent / 100),
                hit_percent: r.hit_percent,
            }),
            arc: if def.arc_deg == 360 {
                Fx::from_int(-2)
            } else {
                Turn::from_degrees(def.arc_deg, 2).cos()
            },
            arc_deg: Unhashed(def.arc_deg),
            blast: def.blast.map(|b| Blast {
                radius: Fx::from_cm(b.radius_cm),
                crater_radius_cm: b.crater_radius_cm,
                crater_depth_cm: b.crater_depth_cm,
                cover_percent: b.cover_percent,
            }),
            lob: def.lob.map(|l| Lob {
                speed_per_tick: Fx::from_cm(l.shell_cm_s) / Fx::from_int(TICK_RATE),
                scatter: Fx::from_cm(l.scatter_cm),
                least: Unhashed(ticks(l.least_ms)),
            }),
        })
    }

    /// Chance to hit someone who has no cover, in percent.
    pub fn chance_at(&self, distance: Fx) -> i32 {
        let part = (distance * Fx::from_int(100) / self.range).raw() >> 16;
        self.near_percent + (self.far_percent - self.near_percent) * part.clamp(0, 100) / 100
    }

    /// Whether it has to be turned round to fire to the side.
    pub fn has_arc(&self) -> bool {
        self.arc >= Fx::from_int(-1)
    }

    /// Whether it can fire in some direction while the middle of its arc is
    /// `aim`.
    pub fn covers(&self, aim: Vec2, way: Vec2) -> bool {
        aim.dot(way.with_length(Fx::from_int(1))) >= self.arc
    }

    /// How much of its damage goes through armour, in percent: all of it if it
    /// penetrates, and nothing if the armour is twice as strong.
    pub fn effect_on(&self, armour: i32) -> i32 {
        if self.penetration >= armour {
            return 100;
        }
        ((2 * self.penetration - armour) * 100 / armour).max(0)
    }

    /// The health that one shot takes from walls with this armour.
    pub fn harm_to_walls(&self, armour: i32) -> i32 {
        let percent = self.walls_percent.0.unwrap_or(100);
        self.damage * self.effect_on(armour) / 100 * percent / 100
    }

    /// The same in percent of its damage. Nothing if no health is lost by it.
    pub fn effect_on_walls(&self, armour: i32) -> i32 {
        match self.harm_to_walls(armour) {
            0 => 0,
            _ => (self.effect_on(armour) * self.walls_percent.0.unwrap_or(100) / 100).max(1),
        }
    }

    /// How much of the protection that cover gives counts against it.
    pub fn cover_percent(&self) -> i32 {
        self.blast.map_or(100, |b| b.cover_percent)
    }

    /// How much one shot frightens somebody whom the ground protects so much.
    pub fn fright_behind(&self, protection: i32) -> i32 {
        self.suppression * (100 - protection * self.cover_calms.0 / 100) / 100
    }
}

/// At the edge of a blast this much of the damage is left, in percent.
const EDGE_OF_BLAST: i32 = 25;

/// How much of it is left this far out, in percent.
pub fn left_of_blast(distance: Fx, radius: Fx) -> i32 {
    let out = (distance * Fx::from_int(100) / radius.max(Fx::from_cm(1))).raw() >> 16;
    100 - out * (100 - EDGE_OF_BLAST) / 100
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::string::ToString;

    fn weapon(fields: &str) -> Result<Weapon, String> {
        let json = format!(
            r#"{{"near_percent":60,"far_percent":20,"reload_ms":1000,"damage":30,"penetration":10,{fields}}}"#
        );
        let def = serde_json::from_str(&json).map_err(|e| e.to_string())?;
        Weapon::new("gun".to_string(), def)
    }

    #[test]
    fn accuracy_falls_off_with_distance() {
        let gun = weapon(r#""range_cm":5000"#).unwrap();
        let at = |m: i32| gun.chance_at(Fx::from_int(m));
        assert_eq!((at(0), at(25), at(50), at(80)), (60, 40, 20, 20));
    }

    #[test]
    fn armour_stops_what_does_not_go_through() {
        let gun = weapon(r#""range_cm":5000"#).unwrap();
        let through = [0, 10, 15, 20, 60].map(|armour| gun.effect_on(armour));
        assert_eq!(through, [100, 100, 33, 0, 0]);
    }

    #[test]
    fn walls_can_take_less_harm_than_people() {
        let usual = weapon(r#""range_cm":5000"#).unwrap();
        assert_eq!([0, 15, 20].map(|a| usual.harm_to_walls(a)), [30, 9, 0]);
        let light = weapon(r#""range_cm":5000,"walls_percent":50"#).unwrap();
        assert_eq!([0, 15, 20].map(|a| light.harm_to_walls(a)), [15, 4, 0]);
        assert_eq!(light.effect_on(0), 100, "people are no walls");
        // What would do no harm in the end does nothing.
        let none = weapon(r#""range_cm":5000,"walls_percent":10"#).unwrap();
        assert_eq!((none.harm_to_walls(15), none.effect_on_walls(15)), (0, 0));
        assert_eq!((none.harm_to_walls(0), none.effect_on_walls(0)), (3, 10));
        assert!(weapon(r#""range_cm":5000,"walls_percent":-1"#).is_err());
    }

    #[test]
    fn cover_calms_as_much_as_the_weapon_lets_it() {
        let fright = |more: &str, protection| {
            let gun = weapon(&format!(r#""range_cm":5000,"suppression":20{more}"#)).unwrap();
            gun.fright_behind(protection)
        };
        assert_eq!((fright("", 0), fright("", 50)), (20, 14));
        assert_eq!(fright(r#","cover_calms_percent":100"#, 50), 10);
    }

    #[test]
    fn times_are_whole_ticks_and_never_zero() {
        let gun = weapon(r#""range_cm":5000,"burst":5,"burst_gap_ms":10,"setup_ms":1500"#).unwrap();
        assert_eq!((gun.reload, gun.burst_gap, gun.setup), (20, 1, 30));
    }

    #[test]
    fn nonsense_is_refused_by_name() {
        for bad in [
            r#""range_cm":0"#,
            r#""range_cm":5000,"min_range_cm":6000"#,
            r#""range_cm":5000,"arc_deg":0"#,
            r#""range_cm":5000,"arc_deg":120"#,
            r#""range_cm":5000,"moving_percent":120"#,
            r#""range_cm":5000,"cover_calms_percent":101"#,
            r#""range_cm":5000,"runners_percent":99"#,
            r#""range_cm":5000,"at_places":true"#,
        ] {
            assert!(weapon(bad).unwrap_err().contains("gun"), "{bad}");
        }
    }
}
