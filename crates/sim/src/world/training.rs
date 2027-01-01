//! Units that are trained in structures, during a match: the queue of each
//! structure, and where new units go.

use super::{MOST_ENTITIES, Unit, World};
use crate::command::PlayerId;
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::sides::{Course, Goal};
use crate::structure::{StructureId, StructureKindId};
use alloc::vec::Vec;

/// New units step out this far in front of the walls, and this far apart.
const BEFORE_CM: i32 = 400;
const APART_CM: i32 = 600;
/// If nobody can stand there, they come out no further away than this.
const BESIDE_M: i32 = 30;

/// A structure where units are trained, once anybody has asked for that.
#[derive(Clone, Hash, Debug)]
pub struct School {
    pub structure: StructureId,
    pub kind: StructureKindId,
    pub owner: PlayerId,
    /// Which units, in the order in which they come out. All are paid for.
    pub queue: Vec<UnitKindId>,
    /// How long the first of them has been trained.
    pub done: u32,
    /// Where new units go. Without it they stay in front of the structure.
    pub rally: Option<Vec2>,
}

impl World {
    pub fn school(&self, id: StructureId) -> Option<&School> {
        let mut schools = self.skirmish()?.schools.iter();
        schools.find(|school| school.structure == id)
    }

    /// The same for a finished structure of a player's, which becomes one.
    fn school_of(&mut self, player: PlayerId, id: StructureId) -> Option<&mut School> {
        let s = self.structure(id)?;
        let (owner, kind) = (s.owner, s.kind);
        let trains = !self.side_of(player)?.trained_in(kind).is_empty();
        if owner != player || !s.finished || !trains {
            return None;
        }
        let schools = &mut self.skirmish.0.as_mut()?.schools;
        let at = schools.binary_search_by_key(&id, |school| school.structure);
        let at = at.unwrap_or_else(|at| {
            let school = School {
                structure: id,
                kind,
                owner,
                queue: Vec::new(),
                done: 0,
                rally: None,
            };
            schools.insert(at, school);
            at
        });
        Some(&mut schools[at])
    }

    /// What it takes to train a unit in a kind of structure of this player's.
    fn course(&self, player: PlayerId, kind: StructureKindId, unit: UnitKindId) -> Option<Course> {
        let mut courses = self.side_of(player)?.trained_in(kind).iter();
        courses.find(|course| course.unit == unit).copied()
    }

    /// The same for the first in a queue.
    fn first_course(&self, school: &School) -> Option<Course> {
        self.course(school.owner, school.kind, *school.queue.first()?)
    }

    /// Whether everything stands that somebody needs, and they do not have as many as they
    /// can have at a time. Those who wait anywhere count as well.
    pub fn may_train(&self, player: PlayerId, course: &Course) -> bool {
        let fits = |most: u16| {
            let mine = |u: &&Unit| u.owner == player && u.kind == course.unit;
            let there = self.units.iter().filter(mine);
            let there = there.filter(|u| !u.members.is_empty()).count();
            let schools = self.skirmish().map_or(&[][..], |now| &now.schools).iter();
            let schools = schools.filter(|school| school.owner == player);
            let waiting = schools.flat_map(|school| &school.queue);
            let waiting = waiting.filter(|&&unit| unit == course.unit).count();
            let count = usize::from(course.count);
            there + (waiting + 1) * count <= usize::from(most)
        };
        self.is_open_to(player, Goal::Unit(course.unit)) && course.most.0.is_none_or(fits)
    }

    pub(super) fn order_training(&mut self, player: PlayerId, id: StructureId, kind: &str) -> bool {
        let most = self.data.sides().rules.most_queued;
        let there = self.structure(id).map(|s| s.kind);
        let course = there.zip(self.data.find_unit(kind));
        let course = course.and_then(|(there, unit)| self.course(player, there, unit));
        let course = course.filter(|c| self.may_train(player, c));
        let Some(Course { unit, supplies, .. }) = course else {
            return false;
        };
        let room = |school: &mut School| school.queue.len() < most;
        if !self.school_of(player, id).is_some_and(room) || !self.pay(player, supplies) {
            return false;
        }
        if let Some(school) = self.school_of(player, id) {
            school.queue.push(unit);
        }
        true
    }

    pub(super) fn cancel_training(
        &mut self,
        player: PlayerId,
        id: StructureId,
        place: usize,
    ) -> bool {
        let school = self.school_of(player, id);
        let Some(school) = school.filter(|school| place < school.queue.len()) else {
            return false;
        };
        let (kind, unit) = (school.kind, school.queue.remove(place));
        if place == 0 {
            school.done = 0;
        }
        self.pay_back_for(player, kind, unit);
        true
    }

