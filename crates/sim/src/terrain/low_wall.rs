//! Low walls of sandbags. They lie on whatever ground is there, one cell wide,
//! in layers. The surface of a cell says how many are left, so whoever knows the
//! ground also knows the walls.

use super::{Surface, Terrain};
use alloc::vec::Vec;

pub const LAYER_CM: i32 = 30;
/// Layers of a wall that is finished.
pub const WHOLE: u8 = 3;
pub const LOW_WALL_CM: i32 = LAYER_CM * WHOLE as i32;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct LowWall {
    pub layers: u8,
    /// Something has hit it since somebody last worked on it.
    pub broken: bool,
}

impl LowWall {
    fn surface(self) -> Surface {
        use Surface::*;
        match (self.broken, self.layers) {
            (false, 0 | 1) => LowWall1,
            (false, 2) => LowWall2,
            (false, _) => LowWall3,
            (true, 0) => BrokenWall0,
            (true, 1) => BrokenWall1,
            (true, _) => BrokenWall2,
        }
    }
}

impl Surface {
    pub fn low_wall(self) -> Option<LowWall> {
        let (layers, broken) = match self {
            Surface::LowWall1 => (1, false),
            Surface::LowWall2 => (2, false),
            Surface::LowWall3 => (3, false),
            Surface::BrokenWall0 => (0, true),
            Surface::BrokenWall1 => (1, true),
            Surface::BrokenWall2 => (2, true),
            _ => return None,
        };
        Some(LowWall { layers, broken })
    }

    /// Layers of sandbags that lie there.
    pub(super) fn layers(self) -> u8 {
        use Surface::*;
        // Asked for every cell of a trench, so this does not go through
        // `low_wall`.
        match self {
            LowWall1 | BrokenWall1 => 1,
            LowWall2 | BrokenWall2 => 2,
            LowWall3 => 3,
            _ => 0,
        }
    }
}

impl Terrain {
    /// Height of the ground, without the sandbags that lie on it.
    pub fn bare_cm(&self, x: usize, z: usize) -> i32 {
        self.height_cm(x, z) - i32::from(self.surface(x, z).layers()) * LAYER_CM
    }

    /// Whether a low wall can be here. It leaves out whatever is there already.
    pub fn takes_wall(&self, x: usize, z: usize) -> bool {
        let surface = self.surface(x, z);
        let taken = matches!(surface, Surface::Rock | Surface::Masonry | Surface::Trench);
        !taken && !surface.is_solid()
    }

    pub fn add_layer(&mut self, x: usize, z: usize) {
        if self.takes_wall(x, z) {
            let layers = (self.surface(x, z).layers() + 1).min(WHOLE);
            self.leave_layers(x, z, layers, false);
        }
    }

    /// One that is there from the beginning.
    pub fn lay_wall(&mut self, line_cm: &[[i32; 2]]) {
        for (x, z) in cells_along(line_cm) {
            if x < self.size() && z < self.size() && self.takes_wall(x, z) {
                self.leave_layers(x, z, WHOLE, false);
            }
        }
    }

    /// Something heavy has driven over it, or over wire. Returns whether that made
    /// a difference.
    pub fn flatten(&mut self, x: usize, z: usize) -> bool {
        if self.surface(x, z).layers() > 0 {
            self.leave_layers(x, z, 0, true);
            return true;
        }
        self.flatten_wire(x, z)
    }

    /// Takes the sandbags or the wire away, so that somebody can dig there.
    pub(crate) fn clear_laid(&mut self, x: usize, z: usize) {
        let surface = self.surface(x, z);
        if surface.low_wall().is_some() || surface.coils().is_some() {
            self.set(x, z, self.bare_cm(x, z), Surface::Spoil);
        }
    }

    /// A shell has landed close by. Returns false if there was nothing to knock
    /// down.
    pub(super) fn knock_off(&mut self, x: usize, z: usize) -> bool {
        let layers = self.surface(x, z).layers();
        if layers > 0 {
            self.leave_layers(x, z, layers - 1, true);
        }
        layers > 0
    }

    fn leave_layers(&mut self, x: usize, z: usize, layers: u8, broken: bool) {
        let height = self.bare_cm(x, z) + i32::from(layers) * LAYER_CM;
        self.set(x, z, height, LowWall { layers, broken }.surface());
    }
}

