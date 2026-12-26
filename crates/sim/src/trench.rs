//! Planned trenches: where one may be dug, and what digging does to the ground.
//!
//! A line is cut into sections about 1 m long. How far a section has come is
//! read from the ground, so work can stop, go on later or be undone by a shell
//! without anything here having to know.

use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::terrain::{
    PARAPET_CM, Surface, TRENCH_BANK_CM, TRENCH_DEPTH_CM, TRENCH_HALF_WIDTH_CM, Terrain,
    cell_centre_cm, line_length_cm, nearest_on_line_cm,
};
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// Longer lines are cut off here.
pub const LONGEST_CM: i32 = 12_000;
pub const MOST_POINTS: usize = 32;
/// Trenches keep this far from the edge of the map.
const EDGE_CM: i32 = 400;
/// The ground changes in steps of this size. Smaller steps look smoother, but
/// every step makes routes and meshes out of date.
const STEP_CM: i32 = 20;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Serialize, Deserialize)]
pub struct TrenchId(pub u16);

/// A trench that somebody ordered and that is not finished.
#[derive(Clone, Hash, Debug)]
pub struct TrenchPlan {
    pub id: TrenchId,
    pub owner: PlayerId,
    pub sections: Vec<Section>,
}

#[derive(Clone, Hash, Debug)]
pub struct Section {
    /// Its middle.
    pub at: Vec2,
    /// The way the trench runs here, with length 1.
    pub along: Vec2,
    /// False if rock, masonry or the edge of the map is in the way.
    pub valid: bool,
    floor: Vec<(u16, u16)>,
    bank: Vec<(u16, u16)>,
    /// Digging done, in metres, since the ground last changed.
    work: Fx,
}

/// Cuts a line into sections. The first ones are at the start of the line.
pub fn lay_out(terrain: &Terrain, line_cm: &[[i32; 2]]) -> Vec<Section> {
    let line = &shorten(terrain, line_cm)[..];
    if line.is_empty() {
        return Vec::new();
    }
    let length = line_length_cm(line);
    let count = ((length + 50) / 100).max(1);
    let mut sections: Vec<Section> = (0..count)
        .map(|k| {
            let middle = (2 * i64::from(k) + 1) * i64::from(length) / (2 * i64::from(count));
            let (at, along) = point_on(line, middle as i32);
            Section {
                at,
                along,
                valid: true,
                floor: Vec::new(),
                bank: Vec::new(),
                work: Fx::ZERO,
            }
        })
        .collect();
    for (x, z) in terrain.cells_around(line, TRENCH_BANK_CM) {
        let (distance, along) = nearest_on_line_cm(cell_centre_cm(x, z), line);
        let k = i64::from(along) * i64::from(count) / i64::from(length.max(1));
        let section = &mut sections[(k as usize).min(count as usize - 1)];
        let cell = (x as u16, z as u16);
        if distance <= TRENCH_HALF_WIDTH_CM {
            section.floor.push(cell);
        } else if distance <= TRENCH_BANK_CM {
            section.bank.push(cell);
        }
    }
    let size = Fx::from_int(terrain.size() as i32);
    let edge = Fx::from_cm(EDGE_CM);
    for section in &mut sections {
        let inside = |v: Fx| v >= edge && v <= size - edge;
        section.valid = inside(section.at.x)
            && inside(section.at.z)
            && section.floor.iter().all(|&(x, z)| {
                let surface = terrain.surface(usize::from(x), usize::from(z));
                !matches!(surface, Surface::Rock | Surface::Masonry) && !surface.is_solid()
            });
    }
    sections
}

/// How much of what can be dug has been dug, in percent. This is 100 only if
/// nothing is left to do.
pub fn percent_dug(terrain: &Terrain, sections: &[Section]) -> i32 {
    let mut count = 0;
    let mut left = 0;
    for section in sections.iter().filter(|s| s.valid) {
        count += 1;
        if !section.is_done(terrain) {
            left += section.left_cm(terrain).clamp(1, TRENCH_DEPTH_CM);
        }
    }
    let all = count * TRENCH_DEPTH_CM;
    if all == 0 {
        return 0;
    }
    100 * (all - left) / all
}