    fn pay_back_for(&mut self, player: PlayerId, kind: StructureKindId, unit: UnitKindId) {
        let course = self.course(player, kind, unit);
        self.pay_back(player, course.map_or(0, |course| course.supplies));
    }

    pub(super) fn set_rally(
        &mut self,
        player: PlayerId,
        id: StructureId,
        at_cm: Option<[i32; 2]>,
    ) -> bool {
        let at = at_cm.map(|at| self.clamp_to_map(Vec2::from_cm(at)));
        let school = self.school_of(player, id);
        school.map(|school| school.rally = at).is_some()
    }

    /// How many more a player will have once everything is there that is being
    /// trained now.
    pub fn heads_in_training(&self, player: PlayerId) -> usize {
        let schools = self.skirmish().map_or(&[][..], |now| &now.schools).iter();
        let begun = schools.filter(|school| school.owner == player && school.done > 0);
        let courses = begun.filter_map(|school| self.first_course(school));
        courses.map(|course| self.heads_of(course)).sum()
    }

    fn heads_of(&self, course: Course) -> usize {
        self.data.unit(course.unit).heads() * usize::from(course.count)
    }

    /// One tick of training in all structures.
    pub(super) fn train_everyone(&mut self) {
        self.close_schools();
        for k in 0..self.skirmish().map_or(0, |now| now.schools.len()) {
            let Some(school) = self.skirmish().and_then(|now| now.schools.get(k)) else {
                continue;
            };
            let Some(course) = self.first_course(school) else {
                continue;
            };
            let (owner, id, rally) = (school.owner, school.structure, school.rally);
            if school.done == 0 && !self.has_room_for(owner, self.heads_of(course)) {
                continue;
            }
            let Some(now) = &mut self.skirmish.0 else {
                continue;
            };
            let school = &mut now.schools[k];
            school.done += 1;
            if school.done >= course.ticks {
                school.done = 0;
                school.queue.remove(0);
                self.send_out(owner, id, course, rally);
            }
        }
    }

    /// Those whose structure has fallen. What they had not begun is paid back.
    fn close_schools(&mut self) {
        let structures = &self.structures;
        let Some(now) = &mut self.skirmish.0 else {
            return;
        };
        let stands = |school: &School| structures.iter().any(|s| s.id == school.structure);
        let (open, closed): (_, Vec<_>) = core::mem::take(&mut now.schools)
            .into_iter()
            .partition(stands);
        now.schools = open;
        for school in closed {
            let begun = usize::from(school.done > 0);
            for &unit in school.queue.iter().skip(begun) {
                self.pay_back_for(school.owner, school.kind, unit);
            }
        }
    }

    pub(super) fn has_room_for(&self, player: PlayerId, heads: usize) -> bool {
        let most = self.side_of(player).map_or(0, |side| side.most_heads);
        self.heads(player) + self.heads_in_training(player) + heads <= most
            && self.entities.len() + heads <= MOST_ENTITIES
    }

    fn send_out(&mut self, player: PlayerId, id: StructureId, course: Course, rally: Option<Vec2>) {
        let mut new = Vec::new();
        for n in 0..i32::from(course.count) {
            let aside = (2 * n + 1 - i32::from(course.count)) * APART_CM / 2;
            new.extend(self.appear_before(player, id, course.unit, [aside, BEFORE_CM]));
        }
        if let Some(to) = rally {
            let mouth = self.mouth_at(player, to);
            if mouth.is_none_or(|mouth| !self.order_through(&new, mouth, false)) {
                self.order_move(&new, to, None, false, false, false);
            }
        }
    }

