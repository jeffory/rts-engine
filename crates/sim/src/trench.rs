//! Planned trenches: where one may be dug, and what digging does to the ground.
//!
//! A line is cut into sections about 1 m long. How far a section has come is
//! read from the ground, so work can stop, go on later or be undone by a shell
//! without anything here having to know.

mod laid;

pub use laid::{LineKind, lay_out_laid};

use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::terrain::{
    LAYER_CM, PARAPET_CM, Surface, TRENCH_BANK_CM, TRENCH_DEPTH_CM, TRENCH_HALF_WIDTH_CM, Terrain,
    cell_centre_cm, line_length_cm, nearest_on_line_cm,
};
use alloc::vec::Vec;
use core::hash::{Hash, Hasher};
use core::ops::{Deref, DerefMut};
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

/// A trench that somebody ordered, or one that is finished. It stays known, so
/// that it can be mended.
#[derive(Clone, Hash, Debug)]
pub struct TrenchPlan {
    pub id: TrenchId,
    /// Whoever ordered it or worked on it last. Nobody, if it came with the map.
    pub owner: Option<PlayerId>,
    /// All of it was dug once. If there is anything to dig now, it is damaged.
    pub finished: bool,
    pub sections: Vec<Section>,
}

#[derive(Clone, Hash, Debug)]
pub struct Section {
    /// Its middle, or the place of the mine.
    pub at: Vec2,
    /// The way the trench runs here, with length 1.
    pub along: Vec2,
    /// False if rock, masonry or the edge of the map is in the way.
    pub valid: bool,
    /// Somebody has dug here, or laid the mine. The ground does not tell: it may be
    /// a crater.
    begun: bool,
    floor: Vec<(u16, u16)>,
    bank: Vec<(u16, u16)>,
    /// Digging done, in metres, since the ground last changed.
    work: Fx,
    /// It is part of something that is laid on what is the floor of others.
    laid: Added<LineKind>,
    /// There was nothing to do here when it was planned, but whoever did that had
    /// not seen it. It counts as open until one of them does. False from then on.
    unseen: Added<bool>,
    /// Those who have not seen that it was mended, or that it was broken if it is a
    /// low wall or wire and theirs.
    missed: Added<Vec<PlayerId>>,
}

/// Cuts a line into sections. The first ones are at the start of the line.
pub fn lay_out(terrain: &Terrain, line_cm: &[[i32; 2]]) -> Vec<Section> {
    let line = &shorten(terrain, line_cm, LONGEST_CM)[..];
    let cells = terrain.cells_around(line, TRENCH_BANK_CM);
    let mut sections = lay_out_line(terrain, line, 100, cells, |section, cell, distance| {
        if distance <= TRENCH_HALF_WIDTH_CM {
            section.floor.push(cell);
        } else if distance <= TRENCH_BANK_CM {
            section.bank.push(cell);
        }
    });
    for section in &mut sections {
        section.valid &= section.is_earth(terrain);
        section.begun = section.is_done(terrain);
    }
    sections
}

/// The same for anything that is made along a line, with a section every so many
/// centimetres. `put` gets each cell with the section it belongs to, and how far
/// it is from the line.
fn lay_out_line(
    terrain: &Terrain,
    line: &[[i32; 2]],
    every_cm: i32,
    cells: impl Iterator<Item = (usize, usize)>,
    put: impl Fn(&mut Section, (u16, u16), i32),
) -> Vec<Section> {
    if line.is_empty() {
        return Vec::new();
    }
    let length = line_length_cm(line);
    let count = ((length + every_cm / 2) / every_cm).max(1);
    let mut sections: Vec<Section> = (0..count)
        .map(|k| {
            let middle = (2 * i64::from(k) + 1) * i64::from(length) / (2 * i64::from(count));
            let (at, along) = point_on(line, middle as i32);
            Section {
                at,
                along,
                valid: is_on_map(terrain, at),
                begun: false,
                unseen: Added(None),
                missed: Added(None),
                floor: Vec::new(),
                bank: Vec::new(),
                work: Fx::ZERO,
                laid: Added(None),
            }
        })
        .collect();
    for (x, z) in cells {
        let (distance, along) = nearest_on_line_cm(cell_centre_cm(x, z), line);
        let k = i64::from(along) * i64::from(count) / i64::from(length.max(1));
        let section = &mut sections[(k as usize).min(count as usize - 1)];
        put(section, (x as u16, z as u16), distance);
    }
    sections
}

