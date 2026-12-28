//! Builders that turn into what they build, and structures that then grow by
//! themselves. Each works without the other.

use super::{Order, World};
use crate::command::PlayerId;
use crate::fx::Fx;
use crate::structure::{Structure, StructureId};
use alloc::vec::Vec;

impl World {
    /// Which of these builders go to work on a structure. Of those who are used up
    /// one is enough, and only if nobody has begun it. The nearest one goes that
    /// has not been told to build something else.
    pub(super) fn who_builds(
        &self,
        builders: Vec<usize>,
        id: StructureId,
        queue: bool,
    ) -> Vec<usize> {
        let (used_up, mut crew): (Vec<usize>, Vec<usize>) =
            builders.into_iter().partition(|&i| self.is_used_up(i));
        let plan = self.structure(id).filter(|s| s.health == Fx::ZERO);
        if let Some(plan) = plan.filter(|_| crew.is_empty()) {
            let away = |i: usize| (self.position(i, queue) - plan.site.at).length();
            let rank = |&i: &usize| (self.is_spoken_for(i), away(i), i);
            crew.extend(used_up.into_iter().min_by_key(rank));
        }
        crew
    }

    pub(super) fn is_used_up(&self, unit: usize) -> bool {
        self.data.unit(self.units[unit].kind).is_used_up()
    }

    /// Whether a unit is used up by what it has been told to do.
    pub(super) fn is_spoken_for(&self, unit: usize) -> bool {
        let mut orders = self.units[unit].orders.iter();
        self.is_used_up(unit) && orders.any(|order| matches!(order, Order::Build { .. }))
    }

    /// The plans that somebody was to turn into. Call it before another order.
    pub(super) fn plans_of(&self, unit: usize) -> Vec<StructureId> {
        let orders = self.units[unit].orders.iter();
        let plans = orders.filter_map(|order| match order {
            Order::Build { structure, .. } if self.is_used_up(unit) => Some(*structure),
            _ => None,
        });
        plans.collect()
    }

    /// Gives up what nobody goes to any more, if it has not been begun.
    pub(super) fn drop_plans(&mut self, player: PlayerId, plans: &[StructureId]) {
        for &id in plans {
            let begun = self.structure(id).is_none_or(|s| s.health > Fx::ZERO);
            let mut orders = self.units.iter().flat_map(|unit| &unit.orders);
            let goes = |o: &Order| matches!(o, Order::Build { structure, .. } if *structure == id);
            if !begun && !orders.any(goes) {
                self.abandon_structure(player, id);
            }
        }
    }

    /// Takes a unit off the map that has become a part of something else.
    pub(super) fn use_up(&mut self, unit: usize) {
        let (gone, owner) = (self.units[unit].id, self.units[unit].owner);
        let heads = self.units[unit].members.len() as u32;
        if let Some(camp) = self.camp_mut(owner) {
            camp.used_up += heads;
        }
        self.entities.retain(|e| e.unit != gone);
        let members = core::mem::take(&mut self.units[unit].members);
        for e in &mut self.entities {
            e.target = e.target.filter(|target| !members.contains(target));
        }
        let unit = &mut self.units[unit];
        unit.orders.clear();
        (unit.route, unit.halted) = (None, false);
    }

    /// Whether a structure is being finished without anybody.
    pub(super) fn is_growing(&self, s: &Structure) -> bool {
        !s.finished && s.health > Fx::ZERO && self.data.structure(s.kind).grows()
    }

