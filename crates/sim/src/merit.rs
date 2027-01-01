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
/// shoots only has to keep up with the slowest of the others, and so does whoever
/// runs beside somebody who shoots more slowly than that. The limit lies in the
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
    let of_others = |kind: UnitKindId| {
        let sides = data.sides().all.iter().filter(|side| !side.has(kind));
        let slowest = sides.filter_map(|side| quickest_of(&|kind| side.has(kind)));
        slowest.max().or_else(|| quickest_of(&|_| true))
    };
    for merit in &mut all {
        let beside = quickest_of(&|kind| data.sides().are_together(merit.kind, kind));
        let quickest = match beside {
            Some(beside) if merit.is_shooting(data) => Some(beside),
            Some(beside) => of_others(merit.kind).map(|others| others.min(beside)),
            None => of_others(merit.kind),
        };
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
        let health = i64::from(self.health) * self.members as i64;
        // Those who die of their blow have only that one.
        let once = weapons.clone().filter(|w| w.spends_itself.0);
        let at_once: i64 = once.map(|w| self.health_per_hit(w)).sum();
        let is_enough = weapons.clone().any(|w| !w.spends_itself.0) || at_once >= health * 100;
        let setup = weapons.next().map_or(0, |w| i64::from(w.setup));
        (rate > 0 && is_enough).then(|| setup + health * 1_000_000 / rate)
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
    fn whoever_dies_of_their_blow_has_to_do_it_with_that_one() {
        let with = |damage: &str| {
            let data = crate::testing::battle::with_bursters();
            let data = data.replacen(r#""damage": 250,"#, damage, 1);
            GameData::from_json(&data).unwrap()
        };
        let strong = with(r#""damage": 250,"#);
        assert_eq!(told(&strong, "bursters", "squad"), (Well, None));
        let weak = with(r#""damage": 20,"#);
        assert_eq!(told(&weak, "bursters", "squad"), (Little, None));
    }

    #[test]
    fn blades_are_nothing_against_those_who_hover() {
        let data = GameData::from_json(&crate::testing::battle::with_drones()).unwrap();
        assert_eq!(told(&data, "beasts", "drones"), (Nothing, None));
        assert_eq!(told(&data, "stomper", "drones"), (Nothing, None));
        assert_eq!(told(&data, "squad", "drones"), (Well, None));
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
    fn whoever_runs_does_not_look_quick_beside_somebody_who_shoots_slowly() {
        let mut slow = String::from(DATA);
        for (weapon, reload_ms) in [("claws", "16000"), ("mortar", "40000")] {
            let at = slow.find(&format!(r#""{weapon}": {{"#)).unwrap();
            let from = at + slow[at..].find(r#""reload_ms": "#).unwrap() + 13;
            let to = from + slow[from..].find(',').unwrap();
            slow.replace_range(from..to, reload_ms);
        }
        let side = |name: &str, units: [&str; 2]| {
            let trains =
                units.map(|unit| format!(r#"{{ "unit": "{unit}", "supplies": 1, "seconds": 1 }}"#));
            format!(
                r#""{name}": {{
                    "main": "shed", "supplies": 1, "income": 1, "most_heads": 9,
                    "starts_with": [], "builds": {{}},
                    "trains": {{ "shed": [{}] }}
                }}"#,
                trains.join(",")
            )
        };
        let sides = [
            side("one", ["squad", "sappers"]),
            side("other", ["beasts", "mortars"]),
        ];
        let sides = format!(r#"{{ "sides": {{ {} }}, "units": {{"#, sides.join(","));
        let apart = slow.replacen("{\n    \"units\": {", &sides, 1);
        let apart = GameData::from_json(&apart).unwrap();
        let ticks = |kind| merit(&apart, kind, "squad").ticks.unwrap();
        let [squad, beasts, mortars] = ["squad", "beasts", "mortars"].map(ticks);
        assert!(
            squad * 2 < beasts && beasts < mortars * 2,
            "{squad} {beasts} {mortars}"
        );
        assert_eq!(
            told(&apart, "mortars", "squad").0,
            Well,
            "nobody else there shoots"
        );
        assert_eq!(told(&apart, "beasts", "squad").0, Little);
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
engineer_squad, machine_gun_squad, missile_team, mortar_squad, rifle_squad:
  burster: Well, 4
  excavator: Well, 32
  carver_pack: Well, 39
  walker: Well, 60
  hand_squad: Well, 100
  lifter: Well, 107
  driller_team: Well, 158
  roadheader: Well, 168
  flock: Well, 183
  charge_thrower: Little, 202
  hauler: Little, 237
  gun_drone: Well, 248
  heavy_vehicle: Well, 252
  rifle_squad: Well, 275
  mortar_squad: Well, 292
  machine_gun_squad: Well, 352
  latcher_pack: Well, 430
  scrap_thrower: Little, 476
  engineer_squad: Little, 550
  breaker: Little, 610
  rigger_team: Little, 656
  flak_car: Little, 731
  missile_team: Little, 754
  light_vehicle: Little, 801
  gunship: Little, 873
  quillback: Well, 1013
  slinger: Well, 1322
  rod_gun: Little, 1829
  brood_carrier: Nothing
  delver: Nothing
rigger_team:
  burster: Well, 8
  carver_pack: Well, 38
  excavator: Well, 55
  hand_squad: Well, 100
  walker: Well, 110
  roadheader: Well, 148
  driller_team: Well, 157
  flock: Well, 183
  lifter: Little, 204
  hauler: Little, 236
  gun_drone: Well, 246
  rifle_squad: Well, 273
  charge_thrower: Little, 379
  machine_gun_squad: Well, 410
  latcher_pack: Well, 428
  breaker: Well, 434
  heavy_vehicle: Well, 436
  mortar_squad: Well, 473
  engineer_squad: Little, 548
  rigger_team: Little, 653
  missile_team: Little, 712
  flak_car: Little, 728
  light_vehicle: Little, 797
  gunship: Little, 869
  slinger: Well, 940
  quillback: Well, 1010
  scrap_thrower: Little, 1089
  rod_gun: Little, 1377
  brood_carrier: Nothing
  delver: Nothing
hand_squad:
  burster: Little, Better(Back), 7
  excavator: Well, 33
  carver_pack: Well, 46
  walker: Well, 95
  lifter: Well, 100
  hand_squad: Well, 116
  roadheader: Well, 147
  driller_team: Well, 184
  charge_thrower: Well, 200
  hauler: Little, 276
  breaker: Well, 283
  heavy_vehicle: Well, 363
  mortar_squad: Well, 380
  machine_gun_squad: Well, 405
  latcher_pack: Well, 500
  slinger: Well, 549
  scrap_thrower: Little, 735
  rod_gun: Little, 767
  missile_team: Little, 823
  flak_car: Little, 850
  light_vehicle: Little, 931
  gunship: Little, 1015
  rifle_squad: Little, Better(Back), 1067
  quillback: Little, 1179
  rigger_team: Little, 1222
  gun_drone: Little, Better(Back), 1301
  flock: Little, Better(Back), 1714
  engineer_squad: Little, Better(Back), 2136
  brood_carrier: Nothing
  delver: Nothing
burster:
  burster: Well, 4
  carver_pack: Well, 39
  excavator: Well, 48
  hand_squad: Well, 100
  walker: Well, 103
  roadheader: Well, 153
  driller_team: Well, 159
  lifter: Well, 172
  flock: Well, 185
  hauler: Little, 238
  gun_drone: Well, 249
  rifle_squad: Well, 276
  machine_gun_squad: Well, 364
  latcher_pack: Well, 432
  breaker: Well, 438
  heavy_vehicle: Well, 487
  engineer_squad: Little, 553
  rigger_team: Little, 659
  missile_team: Little, 676
  flak_car: Little, 734
  light_vehicle: Little, 804
  gunship: Little, 876
  scrap_thrower: Little, 880
  slinger: Well, 949
  quillback: Well, 1018
  mortar_squad: Little, 1206
  rod_gun: Little, 1339
  brood_carrier: Nothing
  charge_thrower: Little
  delver: Nothing
carver_pack:
  burster: Well, 3
  carver_pack: Well, 24
  excavator: Well, 35
  walker: Well, 44
  lifter: Well, 100
  hand_squad: Well, 114
  flock: Well, 115
  hauler: Well, 149
  gun_drone: Well, 155
  roadheader: Well, 156
  rifle_squad: Well, 172
  driller_team: Well, 181
  heavy_vehicle: Well, 222
  machine_gun_squad: Well, 230
  scrap_thrower: Little, 232
  latcher_pack: Well, 270
  engineer_squad: Little, 346
  rigger_team: Little, 413
  flak_car: Little, 459
  light_vehicle: Little, 504
  missile_team: Little, 568
  quillback: Well, 637
  breaker: Little, 699
  mortar_squad: Little, 759
  gunship: Little, 998
  slinger: Little, 1513
  rod_gun: Little, 2066
  brood_carrier: Nothing
  charge_thrower: Little
  delver: Nothing
flock:
  flak_car: Well, 100
  scrap_thrower: Well, 113
  gun_drone: Well, 152
  quillback: Well, 223
  rifle_squad: Little, 313
  hauler: Little, 325
  machine_gun_squad: Little, 410
  hand_squad: Little, 572
  engineer_squad: Little, 628
  rigger_team: Little, 900
  excavator: Little, 958
  walker: Little, 958
  light_vehicle: Little, 1097
  slinger: Little, 1192
  missile_team: Little, 1296
  mortar_squad: Little, 1320
  breaker: Nothing
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Nothing
  charge_thrower: Nothing
  delver: Nothing
  driller_team: Nothing
  flock: Nothing
  gunship: Nothing
  heavy_vehicle: Nothing
  latcher_pack: Nothing
  lifter: Nothing
  roadheader: Nothing
  rod_gun: Nothing
gun_drone:
  hand_squad: Well, 100
  hauler: Little, 237
  gun_drone: Well, 245
  rifle_squad: Well, 274
  machine_gun_squad: Well, 457
  engineer_squad: Little, 548
  excavator: Little, 557
  walker: Little, 557
  rigger_team: Little, 654
  flak_car: Little, 728
  light_vehicle: Little, 797
  missile_team: Little, 840
  gunship: Little, 868
  quillback: Well, 1008
  heavy_vehicle: Little, 1134
  slinger: Well, 1317
  mortar_squad: Little, 1325
  scrap_thrower: Little, 1374
  roadheader: Little, 1605
  rod_gun: Little, 1928
  breaker: Nothing
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Nothing
  charge_thrower: Nothing
  delver: Nothing
  driller_team: Nothing
  flock: Nothing
  latcher_pack: Nothing
  lifter: Nothing
latcher_pack:
  burster: Well, 8
  carver_pack: Well, 30
  excavator: Well, 56
  walker: Well, 84
  hand_squad: Well, 100
  flock: Well, 147
  driller_team: Well, 158
  roadheader: Well, 173
  hauler: Well, 191
  gun_drone: Well, 200
  lifter: Little, 217
  rifle_squad: Well, 221
  heavy_vehicle: Well, 323
  latcher_pack: Well, 347
  machine_gun_squad: Well, 363
  engineer_squad: Little, 445
  rigger_team: Little, 530
  flak_car: Little, 591
  breaker: Little, 617
  light_vehicle: Little, 647
  scrap_thrower: Little, 678
  missile_team: Little, 719
  quillback: Well, 819
  gunship: Little, 882
  mortar_squad: Little, 1065
  slinger: Well, 1336
  rod_gun: Little, 1913
  brood_carrier: Nothing
  charge_thrower: Little
  delver: Nothing
quillback:
  burster: Well, 11
  carver_pack: Well, 40
  excavator: Well, 91
  hand_squad: Well, 100
  roadheader: Well, 151
  driller_team: Well, 157
  walker: Well, 160
  flock: Well, 182
  hauler: Little, 237
  gun_drone: Well, 245
  rifle_squad: Well, 274
  lifter: Little, 314
  breaker: Well, 405
  latcher_pack: Well, 428
  machine_gun_squad: Well, 457
  engineer_squad: Little, 548
  charge_thrower: Little, 611
  rigger_team: Little, 654
  mortar_squad: Little, 705
  flak_car: Little, 728
  missile_team: Little, 734
  light_vehicle: Little, 797
  gunship: Little, 868
  heavy_vehicle: Little, 871
  slinger: Well, 877
  quillback: Well, 1008
  rod_gun: Little, 1342
  scrap_thrower: Little, 1728
  brood_carrier: Nothing
  delver: Nothing
brood_carrier:
  burster: Well, 8
  carver_pack: Well, 39
  excavator: Well, 84
  hand_squad: Well, 100
  roadheader: Well, 145
  driller_team: Well, 158
  flock: Well, 184
  walker: Well, 200
  hauler: Little, 239
  breaker: Well, 245
  gun_drone: Well, 250
  rifle_squad: Well, 278
  lifter: Little, 354
  machine_gun_squad: Well, 421
  latcher_pack: Well, 434
  slinger: Well, 476
  engineer_squad: Little, 556
  rod_gun: Little, 576
  missile_team: Little, 589
  mortar_squad: Little, 658
  rigger_team: Little, 663
  charge_thrower: Little, 686
  flak_car: Little, 739
  light_vehicle: Little, 808
  gunship: Little, 882
  heavy_vehicle: Little, 884
  quillback: Little, 1023
  scrap_thrower: Little, 2673
  brood_carrier: Nothing
  delver: Nothing
delver:
  burster: Well, 12
  carver_pack: Well, 40
  excavator: Well, 85
  hand_squad: Well, 100
  roadheader: Well, 145
  driller_team: Well, 160
  walker: Well, 200
  hauler: Little, 240
  breaker: Well, 247
  lifter: Little, 357
  latcher_pack: Well, 437
  gun_drone: Well, 455
  machine_gun_squad: Well, 460
  rifle_squad: Well, 465
  slinger: Well, 480
  flock: Little, 500
  rod_gun: Little, 662
  rigger_team: Little, 667
  charge_thrower: Little, 707
  missile_team: Well, 710
  flak_car: Well, 742
  mortar_squad: Well, 790
  light_vehicle: Well, 815
  gunship: Well, 887
  heavy_vehicle: Well, 890
  engineer_squad: Little, 932
  quillback: Little, 1030
  scrap_thrower: Little, 2690
  brood_carrier: Nothing
  delver: Nothing
flak_car:
  burster: Little, Better(Back), 25
  carver_pack: Well, 40
  excavator: Well, 88
  hand_squad: Well, 100
  roadheader: Well, 142
  driller_team: Well, 157
  walker: Little, 228
  hauler: Little, 237
  breaker: Well, 242
  lifter: Little, 348
  latcher_pack: Well, 428
  slinger: Well, 468
  machine_gun_squad: Well, 485
  charge_thrower: Little, 714
  flak_car: Well, 728
  rod_gun: Little, 757
  light_vehicle: Well, 797
  missile_team: Well, 822
  gunship: Well, 868
  heavy_vehicle: Well, 871
  mortar_squad: Well, 914
  rifle_squad: Little, Better(Back), 914
  quillback: Little, 1008
  rigger_team: Little, 1045
  gun_drone: Little, Better(Back), 1114
  flock: Little, Better(Back), 1468
  engineer_squad: Little, Better(Back), 1831
  scrap_thrower: Little, 2637
  brood_carrier: Nothing
  delver: Nothing
gunship:
  flak_car: Well, 100
  quillback: Well, 222
  scrap_thrower: Well, 301
  hauler: Little, 325
  machine_gun_squad: Little, 447
  slinger: Little, 461
  hand_squad: Little, 572
  gun_drone: Little, 766
  light_vehicle: Little, 1097
  rifle_squad: Little, 1415
  rigger_team: Little, 1799
  engineer_squad: Little, 2831
  excavator: Little, 2875
  walker: Little, 2875
  missile_team: Little, 5693
  mortar_squad: Little, 5711
  breaker: Nothing
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Nothing
  charge_thrower: Nothing
  delver: Nothing
  driller_team: Nothing
  flock: Nothing
  gunship: Nothing
  heavy_vehicle: Nothing
  latcher_pack: Nothing
  lifter: Nothing
  roadheader: Nothing
  rod_gun: Nothing
light_vehicle:
  burster: Little, Better(Back), 24
  carver_pack: Well, 37
  excavator: Well, 89
  hand_squad: Well, 100
  roadheader: Well, 143
  driller_team: Well, 159
  walker: Little, 229
  hauler: Little, 237
  breaker: Well, 245
  lifter: Little, 354
  latcher_pack: Well, 432
  slinger: Well, 472
  machine_gun_squad: Well, 481
  charge_thrower: Little, 710
  rod_gun: Little, 716
  flak_car: Well, 735
  light_vehicle: Well, 805
  missile_team: Well, 818
  gunship: Well, 878
  heavy_vehicle: Well, 878
  mortar_squad: Well, 908
  rifle_squad: Little, Better(Back), 921
  quillback: Little, 1018
  rigger_team: Little, 1056
  gun_drone: Little, Better(Back), 1124
  flock: Little, Better(Back), 1481
  engineer_squad: Little, Better(Back), 1845
  scrap_thrower: Little, 2659
  brood_carrier: Nothing
  delver: Nothing
rod_gun:
  burster: Little, Better(Flank), 36
  carver_pack: Well, 38
  excavator: Well, 89
  hand_squad: Well, 100
  roadheader: Well, 142
  driller_team: Well, 157
  hauler: Little, 236
  breaker: Well, 242
  walker: Little, 242
  lifter: Little, 351
  latcher_pack: Well, 428
  machine_gun_squad: Well, 442
  slinger: Well, 469
  rod_gun: Little, 540
  charge_thrower: Little, 673
  flak_car: Well, 728
  light_vehicle: Well, 797
  missile_team: Well, 826
  gunship: Well, 869
  heavy_vehicle: Well, 871
  mortar_squad: Little, 895
  gun_drone: Little, Better(Flank), 1114
  quillback: Little, 1297
  rigger_team: Little, 1308
  rifle_squad: Little, Better(Flank), 1373
  scrap_thrower: Little, 2636
  engineer_squad: Little, Better(Flank), 2746
  flock: Little, Better(Back), 2938
  brood_carrier: Nothing
  delver: Nothing
charge_thrower:
  carver_pack: Well, 38
  excavator: Well, 92
  hand_squad: Well, 100
  roadheader: Well, 146
  driller_team: Well, 158
  hauler: Little, 241
  breaker: Well, 246
  walker: Little, 253
  lifter: Little, 356
  latcher_pack: Well, 435
  slinger: Well, 476
  machine_gun_squad: Well, 482
  rod_gun: Little, 679
  charge_thrower: Little, 707
  flak_car: Well, 741
  light_vehicle: Well, 810
  gunship: Well, 884
  heavy_vehicle: Well, 887
  missile_team: Well, 897
  mortar_squad: Little, 984
  quillback: Little, 1541
  rigger_team: Little, Better(Flank), 1597
  rifle_squad: Little, Better(Flank), 2094
  gun_drone: Little, Better(Flank), 2269
  scrap_thrower: Little, 2682
  engineer_squad: Little, Better(Flank), 4189
  brood_carrier: Nothing
  burster: Little, Better(Flank)
  delver: Nothing
  flock: Little, Only(Flank)
hauler:
  carver_pack: Well, 40
  excavator: Well, 93
  hand_squad: Well, 100
  roadheader: Well, 145
  driller_team: Well, 160
  hauler: Little, 238
  breaker: Well, 245
  walker: Little, 251
  lifter: Little, 355
  machine_gun_squad: Well, 428
  latcher_pack: Well, 433
  slinger: Well, 475
  rod_gun: Little, 521
  charge_thrower: Little, 660
  flak_car: Well, 736
  light_vehicle: Well, 806
  missile_team: Well, 850
  gunship: Little, 880
  heavy_vehicle: Little, 881
  mortar_squad: Little, 908
  quillback: Little, 1531
  rigger_team: Little, Better(Flank), 1588
  rifle_squad: Little, Better(Back), 2083
  gun_drone: Little, Better(Back), 2256
  scrap_thrower: Little, 2666
  engineer_squad: Little, Better(Back), 4166
  brood_carrier: Nothing
  burster: Little, Better(Back)
  delver: Nothing
  flock: Little, Only(Flank)
lifter:
  flak_car: Well, 100
  scrap_thrower: Well, 301
  quillback: Well, 312
  hauler: Little, 325
  machine_gun_squad: Little, 437
  slinger: Little, 461
  hand_squad: Little, 571
  light_vehicle: Little, 1096
  rigger_team: Little, 2696
  rifle_squad: Little, 2827
  excavator: Little, 2872
  walker: Little, 2872
  engineer_squad: Little, 5655
  missile_team: Little, 11328
  mortar_squad: Little, 11338
  breaker: Nothing
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Nothing
  charge_thrower: Nothing
  delver: Nothing
  driller_team: Nothing
  flock: Nothing
  gun_drone: Little
  gunship: Nothing
  heavy_vehicle: Nothing
  latcher_pack: Nothing
  lifter: Nothing
  roadheader: Nothing
  rod_gun: Nothing
scrap_thrower:
  carver_pack: Well, 30
  excavator: Well, 71
  hand_squad: Well, 100
  roadheader: Well, 108
  driller_team: Well, 120
  hauler: Well, 178
  breaker: Well, 183
  walker: Little, 207
  lifter: Little, 266
  latcher_pack: Well, 325
  rod_gun: Little, 391
  machine_gun_squad: Well, 417
  slinger: Well, 475
  charge_thrower: Little, 495
  light_vehicle: Well, 605
  gunship: Well, 660
  heavy_vehicle: Well, 661
  missile_team: Well, 695
  flak_car: Well, 736
  mortar_squad: Well, 741
  quillback: Little, 1723
  rigger_team: Little, Better(Flank), 1985
  scrap_thrower: Little, 2000
  brood_carrier: Nothing
  burster: Little, Only(Flank)
  delver: Nothing
  engineer_squad: Little, Only(Flank)
  flock: Little, Only(Flank)
  gun_drone: Little, Only(Flank)
  rifle_squad: Little, Only(Flank)
driller_team:
  excavator: Well, 29
  carver_pack: Well, 40
  roadheader: Well, 83
  walker: Well, 88
  driller_team: Well, 96
  lifter: Well, 100
  breaker: Well, 155
  hand_squad: Little, Better(Flank), 227
  latcher_pack: Well, 262
  heavy_vehicle: Well, 282
  hauler: Little, Better(Flank), 332
  light_vehicle: Well, 489
  rod_gun: Little, 492
  gunship: Well, 533
  missile_team: Well, 548
  machine_gun_squad: Little, Better(Flank), 805
  charge_thrower: Little, 998
  slinger: Little, Better(Flank), 1077
  scrap_thrower: Little, Better(Flank), 1590
  flak_car: Little, Better(Flank), 1786
  brood_carrier: Nothing
  burster: Little, Only(Flank)
  delver: Nothing
  engineer_squad: Little, Only(Flank)
  flock: Little, Only(Back)
  gun_drone: Little, Only(Flank)
  mortar_squad: Little
  quillback: Little, Better(Flank)
  rifle_squad: Little, Only(Flank)
  rigger_team: Little, Only(Flank)
breaker:
  carver_pack: Well, 20
  excavator: Well, 25
  roadheader: Well, 37
  driller_team: Well, 40
  breaker: Well, 63
  walker: Well, 79
  lifter: Well, 100
  latcher_pack: Well, 111
  rod_gun: Well, 131
  hand_squad: Little, Better(Flank), 162
  hauler: Little, Better(Flank), 197
  light_vehicle: Well, 207
  gunship: Well, 226
  heavy_vehicle: Well, 226
  missile_team: Well, 235
  machine_gun_squad: Little, Better(Flank), 668
  slinger: Little, Better(Flank), 779
  scrap_thrower: Little, Better(Flank), 2111
  flak_car: Little, Better(Flank), 2275
  brood_carrier: Nothing
  burster: Little, Only(Flank)
  charge_thrower: Little
  delver: Nothing
  engineer_squad: Little, Only(Flank)
  flock: Little, Only(Back)
  gun_drone: Little, Only(Flank)
  mortar_squad: Little
  quillback: Little, Only(Flank)
  rifle_squad: Little, Only(Flank)
  rigger_team: Little, Only(Flank)
slinger:
  carver_pack: Well, 15
  roadheader: Well, 28
  excavator: Well, 30
  driller_team: Well, 31
  walker: Well, 60
  breaker: Well, 71
  latcher_pack: Well, 85
  lifter: Well, 100
  hand_squad: Little, Better(Flank), 123
  hauler: Little, Better(Flank), 150
  light_vehicle: Well, 158
  gunship: Well, 172
  heavy_vehicle: Well, 173
  charge_thrower: Well, 180
  mortar_squad: Well, 247
  rod_gun: Little, 265
  missile_team: Well, 274
  machine_gun_squad: Little, Better(Flank), 552
  slinger: Little, Better(Flank), 594
  scrap_thrower: Little, Better(Flank), 1609
  flak_car: Little, Better(Flank), 1734
  brood_carrier: Nothing
  burster: Little, Only(Flank)
  delver: Nothing
  engineer_squad: Little, Only(Flank)
  flock: Little, Only(Flank)
  gun_drone: Little, Only(Flank)
  quillback: Little, Only(Flank)
  rifle_squad: Little, Only(Flank)
  rigger_team: Little, Only(Flank)
walker:
  excavator: Well, 26
  roadheader: Well, 39
  driller_team: Well, 42
  breaker: Well, 64
  lifter: Well, 100
  latcher_pack: Well, 126
  rod_gun: Well, 128
  gunship: Well, 232
  heavy_vehicle: Well, 232
  missile_team: Well, 236
  walker: Little, Better(Flank), 252
  charge_thrower: Little, 432
  light_vehicle: Little, Better(Flank), 524
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Little, Only(Flank)
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Little, Only(Back)
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Little, Only(Back)
  hauler: Little, Only(Back)
  machine_gun_squad: Little, Only(Back)
  mortar_squad: Little, Better(Flank)
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Little, Only(Back)
  slinger: Little, Only(Back)
heavy_vehicle:
  excavator: Well, 27
  roadheader: Well, 42
  driller_team: Well, 45
  breaker: Well, 69
  lifter: Well, 100
  rod_gun: Well, 135
  latcher_pack: Well, 163
  charge_thrower: Well, 176
  gunship: Well, 248
  heavy_vehicle: Well, 248
  missile_team: Well, 251
  walker: Little, Better(Flank), 365
  light_vehicle: Little, Better(Flank), 729
  mortar_squad: Little, Better(Back), 2467
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Little, Only(Back)
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Little, Only(Back)
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Little, Only(Back)
  slinger: Nothing
roadheader:
  excavator: Well, 26
  roadheader: Well, 39
  driller_team: Well, 42
  breaker: Well, 64
  lifter: Well, 100
  rod_gun: Well, 122
  latcher_pack: Well, 152
  gunship: Well, 231
  missile_team: Well, 231
  heavy_vehicle: Well, 232
  walker: Little, Better(Flank), 340
  light_vehicle: Little, Better(Flank), 680
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Little, Only(Flank)
  charge_thrower: Little
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Little, Only(Back)
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Little, Only(Back)
  hauler: Little, Only(Back)
  machine_gun_squad: Little, Only(Back)
  mortar_squad: Little, Better(Flank)
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Little, Only(Back)
  slinger: Little, Only(Back)
excavator:
  excavator: Well, 27
  roadheader: Well, 41
  driller_team: Well, 43
  breaker: Well, 67
  lifter: Well, 100
  rod_gun: Well, 119
  latcher_pack: Well, 181
  missile_team: Well, 233
  gunship: Well, 239
  heavy_vehicle: Well, 240
  charge_thrower: Little, 287
  walker: Little, Better(Flank), 546
  light_vehicle: Little, Better(Flank), 880
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Little, Only(Back)
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Little, Only(Back)
  machine_gun_squad: Nothing
  mortar_squad: Little, Better(Back)
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Little, Only(Back)
  slinger: Nothing
bunker:
  excavator: Well, 30
  roadheader: Well, 43
  driller_team: Well, 62
  breaker: Well, 66
  lifter: Well, 100
  rod_gun: Well, 109
  gunship: Well, 126
  charge_thrower: Well, 155
  missile_team: Well, 155
  heavy_vehicle: Well, 180
  light_vehicle: Little, 491
  walker: Little, 1909
  latcher_pack: Little, 2083
  brood_carrier: Nothing
  burster: Nothing
  carver_pack: Little, UpClose
  delver: Nothing
  engineer_squad: Little, UpClose
  flak_car: Little, UpClose
  flock: Little, UpClose
  gun_drone: Little, UpClose
  hand_squad: Little, UpClose
  hauler: Little, UpClose
  machine_gun_squad: Little, UpClose
  mortar_squad: Little, UpClose
  quillback: Little, UpClose
  rifle_squad: Little, UpClose
  rigger_team: Little, UpClose
  scrap_thrower: Nothing
  slinger: Little, UpClose
command_post:
  excavator: Well, 29
  roadheader: Well, 39
  driller_team: Well, 62
  breaker: Well, 66
  lifter: Well, 100
  rod_gun: Well, 100
  light_vehicle: Well, 122
  gunship: Well, 126
  charge_thrower: Well, 148
  missile_team: Well, 148
  heavy_vehicle: Well, 180
  carver_pack: Little, 346
  walker: Little, 346
  mortar_squad: Little, 409
  latcher_pack: Little, 1040
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Nothing
  slinger: Nothing
gun_pit:
  excavator: Well, 29
  roadheader: Well, 39
  driller_team: Well, 62
  breaker: Well, 66
  carver_pack: Little, 86
  lifter: Well, 100
  light_vehicle: Well, 109
  rod_gun: Well, 112
  gunship: Well, 126
  charge_thrower: Well, 157
  missile_team: Well, 157
  heavy_vehicle: Well, 180
  walker: Little, 301
  mortar_squad: Little, 358
  latcher_pack: Little, 1041
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Nothing
  slinger: Nothing
headquarters:
  excavator: Well, 30
  roadheader: Well, 39
  driller_team: Well, 62
  breaker: Well, 66
  lifter: Well, 100
  rod_gun: Well, 100
  light_vehicle: Well, 122
  gunship: Well, 126
  charge_thrower: Well, 148
  missile_team: Well, 148
  heavy_vehicle: Well, 180
  carver_pack: Little, 346
  walker: Little, 346
  mortar_squad: Little, 409
  latcher_pack: Little, 1040
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Nothing
  slinger: Nothing
hive:
  carver_pack: Little, 26
  excavator: Well, 32
  roadheader: Well, 42
  driller_team: Well, 67
  breaker: Well, 72
  light_vehicle: Well, 100
  lifter: Well, 108
  rod_gun: Well, 109
  gunship: Well, 137
  hauler: Little, 145
  charge_thrower: Well, 160
  missile_team: Well, 160
  heavy_vehicle: Well, 195
  mortar_squad: Little, 225
  walker: Little, 238
  latcher_pack: Little, 1129
  slinger: Little, 1486
  scrap_thrower: Little, 2510
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
nest:
  carver_pack: Well, 36
  excavator: Well, 97
  hauler: Well, 100
  roadheader: Well, 156
  driller_team: Little, 247
  breaker: Well, 263
  walker: Little, 332
  light_vehicle: Well, 365
  slinger: Well, 368
  lifter: Little, 396
  flak_car: Well, 429
  rod_gun: Little, 431
  machine_gun_squad: Little, 471
  gunship: Well, 503
  missile_team: Well, 538
  charge_thrower: Little, 615
  mortar_squad: Well, 680
  heavy_vehicle: Well, 714
  hand_squad: Little, 722
  rigger_team: Little, 756
  gun_drone: Little, 860
  quillback: Little, 967
  rifle_squad: Little, 967
  engineer_squad: Little, 1935
  scrap_thrower: Little, 2064
  latcher_pack: Little, 4129
  brood_carrier: Nothing
  burster: Little
  delver: Nothing
  flock: Nothing
rivet_tower:
  excavator: Well, 29
  roadheader: Well, 39
  driller_team: Well, 62
  breaker: Well, 66
  carver_pack: Little, 86
  lifter: Well, 100
  light_vehicle: Well, 109
  rod_gun: Well, 114
  gunship: Well, 126
  charge_thrower: Well, 160
  missile_team: Well, 160
  heavy_vehicle: Well, 180
  walker: Little, 301
  mortar_squad: Little, 362
  latcher_pack: Little, 1041
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Nothing
  slinger: Nothing
sentry_gun:
  excavator: Well, 30
  roadheader: Well, 39
  driller_team: Well, 62
  breaker: Well, 66
  carver_pack: Little, 86
  lifter: Well, 100
  light_vehicle: Well, 109
  rod_gun: Well, 125
  gunship: Well, 126
  charge_thrower: Well, 169
  missile_team: Well, 169
  heavy_vehicle: Well, 180
  walker: Little, 301
  mortar_squad: Little, 376
  latcher_pack: Little, 1043
  brood_carrier: Nothing
  burster: Nothing
  delver: Nothing
  engineer_squad: Nothing
  flak_car: Nothing
  flock: Nothing
  gun_drone: Nothing
  hand_squad: Nothing
  hauler: Nothing
  machine_gun_squad: Nothing
  quillback: Nothing
  rifle_squad: Nothing
  rigger_team: Nothing
  scrap_thrower: Nothing
  slinger: Nothing
";
        assert_eq!(list, known, "The list is now:\n{list}");
    }
}
