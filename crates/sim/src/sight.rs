//! What somebody sees of the ground. A cell is seen if a person who stood there
//! would be, so one answer goes for the ground and for whoever is on it.
//!
//! It can be asked for one cell or for all of them at once. Both follow the same
//! rays, so they always agree.

use crate::cover::CoverMap;
use crate::terrain::{Surface, Terrain};
use alloc::vec::Vec;

/// What is this close is seen whatever is in between, in cells.
pub const BESIDE: i32 = 3;
/// How high a person who might be there has their head.
const STANDING_CM: i32 = 150;
/// Nobody stands on a wall, but its top is seen when this much above it is.
const TOP_CM: i32 = 30;
/// Over so many cells beyond how far someone sees, and so many centimetres that
/// a head is below the line of sight, the edge of what is seen gets soft.
const FADE: i32 = 5;
const SOFT_CM: i32 = 110;
const SOFT: i32 = 127;
/// From here on a cell counts as seen in what `Lay::look` writes.
pub const SEEN: u8 = 128;

/// Somebody who looks, in the middle of a cell.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Eyes {
    pub x: i32,
    pub z: i32,
    /// Their height, on the same scale as the ground.
    pub cm: i32,
    /// How far they see, in cells.
    pub far: i32,
}

impl Eyes {
    /// Half the side of the square of cells that `Lay::look` writes to.
    pub fn reach(&self) -> i32 {
        (self.far + FADE + 7) / 8 * 8
    }
}

/// The ground as it is to somebody who looks at it.
#[derive(Clone, Copy)]
pub struct Lay<'a> {
    pub terrain: &'a Terrain,
    pub cover: &'a CoverMap,
}

impl Lay<'_> {
    /// How high the head of a person is who stands in a cell. Behind a bank they
    /// look over it, as they do in a fight.
    pub fn head_cm(&self, x: i32, z: i32) -> i32 {
        let ground = self.ground_cm(x, z);
        match self.surface(x, z) {
            Surface::Masonry | Surface::Structure | Surface::Wreck => ground + TOP_CM,
            _ => ground + self.cover.lookout_in(x as usize, z as usize, STANDING_CM),
        }
    }

    fn ground_cm(&self, x: i32, z: i32) -> i32 {
        self.terrain.height_cm(x as usize, z as usize)
    }

    fn surface(&self, x: i32, z: i32) -> Surface {
        self.terrain.surface(x as usize, z as usize)
    }

    fn is_structure(&self, x: i32, z: i32) -> bool {
        self.surface(x, z) == Surface::Structure
    }

    fn pass(&self, line: &mut Line, eyes: &Eyes, (dx, dz): (i32, i32), out: i32) {
        let (x, z) = (eyes.x + dx, eyes.z + dz);
        let rise = self.ground_cm(x, z) - eyes.cm;
        line.pass(rise, out, self.is_structure(x, z));
    }

    /// Whether somebody sees the cell, or whoever is in it with their head this
    /// high.
    pub fn sees(&self, eyes: &Eyes, x: i32, z: i32, head_cm: i32) -> bool {
        let (dx, dz) = (x - eyes.x, z - eyes.z);
        let away = dx.abs().max(dz.abs());
        if away <= BESIDE {
            return true;
        }
        if dx * dx + dz * dz > eyes.far * eyes.far {
            return false;
        }
        let built = self.is_structure(x, z);
        let rise = head_cm - eyes.cm;
        let mut ray = Ray::to(eyes.reach(), dx, dz);
        let mut line = Line::from(self.is_structure(eyes.x, eyes.z));
        loop {
            let step = ray.step();
            if let Some(corner) = step.corner {
                self.pass(&mut line, eyes, corner, ray.out);
            }
            if ray.out == away {
                debug_assert_eq!(step.at, (dx, dz));
                return !line.up_to(built).hides(rise, away);
            }
            self.pass(&mut line, eyes, step.at, ray.out);
            // It never gets any lower.
            if !built && line.up_to(false).hides(rise, away) {
                return false;
            }
        }
    }

    /// The same for all cells around somebody, row by row, starting `reach` cells
    /// to the north-west of them. What they see is `SEEN` or more, and the
    /// numbers fall and rise with the distance to the edge of that. `heads` holds
    /// `head_cm` for the whole map.
    pub fn look(&self, eyes: &Eyes, heads: &[i16], out: &mut Vec<u8>) {
        let side = (2 * eyes.reach() + 1) as usize;
        out.clear();
        out.resize(side * side, 0);
        let size = self.terrain.size() as i32;
        let reach = eyes.reach();
        let inside = self.is_structure(eyes.x, eyes.z);
        let clear = (eyes.far - FADE).pow(2);
        for mut ray in Ray::all(reach) {
            let mut line = Line::from(inside);
            for _ in 0..reach {
                let Step { corner, at, own } = ray.step();
                let (x, z) = (eyes.x + at.0, eyes.z + at.1);
                if x < 0 || z < 0 || x >= size || z >= size {
                    break;
                }
                if let Some(corner) = corner {
                    self.pass(&mut line, eyes, corner, ray.out);
                }
                if own {
                    let up_to = line.up_to(self.is_structure(x, z));
                    let rise = i32::from(heads[(z * size + x) as usize]) - eyes.cm;
                    let square = at.0 * at.0 + at.1 * at.1;
                    let seen = square <= eyes.far * eyes.far && !up_to.hides(rise, ray.out);
                    let mut share = up_to.share(rise, ray.out);
                    if square > clear {
                        let left = eyes.far * 100 - (square * 10_000).isqrt();
                        share = share.min(left * SOFT / (FADE * 100));
                    }
                    let value = if seen {
                        i32::from(SEEN) + share.clamp(0, SOFT)
                    } else {
                        i32::from(SEEN) - 1 + share.clamp(-SOFT, 0)
                    };
                    out[((at.1 + reach) * (2 * reach + 1) + at.0 + reach) as usize] = value as u8;
                }
                self.pass(&mut line, eyes, at, ray.out);
            }
        }
        for z in reach - BESIDE..=reach + BESIDE {
            for x in reach - BESIDE..=reach + BESIDE {
                out[(z * (2 * reach + 1) + x) as usize] = u8::MAX;
            }
        }
    }
}

