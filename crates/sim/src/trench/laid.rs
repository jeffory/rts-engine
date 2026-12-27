//! What is laid on the ground along a line: low walls and wire. It is planned,
//! given up and gone on with like a trench, but it goes up instead of down. It
//! gives way to everything else: it leaves out what is there, and whoever digs or
//! builds there later takes it away.

use super::{Section, lay_out_line, shorten};
use crate::hash::Added;
use crate::terrain::{COILS, LAYER_CM, Terrain, WHOLE, WIRE_HALF_WIDTH_CM, cells_along};
use alloc::vec::Vec;
use core::hash::{Hash, Hasher};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum LineKind {
    LowWall = 1,
    Wire = 2,
}

/// Replays from when there were only low walls stay valid.
impl Hash for LineKind {
    fn hash<H: Hasher>(&self, state: &mut H) {
        state.write_u8(*self as u8);
    }
}

impl LineKind {
    pub const ALL: [LineKind; 2] = [LineKind::LowWall, LineKind::Wire];

    /// What it is called in `data/works.json`.
    pub fn name(self) -> &'static str {
        match self {
            LineKind::LowWall => "low_wall",
            LineKind::Wire => "wire",
        }
    }

    pub fn named(name: &str) -> Option<LineKind> {
        LineKind::ALL.into_iter().find(|kind| kind.name() == name)
    }

    /// The steps in which it is laid.
    fn layers(self) -> u8 {
        match self {
            LineKind::LowWall => WHOLE,
            LineKind::Wire => COILS,
        }
    }

    /// The work on one section. For wire that is not how high it gets.
    pub fn whole_cm(self) -> i32 {
        i32::from(self.layers()) * LAYER_CM
    }
}

/// Cuts a line into sections, but only as many metres as may be laid.
pub fn lay_out_laid(
    terrain: &Terrain,
    kind: LineKind,
    line_cm: &[[i32; 2]],
    most_m: i32,
) -> Vec<Section> {
    let line = &shorten(terrain, line_cm, most_m.max(0) * 100)[..];
    if most_m <= 0 {
        return Vec::new();
    }
    let mut cells = match kind {
        LineKind::LowWall => cells_along(line),
        LineKind::Wire => terrain.cells_around(line, WIRE_HALF_WIDTH_CM).collect(),
    };
    cells.retain(|&(x, z)| x < terrain.size() && z < terrain.size());
    cells.sort_unstable();
    cells.dedup();
    let cells = cells.into_iter();
    let mut sections = lay_out_line(terrain, line, cells, |section, cell, distance| {
        if kind == LineKind::LowWall || distance <= WIRE_HALF_WIDTH_CM {
            section.floor.push(cell);
        }
    });
    sections.iter_mut().for_each(|s| s.laid = Added(Some(kind)));
    sections.retain(|s| !s.floor.is_empty());
    sections
}

impl Section {
    /// What it is part of, if that is no trench.
    pub fn laid(&self) -> Option<LineKind> {
        self.laid.0
    }

    /// Layers that are missing in each cell that can have some.
    fn missing(&self, kind: LineKind, terrain: &Terrain) -> impl Iterator<Item = u8> {
        let cells = self.floor.iter().map(|&(x, z)| (x.into(), z.into()));
        let cells = cells.filter(move |&(x, z)| match kind {
            LineKind::LowWall => terrain.takes_wall(x, z),
            LineKind::Wire => terrain.takes_wire(x, z),
        });
        cells.map(move |(x, z)| kind.layers() - layers_in(kind, terrain, x, z))
    }

    pub(super) fn missing_cm(&self, kind: LineKind, terrain: &Terrain) -> Option<i32> {
        let missing = self.missing(kind, terrain).max();
        missing.map(|n| i32::from(n) * LAYER_CM)
    }

    /// Whether anything of what was laid here is there.
    pub fn stands(&self, terrain: &Terrain) -> bool {
        let stands = |kind: LineKind| {
            let mut missing = self.missing(kind, terrain);
            missing.any(|missing| missing < kind.layers())
        };
        self.valid && self.laid().is_some_and(stands)
    }

