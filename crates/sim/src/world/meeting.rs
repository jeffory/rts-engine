//! Vehicles that meet where there is room for only one. Neither can step aside
//! there, and both would push for ever. So one of them backs out to where the
//! other can get past, with everybody behind it, and goes on after that.

use super::{Entity, EntityId, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::crowd::{Circle, Crowd};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::nav::Cell;
use alloc::vec::Vec;

/// Someone who has not got on for so many checks is held up.
const HELD_UP: u8 = 3;
/// After so many, both have had enough and one backs out. Any sooner, and a
/// crowd takes longer to get through. It has to be before they begin again.
const HAD_ENOUGH: u8 = 8;
/// Who has not got on for so many of them does not get past, or cannot get out
/// of the way. Then it begins again from the start.
const HOPELESS: u8 = 6;
/// Those closer than this to each other touch, and those behind are in a row.
const TOUCHING_CM: i32 = 50;
const IN_ROW_CM: i32 = 150;
/// Room between who waits and who gets past. Things that steer stop up to half
/// a metre short of their place.
const TO_SPARE_CM: i32 = 70;
/// How far ahead the way of the other is kept clear, in steps of half a metre.
const LOOK_AHEAD: usize = 120;
/// How many cells are looked at for a place to wait.
const MOST_CELLS: usize = 3_000;

/// Someone who lets another past, and waits for that in a place beside the way.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) struct LetsPast {
    who: EntityId,
    /// Of that one, to know it by when it is dead.
    unit: UnitId,
    pub at: Vec2,
}

impl World {
    pub(super) fn let_others_past(&mut self) {
        for i in 0..self.entities.len() {
            if let Some(waits) = self.entities[i].lets_past.0 {
                let next = self.still_waits(i, waits);
                if next.is_none() {
                    self.entities[i].wait_for(None);
                } else {
                    self.entities[i].lets_past = Added(next);
                }
            }
        }
        // Right after they have noted that they did not get on.
        let checked =
            |e: &Entity| (self.tick + e.id.0).is_multiple_of(super::movement::CHECK_TICKS);
        let held_up = |&i: &usize| checked(&self.entities[i]) && self.gets_nowhere(i);
        let held_up: Vec<usize> = (0..self.entities.len()).filter(held_up).collect();
        for i in held_up {
            let Some(other) = self.meets(i) else {
                continue;
            };
            let enough = self.entities[i].stalled > HAD_ENOUGH;
            let them = &self.entities[other];
            if them.lets_others_past() || enough && them.stalled >= HAD_ENOUGH {
                self.settle_who_waits(i, other, &self.vehicles());
            } else if enough {
                // Not to begin again before the other has had enough too, or
                // they could miss each other every time.
                self.entities[i].stalled = HAD_ENOUGH;
            }
        }
    }

    /// Whoever drives and is wider than a cell. All others can always squeeze
    /// past each other.
    fn drives(&self, i: usize) -> bool {
        let e = &self.entities[i];
        let unit = &self.units[usize::from(e.unit.0)];
        e.berth.is_none() && self.data.unit(unit.kind).steers && self.grid(unit).has_clearance()
    }

    fn gets_nowhere(&self, i: usize) -> bool {
        let e = &self.entities[i];
        e.stalled >= HELD_UP && e.lets_past.0.is_none() && self.drives(i) && self.passes_through(i)
    }

    /// Whether it is on its way to where it was sent. Nobody else backs out, and
    /// nobody backs out for them: whoever holds a place or has stopped to fight
    /// is pushed aside if at all, and goes back there afterwards.
    fn passes_through(&self, i: usize) -> bool {
        let e = &self.entities[i];
        let unit = &self.units[usize::from(e.unit.0)];
        let sent = matches!(
            unit.orders.front(),
            Some(
                Order::Move { .. }
                    | Order::Attack { .. }
                    | Order::FallBack { .. }
                    | Order::Raze { .. },
            )
        );
        let sent = sent || self.goes_along(usize::from(unit.id.0));
        e.goal.is_some() && sent && !unit.halted
    }

    fn side(&self, i: usize) -> PlayerId {
        self.units[usize::from(self.entities[i].unit.0)].owner
    }

