//! What each kind of unit is good for, for a player who does not know the
//! numbers. How well a weapon does against armour is up to `Effect`, as for the
//! signs beside the mouse. Here it is put together for whole units.

use crate::armour::{Armour, Side};
use crate::data::{GameData, UnitKind, UnitKindId};
use crate::effect::Effect;
use crate::fx::{Fx, Vec2};
use crate::structure::{StructureKind, StructureKindId};
use crate::weapon::{Weapon, left_of_blast};
use alloc::vec::Vec;

/// A unit does well only if it needs at most this long, in percent of what the
/// quickest one that shoots needs. That is one of its own side: what a side can do
/// about something does not change with who else there is. A side on which nobody
/// shoots only has to keep up with the slowest of the others. The limit lies in the
/// widest gap near two. See `docs/decisions.md`.
const QUICK_ENOUGH: i64 = 200;

/// Something to shoot at, and how good every kind of unit is at it, the
/// quickest first.
#[derive(Debug)]
pub struct Target {
    pub what: What,
    pub by: Vec<Merit>,
}

#[derive(PartialEq, Eq, Debug)]
pub enum What {
    /// Those who take cover are one target if they can take the same.
    Units(Vec<UnitKindId>),
    Structure(StructureKindId),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Merit {
    pub kind: UnitKindId,
    pub effect: Effect,
    pub catch: Option<Catch>,
    /// How long it takes from the front in the open, if it ever ends.
    ticks: Option<i64>,
}

/// What it takes to do that much.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Catch {
    /// Nothing gets through in front, but something does here.
    Only(Side),
    /// It does a little in front, and well here.
    Better(Side),
    /// Through the ports and the door, right at the walls.
    UpClose,
}

/// What there is to know about a target to hit it.
struct Body {
    armour: Armour,
    health: i32,
    members: usize,
    spacing: Fx,
    /// For those who run all the time.
    speed: Fx,
    is_wall: bool,
    /// Those inside can be shot at through its ports.
    has_ports: bool,
}

/// Everything that can be shot at. Soldiers come first, then other units by
/// their armour, and structures last.
pub fn targets(data: &GameData) -> Vec<Target> {
    let mut alike: Vec<Vec<UnitKindId>> = Vec::new();
    for (id, kind) in data.selectable() {
        let same = |other: &UnitKind| {
            let covers = kind.uses_cover && other.uses_cover;
            covers && (kind.armour, kind.health) == (other.armour, other.health)
        };
        match alike.iter_mut().find(|known| same(data.unit(known[0]))) {
            Some(known) => known.push(id),
            None => alike.push(Vec::from([id])),
        }
    }
    alike.sort_by_key(|kinds| {
        let kind = data.unit(kinds[0]);
        (!kind.uses_cover, kind.armour.at(Side::Front))
    });
    let units = alike.into_iter().map(|kinds| {
        // The largest of these squads stands for all of them.
        let largest = kinds.iter().max_by_key(|&&id| data.unit(id).members);
        let body = Body::of_unit(data.unit(*largest.unwrap_or(&kinds[0])));
        (What::Units(kinds), body)
    });
    let structures = (0..).zip(data.structures());
    // Those that others can hold, that shoot, or that a side falls with.
    let is_main = |id| data.sides().all.iter().any(|side| side.main == id);
    let structures =
        structures.filter(|(id, kind)| kind.room() > 0 || kind.gun.0.is_some() || is_main(*id));
    let structures = structures.map(|(id, kind)| (What::Structure(id), Body::of_structure(kind)));
    let all = units.chain(structures).map(|(what, body)| Target {
        what,
        by: rank(data, &body),
    });
    all.collect()
}

/// The same for a weapon that nobody carries. Walls are nothing to shoot at for it.
pub fn effect_on(data: &GameData, weapon: &Weapon, what: &What) -> Option<Effect> {
    let What::Units(kinds) = what else {
        return None;
    };
    let armour = data.unit(*kinds.first()?).armour;
    Some(Effect::of(weapon, armour, Side::Front))
}

