//! The ground: a heightfield that digging and shelling change during a battle.
//!
//! A height belongs to a whole 1 m cell, not to a corner, so a trench wall one
//! cell wide can be vertical. Heights are whole centimetres.

mod low_wall;
mod wire;

pub(crate) use low_wall::cells_along;
pub use low_wall::{LAYER_CM, LOW_WALL_CM, LowWall, WHOLE};
pub use wire::{COILS, WIRE_HALF_WIDTH_CM};

use crate::fx::Vec2;
use alloc::vec;
use alloc::vec::Vec;

/// Cells along one side of a chunk. One cell is 1 m.
pub const CHUNK: usize = 32;

pub const TRENCH_DEPTH_CM: i32 = 160;
/// Height of the bank of spoil beside a trench.
pub const PARAPET_CM: i32 = 70;
/// No cell goes further below its original height than this.
pub const MAX_DEPTH_CM: i32 = 250;
/// How high every wreck stands above the ground it is on.
pub const WRECK_CM: i32 = 130;
/// Loose earth never piles higher above the original height than this.
pub const MAX_SPOIL_CM: i32 = 150;

/// What a cell is made of. The numbers are part of the renderer's format.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[repr(u8)]
pub enum Surface {
    Soil = 0,
    Grass = 1,
    Rock = 2,
    /// Loose dug earth, such as a parapet.
    Spoil = 3,
    /// The floor of a finished trench.
    Trench = 4,
    /// A standing wall. The ground is `original_cm` below it.
    Masonry = 5,
    Scorched = 6,
    /// Under a structure. Only taking that down changes it.
    Structure = 7,
    /// Under what is left of a vehicle. The ground is `WRECK_CM` below it.
    Wreck = 8,
    /// Sandbags, with the number of layers. The ground is so many times
    /// `LAYER_CM` below. See `Surface::low_wall`.
    LowWall1 = 9,
    LowWall2 = 10,
    LowWall3 = 11,
    /// The same after a shell or a tank. 0 lies about flat on the ground.
    BrokenWall0 = 12,
    BrokenWall1 = 13,
    BrokenWall2 = 14,
    /// Stakes with the first coil of wire. That keeps nobody yet.
    Wire1 = 15,
    /// Finished wire. The ground below any of it is as it was.
    Wire2 = 16,
    /// Something heavy has driven over it.
    FlatWire = 17,
}

impl Surface {
    /// Stands by itself, so it does not slump like earth.
    fn is_built(self) -> bool {
        self == Surface::Masonry || self.is_solid() || self.layers() > 0
    }

    pub(crate) fn from_number(number: u8) -> Option<Surface> {
        use Surface::*;
        let all = [
            Soil,
            Grass,
            Rock,
            Spoil,
            Trench,
            Masonry,
            Scorched,
            Structure,
            Wreck,
            LowWall1,
            LowWall2,
            LowWall3,
            BrokenWall0,
            BrokenWall1,
            BrokenWall2,
            Wire1,
            Wire2,
            FlatWire,
        ];
        all.get(usize::from(number)).copied()
    }

    /// Loose enough to get a hold where it is too steep to walk.
    pub fn can_be_climbed(self) -> bool {
        use Surface::*;
        let laid = self.low_wall().is_some() || self.coils().is_some();
        laid || matches!(self, Trench | Spoil | Scorched)
    }

    /// Nobody can get onto it, dig it up or blow it away.
    pub fn is_solid(self) -> bool {
        matches!(self, Surface::Structure | Surface::Wreck)
    }
}

/// Cells are addressed as `(x, z)`, each below `size()`.
#[derive(Clone, Hash, Debug)]
pub struct Terrain {
    size: usize,
    original: Vec<i16>,
    height: Vec<i16>,
    surface: Vec<Surface>,
    /// One counter per chunk, raised on every change. Whoever caches something
    /// derived from terrain remembers the number it last saw.
    versions: Vec<u32>,
}

