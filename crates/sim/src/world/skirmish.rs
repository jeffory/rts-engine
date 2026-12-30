//! A match between sides with a base: supplies, the points that bring them, and
//! who has lost. What it costs to train and to build is in here too. Without a
//! match nothing has a price.

use super::{MOST_ENTITIES, Outcome, School, World};
use crate::TICK_RATE;
use crate::command::{PlayerId, no};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::sides::{Goal, Need, Side};
use crate::sight::Eyes;
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// An income of 1 in a minute is one of so many parts of a supply in every tick.
const PARTS: i64 = 60 * TICK_RATE as i64;
/// The first units stand this far in front of the base, and this far apart.
const BEFORE_CM: i32 = 900;
const APART_CM: i32 = 1_000;

/// How a scenario describes a match.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SkirmishDef {
    pub sides: Vec<CampDef>,
    #[serde(default)]
    pub points: Vec<PointDef>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CampDef {
    pub player: PlayerId,
    /// Its name in `data/sides.json`.
    pub side: String,
    /// Where its main building stands, and which way that faces.
    pub base_cm: [i32; 2],
    pub towards_cm: [i32; 2],
    /// The computer gives the orders.
    #[serde(default, skip_serializing_if = "no")]
    pub computer: bool,
    /// One of the `levels` in the plan of its side, if not the usual one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plays: Option<String>,
    /// What it has already learned together, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fought_s: Option<u16>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PointDef {
    pub at_cm: [i32; 2],
    /// What it is called on the map.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// What it brings every minute, if that is not the usual.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub income: Option<i32>,
}

#[derive(Clone, Hash, Debug)]
pub struct Skirmish {
    /// See `Sides::stamp`.
    stamp: u64,
    camps: Vec<Camp>,
    points: Vec<Point>,
    pub(super) schools: Vec<School>,
    /// Set once it is over, with whoever is left. If the last ones fell together,
    /// that is nobody.
    over: Option<Option<PlayerId>>,
}

/// A player in a match.
#[derive(Clone, Hash, Debug)]
pub struct Camp {
    pub player: PlayerId,
    /// Index into `Sides::all`.
    side: usize,
    /// In parts, see `PARTS`.
    parts: i64,
    pub main: StructureId,
    /// Where that is, or was.
    pub base: Vec2,
    pub fallen: bool,
    /// All that it has paid, without what it got back.
    pub spent: i32,
    /// How many have turned into buildings, which is no loss.
    pub(super) used_up: u32,
    /// For how many ticks its units have been in fights, if the side learns from
    /// that. See `Together`.
    pub(super) learned: Added<u32>,
}

#[derive(Clone, Hash, Debug)]
pub struct Point {
    pub at: Vec2,
    pub income: i32,
    pub owner: Option<PlayerId>,
    /// Who is taking it, and for how many ticks.
    pub taker: Option<PlayerId>,
    pub held: u32,
    /// Two are there, so nobody gets any further.
    pub fought_over: bool,
}

impl Camp {
    /// What it can spend.
    pub fn supplies(&self) -> i32 {
        (self.parts / PARTS) as i32
    }
}

impl Skirmish {
    pub fn camps(&self) -> &[Camp] {
        &self.camps
    }

    pub fn points(&self) -> &[Point] {
        &self.points
    }

    pub fn schools(&self) -> &[School] {
        &self.schools
    }

    pub fn is_over(&self) -> bool {
        self.over.is_some()
    }

    /// Whoever has won it.
    pub fn winner(&self) -> Option<PlayerId> {
        self.over.flatten()
    }
}

