//! What engineers do once they have finished what they were sent to do: more
//! of the same, if there is any nearby.

use super::clearing::Obstacle;
use super::{Order, Unit, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::trench::TrenchId;
use alloc::vec::Vec;

/// How often a unit that is free looks for something to do.
const LOOK_TICKS: u32 = 20;
/// A unit is being shot at if the last shot was less than this long ago.
const SHOT_AT_TICKS: u32 = 60;
/// The sections of a trench are a metre long. Remembering one of this many is
/// exact enough.
const EACH_SECTION: usize = 4;

/// The last work that a player sent a unit to. It is forgotten as soon as the
/// unit is told to do anything else.
#[derive(Clone, Hash, Debug)]
pub(super) struct Errand {
    /// To mend, and not to build or dig.
    mends: bool,
    /// Where that is. A trench has several places.
    around: Vec<Vec2>,
    /// How far from there it looks for more.
    reach: Fx,
    /// What it does now is something that it found by itself.
    found: bool,
    /// Trenches that are not finished, but of which it could do no more.
    given_up: Vec<TrenchId>,
}

impl Errand {
    fn is_near(&self, at: Vec2) -> bool {
        let far = |way: Fx| way > self.reach || -way > self.reach;
        self.around.iter().any(|&place| {
            let way = place - at;
            !far(way.x) && !far(way.z) && way.length() <= self.reach
        })
    }
}

impl World {
    /// Notes where the order that a unit is about to begin sends it.
    pub(super) fn begin_errand(&mut self, unit: usize) {
        let reach = self.data.unit(self.units[unit].kind).goes_on.0;
        // What others have finished in the meantime sends it nowhere.
        let (mends, around) = match self.units[unit].orders.front() {
            Some(&Order::Dig { trench }) => {
                let Some(plan) = self.plan_known_to(self.units[unit].owner, trench) else {
                    return;
                };
                let sections = plan.sections.iter().step_by(EACH_SECTION);
                (plan.finished, sections.map(|s| s.at).collect())
            }
            Some(&Order::Build {
                structure, mends, ..
            }) => {
                let Some(s) = self.structure_or_ruin(structure) else {
                    return;
                };
                (mends, Vec::from([s.site.at]))
            }
            _ => (false, Vec::new()),
        };
        let errand = Errand {
            mends,
            around,
            reach,
            found: false,
            given_up: Vec::new(),
        };
        let works = reach > Fx::ZERO && !errand.around.is_empty();
        self.units[unit].errand = Added(works.then_some(errand));
    }

    /// After a unit has done what it could about its first order, which is
    /// `over` now.
    pub(super) fn end_errand(&mut self, unit: usize, over: &Order) {
        if !self.units[unit].orders.is_empty() {
            self.begin_errand(unit);
            return;
        }
        let left = match *over {
            Order::Dig { trench } if self.plan(trench).is_some() => {
                (self.crew(over).count() == 0).then_some(trench)
            }
            _ => None,
        };
        if let Some(errand) = &mut self.units[unit].errand.0 {
            errand.found = false;
            errand.given_up.extend(left);
        }
    }

    /// Whether a unit does something that it found by itself.
    pub fn has_gone_on(&self, unit: crate::command::UnitId) -> bool {
        let unit = self.units.get(usize::from(unit.0));
        unit.and_then(|u| u.errand.0.as_ref())
            .is_some_and(|errand| errand.found)
    }

    /// Those who are free go to more work of the same kind. They keep away from
    /// fire, unlike those whom a player sent. If somebody is in the way for good
    /// where a player sent them, they do something else until they can go on.
    pub(super) fn go_on(&mut self) {
        for i in 0..self.units.len() {
            let unit = &self.units[i];
            let Some(errand) = &unit.errand.0 else {
                continue;
            };
            if unit.members.is_empty() || !(self.tick + i as u32).is_multiple_of(LOOK_TICKS) {
                continue;
            }
            let shot_at = unit.fired_on > 0 && unit.fired_on + SHOT_AT_TICKS > self.tick;
            if errand.found {
                if shot_at && self.is_under_fire(unit, self.work_place(unit))
                    || self.is_held_up(i)
                    || self.is_cut_off(i)
                {
                    self.leave_work(i);
                }
            } else if (unit.orders.is_empty() || self.is_held_up(i)) && !shot_at {
                let Some(order) = self.more_work(i) else {
                    continue;
                };
                let unit = &mut self.units[i];
                unit.orders.push_front(order);
                unit.forget_dig();
                if let Some(errand) = &mut unit.errand.0 {
                    errand.found = true;
                }
                self.begin_orders(&[i]);
            }
        }
    }

    /// They may come back to it, so it is not given up.
    pub(super) fn leave_work(&mut self, i: usize) {
        let unit = &mut self.units[i];
        unit.orders.pop_front();
        unit.forget_dig();
        (unit.arrived, unit.cover_from) = (true, 0);
        if let Some(errand) = &mut unit.errand.0 {
            errand.found = false;
        }
        if !unit.orders.is_empty() {
            self.begin_errand(i);
        }
        self.begin_orders(&[i]);
    }

    /// Where a unit works, or is going to.
    fn work_place(&self, unit: &Unit) -> Vec2 {
        match unit.orders.front() {
            Some(&Order::Build { structure, .. }) => {
                let structure = self.structure_or_ruin(structure);
                structure.map_or(unit.post, |s| s.site.at)
            }
            _ => unit.post,
        }
    }

    /// A place is under fire while an enemy has it in range who lately fought
    /// with anybody on the side of this unit.
    fn is_under_fire(&self, unit: &Unit, at: Vec2) -> bool {
        let mut enemies = self.known_enemies(unit.owner);
        enemies.any(|(enemy, range)| (enemy - at).length() <= range)
    }

    /// What a unit has to wait for before it can go on with its work.
    pub fn waits_for(&self, unit: crate::command::UnitId) -> Option<Obstacle> {
        let i = usize::from(unit.0);
        match *self.units.get(i)?.orders.front()? {
            Order::Build { structure, .. } => self.obstacle_to_building(structure),
            Order::Dig { trench } if self.units[i].waiting => {
                let (plan, from) = (self.plan(trench)?, self.position(i, false));
                let free = self.next_stretch(i, plan, from, |_| true);
                let blocked = || self.blocked_stretch(plan, from, |_| true);
                free.map_or_else(|| Some(blocked()?.1), |_| None)
            }
            _ => None,
        }
    }

    /// Whether whoever is in the way of a unit is not going to leave.
    fn is_held_up(&self, i: usize) -> bool {
        self.waits_for(self.units[i].id).is_some_and(|o| o.stays())
    }

    /// Whether the way to what a unit does was closed since it set off.
    fn is_cut_off(&mut self, i: usize) -> bool {
        if !self.units[i].diverted {
            return false;
        }
        let region = self.region_of(i);
        let order = self.units[i].orders.front();
        order.is_some_and(|order| region.and_then(|r| self.way_to(i, order, r)).is_none())
    }

    /// The part of the map that a unit can move about in.
    fn region_of(&mut self, i: usize) -> Option<u32> {
        self.refresh_grid(i);
        let grid = self.grid(&self.units[i]);
        grid.region_near(self.position(i, false))
    }

    /// Where a unit would begin with some work. Nothing if it cannot get there,
    /// or if others have taken up all the room.
    fn way_to(&self, i: usize, order: &Order, region: u32) -> Option<Vec2> {
        let unit = &self.units[i];
        let grid = self.grid(unit);
        let reachable = |at: Vec2| grid.region(grid.cell_at(at)) == region;
        match *order {
            Order::Dig { trench } => {
                let (plan, from) = (self.plan(trench)?, self.position(i, false));
                let later = || {
                    let (at, obstacle) = self.blocked_stretch(plan, from, reachable)?;
                    (!obstacle.stays()).then_some(at)
                };
                self.next_stretch(i, plan, from, reachable).or_else(later)
            }
            Order::Build { structure, .. } => {
                let s = self.structure(structure)?;
                if !s.finished && self.obstacle_at(s).is_some_and(|o| o.stays()) {
                    return None;
                }
                let others = self.crew(order).filter(|u| u.id != unit.id);
                let busy: usize = others.map(|u| u.members.len()).sum();
                let room = self.places_around(s, unit.kind);
                let room = room.filter(|&at| reachable(at)).count();
                (room > busy).then_some(s.site.at)
            }
            _ => None,
        }
    }

    /// What a unit that is free can go on to: first what the fewest others are
    /// busy with, and of that the nearest.
    fn more_work(&mut self, i: usize) -> Option<Order> {
        let orders = self.work_nearby(i);
        if orders.is_empty() {
            return None;
        }
        let region = self.region_of(i)?;
        let from = self.position(i, false);
        let choice = orders.into_iter().filter_map(|order| {
            let at = self.way_to(i, &order, region)?;
            let rank = (self.crew(&order).count(), (at - from).length());
            (!self.is_under_fire(&self.units[i], at)).then_some((rank, order))
        });
        let best = choice.min_by_key(|&(rank, _)| rank);
        best.map(|(_, order)| order)
    }

    /// The unfinished or the damaged things that are close to where a unit was
    /// sent, but not those of the enemy. Damage to a trench only counts where
    /// their side can see it.
    fn work_nearby(&self, i: usize) -> Vec<Order> {
        let unit = &self.units[i];
        let kind = self.data.unit(unit.kind);
        let Some(errand) = &unit.errand.0 else {
            return Vec::new();
        };
        let mends = errand.mends;
        let structures = self.structures.iter().filter(|s| {
            let holder = s.garrison.map(|g| self.units[usize::from(g.0)].owner);
            self.puts_up(i, s.kind)
                && holder.unwrap_or(s.owner) == unit.owner
                && s.finished == mends
                && s.health < self.data.structure(s.kind).health
                && errand.is_near(s.site.at)
        });
        let structures = structures.map(|s| {
            let (structure, over) = (s.id, Added(None));
            Order::Build {
                structure,
                mends,
                over,
            }
        });
        let digs = kind.digs_per_tick > Fx::ZERO;
        let eyes = (digs && mends && self.has_fog()).then(|| self.lookouts(unit.owner));
        let is_seen = |at| eyes.as_ref().is_none_or(|eyes| self.is_looked_at(eyes, at));
        let trenches = self.trenches.iter().filter(|plan| {
            let mut sections = plan.sections.iter();
            digs && plan.finished == mends
                && plan.owner.is_none_or(|owner| owner == unit.owner)
                && !errand.given_up.contains(&plan.id)
                && sections
                    .any(|s| errand.is_near(s.at) && s.is_open(&self.terrain) && is_seen(s.at))
        });
        let trenches = trenches.map(|plan| Order::Dig { trench: plan.id });
        structures.chain(trenches).collect()
    }

    /// Everyone who is busy with the same work as this order.
    fn crew(&self, order: &Order) -> impl Iterator<Item = &Unit> {
        self.units
            .iter()
            .filter(move |u| match (u.orders.front(), order) {
                (Some(Order::Dig { trench: a }), Order::Dig { trench: b }) => a == b,
                (Some(Order::Build { structure: a, .. }), Order::Build { structure: b, .. }) => {
                    a == b
                }
                _ => false,
            })
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::structure::StructureId;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::trench::TrenchId;
    use crate::world::{Order, World};
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    fn tell(w: &mut World, action: Action) {
        assert!(w.apply(PlayerId(0), &action), "{action:?}");
    }

    fn build(w: &mut World, units: &[UnitId], at_cm: [i32; 2], queue: bool) -> StructureId {
        tell(
            w,
            Action::Build {
                units: units.to_vec(),
                kind: String::from("hut"),
                at_cm,
                towards_cm: [at_cm[0], 0],
                queue,
            },
        );
        w.structures().last().unwrap().id
    }

    fn dig(w: &mut World, units: &[UnitId], line_cm: &[[i32; 2]], queue: bool) -> TrenchId {
        tell(
            w,
            Action::Dig {
                units: units.to_vec(),
                line_cm: line_cm.to_vec(),
                queue,
            },
        );
        w.trenches().last().unwrap().id
    }

    fn resume(w: &mut World, unit: UnitId, structure: StructureId) {
        tell(
            w,
            Action::ResumeBuilding {
                units: vec![unit],
                structure,
                queue: false,
            },
        );
    }

    fn stop(w: &mut World, unit: UnitId) {
        tell(w, Action::Stop { units: vec![unit] });
    }

    /// A squad in the corner that plans things and is called off at once.
    fn planner(w: &mut World) -> UnitId {
        spawn(w, 0, "sappers", [1_000, 12_000])
    }

    fn left_hut(w: &mut World, planner: UnitId, at_cm: [i32; 2]) -> StructureId {
        let id = build(w, &[planner], at_cm, false);
        stop(w, planner);
        id
    }

    fn left_trench(w: &mut World, planner: UnitId, line_cm: &[[i32; 2]]) -> TrenchId {
        let id = dig(w, &[planner], line_cm, false);
        stop(w, planner);
        id
    }

    fn finished(w: &World, id: StructureId) -> bool {
        w.structures().iter().any(|s| s.id == id && s.finished)
    }

    fn whole(w: &World, id: StructureId) -> bool {
        finished(w, id) && !w.needs_work(id)
    }

    /// What a unit is building.
    fn site_of(w: &World, unit: UnitId) -> Option<StructureId> {
        match w.units()[usize::from(unit.0)].orders.front() {
            Some(&Order::Build { structure, .. }) => Some(structure),
            _ => None,
        }
    }

    fn digs(w: &World, unit: UnitId) -> Option<TrenchId> {
        match w.units()[usize::from(unit.0)].orders.front() {
            Some(&Order::Dig { trench }) => Some(trench),
            _ => None,
        }
    }

    /// Runs until these have had nothing to do for some time.
    fn settle(w: &mut World, units: &[UnitId], ticks: u32) {
        let mut calm = 0;
        for _ in 0..ticks {
            w.step();
            let idle = units.iter().all(|&u| w.unit_is_idle(u));
            calm = if idle { calm + 1 } else { 0 };
            if calm > 100 {
                return;
            }
        }
        panic!("still at work after {ticks} ticks");
    }

    #[test]
    fn one_order_leads_to_everything_unfinished_nearby() {
        let mut w = field();
        let other = planner(&mut w);
        let second = left_hut(&mut w, other, [7_500, 6_000]);
        let third = left_hut(&mut w, other, [9_000, 6_000]);
        left_trench(&mut w, other, &[[5_000, 8_050], [7_000, 8_050]]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        let first = build(&mut w, &[sappers], [6_000, 6_000], false);
        settle(&mut w, &[sappers], 4_000);
        for id in [first, second, third] {
            assert!(finished(&w, id), "{id:?}");
        }
        assert!(w.trenches().is_empty());
        assert!(w.unit_is_idle(other), "it was told to stop");
    }

    #[test]
    fn the_nearest_comes_first() {
        let mut w = field();
        let other = planner(&mut w);
        let far = left_hut(&mut w, other, [9_000, 6_000]);
        let near = left_hut(&mut w, other, [7_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [5_000, 7_000]);
        let first = build(&mut w, &[sappers], [5_000, 6_000], false);
        until(&mut w, 600, |w| finished(w, first));
        until(&mut w, 60, |w| site_of(w, sappers) == Some(near));
        until(&mut w, 600, |w| finished(w, near));
        until(&mut w, 60, |w| site_of(w, sappers) == Some(far));
    }

    #[test]
    fn nearby_is_measured_from_where_the_player_sent_them() {
        let mut w = field();
        let other = planner(&mut w);
        let near = left_hut(&mut w, other, [5_500, 3_000]);
        let far = left_hut(&mut w, other, [8_500, 3_000]);
        let sappers = spawn(&mut w, 0, "sappers", [2_500, 4_000]);
        build(&mut w, &[sappers], [2_500, 3_000], false);
        settle(&mut w, &[sappers], 2_000);
        assert!(finished(&w, near));
        assert!(
            !finished(&w, far),
            "60 m from the first, 30 m from the last"
        );
    }

    #[test]
    fn nearby_a_trench_means_along_all_of_it() {
        let mut w = field();
        let other = planner(&mut w);
        let hut = left_hut(&mut w, other, [9_500, 3_000]);
        let sappers = spawn(&mut w, 0, "sappers", [2_000, 4_000]);
        // The hut is 35 m from its end and 55 m from its middle.
        dig(&mut w, &[sappers], &[[2_000, 3_050], [6_000, 3_050]], false);
        settle(&mut w, &[sappers], 4_000);
        assert!(finished(&w, hut));
    }

    #[test]
    fn builders_do_not_mend_and_menders_do_not_build() {
        let mut w = field();
        let other = planner(&mut w);
        let damaged = [[4_000, 3_000], [6_000, 3_000], [8_000, 3_000]].map(|at| hut(&mut w, at));
        let begun = left_hut(&mut w, other, [6_000, 9_000]);
        let trench = left_trench(&mut w, other, &[[5_000, 6_050], [6_000, 6_050]]);
        w.strike_structures(&damaged.map(|id| (id, 100)));

        let builders = spawn(&mut w, 0, "sappers", [8_000, 8_000]);
        let own = build(&mut w, &[builders], [8_000, 7_000], false);
        settle(&mut w, &[builders], 3_000);
        assert!(finished(&w, own) && finished(&w, begun) && w.plan(trench).is_none());
        assert!(damaged.iter().all(|&id| w.needs_work(id)));

        let begun = left_hut(&mut w, other, [5_000, 9_000]);
        let menders = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        resume(&mut w, menders, damaged[0]);
        settle(&mut w, &[builders, menders], 3_000);
        assert!(damaged.iter().all(|&id| whole(&w, id)));
        assert!(finished(&w, begun), "by the builders, who were still free");
    }

    /// A finished trench of 10 m that nobody has worked on yet.
    fn old_trench(w: &mut World, z_cm: i32) -> TrenchId {
        let line = [[5_000, z_cm], [6_000, z_cm]];
        w.terrain.dig_trench(&line);
        w.note_trench(&line);
        w.trenches.last().unwrap().id
    }

    #[test]
    fn a_damaged_trench_is_for_menders_and_not_for_those_who_dig_or_build() {
        let mut w = field();
        let [first, second, third] = [3_050, 5_050, 7_050].map(|z| old_trench(&mut w, z));
        let hut = hut(&mut w, [4_000, 6_000]);
        for z in [3_050, 5_050] {
            w.terrain.explode(Vec2::from_cm([5_500, z]), 180, 55);
        }
        // Loose earth is no reason to go anywhere.
        let height = w.terrain.height_cm(55, 70) + 15;
        w.terrain.move_earth(55, 70, height, Surface::Trench);
        w.strike_structures(&[(hut, 100)]);
        let damaged = |w: &World| [first, second, third].map(|id| w.plan(id).is_some());

        let diggers = spawn(&mut w, 0, "sappers", [8_000, 8_000]);
        dig(&mut w, &[diggers], &[[7_000, 6_050], [7_500, 6_050]], false);
        settle(&mut w, &[diggers], 2_000);
        assert_eq!(damaged(&w), [true, true, false]);
        assert!(w.needs_work(hut));

        let menders = spawn(&mut w, 0, "sappers", [5_500, 2_000]);
        let resume = Action::ResumeDigging {
            units: vec![menders],
            trench: first,
            queue: false,
        };
        tell(&mut w, resume);
        until(&mut w, 600, |w| damaged(w) == [false, true, false]);
        settle(&mut w, &[menders], 2_000);
        assert_eq!(damaged(&w), [false; 3]);
        assert!(!w.needs_work(hut), "a bunker is mended by the same people");
        assert_eq!(w.terrain.height_cm(55, 70), height);
    }

    #[test]
    fn menders_go_on_only_to_damage_that_their_side_can_see() {
        let mut w = field();
        let [near, hidden] = [5_050, 3_050].map(|z| old_trench(&mut w, z));
        for x in 25..85 {
            w.terrain.build_wall(x, 41, 500);
        }
        for z in [5_050, 3_050] {
            w.terrain.explode(Vec2::from_cm([5_500, z]), 180, 55);
        }
        w.raise_fog();
        let menders = spawn(&mut w, 0, "sappers", [5_500, 6_000]);
        let resume = Action::ResumeDigging {
            units: vec![menders],
            trench: near,
            queue: false,
        };
        tell(&mut w, resume);
        settle(&mut w, &[menders], 2_000);
        assert!(w.plan(near).is_none(), "that one is mended");
        assert!(w.plan(hidden).is_some(), "nobody knows of that one");
        spawn(&mut w, 0, "squad", [5_500, 1_500]);
        until(&mut w, 2_000, |w| w.plan(hidden).is_none());
    }

    #[test]
    fn menders_are_there_when_something_is_hit_again() {
        let mut w = field();
        let [first, second] = [[4_000, 3_000], [6_000, 3_000]].map(|at| hut(&mut w, at));
        w.strike_structures(&[(first, 100)]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        resume(&mut w, sappers, first);
        settle(&mut w, &[sappers], 1_000);
        w.strike_structures(&[(second, 100)]);
        until(&mut w, 600, |w| whole(w, second));
    }

    #[test]
    fn a_hut_that_was_hit_while_it_was_built_makes_nobody_a_mender() {
        let mut w = field();
        let other = planner(&mut w);
        let done = hut(&mut w, [6_000, 3_000]);
        let begun = left_hut(&mut w, other, [4_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        // The second one is finished by somebody else before they get there.
        let first = build(&mut w, &[sappers], [2_000, 3_000], false);
        let second = build(&mut w, &[sappers], [4_000, 3_000], true);
        let site = w.structures.iter_mut().find(|s| s.id == second).unwrap();
        (site.health, site.finished) = (Fx::from_int(400), true);
        w.strike_structures(&[(done, 100)]);
        settle(&mut w, &[sappers], 2_000);
        assert!(finished(&w, first) && finished(&w, begun));
        assert!(w.needs_work(done));
    }

    #[test]
    fn those_told_to_stop_or_to_go_somewhere_stay_there() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let [stopped, sent, queued] = [2_000, 4_000, 8_000].map(|x| {
            let unit = spawn(&mut w, 0, "sappers", [x, 4_000]);
            build(&mut w, &[unit], [x, 3_000], false);
            unit
        });
        let away = |unit, queue| Action::Move {
            units: vec![unit],
            to_cm: [7_000, 7_000],
            queue,
            attack: false,
            towards_cm: None,
            together: false,
        };
        tell(&mut w, away(queued, true));
        until(&mut w, 600, |w| {
            w.structures().iter().filter(|s| s.finished).count() == 3
        });
        // Before they have gone anywhere, or on the way.
        stop(&mut w, stopped);
        tell(&mut w, away(sent, false));
        run(&mut w, 600);
        assert!(!finished(&w, begun));
        assert!([stopped, sent, queued].iter().all(|&u| w.unit_is_idle(u)));
    }

    #[test]
    fn an_order_takes_them_away_from_what_they_chose() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        build(&mut w, &[sappers], [4_000, 3_000], false);
        until(&mut w, 600, |w| site_of(w, sappers) == Some(begun));
        go(&mut w, 0, sappers, [2_000, 9_000], false);
        run(&mut w, 600);
        assert!(w.unit_is_idle(sappers) && !finished(&w, begun));
        let first = &w.entities()[w.index_of(w.units()[1].members[0])];
        assert!((first.pos - Vec2::from_cm([2_000, 9_000])).length() < Fx::from_int(4));
    }

    #[test]
    fn a_queued_order_comes_after_what_they_are_doing() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let later = left_hut(&mut w, other, [6_000, 5_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 8_000]);
        build(&mut w, &[sappers], [4_000, 7_000], false);
        until(&mut w, 600, |w| site_of(w, sappers) == Some(begun));
        let to_cm = [2_000, 9_000];
        tell(
            &mut w,
            Action::Move {
                units: vec![sappers],
                to_cm,
                queue: true,
                attack: false,
                towards_cm: None,
                together: false,
            },
        );
        settle(&mut w, &[sappers], 2_000);
        assert!(finished(&w, begun) && !finished(&w, later));
        let first = &w.entities()[w.index_of(w.units()[1].members[0])];
        assert!((first.pos - Vec2::from_cm(to_cm)).length() < Fx::from_int(4));
    }

    #[test]
    fn free_squads_spread_over_the_work_and_then_help_each_other() {
        let mut w = field();
        let other = planner(&mut w);
        let squads = [3_000, 5_000, 7_000].map(|x| {
            let unit = spawn(&mut w, 0, "sappers", [x, 4_000]);
            build(&mut w, &[unit], [x, 3_000], false);
            unit
        });
        // All of them are nearest to the middle one.
        let sites = [5_000, 3_500, 6_500].map(|x| left_hut(&mut w, other, [x, 5_500]));
        let trench = left_trench(&mut w, other, &[[4_000, 6_850], [6_000, 6_850]]);
        until(&mut w, 800, |w| {
            squads
                .iter()
                .all(|&unit| site_of(w, unit).is_some_and(|id| sites.contains(&id)))
        });
        let mut taken: Vec<_> = squads.iter().filter_map(|&u| site_of(&w, u)).collect();
        taken.sort();
        taken.dedup();
        assert_eq!(taken.len(), 3, "one each");

        // Then there is only the trench.
        until(&mut w, 1_000, |w| {
            squads.iter().all(|&u| digs(w, u) == Some(trench))
        });
        settle(&mut w, &squads, 2_000);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn nobody_leaves_what_they_chose_before_it_is_finished() {
        let mut w = field();
        let other = planner(&mut w);
        let squads: Vec<UnitId> = (0..4)
            .map(|i| {
                let x = 2_000 + 2_500 * i;
                let unit = spawn(&mut w, 0, "sappers", [x, 4_000]);
                build(&mut w, &[unit], [x, 3_000], false);
                unit
            })
            .collect();
        for x in [2_500, 4_500, 6_500] {
            left_hut(&mut w, other, [x, 5_500]);
        }
        left_trench(&mut w, other, &[[2_000, 6_850], [8_000, 6_850]]);
        let mut last = vec![None; squads.len()];
        let mut left = 0;
        for _ in 0..4_000 {
            w.step();
            for (now, &unit) in last.iter_mut().zip(&squads) {
                let site = site_of(&w, unit);
                if let Some(before) = now.filter(|_| *now != site) {
                    left += u32::from(!finished(&w, before));
                }
                *now = site;
            }
        }
        assert_eq!(left, 0);
        assert!(w.trenches().is_empty() && w.structures().iter().all(|s| s.finished));
    }

    #[test]
    fn those_who_can_only_dig_go_on_to_trenches() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 5_000]);
        left_trench(&mut w, other, &[[5_000, 7_050], [6_000, 7_050]]);
        let moles = spawn(&mut w, 0, "moles", [5_000, 3_500]);
        dig(&mut w, &[moles], &[[5_000, 3_050], [6_000, 3_050]], false);
        settle(&mut w, &[moles], 3_000);
        assert!(w.trenches().is_empty() && !finished(&w, begun));
    }

    #[test]
    fn the_work_of_others_is_left_to_them() {
        let mut w = field();
        let theirs = spawn(&mut w, 1, "sappers", [6_000, 12_000]);
        let plan = Action::Build {
            units: vec![theirs],
            kind: String::from("hut"),
            at_cm: [6_000, 6_000],
            towards_cm: [6_000, 0],
            queue: false,
        };
        w.declare_truce();
        assert!(w.apply(PlayerId(1), &plan));
        assert!(w.apply(
            PlayerId(1),
            &Action::Stop {
                units: vec![theirs]
            }
        ));
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        build(&mut w, &[sappers], [4_000, 3_000], false);
        settle(&mut w, &[sappers], 2_000);
        assert_eq!(w.structures()[0].health, Fx::ZERO);
    }

    /// Flat, with a hill that has a cliff all around it, and a ridge of rock
    /// that nobody gets over.
    fn cut_off() -> World {
        let mut terrain = Terrain::flat(128);
        for x in 40..60 {
            for z in 50..70 {
                let edge = !(42..58).contains(&x) || !(52..68).contains(&z);
                let surface = if edge { Surface::Rock } else { Surface::Soil };
                terrain.shape(x, z, 900, surface);
            }
        }
        for z in 0..128 {
            for x in 70..74 {
                terrain.shape(x, z, 900, Surface::Rock);
            }
        }
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    #[test]
    fn work_that_cannot_be_reached_is_left_alone() {
        let mut w = cut_off();
        let other = planner(&mut w);
        let [up, behind, open] =
            [[5_000, 6_000], [8_000, 4_000], [2_000, 5_000]].map(|at| left_hut(&mut w, other, at));
        let trench = left_trench(&mut w, other, &[[6_500, 3_050], [8_000, 3_050]]);
        let sappers = spawn(&mut w, 0, "sappers", [5_000, 4_000]);
        let first = build(&mut w, &[sappers], [5_000, 3_000], false);
        settle(&mut w, &[sappers], 3_000);
        assert!(finished(&w, first) && finished(&w, open));
        assert!(!finished(&w, up) && !finished(&w, behind));
        assert!(w.plan(trench).is_some(), "half of it is behind the ridge");
        let depth = w.terrain().height_cm(66, 30);
        assert!(depth < -100, "the near half is dug: {depth} cm");
    }

    #[test]
    fn those_sent_to_such_a_trench_go_on_from_it() {
        let mut w = cut_off();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [4_500, 3_000]);
        let sappers = spawn(&mut w, 0, "sappers", [6_300, 4_000]);
        dig(&mut w, &[sappers], &[[6_200, 3_050], [8_200, 3_050]], false);
        settle(&mut w, &[sappers], 3_000);
        assert!(finished(&w, begun));
    }

    #[test]
    fn work_that_is_cut_off_on_the_way_is_given_up() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        build(&mut w, &[sappers], [4_000, 3_000], false);
        until(&mut w, 600, |w| site_of(w, sappers) == Some(begun));
        for a in 50..=70 {
            for (x, z) in [(a, 50), (a, 70), (50, a), (70, a)] {
                w.terrain.build_wall(x, z, 300);
            }
        }
        settle(&mut w, &[sappers], 400);
        assert!(!finished(&w, begun));
    }

    /// Sappers who have just finished their hut, with a second one waiting for
    /// them and an enemy in the corner.
    fn beside_a_fight() -> (World, UnitId, UnitId, StructureId) {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        let first = build(&mut w, &[sappers], [4_000, 3_000], false);
        let enemy = spawn(&mut w, 1, "squad", [12_000, 12_000]);
        w.declare_truce();
        until(&mut w, 600, |w| finished(w, first));
        (w, sappers, enemy, begun)
    }

    #[test]
    fn they_go_to_work_under_fire_only_once_it_is_quiet() {
        let (mut w, sappers, enemy, begun) = beside_a_fight();
        // Somebody else was shot at from there.
        let notice = |w: &mut World| {
            w.notice(0, usize::from(enemy.0), Vec2::from_cm([6_000, 10_000]));
        };
        notice(&mut w);
        for _ in 0..300 {
            w.step();
            assert!(w.unit_is_idle(sappers));
        }
        notice(&mut w);
        run(&mut w, 300);
        assert!(w.unit_is_idle(sappers), "it began again");
        until(&mut w, 200, |w| site_of(w, sappers) == Some(begun));
    }

    #[test]
    fn what_the_dead_were_shot_by_is_remembered() {
        let (mut w, sappers, enemy, begun) = beside_a_fight();
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([6_000, 10_000]));
        w.kill(UnitId(0));
        run(&mut w, 300);
        assert!(w.unit_is_idle(sappers));
        until(&mut w, 200, |w| site_of(w, sappers) == Some(begun));
    }

    #[test]
    fn a_dead_enemy_keeps_nobody_from_work() {
        let (mut w, sappers, enemy, begun) = beside_a_fight();
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([6_000, 10_000]));
        run(&mut w, 100);
        assert!(w.unit_is_idle(sappers));
        w.kill(enemy);
        until(&mut w, 60, |w| site_of(w, sappers) == Some(begun));
    }

    #[test]
    fn an_enemy_out_of_range_of_the_work_keeps_nobody_from_it() {
        let (mut w, sappers, enemy, begun) = beside_a_fight();
        // Rifles reach 50 m.
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([6_000, 11_500]));
        until(&mut w, 60, |w| site_of(w, sappers) == Some(begun));
    }

    #[test]
    fn under_fire_they_leave_what_they_chose_but_not_what_they_were_sent_to() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_hut(&mut w, other, [6_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 4_000]);
        build(&mut w, &[sappers], [4_000, 3_000], false);
        until(&mut w, 800, |w| w.structures()[0].health > Fx::ZERO);
        spawn(&mut w, 1, "squad", [6_000, 10_500]);
        for e in &mut w.entities {
            e.health = 100_000;
        }
        until(&mut w, 200, |w| w.unit_is_idle(sappers));
        run(&mut w, 400);
        assert!(w.unit_is_idle(sappers), "it goes on");

        resume(&mut w, sappers, begun);
        while !finished(&w, begun) {
            assert_eq!(site_of(&w, sappers), Some(begun));
            assert!(w.tick() < 2_000);
            w.step();
        }
        let hits = w.entities.iter().filter(|e| e.unit == sappers);
        assert!(hits.map(|e| e.health).min() < Some(100_000));
    }

    #[test]
    fn they_go_back_to_a_trench_that_they_left_under_fire() {
        let mut w = field();
        let other = planner(&mut w);
        let begun = left_trench(&mut w, other, &[[5_000, 6_050], [7_000, 6_050]]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 4_000]);
        build(&mut w, &[sappers], [6_000, 3_000], false);
        until(&mut w, 800, |w| digs(w, sappers) == Some(begun));
        let enemy = spawn(&mut w, 1, "squad", [6_000, 10_000]);
        for e in &mut w.entities {
            e.health = 100_000;
        }
        until(&mut w, 400, |w| w.unit_is_idle(sappers));
        run(&mut w, 100);
        assert!(w.unit_is_idle(sappers), "it goes on");
        w.kill(enemy);
        until(&mut w, 200, |w| digs(w, sappers) == Some(begun));
    }

    #[test]
    fn only_those_who_dig_or_build_have_anything_to_go_on_to() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [4_000, 4_000]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 4_000]);
        for unit in [squad, sappers] {
            go(&mut w, 0, unit, [5_000, 8_000], false);
        }
        run(&mut w, 100);
        // Nothing in the hash, so replays without such work stay valid.
        assert!(w.units.iter().all(|u| u.errand.0.is_none()));
    }
}
