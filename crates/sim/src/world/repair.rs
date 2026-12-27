//! Engineers repair vehicles of their own side. They stand around one and work,
//! also under fire unless they are pinned, and go after it if it drives on.

use super::guard::on_ring;
use super::{EntityId, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use alloc::vec::Vec;

/// They stand this far from the hull and this far apart, and reach this far.
const OUTSIDE_CM: i32 = 110;
const APART_CM: i32 = 140;
const REACH_CM: i32 = 250;
/// Further than this it has driven on, and they need other places. It has to be
/// less than what they can reach beyond theirs.
const MOVED_CM: i32 = 100;
/// How often work counts, and how often somebody who was pushed aside sets off
/// again.
const SECOND: u32 = crate::TICK_RATE as u32;

impl World {
    /// Whether there is anything to repair on a vehicle, and it is a player's own.
    pub(super) fn needs_repair(&self, player: PlayerId, target: UnitId) -> bool {
        let unit = self.units.get(usize::from(target.0));
        unit.is_some_and(|unit| {
            unit.owner == player
                && self.data.unit(unit.kind).steers
                && self.hull_of(target).is_some_and(|(has, whole)| has < whole)
        })
    }

    /// The health of a vehicle and what it has at most.
    fn hull_of(&self, target: UnitId) -> Option<(i32, i32)> {
        let unit = self.units.get(usize::from(target.0))?;
        let hull = &self.entities[self.index_of(*unit.members.first()?)];
        Some((hull.health, self.data.unit(unit.kind).health))
    }

    /// In percent. Only a whole one has 100.
    pub(super) fn repaired(&self, target: UnitId) -> Option<i32> {
        self.hull_of(target).map(|(has, whole)| has * 100 / whole)
    }

    /// What kind of vehicle a unit repairs now, if it does.
    pub fn repairs(&self, unit: UnitId) -> Option<UnitKindId> {
        let unit = self.units.get(usize::from(unit.0))?;
        match unit.orders.front()? {
            Order::Mend { target, .. } => Some(self.units[usize::from(target.0)].kind),
            _ => None,
        }
    }

    /// Those of a player's units who can repair vehicles.
    pub(super) fn menders(&self, player: PlayerId, ids: &[UnitId]) -> Vec<usize> {
        let mut units = self.obeying(player, ids);
        units.retain(|&i| self.data.unit(self.units[i].kind).repairs.0 > 0);
        units
    }

    /// Gives everybody of a unit a place beside a vehicle. In front of it there are
    /// none, as it may have to drive on.
    pub(super) fn stand_around(&mut self, unit: usize, target: UnitId) {
        let Some(hull) = self.leader(usize::from(target.0)) else {
            return;
        };
        let (at, ahead) = (hull.pos, hull.facing);
        let out = self.data.unit(self.kind_of(hull)).radius + Fx::from_cm(OUTSIDE_CM);
        let count = (5 * out.to_cm() / APART_CM).max(4) as usize;
        let grid = self.grid(&self.units[unit]);
        let places = (0..count).map(|k| {
            let way = on_ring(k, count) * out;
            at + ahead * way.x + ahead.right() * way.z
        });
        let places: Vec<Vec2> = places.filter(|&p| grid.fits(grid.cell_at(p))).collect();
        self.take_places(unit, &places);
    }

    /// One tick of work for everyone who has been told to repair a vehicle.
    pub(super) fn repair_everyone(&mut self) {
        let mut again = Vec::new();
        for i in 0..self.units.len() {
            let Some(&Order::Mend { target, at: began }) = self.units[i].orders.front() else {
                continue;
            };
            let Some(at) = self.place_of(target) else {
                continue;
            };
            let on_time = self.tick.is_multiple_of(SECOND);
            if (at - began).length() > Fx::from_cm(MOVED_CM) {
                if on_time {
                    self.units[i].orders[0] = Order::Mend { target, at };
                    again.push(i);
                }
                continue;
            }
            let kind = self.units[usize::from(target.0)].kind;
            let reach = self.data.unit(kind).radius + Fx::from_cm(REACH_CM);
            let out = self.data.unit(kind).radius + Fx::from_cm(OUTSIDE_CM);
            let mut working = 0;
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                let me = &mut self.entities[e];
                let there = me.goal.is_none() && (me.pos - at).length() <= reach;
                me.building = there && me.berth.is_none() && !self.units[i].pinned;
                working += i32::from(me.building);
                let idle = !there && me.goal.is_none() && me.berth.is_none();
                if idle && !me.is_left_behind() && (self.tick + me.id.0).is_multiple_of(SECOND) {
                    me.head_for(Some(at + (me.pos - at).with_length(out)));
                }
            }
            if on_time {
                let more = working * self.data.unit(self.units[i].kind).repairs.0;
                let hull: EntityId = self.units[usize::from(target.0)].members[0];
                let hull = self.index_of(hull);
                let most = self.data.unit(kind).health;
                let health = &mut self.entities[hull].health;
                *health = (*health + more).min(most);
            }
        }
        self.begin_orders(&again);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::query::{Query, answer};
    use crate::testing::battle::*;
    use alloc::vec;

    const HERE: [i32; 2] = [6_400, 6_400];

    fn mend(w: &mut World, player: u8, unit: UnitId, target: UnitId, queue: bool) -> bool {
        let units = vec![unit];
        w.apply(
            PlayerId(player),
            &Action::Mend {
                units,
                target,
                queue,
            },
        )
    }

    fn hull(w: &World, unit: UnitId) -> i32 {
        w.hull_of(unit).unwrap().0
    }

    fn wear(w: &mut World, unit: UnitId, health: i32) {
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            e.health = health;
        }
    }

    /// A tank with less than a third of its health, and engineers 14 m away.
    fn yard() -> (World, UnitId, UnitId) {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", HERE);
        let crew = spawn(&mut w, 0, "sappers", [5_000, 6_400]);
        wear(&mut w, tank, 270);
        (w, tank, crew)
    }

    #[test]
    fn four_of_them_repair_a_tank_in_forty_seconds() {
        let (mut w, tank, crew) = yard();
        run(&mut w, 100);
        assert_eq!(hull(&w, tank), 270, "it does not mend by itself");
        assert!(mend(&mut w, 0, crew, tank, false));
        assert_eq!(w.repairs(crew), Some(w.units()[0].kind));
        until(&mut w, 200, |w| hull(w, tank) > 270);
        let took = until(&mut w, 1_000, |w| w.unit_is_idle(crew));
        assert!((760..=800).contains(&took), "{took}");
        assert_eq!(hull(&w, tank), 900);
        run(&mut w, 1);
        assert!(!w.entities().iter().any(|e| e.is_working()));
    }

    #[test]
    fn they_stand_beside_it_and_leave_its_front_free() {
        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        until(&mut w, 200, |w| {
            w.entities().iter().filter(|e| e.is_working()).count() == 4
        });
        let it = w.leader(0).unwrap();
        for e in w.entities().iter().filter(|e| e.unit == crew) {
            let way = e.pos - it.pos;
            assert!((250..400).contains(&way.length().to_cm()));
            assert!(way.with_length(Fx::from_int(1)).dot(it.facing) < Fx::from_cm(90));
        }
    }

    #[test]
    fn only_damaged_vehicles_of_their_own_side_are_repaired() {
        let (mut w, tank, crew) = yard();
        let squad = spawn(&mut w, 0, "squad", [4_000, 4_000]);
        let theirs = spawn(&mut w, 1, "tank", [6_400, 12_000]);
        let whole = spawn(&mut w, 0, "truck", [8_000, 8_000]);
        for unit in [squad, theirs] {
            wear(&mut w, unit, 40);
            assert!(!mend(&mut w, 0, crew, unit, false));
        }
        assert!(!mend(&mut w, 0, crew, whole, false));
        assert!(!mend(&mut w, 0, squad, tank, false), "they cannot do it");
        assert!(!mend(&mut w, 0, crew, UnitId(77), false));
        assert!(w.unit_is_idle(crew));
    }

    #[test]
    fn they_go_after_one_that_drives_on() {
        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        until(&mut w, 200, |w| hull(w, tank) > 270);
        go(&mut w, 0, tank, [9_000, 6_400], false);
        until(&mut w, 400, |w| w.unit_is_idle(tank));
        let then = hull(&w, tank);
        until(&mut w, 400, |w| hull(w, tank) > then + 60);
        assert!(!w.unit_is_idle(crew));
    }

    #[test]
    fn whoever_is_pushed_aside_goes_back_to_work() {
        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        let working = |w: &World| w.entities().iter().filter(|e| e.is_working()).count();
        until(&mut w, 200, |w| working(w) == 4);
        let one = w.units()[usize::from(crew.0)].members[0];
        let e = w.index_of(one);
        w.entities[e].pos = Vec2::from_cm([5_200, 6_900]);
        run(&mut w, 2);
        assert_eq!(working(&w), 3);
        until(&mut w, 200, |w| working(w) == 4);
        assert!(hull(&w, tank) < 900);
    }

    #[test]
    fn it_ends_with_the_vehicle_or_another_order() {
        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        run(&mut w, 100);
        w.kill(tank);
        run(&mut w, 2);
        assert!(w.unit_is_idle(crew));

        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        run(&mut w, 200);
        go(&mut w, 0, crew, [2_000, 6_400], false);
        run(&mut w, 40);
        let then = hull(&w, tank);
        run(&mut w, 100);
        assert_eq!(hull(&w, tank), then);
    }

    #[test]
    fn it_can_wait_until_other_orders_are_done() {
        let (mut w, tank, crew) = yard();
        go(&mut w, 0, crew, [3_000, 6_400], false);
        assert!(mend(&mut w, 0, crew, tank, true));
        run(&mut w, 40);
        assert_eq!(w.repairs(crew), None);
        until(&mut w, 600, |w| hull(w, tank) > 270);
    }

    #[test]
    fn those_who_are_pinned_cannot_work_and_others_can_under_fire() {
        let (mut w, tank, crew) = yard();
        mend(&mut w, 0, crew, tank, false);
        until(&mut w, 200, |w| hull(w, tank) > 270);
        for (pinned, works) in [(true, false), (false, true)] {
            let then = hull(&w, tank);
            for _ in 0..60 {
                let i = usize::from(crew.0);
                w.units[i].fired_on = w.tick;
                w.units[i].suppression = if pinned { 1_000 } else { 100 };
                w.step();
            }
            assert_eq!(hull(&w, tank) > then, works);
        }
    }

    #[test]
    fn those_in_a_bunker_come_out_for_it() {
        let (mut w, tank, crew) = yard();
        let hut = hut(&mut w, [4_000, 6_400]);
        enter(&mut w, 0, crew, hut);
        until(&mut w, 400, |w| w.garrisoned(usize::from(crew.0)).is_some());
        run(&mut w, 100);
        assert!(mend(&mut w, 0, crew, tank, false));
        until(&mut w, 600, |w| hull(w, tank) > 270);
    }

    #[test]
    fn a_page_is_told_what_they_repair_and_how_far_that_is() {
        let (mut w, tank, crew) = yard();
        let ask = |w: &World| {
            let mut out = Vec::new();
            answer(w, None, &Query::Work { unit: crew }, &mut out);
            out
        };
        assert!(ask(&w).is_empty());
        mend(&mut w, 0, crew, tank, false);
        assert_eq!(ask(&w), [30, 1 | 4, 0, i32::from(w.units()[0].kind)]);
        wear(&mut w, tank, 500);
        assert_eq!(ask(&w)[0], 55);
    }
}
