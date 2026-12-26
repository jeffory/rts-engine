//! Going back and forth between points until there is another order.
//!
//! Every leg is an attack-move, so all that holds for one of those holds here.
//! Only what comes after it is different: they turn, and those who patrol
//! together turn together.

use super::{Order, World};
use crate::fx::Vec2;
use crate::hash::Added;
use alloc::vec::Vec;

/// How long those who have got to a point wait for somebody who does not get
/// any nearer.
const PATIENCE_TICKS: u16 = 300;
/// Nobody turns more often than this, however close the points are.
const LEAST_TICKS: u32 = 20;

/// The points between which a unit goes back and forth.
#[derive(Clone, Hash, Debug)]
pub struct Patrol {
    /// In the order in which they were given. The first is where it stood.
    stops: Vec<Stop>,
    /// The one it is on its way to.
    next: usize,
    /// It is on its way back to the first one.
    back: bool,
    /// Ticks for which it has waited there for others.
    waited: u16,
    /// When it set off for there.
    since: u32,
}

#[derive(Clone, Copy, Hash, Debug)]
struct Stop {
    /// Where all who patrol together go.
    to: Vec2,
    /// This unit's place among them, from there.
    offset: Vec2,
}

impl Stop {
    fn place(self) -> Vec2 {
        self.to + self.offset
    }
}

impl Patrol {
    /// Where it turns round, or passes.
    pub(super) fn places(&self) -> impl Iterator<Item = Vec2> {
        self.stops.iter().map(|stop| stop.place())
    }

    fn turn(&mut self, tick: u32) -> Stop {
        if self.next + 1 == self.stops.len() {
            self.back = true;
        } else if self.next == 0 {
            self.back = false;
        }
        self.next = if self.back {
            self.next - 1
        } else {
            self.next + 1
        };
        (self.waited, self.since) = (0, tick);
        self.stops[self.next]
    }
}

impl Order {
    pub(crate) fn patrol(&self) -> Option<&Patrol> {
        match self {
            Order::Move { patrol, .. } => patrol.0.as_ref(),
            _ => None,
        }
    }

    fn patrol_mut(&mut self) -> Option<&mut Patrol> {
        match self {
            Order::Move { patrol, .. } => patrol.0.as_mut(),
            _ => None,
        }
    }

    fn group(&self) -> Option<u32> {
        match self {
            Order::Move { group, .. } => group.0,
            _ => None,
        }
    }
}

impl World {
    /// Sends units back and forth between where they are and a point. Those who
    /// do that already and are to go on with it get one more point.
    pub(super) fn order_patrol(&mut self, units: &[usize], to: Vec2, queue: bool, together: bool) {
        units.iter().for_each(|&i| self.refresh_grid(i));
        let last = |i: usize| {
            let order = self.units[i].orders.back().filter(|_| queue);
            order?.patrol()?.stops.last()
        };
        let from: Vec<(usize, Vec2)> = units
            .iter()
            .map(|&i| (i, last(i).map_or(self.position(i, queue), |s| s.place())))
            .collect();
        let from = |i: usize| {
            let at = from.iter().find(|known| known.0 == i);
            at.map_or(Vec2::ZERO, |known| known.1)
        };
        let offsets = self.formation(units, to, None, from);
        let (more, new): (Vec<usize>, Vec<usize>) = units.iter().partition(|&&i| last(i).is_some());

        let group_of = |i: &usize| self.units[*i].orders.back().and_then(Order::group);
        let mut groups = more.iter().map(group_of);
        let first = groups.next().flatten();
        // Those who did not go together until now would have to wait for each
        // other at different points.
        let stays = new.is_empty() && first.is_some() && groups.all(|g| g == first);
        let group = self.new_group(&more, together && stays);
        for i in more {
            let Some(order) = self.units[i].orders.back_mut() else {
                continue;
            };
            if let Order::Move { group: old, .. } = order {
                *old = group;
            }
            let offset = offsets[i];
            if let Some(patrol) = order.patrol_mut()
                && patrol.stops.last().is_none_or(|stop| stop.to != to)
            {
                patrol.stops.push(Stop { to, offset });
            }
        }

        let middle = self.middle_of(&new, from);
        let group = self.new_group(&new, together);
        self.give(&new, queue, |i| {
            let offset = offsets[i];
            let start = Stop {
                to: middle,
                offset: from(i) - middle,
            };
            let patrol = Patrol {
                stops: Vec::from([start, Stop { to, offset }]),
                next: 1,
                back: false,
                waited: 0,
                since: 0,
            };
            Order::Move {
                to,
                offset,
                attack: true,
                facing: Added(None),
                group,
                patrol: Added(Some(patrol)),
            }
        });
    }

