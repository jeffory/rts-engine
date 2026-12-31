//! What is in front of a gun that has to be set up. The others of its unit keep
//! out of the strip right before it, and those who guard the unit out of all
//! that it covers. Shots go past friends as before. It would only look as if
//! they went through.

use super::World;
use super::rests::Edge;
use super::tactics::Seeker;
use crate::fx::{Fx, Vec2};
use crate::weapon::Weapon;

/// It is this long, and as wide as the gunner and whoever stands in it.
const LONG_CM: i32 = 400;
/// Those who step aside look this far around, in cells.
const REACH: i32 = 4;
/// Whoever is outside the arc, seen from this far behind the gun, is out of the
/// way of everything that it can fire at without being set up again.
const BEHIND_CM: i32 = 100;

/// Where a gun stands that has to be set up, and what is in front of it.
pub(super) struct Lane<'a> {
    pub gunner: usize,
    weapon: &'a Weapon,
    from: Vec2,
    /// The middle of its arc.
    pub aim: Vec2,
    /// Where it fires now. Always of length 1, like the other.
    way: Vec2,
}

impl Lane<'_> {
    fn is_blocked_by(&self, at: Vec2, both: Fx) -> bool {
        let away = at - self.from;
        let along = away.dot(self.way);
        let side = away.dot(self.way.right());
        along > Fx::ZERO && along < Fx::from_cm(LONG_CM) && side < both && -side < both
    }

    /// Whether somebody there would be in the way of the gun, now or once it
    /// fires at somebody else in its arc.
    pub(super) fn covers(&self, at: Vec2) -> bool {
        let behind = self.from - self.aim * Fx::from_cm(BEHIND_CM);
        self.weapon.covers(self.aim, at - behind)
    }

    /// The same for the strip right in front of it.
    pub(super) fn is_in_front(&self, at: Vec2) -> bool {
        (at - self.from).length() < Fx::from_cm(LONG_CM) && self.covers(at)
    }

    /// What tells it from the lane of a gun that stands or points elsewhere.
    pub(super) fn line(&self) -> [Vec2; 2] {
        [self.from, self.aim]
    }
}

