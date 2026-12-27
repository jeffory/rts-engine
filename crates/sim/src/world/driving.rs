//! How vehicles drive: which way round they go somewhere, and how they turn.

use super::{Entity, Order, World};
use crate::data::UnitKind;
use crate::fx::{Fx, Vec2};

/// Which way round a vehicle goes to its place.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Gear {
    Ahead,
    Back,
}

impl World {
    /// Which way round someone drives who wants to go this way, with so much left
    /// until its goal: the way that gets it there sooner. It stays with that until
    /// it would have to turn nearly right round.
    pub(super) fn choose_gear(&self, e: &Entity, way: Vec2, left: Fx) -> Gear {
        let unit = &self.units[usize::from(e.unit.0)];
        let kind = self.data.unit(unit.kind);
        if kind.reverse_per_tick == Fx::ZERO {
            return Gear::Ahead;
        }
        if let Some(gear) = e.gear.filter(|gear| !far_off(e.facing, gear.nose(way))) {
            return gear;
        }
        // Whoever falls back is in a hurry, and turns round once it is there.
        let look = unit.front.0.filter(|_| !unit.falls_back());
        let look = look.map(|front| front.way);
        if look.is_some_and(|look| backs_off(e, look, way)) {
            return Gear::Back;
        }
        let fights = match unit.orders.front() {
            Some(Order::Attack { .. } | Order::Raze { .. }) => true,
            Some(Order::Move { attack, .. }) => *attack && look.is_none(),
            _ => false,
        };
        if fights {
            // It would come at them with its back.
            return Gear::Ahead;
        }
        let ticks = |gear: Gear, speed: Fx| {
            let nose = gear.nose(way);
            let last = look.map_or(0, |look| kind.turn_per_tick.ticks(nose, look));
            let first = kind.turn_per_tick.ticks(e.facing, nose);
            first + last + ((left / speed).raw() >> 16)
        };
        let ahead = ticks(Gear::Ahead, kind.speed_per_tick);
        if ticks(Gear::Back, kind.reverse_per_tick) < ahead {
            Gear::Back
        } else {
            Gear::Ahead
        }
    }
}

impl Gear {
    /// Which way the front points when it goes this way.
    fn nose(self, way: Vec2) -> Vec2 {
        match self {
            Gear::Ahead => way,
            Gear::Back => -way,
        }
    }
}

/// More than 110 degrees.
fn far_off(facing: Vec2, nose: Vec2) -> bool {
    facing.dot(nose) < Fx::from_cm(-34)
}

/// Whether someone is told to go back from where it looks, and to go on looking
/// there. Then it does not turn round, however far that is.
fn backs_off(e: &Entity, look: Vec2, way: Vec2) -> bool {
    let one = Fx::from_int(1);
    let there = e.goal.map_or(way, |goal| (goal - e.pos).with_length(one));
    let half = Fx::from_cm(50);
    look.dot(there) < -half && look.dot(e.facing) > Fx::ZERO && e.facing.dot(way) < half
}

