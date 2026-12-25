//! Engineers at work: who digs where, and what comes next.

use super::{Order, Task, World};
use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::trench::{Section, TrenchId, TrenchPlan, lay_out};
use alloc::vec::Vec;

/// Close enough to a spot to dig there.
const REACH_CM: i32 = 250;
/// Sections further away than this need a new route.
const STRETCH_CM: i32 = 1_000;
/// Two can work on a section, side by side this far from its middle.
const ASIDE_CM: i32 = 55;
const MOST_PLANS_PER_PLAYER: usize = 64;

impl World {
    pub fn trenches(&self) -> &[TrenchPlan] {
        &self.trenches
    }

    /// Goes up whenever a plan is added, dropped or worked on.
    pub fn trench_changes(&self) -> u32 {
        self.trench_changes
    }

    /// Makes a plan, unless there is nothing to dig along the line.
    pub(super) fn plan_trench(
        &mut self,
        owner: PlayerId,
        line_cm: &[[i32; 2]],
    ) -> Option<TrenchId> {
        let sections = lay_out(&self.terrain, line_cm);
        let owned = self.trenches.iter().filter(|p| p.owner == owner).count();
        if owned >= MOST_PLANS_PER_PLAYER || !sections.iter().any(|s| s.is_open(&self.terrain)) {
            return None;
        }
        let id = TrenchId(self.next_trench);
        self.next_trench = self.next_trench.checked_add(1)?;
        self.trenches.push(TrenchPlan {
            id,
            owner,
            sections,
        });
        self.trench_changes += 1;
        Some(id)
    }

    /// Drops a plan. What has been dug stays as it is.
    pub(super) fn abandon_trench(&mut self, owner: PlayerId, id: TrenchId) -> bool {
        let before = self.trenches.len();
        self.trenches.retain(|p| p.id != id || p.owner != owner);
        let dropped = self.trenches.len() < before;
        self.trench_changes += u32::from(dropped);
        dropped
    }

    pub(super) fn plan(&self, id: TrenchId) -> Option<&TrenchPlan> {
        self.trenches.iter().find(|p| p.id == id)
    }

