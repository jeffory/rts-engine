//! A second weapon beside the first one. It fires by itself at whatever it does
//! the most to, on the move as well, while the first one goes on with its own
//! work. Every rule about weapons holds for both: for a moment the one beside is
//! the only one that somebody has.

use super::combat::Harm;
use super::{Entity, EntityId, World};
use crate::fx::Vec2;
use crate::hash::Added;
use crate::weapon::WeaponId;

/// The weapon beside the first one, and what it is doing.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct SideArm {
    pub weapon: WeaponId,
    pub target: Option<EntityId>,
    reload: u16,
    burst: u16,
}

impl SideArm {
    pub(super) fn new(weapon: WeaponId, reload: u16) -> SideArm {
        SideArm {
            weapon,
            target: None,
            reload,
            burst: 0,
        }
    }

    /// The same, but it aims at nobody who is gone.
    pub(super) fn without(self, gone: impl Fn(&EntityId) -> bool) -> SideArm {
        let target = self.target.filter(|t| !gone(t));
        SideArm { target, ..self }
    }
}

impl Entity {
    /// The turret for the weapon in hand. It belongs to the one beside if there
    /// is any, and then the whole body has to turn for the other one.
    pub(super) fn turret_in_hand(&self) -> Option<Vec2> {
        self.turret.filter(|_| self.beside.0.is_none())
    }
}

impl World {
    pub(super) fn look_beside(&mut self, i: usize) {
        self.with_side_arm(i, World::look_for_target);
    }

    pub(super) fn work_beside(&mut self, i: usize, harm: &mut Harm) {
        self.with_side_arm(i, |w, i| w.work_weapon(i, harm));
    }

    fn with_side_arm(&mut self, i: usize, act: impl FnOnce(&mut World, usize)) {
        let me = &mut self.entities[i];
        let Some(arm) = me.beside.0.take() else {
            return;
        };
        let first = (me.weapon, me.target, me.reload, me.burst, me.wall);
        (me.weapon, me.target, me.wall) = (Some(arm.weapon), arm.target, Added(None));
        (me.reload, me.burst) = (arm.reload, arm.burst);
        act(self, i);
        let me = &mut self.entities[i];
        me.beside = Added(Some(SideArm {
            weapon: arm.weapon,
            target: me.target,
            reload: me.reload,
            burst: me.burst,
        }));
        (me.weapon, me.target, me.reload, me.burst, me.wall) = first;
    }

