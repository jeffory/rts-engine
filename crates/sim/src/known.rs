//! The ground as one player knows it: what somebody on their side sees now, and
//! how the rest was when somebody saw it last.

use crate::cover::{self, CoverMap};
use crate::sight::{BESIDE, Eyes, FADE, Lay, Line, Ray, SEEN, SOFT, Slope, Step};
use crate::smoke::{self, Disc, SmokeMap};
use crate::terrain::{CHUNK, Surface, Terrain};
use alloc::vec;
use alloc::vec::Vec;

/// So many cells round an enemy who is in sight count as seen too. Whoever is
/// taller than a person may be seen where the ground is not.
const LIT: i32 = 2;
/// Over so many cells to each side the wide picture is an average.
const WIDE: usize = 5;
/// A ray may ask for cells that are this far beside it.
const ASIDE_CM: i32 = 200;
/// The soft picture is at least this far on the right side of `SEEN`.
const SURE: u8 = 12;

pub struct KnownGround {
    terrain: Terrain,
    cover: CoverMap,
    known: Terrain,
    /// By chunk: what `spots` was worked out from.
    versions: Vec<u32>,
    /// By chunk: something there is not as the player knows it.
    differs: Vec<bool>,
    smoke: SmokeMap,
    spots: Vec<Spot>,
    paths: Vec<Paths>,
    looks: Vec<Look>,
    now: Vec<u8>,
    /// The same at the look before.
    last: Vec<u8>,
}

/// Cells from the first to just before the last, in both directions.
#[derive(Clone, Copy)]
struct Part {
    from: (i32, i32),
    to: (i32, i32),
}

impl Part {
    /// This and so many cells round it.
    fn grown(self, by: i32) -> Part {
        Part {
            from: (self.from.0 - by, self.from.1 - by),
            to: (self.to.0 + by, self.to.1 + by),
        }
    }

    fn with(self, other: Part) -> Part {
        let ((ax, az), (bx, bz)) = (self.from, other.from);
        let ((cx, cz), (dx, dz)) = (self.to, other.to);
        Part {
            from: (ax.min(bx), az.min(bz)),
            to: (cx.max(dx), cz.max(dz)),
        }
    }

    /// The smallest disc with all of it.
    fn around(self) -> Disc {
        let ((ax, az), (bx, bz)) = (self.from, self.to);
        let [dx, dz] = [(bx - ax) * 50, (bz - az) * 50];
        [
            (ax + bx) * 50,
            (az + bz) * 50,
            (dx * dx + dz * dz).isqrt() + 1,
        ]
    }
}

/// What a ray meets in a cell, in centimetres.
#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct Spot {
    ground: i16,
    head: i16,
    structure: bool,
    smoke: bool,
}

/// All rays for whoever sees this far, one after the other, each `reach` steps
/// long. They are the same for everybody and take longer to work out than to
/// follow.
struct Paths {
    far: i32,
    reach: i32,
    steps: Vec<Pace>,
}

#[derive(Clone, Copy)]
struct Pace {
    at: (i16, i16),
    /// See `Step`. It is where the eyes are if there is none.
    corner: (i16, i16),
    /// How far it is to the end of what they see, from -`SOFT` to `SOFT`. Below
    /// zero is out of sight.
    rim: i8,
    own: bool,
}

/// What somebody sees, row by row, starting `reach` cells to the north-west of
/// them.
struct Look {
    eyes: Eyes,
    seen: Vec<u8>,
    /// Where the ground or the smoke has changed since.
    changed: Vec<Disc>,
}

impl Paths {
    fn new(eyes: &Eyes) -> Paths {
        let (far, reach) = (eyes.far, eyes.reach());
        let short = |(x, z): (i32, i32)| (x as i16, z as i16);
        let mut steps = Vec::new();
        for mut ray in Ray::all(reach) {
            for _ in 0..reach {
                let Step { corner, at, own } = ray.step();
                let square = at.0 * at.0 + at.1 * at.1;
                let left = far * 100 - (square * 10_000).isqrt();
                let most = if square > far * far { -1 } else { SOFT };
                let rim = (left * SOFT / (FADE * 100)).clamp(-SOFT, most);
                steps.push(Pace {
                    at: short(at),
                    corner: corner.map_or((0, 0), short),
                    rim: rim as i8,
                    own,
                });
            }
        }
        Paths { far, reach, steps }
    }
}

