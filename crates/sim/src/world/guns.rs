//! Weapons that stand on something: setting them up before they fire, and
//! packing them up before their carrier walks away.

use super::orders::heading;
use super::{Entity, SUPPRESSED, World};
use crate::fx::{Fx, Vec2};
use crate::weapon::Weapon;

/// `Entity::set_up` of a gun that is ready to fire.
pub(super) const READY: u16 = 10_000;
/// With an enemy this close there is no time to pack up properly.
const UPON_US_CM: i32 = 1_500;
/// So many times faster a gun is snatched up then, or under heavy fire.
const HURRY: u16 = 3;

/// What is being done about a weapon that has to be set up.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stage {
    Packed = 0,
    SettingUp = 1,
    Ready = 2,
    PackingUp = 3,
}

impl World {
    /// Those who stay where they are set their guns up, and those who want to
    /// leave pack them up.
    pub(super) fn handle_guns(&mut self) {
        for i in 0..self.entities.len() {
            let me = &self.entities[i];
            let Some(weapon) = self.weapon_of(me).filter(|w| w.setup > 0) else {
                continue;
            };
            if self.is_leaving(me) {
                if me.set_up > 0 {
                    let hurry = if self.has_to_hurry(me) { HURRY } else { 1 };
                    let left = me.set_up.saturating_sub(step(weapon.pack / hurry));
                    let me = &mut self.entities[i];
                    (me.set_up, me.burst) = (left, 0);
                    if left == 0 {
                        me.aim = Vec2::ZERO;
                    }
                }
                continue;
            }
            if self.truce {
                continue;
            }
            let target = me.target.map(|t| self.entities[self.index_of(t)].pos);
            let target = target.map(|at| heading(me.pos, at));
            let (look, aim) = self.stance(me, weapon, target);
            let kind = self.units[usize::from(me.unit.0)].kind;
            let (turn, setup) = (self.data.unit(kind).turn_per_tick, weapon.setup);
            let likes_edges = weapon.rest.is_some();
            let me = &mut self.entities[i];
            let moved = me.aim != aim;
            if moved {
                // It is lifted round, and that means starting again.
                (me.set_up, me.aim, me.burst) = (0, aim, 0);
            }
            let rest = self.resting(&self.entities[i]);
            let me = &mut self.entities[i];
            if moved && likes_edges && rest.is_none() && target.is_some() {
                // If there is an edge for that, now is the time to go there.
                let unit = &mut self.units[usize::from(me.unit.0)];
                (unit.arrived, unit.cover_from) = (true, 0);
            }
            let ticks = rest.map_or(setup, |rest| rest.setup);
            me.set_up = (me.set_up + step(ticks)).min(READY);
            if me.target.is_none() {
                me.facing = turn.apply(me.facing, look);
            }
        }
    }

    /// Whether someone can fire what they have in some direction: it is set up
    /// for that, or need not be.
    pub(super) fn is_ready(&self, me: &Entity, weapon: &Weapon, way: Vec2) -> bool {
        weapon.setup == 0
            || me.set_up == READY && (me.berth.is_some() || weapon.covers(me.aim, way))
    }

    fn is_leaving(&self, me: &Entity) -> bool {
        me.goal.is_some() || self.on_the_move(me)
    }

    /// Whether someone has to pack a gun up before they can go anywhere.
    pub(super) fn is_packing(&self, me: &Entity) -> bool {
        me.set_up > 0 && self.is_leaving(me)
    }

    fn has_to_hurry(&self, me: &Entity) -> bool {
        let unit = &self.units[usize::from(me.unit.0)];
        let near = |e: &Entity| {
            self.units[usize::from(e.unit.0)].owner != unit.owner
                && (e.pos - me.pos).length() < Fx::from_cm(UPON_US_CM)
        };
        unit.suppression >= SUPPRESSED || self.entities.iter().any(near)
    }

    /// What someone is doing about their gun, and how far it is set up, from 0
    /// to `most`. Only those who are ready have all of it.
    pub fn gun_of(&self, me: &Entity, most: u16) -> (Stage, u16) {
        let stage = match me.set_up {
            0 => Stage::Packed,
            _ if self.is_leaving(me) => Stage::PackingUp,
            READY => Stage::Ready,
            _ => Stage::SettingUp,
        };
        let done = u32::from(me.set_up) * u32::from(most) / u32::from(READY);
        (stage, done as u16)
    }
}

