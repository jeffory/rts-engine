//! What the ground protects from and who can see whom, worked out from its
//! shape alone. Trenches, craters, banks and walls all count the same way.

use crate::fx::{Fx, Vec2};
use crate::terrain::{CHUNK, Terrain};
use alloc::vec;
use alloc::vec::Vec;

/// Protection in percent behind something `FULL_CM` or higher.
pub const BEST: i32 = 80;
const FULL_CM: i32 = 130;
/// Anything lower is a bump in the ground.
const LEAST_CM: i32 = 25;
/// The highest thing a soldier leaning on it can still fire over.
const LOOK_OVER_CM: i32 = 240;
/// How far a head sticks out over that.
const HEAD_CM: i32 = 20;
/// How far cover is from whoever is behind it, for fire from above.
const BEHIND_CM: i64 = 150;
/// How far away something can be and still give cover, in cells.
pub(crate) const REACH: i32 = 3;
/// Every so many steps along a line of sight are looked at first.
const STRIDE: i64 = 8;
/// Rises are kept in bytes, so in steps of 2 cm.
const STEP_CM: i32 = 2;

/// Behind anything lower, a gun stands on the ground just as well.
const LEAST_EDGE_CM: i32 = 50;
/// How close in front of someone an edge has to be to rest a gun on it, and how
/// far beyond that the ground may not rise again.
const EDGE_REACH_CM: i32 = 100;
const BEYOND_CM: i32 = 300;

/// Clockwise from east, seen from above with north up.
const WAYS: [(i32, i32); 8] = [
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (-1, -1),
    (0, -1),
    (1, -1),
];

/// For every cell, how high the ground close by rises above it in each
/// direction. Kept up to date with the terrain.
#[derive(Clone, Hash, Debug)]
pub struct CoverMap {
    size: usize,
    /// Terrain versions this was worked out from.
    seen: Vec<u32>,
    rises: Vec<[u8; 8]>,
}

impl CoverMap {
    pub fn new(terrain: &Terrain) -> CoverMap {
        let mut map = CoverMap {
            size: terrain.size(),
            seen: vec![0; terrain.versions().len()],
            rises: vec![[0; 8]; terrain.size() * terrain.size()],
        };
        map.update(terrain);
        map
    }

    /// Works out again what changes in the terrain have made out of date.
    pub fn update(&mut self, terrain: &Terrain) {
        let per_side = self.size / CHUNK;
        for chunk in 0..self.seen.len() {
            let version = terrain.versions()[chunk];
            if self.seen[chunk] == version {
                continue;
            }
            self.seen[chunk] = version;
            // Cells just outside look at this chunk too.
            let cells = |at: usize| {
                let first = (at * CHUNK).saturating_sub(REACH as usize);
                first..((at + 1) * CHUNK + REACH as usize).min(self.size)
            };
            for z in cells(chunk / per_side) {
                for x in cells(chunk % per_side) {
                    self.rises[z * self.size + x] = rises(terrain, x as i32, z as i32);
                }
            }
        }
    }

    fn cell(&self, pos: Vec2) -> (usize, usize) {
        let last = self.size as i32 - 1;
        let cell = |raw: i32| (raw >> 16).clamp(0, last) as usize;
        (cell(pos.x.raw()), cell(pos.z.raw()))
    }

    /// Height of the ground under a point.
    pub fn ground_cm(&self, terrain: &Terrain, pos: Vec2) -> i32 {
        let (x, z) = self.cell(pos);
        terrain.height_cm(x, z)
    }

    /// The same before anybody dug there, or a shell came down.
    pub fn undug_cm(&self, terrain: &Terrain, pos: Vec2) -> i32 {
        let (x, z) = self.cell(pos);
        terrain.original_cm(x, z)
    }

    /// How high above its feet a soldier has its eyes, and its rifle. Behind
    /// cover it climbs up just far enough to look over.
    pub fn lookout_cm(&self, pos: Vec2, standing_cm: i32) -> i32 {
        let (x, z) = self.cell(pos);
        self.lookout_in(x, z, standing_cm)
    }

