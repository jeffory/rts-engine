//! Units get better by fighting. Which kinds do, how long it takes and what they
//! get for it is data. See `Lessons`.

use super::{Entity, World};
use crate::command::UnitId;
use crate::experience::Lessons;
use crate::hash::Added;
use core::hash::{Hash, Hasher};

/// What a unit has learned. It belongs to the unit and not to its people, so it
/// stays when some of them die.
#[derive(Clone, Copy, Debug)]
pub(super) struct Experience {
    /// 0 for beginners, or else the number of the level in the data, from 1 on.
    level: u8,
    /// How often it hits, compared to beginners.
    hit_percent: i32,
    /// Ticks that it has been in fights, and the last one with a shot in it.
    fought: u32,
    last_shot: Option<u32>,
    /// The same as `fought`, but for everybody. It is only there to be measured.
    in_fights: u32,
    /// What it has added to that of its side, if that learns together.
    given: Added<u32>,
}

impl Default for Experience {
    fn default() -> Self {
        Experience {
            level: 0,
            hit_percent: 100,
            fought: 0,
            last_shot: None,
            in_fights: 0,
            given: Added(None),
        }
    }
}

impl Experience {
    fn catch_up(&mut self, lessons: &Lessons) {
        let reached = lessons.levels.iter().take_while(|l| l.after <= self.fought);
        self.level = reached.clone().count() as u8;
        self.hit_percent = reached.last().map_or(100, |l| l.hit_percent);
    }
}

/// Of beginners nothing is hashed. How long they have fought makes no difference
/// yet, and battles in which nobody gets any further stay as they were before
/// there was any of this.
impl Hash for Experience {
    fn hash<H: Hasher>(&self, state: &mut H) {
        if self.level > 0 {
            (self.level, self.hit_percent, self.fought, self.last_shot).hash(state);
        }
        if self.given.0.is_some() {
            (self.given, self.last_shot).hash(state);
        }
    }
}

impl World {
    /// Whoever has fired at somebody, or was fired at, is in a fight for a while.
    pub(super) fn learn(&mut self) {
        let lessons = self.data.lessons();
        let mut together = self.those_who_share();
        for unit in &mut self.units {
            let known = &mut unit.experience;
            let Some(last_shot) = known.last_shot else {
                continue;
            };
            let calm = self.tick - last_shot >= lessons.lull;
            if calm || unit.members.is_empty() {
                continue;
            }
            known.in_fights += 1;
            if let Some(share) = together.iter_mut().find(|s| s.player == unit.owner) {
                let given = known.given.0.get_or_insert(0);
                if *given < share.most {
                    *given += 1;
                    share.more += 1;
                }
            }
            if self.data.unit(unit.kind).learns.0 {
                known.fought += 1;
                known.catch_up(lessons);
            }
        }
        self.learn_together(&together);
    }

    pub(super) fn remember_shot(&mut self, unit: usize) {
        self.units[unit].experience.last_shot = Some(self.tick);
    }

    /// Lets a unit begin with what it has learned elsewhere.
    pub fn season(&mut self, unit: UnitId, ticks: u32) {
        let unit = &mut self.units[usize::from(unit.0)];
        if self.data.unit(unit.kind).learns.0 {
            unit.experience.fought = ticks;
            unit.experience.catch_up(self.data.lessons());
        }
    }

    /// After somebody new has joined a unit, who does not know anything yet. What
    /// it has learned is shared out over one more, so of a unit that was nearly
    /// wiped out hardly anything is left.
    pub(super) fn share_lessons(&mut self, unit: usize) {
        let people = self.people(&self.units[unit]).len() as u32;
        let known = &mut self.units[unit].experience;
        known.fought = known.fought * people.saturating_sub(1) / people.max(1);
        known.catch_up(self.data.lessons());
    }

    /// For how many ticks a unit has been in fights, also if it does not learn.
    pub fn time_in_fights(&self, unit: UnitId) -> u32 {
        self.units[usize::from(unit.0)].experience.in_fights
    }

    /// 0 for beginners. The others are numbered from 1 on, as in the data. Units
    /// of a side that learns together have its level.
    pub fn level_of(&self, unit: UnitId) -> u8 {
        let unit = &self.units[usize::from(unit.0)];
        let shared = self.level_of_side(unit.owner);
        shared.map_or(unit.experience.level, |(level, _)| level)
    }

