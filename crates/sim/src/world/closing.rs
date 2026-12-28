//! A squad that attacks does not stop as soon as the first of it can shoot. It
//! goes on until most of it can.

use super::{Entity, SUPPRESSED, World};
use crate::closing::ClosingKind;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use alloc::vec::Vec;

/// Whoever is this close goes along with a unit, or stands by those it attacks.
const BESIDE_CM: i32 = 2_500;

impl World {
    /// Whether someone has a target of those that their unit is to fight: the unit
    /// that it was sent after, or anybody.
    pub(super) fn is_at_it(&self, e: &Entity) -> bool {
        let wanted = self.attack_target(usize::from(e.unit.0));
        e.target
            .is_some_and(|t| wanted.is_none_or(|unit| self.entities[self.index_of(t)].unit == unit))
    }

    /// Whether a unit that has met somebody goes on all the same, because too few
    /// of its people can shoot from there.
    pub(super) fn goes_closer(&mut self, unit: usize) -> bool {
        let u = &self.units[unit];
        let Some(kind) = self.data.unit(u.kind).closes_in.0 else {
            return false;
        };
        let mut targets = u
            .members
            .iter()
            .map(|&m| self.entities[self.index_of(m)].target);
        let Some(foe) = targets.find_map(|t| t) else {
            return false;
        };
        let foe = &self.entities[self.index_of(foe)];
        let at = self.middle_of_people(unit);
        let met = u.met.0.unwrap_or(at);
        let goes = (at - met).length() < kind.most
            && u.suppression < SUPPRESSED
            && !self.enough_shoot(unit, kind)
            && !self.stands_well(unit, kind, self.eyes(foe))
            && self.is_match_for(unit, kind, foe.pos);
        self.units[unit].met = Added(goes.then_some(met));
        goes
    }

    fn enough_shoot(&self, unit: usize, kind: ClosingKind) -> bool {
        let people = self.people(&self.units[unit]).iter();
        let people: Vec<&Entity> = people.map(|&m| &self.entities[self.index_of(m)]).collect();
        let shooting = people.iter().filter(|e| self.is_at_it(e));
        // Whoever can do nothing to those is not waited for.
        let useful = |e: &&&Entity| {
            self.is_at_it(e)
                || self.weapon_of(e).is_some_and(|weapon| {
                    let mut foes = shooting.clone().filter_map(|other| other.target);
                    foes.any(|t| {
                        let foe = &self.entities[self.index_of(t)];
                        self.harm_from(weapon, foe, e.pos).0 > 0
                    })
                })
        };
        kind.is_enough(
            shooting.clone().count(),
            people.iter().filter(useful).count(),
        )
    }

    /// Whether the ground protects most of a unit from somebody at a point.
    pub(super) fn stands_well(&self, unit: usize, kind: ClosingKind, from: (Vec2, i32)) -> bool {
        let people = self.people(&self.units[unit]).iter();
        let people = people.map(|&m| &self.entities[self.index_of(m)]);
        let covered = |e: &&Entity| self.protection_of(e, from) >= kind.cover;
        let (all, safe) = (people.clone().count(), people.filter(covered).count());
        safe * 2 > all
    }

