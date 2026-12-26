//! Laying smoke: who does it, when they can do it again, and what it hides.
//! What a cloud is stands in `crate::smoke`.

use super::fire_at::{SEEKS_CM, STOPS_CM};
use super::orders::heading;
use super::{Entity, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::cover::clear_line;
use crate::fx::{Fx, Vec2};
use crate::hash::{Added, Unhashed};
use crate::sight::Eyes;
use crate::smoke::{Cloud, DEEP, Disc, SmokeKind, SmokeMap, TOP_CM};
use alloc::vec::Vec;

/// Units with something else to do after it do not wait any longer than this
/// until they can lay smoke.
const PATIENCE_TICKS: u32 = 100;

/// All smoke of a battle, and who has to wait.
#[derive(Clone, Hash, Debug)]
pub(super) struct Smoke {
    /// On the ground, or in the air on their way there.
    clouds: Vec<Cloud>,
    throws: Vec<Throw>,
    /// Who can lay smoke again, and from which tick on.
    waits: Vec<(UnitId, u32)>,
    /// Follows from the clouds and the tick.
    map: Unhashed<SmokeMap>,
}

/// A cloud that has not left the hands of its unit yet.
#[derive(Clone, Copy, Hash, Debug)]
struct Throw {
    by: UnitId,
    tick: u32,
    cloud: Cloud,
}

/// Whether a unit can lay smoke at a place. What is over soonest comes first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Laying {
    Ready,
    /// For so many ticks. That is 0 if it is going to lay some elsewhere first.
    Waits(u32),
    /// It has to stand still for it.
    Moves,
    TooFar,
}

/// A unit that has been asked for smoke at a place.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Asked {
    laying: Laying,
    distance: Fx,
    /// Where it would lay it from, and how far away from there it can.
    from: Vec2,
    reach: Fx,
}

/// What an order for smoke would come to.
#[derive(Clone, PartialEq, Debug)]
pub struct SmokePlan {
    /// Who would lay it. If nobody can, whoever could soonest.
    pub unit: UnitId,
    pub laying: Laying,
    pub from: Vec2,
    pub reach: Fx,
    pub clouds: Vec<Cloud>,
}

impl Smoke {
    fn new(size: usize) -> Smoke {
        Smoke {
            clouds: Vec::new(),
            throws: Vec::new(),
            waits: Vec::new(),
            map: Unhashed(SmokeMap::new(size)),
        }
    }

    fn is_over(&self) -> bool {
        self.clouds.is_empty() && self.throws.is_empty() && self.waits.is_empty()
    }
}

impl World {
    /// The nearest of these units that can lays smoke at a place, now or after
    /// its other orders. Returns whether any can.
    pub(super) fn order_smoke(
        &mut self,
        units: &[usize],
        at: Vec2,
        way: Option<Vec2>,
        queue: bool,
    ) -> bool {
        let Some((unit, asked)) = self.who_lays(units, at, queue) else {
            return false;
        };
        if asked.laying != Laying::Ready {
            return false;
        }
        if self.is_later(unit, queue) {
            let order = Order::Smoke {
                at,
                way,
                held: 0,
                over: false,
            };
            self.give(&[unit], true, |_| order.clone());
        } else {
            self.lay_smoke(unit, at, way);
        }
        true
    }

    /// Who of a player's units would lay it, and where. Nothing if none of them
    /// has any smoke.
    pub fn preview_smoke(
        &self,
        player: PlayerId,
        ids: &[UnitId],
        at: Vec2,
        way: Option<Vec2>,
        queue: bool,
    ) -> Option<SmokePlan> {
        let at = self.clamp_to_map(at);
        let (unit, asked) = self.who_lays(&self.obeying(player, ids), at, queue)?;
        let (unit, from) = (&self.units[unit], asked.from);
        let kind = self.data.unit(unit.kind).smoke.0?;
        let row = kind.row(at, across(at, way, from), self.tick, player, unit.id);
        Some(SmokePlan {
            unit: unit.id,
            laying: asked.laying,
            from,
            reach: asked.reach,
            clouds: row.map(|(_, cloud)| cloud).collect(),
        })
    }

    /// For each of these units that has smoke, the ticks until it can lay some
    /// again and how many it waits in all.
    pub fn smoke_waits(
        &self,
        units: impl Iterator<Item = UnitId>,
    ) -> impl Iterator<Item = (UnitId, u32, u32)> {
        let units = units.filter_map(|id| self.units.get(usize::from(id.0)));
        units.filter_map(|unit| {
            let kind = self.data.unit(unit.kind).smoke.0?;
            Some((unit.id, self.waits_with_smoke(unit.id), kind.wait))
        })
    }

    /// The nearest unit that can lay smoke at a place, or else the one that could
    /// soonest.
    fn who_lays(&self, units: &[usize], at: Vec2, queue: bool) -> Option<(usize, Asked)> {
        let all = units.iter().filter_map(|&i| {
            let asked = self.smoke_ahead(i, at, self.is_later(i, queue))?;
            Some((i, asked))
        });
        all.min_by_key(|(i, asked)| (asked.laying, asked.distance, *i))
    }

