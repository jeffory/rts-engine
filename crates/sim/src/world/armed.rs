//! Structures that shoot by themselves. Which ones do, with what and from where
//! is data. They fire like people do: at enemies that their side sees, in range
//! and with nothing in the way.

use super::combat::{Harm, PINNED_TARGET};
use super::{Entity, Event, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::smoke::dimmed;
use crate::structure::{Gun, PORT_CM, Structure, StructureId};
use crate::weapon::Weapon;
use alloc::vec::Vec;

/// How often each looks for somebody better to shoot at.
const LOOK_TICKS: u32 = 10;
/// How many targets it checks the view to before giving up for now.
const LOOKS: usize = 5;

impl World {
    /// One tick of aiming, reloading and firing for each of them.
    pub(super) fn fire_from_structures(&mut self, harm: &mut Harm) {
        for i in 0..self.structures.len() {
            let s = &self.structures[i];
            if let (Some(gun), true) = (self.data.structure(s.kind).gun.0, s.finished) {
                self.work_gun(i, gun, harm);
            }
        }
    }

    fn work_gun(&mut self, i: usize, gun: Gun, harm: &mut Harm) {
        let weapon = self.data.weapon(gun.weapon).clone();
        let s = &self.structures[i];
        let mut aim = s.aim.0.unwrap_or_default();
        aim.reload = aim.reload.saturating_sub(1);
        let mut target = aim.target.and_then(|id| {
            let at = self.entities.binary_search_by_key(&id, |e| e.id);
            at.ok()
        });
        if (self.tick + u32::from(s.id.0)).is_multiple_of(LOOK_TICKS) {
            target = self.choose_for(s, gun, &weapon, target);
        }
        if aim.reload == 0 && aim.burst == 0 {
            // It may have got behind something since it was chosen.
            target = target.filter(|&t| self.can_hit(s, gun, &weapon, &self.entities[t]));
            aim.burst = target.map_or(0, |_| weapon.burst);
        }
        if target.is_none() {
            aim.burst = 0;
        }
        aim.target = target.map(|t| self.entities[t].id);
        if let Some(t) = target.filter(|_| aim.reload == 0) {
            self.fire_from(i, gun, t, &weapon, harm);
            aim.burst -= 1;
            aim.reload = match aim.burst {
                0 => weapon.reload,
                _ => weapon.burst_gap,
            };
        }
        self.structures[i].aim = Added(Some(aim));
    }

    /// How far a structure shoots from its middle, if it does.
    pub(super) fn gun_reach(&self, id: StructureId) -> Fx {
        let kind = self.structure(id).map(|s| self.data.structure(s.kind));
        let gun = kind.and_then(|kind| kind.gun.0);
        gun.map_or(Fx::ZERO, |gun| self.data.weapon(gun.weapon).range)
    }

    /// Where its shots at somebody leave its own walls behind, and how high up.
    fn muzzle(&self, s: &Structure, gun: Gun, them: Vec2) -> (Vec2, i32) {
        let kind = self.data.structure(s.kind);
        let edge = s.site.edge(kind, them, Fx::from_cm(PORT_CM));
        (edge, s.floor_cm + gun.up_cm)
    }

    /// Whoever it is likeliest to hit, and it does not change its mind for little.
    fn choose_for(
        &self,
        s: &Structure,
        gun: Gun,
        weapon: &Weapon,
        before: Option<usize>,
    ) -> Option<usize> {
        let mut best: Vec<(i32, usize)> = Vec::new();
        for (t, them) in self.entities.iter().enumerate() {
            let away = them.pos - s.site.at;
            let far = |v: Fx| v > weapon.range || -v > weapon.range;
            if far(away.x) || far(away.z) || self.owner(them) == s.owner.0 {
                continue;
            }
            let distance = away.length();
            let (effect, _) = self.harm_from(weapon, them, s.site.at);
            if effect == 0 || distance > weapon.range || them.is_stowed() {
                continue;
            }
            let cover = self.protection_of(them, self.muzzle(s, gun, them.pos));
            let open = 100 - cover * weapon.cover_percent() / 100;
            let mut score = weapon.chance_at(distance) * open * effect / 100;
            if before == Some(t) {
                score = score * 5 / 4;
            }
            let at = best.partition_point(|&(other, _)| other >= score);
            if at < LOOKS && score > 0 {
                best.truncate(LOOKS - 1);
                best.insert(at, (score, t));
            }
        }
        let can = |&(_, t): &(i32, usize)| self.can_hit(s, gun, weapon, &self.entities[t]);
        best.into_iter().find(can).map(|(_, t)| t)
    }

    /// Whether its side sees somebody, and nothing is in the way.
    fn can_hit(&self, s: &Structure, gun: Gun, weapon: &Weapon, them: &Entity) -> bool {
        let muzzle = self.muzzle(s, gun, them.pos);
        (them.pos - s.site.at).length() <= weapon.range
            && !them.is_stowed()
            && self.is_seen(s.owner, them)
            && self.faces(them, muzzle.0 - them.pos)
            && self.is_clear(muzzle, self.eyes(them))
    }

    fn fire_from(&mut self, i: usize, gun: Gun, t: usize, weapon: &Weapon, harm: &mut Harm) {
        let (s, them) = (&self.structures[i], &self.entities[t]);
        let (id, to, unit) = (s.id, them.pos, usize::from(them.unit.0));
        let (from, muzzle) = (s.site.to_map(gun.at), self.muzzle(s, gun, to));
        let protection = self.protection_of(them, muzzle);
        let distance = (to - s.site.at).length();
        let open = 100 - protection * weapon.cover_percent() / 100;
        let mut chance = weapon.chance_at(distance) * open;
        if self.units[unit].pinned {
            chance = chance * PINNED_TARGET / 100;
        }
        chance = dimmed(chance, self.smoke_between(muzzle, self.eyes(them)));
        let (effect, weak) = self.harm_from(weapon, them, s.site.at);
        let hit = (self.rng.below(10_000) as i32) < chance;
        self.events.push(Event::ShotFrom {
            structure: id,
            weapon: gun.weapon,
            from,
            to,
            hit,
            weak: weak.filter(|_| hit),
            high: self.is_high(&self.entities[t]),
        });
        if hit {
            harm.wounds.push((t, weapon.damage * effect / 100, None));
        }
        harm.stings.push((unit, id, from));
        self.frighten(weapon, muzzle.0, to, unit, protection, harm);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{PlayerId, UnitId};
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::battle::*;
    use crate::testing::matches::{self, ME, THEM, build_at, data_with, place, thorny, unit};
    use crate::view::View;

    fn on(ground: Terrain) -> World {
        World::new(GameData::from_json(&thorny()).unwrap(), ground, 1)
    }

    /// Where a burrow of theirs is in these tests.
    const PLACE: [i32; 2] = [6_400, 4_000];

    fn burrow(w: &mut World) -> StructureId {
        place(w, THEM, "burrow", PLACE)
    }

    fn count_shots(w: &mut World, ticks: u32) -> usize {
        let mut shots = 0;
        for _ in 0..ticks {
            w.step();
            let shot = |e: &&Event| matches!(e, Event::ShotFrom { .. });
            shots += w.events().iter().filter(shot).count();
        }
        shots
    }

    #[test]
    fn it_kills_a_few_who_come_alone() {
        let mut w = on(Terrain::flat(128));
        burrow(&mut w);
        let moles = spawn(&mut w, 0, "moles", [6_400, 6_500]);
        until(&mut w, 400, |w| alive(w, moles) == 0);
        assert_eq!(count_shots(&mut w, 100), 0, "nobody is left");
    }

    #[test]
    fn it_fires_from_where_the_data_says_in_bursts() {
        let mut w = on(Terrain::flat(128));
        let id = burrow(&mut w);
        spawn(&mut w, 0, "squad", [6_400, 6_500]);
        let mut fired = Vec::new();
        for tick in 0..60 {
            w.step();
            for event in w.events() {
                if let Event::ShotFrom {
                    structure, from, ..
                } = event
                {
                    assert_eq!(*structure, id);
                    fired.push((tick, from.to_cm()));
                }
            }
        }
        // It faces south there, so a metre to the front is a metre to the south.
        assert!(
            fired.iter().all(|&(_, from)| from == [6_400, 4_100]),
            "{fired:?}"
        );
        let gaps: Vec<i32> = fired.windows(2).map(|w| w[1].0 - w[0].0).collect();
        assert_eq!(gaps[..3], [4, 20, 4], "{gaps:?}");
    }

    #[test]
    fn only_what_is_finished_shoots() {
        let data = GameData::from_json(&thorny()).unwrap();
        let mut w = matches::scenario().build(&data, 1).unwrap();
        let mother = unit(&w, THEM, "mother");
        let squad = spawn(&mut w, 0, "squad", [9_800, 6_500]);
        assert!(build_at(&mut w, THEM, mother, "burrow", [9_800, 4_000]));
        let growing = |w: &World| w.structures().last().is_some_and(|s| !s.finished);
        while growing(&w) {
            assert_eq!(count_shots(&mut w, 1), 0);
            for e in w.entities.iter_mut().filter(|e| e.unit == squad) {
                e.health = 100;
            }
            // They would tear it down before it is there.
            w.structures.last_mut().unwrap().health += Fx::from_int(2);
        }
        assert!(count_shots(&mut w, 60) > 0);
    }

    #[test]
    fn it_leaves_its_own_side_those_out_of_range_and_tanks_alone() {
        let mut w = on(Terrain::flat(128));
        burrow(&mut w);
        spawn(&mut w, 1, "beasts", [6_400, 5_000]);
        spawn(&mut w, 0, "tank", [6_400, 7_000]);
        spawn(&mut w, 0, "mortars", [6_400, 8_100]);
        assert_eq!(count_shots(&mut w, 60), 0);
    }

    #[test]
    fn neither_a_hill_nor_the_fog_lets_a_shot_through() {
        let mut ground = Terrain::flat(128);
        for x in 0..128 {
            ground.build_wall(x, 55, 600);
        }
        let mut w = on(ground.clone());
        burrow(&mut w);
        spawn(&mut w, 0, "squad", [6_400, 6_500]);
        assert_eq!(count_shots(&mut w, 60), 0);

        // Outside of a match no structure looks out, so somebody has to do it.
        let mut w = on(Terrain::flat(128));
        w.raise_fog();
        burrow(&mut w);
        spawn(&mut w, 0, "squad", [6_400, 6_500]);
        assert_eq!(count_shots(&mut w, 60), 0);
        spawn(&mut w, 1, "moles", [6_400, 5_200]);
        assert!(count_shots(&mut w, 60) > 0);
    }

    #[test]
    fn its_own_walls_are_not_in_the_way() {
        for squad in [[6_400, 4_900], [7_200, 3_200], [5_500, 4_000]] {
            let mut w = on(Terrain::flat(128));
            burrow(&mut w);
            spawn(&mut w, 0, "moles", squad);
            assert!(count_shots(&mut w, 40) > 0, "{squad:?}");
        }
    }

    #[test]
    fn a_trench_helps_against_it() {
        let losses = |trench: bool| {
            let mut ground = Terrain::flat(128);
            if trench {
                ground.dig_trench(&[[5_800, 6_500], [7_000, 6_500]]);
            }
            let mut w = on(ground);
            burrow(&mut w);
            let squads: Vec<UnitId> = (0..3)
                .map(|k| spawn(&mut w, 0, "moles", [6_000 + 400 * k, 6_500]))
                .collect();
            run(&mut w, 100);
            6 - squads.iter().map(|&s| alive(&w, s)).sum::<usize>()
        };
        assert!(losses(true) < losses(false));
    }

    #[test]
    fn whoever_it_shoots_at_is_under_fire_and_knows_from_where() {
        let mut w = on(Terrain::flat(128));
        burrow(&mut w);
        let squad = spawn(&mut w, 0, "squad", [6_400, 6_500]);
        run(&mut w, 60);
        let squad = &w.units[usize::from(squad.0)];
        assert!(squad.fired_on > 0);
        assert_eq!(squad.last_threat().map(Vec2::to_cm), Some([6_400, 4_100]));
    }

    /// A match with nobody in it but a pack that answers fire and that nobody can
    /// kill, and a burrow of the others.
    fn pack_and_burrow(away: i32) -> (World, UnitId, StructureId) {
        let answers = r#""health": 30000,
            "answers_fire": { "hears_cm": 3000, "goes_cm": 6000, "most": 2 },"#;
        let data = thorny().replace(r#""health": 60,"#, answers);
        let data = GameData::from_json(&data).unwrap();
        let mut w = matches::scenario().build(&data, 1).unwrap();
        for unit in w.units().iter().map(|u| u.id).collect::<Vec<_>>() {
            w.kill(unit);
        }
        let id = place(&mut w, ME, "burrow", [3_000, 7_000]);
        let pack = spawn(&mut w, 1, "beasts", [3_000, 7_000 - away]);
        (w, pack, id)
    }

    #[test]
    fn a_pack_without_orders_goes_for_what_shoots_at_it_and_comes_back() {
        let (mut w, pack, id) = pack_and_burrow(3_500);
        until(&mut w, 1_500, |w| w.structure(id).is_none());
        let home = Vec2::from_cm([3_000, 3_500]);
        let back = |w: &World| {
            let mut all = w.entities().iter().filter(|e| e.unit == pack);
            let near = all.all(|e| (e.pos - home).length() < Fx::from_int(8));
            near && w.unit_is_idle(pack) && !w.acts_alone(pack)
        };
        until(&mut w, 400, back);

        let (mut w, pack, id) = pack_and_burrow(5_000);
        run(&mut w, 200);
        assert!(
            w.unit_is_idle(pack) && w.structure(id).is_some(),
            "out of range"
        );
    }

    /// What a player is told of shots and alarms while a burrow fires over a wall
    /// that hides it.
    fn heard(sees_it: bool) -> Vec<Event> {
        let mut ground = Terrain::flat(128);
        for x in 0..128 {
            // The muzzle is higher than the eyes of soldiers.
            ground.build_wall(x, 50, 230);
        }
        let mut w = on(ground);
        w.raise_fog();
        burrow(&mut w);
        spawn(&mut w, 1, "moles", [6_400, 5_300]);
        spawn(&mut w, 0, "squad", [6_400, 7_000]);
        if sees_it {
            spawn(&mut w, 0, "mortars", [6_400, 1_500]);
        }
        let mut view = View::new(ME, &w);
        let mut told = Vec::new();
        for _ in 0..40 {
            w.step();
            view.look(&w);
            let events: Vec<Event> = w.events().to_vec();
            told.extend(events.iter().filter_map(|e| view.tell(&w, e)));
        }
        told
    }

    #[test]
    fn a_player_sees_where_a_shot_came_from_only_if_they_know_the_structure() {
        let known = heard(true);
        let shot =
            |e: &Event| matches!(e, Event::ShotFrom { from, .. } if from.to_cm() == [6_400, 4_100]);
        assert!(known.iter().any(shot), "{known:?}");
        let dark = heard(false);
        assert!(!dark.iter().any(|e| matches!(e, Event::ShotFrom { .. })));
        let nobody = |e: &Event| {
            matches!(e, Event::Shot { by, from, to, .. }
                if *by == crate::world::EntityId::NOBODY && (*from - *to).length() < Fx::from_int(26))
        };
        assert!(dark.iter().any(nobody), "{dark:?}");
        assert!(dark.iter().any(|e| matches!(e, Event::Alarm { .. })));
    }

    #[test]
    fn a_gun_that_nobody_has_changes_no_battle() {
        let hash = |data: &str| {
            let data = GameData::from_json(data).unwrap();
            let mut w = World::new(data, Terrain::flat(128), 1);
            let kind = w.data().find_structure("burrow").unwrap();
            assert!(w.data().structure(kind).gun.0.is_none());
            place(&mut w, PlayerId(1), "burrow", PLACE);
            spawn(&mut w, 0, "squad", [6_400, 6_500]);
            run(&mut w, 40);
            assert!(w.structures()[0].aim.0.is_none());
            state_hash(&w)
        };
        // The same number as before structures could have guns.
        assert_eq!(hash(&data_with("")), 7_720_584_385_703_790_726);
    }

    #[test]
    fn a_gun_needs_a_weapon_that_hits_what_it_is_aimed_at() {
        for (weapon, why) in [
            ("no_such", "no_such"),
            ("claws", "claws"),
            ("mortar", "mortar"),
            ("heavy_gun", "heavy_gun"),
            ("cannon", "cannon"),
        ] {
            let bad = thorny().replace(
                r#""weapon": "thorns""#,
                &alloc::format!(r#""weapon": "{weapon}""#),
            );
            let error = GameData::from_json(&bad).map(|_| ()).unwrap_err();
            assert!(error.contains("burrow") && error.contains(why), "{error}");
        }
    }
}
