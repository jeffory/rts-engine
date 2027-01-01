//! Climbing on something large: creatures that hold on to a machine, ride along
//! and cut its back until somebody shoots them off. The machine cannot reach them
//! itself, so it needs others beside it.

use super::{Entity, EntityId, Order, World};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;

/// Whatever is at least this wide, from the middle to the edge, can be climbed on.
const LARGE_CM: i32 = 130;
/// The places on it: to the right of its middle and in front of it, in percent of
/// that. The first ones are taken first.
const PLACES: [[i32; 2]; 6] = [
    [-35, -50],
    [35, -50],
    [-35, 0],
    [35, 0],
    [-35, 50],
    [35, 50],
];

/// Whom somebody holds on to, and at which of its places.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) struct Hold {
    on: EntityId,
    place: u8,
}

impl Entity {
    /// Whether it is on somebody's back, and goes wherever that goes.
    pub fn is_carried(&self) -> bool {
        self.hold.0.is_some()
    }

    pub(super) fn holds_on_to(&self, other: &Entity) -> bool {
        self.hold.0.is_some_and(|hold| hold.on == other.id)
    }
}

impl World {
    /// Those who hold on to somebody go along with them, those who cannot stay fall
    /// off, and those who have just come close climb on.
    pub(super) fn ride_along(&mut self) {
        for i in 0..self.entities.len() {
            let me = &self.entities[i];
            if !self.data.unit(self.kind_of(me)).clings.0 {
                continue;
            }
            let hold = match me.hold.0 {
                Some(hold) => Some(hold).filter(|hold| self.stays_on(me, hold.on)),
                None => self.climbs_on(me),
            };
            let seat = hold.and_then(|hold| self.seat(hold));
            let me = &mut self.entities[i];
            me.hold = Added(hold.filter(|_| seat.is_some()));
            if let Some((at, facing)) = seat {
                (me.pos, me.facing) = (at, facing);
                me.velocity = Vec2::ZERO;
                me.climbing = 0;
                me.detour.clear();
            }
        }
    }

    /// Whom it does not let go of, so that it looks for nobody else.
    pub(super) fn holds(&self, me: &Entity) -> Option<EntityId> {
        let on = me.hold.0?.on;
        self.stays_on(me, on).then_some(on)
    }

    /// Nothing but an order that leads elsewhere takes it off somebody who is there.
    fn stays_on(&self, me: &Entity, on: EntityId) -> bool {
        let Ok(at) = self.entities.binary_search_by_key(&on, |e| e.id) else {
            return false;
        };
        let them = &self.entities[at];
        let fights = match self.units[usize::from(me.unit.0)].orders.front() {
            None | Some(Order::Move { attack: true, .. } | Order::Raze { .. }) => true,
            Some(Order::Attack { target }) => *target == them.unit,
            Some(Order::Guard { .. }) => true,
            Some(_) => false,
        };
        fights && them.berth.is_none()
    }

    /// Whom it can climb on now, and where: the one that it has in mind, if that is
    /// large and has a place left.
    fn climbs_on(&self, me: &Entity) -> Option<Hold> {
        let on = me.target.filter(|_| me.berth.is_none())?;
        let them = &self.entities[self.entities.binary_search_by_key(&on, |e| e.id).ok()?];
        let kind = self.data.unit(self.kind_of(them));
        let is_low = !self.data.classes()[usize::from(kind.movement)].def.hovers.0;
        let large = kind.radius >= Fx::from_cm(LARGE_CM) && is_low;
        if !large || !self.reaches(me, them) || !self.stays_on(me, on) {
            return None;
        }
        let holds = self.entities.iter().filter_map(|e| e.hold.0);
        let taken: u32 = holds
            .filter(|hold| hold.on == on)
            .map(|hold| 1 << hold.place)
            .sum();
        let place = (0..PLACES.len() as u8).find(|place| taken & 1 << place == 0)?;
        Some(Hold { on, place })
    }