    /// Whether a unit comes to an order only after others.
    fn is_later(&self, unit: usize, queue: bool) -> bool {
        queue && !self.units[unit].orders.is_empty()
    }

    /// Whether a unit can lay smoke at a place from where it is, or else from
    /// where its orders take it. Nothing if its kind has no smoke.
    fn smoke_ahead(&self, unit: usize, at: Vec2, later: bool) -> Option<Asked> {
        let unit = &self.units[unit];
        let kind = self.data.unit(unit.kind);
        let smoke = kind.smoke.0?;
        let mut from = self.place_of(unit.id)?;
        let mut off = Fx::ZERO;
        if later && let Some(&end) = self.route_ahead(unit.id).way.last() {
            // Nobody knows yet where exactly they are going to stand.
            from = end;
            off = Fx::from_cm(if kind.uses_cover { SEEKS_CM } else { STOPS_CM });
        }
        let (distance, reach) = ((at - from).length(), smoke.reach - off);
        let ordered = unit.orders.iter().any(|o| matches!(o, Order::Smoke { .. }));
        let laying = match self.waits_with_smoke(unit.id) {
            _ if distance > reach => Laying::TooFar,
            0 if later && ordered => Laying::Waits(0),
            0 if !later && !self.is_steady(unit.id, &smoke) => Laying::Moves,
            0 => Laying::Ready,
            ticks => Laying::Waits(ticks),
        };
        Some(Asked {
            laying,
            distance,
            from,
            reach,
        })
    }

    /// Ticks until a unit can lay smoke again.
    fn waits_with_smoke(&self, unit: UnitId) -> u32 {
        let waits = self.smoke.0.iter().flat_map(|s| &s.waits);
        let mut waits = waits.filter(|w| w.0 == unit);
        waits.next().map_or(0, |w| w.1.saturating_sub(self.tick))
    }

    /// Whether whoever has the most important weapon of a unit stands still, if
    /// it takes that for smoke.
    fn is_steady(&self, unit: UnitId, smoke: &SmokeKind) -> bool {
        let unit = &self.units[usize::from(unit.0)];
        let gun = self.data.unit(unit.kind).weapons.first();
        let people = self.people(unit).iter();
        let mut people = people.map(|&m| &self.entities[self.index_of(m)]);
        let moves = |e: &Entity| e.weapon.as_ref() == gun && self.on_the_move(e);
        !(smoke.stands && people.any(moves))
    }

    fn lay_smoke(&mut self, unit: usize, at: Vec2, way: Option<Vec2>) {
        let (id, owner) = (self.units[unit].id, self.units[unit].owner);
        let kind = self.data.unit(self.units[unit].kind).smoke.0;
        let (Some(kind), Some(from)) = (kind, self.place_of(id)) else {
            return;
        };
        let (now, size) = (self.tick, self.terrain.size());
        let smoke = self.smoke.0.get_or_insert_with(|| Smoke::new(size));
        let row = kind.row(at, across(at, way, from), now, owner, id);
        smoke.throws.extend(row.map(|(tick, cloud)| Throw {
            by: id,
            tick,
            cloud,
        }));
        smoke.waits.push((id, now + kind.wait));
    }

    /// Lets units begin with laying smoke after their other orders.
    pub(super) fn stop_for_smoke(&mut self, unit: usize) {
        if self.garrisoned(unit).is_none() {
            self.halt(unit);
        }
    }

    /// Everything about smoke that happens in a tick: units come to an order for
    /// it, throw what they still have to, and clouds spread and go.
    pub(super) fn handle_smoke(&mut self) {
        for i in 0..self.units.len() {
            if let Some(&Order::Smoke { at, way, held, .. }) = self.units[i].orders.front() {
                let done = self.try_smoke(i, at, way, held);
                if let Some(Order::Smoke { held, over, .. }) = self.units[i].orders.front_mut() {
                    (*held, *over) = (*held + 1, done);
                }
            }
        }
        let Some(mut smoke) = self.smoke.0.take() else {
            return;
        };
        let (due, rest) = smoke.throws.iter().partition(|t| t.tick <= self.tick);
        smoke.throws = rest;
        let due: Vec<Throw> = due;
        let thrown = due.into_iter().filter(|t| self.still_throws(t.by));
        smoke.clouds.extend(thrown.map(|t| t.cloud));
        // As it is once the tick is over. That is when the page looks at it.
        let now = self.tick + 1;
        smoke.clouds.retain(|c| c.until > now);
        smoke.waits.retain(|w| w.1 > now);
        let discs = smoke.clouds.iter().filter_map(|c| c.disc(now));
        smoke.map.0.set(discs.collect());
        self.smoke = Added(Some(smoke).filter(|s| !s.is_over()));
    }

