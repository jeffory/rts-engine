//! Running at the enemy: units that charge, and squads that storm a structure.

use super::{Entity, World};
use crate::armour::Side;
use crate::command::UnitId;
use crate::fx::{Fx, Vec2};
use crate::structure::StructureId;
use crate::weapon::Weapon;
use alloc::vec::Vec;

/// How far out those stand who fight someone inside a structure.
const OUTSIDE_CM: i32 = 80;
/// Every other member that goes for the same enemy makes them look this much
/// further away, so that a pack spreads out.
const CROWDED_CM: i32 = 200;
/// Someone who has an enemy in mind stays with them unless another is this
/// much closer.
const LOYAL_CM: i32 = 250;
/// A blow that is wholly wasted on somebody makes them look this much further
/// away, so that a hammer falls on the tank and not on who runs beside it.
const WASTED_CM: i32 = 1_500;
/// Somebody whose shots do all of their harm looks this much further away to whoever
/// picks the harmless.
const FEARED_CM: i32 = 4_000;
/// How many enemies someone looks for a way to before giving up for now.
const LOOKS: usize = 5;
/// Nobody changes course for less than this.
const MOVED_CM: i32 = 30;

impl World {
    /// The structure that a unit is inside.
    pub(super) fn shelter(&self, unit: UnitId) -> Option<StructureId> {
        Some(self.garrisoned(usize::from(unit.0))?.0.id)
    }

    /// Whether a unit has to go right up to an enemy inside a structure,
    /// because nothing it has breaks the walls.
    pub(super) fn storms(&self, unit: usize, target: UnitId) -> bool {
        let inside = self.garrisoned(usize::from(target.0));
        let known = |_: &_| self.sees_unit(self.units[unit].owner, target);
        let Some((_, kind)) = inside.filter(known) else {
            return false;
        };
        let weapons = &self.data.unit(self.units[unit].kind).weapons;
        let breaks = |&w: &u8| self.data.weapon(w).effect_on_walls(kind.armour) > 0;
        self.garrisoned(unit).is_none() && !weapons.iter().any(breaks)
    }

    /// Where to go to fight a unit inside a structure: the nearest wall.
    pub(super) fn way_in(&self, target: UnitId, from: Vec2) -> Option<Vec2> {
        let (s, kind) = self.garrisoned(usize::from(target.0))?;
        Some(s.site.edge(kind, from, Fx::from_cm(OUTSIDE_CM)))
    }

    /// Where someone has to be to lay hands on an enemy.
    fn approach(&self, me: &Entity, them: &Entity) -> Vec2 {
        match self.host_of(them) {
            Some((s, kind)) => s.site.edge(kind, me.pos, Fx::from_cm(OUTSIDE_CM)),
            None => them.pos,
        }
    }