/// The cells under a line, from its start to its end. Each has a side in common
/// with the next one, so that nobody gets through at a corner.
pub(crate) fn cells_along(line_cm: &[[i32; 2]]) -> Vec<(usize, usize)> {
    let cell = |p: [i32; 2]| p.map(|v| v.max(0) / 100);
    let mut cells: Vec<[i32; 2]> = line_cm.first().map(|&p| cell(p)).into_iter().collect();
    for pair in line_cm.windows(2) {
        let (mut at, to) = (cell(pair[0]), cell(pair[1]));
        let way = [0, 1].map(|i| to[i] - at[i]);
        let far = way.map(i32::abs);
        let mut gone = [0, 0];
        while gone != far {
            // Towards whichever border comes first, and never both at once.
            let side = usize::from((1 + 2 * gone[0]) * far[1] >= (1 + 2 * gone[1]) * far[0]);
            at[side] += way[side].signum();
            gone[side] += 1;
            cells.push(at);
        }
    }
    let cells = cells.into_iter();
    cells.map(|[x, z]| (x as usize, z as usize)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Vec2;
    use crate::terrain::WRECK_CM;

    fn with_wall() -> Terrain {
        let mut t = Terrain::flat(64);
        for x in 20..44 {
            t.shape(x, 32, 40, Surface::Grass);
            (0..WHOLE).for_each(|_| t.add_layer(x, 32));
        }
        t
    }

    fn wall(t: &Terrain, x: usize) -> Option<(u8, bool)> {
        let wall = t.surface(x, 32).low_wall()?;
        Some((wall.layers, wall.broken))
    }

    #[test]
    fn it_grows_in_layers_on_whatever_ground_is_there() {
        let mut t = Terrain::flat(64);
        t.shape(30, 32, 40, Surface::Grass);
        for layers in 1..=WHOLE {
            t.add_layer(30, 32);
            assert_eq!(wall(&t, 30), Some((layers, false)));
            assert_eq!(t.height_cm(30, 32), 40 + i32::from(layers) * LAYER_CM);
            assert_eq!(t.bare_cm(30, 32), 40);
        }
        t.add_layer(30, 32);
        assert_eq!(t.height_cm(30, 32), 40 + LOW_WALL_CM, "no higher than that");
        assert_eq!(t.bare_cm(31, 32), t.height_cm(31, 32));
    }

    #[test]
    fn a_shell_blows_it_away_where_it_lands_and_takes_a_layer_off_beside_that() {
        let mut t = with_wall();
        let mut bare = Terrain::flat(64);
        (20..44).for_each(|x| bare.shape(x, 32, 40, Surface::Grass));
        for t in [&mut t, &mut bare] {
            t.explode(Vec2::from_cm([3_250, 3_250]), 300, 80);
        }
        for x in 30..=34 {
            assert_eq!(t.surface(x, 32), Surface::Scorched, "at {x}");
            assert_eq!(t.height_cm(x, 32), bare.height_cm(x, 32), "at {x}");
        }
        assert_eq!(wall(&t, 36), Some((2, true)));
        assert_eq!(t.height_cm(36, 32), 40 + 2 * LAYER_CM, "no earth on top");
        assert_eq!(wall(&t, 40), Some((3, false)));
        for layers in [1, 0, 0] {
            t.explode(Vec2::from_cm([3_250, 3_250]), 300, 80);
            assert_eq!(wall(&t, 36), Some((layers, true)));
        }
    }

    #[test]
    fn what_flattens_it_leaves_the_ground_as_it_was() {
        let mut t = with_wall();
        assert!(t.flatten(30, 32));
        assert_eq!((t.height_cm(30, 32), wall(&t, 30)), (40, Some((0, true))));
        assert!(!t.flatten(30, 32), "it is flat already");
        assert!(!t.flatten(30, 40), "there never was one");
        assert_eq!(t.surface(30, 40), Surface::Soil);
        // Somebody lays it anew.
        t.add_layer(30, 32);
        assert_eq!(wall(&t, 30), Some((1, false)));
    }

    #[test]
    fn it_stands_on_loose_or_firm_earth_only() {
        let mut t = Terrain::flat(64);
        for (x, surface) in [
            (10, Surface::Grass),
            (11, Surface::Scorched),
            (12, Surface::Spoil),
            (13, Surface::Rock),
        ] {
            t.shape(x, 10, 0, surface);
        }
        t.build_wall(14, 10, 200);
        t.build_on(15, 10, 200);
        t.leave_wreck(16, 10);
        t.dig_trench(&[[2_000, 3_050], [2_600, 3_050]]);
        let takes = |x| t.takes_wall(x, 10);
        assert!(takes(9) && takes(10) && takes(11) && takes(12));
        assert!(!takes(13) && !takes(14) && !takes(15) && !takes(16));
        assert!(!t.takes_wall(23, 30), "in a trench");
        assert!(t.takes_wall(23, 28), "on its bank");
        for x in 13..=16 {
            let before = (t.height_cm(x, 10), t.surface(x, 10));
            t.add_layer(x, 10);
            assert_eq!((t.height_cm(x, 10), t.surface(x, 10)), before);
        }
    }

    #[test]
    fn a_wreck_lies_on_the_ground_and_not_on_a_wall() {
        let mut t = with_wall();
        assert!(t.leave_wreck(30, 32));
        assert_eq!(t.height_cm(30, 32), 40 + WRECK_CM);
        t.clear_wreck(30, 32);
        assert_eq!(t.height_cm(30, 32), 40);
    }

    #[test]
    fn its_cells_are_joined_by_their_sides_and_no_thicker_than_they_have_to_be() {
        for line in [
            [[1_050, 1_050], [4_050, 1_050]],
            [[1_050, 1_050], [4_050, 4_050]],
            [[4_020, 1_390], [1_010, 2_870]],
            [[2_000, 5_000], [2_310, 1_000]],
            [[2_000, 2_000], [2_000, 2_000]],
        ] {
            let cells = cells_along(&line);
            let apart = |a: usize, b: usize| (a as i32 - b as i32).abs();
            for pair in cells.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                assert_eq!(apart(a.0, b.0) + apart(a.1, b.1), 1, "{line:?}");
            }
            let [from, to] = line.map(|[x, z]| ((x / 100) as usize, (z / 100) as usize));
            assert_eq!((cells[0], cells[cells.len() - 1]), (from, to));
            let least = apart(from.0, to.0) + apart(from.1, to.1) + 1;
            assert_eq!(cells.len() as i32, least, "{line:?}");
        }
        let corner = cells_along(&[[1_050, 1_050], [1_550, 1_050], [1_550, 1_550]]);
        assert_eq!(corner.len(), 11, "the corner counts once");
        assert!(cells_along(&[]).is_empty());
    }

    #[test]
    fn every_state_has_a_number_of_its_own() {
        for number in 0..=u8::MAX {
            let Some(surface) = Surface::from_number(number) else {
                assert!(number > 17);
                continue;
            };
            assert_eq!(surface as u8, number);
            if let Some(wall) = surface.low_wall() {
                assert_eq!(wall.surface(), surface);
            }
        }
    }
}