impl Terrain {
    pub fn flat(size: usize) -> Terrain {
        assert!(size > 0 && size.is_multiple_of(CHUNK), "map size {size}");
        let chunks = size / CHUNK;
        Terrain {
            size,
            original: vec![0; size * size],
            height: vec![0; size * size],
            surface: vec![Surface::Soil; size * size],
            versions: vec![1; chunks * chunks],
        }
    }

    /// Length of a side in cells, which is also metres.
    pub fn size(&self) -> usize {
        self.size
    }

    pub fn height_cm(&self, x: usize, z: usize) -> i32 {
        i32::from(self.height[z * self.size + x])
    }

    pub fn original_cm(&self, x: usize, z: usize) -> i32 {
        i32::from(self.original[z * self.size + x])
    }

    pub fn surface(&self, x: usize, z: usize) -> Surface {
        self.surface[z * self.size + x]
    }

    pub fn versions(&self) -> &[u32] {
        &self.versions
    }

    /// Changes the ground a map starts with. Not for use during a battle.
    pub fn shape(&mut self, x: usize, z: usize, height_cm: i32, surface: Surface) {
        self.original[z * self.size + x] = centimetres(height_cm);
        self.set(x, z, height_cm, surface);
    }

    pub fn build_wall(&mut self, x: usize, z: usize, height_cm: i32) {
        self.set(x, z, self.original_cm(x, z) + height_cm, Surface::Masonry);
    }

    /// Puts a structure on a cell.
    pub fn build_on(&mut self, x: usize, z: usize, height_cm: i32) {
        self.set(x, z, height_cm, Surface::Structure);
    }

    /// Leaves a cell of a structure as broken ground.
    pub fn ruin(&mut self, x: usize, z: usize, height_cm: i32) {
        self.set(x, z, height_cm, Surface::Scorched);
    }

    /// Puts part of a wreck on a cell, unless something else stands there.
    pub fn leave_wreck(&mut self, x: usize, z: usize) -> bool {
        let there = self.surface(x, z);
        let free = there != Surface::Masonry && !there.is_solid();
        if free {
            self.set(x, z, self.bare_cm(x, z) + WRECK_CM, Surface::Wreck);
        }
        free
    }

    pub fn clear_wreck(&mut self, x: usize, z: usize) {
        if self.surface(x, z) == Surface::Wreck {
            self.set(x, z, self.height_cm(x, z) - WRECK_CM, Surface::Scorched);
        }
    }

    /// Makes a cell like that of another ground of the same size.
    pub(crate) fn copy(&mut self, from: &Terrain, x: usize, z: usize) {
        self.set(x, z, from.height_cm(x, z), from.surface(x, z));
    }

    /// For copying the ground of somebody else.
    pub(crate) fn put(&mut self, x: usize, z: usize, original_cm: i32, cm: i32, surface: Surface) {
        self.original[z * self.size + x] = centimetres(original_cm);
        self.set(x, z, cm, surface);
    }

    pub(crate) fn is_like(&self, other: &Terrain, x: usize, z: usize) -> bool {
        let i = z * self.size + x;
        self.height[i] == other.height[i] && self.surface[i] == other.surface[i]
    }

    /// The only place a cell changes, so no change can miss its chunk.
    fn set(&mut self, x: usize, z: usize, height_cm: i32, surface: Surface) {
        let i = z * self.size + x;
        let height = centimetres(height_cm);
        if self.height[i] == height && self.surface[i] == surface {
            return;
        }
        self.height[i] = height;
        self.surface[i] = surface;
        self.versions[(z / CHUNK) * (self.size / CHUNK) + x / CHUNK] += 1;
    }

    /// `set` for loose earth, which has depth and spoil limits. Ground that is
    /// already higher, such as a wall, may stay but not grow. Below a structure
    /// or a wreck there is none to move.
    pub(crate) fn move_earth(&mut self, x: usize, z: usize, height_cm: i32, surface: Surface) {
        if self.surface(x, z).is_solid() {
            return;
        }
        let original = self.original_cm(x, z);
        let top = self.bare_cm(x, z).max(original + MAX_SPOIL_CM);
        self.set(x, z, height_cm.clamp(original - MAX_DEPTH_CM, top), surface);
    }