fn is_on_map(terrain: &Terrain, at: Vec2) -> bool {
    let size = Fx::from_int(terrain.size() as i32);
    let edge = Fx::from_cm(EDGE_CM);
    let inside = |v: Fx| v >= edge && v <= size - edge;
    inside(at.x) && inside(at.z)
}

/// How much of what can be dug has been dug, in percent. This is 100 only if
/// nothing is left to do.
pub fn percent_dug(terrain: &Terrain, sections: &[Section]) -> i32 {
    let to_dig = sections.iter().filter_map(|s| s.to_dig_cm(terrain));
    percent(to_dig, whole_cm(sections))
}

/// How far each of these has to go down in all, or up.
pub fn whole_cm(sections: &[Section]) -> i32 {
    let laid = sections.first().and_then(Section::laid);
    laid.map_or(TRENCH_DEPTH_CM, |kind| kind.whole_cm())
}

/// The same from how far each section still has to go, and how far that is in
/// all.
pub fn percent(to_dig_cm: impl Iterator<Item = i32>, whole_cm: i32) -> i32 {
    let mut count = 0;
    let mut left = 0;
    for to_dig in to_dig_cm {
        count += 1;
        left += to_dig.min(whole_cm);
    }
    let all = count * whole_cm;
    if all == 0 {
        return 0;
    }
    100 * (all - left) / all
}

/// Does `amount` metres of digging on a section of one of these. Returns
/// whether the ground changed.
pub fn dig(
    plans: &mut [TrenchPlan],
    plan: usize,
    section: usize,
    terrain: &mut Terrain,
    amount: Fx,
) -> bool {
    let (before, rest) = plans.split_at_mut(plan);
    let Some((own, after)) = rest.split_first_mut() else {
        return false;
    };
    // Two that are dug next to each other would fill each other in for ever.
    let others = |terrain: &Terrain, cell| {
        let mut others = before.iter().chain(&*after);
        others.any(|p| p.is_digging(terrain, cell))
    };
    own.sections[section].dig(terrain, amount, others)
}