    /// Where on the map a place is, and the way somebody faces there: to the middle
    /// of whom they hold on to.
    fn seat(&self, hold: Hold) -> Option<(Vec2, Vec2)> {
        let them = self
            .entities
            .binary_search_by_key(&hold.on, |e| e.id)
            .ok()?;
        let radius = self.radius_of(them);
        let them = &self.entities[them];
        let [right, ahead] = PLACES[usize::from(hold.place)].map(|part| radius * Fx::from_cm(part));
        let off = them.facing.right() * right + them.facing * ahead;
        let at = self.clamp_to_map(them.pos + off);
        Some((at, (them.pos - at).with_length(Fx::from_int(1))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::armour::Side;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    /// Four that climb on machines, a machine that lives long and does no harm, and
    /// one of those that hovers.
    fn data() -> String {
        DATA.replacen(
            r#""movement": {
"#,
            r#""movement": {
        "hover": {
            "max_step_cm": 130, "climb_step_cm": 260, "climb_cost_cm": 0,
            "trench_speed_percent": 100, "clearance_m": 1, "wire_speed_percent": 100,
            "hovers": true
        },
"#,
            1,
        )
        .replacen(
            r#""tank": {"#,
            r#""leeches": {
                "members": 4, "movement": "foot", "speed_cm_s": 800, "accel_cm_s2": 3000,
                "turn_deg_s": 720, "radius_cm": 50, "spacing_cm": 180, "health": 80,
                "charges_cm": 2600, "clings": true, "weapons": [["claws", 4]]
            },
            "hulk": {
                "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 500,
                "accel_cm_s2": 300, "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600,
                "health": 9000, "armour": 45, "side_armour": 45, "back_armour": 30,
                "eyes_cm": 220, "wreck_cm": [560, 280]
            },
            "barge": {
                "members": 1, "movement": "hover", "speed_cm_s": 100, "accel_cm_s2": 300,
                "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600, "health": 900,
                "weapons": [["rifle", 1]]
            },
            "scout": {
                "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 500,
                "accel_cm_s2": 300, "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600,
                "health": 3000, "armour": 24, "turret_deg_s": 180,
                "weapons": [["rifle", 1]]
            },
            "tank": {"#,
            1,
        )
    }

    fn deck() -> World {
        World::new(GameData::from_json(&data()).unwrap(), Terrain::flat(128), 1)
    }

    fn health(w: &World, unit: UnitId) -> i32 {
        of(w, unit).iter().map(|e| e.health).sum()
    }

    fn carried(w: &World) -> usize {
        w.entities().iter().filter(|e| e.is_carried()).count()
    }

    fn of(w: &World, unit: UnitId) -> Vec<&Entity> {
        w.entities().iter().filter(|e| e.unit == unit).collect()
    }

    /// A machine in the middle, and four who are all on it.
    fn boarded(kind: &str) -> (World, UnitId, UnitId) {
        let mut w = deck();
        let machine = spawn(&mut w, 0, kind, [6_400, 6_400]);
        let leeches = spawn(&mut w, 1, "leeches", [6_400, 5_400]);
        until(&mut w, 300, |w| carried(w) == 4);
        (w, machine, leeches)
    }

    #[test]
    fn they_climb_on_and_go_wherever_it_goes() {
        let (mut w, hulk, leeches) = boarded("hulk");
        go(&mut w, 0, hulk, [6_400, 10_400], false);
        run(&mut w, 200);
        let at = of(&w, hulk)[0].pos;
        assert!(at.z > Fx::from_cm(8_400), "{at:?}");
        let places: Vec<[i32; 2]> = of(&w, leeches)
            .iter()
            .map(|e| (e.pos - at).to_cm())
            .collect();
        assert_eq!(places.len(), 4);
        for (n, [x, z]) in places.iter().enumerate() {
            assert!(x.abs() <= 200 && z.abs() <= 200, "{places:?}");
            assert!(!places[..n].contains(&[*x, *z]), "{places:?}");
        }
    }

    #[test]
    fn it_drives_as_if_nobody_were_there() {
        let drive = |with: bool| {
            let mut w = deck();
            let hulk = spawn(&mut w, 0, "hulk", [6_400, 6_400]);
            if with {
                spawn(&mut w, 1, "leeches", [6_400, 5_400]);
                until(&mut w, 300, |w| carried(w) == 4);
            } else {
                run(&mut w, 100);
            }
            let from = of(&w, hulk)[0].pos;
            go(&mut w, 0, hulk, [6_400, 10_400], false);
            run(&mut w, 150);
            (of(&w, hulk)[0].pos - from).length().to_cm()
        };
        assert!((drive(true) - drive(false)).abs() < 50);
    }

    #[test]
    fn they_hit_its_back_from_wherever_they_came() {
        let mut w = deck();
        let hulk = spawn(&mut w, 0, "hulk", [6_400, 6_400]);
        // The way it faces, so that they come from the front.
        let front = of(&w, hulk)[0].facing * Fx::from_int(10);
        let at = (of(&w, hulk)[0].pos + front).to_cm();
        spawn(&mut w, 1, "leeches", at);
        until(&mut w, 300, |w| carried(w) == 4);
        run(&mut w, 1);
        let mut sides = Vec::new();
        for _ in 0..100 {
            w.step();
            for event in w.events() {
                if let Event::Shot {
                    hit: true, weak, ..
                } = event
                {
                    sides.push(*weak);
                }
            }
        }
        assert!(sides.len() > 5, "{sides:?}");
        assert!(sides.iter().all(|s| *s == Some(Side::Back)), "{sides:?}");
    }

    #[test]
    fn it_cannot_shoot_those_on_its_own_back() {
        // A shell would hurt the tank as well, but the bullets of the other would not.
        for kind in ["tank", "scout"] {
            let (mut w, machine, leeches) = boarded(kind);
            let before = health(&w, leeches);
            until(&mut w, 2_000, |w| {
                assert_eq!(health(w, leeches), before, "{kind}");
                alive(w, machine) == 0
            });
        }
    }

    #[test]
    fn nobody_fires_a_shell_at_those_on_the_back_of_a_friend() {
        let (mut w, hulk, leeches) = boarded("hulk");
        spawn(&mut w, 0, "tank", [6_400, 9_400]);
        let before = health(&w, leeches);
        run(&mut w, 400);
        assert_eq!((carried(&w), alive(&w, hulk)), (4, 1));
        assert_eq!(health(&w, leeches), before);
    }

    #[test]
    fn soldiers_beside_it_shoot_them_off() {
        let mut w = deck();
        let hulk = spawn(&mut w, 0, "hulk", [6_400, 6_400]);
        spawn(&mut w, 0, "squad", [6_400, 8_400]);
        let leeches = spawn(&mut w, 1, "leeches", [6_400, 5_400]);
        until(&mut w, 2_000, |w| alive(w, leeches) == 0);
        assert_eq!(alive(&w, hulk), 1);
    }

    #[test]
    fn an_order_that_leads_elsewhere_calls_them_off() {
        let (mut w, _, leeches) = boarded("hulk");
        go(&mut w, 1, leeches, [6_400, 1_400], false);
        run(&mut w, 5);
        assert_eq!(carried(&w), 0);
        until(&mut w, 400, |w| w.unit_is_idle(leeches));
        assert!(of(&w, leeches).iter().all(|e| e.pos.z < Fx::from_cm(2_000)));
    }

    #[test]
    fn so_does_an_attack_on_somebody_else() {
        // Close enough to charge at, and further away than that.
        for metres in [22, 30, 50] {
            let (mut w, hulk, leeches) = boarded("hulk");
            let other = spawn(&mut w, 0, "hulk", [6_400 + metres * 100, 6_400]);
            run(&mut w, 1);
            let attack = |target| Action::Attack {
                units: vec![leeches],
                target,
                queue: false,
            };
            assert!(w.apply(PlayerId(1), &attack(hulk)));
            run(&mut w, 20);
            assert_eq!(carried(&w), 4, "they are there already");
            assert!(w.apply(PlayerId(1), &attack(other)));
            let there = |w: &World| {
                let it = of(w, other)[0].id;
                let on = |e: &&&Entity| e.hold.0.is_some_and(|hold| hold.on == it);
                of(w, leeches).iter().filter(on).count()
            };
            until(&mut w, 500, |w| there(w) == 4);
        }
    }

    #[test]
    fn they_get_off_a_wreck_and_go_on() {
        let (mut w, hulk, leeches) = boarded("hulk");
        w.kill(hulk);
        run(&mut w, 1);
        assert_eq!((carried(&w), alive(&w, leeches)), (0, 4));
        go(&mut w, 1, leeches, [6_400, 1_400], true);
        until(&mut w, 500, |w| w.unit_is_idle(leeches));
        assert!(of(&w, leeches).iter().all(|e| e.pos.z < Fx::from_cm(2_000)));
    }

    #[test]
    fn only_so_many_fit_and_the_others_fight_from_the_ground() {
        let mut w = deck();
        spawn(&mut w, 0, "hulk", [6_400, 6_400]);
        for x in [5_400, 6_400, 7_400] {
            spawn(&mut w, 1, "leeches", [x, 5_200]);
        }
        run(&mut w, 300);
        assert_eq!(carried(&w), PLACES.len());
        let busy = w.entities().iter().filter(|e| e.target.is_some()).count();
        assert!(busy > PLACES.len(), "{busy}");
    }

    #[test]
    fn nobody_climbs_on_people_or_on_what_hovers() {
        for kind in ["squad", "barge"] {
            let mut w = deck();
            spawn(&mut w, 0, kind, [6_400, 6_400]);
            spawn(&mut w, 1, "leeches", [6_400, 5_400]);
            for _ in 0..200 {
                w.step();
                assert_eq!(carried(&w), 0, "{kind}");
            }
        }
    }

    #[test]
    fn whoever_clings_has_to_get_there_first() {
        for (from, to) in [
            (r#""charges_cm": 2600, "clings""#, r#""clings""#),
            (r#"[["claws", 4]]"#, r#"[["rifle", 4]]"#),
        ] {
            let bad = data().replacen(from, to, 1);
            assert_ne!(bad, data());
            let error = GameData::from_json(&bad).unwrap_err();
            assert!(
                error.contains("leeches") && error.contains("clings"),
                "{error}"
            );
        }
    }
}