    /// The enemy that is quickest to get at, for those who charge.
    pub(super) fn choose_prey(&self, me: &Entity) -> Option<usize> {
        let unit = &self.units[usize::from(me.unit.0)];
        let kind = self.data.unit(unit.kind);
        let weapon = self.weapon_of(me)?;
        let wanted = self.attack_target(usize::from(me.unit.0));
        let pack: Vec<_> = unit
            .members
            .iter()
            .filter(|&&m| m != me.id)
            .filter_map(|&m| self.entities[self.index_of(m)].target)
            .collect();
        // Those who climb on machines leave the one they were on for good as soon as one
        // of them has found the next.
        let is_wanted = |p: &_| wanted == Some(self.entities[self.index_of(*p)].unit);
        let has_found = kind.clings.0 && pack.iter().any(is_wanted);
        let mut best: Vec<(Fx, usize)> = Vec::new();
        for (t, them) in self.entities.iter().enumerate() {
            let their = &self.units[usize::from(them.unit.0)];
            let far = |a: Fx, b: Fx| a - b > kind.charge || b - a > kind.charge;
            if their.owner == unit.owner
                || them.is_stowed()
                || them.holds_on_to(me)
                || has_found && wanted != Some(them.unit)
                || !self.is_seen(unit.owner, them)
                || !self.is_on_leash(me.unit, them)
                || far(them.pos.x, me.pos.x)
                || far(them.pos.z, me.pos.z)
                || !self.data.unit(self.kind_of(them)).armour.yields_to(weapon)
                || World::is_out_of_its_reach(weapon, them)
            {
                continue;
            }
            let distance = (self.approach(me, them) - me.pos).length();
            if distance > kind.charge {
                continue;
            }
            let others = pack.iter().filter(|&&p| p == them.id).count().min(8) as i32;
            let mut rank = distance + Fx::from_cm(CROWDED_CM * others);
            rank += Fx::from_cm(WASTED_CM * self.wasted_on(me, weapon, them) / 100);
            if kind.picks_harmless.0 {
                let theirs = self.weapon_of(them);
                let harm = theirs.map_or(0, |weapon| kind.armour.harm(weapon, Side::Front));
                rank += Fx::from_cm(FEARED_CM * harm.min(100) / 100);
            }
            if me.target == Some(them.id) {
                rank -= Fx::from_cm(LOYAL_CM);
            }
            if wanted == Some(them.unit) {
                rank -= Fx::from_int(100);
            }
            let at = best.partition_point(|&(r, _)| r <= rank);
            if at < LOOKS {
                best.truncate(LOOKS - 1);
                best.insert(at, (rank, t));
            }
        }
        let grid = self.grid(unit);
        let open = |&&(_, t): &&(Fx, usize)| {
            let them = &self.entities[t];
            self.reaches(me, them) || self.gets_at(grid, me.pos, self.approach(me, them))
        };
        best.iter().find(open).map(|&(_, t)| t)
    }

    /// How much of a blow is more than somebody can take even if they are well,
    /// in percent. Walls that it breaks take all of it, and so do those around if it is
    /// for them as well.
    fn wasted_on(&self, me: &Entity, weapon: &Weapon, them: &Entity) -> i32 {
        let health = self.data.unit(self.kind_of(them)).health;
        let is_shared = weapon.blast.is_some() || self.breaks_in(weapon, me, them).is_some();
        if weapon.damage <= health || is_shared {
            return 0;
        }
        (weapon.damage - health) * 100 / weapon.damage
    }

    /// Whether someone with claws, a blade or the like can strike an enemy
    /// from where they are.
    pub(super) fn reaches(&self, me: &Entity, them: &Entity) -> bool {
        let Some(weapon) = self.weapon_of(me) else {
            return false;
        };
        if me.holds_on_to(them) {
            return true;
        }
        if !weapon.melee {
            let distance = (them.pos - me.pos).length();
            return distance >= weapon.min_range && distance <= weapon.range;
        }
        if let Some((s, kind)) = self.host_of(them) {
            return s.site.distance(kind, me.pos) <= weapon.range;
        }
        let kind = self.data.unit(self.kind_of(them));
        let grid = self.grid(&self.units[usize::from(me.unit.0)]);
        (them.pos - me.pos).length() - kind.radius <= weapon.range
            && grid.straight(me.pos, them.pos, true)
    }

    /// The enemy that someone who sees none runs at: that of the nearest of
    /// their comrades who does.
    fn follow(&self, me: &Entity) -> Option<super::EntityId> {
        let members = self.units[usize::from(me.unit.0)].members.iter();
        let others = members.map(|&m| &self.entities[self.index_of(m)]);
        let hunting = others.filter(|e| e.target.is_some());
        hunting
            .min_by_key(|e| (e.pos - me.pos).length())
            .and_then(|e| e.target)
    }