    /// Returns whether a unit is done with an order for smoke, one way or the
    /// other.
    fn try_smoke(&mut self, unit: usize, at: Vec2, way: Option<Vec2>, held: u32) -> bool {
        match self.smoke_ahead(unit, at, false).map(|asked| asked.laying) {
            Some(Laying::Ready) => {
                self.lay_smoke(unit, at, way);
                true
            }
            Some(Laying::Moves) => held >= PATIENCE_TICKS,
            Some(Laying::Waits(ticks)) => held + ticks > PATIENCE_TICKS,
            Some(Laying::TooFar) | None => true,
        }
    }

    /// Whether a unit that has begun to lay smoke can go on with it.
    fn still_throws(&self, unit: UnitId) -> bool {
        let of = &self.units[usize::from(unit.0)];
        let smoke = self.data.unit(of.kind).smoke.0;
        !self.people(of).is_empty() && smoke.is_some_and(|smoke| self.is_steady(unit, &smoke))
    }

    /// Nothing if there is no smoke anywhere.
    pub(super) fn smoke_map(&self) -> Option<&SmokeMap> {
        let map = self.smoke.0.as_ref().map(|smoke| &smoke.map.0);
        map.filter(|map| !map.discs().is_empty())
    }

    /// Cells of smoke between two points at these heights.
    pub(super) fn smoke_between(&self, a: (Vec2, i32), b: (Vec2, i32)) -> usize {
        let map = self.smoke_map();
        map.map_or(0, |map| map.between(&self.terrain, a, b))
    }

    /// Whether neither the ground nor smoke is in the way of a shot.
    pub(super) fn is_clear(&self, a: (Vec2, i32), b: (Vec2, i32)) -> bool {
        clear_line(&self.terrain, a, b) && self.smoke_between(a, b) <= DEEP
    }

    /// Whether smoke would not hide whom someone shoots at, if they stood
    /// somewhere else. They would have to come back at once to look for them, and
    /// then go there again.
    pub(super) fn keeps_in_sight(&self, me: &Entity, stands: Vec2) -> bool {
        let target = self.smoke_map().and(me.target);
        target.is_none_or(|target| {
            let mut then = me.clone();
            then.pos = stands;
            let them = &self.entities[self.index_of(target)];
            self.smoke_between(self.eyes(&then), self.eyes(them)) <= DEEP
        })
    }

    /// All clouds, also those that are still to come.
    pub(crate) fn clouds(&self) -> impl Iterator<Item = &Cloud> {
        self.smoke.0.iter().flat_map(|smoke| {
            let to_come = smoke.throws.iter().map(|t| &t.cloud);
            smoke.clouds.iter().chain(to_come)
        })
    }

    /// Whether any of these see something of some smoke. What nobody sees hides
    /// nothing from them either, because the first smoke on the way to anything
    /// is in sight.
    pub(crate) fn is_smoke_seen(&self, eyes: &[Eyes], disc: Disc) -> bool {
        let lay = self.lay();
        let [x, z, radius] = disc;
        // The middle and eight points at the rim. Of a cloud one sees the near
        // side, and what is behind that may be too deep in it.
        let rim = (radius - 50).max(0);
        let slant = rim * 7 / 10;
        let mut points = [-1, 0, 1]
            .into_iter()
            .flat_map(|i| [-1, 0, 1].map(|j| (i, j)));
        points.any(|(i, j)| {
            let far = if i == 0 || j == 0 { rim } else { slant };
            let at = Vec2::from_cm([x + i * far, z + j * far]);
            let [x, z] = self.cell_of(at);
            let top = self.terrain.height_cm(x as usize, z as usize) + TOP_CM;
            eyes.iter().any(|eyes| lay.sees(eyes, x, z, top))
        })
    }
}

