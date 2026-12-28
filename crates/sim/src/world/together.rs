//! A side whose units do not live for long can learn as a whole: whatever any of
//! them lives through makes all of them better, also those who come later. How
//! much it takes and what they get for it is data. See `Together`.

use super::World;
use crate::command::PlayerId;
use crate::experience::{Step, Together};
use alloc::vec::Vec;

/// What a side learns in one tick.
pub(super) struct Share {
    pub player: PlayerId,
    /// Ticks that one unit can add in its life.
    pub most: u32,
    pub more: u32,
}

impl World {
    pub(super) fn those_who_share(&self) -> Vec<Share> {
        let camps = self.skirmish().map_or(&[][..], |now| now.camps());
        let shares = camps.iter().filter_map(|camp| {
            let (lessons, _) = self.shared(camp.player)?;
            Some(Share {
                player: camp.player,
                most: lessons.most,
                more: 0,
            })
        });
        shares.collect()
    }

    pub(super) fn learn_together(&mut self, shares: &[Share]) {
        for share in shares {
            if let Some(learned) = self
                .camp_mut(share.player)
                .and_then(|c| c.learned.0.as_mut())
            {
                *learned = learned.saturating_add(share.more);
            }
        }
    }

    /// What a player's side learns, and for how long it has.
    fn shared(&self, player: PlayerId) -> Option<(&Together, u32)> {
        let learned = self.camp(player)?.learned.0?;
        Some((self.side_of(player)?.learns.0.as_ref()?, learned))
    }

    /// The level that a whole side has reached, from 0 on, and how much of the way
    /// to the next one is behind it, in percent. Nothing if it does not learn.
    pub fn level_of_side(&self, player: PlayerId) -> Option<(u8, u8)> {
        let (Together { levels, .. }, learned) = self.shared(player)?;
        let level = levels.partition_point(|l| l.after <= learned);
        let from = levels[..level].last().map_or(0, |l| l.after);
        let further = levels.get(level).map_or(100, |next| {
            (u64::from(learned - from) * 100 / u64::from(next.after - from)) as u8
        });
        Some((level as u8, further))
    }

    fn step_of(&self, player: PlayerId) -> Option<&Step> {
        let (Together { levels, .. }, learned) = self.shared(player)?;
        levels.iter().take_while(|l| l.after <= learned).last()
    }

    /// Whether a hit on one of a player's units does nothing.
    pub(super) fn shrugs_off(&mut self, player: PlayerId) -> bool {
        let percent = self
            .step_of(player)
            .map_or(0, |step| step.shrugs_off_percent);
        percent > 0 && self.rng.below(100) < percent
    }