    /// Digs a whole trench at once along the line, with a bank on both sides.
    pub fn dig_trench(&mut self, line_cm: &[[i32; 2]]) {
        let area = self.cells_around(line_cm, TRENCH_BANK_CM);
        for (x, z) in area {
            let distance = distance_to_line_cm(cell_centre_cm(x, z), line_cm);
            let original = self.original_cm(x, z);
            if distance <= TRENCH_HALF_WIDTH_CM {
                self.move_earth(x, z, original - TRENCH_DEPTH_CM, Surface::Trench);
            } else if distance <= TRENCH_BANK_CM && self.surface(x, z) != Surface::Trench {
                let height = self.height_cm(x, z).max(original + PARAPET_CM);
                self.move_earth(x, z, height, Surface::Spoil);
            }
        }
    }

    /// Presses the earth back into a trench, or what is left of one. Returns whether
    /// there was anything to fill.
    pub fn fill(&mut self, x: usize, z: usize) -> bool {
        let there = self.surface(x, z) == Surface::Trench;
        if there {
            self.set(x, z, self.original_cm(x, z), Surface::Spoil);
        }
        there
    }

    /// Blows a crater. Nearby steep earth slumps, which is how shelling
    /// gradually fills a trench in.
    pub fn explode(&mut self, centre: Vec2, radius_cm: i32, depth_cm: i32) {
        if radius_cm <= 0 || depth_cm <= 0 {
            return;
        }
        let centre = centre.to_cm();
        let reach = radius_cm * 8 / 5;
        let area = self.cells_around(&[centre], reach);
        for (x, z) in area.clone() {
            let distance = distance_to_line_cm(cell_centre_cm(x, z), &[centre]);
            let height = self.bare_cm(x, z);
            let surface = self.surface(x, z);
            if distance < radius_cm {
                let (r, d) = (i64::from(radius_cm), i64::from(distance));
                let bowl = (i64::from(depth_cm) * (r * r - d * d) / (r * r)) as i32;
                let below = self.original_cm(x, z) - bowl;
                let height = if surface == Surface::Masonry {
                    height - bowl
                } else if height < below {
                    // Earth falls back into anything deeper than this crater,
                    // so a mortar knocks a trench in instead of deepening it.
                    height + (below - height) / 3
                } else {
                    below
                };
                let standing = height - self.original_cm(x, z) > MAX_SPOIL_CM;
                // Blown rock is still rock, or shelling a cliff would make a
                // ramp of loose earth that infantry can climb.
                let surface = match surface {
                    Surface::Masonry if standing => surface,
                    Surface::Rock => surface,
                    _ => Surface::Scorched,
                };
                self.move_earth(x, z, height, surface);
            } else if distance < reach && surface != Surface::Masonry && !self.knock_off(x, z) {
                let rim = depth_cm * (reach - distance) / (reach - radius_cm) / 4;
                // Later shells throw the same earth about. The rim stops growing.
                let top = height.max(self.original_cm(x, z) + depth_cm / 5);
                let surface = match surface {
                    Surface::Trench | Surface::Rock | Surface::BrokenWall0 => surface,
                    // It lies on top of the earth, or is thrown up with it.
                    _ if surface.coils().is_some() => surface,
                    _ => Surface::Spoil,
                };
                self.move_earth(x, z, (height + rim).min(top), surface);
            }
        }
        self.slump(area);
    }

    /// Lets steps steeper than loose earth can hold spill part of the way down.
    /// All flows are worked out before any is applied, so the result does not
    /// lean towards the corner the loop starts from.
    fn slump(&mut self, area: Area) {
        let mut flows = Vec::new();
        for (x, z) in area.clone() {
            for (nx, nz) in [(x + 1, z), (x, z + 1)] {
                if !area.contains(nx, nz)
                    || self.surface(x, z).is_built()
                    || self.surface(nx, nz).is_built()
                {
                    continue;
                }
                let step = self.height_cm(x, z) - self.height_cm(nx, nz);
                let excess = step.abs() - STEEPEST_STEP_CM;
                if excess > 0 {
                    let flow = excess / 4 * step.signum();
                    flows.push((x, z, -flow));
                    flows.push((nx, nz, flow));
                }
            }
        }
        for (x, z, change) in flows {
            let height = self.height_cm(x, z) + change;
            self.move_earth(x, z, height, self.surface(x, z));
        }
    }

