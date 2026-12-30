//! Squads inside structures: how they get in and out, and what they do there.
//!
//! Someone inside stands at a port, as if just in front of the wall. That is
//! where their shots come from and where they can be hit. They take up no room
//! and do not move. A companion needs no port. It stands in the middle, where
//! nothing reaches it as long as the walls stand.

use super::{Entity, Order, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::{Structure, StructureId, StructureKind};
use alloc::vec::Vec;

/// One person at a time goes through a door, and takes this long.
const DOOR_TICKS: u32 = 5;
/// Close enough to go in.
const AT_DOOR_CM: i32 = 150;
/// How often someone who is not at the door by now sets off again.
const AGAIN_TICKS: u32 = 20;

/// Someone's place inside a structure.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Berth {
    pub structure: StructureId,
    pub port: Added<u8>,
}

impl Entity {
    /// Whether it is inside a structure and away from the ports.
    pub(super) fn is_stowed(&self) -> bool {
        self.berth.is_some_and(|berth| berth.port.0.is_none())
    }
}

impl World {
    /// The structure that someone is inside.
    pub(super) fn host_of(&self, e: &Entity) -> Option<(&Structure, &StructureKind)> {
        let s = self.structure(e.berth?.structure)?;
        Some((s, self.data.structure(s.kind)))
    }

    /// The structure that a unit has members in.
    pub(super) fn garrisoned(&self, unit: usize) -> Option<(&Structure, &StructureKind)> {
        let members = self.units[unit].members.iter();
        let mut members = members.map(|&m| &self.entities[self.index_of(m)]);
        // Those who clear it are only passing through.
        members.find_map(|e| self.host_of(e).filter(|_| !e.is_raider() && !e.is_below()))
    }

    /// Whether a unit can go into a structure now.
    pub(crate) fn can_enter(&self, unit: usize, id: StructureId) -> bool {
        let own = self.units[unit].id;
        self.structure(id).is_some_and(|s| {
            s.finished
                && s.garrison.is_none_or(|g| g == own)
                && !self.is_raided(id, unit)
                && self.fits_into(unit, s)
        })
    }

    /// Whether a unit is of a kind that goes into structures, and small enough.
    pub(super) fn fits_into(&self, unit: usize, s: &Structure) -> bool {
        let unit = &self.units[unit];
        self.data.unit(unit.kind).can_garrison
            && self.people(unit).len() <= self.data.structure(s.kind).room()
    }

    /// Whether everybody is inside who can get there.
    pub(super) fn is_all_inside(&self, unit: usize, id: StructureId) -> bool {
        let inside = |e: &Entity| e.berth.is_some_and(|b| b.structure == id) && !e.is_raider();
        let mut members = self.units[unit].members.iter();
        members.all(|&m| {
            let e = &self.entities[self.index_of(m)];
            inside(e) || e.is_left_behind()
        })
    }

    /// Which way the port of someone inside points.
    pub(super) fn slit_of(&self, e: &Entity) -> Option<Vec2> {
        let (s, kind) = self.host_of(e)?;
        Some(s.site.port(kind, usize::from(e.berth?.port.0?)).1)
    }

    /// Whether someone at a port can see and hit things in this direction.
    pub(super) fn faces(&self, e: &Entity, way: Vec2) -> bool {
        let (Some((_, kind)), Some(slit)) = (self.host_of(e), self.slit_of(e)) else {
            return true;
        };
        kind.in_arc(slit, way)
    }

    /// The same person at another port.
    pub(super) fn moved_to_port(&self, e: &Entity, port: u8) -> Entity {
        let mut moved = e.clone();
        if let Some((s, kind)) = self.host_of(e) {
            (moved.pos, moved.facing) = s.site.port(kind, usize::from(port));
            moved.berth = Some(Berth {
                structure: s.id,
                port: Added(Some(port)),
            });
            (moved.set_up, moved.aim, moved.burst) = (0, Vec2::ZERO, 0);
        }
        moved
    }

    /// The ports of the structure that someone is in where nobody is.
    pub(super) fn free_ports(&self, e: &Entity) -> impl Iterator<Item = u8> {
        let room = self.host_of(e).map_or(0, |(_, kind)| kind.room());
        let unit = &self.units[usize::from(e.unit.0)];
        (0..room as u8).filter(move |&port| {
            let taken = |m: &super::EntityId| {
                let berth = self.entities[self.index_of(*m)].berth;
                berth.is_some_and(|b| b.port.0 == Some(port))
            };
            !unit.members.iter().any(taken)
        })
    }

