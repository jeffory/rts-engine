//! Low walls, wire and mines: how much of them a side may have, where people stand
//! to lay them, and what flattens them. The rest is as with trenches, see
//! `digging`, and for mines that are in the ground see `mines`.

use super::digging::cell_at;
use super::{Order, Task, World};
use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::terrain::{Surface, Terrain, cell_centre_cm};
use crate::trench::{LONGEST_CM, LineKind, Section, TrenchId, TrenchPlan, lay_out_laid};
use alloc::collections::BTreeSet;
use alloc::vec::Vec;

/// Whoever lays something stands this far from the middle of it. Wire is deeper,
/// and they have to get past each other without stepping into it.
const BESIDE_CM: i32 = 150;
const BESIDE_WIRE_CM: i32 = 200;
const BESIDE_MINE_CM: i32 = 100;
/// Where that is not possible, or somebody is there, this far along it, one way
/// or the other.
const ALONG_CM: i32 = 100;
/// Two of them leave this much room between each other.
const APART_CM: i32 = 80;

impl World {
    /// Leaves only these for the players to lay. What is there from the start may
    /// be anything.
    pub fn restrict_laying(&mut self, kinds: Vec<LineKind>) {
        self.layable = Added(Some(kinds));
    }

    pub fn may_lay(&self, kind: LineKind) -> bool {
        let Added(only) = &self.layable;
        only.as_ref().is_none_or(|only| only.contains(&kind))
    }

    /// Sends units to lay something. Returns whether any of them does it.
    pub(super) fn order_laying(
        &mut self,
        player: PlayerId,
        units: &[UnitId],
        kind: LineKind,
        line_cm: &[[i32; 2]],
        queue: bool,
    ) -> bool {
        let units = self.diggers(player, units);
        if units.is_empty() || !self.may_lay(kind) {
            return false;
        }
        // As far as the player may have more of it.
        let left = self.laid_left_m(player, kind, &self.terrain);
        let sections = lay_out_laid(&self.terrain, kind, line_cm, left);
        let Some(trench) = self.plan_sections(player, sections) else {
            return false;
        };
        self.give(&units, queue, |_| Order::Dig { trench });
        true
    }

    /// Remembers something that is there from the beginning.
    pub(crate) fn note_laid(&mut self, kind: LineKind, line_cm: &[[i32; 2]]) {
        let most = LONGEST_CM / 100;
        self.note_sections(lay_out_laid(&self.terrain, kind, line_cm, most));
    }

    /// How many metres a player can still plan, or mines, if the ground is like
    /// this.
    pub fn laid_left_m(&self, player: PlayerId, kind: LineKind, ground: &Terrain) -> i32 {
        let has = match kind {
            LineKind::Mines => self.count_mines(player, ground),
            _ => self.laid_m(player, kind, ground),
        };
        (self.most_laid_m(kind) - has).max(0)
    }

    pub fn most_laid_m(&self, kind: LineKind) -> i32 {
        self.data.line_work(kind).map_or(0, |work| work.most)
    }

    /// Metres that a player has, or is going to have. Of what is finished only
    /// what stands counts, unless somebody is mending it.
    fn laid_m(&self, player: PlayerId, kind: LineKind, ground: &Terrain) -> i32 {
        let mut counted = BTreeSet::new();
        let plans = self.trenches.iter().filter(|p| p.laid() == Some(kind));
        let sections = plans.filter(|p| p.owner == Some(player)).flat_map(|p| {
            let all = !p.finished || self.is_worked_on(p.id);
            // One that came down unseen still counts for those who had it.
            let stood = move |s: &Section| self.has_missed(player, s) && !s.stands(&self.terrain);
            let counts = move |s: &&Section| {
                s.stands(ground) || stood(s) || all && s.to_dig_cm(ground).is_some()
            };
            p.sections.iter().filter(counts)
        });
        // Two of them can overlap.
        let new = |s: &&Section| {
            let cells = s.cells(false).iter();
            cells.filter(|&&cell| counted.insert(cell)).count() > 0
        };
        sections.filter(new).count() as i32
    }

    fn is_worked_on(&self, id: TrenchId) -> bool {
        let mut first = self.units.iter().filter_map(|u| u.orders.front());
        first.any(|order| matches!(order, Order::Dig { trench } if *trench == id))
    }

    /// What an order is about, if that is no trench.
    pub(crate) fn lays(&self, order: &Order) -> Option<LineKind> {
        let Order::Dig { trench } = order else {
            return None;
        };
        self.trenches.iter().find(|p| p.id == *trench)?.laid()
    }

    /// Whoever begins to mend something must not end up with more of it than their
    /// side may have. Gaps that would be too much stay as they are for good.
    pub(super) fn leave_gaps(&mut self, player: PlayerId, kind: LineKind, id: TrenchId) {
        if kind == LineKind::Mines {
            return;
        }
        let excess = self.laid_m(player, kind, &self.terrain) - self.most_laid_m(kind);
        let terrain = &self.terrain;
        let Some(plan) = self.trenches.iter_mut().find(|p| p.id == id) else {
            return;
        };
        let gaps = plan.sections.iter_mut().rev();
        let gaps = gaps.filter(|s| s.valid && !s.stands(terrain));
        gaps.take(excess.max(0) as usize)
            .for_each(|s| s.valid = false);
    }

    /// What someone does in a tick, in metres, if they dig that fast.
    pub(super) fn work_per_tick(&self, digs: Fx, plan: &TrenchPlan) -> Fx {
        let work = plan.laid().and_then(|kind| self.data.line_work(kind));
        work.map_or(digs, |work| {
            digs * Fx::from_int(100) / Fx::from_int(work.effort_percent)
        })
    }