/// The line of sight along a ray: the steepest slope that anything so far has.
struct Line {
    slope: Slope,
    /// The same before the structure that it is crossing now. Whoever sees the
    /// near wall of one sees all of it.
    before: Option<Slope>,
    /// It has not left the structure yet that somebody looks out of.
    leaving: bool,
}

/// How much higher than the eyes, so many steps away.
#[derive(Clone, Copy)]
struct Slope {
    rise: i32,
    out: i32,
}

impl Slope {
    fn hides(self, rise: i32, out: i32) -> bool {
        self.rise * out > rise * self.out
    }

    /// How far something is above it, from -`SOFT` to `SOFT`.
    fn share(self, rise: i32, out: i32) -> i32 {
        // Most are far above or below. Dividing takes long.
        let over = rise * self.out - self.rise * out;
        let most = SOFT_CM * self.out;
        if over >= most {
            SOFT
        } else if over <= -most {
            -SOFT
        } else {
            over * SOFT / most
        }
    }
}

impl Line {
    fn from(inside: bool) -> Line {
        Line {
            slope: Slope {
                rise: -100_000,
                out: 1,
            },
            before: None,
            leaving: inside,
        }
    }

    fn pass(&mut self, rise: i32, out: i32, structure: bool) {
        self.leaving &= structure;
        if self.leaving {
            return;
        }
        self.before = structure.then(|| self.before.unwrap_or(self.slope));
        if !self.slope.hides(rise, out) {
            self.slope = Slope { rise, out };
        }
    }

    fn up_to(&self, structure: bool) -> Slope {
        self.before.filter(|_| structure).unwrap_or(self.slope)
    }
}

/// One of the rays from the middle of a square to its edge, going from cell to
/// cell. Every cell of the square belongs to exactly one of them.
struct Ray {
    /// Half the side of the square, and how far to the side the ray ends.
    reach: i32,
    aside: i32,
    /// One step on, and one to the side.
    on: (i32, i32),
    side: (i32, i32),
    /// Steps made so far, how many of them led to the side, and what is left
    /// over until the next one that does.
    out: i32,
    over: i32,
    rest: i32,
}

struct Step {
    /// The other cell that it touches on its way from one to the next, so that
    /// it does not slip through between two that meet at a corner.
    corner: Option<(i32, i32)>,
    at: (i32, i32),
    own: bool,
}

impl Ray {
    fn new(reach: i32, aside: i32, on: (i32, i32), side: (i32, i32)) -> Ray {
        Ray {
            reach,
            aside,
            on,
            side,
            out: 0,
            over: 0,
            rest: reach,
        }
    }

    /// The one that a cell belongs to.
    fn to(reach: i32, dx: i32, dz: i32) -> Ray {
        let (wide, high) = (dx.abs(), dz.abs());
        let aside = |long: i32, short: i32| (2 * short * reach + long) / (2 * long);
        let (x, z) = ((dx.signum(), 0), (0, dz.signum()));
        if wide >= high {
            Ray::new(reach, aside(wide, high), x, z)
        } else {
            Ray::new(reach, aside(high, wide), z, x)
        }
    }