    /// Lets people through the doors, in and out.
    pub(super) fn use_doors(&mut self) {
        for at in 0..self.structures.len() {
            let id = self.structures[at].id;
            if let Some(unit) = self.structures[at].garrison {
                let unit = usize::from(unit.0);
                let going = match self.units[unit].orders.front() {
                    Some(
                        Order::Move { .. }
                        | Order::Dig { .. }
                        | Order::Build { .. }
                        | Order::Guard { .. }
                        | Order::FallBack { .. }
                        | Order::Mend { .. }
                        | Order::Raze { .. }
                        | Order::Pass { .. },
                    ) => true,
                    Some(&Order::Enter { structure, .. }) => structure != id,
                    Some(Order::Attack { .. } | Order::FireAt { .. } | Order::Throw { .. })
                    | None => false,
                };
                if going {
                    self.let_out(at, unit);
                }
                if self.garrisoned(unit).is_none_or(|(s, _)| s.id != id) {
                    self.structures[at].garrison = None;
                    self.structure_changes += 1;
                }
            }
            for unit in 0..self.units.len() {
                let entering = match self.units[unit].orders.front() {
                    Some(&Order::Enter { structure, .. }) => structure == id,
                    None => self.comes_in_later(at, unit),
                    _ => false,
                };
                if entering && self.can_enter(unit, id) {
                    self.let_in(at, unit);
                }
            }
        }
    }

    fn let_out(&mut self, at: usize, unit: usize) {
        let s = &self.structures[at];
        if self.tick < s.door_from {
            return;
        }
        let kind = self.data.structure(s.kind);
        let Some((door, facing)) = s.site.door(kind) else {
            return;
        };
        let members = self.units[unit].members.iter().map(|&m| self.index_of(m));
        let inside = |&e: &usize| {
            let e = &self.entities[e];
            e.berth.is_some_and(|b| b.structure == s.id) && !e.is_raider()
        };
        let mut members = members.filter(inside);
        // They leave together, once their gun is packed up.
        if members.clone().any(|e| self.entities[e].set_up > 0) {
            return;
        }
        let Some(e) = members.next() else {
            return;
        };
        let me = &mut self.entities[e];
        (me.berth, me.pos, me.facing) = (None, door, facing);
        (me.burst, me.target) = (0, None);
        self.structures[at].door_from = self.tick + DOOR_TICKS;
    }