impl World {
    /// Puts the bases and the first units of a match on the map.
    pub fn begin_skirmish(&mut self, def: &SkirmishDef) -> Result<(), String> {
        let mut heads = 0;
        let mut camps: Vec<Camp> = Vec::new();
        for camp in &def.sides {
            let sides = &self.data.sides().all;
            let side = sides.iter().position(|side| side.name == camp.side);
            let side = side.ok_or_else(|| format!("skirmish: no side called {}", camp.side))?;
            let level = camp.plays.as_deref();
            if !sides[side].plan.0.has_level(level) {
                let name = level.unwrap_or_default();
                return Err(format!(
                    "skirmish: {} has no level called {name}",
                    camp.side
                ));
            }
            let Side {
                main,
                supplies,
                most_heads,
                ..
            } = sides[side];
            let starts_with = sides[side].starts_with.clone();
            let fought = u32::from(camp.fought_s.unwrap_or(0)) * TICK_RATE as u32;
            let learned = Added(sides[side].learns.0.as_ref().map(|_| fought));
            if camps.iter().any(|other| other.player == camp.player) {
                return Err(format!("skirmish: player {} is there twice", camp.player.0));
            }
            heads += most_heads;
            let [base, towards] = [camp.base_cm, camp.towards_cm].map(Vec2::from_cm);
            let site = Site::new(base, towards);
            let main = self
                .place_structure(camp.player, main, site)
                .ok_or_else(|| format!("skirmish: no room for a base at {:?}", camp.base_cm))?;
            self.line_up_before(camp.player, main, &starts_with);
            camps.push(Camp {
                player: camp.player,
                side,
                parts: i64::from(supplies) * PARTS,
                main,
                base,
                fallen: false,
                spent: 0,
                used_up: 0,
                learned,
            });
        }
        if heads > MOST_ENTITIES {
            return Err(format!(
                "skirmish: the sides can have {heads} heads together, and {MOST_ENTITIES} is the most"
            ));
        }
        let usual = self.data.sides().rules.income;
        let points = def.points.iter().map(|point| Point {
            at: Vec2::from_cm(point.at_cm),
            income: point.income.unwrap_or(usual),
            owner: None,
            taker: None,
            held: 0,
            fought_over: false,
        });
        self.skirmish = Added(Some(Skirmish {
            stamp: self.data.match_stamp(),
            points: points.collect(),
            camps,
            schools: Vec::new(),
            over: None,
        }));
        Ok(())
    }

    /// Units side by side in front of a structure.
    fn line_up_before(&mut self, owner: PlayerId, id: StructureId, kinds: &[UnitKindId]) {
        for (n, &kind) in kinds.iter().enumerate() {
            let aside = (2 * n as i32 + 1 - kinds.len() as i32) * APART_CM / 2;
            self.appear_before(owner, id, kind, [aside, BEFORE_CM]);
        }
    }

    pub fn skirmish(&self) -> Option<&Skirmish> {
        self.skirmish.0.as_ref()
    }

    pub fn camp(&self, player: PlayerId) -> Option<&Camp> {
        self.skirmish()?.camps.iter().find(|c| c.player == player)
    }

    pub(super) fn camp_mut(&mut self, player: PlayerId) -> Option<&mut Camp> {
        let mut camps = self.skirmish.0.as_mut()?.camps.iter_mut();
        camps.find(|c| c.player == player)
    }

    /// What a player's side is like, in a match.
    pub fn side_of(&self, player: PlayerId) -> Option<&Side> {
        Some(&self.data.sides().all[self.camp(player)?.side])
    }

    /// How a match has ended for a player. Those who fell together have all lost.
    pub fn outcome_for(&self, player: PlayerId) -> Option<Outcome> {
        let winner = self.skirmish()?.over?;
        Some(if winner == Some(player) {
            Outcome::Won
        } else {
            Outcome::Lost
        })
    }

    /// What a player gets in a minute, as things are now.
    pub fn income_of(&self, player: PlayerId) -> i32 {
        let (Some(match_), Some(side)) = (self.skirmish(), self.side_of(player)) else {
            return 0;
        };
        let held = match_.points.iter().filter(|p| p.owner == Some(player));
        side.income + held.map(|p| p.income).sum::<i32>()
    }

    /// How many people, vehicles and drones a player has on the map.
    pub fn heads(&self, player: PlayerId) -> usize {
        let mine = self.units.iter().filter(|u| u.owner == player);
        mine.map(|u| u.members.len()).sum()
    }

    /// How many of a player's have turned into buildings.
    pub fn turned_into_buildings(&self, player: PlayerId) -> u32 {
        self.camp(player).map_or(0, |camp| camp.used_up)
    }

    pub(crate) fn pay_back(&mut self, player: PlayerId, supplies: i32) {
        if let Some(camp) = self.camp_mut(player) {
            camp.spent -= supplies;
            camp.parts += i64::from(supplies) * PARTS;
        }
    }

