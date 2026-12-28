//! Tearing enemy structures down, during a match. Whoever has nobody to shoot at
//! shoots at one in range, if their weapon does anything to it. Those who are
//! told to go up to it, and fight whoever they meet on the way.

use super::combat::{Harm, WALL_CM};
use super::{Entity, Event, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::{Structure, StructureId, StructureKindId};
use crate::weapon::Weapon;
use alloc::vec::Vec;

/// How often everybody looks for a better one.
const LOOK_TICKS: u32 = 10;
/// Those with claws and the like stand this far from the walls.
const OUTSIDE_CM: i32 = 80;
/// How often someone who is not there by now sets off again.
const AGAIN_TICKS: u32 = 20;
/// Those who can do nothing to the walls stay this far from them, out of the
/// way of shells.
const CLEAR_CM: i32 = 1_500;
/// Those who are too close for their weapon go this much further away.
const ROOM_CM: i32 = 800;
/// Walls are aimed at this high up, if they are that high.
const CHEST_CM: i32 = 150;

impl World {
    /// Sends units to tear a structure down. If some of them can do nothing to
    /// it, those go along and fight whoever they meet.
    pub(super) fn order_razing(
        &mut self,
        player: PlayerId,
        ids: &[UnitId],
        id: StructureId,
        queue: bool,
    ) -> bool {
        let there = self.structure_or_ruin(id).filter(|s| s.owner != player);
        let Some((kind, site)) = there.map(|s| (s.kind, s.site)) else {
            return false;
        };
        let units = self.obeying(player, ids);
        let (able, others): (Vec<usize>, Vec<usize>) =
            units.into_iter().partition(|&i| self.can_raze(i, kind));
        if able.is_empty() || self.skirmish.0.is_none() {
            return false;
        }
        self.give(&able, queue, |_| Order::Raze { structure: id });
        if !others.is_empty() {
            let from = self.middle_of(&others, |i| self.position(i, queue));
            let def = self.data.structure(kind);
            let near = self.clamp_to_map(site.edge(def, from, Fx::from_cm(CLEAR_CM)));
            self.order_move(&others, near, None, queue, true, false);
        }
        true
    }

    /// Whether anybody in a unit has something that goes through these walls.
    fn can_raze(&self, unit: usize, kind: StructureKindId) -> bool {
        self.kind_can_raze(self.units[unit].kind, kind)
    }

    /// The same for a kind of unit.
    pub fn kind_can_raze(&self, unit: UnitKindId, kind: StructureKindId) -> bool {
        let armour = self.data.structure(kind).armour;
        let weapons = &self.data.unit(unit).weapons;
        weapons
            .iter()
            .any(|&w| self.data.weapon(w).effect_on_walls(armour) > 0)
    }

    /// Whether a unit has to go right up to the walls, because nothing else that
    /// it has does anything to them.
    fn lays_hands_on(&self, unit: usize, kind: StructureKindId) -> bool {
        let armour = self.data.structure(kind).armour;
        let weapons = &self.data.unit(self.units[unit].kind).weapons;
        let far = weapons.iter().map(|&w| self.data.weapon(w));
        !far.into_iter()
            .any(|w| !w.melee && w.effect_on_walls(armour) > 0)
    }

    /// The structure that a unit is told to tear down now.
    fn told_to_raze(&self, unit: usize) -> Option<StructureId> {
        match self.units[unit].orders.front() {
            Some(&Order::Raze { structure }) => Some(structure),
            _ => None,
        }
    }

    /// Where a unit goes to tear a structure down, and whether that is right at
    /// the walls.
    pub(super) fn way_to_raze(
        &self,
        unit: usize,
        id: StructureId,
        from: Vec2,
    ) -> Option<(Vec2, bool)> {
        let s = self.structure_or_ruin(id)?;
        let kind = self.data.structure(s.kind);
        let edge = s.site.edge(kind, from, Fx::from_int(1));
        let weapons = &self.data.unit(self.units[unit].kind).weapons;
        let least = weapons.iter().map(|&w| self.data.weapon(w).min_range).max();
        let least = least.unwrap_or(Fx::ZERO);
        let away = from - s.site.at;
        if least > Fx::ZERO && away.length() < least {
            let back = away.with_length(least + Fx::from_cm(ROOM_CM));
            return Some((self.clamp_to_map(s.site.at + back), false));
        }
        Some((edge, self.lays_hands_on(unit, s.kind)))
    }

    /// Whether a unit is close enough to what it is told to tear down, so that it
    /// can stay where it is: half of those are who can do anything from afar.
    pub(super) fn has_come_to_raze(&self, unit: usize) -> bool {
        let Some(id) = self.told_to_raze(unit) else {
            return false;
        };
        let Some(s) = self.structure(id) else {
            return false;
        };
        let armour = self.data.structure(s.kind).armour;
        let members = self.units[unit].members.iter();
        let members = members.map(|&m| &self.entities[self.index_of(m)]);
        let useful = members.filter(|e| {
            let weapon = self.weapon_of(e);
            weapon.is_some_and(|w| !w.melee && w.effect_on_walls(armour) > 0)
        });
        let (all, there) = useful.fold((0, 0), |(all, there), e| {
            (all + 1, there + i32::from(e.wall.0 == Some(id)))
        });
        all > 0 && there * 2 >= all
    }

    /// Whether there is nothing left of what a unit was to tear down, as far as
    /// its side knows.
    pub(super) fn is_razed(&self, unit: usize, id: StructureId) -> bool {
        match self.structure(id) {
            Some(s) => !is_there(s),
            None => self.has_found_out(unit, id),
        }
    }

    /// Those who have to go right up to the walls and are not there set off
    /// again, once there is room.
    pub(super) fn close_in(&mut self) {
        if self.skirmish.0.is_none() {
            return;
        }
        for i in 0..self.units.len() {
            let s = self.told_to_raze(i).and_then(|id| self.structure(id));
            let Some((site, kind)) = s.map(|s| (s.site, s.kind)) else {
                continue;
            };
            if self.units[i].halted || !self.lays_hands_on(i, kind) {
                continue;
            }
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                let def = self.data.structure(kind);
                let me = &self.entities[e];
                let lost = me.goal.is_none() && me.wall.0.is_none() && !me.is_left_behind();
                if lost && (self.tick + me.id.0).is_multiple_of(AGAIN_TICKS) {
                    let edge = site.edge(def, me.pos, Fx::from_cm(OUTSIDE_CM));
                    self.entities[e].head_for(Some(edge));
                }
            }
        }
    }

    /// Everybody who has nobody to shoot at looks for a wall.
    pub(super) fn look_for_walls(&mut self) {
        if self.skirmish.0.is_none() {
            return;
        }
        for i in 0..self.entities.len() {
            let me = &self.entities[i];
            let before = me.wall.0;
            let free = me.target.is_none()
                && me.berth.is_none()
                && !me.is_working()
                && self.place_to_hit(me).is_none();
            let now = match self.weapon_of(me).filter(|_| free) {
                None => None,
                Some(weapon) if (self.tick + me.id.0).is_multiple_of(LOOK_TICKS) => {
                    self.choose_wall(me, weapon)
                }
                Some(weapon) => before.filter(|&id| {
                    let s = self.structure(id);
                    s.is_some_and(|s| is_there(s) && self.wall_in_range(me, weapon, s))
                }),
            };
            if now != before {
                self.entities[i].wall = Added(now);
                self.entities[i].burst = 0;
            }
        }
    }

    /// The one that it was told to tear down, or else the nearest.
    fn choose_wall(&self, me: &Entity, weapon: &Weapon) -> Option<StructureId> {
        let told = self.told_to_raze(usize::from(me.unit.0));
        let all = self.structures.iter();
        let near = all.filter(|s| self.wall_in_range(me, weapon, s) && self.can_strike(me, s));
        let nearest = near.min_by_key(|s| {
            let distance = s.site.distance(self.data.structure(s.kind), me.pos);
            (told != Some(s.id), distance, s.id)
        });
        nearest.map(|s| s.id)
    }

    fn wall_in_range(&self, me: &Entity, weapon: &Weapon, s: &Structure) -> bool {
        let distance = s.site.distance(self.data.structure(s.kind), me.pos);
        distance <= weapon.range
            && (weapon.min_range == Fx::ZERO
                || (self.aim_at_wall(me, weapon, s) - me.pos).length() >= weapon.min_range)
    }

    /// Where someone hits it.
    fn aim_at_wall(&self, me: &Entity, weapon: &Weapon, s: &Structure) -> Vec2 {
        let out = if weapon.melee { 0 } else { WALL_CM };
        match weapon.lob {
            Some(_) => s.site.at,
            None => {
                let kind = self.data.structure(s.kind);
                s.site.edge(kind, me.pos, Fx::from_cm(out))
            }
        }
    }

    /// Whether a structure is an enemy's, and someone in range could do something
    /// to it now.
    fn can_strike(&self, me: &Entity, s: &Structure) -> bool {
        let owner = self.units[usize::from(me.unit.0)].owner;
        let Some(weapon) = self.weapon_of(me) else {
            return false;
        };
        let kind = self.data.structure(s.kind);
        let ours = |unit: UnitId| self.units[usize::from(unit.0)].owner == owner;
        if s.owner == owner
            || s.garrison.is_some_and(ours)
            || !is_there(s)
            || weapon.effect_on_walls(kind.armour) == 0
        {
            return false;
        }
        if weapon.melee {
            return true;
        }
        let at = self.aim_at_wall(me, weapon, s);
        let open = match weapon.lob {
            // Somebody has to see where it comes down, unless they are told.
            Some(_) => {
                self.told_to_raze(usize::from(me.unit.0)) == Some(s.id)
                    || !self.has_fog()
                    || self.is_looked_at(&self.lookouts(owner), at)
            }
            None => {
                let up = kind.height_cm.min(CHEST_CM);
                self.is_clear(self.eyes(me), (at, s.floor_cm + up))
            }
        };
        let margin = weapon.lob.map_or(Fx::ZERO, |l| l.scatter / Fx::from_int(2));
        let danger = weapon.blast.map(|blast| blast.radius + margin);
        open && danger.is_none_or(|danger| {
            let own = |e: &&Entity| self.units[usize::from(e.unit.0)].owner == owner;
            let mut own = self.entities.iter().filter(own);
            !own.any(|e| (e.pos - at).length() < danger)
        })
    }

    /// The point on a wall that someone aims at.
    pub(super) fn wall_to_hit(&self, me: &Entity) -> Option<Vec2> {
        let s = self.structure(me.wall.0?)?;
        Some(self.aim_at_wall(me, self.weapon_of(me)?, s))
    }

    /// Whether someone may shoot at their wall now.
    pub(super) fn may_strike(&self, me: &Entity) -> bool {
        let s = me.wall.0.and_then(|id| self.structure(id));
        s.is_some_and(|s| self.can_strike(me, s))
    }

    /// Nobody misses a wall, except for those who fire over everything.
    pub(super) fn fire_at_wall(&mut self, i: usize, weapon: &Weapon, harm: &mut Harm) {
        let me = &self.entities[i];
        let (Some(at), Some(id)) = (self.wall_to_hit(me), me.wall.0) else {
            return;
        };
        let (by, from, unit) = (me.id, me.pos, usize::from(me.unit.0));
        let with = me.weapon.expect("it is firing one");
        if let Some(lob) = weapon.lob {
            let spread = self.spread_of(me, lob, (at - from).length() / weapon.range);
            let off = self.scatter(spread);
            self.launch(i, lob, at, self.clamp_to_map(at + off));
            return;
        }
        self.events.push(Event::Shot {
            by,
            weapon: with,
            from,
            to: at,
            hit: true,
            weak: None,
        });
        if let Some(blast) = weapon.blast {
            self.go_off(with, blast, Some(unit), from, at, harm);
            return;
        }
        let armour = self
            .structure(id)
            .map(|s| self.data.structure(s.kind).armour);
        let damage = armour.map_or(0, |armour| weapon.harm_to_walls(armour));
        harm.strike(id, damage, Some(unit));
    }
}