    /// The cells whose centres may lie within `margin_cm` of the points.
    pub(crate) fn cells_around(&self, points_cm: &[[i32; 2]], margin_cm: i32) -> Area {
        let range = |axis: usize| {
            let values = points_cm.iter().map(|p| p[axis]);
            let low = values.clone().min().unwrap_or(0).saturating_sub(margin_cm);
            let high = values.max().unwrap_or(-1).saturating_add(margin_cm);
            let cell = |cm: i32| (cm.max(0) / 100) as usize;
            let end = if high < 0 { 0 } else { cell(high) + 1 };
            (cell(low), end.min(self.size))
        };
        Area {
            x: range(0),
            z: range(1),
            next: (range(0).0, range(1).0),
        }
    }
}

pub(crate) const TRENCH_HALF_WIDTH_CM: i32 = 110;
/// From the middle of the trench to the outer foot of its bank.
pub(crate) const TRENCH_BANK_CM: i32 = 270;
/// The most that neighbouring cells of loose earth differ after settling.
const STEEPEST_STEP_CM: i32 = 100;

/// Heights stay far inside `i16`. Saturating covers absurd map data.
fn centimetres(value: i32) -> i16 {
    value.clamp(i32::from(i16::MIN), i32::from(i16::MAX)) as i16
}

pub(crate) fn cell_centre_cm(x: usize, z: usize) -> [i32; 2] {
    [x as i32 * 100 + 50, z as i32 * 100 + 50]
}

/// Distance to the nearest part of a line through the points. A single point
/// is a line of no length.
pub(crate) fn distance_to_line_cm(p: [i32; 2], line_cm: &[[i32; 2]]) -> i32 {
    nearest_on_line_cm(p, line_cm).0
}

/// How far it is to a line, and how far along the line the nearest part is.
pub(crate) fn nearest_on_line_cm(p: [i32; 2], line_cm: &[[i32; 2]]) -> (i32, i32) {
    let square = |v: [i64; 2]| v[0] * v[0] + v[1] * v[1];
    let sub = |a: [i32; 2], b: [i32; 2]| [0, 1].map(|i| i64::from(a[i]) - i64::from(b[i]));
    let narrow = |v: i64| i32::try_from(v).unwrap_or(i32::MAX);
    if let [only] = line_cm {
        return (narrow(square(sub(p, *only)).isqrt()), 0);
    }
    let mut best = (i64::MAX, 0);
    let mut before = 0;
    for pair in line_cm.windows(2) {
        let (way, offset) = (sub(pair[1], pair[0]), sub(p, pair[0]));
        let squared = square(way).max(1);
        let length = square(way).isqrt();
        let t = (offset[0] * way[0] + offset[1] * way[1]).clamp(0, squared);
        let distance = square([0, 1].map(|i| offset[i] - way[i] * t / squared));
        if distance < best.0 {
            best = (distance, before + length * t / squared);
        }
        before += length;
    }
    (narrow(best.0.isqrt()), narrow(best.1))
}

pub(crate) fn line_length_cm(line_cm: &[[i32; 2]]) -> i32 {
    let length = |pair: &[[i32; 2]]| {
        let way = [0, 1].map(|i| i64::from(pair[1][i]) - i64::from(pair[0][i]));
        (way[0] * way[0] + way[1] * way[1]).isqrt()
    };
    let total: i64 = line_cm.windows(2).map(length).sum();
    i32::try_from(total).unwrap_or(i32::MAX)
}

/// A rectangle of cells, row by row.
#[derive(Clone)]
pub(crate) struct Area {
    x: (usize, usize),
    z: (usize, usize),
    next: (usize, usize),
}

impl Area {
    fn contains(&self, x: usize, z: usize) -> bool {
        (self.x.0..self.x.1).contains(&x) && (self.z.0..self.z.1).contains(&z)
    }
}

