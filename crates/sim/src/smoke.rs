//! Smoke that nobody sees or aims through: what a cloud is, what it hides, and
//! how a kind of unit makes some.
//!
//! A cloud is a disc on the ground and stands `TOP_CM` high. It does not drift.
//! Whoever looks sees through `DEEP` cells of smoke and not through more. That
//! goes for both directions, for eyes as well as for guns.

use crate::TICK_RATE;
use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Vec2};
use crate::hash::Unhashed;
use crate::terrain::Terrain;
use alloc::format;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use serde::Deserialize;

/// So many cells of smoke can be seen through.
pub const DEEP: usize = 3;
pub const TOP_CM: i32 = 450;
/// What each of them takes from the chance to hit, in percent.
const DIMS: i32 = 20;
/// It spreads and goes in steps of this, so that sight has to be worked out
/// again only a few times for each cloud.
const STEP_CM: i32 = 50;
const SPREADS_TICKS: u32 = 50;
const GOES_TICKS: u32 = 100;

/// Middle and radius of smoke on the ground, in centimetres.
pub type Disc = [i32; 3];

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Cloud {
    pub at_cm: [i32; 2],
    /// Its radius once it has spread.
    pub wide_cm: i32,
    /// The ticks when it lands and when nothing is left of it.
    pub from: u32,
    pub until: u32,
    pub owner: PlayerId,
    /// Who lays it. Only the page asks for that, to show how it is thrown.
    pub by: Unhashed<UnitId>,
}

impl Cloud {
    /// Its radius at some time.
    pub fn radius_cm(&self, now: u32) -> i32 {
        let share = |ticks: u32, all: u32| self.wide_cm * ticks.min(all) as i32 / all as i32;
        let spread = share(now.saturating_sub(self.from), SPREADS_TICKS);
        let left = share(self.until.saturating_sub(now), GOES_TICKS);
        spread.min(left) / STEP_CM * STEP_CM
    }

    /// Nothing if there is no smoke yet, or none any more.
    pub fn disc(&self, now: u32) -> Option<Disc> {
        let [x, z] = self.at_cm;
        Some([x, z, self.radius_cm(now)]).filter(|disc| disc[2] > 0)
    }
}

/// The cells of a disc whose middle is in it, on a map of some size.
pub fn cells_in(size: usize, [x, z, r]: Disc) -> impl Iterator<Item = [i32; 2]> {
    let last = size as i32 - 1;
    let range = move |v: i32| (v - r).max(0) / 100..=((v + r) / 100).min(last);
    let all = range(z).flat_map(move |cz| range(x).map(move |cx| [cx, cz]));
    all.filter(move |[cx, cz]| {
        let (dx, dz) = (cx * 100 + 50 - x, cz * 100 + 50 - z);
        dx * dx + dz * dz <= r * r
    })
}

/// Which cells have smoke in them.
#[derive(Clone, Debug)]
pub struct SmokeMap {
    size: usize,
    cells: Vec<bool>,
    discs: Vec<Disc>,
}

impl SmokeMap {
    pub fn new(size: usize) -> SmokeMap {
        SmokeMap {
            size,
            cells: vec![false; size * size],
            discs: Vec::new(),
        }
    }

    /// Takes the smoke that there is now. Returns the discs that are new or gone.
    pub fn set(&mut self, discs: Vec<Disc>) -> Vec<Disc> {
        if self.discs == discs {
            return Vec::new();
        }
        for &disc in &self.discs {
            cells_in(self.size, disc).for_each(|at| self.cells[index(self.size, at)] = false);
        }
        for &disc in &discs {
            cells_in(self.size, disc).for_each(|at| self.cells[index(self.size, at)] = true);
        }
        let old = core::mem::replace(&mut self.discs, discs);
        let gone = old.iter().filter(|d| !self.discs.contains(d));
        let come = self.discs.iter().filter(|d| !old.contains(d));
        gone.chain(come).copied().collect()
    }

    pub fn discs(&self) -> &[Disc] {
        &self.discs
    }

    pub fn is_in(&self, x: i32, z: i32) -> bool {
        self.cells[index(self.size, [x, z])]
    }