    fn let_in(&mut self, at: usize, unit: usize) {
        let s = &self.structures[at];
        let kind = self.data.structure(s.kind);
        let Some((door, _)) = s.site.door(kind) else {
            return;
        };
        let id = s.id;
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[e];
            // Whoever has cleared it is inside already, and goes to a port.
            let there = me.is_raider() && me.berth.is_some_and(|b| b.structure == id);
            if me.berth.is_some() && !there {
                continue;
            }
            if !there && (me.pos - door).length() > Fx::from_cm(AT_DOOR_CM) {
                let lost = me.goal.is_none()
                    && !me.is_left_behind()
                    && (self.tick + me.id.0).is_multiple_of(AGAIN_TICKS);
                if lost {
                    self.entities[e].head_for(Some(door));
                }
                continue;
            }
            if self.tick < self.structures[at].door_from {
                continue;
            }
            // The first member has the most important weapon, and the first
            // port is the best one.
            let mut inside = me.clone();
            inside.inroad = Added(None);
            inside.berth = Some(Berth {
                structure: id,
                port: Added(None),
            });
            if inside.is_companion() {
                let site = self.structures[at].site;
                (inside.pos, inside.facing) = (site.at, site.facing);
            } else {
                let free: Vec<u8> = self.free_ports(&inside).collect();
                let own = free.iter().find(|&&port| usize::from(port) == m);
                let Some(&port) = own.or(free.first()) else {
                    return;
                };
                inside = self.moved_to_port(&inside, port);
            }
            inside.head_for(None);
            (inside.velocity, inside.climbing) = (Vec2::ZERO, 0);
            self.entities[e] = inside;
            let s = &mut self.structures[at];
            s.door_from = self.tick + DOOR_TICKS;
            if s.garrison.is_none() {
                s.garrison = Some(self.units[unit].id);
            }
            self.structure_changes += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use alloc::vec;

    /// A world with a unit in a hut at 60, 60 that faces north.
    fn manned(kind: &str) -> (World, UnitId, StructureId) {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let unit = spawn(&mut w, 0, kind, [6_000, 6_600]);
        assert!(enter(&mut w, 0, unit, id));
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        assert!(w.is_all_inside(usize::from(unit.0), id));
        (w, unit, id)
    }

    fn fire(w: &World, unit: UnitId) -> bool {
        let mine = |e: &&Entity| e.unit == unit;
        w.entities().iter().filter(mine).any(|e| e.target.is_some())
    }

    #[test]
    fn everyone_goes_in_by_the_door_to_a_port_of_their_own() {
        let (w, unit, id) = manned("gunners");
        assert_eq!(w.structures()[0].garrison, Some(unit));
        let ports = w
            .entities()
            .iter()
            .map(|e| e.berth.unwrap().port.0.unwrap());
        let mut ports: Vec<u8> = ports.collect();
        assert_eq!(ports[0], 0, "the machine gun has the best one");
        ports.sort_unstable();
        ports.dedup();
        assert_eq!(ports.len(), 3);
        assert_eq!(w.shelter(unit), Some(id));
    }

    #[test]
    fn a_door_at_the_side_is_used_like_any_other() {
        let ports = r#""ports": ["#;
        let data = DATA.replace(
            ports,
            &alloc::format!(r#""door": {{ "side": "right" }}, {ports}"#),
        );
        let data = data.replace(
            r#"{ "side": "right" }, { "side": "left" }"#,
            r#"{ "side": "left" }"#,
        );
        let data = GameData::from_json(&data).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        let id = hut(&mut w, [6_000, 6_000]);
        let unit = spawn(&mut w, 0, "gunners", [6_000, 7_000]);
        assert!(enter(&mut w, 0, unit, id));
        let door = Vec2::from_cm([6_400, 6_000]);
        let from_door = |w: &World| {
            let all = w.entities().iter().filter(|e| e.berth.is_none());
            all.map(|e| (e.pos - door).length()).min()
        };
        until(&mut w, 400, |w| w.structures()[0].garrison == Some(unit));
        assert!(from_door(&w).unwrap() < Fx::from_int(4));
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        go(&mut w, 0, unit, [9_000, 6_000], false);
        until(&mut w, 200, |w| {
            w.entities().iter().any(|e| e.berth.is_none())
        });
        assert!(from_door(&w).unwrap() < Fx::from_int(1));
    }

    #[test]
    fn one_without_room_is_built_and_falls_but_nobody_goes_in() {
        // Its name comes first, so the hut is not the first kind any more.
        let barn = r#""barn": {
            "width_cm": 600, "depth_cm": 400, "height_cm": 210, "health": 400, "armour": 50,
            "build_s": 4, "protection_percent": 0, "port_height_cm": 0, "port_arc_deg": 90,
            "ports": []
        }, "hut": {"#;
        let data = GameData::from_json(&DATA.replace(r#""hut": {"#, barn)).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        let builders = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        let build = Action::Build {
            units: vec![builders],
            kind: "barn".into(),
            at_cm: [6_000, 6_000],
            towards_cm: [6_000, 0],
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &build));
        until(&mut w, 600, |w| w.structures()[0].finished);
        let barn = w.structures()[0].id;
        assert!(!enter(&mut w, 0, builders, barn));
        let hut = hut(&mut w, [9_000, 6_000]);
        assert!(enter(&mut w, 0, builders, hut));
        until(&mut w, 600, |w| w.shelter(builders) == Some(hut));
        w.structures[0].health = Fx::ZERO;
        run(&mut w, 1);
        assert_eq!(w.structures().len(), 1);
        assert_eq!(w.shelter(builders), Some(hut));
    }

    #[test]
    fn a_move_order_brings_them_out_again() {
        let (mut w, unit, _) = manned("squad");
        run(&mut w, 100);
        assert!(w.entities().iter().all(|e| e.berth.is_some()), "they stay");
        go(&mut w, 0, unit, [6_000, 9_000], false);
        until(&mut w, 300, |w| w.unit_is_idle(unit));
        assert!(w.entities().iter().all(|e| e.berth.is_none()));
        let there = Vec2::from_cm([6_000, 9_000]);
        let near = |e: &Entity| (e.pos - there).length() < Fx::from_int(8);
        assert!(w.entities().iter().all(near));
        assert_eq!(w.structures()[0].garrison, None);
    }

    #[test]
    fn one_unit_fits_and_whoever_is_first_has_it() {
        let (mut w, unit, id) = manned("squad");
        let friend = spawn(&mut w, 0, "squad", [6_000, 6_600]);
        let enemy = spawn(&mut w, 1, "squad", [11_000, 11_000]);
        assert!(!enter(&mut w, 0, friend, id));
        assert!(!enter(&mut w, 1, enemy, id));
        go(&mut w, 0, unit, [3_000, 9_000], false);
        run(&mut w, 100);
        w.declare_truce();
        assert!(enter(&mut w, 1, enemy, id), "it is empty now");
        until(&mut w, 600, |w| w.is_all_inside(usize::from(enemy.0), id));
        let tank = spawn(&mut w, 0, "tank", [6_000, 9_000]);
        assert!(!enter(&mut w, 0, tank, id));
    }

    #[test]
    fn of_several_units_the_nearest_goes_in() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let far = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let near = spawn(&mut w, 0, "squad", [6_000, 7_000]);
        let action = Action::Enter {
            units: vec![far, near],
            structure: id,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &action));
        assert!(w.unit_is_idle(far) && !w.unit_is_idle(near));
    }

