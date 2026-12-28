//! Which way units look once they have got to where they were sent, if the
//! order said so.

use super::orders::heading;
use super::{Entity, Order, Unit, World};
use crate::fx::{Fx, Vec2};
use crate::weapon::Weapon;

/// How long someone goes on looking for an enemy who has gone.
const QUIET_TICKS: u32 = 40;

/// The way a unit was told to look by the last order it began.
#[derive(Clone, Copy, Hash, Debug)]
pub(super) struct Front {
    /// Always of length 1.
    pub way: Vec2,
    /// They had somebody to shoot at until shortly before this tick.
    quiet_from: u32,
}

/// Which way an order says to look: from where it leads to another point.
/// Nothing if they are the same.
pub fn way_towards(to_cm: [i32; 2], towards_cm: Option<[i32; 2]>) -> Option<Vec2> {
    let towards_cm = towards_cm?;
    // Points from outside can be anywhere, also too far apart to subtract.
    let across = [0, 1].map(|i| {
        let far = i64::from(towards_cm[i]) - i64::from(to_cm[i]);
        far.clamp(-1_000_000, 1_000_000) as i32
    });
    let way = Vec2::from_cm(across).with_length(Fx::from_int(1));
    (way != Vec2::ZERO).then_some(way)
}

impl Front {
    pub(super) fn of(order: &Order) -> Option<Front> {
        let way = match order {
            Order::Move { facing, .. } => facing.0?,
            Order::FallBack { facing, .. } => Some(*facing).filter(|&way| way != Vec2::ZERO)?,
            _ => return None,
        };
        let quiet_from = 0;
        Some(Front { way, quiet_from })
    }
}

impl World {
    fn unit_of(&self, e: &Entity) -> &Unit {
        &self.units[usize::from(e.unit.0)]
    }

    /// For someone who is in their place. Whoever stopped on the way to fight
    /// is not.
    fn front_of(&self, e: &Entity) -> Option<Front> {
        let unit = self.unit_of(e);
        let there = e.goal.is_none() && e.berth.is_none() && !unit.halted;
        unit.front.0.filter(|_| there)
    }

    /// The way to turn when there is nobody to shoot at, and has not been for a
    /// moment. Hulls with a turret on them need not wait for that.
    pub(super) fn way_to_turn(&self, e: &Entity, hull: bool) -> Option<Vec2> {
        if let Some(way) = self.looks_out(e) {
            return Some(way);
        }
        let front = self.front_of(e)?;
        let free = hull && e.turret_in_hand().is_some() || self.tick >= front.quiet_from;
        free.then_some(front.way)
    }

    /// Which way someone in their place looks, and which way a weapon is set up
    /// for that. `target` is the way to whom they are aiming at.
    pub(super) fn stance(&self, e: &Entity, weapon: &Weapon, target: Option<Vec2>) -> (Vec2, Vec2) {
        if let Some(slit) = self.slit_of(e) {
            return (target.unwrap_or(slit), slit);
        }
        let told = self.front_of(e).map(|front| front.way);
        let idle = if e.aim == Vec2::ZERO {
            // Those who were told nothing expect the enemy where he was last.
            let unit = self.unit_of(e);
            let enemy = || unit.last_threat().map(|at| heading(e.pos, at));
            told.or_else(enemy).or(unit.ahead.0).unwrap_or(e.facing)
        } else {
            self.way_to_turn(e, false).unwrap_or(e.aim)
        };
        let way = target.unwrap_or(idle);
        if e.aim != Vec2::ZERO && weapon.covers(e.aim, way) {
            return (way, e.aim);
        }
        let aim = told.filter(|&told| weapon.covers(told, way));
        let aim = aim.unwrap_or(way);
        // Next to an edge it is turned aside a little to rest on that.
        let edge = weapon.rest.and_then(|_| self.rest_at(e.pos, aim));
        let edge = edge.filter(|&edge| weapon.covers(edge, way));
        (way, edge.unwrap_or(aim))
    }

    /// Which way a weapon is set up, or is going to be.
    pub(super) fn set_up_way(&self, e: &Entity) -> Option<Vec2> {
        if e.set_up > 0 {
            return Some(e.aim);
        }
        let unit = self.unit_of(e);
        unit.front.0.filter(|_| !unit.halted).map(|f| f.way)
    }

