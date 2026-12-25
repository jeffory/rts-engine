//! The complete simulation state and the rules that advance it by one tick.

use crate::command::{Action, PlayerId, UnitId};
use crate::data::{GameData, UnitKind, UnitKindId};
use crate::fx::{Fx, Vec2};
use crate::rng::Rng;
use crate::terrain::{MAX_DEPTH_CM, Terrain};
use alloc::collections::VecDeque;
use alloc::vec::Vec;

const MAX_CRATER_RADIUS_CM: i32 = 1_500;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct EntityId(pub u32);

/// One soldier or one vehicle.
#[derive(Clone, Hash, Debug)]
pub struct Entity {
    pub id: EntityId,
    pub unit: UnitId,
    pub pos: Vec2,
    /// Where this entity is walking to, if anywhere.
    goal: Option<Vec2>,
}

#[derive(Clone, Hash, Debug)]
enum Order {
    Move(Vec2),
}

#[derive(Clone, Hash, Debug)]
pub struct Unit {
    pub id: UnitId,
    pub owner: PlayerId,
    pub kind: UnitKindId,
    orders: VecDeque<Order>,
}

/// `Hash` is derived all the way down. Adding a field adds it to the hash.
#[derive(Clone, Hash, Debug)]
pub struct World {
    tick: u32,
    rng: Rng,
    data: GameData,
    terrain: Terrain,
    sandbox: bool,
    units: Vec<Unit>,
    entities: Vec<Entity>,
    next_entity: u32,
}

impl World {
    pub fn new(data: GameData, terrain: Terrain, seed: u64) -> World {
        World {
            tick: 0,
            rng: Rng::new(seed),
            data,
            terrain,
            sandbox: false,
            units: Vec::new(),
            entities: Vec::new(),
            next_entity: 0,
        }
    }

    pub fn tick(&self) -> u32 {
        self.tick
    }

    pub fn data(&self) -> &GameData {
        &self.data
    }

    pub fn terrain(&self) -> &Terrain {
        &self.terrain
    }

    /// Lets players use the commands that exist for testing.
    pub fn allow_sandbox(&mut self) {
        self.sandbox = true;
    }

    pub fn units(&self) -> &[Unit] {
        &self.units
    }

    /// Always in ascending id order.
    pub fn entities(&self) -> &[Entity] {
        &self.entities
    }

    pub fn unit_is_idle(&self, id: UnitId) -> bool {
        self.units[usize::from(id.0)].orders.is_empty()
    }

    pub fn spawn_unit(&mut self, owner: PlayerId, kind: UnitKindId, at: Vec2) -> UnitId {
        let id = UnitId(u16::try_from(self.units.len()).expect("too many units"));
        self.units.push(Unit {
            id,
            owner,
            kind,
            orders: VecDeque::new(),
        });
        for member in 0..self.data.unit(kind).members {
            let pos = self.slot(kind, member, at);
            self.entities.push(Entity {
                id: EntityId(self.next_entity),
                unit: id,
                pos,
                goal: None,
            });
            self.next_entity += 1;
        }
        id
    }

    /// Carries out one player's command. Units that do not exist or belong to
    /// someone else are skipped. Returns whether anything obeyed.
    pub fn apply(&mut self, player: PlayerId, action: &Action) -> bool {
        let (ids, order, queue) = match action {
            Action::Move {
                units,
                to_cm,
                queue,
            } => {
                let target = self.clamp_to_map(Vec2::from_cm(*to_cm));
                (units, Some(Order::Move(target)), *queue)
            }
            Action::Stop { units } => (units, None, false),
            Action::Explode {
                at_cm,
                radius_cm,
                depth_cm,
            } => {
                if self.sandbox {
                    self.terrain.explode(
                        Vec2::from_cm(*at_cm),
                        (*radius_cm).min(MAX_CRATER_RADIUS_CM),
                        (*depth_cm).min(MAX_DEPTH_CM),
                    );
                }
                return self.sandbox;
            }
        };
        let mut obeyed = false;
        for &id in ids {
            let Some(unit) = self.units.get_mut(usize::from(id.0)) else {
                continue;
            };
            if unit.owner != player {
                continue;
            }
            obeyed = true;
            let was_idle = unit.orders.is_empty();
            if !queue {
                unit.orders.clear();
            }
            unit.orders.extend(order.clone());
            if !queue || was_idle {
                self.begin_order(id);
            }
        }
        obeyed
    }