    /// How many cells of smoke are between two points at these heights. The cells
    /// that they are in themselves do not count. It is the same in both
    /// directions.
    pub fn between(&self, terrain: &Terrain, a: (Vec2, i32), b: (Vec2, i32)) -> usize {
        // Always from the same end, so that rounding cannot make a difference.
        let key = |p: &(Vec2, i32)| (p.0.x.raw(), p.0.z.raw(), p.1);
        let (a, b) = if key(&a) <= key(&b) { (a, b) } else { (b, a) };
        let [from, to] = [a.0, b.0].map(|v| [i64::from(v.x.raw()), i64::from(v.z.raw())]);
        let way = [to[0] - from[0], to[1] - from[1]];
        if !self.discs.iter().any(|disc| is_near(disc, from, way)) {
            return 0;
        }
        let steps = (way[0].abs().max(way[1].abs()) >> 16) + 1;
        let last = self.size as i64 - 1;
        let cell = |step: i64| {
            [0, 1].map(|k| ((from[k] + way[k] * step / steps) >> 16).clamp(0, last) as i32)
        };
        let (mut before, end) = (cell(0), cell(steps));
        let mut count = 0;
        for step in 1..steps {
            let at = cell(step);
            if at == before || at == end {
                continue;
            }
            before = at;
            let line = i64::from(a.1) + i64::from(b.1 - a.1) * step / steps;
            let top = || terrain.height_cm(at[0] as usize, at[1] as usize) + TOP_CM;
            count += usize::from(self.is_in(at[0], at[1]) && i64::from(top()) > line);
        }
        count
    }
}

fn index(size: usize, [x, z]: [i32; 2]) -> usize {
    z as usize * size + x as usize
}

/// Whether a way may lead through a disc. It only has to be right if it says no.
fn is_near(&[x, z, r]: &Disc, from: [i64; 2], way: [i64; 2]) -> bool {
    let cm = |raw: i64| (raw * 100) >> 16;
    let way = way.map(cm);
    let off = [i64::from(x) - cm(from[0]), i64::from(z) - cm(from[1])];
    let long = (way[0] * way[0] + way[1] * way[1]).max(1);
    let along = (off[0] * way[0] + off[1] * way[1]).clamp(0, long);
    let [dx, dz] = [0, 1].map(|k| off[k] - way[k] * along / long);
    // Half the diagonal of a cell, and a little for rounding.
    let r = i64::from(r) + 100;
    dx * dx + dz * dz <= r * r
}

/// What is left of a chance to hit through so many cells of smoke.
pub fn dimmed(chance: i32, cells: usize) -> i32 {
    chance * (100 - DIMS * cells.min(DEEP) as i32) / 100
}

/// How a kind of unit makes smoke, as it is in the data.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SmokeDef {
    /// How far away it can put it.
    reach_cm: i32,
    /// They come down in a row, one after the other, beginning in the middle.
    clouds: i32,
    /// From the middle of one to that of the next.
    apart_cm: i32,
    radius_cm: i32,
    /// From one to the next, and until each of them lands.
    every_ms: i32,
    flight_ms: i32,
    /// From when it lands until nothing is left of it.
    lasts_s: i32,
    /// Until the same unit can do it again.
    wait_s: i32,
    /// Not on the move, because it takes a gun that has to stand.
    #[serde(default)]
    stands: bool,
}

/// The same with times in ticks.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct SmokeKind {
    pub reach: Fx,
    clouds: i32,
    apart_cm: i32,
    pub radius_cm: i32,
    every: u32,
    pub flight: u32,
    lasts: u32,
    pub wait: u32,
    pub stands: bool,
}

impl SmokeKind {
    pub fn new(def: SmokeDef) -> Result<SmokeKind, String> {
        let ranges = [
            ("reach_cm", def.reach_cm, 500..=20_000),
            ("clouds", def.clouds, 1..=8),
            ("apart_cm", def.apart_cm, 0..=2_000),
            ("radius_cm", def.radius_cm, 100..=1_200),
            ("every_ms", def.every_ms, 0..=10_000),
            ("flight_ms", def.flight_ms, 0..=10_000),
            // It has to spread and to go in that time.
            ("lasts_s", def.lasts_s, 8..=300),
            ("wait_s", def.wait_s, 0..=600),
        ];
        for (name, value, range) in ranges {
            if !range.contains(&value) {
                let (least, most) = (range.start(), range.end());
                return Err(format!("smoke: {name} must be {least} to {most}"));
            }
        }
        let ticks = |ms: i32| (ms * TICK_RATE / 1_000) as u32;
        Ok(SmokeKind {
            reach: Fx::from_cm(def.reach_cm),
            clouds: def.clouds,
            apart_cm: def.apart_cm,
            radius_cm: def.radius_cm,
            every: ticks(def.every_ms),
            flight: ticks(def.flight_ms),
            lasts: ticks(def.lasts_s * 1_000),
            wait: ticks(def.wait_s * 1_000),
            stands: def.stands,
        })
    }