    #[test]
    fn they_see_and_are_seen_only_in_front_of_the_ports() {
        let (mut w, unit, _) = manned("squad");
        let behind = spawn(&mut w, 1, "squad", [6_000, 9_000]);
        run(&mut w, 60);
        assert!(!fire(&w, unit) && !fire(&w, behind));
        let ahead = spawn(&mut w, 1, "squad", [6_000, 3_000]);
        run(&mut w, 60);
        assert!(fire(&w, unit) && fire(&w, ahead) && !fire(&w, behind));
    }

    #[test]
    fn they_go_to_the_port_that_the_enemy_is_in_front_of() {
        let (mut w, unit, _) = manned("squad");
        spawn(&mut w, 1, "squad", [9_500, 6_000]);
        assert!(w.entities().iter().filter(|e| e.unit == unit).all(|e| {
            let port = e.berth.unwrap().port.0;
            port != Some(3) || !w.faces(e, Vec2::from_cm([-100, 0]))
        }));
        run(&mut w, 60);
        assert!(fire(&w, unit));
    }

    #[test]
    fn walls_keep_nearly_everything_out_until_someone_is_right_outside() {
        let (w, ..) = manned("squad");
        let first = &w.entities()[0];
        let from = |cm| w.protection_of(first, (Vec2::from_cm(cm), 150));
        assert_eq!(from([6_000, 3_000]), 90);
        assert_eq!(from([9_000, 6_000]), 100);
        assert_eq!(from([6_000, 5_600]), 0);
        assert_eq!(from([6_000, 6_350]), 0);
    }

    #[test]
    fn an_order_to_attack_does_not_bring_them_out() {
        let (mut w, unit, _) = manned("squad");
        let enemy = spawn(&mut w, 1, "squad", [6_000, 2_500]);
        let attack = Action::Attack {
            units: vec![unit],
            target: enemy,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &attack));
        run(&mut w, 100);
        assert!(
            w.entities()
                .iter()
                .filter(|e| e.unit == unit)
                .all(|e| e.berth.is_some())
        );
        assert!(fire(&w, unit));
    }

    #[test]
    fn a_machine_gun_sets_up_inside_and_holds_off_twice_as_many() {
        let (mut w, unit, _) = manned("gunners");
        for x in [5_500, 6_500] {
            let enemy = spawn(&mut w, 1, "squad", [x, 1_000]);
            go(&mut w, 1, enemy, [6_000, 6_000], true);
        }
        run(&mut w, 1_200);
        assert!(alive(&w, unit) >= 2, "{} left", alive(&w, unit));
    }
}