    pub fn step(&mut self) {
        self.move_entities();
        self.finish_orders();
        self.tick += 1;
    }

    /// Gives every member of the unit a goal for the unit's current order.
    fn begin_order(&mut self, id: UnitId) {
        let unit = &self.units[usize::from(id.0)];
        let kind = unit.kind;
        let target = unit.orders.front().map(|Order::Move(target)| *target);
        let mut member = 0;
        for i in 0..self.entities.len() {
            if self.entities[i].unit == id {
                self.entities[i].goal = target.map(|t| self.slot(kind, member, t));
                member += 1;
            }
        }
    }

    fn move_entities(&mut self) {
        for entity in &mut self.entities {
            let Some(goal) = entity.goal else { continue };
            let kind = self.units[usize::from(entity.unit.0)].kind;
            let speed = self.data.unit(kind).speed_per_tick;
            let to_goal = goal - entity.pos;
            if to_goal.length() <= speed {
                entity.pos = goal;
                entity.goal = None;
            } else {
                entity.pos += to_goal.with_length(speed);
            }
        }
    }

    fn finish_orders(&mut self) {
        let mut moving = alloc::vec![false; self.units.len()];
        for entity in &self.entities {
            moving[usize::from(entity.unit.0)] |= entity.goal.is_some();
        }
        for (i, moving) in moving.into_iter().enumerate() {
            if !moving && self.units[i].orders.pop_front().is_some() {
                self.begin_order(UnitId(i as u16));
            }
        }
    }

    /// A loose block around `centre`: a regular grid, with each place nudged
    /// so squads do not look like parade formations.
    fn slot(&mut self, kind: UnitKindId, member: u16, centre: Vec2) -> Vec2 {
        let UnitKind {
            members, spacing, ..
        } = *self.data.unit(kind);
        let columns = i32::from(members).isqrt().max(1) + i32::from(members > 3);
        let rows = (i32::from(members) + columns - 1) / columns;
        let (column, row) = (i32::from(member) % columns, i32::from(member) / columns);
        let half = Fx::from_int(2);
        let offset =
            |index: i32, count: i32| Fx::from_int(2 * index - (count - 1)) * spacing / half;
        let nudge = spacing / Fx::from_int(5);
        let place = Vec2::new(
            centre.x + offset(column, columns) + self.rng.spread(nudge),
            centre.z + offset(row, rows) + self.rng.spread(nudge),
        );
        self.clamp_to_map(place)
    }