    /// Whether a unit goes on to another point once it has got to this one. With
    /// something else to do after that, it does not.
    pub(super) fn is_on_patrol(&self, unit: usize) -> bool {
        let orders = &self.units[unit].orders;
        orders.len() == 1 && orders[0].patrol().is_some()
    }

    /// Sends those on patrol who are `there` on to their next point, if nobody
    /// is missing whom they have to wait for. Returns who has a new way to go.
    pub(super) fn turn_patrols(&mut self, there: &[usize]) -> Vec<usize> {
        let mut seen: Vec<usize> = Vec::new();
        let mut turned = Vec::new();
        for &i in there {
            if seen.contains(&i) {
                continue;
            }
            let party = self.party_of(i);
            seen.extend(&party);
            let mut late = party.iter().filter(|u| !there.contains(u)).peekable();
            let all_there = late.peek().is_none();
            let nobody_comes = late.all(|&u| self.falls_out(&self.units[u]));
            let mut waited = 0;
            let mut since = 0;
            for u in party.iter().filter(|u| there.contains(u)) {
                if let Some(patrol) = self.patrol_mut(*u) {
                    patrol.waited += u16::from(nobody_comes && !all_there);
                    waited = waited.max(patrol.waited);
                    since = since.max(patrol.since);
                }
            }
            let long_enough = self.tick >= since + LEAST_TICKS;
            if !long_enough || !all_there && waited < PATIENCE_TICKS {
                continue;
            }
            // Those who are missing turn as well. So they are with the others
            // again soon, and do not come after them for ever.
            for u in party {
                self.turn(u);
                turned.push(u);
            }
        }
        turned.retain(|&i| self.is_on_patrol(i));
        turned
    }

    /// Everybody who patrols together with a unit, also those who have yet to do
    /// something else first.
    fn party_of(&self, unit: usize) -> Vec<usize> {
        let Some(group) = self.units[unit].orders.front().and_then(Order::group) else {
            return Vec::from([unit]);
        };
        let units = self.units.iter().enumerate();
        let with = units.filter(|(_, u)| {
            let last = u.orders.back().filter(|_| !u.members.is_empty());
            last.is_some_and(|o| o.patrol().is_some() && o.group() == Some(group))
        });
        with.map(|(i, _)| i).collect()
    }

    fn patrol_mut(&mut self, unit: usize) -> Option<&mut Patrol> {
        self.units[unit].orders.back_mut()?.patrol_mut()
    }