    /// Puts a new unit in front of a structure, where it looks the same way. The
    /// place is measured from the middle of the front, to the right and ahead.
    pub(super) fn appear_before(
        &mut self,
        owner: PlayerId,
        id: StructureId,
        kind: UnitKindId,
        [aside, ahead]: [i32; 2],
    ) -> Option<usize> {
        let (site, half) = self
            .structure(id)
            .map(|s| (s.site, self.data.structure(s.kind).half))?;
        let ahead = site.facing * (half.z + Fx::from_cm(ahead));
        let at = site.at + ahead + site.facing.right() * Fx::from_cm(aside);
        let at = self.clamp_to_map(at);
        // Another structure may stand right in front of this one.
        let grid = &self.grids[usize::from(self.grid_id(owner, kind))];
        let shut = !grid.fits(grid.cell_at(at));
        let open = |cell| !grid.trapped(cell);
        let beside = shut.then(|| grid.nearest(at, BESIDE_M, open)).flatten();
        let at = beside.map_or(at, |cell| grid.centre(cell));
        let unit = usize::from(self.spawn_unit(owner, kind, at).0);
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            self.entities[e].facing = site.facing;
            let turret = &mut self.entities[e].turret;
            *turret = turret.map(|_| site.facing);
        }
        Some(unit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
    use crate::data::GameData;
    use crate::testing::battle::*;
    use crate::testing::matches::{
        ME, THEM, begun, build_at, count, data_with, main_of, needy, place, scenario, seconds,
        structure, supplies, train, unit,
    };
    use alloc::format;

    fn cancel(w: &mut World, structure: StructureId, place: usize) -> bool {
        w.apply(ME, &Action::CancelTraining { structure, place })
    }

    fn rally(w: &mut World, structure: StructureId, at_cm: Option<[i32; 2]>) -> bool {
        w.apply(ME, &Action::Rally { structure, at_cm })
    }

    fn queue(w: &World, id: StructureId) -> usize {
        w.school(id).map_or(0, |school| school.queue.len())
    }

    /// A match in which nobody shoots, with a shed of mine.
    fn with_shed() -> (World, StructureId) {
        let mut w = begun();
        w.declare_truce();
        let shed = place(&mut w, ME, "shed", [9_000, 9_500]);
        (w, shed)
    }

    fn give(w: &mut World, supplies: i32) {
        w.pay_back(ME, supplies);
    }

    /// Where a unit is, in metres.
    fn at(w: &World, unit: UnitId) -> Vec2 {
        w.entities().iter().find(|e| e.unit == unit).unwrap().pos
    }

    #[test]
    fn a_unit_costs_supplies_and_time_and_comes_out_in_front() {
        let (mut w, shed) = with_shed();
        assert!(train(&mut w, ME, shed, "squad"));
        assert_eq!(supplies(&w, ME), 70);
        assert_eq!(count(&w, ME, "squad"), 1);
        run(&mut w, 98);
        assert_eq!(count(&w, ME, "squad"), 1);
        run(&mut w, 4);
        assert_eq!((count(&w, ME, "squad"), queue(&w, shed)), (2, 0));
        let new = w.units().last().unwrap().id;
        assert!(w.unit_is_idle(new));
        let away = at(&w, new) - Vec2::from_cm([9_000, 9_500]);
        assert!(
            away.z < Fx::from_int(-3) && away.length() < Fx::from_int(10),
            "{away:?}"
        );
        assert!(
            w.entities().last().unwrap().facing.z < Fx::ZERO,
            "the way it faces"
        );
    }

    #[test]
    fn new_units_go_to_the_rally_point() {
        let (mut w, shed) = with_shed();
        assert!(rally(&mut w, shed, Some([3_000, 8_000])));
        assert!(train(&mut w, ME, shed, "squad"));
        seconds(&mut w, 40);
        let new = w.units().last().unwrap().id;
        assert!((at(&w, new) - Vec2::from_cm([3_000, 8_000])).length() < Fx::from_int(5));
        assert!(rally(&mut w, shed, None));
        assert!(train(&mut w, ME, shed, "squad"));
        seconds(&mut w, 10);
        assert!(w.unit_is_idle(w.units().last().unwrap().id));
        let theirs = main_of(&w, THEM);
        assert!(!rally(&mut w, theirs, Some([3_000, 8_000])));
    }

    #[test]
    fn nobody_comes_out_inside_another_structure() {
        let (mut w, shed) = with_shed();
        place(&mut w, ME, "shed", [9_000, 8_880]);
        assert!(rally(&mut w, shed, Some([3_000, 8_000])));
        assert!(train(&mut w, ME, shed, "squad"));
        run(&mut w, 102);
        assert_eq!(count(&w, ME, "squad"), 2);
        let new = w.units().last().unwrap().id;
        seconds(&mut w, 40);
        let there = Vec2::from_cm([3_000, 8_000]);
        for e in w.entities().iter().filter(|e| e.unit == new) {
            assert!(
                (e.pos - there).length() < Fx::from_int(8),
                "{:?}",
                e.pos.to_cm()
            );
        }
    }

    #[test]
    fn what_cannot_be_trained_there_is_refused_and_costs_nothing() {
        let (mut w, shed) = with_shed();
        let (mine, theirs) = (main_of(&w, ME), main_of(&w, THEM));
        for (structure, kind) in [
            (shed, "sappers"),
            (shed, "dragon"),
            (mine, "squad"),
            (theirs, "beasts"),
            (StructureId(99), "squad"),
        ] {
            assert!(!train(&mut w, ME, structure, kind), "{structure:?} {kind}");
        }
        assert!(train(&mut w, ME, shed, "tank"));
        assert!(
            !train(&mut w, ME, shed, "squad"),
            "10 are left, and it costs 30"
        );
        assert_eq!(supplies(&w, ME), 10);
        let sappers = unit(&w, ME, "sappers");
        give(&mut w, 100);
        assert!(build_at(&mut w, ME, sappers, "shed", [3_000, 9_500]));
        let unfinished = structure(&w, ME, "shed").unwrap().id;
        assert!(!train(&mut w, ME, unfinished, "squad"));
    }

    /// The same with one shed, but a tank needs two.
    fn with_too_few() -> (World, StructureId) {
        let data = needy(r#"{ "tank": { "shed": 2 } }"#);
        let mut w = (scenario().build(&GameData::from_json(&data).unwrap(), 1)).unwrap();
        w.declare_truce();
        give(&mut w, 300);
        let shed = place(&mut w, ME, "shed", [9_000, 9_500]);
        (w, shed)
    }

    #[test]
    fn a_unit_can_need_several_structures_that_are_finished() {
        let (mut w, shed) = with_too_few();
        assert!(!train(&mut w, ME, shed, "tank"));
        assert_eq!(supplies(&w, ME), 400, "and nothing was paid for it");
        assert!(train(&mut w, ME, shed, "squad"), "that needs nothing");
        let sappers = unit(&w, ME, "sappers");
        assert!(build_at(&mut w, ME, sappers, "shed", [3_000, 9_500]));
        until(&mut w, 1_000, |w| {
            structure(w, ME, "shed").unwrap().health > Fx::ZERO
        });
        assert!(!train(&mut w, ME, shed, "tank"), "one is not finished");
        until(&mut w, 2_000, |w| {
            structure(w, ME, "shed").unwrap().finished
        });
        assert!(train(&mut w, ME, shed, "tank"));
    }

    #[test]
    fn whoever_waits_is_still_trained_when_too_few_are_left() {
        let (mut w, shed) = with_too_few();
        let other = place(&mut w, ME, "shed", [3_000, 9_500]);
        assert!(train(&mut w, ME, shed, "tank"));
        assert!(train(&mut w, ME, shed, "tank"));
        run(&mut w, 20);
        w.strike_structures(&[(other, 10_000)]);
        assert!(!train(&mut w, ME, shed, "tank"), "that would be a new one");
        assert_eq!(queue(&w, shed), 2);
        seconds(&mut w, 41);
        assert_eq!((count(&w, ME, "tank"), queue(&w, shed)), (2, 0));
    }

    #[test]
    fn five_can_wait_and_they_come_out_one_after_the_other() {
        let (mut w, shed) = with_shed();
        give(&mut w, 500);
        for _ in 0..5 {
            assert!(train(&mut w, ME, shed, "squad"));
        }
        assert!(!train(&mut w, ME, shed, "squad"));
        assert_eq!(supplies(&w, ME), 450);
        run(&mut w, 105);
        assert_eq!((count(&w, ME, "squad"), queue(&w, shed)), (2, 4));
        run(&mut w, 100);
        assert_eq!((count(&w, ME, "squad"), queue(&w, shed)), (3, 3));
    }

    #[test]
    fn whatever_is_taken_out_of_the_queue_is_paid_back() {
        let (mut w, shed) = with_shed();
        give(&mut w, 100);
        assert!(train(&mut w, ME, shed, "tank"));
        assert!(train(&mut w, ME, shed, "squad"));
        run(&mut w, 60);
        let before = supplies(&w, ME);
        assert!(cancel(&mut w, shed, 0));
        assert_eq!((supplies(&w, ME), queue(&w, shed)), (before + 90, 1));
        run(&mut w, 98);
        assert_eq!(count(&w, ME, "squad"), 1, "it began afresh");
        assert!(cancel(&mut w, shed, 0));
        assert!(!cancel(&mut w, shed, 0), "there is nothing left");
    }

    #[test]
    fn at_its_limit_a_side_waits_until_there_is_room() {
        let (mut w, shed) = with_shed();
        give(&mut w, 500);
        // The first ones are 8, and 30 are allowed.
        for x in [2_000, 3_000, 4_000, 5_000] {
            spawn(&mut w, 0, "squad", [x, 7_000]);
        }
        assert_eq!(w.heads(ME), 24);
        assert!(train(&mut w, ME, shed, "squad"));
        assert!(train(&mut w, ME, shed, "squad"));
        run(&mut w, 105);
        assert_eq!((w.heads(ME), queue(&w, shed)), (28, 1));
        run(&mut w, 200);
        assert_eq!((w.heads(ME), queue(&w, shed)), (28, 1));
        assert_eq!(w.school(shed).unwrap().done, 0);
        let lost = unit(&w, ME, "sappers");
        w.kill(lost);
        run(&mut w, 105);
        assert_eq!((w.heads(ME), queue(&w, shed)), (28, 0));
    }

    #[test]
    fn what_is_being_trained_takes_up_room_already() {
        let (mut w, shed) = with_shed();
        let other = place(&mut w, ME, "shed", [3_000, 9_500]);
        give(&mut w, 500);
        for x in [2_000, 3_000, 4_000, 5_000] {
            spawn(&mut w, 0, "squad", [x, 7_000]);
        }
        assert!(train(&mut w, ME, shed, "squad"));
        assert!(train(&mut w, ME, other, "squad"));
        run(&mut w, 300);
        assert_eq!(w.heads(ME), 28, "24 and 4, and not 4 more");
    }

    #[test]
    fn some_come_out_several_at_a_time() {
        let mut w = begun();
        w.declare_truce();
        let main = main_of(&w, THEM);
        assert!(train(&mut w, THEM, main, "beasts"));
        run(&mut w, 105);
        assert_eq!(count(&w, THEM, "beasts"), 3);
        let [one, two] = [2, 1].map(|n| w.units()[w.units().len() - n].id);
        assert!((at(&w, one) - at(&w, two)).length() > Fx::from_int(2));
    }

    /// The same match, but only one tank at a time, and two sheds that train it.
    fn with_one_tank() -> (World, [StructureId; 2]) {
        let tank = r#""unit": "tank", "supplies": 90,"#;
        let data = data_with("");
        assert!(data.contains(tank));
        let data = data.replacen(tank, &format!(r#"{tank} "most": 1,"#), 1);
        let data = GameData::from_json(&data).unwrap();
        let mut w = scenario().build(&data, 1).unwrap();
        w.declare_truce();
        give(&mut w, 1_000);
        let sheds = [3_000, 9_000].map(|x| place(&mut w, ME, "shed", [x, 9_500]));
        (w, sheds)
    }

    #[test]
    fn of_some_there_is_only_one_at_a_time() {
        let (mut w, [here, there]) = with_one_tank();
        assert!(train(&mut w, ME, here, "tank"));
        let left = supplies(&w, ME);
        // One that waits counts, also in another shed.
        assert!(!train(&mut w, ME, here, "tank") && !train(&mut w, ME, there, "tank"));
        assert_eq!(supplies(&w, ME), left);
        assert!(
            train(&mut w, ME, there, "squad"),
            "others are trained as ever"
        );
        // Whoever takes it back can ask for it elsewhere.
        assert!(cancel(&mut w, here, 0));
        assert!(train(&mut w, ME, there, "tank"));
        until(&mut w, 700, |w| count(w, ME, "tank") == 1);
        assert!(!train(&mut w, ME, here, "tank"));
        // And the next one can be had as soon as it is lost.
        let tank = unit(&w, ME, "tank");
        w.kill(tank);
        assert!(train(&mut w, ME, here, "tank"));
    }

    #[test]
    fn the_limit_of_one_side_is_not_that_of_the_other() {
        let (mut w, [here, _]) = with_one_tank();
        spawn(&mut w, THEM.0, "tank", [6_400, 3_000]);
        assert!(train(&mut w, ME, here, "tank"));
    }

    #[test]
    fn if_the_structure_falls_only_what_has_not_begun_is_paid_back() {
        let (mut w, shed) = with_shed();
        give(&mut w, 100);
        assert!(train(&mut w, ME, shed, "tank"));
        assert!(train(&mut w, ME, shed, "squad"));
        run(&mut w, 20);
        let before = supplies(&w, ME);
        w.strike_structures(&[(shed, 10_000)]);
        run(&mut w, 1);
        assert_eq!(supplies(&w, ME), before + 30);
        assert!(w.school(shed).is_none());
        run(&mut w, 600);
        assert_eq!(count(&w, ME, "tank"), 0);
    }
}
