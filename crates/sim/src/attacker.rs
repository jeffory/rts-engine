//! The computer opponent: it sends whoever has nothing to do at the enemy.
//! It knows what a player in its place would know and gives the same commands.

use crate::command::{Action, PlayerId, no};
use crate::fx::{Fx, Vec2};
use crate::world::World;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// It looks at the battle this often.
pub const THINK_TICKS: u32 = 20;
/// Units this close to the goal have got there.
const THERE_M: i32 = 18;
/// From there they go for enemies up to this far away. Otherwise they stay, so
/// that a place they have taken remains theirs.
const CHASE_M: i32 = 40;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttackerDef {
    pub player: PlayerId,
    /// Where everybody is sent first.
    pub goal_cm: [i32; 2],
    /// Those who are sent there at the same time also get there at the same
    /// time. See `Action::Move`.
    #[serde(default, skip_serializing_if = "no")]
    pub together: bool,
}

impl AttackerDef {
    /// Idle units go to the goal together. From there, each goes on to the
    /// nearest enemy if that is close, or to where one was seen last.
    pub fn orders(&self, world: &World) -> Vec<Action> {
        let goal = Vec2::from_cm(self.goal_cm);
        let enemies = world.whereabouts(self.player);
        let (mut orders, mut fresh) = (Vec::new(), Vec::new());
        for unit in world.units() {
            if unit.owner != self.player || unit.members.is_empty() || !unit.orders.is_empty() {
                continue;
            }
            let first = world.entities().iter().find(|e| e.unit == unit.id);
            let Some(at) = first.map(|e| e.pos) else {
                continue;
            };
            if (at - goal).length() > Fx::from_int(THERE_M) {
                fresh.push(unit.id);
            } else if let Some(near) = enemies
                .iter()
                .min_by_key(|&&p| (p - at).length())
                .filter(|&&p| (p - at).length() <= Fx::from_int(CHASE_M))
            {
                orders.push(attack_move(alloc::vec![unit.id], near.to_cm(), false));
            }
        }
        if !fresh.is_empty() {
            orders.push(attack_move(fresh, self.goal_cm, self.together));
        }
        orders
    }
}

fn attack_move(units: Vec<crate::command::UnitId>, to_cm: [i32; 2], together: bool) -> Action {
    Action::Move {
        units,
        to_cm,
        queue: false,
        attack: true,
        towards_cm: None,
        together,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::UnitId;
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;

    const ATTACKER: AttackerDef = AttackerDef {
        player: PlayerId(1),
        goal_cm: [6_000, 9_000],
        together: false,
    };

    fn sent(world: &World) -> Vec<(Vec<UnitId>, [i32; 2])> {
        let orders = ATTACKER.orders(world).into_iter();
        orders
            .map(|action| match action {
                Action::Move {
                    units,
                    to_cm,
                    queue: false,
                    attack: true,
                    towards_cm: None,
                    together: false,
                } => (units, to_cm),
                other => panic!("not an attack-move: {other:?}"),
            })
            .collect()
    }

    #[test]
    fn those_with_nothing_to_do_attack_the_goal_together() {
        let mut w = field();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let one = spawn(&mut w, 1, "squad", [5_000, 2_000]);
        let two = spawn(&mut w, 1, "tank", [7_000, 2_000]);
        let dead = spawn(&mut w, 1, "squad", [9_000, 2_000]);
        w.kill(dead);
        assert_eq!(sent(&w), [(alloc::vec![one, two], [6_000, 9_000])]);
        go(&mut w, 1, one, [6_000, 9_000], true);
        assert_eq!(sent(&w), [(alloc::vec![two], [6_000, 9_000])]);
    }

    #[test]
    fn they_go_at_the_speed_of_the_slowest_only_if_told_to() {
        let mut w = field();
        spawn(&mut w, 1, "squad", [5_000, 2_000]);
        spawn(&mut w, 1, "tank", [7_000, 2_000]);
        let json = r#"{"player":1,"goal_cm":[6000,9000]}"#;
        let plain: AttackerDef = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&plain).unwrap(), json);
        for asked in [false, true] {
            let attacker = AttackerDef {
                together: asked,
                ..plain.clone()
            };
            let orders = attacker.orders(&w);
            let [Action::Move { together, .. }] = orders[..] else {
                panic!("not one move: {orders:?}");
            };
            assert_eq!(together, asked);
        }
    }

    #[test]
    fn it_only_goes_for_those_it_sees_or_has_seen() {
        let mut terrain = Terrain::flat(128);
        for x in 30..128 {
            terrain.build_wall(x, 100, 500);
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.raise_fog();
        w.declare_truce();
        let squad = spawn(&mut w, 1, "squad", [6_000, 9_000]);
        let car = spawn(&mut w, 0, "truck", [7_000, 11_000]);
        run(&mut w, 5);
        assert_eq!(sent(&w), [], "it is behind the wall");
        go(&mut w, 0, car, [2_700, 9_000], false);
        until(&mut w, 400, |w| w.sees_unit(PlayerId(1), car));
        until(&mut w, 400, |w| w.unit_is_idle(car));
        let there = w.entities().iter().find(|e| e.unit == car).unwrap();
        assert_eq!(sent(&w), [(alloc::vec![squad], there.pos.to_cm())]);
        // It is gone, but nobody has looked behind the wall yet.
        go(&mut w, 0, car, [2_700, 11_500], false);
        until(&mut w, 400, |w| w.unit_is_idle(car));
        go(&mut w, 0, car, [11_000, 12_000], false);
        until(&mut w, 400, |w| !w.sees_unit(PlayerId(1), car));
        let last = w.lost(PlayerId(1)).next().unwrap().at.to_cm();
        assert_eq!(sent(&w), [(alloc::vec![squad], last)]);
        run(&mut w, 620);
        assert_eq!(sent(&w), [], "that was too long ago");
    }

    #[test]
    fn whoever_got_there_goes_for_enemies_nearby_or_stays() {
        let mut w = field();
        w.declare_truce();
        spawn(&mut w, 0, "tank", [1_000, 9_000]);
        let next = spawn(&mut w, 0, "tank", [8_500, 9_000]);
        let near = spawn(&mut w, 0, "tank", [6_000, 11_000]);
        let squad = spawn(&mut w, 1, "squad", [6_000, 9_000]);
        assert_eq!(sent(&w), [(alloc::vec![squad], [6_000, 11_000])]);
        w.kill(near);
        assert_eq!(sent(&w), [(alloc::vec![squad], [8_500, 9_000])]);
        w.kill(next);
        assert_eq!(sent(&w), [], "the last one is too far away");
    }
}