    /// Notes who has somebody to shoot at, so that they do not turn away from
    /// that every time one of the enemies is dead or out of sight.
    pub(super) fn watch_fronts(&mut self) {
        for i in 0..self.units.len() {
            if self.units[i].front.0.is_none() {
                continue;
            }
            let mut members = self.units[i].members.iter().map(|&m| self.index_of(m));
            let fights = members.any(|e| self.entities[e].target.is_some());
            if let Some(front) = self.units[i].front.0.as_mut().filter(|_| fights) {
                front.quiet_from = self.tick + QUIET_TICKS;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::vec::Vec;

    const EAST: [i32; 2] = [1_000, 0];
    const NORTH: [i32; 2] = [0, -1_000];

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    /// An order for player 0. `way` is the way to look.
    fn order(units: &[UnitId], to_cm: [i32; 2], way: Option<[i32; 2]>) -> Action {
        Action::Move {
            units: units.to_vec(),
            to_cm,
            queue: false,
            attack: false,
            towards_cm: way.map(|[x, z]| [to_cm[0] + x, to_cm[1] + z]),
            together: false,
        }
    }

    fn queued(action: Action) -> Action {
        let Action::Move {
            units,
            to_cm,
            towards_cm,
            ..
        } = action
        else {
            unreachable!()
        };
        Action::Move {
            units,
            to_cm,
            queue: true,
            attack: false,
            towards_cm,
            together: false,
        }
    }

    fn give(w: &mut World, action: &Action) {
        assert!(w.apply(PlayerId(0), action));
    }

    fn members(w: &World, unit: UnitId) -> Vec<&Entity> {
        w.entities().iter().filter(|e| e.unit == unit).collect()
    }

    /// How far a unit is spread out along a direction, and how far across it.
    fn spread(w: &World, unit: UnitId, way: [i32; 2]) -> (i32, i32) {
        let way = Vec2::from_cm(way).with_length(Fx::from_int(1));
        let along = |way: Vec2| {
            let at: Vec<i32> = members(w, unit)
                .iter()
                .map(|e| e.pos.dot(way).to_cm())
                .collect();
            at.iter().max().unwrap() - at.iter().min().unwrap()
        };
        (along(way), along(way.right()))
    }

    fn look(w: &World, unit: UnitId, way: [i32; 2]) -> bool {
        let way = Vec2::from_cm(way).with_length(Fx::from_int(1));
        let ahead = |v: Vec2| v.dot(way) > Fx::from_cm(99);
        members(w, unit)
            .iter()
            .all(|e| ahead(e.facing) && e.turret.is_none_or(ahead))
    }

    fn middle(w: &World, unit: UnitId) -> [i32; 2] {
        let all = members(w, unit);
        let sum = all.iter().fold([0, 0], |[x, z], e| {
            let at = e.pos.to_cm();
            [x + at[0], z + at[1]]
        });
        sum.map(|v| v / all.len() as i32)
    }

    fn settle(w: &mut World, units: &[UnitId]) {
        until(w, 1_200, |w| units.iter().all(|&u| w.unit_is_idle(u)));
        // The longest turn there is, for a tank.
        run(w, 60);
    }

    #[test]
    fn everyone_looks_the_way_they_were_told_once_they_are_there() {
        for kind in ["squad", "gunners", "tank", "assault_gun", "truck"] {
            for way in [EAST, NORTH, [-700, 700]] {
                let mut w = field();
                let unit = spawn(&mut w, 0, kind, [6_000, 9_000]);
                give(&mut w, &order(&[unit], [6_000, 6_000], Some(way)));
                settle(&mut w, &[unit]);
                assert!(look(&w, unit, way), "{kind} {way:?}");
                let [x, z] = middle(&w, unit);
                assert!((x - 6_000).abs() < 100 && (z - 6_000).abs() < 100);
            }
        }
    }

    #[test]
    fn a_squad_lines_up_across_the_way_it_looks() {
        for way in [EAST, NORTH, [700, 700]] {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", [6_000, 9_000]);
            give(&mut w, &order(&[squad], [6_000, 6_000], Some(way)));
            settle(&mut w, &[squad]);
            let (deep, wide) = spread(&w, squad, way);
            assert!(deep < 90 && (380..530).contains(&wide), "{deep}, {wide}");
        }
    }

    #[test]
    fn several_units_stand_side_by_side_and_keep_their_order() {
        let mut w = field();
        // From left to right as they will look, but coming from behind that.
        let units = [3_000, 5_000, 7_000, 9_000].map(|z| spawn(&mut w, 0, "squad", [2_000, z]));
        give(&mut w, &order(&units, [7_000, 6_000], Some(EAST)));
        settle(&mut w, &units);
        let at = units.map(|u| middle(&w, u));
        for [x, _] in at {
            assert!((x - 7_000).abs() < 100, "{at:?}");
        }
        for pair in at.windows(2) {
            let gap = pair[1][1] - pair[0][1];
            assert!((650..850).contains(&gap), "{at:?}");
        }
        assert!(units.iter().all(|&u| look(&w, u, EAST)));
    }

    #[test]
    fn more_units_than_fit_in_a_row_make_two() {
        let mut w = field();
        let units: Vec<UnitId> = (0..10)
            .map(|i| spawn(&mut w, 0, "truck", [1_500 + i * 900, 10_000]))
            .collect();
        give(&mut w, &order(&units, [6_400, 5_000], Some(NORTH)));
        settle(&mut w, &units);
        let mut rows: Vec<i32> = units.iter().map(|&u| middle(&w, u)[1]).collect();
        rows.sort_unstable();
        assert!(
            rows[4] - rows[0] < 120 && rows[9] - rows[5] < 120,
            "{rows:?}"
        );
        assert!(rows[5] - rows[4] > 400, "{rows:?}");
    }

    /// Ticks until the machine gun of a squad opens fire.
    fn first_burst(w: &mut World, guns: UnitId) -> u32 {
        let gunner = members(w, guns)[0].id;
        for tick in 0..200 {
            w.step();
            let fires = |e: &Event| matches!(e, Event::Shot { by, .. } if *by == gunner);
            if w.events().iter().any(fires) {
                return tick;
            }
        }
        panic!("it never fired");
    }

    #[test]
    fn a_machine_gun_is_ready_for_those_who_come_from_there() {
        let ready = |way| {
            let mut w = field();
            let guns = spawn(&mut w, 0, "gunners", [4_000, 9_000]);
            give(&mut w, &order(&[guns], [4_000, 6_000], way));
            settle(&mut w, &[guns]);
            spawn(&mut w, 1, "squad", [8_500, 6_000]);
            first_burst(&mut w, guns)
        };
        // Setting up takes 40 ticks.
        let (told, not_told) = (ready(Some(EAST)), ready(None));
        assert!(told < 25, "{told}");
        assert!(not_told > told + 25, "{not_told} against {told}");
    }

    #[test]
    fn a_machine_gun_sees_to_its_own_side_first() {
        let mut w = field();
        let guns = spawn(&mut w, 0, "gunners", [4_000, 9_000]);
        give(&mut w, &order(&[guns], [4_000, 6_000], Some(EAST)));
        // Both are in sight all the way, and the one to the north is closer.
        let ahead = spawn(&mut w, 1, "truck", [8_500, 6_000]);
        spawn(&mut w, 1, "truck", [4_000, 4_000]);
        until(&mut w, 400, |w| w.unit_is_idle(guns));
        run(&mut w, 30);
        let gunner = members(&w, guns)[0];
        let target = gunner.target.map(|t| w.entities[w.index_of(t)].unit);
        assert_eq!(target, Some(ahead));
        assert!(gunner.aim.x > Fx::from_cm(99), "{:?}", gunner.aim);
    }

    #[test]
    fn a_machine_gun_turns_on_a_flank_and_then_back() {
        let mut w = field();
        let guns = spawn(&mut w, 0, "gunners", [4_000, 9_000]);
        give(&mut w, &order(&[guns], [4_000, 6_000], Some(EAST)));
        settle(&mut w, &[guns]);
        let flank = spawn(&mut w, 1, "truck", [4_000, 2_500]);
        run(&mut w, 60);
        assert!(members(&w, guns)[0].aim.z < Fx::from_cm(-90));
        w.kill(flank);
        // Not at once: there may be more of them.
        run(&mut w, 20);
        assert!(members(&w, guns)[0].aim.z < Fx::from_cm(-90));
        run(&mut w, 60);
        assert!(members(&w, guns)[0].aim.x > Fx::from_cm(99));
        assert!(look(&w, guns, EAST));
    }

    /// Two walls near 58, 63. One is to the north of it and one to the east.
    fn corner() -> Terrain {
        let mut t = Terrain::flat(128);
        for i in 0..9 {
            t.build_wall(52 + i, 59, 160);
            t.build_wall(64, 62 + i, 160);
        }
        t
    }

    fn sheltered(w: &World, unit: UnitId, from: [i32; 2]) -> i32 {
        w.protection_of_unit(unit, Vec2::from_cm(from)).unwrap()
    }

    #[test]
    fn soldiers_look_for_cover_against_where_they_look() {
        let (far_north, far_east) = ([5_800, 1_000], [11_000, 6_200]);
        let sent = |way| {
            let mut w = world(corner());
            let squad = spawn(&mut w, 0, "squad", [5_800, 10_000]);
            give(&mut w, &order(&[squad], [5_800, 6_300], way));
            settle(&mut w, &[squad]);
            [far_north, far_east].map(|from| sheltered(&w, squad, from))
        };
        let (plain, north, east) = (sent(None), sent(Some(NORTH)), sent(Some(EAST)));
        assert!(plain[0] > 50 && plain[1] < 20, "{plain:?}");
        assert!(north[0] > 50 && north[1] < 20, "{north:?}");
        assert!(east[1] > 50 && east[0] < 20, "{east:?}");
    }

    #[test]
    fn a_known_enemy_matters_more_than_the_way_they_look() {
        let mut w = world(corner());
        let squad = spawn(&mut w, 0, "squad", [5_800, 10_000]);
        let enemy = Vec2::from_cm([5_800, 1_000]);
        w.notice(0, 0, enemy);
        give(&mut w, &order(&[squad], [5_800, 6_300], Some(EAST)));
        let goals = w.entities().iter().filter_map(|e| e.goal);
        let covered = goals.map(|at| w.cover.protection(&w.terrain, at, enemy, 150));
        assert!(covered.min().unwrap() > 40);
    }

    #[test]
    fn a_queued_order_has_a_way_to_look_too_and_a_later_one_replaces_it() {
        let mut w = field();
        let units = ["tank", "squad"].map(|kind| spawn(&mut w, 0, kind, [6_000, 9_000]));
        give(&mut w, &order(&units, [3_000, 9_000], Some(NORTH)));
        give(&mut w, &queued(order(&units, [3_000, 5_000], Some(EAST))));
        settle(&mut w, &units);
        assert!(units.iter().all(|&u| look(&w, u, EAST)));

        give(&mut w, &order(&units, [3_000, 9_000], None));
        settle(&mut w, &units);
        assert!(units.iter().all(|&u| look(&w, u, [0, 1_000])));
    }

    #[test]
    fn an_attack_move_ends_the_way_it_was_told() {
        let mut w = field();
        let guns = spawn(&mut w, 0, "gunners", [6_000, 11_000]);
        let enemy = spawn(&mut w, 1, "truck", [6_000, 3_500]);
        let Action::Move {
            units,
            to_cm,
            towards_cm,
            ..
        } = order(&[guns], [6_000, 6_000], Some(EAST))
        else {
            unreachable!()
        };
        let attack = Action::Move {
            units,
            to_cm,
            queue: false,
            attack: true,
            towards_cm,
            together: false,
        };
        give(&mut w, &attack);
        until(&mut w, 400, |w| w.units()[0].halted);
        run(&mut w, 20);
        // It stops for the enemy, and looks at him and not where it was told.
        assert!(!w.unit_is_idle(guns));
        assert!(members(&w, guns)[0].aim.z < Fx::from_cm(-95));
        w.kill(enemy);
        settle(&mut w, &[guns]);
        assert!(look(&w, guns, EAST));
        assert!(members(&w, guns)[0].aim.x > Fx::from_cm(99));
    }

    #[test]
    fn those_who_are_stopped_on_the_way_forget_it() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_000, 9_000]);
        give(&mut w, &order(&[tank], [6_000, 3_000], Some(EAST)));
        run(&mut w, 60);
        let stop = Action::Stop {
            units: [tank].to_vec(),
        };
        give(&mut w, &stop);
        run(&mut w, 60);
        assert!(look(&w, tank, NORTH));
    }