    /// Takes the price of something from a player. Returns whether they had that
    /// much, and takes nothing if not. Without a match everybody has enough.
    pub(super) fn pay(&mut self, player: PlayerId, price: i32) -> bool {
        if self.skirmish.0.is_none() {
            return true;
        }
        let parts = i64::from(price) * PARTS;
        let camp = self.camp_mut(player).filter(|camp| camp.parts >= parts);
        let paid = camp.map(|camp| {
            camp.parts -= parts;
            camp.spent += price;
        });
        paid.is_some()
    }

    /// What a player still needs before they can begin something. Without a match
    /// nothing needs anything.
    fn missing_for(&self, player: PlayerId, goal: Goal) -> impl Iterator<Item = &Need> {
        let needs = self.side_of(player).map_or(&[][..], |s| s.needs_of(goal));
        let stands = |s: &Structure| s.finished;
        let missing = move |need: &&Need| self.count_of(player, need.kind, stands) < need.count;
        needs.iter().filter(missing)
    }

    fn count_of(
        &self,
        player: PlayerId,
        kind: StructureKindId,
        so: impl Fn(&Structure) -> bool,
    ) -> usize {
        let mine = |s: &&Structure| s.owner == player && s.kind == kind && so(s);
        self.structures.iter().filter(mine).count()
    }

    /// Whether everything stands that a player needs before they can begin this.
    /// What they have begun goes on in any case.
    pub fn is_open_to(&self, player: PlayerId, goal: Goal) -> bool {
        self.missing_for(player, goal).next().is_none()
    }

    /// What a player has to put up next to have a structure: that itself, or the
    /// first of those that it needs. Nothing if those only have to be finished.
    pub fn next_towards(&self, player: PlayerId, kind: StructureKindId) -> Option<StructureKindId> {
        let mut missing = self.missing_for(player, Goal::Structure(kind)).peekable();
        if missing.peek().is_none() {
            return Some(kind);
        }
        let too_few = |need: &&Need| self.count_of(player, need.kind, |_| true) < need.count;
        missing
            .filter(too_few)
            .find_map(|need| self.next_towards(player, need.kind))
    }

    /// What a structure costs a player who has enough for it. Nothing if they
    /// cannot have it now.
    pub(super) fn price_to_build(&self, player: PlayerId, kind: StructureKindId) -> Option<i32> {
        if self.skirmish.0.is_none() {
            return Some(0);
        }
        let price = self.side_of(player)?.price_of(kind)?;
        let open = self.is_open_to(player, Goal::Structure(kind));
        (open && self.camp(player)?.supplies() >= price).then_some(price)
    }

    /// Brings back what has been paid for a structure and is not in it yet.
    pub(super) fn refund_plan(&mut self, s: &Structure) {
        let price = self.side_of(s.owner).and_then(|side| side.price_of(s.kind));
        let done = self.data.structure(s.kind).percent(s.health);
        self.pay_back(s.owner, price.unwrap_or(0) * (100 - done) / 100);
    }

    /// Takes everything that a player has to spend, for tests.
    #[cfg(test)]
    pub fn take_supplies(&mut self, player: PlayerId) {
        if let Some(camp) = self.camp_mut(player) {
            camp.parts = 0;
        }
    }

    /// Which of these places a player's people look at now.
    pub fn sees_places(&self, player: PlayerId, places: &[Vec2]) -> Vec<bool> {
        let eyes = match self.has_fog() && !places.is_empty() {
            true => self.lookouts(player),
            false => return places.iter().map(|_| true).collect(),
        };
        let looked = places.iter().map(|&at| self.is_looked_at(&eyes, at));
        looked.collect()
    }

    /// Adds the structures of a player to those who look out for them.
    pub(super) fn look_from_roofs(&self, player: PlayerId, lookouts: &mut Vec<Eyes>) {
        if self.skirmish.0.is_none() {
            return;
        }
        let mine = self.structures.iter();
        for s in mine.filter(|s| s.owner == player && s.finished) {
            let kind = self.data.structure(s.kind);
            if kind.sees.0 > 0 {
                let ([x, z], cm) = (self.cell_of(s.site.at), s.floor_cm + kind.height_cm);
                let far = kind.sees.0;
                lookouts.push(Eyes { x, z, cm, far });
            }
        }
    }

    /// One tick of a match, if this is one that goes on.
    pub(super) fn run_match(&mut self) {
        if self.skirmish().is_none_or(Skirmish::is_over) {
            return;
        }
        self.take_points();
        self.pay_income();
        self.train_everyone();
        self.see_who_fell();
    }