    /// The clouds of one order that is given now, each with the tick when it is
    /// thrown. They stand in a row through a place, along a direction.
    pub fn row(
        &self,
        at: Vec2,
        along: Vec2,
        now: u32,
        owner: PlayerId,
        by: UnitId,
    ) -> impl Iterator<Item = (u32, Cloud)> {
        let kind = *self;
        (0..kind.clouds).map(move |i| {
            // To both sides in turn.
            let k = if i % 2 == 0 { i / 2 } else { -(i / 2) - 1 };
            let off = (2 * k + (kind.clouds + 1) % 2) * kind.apart_cm / 2;
            let way = along.with_length(Fx::from_cm(off.abs()));
            let thrown = now + kind.every * i as u32;
            let from = thrown + kind.flight;
            let cloud = Cloud {
                at_cm: if off < 0 { at - way } else { at + way }.to_cm(),
                wide_cm: kind.radius_cm,
                from,
                until: from + kind.lasts,
                owner,
                by: Unhashed(by),
            };
            (thrown, cloud)
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::rng::Rng;
    use crate::terrain::Surface;

    const EYES: i32 = 150;
    const ME: PlayerId = PlayerId(0);

    /// Smoke in `deep` cells along x, beginning with this one, in one row only.
    pub(crate) fn curtain(size: usize, x: i32, z: i32, deep: i32) -> SmokeMap {
        let mut smoke = SmokeMap::new(size);
        // Each of these is one cell.
        let discs = (0..deep).map(|i| [(x + i) * 100 + 50, z * 100 + 50, 40]);
        smoke.set(discs.collect());
        smoke
    }

    fn eyes(x: i32, z: i32) -> (Vec2, i32) {
        (Vec2::from_cm([x, z]), EYES)
    }

    fn cloud() -> Cloud {
        Cloud {
            at_cm: [3_000, 3_000],
            wide_cm: 600,
            from: 100,
            until: 540,
            owner: ME,
            by: Unhashed(UnitId(0)),
        }
    }

    #[test]
    fn a_cloud_spreads_stands_and_goes() {
        let radius = |now| cloud().radius_cm(now);
        assert_eq!([radius(0), radius(100), radius(103)], [0, 0, 0]);
        assert_eq!([radius(125), radius(149), radius(150)], [300, 550, 600]);
        assert_eq!([radius(440), radius(490), radius(531)], [600, 300, 50]);
        assert_eq!([radius(540), radius(1_000)], [0, 0]);
        assert_eq!(cloud().disc(300), Some([3_000, 3_000, 600]));
        assert_eq!(cloud().disc(540), None);
    }

    #[test]
    fn a_disc_has_the_cells_whose_middle_is_in_it() {
        let cells = |disc| cells_in(64, disc).collect::<Vec<_>>();
        assert_eq!(cells([250, 350, 40]), [[2, 3]]);
        assert_eq!(cells([250, 350, 100]).len(), 5);
        // As many square metres as the disc has.
        assert!((110..=116).contains(&cells([3_000, 3_000, 600]).len()));
        assert_eq!(cells([0, 0, 120]), [[0, 0], [1, 0], [0, 1]][..1]);
        assert!(cells([6_400, 6_400, 200]).contains(&[63, 63]));
    }

    #[test]
    fn a_map_says_what_is_new_and_what_is_gone() {
        let (a, b, c) = ([500, 500, 200], [700, 500, 200], [3_000, 3_000, 200]);
        let mut smoke = SmokeMap::new(64);
        assert_eq!(smoke.set(vec![a, b]), [a, b]);
        assert_eq!(smoke.set(vec![a, b]), [[0; 3]; 0]);
        assert_eq!(smoke.set(vec![b, c]), [a, c]);
        // Where two were, one is left.
        assert!(smoke.is_in(5, 4) && !smoke.is_in(3, 4) && smoke.is_in(30, 30));
        smoke.set(Vec::new());
        assert!((0..64).all(|z| (0..64).all(|x| !smoke.is_in(x, z))));
    }

    #[test]
    fn smoke_between_two_counts_in_metres_and_not_where_they_are() {
        let ground = Terrain::flat(64);
        for deep in 0..6 {
            let smoke = curtain(64, 20, 30, deep);
            let count = |a, b| smoke.between(&ground, a, b);
            assert_eq!(count(eyes(1_050, 3_050), eyes(4_050, 3_050)), deep as usize);
            assert_eq!(count(eyes(1_050, 3_150), eyes(4_050, 3_150)), 0, "beside");
        }
        let smoke = curtain(64, 20, 30, 5);
        let count = |from: i32, to: i32| smoke.between(&ground, eyes(from, 3_050), eyes(to, 3_050));
        assert_eq!(count(2_050, 4_050), 4, "from the first of them");
        assert_eq!(count(2_050, 2_450), 3, "both of them in it");
        assert_eq!(count(1_050, 1_950), 0, "in front of it");
    }

    #[test]
    fn it_is_the_same_in_both_directions() {
        let (ground, mut dice) = (Terrain::flat(128), Rng::new(5));
        let mut smoke = SmokeMap::new(128);
        let mut some = 0;
        for _ in 0..40 {
            let mut at = || [0, 1].map(|_| dice.below(12_800) as i32);
            let discs = (0..12).map(|_| at()).map(|[x, z]| [x, z, 450]);
            smoke.set(discs.collect());
            for _ in 0..50 {
                let [a, b] = [at(), at()].map(|[x, z]| eyes(x, z));
                let count = smoke.between(&ground, a, b);
                assert_eq!(count, smoke.between(&ground, b, a), "{a:?} {b:?}");
                some += usize::from(count > 0);
            }
        }
        assert!(some > 500, "{some}");
    }

    #[test]
    fn whoever_looks_down_on_it_sees_over_it() {
        let mut ground = Terrain::flat(64);
        for (x, z) in (0..10).flat_map(|x| (0..64).map(move |z| (x, z))) {
            ground.shape(x, z, 600, Surface::Grass);
        }
        let from = (Vec2::from_cm([850, 3_050]), 750);
        // It hides the ground right behind it, and not what is further away.
        let smoke = curtain(64, 12, 30, 8);
        assert!(smoke.between(&ground, from, eyes(2_050, 3_050)) > DEEP);
        assert!(smoke.between(&ground, from, eyes(6_050, 3_050)) <= DEEP);
        assert!(smoke.between(&ground, eyes(6_050, 3_050), from) <= DEEP);
    }

    #[test]
    fn each_metre_of_it_takes_a_fifth_of_the_chance_to_hit() {
        assert_eq!(
            [0, 1, 2, 3].map(|cells| dimmed(50, cells)),
            [50, 40, 30, 20]
        );
    }

    const DEF: SmokeDef = SmokeDef {
        reach_cm: 3_000,
        clouds: 2,
        apart_cm: 600,
        radius_cm: 450,
        every_ms: 400,
        flight_ms: 1_800,
        lasts_s: 22,
        wait_s: 60,
        stands: false,
    };

    fn row(clouds: i32) -> Vec<(u32, Cloud)> {
        let kind = SmokeKind::new(SmokeDef { clouds, ..DEF }).unwrap();
        let along = Vec2::from_cm([700, 0]);
        kind.row(Vec2::from_cm([5_000, 4_000]), along, 100, ME, UnitId(0))
            .collect()
    }

    #[test]
    fn clouds_stand_in_a_row_and_come_from_the_middle_outwards() {
        let places = |clouds| {
            let all = row(clouds).into_iter();
            all.map(|(_, c)| (c.at_cm[0] - 5_000, c.at_cm[1]))
                .collect::<Vec<_>>()
        };
        assert_eq!(places(1), [(0, 4_000)]);
        assert_eq!(places(2), [(300, 4_000), (-300, 4_000)]);
        assert_eq!(places(3), [(0, 4_000), (-600, 4_000), (600, 4_000)]);
        assert_eq!(
            places(4),
            [(300, 4_000), (-300, 4_000), (900, 4_000), (-900, 4_000)]
        );
        let times = |(thrown, c): (u32, Cloud)| (thrown, c.from, c.until);
        assert_eq!(
            row(2).into_iter().map(times).collect::<Vec<_>>(),
            [(100, 136, 576), (108, 144, 584)]
        );
    }

    #[test]
    fn numbers_that_make_no_sense_are_errors() {
        assert!(SmokeKind::new(DEF).is_ok());
        for (bad, name) in [
            (SmokeDef { clouds: 0, ..DEF }, "clouds"),
            (SmokeDef { lasts_s: 7, ..DEF }, "lasts_s"),
            (
                SmokeDef {
                    reach_cm: 20_001,
                    ..DEF
                },
                "reach_cm",
            ),
            (SmokeDef { wait_s: -1, ..DEF }, "wait_s"),
        ] {
            assert!(SmokeKind::new(bad).unwrap_err().contains(name));
        }
    }
}