/// The direction that the clouds stand along: across the way there from whoever
/// lays them, or across another one.
fn across(at: Vec2, way: Option<Vec2>, from: Vec2) -> Vec2 {
    way.unwrap_or_else(|| heading(at, from)).right()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attacker::{AttackerDef, THINK_TICKS};
    use crate::command::Action;
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::rng::Rng;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::vec;

    const ME: PlayerId = PlayerId(0);
    const THEM: PlayerId = PlayerId(1);
    /// Of the squads in the test data, in ticks.
    const FLIGHT: u32 = 36;
    const WAIT: u32 = 1_200;

    /// Where the clouds of a player are, now or soon.
    fn places(w: &World, player: PlayerId) -> Vec<[i32; 2]> {
        let all = w.clouds().filter(|c| c.owner == player);
        all.map(|c| c.at_cm).collect()
    }

    fn waits(w: &World, units: &[UnitId]) -> Vec<u32> {
        units.iter().map(|&u| w.waits_with_smoke(u)).collect()
    }

    fn at(w: &World, unit: UnitId) -> [i32; 2] {
        w.place_of(unit).unwrap().to_cm()
    }

    /// Smoke that stands for the whole test, without anybody who laid it.
    fn stand(w: &mut World, discs: &[Disc]) {
        let clouds = discs.iter().map(|&[x, z, wide_cm]| Cloud {
            at_cm: [x, z],
            wide_cm,
            from: 0,
            until: 1_000_000,
            owner: ME,
            by: Unhashed(UnitId(0)),
        });
        let mut smoke = Smoke::new(w.terrain.size());
        smoke.clouds = clouds.collect();
        smoke.map.0.set(discs.to_vec());
        w.smoke = Added(Some(smoke));
        w.tick = w.tick.max(100);
    }

    /// Shots of a unit in so many ticks, and how many of them hit.
    fn shots(w: &mut World, unit: UnitId, ticks: u32) -> (u32, u32) {
        let (mut all, mut hits) = (0, 0);
        for _ in 0..ticks {
            let members = w.units()[usize::from(unit.0)].members.clone();
            w.step();
            for event in w.events() {
                if let Event::Shot { by, hit, .. } = event
                    && members.contains(by)
                {
                    (all, hits) = (all + 1, hits + u32::from(*hit));
                }
            }
        }
        (all, hits)
    }

    #[test]
    fn the_nearest_that_is_ready_lays_it_and_the_others_keep_theirs() {
        let mut w = field();
        let squads = [4_000, 6_000, 8_500].map(|x| spawn(&mut w, 0, "squad", [x, 6_000]));
        assert!(smoke(&mut w, &squads, [6_500, 4_500], false));
        assert_eq!(waits(&w, &squads), [0, WAIT, 0]);
        assert!(smoke(&mut w, &squads, [6_500, 4_500], false));
        assert_eq!(waits(&w, &squads), [0, WAIT, WAIT]);
        assert!(smoke(&mut w, &squads, [6_500, 4_500], false));
        assert!(!smoke(&mut w, &squads, [6_500, 4_500], false), "no more");
        assert_eq!(places(&w, ME).len(), 6);
        run(&mut w, WAIT - 1);
        assert!(!smoke(&mut w, &squads, [6_500, 4_500], false));
        run(&mut w, 1);
        assert!(smoke(&mut w, &squads, [6_500, 4_500], false));
        assert_eq!(waits(&w, &squads), [0, WAIT, 0]);
    }

    #[test]
    fn nobody_goes_anywhere_if_the_place_is_too_far_away() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let before = at(&w, squad);
        let [x, z] = before;
        assert!(!smoke(&mut w, &[squad], [x, z - 3_050], false));
        run(&mut w, 100);
        assert_eq!((at(&w, squad), places(&w, ME)), (before, vec![]));
        assert!(smoke(&mut w, &[squad], [x, z - 2_950], false));
    }

    #[test]
    fn only_those_who_have_it_in_the_data_obey_and_only_their_owner() {
        let mut w = field();
        let gunners = spawn(&mut w, 0, "gunners", [6_000, 6_000]);
        let squad = spawn(&mut w, 1, "squad", [6_000, 7_000]);
        assert!(!smoke(&mut w, &[gunners], [6_000, 5_000], false));
        assert!(!smoke(&mut w, &[gunners, squad], [6_000, 5_000], false));
        assert_eq!(waits(&w, &[gunners, squad]), [0, 0]);
    }

    fn ask(w: &World, units: &[UnitId], at: [i32; 2], queue: bool) -> Option<SmokePlan> {
        w.preview_smoke(ME, units, Vec2::from_cm(at), None, queue)
    }

    /// Where the clouds of a plan are, sorted.
    fn planned(plan: &SmokePlan) -> Vec<[i32; 2]> {
        let mut all: Vec<_> = plan.clouds.iter().map(|c| c.at_cm).collect();
        all.sort_unstable();
        all
    }

    #[test]
    fn a_plan_says_who_lays_it_and_what_keeps_them_from_it() {
        let mut w = field();
        let squads = [4_000, 6_000].map(|x| spawn(&mut w, 0, "squad", [x, 6_000]));
        let gunners = spawn(&mut w, 0, "gunners", [6_500, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_500, 5_000]);
        let all = [squads[0], squads[1], gunners, theirs];
        assert_eq!(ask(&w, &[gunners, theirs], [6_500, 4_500], false), None);
        for unit in [squads[1], squads[0]] {
            let plan = ask(&w, &all, [6_500, 4_500], false).unwrap();
            assert_eq!((plan.unit, plan.laying), (unit, Laying::Ready));
            assert_eq!(plan.from, w.place_of(unit).unwrap());
            assert_eq!(plan.reach.to_cm(), 3_000);
            let before = places(&w, ME);
            assert!(smoke(&mut w, &all, [6_500, 4_500], false));
            let mut new = places(&w, ME).split_off(before.len());
            new.sort_unstable();
            assert_eq!(new, planned(&plan), "that is what comes of it");
        }
        run(&mut w, 10);
        // Nobody is ready. The second one was first.
        let plan = ask(&w, &all, [6_500, 4_500], false).unwrap();
        assert_eq!(
            (plan.unit, plan.laying),
            (squads[1], Laying::Waits(WAIT - 10))
        );
        let plan = ask(&w, &all, [6_500, 1_000], false).unwrap();
        assert_eq!((plan.unit, plan.laying), (squads[1], Laying::TooFar));
        assert_eq!(plan.clouds.len(), 2, "it is shown all the same");
    }

    #[test]
    fn a_plan_is_drawn_from_where_the_other_orders_end() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 11_000]);
        go(&mut w, 0, squad, [6_000, 6_000], false);
        let now = ask(&w, &[squad], [6_000, 4_000], false).unwrap();
        assert_eq!(now.laying, Laying::TooFar);
        let later = ask(&w, &[squad], [6_000, 4_000], true).unwrap();
        assert_eq!(later.laying, Laying::Ready);
        let off = later.from - Vec2::from_cm([6_000, 6_000]);
        assert!(off.length().to_cm() < 150, "{:?}", later.from);
        assert_eq!(later.reach.to_cm(), 3_000 - SEEKS_CM);
        assert!(smoke(&mut w, &[squad], [6_000, 4_000], true));
        let more = ask(&w, &[squad], [6_000, 4_000], true).unwrap();
        assert_eq!(more.laying, Laying::Waits(0), "one is enough");
        let mortars = spawn(&mut w, 0, "mortars", [9_000, 11_000]);
        go(&mut w, 0, mortars, [9_000, 9_000], false);
        run(&mut w, 40);
        let walks = ask(&w, &[mortars], [9_000, 3_000], false).unwrap();
        assert_eq!(walks.laying, Laying::Moves);
    }

    #[test]
    fn everybody_who_has_smoke_says_how_long_they_wait() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let gunners = spawn(&mut w, 0, "gunners", [6_500, 6_000]);
        let waits = |w: &World| {
            let units = [squad, gunners, UnitId(99)].into_iter();
            w.smoke_waits(units).collect::<Vec<_>>()
        };
        assert_eq!(waits(&w), [(squad, 0, WAIT)]);
        assert!(smoke(&mut w, &[squad], [6_000, 4_500], false));
        run(&mut w, 200);
        assert_eq!(waits(&w), [(squad, WAIT - 200, WAIT)]);
    }

    #[test]
    fn a_squad_on_its_way_lays_it_without_stopping() {
        let walk = |lays: bool| {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", [6_000, 10_000]);
            go(&mut w, 0, squad, [6_000, 3_000], false);
            run(&mut w, 60);
            assert!(!lays || smoke(&mut w, &[squad], [6_000, 6_000], false));
            run(&mut w, 60);
            (at(&w, squad), w.clouds().count())
        };
        assert_eq!(walk(true).0, walk(false).0);
        assert_eq!([walk(true).1, walk(false).1], [2, 0]);
    }

    #[test]
    fn the_clouds_stand_across_the_way_or_across_another_one() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let from = w.place_of(squad).unwrap();
        let [x, z] = from.to_cm();
        assert!(smoke(&mut w, &[squad], [x, z - 2_000], false));
        let mut all = places(&w, ME);
        all.sort_unstable();
        assert_eq!(all, [[x - 300, z - 2_000], [x + 300, z - 2_000]]);

        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let action = Action::Smoke {
            units: vec![squad],
            at_cm: [x, z - 2_000],
            towards_cm: Some([12_000, z - 2_000]),
            queue: false,
        };
        assert!(w.apply(ME, &action));
        let mut all = places(&w, ME);
        all.sort_unstable();
        assert_eq!(all, [[x, z - 2_300], [x, z - 1_700]]);
    }

    #[test]
    fn a_direction_from_outside_can_point_anywhere() {
        for towards in [[i32::MAX, i32::MIN], [i32::MIN, i32::MAX], [6_000, 9_000]] {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", [6_000, 11_000]);
            let action = Action::Smoke {
                units: vec![squad],
                at_cm: [6_000, 9_000],
                towards_cm: Some(towards),
                queue: false,
            };
            assert!(w.apply(ME, &action));
            let [a, b] = places(&w, ME)[..] else { panic!() };
            let apart = Vec2::from_cm(a) - Vec2::from_cm(b);
            assert!((apart.length().to_cm() - 600).abs() < 10);
        }
    }

    #[test]
    fn a_mortar_has_to_stand_until_the_last_shell_has_left() {
        let mut w = field();
        let mortars = spawn(&mut w, 0, "mortars", [6_000, 11_000]);
        go(&mut w, 0, mortars, [6_000, 9_000], false);
        run(&mut w, 40);
        assert!(
            !smoke(&mut w, &[mortars], [6_000, 3_000], false),
            "it walks"
        );
        until(&mut w, 400, |w| w.unit_is_idle(mortars));
        run(&mut w, 100);
        assert!(smoke(&mut w, &[mortars], [6_000, 3_000], false));
        assert_eq!(places(&w, ME).len(), 4);
        run(&mut w, 50);
        go(&mut w, 0, mortars, [6_000, 11_000], false);
        run(&mut w, 100);
        assert_eq!(places(&w, ME).len(), 2, "one every 2 seconds");
        assert!(
            waits(&w, &[mortars])[0] > 1_000,
            "and it has to wait all the same"
        );
    }

    #[test]
    fn the_dead_lay_no_smoke() {
        let mut w = field();
        let mortars = spawn(&mut w, 0, "mortars", [6_000, 11_000]);
        assert!(smoke(&mut w, &[mortars], [6_000, 3_000], false));
        run(&mut w, 50);
        w.kill(mortars);
        run(&mut w, 100);
        assert_eq!(places(&w, ME).len(), 2, "what is in the air comes down");
        assert!(!smoke(&mut w, &[mortars], [6_000, 3_000], false));
    }

    #[test]
    fn what_goes_along_with_a_unit_lays_none() {
        let mut w = field();
        let team = spawn(&mut w, 0, "team", [6_000, 11_000]);
        assert!(w.entities[2].is_companion());
        w.entities[2].pos = Vec2::from_cm([6_000, 9_000]);
        assert!(!smoke(&mut w, &[team], [6_000, 7_000], false));
        assert!(smoke(&mut w, &[team], [6_000, 8_200], false));
        run(&mut w, 2);
        for e in &mut w.entities[..2] {
            e.health = 0;
        }
        run(&mut w, 100);
        assert_eq!(places(&w, ME).len(), 1, "the second was not thrown");
    }

    #[test]
    fn after_other_orders_it_is_laid_from_where_those_end() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 11_000]);
        go(&mut w, 0, squad, [6_000, 6_000], false);
        assert!(
            !smoke(&mut w, &[squad], [6_000, 4_000], false),
            "not from here"
        );
        assert!(
            !smoke(&mut w, &[squad], [6_000, 2_500], true),
            "nor from there"
        );
        assert!(smoke(&mut w, &[squad], [6_000, 4_000], true));
        assert!(!smoke(&mut w, &[squad], [6_000, 4_000], true), "only once");
        let action = Action::Move {
            units: vec![squad],
            to_cm: [9_000, 6_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        w.apply(ME, &action);
        run(&mut w, 100);
        assert_eq!(places(&w, ME).len(), 0);
        until(&mut w, 300, |w| places(w, ME).len() == 2);
        assert!((at(&w, squad)[1] - 6_000).abs() < 300);
        until(&mut w, 300, |w| w.unit_is_idle(squad));
        assert!(at(&w, squad)[0] > 8_700, "then they go on");
    }

    #[test]
    fn those_with_other_orders_do_not_wait_long_until_they_can() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 7_000]);
        go(&mut w, 0, squad, [6_000, 6_000], false);
        assert!(smoke(&mut w, &[squad], [6_000, 4_500], true));
        // They use it earlier.
        assert!(smoke(&mut w, &[squad], [6_000, 5_500], false));
        until(&mut w, 200, |w| w.unit_is_idle(squad));
        assert_eq!(places(&w, ME).len(), 2);
    }

    #[test]
    fn those_inside_a_structure_lay_it_and_stay_there() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_600]);
        assert!(enter(&mut w, 0, squad, id));
        until(&mut w, 200, |w| w.is_all_inside(0, id));
        assert!(smoke(&mut w, &[squad], [6_000, 4_000], false));
        run(&mut w, 60);
        assert!(w.is_all_inside(0, id) && w.clouds().count() == 2);
    }

    #[test]
    fn nobody_sees_or_fires_through_it_from_either_side() {
        let mut w = field();
        w.raise_fog();
        let squad = spawn(&mut w, 0, "squad", [6_000, 8_000]);
        let gunners = spawn(&mut w, 1, "gunners", [6_000, 4_000]);
        run(&mut w, 5);
        assert!(w.sees_unit(ME, gunners) && w.sees_unit(THEM, squad));
        let wall = [3_000, 4_000, 5_000, 6_000, 7_000, 8_000, 9_000];
        stand(&mut w, &wall.map(|x| [x, 6_000, 700]));
        run(&mut w, 20);
        assert!(!w.sees_unit(ME, gunners) && !w.sees_unit(THEM, squad));
        assert_eq!(shots(&mut w, squad, 100).0, 0);
        assert_eq!(shots(&mut w, gunners, 100).0, 0);
        // Without fog they know where the others are, and cannot hit them either.
        w.lift_fog();
        assert_eq!(shots(&mut w, squad, 100).0, 0);
        assert_eq!(shots(&mut w, gunners, 100).0, 0);
        w.smoke = Added(None);
        assert!(shots(&mut w, gunners, 100).0 > 0);
    }

    #[test]
    fn three_metres_of_it_make_a_shot_much_less_likely_to_hit() {
        let share = |discs: &[Disc]| {
            let mut w = field();
            let gunners = spawn(&mut w, 0, "gunners", [6_000, 8_000]);
            let tank = spawn(&mut w, 1, "beasts", [6_000, 4_000]);
            for e in w.entities.iter_mut().filter(|e| e.unit == tank) {
                (e.health, e.weapon) = (1_000_000, None);
            }
            stand(&mut w, discs);
            let (all, hits) = shots(&mut w, gunners, 1_500);
            assert!(all > 500, "{all}");
            hits * 100 / all
        };
        let clear = share(&[]);
        // A row of small ones, so that it is as deep everywhere.
        let deep = |cells: i32| -> Vec<Disc> {
            let cells = (0..cells).flat_map(|z| (40..80).map(move |x| [x, z]));
            cells
                .map(|[x, z]| [x * 100 + 50, 6_050 + z * 100, 60])
                .collect()
        };
        let thin = share(&deep(3)[..]);
        assert!(
            (clear * 30 / 100..clear * 55 / 100).contains(&thin),
            "{thin} of {clear}"
        );
    }

    #[test]
    fn shells_and_fire_at_a_place_need_no_aim() {
        let land = |discs: &[Disc]| {
            let mut w = field();
            let mortars = spawn(&mut w, 0, "mortars", [6_000, 11_000]);
            let tank = spawn(&mut w, 0, "tank", [8_000, 11_000]);
            stand(&mut w, discs);
            assert!(fire_at(&mut w, mortars, [6_000, 5_000], false));
            assert!(fire_at(&mut w, tank, [8_000, 6_000], false));
            let mut blasts = Vec::new();
            for _ in 0..300 {
                w.step();
                let events = w.events().iter();
                blasts.extend(events.filter(|e| matches!(e, Event::Blast { .. })).cloned());
            }
            assert!(blasts.len() > 5);
            blasts
        };
        assert_eq!(land(&[[6_000, 8_000, 900], [8_000, 8_000, 900]]), land(&[]));
    }

    #[test]
    fn enemies_in_smoke_do_not_keep_a_gun_from_firing_at_others() {
        let mut w = field();
        w.raise_fog();
        let gunners = spawn(&mut w, 0, "gunners", [6_000, 8_000]);
        for x in [5_000, 6_000, 7_000] {
            spawn(&mut w, 1, "squad", [x, 5_600]);
        }
        let far = spawn(&mut w, 1, "truck", [11_000, 5_500]);
        stand(
            &mut w,
            &[
                [4_500, 6_000, 900],
                [6_000, 6_000, 900],
                [7_500, 6_000, 900],
            ],
        );
        run(&mut w, 60);
        let gun = w.entities.iter().find(|e| e.unit == gunners).unwrap();
        let target = gun.target.map(|t| w.entities[w.index_of(t)].unit);
        assert_eq!(target, Some(far));
    }

    #[test]
    fn it_is_in_the_state_while_it_makes_a_difference() {
        let battle = |lays: bool| {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
            assert!(!lays || smoke(&mut w, &[squad], [6_000, 4_500], false));
            w
        };
        let (mut one, mut other, mut none) = (battle(true), battle(true), battle(false));
        for ticks in [0, 10, FLIGHT, 400, 700] {
            for w in [&mut one, &mut other, &mut none] {
                run(w, ticks);
            }
            assert_eq!(state_hash(&one), state_hash(&other));
            assert_ne!(state_hash(&one), state_hash(&none), "{ticks}");
        }
        for w in [&mut one, &mut none] {
            run(w, WAIT);
        }
        assert_eq!(state_hash(&one), state_hash(&none), "nothing is left of it");
    }

    /// Somebody without weapons whom nothing kills.
    fn target(w: &mut World, at: [i32; 2]) -> UnitId {
        let unit = spawn(w, 1, "squad", at);
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            (e.health, e.weapon) = (1_000_000, None);
        }
        unit
    }

    /// Flat ground with many craters, which are good cover, and dice for more.
    fn cratered(seed: u64) -> (World, Rng) {
        let mut dice = Rng::new(seed);
        let mut ground = Terrain::flat(128);
        for _ in 0..90 {
            let at = [0, 1].map(|_| dice.below(12_800) as i32);
            ground.explode(Vec2::from_cm(at), 240, 80);
        }
        let data = GameData::from_json(DATA).unwrap();
        (World::new(data, ground, seed), dice)
    }

    /// Smoke lies in front of an enemy, with craters in it that are good cover
    /// and from which nobody sees them. Returns how often a unit stopped to fight
    /// on its way there and how many shots it fired. A player gives it one order,
    /// or the computer all the time.
    fn attack_through_smoke(kind: &str, seed: u64, computer: bool) -> (u32, u32) {
        let (mut w, mut dice) = cratered(seed);
        w.raise_fog();
        let unit = spawn(&mut w, 0, kind, [6_400, 8_500]);
        target(&mut w, [6_400, 4_000]);
        go(&mut w, 0, unit, [6_400, 1_500], true);
        let attacker = AttackerDef {
            player: ME,
            goal_cm: [6_400, 4_000],
            together: false,
        };
        run(&mut w, 30);
        let mut place = || [5_600, 4_800].map(|from| from + dice.below(1_600) as i32);
        let discs = [(); 6].map(|()| place()).map(|[x, z]| [x, z, 500]);
        stand(&mut w, &discs);
        let (mut halts, mut fired, mut halted) = (0, 0, false);
        for _ in 0..1_200 {
            if computer && w.tick.is_multiple_of(THINK_TICKS) {
                for action in attacker.orders(&w) {
                    w.apply(ME, &action);
                }
            }
            fired += shots(&mut w, unit, 1).0;
            let now = w.units[usize::from(unit.0)].halted;
            halts += u32::from(now && !halted);
            halted = now;
        }
        (halts, fired)
    }

    #[test]
    fn whoever_has_found_an_enemy_in_smoke_does_not_step_back_out_of_sight() {
        for kind in ["squad", "gunners", "tank", "beasts"] {
            for seed in 0..4 {
                let (halts, fired) = attack_through_smoke(kind, seed, seed % 2 == 1);
                assert!(
                    halts <= 4 && fired > 5,
                    "{kind} {seed}: {halts} halts, {fired} shots"
                );
            }
        }
    }

    fn guard(w: &mut World, unit: UnitId, target: UnitId) {
        let action = Action::Guard {
            units: vec![unit],
            target,
            queue: false,
        };
        assert!(w.apply(ME, &action));
        run(w, 200);
    }

    #[test]
    fn guards_keep_their_posts_when_smoke_comes_and_goes_before_the_enemy() {
        for kind in ["squad", "gunners", "tank"] {
            for seed in 0..4 {
                let (mut w, _) = cratered(seed);
                w.raise_fog();
                let ward = spawn(&mut w, 0, "truck", [6_400, 8_500]);
                let unit = spawn(&mut w, 0, kind, [6_000, 9_500]);
                spawn(&mut w, 1, "squad", [6_400, 5_000]);
                for e in &mut w.entities {
                    e.health = 1_000_000;
                }
                guard(&mut w, unit, ward);
                let (mut last, mut walked) = (at(&w, unit), 0);
                let (mut hidden, mut clear) = (0, 0);
                for i in 0..16 {
                    let there = i % 2 == 0;
                    let row = [5_200, 6_000, 6_800, 7_600].map(|x| [x, 6_700, 450]);
                    stand(&mut w, if there { &row } else { &[] });
                    // What is in the air does not count.
                    run(&mut w, 5);
                    let fired = if there { &mut hidden } else { &mut clear };
                    for _ in 0..11 {
                        *fired += shots(&mut w, unit, 5).0;
                        let now = at(&w, unit);
                        walked += (now[0] - last[0]).abs().max((now[1] - last[1]).abs());
                        last = now;
                    }
                }
                assert!(walked < 300, "{kind} {seed}: {walked}");
                assert!(clear > 5 && hidden * 10 < clear, "{kind}: {hidden} {clear}");
            }
        }
    }

    #[test]
    fn those_on_patrol_or_on_guard_lay_it_and_go_on() {
        let mut w = field();
        let ward = spawn(&mut w, 0, "truck", [3_000, 8_000]);
        let units = [3_000, 9_000].map(|x| spawn(&mut w, 0, "squad", [x, 9_000]));
        guard(&mut w, units[0], ward);
        let patrol = Action::Patrol {
            units: vec![units[1]],
            to_cm: [9_000, 4_000],
            queue: false,
            together: false,
        };
        assert!(w.apply(ME, &patrol));
        run(&mut w, 40);
        for (unit, place) in units.into_iter().zip([[3_000, 7_000], [9_000, 6_000]]) {
            assert!(smoke(&mut w, &[unit], place, false));
        }
        run(&mut w, 60);
        assert_eq!(places(&w, ME).len(), 4);
        assert_eq!(w.ward_of(units[0]), Some(ward));
        assert!(
            w.units[usize::from(units[1].0)].orders[0]
                .patrol()
                .is_some()
        );
        until(&mut w, 600, |w| at(w, units[1])[1] < 4_300);
        until(&mut w, 600, |w| at(w, units[1])[1] > 8_700);
    }

    #[test]
    fn guards_turn_to_an_enemy_they_see_if_smoke_hides_a_worse_one() {
        let mut w = field();
        let ward = spawn(&mut w, 0, "truck", [6_400, 8_000]);
        let unit = spawn(&mut w, 0, "squad", [6_400, 9_000]);
        guard(&mut w, unit, ward);
        let near = target(&mut w, [6_400, 6_500]);
        let far = target(&mut w, [9_500, 6_000]);
        let aimed_at = |w: &World| {
            let who = w.entities.iter().find(|e| e.unit == unit).unwrap().target;
            who.map(|t| w.entities[w.index_of(t)].unit)
        };
        run(&mut w, 40);
        assert_eq!(aimed_at(&w), Some(near));
        stand(&mut w, &[[6_400, 7_100, 350]]);
        run(&mut w, 40);
        assert_eq!(aimed_at(&w), Some(far));
        stand(&mut w, &[]);
        run(&mut w, 60);
        assert_eq!(aimed_at(&w), Some(near), "it is the worse one again");
    }
}