fn rank(data: &GameData, body: &Body) -> Vec<Merit> {
    let mut all: Vec<Merit> = data
        .selectable()
        .map(|(id, kind)| Merit::of(data, id, kind, body))
        .collect();
    // Whoever has to get there first would make all who shoot look slow.
    let shooting = all.iter().filter(|m| m.is_shooting(data));
    let shooting: Vec<(UnitKindId, i64)> =
        shooting.filter_map(|m| Some((m.kind, m.ticks?))).collect();
    let quickest_of = |is_one: &dyn Fn(UnitKindId) -> bool| {
        let those = shooting.iter().filter(|(kind, _)| is_one(*kind));
        those.map(|&(_, ticks)| ticks).min()
    };
    let of_sides = data.sides().all.iter();
    let of_sides = of_sides.filter_map(|side| quickest_of(&|kind| side.has(kind)));
    let of_others = of_sides.max().or_else(|| quickest_of(&|_| true));
    for merit in &mut all {
        let beside = quickest_of(&|kind| data.sides().are_together(merit.kind, kind));
        let quickest = beside.or(of_others);
        let too_long = |quickest| {
            let ticks = merit.ticks;
            ticks.is_none_or(|ticks| ticks * 100 > quickest * QUICK_ENOUGH)
        };
        if quickest.is_some_and(too_long) {
            merit.effect = merit.effect.min(Effect::Little);
        }
    }
    all.sort_by_key(|m| m.ticks.unwrap_or(i64::MAX));
    all
}

impl Merit {
    /// What armour and walls have to say about it. It does not know yet
    /// whether somebody else is much quicker.
    fn of(data: &GameData, id: UnitKindId, kind: &UnitKind, body: &Body) -> Merit {
        let weapons = || kind.arms().map(|w| data.weapon(w));
        let best = |side| {
            let effects = weapons().map(|w| match body.is_wall {
                true => Effect::of_share(w.effect_on_walls(body.armour.at(side))),
                false => Effect::of(w, body.armour, side),
            });
            effects.max().unwrap_or(Effect::Nothing)
        };
        let front = best(Side::Front);
        let thin = |least| {
            [Side::Flank, Side::Back]
                .into_iter()
                .find(|&s| best(s) >= least)
        };
        let direct = |w: &Weapon| w.lob.is_none() && w.blast.is_none();
        let (effect, catch) = match front {
            Effect::Nothing if body.is_wall => match body.has_ports && weapons().any(direct) {
                true => (Effect::Little, Some(Catch::UpClose)),
                false => (Effect::Nothing, None),
            },
            Effect::Nothing => match thin(Effect::Little) {
                Some(side) => (Effect::Little, Some(Catch::Only(side))),
                None => (Effect::Nothing, None),
            },
            Effect::Little => (front, thin(Effect::Well).map(Catch::Better)),
            Effect::Well => (front, None),
        };
        Merit {
            kind: id,
            effect,
            catch,
            ticks: body.ticks(weapons()),
        }
    }

    fn is_shooting(&self, data: &GameData) -> bool {
        let mut weapons = data.unit(self.kind).arms();
        weapons.all(|w| !data.weapon(w).melee)
    }
}

impl Body {
    fn of_unit(kind: &UnitKind) -> Body {
        Body {
            armour: kind.armour,
            health: kind.health,
            members: usize::from(kind.members),
            spacing: kind.spacing,
            speed: match kind.charge {
                Fx::ZERO => Fx::ZERO,
                _ => kind.speed_per_tick,
            },
            is_wall: false,
            has_ports: false,
        }
    }

    fn of_structure(kind: &StructureKind) -> Body {
        Body {
            armour: Armour::even(kind.armour),
            health: kind.health.raw() >> 16,
            members: 1,
            spacing: Fx::ZERO,
            speed: Fx::ZERO,
            is_wall: true,
            has_ports: kind.room() > 0,
        }
    }