    /// Where a unit starts work: the nearest section that has room and can be
    /// reached.
    pub(super) fn next_stretch(
        &self,
        plan: &TrenchPlan,
        from: Vec2,
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Vec2> {
        let taken = self.taken(plan.id);
        let open = plan.sections.iter().enumerate().filter(|(k, s)| {
            s.is_open(&self.terrain) && sides(*k, &taken).next().is_some() && reachable(s.at)
        });
        open.min_by_key(|(k, s)| ((s.at - from).length(), *k))
            .map(|(_, s)| s.at)
    }

    /// Gives the members of a unit something to do around a point. Those left
    /// over stay where they are.
    pub(super) fn share_out_digging(&mut self, unit: usize, trench: TrenchId, around: Vec2) {
        let mut free: Vec<usize> = (0..self.units[unit].members.len())
            .map(|m| self.index_of(self.units[unit].members[m]))
            .collect();
        while !free.is_empty() {
            let Some((task, spot)) = self.find_spot(unit, trench, around) else {
                return;
            };
            let nearest = (0..free.len()).min_by_key(|&f| {
                let e = &self.entities[free[f]];
                ((e.pos - spot).length(), e.id)
            });
            let Some(nearest) = nearest else { return };
            self.entities[free.swap_remove(nearest)].start(task, spot);
        }
    }

    /// The best spot that can be walked to straight from a point: one where
    /// nobody digs yet, or else beside somebody.
    fn find_spot(&self, unit: usize, trench: TrenchId, near: Vec2) -> Option<(Task, Vec2)> {
        let grid = self.grid(self.units[unit].kind);
        let plan = self.plan(trench)?;
        let taken = self.taken(trench);
        let mut best: Option<((usize, Fx), Task, Vec2)> = None;
        for (k, section) in plan.sections.iter().enumerate() {
            let distance = (section.at - near).length();
            if distance > Fx::from_cm(STRETCH_CM) || !section.is_open(&self.terrain) {
                continue;
            }
            let others = 2 - sides(k, &taken).count();
            let Some(left) = sides(k, &taken).next() else {
                continue;
            };
            let better = best.is_none_or(|(rank, ..)| (others, distance) < rank);
            if better && grid.straight(near, spot(section, left), true) {
                let task = Task {
                    section: k as u16,
                    left,
                };
                best = Some(((others, distance), task, spot(section, left)));
            }
        }
        best.map(|(_, task, at)| (task, at))
    }

    /// The spots of one trench that somebody has or is on the way to.
    fn taken(&self, trench: TrenchId) -> Vec<Task> {
        let digging = |u: &&super::Unit| matches!(u.orders.front(), Some(&Order::Dig { trench: t }) if t == trench);
        let units = self.units.iter().filter(digging);
        let members = units.flat_map(|u| &u.members);
        members
            .filter_map(|&m| self.entities[self.index_of(m)].task)
            .collect()
    }

    /// One tick of work for everyone who has been told to dig.
    pub(super) fn dig_everyone(&mut self) {
        let mut done_here = Vec::new();
        for i in 0..self.units.len() {
            let Some(&Order::Dig { trench }) = self.units[i].orders.front() else {
                continue;
            };
            let Some(plan) = self.trenches.iter().position(|p| p.id == trench) else {
                done_here.push(i);
                continue;
            };
            let amount = self.data.unit(self.units[i].kind).digs_per_tick;
            let mut busy = false;
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                if let Some(task) = self.entities[e].task {
                    let section = &mut self.trenches[plan].sections[usize::from(task.section)];
                    let me = &mut self.entities[e];
                    if !section.is_open(&self.terrain) {
                        (me.task, me.goal) = (None, None);
                    } else if me.goal.is_none() && !self.units[i].pinned {
                        let spot = spot(section, task.left);
                        if (me.pos - spot).length() > Fx::from_cm(REACH_CM) {
                            me.start(task, spot);
                        } else if section.dig(&mut self.terrain, amount) {
                            self.trench_changes += 1;
                        }
                    }
                }
                if self.entities[e].task.is_none()
                    && let Some((task, spot)) = self.find_spot(i, trench, self.entities[e].pos)
                {
                    self.entities[e].start(task, spot);
                }
                busy |= self.entities[e].task.is_some();
            }
            if !busy {
                done_here.push(i);
            }
        }
        let terrain = &self.terrain;
        let before = self.trenches.len();
        self.trenches
            .retain(|p| p.sections.iter().any(|s| s.is_open(terrain)));
        self.trench_changes += (before - self.trenches.len()) as u32;
        // There may be more to do further along. If not, the order is over.
        if !done_here.is_empty() {
            self.begin_orders(&done_here);
        }
    }
}

/// The sides of a section where nobody is. True is the left one.
fn sides(section: usize, taken: &[Task]) -> impl Iterator<Item = bool> {
    [true, false].into_iter().filter(move |&left| {
        let same = |t: &Task| usize::from(t.section) == section && t.left == left;
        !taken.iter().any(same)
    })
}