    /// Whether the side of one sees the other.
    fn is_seen_from(&self, i: usize, other: usize) -> bool {
        self.is_seen(self.side(i), &self.entities[other])
    }

    /// Where all vehicles are.
    fn vehicles(&self) -> Crowd {
        let mut crowd = Crowd::new(self.terrain.size() as i32);
        for tag in (0..self.entities.len()).filter(|&i| self.drives(i)) {
            crowd.add(Circle {
                tag,
                pos: self.entities[tag].pos,
                radius: self.radius_of(tag),
            });
        }
        crowd
    }

    /// Whom someone stands nose to nose with, neither getting on.
    fn meets(&self, i: usize) -> Option<usize> {
        let me = &self.entities[i];
        let reach = self.radius_of(i) + Fx::from_cm(TOUCHING_CM);
        // Hardly anybody is held up, so there is no need to sort them by place.
        let against = (0..self.entities.len()).filter(|&other| {
            let them = &self.entities[other];
            let way = them.pos - me.pos;
            (them.lets_others_past() || self.gets_nowhere(other))
                && way.length() < reach + self.radius_of(other)
                && way.dot(me.ahead) > Fx::ZERO
                && way.dot(them.ahead) < Fx::ZERO
                && self.is_seen_from(i, other)
                && self.is_seen_from(other, i)
        });
        against.min_by_key(|&other| ((self.entities[other].pos - me.pos).length(), other))
    }

    /// Someone and those of their side behind them who go the same way, from the
    /// first one back.
    fn row(&self, first: usize, vehicles: &Crowd) -> Vec<usize> {
        let mut row = Vec::from([first]);
        let mut looked_at = 0;
        while let Some(&i) = row.get(looked_at) {
            looked_at += 1;
            let me = &self.entities[i];
            let reach = self.radius_of(i) + Fx::from_cm(IN_ROW_CM);
            for other in vehicles.near(me.pos, reach) {
                let them = &self.entities[other.tag];
                let behind = (them.pos - me.pos).dot(me.ahead) < Fx::ZERO;
                let follows = self.side(other.tag) == self.side(first)
                    && self.passes_through(other.tag)
                    && them.lets_past.0.is_none()
                    && them.ahead.dot(me.ahead) > Fx::ZERO;
                if behind && follows && !row.contains(&other.tag) {
                    row.push(other.tag);
                }
            }
        }
        row
    }

    /// Of two that meet, sends one to a place beside the way of the other: the
    /// one with fewer behind it, or else the smaller one, or else the one that is
    /// longer on the map. If it has nowhere to go, the other. So it does not
    /// matter which of them noticed.
    fn settle_who_waits(&mut self, i: usize, other: usize, vehicles: &Crowd) {
        if let Some(waits) = self.entities[other].lets_past.0 {
            // It backs out already. Whoever it backs into has to as well.
            let first = self.entities.binary_search_by_key(&waits.who, |e| e.id);
            if let Some(first) = first.ok().filter(|&f| self.is_seen_from(i, f)) {
                let row = self.row(i, vehicles);
                self.back_out(&row, first, vehicles);
            }
            return;
        }
        let mut rows = [i, other].map(|e| self.row(e, vehicles));
        // Nobody counts whom the others do not see, or it would tell of them.
        rows.sort_by_key(|row| {
            let facing = if row[0] == i { other } else { i };
            let seen = |&&k: &&usize| self.is_seen_from(facing, k);
            let count = row.iter().filter(seen).count();
            (count, self.radius_of(row[0]), row[0])
        });
        let [one, two] = rows;
        for (waits, goes) in [(&one, two[0]), (&two, one[0])] {
            if self.back_out(waits, goes, vehicles) {
                break;
            }
        }
    }

