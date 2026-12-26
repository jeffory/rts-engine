//! Edges to rest a gun on: where they are, which way the gun then points, and
//! who gets to stand there.

use super::orders::heading;
use super::{Entity, Unit, World};
use crate::cover::edge_cm;
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::weapon::Rest;

/// What an edge for the gun is worth next to protection, which is in percent.
/// For a companion, which would only take it from somebody, it is the reverse.
const REST_WORTH: i32 = 25;
/// So far a gun is turned aside to rest on an edge, in hundredths of what it is
/// turned from: about 22 degrees either way. Any further, and an enemy a little
/// to the other side would be outside its arc.
const ASIDE_CM: [i32; 3] = [0, 40, -40];

/// Whoever goes no further than this still expects the enemy where they did.
const SHORT_M: i32 = 5;

/// What someone thinks of an edge towards where the enemy is expected.
#[derive(Clone, Copy)]
pub(super) enum Edge {
    /// It is good for resting a gun on it.
    Wants(Vec2),
    /// It is for others.
    Leaves(Vec2),
}

impl World {
    /// Which way a gun would point if it were rested on an edge here to cover
    /// some direction. Without an edge there is no answer.
    pub(super) fn rest_at(&self, at: Vec2, way: Vec2) -> Option<Vec2> {
        let one = Fx::from_int(1);
        let mut ways = ASIDE_CM
            .map(|cm| (way + way.right() * Fx::from_cm(cm)).with_length(one))
            .into_iter();
        ways.find(|&way| edge_cm(&self.terrain, at, way).is_some())
    }

    /// What a place is worth because of an edge, to someone who likes them for
    /// a gun or leaves them to others.
    pub(super) fn edge_worth(&self, at: Vec2, edge: Option<Edge>) -> i32 {
        match edge {
            Some(Edge::Wants(way)) if self.rest_at(at, way).is_some() => REST_WORTH,
            Some(Edge::Leaves(way)) if self.rest_at(at, way).is_some() => -REST_WORTH,
            _ => 0,
        }
    }

    /// What someone's gun gains from the edge that it rests on now.
    pub(super) fn resting(&self, me: &Entity) -> Option<Rest> {
        let rest = self.weapon_of(me)?.rest?;
        let up = me.berth.is_none() && me.aim != Vec2::ZERO;
        (up && edge_cm(&self.terrain, me.pos, me.aim).is_some()).then_some(rest)
    }

    /// Whether someone has their gun on an edge.
    pub fn is_resting(&self, me: &Entity) -> bool {
        self.resting(me).is_some()
    }

    /// The member of a unit whose gun can be rested, as its place in the list.
    pub(super) fn gunner_of(&self, unit: usize) -> Option<usize> {
        let mut members = self.units[unit].members.iter();
        members.position(|&m| self.can_rest(&self.entities[self.index_of(m)]))
    }

    pub(super) fn can_rest(&self, me: &Entity) -> bool {
        self.weapon_of(me).is_some_and(|w| w.rest.is_some())
    }

    /// Whether a new unit of some kind has such a gun.
    pub(super) fn comes_with_gun(&self, kind: UnitKindId) -> bool {
        let first = self.data.unit(kind).weapons.first();
        first.is_some_and(|&w| self.data.weapon(w).rest.is_some())
    }

    /// Where a unit expects the enemy, seen from some place. If it was `told`
    /// to look ahead, then there. Otherwise where it last saw them, or ahead.
    pub(super) fn expected(&self, unit: Option<usize>, at: Vec2, ahead: Vec2, told: bool) -> Vec2 {
        let Some(unit) = unit.filter(|_| !told) else {
            return ahead;
        };
        let enemy = self.units[unit].last_threat();
        enemy.map_or_else(
            || self.still_ahead(unit, at, ahead),
            |them| heading(at, them),
        )
    }

    /// Which way is ahead for a unit that goes somewhere.
    pub(super) fn still_ahead(&self, unit: usize, to: Vec2, ahead: Vec2) -> Vec2 {
        let far = (to - self.position(unit, false)).length() > Fx::from_int(SHORT_M);
        self.units[unit].ahead.0.filter(|_| !far).unwrap_or(ahead)
    }