    /// How often they hit, compared to others who know as much.
    pub(super) fn aim_of_side(&self, player: PlayerId) -> i32 {
        self.step_of(player).map_or(100, |step| step.hit_percent)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::UnitId;
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::testing::SHIPPED;
    use crate::testing::battle::*;
    use crate::testing::matches::{ME, THEM, data_with, scenario, seconds, unit, wise};
    use alloc::vec;

    fn wise_match() -> World {
        let data = GameData::from_json(&wise()).unwrap();
        scenario().build(&data, 1).unwrap()
    }

    fn learned(w: &World) -> u32 {
        w.camp(THEM).unwrap().learned.0.unwrap()
    }

    /// Nobody of a unit dies of anything any more.
    fn toughen(w: &mut World, unit: UnitId) {
        let members = w.entities.iter_mut().filter(|e| e.unit == unit);
        members.for_each(|e| e.health = 1_000_000);
    }

    #[test]
    fn what_one_unit_lives_through_makes_all_of_its_side_better() {
        let mut w = wise_match();
        let home = unit(&w, THEM, "beasts");
        let squad = spawn(&mut w, 0, "squad", [3_000, 9_000]);
        for x in [2_400, 3_600] {
            let beasts = spawn(&mut w, 1, "beasts", [x, 9_600]);
            toughen(&mut w, beasts);
        }
        toughen(&mut w, squad);
        assert_eq!(w.level_of_side(THEM), Some((0, 0)));
        seconds(&mut w, 7);
        let (level, further) = w.level_of_side(THEM).unwrap();
        assert!(
            level == 0 && (60..100).contains(&further),
            "{level} {further}"
        );
        seconds(&mut w, 3);
        assert_eq!(w.level_of(home), 1, "it was not even there");
        let late = spawn(&mut w, 1, "beasts", [6_400, 3_000]);
        assert_eq!((w.level_of(late), w.level_of(squad)), (1, 0));
    }

    #[test]
    fn nothing_is_lost_when_they_die() {
        let mut w = wise_match();
        let squad = spawn(&mut w, 0, "squad", [3_000, 9_000]);
        let beasts = spawn(&mut w, 1, "beasts", [3_000, 9_600]);
        toughen(&mut w, squad);
        toughen(&mut w, beasts);
        seconds(&mut w, 5);
        let before = learned(&w);
        assert!(before > 0);
        w.kill(beasts);
        seconds(&mut w, 10);
        assert_eq!(learned(&w), before);
    }

    #[test]
    fn one_fight_that_never_ends_does_not_teach_everything() {
        let mut w = wise_match();
        let squad = spawn(&mut w, 0, "squad", [3_000, 9_000]);
        let beasts = spawn(&mut w, 1, "beasts", [3_000, 9_600]);
        toughen(&mut w, squad);
        toughen(&mut w, beasts);
        seconds(&mut w, 40);
        assert_eq!(learned(&w), 200, "ten seconds, and no more");
    }

    #[test]
    fn some_hits_do_nothing_to_those_who_have_learned() {
        let hits = |fought: Option<u16>| {
            let mut start = scenario();
            start.skirmish.as_mut().unwrap().sides[1].fought_s = fought;
            let data = GameData::from_json(&wise()).unwrap();
            let mut w = start.build(&data, 1).unwrap();
            let squad = spawn(&mut w, 0, "squad", [3_000, 9_000]);
            let mother = spawn(&mut w, 1, "mother", [3_000, 6_500]);
            toughen(&mut w, squad);
            toughen(&mut w, mother);
            let level = w.level_of(mother);
            seconds(&mut w, 60);
            let them = w.entities.iter().find(|e| e.unit == mother).unwrap();
            let shooter = w.entities.iter().find(|e| e.unit == squad).unwrap();
            let one = w.weapon_of(shooter).unwrap().damage;
            let harm = 1_000_000 - them.health;
            assert_eq!(harm % one, 0, "whatever does something does all of it");
            (level, harm / one)
        };
        let (beginner, all) = hits(None);
        let (tough, half) = hits(Some(15));
        let (tougher, fifth) = hits(Some(30));
        assert_eq!((beginner, tough, tougher), (0, 1, 2));
        assert!(all > 100, "{all}");
        assert!((40..60).contains(&(half * 100 / all)), "{half} of {all}");
        assert!((12..28).contains(&(fifth * 100 / all)), "{fifth} of {all}");
    }

    #[test]
    fn only_a_side_that_learns_together_has_a_level() {
        let w = wise_match();
        assert_eq!(w.level_of_side(ME), None);
        let old = GameData::from_json(&data_with("")).unwrap();
        let w = scenario().build(&old, 1).unwrap();
        assert_eq!(w.level_of_side(THEM), None);
    }

    /// Two matches that differ only in what has been learned are not the same.
    #[test]
    fn what_a_side_has_learned_is_part_of_the_state() {
        let hash = |fought| {
            let mut start = scenario();
            start.skirmish.as_mut().unwrap().sides[1].fought_s = fought;
            let data = GameData::from_json(&wise()).unwrap();
            state_hash(&start.build(&data, 1).unwrap())
        };
        assert_eq!(hash(None), hash(Some(0)));
        assert_ne!(hash(None), hash(Some(1)));
    }

    #[test]
    fn the_levels_of_a_side_have_to_make_sense() {
        for (right, wrong, why) in [
            (r#""after_s": 30"#, r#""after_s": 15"#, "longer"),
            (
                r#""shrugs_off_percent": 50"#,
                r#""shrugs_off_percent": 95"#,
                "Tough:",
            ),
            (r#""hit_percent": 140"#, r#""hit_percent": 40"#, "Tougher:"),
            (r#""most_s": 10"#, r#""most_s": 0"#, "most_s"),
        ] {
            assert!(wise().contains(right));
            let error = GameData::from_json(&wise().replace(right, wrong));
            let error = error.map(|_| ()).unwrap_err();
            assert!(error.contains("pack") && error.contains(why), "{error}");
        }
    }

    #[test]
    fn in_the_game_the_swarm_learns_together_and_nobody_else() {
        let data = GameData::from_json(SHIPPED).unwrap();
        let all = data.sides().all.iter();
        let learn: Vec<_> = all.filter(|side| side.learns.0.is_some()).collect();
        assert_eq!(
            learn.iter().map(|s| &*s.name).collect::<Vec<_>>(),
            vec!["swarm"]
        );
        // Whoever learns together does not learn alone as well.
        let trained = learn[0].trains().iter().flat_map(|(_, all)| all);
        assert!(
            trained
                .map(|c| data.unit(c.unit))
                .all(|kind| !kind.learns.0)
        );
    }
}