    fn turn(&mut self, unit: usize) {
        let tick = self.tick;
        if let Some(Order::Move {
            to, offset, patrol, ..
        }) = self.units[unit].orders.back_mut()
            && let Some(patrol) = &mut patrol.0
        {
            Stop {
                to: *to,
                offset: *offset,
            } = patrol.turn(tick);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::Fx;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use alloc::vec;

    const NORTH: [i32; 2] = [6_400, 2_000];
    const SOUTH: [i32; 2] = [6_400, 7_000];

    #[derive(Clone, Copy, Default)]
    struct How {
        queue: bool,
        alone: bool,
    }

    const LATER: How = How {
        queue: true,
        alone: false,
    };

    fn patrol(w: &mut World, units: &[UnitId], to_cm: [i32; 2], how: How) -> bool {
        let action = Action::Patrol {
            units: units.to_vec(),
            to_cm,
            queue: how.queue,
            together: !how.alone,
        };
        w.apply(PlayerId(0), &action)
    }

    /// How many metres the first of a unit is from a point.
    fn away(w: &World, unit: UnitId, at_cm: [i32; 2]) -> i32 {
        let at = w.place_of(unit).unwrap();
        (at - Vec2::from_cm(at_cm)).length().to_cm() / 100
    }

    fn near(unit: UnitId, at_cm: [i32; 2]) -> impl Fn(&World) -> bool {
        move |w| away(w, unit, at_cm) < 4
    }

    fn peace() -> World {
        let mut w = field();
        w.declare_truce();
        w
    }

    #[test]
    fn goes_back_and_forth_between_where_it_stood_and_a_point() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", NORTH);
        assert!(patrol(&mut w, &[squad], SOUTH, How::default()));
        for _ in 0..3 {
            // 50 m at 4 m/s.
            until(&mut w, 320, near(squad, SOUTH));
            until(&mut w, 320, near(squad, NORTH));
        }
        assert!(!w.unit_is_idle(squad));
    }

    #[test]
    fn with_more_points_it_comes_back_the_same_way() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", [2_000, 2_000]);
        let points = [[2_000, 2_000], [6_000, 2_000], [6_000, 6_000]];
        assert!(patrol(&mut w, &[squad], points[1], How::default()));
        run(&mut w, 20);
        assert!(patrol(&mut w, &[squad], points[2], LATER));
        for next in [1, 2, 1, 0, 1, 2] {
            let others = [0, 1, 2].into_iter().filter(|&p| p != next);
            let others: Vec<_> = others.map(|p| near(squad, points[p])).collect();
            let left = |w: &World| !others.iter().any(|o| o(w));
            until(&mut w, 120, left);
            for _ in 0..300 {
                assert!(left(&w), "on the way to {next}");
                if near(squad, points[next])(&w) {
                    break;
                }
                w.step();
            }
            assert!(near(squad, points[next])(&w), "never got to {next}");
        }
    }

