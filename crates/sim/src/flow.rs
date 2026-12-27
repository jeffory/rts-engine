//! Flow fields: for one destination and movement class, how long the way there
//! takes from every cell. Everyone going to the same place shares one field.
//!
//! Times spread outwards from the destination like a wave (the fast marching
//! method), so paths are not limited to eight directions. A field covers the
//! whole map, which is too much for one tick, so a fixed number of cells is
//! worked out per tick. While a field is rebuilt after the ground changed, its
//! old version stays in use.

use crate::fx::{Fx, Vec2};
use crate::nav::{Cell, ClassId, NavGrid};
use alloc::vec;
use alloc::vec::Vec;

/// Cells worked out per tick, over all fields together. This is a count and
/// not a time limit, because a time limit would differ between machines.
pub const CELLS_PER_TICK: u32 = 24_000;

pub const UNREACHED: u32 = u32::MAX;
/// Finer than cell costs, so that directions come out smooth.
pub const FINENESS: i32 = 4;
/// Queue length. More than the longest step from one cell to the next.
const RING: usize = 2_048;
/// The most that a step may cost, with a climb.
pub const LONGEST_STEP: i32 = RING as i32 / FINENESS - 1;

/// Movement class and destination.
pub type FieldKey = (ClassId, Cell);

/// What a field is worked out on.
#[derive(Clone, Copy)]
pub struct Ground<'a> {
    pub grid: &'a NavGrid,
    /// How much dearer each cell is because of the enemy, in sixteenths. Empty if
    /// nobody minds.
    pub risk: &'a [u8],
    /// Goes up whenever one of the two is another one.
    pub changes: u32,
}

impl Ground<'_> {
    fn cost(&self, cell: Cell) -> i32 {
        let cost = self.grid.cost(cell);
        match self.risk.get(cell as usize) {
            None | Some(0) => cost,
            Some(&risk) => {
                (cost + cost * i32::from(risk) / 16).min(LONGEST_STEP - self.grid.climb_cost())
            }
        }
    }
}

/// Where the ground is found that goes with the first part of a `FieldKey`.
pub trait Grounds {
    fn ground(&self, class: ClassId) -> Ground<'_>;
}

impl<T: AsRef<[NavGrid]> + ?Sized> Grounds for T {
    fn ground(&self, class: ClassId) -> Ground<'_> {
        let grid = &self.as_ref()[usize::from(class)];
        Ground {
            grid,
            risk: &[],
            changes: grid.changes(),
        }
    }
}

#[derive(Clone, Hash, Debug)]
struct Field {
    key: FieldKey,
    /// Empty until the first build is complete.
    time: Vec<u32>,
    /// `Ground::changes` when the build behind `time` began.
    built_for: u32,
}

/// The field being worked on.
#[derive(Clone, Hash, Debug)]
struct Build {
    key: Option<FieldKey>,
    time: Vec<u32>,
    /// Everything below this time is final.
    now: u32,
    /// Cells to look at, by time, wrapping round.
    queue: Vec<Vec<Cell>>,
    waiting: u32,
    built_for: u32,
}

#[derive(Clone, Hash, Debug)]
pub struct Flows {
    /// In the order they were first asked for.
    fields: Vec<Field>,
    build: Build,
}

impl Flows {
    pub fn new() -> Flows {
        Flows {
            fields: Vec::new(),
            build: Build {
                key: None,
                time: Vec::new(),
                now: 0,
                queue: vec![Vec::new(); RING],
                waiting: 0,
                built_for: 0,
            },
        }
    }

    /// Asks for a field. It becomes usable over the next few ticks, first
    /// around the destination.
    pub fn request(&mut self, key: FieldKey) {
        if !self.fields.iter().any(|f| f.key == key) {
            self.fields.push(Field {
                key,
                time: Vec::new(),
                built_for: 0,
            });
        }
    }

    /// Lets those who are on another grid from now on, which is still the same, go
    /// on with the field that they have.
    pub fn copy(&mut self, from: FieldKey, to: FieldKey) {
        let known = self.fields.iter().find(|f| f.key == from).cloned();
        match known.filter(|f| !f.time.is_empty()) {
            Some(field) if self.fields.iter().all(|f| f.key != to) => {
                self.fields.push(Field { key: to, ..field });
            }
            _ => self.request(to),
        }
    }

    /// Forgets the fields nobody needs any more.
    pub fn keep(&mut self, needed: impl Fn(FieldKey) -> bool) {
        self.fields.retain(|f| needed(f.key));
        if self.build.key.is_some_and(|key| !needed(key)) {
            self.build.abandon();
        }
    }

