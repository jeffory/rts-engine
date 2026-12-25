//! What is left of vehicles. A wreck is part of the ground, like a structure:
//! it gives cover, and everybody has to walk round it.

use super::World;
use crate::fx::{Fx, Vec2};
use crate::terrain::{Surface, cell_centre_cm};
use alloc::vec::Vec;

/// When there are more than this, the oldest is gone.
const MOST_WRECKS: usize = 16;
/// The share of the body that is still solid, in percent.
const SOLID_PERCENT: i32 = 80;

/// Nobody has to step back further than this.
const REACH_M: i32 = 8;

/// The cells it stands on.
#[derive(Clone, Hash, Debug)]
pub struct Wreck {
    cells: Vec<(u16, u16)>,
}

impl World {
    pub(super) fn leave_wreck(&mut self, at: Vec2, radius: Fx) {
        let solid = radius * Fx::from_int(SOLID_PERCENT) / Fx::from_int(100);
        let mut cells = Vec::new();
        for (x, z) in self.terrain.cells_around(&[at.to_cm()], solid.to_cm()) {
            let away = Vec2::from_cm(cell_centre_cm(x, z)) - at;
            if away.length() <= solid && self.terrain.leave_wreck(x, z) {
                cells.push((x as u16, z as u16));
            }
        }
        // Whoever stood right next to it steps back. The ground is asked, since
        // the grid does not know of wrecks from this tick yet.
        let terrain = &self.terrain;
        let covered = |pos: Vec2| {
            let last = terrain.size() - 1;
            let [x, z] = pos.to_cm().map(|cm| (cm as usize / 100).min(last));
            terrain.surface(x, z) == Surface::Wreck
        };
        for i in 0..self.entities.len() {
            let e = &self.entities[i];
            if e.berth.is_some() || !covered(e.pos) {
                continue;
            }
            let kind = self.units[usize::from(e.unit.0)].kind;
            // Vehicles are wider than a cell.
            let clear = solid + self.data.unit(kind).radius;
            let grid = self.grid(kind);
            let free = grid.nearest(e.pos, REACH_M, |cell| {
                let there = grid.centre(cell);
                grid.fits(cell) && !covered(there) && (there - at).length() >= clear
            });
            if let Some(cell) = free {
                let there = grid.centre(cell);
                self.entities[i].pos = there;
                self.entities[i].climbing = 0;
            }
        }
        self.wrecks.push_back(Wreck { cells });
        if self.wrecks.len() > MOST_WRECKS {
            let oldest = self.wrecks.pop_front().expect("there are some");
            for (x, z) in oldest.cells {
                self.terrain.clear_wreck(x.into(), z.into());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terrain::WRECK_CM;
    use crate::testing::battle::*;

    #[test]
    fn a_wreck_gives_cover_and_is_in_the_way() {
        let mut w = field();
        let tank = spawn(&mut w, 1, "tank", [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_350]);
        w.kill(tank);
        assert_eq!(w.terrain().height_cm(60, 60), WRECK_CM);
        assert_eq!(w.terrain().surface(60, 60), Surface::Wreck);
        run(&mut w, 2);
        let behind = w.protection_of_unit(squad, Vec2::from_cm([6_000, 1_000]));
        let open = w.protection_of_unit(squad, Vec2::from_cm([6_000, 11_000]));
        assert!(behind.unwrap() > 20, "{behind:?}");
        assert_eq!(open, Some(0));
        go(&mut w, 0, squad, [6_000, 3_000], false);
        for _ in 0..400 {
            w.step();
            for e in w.entities() {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
                assert_ne!(w.terrain().surface(x, z), Surface::Wreck);
            }
        }
        assert!(w.unit_is_idle(squad));
    }

    #[test]
    fn whoever_stands_next_to_it_is_beside_the_wreck() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let tank = spawn(&mut w, 1, "tank", [6_100, 6_000]);
        w.kill(tank);
        for e in w.entities().iter().filter(|e| e.unit == squad) {
            let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
            assert_ne!(w.terrain().surface(x, z), Surface::Wreck);
        }
    }

    #[test]
    fn nobody_is_pushed_into_a_wall_or_off_the_map() {
        let mut w = field();
        for x in 50..75 {
            w.terrain.build_wall(x, 62, 300);
        }
        run(&mut w, 1);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_080]);
        let edge = spawn(&mut w, 0, "squad", [6_000, 60]);
        for (i, at) in [[6_050, 5_950], [6_050, 150]].into_iter().enumerate() {
            let tank = spawn(&mut w, 1, "tank", at);
            assert_eq!(usize::from(tank.0), 2 + i);
            w.kill(tank);
        }
        for e in w.entities() {
            assert!(e.unit == squad || e.unit == edge);
            let [x, z] = e.pos.to_cm();
            let (cx, cz) = ((x / 100) as usize, (z / 100) as usize);
            let on = w.terrain().surface(cx, cz);
            assert!(!matches!(on, Surface::Wreck | Surface::Masonry), "{x} {z}");
            assert!(x >= 0 && z >= 0, "{x} {z}");
            // The squad does not end up behind the wall either.
            assert!(z < 6_200, "{x} {z}");
        }
    }