    /// Whether those who go closer together are at least as many as the enemies
    /// around a point, as far as those are seen.
    pub(super) fn is_match_for(&self, unit: usize, kind: ClosingKind, at: Vec2) -> bool {
        let (owner, here) = (self.units[unit].owner, self.middle_of_people(unit));
        let (mut ours, mut theirs) = (0, 0);
        for e in self.entities.iter().filter(|e| e.weapon.is_some()) {
            let unit = &self.units[usize::from(e.unit.0)];
            let their_kind = self.data.unit(unit.kind);
            let beside = |place: Vec2| (e.pos - place).length() <= Fx::from_cm(BESIDE_CM);
            if unit.owner == owner {
                ours += i32::from(their_kind.closes_in.0.is_some() && beside(here));
            } else if beside(at) && self.is_seen(owner, e) {
                let gun = self.weapon_of(e).is_some_and(|w| w.has_arc());
                theirs += if gun || their_kind.steers {
                    kind.gun
                } else {
                    1
                };
            }
        }
        ours >= theirs
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::fx::Fx;
    use crate::terrain::Terrain;
    use crate::testing::battle::*;
    use alloc::vec;

    const START: [i32; 2] = [6_400, 12_000];
    const FOE: [i32; 2] = [6_400, 4_000];

    fn open() -> World {
        closers_on(Terrain::flat(128), 1_500)
    }

    /// Somebody who stays where they are and does not shoot back.
    fn target(w: &mut World, kind: &str, at: [i32; 2]) -> UnitId {
        let unit = spawn(w, 1, kind, at);
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            (e.weapon, e.health) = (None, 100_000);
        }
        unit
    }

    fn shooting(w: &World, unit: UnitId) -> usize {
        let mine = w.entities().iter().filter(|e| e.unit == unit);
        mine.filter(|e| e.target.is_some()).count()
    }

    fn middle(w: &World, unit: UnitId) -> Vec2 {
        w.middle_of_people(usize::from(unit.0))
    }

    /// How far a unit is from the enemy as the first of it has somebody to shoot
    /// at, and as it stops, in centimetres.
    fn meets_and_stops(w: &mut World, unit: UnitId) -> [i32; 2] {
        let gap = |w: &World| (middle(w, unit) - Vec2::from_cm(FOE)).length().to_cm();
        until(w, 800, |w| shooting(w, unit) > 0);
        let met = gap(w);
        until(w, 400, |w| w.units[usize::from(unit.0)].halted);
        [met, gap(w)]
    }

    #[test]
    fn whatever_the_attack_they_go_on_until_most_can_shoot() {
        for order in 0..3 {
            let mut w = open();
            let squad = spawn(&mut w, 0, "squad", START);
            let foe = target(&mut w, "squad", FOE);
            let units = vec![squad];
            let action = match order {
                0 => Action::Attack {
                    units,
                    target: foe,
                    queue: false,
                },
                1 => Action::Patrol {
                    units,
                    to_cm: FOE,
                    queue: false,
                    together: false,
                },
                _ => Action::Move {
                    units,
                    to_cm: FOE,
                    queue: false,
                    attack: true,
                    towards_cm: None,
                    together: false,
                },
            };
            assert!(w.apply(PlayerId(0), &action));
            let [met, stop] = meets_and_stops(&mut w, squad);
            assert!(shooting(&w, squad) >= 6, "{} of 8", shooting(&w, squad));
            assert!((100..800).contains(&(met - stop)), "{met}, {stop}");
            let there = middle(&w, squad);
            run(&mut w, 100);
            assert!((middle(&w, squad) - there).length() < Fx::from_int(1));
        }
    }

    #[test]
    fn under_heavy_fire_they_stop_with_the_first_who_can_shoot() {
        let mut w = open();
        let squad = spawn(&mut w, 0, "squad", START);
        target(&mut w, "squad", FOE);
        go(&mut w, 0, squad, FOE, true);
        until(&mut w, 800, |w| shooting(w, squad) > 0);
        w.units[0].suppression = SUPPRESSED + 50;
        w.step();
        assert!(w.units[0].halted);
        assert!(shooting(&w, squad) < 6);
    }