    #[test]
    fn a_patrol_after_other_orders_begins_where_those_end() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", [2_000, 2_000]);
        go(&mut w, 0, squad, NORTH, false);
        assert!(patrol(&mut w, &[squad], SOUTH, LATER));
        until(&mut w, 320, near(squad, NORTH));
        until(&mut w, 320, near(squad, SOUTH));
        until(&mut w, 320, near(squad, NORTH));
    }

    #[test]
    fn fights_whoever_it_meets_and_then_goes_on() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_000]);
        let more = spawn(&mut w, 0, "squad", [7_400, 1_000]);
        assert!(patrol(
            &mut w,
            &[squad, more],
            [6_900, 11_000],
            How::default()
        ));
        let enemy = spawn(&mut w, 1, "sappers", [6_900, 9_500]);
        until(&mut w, 600, |w| w.units()[0].halted);
        let stopped = w.place_of(squad).unwrap();
        run(&mut w, 40);
        let since = (w.place_of(squad).unwrap() - stopped).length();
        assert!(since < Fx::from_int(8), "it went on by {}", since.to_cm());
        w.kill(enemy);
        until(&mut w, 700, near(squad, [6_400, 11_000]));
        until(&mut w, 700, near(squad, [6_400, 1_000]));
    }

    #[test]
    fn stop_and_any_other_order_end_it() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", NORTH);
        let units = vec![squad];
        patrol(&mut w, &units, SOUTH, How::default());
        run(&mut w, 100);
        assert!(w.apply(PlayerId(0), &Action::Stop { units }));
        assert!(w.unit_is_idle(squad));
        patrol(&mut w, &[squad], SOUTH, How::default());
        run(&mut w, 40);
        go(&mut w, 0, squad, [2_000, 4_000], false);
        run(&mut w, 500);
        assert!(w.unit_is_idle(squad));
        assert!(near(squad, [2_000, 4_000])(&w));
    }

    #[test]
    fn an_order_for_later_is_carried_out_from_the_next_point() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", NORTH);
        patrol(&mut w, &[squad], SOUTH, How::default());
        run(&mut w, 40);
        let later = Action::Move {
            units: vec![squad],
            to_cm: [10_000, 7_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &later));
        until(&mut w, 320, near(squad, SOUTH));
        until(&mut w, 320, |w| w.unit_is_idle(squad));
        assert!(near(squad, [10_000, 7_000])(&w));
    }

    /// A slow and a fast unit side by side.
    fn pair(w: &mut World) -> [UnitId; 2] {
        let truck = spawn(w, 0, "truck", [6_000, 2_000]);
        [truck, spawn(w, 0, "squad", [6_800, 2_000])]
    }

    #[test]
    fn those_who_patrol_together_stay_together() {
        let mut w = peace();
        let units = pair(&mut w);
        assert!(patrol(&mut w, &units, SOUTH, How::default()));
        let mut turns = 0;
        let mut there = false;
        for _ in 0..1_500 {
            w.step();
            let [a, b] = units.map(|u| w.place_of(u).unwrap());
            assert!((a - b).length() < Fx::from_int(16), "at {}", w.tick());
            let now = (a.z - Fx::from_cm(4_500)).to_cm() > 0;
            turns += u32::from(now != there);
            there = now;
        }
        assert!(turns >= 4, "passed the middle {turns} times");
    }

    #[test]
    fn told_to_go_alone_each_is_as_fast_as_it_can_be() {
        let mut w = peace();
        let units = pair(&mut w);
        let how = How {
            alone: true,
            ..How::default()
        };
        patrol(&mut w, &units, SOUTH, how);
        until(&mut w, 200, |w| away(w, units[0], [6_000, 7_000]) < 5);
        assert!(away(&w, units[1], [6_800, 7_000]) > 20);
    }

    /// Runs on while one unit does not get away from where it is now.
    fn hold(w: &mut World, unit: UnitId, ticks: u32, mut each: impl FnMut(&World) -> bool) {
        let held = w.place_of(unit).unwrap();
        for _ in 0..ticks {
            w.step();
            let i = w.index_of(w.units()[usize::from(unit.0)].members[0]);
            w.entities[i].pos = held;
            w.entities[i].velocity = Vec2::ZERO;
            if each(w) {
                break;
            }
        }
    }

    #[test]
    fn those_who_are_there_wait_for_one_who_is_still_coming() {
        let mut w = peace();
        let [truck, squad] = pair(&mut w);
        patrol(&mut w, &[truck, squad], SOUTH, How::default());
        run(&mut w, 60);
        hold(&mut w, truck, 260, |_| false);
        let there = near(squad, [6_800, 7_000]);
        assert!(there(&w));
        until(&mut w, 200, |w| {
            assert!(there(w), "it left at {}", w.tick());
            away(w, truck, [6_000, 7_000]) < 4
        });
        until(&mut w, 60, |w| !there(w));
    }

    #[test]
    fn the_others_go_on_without_one_that_never_arrives_and_it_joins_them_again() {
        let mut w = peace();
        let units = pair(&mut w);
        let [truck, squad] = units;
        patrol(&mut w, &units, SOUTH, How::default());
        run(&mut w, 60);
        let mut turned = false;
        hold(&mut w, truck, 1_000, |w| {
            turned |= near(squad, [6_800, 7_000])(w);
            turned && near(squad, [6_800, 2_000])(w)
        });
        assert!(turned && near(squad, [6_800, 2_000])(&w));
        // Now it can, and they are together before long.
        until(&mut w, 600, |w| {
            let [a, b] = units.map(|u| w.place_of(u).unwrap());
            (a - b).length() < Fx::from_int(14)
        });
        for _ in 0..800 {
            w.step();
            let [a, b] = units.map(|u| w.place_of(u).unwrap());
            assert!((a - b).length() < Fx::from_int(20), "at {}", w.tick());
        }
    }

    /// How often a unit turns between two points in some time.
    fn turns(w: &mut World, unit: UnitId, ticks: u32) -> u32 {
        let (mut turns, mut last) = (0, NORTH);
        for _ in 0..ticks {
            w.step();
            for at in [NORTH, SOUTH] {
                if at != last && near(unit, at)(w) {
                    (turns, last) = (turns + 1, at);
                }
            }
        }
        turns
    }

    #[test]
    fn a_companion_turns_with_its_people() {
        let count = |kind| {
            let mut w = peace();
            let unit = spawn(&mut w, 0, kind, NORTH);
            assert!(patrol(&mut w, &[unit], SOUTH, How::default()));
            let turns = turns(&mut w, unit, 2_600);
            let all: Vec<_> = w.entities().iter().map(|e| e.pos).collect();
            let far = |at: &Vec2| (*at - all[0]).length() > Fx::from_int(5);
            assert!(!all.iter().any(far), "{kind}: {all:?}");
            turns
        };
        assert_eq!((count("gunners"), count("team")), (10, 10));
    }

    #[test]
    fn a_companion_that_cannot_come_along_does_not_keep_them_from_turning() {
        let mut w = peace();
        // It is in a yard with a wall around it.
        for i in 0..8 {
            for (x, z) in [(20 + i, 30), (20 + i, 37), (20, 30 + i), (27, 30 + i)] {
                w.terrain.build_wall(x, z, 500);
            }
        }
        let team = spawn(&mut w, 0, "team", NORTH);
        let yard = Vec2::from_cm([2_350, 3_350]);
        (w.entities[2].pos, w.entities[2].spot) = (yard, None);
        assert!(patrol(&mut w, &[team], SOUTH, How::default()));
        assert!(turns(&mut w, team, 2_600) >= 8);
        assert!((w.entities[2].pos - yard).length() < Fx::from_int(6));
        // Nor from doing something else after that.
        let later = Action::Move {
            units: vec![team],
            to_cm: [10_000, 7_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &later));
        until(&mut w, 700, near(team, [10_000, 7_000]));
    }

    #[test]
    fn nobody_waits_for_the_dead() {
        let mut w = peace();
        let units = pair(&mut w);
        patrol(&mut w, &units, SOUTH, How::default());
        run(&mut w, 100);
        w.kill(units[0]);
        until(&mut w, 320, near(units[1], [6_800, 7_000]));
        until(&mut w, 320, near(units[1], [6_800, 2_000]));
    }

    #[test]
    fn where_it_cannot_get_to_it_turns_as_near_as_it_gets() {
        let mut terrain = Terrain::flat(128);
        for z in 0..128 {
            for x in 60..62 {
                terrain.build_wall(x, z, 500);
            }
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        let squad = spawn(&mut w, 0, "squad", [2_000, 6_000]);
        assert!(patrol(&mut w, &[squad], [9_000, 6_000], How::default()));
        for _ in 0..2 {
            until(&mut w, 400, near(squad, [5_900, 6_000]));
            until(&mut w, 400, near(squad, [2_000, 6_000]));
        }
    }

    #[test]
    fn turning_on_the_spot_is_not_done_all_the_time() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", NORTH);
        patrol(&mut w, &[squad], NORTH, How::default());
        let mut turns = 0;
        let mut last = None;
        for _ in 0..200 {
            w.step();
            let Some(Order::Move { patrol, .. }) = w.units()[0].orders.front() else {
                panic!("it has another order");
            };
            let next = patrol.0.as_ref().map(|p| p.next);
            turns += u32::from(next != last);
            last = next;
        }
        assert!(turns <= 11, "{turns} turns in ten seconds");
    }
}
