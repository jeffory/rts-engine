//! Map definitions and turning one into terrain.

use crate::hash::Unhashed;
use crate::terrain::{CHUNK, Surface, Terrain, distance_to_line_cm};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

const MAX_SIZE_M: usize = 1024;

/// Points on the ground, joined up.
type Line = Vec<[i32; 2]>;

#[derive(Clone, Hash, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct MapDef {
    /// Start from this map in `data/maps.json` and add everything below to it.
    pub base: Option<String>,
    pub size_m: usize,
    pub hills: Option<Hills>,
    pub ridges: Vec<Ridge>,
    pub walls: Vec<Wall>,
    /// Trenches that are already there when the battle starts.
    pub trenches: Vec<Line>,
    /// The same for low walls. Those give way to the trenches.
    pub low_walls: Unhashed<Vec<Line>>,
    /// And for wire, which gives way to the walls too.
    pub wires: Unhashed<Vec<Line>>,
}

/// Gentle rolling ground, with grass in patches.
#[derive(Clone, Hash, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hills {
    pub seed: u32,
    /// From the lowest hollow to the highest rise.
    pub height_cm: i32,
    /// Distance between one rise and the next.
    pub scale_cm: i32,
}

/// A long rocky rise. Two ridges with a gap between them make a chokepoint.
#[derive(Clone, Hash, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ridge {
    pub line_cm: Line,
    pub height_cm: i32,
    pub width_cm: i32,
    /// How far in from the edge the slope reaches full height.
    pub flank_cm: i32,
}

/// What is left of a building's wall. Its height varies up to `height_cm`.
#[derive(Clone, Hash, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Wall {
    pub line_cm: Line,
    pub height_cm: i32,
}

impl MapDef {
    pub fn build(&self, maps: &BTreeMap<String, MapDef>) -> Result<Terrain, String> {
        let base = match &self.base {
            None => &MapDef::default(),
            Some(_) if self.size_m != 0 => {
                return Err(String::from("map: size_m comes from the base map"));
            }
            Some(name) => maps
                .get(name)
                .ok_or_else(|| format!("map: no map called {name}"))?,
        };
        let size = self.size_m.max(base.size_m);
        if size == 0 || size > MAX_SIZE_M || !size.is_multiple_of(CHUNK) {
            return Err(format!(
                "map: size_m is {size}, must be a multiple of {CHUNK} up to {MAX_SIZE_M}"
            ));
        }
        let hills = self.hills.as_ref().or(base.hills.as_ref());
        if hills.is_some_and(|h| h.scale_cm <= 0) {
            return Err(String::from("map: scale_cm must be positive"));
        }

        let mut terrain = Terrain::flat(size);
        for z in 0..size {
            for x in 0..size {
                let at = [x as i32 * 100 + 50, z as i32 * 100 + 50];
                let ridges = base.ridges.iter().chain(&self.ridges);
                let rise = ridges.map(|r| r.rise_cm(at)).max().unwrap_or(0);
                let (ground, grass) = hills.map_or((0, false), |h| (h.height_at(at), h.grass(at)));
                let surface = match (rise > 0, grass) {
                    (true, _) => Surface::Rock,
                    (false, true) => Surface::Grass,
                    (false, false) => Surface::Soil,
                };
                terrain.shape(x, z, ground + rise, surface);
            }
        }
        for wall in base.walls.iter().chain(&self.walls) {
            wall.build(&mut terrain);
        }
        for line in self.all_trenches(maps) {
            terrain.dig_trench(line);
        }
        for line in self.all_low_walls(maps) {
            terrain.lay_wall(line);
        }
        for line in self.all_wires(maps) {
            terrain.lay_wire(line);
        }
        Ok(terrain)
    }

    /// Its own trenches, and those of the map it is based on.
    pub fn all_trenches<'a>(
        &'a self,
        maps: &'a BTreeMap<String, MapDef>,
    ) -> impl Iterator<Item = &'a Line> {
        self.with_base(maps).flat_map(|map| &map.trenches)
    }

    pub fn all_low_walls<'a>(
        &'a self,
        maps: &'a BTreeMap<String, MapDef>,
    ) -> impl Iterator<Item = &'a Line> {
        self.with_base(maps).flat_map(|map| &map.low_walls.0)
    }

    pub fn all_wires<'a>(
        &'a self,
        maps: &'a BTreeMap<String, MapDef>,
    ) -> impl Iterator<Item = &'a Line> {
        self.with_base(maps).flat_map(|map| &map.wires.0)
    }

    fn with_base<'a>(
        &'a self,
        maps: &'a BTreeMap<String, MapDef>,
    ) -> impl Iterator<Item = &'a MapDef> {
        let base = self.base.as_ref().and_then(|name| maps.get(name));
        base.into_iter().chain([self])
    }
}

