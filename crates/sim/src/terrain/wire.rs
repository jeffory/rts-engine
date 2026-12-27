//! Coils of wire on stakes. They lie on whatever ground is there, and change
//! neither how high that is nor what can be seen or hit across it. What crossing
//! them costs is in `data/movement.json`.

use super::{Surface, Terrain, cell_centre_cm, distance_to_line_cm};

/// Steps in which it is laid: the stakes with the first coil, and the rest.
pub const COILS: u8 = 2;
/// It reaches this far to both sides of the line.
pub const WIRE_HALF_WIDTH_CM: i32 = 100;

impl Surface {
    /// How much of the wire is there, up to `COILS`. Nothing where none was ever
    /// laid.
    pub fn coils(self) -> Option<u8> {
        match self {
            Surface::Wire1 => Some(1),
            Surface::Wire2 => Some(COILS),
            Surface::FlatWire => Some(0),
            _ => None,
        }
    }

    /// Whoever crosses it gets caught in it.
    pub fn is_wire(self) -> bool {
        self == Surface::Wire2
    }
}

impl Terrain {
    /// Whether there can be wire here. It leaves out whatever a low wall leaves
    /// out, and such a wall as well.
    pub fn takes_wire(&self, x: usize, z: usize) -> bool {
        self.takes_wall(x, z) && self.surface(x, z).layers() == 0
    }

    pub fn add_coil(&mut self, x: usize, z: usize) {
        if self.takes_wire(x, z) {
            let more = match self.surface(x, z).coils() {
                None | Some(0) => Surface::Wire1,
                Some(_) => Surface::Wire2,
            };
            self.set(x, z, self.height_cm(x, z), more);
        }
    }

    /// Some that is there from the beginning.
    pub fn lay_wire(&mut self, line_cm: &[[i32; 2]]) {
        for (x, z) in self.cells_around(line_cm, WIRE_HALF_WIDTH_CM) {
            let distance = distance_to_line_cm(cell_centre_cm(x, z), line_cm);
            if distance <= WIRE_HALF_WIDTH_CM && self.takes_wire(x, z) {
                self.set(x, z, self.height_cm(x, z), Surface::Wire2);
            }
        }
    }

    pub(super) fn flatten_wire(&mut self, x: usize, z: usize) -> bool {
        let stood = self.surface(x, z).coils().is_some_and(|coils| coils > 0);
        if stood {
            self.set(x, z, self.height_cm(x, z), Surface::FlatWire);
        }
        stood
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Vec2;
    use crate::terrain::{PARAPET_CM, WHOLE};
    use alloc::vec::Vec;

    /// Between two rows of cells, so that it covers one on each side.
    const LINE: [[i32; 2]; 2] = [[2_000, 3_200], [4_400, 3_200]];

    fn wired() -> Terrain {
        let mut t = Terrain::flat(64);
        (0..64).for_each(|x| t.shape(x, 32, 40, Surface::Grass));
        t.lay_wire(&LINE);
        t
    }

    fn coils(t: &Terrain, x: usize) -> Vec<Option<u8>> {
        (30..34).map(|z| t.surface(x, z).coils()).collect()
    }

    #[test]
    fn it_is_two_metres_deep_and_changes_no_heights() {
        let t = wired();
        assert_eq!(coils(&t, 30), [None, Some(2), Some(2), None]);
        assert_eq!((t.height_cm(30, 31), t.height_cm(30, 32)), (0, 40));
        assert_eq!(t.bare_cm(30, 32), 40);
        // At any angle nobody gets through between two cells of it.
        let mut t = Terrain::flat(64);
        t.lay_wire(&[[1_000, 1_000], [5_000, 4_100]]);
        let is_wire = |x: usize, z: usize| t.surface(x, z).is_wire();
        for x in 12..48 {
            let depth = (0..64).filter(|&z| is_wire(x, z)).count();
            assert!((2..=4).contains(&depth), "{depth} at {x}");
            let joined = (0..64).any(|z| is_wire(x, z) && is_wire(x + 1, z));
            assert!(joined, "at {x}");
        }
    }

    #[test]
    fn it_comes_in_two_steps_and_only_the_second_catches_anybody() {
        let mut t = Terrain::flat(64);
        t.add_coil(30, 32);
        assert_eq!(t.surface(30, 32), Surface::Wire1);
        assert!(!t.surface(30, 32).is_wire());
        for _ in 0..2 {
            t.add_coil(30, 32);
            assert!(t.surface(30, 32).is_wire());
        }
    }

    #[test]
    fn a_shell_takes_it_away_where_it_lands_and_nothing_else_of_it() {
        let mut t = wired();
        t.explode(Vec2::from_cm([3_200, 3_200]), 200, 80);
        assert_eq!(coils(&t, 31)[1..3], [None, None]);
        assert_eq!(t.surface(31, 31), Surface::Scorched);
        let rest = [25, 28, 35, 40].map(|x| coils(&t, x));
        assert!(
            rest.iter().all(|c| c[1..3] == [Some(2), Some(2)]),
            "{rest:?}"
        );
    }

    #[test]
    fn what_is_heavy_flattens_it_and_it_can_be_laid_again() {
        let mut t = wired();
        assert!(t.flatten(30, 32));
        assert_eq!(
            (t.surface(30, 32), t.height_cm(30, 32)),
            (Surface::FlatWire, 40)
        );
        assert!(!t.flatten(30, 32), "it is flat already");
        t.add_coil(30, 32);
        assert_eq!(t.surface(30, 32), Surface::Wire1);
    }

    #[test]
    fn it_gives_way_to_everything_else() {
        let mut t = Terrain::flat(64);
        t.shape(22, 31, 200, Surface::Rock);
        t.build_wall(24, 31, 200);
        (0..WHOLE).for_each(|_| t.add_layer(26, 31));
        t.add_layer(28, 31);
        t.flatten(28, 31);
        t.dig_trench(&[[3_500, 2_500], [3_500, 4_000]]);
        let before = t.clone();
        t.lay_wire(&LINE);
        for x in [22, 24, 26, 34, 35] {
            assert_eq!(t.surface(x, 31), before.surface(x, 31), "at {x}");
        }
        assert!(t.surface(28, 31).is_wire(), "on bags that lie flat");
        assert!(t.surface(33, 31).is_wire(), "on the bank of a trench");
        assert_eq!(t.height_cm(33, 31), PARAPET_CM);
        // Sandbags can be put where it is.
        t.add_layer(40, 31);
        assert_eq!(t.surface(40, 31), Surface::LowWall1);
    }
}