    fn clamp_to_map(&self, p: Vec2) -> Vec2 {
        let size = Fx::from_int(self.terrain.size() as i32);
        Vec2::new(p.x.clamp(Fx::ZERO, size), p.z.clamp(Fx::ZERO, size))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use alloc::vec;

    const DATA: &str = r#"{"units": {
        "squad": {"members": 4, "speed_cm_s": 400, "spacing_cm": 150},
        "truck": {"members": 1, "speed_cm_s": 1000, "spacing_cm": 400}
    }}"#;

    fn world() -> World {
        World::new(GameData::from_json(DATA).unwrap(), Terrain::flat(256), 1)
    }

    fn spawn(world: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = world.data().find_unit(kind).unwrap();
        world.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    fn go(world: &mut World, player: u8, unit: UnitId, to_cm: [i32; 2], queue: bool) -> bool {
        world.apply(
            PlayerId(player),
            &Action::Move {
                units: vec![unit],
                to_cm,
                queue,
            },
        )
    }

    fn run(world: &mut World, ticks: u32) {
        for _ in 0..ticks {
            world.step();
        }
    }

    #[test]
    fn a_squad_spawns_one_entity_per_member_near_its_position() {
        let mut w = world();
        spawn(&mut w, 0, "squad", [5_000, 5_000]);
        assert_eq!(w.entities().len(), 4);
        for e in w.entities() {
            assert!((e.pos - Vec2::from_cm([5_000, 5_000])).length() < Fx::from_int(3));
        }
    }

    #[test]
    fn members_never_share_a_position() {
        let mut w = world();
        let squad = spawn(&mut w, 0, "squad", [5_000, 5_000]);
        go(&mut w, 0, squad, [9_000, 5_000], false);
        run(&mut w, 400);
        for (i, a) in w.entities().iter().enumerate() {
            for b in &w.entities()[i + 1..] {
                assert!((a.pos - b.pos).length() > Fx::from_cm(50));
            }
        }
    }

    #[test]
    fn a_moving_unit_covers_ground_at_its_data_speed_and_stops_at_the_target() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [6_000, 1_000], false);
        run(&mut w, 40);
        // 10 m/s for two seconds, minus the small random offset of its slot
        let travelled = (w.entities()[0].pos - Vec2::from_cm([1_000, 1_000]))
            .length()
            .to_cm();
        assert!((1_800..=2_050).contains(&travelled), "{travelled}");
        run(&mut w, 100);
        assert!(w.unit_is_idle(truck));
        assert!((w.entities()[0].pos - Vec2::from_cm([6_000, 1_000])).length() < Fx::from_int(3));
    }

    #[test]
    fn queued_moves_run_in_order_and_a_plain_move_replaces_them() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [3_000, 1_000], false);
        go(&mut w, 0, truck, [3_000, 4_000], true);
        run(&mut w, 200);
        assert!((w.entities()[0].pos - Vec2::from_cm([3_000, 4_000])).length() < Fx::from_int(3));

        go(&mut w, 0, truck, [9_000, 4_000], false);
        go(&mut w, 0, truck, [9_000, 9_000], true);
        go(&mut w, 0, truck, [1_000, 4_000], false);
        run(&mut w, 200);
        assert!((w.entities()[0].pos - Vec2::from_cm([1_000, 4_000])).length() < Fx::from_int(3));
        assert!(w.unit_is_idle(truck));
    }

    #[test]
    fn stop_clears_the_current_and_queued_orders() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [9_000, 1_000], false);
        go(&mut w, 0, truck, [9_000, 9_000], true);
        run(&mut w, 10);
        assert!(w.apply(PlayerId(0), &Action::Stop { units: vec![truck] }));
        let before = w.entities()[0].pos;
        run(&mut w, 20);
        assert_eq!(w.entities()[0].pos, before);
    }

    #[test]
    fn commands_for_missing_or_enemy_units_change_nothing() {
        let mut w = world();
        let theirs = spawn(&mut w, 1, "truck", [1_000, 1_000]);
        let before = state_hash(&w);
        assert!(!go(&mut w, 0, theirs, [5_000, 5_000], false));
        assert!(!go(&mut w, 0, UnitId(99), [5_000, 5_000], false));
        assert_eq!(state_hash(&w), before);
    }

    #[test]
    fn explosions_dent_the_ground_only_in_a_sandbox() {
        let explode = Action::Explode {
            at_cm: [5_050, 5_050],
            radius_cm: 300,
            depth_cm: 100,
        };
        let mut w = world();
        let before = state_hash(&w);
        assert!(!w.apply(PlayerId(0), &explode));
        assert_eq!(state_hash(&w), before, "not a move a player can make");

        w.allow_sandbox();
        assert!(w.apply(PlayerId(0), &explode));
        assert!(w.terrain().height_cm(50, 50) < -80);
        assert_ne!(state_hash(&w), before);
    }

    #[test]
    fn absurd_explosions_are_cut_down_to_size() {
        let mut w = world();
        w.allow_sandbox();
        let explode = Action::Explode {
            at_cm: [12_800, 12_800],
            radius_cm: i32::MAX,
            depth_cm: i32::MAX,
        };
        assert!(w.apply(PlayerId(0), &explode));
        assert_eq!(w.terrain().height_cm(10, 10), 0);
    }

    #[test]
    fn targets_outside_the_map_are_pulled_back_inside() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [25_000, 25_000]);
        go(&mut w, 0, truck, [i32::MAX, i32::MIN], false);
        run(&mut w, 1_000);
        let pos = w.entities()[0].pos;
        assert!(pos.x <= Fx::from_int(256) && pos.z >= Fx::ZERO, "{pos:?}");
        assert!(w.unit_is_idle(truck));
    }
}