    fn all(reach: i32) -> impl Iterator<Item = Ray> {
        let ways = [1, -1].into_iter().flat_map(|a| [(a, 1), (a, -1)]);
        ways.flat_map(move |(a, b)| {
            // The one straight ahead has no side, and corners are not in twice.
            let from = i32::from(b < 0);
            let along = (from..=reach).map(move |aside| Ray::new(reach, aside, (a, 0), (0, b)));
            let across = (from..reach).map(move |aside| Ray::new(reach, aside, (0, a), (b, 0)));
            along.chain(across)
        })
    }

    fn cell(&self, out: i32, over: i32) -> (i32, i32) {
        (
            self.on.0 * out + self.side.0 * over,
            self.on.1 * out + self.side.1 * over,
        )
    }

    fn step(&mut self) -> Step {
        self.out += 1;
        self.rest += 2 * self.aside;
        let mut corner = None;
        if self.rest >= 2 * self.reach {
            let early = self.rest - self.aside > 2 * self.reach;
            corner = Some(if early {
                self.cell(self.out - 1, self.over + 1)
            } else {
                self.cell(self.out, self.over)
            });
            self.rest -= 2 * self.reach;
            self.over += 1;
        }
        let off = self.reach - self.rest;
        Step {
            corner,
            at: self.cell(self.out, self.over),
            own: -self.out <= off && off < self.out,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Vec2;
    use crate::rng::Rng;
    use alloc::vec;

    /// Someone who stands in a cell and sees 40 m.
    fn standing(terrain: &Terrain, x: i32, z: i32) -> Eyes {
        let cover = CoverMap::new(terrain);
        let lay = Lay {
            terrain,
            cover: &cover,
        };
        Eyes {
            x,
            z,
            cm: lay.head_cm(x, z),
            far: 40,
        }
    }

    fn sees(terrain: &Terrain, eyes: Eyes, x: i32, z: i32) -> bool {
        let cover = CoverMap::new(terrain);
        let lay = Lay {
            terrain,
            cover: &cover,
        };
        lay.sees(&eyes, x, z, lay.head_cm(x, z))
    }

    /// A wall from west to east.
    fn walled(height_cm: i32) -> Terrain {
        let mut t = Terrain::flat(128);
        for x in 30..90 {
            t.build_wall(x, 60, height_cm);
        }
        t
    }

    /// Cells of the kind that a finished structure stands on.
    fn hut() -> Terrain {
        let mut t = Terrain::flat(128);
        for z in 58..62 {
            for x in 57..63 {
                t.build_on(x, z, 210);
            }
        }
        t
    }

    #[test]
    fn on_open_ground_it_is_only_a_question_of_distance() {
        let t = Terrain::flat(128);
        let me = standing(&t, 60, 60);
        for (x, z, seen) in [
            (60, 60, true),
            (60, 21, true),
            (60, 20, true),
            (60, 19, false),
            (100, 60, true),
            (101, 60, false),
            (88, 88, true),
            (89, 89, false),
        ] {
            assert_eq!(sees(&t, me, x, z), seen, "{x} {z}");
        }
    }

    #[test]
    fn what_a_wall_hides_begins_where_people_no_longer_look_over_it() {
        let me = |t: &Terrain| standing(t, 60, 70);
        let t = walled(200);
        assert!(sees(&t, me(&t), 60, 61), "in front of it");
        assert!(sees(&t, me(&t), 60, 60), "the wall itself");
        assert!(sees(&t, me(&t), 60, 58), "someone leaning on it");
        assert!(!sees(&t, me(&t), 60, 50));
        let low = walled(80);
        assert!(sees(&low, me(&low), 60, 50));
        let high = walled(400);
        assert!(!sees(&high, me(&high), 60, 58));
        let at_its_end = standing(&high, 35, 70);
        assert!(sees(&high, at_its_end, 20, 55));
        assert!(!sees(&high, at_its_end, 45, 50));
    }

    #[test]
    fn a_wall_that_runs_slantwise_has_no_gaps() {
        let mut t = Terrain::flat(128);
        for i in 20..100 {
            t.build_wall(i, 120 - i, 400);
        }
        let me = standing(&t, 50, 50);
        for i in 35..90 {
            assert!(!sees(&t, me, i + 6, 120 - i + 6), "{i}");
        }
    }

    #[test]
    fn whoever_is_right_beside_someone_is_seen() {
        let t = walled(400);
        let me = standing(&t, 60, 61);
        assert!(sees(&t, me, 60, 59));
        assert!(sees(&t, me, 63, 58));
        assert!(!sees(&t, me, 60, 57));
    }

    #[test]
    fn people_in_a_trench_see_out_and_are_seen() {
        let mut t = Terrain::flat(128);
        t.dig_trench(&[[4_000, 6_050], [8_000, 6_050]]);
        let inside = standing(&t, 60, 60);
        assert!(sees(&t, inside, 60, 30));
        assert!(sees(&t, standing(&t, 60, 30), 60, 60));
    }

    #[test]
    fn a_structure_hides_what_is_behind_it_but_not_itself() {
        let t = hut();
        let me = standing(&t, 60, 70);
        for (x, z) in [(60, 61), (60, 60), (60, 58), (57, 58)] {
            assert!(sees(&t, me, x, z), "{x} {z}");
        }
        assert!(!sees(&t, me, 60, 48));
        let close = standing(&t, 60, 66);
        assert!(sees(&t, close, 60, 58));
        assert!(sees(&t, close, 60, 60));
    }

    #[test]
    fn those_inside_a_structure_look_out_to_all_sides() {
        let mut t = hut();
        for x in 0..128 {
            t.build_wall(x, 40, 400);
        }
        let me = Eyes {
            x: 60,
            z: 60,
            cm: 120,
            far: 40,
        };
        for (x, z) in [(60, 45), (60, 80), (30, 60), (90, 60), (35, 80)] {
            assert!(sees(&t, me, x, z), "{x} {z}");
        }
        assert!(!sees(&t, me, 60, 30), "that is another wall");
    }

    #[test]
    fn all_cells_at_once_give_the_same_answers_as_one_by_one() {
        let mut dice = Rng::new(7);
        let mut t = hut();
        for x in 0..128 {
            for z in 0..128 {
                // Slopes, with a cliff.
                let hill = (x as i32 - 90).pow(2) + (z as i32 - 30).pow(2);
                let height = (700 - hill).max(0) + if x < 20 { 500 } else { 0 };
                if t.surface(x, z) == Surface::Soil {
                    t.shape(x, z, height, Surface::Grass);
                }
            }
        }
        t.dig_trench(&[[3_000, 8_000], [6_000, 9_500], [9_000, 9_000]]);
        for i in 40..60 {
            t.build_wall(i, i / 2 + 60, 60 + 9 * (i as i32 - 40));
        }
        for _ in 0..12 {
            let at = [0, 1].map(|_| dice.below(12_800) as i32);
            t.explode(Vec2::from_cm(at), 350, 120);
        }
        let cover = CoverMap::new(&t);
        let lay = Lay {
            terrain: &t,
            cover: &cover,
        };
        let cells = (0..128).flat_map(|z| (0..128).map(move |x| (x, z)));
        let heads: Vec<i16> = cells.map(|(x, z)| lay.head_cm(x, z) as i16).collect();
        let mut out = vec![9];
        let (mut seen, mut hidden) = (0, 0);
        let mut places = vec![(60, 60, 330), (0, 0, 150), (127, 64, 220), (90, 30, 850)];
        for _ in 0..20 {
            let [x, z] = [0, 1].map(|_| dice.below(128) as i32);
            places.push((x, z, lay.head_cm(x, z)));
        }
        for (k, (x, z, cm)) in places.into_iter().enumerate() {
            let far = [50, 65, 90][k % 3];
            let eyes = Eyes { x, z, cm, far };
            lay.look(&eyes, &heads, &mut out);
            let (reach, side) = (eyes.reach(), 2 * eyes.reach() + 1);
            assert_eq!(out.len(), (side * side) as usize);
            for cz in 0..128 {
                for cx in 0..128 {
                    let (dx, dz) = (cx - x + reach, cz - z + reach);
                    let within = (0..side).contains(&dx) && (0..side).contains(&dz);
                    let all = within && out[(dz * side + dx) as usize] >= SEEN;
                    let one = lay.sees(&eyes, cx, cz, lay.head_cm(cx, cz));
                    assert_eq!(all, one, "{eyes:?} looks at {cx} {cz}");
                    *(if one { &mut seen } else { &mut hidden }) += 1;
                }
            }
        }
        assert!(seen > 50_000 && hidden > 50_000, "{seen} and {hidden}");
    }

    #[test]
    fn the_numbers_fall_towards_the_edge_of_what_is_seen() {
        let t = Terrain::flat(128);
        let cover = CoverMap::new(&t);
        let lay = Lay {
            terrain: &t,
            cover: &cover,
        };
        let heads = vec![STANDING_CM as i16; 128 * 128];
        let (eyes, mut out) = (standing(&t, 60, 60), Vec::new());
        lay.look(&eyes, &heads, &mut out);
        let (reach, side) = (eyes.reach(), 2 * eyes.reach() + 1);
        let along: Vec<u8> = (0..=reach)
            .map(|d| out[(reach * side + reach + d) as usize])
            .collect();
        assert!(along.is_sorted_by(|a, b| a >= b), "{along:?}");
        assert_eq!((along[30], along[45]), (255, 0));
        assert!(along[40] >= SEEN && along[41] < SEEN);
    }
}