impl World {
    /// For a unit in the open that has such a gun. As long as that is not set
    /// up, it is going to point where the enemy is expected.
    pub(super) fn lane_of(&self, unit: usize) -> Option<Lane<'_>> {
        let (gunner, weapon) = self.gun_to_set_up(unit)?;
        let me = &self.entities[gunner];
        let from = me.place().unwrap_or(me.pos);
        let aim = if me.set_up > 0 && me.goal.is_none() {
            me.aim
        } else {
            self.front_for_gun(unit, from)?
        };
        let target = self
            .aims_at(me)
            .map(|at| (at - from).with_length(Fx::from_int(1)));
        let way = target.filter(|&way| weapon.covers(aim, way)).unwrap_or(aim);
        Some(Lane {
            gunner,
            weapon,
            from,
            aim,
            way,
        })
    }

    /// The same if its gun is set up, or about to be, and not to be packed again.
    pub(super) fn lane_of_ready(&self, unit: usize) -> Option<Lane<'_>> {
        let lane = self.lane_of(unit)?;
        let gunner = &self.entities[lane.gunner];
        let stays = gunner.set_up > 0 && gunner.goal.is_none() && gunner.berth.is_none();
        (stays && gunner.aim != Vec2::ZERO).then_some(lane)
    }

    fn gun_to_set_up(&self, unit: usize) -> Option<(usize, &Weapon)> {
        let mut members = self.units[unit].members.iter().map(|&m| self.index_of(m));
        members.find_map(|e| {
            let weapon = self.weapon_of(&self.entities[e])?;
            (weapon.setup > 0 && weapon.has_arc()).then_some((e, weapon))
        })
    }

    /// Whoever stands in front of a gun of their own unit that is being set up,
    /// or is ready, steps aside. They do not climb for that, so in a trench
    /// they only go along it, and if there is no room, they stay.
    pub(super) fn clear_lane(&mut self, unit: usize) {
        for m in 0..self.units[unit].members.len() {
            let Some(lane) = self.lane_of(unit) else {
                return;
            };
            let e = self.index_of(self.units[unit].members[m]);
            let (me, gunner) = (&self.entities[e], &self.entities[lane.gunner]);
            let radius = |e| self.data.unit(self.kind_of(e)).radius;
            let now = me.place().unwrap_or(me.pos);
            if e == lane.gunner
                || gunner.set_up == 0
                || self.units[unit].pinned
                || !lane.is_blocked_by(now, radius(me) + radius(gunner))
            {
                continue;
            }
            let kind = self.kind_of(me);
            let (ideal, edge) = if me.is_companion() {
                self.place_behind(kind, lane.from, lane.aim)
            } else {
                (now, None::<Edge>)
            };
            let grid = self.grid_of(me);
            let mut ground = self.judge_ground(Some(unit), now, lane.aim, REACH);
            self.keep_posts(unit, &mut ground);
            ground.keep(|at| {
                grid.cell_at(at) != grid.cell_at(now)
                    && !lane.is_in_front(at)
                    && grid.straight(me.pos, at, false)
            });
            let seeker = Seeker {
                grid,
                kind,
                from: me.pos,
                me: Some(e),
                edge,
            };
            let claims = self.claims(self.units[unit].owner, &[], kind);
            if let Some((at, _)) = self.best_place(&ground, ideal, &claims, &seeker) {
                self.entities[e].head_for(Some(at));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use crate::command::UnitId;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::Surface;
    use crate::testing::battle::*;
    use alloc::vec::Vec;

    const PLACE: [i32; 2] = [6_000, 6_000];

    /// Nobody dies in the meantime.
    fn fight(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            for e in &mut w.entities {
                e.health = 10_000;
            }
            for u in &mut w.units {
                (u.suppression, u.pinned) = (0, false);
            }
            w.step();
        }
    }

    /// Whether somebody of a unit stands between its gunner, who is the first,
    /// and whoever that one aims at.
    fn blocked(w: &World, unit: UnitId) -> bool {
        let mine: Vec<&Entity> = w.entities().iter().filter(|e| e.unit == unit).collect();
        let gunner = mine[0];
        let Some(target) = gunner.target else {
            return false;
        };
        let way = w.entities[w.index_of(target)].pos - gunner.pos;
        let way = way.with_length(Fx::from_int(1));
        mine[1..].iter().any(|e| {
            let away = e.pos - gunner.pos;
            let (along, side) = (away.dot(way).to_cm(), away.dot(way.right()).to_cm());
            (0..400).contains(&along) && side.abs() < 65
        })
    }

    /// A team that is ready, with the others at these places, and enemies in
    /// the east.
    fn turned(kind: &str, others: &[[i32; 2]]) -> (World, UnitId) {
        let mut w = field();
        let unit = spawn(&mut w, 0, kind, PLACE);
        fight(&mut w, 50);
        w.entities[0].pos = Vec2::from_cm(PLACE);
        for (e, &at) in w.entities[1..].iter_mut().zip(others) {
            e.pos = Vec2::from_cm(at);
        }
        for e in &mut w.entities {
            e.spot = Some(e.pos);
        }
        spawn(&mut w, 1, "squad", [10_000, 6_000]);
        (w, unit)
    }

    #[test]
    fn whoever_stands_in_front_of_the_gun_steps_aside() {
        for (kind, others) in [
            ("team", &[[6_160, 6_000], [6_000, 6_200]][..]),
            ("team", &[[6_000, 6_200], [6_190, 6_020]]),
            ("gunners", &[[6_150, 5_980], [6_300, 6_030]]),
        ] {
            let (mut w, unit) = turned(kind, others);
            fight(&mut w, 2);
            assert!(blocked(&w, unit), "{others:?}");
            // The gun is not even ready by then.
            fight(&mut w, 70);
            for _ in 0..300 {
                fight(&mut w, 1);
                assert!(!blocked(&w, unit), "{others:?} at {}", w.tick);
            }
            // They are still close to each other.
            let far = |e: &Entity| (e.pos - w.entities[0].pos).length() > Fx::from_int(5);
            assert!(!w.entities().iter().any(|e| e.unit == unit && far(e)));
        }
    }

    /// The gun points at one enemy and then at the other, without having to be
    /// set up again.
    #[test]
    fn they_step_aside_once_and_not_for_every_target() {
        let (mut w, unit) = turned("team", &[[6_160, 6_000], [6_000, 6_200]]);
        spawn(&mut w, 1, "squad", [9_500, 8_500]);
        spawn(&mut w, 1, "squad", [9_500, 3_500]);
        let theirs: Vec<EntityId> = [1, 2, 3]
            .map(|u: usize| w.units[u].members[0])
            .into_iter()
            .collect();
        let (mut places, mut now) = (0, w.entities[1].place());
        for k in 0..12 {
            for _ in 0..45 {
                // Others would choose by themselves.
                w.entities[0].target = Some(theirs[k % 3]);
                fight(&mut w, 1);
                places += i32::from(w.entities[1].place() != now);
                now = w.entities[1].place();
            }
        }
        assert_eq!(places, 1);
        assert_eq!(alive(&w, unit), 3);
    }

    #[test]
    fn in_a_trench_they_only_go_along_it() {
        let mut w = field();
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        w.step();
        let unit = spawn(&mut w, 0, "team", PLACE);
        go(&mut w, 0, unit, PLACE, false);
        fight(&mut w, 100);
        spawn(&mut w, 1, "squad", [10_500, 6_000]);
        let dug = |w: &World, e: &Entity| {
            let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
            w.terrain().surface(x, z) == Surface::Trench
        };
        assert!(w.entities()[..3].iter().all(|e| dug(&w, e)));
        for _ in 0..400 {
            fight(&mut w, 1);
            assert!(w.entities()[..3].iter().all(|e| dug(&w, e)));
        }
    }

    /// The gun in the test data is as good as any other thing in there.
    #[test]
    fn nobody_moves_in_a_structure() {
        let mut w = field();
        let hut = hut(&mut w, PLACE);
        let unit = spawn(&mut w, 0, "team", [6_000, 6_600]);
        assert!(enter(&mut w, 0, unit, hut));
        until(&mut w, 300, |w| w.unit_is_idle(unit));
        let places: Vec<Vec2> = w.entities().iter().map(|e| e.pos).collect();
        spawn(&mut w, 1, "squad", [6_500, 2_000]);
        fight(&mut w, 200);
        assert!(
            w.entities()[..3]
                .iter()
                .zip(&places)
                .all(|(e, &p)| e.pos == p)
        );
    }
}