    /// The same for someone in this cell.
    pub fn lookout_in(&self, x: usize, z: usize, standing_cm: i32) -> i32 {
        let rises = self.rises[z * self.size + x].map(|r| i32::from(r) * STEP_CM);
        let over = rises.into_iter().filter(|&r| r <= LOOK_OVER_CM);
        let over = over.max().unwrap_or(0) + HEAD_CM;
        over.max(standing_cm)
    }

    /// How high the ground close to a point rises in some direction.
    fn rise_cm(&self, pos: Vec2, way: Vec2) -> i32 {
        let (x, z) = self.cell(pos);
        let rises = &self.rises[z * self.size + x];
        let (dx, dz) = (i64::from(way.x.raw()), i64::from(way.z.raw()));
        let (long, short) = (dx.abs().max(dz.abs()), dx.abs().min(dz.abs()));
        if long == 0 {
            return 0;
        }
        let straight = match (dx.abs() >= dz.abs(), dx >= 0, dz >= 0) {
            (true, true, _) => 0,
            (true, false, _) => 4,
            (false, _, true) => 2,
            (false, _, false) => 6,
        };
        let diagonal = match (dx >= 0, dz >= 0) {
            (true, true) => 1,
            (false, true) => 3,
            (false, false) => 5,
            (true, false) => 7,
        };
        let [a, b] = [straight, diagonal].map(|d: usize| i64::from(rises[d]));
        ((a * (long - short) + b * short) / long) as i32 * STEP_CM
    }

    /// How much of an explosion the ground keeps off someone, in percent. In
    /// the same trench or crater as the explosion that is nothing.
    pub fn shelter(&self, terrain: &Terrain, at: Vec2, blast: Vec2) -> i32 {
        let above = self.ground_cm(terrain, blast) - self.ground_cm(terrain, at);
        let rise = self.rise_cm(at, blast - at);
        if above < LEAST_CM || rise < LEAST_CM {
            return 0;
        }
        rise.min(FULL_CM) * BEST / FULL_CM
    }

    /// How much of the fire from a point is kept off someone, in percent.
    /// `from_cm` is the height that it comes from.
    pub fn protection(&self, terrain: &Terrain, at: Vec2, from: Vec2, from_cm: i32) -> i32 {
        let way = from - at;
        let rise = self.rise_cm(at, way);
        let distance = i64::from(way.length().to_cm());
        // Whoever is this close is past the cover already.
        if rise < LEAST_CM || distance <= i64::from(REACH) * 100 {
            return 0;
        }
        // Fire from above comes in over the top.
        let above = from_cm - self.ground_cm(terrain, at) - rise;
        let gap = i64::from(above.max(0)) * BEHIND_CM / distance;
        let covered = i64::from(rise) - gap;
        if covered < i64::from(LEAST_CM) {
            return 0;
        }
        covered.min(i64::from(FULL_CM)) as i32 * BEST / FULL_CM
    }
}

/// How high an edge right in front of someone is above their feet, if they can
/// rest a gun on it and fire over it. Any ground will do that rises at once and
/// then no further: the edge of a trench, a wreck, or a broken wall.
pub fn edge_cm(terrain: &Terrain, at: Vec2, way: Vec2) -> Option<i32> {
    let last = terrain.size() as i32 - 1;
    let height = |p: Vec2| {
        let [x, z] = [p.x, p.z].map(|v| (v.raw() >> 16).clamp(0, last) as usize);
        terrain.height_cm(x, z)
    };
    let feet = height(at);
    let rise = |cm: i32| height(at + way.with_length(Fx::from_cm(cm))) - feet;
    let near = (25..=EDGE_REACH_CM).step_by(25);
    let edge = near.map(rise).find(|&r| r >= LEAST_EDGE_CM)?;
    let mut all = (25..=BEYOND_CM).step_by(25);
    (edge <= LOOK_OVER_CM && all.all(|cm| rise(cm) <= edge + HEAD_CM)).then_some(edge)
}

