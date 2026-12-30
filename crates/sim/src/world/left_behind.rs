//! Those whom something cuts off from the rest of their unit: a structure, a
//! wreck or a wall between them.
//!
//! Nobody waits for them. The others carry on with their orders, and whoever was
//! left behind stays where they are and follows as soon as there is a way. Only
//! those without any way are left behind, and never those who are just slow.

use super::movement::CHECK_TICKS;
use super::{Entity, EntityId, Order, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use alloc::vec::Vec;

/// Checks in a row without a way before the others go on alone. Often something
/// is only in the way for a moment.
const GIVE_UP_AFTER: u8 = 3;
/// Whoever is this close to where they were to go is with the others again.
const NEAR_CM: i32 = 800;
const THERE_CM: i32 = 100;

impl Entity {
    pub(super) fn is_left_behind(&self) -> bool {
        self.behind.0.is_some()
    }
}

impl World {
    /// The first of a unit's people in that part of the map where most of them
    /// are, or if there are two, in the larger one. A drone does not count, and
    /// neither does whoever is shut in. Where the leader can go, the unit goes.
    pub(super) fn leader(&self, unit: usize) -> Option<&Entity> {
        let unit = &self.units[unit];
        let first = &self.entities[self.index_of(*unit.members.first()?)];
        let grid = self.grid(unit);
        let place = |e: &Entity| {
            let cell = grid.cell_at(e.surfaces_at());
            (!grid.trapped(cell)).then(|| grid.region(cell))
        };
        let people = self.people(unit).iter();
        let people = people.map(|&m| &self.entities[self.index_of(m)]);
        let own = place(first);
        if own.is_some() && people.clone().all(|e| place(e) == own) {
            return Some(first);
        }
        // The first in each part, and how many are there.
        let mut parts: Vec<(u32, &Entity, usize)> = Vec::new();
        for e in people {
            let Some(region) = self.part_of(e) else {
                continue;
            };
            match parts.iter_mut().find(|(there, ..)| *there == region) {
                Some((.., count)) => *count += 1,
                None => parts.push((region, e, 1)),
            }
        }
        let most = parts.iter().map(|&(.., count)| count).max();
        parts.retain(|&(.., count)| Some(count) == most);
        if parts.len() > 1 {
            parts.sort_by_cached_key(|&(region, ..)| core::cmp::Reverse(grid.region_size(region)));
        }
        Some(parts.first().map_or(first, |&(_, leader, _)| leader))
    }

    /// Those of some members who are not left behind, or all if everybody is.
    pub(super) fn together<'a>(
        &'a self,
        members: &'a [EntityId],
    ) -> impl Iterator<Item = usize> + Clone + 'a {
        let all = members.iter().map(|&m| self.index_of(m));
        let behind = |e: usize| self.entities[e].is_left_behind() || self.entities[e].is_below();
        let everybody = all.clone().all(behind);
        all.filter(move |&e| everybody || !behind(e))
    }

    /// The part of the map that someone can get about in. Nothing if they are shut
    /// in where they stand.
    fn part_of(&self, e: &Entity) -> Option<u32> {
        let grid = self.grid_of(e);
        let at = e.surfaces_at();
        grid.way_out(grid.cell_at(at))?;
        grid.region_near(at)
    }

    /// After that the parts of the map are those of the ground as it is now.
    pub(super) fn refresh_grid(&mut self, unit: usize) {
        let class = self.grid_id(self.units[unit].owner, self.units[unit].kind);
        self.grids[usize::from(class)].refresh_regions();
    }

    /// Whether no way leads from where someone is to where their unit was sent,
    /// as far as that is known. One alone is sent as near as it can get, and
    /// guards look for a new way again and again.
    pub(super) fn finds_no_way(&self, e: &Entity) -> bool {
        let unit = &self.units[usize::from(e.unit.0)];
        let sent = e.goal.is_some() && e.berth.is_none() && !e.leaves_route();
        let guards = matches!(unit.orders.front(), Some(Order::Guard { .. }));
        if !sent || guards || unit.members.len() < 2 {
            return false;
        }
        let route = unit.route.and_then(|key| self.flows.view(key));
        let grid = self.grid(unit);
        let cell = grid.cell_at(e.pos);
        // Whoever has to get out of a hole first is on the way.
        let climbs_out = || grid.trapped(cell) && grid.way_out(cell).is_some();
        route.is_some_and(|route| route.never_reaches(cell)) && !climbs_out()
    }

    /// Whether that has been so for some time.
    pub(super) fn seems_cut_off(&self, e: &Entity) -> bool {
        e.stalled >= GIVE_UP_AFTER && self.finds_no_way(e)
    }

    /// Whether any way leads someone to a point. This looks at the ground as it is
    /// now, unlike the routes, which are brought up to date one after the other.
    fn can_get_to(&self, e: &Entity, to: Vec2) -> bool {
        let part = self.part_of(e);
        part.is_some() && part == self.grid_of(e).region_near(to)
    }

    /// Lets someone who seems to be cut off from the others stay where they are if
    /// that is so.
    pub(super) fn leave_behind(&mut self, e: usize) {
        let unit = usize::from(self.entities[e].unit.0);
        self.refresh_grid(unit);
        let (me, others) = (&self.entities[e], self.position(unit, false));
        let leads = self.leader(unit).is_some_and(|leader| leader.id == me.id);
        if !leads && !self.can_get_to(me, others) {
            let me = &mut self.entities[e];
            let place = me.goal;
            me.task = None;
            me.head_for(None);
            me.behind = Added(place);
        }
    }

    /// Those who were left behind follow once there is a way. It may lead to
    /// where the last order of their unit did, which is over by then.
    pub(super) fn follow_up(&mut self) {
        for e in 0..self.entities.len() {
            let me = &self.entities[e];
            let Some(place) = me.behind.0 else { continue };
            let unit = usize::from(me.unit.0);
            let its_turn = (self.tick + me.id.0).is_multiple_of(CHECK_TICKS);
            let busy = me.goal.is_some() || me.berth.is_some() || self.units[unit].halted;
            if !its_turn || busy {
                continue;
            }
            self.refresh_grid(unit);
            if !self.can_get_to(&self.entities[e], place) {
                continue;
            }
            let left = (place - self.entities[e].pos).length();
            if left <= Fx::from_cm(NEAR_CM) {
                self.entities[e].behind = Added(None);
            }
            if left > Fx::from_cm(THERE_CM) {
                self.entities[e].head_for(Some(place));
                self.find_way_to_post(unit);
            }
        }
        for i in 0..self.units.len() {
            let unit = &self.units[i];
            let idle = unit.orders.is_empty() && unit.route.is_some();
            let mut members = unit.members.iter().map(|&m| self.index_of(m));
            if idle && members.all(|e| self.entities[e].goal.is_none()) {
                self.units[i].route = None;
            }
        }
    }

    /// Nobody who was left behind follows any more.
    pub(super) fn forget_those_behind(&mut self, unit: usize) {
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            self.entities[e].behind = Added(None);
        }
    }

    /// For a unit that has no order any more, and so no route.
    fn find_way_to_post(&mut self, unit: usize) {
        if self.units[unit].route.is_some() {
            return;
        }
        let grid = self.grid(&self.units[unit]);
        let route = self.route_to(grid, unit, self.units[unit].post, &mut Vec::new());
        if let Some((route, _)) = route {
            self.units[unit].route = Some(route);
            self.flows.request(route);
        }
    }

    /// Whether somebody who was left behind when a unit went into a structure
    /// comes in after the others.
    pub(super) fn comes_in_later(&self, structure: usize, unit: usize) -> bool {
        let s = &self.structures[structure];
        if s.garrison != Some(self.units[unit].id) {
            return false;
        }
        let door = s.site.door(self.data.structure(s.kind));
        let mut members = self.units[unit].members.iter();
        members.any(|&m| {
            let me = &self.entities[self.index_of(m)];
            me.berth.is_none() && me.spot == door.map(|(door, _)| door)
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::fx::{Fx, Vec2};
    use crate::structure::StructureId;
    use crate::terrain::Surface;
    use crate::testing::battle::*;
    use crate::world::{Order, World};
    use alloc::vec;
    use alloc::vec::Vec;

    const NORTH: [i32; 2] = [6_400, 2_000];
    const SOUTH: [i32; 2] = [6_400, 7_000];
    const EAST: [i32; 2] = [10_000, 7_000];
    /// The middle of the yard.
    const YARD: [i32; 2] = [2_400, 3_400];
    /// What they may lose by waiting for somebody: 5 seconds.
    const SHORT: u32 = 100;

    /// A field with a yard that has a wall all around it.
    fn peace() -> World {
        let mut w = field();
        w.declare_truce();
        for i in 0..8 {
            for (x, z) in [(20 + i, 30), (20 + i, 37), (20, 30 + i), (27, 30 + i)] {
                w.terrain.build_wall(x, z, 500);
            }
        }
        run(&mut w, 1);
        w
    }

    /// Shells break the wall of the yard.
    fn open(w: &mut World) {
        for z in 32..36 {
            w.terrain.shape(27, z, 0, Surface::Grass);
        }
    }

    /// A unit in the north, and one of it in the yard.
    fn split(w: &mut World, kind: &str, who: usize) -> UnitId {
        let unit = spawn(w, 0, kind, NORTH);
        let at = Vec2::from_cm(YARD);
        (w.entities[who].pos, w.entities[who].spot) = (at, None);
        unit
    }

    fn send(w: &mut World, unit: UnitId, to_cm: [i32; 2], queue: bool) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    fn away(w: &World, who: usize, at_cm: [i32; 2]) -> i32 {
        let at = Vec2::from_cm(at_cm);
        (w.entities[who].pos - at).length().to_cm() / 100
    }

    /// How far the furthest of all but one is from a point.
    fn others_away(w: &World, but: usize, at_cm: [i32; 2]) -> i32 {
        let others = (0..w.entities.len()).filter(|&e| e != but);
        others.map(|e| away(w, e, at_cm)).max().unwrap()
    }

    fn orders(w: &World) -> usize {
        w.units()[0].orders.len()
    }

    const EACH: [(&str, usize); 6] = [
        ("squad", 0),
        ("squad", 1),
        ("squad", 3),
        ("team", 0),
        ("team", 1),
        ("team", 2),
    ];

    #[test]
    fn the_others_go_on_without_somebody_who_is_walled_in() {
        for (kind, who) in EACH {
            let mut w = peace();
            let unit = split(&mut w, kind, who);
            send(&mut w, unit, SOUTH, false);
            send(&mut w, unit, EAST, true);
            // 50 m at 4 m/s, and the next order after a short wait.
            until(&mut w, 300, |w| others_away(w, who, SOUTH) < 4);
            until(&mut w, SHORT, |w| orders(w) == 1);
            until(&mut w, 300, |w| others_away(w, who, EAST) < 4);
            until(&mut w, SHORT, |w| w.unit_is_idle(unit));
            assert!(away(&w, who, YARD) < 6, "{kind} {who}");
        }
    }

    #[test]
    fn whoever_is_walled_in_on_the_way_is_not_waited_for_either() {
        for who in [0, 2] {
            let mut w = peace();
            let unit = spawn(&mut w, 0, "squad", NORTH);
            send(&mut w, unit, SOUTH, false);
            send(&mut w, unit, EAST, true);
            run(&mut w, 100);
            w.entities[who].pos = Vec2::from_cm(YARD);
            until(&mut w, 300, |w| others_away(w, who, SOUTH) < 4);
            until(&mut w, SHORT, |w| orders(w) == 1);
            until(&mut w, 300, |w| others_away(w, who, EAST) < 4);
            until(&mut w, SHORT, |w| w.unit_is_idle(unit));
        }
    }

    #[test]
    fn nobody_waits_for_somebody_who_is_shut_in_by_a_wreck() {
        for who in [0, 2] {
            let mut w = peace();
            let unit = spawn(&mut w, 0, "squad", NORTH);
            send(&mut w, unit, SOUTH, false);
            run(&mut w, 100);
            let [x, z] = w.entities[who].pos.to_cm().map(|v| v as usize / 100);
            w.terrain.leave_wreck(x, z);
            until(&mut w, 400, |w| w.unit_is_idle(unit));
            let left: Vec<i32> = (0..4).map(|e| away(&w, e, SOUTH)).collect();
            let there = |e: usize| (left[e] < 4) == (e != who);
            assert!((0..4).all(there), "{who}: {left:?}");
        }
    }

    #[test]
    fn whoever_was_left_behind_follows_as_soon_as_there_is_a_way() {
        for (kind, who) in EACH {
            // While the others are still on their way, and long after that.
            for wait in [150, 1_000] {
                let mut w = peace();
                let unit = split(&mut w, kind, who);
                send(&mut w, unit, SOUTH, false);
                run(&mut w, wait);
                assert!(away(&w, who, YARD) < 6);
                assert_eq!(w.unit_is_idle(unit), wait == 1_000);
                open(&mut w);
                until(&mut w, 400, |w| away(w, who, SOUTH) < 4);
                run(&mut w, 100);
                assert!(w.unit_is_idle(unit) && others_away(&w, who, SOUTH) < 4);
                assert!(w.units()[0].route.is_none(), "nobody needs it any more");
            }
        }
    }

    #[test]
    fn whoever_guards_them_or_looks_for_them_goes_to_the_others() {
        for (kind, who) in EACH {
            let mut w = peace();
            let unit = split(&mut w, kind, who);
            let guards = spawn(&mut w, 0, "squad", [7_400, 2_000]);
            let action = Action::Guard {
                units: vec![guards],
                target: unit,
                queue: false,
            };
            assert!(w.apply(PlayerId(0), &action));
            send(&mut w, unit, SOUTH, false);
            run(&mut w, 700);
            assert!(w.unit_is_idle(unit), "{kind} {who}");
            let south = Vec2::from_cm(SOUTH);
            let places = [w.place_of(unit), w.middle(0)].map(|at| (at.unwrap() - south).length());
            let near = |at: &Fx| *at < Fx::from_int(4);
            assert!(places.iter().all(near), "{kind} {who}: {places:?}");
            for &guard in &w.units()[1].members {
                let away = (w.entities[w.index_of(guard)].pos - south).length();
                assert!(away < Fx::from_int(16), "{kind} {who}: {away:?}");
            }
        }
    }

    #[test]
    fn he_comes_to_where_the_last_order_led_and_not_the_one_before() {
        let mut w = peace();
        let unit = split(&mut w, "squad", 1);
        send(&mut w, unit, SOUTH, false);
        send(&mut w, unit, EAST, true);
        until(&mut w, 1_000, |w| w.unit_is_idle(unit));
        open(&mut w);
        until(&mut w, 600, |w| away(w, 1, EAST) < 4);
    }

    #[test]
    fn those_whose_comrades_have_died_wait_for_a_way_all_the_same() {
        let mut w = peace();
        let unit = split(&mut w, "squad", 0);
        w.entities[1].pos = Vec2::from_cm([2_500, 3_500]);
        send(&mut w, unit, SOUTH, false);
        until(&mut w, 600, |w| w.unit_is_idle(unit));
        for e in 2..w.entities.len() {
            w.entities[e].health = 0;
        }
        w.bury_the_dead();
        assert_eq!(w.entities.len(), 2);
        for _ in 0..400 {
            w.step();
            assert!(w.entities.iter().all(|e| e.goal.is_none()));
        }
        w.halt(0);
        assert!((w.units()[0].post - w.entities[0].pos).length() < Fx::from_int(6));
        open(&mut w);
        until(&mut w, 600, |w| {
            away(w, 0, SOUTH).max(away(w, 1, SOUTH)) < 4
        });
    }

    #[test]
    fn told_to_stop_nobody_follows_any_more() {
        let mut w = peace();
        let unit = split(&mut w, "squad", 1);
        send(&mut w, unit, SOUTH, false);
        until(&mut w, 600, |w| w.unit_is_idle(unit));
        let units = vec![unit];
        assert!(w.apply(PlayerId(0), &Action::Stop { units }));
        open(&mut w);
        run(&mut w, 400);
        assert!(away(&w, 1, YARD) < 6);
    }

    fn inside(w: &World, hut: StructureId) -> Vec<bool> {
        let entities = w.entities().iter();
        let berths = entities.map(|e| e.berth.is_some_and(|b| b.structure == hut));
        berths.collect()
    }

    #[test]
    fn the_others_go_into_a_structure_and_he_comes_after_them() {
        for (kind, who) in EACH {
            let mut w = peace();
            let hut = hut(&mut w, SOUTH);
            let unit = split(&mut w, kind, who);
            assert!(enter(&mut w, 0, unit, hut));
            until(&mut w, 300, |w| {
                let inside = inside(w, hut);
                (0..inside.len()).all(|e| inside[e] == (e != who))
            });
            until(&mut w, SHORT, |w| w.unit_is_idle(unit));
            open(&mut w);
            until(&mut w, 500, |w| inside(w, hut).iter().all(|&inside| inside));
            assert!(w.unit_is_idle(unit));
        }
    }

    #[test]
    fn a_drone_is_not_what_decides_where_a_unit_can_go() {
        // The gunner and the drone are in the yard, and the other one is not.
        let mut w = peace();
        let unit = split(&mut w, "team", 0);
        w.entities[2].pos = Vec2::from_cm([2_550, 3_400]);
        send(&mut w, unit, SOUTH, false);
        until(&mut w, 600, |w| w.unit_is_idle(unit));
        assert!(away(&w, 1, SOUTH) < 4);
    }

    #[test]
    fn work_goes_on_without_the_first_of_the_engineers() {
        for who in [0, 1] {
            let mut w = peace();
            let unit = split(&mut w, "sappers", who);
            let units = vec![unit];
            let line_cm = vec![[6_000, 5_050], [7_000, 5_050]];
            let queue = false;
            assert!(w.apply(
                PlayerId(0),
                &Action::Dig {
                    units: units.clone(),
                    line_cm,
                    queue
                }
            ));
            until(&mut w, 1_200, |w| w.all_trenches()[0].finished);
            until(&mut w, SHORT, |w| w.unit_is_idle(unit));
            let build = Action::Build {
                units,
                kind: "hut".into(),
                at_cm: SOUTH,
                towards_cm: [6_400, 0],
                queue,
            };
            assert!(w.apply(PlayerId(0), &build));
            until(&mut w, 1_600, |w| w.structures()[0].finished);
            until(&mut w, SHORT, |w| w.unit_is_idle(unit));
        }
    }

    #[test]
    fn a_gunner_who_cannot_follow_fights_from_where_he_is() {
        let mut w = peace();
        w.truce = false;
        let unit = split(&mut w, "gunners", 1);
        let [first, second] = [0, 1].map(|e: usize| w.entities[e].weapon);
        (w.entities[0].weapon, w.entities[1].weapon) = (second, first);
        send(&mut w, unit, SOUTH, false);
        until(&mut w, SHORT + 40, |w| w.entities[1].set_up > 0);
        assert!(!w.unit_is_idle(unit));
    }

    /// Runs on while somebody does not get away from where he is now.
    fn hold(w: &mut World, who: usize, ticks: u32, each: impl Fn(&World)) {
        let held = w.entities[who].pos;
        for _ in 0..ticks {
            w.step();
            (w.entities[who].pos, w.entities[who].velocity) = (held, Vec2::ZERO);
            each(w);
        }
    }

    #[test]
    fn they_wait_for_somebody_who_is_only_slow() {
        for who in [0, 1, 2] {
            let mut w = peace();
            let unit = spawn(&mut w, 0, "team", NORTH);
            send(&mut w, unit, SOUTH, false);
            send(&mut w, unit, EAST, true);
            run(&mut w, 100);
            hold(&mut w, who, 1_200, |w| assert_eq!(orders(w), 2));
            assert!(others_away(&w, who, SOUTH) < 4);
            until(&mut w, 400, |w| orders(w) == 1);
            assert!(away(&w, who, SOUTH) < 4);
        }
    }

    #[test]
    fn they_wait_for_a_gun_that_is_packed_up() {
        let mut w = peace();
        w.truce = false;
        let unit = spawn(&mut w, 0, "gunners", NORTH);
        run(&mut w, 100);
        assert!(w.entities[0].set_up > 0);
        send(&mut w, unit, SOUTH, false);
        // It takes for ever, and he does not move meanwhile.
        for _ in 0..600 {
            w.entities[0].set_up = 9_000;
            w.step();
            assert_eq!(orders(&w), 1);
        }
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        assert!(others_away(&w, 1, SOUTH) < 4);
    }

    #[test]
    fn whoever_is_in_a_hole_climbs_out_and_is_waited_for() {
        for who in [0, 1] {
            let mut w = peace();
            let unit = spawn(&mut w, 0, "squad", NORTH);
            send(&mut w, unit, SOUTH, false);
            send(&mut w, unit, EAST, true);
            run(&mut w, 60);
            // Too deep to climb out of it as out of a trench.
            for x in 90..94 {
                for z in 20..24 {
                    w.terrain.shape(x, z, -400, Surface::Scorched);
                }
            }
            w.entities[who].pos = Vec2::from_cm([9_200, 2_200]);
            until(&mut w, 800, |w| orders(w) == 1);
            assert!(away(&w, who, SOUTH) < 4, "{who}: {}", away(&w, who, SOUTH));
        }
    }

    #[test]
    fn a_group_does_not_slow_down_for_somebody_who_has_no_way() {
        let march = |walled_in: bool| {
            let mut w = peace();
            let squad = spawn(&mut w, 0, "squad", NORTH);
            let other = spawn(&mut w, 0, "squad", [7_200, 2_000]);
            if walled_in {
                w.entities[1].pos = Vec2::from_cm(YARD);
            }
            let action = Action::Move {
                units: vec![squad, other],
                to_cm: [6_800, 11_500],
                queue: false,
                attack: false,
                towards_cm: None,
                together: true,
            };
            assert!(w.apply(PlayerId(0), &action));
            until(&mut w, 1_500, |w| w.unit_is_idle(other))
        };
        let (alone, all) = (march(true), march(false));
        assert!(alone < all + 40, "{alone} ticks instead of {all}");
    }

    #[test]
    fn a_patrol_goes_on_without_him_and_he_joins_it_again() {
        for who in [0, 1] {
            let mut w = peace();
            let unit = split(&mut w, "squad", who);
            let action = Action::Patrol {
                units: vec![unit],
                to_cm: SOUTH,
                queue: false,
                together: true,
            };
            assert!(w.apply(PlayerId(0), &action));
            for _ in 0..2 {
                until(&mut w, 400, |w| others_away(w, who, SOUTH) < 4);
                until(&mut w, 400, |w| others_away(w, who, NORTH) < 6);
            }
            open(&mut w);
            until(&mut w, 1_200, |w| {
                let near = (w.entities[who].pos - w.entities[3 - who].pos).length();
                near < Fx::from_int(6)
            });
            assert!(matches!(
                w.units()[0].orders.front(),
                Some(Order::Move { .. })
            ));
        }
    }
}