    /// Everyone in a unit runs at the enemy they have in mind.
    pub(super) fn charge(&mut self, unit: usize) {
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[e];
            let prey = me.target.or_else(|| self.follow(me));
            let target = prey.map(|t| &self.entities[self.index_of(t)]);
            let Some(them) = target.filter(|them| !self.reaches(me, them)) else {
                self.entities[e].head_for(None);
                continue;
            };
            let to = self.approach(me, them);
            let me = &mut self.entities[e];
            match me.goal {
                None => me.head_for(Some(to)),
                Some(goal) if (goal - to).length() > Fx::from_cm(MOVED_CM) => {
                    (me.goal, me.spot) = (Some(to), Some(to));
                    me.detour.clear();
                }
                Some(_) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use alloc::vec;

    fn attack(w: &mut World, player: u8, unit: UnitId, target: UnitId) {
        let units = vec![unit];
        let action = Action::Attack {
            units,
            target,
            queue: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    #[test]
    fn they_run_at_whoever_is_close_and_tear_them_up() {
        let mut w = field();
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 4_500]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let far = spawn(&mut w, 0, "squad", [6_000, 12_000]);
        run(&mut w, 25);
        let pack = w.entities().iter().filter(|e| e.unit == beasts);
        let mut targets: Vec<_> = pack.filter_map(|e| e.target).collect();
        targets.sort_unstable();
        targets.dedup();
        assert!(targets.len() >= 3, "they spread out: {targets:?}");
        until(&mut w, 200, |w| alive(w, squad) == 0);
        assert!(alive(&w, beasts) >= 2);
        assert_eq!(alive(&w, far), 4);
    }

    #[test]
    fn on_the_way_somewhere_they_go_on_after_the_fight() {
        let mut w = field();
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 2_000]);
        let squad = spawn(&mut w, 0, "squad", [6_500, 6_000]);
        let more = spawn(&mut w, 1, "beasts", [6_500, 2_000]);
        go(&mut w, 1, beasts, [6_000, 11_000], true);
        go(&mut w, 1, more, [6_000, 11_000], true);
        until(&mut w, 400, |w| alive(w, squad) == 0);
        until(&mut w, 300, |w| {
            w.unit_is_idle(beasts) && w.unit_is_idle(more)
        });
        let there = Vec2::from_cm([6_000, 11_000]);
        let near = |e: &Entity| (e.pos - there).length() < Fx::from_int(8);
        assert!(w.entities().iter().all(near));
    }

    #[test]
    fn a_plain_move_order_keeps_them_from_charging() {
        let mut w = field();
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 2_000]);
        spawn(&mut w, 0, "tank", [7_000, 6_000]);
        go(&mut w, 1, beasts, [6_000, 11_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(beasts));
    }