    /// Does one tick's work. Returns the fields that were finished.
    pub fn work(&mut self, grounds: &(impl Grounds + ?Sized), mut budget: u32) -> Vec<FieldKey> {
        let mut finished = Vec::new();
        while budget > 0 {
            let key = match self.build.key {
                Some(key) => key,
                None => {
                    let Some(key) = self.most_urgent(grounds) else {
                        break;
                    };
                    self.build.start(key, grounds.ground(key.0));
                    key
                }
            };
            budget = self.build.expand(grounds.ground(key.0), budget);
            if self.build.waiting == 0 {
                if let Some(field) = self.fields.iter_mut().find(|f| f.key == key) {
                    core::mem::swap(&mut field.time, &mut self.build.time);
                    field.built_for = self.build.built_for;
                    finished.push(key);
                }
                self.build.key = None;
            }
        }
        finished
    }

    /// Whether somebody waits for a field that has never been finished.
    pub fn has_unfinished(&self) -> bool {
        self.fields.iter().any(|f| f.time.is_empty())
    }

    /// Fields that were never finished come first, then the most outdated.
    fn most_urgent(&self, grounds: &(impl Grounds + ?Sized)) -> Option<FieldKey> {
        let outdated = |f: &&Field| f.built_for != grounds.ground(f.key.0).changes;
        let fields = self.fields.iter().filter(outdated);
        fields.min_by_key(|f| f.built_for).map(|f| f.key)
    }

    /// The times of a field, as far as they are known.
    pub fn view(&self, key: FieldKey) -> Option<View<'_>> {
        let field = self.fields.iter().find(|f| f.key == key)?;
        if !field.time.is_empty() {
            return Some(View {
                time: &field.time,
                below: UNREACHED,
            });
        }
        (self.build.key == Some(key)).then_some(View {
            time: &self.build.time,
            below: self.build.now,
        })
    }
}

impl Default for Flows {
    fn default() -> Self {
        Flows::new()
    }
}

/// Read access to one field.
#[derive(Clone, Copy)]
pub struct View<'a> {
    time: &'a [u32],
    below: u32,
}

impl View<'_> {
    pub fn time(&self, cell: Cell) -> Option<u32> {
        let time = self.time[cell as usize];
        (time < self.below).then_some(time)
    }

    /// Whether no way leads from a cell to the destination. As long as the field
    /// is still being worked out for the first time, nobody knows.
    pub fn never_reaches(&self, cell: Cell) -> bool {
        self.below == UNREACHED && self.time(cell).is_none()
    }

    /// The quickest way on from a cell, with length 1. `None` where the field
    /// has not got to, and zero at the destination.
    pub fn direction(&self, grid: &NavGrid, cell: Cell) -> Option<Vec2> {
        let here = self.time(cell)?;
        let links = grid.links(cell);
        let gain = |side: usize| {
            if links & (1 << side) == 0 {
                return 0;
            }
            let there = self.time(grid.beside(cell, side)).unwrap_or(here);
            here.saturating_sub(there).min(1 << 14) as i32
        };
        let axis = |plus: usize| {
            let (up, down) = (gain(plus), gain(plus + 2));
            Fx::from_int(if up >= down { up } else { -down })
        };
        Some(Vec2::new(axis(0), axis(1)).with_length(Fx::from_int(1)))
    }
}

impl Build {
    fn abandon(&mut self) {
        self.key = None;
        self.waiting = 0;
        for bucket in &mut self.queue {
            bucket.clear();
        }
    }

    fn start(&mut self, key: FieldKey, ground: Ground) {
        let cells = (ground.grid.size() * ground.grid.size()) as usize;
        self.time.clear();
        self.time.resize(cells, UNREACHED);
        self.key = Some(key);
        self.now = 0;
        self.built_for = ground.changes;
        self.time[key.1 as usize] = 0;
        self.queue[0].push(key.1);
        self.waiting = 1;
    }

