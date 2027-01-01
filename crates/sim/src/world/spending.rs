//! Those who are their own weapon: they run up to somebody and blow up.

use super::combat::{Burst, Harm};
use super::{Entity, World};
use crate::weapon::Weapon;

impl World {
    /// Someone goes off where they are, and is dead then. That is nobody's merit.
    pub(super) fn spend(&mut self, i: usize, weapon: &Weapon, harm: &mut Harm) {
        let me = &self.entities[i];
        let (at, unit) = (me.pos, usize::from(me.unit.0));
        let (Some(id), Some(blast)) = (me.weapon, weapon.blast) else {
            return;
        };
        let burst = Burst {
            weapon: id,
            blast,
            from: at,
            at,
            high: false,
        };
        self.go_off(burst, Some(unit), harm);
        self.entities[i].health = 0;
    }

    /// Whether somebody is behind walls that such a blast does not get through. Nobody
    /// dies for that.
    pub(super) fn is_out_of_its_reach(weapon: &Weapon, them: &Entity) -> bool {
        weapon.spends_itself.0 && them.berth.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use crate::structure::Site;
    use crate::testing::battle::*;
    use crate::testing::matches;

    const ME: u8 = 0;
    const THEM: u8 = 1;

    fn ground(ground: Terrain) -> World {
        World::new(GameData::from_json(&with_bursters()).unwrap(), ground, 1)
    }

    /// How many of them went off in this tick.
    fn blasts(w: &World) -> usize {
        let is_one = |id| w.data.weapon(id).spends_itself.0;
        let events = w.events().iter();
        events
            .filter(|e| matches!(e, Event::Blast { weapon, .. } if is_one(*weapon)))
            .count()
    }

    #[test]
    fn each_goes_off_once_and_is_dead_then() {
        let mut w = ground(Terrain::flat(128));
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 5_000]);
        for x in [5_000, 6_000, 7_000, 8_000] {
            spawn(&mut w, THEM, "truck", [x, 6_200]);
        }
        let mut seen = 0;
        for _ in 0..200 {
            let before = alive(&w, bursters);
            w.step();
            assert_eq!(before - alive(&w, bursters), blasts(&w));
            seen += blasts(&w);
        }
        assert_eq!(seen, 4);
    }

    #[test]
    fn one_takes_several_of_a_squad_with_it_and_none_of_its_own_side() {
        let mut w = ground(Terrain::flat(128));
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 5_000]);
        // Close behind them, and right beside where they go off.
        let own = spawn(&mut w, ME, "moles", [6_000, 6_250]);
        let squad = spawn(&mut w, THEM, "moles", [6_000, 6_100]);
        let whole: i32 = w
            .entities
            .iter()
            .filter(|e| e.unit == own)
            .map(|e| e.health)
            .sum();
        until(&mut w, 200, |w| blasts(w) > 0);
        assert_eq!(alive(&w, squad), 0);
        assert!(alive(&w, bursters) > 0, "not all of them were needed");
        let left: i32 = w
            .entities
            .iter()
            .filter(|e| e.unit == own)
            .map(|e| e.health)
            .sum();
        assert_eq!(left, whole);
    }

    #[test]
    fn one_that_is_shot_on_the_way_does_nothing() {
        let mut w = ground(Terrain::flat(128));
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 3_000]);
        spawn(&mut w, THEM, "squad", [6_000, 6_000]);
        run(&mut w, 1);
        for e in &mut w.entities {
            if e.unit == bursters {
                e.health = 0;
            }
        }
        for _ in 0..60 {
            w.step();
            assert_eq!(blasts(&w), 0);
        }
        assert_eq!(alive(&w, bursters), 0);
    }

    #[test]
    fn nobody_gets_the_credit_for_one_that_went_off() {
        let mut w = ground(Terrain::flat(128));
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 5_600]);
        let squad = spawn(&mut w, THEM, "squad", [6_000, 6_000]);
        until(&mut w, 200, |w| alive(w, squad) == 0);
        let killed = |unit: UnitId| w.units[usize::from(unit.0)].killed.0;
        assert!(killed(bursters) > 0);
        assert_eq!(killed(squad), 0);
    }

    #[test]
    fn a_trench_is_no_help_against_them_and_sandbags_are_gone() {
        let mut ditch = Terrain::flat(128);
        ditch.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        let mut w = ground(ditch);
        let squad = spawn(&mut w, THEM, "squad", [6_000, 6_000]);
        run(&mut w, 60);
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 5_000]);
        go(&mut w, ME, bursters, [6_000, 7_000], true);
        until(&mut w, 300, |w| blasts(w) > 0);
        until(&mut w, 300, |w| {
            alive(w, squad) == 0 || alive(w, bursters) == 0
        });
        assert!(alive(&w, squad) <= 1, "{}", alive(&w, squad));
        // Bags are torn up where somebody goes off beside them.
        let mut w = ground(Terrain::flat(128));
        w.terrain.lay_wall(&[[5_000, 6_100], [7_000, 6_100]]);
        let bags = |w: &World| {
            let high = |x| w.terrain.height_cm(x, 61) - w.terrain.bare_cm(x, 61);
            (50..70).map(high).sum::<i32>()
        };
        let before = bags(&w);
        spawn(&mut w, THEM, "squad", [6_000, 6_250]);
        spawn(&mut w, ME, "bursters", [6_000, 5_000]);
        until(&mut w, 300, |w| blasts(w) > 0);
        assert!(bags(&w) < before, "{before}");
    }

    #[test]
    fn nobody_goes_off_for_a_tank() {
        let mut w = ground(Terrain::flat(128));
        spawn(&mut w, ME, "bursters", [6_000, 5_000]);
        spawn(&mut w, THEM, "tank", [6_000, 5_600]);
        for _ in 0..200 {
            w.step();
            assert_eq!(blasts(&w), 0);
        }
    }

    #[test]
    fn nobody_goes_off_for_those_behind_walls_and_all_go_for_those_in_front() {
        let mut w = ground(Terrain::flat(128));
        let hut = w.data().find_structure("hut").unwrap();
        let site = Site::new(Vec2::from_cm([6_000, 6_000]), Vec2::from_cm([6_000, 0]));
        let bunker = w.place_structure(PlayerId(THEM), hut, site).unwrap();
        let squad = spawn(&mut w, THEM, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, THEM, squad, bunker));
        until(&mut w, 400, |w| {
            w.garrisoned(usize::from(squad.0)).is_some()
        });
        for e in &mut w.entities {
            e.health = 100_000;
        }
        let bursters = spawn(&mut w, ME, "bursters", [6_000, 4_800]);
        for e in &mut w.entities {
            if e.unit == bursters {
                e.health = 100_000;
            }
        }
        go(&mut w, ME, bursters, [6_000, 7_500], true);
        for _ in 0..300 {
            w.step();
            assert_eq!(blasts(&w), 0);
        }
        assert_eq!(alive(&w, bursters), 4);
        // They went on past it, and somebody there is worth it.
        spawn(&mut w, THEM, "moles", [6_000, 8_500]);
        until(&mut w, 200, |w| blasts(w) > 0);
    }

    /// A match with nobody but some of them, right beside a burrow of the enemy's.
    fn beside_a_burrow() -> (World, UnitId, crate::structure::StructureId) {
        let data = GameData::from_json(&bursting(&matches::data_with(""))).unwrap();
        let mut w = matches::scenario().build(&data, 1).unwrap();
        let first: Vec<UnitId> = w.units().iter().map(|u| u.id).collect();
        for unit in first {
            w.kill(unit);
        }
        let burrow = matches::place(&mut w, matches::THEM, "burrow", [6_400, 5_000]);
        let bursters = spawn(&mut w, ME, "bursters", [6_400, 5_700]);
        (w, bursters, burrow)
    }

    #[test]
    fn they_go_off_at_a_wall_only_if_they_are_sent_there() {
        let (mut w, bursters, burrow) = beside_a_burrow();
        go(&mut w, ME, bursters, [6_400, 5_450], true);
        for _ in 0..200 {
            w.step();
            assert_eq!(blasts(&w), 0);
        }
        assert_eq!(alive(&w, bursters), 4);
        assert!(matches::raze(&mut w, bursters, burrow));
        until(&mut w, 200, |w| w.structure(burrow).is_none());
        run(&mut w, 100);
        let left = alive(&w, bursters);
        assert!(left > 0 && left < 4, "{left} are left once it has fallen");
    }
}
