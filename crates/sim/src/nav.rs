//! Where each kind of movement can go, worked out from the shape of the ground.
//!
//! Every movement class has a grid with one entry per terrain cell: how slow
//! the cell is, and which of its four neighbours can be reached from it. A grid
//! is brought up to date only around terrain chunks whose version changed.

use crate::flow::LONGEST_STEP;
use crate::fx::{Fx, Vec2};
use crate::hash::{Added, Unhashed};
use crate::terrain::{CHUNK, Surface, Terrain};
use alloc::collections::{BTreeMap, BTreeSet, BinaryHeap};
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use core::cmp::Reverse;
use serde::Deserialize;

/// Index into the movement classes, which are numbered in name order.
pub type ClassId = u8;

/// Read from `data/movement.json`.
#[derive(Clone, Hash, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClassDef {
    /// Steepest rise or fall between neighbouring cells it can walk or drive.
    pub max_step_cm: i32,
    /// Steepest it can climb slowly where the earth was dug or blown loose,
    /// such as the side of a trench. 0 if it cannot.
    pub climb_step_cm: i32,
    /// One climb takes as long as covering this much open ground. If that is 0,
    /// it just drives over whatever others climb.
    pub climb_cost_cm: i32,
    pub trench_speed_percent: i32,
    /// Obstacles this close block it, because its body is wider than a cell.
    pub clearance_m: i32,
    /// Heavy enough to flatten the low walls and the wire that it drives over.
    #[serde(default)]
    pub flattens_walls: Unhashed<bool>,
    /// So heavy that it leaves no trench behind it either: the earth is pressed back in.
    #[serde(default)]
    pub fills_trenches: Unhashed<bool>,
    /// How fast it still is in wire. 0 if it has to go round.
    pub wire_speed_percent: Unhashed<i32>,
    /// It never touches the ground: no blade and no shell that is lobbed reaches it,
    /// and no mine goes off below it.
    #[serde(default)]
    pub hovers: Unhashed<bool>,
    /// It is so high up that nothing on the ground is in its way, and it is in the way
    /// of nobody there. Whatever does so hovers too.
    #[serde(default)]
    pub flies: Unhashed<bool>,
}

#[derive(Clone, Hash, Debug)]
pub struct MoveClass {
    pub name: String,
    pub def: ClassDef,
}

/// A cell, as `z * size + x`.
pub type Cell = u32;

/// Neighbours in the order of the bits in `NavGrid::links`.
pub const SIDES: [(i32, i32); 4] = [(1, 0), (0, 1), (-1, 0), (0, -1)];

/// Cost of a cell at full speed. A cell at half speed costs twice this.
pub const OPEN_COST: i32 = 16;
/// Region of cells in a hole so small that whoever is in it has to be let out.
const TRAP: u32 = u32::MAX;
/// In `NavGrid::drops`: the cell is one of so few that only a drop leads out.
const SHELF: u8 = 0x10;
/// In `NavGrid::drops`: there is wire that slows this class down.
const TANGLE: u8 = 0x20;
/// In `NavGrid::drops`: there is something that this side is afraid of.
const FEARED: u8 = 0x40;
/// Whoever is afraid of something keeps this much further away than would do.
const RESPECT_CM: i32 = 100;
/// Room on both sides of the way from one corner of a detour to the next. Less
/// than half a cell, so that it fits through a gap of one.
pub const ROOM_CM: i32 = 40;
const TRAP_CELLS: usize = 150;
/// Someone climbs a wall only if the way they mean to go leads at least this
/// far into it per metre. Being jostled along a trench is no reason to leave.
const CLIMB_ANGLE_CM: i32 = 50;
/// Even the steepest ground is not slower than this, as long as nothing is on it.
const SLOWEST_PERCENT: i32 = 40;