    /// One tick for all that grow. Nothing gets bigger where somebody stands.
    pub(super) fn grow(&mut self) {
        for at in 0..self.structures.len() {
            let s = &self.structures[at];
            if !self.is_growing(s) || self.obstacle_at(s).is_some() {
                continue;
            }
            let more = self.data.structure(s.kind).built_per_tick;
            self.add_work(at, more);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::battle::*;
    use crate::testing::matches::{
        THEM, begun, build_at, count, data_with, scenario, seconds, structure, supplies, train,
        unit,
    };
    use crate::world::Event;
    use alloc::{format, vec};

    const PLACE: [i32; 2] = [9_800, 2_800];

    fn calm() -> World {
        let mut w = begun();
        w.declare_truce();
        w
    }

    /// The pack's mother has begun a burrow.
    fn settled() -> World {
        let mut w = calm();
        let mother = unit(&w, THEM, "mother");
        assert!(build_at(&mut w, THEM, mother, "burrow", PLACE));
        until(&mut w, 600, |w| alive(w, mother) == 0);
        w
    }

    #[test]
    fn whoever_is_used_up_turns_into_what_it_builds() {
        let mut w = calm();
        let mother = unit(&w, THEM, "mother");
        assert!(build_at(&mut w, THEM, mother, "burrow", PLACE));
        assert_eq!(supplies(&w, THEM), 30);
        let beasts = unit(&w, THEM, "beasts");
        w.entities.iter_mut().for_each(|e| {
            // Whoever looks at it forgets it.
            if e.unit == beasts {
                e.target = Some(w.units[usize::from(mother.0)].members[0]);
            }
        });
        let mut deaths = 0;
        for _ in 0..600 {
            w.step();
            let died = |e: &&Event| matches!(e, Event::Death { .. });
            deaths += w.events().iter().filter(died).count();
            if alive(&w, mother) == 0 {
                break;
            }
        }
        assert_eq!(
            (alive(&w, mother), deaths),
            (0, 0),
            "it is gone, but not dead"
        );
        assert!(w.entities().iter().all(|e| e.target.is_none()));
        let burrow = structure(&w, THEM, "burrow").unwrap();
        assert!(burrow.health > Fx::ZERO && !burrow.finished);
        // One builder would need 20 seconds.
        seconds(&mut w, 18);
        assert!(!structure(&w, THEM, "burrow").unwrap().finished);
        seconds(&mut w, 4);
        let burrow = structure(&w, THEM, "burrow").unwrap();
        assert!(burrow.finished);
        let burrow = burrow.id;
        assert!(train(&mut w, THEM, burrow, "beasts"));
        seconds(&mut w, 7);
        assert_eq!(count(&w, THEM, "beasts"), 3);
    }

    #[test]
    fn nobody_is_in_the_way_of_what_they_build_however_wide_they_are() {
        for radius_cm in [60, 110, 180, 250] {
            let wide = format!(r#""radius_cm": {radius_cm}, "spacing_cm": 700, "health": 300"#);
            let data = data_with("");
            let narrow = r#""radius_cm": 60, "spacing_cm": 200, "health": 300"#;
            assert!(data.contains(narrow));
            let data = GameData::from_json(&data.replace(narrow, &wide)).unwrap();
            let mut w = scenario().build(&data, 1).unwrap();
            w.declare_truce();
            let mother = unit(&w, THEM, "mother");
            assert!(build_at(&mut w, THEM, mother, "burrow", PLACE));
            until(&mut w, 900, |w| alive(w, mother) == 0);
            assert!(structure(&w, THEM, "burrow").unwrap().health > Fx::ZERO);
        }
    }

    #[test]
    fn only_one_of_them_does_it() {
        let mut w = calm();
        let near = spawn(&mut w, 1, "mother", [9_000, 2_000]);
        let far = unit(&w, THEM, "mother");
        let action = Action::Build {
            units: vec![far, near],
            kind: "burrow".into(),
            at_cm: PLACE,
            towards_cm: [6_400, 6_400],
            queue: false,
        };
        assert!(w.apply(THEM, &action));
        assert!(w.unit_is_idle(far) && !w.unit_is_idle(near));
        until(&mut w, 600, |w| alive(w, near) == 0);
        // Nor can another one help, or be used up for nothing.
        let structure = structure(&w, THEM, "burrow").unwrap().id;
        let help = Action::ResumeBuilding {
            units: vec![far],
            structure,
            queue: false,
        };
        assert!(!w.apply(THEM, &help));
        seconds(&mut w, 30);
        assert_eq!(alive(&w, far), 1);
    }

    fn burrow(w: &mut World, units: &[UnitId], at_cm: [i32; 2], queue: bool) -> bool {
        let action = Action::Build {
            units: units.to_vec(),
            kind: "burrow".into(),
            at_cm,
            towards_cm: [6_400, 6_400],
            queue,
        };
        w.apply(THEM, &action)
    }

    #[test]
    fn whoever_is_not_on_the_way_to_a_site_yet_goes_to_the_next_one() {
        const NEXT: [i32; 2] = [9_800, 4_200];
        for queue in [false, true] {
            let mut w = calm();
            w.pay_back(THEM, 100);
            // Nearer to both places than the other one.
            let near = spawn(&mut w, 1, "mother", [9_000, 3_500]);
            let far = unit(&w, THEM, "mother");
            assert!(burrow(&mut w, &[near, far], PLACE, queue));
            assert!(!w.unit_is_idle(near) && w.unit_is_idle(far));
            assert!(burrow(&mut w, &[near, far], NEXT, queue));
            assert!(!w.unit_is_idle(far), "queue: {queue}");
            seconds(&mut w, 60);
            let burrow = w.data().find_structure("burrow").unwrap();
            let done = w.structures().iter().filter(|s| s.kind == burrow);
            assert_eq!(done.filter(|s| s.finished).count(), 2);
        }
    }

    #[test]
    fn nobody_is_to_turn_into_two_things_one_after_the_other() {
        const NEXT: [i32; 2] = [9_800, 4_200];
        let mut w = calm();
        w.pay_back(THEM, 100);
        let mother = unit(&w, THEM, "mother");
        assert!(burrow(&mut w, &[mother], PLACE, false));
        let left = supplies(&w, THEM);
        assert!(!burrow(&mut w, &[mother], NEXT, true));
        assert_eq!(supplies(&w, THEM), left, "it costs nothing then");
        assert!(
            burrow(&mut w, &[mother], NEXT, false),
            "but it can go there"
        );
        let kind = w.data().find_structure("burrow").unwrap();
        let plans = w.structures().iter().filter(|s| s.kind == kind);
        assert_eq!(plans.count(), 1, "instead of the other place");
        assert_eq!(supplies(&w, THEM), left, "for the same price");
    }

    #[test]
    fn a_plan_that_somebody_else_still_goes_to_is_not_given_up() {
        const NEXT: [i32; 2] = [9_800, 4_200];
        let mut w = calm();
        w.pay_back(THEM, 100);
        let first = unit(&w, THEM, "mother");
        let second = spawn(&mut w, 1, "mother", [9_000, 2_000]);
        assert!(burrow(&mut w, &[first], PLACE, false));
        let plan = structure(&w, THEM, "burrow").unwrap().id;
        let join = Action::ResumeBuilding {
            units: vec![second],
            structure: plan,
            queue: false,
        };
        assert!(w.apply(THEM, &join));
        assert!(burrow(&mut w, &[first], NEXT, false));
        assert!(w.structures().iter().any(|s| s.id == plan));
    }

    #[test]
    fn another_one_can_take_over_a_plan_that_nobody_has_begun() {
        let mut w = calm();
        let first = unit(&w, THEM, "mother");
        assert!(build_at(&mut w, THEM, first, "burrow", PLACE));
        w.kill(first);
        let second = spawn(&mut w, 1, "mother", [9_000, 2_000]);
        let structure = structure(&w, THEM, "burrow").unwrap().id;
        let go_on = Action::ResumeBuilding {
            units: vec![second],
            structure,
            queue: false,
        };
        assert!(w.apply(THEM, &go_on));
        until(&mut w, 600, |w| alive(w, second) == 0);
        seconds(&mut w, 22);
        assert!(
            w.structures()
                .iter()
                .any(|s| s.id == structure && s.finished)
        );
    }

    #[test]
    fn those_who_are_in_the_way_leave_and_it_grows_on() {
        let mut w = settled();
        let beasts = unit(&w, THEM, "beasts");
        go(&mut w, 1, beasts, PLACE, false);
        seconds(&mut w, 40);
        assert!(structure(&w, THEM, "burrow").unwrap().finished);
        assert_eq!(alive(&w, beasts), 6);
    }

    #[test]
    fn if_it_is_beaten_down_before_it_is_finished_it_is_gone() {
        let mut w = settled();
        run(&mut w, 20);
        let burrow = structure(&w, THEM, "burrow").unwrap().id;
        let before = supplies(&w, THEM);
        w.strike_structures(&[(burrow, 1_000)]);
        assert!(structure(&w, THEM, "burrow").is_none());
        assert_eq!(supplies(&w, THEM), before, "and so is what it cost");
    }

    #[test]
    fn what_nobody_has_begun_does_not_grow() {
        let mut w = calm();
        let mother = unit(&w, THEM, "mother");
        assert!(build_at(&mut w, THEM, mother, "burrow", PLACE));
        w.kill(mother);
        seconds(&mut w, 10);
        assert_eq!(structure(&w, THEM, "burrow").unwrap().health, Fx::ZERO);
    }

    /// Data from before these existed hashes as it did.
    #[test]
    fn a_kind_without_this_is_the_same_as_before() {
        let world = |data: &str| {
            let data = GameData::from_json(data).unwrap();
            state_hash(&World::new(data, Terrain::flat(32), 1))
        };
        let plain = data_with("");
        let said = plain.replacen(
            r#""can_build": true,"#,
            r#""can_build": true, "used_up": false,"#,
            2,
        );
        assert_ne!(plain, said);
        // The mother already says that it is, so only the sappers can say it.
        let said = said.replace(r#""used_up": false, "used_up": true"#, r#""used_up": true"#);
        assert_eq!(world(&plain), world(&said));
        assert_ne!(
            world(&plain),
            world(&plain.replace(r#", "used_up": true"#, ""))
        );
        assert_ne!(
            world(&plain),
            world(&plain.replace(r#", "grows": true"#, ""))
        );
    }
}