impl KnownGround {
    /// The player knows the ground as it is on the map, and nothing else yet.
    pub fn new(map: Terrain) -> KnownGround {
        let cells = map.size() * map.size();
        let mut ground = KnownGround {
            cover: CoverMap::new(&map),
            known: map.clone(),
            versions: vec![0; map.versions().len()],
            differs: vec![false; map.versions().len()],
            smoke: SmokeMap::new(map.size()),
            terrain: map,
            spots: vec![Spot::default(); cells],
            paths: Vec::new(),
            looks: Vec::new(),
            now: vec![0; cells],
            last: vec![0; cells],
        };
        ground.update();
        ground
    }

    /// The ground as it is. Call `update` after changing it.
    pub fn terrain_mut(&mut self) -> &mut Terrain {
        &mut self.terrain
    }

    /// The ground as the player knows it.
    pub fn known(&self) -> &Terrain {
        &self.known
    }

    /// `SEEN` or more for every cell that somebody sees. The numbers fall and
    /// rise with the distance to the edge of that.
    pub fn now(&self) -> &[u8] {
        &self.now
    }

    pub fn update(&mut self) {
        self.cover.update(&self.terrain);
        let per_side = self.terrain.size() / CHUNK;
        for chunk in 0..self.versions.len() {
            let version = self.terrain.versions()[chunk];
            if self.versions[chunk] == version {
                continue;
            }
            self.versions[chunk] = version;
            self.differs[chunk] = true;
            let [x, z] = [chunk % per_side, chunk / per_side].map(|at| (at * CHUNK) as i32);
            let part = Part {
                from: (x, z),
                to: (x + CHUNK as i32, z + CHUNK as i32),
            };
            // What stands close by counts for how high a head is.
            if let Some(changed) = self.survey(part.grown(cover::REACH)) {
                self.look_again(changed.around());
            }
        }
    }

    /// Takes the smoke that there is now.
    pub fn fill(&mut self, discs: Vec<Disc>) {
        let size = self.terrain.size();
        for disc in self.smoke.set(discs) {
            for [x, z] in smoke::cells_in(size, disc) {
                self.spots[z as usize * size + x as usize].smoke = self.smoke.is_in(x, z);
            }
            self.look_again(disc);
        }
    }

    /// Everybody who may see something of a disc has to look there again.
    fn look_again(&mut self, disc: Disc) {
        for Look { eyes, changed, .. } in &mut self.looks {
            let [dx, dz, near] = from_eyes(eyes, disc);
            let far = i64::from(eyes.reach()) * 100 + near;
            // Rays go to the edges of a square.
            if dx.abs().max(dz.abs()) <= far {
                changed.push(disc);
            }
        }
    }

    /// Notes what is in the way of a look in some cells. Returns the part where
    /// that is new.
    fn survey(&mut self, Part { from, to }: Part) -> Option<Part> {
        let lay = Lay {
            terrain: &self.terrain,
            cover: &self.cover,
            smoke: None,
        };
        let size = self.terrain.size() as i32;
        let mut changed: Option<Part> = None;
        for z in from.1.max(0)..to.1.min(size) {
            for x in from.0.max(0)..to.0.min(size) {
                let (cx, cz) = (x as usize, z as usize);
                let old = &mut self.spots[(z * size + x) as usize];
                let spot = Spot {
                    ground: self.terrain.height_cm(cx, cz) as i16,
                    head: lay.head_cm(x, z) as i16,
                    structure: self.terrain.surface(cx, cz) == Surface::Structure,
                    smoke: old.smoke,
                };
                if *old == spot {
                    continue;
                }
                *old = spot;
                let one = Part {
                    from: (x, z),
                    to: (x + 1, z + 1),
                };
                changed = Some(changed.map_or(one, |part| part.with(one)));
            }
        }
        changed
    }

