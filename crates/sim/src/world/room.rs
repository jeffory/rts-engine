//! Shots inside a structure and through its door, while it is being cleared.
//!
//! Someone at a port counts as standing in front of the wall. That is right for
//! those who shoot at them from outside, and wrong for those in the same room.
//! So the usual rules for cover and sight do not hold here. There is a chance to
//! hit, and that is all.

use super::combat::Harm;
use super::{Entity, Event, World};
use crate::fx::{Fx, Vec2};
use crate::structure::PORT_CM;
use crate::weapon::Weapon;

/// Where people at a port really are, this far behind the outside of the wall.
const BEHIND_WALL_CM: i32 = 70;
/// Nobody shoots past the back of a friend with less room than this.
const FRIEND_CM: i32 = 35;
/// How far off a shot goes that misses.
const MISS_CM: i32 = 60;

/// What is between two people of whom at least one is inside.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Between {
    Nothing,
    Walls,
}

impl World {
    /// Nothing if the usual rules hold for these two.
    pub(super) fn between(&self, me: &Entity, them: &Entity) -> Option<Between> {
        let raids = me.is_raider() || them.is_raider();
        let (inside, outside) = match (me.berth, them.berth) {
            (None, None) => return None,
            (Some(mine), Some(their)) => {
                let same = mine.structure == their.structure;
                let between = if same {
                    Between::Nothing
                } else {
                    Between::Walls
                };
                return raids.then_some(between);
            }
            (Some(_), None) => (me, them),
            (None, Some(_)) => (them, me),
        };
        if self.shoots_in(outside, inside) {
            return Some(Between::Nothing);
        }
        // Beside the door nobody sees them who does not look out of a window
        // right there.
        let hides =
            self.is_beside_door(outside, inside) && !self.faces(inside, outside.pos - inside.pos);
        (raids || hides).then_some(Between::Walls)
    }

    /// Whether someone can do anything to an enemy with nothing in between.
    pub(super) fn fights_inside(&self, me: &Entity, them: &Entity) -> bool {
        let handy = |w: &&Weapon| w.lob.is_none() && w.blast.is_none() && w.setup == 0;
        let weapon = self.weapon_of(me).filter(handy);
        let knows = self.attacks_here(me) || self.has_noticed(me);
        weapon.is_some_and(|w| knows && self.harm_from(w, them, me.pos).0 > 0)
    }

    /// Whether someone is one of those who clear the place, and not one of those
    /// who hold it.
    fn attacks_here(&self, e: &Entity) -> bool {
        e.is_raider() || e.berth.is_none()
    }

    /// Whether someone inside knows by now that somebody has come in. Each needs
    /// a moment of their own for that, and goes on looking out until then.
    pub(super) fn has_noticed(&self, e: &Entity) -> bool {
        let alarm = self.host_of(e).and_then(|(s, _)| s.alarm.0);
        alarm.is_some_and(|alarm| {
            let share = 60 + e.id.0 * 37 % 81;
            alarm.since + alarm.surprise * share / 100 <= self.tick
        })
    }

    /// Whether a grenade has just gone off next to them, so that they can do
    /// nothing.
    pub fn is_dazed(&self, e: &Entity) -> bool {
        let holds = !e.is_raider() && e.berth.is_some();
        let alarm = self.host_of(e).and_then(|(s, _)| s.alarm.0);
        holds && alarm.is_some_and(|alarm| alarm.dazed) && !self.has_noticed(e)
    }

    /// Whether a friend who came in as well is in the way of a shot.
    pub(super) fn is_masked(&self, me: &Entity, them: &Entity) -> bool {
        let (from, one) = (self.stands_at(me), Fx::from_int(1));
        let way = self.stands_at(them) - from;
        let ahead = way.with_length(one);
        self.entities.iter().any(|e| {
            let friend = e.is_raider() && e.id != me.id && self.owner(e) == self.owner(me);
            let to = e.pos - from;
            let (along, aside) = (to.dot(ahead), to.dot(ahead.right()));
            friend
                && along > Fx::ZERO
                && along < way.length()
                && aside.max(-aside) < Fx::from_cm(FRIEND_CM)
        })
    }

    /// Where someone inside really is.
    pub(super) fn stands_at(&self, e: &Entity) -> Vec2 {
        let behind = Fx::from_cm(PORT_CM + BEHIND_WALL_CM);
        self.slit_of(e).map_or(e.pos, |way| e.pos - way * behind)
    }

    pub(super) fn gap_inside(&self, me: &Entity, them: &Entity) -> Fx {
        (self.stands_at(them) - self.stands_at(me)).length()
    }

    /// Where someone has to aim, as seen from where they count as standing.
    /// Nothing if the usual rules hold.
    pub(super) fn aims_inside(&self, me: &Entity, them: &Entity) -> Option<Vec2> {
        let open = self.between(me, them) == Some(Between::Nothing);
        open.then(|| me.pos + self.stands_at(them) - self.stands_at(me))
    }

    /// The chance to hit somebody there, in 10,000, and how much of its usual
    /// damage a shot does, in percent.
    pub(super) fn odds_inside(&self, me: &Entity, them: &Entity) -> (i32, i32) {
        let attacks = self.attacks_here(me);
        let raider = if attacks { me } else { them };
        let Some(rules) = self.clears_of(usize::from(raider.unit.0)) else {
            return (0, 100);
        };
        // Through the door neither side sees everything of the other.
        let kept_off = match (raider.is_raider(), attacks) {
            (true, _) => 0,
            // Nobody hides from something they do not know of.
            (false, true) if !self.has_noticed(them) => 0,
            (false, true) => rules.walls,
            (false, false) => rules.frame,
        };
        let (hit, harm) = if attacks {
            (rules.hit, rules.harm)
        } else {
            (rules.hit_back, 100)
        };
        (hit * (100 - kept_off) * self.aim_of(me) / 100, harm)
    }

    /// How long someone waits after a shot if the last one was at somebody in
    /// the same room, or through the door.
    pub(super) fn reload_inside(&self, me: &Entity, them: &Entity, usual: u16) -> u16 {
        if self.between(me, them) != Some(Between::Nothing) {
            return usual;
        }
        let raider = if self.attacks_here(me) { me } else { them };
        let rules = self.clears_of(usize::from(raider.unit.0));
        rules.map_or(usual, |r| (i32::from(usual) * r.reload / 100).max(1) as u16)
    }

    /// Fires at somebody in the same room, or through the door.
    pub(super) fn fire_inside(&mut self, i: usize, t: usize, weapon: &Weapon, harm: &mut Harm) {
        let (me, them) = (&self.entities[i], &self.entities[t]);
        let (chance, share) = self.odds_inside(me, them);
        let (unit, their_unit) = (usize::from(me.unit.0), usize::from(them.unit.0));
        let chance = self.shaken(unit, chance);
        let (from, at) = (self.stands_at(me), self.stands_at(them));
        let (by, id) = (me.id, me.weapon.expect("it is firing one"));
        let (effect, weak) = self.harm_from(weapon, them, me.pos);
        let hit = (self.rng.below(10_000) as i32) < chance;
        let to = if hit {
            at
        } else {
            at + self.scatter(Fx::from_cm(MISS_CM))
        };
        self.events.push(Event::Shot {
            by,
            weapon: id,
            from,
            to,
            hit,
            weak: weak.filter(|_| hit),
        });
        if hit {
            let damage = weapon.damage * effect / 100 * share / 100;
            harm.wounds.push((t, damage));
        }
        harm.frights.push((their_unit, weapon.suppression));
        harm.alarms.push((their_unit, unit, from));
    }
}