    /// Gives each of a row a place where it is out of the way of who goes
    /// first. Returns whether there is one for the one in front.
    fn back_out(&mut self, row: &[usize], first: usize, vehicles: &Crowd) -> bool {
        let way = self.way_ahead_of(first);
        let mut taken: Vec<Circle> = Vec::new();
        // Of others they know only what is in sight, and not where they go.
        for (tag, e) in self.entities.iter().enumerate() {
            if let Some(waits) = e.lets_past.0
                && self.side(tag) == self.side(row[0])
            {
                taken.push(Circle {
                    tag,
                    pos: waits.at,
                    radius: self.radius_of(tag),
                });
            }
        }
        let mut places = Vec::new();
        // Those furthest back have to go first.
        for &i in row.iter().rev() {
            let place = self.place_beside(i, first, &way, |at, radius| {
                let mut there = vehicles.near(at, radius);
                let mut taken = taken.iter();
                there
                    .all(|c| c.tag == first || row.contains(&c.tag) || !self.is_seen_from(i, c.tag))
                    && taken.all(|c| c.tag == i || (c.pos - at).length() >= c.radius + radius)
            });
            if let Some(at) = place {
                taken.push(Circle {
                    tag: i,
                    pos: at,
                    radius: self.radius_of(i),
                });
                places.push((i, at));
            }
        }
        if places.last().is_none_or(|&(i, _)| i != row[0]) {
            return false;
        }
        let Entity { id: who, unit, .. } = self.entities[first];
        for (i, at) in places {
            self.entities[i].wait_for(Some(LetsPast { who, unit, at }));
        }
        let first = &mut self.entities[first];
        (first.stalled, first.left) = (0, Fx::MAX);
        true
    }

    /// The nearest place, by the way there, where someone does not stand in the
    /// way of another. That way must not lead through the other.
    fn place_beside(
        &self,
        i: usize,
        other: usize,
        way: &[Vec2],
        free: impl Fn(Vec2, Fx) -> bool,
    ) -> Option<Vec2> {
        let me = &self.entities[i];
        let grid = self.grid(&self.units[usize::from(me.unit.0)]);
        let radius = self.radius_of(i);
        let both = radius + self.radius_of(other);
        let mut in_the_way = alloc::vec![false; (grid.size() * grid.size()) as usize];
        for &at in way {
            grid.each_within(at, both + Fx::from_cm(TO_SPARE_CM), |cell| {
                in_the_way[cell as usize] = true;
            });
        }
        let there = self.entities[other].pos;
        let mut through = Vec::new();
        grid.each_within(there, both - Fx::from_cm(TO_SPARE_CM), |cell| {
            through.push(cell)
        });
        let start = grid.cell_at(me.pos);
        let right = |cell: Cell| {
            !in_the_way[cell as usize] && !grid.trapped(cell) && free(grid.centre(cell), radius)
        };
        let place = grid.nearest_by_way(start, MOST_CELLS, |c| !through.contains(&c), right)?;
        Some(grid.centre(place))
    }

    /// Points along the way that someone is about to drive.
    fn way_ahead_of(&self, i: usize) -> Vec<Vec2> {
        let e = &self.entities[i];
        let unit = &self.units[usize::from(e.unit.0)];
        let grid = self.grid(unit);
        let step = Fx::from_cm(50);
        let view = unit.route.and_then(|key| self.flows.view(key));
        let mut way = Vec::from([e.pos]);
        let mut pos = e.pos;
        for _ in 0..LOOK_AHEAD {
            let on = view.and_then(|view| view.direction(grid, grid.cell_at(pos)));
            let ahead = match (on, e.goal) {
                (Some(on), _) if on != Vec2::ZERO => on,
                (_, Some(goal)) => (goal - pos).with_length(Fx::from_int(1)),
                _ => break,
            };
            pos = grid.slide(pos, ahead * step, Fx::ZERO, ahead).0;
            way.push(pos);
        }
        way
    }

    /// Whom someone who lets others past waits for now. Nobody once they are
    /// all past, or if waiting is no use. For someone out of sight they wait as
    /// long as their side remembers where that was.
    fn still_waits(&self, i: usize, waits: LetsPast) -> Option<LetsPast> {
        let me = &self.entities[i];
        if me.goal.is_none() || me.stalled >= HOPELESS {
            return None;
        }
        let first = self.entities.binary_search_by_key(&waits.who, |e| e.id);
        let Some(first) = first.ok().filter(|&f| self.is_seen_from(i, f)) else {
            let by = self.side(i);
            let place = self.known_place(by, waits.unit);
            return place
                .filter(|_| !self.sees_unit(by, waits.unit))
                .map(|_| waits);
        };
        let goes = &self.entities[first];
        let gives_up = goes.goal.is_none()
            || goes.stalled >= HOPELESS
            || goes.berth.is_some()
            || goes.lets_past.0.is_some();
        if gives_up {
            return None;
        }
        if !self.is_past(first, i) {
            return Some(waits);
        }
        // Those right behind it get past as well.
        let row = self.row(first, &self.vehicles());
        let mut row = row.into_iter();
        let next = row.find(|&k| self.is_seen_from(i, k) && !self.is_past(k, i))?;
        let Entity { id: who, unit, .. } = self.entities[next];
        Some(LetsPast { who, unit, ..waits })
    }