fn rises(terrain: &Terrain, x: i32, z: i32) -> [u8; 8] {
    let size = terrain.size() as i32;
    let own = terrain.height_cm(x as usize, z as usize);
    WAYS.map(|(dx, dz)| {
        // Two steps along a diagonal are nearly as far as three across.
        let steps = if dx * dz == 0 { REACH } else { REACH - 1 };
        let heights = (1..=steps).filter_map(|i| {
            let (x, z) = (x + dx * i, z + dz * i);
            let inside = (0..size).contains(&x) && (0..size).contains(&z);
            inside.then(|| terrain.height_cm(x as usize, z as usize))
        });
        let rise = heights.max().unwrap_or(own) - own;
        (rise / STEP_CM).clamp(0, 255) as u8
    })
}

/// A straight line between two points at some heights, and the ground below.
struct Line<'a> {
    terrain: &'a Terrain,
    start: [i64; 2],
    way: [i64; 2],
    start_cm: i64,
    climb: i64,
    /// Two looks per metre, so that thin walls are not missed.
    steps: i64,
}

impl Line<'_> {
    fn new(terrain: &Terrain, a: (Vec2, i32), b: (Vec2, i32)) -> Line<'_> {
        let start = [a.0.x.raw(), a.0.z.raw()].map(i64::from);
        let end = [b.0.x.raw(), b.0.z.raw()].map(i64::from);
        let way = [end[0] - start[0], end[1] - start[1]];
        Line {
            terrain,
            start,
            way,
            start_cm: i64::from(a.1),
            climb: i64::from(b.1 - a.1),
            steps: (way[0].abs().max(way[1].abs()) >> 15) + 1,
        }
    }

    fn point(&self, step: i64) -> [i64; 2] {
        [0, 1].map(|k| self.start[k] + self.way[k] * step / self.steps)
    }

    fn cell(&self, step: i64) -> [usize; 2] {
        let last = self.terrain.size() as i64 - 1;
        self.point(step).map(|v| (v >> 16).clamp(0, last) as usize)
    }

    /// Whether it is above the ground at a step. The cells that it begins and
    /// ends in do not count.
    fn is_clear(&self, step: i64, ends: [[usize; 2]; 2]) -> bool {
        let at = self.cell(step);
        let line = self.start_cm + self.climb * step / self.steps;
        ends.contains(&at) || i64::from(self.terrain.height_cm(at[0], at[1])) <= line
    }

    fn ends(&self) -> [[usize; 2]; 2] {
        [self.cell(0), self.cell(self.steps)]
    }
}

/// Whether the ground leaves a clear line between two points at these heights.
/// It is the same in both directions.
pub fn clear_line(terrain: &Terrain, a: (Vec2, i32), b: (Vec2, i32)) -> bool {
    // Always from the same end, so that rounding cannot make a difference.
    let key = |p: &(Vec2, i32)| (p.0.x.raw(), p.0.z.raw(), p.1);
    let (a, b) = if key(&a) <= key(&b) { (a, b) } else { (b, a) };
    let line = Line::new(terrain, a, b);
    let ends = line.ends();
    // A hill is found much sooner by big strides than step by step.
    (1..=STRIDE).all(|first| {
        let mut steps = (first..line.steps).step_by(STRIDE as usize);
        steps.all(|step| line.is_clear(step, ends))
    })
}