/// Keeps the line on the map and within the limits.
fn shorten(terrain: &Terrain, line_cm: &[[i32; 2]]) -> Vec<[i32; 2]> {
    let size = terrain.size() as i32 * 100;
    let mut line: Vec<[i32; 2]> = Vec::new();
    let mut left = LONGEST_CM;
    for point in line_cm.iter().take(MOST_POINTS) {
        let point = point.map(|v| v.clamp(0, size));
        let Some(&last) = line.last() else {
            line.push(point);
            continue;
        };
        let length = line_length_cm(&[last, point]);
        if length > left {
            line.push([0, 1].map(|i| last[i] + (point[i] - last[i]) * left / length));
            break;
        }
        left -= length;
        line.push(point);
    }
    line
}

/// The point so many centimetres along a line, and the way the line runs there.
fn point_on(line_cm: &[[i32; 2]], along_cm: i32) -> (Vec2, Vec2) {
    let mut left = along_cm;
    let mut found = (Vec2::from_cm(line_cm[0]), Vec2::ZERO);
    for pair in line_cm.windows(2) {
        let (from, to) = (Vec2::from_cm(pair[0]), Vec2::from_cm(pair[1]));
        let length = line_length_cm(pair);
        if length == 0 {
            continue;
        }
        let way = (to - from).with_length(Fx::from_int(1));
        found = (from + way * Fx::from_cm(left.min(length)), way);
        if left <= length {
            break;
        }
        left -= length;
    }
    if found.1 == Vec2::ZERO {
        found.1 = Vec2::new(Fx::from_int(1), Fx::ZERO);
    }
    found
}

impl Section {
    /// The cells to dig, or those that the earth goes on.
    pub fn cells(&self, bank: bool) -> &[(u16, u16)] {
        if bank { &self.bank } else { &self.floor }
    }