    /// Whether one that drives somewhere has less far to go than it would have
    /// from where another waits.
    fn is_past(&self, goes: usize, waits: usize) -> bool {
        let (them, me) = (&self.entities[goes], &self.entities[waits]);
        let unit = &self.units[usize::from(them.unit.0)];
        let grid = self.grid(unit);
        let time = |at: Vec2| {
            let view = unit.route.and_then(|key| self.flows.view(key))?;
            view.time(grid.cell_at(at))
        };
        match (time(them.pos), time(me.pos)) {
            (Some(theirs), Some(mine)) => theirs < mine,
            _ => (me.pos - them.pos).dot(them.ahead) < Fx::ZERO,
        }
    }
}

impl Entity {
    /// Sends it out of somebody's way, or lets it go on.
    fn wait_for(&mut self, waits: Option<LetsPast>) {
        self.lets_past = Added(waits);
        self.gear = None;
        self.detour.clear();
        self.detour_from = 0;
        self.left = Fx::MAX;
        self.stalled = 0;
    }

    pub(super) fn lets_others_past(&self) -> bool {
        self.lets_past.0.is_some()
    }

    /// Whether it is on its way to somewhere else than where its unit's route
    /// leads.
    pub(super) fn leaves_route(&self) -> bool {
        self.makes_way() || self.lets_others_past() || self.is_dodging()
    }