    /// The same for the gun of a unit that has its orders. Nothing if nobody
    /// ever told it anything and it saw no enemy.
    pub(super) fn front_for_gun(&self, unit: usize, at: Vec2) -> Option<Vec2> {
        let Unit { front, ahead, .. } = &self.units[unit];
        let enemy = || self.units[unit].last_threat();
        let told = front.0.map(|front| front.way);
        told.or_else(|| enemy().map(|them| heading(at, them)))
            .or(ahead.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::fx::Fx;
    use crate::terrain::Surface;
    use crate::testing::battle::*;
    use crate::world::Stage;
    use alloc::vec::Vec;

    /// A trench from west to east at z = 60 m, with a floor two cells wide.
    fn trench() -> World {
        let mut w = field();
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        // Only now does everybody know about it.
        w.step();
        w
    }

    fn gunner(w: &World, unit: UnitId) -> &Entity {
        let mut mine = w.entities().iter().filter(|e| e.unit == unit);
        mine.find(|e| w.can_rest(e)).expect("somebody has the gun")
    }

    fn cell(at: Vec2) -> [i32; 2] {
        at.to_cm().map(|cm| cm / 100)
    }

    #[test]
    fn a_gunner_sent_near_a_trench_rests_the_gun_on_its_far_edge() {
        let mut w = trench();
        let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
        go(&mut w, 0, unit, [6_000, 6_200], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        run(&mut w, 45);
        let me = gunner(&w, unit);
        // They came from the south, so the front is in the north.
        assert_eq!(cell(me.pos)[1], 59);
        assert!(w.is_resting(me));
        assert!(me.aim.z < Fx::from_cm(-70), "{:?}", me.aim);
        assert_eq!(w.gun_of(me, 100).0, Stage::Ready);
    }

    #[test]
    fn the_edge_is_the_one_towards_the_enemy() {
        let mut w = trench();
        let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
        let enemy = spawn(&mut w, 1, "truck", [6_000, 12_700]);
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([6_000, 12_700]));
        go(&mut w, 0, unit, [6_000, 5_900], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        run(&mut w, 45);
        let me = gunner(&w, unit);
        assert_eq!(cell(me.pos)[1], 60);
        assert!(
            w.is_resting(me) && me.aim.z > Fx::from_cm(70),
            "{:?}",
            me.aim
        );
    }

    #[test]
    fn the_player_can_choose_the_other_edge() {
        let to_cm = [6_000, 6_000];
        for (way, row) in [(1_000, 60), (-1_000, 59)] {
            let mut w = trench();
            let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
            // What the player says counts more than an enemy in the other way.
            let enemy = spawn(&mut w, 1, "truck", [12_000, 12_000]);
            let there = Vec2::from_cm([6_000, 6_000 - 6 * way]);
            w.notice(0, usize::from(enemy.0), there);
            let order = Action::Move {
                units: [unit].to_vec(),
                to_cm,
                queue: false,
                attack: false,
                towards_cm: Some([6_000, 6_000 + way]),
                together: false,
            };
            assert!(w.apply(PlayerId(0), &order));
            until(&mut w, 400, |w| w.unit_is_idle(unit));
            run(&mut w, 45);
            let me = gunner(&w, unit);
            assert_eq!(cell(me.pos)[1], row);
            assert!(w.is_resting(me));
            let ahead = me
                .aim
                .dot(Vec2::from_cm([0, way]).with_length(Fx::from_int(1)));
            assert!(ahead > Fx::from_cm(70), "{:?}", me.aim);
        }
    }

    #[test]
    fn a_step_aside_does_not_turn_the_front_round() {
        let mut w = trench();
        let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
        go(&mut w, 0, unit, [6_000, 6_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        // They came from the south. Now they go a little to the south-east.
        let to = [6_200, 6_100];
        let there = Vec2::from_cm(to);
        let preview = w.preview_move(PlayerId(0), &[unit], there, None, false);
        go(&mut w, 0, unit, to, false);
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        run(&mut w, 45);
        let me = gunner(&w, unit);
        assert!(w.is_resting(me) && me.aim.z < Fx::ZERO, "{:?}", me.aim);
        let shown = preview.iter().find(|p| p.rests).expect("an edge");
        assert!(shown.gun.is_some_and(|way| way.z < Fx::ZERO));
        // Further away it does.
        go(&mut w, 0, unit, [6_800, 6_900], false);
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        run(&mut w, 100);
        assert!(gunner(&w, unit).aim.z > Fx::ZERO);
    }

    /// Whichever edge he is at when they come.
    #[test]
    fn he_fires_from_the_edge_towards_an_enemy_who_comes_later() {
        for hop in [[6_000, 5_950], [6_000, 6_100], [6_080, 6_000]] {
            let mut w = trench();
            let unit = spawn(&mut w, 0, "gunners", [6_000, 6_000]);
            run(&mut w, 2);
            go(&mut w, 0, unit, hop, false);
            run(&mut w, 100);
            let enemy = spawn(&mut w, 1, "squad", [6_000, 1_500]);
            let mut rested = 0;
            for _ in 0..400 {
                for e in &mut w.entities {
                    e.health = 60;
                }
                w.step();
                let me = gunner(&w, unit);
                rested += u32::from(me.target.is_some() && w.is_resting(me));
            }
            let me = gunner(&w, unit);
            assert!(
                rested > 200,
                "{hop:?} {rested} {:?} {:?}",
                me.pos.to_cm(),
                me.aim
            );
            assert!(w.units[usize::from(enemy.0)].members.len() == 4);
        }
    }

    #[test]
    fn a_wreck_or_a_broken_wall_will_do_but_not_a_whole_one() {
        for (height, rests) in [(130, true), (200, true), (320, false)] {
            let mut w = field();
            for x in 57..63 {
                w.terrain.build_wall(x, 58, height);
            }
            w.step();
            let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
            go(&mut w, 0, unit, [6_000, 6_100], false);
            until(&mut w, 400, |w| w.unit_is_idle(unit));
            run(&mut w, 45);
            assert_eq!(w.is_resting(gunner(&w, unit)), rests, "{height} cm");
        }
    }

    #[test]
    fn on_an_edge_the_gun_is_ready_sooner() {
        let ticks = |w: &mut World| {
            spawn(w, 0, "gunners", [6_000, 5_950]);
            until(w, 100, |w| {
                w.gun_of(&w.entities()[0], 100).0 == Stage::Ready
            })
        };
        let (open, edge) = (ticks(&mut field()), ticks(&mut trench()));
        assert_eq!((open, edge), (40, 20));
    }

    #[test]
    fn on_an_edge_it_hits_more_often() {
        // The same ground in front, and the same height above the enemy.
        let hits = |trench: bool| {
            let mut w = field();
            if trench {
                for x in 40..80 {
                    w.terrain.shape(x, 60, 100, Surface::Soil);
                }
            }
            let unit = spawn(&mut w, 0, "gunners", [6_000, 5_950]);
            for m in w.units[usize::from(unit.0)].members.split_off(1) {
                w.entities.retain(|e| e.id != m);
            }
            spawn(&mut w, 1, "truck", [6_000, 10_300]);
            let mut hits = 0;
            for _ in 0..1_500 {
                for e in &mut w.entities {
                    e.health = 10_000;
                }
                w.step();
                let hit = |e: &&crate::world::Event| matches!(e, crate::world::Event::Shot { by, hit: true, .. } if by.0 == 0);
                hits += w.events().iter().filter(hit).count();
            }
            assert_eq!(w.is_resting(&w.entities()[0]), trench);
            hits
        };
        let (open, edge) = (hits(false), hits(true));
        assert!(edge * 100 > open * 130, "{open} and {edge}");
    }

    #[test]
    fn a_gun_that_waits_is_turned_to_the_edge_and_still_covers_the_front() {
        let mut w = field();
        // The wall is to the south-east of them, and they face south.
        for i in 0..4 {
            w.terrain.build_wall(60 + i, 62 - i, 120);
            w.terrain.build_wall(61 + i, 62 - i, 120);
        }
        spawn(&mut w, 0, "gunners", [6_050, 6_050]);
        run(&mut w, 60);
        let me = &w.entities()[0];
        assert!(w.is_resting(me), "{:?} {:?}", me.pos.to_cm(), me.aim);
        let weapon = w.weapon_of(me).unwrap();
        // And 20 degrees to either side of it.
        for ahead in [[-36, 100], [0, 100], [36, 100]] {
            assert!(weapon.covers(me.aim, Vec2::from_cm(ahead)), "{ahead:?}");
        }
    }

    /// Or an enemy a little to the other side would have him start again.
    #[test]
    fn a_gun_is_not_turned_so_far_that_half_the_front_is_outside_its_arc() {
        let mut w = field();
        // Only to be had about 40 degrees from the south.
        w.terrain.build_wall(61, 61, 120);
        w.step();
        let south = Vec2::from_cm([0, 100]);
        let at = Vec2::from_cm([6_045, 6_045]);
        assert!(edge_cm(&w.terrain, at, Vec2::from_cm([64, 77])).is_some());
        assert_eq!(w.rest_at(at, south), None);
    }

    #[test]
    fn long_after_a_fight_the_gun_still_points_where_the_enemy_was() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
        go(&mut w, 0, unit, [6_000, 7_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        // It came from the south, and sees somebody in the west.
        let enemy = spawn(&mut w, 1, "truck", [12_000, 1_000]);
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([1_000, 7_000]));
        run(&mut w, 500);
        assert!(w.units[0].threats.is_empty());
        for e in &mut w.entities {
            (e.set_up, e.aim) = (0, Vec2::ZERO);
        }
        w.step();
        let me = gunner(&w, unit);
        assert!(me.aim.x < Fx::from_cm(-90), "{:?}", me.aim);
    }

    #[test]
    fn once_the_edge_is_gone_so_is_what_it_was_good_for() {
        let mut w = trench();
        spawn(&mut w, 0, "gunners", [6_000, 5_950]);
        run(&mut w, 30);
        assert!(w.is_resting(&w.entities()[0]));
        for x in 55..65 {
            for z in 50..65 {
                w.terrain.shape(x, z, 0, Surface::Soil);
            }
        }
        assert!(!w.is_resting(&w.entities()[0]));
    }

    #[test]
    fn the_preview_says_where_the_gun_will_rest() {
        let mut w = trench();
        let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
        let to = Vec2::from_cm([6_000, 6_200]);
        let places = w.preview_move(PlayerId(0), &[unit], to, None, false);
        let rests = places.iter().filter(|p| p.rests);
        let rests: Vec<_> = rests.filter_map(|p| Some((p.at, p.gun?))).collect();
        assert_eq!(rests.len(), 1, "only one of them has a gun");
        go(&mut w, 0, unit, [6_000, 6_200], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        run(&mut w, 45);
        let me = gunner(&w, unit);
        assert!((me.pos - rests[0].0).length() < Fx::from_cm(40));
        assert!(me.aim.dot(rests[0].1) > Fx::from_cm(90));

        let to = Vec2::from_cm([6_000, 9_500]);
        let open = w.preview_move(PlayerId(0), &[unit], to, None, false);
        assert!(open.iter().all(|p| !p.rests));
        let squad = spawn(&mut w, 0, "squad", [5_000, 9_000]);
        let to = Vec2::from_cm([4_600, 6_200]);
        let others = w.preview_move(PlayerId(0), &[squad], to, None, false);
        assert!(others.iter().all(|p| !p.rests && p.gun.is_none()));
    }

    #[test]
    fn the_preview_says_which_way_the_gun_will_point() {
        // The legs before, the last one, and which way to look there.
        type Case = (&'static [[i32; 2]], [i32; 2], Option<[i32; 2]>);
        let cases: [Case; 5] = [
            (&[], [6_000, 2_000], None),
            (&[], [6_000, 2_000], Some([9_000, 3_000])),
            // Round a wall, and then along a trench.
            (&[], [10_000, 9_000], None),
            (&[], [7_000, 6_050], None),
            // From where the orders before end, and not from here.
            (&[[2_000, 9_000]], [2_000, 2_000], None),
        ];
        for (legs, to_cm, towards_cm) in cases {
            let mut w = trench();
            for z in 75..105 {
                w.terrain.shape(80, z, 800, Surface::Rock);
                w.terrain.shape(81, z, 800, Surface::Rock);
            }
            w.step();
            let unit = spawn(&mut w, 0, "gunners", [6_000, 9_000]);
            run(&mut w, 1);
            for &leg in legs {
                go(&mut w, 0, unit, leg, false);
            }
            let queue = !legs.is_empty();
            let query = crate::query::Query::Places {
                player: PlayerId(0),
                units: [unit].to_vec(),
                to_cm,
                towards_cm,
                queue,
            };
            let mut shown = Vec::new();
            crate::query::answer(&w, None, &query, &mut shown);
            let order = Action::Move {
                units: [unit].to_vec(),
                to_cm,
                queue,
                attack: false,
                towards_cm,
                together: false,
            };
            assert!(w.apply(PlayerId(0), &order));
            until(&mut w, 1_200, |w| w.unit_is_idle(unit));
            run(&mut w, 100);
            let me = gunner(&w, unit);
            let mut places = shown.chunks(7);
            let place = places.find(|p| p[3] == me.id.0 as i32).unwrap();
            let way = Vec2::from_cm([place[4], place[5]]);
            assert!(
                me.aim.dot(way) > Fx::from_cm(97),
                "{to_cm:?} {way:?} {:?}",
                me.aim
            );
            assert_eq!(place[6], i32::from(w.is_resting(me)), "{to_cm:?}");
        }
    }
}
