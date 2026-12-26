//! What somebody sees of the ground. A cell is seen if a person who stood there
//! would be, so one answer goes for the ground and for whoever is on it.
//!
//! It can be asked for one cell or, with `KnownGround`, for all of them at once.
//! Both follow the same rays, so they always agree.

use crate::cover::CoverMap;
use crate::smoke::{self, DEEP, SmokeMap};
use crate::terrain::{Surface, Terrain};

/// What is this close is seen whatever is in between, in cells.
pub const BESIDE: i32 = 3;
/// How high a person who might be there has their head.
const STANDING_CM: i32 = 150;
/// Nobody stands on a wall, but its top is seen when this much above it is.
const TOP_CM: i32 = 30;
/// Over so many cells beyond how far someone sees, and so many centimetres that
/// a head is below the line of sight, the edge of what is seen gets soft.
pub(crate) const FADE: i32 = 5;
const SOFT_CM: i32 = 110;
pub(crate) const SOFT: i32 = 127;
/// From here on a cell counts as seen in `KnownGround::now`.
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
    /// Half the side of the square of cells that somebody looks at.
    pub(crate) fn reach(&self) -> i32 {
        (self.far + FADE + 7) / 8 * 8
    }
}

/// The ground as it is to somebody who looks at it.
#[derive(Clone, Copy)]
pub struct Lay<'a> {
    pub terrain: &'a Terrain,
    pub cover: &'a CoverMap,
    /// Nothing if there is none anywhere.
    pub smoke: Option<&'a SmokeMap>,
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
            let (x, z) = (eyes.x + step.at.0, eyes.z + step.at.1);
            if self.smoke.is_some_and(|smoke| smoke.is_in(x, z)) {
                let top = self.ground_cm(x, z) + smoke::TOP_CM;
                line.pass_smoke(top - eyes.cm, ray.out);
            }
            // It never gets any lower.
            if !built && line.up_to(false).hides(rise, away) {
                return false;
            }
        }
    }
}

/// The line of sight along a ray: the steepest slope that anything so far has.
pub(crate) struct Line {
    slope: Slope,
    /// It is crossing a structure, and this is how it came there. Whoever sees
    /// the near wall of one sees all of it.
    crossing: bool,
    before: Slope,
    /// It has not left the structure yet that somebody looks out of.
    leaving: bool,
    /// The steepest that the smoke so far has, the first one above all.
    smoke: [Slope; DEEP + 1],
}

/// How much higher than the eyes, so many steps away.
#[derive(Clone, Copy)]
pub(crate) struct Slope {
    rise: i32,
    out: i32,
}

impl Slope {
    pub(crate) fn hides(self, rise: i32, out: i32) -> bool {
        self.rise * out > rise * self.out
    }

    /// How far something is above it, from -`SOFT` to `SOFT`.
    pub(crate) fn share(self, rise: i32, out: i32) -> i32 {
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
    pub(crate) fn from(inside: bool) -> Line {
        let down = Slope {
            rise: -100_000,
            out: 1,
        };
        Line {
            slope: down,
            crossing: false,
            before: down,
            leaving: inside,
            smoke: [down; DEEP + 1],
        }
    }

    pub(crate) fn pass(&mut self, rise: i32, out: i32, structure: bool) {
        self.leaving &= structure;
        if self.leaving {
            return;
        }
        if structure && !self.crossing {
            self.before = self.slope;
        }
        self.crossing = structure;
        if !self.slope.hides(rise, out) {
            self.slope = Slope { rise, out };
        }
    }

    pub(crate) fn pass_smoke(&mut self, rise: i32, out: i32) {
        let mut one = Slope { rise, out };
        for other in &mut self.smoke {
            if one.hides(other.rise, other.out) {
                core::mem::swap(other, &mut one);
            }
        }
    }

    pub(crate) fn up_to(&self, structure: bool) -> Slope {
        let ground = if structure && self.crossing {
            self.before
        } else {
            self.slope
        };
        // Only what has more smoke than `DEEP` in front of it is hidden by that.
        let smoke = self.smoke[DEEP];
        if smoke.hides(ground.rise, ground.out) {
            smoke
        } else {
            ground
        }
    }
}

/// One of the rays from the middle of a square to its edge, going from cell to
/// cell. Every cell of the square belongs to exactly one of them.
pub(crate) struct Ray {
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

pub(crate) struct Step {
    /// The other cell that it touches on its way from one to the next, so that
    /// it does not slip through between two that meet at a corner.
    pub corner: Option<(i32, i32)>,
    pub at: (i32, i32),
    pub own: bool,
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

    pub(crate) fn all(reach: i32) -> impl Iterator<Item = Ray> {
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

    pub(crate) fn step(&mut self) -> Step {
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
    use crate::smoke::tests::curtain;

    /// Someone who stands in a cell and sees 40 m.
    fn standing(terrain: &Terrain, x: i32, z: i32) -> Eyes {
        let cover = CoverMap::new(terrain);
        let lay = Lay {
            terrain,
            cover: &cover,
            smoke: None,
        };
        Eyes {
            x,
            z,
            cm: lay.head_cm(x, z),
            far: 40,
        }
    }

    fn sees(terrain: &Terrain, eyes: Eyes, x: i32, z: i32) -> bool {
        sees_through(terrain, None, eyes, x, z)
    }

    fn sees_through(
        terrain: &Terrain,
        smoke: Option<&SmokeMap>,
        eyes: Eyes,
        x: i32,
        z: i32,
    ) -> bool {
        let cover = CoverMap::new(terrain);
        let lay = Lay {
            terrain,
            cover: &cover,
            smoke,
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
    fn three_metres_of_smoke_can_be_seen_through_and_four_cannot() {
        let t = Terrain::flat(128);
        for (deep, seen) in [(1, true), (3, true), (4, false), (12, false)] {
            let smoke = curtain(128, 60, 50, deep);
            let look = |from, to| sees_through(&t, Some(&smoke), standing(&t, from, 50), to, 50);
            assert_eq!([look(45, 80), look(80, 45)], [seen; 2], "{deep} m");
            assert!(look(45, 60), "the near edge of it is seen");
        }
    }

    #[test]
    fn those_who_are_in_smoke_see_as_far_out_as_others_see_in() {
        let t = Terrain::flat(128);
        let smoke = curtain(128, 60, 50, 12);
        let look = |from, to| sees_through(&t, Some(&smoke), standing(&t, from, 50), to, 50);
        for (inside, seen) in [(60, true), (63, true), (64, false), (66, false)] {
            assert_eq!([look(50, inside), look(inside, 50)], [seen; 2], "{inside}");
        }
        assert!(look(65, 68), "whoever is right beside someone is seen");
    }

    #[test]
    fn smoke_hides_what_is_behind_it_only_from_those_who_are_not_above_it() {
        let mut t = Terrain::flat(128);
        for (x, z) in (0..40).flat_map(|x| (0..128).map(move |z| (x, z))) {
            t.shape(x, z, 600, Surface::Grass);
        }
        let smoke = curtain(128, 50, 50, 8);
        let above = |x| sees_through(&t, Some(&smoke), standing(&t, 39, 50), x, 50);
        assert!(!above(59), "right behind it");
        assert!(above(75), "further away");
        assert!(!sees_through(
            &t,
            Some(&smoke),
            standing(&t, 45, 50),
            75,
            50
        ));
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
}