    /// Looks at the ground with all of a side's eyes. `met` are the cells where
    /// somebody is in sight. With no eyes at all there is no fog, and everything
    /// is seen.
    pub fn look(&mut self, eyes: Option<&[Eyes]>, met: &[[i32; 2]]) {
        core::mem::swap(&mut self.now, &mut self.last);
        match eyes {
            None => {
                self.looks.clear();
                self.now.fill(u8::MAX);
            }
            Some(eyes) => self.look_with(eyes, met),
        }
        self.learn();
    }

    fn look_with(&mut self, eyes: &[Eyes], met: &[[i32; 2]]) {
        let (mut looks, mut spare): (Vec<Look>, Vec<Look>) = core::mem::take(&mut self.looks)
            .into_iter()
            .partition(|look| eyes.contains(&look.eyes));
        for look in looks.iter_mut().filter(|look| !look.changed.is_empty()) {
            let changed = core::mem::take(&mut look.changed);
            let paths = self.paths.iter().find(|p| p.far == look.eyes.far);
            let paths = paths.expect("they have looked before");
            self.follow(paths, &look.eyes, Some(&changed), &mut look.seen);
        }
        for &eyes in eyes {
            if looks.iter().any(|look| look.eyes == eyes) {
                continue;
            }
            let mut seen = spare.pop().map_or_else(Vec::new, |look| look.seen);
            let paths = self.paths.iter().position(|p| p.far == eyes.far);
            let paths = paths.unwrap_or_else(|| {
                self.paths.push(Paths::new(&eyes));
                self.paths.len() - 1
            });
            self.follow(&self.paths[paths], &eyes, None, &mut seen);
            looks.push(Look {
                eyes,
                seen,
                changed: Vec::new(),
            });
        }
        self.looks = looks;
        self.now.fill(0);
        let size = self.terrain.size() as i32;
        for Look { eyes, seen, .. } in &self.looks {
            let (reach, side) = (eyes.reach(), 2 * eyes.reach() + 1);
            let (left, top) = (eyes.x - reach, eyes.z - reach);
            let columns = left.max(0)..(left + side).min(size);
            for z in top.max(0)..(top + side).min(size) {
                let row = |x: i32| (z * size + x) as usize;
                let from = |x: i32| ((z - top) * side + x - left) as usize;
                let to = &mut self.now[row(columns.start)..row(columns.end)];
                let seen = &seen[from(columns.start)..from(columns.end)];
                for (to, &seen) in to.iter_mut().zip(seen) {
                    *to = (*to).max(seen);
                }
            }
        }
        for &[x, z] in met {
            for z in (z - LIT).max(0)..=(z + LIT).min(size - 1) {
                let row = |x: i32| (z * size + x) as usize;
                self.now[row((x - LIT).max(0))..=row((x + LIT).min(size - 1))].fill(u8::MAX);
            }
        }
    }

    /// `Lay::sees` for all cells around somebody at once. If only something in
    /// some discs has changed since they looked last, only the rays through those
    /// are followed. That is about a tenth for a cloud 20 metres away. Each cell
    /// belongs to one ray, so the others can stay as they are.
    fn follow(&self, paths: &Paths, eyes: &Eyes, changed: Option<&[Disc]>, out: &mut Vec<u8>) {
        let (size, reach) = (self.terrain.size() as i32, paths.reach);
        let side = 2 * reach + 1;
        if changed.is_none() {
            out.clear();
            out.resize((side * side) as usize, 0);
        }
        let discs = changed.unwrap_or_default().iter();
        let discs: Vec<_> = discs.map(|&disc| from_eyes(eyes, disc)).collect();
        let spot = |x: i32, z: i32| self.spots[(z * size + x) as usize];
        let inside = spot(eyes.x, eyes.z).structure;
        for ray in paths.steps.chunks_exact(reach as usize) {
            let end = ray[ray.len() - 1].at;
            if changed.is_some() && !discs.iter().any(|&disc| may_meet(end, disc)) {
                continue;
            }
            let mut line = Line::from(inside);
            for (pace, away) in ray.iter().zip(1..) {
                let at = (i32::from(pace.at.0), i32::from(pace.at.1));
                let (x, z) = (eyes.x + at.0, eyes.z + at.1);
                if x < 0 || z < 0 || x >= size || z >= size {
                    break;
                }
                if pace.corner != (0, 0) {
                    let (dx, dz) = pace.corner;
                    let spot = spot(eyes.x + i32::from(dx), eyes.z + i32::from(dz));
                    line.pass(i32::from(spot.ground) - eyes.cm, away, spot.structure);
                }
                let spot = spot(x, z);
                if pace.own {
                    let rise = i32::from(spot.head) - eyes.cm;
                    let value = value(line.up_to(spot.structure), rise, away, pace.rim.into());
                    out[((at.1 + reach) * side + at.0 + reach) as usize] = value;
                }
                line.pass(i32::from(spot.ground) - eyes.cm, away, spot.structure);
                if spot.smoke {
                    let top = i32::from(spot.ground) + smoke::TOP_CM;
                    line.pass_smoke(top - eyes.cm, away);
                }
            }
        }
        for z in reach - BESIDE..=reach + BESIDE {
            for x in reach - BESIDE..=reach + BESIDE {
                out[(z * side + x) as usize] = u8::MAX;
            }
        }
    }