    /// Where it drives or walks to now.
    pub(super) fn heads_for(&self) -> Option<Vec2> {
        if let Some(away) = self.dodges.0 {
            return Some(away.at);
        }
        self.goal
            .map(|goal| self.lets_past.0.map_or(goal, |waits| waits.at))
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::{run, spawn};
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;

    const SOUTH: [i32; 2] = [6_450, 11_500];
    const NORTH: [i32; 2] = [6_450, 1_500];

    fn on(terrain: Terrain) -> World {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        w
    }

    /// Two halves of a map, and a lane of 30 m between them in which only one
    /// vehicle fits beside the walls.
    fn lane() -> Terrain {
        let mut terrain = Terrain::flat(128);
        for x in (0..128).filter(|x| !(63..66).contains(x)) {
            for z in 50..80 {
                terrain.build_wall(x, z, 300);
            }
        }
        terrain
    }

    fn send(w: &mut World, player: u8, units: &[UnitId], to_cm: [i32; 2]) {
        let action = Action::Move {
            units: units.to_vec(),
            to_cm,
            queue: false,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    /// A row of vehicles in front of an end of the lane.
    fn row(w: &mut World, player: u8, kind: &str, count: i32, z: i32, back: i32) -> Vec<UnitId> {
        let places = (0..count).map(|i| [6_450, z + back * i * 600]);
        places.map(|at| spawn(w, player, kind, at)).collect()
    }

    fn are_there(w: &World, units: &[UnitId], at: [i32; 2]) -> bool {
        let mut members = w.entities().iter().filter(|e| units.contains(&e.unit));
        units.iter().all(|&u| w.unit_is_idle(u))
            && members.all(|e| (e.pos - Vec2::from_cm(at)).length() < Fx::from_int(25))
    }

    /// Two rows of trucks that have met in the lane. None of them gets on.
    fn nose_to_nose(many: i32, few: i32) -> World {
        let mut w = on(lane());
        let down = row(&mut w, 0, "truck", many, 6_250, -1);
        let up = row(&mut w, 1, "truck", few, 6_550, 1);
        send(&mut w, 0, &down, SOUTH);
        send(&mut w, 1, &up, NORTH);
        for (i, e) in w.entities.iter_mut().enumerate() {
            let (first, back) = if (i as i32) < many {
                (6_250, -300)
            } else {
                (6_550 - 300 * many, 300)
            };
            e.pos = Vec2::from_cm([6_450, first + back * i as i32]);
        }
        run(&mut w, 10);
        assert!(waiting(&w).is_empty());
        for e in &mut w.entities {
            e.stalled = super::HELD_UP;
        }
        w
    }

    /// Who lets others past at the moment.
    fn waiting(w: &World) -> Vec<usize> {
        let waits = |&i: &usize| w.entities[i].lets_past.0.is_some();
        (0..w.entities.len()).filter(waits).collect()
    }

    #[test]
    fn vehicles_that_meet_where_only_one_fits_get_past_each_other() {
        let mut stuck = Vec::new();
        for (north, south, owner) in [
            ("truck", "truck", 0),
            ("truck", "truck", 1),
            ("tank", "truck", 1),
            ("tank", "tank", 0),
        ] {
            for (many, few) in [(1, 1), (3, 1), (2, 4), (4, 4)] {
                // How much later those from the south get there.
                for later in [0, 600] {
                    let mut w = on(lane());
                    let down = row(&mut w, 0, north, many, 4_600, -1);
                    let up = row(&mut w, owner, south, few, 8_400 + later, 1);
                    send(&mut w, 0, &down, SOUTH);
                    send(&mut w, owner, &up, NORTH);
                    let there = |w: &World| are_there(w, &down, SOUTH) && are_there(w, &up, NORTH);
                    while !there(&w) && w.tick() < 2_400 {
                        run(&mut w, 20);
                    }
                    if !there(&w) {
                        stuck.push((north, south, owner, many, few, later));
                    }
                }
            }
        }
        assert_eq!(stuck, []);
    }

    #[test]
    fn two_that_were_held_up_at_different_times_do_not_miss_each_other() {
        let w = nose_to_nose(1, 1);
        for first in 0..10 {
            for second in 0..10 {
                let mut w = w.clone();
                w.entities[0].stalled = first;
                w.entities[1].stalled = second;
                let settled = (0..500).any(|_| {
                    w.step();
                    !waiting(&w).is_empty()
                });
                assert!(settled, "after {first} and {second} checks");
            }
        }
    }

    #[test]
    fn it_does_not_matter_which_of_the_two_notices() {
        let w = nose_to_nose(1, 1);
        let settled = [(0, 1), (1, 0)].map(|(i, other)| {
            let mut w = w.clone();
            w.settle_who_waits(i, other, &w.vehicles());
            assert_eq!(waiting(&w), [0]);
            state_hash(&w)
        });
        assert_eq!(settled[0], settled[1]);
    }

    #[test]
    fn the_shorter_row_backs_out_with_everybody_in_it() {
        for (many, few, waits) in [(2, 1, 2..3), (3, 2, 3..5), (2, 3, 0..2), (4, 4, 0..4)] {
            let mut w = nose_to_nose(many, few);
            w.settle_who_waits(0, many as usize, &w.vehicles());
            assert_eq!(waiting(&w), waits.collect::<Vec<_>>(), "{many} and {few}");
            let places: Vec<Vec2> = waiting(&w)
                .into_iter()
                .filter_map(|i| w.entities[i].heads_for())
                .collect();
            for (i, a) in places.iter().enumerate() {
                assert!((a.x - Fx::from_cm(6_450)).max(Fx::from_cm(6_450) - a.x) > Fx::from_int(3));
                assert!(
                    places[..i]
                        .iter()
                        .all(|b| (*a - *b).length() >= Fx::from_int(3))
                );
            }
        }
    }

    #[test]
    fn whoever_holds_a_place_or_fights_is_not_met_like_that() {
        let met = |w: &World| w.meets(1);
        assert_eq!(met(&nose_to_nose(1, 1)), Some(0));
        // This one was pushed off its place, and is on its way back there.
        let mut w = nose_to_nose(1, 1);
        w.units[0].orders.clear();
        assert_eq!(met(&w), None);
        // And this one has stopped to fight.
        let mut w = nose_to_nose(1, 1);
        w.units[0].halted = true;
        assert_eq!(met(&w), None);
    }

    #[test]
    fn whoever_stands_in_the_lane_is_pushed_along_as_ever() {
        for owner in [0, 1] {
            let mut w = on(lane());
            row(&mut w, owner, "tank", 1, 6_500, 1);
            let truck = row(&mut w, 0, "truck", 1, 4_600, -1);
            send(&mut w, 0, &truck, SOUTH);
            for _ in 0..900 {
                w.step();
                assert!(waiting(&w).is_empty());
            }
            assert!(are_there(&w, &truck, SOUTH), "{owner}");
        }
    }

    /// Where the first of two trucks waits that have met in the lane, with an
    /// enemy tank somewhere if there is one.
    fn waits_at(fog: bool, tank: Option<[i32; 2]>) -> Vec2 {
        let mut w = nose_to_nose(1, 1);
        if let Some(at) = tank {
            spawn(&mut w, 1, "tank", at);
        }
        if fog {
            w.raise_fog();
            let hidden = w.entities.get(2).map(|e| w.is_seen(PlayerId(0), e));
            assert_eq!(hidden, tank.map(|_| false));
        }
        w.settle_who_waits(0, 1, &w.vehicles());
        w.entities[0].lets_past.0.expect("it waits").at
    }

    #[test]
    fn whoever_backs_out_does_not_know_of_enemies_out_of_sight() {
        let place = waits_at(true, None);
        assert_eq!(waits_at(false, None), place);
        assert_ne!(waits_at(false, Some(place.to_cm())), place);
        assert_eq!(waits_at(true, Some(place.to_cm())), place);
    }

    #[test]
    fn whoever_the_others_do_not_see_does_not_count_in_a_row() {
        for fog in [false, true] {
            let mut w = nose_to_nose(2, 1);
            // The second one stands round the corner.
            let places = [[6_450, 5_050], [6_800, 4_850], [6_450, 5_400]];
            for (e, at) in w.entities.iter_mut().zip(places) {
                e.pos = Vec2::from_cm(at);
            }
            if fog {
                w.raise_fog();
                assert!(!w.is_seen(PlayerId(1), &w.entities[1]));
            }
            w.settle_who_waits(0, 2, &w.vehicles());
            let waits = if fog { vec![0, 1] } else { vec![2] };
            assert_eq!(waiting(&w), waits);
        }
    }

    #[test]
    fn whoever_waits_for_an_enemy_goes_by_what_its_side_remembers() {
        let mut w = nose_to_nose(1, 1);
        w.raise_fog();
        w.settle_who_waits(0, 1, &w.vehicles());
        // Out there it does not see into the lane.
        w.entities[0].pos = w.entities[0].lets_past.0.unwrap().at;
        run(&mut w, 15);
        assert!(!w.is_seen(PlayerId(0), &w.entities[1]));
        w.kill(UnitId(1));
        run(&mut w, 100);
        assert_eq!(waiting(&w), [0], "nobody saw that one die");
        run(&mut w, crate::world::watch::MEMORY_TICKS);
        assert!(waiting(&w).is_empty());
    }

    #[test]
    fn a_group_does_not_wait_for_whoever_lets_others_past() {
        let mut w = nose_to_nose(1, 1);
        let ahead = spawn(&mut w, 0, "truck", [2_000, 6_000]);
        let units = vec![UnitId(0), ahead];
        let action = Action::Move {
            units,
            to_cm: SOUTH,
            queue: false,
            attack: false,
            towards_cm: None,
            together: true,
        };
        assert!(w.apply(PlayerId(0), &action));
        w.step();
        assert!(w.paces().iter().any(Option::is_some));
        w.entities[0].stalled = super::HELD_UP;
        w.settle_who_waits(0, 1, &w.vehicles());
        assert_eq!(waiting(&w), [0]);
        assert!(w.paces().iter().all(Option::is_none));
    }

    #[test]
    fn a_new_order_ends_the_waiting() {
        let mut w = nose_to_nose(1, 1);
        w.settle_who_waits(0, 1, &w.vehicles());
        send(&mut w, 0, &[UnitId(0)], [6_450, 3_000]);
        assert!(waiting(&w).is_empty());
        run(&mut w, 400);
        assert!(are_there(&w, &[UnitId(0)], [6_450, 3_000]));
    }
}