    /// Whether someone has the weapon beside their first one in hand just now.
    pub(super) fn is_beside(&self, me: &Entity) -> bool {
        me.beside.0.is_none() && self.data.unit(self.kind_of(me)).beside.0.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::UnitId;
    use crate::data::GameData;
    use crate::fx::Fx;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::testing::matches;
    use crate::world::Event;
    use alloc::string::String;
    use alloc::vec::Vec;

    /// A slow machine that saws, with a small gun on top.
    fn with_digger(data: &str) -> String {
        let data = data.replacen(
            r#""tank": {"#,
            r#""digger": {
                "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 400,
                "reverse_cm_s": 200, "accel_cm_s2": 300, "turn_deg_s": 70, "turret_deg_s": 90,
                "radius_cm": 200, "spacing_cm": 600, "health": 900, "armour": 45,
                "eyes_cm": 220, "charges_cm": 2000, "weapons": [["saw", 1]],
                "side_weapon": "stubber"
            },
            "tank": {"#,
            1,
        );
        data.replacen(
            r#""claws": {"#,
            r#""saw": {
                "range_cm": 450, "near_percent": 90, "far_percent": 90, "reload_ms": 1000,
                "damage": 120, "penetration": 60, "moving_percent": 100, "melee": true
            },
            "stubber": {
                "range_cm": 3000, "near_percent": 60, "far_percent": 30, "reload_ms": 1000,
                "damage": 30, "penetration": 10, "moving_percent": 60
            },
            "claws": {"#,
            1,
        )
    }

    fn world() -> World {
        World::new(
            GameData::from_json(&with_digger(DATA)).unwrap(),
            Terrain::flat(128),
            1,
        )
    }

    /// The names of the weapons that are fired in some time, by a unit.
    fn fired(w: &mut World, by: UnitId, ticks: u32) -> Vec<String> {
        let mut names = Vec::new();
        for _ in 0..ticks {
            w.step();
            for event in w.events() {
                let Event::Shot {
                    by: who, weapon, ..
                } = event
                else {
                    continue;
                };
                let shooter = w.entities().iter().find(|e| e.id == *who);
                if shooter.is_some_and(|e| e.unit == by) {
                    names.push(w.data().weapon(*weapon).name.clone());
                }
            }
        }
        names
    }

    #[test]
    fn it_fires_on_the_way_and_nobody_stops_for_it() {
        let mut w = world();
        let digger = spawn(&mut w, 0, "digger", [2_000, 6_000]);
        spawn(&mut w, 1, "tank", [6_000, 3_800]);
        spawn(&mut w, 1, "squad", [6_000, 8_000]);
        go(&mut w, 0, digger, [10_000, 6_000], false);
        let shots = fired(&mut w, digger, 300);
        assert!(shots.len() > 5, "{shots:?}");
        assert!(shots.iter().all(|name| name == "stubber"), "{shots:?}");
        until(&mut w, 200, |w| w.unit_is_idle(digger));
        assert!(w.entities()[0].pos.x > Fx::from_cm(9_500));
    }

    #[test]
    fn both_weapons_work_at_the_same_time_on_different_enemies() {
        let mut w = world();
        let digger = spawn(&mut w, 0, "digger", [6_000, 4_000]);
        spawn(&mut w, 1, "tank", [6_000, 5_200]);
        let squad = spawn(&mut w, 1, "squad", [8_000, 4_000]);
        let shots = fired(&mut w, digger, 120);
        for name in ["saw", "stubber"] {
            assert!(shots.iter().filter(|n| *n == name).count() > 2, "{shots:?}");
        }
        let me = &w.entities()[0];
        let whom = me.beside.0.unwrap().target.unwrap();
        assert_eq!(w.entities[w.index_of(whom)].unit, squad);
        assert!(me.facing.z > Fx::from_cm(90), "the saw points at the tank");
        assert!(
            me.turret.unwrap().x > Fx::from_cm(90),
            "and the gun at the squad"
        );
    }

    #[test]
    fn a_machine_that_steers_has_to_turn_before_it_saws() {
        let mut w = world();
        let digger = spawn(&mut w, 0, "digger", [6_000, 6_000]);
        w.entities[0].facing = Vec2::new(Fx::ZERO, Fx::from_int(-1));
        spawn(&mut w, 1, "tank", [6_000, 6_500]);
        let turns = fired(&mut w, digger, 20);
        assert!(!turns.iter().any(|name| name == "saw"), "{turns:?}");
        let there = fired(&mut w, digger, 60);
        assert!(there.iter().any(|name| name == "saw"), "{there:?}");
    }

    #[test]
    fn it_drives_up_to_walls_and_saws_through_them_with_people_inside_or_not() {
        for manned in [true, false] {
            let data = GameData::from_json(&with_digger(&matches::data_with(""))).unwrap();
            let mut w = matches::scenario().build(&data, 1).unwrap();
            let id = hut(&mut w, [6_000, 6_000]);
            let squad = spawn(&mut w, 0, "squad", [6_000, 6_500]);
            if manned {
                assert!(enter(&mut w, 0, squad, id));
                until(&mut w, 100, |w| w.is_all_inside(usize::from(squad.0), id));
            }
            let digger = spawn(&mut w, 1, "digger", [6_000, 9_000]);
            assert!(matches::raze(&mut w, digger, id));
            until(&mut w, 900, |w| w.structure(id).is_none());
        }
    }

    #[test]
    fn nobody_goes_on_aiming_it_at_the_dead() {
        let mut w = world();
        spawn(&mut w, 0, "digger", [6_000, 4_000]);
        let squad = spawn(&mut w, 1, "squad", [8_000, 4_000]);
        let aimed = |w: &World| w.entities()[0].beside.0.unwrap().target;
        until(&mut w, 40, |w| aimed(w).is_some());
        w.kill(squad);
        assert_eq!(aimed(&w), None);
        run(&mut w, 40);
    }

    #[test]
    fn it_needs_a_turret_and_somebody_with_a_first_weapon() {
        let with = |from: &str, to: &str| {
            let data = with_digger(DATA);
            let changed = data.replacen(from, to, 1);
            assert_ne!(changed, data);
            GameData::from_json(&changed).map(|_| ()).unwrap_err()
        };
        let beside = r#""side_weapon": "stubber""#;
        assert!(with(beside, r#""side_weapon": "laser""#).contains("laser"));
        for bad in [r#""side_weapon": "saw""#, r#""side_weapon": "heavy_gun""#] {
            assert!(with(beside, bad).contains("side_weapon"), "{bad}");
        }
        let fixed = with(r#""turret_deg_s": 90,"#, "");
        assert!(fixed.contains("side_weapon"), "{fixed}");
        let unarmed = with(r#""weapons": [["saw", 1]]"#, r#""weapons": []"#);
        assert!(unarmed.contains("side_weapon"), "{unarmed}");
    }
}
