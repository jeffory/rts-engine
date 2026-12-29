//! How fast those go who were sent somewhere together, so that they stay
//! together on the way and get there at the same time.
//!
//! Nobody leads and nothing is remembered. In every tick, each group looks at
//! how far everybody still has to go. They go as fast as the slowest of them
//! can, those who have less far to go than the others a little slower, and
//! those who have further a little faster if they can. Before they tear
//! something down, those in front stop until the others are there.

use super::driving::Gear;
use super::movement::metres;
use super::{Entity, Order, Unit, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::StructureId;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

/// Someone this much further from the end than the middle of the group goes
/// twice as fast as the group, if they can.
const CATCH_UP_CM: i32 = 2_000;
/// Those ahead do not go slower than this share of the group's speed. So they
/// never stand about in the way of those who are to catch up.
const WAITING_PERCENT: i32 = 50;
/// Whoever is this far behind everybody else is not waited for.
const LOST_CM: i32 = 6_000;
/// Nor are those who have not got any nearer for so many seconds.
const STUCK_AFTER: u8 = 2;
/// Those who are to tear something down wait for the others this far from its
/// walls. No building shoots further than 60 m.
const LAST_STRETCH_CM: i32 = 6_500;
/// Whoever is closer than that by more than this does not wait any more.
const TOO_CLOSE_CM: i32 = 2_000;
/// They go on once the last of them is no further behind than this.
const NEARLY_THERE_CM: i32 = 1_200;
/// Nobody stands still to wait for so long after one of them was shot at.
const SHOT_AT_TICKS: u32 = 60;
/// Whatever is further away than this counts as so far away. More of it would
/// be too much for the numbers here.
const FAR_M: i32 = 8_000;

/// A unit on its way to where its group was sent.
struct Marcher {
    group: u32,
    /// How far it still has to go.
    left: Fx,
    unit: usize,
    /// As fast as it can go.
    speed: Fx,
    /// It has yet to get to some other point first.
    later: bool,
    /// What it is to tear down there.
    razes: Option<StructureId>,
}

/// How a unit goes because of the others in its group.
#[derive(Clone, Copy)]
pub(super) struct Pace {
    pub(super) speed: Fx,
    /// Its members do not start on the last stretch to this yet.
    waits_at: Option<StructureId>,
}

impl Order {
    /// Whether it is a march, which some units can be sent on together, and the
    /// number of those who were.
    fn march(&self) -> Option<Added<u32>> {
        match self {
            Order::Move { group, .. } | Order::Raze { group, .. } => Some(*group),
            _ => None,
        }
    }

    fn razes(&self) -> Option<StructureId> {
        match self {
            Order::Raze { structure, .. } => Some(*structure),
            _ => None,
        }
    }
}

impl World {
    /// A number for units that are about to be sent somewhere together. One
    /// alone needs none.
    pub(super) fn new_group(&mut self, units: &[usize], together: bool) -> Added<u32> {
        if together && units.len() > 1 {
            self.groups = Added(Some(self.groups.0.map_or(0, |last| last + 1)));
            self.groups
        } else {
            Added(None)
        }
    }

    /// How each unit goes because of the others in its group.
    pub(super) fn paces(&self) -> Vec<Option<Pace>> {
        let mut paces = alloc::vec![None; self.units.len()];
        let mut marchers = self.marchers();
        marchers.sort_unstable_by_key(|m| (m.group, m.left, m.unit));
        let close = |a: &Marcher, b: &Marcher| {
            a.group == b.group && b.left - a.left <= Fx::from_cm(LOST_CM)
        };
        for party in marchers.chunk_by(close) {
            let [first, .., last] = party else { continue };
            let middle = first.left + (last.left - first.left) / Fx::from_int(2);
            let speed = party.iter().map(|m| m.speed).min().unwrap_or(first.speed);
            let razed = party.iter().find_map(|m| m.razes);
            let waits_at = razed.filter(|&id| self.has_late_ones(party, id));
            for m in party.iter().filter(|m| !m.later) {
                let share = Fx::from_int(1) + (m.left - middle) / Fx::from_cm(CATCH_UP_CM);
                paces[m.unit] = Some(Pace {
                    speed: speed * share.max(Fx::from_cm(WAITING_PERCENT)),
                    waits_at,
                });
            }
        }
        paces
    }

    /// Everybody who counts in a group, in no order.
    fn marchers(&self) -> Vec<Marcher> {
        let mut marchers: Vec<Marcher> = Vec::new();
        if self.groups.0.is_none() {
            return marchers;
        }
        let razed = self.razed_behind_a_leader();
        for (i, unit) in self.units.iter().enumerate() {
            if let Some(Added(Some(group))) = unit.orders.front().and_then(Order::march)
                && !self.falls_out(unit)
            {
                let razes = unit.orders.front().and_then(Order::razes);
                let goes_along = razed.get(&group).filter(|_| razes.is_none());
                marchers.push(Marcher {
                    group,
                    left: self.left_to_go(unit, goes_along.copied()),
                    unit: i,
                    speed: self.top_speed(unit),
                    later: false,
                    razes,
                });
            }
        }
        // Those who still have to get to another point first are behind.
        let going = marchers.len();
        for (i, unit) in self.units.iter().enumerate() {
            if unit.orders.len() < 2 || self.falls_out(unit) {
                continue;
            }
            let mut left = self.left_to_go(unit, None);
            for (last, order) in unit.orders.iter().zip(unit.orders.iter().skip(1)) {
                let Some(group) = order.march() else {
                    break;
                };
                let (Some(from), Some(to)) = (
                    self.target(unit.owner, last),
                    self.target(unit.owner, order),
                ) else {
                    break;
                };
                let razed = group.0.and_then(|group| razed.get(&group));
                let goes_along = razed.filter(|_| order.razes().is_none());
                let to = goes_along
                    .and_then(|&id| self.nearest_wall(id, from))
                    .unwrap_or(to);
                let ahead = group
                    .0
                    .and_then(|group| marchers[..going].iter().find(|m| m.group == group));
                // Whoever is there already knows the way from that point.
                let way = ahead.and_then(|m| self.way_from(&self.units[m.unit], from, to));
                left += way.unwrap_or((to - from).length());
                if left > Fx::from_int(FAR_M) {
                    break;
                }
                if let Some(&Marcher { group, .. }) = ahead {
                    marchers.push(Marcher {
                        group,
                        left,
                        unit: i,
                        speed: self.top_speed(unit),
                        later: true,
                        razes: order.razes(),
                    });
                }
            }
        }
        marchers
    }

    /// What the groups are to tear down in which somebody walks ahead to do it.
    fn razed_behind_a_leader(&self) -> BTreeMap<u32, StructureId> {
        let leads = |unit: &&Unit| self.data.unit(unit.kind).leads.0 > Fx::ZERO;
        let orders = self
            .units
            .iter()
            .filter(leads)
            .flat_map(|unit| &unit.orders);
        let razed = orders.filter_map(|order| Some((order.march()?.0?, order.razes()?)));
        razed.collect()
    }

    fn nearest_wall(&self, id: StructureId, from: Vec2) -> Option<Vec2> {
        let s = self.structure_or_ruin(id)?;
        Some(s.site.edge(self.data.structure(s.kind), from, Fx::ZERO))
    }

    /// Whether those in front should wait for somebody before they go up to what
    /// they are to tear down.
    fn has_late_ones(&self, party: &[Marcher], id: StructureId) -> bool {
        let there = Fx::from_cm(LAST_STRETCH_CM + NEARLY_THERE_CM);
        let lost = Fx::from_cm(LAST_STRETCH_CM + LOST_CM);
        let late = |e: &Entity| {
            let far = self.away_from_walls(id, e.pos);
            let comes = e.goal.is_some() && e.stalled < STUCK_AFTER;
            comes && far.is_some_and(|far| far > there && far <= lost)
        };
        !party.iter().any(|m| self.was_shot_at(m.unit))
            && party.iter().any(|m| {
                let mut members = self.units[m.unit].members.iter();
                let on_the_way = m.later && m.left > there;
                on_the_way || !m.later && members.any(|&e| late(&self.entities[self.index_of(e)]))
            })
    }

    fn away_from_walls(&self, id: StructureId, at: Vec2) -> Option<Fx> {
        let s = self.structure_or_ruin(id)?;
        Some(s.site.distance(self.data.structure(s.kind), at))
    }

    /// Whether somebody stands still until the others are there. The rest of the
    /// unit goes on up to the same line.
    pub(super) fn waits(&self, pace: Option<Pace>, at: Vec2) -> bool {
        let far = pace.and_then(|pace| self.away_from_walls(pace.waits_at?, at));
        let line = LAST_STRETCH_CM - TOO_CLOSE_CM..=LAST_STRETCH_CM;
        far.is_some_and(|far| line.contains(&far.to_cm()))
    }

    /// The units that wait for others now, with at least half of their members.
    pub(crate) fn who_waits(&self) -> Vec<bool> {
        let waits = |(unit, pace): (&Unit, Option<Pace>)| {
            let members = unit.members.iter();
            let stand = |&&e: &&_| self.waits(pace, self.entities[self.index_of(e)].pos);
            pace.is_some() && members.filter(stand).count() * 2 >= unit.members.len()
        };
        self.units.iter().zip(self.paces()).map(waits).collect()
    }

    fn was_shot_at(&self, unit: usize) -> bool {
        let fired_on = self.units[unit].fired_on;
        fired_on > 0 && fired_on + SHOT_AT_TICKS > self.tick
    }

    /// Whether one of two leads a group, and the other goes along with it.
    pub(super) fn leads(&self, one: usize, other: usize) -> bool {
        let unit = |e: usize| &self.units[usize::from(self.entities[e].unit.0)];
        let ahead = |e: usize| self.data.unit(unit(e).kind).leads.0 > Fx::ZERO;
        let group = |e: usize| unit(e).orders.front().and_then(Order::march)?.0;
        ahead(one) && !ahead(other) && group(one).is_some() && group(one) == group(other)
    }

    /// Whether a unit is not on its way, or cannot keep up now. Nobody waits
    /// for it then, and it is on its own until it can go on.
    pub(super) fn falls_out(&self, unit: &Unit) -> bool {
        let on_its_way = unit.orders.front().is_some_and(|o| o.march().is_some());
        let charges = unit.assault.0.is_some();
        if !on_its_way || unit.members.is_empty() || unit.halted || unit.pinned || charges {
            return true;
        }
        let mut members = unit
            .members
            .iter()
            .map(|&m| &self.entities[self.index_of(m)]);
        members
            .clone()
            .any(|e| e.berth.is_some() || e.lets_others_past())
            || members.all(|e| e.goal.is_none() || e.stalled >= STUCK_AFTER)
    }

    /// As fast as a unit can go, the way round that it goes.
    fn top_speed(&self, unit: &Unit) -> Fx {
        let kind = self.data.unit(unit.kind);
        let leader = &self.entities[self.index_of(unit.members[0])];
        match leader.gear {
            Some(Gear::Back) => kind.reverse_per_tick,
            _ => kind.speed_per_tick,
        }
    }

    /// How far a unit still has to go to its places, on average. Whoever leads
    /// counts as further back, so that the others let it get ahead. Those who only
    /// go along with a leader count how far it is to the walls that it tears down,
    /// and not to where they stop themselves. They would be so much further behind
    /// all the way.
    fn left_to_go(&self, unit: &Unit, goes_along: Option<StructureId>) -> Fx {
        let count = Fx::from_int(unit.members.len() as i32);
        let leads = self.data.unit(unit.kind).leads.0;
        let members = unit
            .members
            .iter()
            .map(|&m| &self.entities[self.index_of(m)]);
        let left = members.filter_map(|e| {
            let goal = e.goal?;
            let walls = goes_along.and_then(|id| self.nearest_wall(id, e.pos));
            let goal = walls.unwrap_or(goal);
            let way = self.way_from(unit, e.pos, goal);
            Some(way.unwrap_or((goal - e.pos).length()) / count)
        });
        left.fold(leads, |sum, left| sum + left)
    }

    /// How far it is from some point to a place at the end of a unit's route.
    /// Nothing if that is not known there yet.
    pub(super) fn way_from(&self, unit: &Unit, from: Vec2, to: Vec2) -> Option<Fx> {
        let (key, hub) = unit.route.map(|key| (key, key.1))?;
        let grid = self.grid(unit);
        let time = self.flows.view(key)?.time(grid.cell_at(from))?;
        let hub = grid.centre(hub);
        // The route goes to the middle of all places. Without a bend, this is
        // exactly how far it is.
        let way = metres(time) + (to - from).length() - (hub - from).length();
        Some(way.clamp(Fx::ZERO, Fx::from_int(FAR_M)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::{enter, hut, run, spawn, until};
    use crate::world::guns::READY;
    use alloc::vec;

    /// Where most of these set off for.
    const SOUTH: [i32; 2] = [6_400, 11_500];

    /// Nobody shoots here.
    fn on(terrain: Terrain) -> World {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        w
    }

    /// A line of units from west to east in the north of a flat map.
    fn line(kinds: &[&str]) -> (World, Vec<UnitId>) {
        let mut w = on(Terrain::flat(128));
        let units = row(&mut w, kinds, 1_500);
        (w, units)
    }

    fn row(w: &mut World, kinds: &[&str], z: i32) -> Vec<UnitId> {
        let west = 6_400 - 400 * (kinds.len() as i32 - 1);
        let places = (0..).map(|i| [west + 800 * i, z]);
        let each = kinds.iter().zip(places);
        each.map(|(kind, at)| spawn(w, 0, kind, at)).collect()
    }

    #[derive(Clone, Copy, Default)]
    struct How {
        queue: bool,
        attack: bool,
        alone: bool,
    }

    fn send(w: &mut World, units: &[UnitId], to_cm: [i32; 2], how: How) {
        let action = Action::Move {
            units: units.to_vec(),
            to_cm,
            queue: how.queue,
            attack: how.attack,
            towards_cm: None,
            together: !how.alone,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    fn together(w: &mut World, units: &[UnitId], to_cm: [i32; 2]) {
        send(w, units, to_cm, How::default());
    }

    /// The middle of a unit.
    fn at(w: &World, unit: UnitId) -> Vec2 {
        let mine = || w.entities().iter().filter(|e| e.unit == unit);
        let count = Fx::from_int(mine().count() as i32);
        mine().fold(Vec2::ZERO, |sum, e| {
            sum + Vec2::new(e.pos.x / count, e.pos.z / count)
        })
    }

    /// The most metres that one of these is south of another.
    fn depth(w: &World, units: &[UnitId]) -> i32 {
        let z = || units.iter().map(|&u| at(w, u).z);
        (z().max().unwrap() - z().min().unwrap()).to_cm() / 100
    }

    /// Centimetres that a unit covers in the next second.
    fn speed(w: &mut World, unit: UnitId) -> i32 {
        let before = at(w, unit);
        run(w, 20);
        (at(w, unit) - before).length().to_cm()
    }

    /// Runs until all of these have nothing more to do. Returns the tick at
    /// which each of them was there.
    fn arrivals(w: &mut World, units: &[UnitId], limit: u32) -> Vec<u32> {
        let mut there = vec![0; units.len()];
        for tick in 1..=limit {
            w.step();
            for (i, &unit) in units.iter().enumerate() {
                if there[i] == 0 && w.unit_is_idle(unit) {
                    there[i] = tick;
                }
            }
            if there.iter().all(|&t| t > 0) {
                return there;
            }
        }
        panic!("not all there after {limit} ticks: {there:?}");
    }

    fn spread(ticks: &[u32]) -> u32 {
        ticks.iter().max().unwrap() - ticks.iter().min().unwrap()
    }

    const MIXED: [&str; 4] = ["truck", "squad", "gunners", "tank"];

    #[test]
    fn a_mixed_group_stays_together_and_arrives_together() {
        for attack in [false, true] {
            let (mut w, units) = line(&MIXED);
            let how = How {
                attack,
                ..How::default()
            };
            send(&mut w, &units, SOUTH, how);
            // Two rows of two at the end, so one row may be that far ahead.
            for _ in 0..300 {
                w.step();
                assert!(
                    depth(&w, &units) < 11,
                    "{} at {}",
                    depth(&w, &units),
                    w.tick()
                );
            }
            // 100 m at 4 m/s, and not a second longer than the squad needs.
            let ticks = 300 + arrivals(&mut w, &units, 300).into_iter().max().unwrap();
            let (mut w, units) = line(&["squad"]);
            together(&mut w, &units, SOUTH);
            let alone = arrivals(&mut w, &units, 600)[0];
            assert!(
                ticks < alone + 60,
                "{ticks} ticks, and {alone} for the slowest"
            );
        }
    }

    #[test]
    fn a_mixed_group_gets_there_within_two_seconds() {
        let (mut w, units) = line(&MIXED);
        together(&mut w, &units, SOUTH);
        let ticks = arrivals(&mut w, &units, 700);
        assert!(spread(&ticks) <= 40, "{ticks:?}");
    }

    #[test]
    fn whoever_leads_gets_ahead_of_the_others_and_no_further() {
        for behind in [0, 1_200] {
            let tank = r#""tank": { "leads_cm": 900,"#;
            let data = DATA.replacen(r#""tank": {"#, tank, 1);
            let data = GameData::from_json(&data).unwrap();
            let mut w = World::new(data, Terrain::flat(256), 1);
            w.declare_truce();
            let mut units = row(&mut w, &["beasts", "beasts", "squad"], 4_000);
            units.push(spawn(&mut w, 0, "tank", [7_600, 4_000 - behind]));
            together(&mut w, &units, [6_400, 22_000]);
            let ahead = |w: &World| {
                let others = units[..3].iter().map(|&u| at(w, u).z).max().unwrap();
                (at(w, units[3]).z - others).to_cm()
            };
            run(&mut w, 400);
            for _ in 0..300 {
                w.step();
                let ahead = ahead(&w);
                assert!((400..1_100).contains(&ahead), "{ahead} at {}", w.tick());
            }
            let ticks = arrivals(&mut w, &units, 600);
            assert!(spread(&ticks) <= 60, "{ticks:?}");
        }
    }

    #[test]
    fn told_to_go_alone_each_is_as_fast_as_it_can_be() {
        let (mut w, units) = line(&MIXED);
        let alone = How {
            alone: true,
            ..How::default()
        };
        send(&mut w, &units, SOUTH, alone);
        let ticks = arrivals(&mut w, &units, 700);
        assert!(ticks[0] < 260 && ticks[3] < 480, "{ticks:?}");
        assert!(ticks[1] > 480 && ticks[2] > 480, "{ticks:?}");
    }

    #[test]
    fn the_second_time_alone_ends_the_march_together() {
        for queue in [false, true] {
            let (mut w, units) = line(&MIXED);
            let how = How {
                queue,
                ..How::default()
            };
            send(&mut w, &units, SOUTH, how);
            run(&mut w, 60);
            assert!(speed(&mut w, units[0]) < 450);
            let orders = w.units[0].orders.len();
            send(&mut w, &units, SOUTH, How { alone: true, ..how });
            assert_eq!(w.units[0].orders.len(), orders, "it goes there once");
            run(&mut w, 60);
            assert!(speed(&mut w, units[0]) > 950);
        }
    }

    /// A wall with a way round its western end only, which the two in the west
    /// are much closer to.
    fn corner() -> Terrain {
        let mut terrain = Terrain::flat(128);
        for x in 40..128 {
            for z in 60..63 {
                terrain.build_wall(x, z, 300);
            }
        }
        terrain
    }

    #[test]
    fn those_ahead_wait_when_a_corner_opens_a_gap() {
        let mut w = on(corner());
        let kinds = ["truck", "tank", "squad", "gunners"];
        let units = row(&mut w, &kinds, 3_000);
        together(&mut w, &units, [9_000, 11_000]);
        let mut widest = 0;
        let ticks = {
            let mut there = vec![0; 4];
            while there.contains(&0) {
                w.step();
                assert!(w.tick() < 1_200, "{there:?}");
                for (i, &unit) in units.iter().enumerate() {
                    if there[i] == 0 && w.unit_is_idle(unit) {
                        there[i] = w.tick();
                    }
                }
                let far = |a, b| (at(&w, a) - at(&w, b)).length().to_cm() / 100;
                let ways = units
                    .iter()
                    .flat_map(|&a| units.iter().map(move |&b| (a, b)));
                if w.tick() > 400 {
                    widest = widest.max(ways.map(|(a, b)| far(a, b)).max().unwrap());
                }
            }
            there
        };
        assert!(spread(&ticks) <= 60, "{ticks:?}");
        assert!(widest < 25, "{widest} m apart");
    }

    #[test]
    fn a_gap_is_closed_long_before_the_end() {
        let (mut w, units) = line(&["squad", "squad", "truck"]);
        together(&mut w, &units, SOUTH);
        run(&mut w, 60);
        for e in w.entities.iter_mut().filter(|e| e.unit == units[0]) {
            e.pos.z -= Fx::from_int(12);
            // As if it had got no further so far.
            e.left = Fx::MAX;
        }
        let apart = |w: &World| (at(w, units[1]).z - at(w, units[0]).z).to_cm();
        let before = apart(&w);
        assert!(before > 1_100, "{before}");
        // The others slow down, but nobody is left standing about.
        run(&mut w, 40);
        for &unit in &units[1..] {
            let speed = speed(&mut w, unit);
            assert!((180..380).contains(&speed), "{speed}");
        }
        run(&mut w, 200);
        assert!(apart(&w) < before - 700, "{} from {before}", apart(&w));
    }

    #[test]
    fn those_far_ahead_go_on_at_half_the_speed_and_do_not_count_as_stuck() {
        // The squads are so slow that the truck hardly seems to move.
        let data = DATA.replace(r#""speed_cm_s": 400"#, r#""speed_cm_s": 200"#);
        assert_ne!(data, DATA);
        let mut w = World::new(GameData::from_json(&data).unwrap(), Terrain::flat(256), 1);
        w.declare_truce();
        let ahead = row(&mut w, &["squad", "truck"], 6_000);
        let behind = spawn(&mut w, 0, "squad", [6_400, 1_000]);
        together(&mut w, &[ahead[0], ahead[1], behind], [6_400, 24_000]);
        run(&mut w, 60);
        for &unit in &ahead {
            let speed = speed(&mut w, unit);
            assert!((85..125).contains(&speed), "{speed}");
        }
        for _ in 0..200 {
            w.step();
            assert!(w.entities().iter().all(|e| e.stalled < STUCK_AFTER));
        }
    }

    #[test]
    fn whoever_is_still_on_the_way_to_an_earlier_point_is_behind() {
        let mut w = on(Terrain::flat(256));
        let truck = spawn(&mut w, 0, "truck", [6_400, 3_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_000]);
        together(&mut w, &[truck, squad], [6_400, 5_000]);
        let queued = How {
            queue: true,
            ..How::default()
        };
        send(&mut w, &[truck, squad], [6_400, 20_000], queued);
        until(&mut w, 400, |w| w.units[0].orders.len() == 1);
        run(&mut w, 20);
        assert_eq!(w.units[1].orders.len(), 2);
        let speed = speed(&mut w, truck);
        assert!((180..400).contains(&speed), "{speed}");
    }

    /// Those who are fast drive on when nobody has to be waited for.
    fn not_held_up(w: &mut World, fast: UnitId, why: &str) {
        run(w, 40);
        let speed = speed(w, fast);
        assert!(speed > 950, "{speed} because of someone who is {why}");
    }

    #[test]
    fn nobody_waits_for_the_dead_the_pinned_and_those_who_fight() {
        for why in ["dead", "pinned", "fighting"] {
            let (mut w, units) = line(&["truck", "squad"]);
            let attack = why == "fighting";
            let how = How {
                attack,
                ..How::default()
            };
            send(&mut w, &units, SOUTH, how);
            run(&mut w, 60);
            assert!(speed(&mut w, units[0]) < 450);
            if why == "dead" {
                w.kill(units[1]);
            }
            for _ in 0..60 {
                let squad = &mut w.units[1];
                match why {
                    "pinned" => (squad.suppression, squad.pinned) = (1_000, true),
                    "fighting" => (squad.halted, squad.quiet) = (true, 0),
                    _ => {}
                }
                w.step();
            }
            let before = at(&w, units[0]);
            w.step();
            let step = (at(&w, units[0]) - before).length().to_cm();
            assert!(step > 45, "{step} cm because of someone who is {why}");
        }
    }

    #[test]
    fn nobody_waits_for_whoever_is_stuck() {
        let (mut w, units) = line(&["truck", "squad"]);
        together(&mut w, &units, SOUTH);
        run(&mut w, 60);
        let held: Vec<Vec2> = w.entities.iter().map(|e| e.pos).collect();
        let mut on_its_own = 0;
        for _ in 0..200 {
            let before = at(&w, units[0]);
            w.step();
            for (e, &at) in w.entities.iter_mut().zip(&held).skip(1) {
                e.pos = at;
            }
            let step = (at(&w, units[0]) - before).length().to_cm();
            on_its_own += i32::from(step > 45);
        }
        // It takes a few seconds to tell.
        assert!(on_its_own > 60, "{on_its_own}");
    }

    #[test]
    fn whoever_gets_another_order_leaves_the_group() {
        for stop in [false, true] {
            let (mut w, units) = line(&["truck", "squad", "tank"]);
            together(&mut w, &units, SOUTH);
            run(&mut w, 60);
            if stop {
                let units = vec![units[1]];
                assert!(w.apply(PlayerId(0), &Action::Stop { units }));
            } else {
                together(&mut w, &[units[1]], [1_000, 3_000]);
            }
            run(&mut w, 60);
            // Now the tank is the slowest.
            let truck = speed(&mut w, units[0]);
            assert!((480..560).contains(&truck), "{truck}");
        }
    }

    #[test]
    fn whoever_has_other_work_to_do_first_is_not_waited_for() {
        let (mut w, units) = line(&["truck", "sappers"]);
        let dig = Action::Dig {
            units: vec![units[1]],
            line_cm: vec![[8_000, 2_000], [11_000, 2_000]],
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &dig));
        let queued = How {
            queue: true,
            ..How::default()
        };
        send(&mut w, &units, SOUTH, queued);
        not_held_up(&mut w, units[0], "digging");
    }

    #[test]
    fn a_garrison_that_has_not_left_yet_holds_nobody_up() {
        let mut w = on(Terrain::flat(128));
        let home = hut(&mut w, [6_000, 2_000]);
        let gunners = spawn(&mut w, 0, "gunners", [6_000, 2_600]);
        let truck = spawn(&mut w, 0, "truck", [7_000, 1_500]);
        assert!(enter(&mut w, 0, gunners, home));
        until(&mut w, 200, |w| w.unit_is_idle(gunners));
        together(&mut w, &[gunners, truck], SOUTH);
        // It takes for ever to pack this gun up.
        for _ in 0..60 {
            w.entities[0].set_up = READY;
            w.step();
        }
        assert!(w.entities[0].berth.is_some());
        assert!(speed(&mut w, truck) > 900);
    }

    #[test]
    fn the_others_set_off_at_once_and_a_gun_that_is_packed_up_catches_up() {
        for (kind, most) in [("gunners", 5), ("mortars", 5)] {
            let (mut w, units) = line(&["truck", kind, "squad"]);
            for e in w.entities.iter_mut().filter(|e| e.unit == units[1]) {
                if e.weapon.is_some() && e.set_up == 0 {
                    e.set_up = READY;
                    break;
                }
            }
            together(&mut w, &units, SOUTH);
            run(&mut w, 15);
            assert!(speed(&mut w, units[0]) > 200, "it waits for {kind}");
            run(&mut w, 200);
            let gap = depth(&w, &units);
            assert!(gap < most, "{kind}: {gap} m");
        }
    }

    #[test]
    fn at_a_point_on_the_way_nobody_runs_ahead_or_stands_and_waits() {
        let (mut w, units) = line(&["truck", "squad", "tank"]);
        together(&mut w, &units, [6_400, 6_000]);
        let queued = How {
            queue: true,
            ..How::default()
        };
        send(&mut w, &units, [11_500, 6_000], queued);
        let mut stood = 0;
        for tick in 0..460 {
            let before = at(&w, units[0]);
            w.step();
            let step = (at(&w, units[0]) - before).length();
            stood += i32::from(tick > 40 && step < Fx::from_cm(5));
            let far = (at(&w, units[0]) - at(&w, units[1])).length();
            assert!(far < Fx::from_int(17), "{far:?} at {tick}");
        }
        assert!(stood < 20, "{stood}");
        let ticks = arrivals(&mut w, &units, 300);
        assert!(spread(&ticks) <= 60, "{ticks:?}");
    }

    #[test]
    fn any_number_of_points_can_be_on_the_way() {
        let mut w = on(Terrain::flat(512));
        let units = row(&mut w, &["truck", "squad"], 1_000);
        for i in 0..100 {
            let queued = How {
                queue: i > 0,
                ..How::default()
            };
            send(
                &mut w,
                &units,
                [500 + i % 2 * 50_000, 500 + i * 500],
                queued,
            );
        }
        run(&mut w, 5);
    }

    #[test]
    fn a_group_goes_as_slowly_as_a_tank_that_reverses() {
        let (mut w, units) = line(&["squad", "tank"]);
        for e in &mut w.entities {
            e.facing = Vec2::from_cm([0, -100]);
        }
        let action = Action::Move {
            units: units.clone(),
            to_cm: SOUTH,
            queue: false,
            attack: false,
            towards_cm: Some([6_400, 0]),
            together: true,
        };
        assert!(w.apply(PlayerId(0), &action));
        run(&mut w, 60);
        let speeds = [speed(&mut w, units[0]), speed(&mut w, units[1])];
        assert!(speeds.iter().all(|s| (270..340).contains(s)), "{speeds:?}");
    }

    #[test]
    fn those_near_the_place_do_not_wait_for_somebody_far_away() {
        let mut w = on(Terrain::flat(256));
        let near = spawn(&mut w, 0, "truck", [12_000, 15_000]);
        let far = spawn(&mut w, 0, "squad", [12_000, 2_000]);
        together(&mut w, &[near, far], [12_000, 22_000]);
        not_held_up(&mut w, near, "far away");
    }

    #[test]
    fn alone_in_a_group_is_the_same_as_without_one() {
        let run = |how| {
            let (mut w, units) = line(&["tank"]);
            send(&mut w, &units, SOUTH, how);
            run(&mut w, 100);
            state_hash(&w)
        };
        let alone = How {
            alone: true,
            ..How::default()
        };
        assert_eq!(run(How::default()), run(alone));
    }
}