/// Keeps the line on the map and within the limits.
fn shorten(terrain: &Terrain, line_cm: &[[i32; 2]], most_cm: i32) -> Vec<[i32; 2]> {
    let size = terrain.size() as i32 * 100;
    let mut line: Vec<[i32; 2]> = Vec::new();
    let mut left = most_cm.min(LONGEST_CM);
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

/// All trenches. Those that came with the map count in the hash only once
/// somebody has worked on them, so that replays without digging stay valid.
#[derive(Clone, Debug, Default)]
pub struct Trenches(pub Vec<TrenchPlan>);

impl Hash for Trenches {
    fn hash<H: Hasher>(&self, state: &mut H) {
        let touched = || self.0.iter().filter(|p| p.owner.is_some());
        state.write_usize(touched().count());
        touched().for_each(|p| p.hash(state));
    }
}

impl Deref for Trenches {
    type Target = Vec<TrenchPlan>;

    fn deref(&self) -> &Vec<TrenchPlan> {
        &self.0
    }
}

impl DerefMut for Trenches {
    fn deref_mut(&mut self) -> &mut Vec<TrenchPlan> {
        &mut self.0
    }
}

impl TrenchPlan {
    /// What it is, if it is no trench.
    pub fn laid(&self) -> Option<LineKind> {
        self.sections.first().and_then(Section::laid)
    }

    /// Whether there is anything to dig.
    pub fn needs_work(&self, terrain: &Terrain) -> bool {
        self.sections.iter().any(|s| s.is_open(terrain))
    }

    /// Whether a cell is part of this trench and half dug.
    fn is_digging(&self, terrain: &Terrain, cell: (u16, u16)) -> bool {
        let mut begun = self.sections.iter().filter(|s| s.begun);
        begun.any(|s| s.floor.contains(&cell) && s.is_open(terrain))
    }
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
            terrain.bare_cm(x, z) - (terrain.original_cm(x, z) - TRENCH_DEPTH_CM)
        });
        above.max().unwrap_or(0).max(0)
    }

    /// The same, but 0 once it is done and at least 1 before that. Nothing where
    /// nobody can dig. For what is laid it is how far that has to go up.
    pub fn to_dig_cm(&self, terrain: &Terrain) -> Option<i32> {
        if let Some(kind) = self.laid() {
            return self.missing_cm(kind, terrain).filter(|_| self.valid);
        }
        let left = || self.left_cm(terrain).max(1);
        let to_dig = |done: bool| if done { 0 } else { left() };
        // What is in the way was not known when this was planned.
        let valid = match self.is_unseen() {
            true => self.is_earth(terrain),
            false => self.valid,
        };
        valid.then(|| to_dig(self.is_done(terrain)))
    }

    /// Whether there is nothing in the way that nobody can dig up.
    fn is_earth(&self, terrain: &Terrain) -> bool {
        self.floor.iter().all(|&(x, z)| {
            let surface = terrain.surface(x.into(), z.into());
            !matches!(surface, Surface::Rock | Surface::Masonry) && !surface.is_solid()
        })
    }

    pub fn is_unseen(&self) -> bool {
        self.unseen.0 == Some(true)
    }

    /// There is nothing to do here, but whoever plans it does not know that.
    pub fn keep_unseen(&mut self) {
        self.unseen = Added(Some(true));
    }

    /// Now they do, and it is as if they had known when they planned it. By now
    /// there may be something to do.
    pub fn find_out(&mut self, terrain: &Terrain) {
        self.unseen = Added(Some(false));
        if self.laid().is_none() {
            self.valid = self.is_on_map(terrain) && self.is_earth(terrain);
        }
        if self.is_open(terrain) {
            self.unseen = Added(None);
        }
    }

    pub fn missed_by(&self) -> &[PlayerId] {
        self.missed.0.as_deref().unwrap_or_default()
    }

    pub fn be_missed_by(&mut self, sides: Vec<PlayerId>) {
        self.missed = Added((!sides.is_empty()).then_some(sides));
    }

    /// Now a side has seen it.
    pub fn be_seen_by(&mut self, player: PlayerId) {
        let mut sides = self.missed.0.take().unwrap_or_default();
        sides.retain(|&side| side != player);
        self.be_missed_by(sides);
    }

    /// Whether there never was anything to do here for those who planned it.
    pub fn is_left_out(&self) -> bool {
        self.unseen.0 == Some(false) || !self.valid
    }

    /// Whether it is far enough from the edge of the map.
    pub fn is_on_map(&self, terrain: &Terrain) -> bool {
        is_on_map(terrain, self.at)
    }

    /// Whether it is trench everywhere, and nowhere much too shallow. Shells
    /// throw earth into trenches, and a little of that is no damage.
    pub fn is_done(&self, terrain: &Terrain) -> bool {
        if let Some(kind) = self.laid() {
            return self.missing_cm(kind, terrain).is_none_or(|left| left == 0);
        }
        self.is_dug(terrain)
    }

    /// Asked very often, so it looks at every cell only once.
    fn is_dug(&self, terrain: &Terrain) -> bool {
        self.floor.iter().all(|&(x, z)| {
            let (x, z) = (usize::from(x), usize::from(z));
            let floor = terrain.original_cm(x, z) - TRENCH_DEPTH_CM;
            terrain.surface(x, z) == Surface::Trench && terrain.height_cm(x, z) - floor < STEP_CM
        })
    }

    /// Whether there is anything for a digger to do, as far as their side knows.
    pub fn is_open(&self, terrain: &Terrain) -> bool {
        if self.is_unseen() {
            return true;
        }
        if self.laid().is_some() {
            return self.to_dig_cm(terrain).is_some_and(|left| left > 0);
        }
        self.valid && !self.is_dug(terrain) && !self.is_built_over(terrain)
    }

    fn is_built_over(&self, terrain: &Terrain) -> bool {
        let solid = |&(x, z): &(u16, u16)| terrain.surface(x.into(), z.into()).is_solid();
        self.floor.iter().any(solid)
    }

    /// Does `amount` metres of digging, and throws no earth where `others` dig.
    /// Returns whether the ground changed.
    fn dig(
        &mut self,
        terrain: &mut Terrain,
        amount: Fx,
        others: impl Fn(&Terrain, (u16, u16)) -> bool,
    ) -> bool {
        self.work += amount;
        let laid = self.laid();
        let step = Fx::from_cm(laid.map_or(STEP_CM, |_| LAYER_CM));
        let mut changed = false;
        while self.work >= step && self.is_open(terrain) {
            self.work -= step;
            match laid {
                Some(kind) => self.raise(kind, terrain),
                None => self.deepen(terrain, &others),
            }
            changed = true;
        }
        changed
    }

    fn deepen(&mut self, terrain: &mut Terrain, others: impl Fn(&Terrain, (u16, u16)) -> bool) {
        self.begun = true;
        // The highest parts first, so that the floor stays level. Whole steps
        // from the bottom, so that the last one always gets there.
        let left = (self.left_cm(terrain) - 1).max(0) / STEP_CM * STEP_CM;
        let surface = if left == 0 {
            Surface::Trench
        } else {
            Surface::Spoil
        };
        for &(x, z) in &self.floor {
            let (x, z) = (usize::from(x), usize::from(z));
            terrain.clear_laid(x, z);
            // What is trench already stays one, for its timber and for those
            // who are in there.
            let surface = match terrain.surface(x, z) {
                Surface::Trench => Surface::Trench,
                _ => surface,
            };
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
        for &cell in &self.bank {
            let (x, z) = (usize::from(cell.0), usize::from(cell.1));
            let there = terrain.surface(x, z);
            let kept = matches!(there, Surface::Trench | Surface::Rock | Surface::Masonry)
                || there.low_wall().is_some_and(|wall| wall.layers > 0);
            if !kept && !others(terrain, cell) {
                let height = terrain
                    .height_cm(x, z)
                    .max(terrain.original_cm(x, z) + bank);
                let on_top = there.coils().map(|_| there);
                terrain.move_earth(x, z, height, on_top.unwrap_or(Surface::Spoil));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::Rng;
    use alloc::vec;

    const LINE: [[i32; 2]; 3] = [[1_000, 1_000], [3_000, 1_500], [3_500, 4_000]];

    /// Nobody else digs anywhere.
    fn alone(_: &Terrain, _: (u16, u16)) -> bool {
        false
    }

    fn finish(terrain: &mut Terrain, sections: &mut [Section]) {
        for section in sections {
            for _ in 0..100 {
                section.dig(terrain, Fx::from_cm(20), alone);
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
            section.dig(&mut terrain, Fx::from_cm(TRENCH_DEPTH_CM / 2), alone);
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
            .filter(|_| sections[0].dig(&mut terrain, Fx::from_cm(1) + Fx::from_raw(1), alone))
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
            section.dig(&mut terrain, Fx::from_cm(TRENCH_DEPTH_CM / 2), alone);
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
    fn a_trench_hit_off_its_middle_can_be_finished() {
        let line = [[1_000, 3_050], [3_000, 3_050]];
        let mut terrain = Terrain::flat(64);
        terrain.dig_trench(&line);
        // The crater of one mortar shell.
        terrain.explode(Vec2::from_cm([2_000, 2_930]), 180, 55);
        let mut sections = lay_out(&terrain, &line);
        finish(&mut terrain, &mut sections);
        assert_eq!(percent_dug(&terrain, &sections), 100);
        assert_flat(&terrain, &sections);
    }

    /// Everything along the line is trench again, as deep as it should be.
    fn assert_flat(terrain: &Terrain, sections: &[Section]) {
        for &(x, z) in sections.iter().flat_map(|s| &s.floor) {
            let (x, z) = (usize::from(x), usize::from(z));
            let depth = terrain.original_cm(x, z) - terrain.height_cm(x, z);
            assert_eq!(depth, TRENCH_DEPTH_CM, "at {x}, {z}");
            assert_eq!(terrain.surface(x, z), Surface::Trench, "at {x}, {z}");
        }
    }

    /// Throws earth onto the floor of a trench along z = 30.5 m.
    fn raise(terrain: &mut Terrain, xs: core::ops::Range<usize>, by_cm: i32) {
        for (x, z) in xs.flat_map(|x| (29..=31).map(move |z| (x, z))) {
            if terrain.surface(x, z) == Surface::Trench {
                let height = terrain.height_cm(x, z) + by_cm;
                terrain.move_earth(x, z, height, Surface::Trench);
            }
        }
    }

    #[test]
    fn a_trench_whose_floor_was_raised_is_damaged_and_keeps_its_timber_while_it_is_dug_out() {
        let line = [[1_000, 3_050], [3_000, 3_050]];
        for by_cm in [20, 35, 100, 155] {
            let mut terrain = Terrain::flat(64);
            terrain.dig_trench(&line);
            raise(&mut terrain, 15..17, by_cm);
            let mut sections = lay_out(&terrain, &line);
            let open = sections.iter().filter(|s| s.is_open(&terrain)).count();
            assert_eq!(open, 2, "raised by {by_cm}");
            assert!((1..100).contains(&percent_dug(&terrain, &sections)));
            let lined = |t: &Terrain| cells(t).iter().filter(|c| c.1 == Surface::Trench).count();
            let before = lined(&terrain);
            let mut left = sections[5].left_cm(&terrain);
            for _ in 0..20 {
                sections[5].dig(&mut terrain, Fx::from_cm(STEP_CM), alone);
                assert_eq!(lined(&terrain), before);
                let now = sections[5].left_cm(&terrain);
                assert!(now >= left - STEP_CM, "{left} cm left, and then {now}");
                left = now;
            }
            finish(&mut terrain, &mut sections);
            assert_flat(&terrain, &sections);
        }
    }

    #[test]
    fn a_little_loose_earth_is_no_damage() {
        let line = [[1_000, 3_050], [3_000, 3_050]];
        let mut terrain = Terrain::flat(64);
        terrain.dig_trench(&line);
        raise(&mut terrain, 15..17, STEP_CM - 1);
        let sections = lay_out(&terrain, &line);
        assert!(sections.iter().all(|s| !s.is_open(&terrain)));
        assert_eq!(percent_dug(&terrain, &sections), 100);
    }

    /// Everybody digs at the same time. Returns whether that comes to an end.
    fn dig_together(terrain: &mut Terrain, plans: &mut [TrenchPlan]) -> bool {
        (0..60).any(|_| {
            for plan in 0..plans.len() {
                for section in 0..plans[plan].sections.len() {
                    dig(plans, plan, section, terrain, Fx::from_cm(STEP_CM));
                }
            }
            let mut sections = plans.iter().flat_map(|p| &p.sections);
            !sections.any(|s| s.is_open(terrain))
        })
    }

    fn plan(terrain: &Terrain, line_cm: &[[i32; 2]]) -> TrenchPlan {
        TrenchPlan {
            id: TrenchId(0),
            owner: None,
            finished: false,
            sections: lay_out(terrain, line_cm),
        }
    }

    #[test]
    fn trenches_beside_each_other_are_finished_at_any_distance() {
        for apart in (0..=700).step_by(25) {
            for slant in [0, 370] {
                let mut terrain = Terrain::flat(64);
                let line = |x: i32| [[x, 1_000], [x + slant, 3_000]];
                let lines = [line(2_000), line(2_000 + apart), line(2_000 + 2 * apart)];
                let mut plans = lines.map(|line| plan(&terrain, &line));
                assert!(dig_together(&mut terrain, &mut plans), "{apart} cm apart");
                for plan in &plans {
                    assert_flat(&terrain, &plan.sections);
                }
            }
        }
    }

    /// Shells of every size at random places around a line, a few at a time.
    fn shell(terrain: &mut Terrain, dice: &mut Rng, line_cm: &[[i32; 2]], shells: u32) {
        for _ in 0..shells {
            let (radius, depth) =
                [(90, 15), (180, 55), (240, 80), (300, 100)][dice.below(4) as usize];
            let along = dice.below(line_length_cm(line_cm) as u32) as i32;
            let (at, _) = point_on(line_cm, along);
            let reach = Fx::from_cm(500);
            let at = at + Vec2::new(dice.spread(reach), dice.spread(reach));
            terrain.explode(at, radius, depth);
        }
    }

    /// Banks are cover. A rule that spares all low ground would leave gaps.
    #[test]
    fn a_trench_across_craters_gets_its_whole_bank() {
        let mut dice = Rng::new(7);
        for round in 0..50 {
            let mut terrain = Terrain::flat(64);
            shell(&mut terrain, &mut dice, &LINE, 20);
            // One beside it that nobody has begun is no reason for a gap.
            let beside = LINE.map(|[x, z]| [x, z + 250]);
            let mut plans = [plan(&terrain, &LINE), plan(&terrain, &beside)];
            for k in 0..plans[0].sections.len() {
                for _ in 0..20 {
                    dig(&mut plans, 0, k, &mut terrain, Fx::from_cm(STEP_CM));
                }
            }
            for &(x, z) in plans[0].sections.iter().flat_map(|s| &s.bank) {
                let (x, z) = (usize::from(x), usize::from(z));
                if terrain.surface(x, z) != Surface::Trench {
                    let height = terrain.height_cm(x, z);
                    assert!(height >= PARAPET_CM, "round {round}: {height} at {x}, {z}");
                }
            }
        }
    }

    #[test]
    fn a_shelled_trench_can_always_be_rebuilt() {
        let mut dice = Rng::new(44);
        for round in 0..400 {
            let mut terrain = Terrain::flat(64);
            terrain.dig_trench(&LINE);
            let shells = 1 + dice.below(24);
            shell(&mut terrain, &mut dice, &LINE, shells);
            let mut plans = [plan(&terrain, &LINE)];
            assert!(dig_together(&mut terrain, &mut plans), "round {round}");
            assert_eq!(percent_dug(&terrain, &plans[0].sections), 100);
            for &(x, z) in plans[0].sections.iter().flat_map(|s| &s.floor) {
                let depth = -terrain.height_cm(x.into(), z.into());
                let least = TRENCH_DEPTH_CM - STEP_CM;
                assert!(depth > least, "round {round}: {depth} cm deep at {x}, {z}");
            }
        }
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