/// How much of a direction points to one side of a cell.
fn towards(way: Vec2, side: usize) -> Fx {
    let (dx, dz) = SIDES[side];
    way.x * Fx::from_int(dx) + way.z * Fx::from_int(dz)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Step {
    Blocked,
    Walk,
    Climb,
    /// Too steep, but only earth. See `TRAP`.
    Scramble,
    /// Too steep, and of rock or masonry. It can only be got down.
    Sheer,
}

#[derive(Clone, Hash, Debug)]
pub struct NavGrid {
    def: ClassDef,
    size: i32,
    /// 0 where this class does not fit.
    cost: Vec<u8>,
    /// Bits 0 to 3: that side is open. Bits 4 to 7: getting there is a climb,
    /// or if the side is not open, something only the trapped may do.
    links: Vec<u8>,
    /// Bits 0 to 3: the ground falls away there over rock or masonry, too
    /// steeply for all but those who have no other way out. See also `SHELF`.
    /// All of this follows from the terrain, so it need not be hashed.
    drops: Unhashed<Vec<u8>>,
    /// Terrain versions this grid is up to date with, one per chunk.
    seen: Vec<u32>,
    /// Counts the updates that changed something here.
    changes: u32,
    /// Cells with the same number can reach each other. Brought up to date on
    /// demand, because only new orders need it.
    regions: Vec<u32>,
    regions_for: u32,
    /// Where people work, so that this class has to go round. In ascending
    /// order.
    closed: Added<Vec<Cell>>,
    /// Where a side that knows of mines does not like to go. In ascending order.
    feared: Added<Vec<Cell>>,
}

impl NavGrid {
    pub fn new(def: ClassDef, terrain: &Terrain) -> NavGrid {
        let cells = terrain.size() * terrain.size();
        let mut grid = NavGrid {
            def,
            size: terrain.size() as i32,
            cost: vec![0; cells],
            links: vec![0; cells],
            drops: Unhashed(vec![0; cells]),
            seen: vec![0; terrain.versions().len()],
            changes: 0,
            regions: vec![0; cells],
            regions_for: 0,
            closed: Added(None),
            feared: Added(None),
        };
        grid.update(terrain);
        grid
    }

    /// Goes up whenever a path worked out earlier may no longer be right.
    pub fn changes(&self) -> u32 {
        self.changes
    }

    pub fn size(&self) -> i32 {
        self.size
    }

    /// Longest delay that one climb adds, in the units of `cost`.
    pub fn climb_cost(&self) -> i32 {
        self.def.climb_cost_cm * OPEN_COST / 100
    }

    /// Whether it keeps away from obstacles because it is wider than a cell.
    pub fn has_clearance(&self) -> bool {
        self.def.clearance_m > 0
    }

    /// Whether nothing on the ground is in its way.
    pub fn is_above_all(&self) -> bool {
        self.def.flies.0
    }

    /// How far away from a point the middle of a cell has to be at least, so that
    /// the ground there does not keep this class from standing at the point.
    pub fn clear_of(&self) -> Fx {
        // Half the diagonal of all the cells that are looked at around it.
        Fx::from_cm(71 * (2 * self.def.clearance_m + 1))
    }

    /// Closes these cells, in ascending order, to those who are wider than one,
    /// and opens all others. That takes effect with the next `update`.
    pub fn close(&mut self, cells: &[Cell]) {
        let old = self.closed.0.take().unwrap_or_default();
        self.look_again(&old, cells);
        self.closed = Added((!cells.is_empty()).then(|| cells.to_vec()));
    }

    /// Makes everybody on this grid keep away from these points, as long as there
    /// is another way that is not much longer. The first number is how close
    /// somebody may come to one. This takes effect with the next `update` too.
    pub fn fear(&mut self, reach: Fx, points: impl Iterator<Item = Vec2>) {
        let mut cells = BTreeSet::new();
        let reach = reach + Fx::from_cm(RESPECT_CM + 100 * self.def.clearance_m);
        points.filter(|_| !self.def.hovers.0).for_each(|at| {
            self.each_within(at, reach, |cell| {
                cells.insert(cell);
            });
        });
        let cells: Vec<Cell> = cells.into_iter().collect();
        let old = self.feared.0.take().unwrap_or_default();
        self.look_again(&old, &cells);
        self.feared = Added((!cells.is_empty()).then_some(cells));
    }

    /// Has the cells worked out again that are only in one of the two.
    fn look_again(&mut self, old: &[Cell], new: &[Cell]) {
        let differs =
            |cell: &&Cell| old.binary_search(cell).is_err() || new.binary_search(cell).is_err();
        let per_side = self.size as usize / CHUNK;
        for &cell in old.iter().chain(new).filter(differs) {
            let (x, z) = self.split(cell);
            let chunk = z as usize / CHUNK * per_side + x as usize / CHUNK;
            // The terrain has no such version, so this is looked at again.
            self.seen[chunk] = u32::MAX;
        }
    }

    fn is_closed(&self, x: i32, z: i32) -> bool {
        self.is_among(&self.closed, x, z)
    }

    fn is_among(&self, cells: &Added<Vec<Cell>>, x: i32, z: i32) -> bool {
        let is_in = |cells: &Vec<Cell>| {
            let cell = self.join(x, z);
            cell.is_some_and(|cell| cells.binary_search(&cell).is_ok())
        };
        cells.0.as_ref().is_some_and(is_in)
    }

    /// Whether whoever moves on this grid would rather not be there.
    pub fn is_feared(&self, cell: Cell) -> bool {
        self.drops.0[cell as usize] & FEARED != 0
    }

    /// Whether it drives over trenches, and over those who stand in them.
    pub fn spans_trenches(&self) -> bool {
        self.has_clearance() && self.def.climb_step_cm > 0 && self.def.climb_cost_cm == 0
    }

    pub fn climb_distance(&self) -> Fx {
        Fx::from_cm(self.def.climb_cost_cm)
    }

    /// How dear a cell is to those who look for a way. One that they are afraid of
    /// is as dear as a field can take, like almost 30 m of open ground.
    pub fn cost(&self, cell: Cell) -> i32 {
        match self.is_feared(cell) {
            true => LONGEST_STEP - self.climb_cost(),
            false => self.slowness(cell),
        }
    }

    /// How slow whoever is in a cell gets on.
    pub fn slowness(&self, cell: Cell) -> i32 {
        i32::from(self.cost[cell as usize])
    }

    pub fn links(&self, cell: Cell) -> u8 {
        self.links[cell as usize]
    }

    /// Whether the trapped can get from a cell to the one on that side. They go
    /// down over rock only if they have to.
    fn lets_out(&self, cell: Cell, side: usize, has_to: bool) -> bool {
        let falls = has_to && self.drops.0[cell as usize] & (1 << side) != 0;
        self.links(cell) & (0x11 << side) != 0 || falls
    }

    pub fn fits(&self, cell: Cell) -> bool {
        self.cost[cell as usize] != 0
    }

    /// The cell on one side. Only valid where `links` says it is open.
    pub fn beside(&self, cell: Cell, side: usize) -> Cell {
        let (dx, dz) = SIDES[side];
        (cell as i32 + dz * self.size + dx) as Cell
    }

    pub fn cell_at(&self, pos: Vec2) -> Cell {
        let index = |v: Fx| (v.raw() >> 16).clamp(0, self.size - 1);
        (index(pos.z) * self.size + index(pos.x)) as Cell
    }

    pub fn centre(&self, cell: Cell) -> Vec2 {
        let (x, z) = self.split(cell);
        let half = Fx::from_cm(50);
        Vec2::new(Fx::from_int(x) + half, Fx::from_int(z) + half)
    }

    fn split(&self, cell: Cell) -> (i32, i32) {
        (cell as i32 % self.size, cell as i32 / self.size)
    }

    pub fn join(&self, x: i32, z: i32) -> Option<Cell> {
        let inside = |v: i32| (0..self.size).contains(&v);
        (inside(x) && inside(z)).then(|| (z * self.size + x) as Cell)
    }

    /// Whether another grid for the same class says the same of a cell.
    pub(crate) fn agrees_with(&self, other: &NavGrid, cell: Cell) -> bool {
        let cell = cell as usize;
        let of = |grid: &NavGrid| {
            let drops = grid.drops.0[cell] & !SHELF;
            (grid.cost[cell], grid.links[cell], drops)
        };
        of(self) == of(other)
    }

    /// Takes over what another grid for the same class says of a cell.
    pub(crate) fn learn(&mut self, from: &NavGrid, cell: Cell) {
        self.cost[cell as usize] = from.cost[cell as usize];
        self.links[cell as usize] = from.links[cell as usize];
        self.drops.0[cell as usize] = from.drops.0[cell as usize] & !SHELF;
        self.changes += 1;
    }

    /// Visits every cell whose middle is this close to a point.
    pub fn each_within(&self, at: Vec2, reach: Fx, mut visit: impl FnMut(Cell)) {
        let (cx, cz) = self.split(self.cell_at(at));
        let cells = (reach.raw() >> 16) + 1;
        for (z, x) in
            (cz - cells..=cz + cells).flat_map(|z| (cx - cells..=cx + cells).map(move |x| (z, x)))
        {
            if let Some(cell) = self.join(x, z)
                && (self.centre(cell) - at).length() < reach
            {
                visit(cell);
            }
        }
    }

    /// Looks again at the ground around every chunk that changed.
    pub fn update(&mut self, terrain: &Terrain) {
        let per_side = terrain.size() / CHUNK;
        let mut changed = false;
        for chunk in 0..self.seen.len() {
            if self.seen[chunk] == terrain.versions()[chunk] {
                continue;
            }
            self.seen[chunk] = terrain.versions()[chunk];
            let (x, z) = ((chunk % per_side) as i32, (chunk / per_side) as i32);
            changed |= self.survey(terrain, x * CHUNK as i32, z * CHUNK as i32);
        }
        self.changes += u32::from(changed);
    }

    /// Works out one chunk again, and the cells outside it that depend on it.
    fn survey(&mut self, terrain: &Terrain, left: i32, top: i32) -> bool {
        let mut changed = false;
        let around = |margin: i32, size: i32| {
            let range =
                move |from: i32| (from - margin).max(0)..(from + CHUNK as i32 + margin).min(size);
            range(top).flat_map(move |z| range(left).map(move |x| (x, z)))
        };
        let reach = self.def.clearance_m.max(1);
        for (x, z) in around(reach, self.size) {
            let cost = self.judge_cell(terrain, x, z);
            let old = &mut self.cost[(z * self.size + x) as usize];
            changed |= *old != cost;
            *old = cost;
        }
        for (x, z) in around(reach + 1, self.size) {
            let (mut links, mut drops) = (0, 0);
            let fits = self.cost[(z * self.size + x) as usize] != 0;
            for (side, (dx, dz)) in SIDES.into_iter().enumerate() {
                let open = fits && self.join(x + dx, z + dz).is_some_and(|n| self.fits(n));
                let beside = (x + dx, z + dz);
                links |= match self.judge_step(terrain, (x, z), beside) {
                    Step::Walk if open => 1 << side,
                    Step::Climb if open && self.def.climb_cost_cm == 0 => 1 << side,
                    Step::Climb if open => 0x11 << side,
                    Step::Blocked => 0,
                    Step::Sheer => {
                        let height = |(x, z)| terrain.height_cm(x as usize, z as usize);
                        drops |= u8::from(height(beside) < height((x, z))) << side;
                        0
                    }
                    _ => 0x10 << side,
                };
            }
            if self.is_tangled(terrain, x, z) {
                drops |= TANGLE;
            }
            if self.is_among(&self.feared, x, z) {
                drops |= FEARED;
            }
            let old = &mut self.drops.0[(z * self.size + x) as usize];
            changed |= (*old ^ drops) & FEARED != 0;
            *old = *old & SHELF | drops;
            let old = &mut self.links[(z * self.size + x) as usize];
            changed |= *old != links;
            *old = links;
        }
        changed
    }

    fn is_tangled(&self, terrain: &Terrain, x: i32, z: i32) -> bool {
        self.def.wire_speed_percent.0 < 100 && terrain.surface(x as usize, z as usize).is_wire()
    }

    fn judge_step(&self, terrain: &Terrain, a: (i32, i32), b: (i32, i32)) -> Step {
        if self.join(a.0, a.1).is_none() || self.join(b.0, b.1).is_none() {
            return Step::Blocked;
        }
        if self.is_above_all() {
            return Step::Walk;
        }
        let solid = |c: (i32, i32)| terrain.surface(c.0 as usize, c.1 as usize).is_solid();
        if solid(a) || solid(b) {
            return Step::Blocked;
        }
        let height = |c: (i32, i32)| terrain.height_cm(c.0 as usize, c.1 as usize);
        let loose = |c: (i32, i32)| terrain.surface(c.0 as usize, c.1 as usize).can_be_climbed();
        let solid = |c: (i32, i32)| {
            matches!(
                terrain.surface(c.0 as usize, c.1 as usize),
                Surface::Masonry | Surface::Rock
            )
        };
        let step = (height(a) - height(b)).abs();
        if step <= self.def.max_step_cm {
            Step::Walk
        } else if step <= self.def.climb_step_cm && (loose(a) || loose(b)) {
            Step::Climb
        } else if solid(a) || solid(b) {
            Step::Sheer
        } else {
            Step::Scramble
        }
    }

    /// Cost of a cell, or 0 if this class does not fit there.
    fn judge_cell(&self, terrain: &Terrain, x: i32, z: i32) -> u8 {
        if self.is_above_all() {
            return OPEN_COST as u8;
        }
        if terrain.surface(x as usize, z as usize).is_solid() {
            return 0;
        }
        let k = self.def.clearance_m;
        let through_wire = self.def.wire_speed_percent.0;
        if through_wire == 0 && k == 0 && self.is_tangled(terrain, x, z) {
            return 0;
        }
        if k > 0 {
            for nz in z - k..=z + k {
                for nx in x - k..=x + k {
                    let on_map = self.join(nx, nz).is_some();
                    let wire = on_map && through_wire == 0 && self.is_tangled(terrain, nx, nz);
                    if wire || self.is_closed(nx, nz) {
                        return 0;
                    }
                    let bad = |to| {
                        let step = self.judge_step(terrain, (nx, nz), to);
                        matches!(step, Step::Blocked | Step::Scramble | Step::Sheer)
                    };
                    if (nx < x + k && bad((nx + 1, nz))) || (nz < z + k && bad((nx, nz + 1))) {
                        return 0;
                    }
                }
            }
        }
        let height = |x: i32, z: i32| terrain.height_cm(x as usize, z as usize);
        // Judged one direction at a time, a cliff looks level to someone
        // walking along its face.
        if terrain.surface(x as usize, z as usize) == Surface::Rock {
            let drop = |sides: [usize; 2]| {
                let drops = sides.into_iter().filter_map(|side| {
                    let (nx, nz) = (x + SIDES[side].0, z + SIDES[side].1);
                    self.join(nx, nz)?;
                    Some((height(x, z) - height(nx, nz)).abs())
                });
                drops.max().unwrap_or(0)
            };
            let (across, down) = (drop([0, 2]), drop([1, 3]));
            if across * across + down * down > self.def.max_step_cm.pow(2) {
                return 0;
            }
        }
        let steepest = SIDES
            .into_iter()
            .filter(|(dx, dz)| self.judge_step(terrain, (x, z), (x + dx, z + dz)) == Step::Walk)
            .map(|(dx, dz)| (height(x, z) - height(x + dx, z + dz)).abs())
            .max()
            .unwrap_or(0);
        let slope = 100 - (100 - SLOWEST_PERCENT) * steepest / self.def.max_step_cm.max(1);
        let ground = match terrain.surface(x as usize, z as usize) {
            Surface::Trench => self.def.trench_speed_percent,
            surface if surface.is_wire() => through_wire,
            _ => 100,
        };
        let percent = (slope * ground / 100).max(10);
        (OPEN_COST * 100 / percent) as u8
    }

    /// Whether nothing is in the way straight from one point to another. Wire is
    /// something to climb over here: it may be quicker to go round it. What is
    /// feared is in the way of everybody.
    pub fn straight(&self, from: Vec2, to: Vec2, may_climb: bool) -> bool {
        self.goes_straight(from, to, |cell, climbs, caught| {
            !self.is_feared(cell) && (may_climb || !climbs && !caught)
        })
    }

    /// The same for someone who does not mind wire.
    pub fn straight_over_wire(&self, from: Vec2, to: Vec2, may_climb: bool) -> bool {
        self.goes_straight(from, to, |_, climbs, _| may_climb || !climbs)
    }

    /// The same for someone who does not climb and keeps to some of the cells.
    pub fn straight_on(&self, from: Vec2, to: Vec2, on: impl Fn(Cell) -> bool) -> bool {
        self.goes_straight(from, to, |cell, climbs, caught| {
            !climbs && !caught && !self.is_feared(cell) && on(cell)
        })
    }

    /// Steps from one point to the other, cell by cell. `may` says whether a
    /// step onto a cell is allowed, and is told if it is a climb and if there is
    /// wire.
    fn goes_straight(&self, from: Vec2, to: Vec2, may: impl Fn(Cell, bool, bool) -> bool) -> bool {
        let (mut x, mut z) = self.split(self.cell_at(from));
        let (end_x, end_z) = self.split(self.cell_at(to));
        let raw = |v: Fx| i64::from(v.raw());
        let (dx, dz) = (raw(to.x) - raw(from.x), raw(to.z) - raw(from.z));
        while (x, z) != (end_x, end_z) {
            // How far along the line the next border in each direction is.
            let border = |cell: i32, d: i64| i64::from(cell + i32::from(d > 0)) << 16;
            let to_x = (border(x, dx) - raw(from.x)).abs() * dz.abs();
            let to_z = (border(z, dz) - raw(from.z)).abs() * dx.abs();
            let along_x = z == end_z || (x != end_x && to_x <= to_z);
            let side = match (along_x, dx > 0, dz > 0) {
                (true, true, _) => 0,
                (true, false, _) => 2,
                (false, _, true) => 1,
                (false, _, false) => 3,
            };
            let links = self.links[(z * self.size + x) as usize];
            x += SIDES[side].0;
            z += SIDES[side].1;
            let next = (z * self.size + x) as Cell;
            let climbs = links & (0x10 << side) != 0;
            let caught = self.drops.0[next as usize] & TANGLE != 0;
            if links & (1 << side) == 0 || !may(next, climbs, caught) {
                return false;
            }
        }
        true
    }

    /// A short way round whatever stands between two points, as the corners to
    /// pass, last one first. Gives up after looking at `limit` cells.
    pub fn detour(&self, from: Vec2, to: Vec2, limit: usize) -> Option<Vec<Vec2>> {
        self.find_detour(from, to, limit, |_, _| true, |_| true)
    }

    /// The same for someone who does not climb and keeps to some of the cells.
    pub fn detour_on(
        &self,
        from: Vec2,
        to: Vec2,
        limit: usize,
        on: impl Fn(Cell) -> bool + Copy,
    ) -> Option<Vec<Vec2>> {
        self.find_detour(from, to, limit, |cell, climbs| !climbs && on(cell), on)
    }

    fn find_detour(
        &self,
        from: Vec2,
        to: Vec2,
        limit: usize,
        may: impl Fn(Cell, bool) -> bool + Copy,
        on: impl Fn(Cell) -> bool + Copy,
    ) -> Option<Vec<Vec2>> {
        let (start, end) = (self.cell_at(from), self.cell_at(to));
        let guess = |cell: Cell| {
            let ((ax, az), (bx, bz)) = (self.split(cell), self.split(end));
            let (dx, dz) = ((ax - bx).abs(), (az - bz).abs());
            // Diagonal steps are 1.4 times as long.
            (dx.max(dz) * 10 + dx.min(dz) * 4) * OPEN_COST / 10
        };
        let mut best = BTreeMap::from([(start, (0, start))]);
        let mut open = BinaryHeap::from([Reverse((guess(start), start))]);
        for _ in 0..limit {
            let Reverse((estimate, cell)) = open.pop()?;
            if cell == end {
                return Some(self.corners(&best, from, to, on));
            }
            let (so_far, _) = best[&cell];
            if estimate > so_far + guess(cell) {
                continue;
            }
            for (next, cost) in self.steps(cell, may) {
                let total = so_far + cost;
                if best.get(&next).is_none_or(|&(known, _)| total < known) {
                    best.insert(next, (total, cell));
                    open.push(Reverse((total + guess(next), next)));
                }
            }
        }
        None
    }

    /// Goes through the cells around a point, those with the shortest way first,
    /// until one of them is right. The way leads only through some of the cells.
    /// Gives up after looking at `limit` cells.
    pub fn nearest_by_way(
        &self,
        from: Cell,
        limit: usize,
        through: impl Fn(Cell) -> bool + Copy,
        mut right: impl FnMut(Cell) -> bool,
    ) -> Option<Cell> {
        let mut best = BTreeMap::from([(from, 0)]);
        let mut open = BinaryHeap::from([Reverse((0, from))]);
        for _ in 0..limit {
            let Reverse((so_far, cell)) = open.pop()?;
            if so_far > best[&cell] {
                continue;
            }
            if right(cell) {
                return Some(cell);
            }
            for (next, cost) in self.steps(cell, |next, _| through(next)) {
                let total = so_far + cost;
                if best.get(&next).is_none_or(|&known| total < known) {
                    best.insert(next, total);
                    open.push(Reverse((total, next)));
                }
            }
        }
        None
    }

    /// The cells around one that can be reached from it, and what that costs.
    fn steps(
        &self,
        cell: Cell,
        may: impl Fn(Cell, bool) -> bool + Copy,
    ) -> impl Iterator<Item = (Cell, i32)> {
        let step_cost = move |cell: Cell, side: usize| {
            let climbs = self.links(cell) & (0x10 << side) != 0;
            self.step_cost(cell, side)
                .filter(|&(to, _)| may(to, climbs))
        };
        (0..4).flat_map(move |side| {
            let beside = step_cost(cell, side);
            // A diagonal step needs both ways round the corner to be open.
            let turn = (side + 1) % 4;
            let diagonal = beside.and_then(|(beside, cost)| {
                let (corner, first) = step_cost(beside, turn)?;
                let (other, second) = step_cost(cell, turn)?;
                let (_, third) = step_cost(other, side)?;
                let level = cost.max(first).max(second).max(third);
                Some((corner, level * 14 / 10))
            });
            [beside, diagonal].into_iter().flatten()
        })
    }

    fn step_cost(&self, cell: Cell, side: usize) -> Option<(Cell, i32)> {
        let links = self.links(cell);
        if links & (1 << side) == 0 {
            return None;
        }
        let next = self.beside(cell, side);
        let climb = if links & (0x10 << side) != 0 {
            self.climb_cost()
        } else {
            0
        };
        Some((next, self.cost(next) + climb))
    }

    /// Whether the straight way between two points is clear, and still is for
    /// someone who is a bit to one side of it.
    pub fn roomy(&self, from: Vec2, to: Vec2) -> bool {
        self.roomy_on(from, to, |_| true)
    }

    /// The same for someone who keeps to some of the cells.
    pub fn roomy_on(&self, from: Vec2, to: Vec2, on: impl Fn(Cell) -> bool + Copy) -> bool {
        let aside = (to - from).right().with_length(Fx::from_cm(ROOM_CM));
        self.straight_on(from, to, on)
            && self.straight_on(from + aside, to + aside, on)
            && self.straight_on(from - aside, to - aside, on)
    }

    /// Keeps only the points of a path where it cannot go straight on.
    fn corners(
        &self,
        best: &BTreeMap<Cell, (i32, Cell)>,
        from: Vec2,
        to: Vec2,
        on: impl Fn(Cell) -> bool + Copy,
    ) -> Vec<Vec2> {
        let mut corners = vec![to];
        let (mut anchor, mut last) = (to, to);
        let mut cell = self.cell_at(to);
        while best[&cell].1 != cell {
            cell = best[&cell].1;
            let here = if best[&cell].1 == cell {
                from
            } else {
                self.centre(cell)
            };
            if !self.roomy_on(here, anchor, on) {
                if last != anchor {
                    corners.push(last);
                }
                anchor = last;
            }
            last = here;
        }
        corners
    }

    /// Moves by less than a cell, sliding along anything in the way and
    /// keeping `margin` from it. `ahead` is the way someone means to go, with
    /// length 1. They climb only where that leads into a wall, and never if it
    /// is zero. Also says whether that was a climb.
    pub fn slide(&self, from: Vec2, by: Vec2, margin: Fx, ahead: Vec2) -> (Vec2, bool) {
        let mut pos = from;
        let mut climbed = false;
        let edge = Fx::from_raw(1);
        let last = Fx::from_int(self.size) - edge;
        for axis in 0..2 {
            let cell = self.cell_at(pos);
            let (x, z) = self.split(cell);
            let (at, delta, index) = if axis == 0 {
                (pos.x, by.x, x)
            } else {
                (pos.z, by.z, z)
            };
            let links = self.links(cell);
            let trapped = self.trapped(cell);
            let open = |side: usize| match (links & (1 << side) != 0, links & (0x10 << side) != 0) {
                (true, climb) => !climb || towards(ahead, side) > Fx::from_cm(CLIMB_ANGLE_CM),
                (false, scramble) => trapped && (scramble || self.must_drop(cell, side)),
            };
            let (low, high) = (Fx::from_int(index), Fx::from_int(index + 1));
            let mut to = at + delta;
            if !open(axis) {
                to = to.min(high - margin - edge);
            }
            if !open(axis + 2) {
                to = to.max(low + margin);
            }
            let crossed = if to >= high {
                Some(axis)
            } else if to < low {
                Some(axis + 2)
            } else {
                None
            };
            if let Some(side) = crossed.filter(|side| links & (0x11 << side) == 0x11 << side) {
                climbed = true;
                // Whoever paid for it is not nudged back at once.
                let clear = Fx::from_cm(25);
                to = if side < 2 {
                    to.max(high + clear)
                } else {
                    to.min(low - clear)
                };
            }
            let to = to.clamp(Fx::ZERO, last);
            if axis == 0 {
                pos.x = to;
            } else {
                pos.z = to;
            }
        }
        (pos, climbed)
    }

    /// Whether the ground falls away on that side, and no way out leads over
    /// earth.
    fn must_drop(&self, cell: Cell, side: usize) -> bool {
        self.drops.0[cell as usize] & (1 << side) != 0 && self.way_over(cell, false).is_none()
    }

    /// How many cells that pass the test each region has.
    pub fn region_sizes(&self, test: impl Fn(Cell) -> bool) -> BTreeMap<u32, usize> {
        let mut sizes = BTreeMap::new();
        for cell in 0..self.regions.len() as Cell {
            if !self.trapped(cell) && test(cell) {
                *sizes.entry(self.region(cell)).or_insert(0) += 1;
            }
        }
        sizes
    }

    pub fn regions_outdated(&self) -> bool {
        self.regions_for != self.changes
    }

    /// Numbers the regions again if the grid changed since the last time.
    pub fn refresh_regions(&mut self) {
        if self.regions_for == self.changes {
            return;
        }
        self.regions_for = self.changes;
        self.regions.fill(0);
        let mut small = Vec::new();
        let mut cells = Vec::new();
        for start in 0..self.regions.len() as Cell {
            if self.regions[start as usize] != 0 || !self.fits(start) {
                continue;
            }
            cells.clear();
            cells.push(start);
            self.regions[start as usize] = start + 1;
            let mut looked_at = 0;
            while let Some(&cell) = cells.get(looked_at) {
                looked_at += 1;
                for side in 0..4 {
                    if self.links(cell) & (1 << side) != 0 {
                        let next = self.beside(cell, side);
                        if self.regions[next as usize] == 0 {
                            self.regions[next as usize] = start + 1;
                            cells.push(next);
                        }
                    }
                }
            }
            if cells.len() < TRAP_CELLS {
                small.push(cells.clone());
            }
        }
        // Marked first, so that one hole does not count as the way out of another.
        let way = |cells: &Vec<Cell>| {
            let mut ways = [false, true].into_iter();
            ways.find(|&has_to| self.has_way_out(cells, has_to))
        };
        let ways: Vec<Option<bool>> = small.iter().map(way).collect();
        self.drops.0.iter_mut().for_each(|drops| *drops &= !SHELF);
        for (cells, has_to) in small.iter().zip(ways) {
            for &cell in cells {
                match has_to {
                    Some(false) => self.regions[cell as usize] = TRAP,
                    Some(true) => self.drops.0[cell as usize] |= SHELF,
                    None => {}
                }
            }
        }
    }

    /// Whether scrambling over earth, and if it `has_to` be over rock down from
    /// there, leads from a small region to a bigger one. A yard with a wall
    /// around it has no way out.
    fn has_way_out(&self, region: &[Cell], has_to: bool) -> bool {
        let own = self.regions[region[0] as usize];
        let mut seen: BTreeSet<Cell> = region.iter().copied().collect();
        let mut edge = region.to_vec();
        let (mut looked_at, mut other) = (0, 0);
        while let Some(&cell) = edge.get(looked_at) {
            looked_at += 1;
            let there = self.regions[cell as usize];
            if there != 0 && there != own {
                other += 1;
                if other >= TRAP_CELLS {
                    return true;
                }
            }
            for side in 0..4 {
                if self.lets_out(cell, side, has_to) {
                    let next = self.beside(cell, side);
                    if seen.insert(next) {
                        edge.push(next);
                    }
                }
            }
        }
        false
    }

    /// The region of a point, or of the nearest cell this class fits in.
    pub fn region_near(&self, pos: Vec2) -> Option<u32> {
        let cell = self.cell_at(pos);
        let nearest = || self.nearest(pos, self.size, |cell| !self.trapped(cell));
        let cell = match self.way_out(cell) {
            Some(way) => way.last().copied().unwrap_or(cell),
            None => nearest()?,
        };
        Some(self.regions[cell as usize])
    }

    /// The shortest way over earth from a cell to where movement is normal
    /// again, or if there is none, down over rock. Empty if it already is, and
    /// `None` if walls or rock are in the way.
    pub fn way_out(&self, from: Cell) -> Option<Vec<Cell>> {
        self.way_over(from, false)
            .or_else(|| self.way_over(from, true))
    }

    fn way_over(&self, from: Cell, has_to: bool) -> Option<Vec<Cell>> {
        let mut came_from = BTreeMap::from([(from, from)]);
        let mut edge = vec![from];
        let mut looked_at = 0;
        while let Some(&cell) = edge.get(looked_at) {
            looked_at += 1;
            if !self.trapped(cell) {
                let mut way = Vec::new();
                let mut back = cell;
                while back != from {
                    way.push(back);
                    back = came_from[&back];
                }
                way.reverse();
                return Some(way);
            }
            if looked_at > 4 * TRAP_CELLS {
                break;
            }
            for side in 0..4 {
                if self.lets_out(cell, side, has_to) {
                    let next = self.beside(cell, side);
                    came_from.entry(next).or_insert_with(|| {
                        edge.push(next);
                        cell
                    });
                }
            }
        }
        None
    }

    /// Whether something here has to get out before it can go anywhere: the
    /// ground changed under it, or it sits in a hole.
    pub fn trapped(&self, cell: Cell) -> bool {
        !self.fits(cell)
            || self.regions[cell as usize] == TRAP
            || self.drops.0[cell as usize] & SHELF != 0
    }

    pub fn region_size(&self, region: u32) -> usize {
        self.regions.iter().filter(|&&r| r == region).count()
    }

    /// The regions that are more than the top of a ridge or a yard: those at least
    /// a tenth as large as the largest. A map can be cut in two.
    pub fn wide_regions(&self) -> Vec<u32> {
        let sizes = self.region_sizes(|_| true);
        let largest = sizes.values().copied().max().unwrap_or(0);
        let wide = sizes.into_iter().filter(|&(_, size)| size * 10 >= largest);
        wide.map(|(region, _)| region).collect()
    }

    /// Whether someone can stand in a cell, and is in one of these regions there or
    /// can climb out into one over earth.
    pub fn gets_to(&self, from: Cell, regions: &[u32]) -> bool {
        let way = self.fits(from).then(|| self.way_over(from, false));
        let end = way.flatten().map(|way| way.last().copied().unwrap_or(from));
        end.is_some_and(|cell| regions.contains(&self.region(cell)))
    }

    pub fn region(&self, cell: Cell) -> u32 {
        self.regions[cell as usize]
    }

    /// The cell closest to a point that passes the test, at most `reach` cells
    /// away along either axis.
    pub fn nearest(&self, pos: Vec2, reach: i32, test: impl Fn(Cell) -> bool) -> Option<Cell> {
        let (cx, cz) = self.split(self.cell_at(pos));
        let mut best: Option<(i32, Cell)> = None;
        for ring in 0..=reach.min(self.size) {
            // Rings are square. Nothing further out can beat a hit this close.
            if best.is_some_and(|(distance, _)| distance <= ring * ring) {
                break;
            }
            for along in -ring..=ring {
                for (dx, dz) in [(along, -ring), (along, ring), (-ring, along), (ring, along)] {
                    let distance = dx * dx + dz * dz;
                    if best.is_some_and(|(shortest, _)| shortest <= distance) {
                        continue;
                    }
                    if let Some(cell) = self.join(cx + dx, cz + dz).filter(|&c| test(c)) {
                        best = Some((distance, cell));
                    }
                }
            }
        }
        best.map(|(_, cell)| cell)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::terrain::WHOLE;

    pub(crate) fn foot() -> ClassDef {
        ClassDef {
            max_step_cm: 110,
            climb_step_cm: 260,
            climb_cost_cm: 220,
            trench_speed_percent: 85,
            clearance_m: 0,
            flattens_walls: Unhashed(false),
            fills_trenches: Unhashed(false),
            wire_speed_percent: Unhashed(25),
            hovers: Unhashed(false),
            flies: Unhashed(false),
        }
    }

    pub(crate) fn wheels() -> ClassDef {
        ClassDef {
            max_step_cm: 65,
            climb_step_cm: 0,
            climb_cost_cm: 0,
            trench_speed_percent: 100,
            clearance_m: 1,
            flattens_walls: Unhashed(false),
            fills_trenches: Unhashed(false),
            wire_speed_percent: Unhashed(0),
            hovers: Unhashed(false),
            flies: Unhashed(false),
        }
    }

    pub(crate) fn tracks() -> ClassDef {
        ClassDef {
            max_step_cm: 105,
            climb_step_cm: 260,
            climb_cost_cm: 300,
            trench_speed_percent: 25,
            clearance_m: 1,
            flattens_walls: Unhashed(true),
            fills_trenches: Unhashed(false),
            wire_speed_percent: Unhashed(100),
            hovers: Unhashed(false),
            flies: Unhashed(false),
        }
    }

    fn at(x_cm: i32, z_cm: i32) -> Vec2 {
        Vec2::from_cm([x_cm, z_cm])
    }

    /// Flat ground with a straight trench across it, along x at z = 32 m.
    fn trenched() -> Terrain {
        let mut terrain = Terrain::flat(64);
        terrain.dig_trench(&[[-500, 3_200], [7_000, 3_200]]);
        terrain
    }

    fn joined(def: ClassDef, terrain: &Terrain, a: Vec2, b: Vec2) -> bool {
        let mut grid = NavGrid::new(def, terrain);
        grid.refresh_regions();
        grid.region_near(a) == grid.region_near(b)
    }

    #[test]
    fn whoever_is_afraid_of_a_place_goes_round_it_and_through_it_only_if_they_must() {
        let terrain = Terrain::flat(64);
        let mut grid = NavGrid::new(foot(), &terrain);
        let (from, to) = (at(3_250, 2_050), at(3_250, 4_050));
        assert!(grid.straight(from, to, false));
        let before = grid.changes();
        grid.fear(Fx::from_cm(80), [at(3_250, 3_050)].into_iter());
        grid.update(&terrain);
        assert!(grid.changes() > before, "ways have to be worked out again");
        assert!(
            !grid.straight(at(3_250, 2_950), at(3_250, 3_150), true),
            "not even close by"
        );
        let there = grid.cell_at(at(3_250, 3_050));
        assert!(grid.is_feared(there) && grid.fits(there));
        assert_eq!(
            grid.slowness(there),
            OPEN_COST,
            "nobody is any slower there"
        );
        assert!(!grid.straight(from, to, false));
        let way = grid.detour(from, to, 4_000).unwrap();
        let mut last = from;
        for &next in way.iter().rev().chain([&to]) {
            assert!(grid.straight(last, next, false));
            last = next;
        }
        // A line of them across the whole map is only crossed.
        let line = (0..32).map(|k| at(k * 200, 3_050));
        grid.fear(Fx::from_cm(80), line);
        grid.update(&terrain);
        assert!(grid.detour(from, to, 4_000).is_some());
        assert_eq!(grid.region_near(from), grid.region_near(to));
        grid.fear(Fx::from_cm(80), core::iter::empty());
        grid.update(&terrain);
        assert!(grid.straight(from, to, false));
    }

    #[test]
    fn a_trench_stops_wheels_but_not_tracks_or_infantry() {
        let terrain = trenched();
        let (north, south) = (at(3_200, 1_000), at(3_200, 5_400));
        assert!(!joined(wheels(), &terrain, north, south));
        assert!(joined(tracks(), &terrain, north, south));
        assert!(joined(foot(), &terrain, north, south));
    }

    #[test]
    fn getting_into_a_trench_is_a_climb_and_walking_along_it_is_not() {
        let grid = NavGrid::new(foot(), &trenched());
        assert!(grid.straight(at(1_000, 3_200), at(5_000, 3_200), false));
        assert!(!grid.straight(at(1_000, 2_500), at(1_000, 3_200), false));
        assert!(grid.straight(at(1_000, 2_500), at(1_000, 3_200), true));
    }

    #[test]
    fn tracks_are_slow_in_a_trench() {
        let grid = NavGrid::new(tracks(), &trenched());
        let cost = |z| grid.cost(grid.cell_at(at(3_250, z)));
        assert_eq!(cost(1_050), OPEN_COST);
        assert!(cost(3_250) >= 4 * OPEN_COST);
    }

    #[test]
    fn walls_block_everyone_and_vehicles_keep_their_distance() {
        let mut terrain = Terrain::flat(64);
        for x in 0..64 {
            if x != 30 {
                terrain.build_wall(x, 32, 300);
            }
        }
        // One missing cell lets a soldier through, but not a vehicle.
        let (north, south) = (at(1_000, 1_000), at(1_000, 5_400));
        assert!(joined(foot(), &terrain, north, south));
        assert!(!joined(wheels(), &terrain, north, south));
        assert!(!joined(tracks(), &terrain, north, south));
        let grid = NavGrid::new(wheels(), &terrain);
        assert!(!grid.fits(grid.cell_at(at(1_050, 3_150))));
        assert!(grid.fits(grid.cell_at(at(1_050, 3_050))));
    }

    #[test]
    fn a_low_wall_slows_people_down_and_only_wheels_have_to_go_round() {
        // The ground rises there too, which makes the step too high to walk.
        for slope in [0, 40] {
            let mut terrain = Terrain::flat(64);
            for x in 0..64 {
                terrain.shape(x, 32, slope, Surface::Grass);
                (0..WHOLE).for_each(|_| terrain.add_layer(x, 32));
            }
            let (north, south) = (at(3_200, 1_000), at(3_200, 5_400));
            assert!(joined(foot(), &terrain, north, south), "slope {slope}");
            assert!(joined(tracks(), &terrain, north, south), "slope {slope}");
            assert!(!joined(wheels(), &terrain, north, south), "slope {slope}");
            let grid = NavGrid::new(foot(), &terrain);
            let climbs = !grid.straight(north, south, false);
            let slow = grid.cost(grid.cell_at(at(3_250, 3_250))) * 2 > 3 * OPEN_COST;
            assert!(climbs || slow, "slope {slope}");
            // What is left when it is flat keeps nobody.
            (0..64).for_each(|x| assert!(terrain.flatten(x, 32)));
            assert!(joined(wheels(), &terrain, north, south));
        }
    }

    #[test]
    fn wire_slows_people_down_keeps_wheels_out_and_does_nothing_to_tracks() {
        let mut terrain = Terrain::flat(64);
        terrain.lay_wire(&[[-500, 3_200], [7_000, 3_200]]);
        let (north, south) = (at(3_200, 1_000), at(3_200, 5_400));
        let cost = |def: ClassDef| {
            let grid = NavGrid::new(def, &terrain);
            [3_050, 3_150, 3_250].map(|z| grid.cost(grid.cell_at(at(3_250, z))))
        };
        assert_eq!(cost(foot()), [OPEN_COST, 4 * OPEN_COST, 4 * OPEN_COST]);
        assert_eq!(cost(tracks()), [OPEN_COST; 3]);
        assert_eq!(cost(wheels()), [0; 3], "they keep their distance");
        assert!(joined(foot(), &terrain, north, south));
        assert!(!joined(wheels(), &terrain, north, south));
        let mut careful = foot();
        careful.wire_speed_percent = Unhashed(0);
        assert!(!joined(careful, &terrain, north, south));
        // Whoever is far away looks for a way round first.
        let grid = NavGrid::new(foot(), &terrain);
        assert!(grid.straight(north, south, true) && !grid.straight(north, south, false));
        assert!(!grid.roomy(north, south));
        assert!(NavGrid::new(tracks(), &terrain).straight(north, south, false));
        // Broken wire keeps nobody.
        for (x, z) in (0..64).flat_map(|x| [31, 32].map(|z| (x, z))) {
            assert!(terrain.flatten(x, z));
        }
        assert!(joined(wheels(), &terrain, north, south));
        assert!(NavGrid::new(foot(), &terrain).straight(north, south, false));
    }

    #[test]
    fn a_way_through_wire_is_taken_only_if_the_way_round_takes_longer() {
        let mut terrain = Terrain::flat(64);
        terrain.lay_wire(&[[1_500, 3_200], [7_000, 3_200]]);
        let grid = NavGrid::new(foot(), &terrain);
        let through = |x: i32| {
            let corners = grid.detour(at(x, 2_800), at(x, 3_600), 4_096).unwrap();
            corners.iter().all(|c| c.x > Fx::from_cm(1_450))
        };
        assert!(!through(1_700) && through(4_000));
    }

    #[test]
    fn a_partly_updated_grid_equals_one_built_from_scratch() {
        let mut terrain = trenched();
        for def in [foot(), wheels(), tracks()] {
            let mut grid = NavGrid::new(def.clone(), &terrain);
            let before = grid.changes();
            // On a corner where four chunks meet, so all their borders matter.
            terrain.explode(at(3_190, 3_210), 520, 200);
            terrain.explode(at(900, 5_000), 300, 100);
            grid.update(&terrain);
            assert!(grid.changes() > before);
            let fresh = NavGrid::new(def, &terrain);
            assert_eq!(grid.cost, fresh.cost);
            assert_eq!(grid.links, fresh.links);
            let settled = grid.changes();
            grid.update(&terrain);
            assert_eq!(grid.changes(), settled, "nothing new to see");
        }
    }

    #[test]
    fn a_soldier_can_always_leave_a_shelled_trench() {
        let mut terrain = trenched();
        for i in 0..14 {
            terrain.explode(at(1_000 + i * 330, 3_120 + (i % 3) * 80), 300, 100);
            let mut grid = NavGrid::new(foot(), &terrain);
            grid.refresh_regions();
            let outside = grid.region_near(at(3_200, 500));
            for x in 0..64 {
                let floor = at(x * 100 + 50, 3_250);
                assert_eq!(grid.region_near(floor), outside, "shell {i}, x {x}");
            }
        }
    }

    #[test]
    fn sliding_stops_at_a_wall_and_keeps_the_rest_of_the_motion() {
        let mut terrain = Terrain::flat(64);
        for z in 0..64 {
            terrain.build_wall(40, z, 300);
        }
        let grid = NavGrid::new(foot(), &terrain);
        let margin = Fx::from_cm(30);
        let mut pos = at(3_900, 1_000);
        for _ in 0..20 {
            pos = grid.slide(pos, at(20, 20), margin, Vec2::ZERO).0;
        }
        assert_eq!(pos.to_cm(), [3_970, 1_400]);
    }

    #[test]
    fn pushing_never_makes_anyone_climb() {
        let grid = NavGrid::new(foot(), &trenched());
        let floor = at(3_200, 3_200);
        let mut pushed = floor;
        for _ in 0..40 {
            pushed = grid.slide(pushed, at(0, -20), Fx::ZERO, Vec2::ZERO).0;
            // Not even if it helps them on their way along the trench.
            pushed = grid.slide(pushed, at(0, -20), Fx::ZERO, at(97, -20)).0;
        }
        assert!(pushed.z >= Fx::from_int(31), "{pushed:?}");
        let mut climbs = 0;
        let mut walked = floor;
        for _ in 0..40 {
            let (pos, climbed) = grid.slide(walked, at(0, -20), Fx::ZERO, at(60, -80));
            walked = pos;
            climbs += u32::from(climbed);
        }
        assert_eq!(climbs, 1);
        assert!(walked.z < Fx::from_int(29), "{walked:?}");
    }

    #[test]
    fn a_deep_crater_is_a_trap_with_a_way_out_but_a_walled_yard_is_not() {
        let mut terrain = Terrain::flat(64);
        terrain.explode(at(1_600, 1_600), 520, 250);
        for i in 40..50 {
            for (x, z) in [(i, 40), (i, 49), (40, i), (49, i)] {
                terrain.build_wall(x, z, 300);
            }
        }
        let mut grid = NavGrid::new(wheels(), &terrain);
        grid.refresh_regions();
        let (crater, yard) = (at(1_650, 1_650), at(4_450, 4_450));
        let outside = grid.region_near(at(3_200, 1_600));
        assert!(grid.trapped(grid.cell_at(crater)));
        assert_eq!(grid.region_near(crater), outside);
        assert!(!grid.trapped(grid.cell_at(yard)));
        assert_ne!(grid.region_near(yard), outside);

        let crawl = |mut pos: Vec2| {
            for _ in 0..60 {
                pos = grid.slide(pos, at(20, 0), Fx::ZERO, at(100, 0)).0;
            }
            pos.to_cm()[0]
        };
        assert!(crawl(crater) > 2_400);
        assert!(crawl(yard) < 5_000);
    }

    #[test]
    fn the_way_out_goes_round_rock_even_if_the_far_side_is_nearer() {
        // A vehicle on a ledge between a cliff to the east and a drop on the
        // other sides that is too steep for it but only earth.
        let mut terrain = Terrain::flat(64);
        for z in 26..39 {
            for x in 26..32 {
                terrain.shape(x, z, 200, Surface::Soil);
            }
            terrain.shape(32, z, 900, Surface::Rock);
        }
        let mut grid = NavGrid::new(wheels(), &terrain);
        grid.refresh_regions();
        let from = grid.cell_at(at(3_050, 3_250));
        let way = grid.way_out(from).expect("there is a way");
        let end = grid.split(*way.last().unwrap());
        assert!(grid.trapped(from) && !grid.trapped(*way.last().unwrap()));
        assert!(end.0 <= 32, "{end:?}");
        let mut before = from;
        for &cell in &way {
            let side = (0..4)
                .find(|&side| grid.beside(before, side) == cell)
                .unwrap();
            assert_ne!(grid.links(before) & (0x11 << side), 0);
            before = cell;
        }
    }

    /// Level rock, with some of it at another height.
    fn rock(size: usize, height: impl Fn(usize, usize) -> i32) -> Terrain {
        let mut terrain = Terrain::flat(size);
        for (x, z) in (0..size).flat_map(|z| (0..size).map(move |x| (x, z))) {
            terrain.shape(x, z, height(x, z), Surface::Rock);
        }
        terrain
    }

    #[test]
    fn a_shelf_of_rock_can_be_left_downwards_but_nobody_climbs_out_of_a_pit() {
        let on = |x: usize, z: usize, way: i32| {
            let inside = (30..36).contains(&x) && (30..36).contains(&z);
            if inside { way } else { 0 }
        };
        for def in [foot(), wheels(), tracks()] {
            // Whether it stands on a single cell or on some that it fits on.
            for spot in [at(3_250, 3_250), at(3_050, 3_050)] {
                let mut shelf = NavGrid::new(def.clone(), &rock(64, |x, z| on(x, z, 300)));
                shelf.refresh_regions();
                let cell = shelf.cell_at(spot);
                assert!(shelf.trapped(cell));
                assert_eq!(shelf.region_near(spot), shelf.region_near(at(500, 500)));
                let mut pos = spot;
                for _ in 0..40 {
                    pos = shelf.slide(pos, at(-20, 0), Fx::ZERO, at(-100, 0)).0;
                }
                assert!(pos.x < Fx::from_int(29), "{pos:?}");
                for _ in 0..60 {
                    pos = shelf.slide(pos, at(20, 0), Fx::ZERO, at(100, 0)).0;
                }
                assert!(pos.x < Fx::from_int(30), "back up at {pos:?}");

                let mut pit = NavGrid::new(def.clone(), &rock(64, |x, z| on(x, z, -300)));
                pit.refresh_regions();
                let way = pit.way_out(pit.cell_at(at(3_050, 3_050)));
                let mut way = way.unwrap_or_default().into_iter();
                assert!(way.all(|cell| pit.split(cell).0 >= 30), "a way up");
                let mut pos = at(3_250, 3_250);
                for _ in 0..40 {
                    pos = pit.slide(pos, at(-20, 0), Fx::ZERO, at(-100, 0)).0;
                }
                assert!(pos.x >= Fx::from_int(30), "out at {pos:?}");
            }
        }
    }

    #[test]
    fn a_grid_learns_where_the_ground_falls_away_too() {
        let on = |x: usize, z: usize| (30..36).contains(&x) && (30..36).contains(&z);
        let mut now = NavGrid::new(wheels(), &rock(64, |x, z| if on(x, z) { 300 } else { 0 }));
        let mut known = NavGrid::new(wheels(), &rock(64, |_, _| 0));
        for cell in 0..64 * 64 {
            known.learn(&now, cell);
        }
        now.refresh_regions();
        known.refresh_regions();
        assert!((0..64 * 64).all(|cell| known.trapped(cell) == now.trapped(cell)));
        let on_top = now.cell_at(at(3_250, 3_250));
        assert!(now.trapped(on_top) && known.way_out(on_top).is_some());
    }

    #[test]
    fn whoever_can_get_out_over_earth_does_not_go_down_over_rock() {
        // A ledge that falls away to the east over rock, close by, and to the
        // west over earth, some way off.
        let mut terrain = Terrain::flat(64);
        for z in 0..64 {
            for x in 20..32 {
                terrain.shape(x, z, 300, Surface::Rock);
            }
            terrain.shape(20, z, 300, Surface::Soil);
            terrain.shape(32, z, 0, Surface::Rock);
        }
        for z in [25, 38] {
            for x in 20..33 {
                terrain.shape(x, z, 900, Surface::Rock);
            }
        }
        for def in [foot(), wheels(), tracks()] {
            let mut grid = NavGrid::new(def, &terrain);
            grid.refresh_regions();
            let from = at(3_150, 3_250);
            let way = grid.way_out(grid.cell_at(from)).expect("there is a way");
            let end = grid.split(*way.last().unwrap());
            assert!(end.0 < 20, "{end:?}");
            // Nor can anyone be pushed over the edge.
            let mut pos = from;
            for _ in 0..40 {
                pos = grid.slide(pos, at(20, 0), Fx::ZERO, at(100, 0)).0;
            }
            assert!(pos.x < Fx::from_int(32), "{pos:?}");
        }
    }

    #[test]
    fn a_detour_leads_round_a_wall_in_a_few_straight_lines() {
        let mut terrain = Terrain::flat(64);
        for x in 20..40 {
            terrain.build_wall(x, 32, 300);
        }
        for def in [foot(), wheels(), tracks()] {
            let grid = NavGrid::new(def, &terrain);
            let (from, to) = (at(3_550, 2_950), at(3_450, 3_650));
            let mut way = grid.detour(from, to, 1_500).expect("there is a way");
            assert!(way.len() <= 5, "{way:?}");
            assert_eq!(way[0], to);
            let (mut pos, mut length) = (from, Fx::ZERO);
            while let Some(next) = way.pop() {
                assert!(grid.straight(pos, next, false), "{pos:?} to {next:?}");
                length += (next - pos).length();
                pos = next;
            }
            assert!(length < Fx::from_int(20), "{length:?}");
        }
    }

    #[test]
    fn the_next_corner_of_a_detour_is_in_sight_from_close_to_the_last_one() {
        let mut terrain = Terrain::flat(64);
        for x in 20..40 {
            terrain.build_wall(x, 32, 300);
        }
        let grid = NavGrid::new(wheels(), &terrain);
        let from = at(3_550, 2_850);
        for step in 0..100 {
            let to = at(3_050 + step % 10 * 190, 3_650 + step / 10 * 190);
            let mut way = grid.detour(from, to, 1_500).expect("there is a way");
            let mut pos = way.pop().unwrap();
            while let Some(next) = way.pop() {
                for by in [[30, 0], [-30, 0], [0, 30], [0, -30]] {
                    let near = pos + Vec2::from_cm(by);
                    let seen = grid.straight(near, next, false);
                    assert!(seen, "{:?} to {:?}", near.to_cm(), next.to_cm());
                }
                pos = next;
            }
        }
    }

    #[test]
    fn a_detour_that_is_too_long_or_impossible_is_given_up() {
        let mut terrain = Terrain::flat(64);
        for x in 0..64 {
            terrain.build_wall(x, 32, 300);
        }
        let grid = NavGrid::new(foot(), &terrain);
        assert_eq!(grid.detour(at(3_250, 3_150), at(3_250, 3_350), 1_500), None);
        assert_eq!(grid.detour(at(150, 150), at(6_250, 2_250), 5), None);
    }

    #[test]
    fn a_detour_may_climb() {
        let grid = NavGrid::new(foot(), &trenched());
        let way = grid.detour(at(3_250, 2_750), at(3_250, 3_750), 1_500);
        assert!(way.is_some_and(|way| way.len() >= 2));
        // The trench runs across the whole map.
        let level = grid.detour_on(at(3_250, 2_750), at(3_250, 3_750), 1_500, |_| true);
        assert_eq!(level, None);
    }

    #[test]
    fn nearest_finds_the_closest_cell_and_not_just_the_first_ring() {
        let grid = NavGrid::new(foot(), &Terrain::flat(64));
        // A corner of ring 2 is further away than the side of ring 3 is not.
        let corner = grid.cell_at(at(3_450, 3_450));
        let side = grid.cell_at(at(3_250, 3_550));
        let found = grid.nearest(at(3_250, 3_250), 9, |c| c == corner || c == side);
        assert_eq!(found, Some(corner));
        let far = grid.cell_at(at(3_550, 3_550));
        let found = grid.nearest(at(3_250, 3_250), 9, |c| c == far || c == side);
        assert_eq!(found, Some(side));
        assert_eq!(grid.nearest(at(3_250, 3_250), 9, |_| false), None);
    }

    #[test]
    fn the_ridge_on_the_shipped_map_can_only_be_passed_at_the_gap() {
        let maps = serde_json::from_str(include_str!("../../../data/maps.json")).unwrap();
        let map: crate::map::MapDef = serde_json::from_str(r#"{"base":"broken_ridge"}"#).unwrap();
        let mut terrain = map.build(&maps).unwrap();
        for def in [foot(), wheels(), tracks()] {
            assert!(joined(def, &terrain, at(12_800, 2_000), at(12_800, 24_000)));
        }
        // Close the gap with a wall. Nothing may get past anywhere else.
        for x in 100..165 {
            for z in 98..102 {
                terrain.build_wall(x, z, 2_000);
            }
        }
        for def in [foot(), wheels(), tracks()] {
            assert!(!joined(
                def,
                &terrain,
                at(12_800, 2_000),
                at(12_800, 24_000)
            ));
        }
    }
}