impl Hills {
    fn height_at(&self, at: [i32; 2]) -> i32 {
        let (broad, fine) = (
            noise(self.seed, at, self.scale_cm),
            noise(self.seed + 1, at, (self.scale_cm / 3).max(1)),
        );
        (broad * 4 + fine) * self.height_cm / (5 * NOISE_MAX) - self.height_cm / 2
    }

    fn grass(&self, at: [i32; 2]) -> bool {
        let patches = noise(self.seed + 2, at, 1_800) * 2 + noise(self.seed + 3, at, 500);
        patches > NOISE_MAX * 8 / 5
    }
}

impl Ridge {
    /// How far this ridge lifts the ground at a point.
    fn rise_cm(&self, at: [i32; 2]) -> i32 {
        // Moving the edge in and out by noise stops it looking ruled.
        let ragged = (noise(7, at, 900) - NOISE_MAX / 2) * 500 / NOISE_MAX;
        let distance = distance_to_line_cm(at, &self.line_cm).saturating_add(ragged);
        let inside = (self.width_cm / 2 - distance).clamp(0, self.flank_cm.max(1));
        let slope = smooth(inside * NOISE_MAX / self.flank_cm.max(1));
        let top = self.height_cm / 4 * 3 + self.height_cm / 4 * noise(8, at, 1_100) / NOISE_MAX;
        top * slope / NOISE_MAX
    }
}

impl Wall {
    fn build(&self, terrain: &mut Terrain) {
        // Just over half a cell's diagonal, so that a slanting wall has no gaps
        // at its corners. A wall along a row of cells is still one cell thick.
        const HALF_THICKNESS_CM: i32 = 71;
        for (x, z) in terrain.cells_around(&self.line_cm, HALF_THICKNESS_CM) {
            let at = [x as i32 * 100 + 50, z as i32 * 100 + 50];
            if distance_to_line_cm(at, &self.line_cm) < HALF_THICKNESS_CM {
                let broken = noise(9, at, 230);
                let height = self.height_cm / 4 + self.height_cm * 3 / 4 * broken / NOISE_MAX;
                terrain.build_wall(x, z, height);
            }
        }
    }
}

const NOISE_MAX: i32 = 4096;

/// Smooth random values from 0 to `NOISE_MAX`, one bump per `scale_cm`.
fn noise(seed: u32, at: [i32; 2], scale_cm: i32) -> i32 {
    let corner = |x: i32, z: i32| {
        let mut h = seed
            .wrapping_mul(0x9e37_79b1)
            .wrapping_add((x as u32).wrapping_mul(0x85eb_ca77))
            .wrapping_add((z as u32).wrapping_mul(0xc2b2_ae3d));
        h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
        h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
        ((h ^ (h >> 15)) % (NOISE_MAX as u32 + 1)) as i32
    };
    let cell = at.map(|v| v.div_euclid(scale_cm));
    let within = at.map(|v| {
        let part = i64::from(v.rem_euclid(scale_cm)) * i64::from(NOISE_MAX);
        smooth((part / i64::from(scale_cm)) as i32)
    });
    let mix = |a: i32, b: i32, t: i32| a + (b - a) * t / NOISE_MAX;
    let row = |z: i32| mix(corner(cell[0], z), corner(cell[0] + 1, z), within[0]);
    mix(row(cell[1]), row(cell[1] + 1), within[1])
}