    /// Lays one more layer where the fewest are.
    pub(super) fn raise(&self, kind: LineKind, terrain: &mut Terrain) {
        let most = self.missing(kind, terrain).max();
        for &(x, z) in &self.floor {
            let (x, z) = (x.into(), z.into());
            if most != Some(kind.layers() - layers_in(kind, terrain, x, z)) {
                continue;
            }
            match kind {
                LineKind::LowWall => terrain.add_layer(x, z),
                LineKind::Wire => terrain.add_coil(x, z),
            }
        }
    }
}

fn layers_in(kind: LineKind, terrain: &Terrain, x: usize, z: usize) -> u8 {
    let surface = terrain.surface(x, z);
    let layers = match kind {
        LineKind::LowWall => surface.low_wall().map(|w| w.layers),
        LineKind::Wire => surface.coils(),
    };
    layers.unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::{Fx, Vec2};
    use crate::rng::Rng;
    use crate::terrain::{LOW_WALL_CM, Surface, TRENCH_DEPTH_CM};
    use crate::trench::{TrenchId, TrenchPlan, dig, lay_out, percent_dug};

    const LINE: [[i32; 2]; 3] = [[1_000, 1_000], [3_000, 1_500], [3_500, 4_000]];
    const LEVEL: [[i32; 2]; 2] = [[1_000, 3_050], [5_000, 3_050]];

    fn plan(sections: Vec<Section>) -> TrenchPlan {
        TrenchPlan {
            id: TrenchId(0),
            owner: None,
            finished: false,
            sections,
        }
    }

    fn wall(terrain: &Terrain, line_cm: &[[i32; 2]]) -> TrenchPlan {
        plan(lay_out_laid(terrain, LineKind::LowWall, line_cm, 120))
    }

    fn wire(terrain: &Terrain, line_cm: &[[i32; 2]]) -> TrenchPlan {
        plan(lay_out_laid(terrain, LineKind::Wire, line_cm, 120))
    }

    fn trench(terrain: &Terrain, line_cm: &[[i32; 2]]) -> TrenchPlan {
        plan(lay_out(terrain, line_cm))
    }

    /// Everybody works at the same time, so many centimetres each. Returns
    /// whether that comes to an end.
    fn work(terrain: &mut Terrain, plans: &mut [TrenchPlan], cm: i32) -> bool {
        (0..80).any(|_| {
            for plan in 0..plans.len() {
                for section in 0..plans[plan].sections.len() {
                    dig(plans, plan, section, terrain, Fx::from_cm(cm));
                }
            }
            let mut sections = plans.iter().flat_map(|p| &p.sections);
            !sections.any(|s| s.is_open(terrain))
        })
    }

    fn layers(terrain: &Terrain, x: usize, z: usize) -> u8 {
        terrain.surface(x, z).low_wall().map_or(0, |w| w.layers)
    }

    #[test]
    fn it_has_a_section_for_every_metre_and_every_cell_is_in_one_of_them() {
        for line in [&LINE[..], &LEVEL, &[[1_000, 1_000], [4_000, 4_000]]] {
            let terrain = Terrain::flat(64);
            let sections = wall(&terrain, line).sections;
            assert_eq!(sections.len(), lay_out(&terrain, line).len());
            let mut cells: Vec<_> = sections.iter().flat_map(|s| s.floor.clone()).collect();
            cells.sort_unstable();
            let count = cells.len();
            cells.dedup();
            assert_eq!(cells.len(), count, "none twice");
            let mut all = cells_along(line);
            all.sort_unstable();
            let all = all.iter().map(|&(x, z)| (x as u16, z as u16));
            assert!(all.eq(cells), "none left out");
            let is_wall = |s: &Section| s.laid() == Some(LineKind::LowWall);
            assert!(sections.iter().all(|s| is_wall(s) && s.valid));
        }
        assert_eq!(lay_out(&Terrain::flat(64), &LEVEL)[0].laid(), None);
    }

    #[test]
    fn it_ends_where_the_player_has_no_more_to_build_with() {
        let terrain = Terrain::flat(64);
        for kind in LineKind::ALL {
            let sections = lay_out_laid(&terrain, kind, &LEVEL, 15);
            assert_eq!(sections.len(), 15);
            assert_eq!(sections[14].at.to_cm(), [2_450, 3_050]);
            assert!(lay_out_laid(&terrain, kind, &LEVEL, 0).is_empty());
            assert!(lay_out_laid(&terrain, kind, &[], 10).is_empty());
        }
    }

    #[test]
    fn it_goes_up_layer_by_layer() {
        let mut terrain = Terrain::flat(64);
        let mut plans = [wall(&terrain, &LEVEL)];
        let mut seen = Vec::new();
        for _ in 0..6 {
            dig(&mut plans, 0, 7, &mut terrain, Fx::from_cm(15));
            let section = &plans[0].sections[7];
            let left = section.to_dig_cm(&terrain).unwrap();
            assert_eq!(terrain.height_cm(17, 30), LOW_WALL_CM - left);
            assert_eq!(section.is_open(&terrain), left > 0);
            seen.push(left);
        }
        assert_eq!(seen, [90, 60, 60, 30, 30, 0]);
        assert_eq!(terrain.height_cm(18, 30), 0, "nobody has worked there");
        for section in 0..20 {
            dig(&mut plans, 0, section, &mut terrain, Fx::from_cm(90));
        }
        assert_eq!(percent_dug(&terrain, &plans[0].sections), 50);
    }

    #[test]
    fn it_leaves_out_what_is_there_and_goes_on_behind_it() {
        let mut terrain = Terrain::flat(64);
        terrain.shape(15, 30, 500, Surface::Rock);
        terrain.build_wall(20, 30, 200);
        terrain.build_on(25, 30, 200);
        terrain.leave_wreck(30, 30);
        terrain.dig_trench(&[[3_550, 2_000], [3_550, 4_000]]);
        let before = terrain.clone();
        let mut plans = [wall(&terrain, &LEVEL)];
        let none = |t: &Terrain, k: usize| plans[0].sections[k].to_dig_cm(t).is_none();
        assert!([5, 10, 15, 20, 25].into_iter().all(|k| none(&terrain, k)));
        assert!(work(&mut terrain, &mut plans, 30));
        assert_eq!(percent_dug(&terrain, &plans[0].sections), 100);
        for x in 10..50 {
            let there = !matches!(before.surface(x, 30), Surface::Soil | Surface::Spoil);
            assert_eq!(
                layers(&terrain, x, 30),
                if there { 0 } else { WHOLE },
                "{x}"
            );
            if there {
                assert_eq!(terrain.surface(x, 30), before.surface(x, 30));
            }
        }
        for x in 34..=36 {
            assert_eq!(
                terrain.surface(x, 30),
                Surface::Trench,
                "still a way through"
            );
        }
    }

    #[test]
    fn a_trench_goes_through_it_as_if_it_were_not_there() {
        let across = [[3_050, 2_000], [3_050, 4_000]];
        let dug = |mut terrain: Terrain| {
            let mut plans = [trench(&terrain, &across)];
            let mut changes = 0;
            while plans[0].sections[10].is_open(&terrain) {
                dig(&mut plans, 0, 10, &mut terrain, Fx::from_cm(20));
                changes += 1;
            }
            assert!(work(&mut terrain, &mut plans, 20));
            (terrain, changes)
        };
        let mut walled = Terrain::flat(64);
        let mut plans = [wall(&walled, &LEVEL)];
        assert!(work(&mut walled, &mut plans, 30));
        let (open, before) = dug(Terrain::flat(64));
        let (walled, now) = dug(walled);
        assert_eq!(now, before);
        for z in 21..39 {
            assert_eq!(walled.height_cm(30, z), open.height_cm(30, z), "at {z}");
            assert_eq!(walled.surface(30, z), Surface::Trench, "at {z}");
        }
        // Its bank is not thrown over what is left of the wall.
        for x in [28, 32] {
            assert_eq!(layers(&walled, x, 30), WHOLE, "at {x}");
            assert_eq!(walled.height_cm(x, 30), LOW_WALL_CM, "at {x}");
        }
    }

    #[test]
    fn a_wall_and_a_trench_that_are_made_at_once_both_come_to_an_end() {
        let mut dice = Rng::new(3);
        for round in 0..200 {
            let mut terrain = Terrain::flat(64);
            let mut point = || [0; 2].map(|_| 800 + dice.below(4_800) as i32);
            let lines = [point(), point(), point(), point()];
            let mut plans = [wall(&terrain, &lines[..2]), trench(&terrain, &lines[2..])];
            let cm = 7 + dice.below(40) as i32;
            assert!(work(&mut terrain, &mut plans, cm), "round {round}");
            for &(x, z) in plans[1].sections.iter().flat_map(|s| &s.floor) {
                let (x, z) = (usize::from(x), usize::from(z));
                assert_eq!(terrain.surface(x, z), Surface::Trench, "round {round}");
                assert_eq!(terrain.height_cm(x, z), -TRENCH_DEPTH_CM, "round {round}");
            }
        }
    }

    #[test]
    fn whatever_shells_and_tanks_do_to_it_can_be_made_good() {
        let mut dice = Rng::new(9);
        for round in 0..100 {
            let mut terrain = Terrain::flat(64);
            let mut plans = [wall(&terrain, &LEVEL)];
            assert!(work(&mut terrain, &mut plans, 30));
            for _ in 0..1 + dice.below(12) {
                let x = 1_000 + dice.below(4_000) as i32;
                let z = 2_850 + dice.below(400) as i32;
                terrain.explode(Vec2::from_cm([x, z]), 180, 55);
                terrain.flatten((x / 100) as usize, 30);
            }
            assert!(plans[0].needs_work(&terrain));
            assert!(percent_dug(&terrain, &plans[0].sections) < 100);
            assert!(work(&mut terrain, &mut plans, 30), "round {round}");
            assert!((10..50).all(|x| layers(&terrain, x, 30) == WHOLE));
        }
    }

    #[test]
    fn wire_covers_all_cells_beside_its_line_and_comes_in_two_steps() {
        for line in [&LINE[..], &[[1_000, 3_000], [5_000, 3_000]]] {
            let mut terrain = Terrain::flat(64);
            let mut laid = terrain.clone();
            laid.lay_wire(line);
            let mut plans = [wire(&terrain, line)];
            let count = plans[0].sections.len();
            assert_eq!(count, lay_out(&terrain, line).len());
            for section in 0..count {
                dig(&mut plans, 0, section, &mut terrain, Fx::from_cm(30));
            }
            assert_eq!(percent_dug(&terrain, &plans[0].sections), 50);
            assert!(plans[0].sections.iter().all(|s| s.stands(&terrain)));
            assert!(work(&mut terrain, &mut plans, 30));
            for (x, z) in (0..64).flat_map(|z| (0..64).map(move |x| (x, z))) {
                assert_eq!(terrain.surface(x, z), laid.surface(x, z), "{x}, {z}");
            }
        }
    }

    #[test]
    fn whatever_is_made_across_wire_takes_its_place_and_comes_to_an_end() {
        let across = [[3_050, 2_000], [3_050, 4_000]];
        let level = [[1_000, 3_000], [5_000, 3_000]];
        for at_once in [false, true] {
            let mut terrain = Terrain::flat(64);
            let sections = wire(&terrain, &level).sections;
            let mut plans = [
                plan(sections),
                wall(&terrain, &across),
                trench(&terrain, &[[4_000, 2_000], [4_000, 4_000]]),
            ];
            if !at_once {
                assert!(work(&mut terrain, &mut plans[..1], 20));
            }
            assert!(work(&mut terrain, &mut plans, 20), "{at_once}");
            assert_eq!(layers(&terrain, 30, 30), WHOLE);
            assert_eq!(terrain.surface(40, 30), Surface::Trench);
            assert_eq!(terrain.height_cm(40, 30), -TRENCH_DEPTH_CM);
            for x in [12, 29, 31, 45] {
                assert!(terrain.surface(x, 30).is_wire(), "{at_once} {x}");
            }
            // The bank is there too, with the wire on top.
            assert!(terrain.surface(38, 30).is_wire());
            assert!(terrain.height_cm(38, 30) > 60);
        }
    }

    #[test]
    fn wire_that_was_broken_can_be_mended() {
        let mut terrain = Terrain::flat(64);
        let mut plans = [wire(&terrain, &[[1_000, 3_000], [5_000, 3_000]])];
        assert!(work(&mut terrain, &mut plans, 30));
        terrain.explode(Vec2::from_cm([2_000, 3_000]), 180, 55);
        (28..32).for_each(|x| assert!(terrain.flatten(x, 30)));
        assert!(!plans[0].sections[20].stands(&terrain) || terrain.surface(30, 29).is_wire());
        assert!(plans[0].needs_work(&terrain));
        assert!(work(&mut terrain, &mut plans, 30));
        assert!((10..50).all(|x| terrain.surface(x, 30).is_wire()));
    }
}