    #[test]
    fn whoever_is_fewer_than_the_enemy_stops_with_the_first_who_can_shoot() {
        let gap = |others: &[(u8, &str, [i32; 2])]| {
            let mut w = open();
            let squad = spawn(&mut w, 0, "squad", START);
            target(&mut w, "squad", FOE);
            let disarmed = w.entities.len();
            for &(player, kind, at) in others {
                spawn(&mut w, player, kind, at);
            }
            // They count, but nobody dies of them.
            w.entities[disarmed..]
                .iter_mut()
                .for_each(|e| e.reload = u16::MAX);
            go(&mut w, 0, squad, FOE, true);
            let [met, stop] = meets_and_stops(&mut w, squad);
            met - stop
        };
        let more = (1, "squad", [6_400, 3_000]);
        assert!(gap(&[]) > 100, "those without a weapon do not count");
        assert!(gap(&[more]) > 100, "eight against eight");
        assert!(gap(&[more, (1, "sappers", [6_900, 3_000])]) < 50);
        assert!(gap(&[(1, "gunners", [6_400, 3_000])]) < 50, "into a gun");
        assert!(
            gap(&[more, more, (0, "squad", [7_400, 12_000])]) < 50,
            "nobody goes along"
        );
    }

    #[test]
    fn they_go_only_so_far_for_those_who_still_see_nobody() {
        let mut w = closers_on(Terrain::flat(128), 50);
        let squad = spawn(&mut w, 0, "squad", START);
        target(&mut w, "squad", FOE);
        go(&mut w, 0, squad, FOE, true);
        let [met, stop] = meets_and_stops(&mut w, squad);
        assert!(shooting(&w, squad) < 6, "all of them see somebody");
        assert!((50..100).contains(&(met - stop)), "{met}, {stop}");
    }

    #[test]
    fn how_far_they_go_counts_from_the_last_enemy_they_met() {
        let mut w = open();
        let squad = spawn(&mut w, 0, "squad", START);
        let first = target(&mut w, "squad", FOE);
        target(&mut w, "squad", [6_400, 1_000]);
        go(&mut w, 0, squad, [6_400, 1_000], true);
        until(&mut w, 800, |w| w.units[0].met.0.is_some());
        w.kill(first);
        until(&mut w, 100, |w| shooting(w, squad) == 0);
        until(&mut w, 800, |w| w.units[0].halted);
        assert!(shooting(&w, squad) >= 6, "{} of 8", shooting(&w, squad));
    }

    #[test]
    fn whoever_stands_behind_good_cover_does_not_leave_it() {
        let mut t = Terrain::flat(128);
        t.dig_trench(&[[5_000, 9_000], [8_000, 9_000]]);
        let mut w = closers_on(t, 1_500);
        let squad = spawn(&mut w, 0, "squad", START);
        go(&mut w, 0, squad, [6_400, 9_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        // From one side, so that only a few of them are close enough.
        let near = |z: i32| {
            let foe = Vec2::from_cm([5_000, z]);
            let mine = w.entities().iter().map(|e| (e.pos - foe).length());
            mine.filter(|&far| far <= Fx::from_int(50)).count()
        };
        let z = (3_500..5_000).step_by(10).find(|&z| near(z) == 3).unwrap();
        let foe = target(&mut w, "truck", [5_000, z]);
        let there = middle(&w, squad);
        let action = Action::Attack {
            units: vec![squad],
            target: foe,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &action));
        run(&mut w, 200);
        let some = shooting(&w, squad);
        assert!((1..6).contains(&some), "{some} of 8 can shoot");
        assert!((middle(&w, squad) - there).length() < Fx::from_int(2));
    }

    #[test]
    fn nobody_waits_for_those_who_can_do_nothing_to_the_enemy() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", START);
        let cannon = w.data.weapons().iter().position(|w| w.name == "cannon");
        w.entities[0].weapon = cannon.map(|id| id as u8);
        target(&mut w, "tank", FOE);
        go(&mut w, 0, sappers, FOE, true);
        let [met, stop] = meets_and_stops(&mut w, sappers);
        assert!(met - stop < 100 && stop > 5_500, "{met}, {stop}");
    }

    #[test]
    fn a_kind_without_it_stops_with_the_first_who_can_shoot() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", START);
        target(&mut w, "squad", FOE);
        go(&mut w, 0, squad, FOE, true);
        let [met, stop] = meets_and_stops(&mut w, squad);
        assert!(met - stop < 50, "{met}, {stop}");
    }
}