/// Eases a value from 0 to `NOISE_MAX` in and out.
fn smooth(t: i32) -> i32 {
    let t = i64::from(t);
    let max = i64::from(NOISE_MAX);
    (t * t * (3 * max - 2 * t) / (max * max)) as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::state_hash;

    fn build(json: &str) -> Result<Terrain, String> {
        let maps: BTreeMap<String, MapDef> =
            serde_json::from_str(include_str!("../../../data/maps.json")).unwrap();
        serde_json::from_str::<MapDef>(json).unwrap().build(&maps)
    }

    fn cells(t: &Terrain) -> impl Iterator<Item = (usize, usize)> {
        let size = t.size();
        (0..size * size).map(move |i| (i % size, i / size))
    }

    #[test]
    fn a_size_alone_gives_flat_ground() {
        let t = build(r#"{"size_m":64}"#).unwrap();
        assert!(cells(&t).all(|(x, z)| t.height_cm(x, z) == 0));
    }

    #[test]
    fn hills_stay_within_their_height_and_have_no_cliffs() {
        let t =
            build(r#"{"size_m":128,"hills":{"seed":4,"height_cm":400,"scale_cm":4000}}"#).unwrap();
        let heights: Vec<i32> = cells(&t).map(|(x, z)| t.height_cm(x, z)).collect();
        let (low, high) = (heights.iter().min().unwrap(), heights.iter().max().unwrap());
        assert!(high - low > 150 && high - low <= 400, "{low} {high}");
        for (x, z) in cells(&t).filter(|&(x, z)| x < 127 && z < 127) {
            let here = t.height_cm(x, z);
            assert!((here - t.height_cm(x + 1, z)).abs() < 40, "{x},{z}");
            assert!((here - t.height_cm(x, z + 1)).abs() < 40, "{x},{z}");
        }
        assert!(cells(&t).any(|(x, z)| t.surface(x, z) == Surface::Grass));
    }

    #[test]
    fn a_ridge_stands_at_its_line_and_leaves_the_rest_alone() {
        let t = build(
            r#"{"size_m":128,"ridges":[{"line_cm":[[0,6400],[6400,6400]],"height_cm":900,"width_cm":2400,"flank_cm":400}]}"#,
        )
        .unwrap();
        assert!(t.height_cm(30, 64) > 600);
        assert_eq!(t.surface(30, 64), Surface::Rock);
        assert_eq!(t.height_cm(30, 20), 0);
        assert_eq!(t.height_cm(100, 64), 0, "past the end");
    }

    #[test]
    fn walls_stand_on_the_ground_and_trenches_are_cut_into_it() {
        let t = build(
            r#"{"size_m":64,"walls":[{"line_cm":[[1000,1000],[2000,1000]],"height_cm":300}],
                "trenches":[[[1000,4000],[5000,4000]]]}"#,
        )
        .unwrap();
        assert_eq!(t.surface(15, 10), Surface::Masonry);
        let height = t.height_cm(15, 10) - t.original_cm(15, 10);
        assert!((60..=300).contains(&height), "{height}");
        assert_eq!(t.surface(30, 40), Surface::Trench);
    }

    #[test]
    fn a_wall_is_one_cell_thick_and_a_slanting_one_has_no_gaps() {
        let t = build(
            r#"{"size_m":64,"walls":[{"line_cm":[[1050,1050],[2050,1050]],"height_cm":300},
                                     {"line_cm":[[3050,3050],[4050,4050]],"height_cm":300}]}"#,
        )
        .unwrap();
        let wall = |x, z| t.surface(x, z) == Surface::Masonry;
        assert!(wall(15, 10) && !wall(15, 9) && !wall(15, 11));
        for i in 30..40 {
            assert!(wall(i, i) && (wall(i + 1, i) || wall(i, i + 1)), "{i}");
        }
    }

    #[test]
    fn a_scenario_can_add_to_a_shipped_map() {
        let plain = build(r#"{"base":"broken_ridge"}"#).unwrap();
        let more = build(r#"{"base":"broken_ridge","trenches":[[[9000,20000],[14000,20000]]]}"#);
        let more = more.unwrap();
        assert_eq!(plain.size(), 256);
        assert_ne!(plain.surface(110, 200), Surface::Trench);
        assert_eq!(more.surface(110, 200), Surface::Trench);
        assert_eq!(more.original_cm(110, 200), plain.original_cm(110, 200));
        assert_ne!(state_hash(&plain), state_hash(&more));
    }

    #[test]
    fn bad_maps_are_refused_with_the_reason() {
        assert!(build(r#"{"size_m":100}"#).unwrap_err().contains("100"));
        assert!(build("{}").unwrap_err().contains("size"));
        assert!(build(r#"{"size_m":4096}"#).unwrap_err().contains("4096"));
        assert!(
            build(r#"{"base":"atlantis"}"#)
                .unwrap_err()
                .contains("atlantis")
        );
        let both = build(r#"{"base":"broken_ridge","size_m":64}"#).unwrap_err();
        assert!(both.contains("size_m"), "{both}");
        let hills = r#"{"size_m":64,"hills":{"seed":1,"height_cm":100,"scale_cm":0}}"#;
        assert!(build(hills).unwrap_err().contains("scale_cm"));
    }
}