    #[test]
    fn they_jump_into_a_trench() {
        let mut w = field();
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 3_000]);
        spawn(&mut w, 1, "beasts", [6_500, 3_000]);
        go(&mut w, 1, beasts, [6_000, 9_000], true);
        go(&mut w, 1, UnitId(2), [6_500, 9_000], true);
        until(&mut w, 500, |w| alive(w, squad) == 0);
    }

    #[test]
    fn those_who_cannot_see_the_enemy_run_along_with_those_who_can() {
        let mut w = field();
        w.terrain.dig_trench(&[[3_000, 8_000], [9_000, 8_000]]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 8_000]);
        for x in [5_000, 6_000, 7_000] {
            let beasts = spawn(&mut w, 1, "beasts", [x, 2_000]);
            go(&mut w, 1, beasts, [x, 8_000], true);
        }
        let mut idle = vec![0; w.entities().len() * 2];
        while alive(&w, squad) > 0 {
            w.step();
            assert!(w.tick() < 600, "it takes too long");
            for e in w.entities().iter().filter(|e| e.unit != squad) {
                let count = &mut idle[e.id.0 as usize];
                let still = e.velocity.length() < Fx::from_cm(5) && e.target.is_none();
                *count = if still && w.tick() > 40 {
                    *count + 1
                } else {
                    0
                };
                assert!(
                    *count < 15,
                    "{:?} stands about at {:?}",
                    e.id,
                    e.pos.to_cm()
                );
            }
        }
    }

    #[test]
    fn claws_do_not_reach_through_a_wall() {
        let mut w = field();
        for x in 50..70 {
            w.terrain.build_wall(x, 60, 300);
        }
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_200]);
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 5_900]);
        w.step();
        for them in w.entities().iter().filter(|e| e.unit == squad) {
            for me in w.entities().iter().filter(|e| e.unit == beasts) {
                assert!(!w.reaches(me, them));
            }
        }
    }

    #[test]
    fn they_clear_a_structure_and_leave_it_standing() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, squad, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        for x in [5_000, 6_000, 7_000] {
            let beasts = spawn(&mut w, 1, "beasts", [x, 2_000]);
            go(&mut w, 1, beasts, [x, 9_000], true);
        }
        until(&mut w, 600, |w| alive(w, squad) == 0);
        w.step();
        assert_eq!(w.structures()[0].garrison, None);
        assert_eq!(w.structures()[0].health, Fx::from_int(400));
    }

    #[test]
    fn claws_that_break_walls_go_for_those_and_not_for_who_is_behind() {
        let strong = DATA.replacen(
            r#""damage": 40, "penetration": 25, "moving_percent": 100, "melee": true"#,
            r#""damage": 40, "penetration": 50, "moving_percent": 100, "melee": true"#,
            1,
        );
        assert_ne!(strong, DATA);
        let mut w = World::new(GameData::from_json(&strong).unwrap(), Terrain::flat(128), 1);
        let id = hut(&mut w, [6_000, 6_000]);
        let inside = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, inside, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 8_000]);
        attack(&mut w, 1, beasts, inside);
        until(&mut w, 200, |w| {
            w.structures()[0].health < Fx::from_int(400)
        });
        until(&mut w, 400, |w| w.structures().is_empty());
        assert!(alive(&w, inside) > 0, "the walls went before the people");
    }

    #[test]
    fn blades_do_not_reach_those_who_hover_and_nobody_runs_at_them() {
        let mut w = aloft();
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 6_000]);
        let drones = spawn(&mut w, 0, "drones", [6_000, 6_400]);
        // They have to turn first, and somebody falls before they are off.
        let stay = |e: &Entity| (e.pos - Vec2::from_cm([6_000, 6_000])).length();
        for _ in 0..100 {
            w.step();
            let mut pack = w.entities().iter().filter(|e| e.unit == beasts);
            assert!(pack.all(|e| e.target.is_none() && stay(e) < Fx::from_int(6)));
        }
        assert_eq!(alive(&w, drones), 3);
        // On their way they leave them alone as well, and get where they were sent.
        let mut w = aloft();
        let beasts = spawn(&mut w, 1, "beasts", [6_000, 2_000]);
        spawn(&mut w, 0, "drones", [6_300, 5_000]);
        go(&mut w, 1, beasts, [6_000, 10_000], true);
        until(&mut w, 260, |w| w.unit_is_idle(beasts));
    }

    #[test]
    fn shells_burst_below_those_who_hover_and_nobody_lobs_any_at_them() {
        let mut w = aloft();
        spawn(&mut w, 0, "mortars", [6_000, 2_000]);
        let drones = spawn(&mut w, 1, "drones", [6_000, 8_000]);
        let launched = |w: &World| {
            let mut events = w.events().iter();
            events.any(|e| matches!(e, crate::world::Event::Launch { .. }))
        };
        for _ in 0..200 {
            w.step();
            assert!(!launched(&w));
        }
        // Some fall on people right below them.
        let squad = spawn(&mut w, 1, "moles", [6_000, 8_000]);
        until(&mut w, 600, |w| alive(w, squad) == 0);
        let whole = w.data.unit(w.data.find_unit("drones").unwrap()).health;
        let mut left = w.entities().iter().filter(|e| e.unit == drones);
        assert!(left.all(|e| e.health == whole));
        assert_eq!(alive(&w, drones), 3);
    }

    /// How many of four people in front of a hammer are left after the first blow, and
    /// after some more. A truck of its own side stands right beside them.
    fn hammered(ground: Terrain) -> [usize; 2] {
        let data = GameData::from_json(&with_drones()).unwrap();
        let mut w = World::new(data, ground, 1);
        spawn(&mut w, 0, "stomper", [6_000, 5_300]);
        let truck = spawn(&mut w, 0, "truck", [6_000, 6_250]);
        let people = [5_900, 6_100].map(|x| spawn(&mut w, 1, "moles", [x, 6_000]));
        let health = |w: &World| {
            w.entities()
                .iter()
                .find(|e| e.unit == truck)
                .unwrap()
                .health
        };
        let whole = health(&w);
        let left = |w: &World| people.iter().map(|&unit| alive(w, unit)).sum();
        let struck = |w: &World| {
            let mut events = w.events().iter();
            events.any(|e| matches!(e, crate::world::Event::Blast { .. }))
        };
        until(&mut w, 150, struck);
        let first = left(&w);
        run(&mut w, 150);
        assert_eq!(health(&w), whole, "it spares its own side");
        [first, left(&w)]
    }

    #[test]
    fn whoever_hovers_is_as_high_above_a_trench_as_beside_it() {
        let mut w = aloft();
        spawn(&mut w, 0, "drones", [6_000, 6_000]);
        let [_, z] = w.entities[0].pos.to_cm();
        w.terrain.dig_trench(&[[4_000, z], [8_000, z]]);
        w.step();
        let below = |e: &&Entity| w.cover.ground_cm(&w.terrain, e.pos) < -100;
        let over: Vec<&Entity> = w.entities.iter().filter(below).collect();
        assert!(!over.is_empty());
        assert!(over.iter().all(|e| w.eyes(e).1 == 300));
    }

    #[test]
    fn a_hammer_hits_everybody_around_the_spot() {
        let [first, later] = hammered(Terrain::flat(128));
        assert!(first < 3 && later == 0, "{first} {later}");
    }

    #[test]
    fn a_hammer_reaches_into_a_trench_from_its_edge() {
        let mut ground = Terrain::flat(128);
        ground.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        let [first, later] = hammered(ground);
        assert!(first < 3 && later == 0, "{first} {later}");
    }

    #[test]
    fn nobody_in_a_trench_ducks_from_a_hammer_that_hits_its_rim() {
        let mut w = World::new(
            GameData::from_json(&with_drones()).unwrap(),
            Terrain::flat(128),
            1,
        );
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        spawn(&mut w, 1, "squad", [6_000, 6_000]);
        let stomper = usize::from(spawn(&mut w, 0, "stomper", [6_000, 5_300]).0);
        run(&mut w, 60);
        let below = |e: &&Entity| w.cover.ground_cm(&w.terrain, e.pos) < -100;
        let someone = w.entities.iter().find(below).unwrap().pos;
        let rim = someone + Vec2::from_cm([0, -250]);
        assert!(w.cover.ground_cm(&w.terrain, rim) >= 0);
        let weapon = w.data.weapons().iter().position(|one| one.name == "mallet");
        let weapon = weapon.unwrap() as crate::weapon::WeaponId;
        let shipped = w.data.weapon(weapon).blast.unwrap();
        let hurt = |w: &mut World, cover_percent: i32| {
            let blast = crate::weapon::Blast {
                cover_percent,
                ..shipped
            };
            let mut harm = crate::world::combat::Harm::default();
            let burst = crate::world::combat::Burst {
                weapon,
                blast,
                from: rim,
                at: rim,
                high: false,
            };
            w.go_off(burst, Some(stomper), &mut harm);
            harm.wounds
                .iter()
                .map(|&(_, health, _)| health)
                .sum::<i32>()
        };
        let [bare, ducked] = [shipped.cover_percent, 100].map(|percent| hurt(&mut w, percent));
        assert!(bare > 0 && ducked < bare / 2, "{bare} {ducked}");
    }

    #[test]
    fn a_hammer_breaks_the_walls_before_it_hits_those_inside() {
        let strong = with_drones().replacen(
            r#""damage": 150, "penetration": 40"#,
            r#""damage": 150, "penetration": 60"#,
            1,
        );
        let mut w = World::new(GameData::from_json(&strong).unwrap(), Terrain::flat(128), 1);
        let id = hut(&mut w, [6_000, 6_000]);
        let inside = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, inside, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        let stomper = spawn(&mut w, 1, "stomper", [6_000, 8_000]);
        attack(&mut w, 1, stomper, inside);
        until(&mut w, 600, |w| {
            w.structures()[0].health < Fx::from_int(200)
        });
        assert_eq!(alive(&w, inside), 4);
        until(&mut w, 600, |w| w.structures().is_empty());
    }

    #[test]
    fn a_slinger_throws_over_its_own_and_over_sandbags_and_does_not_run_at_anybody() {
        let data = GameData::from_json(crate::testing::SHIPPED).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        // As high as sandbags, a few metres in front of the soldiers.
        for x in 50..70 {
            w.terrain.build_wall(x, 73, 100);
        }
        let slinger = spawn(&mut w, 1, "slinger", [6_000, 3_000]);
        let from = w.entities[0].pos;
        spawn(&mut w, 1, "carver_pack", [6_000, 3_800]);
        let squad = spawn(&mut w, 0, "machine_gun_squad", [6_000, 8_000]);
        let threw = |w: &World| {
            let mut events = w.events().iter();
            events.any(|e| match e {
                crate::world::Event::Shot { by, .. } => {
                    let by = w.entities.iter().find(|e| e.id == *by);
                    by.is_some_and(|e| e.unit == slinger)
                }
                _ => false,
            })
        };
        w.step();
        assert_eq!(alive(&w, squad), 3);
        until(&mut w, 100, threw);
        run(&mut w, 200);
        let at = w.entities.iter().find(|e| e.unit == slinger).unwrap().pos;
        assert!((at - from).length() < Fx::from_int(3), "{at:?}");
    }

    #[test]
    fn a_heavy_blow_is_for_those_who_are_worth_it() {
        let heavy = DATA.replacen(
            r#""damage": 40, "penetration": 25, "moving_percent": 100, "melee": true"#,
            r#""damage": 400, "penetration": 50, "moving_percent": 100, "melee": true"#,
            1,
        );
        assert_ne!(heavy, DATA);
        let whom = |data: &str, tank: [i32; 2]| {
            let mut w = World::new(GameData::from_json(data).unwrap(), Terrain::flat(128), 1);
            let beasts = spawn(&mut w, 1, "beasts", [6_000, 6_000]);
            let squad = spawn(&mut w, 0, "squad", [6_000, 5_300]);
            spawn(&mut w, 0, "tank", tank);
            w.step();
            let target = w
                .entities()
                .iter()
                .find(|e| e.unit == beasts)
                .unwrap()
                .target;
            let target = w.entities().iter().find(|e| Some(e.id) == target).unwrap();
            if target.unit == squad {
                "squad"
            } else {
                "tank"
            }
        };
        assert_eq!(
            whom(&heavy, [6_000, 7_300]),
            "tank",
            "a little further away"
        );
        assert_eq!(whom(&heavy, [6_000, 8_000]), "squad", "much further away");
        // Light blows are never too much for anybody.
        let light = heavy.replacen(r#""damage": 400"#, r#""damage": 40"#, 1);
        assert_eq!(whom(&light, [6_000, 7_300]), "squad");
    }

    #[test]
    fn a_squad_storms_a_structure_from_behind() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let inside = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, inside, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        let squad = spawn(&mut w, 1, "squad", [6_000, 10_000]);
        attack(&mut w, 1, squad, inside);
        until(&mut w, 900, |w| alive(w, inside) == 0);
        assert!(alive(&w, squad) > 0);
    }

    #[test]
    fn a_tank_stays_away_and_breaks_the_walls() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let inside = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, inside, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        let tank = spawn(&mut w, 1, "tank", [6_000, 10_500]);
        attack(&mut w, 1, tank, inside);
        until(&mut w, 900, |w| w.structures().is_empty());
        let tank = w.entities().iter().find(|e| e.unit == tank).unwrap();
        assert!((tank.pos - Vec2::from_cm([6_000, 6_000])).length() > Fx::from_int(20));
    }
}