    /// How long these weapons need for all of it, with setting up. Everybody
    /// stands in the open, half as far away as each weapon reaches.
    fn ticks<'a>(&self, mut weapons: impl Iterator<Item = &'a Weapon> + Clone) -> Option<i64> {
        let rate: i64 = weapons.clone().map(|w| self.rate(w)).sum();
        let setup = weapons.next().map_or(0, |w| i64::from(w.setup));
        let health = i64::from(self.health) * self.members as i64;
        (rate > 0).then(|| setup + health * 1_000_000 / rate)
    }

    /// The health that one weapon takes from it in a million ticks.
    fn rate(&self, weapon: &Weapon) -> i64 {
        // Nobody misses a wall.
        let chance = match self.is_wall {
            true => 100,
            false => weapon.chance_at(weapon.range / Fx::from_int(2)),
        };
        let cycle =
            i64::from(weapon.reload) + i64::from(weapon.burst - 1) * i64::from(weapon.burst_gap);
        let shots = i64::from(weapon.burst) * i64::from(chance);
        self.health_per_hit(weapon) * shots * 100 / cycle
    }

    /// In hundredths, from the front and on average.
    fn health_per_hit(&self, weapon: &Weapon) -> i64 {
        let harm = match self.is_wall {
            true => weapon.harm_to_walls(self.armour.at(Side::Front)),
            false => weapon.damage * self.armour.harm(weapon, Side::Front) / 100,
        };
        let Some(blast) = weapon.blast else {
            return i64::from(harm.min(self.health)) * 100;
        };
        // A shell from above rarely lands right on somebody, and never on those
        // who have run on while it was in the air.
        let off = weapon.lob.map_or(Fx::ZERO, |lob| {
            let flight = weapon.range / Fx::from_int(2) / lob.speed_per_tick;
            lob.scatter / Fx::from_int(3) + self.speed * flight
        });
        let off = if self.is_wall { Fx::ZERO } else { off };
        let columns = (self.members - 1).isqrt() + 1;
        let place = |i: usize| {
            let [x, z] = [i % columns, i / columns].map(|n| self.spacing * Fx::from_int(n as i32));
            Vec2::new(x, z)
        };
        let mut sum = 0;
        for aimed_at in 0..self.members {
            for hit in 0..self.members {
                let distance = (place(hit) - place(aimed_at)).length() + off;
                if distance <= blast.radius {
                    let harm = harm * left_of_blast(distance, blast.radius) / 100;
                    sum += i64::from(harm.min(self.health));
                }
            }
        }
        sum * 100 / self.members as i64
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{DATA, SHIPPED, matches};
    use Effect::{Little, Nothing, Well};
    use alloc::format;
    use alloc::string::String;

    fn data() -> GameData {
        GameData::from_json(DATA).unwrap()
    }

    fn told(data: &GameData, kind: &str, target: &str) -> (Effect, Option<Catch>) {
        let merit = merit(data, kind, target);
        (merit.effect, merit.catch)
    }

    fn merit(data: &GameData, kind: &str, target: &str) -> Merit {
        let kind = data.find_unit(kind).unwrap();
        let is_it = |t: &&Target| names(data, &t.what).iter().any(|name| name == target);
        let all = targets(data);
        let target = all.iter().find(is_it).unwrap();
        *target.by.iter().find(|m| m.kind == kind).unwrap()
    }

    #[test]
    fn a_whole_unit_must_get_through_and_be_quick_to_be_strong() {
        let data = data();
        assert_eq!(told(&data, "squad", "squad"), (Well, None));
        assert_eq!(told(&data, "tank", "tank"), (Well, None));
        assert_eq!(told(&data, "squad", "tank"), (Nothing, None));
        assert_eq!(told(&data, "truck", "squad"), (Nothing, None), "unarmed");
        // The same rifle, but only one of them has it.
        let alone = DATA.replacen(r#"[["rifle", 4]]"#, r#"[["rifle", 1]]"#, 1);
        let alone = GameData::from_json(&alone).unwrap();
        assert_eq!(told(&alone, "sappers", "squad"), (Well, None));
        assert_eq!(told(&alone, "squad", "squad"), (Little, None));
    }

    #[test]
    fn guns_are_measured_by_those_of_their_own_side() {
        // Half as many, who are far better shots.
        let team = r#""heavy_gun", 1], ["rifle", 1]]"#;
        let sharp = DATA
            .replacen(team, r#""heavy_gun", 1], ["laser", 1]]"#, 1)
            .replacen(
                r#""claws": {"#,
                r#""laser": {
                "range_cm": 5000, "near_percent": 100, "far_percent": 100, "reload_ms": 500,
                "damage": 100, "penetration": 20
            },
            "claws": {"#,
                1,
            );
        let all = GameData::from_json(&sharp).unwrap();
        assert_eq!(told(&all, "squad", "sappers"), (Little, None));
        let side = |name: &str, unit: &str| {
            format!(
                r#""{name}": {{
                    "main": "shed", "supplies": 1, "income": 1, "most_heads": 9,
                    "starts_with": [], "builds": {{}},
                    "trains": {{ "shed": [{{ "unit": "{unit}", "supplies": 1, "seconds": 1 }}] }}
                }}"#
            )
        };
        let sides = [side("one", "squad"), side("other", "team")].join(",");
        let sides = format!(r#"{{ "sides": {{ {sides} }}, "units": {{"#);
        let apart = sharp.replacen(
            r#"{
    "units": {"#,
            &sides,
            1,
        );
        let apart = GameData::from_json(&apart).unwrap();
        assert_eq!(told(&apart, "squad", "sappers"), (Well, None));
        assert_eq!(told(&apart, "team", "sappers"), (Well, None));
        // Nobody beside them shoots, so it is enough to be as quick as the slower side.
        assert_eq!(told(&apart, "mortars", "sappers"), (Well, None));
        assert_eq!(told(&all, "mortars", "sappers"), (Little, None));
    }

    #[test]
    fn claws_are_quick_once_they_are_there_but_guns_are_not_measured_by_them() {
        let data = data();
        let ticks = |kind| merit(&data, kind, "squad").ticks.unwrap();
        assert!(ticks("beasts") * 2 < ticks("squad"));
        assert_eq!(told(&data, "beasts", "squad"), (Well, None));
        assert_eq!(told(&data, "squad", "squad"), (Well, None));
    }

    #[test]
    fn thin_sides_are_only_told_of_where_they_change_something() {
        let data = data();
        // It breaks 25, and the sides have 45, 40 and 30.
        let better = Some(Catch::Better(Side::Back));
        assert_eq!(told(&data, "mortars", "tank"), (Little, better));
        assert_eq!(told(&data, "mortars", "assault_gun"), (Little, None));
        // With 18 the claws get through nothing but the back.
        let blunt = DATA.replace(
            r#""penetration": 25, "moving"#,
            r#""penetration": 18, "moving"#,
        );
        let blunt = GameData::from_json(&blunt).unwrap();
        let only = Some(Catch::Only(Side::Back));
        assert_eq!(told(&blunt, "beasts", "tank"), (Little, only));
        assert_eq!(told(&blunt, "beasts", "assault_gun"), (Nothing, None));
    }

    #[test]
    fn walls_are_broken_or_have_to_be_gone_up_to() {
        let data = data();
        assert_eq!(told(&data, "tank", "hut"), (Well, None));
        for kind in ["squad", "gunners", "beasts"] {
            assert_eq!(told(&data, kind, "hut"), (Little, Some(Catch::UpClose)));
        }
        // Nobody throws shells at a wall that they lean on.
        assert_eq!(told(&data, "mortars", "hut"), (Nothing, None));
    }

    #[test]
    fn a_match_is_about_main_buildings_and_those_that_shoot() {
        let named = |json: &str| {
            let data = GameData::from_json(json).unwrap();
            let all = targets(&data).into_iter();
            let all = all.filter(|t| matches!(t.what, What::Structure(_)));
            all.flat_map(|t| names(&data, &t.what)).collect::<Vec<_>>()
        };
        assert_eq!(named(DATA), ["hut"]);
        assert_eq!(named(&matches::data_with("")), ["hut", "keep"]);
        assert_eq!(named(&matches::thorny()), ["burrow", "hut", "keep"]);
    }

    #[test]
    fn whoever_does_nothing_to_a_closed_building_is_useless_against_it() {
        // The rifle does nothing to the keep, and nobody can be shot at inside.
        let shipped = GameData::from_json(&matches::data_with("")).unwrap();
        assert_eq!(told(&shipped, "tank", "keep"), (Well, None));
        assert_eq!(told(&shipped, "squad", "keep"), (Nothing, None));
        assert_eq!(
            told(&shipped, "squad", "hut"),
            (Little, Some(Catch::UpClose))
        );
    }

    fn names(data: &GameData, what: &What) -> Vec<String> {
        match what {
            What::Units(kinds) => kinds.iter().map(|&k| data.unit(k).name.clone()).collect(),
            What::Structure(id) => Vec::from([data.structure(*id).name.clone()]),
        }
    }

    #[test]
    fn soldiers_who_can_take_the_same_are_one_target_and_come_first() {
        let data = data();
        let all: Vec<_> = targets(&data)
            .iter()
            .map(|t| names(&data, &t.what))
            .collect();
        assert_eq!(all[0], ["gunners", "mortars", "sappers", "squad", "team"]);
        let others = ["beasts", "moles", "truck", "assault_gun", "tank", "hut"];
        assert_eq!(all[1..].concat(), others);
        assert_eq!(all.len(), 7, "each of the others is one of its own");
        // Those with a helmet of their own are not like the rest.
        let tough = DATA.replacen(
            r#""uses_cover": true"#,
            r#""uses_cover": true, "armour": 5"#,
            1,
        );
        let tough = GameData::from_json(&tough).unwrap();
        assert_eq!(names(&tough, &targets(&tough)[1].what), ["squad"]);
    }

    #[test]
    fn what_only_goes_along_is_no_unit_of_its_own() {
        let data = data();
        let mule = data.find_unit("mule").unwrap();
        assert!(data.is_companion(mule));
        assert!(!data.is_companion(data.find_unit("team").unwrap()));
        for target in targets(&data) {
            assert!(!names(&data, &target.what).contains(&String::from("mule")));
            assert!(target.by.iter().all(|merit| merit.kind != mule));
        }
    }

    #[test]
    fn all_kinds_are_ranked_and_the_quickest_come_first() {
        let data = data();
        for target in targets(&data) {
            assert_eq!(target.by.len(), data.selectable().count());
            let ticks = |merit: &Merit| merit.ticks.unwrap_or(i64::MAX);
            assert!(target.by.is_sorted_by_key(ticks));
        }
    }

    #[test]
    fn shells_that_take_long_miss_those_who_run_all_the_time() {
        let data = data();
        let calm = DATA.replace(r#""charges_cm": 2200, "#, "");
        let calm = GameData::from_json(&calm).unwrap();
        assert_eq!(told(&calm, "mortars", "beasts"), (Well, None));
        assert_eq!(told(&data, "mortars", "beasts"), (Little, None));
    }

    /// How good all are at each target. The number is how long it takes them, in
    /// percent of what the quickest one who shoots needs.
    fn list(data: &GameData) -> String {
        let mut said = String::new();
        for target in targets(data) {
            let shooting = target.by.iter().filter(|m| m.is_shooting(data));
            let quickest = shooting.filter_map(|m| m.ticks).min().unwrap();
            said += &format!("{}:\n", names(data, &target.what).join(", "));
            for merit in &target.by {
                let name = &data.unit(merit.kind).name;
                said += &format!("  {name}: {:?}", merit.effect);
                if let Some(catch) = merit.catch {
                    said += &format!(", {catch:?}");
                }
                if let Some(ticks) = merit.ticks {
                    said += &format!(", {}", ticks * 100 / quickest);
                }
                said.push('\n');
            }
        }
        said
    }

    /// Whoever changes `data/` finds out here what that does to the cards. If
    /// the new list is what they want, it goes in here.
    #[test]
    fn who_is_good_at_whom_with_the_shipped_data() {
        let list = list(&GameData::from_json(SHIPPED).unwrap());
        let known = "\
engineer_squad, machine_gun_squad, mortar_squad, rifle_squad:
  carver_pack: Well, 39
  hand_squad: Well, 100
  gun_drone: Well, 153
  driller_team: Well, 158
  roadheader: Well, 168
  charge_thrower: Little, 202
  hauler: Little, 237
  heavy_vehicle: Well, 252
  walker: Little, 265
  rifle_squad: Well, 275
  mortar_squad: Well, 292
  machine_gun_squad: Little, 352
  engineer_squad: Little, 532
  breaker: Well, 610
  rigger_team: Little, 656
  light_vehicle: Little, 801
  slinger: Well, 1058
  brood_carrier: Nothing
rigger_team:
  carver_pack: Well, 38
  hand_squad: Well, 100
  roadheader: Well, 148
  gun_drone: Well, 153
  driller_team: Well, 157
  walker: Little, 228
  hauler: Little, 236
  rifle_squad: Well, 273
  charge_thrower: Little, 379
  machine_gun_squad: Little, 410
  breaker: Well, 434
  heavy_vehicle: Little, 436
  mortar_squad: Little, 473
  engineer_squad: Little, 477
  rigger_team: Little, 653
  slinger: Well, 753
  light_vehicle: Little, 797
  brood_carrier: Nothing
hand_squad:
  carver_pack: Well, 39
  hand_squad: Well, 100
  roadheader: Well, 126
  driller_team: Well, 158
  charge_thrower: Well, 171
  hauler: Little, 237
  gun_drone: Well, 239
  breaker: Well, 243
  walker: Little, 273
  heavy_vehicle: Well, 311
  mortar_squad: Well, 326
  machine_gun_squad: Well, 347
  engineer_squad: Little, 621
  slinger: Well, 753
  light_vehicle: Little, 798
  rifle_squad: Little, Better(Back), 915
  rigger_team: Little, 1047
  brood_carrier: Nothing
carver_pack:
  carver_pack: Well, 25
  gun_drone: Well, 100
  hand_squad: Well, 118
  hauler: Well, 154
  roadheader: Well, 161
  rifle_squad: Well, 178
  driller_team: Well, 187
  walker: Well, 226
  heavy_vehicle: Little, 230
  machine_gun_squad: Little, 238
  engineer_squad: Little, 394
  rigger_team: Little, 427
  light_vehicle: Little, 521
  breaker: Well, 722
  mortar_squad: Little, 784
  slinger: Well, 1250
  brood_carrier: Nothing
  charge_thrower: Little
gun_drone:
  carver_pack: Well, 25
  hand_squad: Well, 100
  gun_drone: Well, 105
  driller_team: Well, 157
  hauler: Well, 165
  rifle_squad: Well, 191
  roadheader: Well, 194
  walker: Little, 220
  machine_gun_squad: Little, 371
  engineer_squad: Little, 402
  rigger_team: Little, 457
  mortar_squad: Little, 505
  charge_thrower: Little, 514
  light_vehicle: Little, 557
  heavy_vehicle: Little, 568
  breaker: Well, 608
  slinger: Well, 1054
  brood_carrier: Nothing
brood_carrier:
  carver_pack: Well, 39
  hand_squad: Well, 100
  roadheader: Well, 145
  gun_drone: Well, 154
  driller_team: Well, 158
  walker: Little, 230
  hauler: Little, 239
  breaker: Well, 245
  rifle_squad: Well, 278
  engineer_squad: Little, 395
  machine_gun_squad: Little, 421
  mortar_squad: Little, 658
  rigger_team: Little, 663
  charge_thrower: Little, 686
  slinger: Well, 763
  light_vehicle: Little, 808
  heavy_vehicle: Little, 884
  brood_carrier: Nothing
slinger:
  carver_pack: Well, 38
  hand_squad: Well, 100
  roadheader: Well, 142
  gun_drone: Well, 153
  driller_team: Well, 157
  walker: Little, 228
  hauler: Little, 236
  breaker: Well, 242
  rifle_squad: Well, 273
  engineer_squad: Little, 389
  machine_gun_squad: Little, 410
  mortar_squad: Little, 640
  rigger_team: Little, 653
  charge_thrower: Little, 673
  slinger: Well, 753
  light_vehicle: Little, 797
  heavy_vehicle: Little, 871
  brood_carrier: Nothing
light_vehicle:
  carver_pack: Well, 37
  hand_squad: Well, 100
  roadheader: Well, 143
  driller_team: Well, 159
  hauler: Little, 237
  gun_drone: Well, 240
  breaker: Well, 245
  walker: Little, 275
  machine_gun_squad: Well, 481
  engineer_squad: Little, 627
  charge_thrower: Little, 710
  slinger: Well, 759
  light_vehicle: Little, 805
  heavy_vehicle: Little, 878
  mortar_squad: Little, 908
  rifle_squad: Little, Better(Back), 921
  rigger_team: Little, 1056
  brood_carrier: Nothing
charge_thrower:
  carver_pack: Well, 38
  hand_squad: Well, 100
  roadheader: Well, 146
  driller_team: Well, 158
  hauler: Little, 241
  breaker: Well, 246
  walker: Little, 307
  gun_drone: Little, Better(Flank), 438
  machine_gun_squad: Well, 482
  charge_thrower: Little, 707
  engineer_squad: Well, 735
  slinger: Well, 764
  light_vehicle: Well, 810
  heavy_vehicle: Little, 887
  mortar_squad: Little, 984
  rigger_team: Little, Better(Flank), 1597
  rifle_squad: Little, Better(Flank), 2094
  brood_carrier: Nothing
hauler:
  carver_pack: Well, 40
  hand_squad: Well, 100
  roadheader: Well, 145
  driller_team: Well, 160
  hauler: Little, 238
  breaker: Well, 245
  walker: Little, 306
  machine_gun_squad: Well, 428
  gun_drone: Little, Better(Flank), 435
  charge_thrower: Little, 660
  engineer_squad: Well, 731
  slinger: Well, 761
  light_vehicle: Well, 806
  heavy_vehicle: Little, 881
  mortar_squad: Little, 908
  rigger_team: Little, Better(Flank), 1588
  rifle_squad: Little, Better(Back), 2083
  brood_carrier: Nothing
driller_team:
  carver_pack: Well, 17
  roadheader: Well, 36
  driller_team: Well, 42
  breaker: Well, 68
  hand_squad: Little, Better(Flank), 100
  walker: Well, 104
  heavy_vehicle: Well, 124
  hauler: Little, Better(Flank), 146
  slinger: Well, 203
  light_vehicle: Well, 215
  engineer_squad: Well, 225
  machine_gun_squad: Little, Better(Flank), 354
  charge_thrower: Little, 439
  brood_carrier: Nothing
  gun_drone: Little, Only(Flank)
  mortar_squad: Little
  rifle_squad: Little, Only(Flank)
  rigger_team: Little, Only(Flank)
breaker:
  carver_pack: Well, 12
  roadheader: Well, 22
  driller_team: Well, 25
  breaker: Well, 38
  walker: Well, 62
  hand_squad: Little, Better(Flank), 100
  hauler: Little, Better(Flank), 121
  light_vehicle: Well, 127
  engineer_squad: Well, 133
  heavy_vehicle: Well, 139
  slinger: Well, 145
  machine_gun_squad: Little, Better(Flank), 411
  brood_carrier: Nothing
  charge_thrower: Little
  gun_drone: Little, Only(Flank)
  mortar_squad: Little
  rifle_squad: Little, Only(Flank)
  rigger_team: Little, Only(Flank)
walker:
  roadheader: Well, 17
  carver_pack: Little, Better(Flank), 19
  driller_team: Well, 19
  breaker: Well, 30
  walker: Well, 48
  light_vehicle: Well, 100
  engineer_squad: Well, 104
  heavy_vehicle: Well, 109
  slinger: Well, 167
  charge_thrower: Well, 203
  hauler: Little, Better(Flank), 237
  brood_carrier: Nothing
  gun_drone: Little, Only(Back)
  hand_squad: Little, Only(Flank)
  machine_gun_squad: Little, Only(Flank)
  mortar_squad: Little
  rifle_squad: Little, Only(Back)
  rigger_team: Little, Only(Back)
heavy_vehicle:
  roadheader: Well, 24
  driller_team: Well, 25
  breaker: Well, 39
  walker: Well, 81
  charge_thrower: Well, 100
  engineer_squad: Well, 134
  heavy_vehicle: Well, 140
  light_vehicle: Little, Better(Flank), 412
  mortar_squad: Little, Better(Back), 1396
  brood_carrier: Nothing
  carver_pack: Little, Only(Back)
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Little, Only(Back)
  machine_gun_squad: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  slinger: Little, Only(Flank)
roadheader:
  roadheader: Well, 17
  driller_team: Well, 18
  breaker: Well, 29
  walker: Well, 60
  engineer_squad: Well, 100
  heavy_vehicle: Well, 104
  light_vehicle: Little, Better(Flank), 306
  brood_carrier: Nothing
  carver_pack: Little, Only(Flank)
  charge_thrower: Little
  gun_drone: Nothing
  hand_squad: Little, Only(Back)
  hauler: Little, Only(Back)
  machine_gun_squad: Little, Only(Back)
  mortar_squad: Little, Better(Flank)
  rifle_squad: Nothing
  rigger_team: Nothing
  slinger: Little, Only(Flank)
bunker:
  roadheader: Well, 29
  driller_team: Well, 42
  breaker: Well, 45
  engineer_squad: Well, 100
  charge_thrower: Well, 105
  heavy_vehicle: Well, 122
  walker: Well, 127
  light_vehicle: Little, 334
  brood_carrier: Nothing
  carver_pack: Little, UpClose
  gun_drone: Little, UpClose
  hand_squad: Little, UpClose
  hauler: Little, UpClose
  machine_gun_squad: Little, UpClose
  mortar_squad: Little, UpClose
  rifle_squad: Little, UpClose
  rigger_team: Little, UpClose
  slinger: Little, UpClose
command_post:
  roadheader: Well, 32
  driller_team: Well, 50
  breaker: Well, 54
  walker: Well, 91
  light_vehicle: Well, 100
  engineer_squad: Well, 119
  charge_thrower: Well, 122
  heavy_vehicle: Well, 146
  carver_pack: Little, 282
  mortar_squad: Little, 336
  slinger: Little, 423
  brood_carrier: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
headquarters:
  roadheader: Well, 32
  driller_team: Well, 50
  breaker: Well, 54
  walker: Well, 91
  light_vehicle: Well, 100
  engineer_squad: Well, 119
  charge_thrower: Well, 122
  heavy_vehicle: Well, 146
  carver_pack: Little, 282
  mortar_squad: Little, 335
  slinger: Little, 423
  brood_carrier: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
hive:
  carver_pack: Little, 26
  roadheader: Well, 42
  driller_team: Well, 67
  breaker: Well, 72
  light_vehicle: Well, 100
  walker: Well, 121
  hauler: Little, 145
  engineer_squad: Well, 159
  charge_thrower: Well, 162
  heavy_vehicle: Well, 195
  mortar_squad: Little, 228
  slinger: Well, 235
  brood_carrier: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  machine_gun_squad: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
nest:
  carver_pack: Well, 36
  hauler: Well, 100
  roadheader: Well, 156
  gun_drone: Little, 165
  walker: Little, 243
  driller_team: Little, 247
  breaker: Well, 263
  light_vehicle: Little, 365
  machine_gun_squad: Little, 471
  engineer_squad: Little, 475
  slinger: Well, 589
  charge_thrower: Little, 615
  mortar_squad: Little, 680
  heavy_vehicle: Little, 714
  hand_squad: Little, 722
  rigger_team: Little, 756
  rifle_squad: Little, 967
  brood_carrier: Nothing
";
        assert_eq!(list, known, "The list is now:\n{list}");
    }
}