    /// The cells to dig, and those next to them.
    pub fn floor_and_edge(&self) -> impl Iterator<Item = (u16, u16)> + '_ {
        self.floor.iter().flat_map(|&(x, z)| {
            let (left, up) = (x.saturating_sub(1), z.saturating_sub(1));
            [(x, z), (x + 1, z), (x, z + 1), (left, z), (x, up)]
        })
    }

    /// How far the highest part of the floor still has to go down.
    pub fn left_cm(&self, terrain: &Terrain) -> i32 {
        let above = self.floor.iter().map(|&(x, z)| {
            let (x, z) = (usize::from(x), usize::from(z));
            terrain.height_cm(x, z) - (terrain.original_cm(x, z) - TRENCH_DEPTH_CM)
        });
        above.max().unwrap_or(0).max(0)
    }

    pub fn is_done(&self, terrain: &Terrain) -> bool {
        let lined = |&(x, z): &(u16, u16)| terrain.surface(x.into(), z.into()) == Surface::Trench;
        self.floor.iter().all(lined)
    }

    /// Whether there is anything for a digger to do.
    pub fn is_open(&self, terrain: &Terrain) -> bool {
        self.valid && !self.is_done(terrain) && !self.is_built_over(terrain)
    }

    fn is_built_over(&self, terrain: &Terrain) -> bool {
        let solid = |&(x, z): &(u16, u16)| terrain.surface(x.into(), z.into()).is_solid();
        self.floor.iter().any(solid)
    }

    /// Does `amount` metres of digging. Returns whether the ground changed.
    pub fn dig(&mut self, terrain: &mut Terrain, amount: Fx) -> bool {
        self.work += amount;
        let step = Fx::from_cm(STEP_CM);
        let mut changed = false;
        while self.work >= step && self.is_open(terrain) {
            self.work -= step;
            self.deepen(terrain);
            changed = true;
        }
        changed
    }

    fn deepen(&self, terrain: &mut Terrain) {
        // The highest parts first, so that the floor stays level.
        let left = (self.left_cm(terrain) - STEP_CM).max(0);
        let surface = if left == 0 {
            Surface::Trench
        } else {
            Surface::Spoil
        };
        for &(x, z) in &self.floor {
            let (x, z) = (usize::from(x), usize::from(z));
            // A trench that is joined stays as it is.
            if terrain.surface(x, z) == Surface::Trench {
                continue;
            }
            let floor = terrain.original_cm(x, z) - TRENCH_DEPTH_CM;
            let height = if left == 0 {
                // Also fills what a shell had made too deep.
                floor
            } else {
                terrain.height_cm(x, z).min(floor + left)
            };
            terrain.move_earth(x, z, height, surface);
        }
        let bank = PARAPET_CM * (TRENCH_DEPTH_CM - left).max(0) / TRENCH_DEPTH_CM;
        for &(x, z) in &self.bank {
            let (x, z) = (usize::from(x), usize::from(z));
            if !matches!(
                terrain.surface(x, z),
                Surface::Trench | Surface::Rock | Surface::Masonry
            ) {
                let height = terrain
                    .height_cm(x, z)
                    .max(terrain.original_cm(x, z) + bank);
                terrain.move_earth(x, z, height, Surface::Spoil);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec;

    const LINE: [[i32; 2]; 3] = [[1_000, 1_000], [3_000, 1_500], [3_500, 4_000]];

    fn finish(terrain: &mut Terrain, sections: &mut [Section]) {
        for section in sections {
            for _ in 0..100 {
                section.dig(terrain, Fx::from_cm(20));
            }
        }
    }

    fn cells(terrain: &Terrain) -> Vec<(i32, Surface)> {
        let n = terrain.size();
        let cell = |i: usize| {
            (
                terrain.height_cm(i % n, i / n),
                terrain.surface(i % n, i / n),
            )
        };
        (0..n * n).map(cell).collect()
    }

    #[test]
    fn a_dug_trench_ends_up_the_same_as_one_that_comes_with_the_map() {
        let mut dug = Terrain::flat(64);
        let mut sections = lay_out(&dug, &LINE);
        finish(&mut dug, &mut sections);
        let mut built = Terrain::flat(64);
        built.dig_trench(&LINE);
        assert_eq!(cells(&dug), cells(&built));
        assert!(sections.iter().all(|s| s.is_done(&dug)));
    }

    #[test]
    fn sections_are_a_metre_long_and_follow_the_line() {
        let sections = lay_out(&Terrain::flat(64), &[[1_000, 1_000], [3_000, 1_000]]);
        assert_eq!(sections.len(), 20);
        assert_eq!(sections[0].at.to_cm(), [1_050, 1_000]);
        assert_eq!(sections[19].at.to_cm(), [2_950, 1_000]);
        assert_eq!(sections[7].along.to_cm(), [100, 0]);
        // A click without a drag makes a hole for one.
        assert_eq!(lay_out(&Terrain::flat(64), &[[1_000, 1_000]]).len(), 1);
        assert!(lay_out(&Terrain::flat(64), &[]).is_empty());
    }

    #[test]
    fn half_the_work_makes_half_the_depth_and_half_the_bank() {
        let mut terrain = Terrain::flat(64);
        let mut sections = lay_out(&terrain, &[[1_000, 3_050], [2_000, 3_050]]);
        for section in &mut sections {
            section.dig(&mut terrain, Fx::from_cm(TRENCH_DEPTH_CM / 2));
        }
        assert_eq!(terrain.height_cm(15, 30), -TRENCH_DEPTH_CM / 2);
        assert_eq!(terrain.height_cm(15, 32), PARAPET_CM / 2);
        assert_eq!(terrain.surface(15, 30), Surface::Spoil, "no timber yet");
        assert_eq!(sections[5].left_cm(&terrain), TRENCH_DEPTH_CM / 2);
    }

    #[test]
    fn many_small_shares_of_work_add_up() {
        let mut terrain = Terrain::flat(64);
        let mut sections = lay_out(&terrain, &[[1_000, 3_050]]);
        let changes = (0..40)
            .filter(|_| sections[0].dig(&mut terrain, Fx::from_cm(1) + Fx::from_raw(1)))
            .count();
        assert_eq!(changes, 2);
        assert_eq!(terrain.height_cm(10, 30), -40);
    }

    #[test]
    fn rock_masonry_and_the_edge_of_the_map_are_invalid_and_stay_untouched() {
        let mut terrain = Terrain::flat(64);
        terrain.shape(20, 30, 500, Surface::Rock);
        terrain.build_wall(30, 30, 300);
        let before = terrain.clone();
        let mut sections = lay_out(&terrain, &[[100, 3_050], [4_000, 3_050]]);
        let invalid: Vec<i32> = sections
            .iter()
            .filter(|s| !s.valid)
            .map(|s| s.at.to_cm()[0] / 100)
            .collect();
        assert_eq!(invalid, [1, 2, 3, 20, 30]);
        finish(&mut terrain, &mut sections);
        for x in [1, 20, 30] {
            assert_eq!(terrain.height_cm(x, 30), before.height_cm(x, 30));
            assert_eq!(terrain.surface(x, 30), before.surface(x, 30));
        }
        assert_eq!(terrain.height_cm(25, 30), -TRENCH_DEPTH_CM);
    }

    #[test]
    fn a_new_trench_joins_an_old_one_without_filling_it_in() {
        let mut terrain = Terrain::flat(64);
        terrain.dig_trench(&[[1_000, 3_050], [5_000, 3_050]]);
        let mut sections = lay_out(&terrain, &[[3_050, 1_000], [3_050, 3_050]]);
        assert!(sections.last().is_some_and(|s| s.is_done(&terrain)));
        finish(&mut terrain, &mut sections);
        for z in 11..30 {
            assert_eq!(terrain.height_cm(30, z), -TRENCH_DEPTH_CM, "at {z}");
        }
        for x in 11..49 {
            assert_eq!(terrain.surface(x, 30), Surface::Trench, "at {x}");
        }
    }

    #[test]
    fn a_trench_keeps_its_timber_while_another_is_joined_to_it() {
        let mut terrain = Terrain::flat(64);
        terrain.dig_trench(&[[1_000, 3_050], [3_000, 3_050]]);
        let before = terrain.clone();
        for section in &mut lay_out(&terrain, &[[3_000, 3_050], [4_000, 3_050]]) {
            section.dig(&mut terrain, Fx::from_cm(TRENCH_DEPTH_CM / 2));
        }
        // Next to the end of the trench, and further on.
        assert_eq!(terrain.surface(30, 29), Surface::Spoil);
        assert_eq!(terrain.surface(35, 30), Surface::Spoil);
        let cells = (0..64 * 64).map(|i| (i % 64, i / 64));
        for (x, z) in cells.filter(|&(x, z)| before.surface(x, z) == Surface::Trench) {
            assert_eq!(terrain.surface(x, z), Surface::Trench, "at {x}, {z}");
        }
    }

    #[test]
    fn a_shell_undoes_work_and_digging_makes_it_good() {
        let mut terrain = Terrain::flat(64);
        let mut sections = lay_out(&terrain, &[[1_000, 3_050], [5_000, 3_050]]);
        finish(&mut terrain, &mut sections);
        for _ in 0..3 {
            terrain.explode(Vec2::from_cm([3_050, 3_050]), 300, 100);
        }
        assert!(!sections[20].is_done(&terrain));
        finish(&mut terrain, &mut sections);
        assert!(sections.iter().all(|s| s.is_done(&terrain)));
        assert_eq!(terrain.height_cm(30, 30), -TRENCH_DEPTH_CM);
    }

    #[test]
    fn absurd_lines_are_cut_short() {
        let terrain = Terrain::flat(256);
        let far = [[-900, 500], [i32::MAX, i32::MAX]];
        assert_eq!(lay_out(&terrain, &far).len(), 120);
        let zigzag = vec![[500, 500]; 5_000];
        assert_eq!(lay_out(&terrain, &zigzag).len(), 1);
    }
}