    #[test]
    fn the_preview_shows_the_places_they_are_then_sent_to() {
        let mut w = world(corner());
        let units = ["squad", "tank", "gunners"].map(|k| spawn(&mut w, 0, k, [8_000, 10_000]));
        let to_cm = [5_800, 6_200];
        let facing = way_towards(to_cm, Some([6_800, 6_200]));
        let mut shown = w.preview_move(PlayerId(0), &units, Vec2::from_cm(to_cm), facing, false);
        give(&mut w, &order(&units, to_cm, Some(EAST)));
        let mut goals: Vec<Vec2> = w.entities().iter().filter_map(|e| e.goal).collect();
        goals.sort_by_key(|p| p.to_cm());
        shown.sort_by_key(|place| place.at.to_cm());
        assert_eq!(goals, shown.iter().map(|p| p.at).collect::<Vec<_>>());
    }

    #[test]
    fn a_line_that_a_wall_cuts_short_moves_together_and_not_into_a_heap() {
        let mut t = Terrain::flat(128);
        for i in 0..40 {
            t.build_wall(62, 40 + i, 250);
        }
        let mut w = world(t);
        let units: Vec<UnitId> = (0..8)
            .map(|i| spawn(&mut w, 0, "squad", [2_000 + i * 900, 10_000]))
            .collect();
        let to = Vec2::from_cm([6_000, 6_000]);
        let north = Some(Vec2::from_cm([0, -100]));
        let shown = w.preview_move(PlayerId(0), &units, to, north, false);
        for (i, a) in shown.iter().enumerate() {
            for b in &shown[..i] {
                let (a, b) = (a.at, b.at);
                assert!((a - b).length() > Fx::from_cm(50), "{a:?} {b:?}");
            }
        }
    }