impl Iterator for Area {
    type Item = (usize, usize);

    fn next(&mut self) -> Option<(usize, usize)> {
        let (x, z) = self.next;
        if !self.contains(x, z) {
            return None;
        }
        self.next = if x + 1 < self.x.1 {
            (x + 1, z)
        } else {
            (self.x.0, z + 1)
        };
        Some((x, z))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Vec2;
    use std::vec::Vec;

    const TRENCH: [[i32; 2]; 2] = [[2_000, 3_200], [4_400, 3_200]];

    fn with_trench() -> Terrain {
        let mut t = Terrain::flat(64);
        t.dig_trench(&TRENCH);
        t
    }

    /// How far the highest ground within 4 m stands above the trench floor,
    /// on each side, at the given place along the trench.
    fn protection(t: &Terrain, x: usize) -> (i32, i32) {
        let floor = (31..=32).map(|z| t.height_cm(x, z)).min().unwrap();
        let bank =
            |zs: core::ops::Range<usize>| zs.map(|z| t.height_cm(x, z)).max().unwrap() - floor;
        (bank(27..31), bank(33..37))
    }

    fn changed(before: &[u32], after: &[u32]) -> Vec<usize> {
        (0..before.len())
            .filter(|&i| before[i] != after[i])
            .collect()
    }

    #[test]
    fn a_trench_has_a_floor_at_trench_depth_and_a_bank_on_both_sides() {
        let t = with_trench();
        assert_eq!(t.height_cm(30, 31), -TRENCH_DEPTH_CM);
        assert_eq!(t.height_cm(30, 32), -TRENCH_DEPTH_CM);
        assert_eq!(t.surface(30, 31), Surface::Trench);
        assert_eq!(t.height_cm(30, 30), PARAPET_CM);
        assert_eq!(t.height_cm(30, 33), PARAPET_CM);
        assert_eq!(t.surface(30, 33), Surface::Spoil);
        assert_eq!(t.height_cm(30, 36), 0);
        assert_eq!(t.original_cm(30, 31), 0, "the original height is kept");
    }

    #[test]
    fn crossing_trenches_join_instead_of_blocking_each_other_with_spoil() {
        let mut t = with_trench();
        t.dig_trench(&[[3_200, 2_000], [3_200, 4_400]]);
        for z in 22..42 {
            assert_eq!(t.surface(32, z), Surface::Trench, "z {z}");
        }
        for x in 22..42 {
            assert_eq!(t.surface(x, 32), Surface::Trench, "x {x}");
        }
    }

    #[test]
    fn a_crater_is_deepest_in_the_middle_with_a_raised_rim() {
        let mut t = Terrain::flat(64);
        t.explode(Vec2::from_cm([3_250, 3_250]), 350, 140);
        let depth = -t.height_cm(32, 32);
        assert!((110..=140).contains(&depth), "{depth}");
        assert!(t.height_cm(34, 32) > t.height_cm(32, 32));
        assert!(t.height_cm(36, 32) > 0, "rim");
        assert_eq!(t.height_cm(40, 32), 0, "ground further away is untouched");
        assert_eq!(t.surface(32, 32), Surface::Scorched);
    }

    #[test]
    fn a_bigger_shell_leaves_a_wider_and_deeper_crater() {
        let crater = |radius, depth| {
            let mut t = Terrain::flat(64);
            t.explode(Vec2::from_cm([3_250, 3_250]), radius, depth);
            let below = (0..64).filter(|&x| t.height_cm(x, 32) < -10).count();
            (below, -t.height_cm(32, 32))
        };
        let (small, large) = (crater(200, 60), crater(450, 180));
        assert!(
            large.0 > small.0 && large.1 > small.1,
            "{small:?} {large:?}"
        );
    }

    #[test]
    fn no_amount_of_shelling_goes_past_the_depth_and_spoil_limits() {
        let mut t = with_trench();
        for i in 0..200 {
            let at = [2_800 + (i * 37) % 900, 2_800 + (i * 53) % 900];
            t.explode(Vec2::from_cm(at), 400, 200);
        }
        for z in 0..64 {
            for x in 0..64 {
                let h = t.height_cm(x, z);
                assert!((-MAX_DEPTH_CM..=MAX_SPOIL_CM).contains(&h), "{x},{z}: {h}");
            }
        }
    }

    #[test]
    fn one_shell_damages_a_trench_and_repeated_shelling_collapses_it() {
        let mut t = with_trench();
        let (north, south) = protection(&t, 32);
        assert_eq!((north, south), (230, 230));
        let hit = |t: &mut Terrain| t.explode(Vec2::from_cm([3_250, 3_200]), 300, 90);

        hit(&mut t);
        let (north, south) = protection(&t, 32);
        assert!(north.min(south) >= 130, "still a trench: {north} {south}");

        for _ in 0..9 {
            hit(&mut t);
        }
        let (north, south) = protection(&t, 32);
        let across: Vec<i32> = (26..38).map(|z| t.height_cm(32, z)).collect();
        assert!(north.max(south) < 110, "now a hollow: {across:?}");
        assert_eq!(protection(&t, 24), (230, 230), "the rest still stands");
    }

    #[test]
    fn slumping_moves_earth_symmetrically() {
        let mut t = Terrain::flat(64);
        t.explode(Vec2::from_cm([3_200, 3_200]), 400, 200);
        for z in 20..32 {
            for x in 20..32 {
                let h = t.height_cm(x, z);
                assert_eq!(t.height_cm(63 - x, z), h, "mirrored in x at {x},{z}");
                assert_eq!(t.height_cm(x, 63 - z), h, "mirrored in z at {x},{z}");
                assert_eq!(t.height_cm(z, x), h, "mirrored diagonally at {x},{z}");
            }
        }
    }

    #[test]
    fn a_change_touches_only_the_chunks_it_reaches() {
        let mut t = Terrain::flat(96);
        let before = t.versions().to_vec();
        t.explode(Vec2::from_cm([1_600, 1_600]), 300, 100);
        assert_eq!(changed(&before, t.versions()), [0]);

        let before = t.versions().to_vec();
        t.explode(Vec2::from_cm([6_400, 1_600]), 300, 100);
        assert_eq!(changed(&before, t.versions()), [1, 2], "across a border");
    }

    #[test]
    fn explosions_at_and_beyond_the_edge_are_safe() {
        let mut t = Terrain::flat(32);
        for at in [[0, 0], [3_200, 3_200], [-5_000, 100], [i32::MAX, i32::MIN]] {
            t.explode(Vec2::from_cm(at), 500, 200);
        }
        assert!(t.height_cm(0, 0) < 0);
        t.explode(Vec2::from_cm([1_600, 1_600]), 0, 200);
        assert_eq!(t.height_cm(16, 16), 0, "no radius, no crater");
    }

    #[test]
    fn a_wall_stands_on_the_ground_and_does_not_slump() {
        let mut t = Terrain::flat(64);
        t.shape(30, 30, 200, Surface::Soil);
        t.build_wall(30, 30, 300);
        assert_eq!((t.original_cm(30, 30), t.height_cm(30, 30)), (200, 500));
        t.explode(Vec2::from_cm([3_650, 3_050]), 400, 100);
        assert_eq!(t.height_cm(30, 30), 500, "near miss");
        t.explode(Vec2::from_cm([3_050, 3_050]), 300, 100);
        assert!(t.height_cm(30, 30) < 500, "direct hit");
    }

    #[test]
    fn shelled_rock_is_dented_but_stays_rock() {
        let mut terrain = Terrain::flat(64);
        for (x, z) in terrain.cells_around(&[[3_200, 3_200]], 900) {
            terrain.shape(x, z, 0, Surface::Rock);
        }
        terrain.explode(Vec2::from_cm([3_200, 3_200]), 400, 150);
        assert!(terrain.height_cm(32, 32) < -100);
        assert_eq!(terrain.surface(32, 32), Surface::Rock);
        assert_eq!(terrain.surface(37, 32), Surface::Rock, "the rim");
    }
}