/// Whether there is more of it than a plan.
fn is_there(s: &Structure) -> bool {
    s.finished || s.health > Fx::ZERO
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::Terrain;
    use crate::testing::battle::*;
    use crate::testing::matches::{ME, THEM, begun, build, data_with, place, raze, scenario};
    use crate::world::Event;
    use alloc::vec;
    use alloc::vec::Vec;

    /// A match without the units that each side begins with.
    fn empty() -> World {
        let mut w = begun();
        let all: Vec<UnitId> = w.units().iter().map(|u| u.id).collect();
        for unit in all {
            w.kill(unit);
        }
        w
    }

    fn health(w: &World, id: StructureId) -> i32 {
        let s = w.structures().iter().find(|s| s.id == id);
        s.map_or(0, |s| s.health.to_cm() / 100)
    }

    fn away(w: &World, unit: UnitId, id: StructureId) -> Fx {
        let s = w.structure(id).unwrap();
        let of = |e: &&crate::world::Entity| e.unit == unit;
        let all = w.entities().iter().filter(of);
        let distance = all.map(|e| s.site.distance(w.data().structure(s.kind), e.pos));
        distance.min().unwrap()
    }

    /// Where a structure of theirs is in these tests.
    const PLACE: [i32; 2] = [6_400, 4_000];

    #[test]
    fn a_tank_stops_in_range_and_shoots_until_it_falls() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let tank = spawn(&mut w, 0, "tank", [6_400, 11_000]);
        assert!(raze(&mut w, tank, shed));
        until(&mut w, 400, |w| health(w, shed) < 400);
        assert!(away(&w, tank, shed) > Fx::from_int(40));
        until(&mut w, 800, |w| health(w, shed) == 0);
        assert!(w.structures().iter().all(|s| s.id != shed));
        run(&mut w, 2);
        assert!(w.unit_is_idle(tank));
    }

    #[test]
    fn a_weapon_against_people_needs_longer_for_walls() {
        let seconds = |percent: i32| {
            let rifle = r#""rifle": {"#;
            assert!(data_with("").contains(rifle));
            let less = alloc::format!(r#"{rifle} "walls_percent": {percent},"#);
            let data = GameData::from_json(&data_with("").replace(rifle, &less)).unwrap();
            let mut w = scenario().build(&data, 1).unwrap();
            let burrow = place(&mut w, THEM, "burrow", PLACE);
            let squad = spawn(&mut w, 0, "squad", [6_400, 8_000]);
            assert_eq!(raze(&mut w, squad, burrow), percent > 0);
            (0..100).find(|_| {
                run(&mut w, 20);
                health(&w, burrow) == 0
            })
        };
        let (quick, slow) = (seconds(100).unwrap(), seconds(20).unwrap());
        assert!(slow > 2 * quick, "{quick} {slow}");
        assert_eq!(seconds(0), None);
    }

    #[test]
    fn those_with_claws_go_up_to_the_walls_all_round() {
        let mut w = empty();
        // Claws go through 25, and this has 20.
        let keep = place(&mut w, ME, "keep", [3_000, 9_000]);
        let beasts = spawn(&mut w, 1, "beasts", [3_000, 5_000]);
        assert!(raze(&mut w, beasts, keep));
        until(&mut w, 400, |w| health(w, keep) < 1_000);
        run(&mut w, 60);
        let busy = w.entities().iter().filter(|e| e.wall.0 == Some(keep));
        assert_eq!(busy.count(), 6);
        until(&mut w, 1_000, |w| health(w, keep) == 0);
        run(&mut w, 2);
        assert!(w.unit_is_idle(beasts));
    }

    #[test]
    fn many_at_once_all_find_something_to_do_or_wait() {
        let mut w = empty();
        let keep = place(&mut w, ME, "keep", [3_000, 9_000]);
        let packs: Vec<UnitId> = (0..8)
            .map(|k| spawn(&mut w, 1, "beasts", [1_000 + k * 600, 5_000]))
            .collect();
        for &pack in &packs {
            assert!(raze(&mut w, pack, keep));
        }
        let mut busy = 0;
        until(&mut w.clone(), 400, |w| health(w, keep) == 0);
        while health(&w, keep) > 0 {
            run(&mut w, 1);
            let there = w.entities().iter().filter(|e| e.wall.0 == Some(keep));
            busy = busy.max(there.count());
        }
        assert!(busy > 18, "{busy}");
        run(&mut w, 2);
        assert!(packs.iter().all(|&pack| w.unit_is_idle(pack)));
    }

    #[test]
    fn mortars_shell_it_from_afar() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let mortars = spawn(&mut w, 0, "mortars", [6_400, 12_000]);
        assert!(raze(&mut w, mortars, shed));
        // The shed has armour of 40, and a shell goes through 25.
        until(&mut w, 1_200, |w| health(w, shed) < 380);
        assert!(away(&w, mortars, shed) > Fx::from_int(20));
    }

    #[test]
    fn mortars_that_are_too_close_go_back_first() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let mortars = spawn(&mut w, 0, "mortars", [6_400, 4_800]);
        assert!(raze(&mut w, mortars, shed));
        until(&mut w, 1_200, |w| health(w, shed) < 380);
    }

    #[test]
    fn who_can_do_nothing_to_it_goes_along_or_refuses() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let squad = spawn(&mut w, 0, "squad", [5_000, 11_000]);
        assert!(!raze(&mut w, squad, shed), "rifles go through 8");
        assert!(w.unit_is_idle(squad));
        let tank = spawn(&mut w, 0, "tank", [6_400, 11_000]);
        let both = Action::Raze {
            units: vec![squad, tank],
            structure: shed,
            queue: false,
        };
        assert!(w.apply(ME, &both));
        run(&mut w, 200);
        assert!(!w.unit_is_idle(squad));
        until(&mut w, 1_200, |w| health(w, shed) == 0);
        let away = away_from(&w, squad, PLACE);
        assert!(
            away > Fx::from_int(10) && away < Fx::from_int(30),
            "{away:?}"
        );
    }

    fn away_from(w: &World, unit: UnitId, at: [i32; 2]) -> Fx {
        let mut all = w.entities().iter().filter(|e| e.unit == unit);
        (all.next().unwrap().pos - Vec2::from_cm(at)).length()
    }

    #[test]
    fn nobody_tears_down_what_is_their_own_or_not_there() {
        let mut w = empty();
        let mine = place(&mut w, ME, "shed", PLACE);
        let tank = spawn(&mut w, 0, "tank", [6_400, 11_000]);
        assert!(!raze(&mut w, tank, mine));
        assert!(!raze(&mut w, tank, StructureId(77)));
        run(&mut w, 200);
        assert_eq!(health(&w, mine), 400);
    }

    #[test]
    fn people_come_first() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let tank = spawn(&mut w, 0, "tank", [6_400, 9_000]);
        let enemy = spawn(&mut w, 1, "truck", [5_000, 5_000]);
        assert!(raze(&mut w, tank, shed));
        until(&mut w, 1_500, |w| {
            assert_eq!(health(w, shed), 400);
            alive(w, enemy) == 0
        });
        until(&mut w, 800, |w| health(w, shed) == 0);
    }

    #[test]
    fn those_with_claws_deal_with_defenders_and_go_on() {
        let mut w = empty();
        let keep = place(&mut w, ME, "keep", [3_000, 9_000]);
        let packs = [2_000, 4_000].map(|x| spawn(&mut w, 1, "beasts", [x, 5_000]));
        for pack in packs {
            assert!(raze(&mut w, pack, keep));
        }
        let squad = spawn(&mut w, 0, "squad", [4_500, 9_000]);
        until(&mut w, 600, |w| alive(w, squad) == 0);
        until(&mut w, 1_200, |w| health(w, keep) == 0);
    }

    #[test]
    fn whoever_is_idle_in_range_shoots_at_it_too_but_only_in_a_match() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        spawn(&mut w, 0, "tank", [6_400, 9_000]);
        run(&mut w, 300);
        assert!(health(&w, shed) < 400);

        let data = GameData::from_json(&data_with("")).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        let shed = place(&mut w, THEM, "shed", PLACE);
        let tank = spawn(&mut w, 0, "tank", [6_400, 9_000]);
        run(&mut w, 300);
        assert_eq!(health(&w, shed), 400);
        assert!(!raze(&mut w, tank, shed));
    }

    #[test]
    fn nobody_shoots_through_a_hill_at_it() {
        let mut hidden = scenario();
        hidden.fog = true;
        let mut w = build(&hidden);
        for unit in w.units().iter().map(|u| u.id).collect::<Vec<_>>() {
            w.kill(unit);
        }
        for x in 0..128 {
            w.terrain.build_wall(x, 70, 900);
        }
        let shed = place(&mut w, THEM, "shed", PLACE);
        spawn(&mut w, 0, "tank", [6_400, 9_000]);
        run(&mut w, 200);
        assert_eq!(health(&w, shed), 400);
        // Nor does a mortar while nobody on their side sees it.
        spawn(&mut w, 0, "mortars", [6_400, 10_000]);
        run(&mut w, 300);
        assert_eq!(health(&w, shed), 400);
    }

    #[test]
    fn what_is_only_planned_is_left_alone() {
        let mut w = begun();
        w.declare_truce();
        let mother = crate::testing::matches::unit(&w, THEM, "mother");
        let place = [9_800, 5_000];
        assert!(crate::testing::matches::build_at(
            &mut w, THEM, mother, "burrow", place
        ));
        let burrow = w.structures().last().unwrap().id;
        w.kill(mother);
        w.truce = false;
        spawn(&mut w, 0, "tank", [9_800, 9_000]);
        let mut shots = 0;
        for _ in 0..200 {
            w.step();
            let shot = |e: &&Event| matches!(e, Event::Shot { .. });
            shots += w.events().iter().filter(shot).count();
        }
        assert_eq!(shots, 0);
        assert!(w.structure(burrow).is_some());
    }

    #[test]
    fn the_next_order_follows() {
        let mut w = empty();
        let shed = place(&mut w, THEM, "shed", PLACE);
        let tank = spawn(&mut w, 0, "tank", [6_400, 9_000]);
        assert!(raze(&mut w, tank, shed));
        let then = Action::Move {
            units: vec![tank],
            to_cm: [2_000, 9_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(ME, &then));
        until(&mut w, 1_500, |w| w.unit_is_idle(tank));
        assert_eq!(health(&w, shed), 0);
        assert!(away_from(&w, tank, [2_000, 9_000]) < Fx::from_int(3));
    }
}