/// How much is done in one tick of something that takes so many.
fn step(ticks: u16) -> u16 {
    READY.div_ceil(ticks.max(1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::testing::battle::*;
    use alloc::vec;
    use alloc::vec::Vec;

    const PLACE: [i32; 2] = [6_000, 6_000];
    /// The gun in the test data takes this long to set up and to pack up.
    const SETUP: u32 = 40;
    const PACK: u32 = 20;

    fn stage(w: &World) -> Stage {
        w.gun_of(&w.entities()[0], 100).0
    }

    /// Gunners who have had time to set up. The first entity has the gun.
    fn ready() -> (World, UnitId) {
        let mut w = field();
        let unit = spawn(&mut w, 0, "gunners", PLACE);
        run(&mut w, SETUP);
        assert_eq!(stage(&w), Stage::Ready);
        (w, unit)
    }

    /// Ticks until the first of them takes a step.
    fn sets_off(w: &mut World) -> u32 {
        let before: Vec<Vec2> = w.entities().iter().map(|e| e.pos).collect();
        let still = |w: &World| before.iter().zip(w.entities()).all(|(p, e)| *p == e.pos);
        until(w, 200, |w| !still(w))
    }

    #[test]
    fn a_gun_is_set_up_little_by_little() {
        let mut w = field();
        spawn(&mut w, 0, "gunners", PLACE);
        assert_eq!(w.gun_of(&w.entities()[0], 100), (Stage::Packed, 0));
        run(&mut w, SETUP / 2);
        assert_eq!(w.gun_of(&w.entities()[0], 100), (Stage::SettingUp, 50));
        run(&mut w, SETUP / 2 - 1);
        let (stage, done) = w.gun_of(&w.entities()[0], 100);
        assert!(stage == Stage::SettingUp && done < 100);
        run(&mut w, 1);
        assert_eq!(w.gun_of(&w.entities()[0], 100), (Stage::Ready, 100));
        assert_eq!(w.gun_of(&w.entities()[1], 100), (Stage::Packed, 0));
    }

    #[test]
    fn the_whole_team_waits_until_the_gun_is_packed_up() {
        let (mut w, unit) = ready();
        go(&mut w, 0, unit, [6_000, 9_000], false);
        run(&mut w, PACK / 2);
        assert_eq!(w.gun_of(&w.entities()[0], 100), (Stage::PackingUp, 50));
        let ticks = PACK / 2 + sets_off(&mut w);
        assert!((PACK..PACK + 4).contains(&ticks), "{ticks}");
        assert_eq!(stage(&w), Stage::Packed);
        until(&mut w, 300, |w| w.unit_is_idle(unit));
        run(&mut w, SETUP + 5);
        assert_eq!(stage(&w), Stage::Ready);
    }

    #[test]
    fn what_is_half_done_is_undone_in_half_the_time() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "gunners", PLACE);
        run(&mut w, SETUP / 2);
        go(&mut w, 0, unit, [6_000, 9_000], false);
        let ticks = sets_off(&mut w);
        assert!((PACK / 2..PACK / 2 + 4).contains(&ticks), "{ticks}");
    }

    #[test]
    fn those_told_to_stay_after_all_go_on_from_there() {
        let (mut w, unit) = ready();
        go(&mut w, 0, unit, [6_000, 9_000], false);
        run(&mut w, PACK / 2);
        w.apply(PlayerId(0), &Action::Stop { units: vec![unit] });
        run(&mut w, SETUP / 2 - 1);
        assert_eq!(stage(&w), Stage::SettingUp);
        run(&mut w, 1);
        assert_eq!(stage(&w), Stage::Ready);
    }

    #[test]
    fn with_an_enemy_upon_them_or_under_heavy_fire_they_snatch_it_up() {
        let away = [6_000, 9_000];
        let (mut w, unit) = ready();
        // It cannot hurt anyone.
        spawn(&mut w, 1, "truck", [6_000, 5_000]);
        go(&mut w, 0, unit, away, false);
        let close = sets_off(&mut w);

        let (mut w, unit) = ready();
        w.units[0].suppression = 700;
        go(&mut w, 0, unit, away, false);
        let shot_at = sets_off(&mut w);
        for ticks in [close, shot_at] {
            assert!((PACK / 3..PACK / 3 + 5).contains(&ticks), "{ticks}");
        }
    }

    #[test]
    fn a_gun_points_where_the_enemy_was_last_seen() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "gunners", PLACE);
        let enemy = spawn(&mut w, 1, "truck", [11_500, 6_000]);
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([11_500, 6_000]));
        w.kill(enemy);
        // Out of range, so there is nobody to aim at.
        let enemy = spawn(&mut w, 1, "truck", [12_700, 6_000]);
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([12_700, 6_000]));
        go(&mut w, 0, unit, [6_000, 7_500], false);
        until(&mut w, 300, |w| w.unit_is_idle(unit));
        run(&mut w, SETUP + 5);
        let me = &w.entities()[0];
        assert!(me.target.is_none() && stage(&w) == Stage::Ready);
        assert!(me.aim.x > Fx::from_cm(95), "{:?}", me.aim);
        assert!(me.facing.x > Fx::from_cm(95), "{:?}", me.facing);
    }

    #[test]
    fn under_a_truce_guns_stay_packed() {
        let mut w = field();
        w.declare_truce();
        spawn(&mut w, 0, "gunners", PLACE);
        run(&mut w, SETUP);
        assert_eq!(stage(&w), Stage::Packed);
    }

    #[test]
    fn a_garrison_leaves_once_its_gun_is_packed_up() {
        let mut w = field();
        let hut = hut(&mut w, PLACE);
        let unit = spawn(&mut w, 0, "gunners", [6_000, 6_600]);
        assert!(enter(&mut w, 0, unit, hut));
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        run(&mut w, SETUP + 5);
        assert_eq!(stage(&w), Stage::Ready);
        go(&mut w, 0, unit, [6_000, 9_000], false);
        let inside = |w: &World| w.entities().iter().filter(|e| e.berth.is_some()).count();
        run(&mut w, PACK - 1);
        assert_eq!((inside(&w), stage(&w)), (3, Stage::PackingUp));
        until(&mut w, 30, |w| inside(w) == 0);
        until(&mut w, 200, |w| w.unit_is_idle(unit));
    }

    #[test]
    fn a_gunner_does_not_leave_his_gun_for_slightly_better_cover() {
        let mut w = field();
        spawn(&mut w, 0, "gunners", [6_000, 6_150]);
        run(&mut w, SETUP);
        let at = w.entities()[0].pos;
        assert!(at.z > Fx::from_int(60), "{at:?}");
        // A bank between them and the enemy, two metres away. No step of it is
        // high enough to rest the gun on, which would be worth leaving for.
        for x in 55..65 {
            for (z, height) in [(67, 45), (68, 90), (69, 90)] {
                w.terrain.shape(x, z, height, crate::terrain::Surface::Soil);
            }
        }
        // The gun points there, or he would have to start again anyway.
        spawn(&mut w, 1, "squad", [6_000, 10_980]);
        for _ in 0..200 {
            for e in &mut w.entities {
                e.health = 100;
            }
            w.step();
            assert_eq!(w.entities()[0].pos, at);
        }
        assert!(w.entities()[1].pos != at);
    }

    #[test]
    fn friends_who_squeeze_past_do_not_push_a_gunner_off_his_gun() {
        let (mut w, _) = ready();
        let squad = spawn(&mut w, 0, "squad", [6_000, 5_000]);
        go(&mut w, 0, squad, [6_000, 9_000], false);
        w.step();
        let before = w.entities()[0].pos;
        // One of them stumbles right into him.
        w.entities[3].pos = before + Vec2::from_cm([-20, 0]);
        run(&mut w, 40);
        let moved = (w.entities()[0].pos - before).length().to_cm();
        assert!(moved < 10, "{moved} cm");
        assert_eq!(stage(&w), Stage::Ready);
    }
}