    fn pay_income(&mut self) {
        let camps = self.skirmish().map_or(&[][..], Skirmish::camps).iter();
        let incomes: Vec<_> = camps
            .map(|c| (c.player, i64::from(self.income_of(c.player))))
            .collect();
        for (player, income) in incomes {
            if let Some(camp) = self.camp_mut(player) {
                camp.parts += income;
            }
        }
    }

    /// Whoever has a point to themselves for long enough takes it.
    fn take_points(&mut self) {
        let Some(mut now) = self.skirmish.0.take() else {
            return;
        };
        let rules = &self.data.sides().rules;
        let (radius, enough) = (
            Fx::from_cm(rules.radius_cm),
            rules.take_s * TICK_RATE as u32,
        );
        for point in &mut now.points {
            let (mut there, mut taking) = (Vec::new(), None);
            for e in &self.entities {
                let far = |way: Fx| way > radius || -way > radius;
                let way = e.pos - point.at;
                let elsewhere = e.is_companion() || e.is_below();
                if elsewhere || far(way.x) || far(way.z) || way.length() > radius {
                    continue;
                }
                let unit = &self.units[usize::from(e.unit.0)];
                if !there.contains(&unit.owner) {
                    there.push(unit.owner);
                }
                if self.data.unit(unit.kind).takes_points.0 {
                    taking = Some(unit.owner);
                }
            }
            point.fought_over = there.len() > 1;
            let alone = taking.filter(|_| there.len() == 1);
            match alone.filter(|&player| point.owner != Some(player)) {
                Some(player) if point.taker.is_none_or(|taker| taker == player) => {
                    point.taker = Some(player);
                    point.held += 1;
                }
                // Nothing gets further while two of them are there.
                _ if point.fought_over => {}
                _ => {
                    point.held = point.held.saturating_sub(1);
                    point.taker = point.taker.filter(|_| point.held > 0);
                }
            }
            if point.held >= enough {
                (point.owner, point.taker, point.held) = (point.taker, None, 0);
            }
        }
        self.skirmish = Added(Some(now));
    }