    /// Where one of a unit can stand to lay a section: on the side where the unit
    /// is, or on the other one if that is no good.
    pub(super) fn spot_beside(
        &self,
        unit: usize,
        plan: &TrenchPlan,
        section: usize,
        taken: &[Task],
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Vec2> {
        let Section { at, along, .. } = plan.sections[section];
        let beside_cm = match plan.laid() {
            Some(LineKind::Wire) => BESIDE_WIRE_CM,
            Some(LineKind::Mines) => BESIDE_MINE_CM,
            _ => BESIDE_CM,
        };
        let (right, grid) = (along.right(), self.grid(&self.units[unit]));
        let here = (self.position(unit, false) - at).dot(right) >= Fx::ZERO;
        let near = if here { right } else { -right };
        let good = |&at: &Vec2| {
            let cell = cell_at(at);
            let mut cells = plan.sections.iter().flat_map(|s| s.cells(false));
            grid.fits(grid.cell_at(at))
                && !self.is_on_laid(at)
                && !cells.any(|&other| other == cell)
                && reachable(at)
        };
        let spots = [near, -near].map(|side| {
            let beside = at + side * Fx::from_cm(beside_cm);
            let spots = [0, ALONG_CM, -ALONG_CM].map(|far| beside + along * Fx::from_cm(far));
            spots.into_iter().filter(good).collect::<Vec<Vec2>>()
        });
        let spots = spots.into_iter().find(|spots| !spots.is_empty())?;
        let apart = Fx::from_cm(APART_CM);
        let free = |at: &Vec2| taken.iter().all(|t| (t.at - *at).length() >= apart);
        spots.into_iter().find(free)
    }

    /// Whether a point is on top of a wall or in wire, where nobody stays.
    pub(super) fn is_on_laid(&self, at: Vec2) -> bool {
        let (x, z) = cell_at(at);
        let last = self.terrain.size() - 1;
        let (x, z) = (usize::from(x).min(last), usize::from(z).min(last));
        let surface = self.terrain.surface(x, z);
        let wall = surface.low_wall();
        wall.is_some_and(|wall| wall.layers > 0) || surface.is_wire()
    }

    /// Those who have come to a stop on top of a wall or in wire, on their way
    /// somewhere else or because somebody pushed them.
    pub(super) fn left_on_laid(&self) -> Vec<usize> {
        let all = self.entities.iter().enumerate();
        let left = all.filter(|(_, e)| {
            let stands = e.goal.is_none() && e.task.is_none() && e.berth.is_none();
            stands && e.target.is_none() && self.is_on_laid(e.pos)
        });
        left.map(|(e, _)| e).collect()
    }

    /// Whatever is heavy enough flattens the walls and the wire that it drives
    /// over, those of its own side as well. The heaviest leave no trench behind them.
    pub(super) fn flatten_below(&mut self) {
        let mut below: Vec<(usize, usize)> = Vec::new();
        let mut behind: Vec<(usize, usize)> = Vec::new();
        for e in self.entities.iter().filter(|e| e.velocity != Vec2::ZERO) {
            let kind = self.data.unit(self.kind_of(e));
            let class = &self.data.classes()[usize::from(kind.movement)];
            let fills = class.def.fills_trenches.0;
            if !class.def.flattens_walls.0 && !fills {
                continue;
            }
            let last = self.terrain.size() as i32 - 1;
            let cells = |v: Fx| {
                let [from, to] = [v - kind.radius, v + kind.radius].map(|v| v.to_cm() / 100);
                from.max(0) as usize..=to.min(last).max(0) as usize
            };
            for (x, z) in cells(e.pos.x).flat_map(|x| cells(e.pos.z).map(move |z| (x, z))) {
                let centre = Vec2::from_cm(cell_centre_cm(x, z));
                let surface = self.terrain.surface(x, z);
                let wall = surface.low_wall().is_some_and(|wall| wall.layers > 0);
                let stands = wall || surface.coils().is_some_and(|coils| coils > 0);
                if (centre - e.pos).length() > kind.radius {
                    continue;
                }
                if stands {
                    below.push((x, z));
                }
                // It still has to get over the part in front of it.
                let passed = (centre - e.pos).dot(e.velocity) < Fx::ZERO;
                if fills && passed && surface == Surface::Trench {
                    behind.push((x, z));
                }
            }
        }
        if !below.is_empty() {
            self.trench_changes += 1;
            self.break_laid(|ground| {
                for (x, z) in below {
                    ground.flatten(x, z);
                }
            });
        }
        if !behind.is_empty() {
            self.trench_changes += 1;
            for (x, z) in behind {
                self.terrain.fill(x, z);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::rng::Rng;
    use crate::terrain::{LOW_WALL_CM, LowWall, Surface, Terrain, WHOLE};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::trench::LineKind;
    use crate::world::{Entity, Event, Stage, World};
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    /// From west to east, in the middle of the row of cells at 60.
    const LINE: [[i32; 2]; 2] = [[5_000, 6_050], [7_000, 6_050]];
    const WALL: LowWall = LowWall {
        layers: WHOLE,
        broken: false,
    };

    fn lay(w: &mut World, player: u8, units: &[UnitId], line_cm: &[[i32; 2]]) -> bool {
        let action = Action::LayWall {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        w.apply(PlayerId(player), &action)
    }

    fn left_m(w: &World, player: u8) -> i32 {
        w.laid_left_m(PlayerId(player), LineKind::LowWall, w.terrain())
    }

    fn wall_at(w: &World, x: usize, z: usize) -> Option<LowWall> {
        w.terrain().surface(x, z).low_wall()
    }

    fn whole(w: &World, xs: core::ops::Range<usize>) -> usize {
        xs.filter(|&x| wall_at(w, x, 60) == Some(WALL)).count()
    }

    /// Ticks until these have nothing to do any more.
    fn finish(w: &mut World, units: &[UnitId], ticks: u32) -> u32 {
        until(w, ticks, |w| units.iter().all(|&u| w.unit_is_idle(u)))
    }

    /// A field with a finished wall along `LINE`.
    fn walled() -> World {
        let mut terrain = Terrain::flat(128);
        terrain.lay_wall(&LINE);
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn cell(at: Vec2) -> (usize, usize) {
        let [x, z] = at.to_cm().map(|cm| (cm / 100) as usize);
        (x, z)
    }

    fn shell(w: &mut World, at_cm: [i32; 2]) {
        w.allow_sandbox();
        let action = Action::Explode {
            at_cm,
            radius_cm: 180,
            depth_cm: 55,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    #[test]
    fn sappers_lay_it_bit_by_bit_and_stand_beside_it() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [3_000, 7_000]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        assert_eq!(w.trenches()[0].sections.len(), 20);
        let (mut at_once, mut worked, mut looked) = (0, 0, 0);
        for tick in 0..2_000 {
            w.step();
            let begun = (50..70).filter(|&x| wall_at(&w, x, 60).is_some_and(|l| l != WALL));
            at_once = at_once.max(begun.count());
            for e in w.entities().iter().filter(|e| e.is_working()) {
                let (x, z) = cell(e.pos);
                assert!(wall_at(&w, x, z).is_none(), "tick {tick}: on top of it");
                assert!(
                    (58..=62).contains(&z),
                    "tick {tick}: {x}, {z} is too far away"
                );
                let way = Vec2::new(Fx::ZERO, Fx::from_cm(6_050) - e.pos.z);
                worked += 1;
                looked += u32::from(e.facing.dot(way) > Fx::ZERO);
            }
            if w.unit_is_idle(sappers) {
                break;
            }
        }
        assert!(looked * 10 > worked * 9, "{looked} of {worked} ticks");
        assert_eq!(whole(&w, 50..70), 20);
        assert_eq!(w.terrain().height_cm(60, 60), LOW_WALL_CM);
        assert_eq!(
            w.terrain().height_cm(60, 61),
            0,
            "the ground beside it is as it was"
        );
        assert!(w.trenches().is_empty(), "it is finished");
        assert!((2..=5).contains(&at_once), "{at_once}");
    }

    #[test]
    fn two_squads_are_much_faster_than_one() {
        let time = |squads: usize| {
            let mut w = field();
            let units = [[4_000, 6_600], [8_000, 6_600]].into_iter().take(squads);
            let units: Vec<UnitId> = units.map(|at| spawn(&mut w, 0, "sappers", at)).collect();
            assert!(lay(&mut w, 0, &units, &[[4_000, 6_050], [8_000, 6_050]]));
            finish(&mut w, &units, 3_000)
        };
        let (one, two) = (time(1), time(2));
        assert!(two * 3 < one * 2, "{one} ticks alone, {two} together");
    }

    #[test]
    fn how_long_it_takes_is_in_the_data() {
        let time = |percent: &str| {
            let data = DATA.replace(r#""effort_percent": 100"#, percent);
            let data = GameData::from_json(&data).unwrap();
            let mut w = World::new(data, Terrain::flat(128), 1);
            let sappers = spawn(&mut w, 0, "sappers", [6_000, 6_300]);
            assert!(lay(&mut w, 0, &[sappers], &LINE));
            finish(&mut w, &[sappers], 4_000)
        };
        let (one, three) = (
            time(r#""effort_percent": 100"#),
            time(r#""effort_percent": 300"#),
        );
        assert!(three > one * 2 && three < one * 4, "{one} ticks, {three}");
    }

    #[test]
    fn only_diggers_lay_one_and_only_where_there_is_something_to_do() {
        let mut w = walled();
        let squad = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_000, 3_000]);
        let free = [[5_000, 8_050], [7_000, 8_050]];
        assert!(!lay(&mut w, 0, &[squad], &free));
        assert!(!lay(&mut w, 1, &[sappers], &free));
        assert!(!lay(&mut w, 0, &[sappers], &[]));
        assert!(!lay(&mut w, 0, &[sappers], &LINE), "it is there already");
        assert!(w.trenches().is_empty());
        assert!(lay(&mut w, 0, &[squad, sappers], &free));
        run(&mut w, 1);
        assert!(w.unit_is_idle(squad) && !w.unit_is_idle(sappers));
    }

    #[test]
    fn one_that_was_given_up_stays_as_it_is_and_others_go_on_with_it() {
        let mut w = field();
        let first = spawn(&mut w, 0, "sappers", [5_200, 6_400]);
        let second = spawn(&mut w, 0, "sappers", [9_000, 9_000]);
        assert!(lay(&mut w, 0, &[first], &LINE));
        until(&mut w, 1_000, |w| whole(w, 50..70) > 4);
        go(&mut w, 0, first, [2_000, 2_000], false);
        run(&mut w, 5);
        let (half, plan) = (w.terrain().clone(), w.trenches()[0].id);
        run(&mut w, 200);
        assert_eq!(w.terrain().versions(), half.versions(), "nobody works");
        let resume = Action::ResumeDigging {
            units: vec![second],
            trench: plan,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        finish(&mut w, &[second], 2_000);
        assert_eq!(whole(&w, 50..70), 20);
    }

    #[test]
    fn whatever_was_laid_before_a_plan_was_dropped_can_be_completed() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [5_200, 6_400]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        let begun = |w: &World| (50..70).filter(|&x| wall_at(w, x, 60).is_some()).count();
        until(&mut w, 1_000, |w| {
            whole(w, 50..70) > 4 && begun(w) > whole(w, 50..70)
        });
        let (trench, laid) = (w.trenches()[0].id, begun(&w));
        assert!(w.apply(PlayerId(0), &Action::AbandonTrench { trench }));
        run(&mut w, 100);
        assert_eq!(begun(&w), laid);
        let left = w.trenches_to_dig().next().unwrap().id;
        let resume = Action::ResumeDigging {
            units: vec![sappers],
            trench: left,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        finish(&mut w, &[sappers], 1_000);
        assert_eq!(
            (begun(&w), whole(&w, 50..70)),
            (laid, laid),
            "and no more than that"
        );
    }

    #[test]
    fn it_protects_those_on_either_side_from_the_other() {
        let mut w = walled();
        let [north, south] = [5_950, 6_150].map(|z| {
            let squad = spawn(&mut w, 0, "squad", [6_000, z]);
            for (k, e) in w
                .entities
                .iter_mut()
                .filter(|e| e.unit == squad)
                .enumerate()
            {
                e.pos = Vec2::from_cm([5_850 + 100 * k as i32, z]);
            }
            squad
        });
        let from = |z| Vec2::from_cm([6_000, z]);
        let shelter = |unit, z| w.protection_of_unit(unit, from(z)).unwrap();
        assert!(shelter(north, 11_000) > 35 && shelter(south, 1_000) > 35);
        assert_eq!((shelter(north, 1_000), shelter(south, 11_000)), (0, 0));
        assert!(shelter(north, 11_000) < 60, "less than a trench");
    }

    #[test]
    fn a_machine_gun_rests_on_it_and_the_drone_leaves_that_place_free() {
        // From the south, and from the north.
        for (from, beside, one) in [(9_000, 61, -1), (3_000, 59, 1)] {
            let mut w = walled();
            w.step();
            let unit = spawn(&mut w, 0, "team", [6_000, from]);
            let to = Vec2::from_cm([6_000, 6_050 - 100 * one]);
            let preview = w.preview_move(PlayerId(0), &[unit], to, None, false);
            go(&mut w, 0, unit, to.to_cm(), false);
            until(&mut w, 400, |w| w.unit_is_idle(unit));
            run(&mut w, 50);
            let [gunner, other, drone] = w.entities() else {
                panic!()
            };
            assert!(w.is_resting(gunner) && cell(gunner.pos).1 == beside);
            assert!(gunner.aim.z * Fx::from_int(one) > Fx::from_cm(70));
            assert_eq!(w.gun_of(gunner, 100).0, Stage::Ready);
            assert_eq!(cell(other.pos).1, beside, "he has cover too");
            assert!(drone.is_companion());
            let way = Vec2::new(Fx::ZERO, Fx::from_int(one));
            assert_eq!(w.rest_at(drone.pos, way), None, "{:?}", drone.pos);
            assert!((gunner.pos - drone.pos).length() < Fx::from_cm(250));
            let shown = |e: &Entity| preview.iter().find(|p| p.who == e.id).unwrap();
            assert!(shown(gunner).rests && !shown(drone).rests);
            assert!((shown(drone).at - drone.pos).length() < Fx::from_cm(50));
        }
    }

    #[test]
    fn those_who_guard_something_beside_it_stand_behind_it_and_stay_there() {
        let sheltered = |mut w: World| {
            w.step();
            let tank = spawn(&mut w, 0, "tank", [6_000, 6_350]);
            let unit = spawn(&mut w, 0, "squad", [6_000, 8_000]);
            let units = vec![unit];
            let guard = Action::Guard {
                units,
                target: tank,
                queue: false,
            };
            assert!(w.apply(PlayerId(0), &guard));
            run(&mut w, 400);
            let at = |w: &World| -> Vec<Vec2> {
                let all = w.entities().iter().filter(|e| e.unit == unit);
                all.map(|e| e.pos).collect()
            };
            let before = at(&w);
            for _ in 0..300 {
                w.step();
                for (now, before) in at(&w).into_iter().zip(&before) {
                    assert!(!w.is_on_laid(now), "{now:?}");
                    assert!((now - *before).length() < Fx::from_cm(50), "{now:?}");
                }
            }
            // The tank looks to the south, so that is where they expect the enemy.
            assert!(w.entities()[0].facing.z > Fx::from_cm(99));
            w.protection_of_unit(unit, Vec2::from_cm([6_000, 11_000]))
        };
        let (open, behind) = (sheltered(field()), sheltered(walled()));
        assert_eq!(open, Some(0));
        assert!(behind > Some(35), "{behind:?}");
    }

    #[test]
    fn it_stops_nobody_who_guards_a_tank_that_drives_over_it_or_is_on_patrol() {
        let mut w = walled();
        w.declare_truce();
        w.step();
        let tank = spawn(&mut w, 0, "tank", [6_000, 7_500]);
        let guards = spawn(&mut w, 0, "squad", [6_000, 8_300]);
        let watch = spawn(&mut w, 0, "squad", [5_300, 7_500]);
        let guard = Action::Guard {
            units: vec![guards],
            target: tank,
            queue: false,
        };
        let patrol = Action::Patrol {
            units: vec![watch],
            to_cm: [5_300, 4_500],
            queue: false,
            together: true,
        };
        assert!(w.apply(PlayerId(0), &guard) && w.apply(PlayerId(0), &patrol));
        go(&mut w, 0, tank, [6_000, 4_500], false);
        let z = |w: &World, unit| w.place_of(unit).unwrap().z;
        for _ in 0..2 {
            until(&mut w, 400, |w| z(w, watch) < Fx::from_int(48));
            until(&mut w, 400, |w| z(w, watch) > Fx::from_int(72));
        }
        assert!(z(&w, tank) < Fx::from_int(48));
        let all = w.entities().iter().filter(|e| e.unit == guards);
        for e in all {
            assert!(e.pos.z < Fx::from_int(56) && !w.is_on_laid(e.pos));
        }
        assert!((15..=17).contains(&whole(&w, 50..70)));
    }

    #[test]
    fn those_behind_it_stay_there_when_smoke_comes_and_goes_in_front_of_it() {
        let mut w = walled();
        w.raise_fog();
        let unit = spawn(&mut w, 0, "squad", [6_000, 6_200]);
        let enemy = spawn(&mut w, 1, "squad", [6_000, 3_500]);
        let fires = |w: &mut World, ticks: u32| {
            let mut fired = [0, 0];
            for _ in 0..ticks {
                for e in &mut w.entities {
                    e.health = 10_000;
                }
                w.step();
                for event in w.events() {
                    if let Event::Shot { by, .. } = event {
                        let by = w.entities().iter().find(|e| e.id == *by).unwrap();
                        fired[usize::from(by.unit == enemy)] += 1;
                    }
                }
            }
            fired
        };
        let at = |w: &World| -> Vec<Vec2> {
            let all = w.entities().iter().filter(|e| e.unit == unit);
            all.map(|e| e.pos).collect()
        };
        let clear = fires(&mut w, 300);
        assert!(clear[0] > 20 && clear[1] > 20, "{clear:?}");
        let before = at(&w);
        assert!(before.iter().all(|&at| cell(at).1 == 61), "{before:?}");
        assert!(smoke(&mut w, &[unit], [6_000, 5_300], false));
        // Until it has spread.
        fires(&mut w, 100);
        let hidden = fires(&mut w, 300);
        assert!(hidden[0] + hidden[1] < 5, "{hidden:?}");
        // It lasts 22 seconds.
        fires(&mut w, 100);
        let again = fires(&mut w, 300);
        assert!(again[0] > 20 && again[1] > 20, "{again:?}");
        for (now, before) in at(&w).into_iter().zip(before) {
            assert!((now - before).length() < Fx::from_cm(150), "{now:?}");
            assert_eq!(cell(now).1, 61, "still behind it");
        }
    }

    #[test]
    fn soldiers_step_off_the_line_and_nobody_is_sent_to_the_top_of_a_wall() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_050]);
        spawn(&mut w, 0, "team", [6_600, 6_050]);
        let sappers = spawn(&mut w, 0, "sappers", [5_500, 7_000]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        finish(&mut w, &[sappers], 2_000);
        assert_eq!(whole(&w, 50..70), 20);
        let on_top = |w: &World| {
            let cells = w.entities().iter().map(|e| cell(e.pos));
            cells.filter(|&(x, z)| wall_at(w, x, z).is_some()).count()
        };
        run(&mut w, 50);
        assert_eq!(on_top(&w), 0);
        go(&mut w, 0, squad, [6_300, 6_050], false);
        finish(&mut w, &[squad], 1_000);
        assert_eq!(on_top(&w), 0);
    }

    #[test]
    fn vehicles_on_the_line_leave_and_an_enemy_there_leaves_a_gap_until_he_goes() {
        let mut w = field();
        w.declare_truce();
        let tank = spawn(&mut w, 0, "tank", [5_300, 6_050]);
        let theirs = spawn(&mut w, 1, "truck", [6_500, 6_050]);
        let sappers = spawn(&mut w, 0, "sappers", [5_800, 7_000]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        run(&mut w, 1_500);
        assert_eq!(whole(&w, 50..63), 13, "their own tank has made way");
        assert_eq!(wall_at(&w, 65, 60), None);
        assert!(!w.unit_is_idle(sappers), "they wait");
        assert!(w.unit_is_idle(tank));
        go(&mut w, 1, theirs, [6_500, 2_000], false);
        finish(&mut w, &[sappers], 1_500);
        assert_eq!(whole(&w, 50..70), 20);
    }

    #[test]
    fn a_tank_flattens_it_and_a_truck_goes_round_it() {
        let mut w = walled();
        let truck = spawn(&mut w, 0, "truck", [6_000, 7_500]);
        go(&mut w, 0, truck, [6_000, 4_500], false);
        finish(&mut w, &[truck], 2_000);
        assert_eq!(whole(&w, 50..70), 20, "it was not touched");
        assert!(w.entities()[0].pos.z < Fx::from_int(47));

        let tank = spawn(&mut w, 0, "tank", [6_000, 8_000]);
        go(&mut w, 0, tank, [6_000, 3_000], false);
        let ticks = finish(&mut w, &[tank], 2_000);
        let flat = (50..70).filter(|&x| wall_at(&w, x, 60).is_some_and(|l| l.layers == 0));
        let flat: Vec<usize> = flat.collect();
        assert!((3..=5).contains(&flat.len()), "{flat:?}");
        assert_eq!(whole(&w, 50..70), 20 - flat.len());
        assert_eq!(w.terrain().height_cm(60, 60), 0);
        // It hardly notices.
        let mut open = field();
        let tank = spawn(&mut open, 0, "tank", [6_000, 8_000]);
        go(&mut open, 0, tank, [6_000, 3_000], false);
        let before = finish(&mut open, &[tank], 2_000);
        assert!(
            ticks <= before + 20,
            "{before} ticks without, {ticks} with it"
        );
    }

    /// A world with one more machine, wide and heavy enough to press trenches shut.
    fn with_giant() -> World {
        let data = DATA
            .replacen(
                r#""movement": {"#,
                r#""movement": {
                    "giant": {
                        "max_step_cm": 160, "climb_step_cm": 300, "climb_cost_cm": 0,
                        "trench_speed_percent": 100, "clearance_m": 2, "flattens_walls": true,
                        "fills_trenches": true, "wire_speed_percent": 100
                    },"#,
                1,
            )
            .replacen(
                r#""tank": {"#,
                r#""giant": {
                    "members": 1, "movement": "giant", "steers": true, "speed_cm_s": 300,
                    "accel_cm_s2": 300, "turn_deg_s": 60, "radius_cm": 350, "spacing_cm": 900,
                    "health": 2000, "armour": 45
                },
                "tank": {"#,
                1,
            );
        assert!(data.contains("fills_trenches"));
        World::new(GameData::from_json(&data).unwrap(), Terrain::flat(128), 1)
    }

    fn lined(w: &World, z: usize) -> Vec<usize> {
        let trench = |&x: &usize| w.terrain().surface(x, z) == Surface::Trench;
        (0..128).filter(trench).collect()
    }

    #[test]
    fn the_heaviest_leave_no_trench_behind_them_and_a_tank_does() {
        for (kind, width) in [("tank", 0..=0), ("giant", 6..=8)] {
            let mut w = with_giant();
            w.terrain.dig_trench(&[[3_000, 6_000], [9_000, 6_000]]);
            let whole = lined(&w, 60);
            let unit = spawn(&mut w, 0, kind, [6_000, 7_500]);
            go(&mut w, 0, unit, [6_000, 4_500], false);
            finish(&mut w, &[unit], 2_000);
            let left = lined(&w, 60);
            let gone: Vec<_> = whole.iter().filter(|x| !left.contains(x)).collect();
            assert!(width.contains(&gone.len()), "{kind}: {gone:?}");
            for &&x in &gone {
                assert_eq!(w.terrain().height_cm(x, 60), 0, "at {x}");
            }
        }
    }

    fn is_trench(w: &World, at: Vec2) -> bool {
        let [x, z] = [at.x, at.z].map(|v| (v.to_cm() / 100) as usize);
        w.terrain().surface(x, z) == Surface::Trench
    }

    #[test]
    fn whoever_is_in_a_trench_that_is_pressed_shut_stands_on_top_then() {
        let mut w = with_giant();
        w.declare_truce();
        w.terrain.dig_trench(&[[3_000, 6_000], [9_000, 6_000]]);
        let squad = spawn(&mut w, 1, "squad", [6_000, 6_000]);
        run(&mut w, 60);
        let giant = spawn(&mut w, 0, "giant", [6_000, 7_500]);
        go(&mut w, 0, giant, [6_000, 4_500], false);
        let deep = |w: &World| {
            let all = w.entities().iter().filter(|e| e.unit == squad);
            all.filter(|e| is_trench(w, e.pos)).count()
        };
        assert!(deep(&w) > 2);
        let stood: Vec<Vec2> = (w.entities().iter().filter(|e| e.unit == squad))
            .map(|e| e.pos)
            .collect();
        finish(&mut w, &[giant], 2_000);
        assert_eq!(alive(&w, squad), 4);
        let filled = |at: &&Vec2| !is_trench(&w, **at);
        assert!(stood.iter().filter(filled).count() > 1);
        // They can still be sent anywhere.
        go(&mut w, 1, squad, [6_000, 8_000], false);
        finish(&mut w, &[squad], 1_000);
        let there = |e: &Entity| (e.pos - Vec2::from_cm([6_000, 8_000])).length() < Fx::from_int(6);
        assert!(w.entities().iter().filter(|e| e.unit == squad).all(there));
    }

    #[test]
    fn a_trench_that_was_pressed_shut_can_be_dug_again() {
        let mut w = with_giant();
        let sappers = spawn(&mut w, 0, "sappers", [5_000, 6_800]);
        let line_cm = vec![[4_500, 6_000], [7_500, 6_000]];
        let units = vec![sappers];
        let queue = false;
        let dig = Action::Dig {
            units,
            line_cm,
            queue,
        };
        assert!(w.apply(PlayerId(0), &dig));
        finish(&mut w, &[sappers], 6_000);
        let whole = lined(&w, 60);
        assert!(whole.len() > 25);
        let giant = spawn(&mut w, 1, "giant", [6_500, 7_500]);
        w.declare_truce();
        go(&mut w, 1, giant, [6_500, 4_500], false);
        finish(&mut w, &[giant], 2_000);
        assert!(lined(&w, 60).len() < whole.len() - 4);
        let damaged = |w: &World| w.trenches_to_dig().map(|p| p.id).next();
        let trench = damaged(&w).expect("it counts as damaged");
        let units = vec![sappers];
        let dig = Action::ResumeDigging {
            units,
            trench,
            queue,
        };
        assert!(w.apply(PlayerId(0), &dig));
        finish(&mut w, &[sappers], 6_000);
        assert_eq!(damaged(&w), None);
        assert_eq!(lined(&w, 60), whole);
    }

    #[test]
    fn people_and_beasts_climb_over_it_and_that_takes_them_longer() {
        for kind in ["squad", "beasts"] {
            let time = |mut w: World| {
                let unit = spawn(&mut w, 0, kind, [6_000, 6_600]);
                for (k, e) in w.entities.iter_mut().enumerate() {
                    e.pos = Vec2::from_cm([5_750 + 100 * k as i32, 6_600]);
                }
                go(&mut w, 0, unit, [6_000, 5_000], false);
                let past = |e: &Entity| e.pos.z < Fx::from_int(59);
                let ticks = until(&mut w, 300, |w| w.entities().iter().all(past));
                let xs = w.entities().iter().map(|e| cell(e.pos).0);
                assert!(xs.min() > Some(52), "{kind} went round");
                ticks
            };
            let (open, over) = (time(field()), time(walled()));
            assert!(over > open, "{kind}: {open} ticks, {over} over the wall");
        }
    }

    #[test]
    fn each_side_may_have_only_so_much_of_it() {
        let mut w = field();
        w.declare_truce();
        let mine = spawn(&mut w, 0, "sappers", [2_000, 2_600]);
        let theirs = spawn(&mut w, 1, "sappers", [11_000, 11_000]);
        let long = |z: i32| [[2_000, z], [6_000, z]];
        assert_eq!(left_m(&w, 0), 60);
        assert!(lay(&mut w, 0, &[mine], &long(3_050)));
        assert_eq!(left_m(&w, 0), 20, "a plan counts too");
        assert_eq!(left_m(&w, 1), 60);
        // The next one ends where nothing is left.
        assert!(lay(&mut w, 0, &[mine], &long(3_550)));
        assert_eq!(w.trenches()[1].sections.len(), 20);
        assert!(!lay(&mut w, 0, &[mine], &long(4_050)));
        assert!(lay(&mut w, 1, &[theirs], &long(9_050)));
        // Giving one up gives it back.
        let trench = w.trenches()[0].id;
        assert!(w.apply(PlayerId(0), &Action::AbandonTrench { trench }));
        assert_eq!(left_m(&w, 0), 40);
        finish(&mut w, &[mine], 3_000);
        assert_eq!(left_m(&w, 0), 40);
        // So does whoever knocks it down.
        let tank = spawn(&mut w, 1, "tank", [2_900, 2_800]);
        go(&mut w, 1, tank, [2_900, 5_000], false);
        finish(&mut w, &[tank], 1_000);
        let left = left_m(&w, 0);
        assert!((43..=45).contains(&left), "{left}");
    }

    /// Otherwise they could have it flattened, build it elsewhere and mend it.
    #[test]
    fn mending_gives_nobody_more_than_they_may_have() {
        let mut w = field();
        w.allow_sandbox();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 6_600]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        finish(&mut w, &[sappers], 2_000);
        for x in 60..=70 {
            assert!(w.terrain.flatten(x, 60));
        }
        assert_eq!(left_m(&w, 0), 50);
        assert!(lay(
            &mut w,
            0,
            &[sappers],
            &[[4_000, 7_050], [8_700, 7_050]]
        ));
        finish(&mut w, &[sappers], 4_000);
        assert_eq!(left_m(&w, 0), 3);
        let trench = w.trenches_to_dig().next().unwrap().id;
        let resume = Action::ResumeDigging {
            units: vec![sappers],
            trench,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        assert_eq!(left_m(&w, 0), 0, "nobody else can use them up now");
        finish(&mut w, &[sappers], 2_000);
        assert_eq!((whole(&w, 50..70), left_m(&w, 0)), (13, 0));
        assert_eq!(w.trenches_to_dig().count(), 0, "the gap is no damage");
    }

    #[test]
    fn it_leaves_out_a_trench_and_a_hut_and_both_can_be_put_where_it_is() {
        let mut terrain = Terrain::flat(128);
        terrain.dig_trench(&[[5_550, 5_000], [5_550, 7_000]]);
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        hut(&mut w, [6_550, 6_050]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        assert!(lay(
            &mut w,
            0,
            &[sappers],
            &[[5_000, 6_050], [8_000, 6_050]]
        ));
        finish(&mut w, &[sappers], 3_000);
        let of = |w: &World, x: usize| w.terrain().surface(x, 60);
        assert_eq!(
            (of(&w, 55), of(&w, 65)),
            (Surface::Trench, Surface::Structure)
        );
        let left_out =
            (50..80).filter(|&x| matches!(of(&w, x), Surface::Trench | Surface::Structure));
        assert_eq!(whole(&w, 50..80) + left_out.count(), 30);

        let build = Action::Build {
            units: vec![sappers],
            kind: String::from("hut"),
            at_cm: [7_500, 6_050],
            towards_cm: [7_500, 0],
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &build));
        finish(&mut w, &[sappers], 2_000);
        assert_eq!(of(&w, 75), Surface::Structure);
        assert_eq!(
            w.structures()[1].floor_cm,
            0,
            "it does not stand on the wall"
        );
        let dig = Action::Dig {
            units: vec![sappers],
            line_cm: vec![[6_050, 5_800], [6_050, 6_800]],
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &dig));
        finish(&mut w, &[sappers], 3_000);
        assert_eq!(of(&w, 60), Surface::Trench);
        assert_eq!(wall_at(&w, 58, 60), Some(WALL), "the rest stands as before");
    }

    #[test]
    fn damage_can_be_mended_and_sappers_nearby_do_that_by_themselves() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 6_600]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        finish(&mut w, &[sappers], 2_000);
        assert_eq!(w.trenches_to_dig().count(), 0);
        for x in [5_500, 6_500] {
            shell(&mut w, [x, 6_050]);
        }
        let damaged = 20 - whole(&w, 50..70);
        assert!((4..=12).contains(&damaged), "{damaged}");
        let trench = w.trenches_to_dig().next().unwrap().id;
        let resume = Action::ResumeDigging {
            units: vec![sappers],
            trench,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        let (_, mends) = w.work_done(sappers, w.landscape()).unwrap();
        assert!(mends);
        finish(&mut w, &[sappers], 2_000);
        assert_eq!(whole(&w, 50..70), 20);
        // They go on mending.
        shell(&mut w, [6_000, 6_050]);
        until(&mut w, 2_000, |w| whole(w, 50..70) == 20);
    }

    #[test]
    fn work_ends_on_any_ground() {
        for seed in 0..12 {
            let mut dice = Rng::new(seed);
            let mut terrain = Terrain::flat(128);
            let point = |dice: &mut Rng| [0; 2].map(|_| 4_000 + dice.below(4_000) as i32);
            for _ in 0..6 {
                let ([x, z], cm) = (point(&mut dice), 100 + dice.below(500) as i32);
                let (x, z) = ((x / 100) as usize, (z / 100) as usize);
                for (x, z) in (x..x + 7).flat_map(|x| (z..z + 5).map(move |z| (x, z))) {
                    terrain.shape(x, z, cm, Surface::Rock);
                }
                terrain.explode(Vec2::from_cm(point(&mut dice)), 480, 190);
            }
            terrain.dig_trench(&[point(&mut dice), point(&mut dice)]);
            let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, seed);
            let units = [5_000, 7_000].map(|x| spawn(&mut w, 0, "sappers", [x, 3_000]));
            let line = [point(&mut dice), point(&mut dice), point(&mut dice)];
            if lay(&mut w, 0, &units, &line) {
                let busy = (0..6_000).all(|_| {
                    w.step();
                    !units.iter().all(|&u| w.unit_is_idle(u))
                });
                assert!(!busy, "seed {seed}: {line:?}");
            }
        }
    }

    /// Between two rows of cells, along the front.
    const WIRE: [[i32; 2]; 2] = [[4_000, 6_000], [8_000, 6_000]];

    fn lay_wire(w: &mut World, units: &[UnitId], line_cm: &[[i32; 2]]) -> bool {
        let action = Action::LayWire {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        w.apply(PlayerId(0), &action)
    }

    fn wired(line_cm: &[[i32; 2]]) -> World {
        let mut terrain = Terrain::flat(128);
        terrain.lay_wire(line_cm);
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn is_wire(w: &World, at: Vec2) -> bool {
        let (x, z) = cell(at);
        w.terrain().surface(x, z).is_wire()
    }

    #[test]
    fn sappers_lay_wire_from_beside_it_and_stay_out_of_it() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        assert!(lay_wire(
            &mut w,
            &[sappers],
            &[[5_000, 6_000], [7_000, 6_000]]
        ));
        assert_eq!(w.trenches()[0].sections.len(), 20);
        for tick in 0..2_000 {
            w.step();
            for e in w.entities() {
                assert!(!is_wire(&w, e.pos), "tick {tick}: {:?}", e.pos);
            }
            if w.unit_is_idle(sappers) {
                break;
            }
        }
        for x in 50..70 {
            let both = [59, 60].map(|z| w.terrain().surface(x, z));
            assert_eq!(both, [Surface::Wire2; 2], "at {x}");
        }
        assert!(w.trenches().is_empty(), "it is finished");
        assert!(w.entities().iter().all(|e| e.pos.z > Fx::from_int(61)));
    }

    #[test]
    fn it_holds_up_people_and_beasts_but_never_stops_them() {
        for kind in ["squad", "beasts"] {
            let time = |mut w: World| {
                let unit = spawn(&mut w, 0, kind, [6_000, 6_600]);
                for (k, e) in w.entities.iter_mut().enumerate() {
                    e.pos = Vec2::from_cm([5_750 + 100 * k as i32, 6_600]);
                }
                go(&mut w, 0, unit, [6_000, 5_000], false);
                let past = |e: &Entity| e.pos.z < Fx::from_int(58);
                until(&mut w, 300, |w| w.entities().iter().all(past))
            };
            let (open, through) = (time(field()), time(wired(&WIRE)));
            // Two metres at a quarter of the speed take four times as long.
            let data = GameData::from_json(DATA).unwrap();
            let speed = data.unit(data.find_unit(kind).unwrap()).speed_per_tick;
            let lost = Fx::from_int((through - open) as i32);
            let expected = Fx::from_int(6) / speed;
            assert!(lost > expected * Fx::from_cm(70) && lost < expected * Fx::from_cm(150));
        }
    }

    #[test]
    fn whoever_has_a_short_way_round_takes_it_and_others_go_through() {
        for (x, goes_through) in [(7_700, false), (6_000, true)] {
            let mut w = wired(&WIRE);
            let unit = spawn(&mut w, 0, "squad", [x, 8_500]);
            go(&mut w, 0, unit, [x, 3_000], false);
            let mut caught = 0;
            for _ in 0..800 {
                w.step();
                caught += w.entities().iter().filter(|e| is_wire(&w, e.pos)).count();
                if w.unit_is_idle(unit) {
                    break;
                }
            }
            assert_eq!(caught > 0, goes_through, "from {x}: {caught}");
        }
    }

    /// How a crowd of beasts gets past wire across the whole field, on their way
    /// to people behind it: how many go through it, the longest that one of them
    /// makes no headway, and the ticks until all are there.
    fn rush(wires: &[[[i32; 2]; 2]]) -> (usize, u32, u32) {
        let mut terrain = Terrain::flat(128);
        wires.iter().for_each(|line| terrain.lay_wire(line));
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        let packs: Vec<_> = (0..8)
            .map(|k| spawn(&mut w, 1, "beasts", [3_600 + 800 * k, 2_000]))
            .collect();
        let action = Action::Move {
            units: packs,
            to_cm: [6_400, 9_000],
            queue: false,
            attack: true,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(1), &action));
        let mut caught = vec![false; w.entities().len()];
        let mut nearest = vec![(u32::MAX, 0); caught.len()];
        let mut longest = 0;
        for tick in 0..2_000 {
            w.step();
            let mut there = true;
            for (k, e) in w.entities().iter().enumerate() {
                caught[k] |= is_wire(&w, e.pos);
                if e.pos.z > Fx::from_int(70) {
                    continue;
                }
                there = false;
                // On the way to a gap it is the way there that counts.
                let unit = &w.units[usize::from(e.unit.0)];
                let grid = w.grid(unit);
                let route = unit.route.and_then(|key| w.flows.view(key));
                let left = route
                    .and_then(|r| r.time(grid.cell_at(e.pos)))
                    .unwrap_or(u32::MAX);
                let (best, since) = &mut nearest[k];
                if left < *best {
                    (*best, *since) = (left, tick);
                }
                longest = longest.max(tick - *since);
            }
            if there {
                return (caught.iter().filter(|c| **c).count(), longest, tick);
            }
        }
        panic!("some never get there");
    }

    #[test]
    fn a_gap_draws_all_beasts_and_nowhere_do_they_stand_still() {
        let open = rush(&[]);
        let closed = rush(&[[[-500, 6_000], [13_300, 6_000]]]);
        let gap = rush(&[
            [[-500, 6_000], [6_000, 6_000]],
            [[6_800, 6_000], [13_300, 6_000]],
        ]);
        // Ticks: not much longer than the way through takes one of them alone.
        assert!(closed.1 < 60 && gap.1 < 60, "{closed:?} {gap:?}");
        assert_eq!((open.0, closed.0), (0, 48));
        assert!(gap.0 < 10 && gap.2 < closed.2, "{closed:?} {gap:?}");
    }

    #[test]
    fn beasts_that_rest_in_front_of_wire_run_at_those_behind_it() {
        for apart in [1_000, 1_400, 1_800, 2_100] {
            let time = |mut w: World| {
                spawn(&mut w, 1, "beasts", [6_000, 5_800 - apart / 2]);
                let prey = spawn(&mut w, 0, "moles", [6_000, 5_800 + apart / 2]);
                let caught = |w: &World| w.units()[usize::from(prey.0)].members.is_empty();
                until(&mut w, 400, caught)
            };
            let (open, through) = (time(field()), time(wired(&WIRE)));
            assert!(through <= open + 60, "{apart}: {open}, {through} ticks");
        }
    }

    #[test]
    fn trucks_go_round_it_and_a_tank_flattens_it_without_losing_time() {
        let mut w = wired(&WIRE);
        let truck = spawn(&mut w, 0, "truck", [6_000, 7_500]);
        go(&mut w, 0, truck, [6_000, 4_500], false);
        until(&mut w, 2_000, |w| {
            assert!(!is_wire(w, w.entities()[0].pos));
            w.unit_is_idle(truck)
        });
        assert!(w.entities()[0].pos.z < Fx::from_int(47));

        let time = |w: &mut World| {
            let tank = spawn(w, 0, "tank", [5_000, 8_000]);
            go(w, 0, tank, [5_000, 3_000], false);
            finish(w, &[tank], 2_000)
        };
        let (open, over) = (time(&mut field()), time(&mut w));
        assert!(over <= open + 20, "{open} ticks without, {over} with it");
        let flat = |x: &usize| w.terrain().surface(*x, 60) == Surface::FlatWire;
        let flat = (40..80).filter(flat).count();
        assert!((3..=5).contains(&flat), "{flat}");
    }

    #[test]
    fn nobody_is_sent_into_wire_and_whoever_stops_there_leaves_it() {
        let mut w = wired(&WIRE);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_600]);
        go(&mut w, 0, squad, [6_000, 6_000], false);
        finish(&mut w, &[squad], 600);
        run(&mut w, 40);
        assert!(w.entities().iter().all(|e| !is_wire(&w, e.pos)));
        for (k, e) in w.entities.iter_mut().enumerate() {
            e.pos = Vec2::from_cm([5_850 + 100 * k as i32, 5_950]);
        }
        run(&mut w, 100);
        assert!(w.entities().iter().all(|e| !is_wire(&w, e.pos)));
    }

    #[test]
    fn it_neither_protects_nor_hides_anybody() {
        let mut w = wired(&WIRE);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_200]);
        w.step();
        let from = Vec2::from_cm([6_000, 3_000]);
        assert_eq!(w.protection_of_unit(squad, from), Some(0));
        w.raise_fog();
        let enemy = spawn(&mut w, 1, "squad", [6_000, 4_500]);
        w.step();
        assert!(w.sees_unit(PlayerId(0), enemy));
        let fired = |e: &Event| matches!(e, Event::Shot { hit: true, .. });
        until(&mut w, 200, |w| w.events().iter().any(fired));
    }

    #[test]
    fn it_has_a_limit_of_its_own() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        let left =
            |w: &World| LineKind::ALL.map(|kind| w.laid_left_m(PlayerId(0), kind, w.terrain()));
        assert_eq!(left(&w), [60, 40, 12]);
        assert!(lay_wire(
            &mut w,
            &[sappers],
            &[[5_000, 6_000], [8_000, 6_000]]
        ));
        assert_eq!(left(&w), [60, 10, 12]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        assert_eq!(left(&w), [40, 10, 12]);
        assert!(lay_wire(
            &mut w,
            &[sappers],
            &[[5_000, 5_000], [8_000, 5_000]]
        ));
        assert_eq!(w.trenches()[2].sections.len(), 10);
        assert!(!lay_wire(
            &mut w,
            &[sappers],
            &[[5_000, 4_000], [8_000, 4_000]]
        ));
    }

    #[test]
    fn a_battle_can_say_what_may_be_laid() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        assert!(LineKind::ALL.iter().all(|&kind| w.may_lay(kind)));
        w.restrict_laying(vec![LineKind::Wire]);
        assert!(!w.may_lay(LineKind::LowWall) && !lay(&mut w, 0, &[sappers], &LINE));
        assert!(lay_wire(&mut w, &[sappers], &WIRE));
        w.restrict_laying(Vec::new());
        assert!(!lay_wire(
            &mut w,
            &[sappers],
            &[[4_000, 7_000], [5_000, 7_000]]
        ));
    }

    #[test]
    fn wire_that_was_broken_unseen_still_counts() {
        let mut w = wired(&WIRE);
        w.note_laid(LineKind::Wire, &WIRE);
        w.trenches[0].owner = Some(PlayerId(0));
        let left = |w: &World| w.laid_left_m(PlayerId(0), LineKind::Wire, w.terrain());
        spawn(&mut w, 0, "sappers", [1_000, 12_500]);
        w.raise_fog();
        assert_eq!(left(&w), 0);
        let tank = spawn(&mut w, 1, "tank", [6_000, 5_000]);
        w.declare_truce();
        go(&mut w, 1, tank, [6_000, 7_000], false);
        run(&mut w, 150);
        assert!((55..65).any(|x| w.terrain().surface(x, 60) == Surface::FlatWire));
        assert_eq!(left(&w), 0);
        spawn(&mut w, 0, "squad", [6_000, 6_500]);
        run(&mut w, 40);
        assert!(left(&w) >= 3);
    }
}