/// One tick of driving. `wish` is where it wants to go in that time, and `look`
/// the way it is to face when it stands.
pub(super) fn drive(e: &mut Entity, kind: &UnitKind, wish: Vec2, look: Option<Vec2>) {
    let gear = e.gear.unwrap_or(Gear::Ahead);
    let aim = if wish == Vec2::ZERO {
        look.unwrap_or(e.facing)
    } else {
        gear.nose(wish)
    };
    let aim = aim.with_length(Fx::from_int(1));
    let against = e.velocity.dot(gear.nose(e.facing)) < Fx::ZERO;
    e.facing = kind.turn_per_tick.apply(e.facing, aim);
    // It slows down for corners and turns sharp ones on the spot.
    let turned = e.facing.dot(aim).max(Fx::ZERO);
    let target = wish.length() * turned * turned * turned;
    let speed = e.velocity.length();
    let brakes = kind.accel_per_tick * Fx::from_int(3);
    let speed = if against {
        // It still rolls the other way, and has to stand first.
        (brakes - speed).min(Fx::ZERO)
    } else {
        target.clamp(speed - brakes, speed + kind.accel_per_tick)
    };
    e.velocity = gear.nose(e.facing) * speed;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::{run, spawn};
    use alloc::vec;
    use alloc::vec::Vec;

    /// The middle of the map, where everything here sets off.
    const HERE: [i32; 2] = [6_400, 6_400];
    const SOUTH: [i32; 2] = [0, 1_000];

    fn on(terrain: Terrain) -> World {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        w
    }

    /// One vehicle on level ground, looking south.
    fn with(kind: &str) -> World {
        let mut w = on(Terrain::flat(128));
        set_down(&mut w, kind);
        w
    }

    fn set_down(w: &mut World, kind: &str) {
        spawn(w, 0, kind, HERE);
        let south = Vec2::from_cm([0, 100]);
        w.entities[0].facing = south;
        w.entities[0].turret = w.entities[0].turret.map(|_| south);
    }

    /// Sends it so far from the middle, and says which way to look there.
    fn send(w: &mut World, by: [i32; 2], look: Option<[i32; 2]>) {
        order(w, by, look, false);
    }

    fn order(w: &mut World, by: [i32; 2], look: Option<[i32; 2]>, attack: bool) {
        let to_cm = [HERE[0] + by[0], HERE[1] + by[1]];
        let action = Action::Move {
            units: vec![UnitId(0)],
            to_cm,
            queue: false,
            attack,
            towards_cm: look.map(|[x, z]| [to_cm[0] + x, to_cm[1] + z]),
            together: false,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    struct Drive {
        ticks: u32,
        /// In hundredths of a radian, so half a circle is 314.
        turned: i32,
        /// The greatest speed ahead and back, in centimetres a tick.
        ahead: i32,
        back: i32,
    }

    /// Runs until it is there, has turned the way it is to look, and stands.
    fn follow(w: &mut World) -> Drive {
        let mut drive = Drive {
            ticks: 0,
            turned: 0,
            ahead: 0,
            back: 0,
        };
        let mut turned = Fx::ZERO;
        loop {
            let before = w.entities[0].clone();
            w.step();
            let now = &w.entities[0];
            // It turns so little in a tick that the sine is as good as the angle.
            let turn = before.facing.cross(now.facing);
            turned += turn.max(-turn);
            let speed = now.velocity.dot(now.facing).to_cm();
            drive.ahead = drive.ahead.max(speed);
            drive.back = drive.back.max(-speed);
            if w.unit_is_idle(UnitId(0)) && turn == Fx::ZERO && now.velocity == Vec2::ZERO {
                drive.turned = turned.to_cm();
                return drive;
            }
            drive.ticks += 1;
            assert!(drive.ticks < 1_200, "still at {:?}", now.pos.to_cm());
        }
    }

    fn away_from(w: &World, by: [i32; 2]) -> i32 {
        let place = Vec2::from_cm([HERE[0] + by[0], HERE[1] + by[1]]);
        (w.entities[0].pos - place).length().to_cm()
    }

    #[test]
    fn a_vehicle_sent_a_short_way_back_reverses_and_keeps_its_front_where_it_was() {
        for kind in ["tank", "truck"] {
            for by in [[0, -200], [0, -1_200], [300, -1_000]] {
                let mut w = with(kind);
                send(&mut w, by, None);
                let drive = follow(&mut w);
                assert!(away_from(&w, by) < 60);
                assert_eq!(drive.ahead, 0, "{kind} {by:?}");
                assert!(w.entities[0].facing.z > Fx::from_cm(95), "{kind} {by:?}");
            }
        }
    }

    #[test]
    fn it_is_slower_backwards_than_forwards() {
        let mut w = with("tank");
        send(&mut w, [0, -1_500], None);
        let back = follow(&mut w);
        let mut w = with("tank");
        send(&mut w, [0, 1_500], None);
        let ahead = follow(&mut w);
        assert_eq!((back.back, ahead.ahead), (15, 25));
        assert!(back.ticks > ahead.ticks + 20);
    }

    #[test]
    fn a_long_way_back_it_turns_round_because_that_is_quicker() {
        for kind in ["tank", "truck"] {
            let mut w = with(kind);
            send(&mut w, [0, -5_000], None);
            let drive = follow(&mut w);
            assert_eq!(drive.back, 0, "{kind}");
            assert!((310..320).contains(&drive.turned), "{}", drive.turned);
        }
    }

    #[test]
    fn a_vehicle_that_cannot_reverse_turns_round() {
        let mut w = with("assault_gun");
        send(&mut w, [0, -1_000], None);
        let drive = follow(&mut w);
        assert_eq!(drive.back, 0);
        assert!(w.entities[0].facing.z < Fx::from_cm(-95));
    }

    #[test]
    fn told_to_go_on_looking_there_it_reverses_all_the_way() {
        for by in [[0, -5_800], [2_500, -5_000], [-2_500, -5_000]] {
            let mut w = with("tank");
            send(&mut w, by, Some(SOUTH));
            let drive = follow(&mut w);
            assert!(away_from(&w, by) < 60);
            assert_eq!(drive.ahead, 0, "{by:?}");
            // At most aside to point its back at the place, and back again.
            assert!(drive.turned < 100, "{by:?}: {}", drive.turned);
            assert!(w.entities[0].facing.z > Fx::from_cm(99));
        }
    }

    #[test]
    fn whoever_already_faces_the_way_there_does_not_turn_round_to_reverse() {
        let mut w = with("tank");
        send(&mut w, [0, 5_000], Some([0, -1_000]));
        let drive = follow(&mut w);
        assert_eq!(drive.back, 0);
        assert!((310..325).contains(&drive.turned), "{}", drive.turned);
        assert!(w.entities[0].facing.z < Fx::from_cm(-99));
    }

    #[test]
    fn whoever_goes_to_fight_somewhere_does_not_come_backwards() {
        let mut w = with("tank");
        order(&mut w, [0, -1_000], None, true);
        assert_eq!(follow(&mut w).back, 0);

        let mut w = World::new(GameData::from_json(DATA).unwrap(), Terrain::flat(128), 1);
        set_down(&mut w, "tank");
        // Just out of range.
        let target = spawn(&mut w, 1, "truck", [HERE[0], 100]);
        let action = Action::Attack {
            units: vec![UnitId(0)],
            target,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &action));
        run(&mut w, 60);
        assert!(w.entities[0].facing.z < Fx::from_cm(-95));
    }

    #[test]
    fn a_fighting_retreat_goes_backwards() {
        let mut w = with("tank");
        order(&mut w, [0, -5_000], Some(SOUTH), true);
        assert_eq!(follow(&mut w).ahead, 0);
    }

    #[test]
    fn it_never_turns_more_than_it_has_to_or_changes_its_mind() {
        let mut wrong = Vec::new();
        for kind in ["tank", "truck"] {
            for metres in [1, 3, 8, 15, 20, 25, 40] {
                // The way there, with its angle from the way it looks.
                for (angle, x, z) in [
                    (0, 0, 100),
                    (52, 50, 87),
                    (105, 87, 50),
                    (157, 100, 0),
                    (183, 97, -26),
                    (209, 87, -50),
                    (236, 71, -71),
                    (262, 50, -87),
                    (288, 26, -97),
                    (314, 0, -100),
                ] {
                    let mut w = with(kind);
                    let by = [x * metres, z * metres];
                    send(&mut w, by, None);
                    let drive = follow(&mut w);
                    let need = if drive.back > 0 { 314 - angle } else { angle };
                    let mixed = drive.ahead > 0 && drive.back > 0;
                    // It already rolls while it turns, so it drives a bow.
                    if mixed || drive.turned > need + 50 {
                        wrong.push((kind, metres, angle, drive.turned, drive.back));
                    }
                }
            }
        }
        assert_eq!(wrong, []);
    }

    #[test]
    fn whatever_way_it_is_to_look_there_it_goes_one_way_only() {
        let ways = [
            [0, 1_000],
            [700, 700],
            [1_000, 0],
            [700, -700],
            [0, -1_000],
            [-700, -700],
            [-1_000, 0],
            [-700, 700],
        ];
        let mut wrong = Vec::new();
        for look in ways {
            for way in ways {
                for tens in [5, 20, 50] {
                    let mut w = with("tank");
                    let by = way.map(|cm| cm * tens / 10);
                    send(&mut w, by, Some(look));
                    let drive = follow(&mut w);
                    // Half a turn to set off and half a turn at the end is the
                    // most that can be needed.
                    let mixed = drive.ahead > 0 && drive.back > 0;
                    if mixed || drive.turned > 2 * 314 + 50 {
                        wrong.push((look, by, drive.turned, drive.ahead, drive.back));
                    }
                }
            }
        }
        assert_eq!(wrong, []);
    }

    #[test]
    fn it_brakes_before_it_goes_the_other_way() {
        let mut w = with("tank");
        send(&mut w, [0, 5_000], None);
        run(&mut w, 60);
        let at = (w.entities[0].pos - Vec2::from_cm(HERE)).to_cm();
        send(&mut w, [0, at[1] - 1_000], None);
        let brakes = w.data().unit(w.units[0].kind).accel_per_tick * Fx::from_cm(301);
        let mut before = w.entities[0].velocity;
        for _ in 0..100 {
            w.step();
            let now = w.entities[0].velocity;
            assert!((now - before).length() <= brakes, "{before:?} {now:?}");
            assert_eq!(w.entities[0].facing, Vec2::from_cm([0, 100]));
            before = now;
        }
        assert!(before.z < Fx::ZERO, "{before:?}");
    }

    #[test]
    fn it_backs_over_a_trench_without_turning() {
        let mut terrain = Terrain::flat(128);
        terrain.dig_trench(&[[1_000, 5_000], [11_800, 5_000]]);
        let mut w = on(terrain);
        set_down(&mut w, "tank");
        send(&mut w, [0, -3_000], Some(SOUTH));
        let mut slowest = Fx::MAX;
        while !w.unit_is_idle(UnitId(0)) {
            let before = w.entities[0].pos;
            w.step();
            assert!(w.tick() < 600);
            if (46..54).contains(&(before.z.to_cm() / 100)) {
                slowest = slowest.min((w.entities[0].pos - before).length());
            }
            assert!(w.entities[0].facing.z > Fx::from_cm(99));
        }
        // Half of its speed in reverse, which is 15 cm.
        assert!((6..=9).contains(&slowest.to_cm()), "{slowest:?}");
    }

    #[test]
    fn a_road_that_bends_is_followed_backwards_to_the_end() {
        let mut terrain = Terrain::flat(128);
        for z in 30..60 {
            for x in 0..60 {
                terrain.build_wall(x, z, 300);
            }
        }
        let mut w = on(terrain);
        set_down(&mut w, "tank");
        // Round the corner of the wall, and then to the west.
        send(&mut w, [-2_000, -4_500], Some(SOUTH));
        let drive = follow(&mut w);
        assert_eq!(drive.ahead, 0);
        assert!(drive.turned < 330, "{}", drive.turned);
    }
}