    /// Whatever is seen now is from now on known as it is. So is what has just
    /// changed before their eyes, even if that took it out of their sight: they
    /// saw the shell land.
    fn learn(&mut self) {
        let size = self.terrain.size();
        let per_side = size / CHUNK;
        for chunk in 0..self.differs.len() {
            if !self.differs[chunk] {
                continue;
            }
            let (left, top) = (chunk % per_side * CHUNK, chunk / per_side * CHUNK);
            let mut differs = false;
            for z in top..top + CHUNK {
                for x in left..left + CHUNK {
                    let cell = z * size + x;
                    if self.now[cell].max(self.last[cell]) >= SEEN {
                        self.known.copy(&self.terrain, x, z);
                    } else {
                        differs |= !self.known.is_like(&self.terrain, x, z);
                    }
                }
            }
            self.differs[chunk] = differs;
        }
    }

    /// Two numbers for each cell, for drawing: `now` without the corners of the
    /// cells, but never on the other side of `SEEN`, and an average of what is
    /// around it.
    pub fn picture(&self, out: &mut Vec<u8>) {
        let size = self.terrain.size();
        let mut soft: Vec<u16> = self.now.iter().map(|&v| v.into()).collect();
        let mut turned = vec![0; soft.len()];
        // Each pass also turns the picture over, so that two do both ways.
        blur(&soft, &mut turned, size);
        blur(&turned, &mut soft, size);
        let mut wide = soft.clone();
        for _ in 0..2 {
            average(&wide, &mut turned, size);
            average(&turned, &mut wide, size);
        }
        out.clear();
        let all = self.now.iter().zip(soft.iter().zip(&wide));
        out.extend(all.flat_map(|(&now, (soft, wide))| {
            let soft = (soft >> 8) as u8;
            let soft = if now >= SEEN {
                soft.max(SEEN + SURE)
            } else {
                soft.min(SEEN - SURE)
            };
            [soft, (wide >> 8) as u8]
        }));
    }
}

/// Where the middle of a disc is, as seen from somebody, and how far away from
/// that a ray may still ask for something in it. In centimetres.
fn from_eyes(eyes: &Eyes, [x, z, r]: Disc) -> [i64; 3] {
    let [ex, ez] = [eyes.x, eyes.z].map(|cell| cell * 100 + 50);
    [x - ex, z - ez, r + ASIDE_CM].map(i64::from)
}

/// Whether a ray from the eyes to this cell may ask for something in a disc. It
/// only has to be right if it says no.
fn may_meet(end: (i16, i16), [dx, dz, near]: [i64; 3]) -> bool {
    let [wx, wz] = [end.0, end.1].map(i64::from);
    let (along, aside) = (dx * wx + dz * wz, dx * wz - dz * wx);
    let beside = along > 0 && aside * aside <= near * near * (wx * wx + wz * wz);
    beside || dx * dx + dz * dz <= near * near
}

fn value(line: Slope, rise: i32, away: i32, rim: i32) -> u8 {
    let share = line.share(rise, away).min(rim);
    let seen = rim >= 0 && !line.hides(rise, away);
    let value = if seen {
        i32::from(SEEN) + share.max(0)
    } else {
        i32::from(SEEN) - 1 + share.min(0)
    };
    value as u8
}