    #[test]
    fn the_preview_knows_how_safe_the_ends_of_a_line_are() {
        let mut t = Terrain::flat(128);
        t.dig_trench(&[[6_400, 6_050], [9_000, 6_050]]);
        let mut w = world(t);
        let squad = spawn(&mut w, 0, "squad", [6_000, 10_000]);
        let to = Vec2::from_cm([5_700, 6_050]);
        let north = Some(Vec2::from_cm([0, -100]));
        let shown = w.preview_move(PlayerId(0), &[squad], to, north, false);
        let dug = |at: Vec2| w.ground_cm(at) < -100;
        let inside: Vec<_> = shown.iter().filter(|p| dug(p.at)).collect();
        assert!(inside.iter().any(|p| p.at.x - to.x > Fx::from_int(7)));
        let safe: Vec<_> = inside.iter().map(|p| p.protection.unwrap()).collect();
        assert!(safe.iter().all(|&safe| safe > 40), "{safe:?}");
    }

    #[test]
    fn a_preview_of_a_queued_order_begins_where_the_last_one_ends() {
        let mut w = field();
        let units = [("tank", 5_000), ("squad", 7_000)];
        let units = units.map(|(kind, x)| spawn(&mut w, 0, kind, [x, 9_000]));
        give(&mut w, &order(&units[..1], [9_000, 9_000], None));
        give(&mut w, &order(&units[1..], [3_000, 9_000], None));
        let (to_cm, way) = ([6_000, 4_000], way_towards([0, 0], Some(NORTH)));
        let ask = |queue| w.preview_move(PlayerId(0), &units, Vec2::from_cm(to_cm), way, queue);
        let (now, shown) = (ask(false), ask(true));
        // The tank will be on the right by then, and is not yet.
        assert!(now[0].at.x < now[1].at.x && shown[0].at.x > shown[1].at.x);
        give(&mut w, &queued(order(&units, to_cm, Some(NORTH))));
        settle(&mut w, &units);
        assert!((members(&w, units[0])[0].pos - shown[0].at).length() < Fx::from_int(1));
    }

    #[test]
    fn a_way_to_where_they_are_sent_is_none() {
        assert_eq!(way_towards([5, 5], None), None);
        assert_eq!(way_towards([5, 5], Some([5, 5])), None);
        let far = way_towards([i32::MIN, 0], Some([i32::MAX, 0]));
        assert_eq!(far, Some(Vec2::from_cm([100, 0])));

        let sent = |towards_cm| {
            let mut w = field();
            let unit = spawn(&mut w, 0, "squad", [6_000, 9_000]);
            let mut action = order(&[unit], [6_000, 6_000], None);
            if let Action::Move { towards_cm: t, .. } = &mut action {
                *t = towards_cm;
            }
            give(&mut w, &action);
            run(&mut w, 200);
            state_hash(&w)
        };
        assert_eq!(sent(Some([6_000, 6_000])), sent(None));
        assert_ne!(sent(Some([6_000, 5_000])), sent(None));
    }
}