/// Where something ends up that flies straight from one point towards another:
/// there, or right in front of the first thing in the way.
pub fn first_hit(terrain: &Terrain, from: (Vec2, i32), to: (Vec2, i32)) -> Vec2 {
    let line = Line::new(terrain, from, to);
    let ends = line.ends();
    match (1..line.steps).find(|&step| !line.is_clear(step, ends)) {
        Some(step) => {
            let [x, z] = line.point(step - 1).map(|v| Fx::from_raw(v as i32));
            Vec2::new(x, z)
        }
        None => to.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::Rng;
    use crate::terrain::{PARAPET_CM, Surface, TRENCH_DEPTH_CM};

    const EYES: i32 = 150;

    /// A trench from west to east along z = 32 m.
    fn trench() -> Terrain {
        let mut t = Terrain::flat(64);
        t.dig_trench(&[[1_000, 3_200], [5_400, 3_200]]);
        t
    }

    /// Protection at one place against someone standing at another.
    fn against(t: &Terrain, at: [i32; 2], from: [i32; 2]) -> i32 {
        let map = CoverMap::new(t);
        let from = Vec2::from_cm(from);
        let eyes = map.ground_cm(t, from) + EYES;
        map.protection(t, Vec2::from_cm(at), from, eyes)
    }

    fn sees(t: &Terrain, a: [i32; 2], b: [i32; 2]) -> bool {
        let map = CoverMap::new(t);
        let end = |p: [i32; 2]| {
            let p = Vec2::from_cm(p);
            (p, map.ground_cm(t, p) + map.lookout_cm(p, EYES))
        };
        let (one, other) = (clear_line(t, end(a), end(b)), clear_line(t, end(b), end(a)));
        assert_eq!(one, other, "sight must work both ways");
        one
    }

    #[test]
    fn a_trench_covers_from_the_front_and_the_back_but_not_from_its_ends() {
        let t = trench();
        let soldier = [3_050, 3_150];
        assert_eq!(against(&t, soldier, [3_050, 200]), BEST);
        assert_eq!(against(&t, soldier, [3_050, 6_200]), BEST);
        assert_eq!(against(&t, soldier, [1_200, 250]), BEST);
        assert_eq!(against(&t, soldier, [6_300, 3_150]), 0);
        assert_eq!(against(&t, soldier, [100, 3_150]), 0);
        // Half round the corner, half the cover.
        let slanting = against(&t, soldier, [6_050, 2_150]);
        assert!((20..60).contains(&slanting), "{slanting}");
    }

    #[test]
    fn a_gun_rests_on_edges_of_the_right_height_and_nothing_else() {
        let edge = |t: &Terrain, at: [i32; 2], way: [i32; 2]| {
            edge_cm(t, Vec2::from_cm(at), Vec2::from_cm(way))
        };
        let [north, south, east] = [[0, -100], [0, 100], [100, 0]];
        // Its floor is two cells wide.
        let t = trench();
        let whole = TRENCH_DEPTH_CM + PARAPET_CM;
        assert_eq!(edge(&t, [3_050, 3_150], north), Some(whole));
        assert_eq!(edge(&t, [3_050, 3_150], [70, -70]), Some(whole));
        assert_eq!(edge(&t, [3_050, 3_150], south), None, "too far away");
        assert_eq!(edge(&t, [3_050, 3_250], south), Some(whole));
        assert_eq!(edge(&t, [3_050, 3_150], east), None, "along the trench");
        assert_eq!(edge(&t, [3_050, 1_000], north), None, "open ground");

        for (height, wanted) in [(30, None), (90, Some(90)), (230, Some(230)), (300, None)] {
            let mut t = Terrain::flat(64);
            t.build_wall(30, 30, height);
            assert_eq!(
                edge(&t, [3_050, 3_150], north),
                wanted,
                "a wall of {height}"
            );
        }
        let mut t = Terrain::flat(64);
        t.leave_wreck(30, 30);
        assert_eq!(edge(&t, [3_050, 3_150], north), Some(130));
        // Something higher right behind it is in the way.
        t.build_wall(30, 28, 250);
        assert_eq!(edge(&t, [3_050, 3_150], north), None);
        // A slope is no edge.
        let mut t = Terrain::flat(64);
        for step in 0..5 {
            t.shape(30, 30 - step, 60 * (step as i32 + 1), Surface::Soil);
        }
        assert_eq!(edge(&t, [3_050, 3_150], north), None);
    }

    #[test]
    fn open_ground_covers_nobody_and_a_half_dug_trench_covers_in_part() {
        assert_eq!(against(&Terrain::flat(64), [3_050, 3_150], [3_050, 200]), 0);
        let mut t = Terrain::flat(64);
        for x in 10..54 {
            t.shape(x, 31, -40, Surface::Spoil);
            t.shape(x, 30, 17, Surface::Spoil);
        }
        let half = against(&t, [3_050, 3_150], [3_050, 200]);
        assert!((20..50).contains(&half), "{half}");
    }

    #[test]
    fn a_crater_covers_at_its_edge_from_beyond_it() {
        let mut t = Terrain::flat(64);
        t.explode(Vec2::from_cm([3_200, 3_200]), 400, 160);
        // At the northern edge, looking north and south.
        let edge = [3_250, 2_950];
        assert!(against(&t, edge, [3_250, 200]) > 40);
        assert_eq!(against(&t, edge, [3_250, 6_200]), 0);
    }

    #[test]
    fn low_walls_cover_the_side_they_are_on() {
        let mut t = Terrain::flat(64);
        for x in 20..40 {
            t.build_wall(x, 30, 120);
        }
        assert!(against(&t, [3_050, 3_150], [3_050, 200]) > BEST * 2 / 3);
        assert_eq!(against(&t, [3_050, 3_150], [3_050, 6_200]), 0);
    }

    #[test]
    fn height_and_closeness_defeat_cover() {
        let mut t = trench();
        let soldier = [3_050, 3_150];
        // Standing on the bank and firing down.
        assert_eq!(against(&t, soldier, [3_050, 2_980]), 0);
        // From a tower 20 m away, 23 m up.
        for z in 9..13 {
            for x in 28..33 {
                t.shape(x, z, 2_300, Surface::Rock);
            }
        }
        let tower = against(&t, soldier, [3_050, 1_150]);
        assert!(tower < BEST / 2, "{tower}");
    }

    #[test]
    fn a_trench_shelters_from_shells_beside_it_but_not_from_one_inside() {
        let t = trench();
        let map = CoverMap::new(&t);
        let shelter = |shell| map.shelter(&t, Vec2::from_cm([3_050, 3_150]), Vec2::from_cm(shell));
        assert_eq!(shelter([3_050, 2_950]), BEST);
        assert_eq!(shelter([3_250, 3_150]), 0);
    }

    #[test]
    fn people_in_a_trench_look_over_its_bank() {
        let t = trench();
        assert!(sees(&t, [3_050, 3_150], [3_050, 200]));
        assert!(sees(&t, [3_050, 3_150], [6_200, 3_150]));
        let map = CoverMap::new(&t);
        let eyes = map.lookout_cm(Vec2::from_cm([3_050, 3_150]), EYES);
        assert_eq!(eyes, TRENCH_DEPTH_CM + PARAPET_CM + HEAD_CM);
    }

    #[test]
    fn hills_and_high_walls_block_sight_and_low_walls_do_not() {
        let across = |height: i32| {
            let mut t = Terrain::flat(64);
            for x in 0..64 {
                t.build_wall(x, 30, height);
            }
            sees(&t, [3_050, 1_000], [3_150, 5_000])
        };
        assert!(across(120));
        assert!(!across(300));
        // Too high to look over even when right behind it.
        let mut t = Terrain::flat(64);
        for x in 0..64 {
            t.build_wall(x, 30, 300);
        }
        assert!(!sees(&t, [3_050, 3_150], [3_050, 1_000]));
    }

    #[test]
    fn a_wall_one_cell_thick_blocks_at_every_angle() {
        let mut t = Terrain::flat(64);
        for z in 0..64 {
            t.build_wall(32, z, 300);
        }
        let mut rng = Rng::new(3);
        for _ in 0..500 {
            let mut z = || rng.below(6_400) as i32;
            assert!(!sees(&t, [2_000, z()], [4_500, z()]));
        }
    }

    #[test]
    fn an_update_gives_the_same_as_starting_over() {
        let mut t = trench();
        let mut map = CoverMap::new(&t);
        let mut rng = Rng::new(8);
        for _ in 0..12 {
            let at = [rng.below(6_400) as i32, rng.below(6_400) as i32];
            t.explode(Vec2::from_cm(at), 300, 120);
            map.update(&t);
        }
        assert!(map.rises == CoverMap::new(&t).rises);
    }
}