    fn see_who_fell(&mut self) {
        let Some(now) = &mut self.skirmish.0 else {
            return;
        };
        for camp in &mut now.camps {
            camp.fallen |= !self.structures.iter().any(|s| s.id == camp.main);
        }
        let mut left = now.camps.iter().filter(|c| !c.fallen).map(|c| c.player);
        let (first, second) = (left.next(), left.next());
        if second.is_none() && now.camps.iter().any(|c| c.fallen) {
            now.over = Some(first);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::testing::battle::*;
    use crate::testing::matches::{
        ME, THEM, begun, build_at, count, main_of, needy, place, scenario, scenario_of, seconds,
        structure, supplies, train, unit,
    };
    use crate::testing::matches::{build, data_with};
    use alloc::vec;

    /// One minute.
    const MINUTE: u32 = 60 * TICK_RATE as u32;

    fn point(w: &World, k: usize) -> &Point {
        &w.skirmish().unwrap().points()[k]
    }

    /// Nobody shoots.
    fn calm() -> World {
        let mut w = begun();
        w.declare_truce();
        w
    }

    #[test]
    fn each_side_begins_with_what_its_data_says() {
        let w = begun();
        for (player, units, has) in [
            (ME, ["sappers", "squad"], 100),
            (THEM, ["beasts", "mother"], 60),
        ] {
            assert!(structure(&w, player, "keep").unwrap().finished);
            for kind in units {
                assert_eq!(count(&w, player, kind), 1, "{kind}");
            }
            assert_eq!(supplies(&w, player), has);
        }
        assert_eq!(w.side_of(ME).unwrap().name, "diggers");
        assert!(w.camp(PlayerId(2)).is_none());
        // They stand in front of the base, and not in it.
        for e in w.entities() {
            let base = w.camp(w.units()[usize::from(e.unit.0)].owner).unwrap().base;
            let ahead = Fx::from_int(64) - base.z;
            let before = (e.pos.z - base.z) * Fx::from_int(ahead.raw().signum());
            assert!(before > Fx::from_int(5), "{:?}", e.pos);
        }
    }

    #[test]
    fn a_match_that_cannot_be_is_refused() {
        let data = GameData::from_json(&data_with("")).unwrap();
        let mut wrong = scenario();
        wrong.skirmish.as_mut().unwrap().sides[0].side = String::from("nobody");
        assert!(wrong.build(&data, 1).unwrap_err().contains("nobody"));
        let mut wrong = scenario();
        wrong.skirmish.as_mut().unwrap().sides[1].player = ME;
        assert!(wrong.build(&data, 1).is_err(), "both are the same player");
        let many = data_with("").replace(r#""most_heads": 60"#, r#""most_heads": 371"#);
        let many = GameData::from_json(&many).unwrap();
        let error = scenario().build(&many, 1).unwrap_err();
        assert!(error.contains("400"), "{error}");
    }

    #[test]
    fn the_main_building_brings_a_little_all_the_time() {
        let mut w = calm();
        run(&mut w, MINUTE);
        assert_eq!((supplies(&w, ME), supplies(&w, THEM)), (160, 120));
        assert_eq!((w.income_of(ME), w.income_of(THEM)), (60, 60));
    }

    #[test]
    fn whoever_has_a_point_to_themselves_takes_it_and_keeps_it() {
        let mut w = calm();
        let squad = spawn(&mut w, 0, "squad", [9_800, 6_400]);
        seconds(&mut w, 9);
        assert_eq!((point(&w, 1).owner, point(&w, 1).taker), (None, Some(ME)));
        seconds(&mut w, 2);
        assert_eq!((point(&w, 1).owner, point(&w, 1).taker), (Some(ME), None));
        assert_eq!(w.income_of(ME), 180);
        assert_eq!(point(&w, 0).owner, None);
        go(&mut w, 0, squad, [6_400, 9_000], false);
        seconds(&mut w, 30);
        assert_eq!(point(&w, 1).owner, Some(ME));
        let before = supplies(&w, ME);
        run(&mut w, MINUTE);
        assert_eq!(supplies(&w, ME) - before, 180);
        // Until somebody else takes it.
        spawn(&mut w, 1, "beasts", [9_800, 6_400]);
        seconds(&mut w, 11);
        assert_eq!(point(&w, 1).owner, Some(THEM));
        assert_eq!((w.income_of(ME), w.income_of(THEM)), (60, 180));
    }

    #[test]
    fn nobody_takes_a_point_while_an_enemy_is_there() {
        let mut w = calm();
        spawn(&mut w, 0, "squad", [9_800, 6_400]);
        // A vehicle cannot take one, but it is in the way.
        let tank = spawn(&mut w, 1, "tank", [9_800, 5_700]);
        seconds(&mut w, 20);
        assert_eq!(point(&w, 1).owner, None);
        go(&mut w, 1, tank, [9_800, 2_000], false);
        seconds(&mut w, 25);
        assert_eq!(point(&w, 1).owner, Some(ME));
    }

    #[test]
    fn a_vehicle_alone_takes_nothing() {
        let mut w = calm();
        spawn(&mut w, 0, "tank", [9_800, 6_400]);
        seconds(&mut w, 20);
        assert_eq!((point(&w, 1).owner, point(&w, 1).taker), (None, None));
    }

    #[test]
    fn leaving_early_undoes_it_little_by_little() {
        let mut w = calm();
        let squad = spawn(&mut w, 0, "squad", [9_800, 6_400]);
        seconds(&mut w, 5);
        go(&mut w, 0, squad, [6_400, 9_000], false);
        seconds(&mut w, 5);
        assert!(point(&w, 1).held > 0);
        seconds(&mut w, 12);
        assert_eq!((point(&w, 1).held, point(&w, 1).taker), (0, None));
    }

    #[test]
    fn a_structure_is_paid_for_when_it_is_ordered() {
        let mut w = calm();
        let sappers = unit(&w, ME, "sappers");
        assert!(
            !build_at(&mut w, ME, sappers, "keep", [9_000, 9_500]),
            "not theirs"
        );
        assert!(build_at(&mut w, ME, sappers, "shed", [9_000, 9_500]));
        assert_eq!(supplies(&w, ME), 60);
        assert!(
            !build_at(&mut w, ME, sappers, "shed", [9_000, 9_500]),
            "taken"
        );
        assert_eq!(supplies(&w, ME), 60, "and nothing was paid for it");
        assert!(build_at(&mut w, ME, sappers, "shed", [3_000, 9_500]));
        assert!(
            !build_at(&mut w, ME, sappers, "shed", [6_000, 8_000]),
            "too dear"
        );
        assert_eq!(supplies(&w, ME), 20);
    }

    /// Nobody shoots, and the diggers need a shed before they can build a hut.
    fn in_order() -> World {
        let data = needy(r#"{ "hut": { "shed": 1 } }"#);
        let mut w = (scenario().build(&GameData::from_json(&data).unwrap(), 1)).unwrap();
        w.declare_truce();
        w.pay_back(ME, 200);
        w
    }

    const HUT_AT: [i32; 2] = [3_000, 9_500];

    #[test]
    fn a_structure_can_need_another_one_that_is_finished() {
        let mut w = in_order();
        let sappers = unit(&w, ME, "sappers");
        let hut = |w: &mut World| build_at(w, ME, sappers, "hut", HUT_AT);
        assert!(!hut(&mut w));
        assert_eq!(supplies(&w, ME), 300, "and nothing was paid for it");
        // What an enemy has is of no use.
        place(&mut w, THEM, "shed", [3_000, 3_000]);
        assert!(!hut(&mut w));

        assert!(build_at(&mut w, ME, sappers, "shed", [6_400, 9_000]));
        assert!(!hut(&mut w), "it is only planned");
        let begun = |w: &World| structure(w, ME, "shed").unwrap().health > Fx::ZERO;
        until(&mut w, 1_000, begun);
        assert!(!hut(&mut w), "it is not finished");
        until(&mut w, 2_000, |w| {
            structure(w, ME, "shed").unwrap().finished
        });
        assert!(hut(&mut w));
        assert!(structure(&w, ME, "hut").is_some());
    }

    #[test]
    fn nobody_can_order_a_row_of_structures_that_need_each_other() {
        let mut w = in_order();
        let units = vec![unit(&w, ME, "sappers")];
        assert!(build_at(&mut w, ME, units[0], "shed", [6_400, 9_000]));
        let next = Action::Build {
            units,
            kind: "hut".into(),
            at_cm: HUT_AT,
            towards_cm: [3_000, 6_400],
            queue: true,
        };
        assert!(!w.apply(ME, &next));
    }

    #[test]
    fn what_has_been_begun_goes_on_when_the_other_one_falls() {
        let mut w = in_order();
        let shed = place(&mut w, ME, "shed", [6_400, 9_000]);
        let sappers = unit(&w, ME, "sappers");
        assert!(build_at(&mut w, ME, sappers, "hut", HUT_AT));
        fell(&mut w, &[shed]);
        assert!(
            !build_at(&mut w, ME, sappers, "hut", [9_800, 9_500]),
            "that would be a new one"
        );
        // Somebody can leave it and come back.
        go(&mut w, 0, sappers, [6_400, 9_800], false);
        seconds(&mut w, 1);
        let hut = structure(&w, ME, "hut").unwrap().id;
        assert!(w.apply(
            ME,
            &Action::ResumeBuilding {
                units: vec![sappers],
                structure: hut,
                queue: false,
            }
        ));
        until(&mut w, 3_000, |w| structure(w, ME, "hut").unwrap().finished);
    }

    #[test]
    fn without_a_match_nothing_has_to_stand_first() {
        let data = needy(r#"{ "hut": { "shed": 1 } }"#);
        let data = GameData::from_json(&data).unwrap();
        let mut w = World::new(data, crate::terrain::Terrain::flat(128), 1);
        let sappers = spawn(&mut w, 0, "sappers", [6_400, 8_000]);
        assert!(build_at(&mut w, ME, sappers, "hut", [6_400, 9_500]));
    }

    #[test]
    fn the_way_to_a_structure_begins_with_what_is_missing() {
        let needs = r#"{ "hut": { "shed": 2 }, "keep": { "hut": 1 } }"#;
        let data = needy(needs).replacen(
            r#""builds": { "shed": 40"#,
            r#""builds": { "keep": 90, "shed": 40"#,
            1,
        );
        let mut w = (scenario().build(&GameData::from_json(&data).unwrap(), 1)).unwrap();
        w.pay_back(ME, 200);
        let kind = |w: &World, name: &str| w.data().find_structure(name).unwrap();
        let next = |w: &World| {
            let next = w.next_towards(ME, kind(w, "keep"));
            next.map(|kind| w.data().structure(kind).name.clone())
        };
        assert_eq!(next(&w).as_deref(), Some("shed"));
        let first = place(&mut w, ME, "shed", [9_000, 9_500]);
        assert_eq!(next(&w).as_deref(), Some("shed"), "it takes two");
        let sappers = unit(&w, ME, "sappers");
        assert!(build_at(&mut w, ME, sappers, "shed", [6_400, 9_000]));
        assert_eq!(next(&w), None, "that one only has to be finished");
        place(&mut w, ME, "shed", HUT_AT);
        assert_eq!(next(&w).as_deref(), Some("hut"));
        place(&mut w, ME, "hut", [1_500, 9_500]);
        assert_eq!(next(&w).as_deref(), Some("keep"));
        // Whatever stands already needs nothing any more.
        let second = structure(&w, ME, "shed").unwrap().id;
        fell(&mut w, &[first, second]);
        assert_eq!(next(&w).as_deref(), Some("keep"));
    }

    #[test]
    fn giving_a_structure_up_brings_back_what_has_not_been_built() {
        let mut w = calm();
        let sappers = unit(&w, ME, "sappers");
        let give_up = |w: &mut World| {
            let structure = structure(w, ME, "shed").unwrap().id;
            assert!(w.apply(ME, &Action::AbandonStructure { structure }));
        };
        assert!(build_at(&mut w, ME, sappers, "shed", [6_400, 9_000]));
        give_up(&mut w);
        assert_eq!(supplies(&w, ME), 100);
        assert!(build_at(&mut w, ME, sappers, "shed", [6_400, 9_000]));
        let half = |w: &World| {
            let shed = structure(w, ME, "shed").unwrap();
            w.data().structure(shed.kind).percent(shed.health) >= 50
        };
        until(&mut w, 1_000, half);
        let before = supplies(&w, ME);
        give_up(&mut w);
        assert!((19..=20).contains(&(supplies(&w, ME) - before)));
    }

    #[test]
    fn without_a_match_everything_is_free_and_nobody_trains() {
        let data = GameData::from_json(&data_with("")).unwrap();
        let mut w = World::new(data, crate::terrain::Terrain::flat(128), 1);
        let sappers = spawn(&mut w, 0, "sappers", [6_400, 8_000]);
        assert!(build_at(&mut w, ME, sappers, "keep", [6_400, 9_500]));
        let shed = place(&mut w, ME, "shed", [3_000, 3_000]);
        assert!(!train(&mut w, ME, shed, "squad"));
        assert!(w.skirmish().is_none() && w.outcome_for(ME).is_none());
    }

    fn fell(w: &mut World, structures: &[StructureId]) {
        let harm: Vec<_> = structures.iter().map(|&id| (id, 10_000)).collect();
        w.strike_structures(&harm);
    }

    #[test]
    fn whose_main_building_falls_has_lost() {
        let mut w = calm();
        run(&mut w, 5);
        let main = main_of(&w, THEM);
        fell(&mut w, &[main]);
        run(&mut w, 1);
        let camp = |w: &World, player| w.camp(player).unwrap().fallen;
        assert!(camp(&w, THEM) && !camp(&w, ME));
        assert!(w.skirmish().unwrap().is_over());
        assert_eq!(w.skirmish().unwrap().winner(), Some(ME));
        assert_eq!(w.outcome_for(ME), Some(Outcome::Won));
        assert_eq!(w.outcome_for(THEM), Some(Outcome::Lost));
        // It stays like that, whatever happens afterwards.
        let main = main_of(&w, ME);
        fell(&mut w, &[main]);
        run(&mut w, 1);
        assert_eq!(w.outcome_for(ME), Some(Outcome::Won));
    }

    #[test]
    fn if_both_fall_together_both_have_lost() {
        let mut w = calm();
        let both = [main_of(&w, ME), main_of(&w, THEM)];
        fell(&mut w, &both);
        run(&mut w, 1);
        assert!(w.skirmish().unwrap().is_over());
        assert_eq!(w.skirmish().unwrap().winner(), None);
        for player in [ME, THEM] {
            assert_eq!(w.outcome_for(player), Some(Outcome::Lost));
        }
    }

    #[test]
    fn a_base_sees_who_comes_near_it() {
        let mut dark = scenario();
        dark.fog = true;
        let mut w = build(&dark);
        w.declare_truce();
        let near = spawn(&mut w, 1, "truck", [6_400, 8_500]);
        let far = spawn(&mut w, 1, "truck", [6_400, 5_500]);
        for kind in ["sappers", "squad"] {
            let unit = unit(&w, ME, kind);
            w.kill(unit);
        }
        run(&mut w, 20);
        assert!(w.sees_unit(ME, near) && !w.sees_unit(ME, far));
        let main = main_of(&w, ME);
        fell(&mut w, &[main]);
        run(&mut w, 20);
        assert!(!w.sees_unit(ME, near));
    }

    /// Nobody and nothing, except for the main building.
    fn bankrupt(w: &mut World, player: PlayerId) {
        let mine = w.units.iter().filter(|u| u.owner == player);
        for unit in mine.map(|u| u.id).collect::<Vec<_>>() {
            w.kill(unit);
        }
        let camp = w.camp_mut(player).unwrap();
        camp.parts = 0;
    }

    #[test]
    fn a_side_that_has_lost_everything_else_gets_back_on_its_feet() {
        for (player, builder, building) in [(ME, "sappers", "shed"), (THEM, "mother", "burrow")] {
            let mut w = calm();
            bankrupt(&mut w, player);
            run(&mut w, 1);
            assert!(!w.skirmish().unwrap().is_over(), "the main building stands");
            let main = main_of(&w, player);
            until(&mut w, MINUTE, |w| {
                w.clone().apply(
                    player,
                    &Action::Train {
                        structure: main,
                        kind: builder.into(),
                    },
                )
            });
            assert!(train(&mut w, player, main, builder));
            until(&mut w, MINUTE, |w| count(w, player, builder) == 1);
            let who = unit(&w, player, builder);
            let at = [9_800, if player == ME { 10_000 } else { 2_800 }];
            until(&mut w, MINUTE, |w| {
                build_at(&mut w.clone(), player, who, building, at)
            });
            assert!(build_at(&mut w, player, who, building, at));
            until(&mut w, 2 * MINUTE, |w| {
                structure(w, player, building).is_some_and(|s| s.finished)
            });
        }
    }

    /// Only the data says who builds what, and how.
    #[test]
    fn a_side_can_have_any_kind_of_builder() {
        let data = data_with("");
        let trained = r#"{ "unit": "mother", "supplies": 25, "seconds": 5 }"#;
        let starts = r#""starts_with": ["beasts", "mother"]"#;
        assert!(data.contains(trained) && data.contains(starts));
        let data = data
            .replace(trained, &trained.replace("mother", "sappers"))
            .replace(starts, &starts.replace("mother", "sappers"));
        for grows in [true, false] {
            let data = match grows {
                true => data.clone(),
                false => data.replace(r#", "grows": true"#, ""),
            };
            let data = GameData::from_json(&data).unwrap();
            let mut w = scenario_of("diggers", "pack").build(&data, 1).unwrap();
            w.declare_truce();
            let sappers = unit(&w, THEM, "sappers");
            assert!(build_at(&mut w, THEM, sappers, "burrow", [9_800, 2_800]));
            until(&mut w, MINUTE, |w| {
                structure(w, THEM, "burrow").is_some_and(|s| s.finished)
            });
            assert_eq!(alive(&w, sappers), 4, "they are still there");
            let main = main_of(&w, THEM);
            seconds(&mut w, 20);
            assert!(train(&mut w, THEM, main, "sappers"));
            until(&mut w, MINUTE, |w| count(w, THEM, "sappers") == 2);
            let burrow = structure(&w, THEM, "burrow").unwrap().id;
            assert!(train(&mut w, THEM, burrow, "beasts"));
        }
    }

    #[test]
    fn a_match_is_the_same_every_time_and_belongs_to_its_data() {
        use crate::hash::state_hash;
        let mut one = begun();
        let mut two = begun();
        assert_eq!(state_hash(&one), state_hash(&two));
        for w in [&mut one, &mut two] {
            let main = main_of(w, ME);
            assert!(train(w, ME, main, "sappers"));
            run(w, 200);
        }
        assert_eq!(state_hash(&one), state_hash(&two));
        let dearer = data_with("").replacen(r#""shed": 40"#, r#""shed": 41"#, 1);
        let dearer = GameData::from_json(&dearer).unwrap();
        let dearer = scenario().build(&dearer, 1).unwrap();
        assert_ne!(state_hash(&begun()), state_hash(&dearer));
        let _ = vec![0];
    }
}