    /// Settles cells in order of time until the budget or the map runs out.
    /// Returns what is left of the budget.
    fn expand(&mut self, ground: Ground, mut budget: u32) -> u32 {
        let grid = ground.grid;
        while self.waiting > 0 && budget > 0 {
            let Some(cell) = self.queue[self.now as usize % RING].pop() else {
                self.now += 1;
                continue;
            };
            self.waiting -= 1;
            // A cell is queued again whenever a quicker way to it turns up.
            if self.time[cell as usize] != self.now {
                continue;
            }
            budget -= 1;
            for side in 0..4 {
                if grid.links(cell) & (1 << side) == 0 {
                    continue;
                }
                let next = grid.beside(cell, side);
                if self.time[next as usize] <= self.now {
                    continue;
                }
                let time = self.arrival(ground, next);
                if time < self.time[next as usize] {
                    self.time[next as usize] = time;
                    self.queue[time as usize % RING].push(next);
                    self.waiting += 1;
                }
            }
        }
        if self.waiting == 0 {
            self.now = UNREACHED;
        }
        budget
    }

    /// When the wave gets to a cell, from the settled cells beside it.
    fn arrival(&self, ground: Ground, cell: Cell) -> u32 {
        let grid = ground.grid;
        let links = grid.links(cell);
        let from = |side: usize| {
            if links & (1 << side) == 0 {
                return UNREACHED;
            }
            let time = self.time[grid.beside(cell, side) as usize];
            if time > self.now {
                return UNREACHED;
            }
            let climb = links & (0x10 << side) != 0;
            time + u32::from(climb) * (grid.climb_cost() * FINENESS) as u32
        };
        let (a, b) = (from(0).min(from(2)), from(1).min(from(3)));
        let (first, second) = (a.min(b), a.max(b));
        let step = (ground.cost(cell) * FINENESS) as u32;
        let apart = second - first;
        if apart >= step {
            return first + step;
        }
        // The wave comes in at an angle: solve (t-a)^2 + (t-b)^2 = step^2.
        (first + second + (2 * step * step - apart * apart).isqrt()) / 2
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nav::tests::{foot, tracks, wheels};
    use crate::terrain::Terrain;

    fn at(x_cm: i32, z_cm: i32) -> Vec2 {
        Vec2::from_cm([x_cm, z_cm])
    }

    fn built(grids: &[NavGrid], key: FieldKey) -> Flows {
        let mut flows = Flows::new();
        flows.request(key);
        assert_eq!(flows.work(grids, u32::MAX), [key]);
        flows
    }

    /// Follows a field in small steps. Returns the distance walked.
    fn walk(flows: &Flows, grid: &NavGrid, key: FieldKey, from: Vec2) -> (Vec2, Fx) {
        let step = Fx::from_cm(20);
        let (mut pos, mut walked) = (from, Fx::ZERO);
        for _ in 0..5_000 {
            if grid.cell_at(pos) == key.1 {
                break;
            }
            let way = flows.view(key).unwrap().direction(grid, grid.cell_at(pos));
            let way = way.expect("on the field");
            pos = grid.slide(pos, way * step, Fx::from_cm(20), way).0;
            walked += step;
        }
        (pos, walked)
    }

    #[test]
    fn paths_over_open_ground_are_straight_at_any_angle() {
        let grids = [NavGrid::new(foot(), &Terrain::flat(256))];
        let to = at(12_850, 12_850);
        let key = (0, grids[0].cell_at(to));
        let flows = built(&grids, key);
        for from in [
            at(1_050, 3_050),
            at(24_050, 9_050),
            at(9_050, 24_550),
            at(1_050, 1_050),
        ] {
            let (end, walked) = walk(&flows, &grids[0], key, from);
            assert_eq!(grids[0].cell_at(end), key.1);
            let straight = (to - from).length();
            let longer = (walked - straight).to_cm() * 100 / straight.to_cm();
            assert!(longer <= 4, "{longer}% longer than a straight line");
        }
    }

    #[test]
    fn everyone_walks_round_a_wall() {
        let mut terrain = Terrain::flat(64);
        for x in 0..50 {
            terrain.build_wall(x, 32, 300);
        }
        for def in [foot(), wheels(), tracks()] {
            let grids = [NavGrid::new(def, &terrain)];
            let key = (0, grids[0].cell_at(at(1_050, 5_050)));
            let flows = built(&grids, key);
            let (end, walked) = walk(&flows, &grids[0], key, at(1_050, 1_050));
            assert_eq!(grids[0].cell_at(end), key.1);
            assert!(walked > Fx::from_int(80), "{walked:?}");
        }
    }

    #[test]
    fn infantry_go_round_a_trench_that_is_short_and_cross_one_that_is_long() {
        let route = |half: i32| {
            let mut terrain = Terrain::flat(256);
            terrain.dig_trench(&[[12_800 - half, 12_800], [12_800 + half, 12_800]]);
            let grids = [NavGrid::new(foot(), &terrain)];
            let key = (0, grids[0].cell_at(at(12_850, 15_050)));
            let flows = built(&grids, key);
            let mut pos = at(12_850, 10_550);
            let mut climbs = 0;
            for _ in 0..1_000 {
                let cell = grids[0].cell_at(pos);
                let way = flows.view(key).unwrap().direction(&grids[0], cell).unwrap();
                let step = Fx::from_cm(20);
                let (next, climbed) = grids[0].slide(pos, way * step, step, way);
                pos = next;
                climbs += i32::from(climbed);
            }
            climbs
        };
        assert_eq!(route(200), 0);
        assert!(route(9_000) >= 2);
    }

    #[test]
    fn cut_off_cells_stay_unreached() {
        let mut terrain = Terrain::flat(64);
        for x in 0..64 {
            terrain.build_wall(x, 32, 300);
        }
        let grids = [NavGrid::new(foot(), &terrain)];
        let key = (0, grids[0].cell_at(at(1_050, 5_050)));
        let flows = built(&grids, key);
        let view = flows.view(key).unwrap();
        assert_eq!(view.time(grids[0].cell_at(at(1_050, 1_050))), None);
        assert_eq!(view.time(key.1), Some(0));
    }

    #[test]
    fn work_is_spread_over_ticks_with_the_same_result() {
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&[[1_000, 4_000], [8_000, 5_000]]);
        let grids = [NavGrid::new(foot(), &terrain)];
        let key = (0, grids[0].cell_at(at(4_050, 7_050)));
        let whole = built(&grids, key);
        let mut parts = Flows::new();
        parts.request(key);
        let mut ticks = 0;
        while parts.work(&grids, 500).is_empty() {
            ticks += 1;
            // What is known so far is already right.
            let near = grids[0].cell_at(at(4_250, 6_650));
            let time = parts.view(key).unwrap().time(near);
            assert_eq!(time, whole.view(key).unwrap().time(near), "tick {ticks}");
        }
        assert!((17..=19).contains(&ticks), "{ticks}");
        assert_eq!(parts.fields[0].time, whole.fields[0].time);
    }