    /// How much of the way from its level to the next one is behind it, in percent.
    pub fn way_to_next(&self, unit: UnitId) -> u8 {
        if let Some((_, percent)) = self.level_of_side(self.units[usize::from(unit.0)].owner) {
            return percent;
        }
        let known = &self.units[usize::from(unit.0)].experience;
        let levels = &self.data.lessons().levels;
        let level = usize::from(known.level);
        let from = levels[..level].last().map_or(0, |l| l.after);
        levels.get(level).map_or(100, |next| {
            ((known.fought - from) * 100 / (next.after - from)) as u8
        })
    }

    /// How often someone hits, in percent of what is usual.
    pub(super) fn aim_of(&self, me: &Entity) -> i32 {
        let unit = &self.units[usize::from(me.unit.0)];
        unit.experience.hit_percent * self.aim_of_side(unit.owner) / 100
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::PlayerId;
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::hash::state_hash;
    use crate::testing::SHIPPED;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::vec::Vec;

    const LULL: u32 = 100;
    const FIRST: u32 = 100;
    const SECOND: u32 = 200;

    fn fought(w: &World, unit: UnitId) -> u32 {
        w.units()[usize::from(unit.0)].experience.fought
    }

    /// Nobody dies of anything any more.
    fn toughen(w: &mut World) {
        for e in &mut w.entities {
            e.health = 1_000_000;
        }
    }

    #[test]
    fn time_in_a_fight_makes_both_sides_better_and_waiting_does_not() {
        let mut w = school();
        let mine = spawn(&mut w, 0, "tank", [3_000, 3_000]);
        let theirs = spawn(&mut w, 1, "tank", [3_000, 6_000]);
        let away = spawn(&mut w, 0, "squad", [12_000, 12_000]);
        toughen(&mut w);
        run(&mut w, FIRST);
        assert_eq!((w.level_of(mine), w.level_of(theirs)), (0, 0), "too soon");
        run(&mut w, FIRST);
        assert_eq!((w.level_of(mine), w.level_of(theirs)), (1, 1));
        assert_eq!((fought(&w, away), w.level_of(away)), (0, 0));
    }

    #[test]
    fn a_fight_lasts_for_a_while_after_the_last_shot() {
        let mut w = school();
        let mortars = spawn(&mut w, 0, "mortars", [3_000, 3_000]);
        let theirs = spawn(&mut w, 1, "truck", [3_000, 9_000]);
        let shot = |w: &World| {
            let mut all = w.events().iter();
            all.any(|e| matches!(e, Event::Launch { .. }))
        };
        until(&mut w, 200, shot);
        assert_eq!(fought(&w, mortars), 1, "from the first shot on");
        w.kill(theirs);
        run(&mut w, LULL + 100);
        // The shell may still frighten somebody. Nobody is left there.
        assert_eq!(fought(&w, mortars), LULL);
    }

    #[test]
    fn whoever_is_only_shot_at_learns_too() {
        let mut w = school();
        spawn(&mut w, 1, "squad", [3_000, 3_000]);
        let truck = spawn(&mut w, 0, "truck", [3_000, 6_000]);
        run(&mut w, 60);
        assert!(fought(&w, truck) > 20, "{}", fought(&w, truck));
    }

    #[test]
    fn nobody_learns_from_firing_at_an_empty_place() {
        let mut w = school();
        let mortars = spawn(&mut w, 0, "mortars", [3_000, 3_000]);
        assert!(fire_at(&mut w, mortars, [3_000, 9_000], false));
        run(&mut w, 400);
        assert_eq!(fought(&w, mortars), 0);
        let there = spawn(&mut w, 1, "truck", [3_100, 9_000]);
        // They fire at the place, and not at whoever is there.
        w.lift_fog();
        run(&mut w, 200);
        assert!(fought(&w, mortars) > 0 && fought(&w, there) > 0);
    }

    #[test]
    fn a_kind_that_does_not_learn_stays_as_it_is() {
        let mut w = school();
        let beasts = spawn(&mut w, 1, "beasts", [3_000, 3_000]);
        let tank = spawn(&mut w, 0, "tank", [3_000, 4_000]);
        run(&mut w, 2 * SECOND);
        assert_eq!((fought(&w, beasts), w.level_of(beasts)), (0, 0));
        assert!(w.time_in_fights(beasts) > 0);
        assert!(w.level_of(tank) > 0);
    }

    #[test]
    fn each_level_takes_its_time_in_a_fight_that_never_stops() {
        let mut w = school();
        let mine = spawn(&mut w, 0, "assault_gun", [3_000, 3_000]);
        let theirs = spawn(&mut w, 1, "assault_gun", [3_000, 7_000]);
        toughen(&mut w);
        until(&mut w, 200, |w| fought(w, mine) > 0);
        for level in [0, 1] {
            run(&mut w, FIRST - 2);
            assert_eq!([mine, theirs].map(|unit| w.level_of(unit)), [level; 2]);
            assert_eq!(w.way_to_next(mine), 99);
            run(&mut w, 2);
        }
        run(&mut w, SECOND);
        assert_eq!([mine, theirs].map(|unit| w.level_of(unit)), [2; 2]);
        assert_eq!(w.way_to_next(mine), 100);
    }

    #[test]
    fn they_hit_more_often_with_each_level() {
        let mut w = school();
        let squad = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        let chance = |w: &World| {
            let me = &w.entities()[0];
            let weapon = w.weapon_of(me).unwrap();
            w.steady(me, weapon, false, 1_000)
        };
        assert_eq!(chance(&w), 1_000);
        w.season(squad, FIRST);
        assert_eq!((w.level_of(squad), chance(&w)), (1, 1_500));
        w.season(squad, 5 * SECOND);
        assert_eq!((w.level_of(squad), chance(&w)), (2, 2_000));
    }

    #[test]
    fn the_shells_of_the_better_ones_land_closer_to_the_place() {
        let mut w = school();
        let mortars = spawn(&mut w, 0, "mortars", [3_000, 3_000]);
        let at = Vec2::from_cm([3_000, 9_000]);
        let spread = |w: &World| {
            let firings = w.preview_fire(w.landscape(), PlayerId(0), &[mortars], at, false);
            firings[0].landing.spread
        };
        let usual = spread(&w);
        w.season(mortars, SECOND);
        assert!((spread(&w) * Fx::from_int(2) - usual).to_cm().abs() <= 1);

        // And that is where they really land.
        spawn(&mut w, 1, "truck", [3_000, 9_000]);
        toughen(&mut w);
        let most = (spread(&w) * Fx::from_int(3) / Fx::from_int(2)).to_cm();
        let mut landed = 0;
        for _ in 0..600 {
            w.step();
            for event in w.events() {
                if let Event::Launch { to, .. } = event {
                    landed += 1;
                    let off = (*to - at).length().to_cm();
                    assert!(off <= most, "{off} of {most}");
                }
            }
        }
        assert!(landed > 3, "{landed}");
    }

    #[test]
    fn it_belongs_to_the_unit_and_not_to_its_people() {
        let mut w = school();
        let squad = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        w.season(squad, FIRST);
        for e in &mut w.entities[..3] {
            e.health = 0;
        }
        w.bury_the_dead();
        assert_eq!((alive(&w, squad), w.level_of(squad)), (1, 1));
    }

    #[test]
    fn until_somebody_gets_better_a_battle_is_as_it_was() {
        let (mut before, mut now) = (field(), school());
        for w in [&mut before, &mut now] {
            let tank = spawn(w, 0, "tank", [3_000, 3_000]);
            let theirs = spawn(w, 1, "tank", [3_000, 7_000]);
            for unit in [tank, theirs] {
                w.entities[usize::from(unit.0)].health = 1_000_000;
            }
        }
        let better = |w: &World| w.level_of(UnitId(0)) + w.level_of(UnitId(1)) > 0;
        for _ in 0..4 * FIRST {
            before.step();
            now.step();
            if better(&now) {
                assert_ne!(state_hash(&now), state_hash(&before));
                return;
            }
            assert_eq!(state_hash(&now), state_hash(&before));
        }
        panic!("they never got any better");
    }

    #[test]
    fn in_the_game_all_that_can_be_ordered_learns_and_no_creature_does() {
        let data = GameData::from_json(SHIPPED).unwrap();
        for (_, kind) in data.selectable() {
            let moves = &data.classes()[usize::from(kind.movement)].name;
            let is_creature = moves == "scuttle" || kind.name == "flock";
            // Nor does anybody who never fights.
            let should = !is_creature && !kind.weapons.is_empty();
            assert_eq!(kind.learns.0, should, "{}", kind.name);
        }
        let levels = &data.lessons().levels;
        let told: Vec<_> = levels.iter().map(|l| (&*l.name, l.hit_percent)).collect();
        assert_eq!(told, [("Experienced", 120), ("Veteran", 140)]);
    }
}