/// Sixteen times as much, so that nothing is lost on the way.
fn blur(from: &[u16], to: &mut [u16], size: usize) {
    for (line, row) in from.chunks_exact(size).enumerate() {
        for i in 0..size {
            let at = |back: usize, on: usize| row[(i + on).saturating_sub(back).min(size - 1)];
            to[i * size + line] = at(2, 0) + 4 * at(1, 0) + 6 * at(0, 0) + 4 * at(0, 1) + at(0, 2);
        }
    }
}

fn average(from: &[u16], to: &mut [u16], size: usize) {
    let count = 2 * WIDE as u32 + 1;
    for (line, row) in from.chunks_exact(size).enumerate() {
        let at = |i: usize| u32::from(row[i.saturating_sub(WIDE).min(size - 1)]);
        // Counted from `WIDE` cells before the first.
        let mut sum: u32 = (0..2 * WIDE + 1).map(at).sum();
        for i in 0..size {
            to[i * size + line] = (sum / count) as u16;
            sum = sum + at(i + 2 * WIDE + 1) - at(i);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Vec2;
    use crate::rng::Rng;

    const FAR: i32 = 65;

    fn eyes(ground: &KnownGround, x: i32, z: i32, far: i32) -> Eyes {
        let cm = lay(ground).head_cm(x, z);
        Eyes { x, z, cm, far }
    }

    fn lay(ground: &KnownGround) -> Lay<'_> {
        Lay {
            terrain: &ground.terrain,
            cover: &ground.cover,
            smoke: Some(&ground.smoke),
        }
    }

    /// So many clouds, anywhere.
    fn clouds(dice: &mut Rng, count: usize) -> Vec<Disc> {
        let all = (0..count).map(|_| {
            let [x, z] = [0, 1].map(|_| dice.below(12_800) as i32);
            [x, z, 300 + 100 * dice.below(6) as i32]
        });
        all.collect()
    }

    fn change(ground: &mut KnownGround, how: impl FnOnce(&mut Terrain)) {
        how(ground.terrain_mut());
        ground.update();
    }

    /// Slopes, a cliff, a trench, a wall, craters and a structure.
    fn rough() -> Terrain {
        let mut dice = Rng::new(7);
        let mut t = Terrain::flat(128);
        for x in 0..128 {
            for z in 0..128 {
                let hill = (x as i32 - 90).pow(2) + (z as i32 - 30).pow(2);
                let height = (700 - hill).max(0) + if x < 20 { 500 } else { 0 };
                t.shape(x, z, height, Surface::Grass);
            }
        }
        t.dig_trench(&[[3_000, 8_000], [6_000, 9_500], [9_000, 9_000]]);
        for i in 40..60 {
            t.build_wall(i, i / 2 + 60, 60 + 9 * (i as i32 - 40));
        }
        for z in 58..62 {
            for x in 57..63 {
                t.build_on(x, z, 210);
            }
        }
        for _ in 0..12 {
            let at = [0, 1].map(|_| dice.below(12_800) as i32);
            t.explode(Vec2::from_cm(at), 350, 120);
        }
        t
    }

    #[test]
    fn all_cells_at_once_give_the_same_answers_as_one_by_one() {
        let mut ground = KnownGround::new(rough());
        let mut dice = Rng::new(8);
        let (mut seen, mut hidden) = (0, 0);
        let mut places = vec![(60, 60, 330), (0, 0, 150), (127, 64, 220), (90, 30, 850)];
        for _ in 0..20 {
            let [x, z] = [0, 1].map(|_| dice.below(128) as i32);
            places.push((x, z, lay(&ground).head_cm(x, z)));
        }
        for (k, (x, z, cm)) in places.into_iter().enumerate() {
            let far = [50, 65, 90, 120][k % 4];
            let eyes = Eyes { x, z, cm, far };
            ground.look(Some(&[eyes]), &[]);
            for cz in 0..128 {
                for cx in 0..128 {
                    let all = ground.now()[(cz * 128 + cx) as usize] >= SEEN;
                    let lay = lay(&ground);
                    let one = lay.sees(&eyes, cx, cz, lay.head_cm(cx, cz));
                    assert_eq!(all, one, "{eyes:?} looks at {cx} {cz}");
                    *(if one { &mut seen } else { &mut hidden }) += 1;
                }
            }
        }
        assert!(seen > 50_000 && hidden > 50_000, "{seen} and {hidden}");
    }

    #[test]
    fn smoke_hides_the_same_from_one_as_from_all_and_never_shows_more() {
        let mut ground = KnownGround::new(rough());
        let mut dice = Rng::new(9);
        let mut behind = 0;
        for count in 0..14 {
            let [x, z] = [0, 1].map(|_| dice.below(128) as i32);
            let eyes = eyes(&ground, x, z, FAR);
            ground.fill(Vec::new());
            ground.look(Some(&[eyes]), &[]);
            let clear = ground.now().to_vec();
            ground.fill(clouds(&mut dice, count));
            ground.look(Some(&[eyes]), &[]);
            for cell in 0..128 * 128 {
                let (cx, cz) = (cell % 128, cell / 128);
                let [clear, all] = [&clear, ground.now()].map(|now| now[cell as usize] >= SEEN);
                let lay = lay(&ground);
                let one = lay.sees(&eyes, cx, cz, lay.head_cm(cx, cz));
                assert_eq!(all, one, "{eyes:?} looks at {cx} {cz}");
                assert!(clear || !all);
                behind += usize::from(clear && !all);
            }
        }
        assert!(behind > 5_000, "{behind}");
    }

    #[test]
    fn those_who_stand_still_look_again_when_smoke_comes_grows_and_goes() {
        let mut ground = KnownGround::new(rough());
        let all = [(20, 100), (64, 70), (110, 20)].map(|(x, z)| eyes(&ground, x, z, FAR));
        ground.look(Some(&all), &[]);
        let clear = ground.now().to_vec();
        let one = |radius| vec![[7_000, 7_600, radius]];
        let two = vec![[7_000, 7_600, 600], [2_500, 9_000, 450]];
        let mut before = clear.clone();
        for discs in [one(300), one(600), two, one(300), vec![]] {
            ground.fill(discs.clone());
            ground.look(Some(&all), &[]);
            assert!(ground.now() != before, "{discs:?}");
            before = ground.now().to_vec();
            let mut fresh = KnownGround::new(ground.terrain.clone());
            fresh.fill(discs);
            fresh.look(Some(&all), &[]);
            assert!(fresh.now() == before);
        }
        assert!(before == clear);
    }

    /// Only what lies behind a change is looked at again, and that has to be enough.
    #[test]
    fn whoever_looks_again_sees_the_same_as_whoever_looks_for_the_first_time() {
        let mut ground = KnownGround::new(rough());
        let mut dice = Rng::new(4);
        let all: Vec<_> = (0..12)
            .map(|i| {
                let [x, z] = [0, 1].map(|_| dice.below(128) as i32);
                (x, z, if i % 3 == 0 { 90 } else { FAR })
            })
            .collect();
        let mut discs = clouds(&mut dice, 6);
        for round in 0..60 {
            match round % 4 {
                0 => discs[dice.below(6) as usize] = clouds(&mut dice, 1)[0],
                1 => discs.iter_mut().for_each(|disc| disc[2] += 50),
                2 => discs[0][2] = 50,
                _ => {
                    let at = [0, 1].map(|_| dice.below(12_800) as i32);
                    change(&mut ground, |t| t.explode(Vec2::from_cm(at), 350, 120));
                }
            }
            ground.fill(discs.clone());
            // Whoever stands in a new crater has other eyes, and all others the same.
            let eyes: Vec<_> = all
                .iter()
                .map(|&(x, z, far)| eyes(&ground, x, z, far))
                .collect();
            // Not every change is followed by a look.
            if round % 5 == 0 {
                continue;
            }
            ground.look(Some(&eyes), &[]);
            let mut fresh = KnownGround::new(ground.terrain.clone());
            fresh.fill(discs.clone());
            fresh.look(Some(&eyes), &[]);
            assert!(fresh.now() == ground.now(), "in round {round}");
        }
    }

    #[test]
    fn a_change_far_to_the_side_is_no_reason_to_look_at_everything_again() {
        let mut ground = KnownGround::new(rough());
        let me = [eyes(&ground, 64, 64, FAR)];
        ground.look(Some(&me), &[]);
        ground.fill(vec![[9_450, 6_450, 450]]);
        // Wrong everywhere, to find out where it is put right.
        ground.looks[0].seen.fill(77);
        ground.look(Some(&me), &[]);
        let side = 2 * me[0].reach() as usize + 1;
        let again = |x: usize| (0..side).any(|z| ground.looks[0].seen[z * side + x] != 77);
        assert!(!again(20) && !again(side / 2 - 5) && again(side - 20));
    }

    #[test]
    fn a_change_of_the_ground_leaves_the_smoke_as_it_is() {
        let mut ground = KnownGround::new(rough());
        let me = [eyes(&ground, 64, 90, FAR)];
        ground.fill(vec![[6_450, 8_000, 600]]);
        change(&mut ground, |t| {
            t.explode(Vec2::from_cm([6_450, 8_000]), 350, 120)
        });
        ground.look(Some(&me), &[]);
        assert!(ground.now()[70 * 128 + 64] < SEEN);
    }

    #[test]
    fn a_side_sees_what_any_of_its_people_do() {
        let mut ground = KnownGround::new(rough());
        let all = [(20, 100), (64, 70), (110, 20)].map(|(x, z)| eyes(&ground, x, z, FAR));
        let alone = all.map(|one| {
            ground.look(Some(&[one]), &[]);
            ground.now().to_vec()
        });
        ground.look(Some(&all), &[]);
        for (cell, &now) in ground.now().iter().enumerate() {
            assert_eq!(Some(now), alone.iter().map(|seen| seen[cell]).max());
        }
        ground.look(Some(&[]), &[]);
        assert!(ground.now().iter().all(|&seen| seen < SEEN), "nobody left");
    }

    #[test]
    fn those_who_stand_still_look_again_when_the_ground_changes() {
        let mut ground = KnownGround::new(rough());
        let all = [(20, 100), (64, 70), (110, 20)].map(|(x, z)| eyes(&ground, x, z, FAR));
        ground.look(Some(&all), &[]);
        let before = ground.now().to_vec();
        change(&mut ground, |t| {
            for x in 50..70 {
                t.build_wall(x, 80, 400);
            }
        });
        ground.look(Some(&all), &[]);
        let after = ground.now().to_vec();
        assert_ne!(before, after);
        let mut fresh = KnownGround::new(ground.terrain.clone());
        fresh.look(Some(&all), &[]);
        assert!(fresh.now() == after);
    }

    #[test]
    fn the_numbers_fall_towards_the_edge_of_what_is_seen() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        let me = eyes(&ground, 60, 60, 40);
        ground.look(Some(&[me]), &[]);
        let along = &ground.now()[60 * 128 + 60..61 * 128];
        assert!(along.is_sorted_by(|a, b| a >= b), "{along:?}");
        assert_eq!((along[30], along[45]), (255, 0));
        assert!(along[40] >= SEEN && along[41] < SEEN);
    }

    #[test]
    fn the_player_knows_the_ground_as_somebody_saw_it_last() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        let there = Vec2::from_cm([10_000, 6_000]);
        let depth = |ground: &KnownGround| ground.known().height_cm(100, 60);
        change(&mut ground, |t| t.explode(there, 300, 100));
        let [near, away] = [80, 20].map(|x| eyes(&ground, x, 60, 40));
        ground.look(Some(&[away]), &[]);
        assert_eq!(depth(&ground), 0, "nobody was there to see it");
        ground.look(Some(&[near]), &[]);
        let first = depth(&ground);
        assert_eq!(first, ground.terrain.height_cm(100, 60));
        assert!(first < -50);
        ground.look(Some(&[away]), &[]);
        change(&mut ground, |t| t.explode(there, 300, 200));
        ground.look(Some(&[away]), &[]);
        assert_eq!(depth(&ground), first, "as it was seen last");
        ground.look(Some(&[near]), &[]);
        assert_eq!(depth(&ground), ground.terrain.height_cm(100, 60));
        assert!(depth(&ground) < first);
    }

    /// Nobody sees the floor of a deep one from further away. But they saw the
    /// ground there fly up.
    #[test]
    fn a_crater_that_is_made_in_sight_is_known_down_to_its_floor() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        let me = eyes(&ground, 80, 60, 40);
        let floor = 60 * 128 + 100;
        ground.look(Some(&[me]), &[]);
        let there = Vec2::from_cm([10_050, 6_050]);
        change(&mut ground, |t| t.explode(there, 520, 190));
        ground.look(Some(&[me]), &[]);
        assert!(ground.now()[floor] < SEEN);
        assert_eq!(
            ground.known().height_cm(100, 60),
            ground.terrain.height_cm(100, 60)
        );
        // What happens down there afterwards is not seen.
        let before = ground.known().height_cm(100, 60);
        change(&mut ground, |t| t.explode(there, 200, 240));
        ground.look(Some(&[me]), &[]);
        assert!(ground.terrain.height_cm(100, 60) < before);
        assert_eq!(ground.known().height_cm(100, 60), before);
    }

    #[test]
    fn half_a_crater_is_known_if_half_of_it_is_seen() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        change(&mut ground, |t| {
            t.explode(Vec2::from_cm([10_050, 6_050]), 500, 100);
        });
        let me = eyes(&ground, 60, 60, 40);
        ground.look(Some(&[me]), &[]);
        assert!(ground.known().height_cm(99, 60) < -50);
        assert_eq!(ground.known().height_cm(102, 60), 0);
        assert!(ground.terrain.height_cm(102, 60) < -50);
    }

    #[test]
    fn without_fog_everything_is_seen_and_known() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        change(&mut ground, |t| *t = rough());
        ground.look(Some(&[]), &[]);
        assert!(ground.known().surface(60, 60) == Surface::Soil);
        ground.look(None, &[]);
        assert!(ground.now().iter().all(|&seen| seen == u8::MAX));
        assert!(ground.known().surface(60, 60) == Surface::Structure);
    }

    #[test]
    fn the_ground_is_seen_where_somebody_is_in_sight() {
        let mut ground = KnownGround::new(Terrain::flat(64));
        ground.look(Some(&[]), &[[40, 40], [0, 63]]);
        assert!(ground.now()[40 * 64 + 40] >= SEEN);
        assert!(ground.now()[63 * 64] >= SEEN);
        assert!(ground.now()[40 * 64 + 45] < SEEN);
        let mut picture = Vec::new();
        ground.picture(&mut picture);
        assert!(picture[2 * (40 * 64 + 40)] > 250);
    }

    /// Somebody can hide in a hole that is only a few cells wide.
    #[test]
    fn the_picture_shows_each_cell_on_the_right_side_of_the_edge() {
        let mut ground = KnownGround::new(rough());
        let all = [(20, 100), (64, 70), (110, 20)].map(|(x, z)| eyes(&ground, x, z, FAR));
        ground.look(Some(&all), &[]);
        let mut picture = Vec::new();
        ground.picture(&mut picture);
        for (cell, &now) in ground.now().iter().enumerate() {
            assert_eq!(picture[2 * cell] >= SEEN, now >= SEEN, "{cell}: {now}");
        }
    }

    #[test]
    fn the_picture_is_soft_and_not_moved_to_any_side() {
        let mut ground = KnownGround::new(Terrain::flat(128));
        let me = eyes(&ground, 60, 60, 40);
        ground.look(Some(&[me]), &[]);
        let mut picture = Vec::new();
        ground.picture(&mut picture);
        assert_eq!(picture.len(), 2 * 128 * 128);
        let at = |x: usize, z: usize, which: usize| picture[2 * (z * 128 + x) + which];
        assert_eq!((at(60, 60, 0), at(60, 60, 1)), (255, 255));
        assert_eq!((at(60, 127, 0), at(127, 60, 1)), (0, 0));
        for off in 0..60 {
            for which in [0, 1] {
                let sides = [
                    at(60 - off, 60, which),
                    at(60 + off, 60, which),
                    at(60, 60 - off, which),
                    at(60, 60 + off, which),
                ];
                assert!(sides.iter().all(|&s| s.abs_diff(sides[0]) < 2), "{sides:?}");
            }
        }
        let row: Vec<u8> = (60..128).map(|x| at(x, 60, 0)).collect();
        assert!(row.is_sorted_by(|a, b| a >= b));
        assert!(row[38] > 127 && row[42] < 128);
    }
}