    #[test]
    fn a_field_keeps_working_while_it_is_rebuilt_and_then_avoids_the_new_wall() {
        let mut terrain = Terrain::flat(64);
        let mut grids = [NavGrid::new(foot(), &terrain)];
        let key = (0, grids[0].cell_at(at(3_250, 5_050)));
        let mut flows = built(&grids, key);
        assert!(
            flows.work(&grids, u32::MAX).is_empty(),
            "nothing is outdated"
        );

        for x in 10..64 {
            terrain.build_wall(x, 32, 300);
        }
        grids[0].update(&terrain);
        let start = grids[0].cell_at(at(3_250, 2_050));
        assert!(flows.work(&grids, 100).is_empty());
        let old = flows
            .view(key)
            .unwrap()
            .direction(&grids[0], start)
            .unwrap();
        assert!(old.z > Fx::from_cm(95), "still straight on: {old:?}");
        assert_eq!(flows.work(&grids, u32::MAX), [key]);
        let new = flows
            .view(key)
            .unwrap()
            .direction(&grids[0], start)
            .unwrap();
        assert!(new.x < Fx::from_cm(-50), "round the open end: {new:?}");
    }

    #[test]
    fn new_fields_come_before_rebuilds_and_unused_ones_are_dropped() {
        let mut terrain = Terrain::flat(64);
        let mut grids = [NavGrid::new(foot(), &terrain)];
        let (old, new) = ((0, 5), (0, 900));
        let mut flows = built(&grids, old);
        terrain.explode(at(3_200, 3_200), 500, 200);
        grids[0].update(&terrain);
        flows.request(new);
        assert_eq!(flows.work(&grids, u32::MAX), [new, old]);
        flows.keep(|key| key == new);
        assert!(flows.view(old).is_none());
        assert!(flows.view(new).is_some());
    }

    #[test]
    fn dropping_a_half_built_field_leaves_nothing_behind() {
        let grids = [NavGrid::new(foot(), &Terrain::flat(64))];
        let mut flows = Flows::new();
        flows.request((0, 5));
        flows.work(&grids, 300);
        flows.keep(|_| false);
        flows.request((0, 900));
        flows.work(&grids, u32::MAX);
        assert_eq!(flows.fields[0].time, built(&grids, (0, 900)).fields[0].time);
    }
}