fn spot(section: &Section, left: bool) -> Vec2 {
    let aside = section.along.right() * Fx::from_cm(ASIDE_CM);
    section.at + if left { -aside } else { aside }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::{Surface, TRENCH_DEPTH_CM, Terrain};
    use crate::testing::DATA;
    use crate::trench::TrenchId;
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn spawn(w: &mut World, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(0), kind, Vec2::from_cm(at))
    }

    fn dig(w: &mut World, units: &[UnitId], line_cm: &[[i32; 2]]) -> bool {
        let action = Action::Dig {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        w.apply(PlayerId(0), &action)
    }

    fn go(w: &mut World, unit: UnitId, to_cm: [i32; 2]) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue: false,
            attack: false,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    fn run(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            w.step();
        }
    }

    /// Ticks until these are idle.
    fn finish(w: &mut World, units: &[UnitId], limit: u32) -> u32 {
        for tick in 0..limit {
            w.step();
            if units.iter().all(|&u| w.unit_is_idle(u)) {
                return tick;
            }
        }
        let busy = w.entities().iter().filter(|e| units.contains(&e.unit));
        let busy: Vec<_> = busy
            .filter_map(|e| Some((e.id, e.pos.to_cm(), e.goal?.to_cm(), e.stalled)))
            .collect();
        panic!("still busy after {limit} ticks: {busy:?}");
    }

    fn dug_cells(w: &World) -> usize {
        let t = w.terrain();
        let cells = (0..t.size()).flat_map(|z| (0..t.size()).map(move |x| (x, z)));
        cells
            .filter(|&(x, z)| t.surface(x, z) == Surface::Trench)
            .count()
    }

    fn positions(w: &World, unit: UnitId) -> Vec<Vec2> {
        let members = w.entities().iter().filter(|e| e.unit == unit);
        members.map(|e| e.pos).collect()
    }

    const LINE: [[i32; 2]; 2] = [[3_000, 5_050], [5_000, 5_050]];

    #[test]
    fn sappers_walk_over_and_dig_the_whole_line() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [2_000, 2_000]);
        assert!(dig(&mut w, &[sappers], &LINE));
        assert_eq!(w.trenches()[0].sections.len(), 20);
        finish(&mut w, &[sappers], 2_000);
        let mut built = Terrain::flat(96);
        built.dig_trench(&LINE);
        for z in 45..56 {
            for x in 25..55 {
                assert_eq!(w.terrain().height_cm(x, z), built.height_cm(x, z));
            }
        }
        assert!(w.trenches().is_empty(), "a finished plan is dropped");
    }

    #[test]
    fn digging_goes_down_bit_by_bit_and_several_metres_at_a_time() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        let mut depths = Vec::new();
        for _ in 0..400 {
            w.step();
            let t = w.terrain();
            let deep: Vec<i32> = (30..50).map(|x| -t.height_cm(x, 50)).collect();
            let half = |&&d: &&i32| d > 0 && d < TRENCH_DEPTH_CM;
            depths.push(deep.iter().filter(half).count());
        }
        assert_eq!(depths.iter().max(), Some(&4), "one section each");
    }

    #[test]
    fn two_squads_are_much_faster_than_one() {
        let time = |squads: i32| {
            let mut w = world(Terrain::flat(96));
            let units: Vec<UnitId> = (0..squads)
                .map(|i| spawn(&mut w, "sappers", [3_000 + 800 * i, 4_000]))
                .collect();
            assert!(dig(&mut w, &units, &LINE));
            finish(&mut w, &units, 3_000)
        };
        let (one, two) = (time(1), time(2));
        assert!(two * 3 < one * 2, "{one} ticks alone, {two} together");
    }

    #[test]
    fn digging_can_be_broken_off_and_taken_up_again_by_someone_else() {
        let mut w = world(Terrain::flat(96));
        let first = spawn(&mut w, "sappers", [3_200, 4_800]);
        let second = spawn(&mut w, "sappers", [7_000, 7_000]);
        dig(&mut w, &[first], &LINE);
        run(&mut w, 200);
        go(&mut w, first, [2_000, 2_000]);
        run(&mut w, 5);
        let half = dug_cells(&w);
        run(&mut w, 200);
        assert_eq!(dug_cells(&w), half, "nobody digs");
        assert!(half > 0 && half < 40);

        let resume = Action::ResumeDigging {
            units: vec![second],
            trench: TrenchId(0),
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        finish(&mut w, &[second], 2_000);
        assert!(dug_cells(&w) >= 40);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn only_diggers_dig_and_only_where_there_is_earth() {
        let mut terrain = Terrain::flat(96);
        for x in 25..55 {
            for z in 60..64 {
                terrain.shape(x, z, 0, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let squad = spawn(&mut w, "squad", [2_000, 2_000]);
        let sappers = spawn(&mut w, "sappers", [3_000, 2_000]);
        assert!(!dig(&mut w, &[squad], &LINE));
        assert!(!dig(&mut w, &[sappers], &[[3_000, 6_200], [5_000, 6_200]]));
        assert!(!dig(&mut w, &[sappers], &[]));
        assert!(w.trenches().is_empty());
        assert!(dig(&mut w, &[squad, sappers], &LINE));
        run(&mut w, 1);
        assert!(w.unit_is_idle(squad));
    }

    #[test]
    fn a_line_across_rock_is_dug_on_both_sides_of_it() {
        let mut terrain = Terrain::flat(96);
        for x in 38..42 {
            for z in 0..70 {
                terrain.shape(x, z, 600, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let sappers = spawn(&mut w, "sappers", [3_200, 4_500]);
        dig(&mut w, &[sappers], &LINE);
        finish(&mut w, &[sappers], 4_000);
        let depth = |x| -w.terrain().height_cm(x, 50);
        assert_eq!((depth(35), depth(45)), (TRENCH_DEPTH_CM, TRENCH_DEPTH_CM));
        assert_eq!(depth(40), -600, "the rock is as it was");
    }

    #[test]
    fn a_part_that_cannot_be_reached_does_not_keep_sappers_busy_for_ever() {
        let mut terrain = Terrain::flat(96);
        for x in 38..42 {
            for z in 0..96 {
                terrain.shape(x, z, 600, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let sappers = spawn(&mut w, "sappers", [3_200, 4_500]);
        dig(&mut w, &[sappers], &LINE);
        finish(&mut w, &[sappers], 4_000);
        assert_eq!(w.trenches().len(), 1, "the plan stays for others");
        assert_eq!(w.terrain().height_cm(35, 50), -TRENCH_DEPTH_CM);
    }

    #[test]
    fn plans_belong_to_a_player_and_can_be_dropped() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        let drop = Action::AbandonTrench {
            trench: TrenchId(0),
        };
        assert!(!w.apply(PlayerId(1), &drop));
        run(&mut w, 100);
        assert!(w.apply(PlayerId(0), &drop));
        run(&mut w, 2);
        assert!(w.unit_is_idle(sappers) && w.trenches().is_empty());
    }

    #[test]
    fn a_shell_on_the_work_is_made_good() {
        let mut w = world(Terrain::flat(96));
        w.allow_sandbox();
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        run(&mut w, 250);
        let shell = Action::Explode {
            at_cm: [3_200, 5_050],
            radius_cm: 300,
            depth_cm: 100,
        };
        w.apply(PlayerId(0), &shell);
        finish(&mut w, &[sappers], 3_000);
        for x in 31..49 {
            assert_eq!(w.terrain().surface(x, 50), Surface::Trench, "at {x}");
        }
    }

    /// The gate of milestone 4.
    #[test]
    fn a_trench_across_its_route_turns_a_truck_aside_while_infantry_use_it() {
        // The trench runs from the west edge and leaves a way round in the east.
        let line = [[500, 6_050], [9_000, 6_050]];
        let mut w = world(Terrain::flat(128));
        let truck = spawn(&mut w, "truck", [4_000, 1_000]);
        let squad = spawn(&mut w, "squad", [3_000, 3_000]);
        let sappers: Vec<UnitId> = (0..6)
            .map(|i| spawn(&mut w, "sappers", [1_000 + 1_400 * i, 5_500]))
            .collect();

        // While there is no trench, the truck drives straight on.
        go(&mut w, truck, [4_000, 11_500]);
        let mut furthest = Fx::ZERO;
        while !w.unit_is_idle(truck) {
            w.step();
            furthest = furthest.max(positions(&w, truck)[0].x);
        }
        assert!(furthest < Fx::from_int(45));

        // On the way back the trench is dug in front of it.
        assert!(dig(&mut w, &sappers, &line));
        run(&mut w, 60);
        go(&mut w, truck, [4_000, 1_000]);
        run(&mut w, 20);
        go(&mut w, squad, [4_000, 6_050]);
        finish(&mut w, &sappers, 3_000);
        for x in 6..89 {
            assert_eq!(w.terrain().surface(x, 60), Surface::Trench, "at {x}");
        }
        assert!(w.unit_is_idle(truck) || positions(&w, truck)[0].z > Fx::from_int(63));

        go(&mut w, truck, [4_000, 11_500]);
        finish(&mut w, &[truck, squad], 3_000);
        go(&mut w, truck, [4_000, 1_000]);
        let mut furthest = Fx::ZERO;
        while !w.unit_is_idle(truck) {
            w.step();
            let at = positions(&w, truck)[0];
            furthest = furthest.max(at.x);
            let [x, z] = at.to_cm().map(|cm| (cm / 100) as usize);
            assert_ne!(w.terrain().surface(x, z), Surface::Trench);
        }
        assert!(furthest > Fx::from_int(90), "round the end of the trench");
        assert!(
            (positions(&w, truck)[0] - Vec2::from_cm([4_000, 1_000])).length() < Fx::from_int(3)
        );

        // The squad is down in the trench, and can move along it.
        go(&mut w, squad, [7_000, 6_050]);
        let mut below = 0;
        let ticks = finish(&mut w, &[squad], 1_000);
        for at in positions(&w, squad) {
            let [x, z] = at.to_cm().map(|cm| (cm / 100) as usize);
            below += i32::from(w.terrain().height_cm(x, z) < -100);
        }
        assert!(below >= 2, "{below} of 4 stand in the trench after {ticks}");
    }
}