    #[test]
    fn nobody_ends_up_in_another_wreck_of_the_same_moment() {
        let near = (0..81).map(|i| [i % 9 * 100 - 400, i / 9 * 100 - 400]);
        for [dx, dz] in near {
            let mut w = field();
            spawn(&mut w, 0, "squad", [6_000, 6_000]);
            run(&mut w, 1);
            for at in [[6_000 + dx, 6_000 + dz], [6_000, 6_000]] {
                w.leave_wreck(Vec2::from_cm(at), Fx::from_int(2));
            }
            for e in w.entities() {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
                let on = w.terrain().surface(x, z);
                assert_ne!(on, Surface::Wreck, "{x} {z}, {dx} {dz} apart");
            }
        }
    }

    #[test]
    fn it_does_not_matter_who_stands_on_the_edge_of_the_map() {
        let mut w = field();
        let edge = Fx::from_int(w.terrain().size() as i32);
        spawn(&mut w, 0, "squad", [6_000, 6_000]);
        for e in &mut w.entities {
            e.pos = Vec2::new(edge, edge);
        }
        let tank = spawn(&mut w, 1, "tank", [6_000, 6_000]);
        w.kill(tank);
        assert!(w.entities().iter().all(|e| e.pos == Vec2::new(edge, edge)));
    }

    #[test]
    fn those_inside_a_structure_stay_at_their_ports() {
        let mut w = field();
        let house = hut(&mut w, [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_700]);
        assert!(enter(&mut w, 0, squad, house));
        run(&mut w, 200);
        let places = |w: &World| -> Vec<Vec2> { w.entities().iter().map(|e| e.pos).collect() };
        assert!(w.entities().iter().all(|e| e.berth.is_some()));
        let before = places(&w);
        let tank = spawn(&mut w, 1, "tank", [6_000, 5_650]);
        w.kill(tank);
        assert_eq!(places(&w), before);
    }

    #[test]
    fn neither_shells_nor_spades_move_it_and_the_oldest_is_cleared_away() {
        let mut w = field();
        for i in 0..MOST_WRECKS as i32 + 1 {
            assert_eq!(w.terrain().surface(20, 20) == Surface::Wreck, i > 0);
            let at = [2_000 + i % 9 * 1_000, 2_000 + i / 9 * 1_000];
            let tank = spawn(&mut w, 1, "tank", at);
            w.kill(tank);
            w.terrain.explode(Vec2::from_cm([2_000, 2_000]), 100, 50);
        }
        assert_eq!(w.terrain().surface(20, 20), Surface::Scorched);
        // The last shell came after that.
        assert!((-50..0).contains(&w.terrain().height_cm(20, 20)));
        assert_eq!(w.terrain().surface(30, 20), Surface::Wreck);
    }

    #[test]
    fn soldiers_leave_no_wrecks() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        w.kill(squad);
        assert!(w.wrecks.is_empty());
    }
}
