//! Shooting: who aims at whom, what is hit, and what that does to them.
//!
//! Everyone shoots at the state as it was at the start of the tick, and all
//! hits are applied afterwards. Nobody gains from being listed first.

use super::room::Between;
use super::tactics::Foe;
use super::throws::Thrown;
use super::wrecks::Hull;
use super::{Entity, EntityId, Landscape, SideArm, World};
use crate::armour::Side;
use crate::command::UnitId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::smoke::dimmed;
use crate::structure::{StructureId, StructureKindId};
use crate::trench::TrenchPlan;
use crate::weapon::{Blast, Lob, Weapon, WeaponId, left_of_blast};
use alloc::vec::Vec;

/// How often everyone thinks again about whom to shoot at.
const LOOK_TICKS: u32 = 10;
/// How many targets someone checks the view to before giving up for now.
const LOOKS: usize = 5;
/// More than anybody further away is ever worth.
const IN_THE_ROOM: i32 = 10_000_000;

/// A squad is suppressed from here, and pinned from the next one up until it
/// has calmed down to the one below.
pub const SUPPRESSED: i32 = 400;
pub const PINNED: i32 = 800;
const UNPINNED: i32 = 500;
const MOST_SUPPRESSION: i32 = 1_000;
/// Per tick, while under fire and once it has stopped.
const CALM_UNDER_FIRE: i32 = 3;
const CALM: i32 = 9;
/// Under fire means that the last shot was less than this long ago.
const UNDER_FIRE_TICKS: u32 = 30;

/// What is left of someone's accuracy, in percent.
const SUPPRESSED_AIM: i32 = 50;
const PINNED_AIM: i32 = 25;
/// Whoever goes slower than this only takes a step to the side, in centimetres
/// for each tick.
const RUNS_CM: i32 = 2;
/// Someone hugging the ground is harder to hit.
pub(super) const PINNED_TARGET: i32 = 60;
/// Those inside a structure see little of who is right outside the wall.
const BLIND_AIM: i32 = 40;
/// Shells for a wall go off this far in front of it. See `PORT_CM`.
pub(super) const WALL_CM: i32 = 75;
/// Where a direct shell lands if it misses.
pub(super) const MISS_CM: i32 = 250;
/// With at least this much protection, in percent, it hits the cover instead,
/// which is this far in front of the target.
pub(super) const COVERED: i32 = 30;
pub(super) const BANK_CM: i32 = 200;
/// A turret fires once it points this close to the target: the cosine of 8
/// degrees, in percent.
const TURRET_ON_TARGET: i32 = 99;

/// A shell in the air.
#[derive(Clone, Hash, Debug)]
pub struct Shell {
    weapon: WeaponId,
    by: EntityId,
    /// Which unit fired it, and from where.
    unit: usize,
    from: Vec2,
    to: Vec2,
    lands: u32,
}

/// Something to be seen and heard. Kept for one tick.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Event {
    Shot {
        by: EntityId,
        weapon: WeaponId,
        from: Vec2,
        to: Vec2,
        hit: bool,
        /// Where it hit, if it did more there than it would have in front.
        weak: Option<Side>,
        /// At somebody who flies up there.
        high: bool,
    },
    Launch {
        by: EntityId,
        weapon: WeaponId,
        from: Vec2,
        to: Vec2,
        /// Until it lands.
        ticks: u32,
    },
    Blast {
        weapon: WeaponId,
        at: Vec2,
        /// Up where those are who fly.
        high: bool,
    },
    /// A structure fell down.
    Collapse {
        kind: StructureKindId,
        at: Vec2,
        facing: Vec2,
    },
    Death {
        entity: EntityId,
        at: Vec2,
        facing: Vec2,
        kind: u16,
        owner: u8,
        weapon: Option<WeaponId>,
        /// Nothing hit it. It is a companion that went with the last of its people.
        shut_down: bool,
    },
    /// Somebody has come across the wreck of a vehicle, and nobody on their side
    /// had seen it go. Only a `View` tells this.
    Wreck {
        entity: EntityId,
        at: Vec2,
        facing: Vec2,
        kind: u16,
        owner: u8,
    },
    /// Someone was shot at whose side does not see by whom.
    Alarm {
        unit: UnitId,
        at: Vec2,
        /// Roughly where from. Always of length 1.
        way: Vec2,
    },
    /// Somebody begins to throw something, or fires smoke.
    Throw {
        by: EntityId,
        /// Whose that is.
        unit: UnitId,
        what: Thrown,
        /// What fires it, or what it is. Nothing for smoke by hand.
        weapon: Option<WeaponId>,
        from: Vec2,
        to: Vec2,
        /// Until it comes down, and until it goes off.
        lands: u32,
        bursts: u32,
    },
    /// A grenade goes off inside a structure.
    Burst {
        structure: StructureId,
        /// The middle of that.
        at: Vec2,
        /// Whose it was.
        unit: UnitId,
    },
    /// A structure has shot at somebody.
    ShotFrom {
        structure: StructureId,
        weapon: WeaponId,
        from: Vec2,
        to: Vec2,
        hit: bool,
        weak: Option<Side>,
        high: bool,
    },
}

/// Something that goes off.
pub(super) struct Burst {
    pub(super) weapon: WeaponId,
    pub(super) blast: Blast,
    pub(super) from: Vec2,
    pub(super) at: Vec2,
    /// Up where those are who fly.
    pub(super) high: bool,
}

/// What one tick of shooting does, until it is applied.
#[derive(Default)]
pub(super) struct Harm {
    /// Entity, health it loses, and the unit that did it. A mine or a building is
    /// no unit.
    pub(super) wounds: Vec<(usize, i32, Option<usize>)>,
    /// Unit, and how much more frightened it gets.
    pub(super) frights: Vec<(usize, i32)>,
    /// Unit shot at, and the unit that did it with where it was.
    pub(super) alarms: Vec<(usize, usize, Vec2)>,
    /// Unit shot at, and the structure that did it with where its gun is.
    pub(super) stings: Vec<(usize, StructureId, Vec2)>,
    /// Structure, and health it loses.
    blows: Vec<(StructureId, i32)>,
    /// Structure shot at, and the unit that did it.
    pub(super) hits: Vec<(StructureId, usize)>,
}

impl Harm {
    /// Nobody is there to be blamed for a mine.
    pub(super) fn strike(&mut self, structure: StructureId, damage: i32, by: Option<usize>) {
        self.blows.push((structure, damage));
        self.hits.extend(by.map(|by| (structure, by)));
    }
}

impl World {
    pub(super) fn fight(&mut self) {
        if self.truce {
            self.turn_turrets();
            return;
        }
        for i in 0..self.entities.len() {
            self.look_for_target(i);
            self.look_beside(i);
        }
        self.look_for_walls();
        self.turn_turrets();
        let mut harm = Harm::default();
        self.land_shells(&mut harm);
        self.burst_grenades(&mut harm);
        self.throw_by_themselves();
        self.set_off_mines(&mut harm);
        for i in 0..self.entities.len() {
            self.work_weapon(i, &mut harm);
            self.work_beside(i, &mut harm);
        }
        self.fire_from_structures(&mut harm);
        self.answer_fire(&harm);
        for (unit, amount) in harm.frights {
            let unit = &mut self.units[unit];
            let kind = self.data.unit(unit.kind);
            if kind.suppressible {
                let amount = amount * kind.fright_percent.0 / 100;
                unit.suppression = (unit.suppression + amount).min(MOST_SUPPRESSION);
            }
        }
        for (unit, by, from) in harm.alarms {
            self.units[unit].fired_on = self.tick;
            self.remember_shot(unit);
            self.remember_shot(by);
            self.raise_alarm(unit, by, from);
            self.notice(unit, by, from);
        }
        for (unit, by, from) in harm.stings {
            self.units[unit].fired_on = self.tick;
            self.remember_shot(unit);
            self.raise_alarm_from(unit, by, from);
            self.keep_in_mind(unit, Foe::Structure(by), from);
        }
        for (entity, damage, by) in harm.wounds {
            let owner = self.units[usize::from(self.entities[entity].unit.0)].owner;
            if self.shrugs_off(owner) {
                continue;
            }
            let stood = self.entities[entity].health > 0;
            self.entities[entity].health -= damage;
            if stood && self.entities[entity].health <= 0 {
                self.give_credit(entity, by);
            }
        }
        self.strike_structures(&harm.blows);
        self.calm_down();
        self.bury_the_dead();
        self.forget_fallen_in_sight();
        self.learn();
    }

    /// Writes down who killed somebody, for the end of a match.
    fn give_credit(&mut self, dead: usize, by: Option<usize>) {
        let theirs = self.units[usize::from(self.entities[dead].unit.0)].owner;
        if let Some(by) = by.filter(|&by| self.units[by].owner != theirs) {
            self.units[by].killed.0 += 1;
        }
    }

    pub(super) fn weapon_of(&self, e: &Entity) -> Option<&Weapon> {
        e.weapon.map(|w| self.data.weapon(w))
    }

    /// Whether somebody flies.
    pub(super) fn is_high(&self, e: &Entity) -> bool {
        self.flies(self.kind_of(e))
    }

    pub(super) fn owner(&self, e: &Entity) -> u8 {
        self.units[usize::from(e.unit.0)].owner.0
    }

    /// Where someone looks and shoots from: the point and its height.
    pub(super) fn eyes(&self, e: &Entity) -> (Vec2, i32) {
        self.eyes_on(self.landscape(), e)
    }

    /// The same on the ground as somebody knows it.
    pub(super) fn eyes_on(&self, land: Landscape, e: &Entity) -> (Vec2, i32) {
        if let Some((s, kind)) = self.host_of(e) {
            return (e.pos, s.floor_cm + kind.port_height_cm);
        }
        let kind = self.data.unit(self.kind_of(e));
        let up = if kind.uses_cover {
            land.cover.lookout_cm(e.pos, kind.eyes_cm)
        } else {
            kind.eyes_cm
        };
        let mut ground = land.cover.ground_cm(land.terrain, e.pos);
        if self.data.classes()[usize::from(kind.movement)].def.hovers.0 {
            ground = ground.max(land.cover.undug_cm(land.terrain, e.pos));
        }
        (e.pos, ground + up)
    }

    /// How much of the fire from a point is kept off someone, in percent.
    pub(super) fn protection_of(&self, e: &Entity, from: (Vec2, i32)) -> i32 {
        if let Some((s, kind)) = self.host_of(e) {
            return match () {
                () if e.is_stowed() => 100,
                () if s.site.touches(kind, from.0) => 0,
                () if self.faces(e, from.0 - e.pos) => kind.protection,
                () => 100,
            };
        }
        let kind = self.data.unit(self.kind_of(e));
        if !kind.uses_cover {
            return 0;
        }
        self.cover.protection(&self.terrain, e.pos, from.0, from.1)
    }

    /// Who aims at whom, and how much of the fire the ground keeps off the
    /// target, in percent.
    pub fn lines_of_fire(&self) -> impl Iterator<Item = (&Entity, &Entity, i32)> {
        self.entities.iter().filter_map(|e| {
            let target = self.entities.binary_search_by_key(&e.target?, |t| t.id);
            let target = &self.entities[target.ok()?];
            let protection = self.protection_of(target, self.eyes(e));
            Some((e, target, protection))
        })
    }

    /// How well the people of a unit are protected from someone standing at a
    /// point, on average. Nothing if they are all dead.
    pub fn protection_of_unit(&self, unit: UnitId, from: Vec2) -> Option<i32> {
        let from = (from, self.cover.ground_cm(&self.terrain, from) + 150);
        let people = self.entities.iter().filter(|e| !e.is_companion());
        let mine = people.filter(|e| e.unit == unit);
        let each: Vec<i32> = mine.map(|e| self.protection_of(e, from)).collect();
        (!each.is_empty()).then(|| each.iter().sum::<i32>() / each.len() as i32)
    }

    /// Leaves so many of a unit alive, the first ones.
    #[cfg(test)]
    pub(crate) fn thin_out(&mut self, unit: UnitId, to: usize) {
        let gone = self.units[usize::from(unit.0)].members[to..].to_vec();
        for e in self.entities.iter_mut().filter(|e| gone.contains(&e.id)) {
            e.health = 0;
        }
        self.bury_the_dead();
    }

    #[cfg(test)]
    pub(crate) fn kill(&mut self, unit: UnitId) {
        for e in self.entities.iter_mut().filter(|e| e.unit == unit) {
            e.health = 0;
        }
        self.bury_the_dead();
    }

    pub(super) fn look_for_target(&mut self, i: usize) {
        let me = &self.entities[i];
        let busy = me.is_working() || me.is_below() || self.only_runs(me);
        let Some(weapon) = self.weapon_of(me).filter(|_| !busy) else {
            self.entities[i].target = None;
            return;
        };
        if let Some(on) = self.holds(me) {
            self.entities[i].target = Some(on);
            return;
        }
        let charge = match self.is_beside(me) {
            true => Fx::ZERO,
            false => {
                self.data
                    .unit(self.units[usize::from(me.unit.0)].kind)
                    .charge
            }
        };
        let still_there = me.target.is_some_and(|t| {
            let target = self.entities.binary_search_by_key(&t, |e| e.id);
            target.is_ok_and(|t| {
                let them = &self.entities[t];
                if self.between(me, them) == Some(Between::Nothing) {
                    return true;
                }
                self.is_seen(self.units[usize::from(me.unit.0)].owner, them)
                    && ((them.pos - me.pos).length() <= charge || self.in_range(weapon, me, them))
            })
        });
        if !still_there {
            self.entities[i].target = None;
        }
        let its_turn = (self.tick + self.entities[i].id.0).is_multiple_of(LOOK_TICKS);
        if !its_turn && !self.looks_at_once(&self.entities[i]) {
            return;
        }
        let me = &self.entities[i];
        let target = if charge > Fx::ZERO {
            self.choose_prey(me).or_else(|| self.try_other_ports(i))
        } else if self.place_to_hit(me).is_some() {
            let attacker = self.choose_attacker(me);
            if attacker.is_none() {
                self.go_to_port(i);
            }
            attacker
        } else {
            self.choose_target(me).or_else(|| self.try_other_ports(i))
        };
        self.entities[i].target = target.map(|t| self.entities[t].id);
        if let Some(t) = target {
            let them = &self.entities[t];
            let (unit, by, from) = (self.entities[i].unit, them.unit, them.pos);
            self.notice(usize::from(unit.0), usize::from(by.0), from);
        }
    }

    /// Someone inside a structure with nobody to shoot at goes to a free port
    /// where there is.
    fn try_other_ports(&mut self, i: usize) -> Option<usize> {
        let me = &self.entities[i];
        me.berth.filter(|_| !me.is_raider())?;
        let moved = self.free_ports(me).map(|port| self.moved_to_port(me, port));
        let better = moved.into_iter().find_map(|moved| {
            let target = self.choose_target(&moved)?;
            Some((moved, target))
        });
        let (moved, target) = better?;
        self.entities[i] = moved;
        Some(target)
    }

    pub(super) fn in_range(&self, weapon: &Weapon, me: &Entity, them: &Entity) -> bool {
        let distance = (them.pos - me.pos).length();
        distance <= weapon.range && distance >= weapon.min_range
    }

    /// The enemy it can do the most to.
    pub(super) fn choose_target(&self, me: &Entity) -> Option<usize> {
        let wanted = self.attack_target(usize::from(me.unit.0));
        let spotted = |them: &Entity, seen| self.is_spotted(me, them, seen);
        self.choose_among(0..self.entities.len(), me, wanted, spotted)
    }

    /// The same among some of them, for someone told to attack `wanted`. For
    /// `spotted` see `is_spotted`.
    pub(super) fn choose_among(
        &self,
        enemies: impl Iterator<Item = usize>,
        me: &Entity,
        wanted: Option<UnitId>,
        spotted: impl Fn(&Entity, (Vec2, i32)) -> bool,
    ) -> Option<usize> {
        let weapon = self.weapon_of(me)?;
        let (owner, eyes) = (self.owner(me), self.eyes(me));
        let ward = self.whom_guards(me.unit);
        let smoke = self.smoke_map().is_some();
        let mut best: Vec<(i32, usize)> = Vec::new();
        for t in enemies {
            let them = &self.entities[t];
            let far = |a: Fx, b: Fx| a - b > weapon.range || b - a > weapon.range;
            if far(them.pos.x, me.pos.x) || far(them.pos.z, me.pos.z) || self.owner(them) == owner {
                continue;
            }
            match self.between(me, them) {
                None => {}
                Some(Between::Nothing) if self.fights_inside(me, them) => {
                    // Those in the room come before all others, the nearest first.
                    let near = 1_000 - self.gap_inside(me, them).to_cm() / 10;
                    let again = if me.target == Some(them.id) { 200 } else { 0 };
                    let masked = if self.is_masked(me, them) { 2_000 } else { 0 };
                    let score = IN_THE_ROOM + near + again - masked;
                    best.insert(best.partition_point(|&(s, _)| s >= score), (score, t));
                    best.truncate(LOOKS);
                    continue;
                }
                Some(_) => continue,
            }
            if them.is_stowed() || them.holds_on_to(me) {
                continue;
            }
            // Those behind smoke may be many, and nearer than the rest.
            if smoke && !self.is_seen(self.units[usize::from(me.unit.0)].owner, them) {
                continue;
            }
            let unit = &self.units[usize::from(them.unit.0)];
            let (effect, _) = self.harm_from(weapon, them, me.pos);
            if effect == 0 || !self.in_range(weapon, me, them) {
                continue;
            }
            let way = them.pos - me.pos;
            let (cover, effect) = match self.breaks_in(weapon, me, them) {
                Some(effect) => (0, effect),
                None => (
                    self.protection_of(them, eyes) * weapon.cover_percent() / 100,
                    effect,
                ),
            };
            let mut score = weapon.chance_at(way.length()) * (100 - cover) * effect / 100;
            if score == 0 {
                continue;
            }
            if weapon.suppression * i32::from(weapon.burst) > 100 {
                // Keep everyone's head down, not just one squad's.
                score = score * (1_500 - unit.suppression) / 1_000;
            }
            let set_up = self.set_up_way(me).filter(|_| weapon.setup > 0);
            if set_up.is_some_and(|aim| !weapon.covers(aim, way)) {
                score /= 6;
            }
            if let Some(turret) = me.turret {
                // Half as good behind it as in front of it, because of the
                // time it takes to turn.
                let ahead = turret.dot(way.with_length(Fx::from_int(1))).to_cm();
                score = score * (300 + ahead) / 400;
            }
            if me.target == Some(them.id) {
                score = score * 5 / 4;
            }
            if wanted == Some(them.unit) {
                score *= 8;
            }
            if let Some(ward) = ward {
                score *= self.threat_to(ward, them);
            }
            let at = best.partition_point(|&(s, _)| s >= score);
            if at < LOOKS {
                best.truncate(LOOKS - 1);
                best.insert(at, (score, t));
            }
        }
        let can = |&(_, t): &(i32, usize)| self.can_fire(me, &self.entities[t], &spotted);
        best.iter().find(|b| can(b)).map(|&(_, t)| t)
    }

    /// How much of its damage a weapon does to someone from a point, in percent,
    /// and which side they turn to it if that makes it more.
    pub(super) fn harm_from(
        &self,
        weapon: &Weapon,
        them: &Entity,
        from: Vec2,
    ) -> (i32, Option<Side>) {
        let kind = self.data.unit(self.kind_of(them));
        let side = Side::towards(them.facing, from - them.pos);
        let harm = kind.armour.harm(weapon, side);
        let more = harm > kind.armour.harm(weapon, Side::Front);
        (harm, more.then_some(side))
    }

    /// How much of the damage goes through the walls that someone is behind, in
    /// percent, if this weapon is used on those and not on the people.
    pub(super) fn breaks_in(&self, weapon: &Weapon, me: &Entity, them: &Entity) -> Option<i32> {
        let (s, kind) = self.host_of(them)?;
        let effect = weapon.effect_on_walls(kind.armour);
        // Whoever leans on the walls shoots past them, but nobody leans on them up there.
        let at_them = weapon.melee || self.is_high(me) || !s.site.touches(kind, me.pos);
        (effect > 0 && at_them).then_some(effect)
    }

    /// Whether nothing is in the way. A weapon that fires over obstacles needs
    /// somebody to see the target, and none of its own side near it.
    fn can_fire_at(&self, me: &Entity, them: &Entity) -> bool {
        self.can_fire(me, them, |them, seen| self.is_spotted(me, them, seen))
    }

    pub(super) fn can_fire(
        &self,
        me: &Entity,
        them: &Entity,
        spotted: impl Fn(&Entity, (Vec2, i32)) -> bool,
    ) -> bool {
        let Some(weapon) = self.weapon_of(me) else {
            return false;
        };
        if let Some(between) = self.between(me, them) {
            return between == Between::Nothing && self.fights_inside(me, them);
        }
        if me.holds_on_to(them) {
            return true;
        }
        let owner = self.units[usize::from(me.unit.0)].owner;
        if them.is_stowed() || them.holds_on_to(me) || !self.is_seen(owner, them) {
            return false;
        }
        if weapon.melee {
            return self.reaches(me, them);
        }
        let at_the_wall = |inside: &Entity, outside: &Entity| {
            let host = self.host_of(inside).filter(|_| !self.is_high(outside));
            host.is_some_and(|(s, kind)| s.site.touches(kind, outside.pos))
        };
        if at_the_wall(them, me) || at_the_wall(me, them) {
            return weapon.lob.is_none() && weapon.blast.is_none();
        }
        if me.berth.is_some() && (weapon.lob.is_some() || !self.faces(me, them.pos - me.pos)) {
            return false;
        }
        let mut seen = self.eyes(them);
        if self.breaks_in(weapon, me, them).is_some() {
            // Any part of the wall will do.
            let (s, kind) = self.host_of(them).expect("it is inside");
            seen.0 = s.site.edge(kind, me.pos, Fx::from_cm(WALL_CM));
        } else if !self.faces(them, me.pos - them.pos) {
            return false;
        }
        if !self.is_clear(self.eyes(me), seen) && !(weapon.lob.is_some() && spotted(them, seen)) {
            return false;
        }
        let Some(blast) = weapon.blast else {
            return true;
        };
        let margin = weapon.lob.map_or(Fx::ZERO, |l| l.scatter / Fx::from_int(2));
        let danger = blast.radius + margin;
        let (owner, high) = (self.owner(me), self.is_high(them));
        let own = |e: &&Entity| self.owner(e) == owner && self.is_high(e) == high;
        let mut own = self.entities.iter().filter(own);
        !own.any(|e| (e.pos - them.pos).length() < danger)
    }

    /// Whether anybody on the side of `me` is near enough to an enemy and sees
    /// this point of them. One pair of eyes for each squad is enough.
    pub(super) fn is_spotted(&self, me: &Entity, them: &Entity, seen: (Vec2, i32)) -> bool {
        if self.has_fog() {
            return self.is_seen(self.units[usize::from(me.unit.0)].owner, them);
        }
        let (owner, range) = (self.owner(me), self.weapon_of(me).map(|w| w.range));
        self.units.iter().any(|u| {
            let spotter = u.members.first().map(|&m| &self.entities[self.index_of(m)]);
            u.owner.0 == owner
                && spotter.is_some_and(|s| {
                    Some((s.pos - them.pos).length()) <= range && self.is_clear(self.eyes(s), seen)
                })
        })
    }

    pub(super) fn on_the_move(&self, me: &Entity) -> bool {
        me.berth.is_none()
            && (me.goal.is_some() || me.climbing > 0 || me.velocity.length() > Fx::from_cm(2))
    }

    /// Turrets follow what they aim at. With nothing to aim at they look ahead on
    /// the way, and stay as they are when parked, as that is where the last enemy
    /// was.
    fn turn_turrets(&mut self) {
        for i in 0..self.entities.len() {
            let me = &self.entities[i];
            let kind = self.data.unit(self.kind_of(me));
            let (Some(turn), Some(turret)) = (kind.turret_per_tick, me.turret) else {
                continue;
            };
            let aims_at = || match me.beside.0 {
                Some(arm) => arm.target.map(|t| self.entities[self.index_of(t)].pos),
                None => self.aims_at(me),
            };
            let aim = (!self.truce).then(aims_at).flatten();
            let to = match aim {
                Some(at) => (at - me.pos).with_length(Fx::from_int(1)),
                None if self.on_the_move(me) => me.facing,
                None => match self.way_to_turn(me, false) {
                    Some(way) => way,
                    None => continue,
                },
            };
            if to != Vec2::ZERO {
                self.entities[i].turret = Some(turn.apply(turret, to));
            }
        }
    }

    /// One tick of aiming, setting up, reloading and firing.
    pub(super) fn work_weapon(&mut self, i: usize, harm: &mut Harm) {
        let me = &self.entities[i];
        let Some(weapon) = self.weapon_of(me).cloned() else {
            return;
        };
        let reload = self.reload_of(me);
        let (id, pos) = (me.id, me.pos);
        if self.is_dazed(me) {
            self.entities[i].burst = 0;
            return;
        }
        let kind = self.data.unit(self.units[usize::from(me.unit.0)].kind);
        let (steers, turn) = (kind.steers, kind.turn_per_tick);
        let target = me.target.map(|t| self.index_of(t));
        let one = Fx::from_int(1);
        let way = self.aims_at(me).map(|at| (at - pos).with_length(one));
        let moving = self.on_the_move(me);
        let turret = me.turret_in_hand();
        let look = self.stance(me, &weapon, way).0;
        let ready = way.is_none_or(|way| self.is_ready(me, &weapon, way));

        let me = &mut self.entities[i];
        me.reload = me.reload.saturating_sub(1);
        if moving && weapon.moving_percent == 0 {
            me.burst = 0;
            return;
        }
        if way.is_some() && !moving && turret.is_none() {
            me.facing = turn.apply(me.facing, look);
        }
        if !ready {
            return;
        }
        let Some(way) = way else {
            me.burst = 0;
            return;
        };
        if let Some(target) = target.filter(|_| weapon.melee) {
            // It may be ready long before it gets there.
            let (me, them) = (&self.entities[i], &self.entities[target]);
            if me.reload > 0 || !self.reaches(me, them) {
                return;
            }
            if !steers {
                self.entities[i].facing = way;
            }
        }
        let me = &self.entities[i];
        // Those on foot can turn at the hips while they walk.
        let on_target = match turret {
            Some(turret) => turret.dot(way) > Fx::from_cm(TURRET_ON_TARGET),
            None => moving && !steers || me.facing.dot(way) > Fx::from_cm(90),
        };
        if me.reload > 0 || !on_target {
            return;
        }
        if me.burst == 0 {
            // It may have got behind something since it was chosen.
            let can = match target {
                Some(target) => self.can_fire_at(me, &self.entities[target]),
                None => self.may_fire_there(me),
            };
            if !can {
                self.entities[i].target = None;
                return;
            }
            self.entities[i].burst = weapon.burst;
        }
        if weapon.spends_itself.0 {
            self.spend(i, &weapon, harm);
            return;
        }
        let reload = target.map_or(reload, |t| {
            self.reload_inside(&self.entities[i], &self.entities[t], reload)
        });
        match target {
            Some(target) => self.fire(i, target, &weapon, moving, harm),
            None => self.fire_at_place(i, &weapon, moving, harm),
        }
        // Reloading takes a little longer or shorter each time, so that a
        // squad does not fire like one man.
        let uneven = self.rng.below(u32::from(reload) / 2 + 1) as u16;
        let me = &mut self.entities[i];
        debug_assert_eq!(me.id, id);
        me.burst -= 1;
        me.reload = if me.burst > 0 {
            weapon.burst_gap
        } else {
            reload * 3 / 4 + uneven
        };
    }

    fn fire(&mut self, i: usize, t: usize, weapon: &Weapon, moving: bool, harm: &mut Harm) {
        let (me, them) = (&self.entities[i], &self.entities[t]);
        if self.between(me, them) == Some(Between::Nothing) {
            self.fire_inside(i, t, weapon, harm);
            return;
        }
        let breaks_in = self.breaks_in(weapon, me, them).is_some();
        let shelter = self.host_of(them).map(|(s, _)| s.id);
        let wall = self
            .host_of(them)
            .filter(|_| breaks_in)
            .map(|(s, kind)| s.site.edge(kind, me.pos, Fx::from_cm(WALL_CM)));
        let blind = self
            .host_of(me)
            .is_some_and(|(s, kind)| s.site.touches(kind, them.pos));
        let (by, from, target) = (me.id, me.pos, wall.unwrap_or(them.pos));
        let (unit, their_unit) = (usize::from(me.unit.0), usize::from(them.unit.0));
        let weapon_id = me.weapon.expect("it is firing one");
        let distance = (target - from).length();
        let protection = self.protection_of(them, self.eyes(me));
        let mut chance =
            weapon.chance_at(distance) * (100 - protection * weapon.cover_percent() / 100);
        chance = self.steady(me, weapon, moving, chance);
        if blind {
            chance = chance * BLIND_AIM / 100;
        }
        chance = self.shaken(unit, chance);
        if self.runs_at(them, from) {
            chance = chance * weapon.runners_percent.0 / 100;
        }
        if self.units[their_unit].pinned {
            chance = chance * PINNED_TARGET / 100;
        }
        chance = dimmed(chance, self.smoke_between(self.eyes(me), self.eyes(them)));
        let hit = (self.rng.below(10_000) as i32) < chance;

        if let Some(lob) = weapon.lob {
            let off = self.spread_of(me, lob, distance / weapon.range);
            let off = self.scatter(off);
            self.remember_shot(unit);
            self.launch(i, lob, target, self.clamp_to_map(target + off));
            return;
        }
        let to = if hit || weapon.blast.is_none() {
            target
        } else if protection >= COVERED && shelter.is_none() {
            let short = (target - from).with_length(Fx::from_cm(BANK_CM));
            target - short + self.scatter(Fx::from_cm(BANK_CM / 4))
        } else {
            let off = self.scatter(Fx::from_cm(MISS_CM));
            self.clamp_to_map(target + off)
        };
        let (me, them) = (&self.entities[i], &self.entities[t]);
        let side = if me.holds_on_to(them) {
            // Up there is nothing between them and its back.
            them.pos - them.facing
        } else {
            from
        };
        let (effect, weak) = self.harm_from(weapon, them, side);
        // A blow lands on the walls, and does not go on to who is behind them.
        let stops = breaks_in && weapon.melee;
        self.events.push(Event::Shot {
            by,
            weapon: weapon_id,
            from,
            to,
            hit: hit || stops,
            weak: weak.filter(|_| hit),
            high: self.is_high(&self.entities[t]),
        });
        if let Some(blast) = weapon.blast {
            let burst = Burst {
                weapon: weapon_id,
                blast,
                from,
                at: to,
                high: self.is_high(&self.entities[t]),
            };
            self.go_off(burst, Some(unit), harm);
            return;
        }
        if let Some(shelter) = shelter.filter(|_| breaks_in) {
            // Nobody misses a wall.
            let armour = self.structure(shelter).map(|s| s.kind);
            let armour = armour.map_or(0, |kind| self.data.structure(kind).armour);
            harm.strike(shelter, weapon.harm_to_walls(armour), Some(unit));
        }
        if hit && !stops {
            harm.wounds
                .push((t, weapon.damage * effect / 100, Some(unit)));
        }
        harm.alarms.push((their_unit, unit, from));
        let others = harm.frights.len();
        self.frighten(weapon, from, to, their_unit, protection, harm);
        // Whoever aims badly frightens nobody much either.
        for (_, fright) in &mut harm.frights[others..] {
            *fright = self.shaken(unit, *fright);
        }
    }

    /// Whether somebody runs upright towards a point. Creatures always run bent.
    fn runs_at(&self, them: &Entity, at: Vec2) -> bool {
        let one = Fx::from_int(1);
        self.data.unit(self.kind_of(them)).uses_cover
            && them.velocity.length() > Fx::from_cm(RUNS_CM)
            && them
                .velocity
                .with_length(one)
                .dot((at - them.pos).with_length(one))
                > Fx::from_cm(70)
    }

    /// The chance to hit something for someone who may have learned a lot, be on
    /// the move or have their gun on an edge.
    pub(super) fn steady(&self, me: &Entity, weapon: &Weapon, moving: bool, chance: i32) -> i32 {
        let mut chance = chance * self.aim_of(me) / 100;
        if moving {
            chance = chance * weapon.moving_percent / 100;
        }
        if let Some(rest) = self.resting(me) {
            chance = chance * rest.hit_percent / 100;
        }
        chance
    }

    /// The same for members of a unit that may be under heavy fire.
    pub(super) fn shaken(&self, unit: usize, chance: i32) -> i32 {
        match self.units[unit].suppression {
            _ if self.units[unit].pinned => chance * PINNED_AIM / 100,
            SUPPRESSED.. => chance * SUPPRESSED_AIM / 100,
            _ => chance,
        }
    }

    /// Fires a shell over everything in between. It comes down at `to`, but takes
    /// as long as to what it was aimed at.
    pub(super) fn launch(&mut self, i: usize, lob: Lob, aim: Vec2, to: Vec2) {
        let me = &self.entities[i];
        let (by, from, unit) = (me.id, me.pos, usize::from(me.unit.0));
        let weapon = me.weapon.expect("it is firing one");
        let ticks = (((aim - from).length() / lob.speed_per_tick).raw() >> 16) as u32 + 1;
        let ticks = ticks.max(lob.least.0.into());
        self.shells.push(Shell {
            weapon,
            by,
            unit,
            from,
            to,
            lands: self.tick + ticks,
        });
        self.events.push(Event::Launch {
            by,
            weapon,
            from,
            to,
            ticks,
        });
    }

    /// How far off a shell may land that goes so much of the way it can.
    pub(super) fn spread_of(&self, me: &Entity, lob: Lob, way: Fx) -> Fx {
        lob.scatter * way * Fx::from_int(100) / Fx::from_int(self.aim_of(me))
    }

    pub(super) fn scatter(&mut self, most: Fx) -> Vec2 {
        Vec2::new(self.rng.spread(most), self.rng.spread(most))
    }

    /// A shot rattles the squad it was aimed at, and others near them by half.
    pub(super) fn frighten(
        &self,
        weapon: &Weapon,
        from: Vec2,
        to: Vec2,
        aimed_at: usize,
        protection: i32,
        harm: &mut Harm,
    ) {
        if weapon.suppression == 0 {
            return;
        }
        harm.frights
            .push((aimed_at, weapon.fright_behind(protection)));
        let (owner, high) = (
            self.units[aimed_at].owner,
            self.flies(self.units[aimed_at].kind),
        );
        let first = harm.frights.len() - 1;
        for e in &self.entities {
            let unit = usize::from(e.unit.0);
            // Each unit once, however many of them are near.
            let done = harm.frights[first..].iter().any(|&(u, _)| u == unit);
            if done || self.units[unit].owner != owner || self.is_high(e) != high {
                continue;
            }
            if (e.pos - to).length() <= weapon.suppression_radius {
                let from = (from, self.cover.ground_cm(&self.terrain, from) + 150);
                let fright = weapon.fright_behind(self.protection_of(e, from));
                harm.frights.push((unit, fright / 2));
            }
        }
    }

    fn land_shells(&mut self, harm: &mut Harm) {
        let now = self.tick;
        let landing = |s: &Shell| s.lands <= now;
        let landed: Vec<Shell> = self.shells.iter().filter(|s| landing(s)).cloned().collect();
        self.shells.retain(|s| !landing(s));
        for shell in landed {
            if let Some(blast) = self.data.weapon(shell.weapon).blast {
                let by = Some(shell.unit);
                let burst = Burst {
                    weapon: shell.weapon,
                    blast,
                    from: shell.from,
                    at: shell.to,
                    high: false,
                };
                self.go_off(burst, by, harm);
            }
        }
    }

    /// An explosion hurts everyone near it, whichever side they are on. Nobody is
    /// there to be blamed for a mine. Between those who fly and those on the ground
    /// there is too much air for it.
    pub(super) fn go_off(&mut self, burst: Burst, by: Option<usize>, harm: &mut Harm) {
        let Burst {
            weapon: id,
            blast,
            from,
            at,
            high,
        } = burst;
        let weapon = self.data.weapon(id);
        // Whoever swings a hammer sees who stands around the spot, unlike with a shell.
        let spared = by.filter(|_| weapon.melee).map(|by| self.units[by].owner);
        let reach = blast.radius.max(weapon.suppression_radius);
        let mut rattled: Vec<(usize, i32)> = Vec::new();
        for (i, e) in self.entities.iter().enumerate() {
            let kind = self.data.unit(self.kind_of(e));
            // A mine is under the edge of a vehicle and not under its middle.
            let edge = if by.is_none() { kind.radius } else { Fx::ZERO };
            let distance = ((e.pos - at).length() - edge).max(Fx::ZERO);
            if distance > reach || spared.map(|owner| owner.0) == Some(self.owner(e)) {
                continue;
            }
            if self.is_high(e) != high {
                continue;
            }
            let unit = usize::from(e.unit.0);
            let outside = e.berth.is_none() || by.is_none() && e.treads_on_mines();
            let shelter = if let Some((_, host)) = self.host_of(e).filter(|_| !outside) {
                host.protection
            } else if kind.uses_cover {
                self.cover.shelter(&self.terrain, e.pos, at) * blast.cover_percent / 100
            } else {
                0
            };
            let left = |radius: Fx| left_of_blast(distance, radius) * (100 - shelter) / 100;
            if distance <= blast.radius && outside {
                // Not from where it lands: a shell that goes over a tank does
                // not hit it from behind.
                let damage = weapon.damage * self.harm_from(weapon, e, from).0 / 100;
                harm.wounds.push((i, damage * left(blast.radius) / 100, by));
            }
            let fright = weapon.suppression * left(reach) / 100;
            match rattled.iter_mut().find(|(other, _)| *other == unit) {
                Some((_, worst)) => *worst = (*worst).max(fright),
                None => rattled.push((unit, fright)),
            }
        }
        for s in self.structures.iter().filter(|_| !high) {
            let kind = self.data.structure(s.kind);
            let distance = s.site.distance(kind, at);
            if distance <= blast.radius && spared != Some(s.owner) {
                let left = left_of_blast(distance, blast.radius);
                let damage = weapon.harm_to_walls(kind.armour);
                harm.strike(s.id, damage * left / 100, by);
            }
        }
        for (unit, fright) in rattled {
            harm.frights.push((unit, fright));
            let enemy = by.filter(|&by| self.units[unit].owner != self.units[by].owner);
            harm.alarms.extend(enemy.map(|by| (unit, by, from)));
        }
        if !high {
            self.tear_up(at, blast);
        }
        self.events.push(Event::Blast {
            weapon: id,
            at,
            high,
        });
    }

    /// What an explosion does to the ground, and to what is dug or laid there.
    fn tear_up(&mut self, at: Vec2, blast: Blast) {
        self.break_laid(|ground| {
            ground.explode(at, blast.crater_radius_cm, blast.crater_depth_cm);
        });
        self.lose_mines_near(at, Fx::from_cm(blast.crater_radius_cm));
        let near = |p: &TrenchPlan| {
            p.sections
                .iter()
                .any(|s| (s.at - at).length() < Fx::from_int(8))
        };
        // It may have undone somebody's work, or broken what was finished.
        let hit = |finished| {
            let mut there = self.trenches.iter().filter(|p| p.finished == finished);
            u32::from(there.any(near))
        };
        let (undone, broken) = (hit(false), hit(true));
        self.trench_changes += undone;
        self.trench_hits.0 += broken;
    }

    fn calm_down(&mut self) {
        let runs = |unit: &super::Unit| self.runs_back(unit);
        let running: Vec<bool> = self.units.iter().map(runs).collect();
        for (unit, runs) in self.units.iter_mut().zip(running) {
            let under_fire = unit.fired_on + UNDER_FIRE_TICKS > self.tick && unit.fired_on > 0;
            let calmer = if under_fire { CALM_UNDER_FIRE } else { CALM };
            unit.suppression = (unit.suppression - calmer).max(0);
            let most = if unit.pinned { UNPINNED } else { PINNED };
            unit.pinned = unit.suppression >= most && !runs;
        }
    }

    /// Takes the dead off the map and hands their weapons on.
    pub(super) fn bury_the_dead(&mut self) {
        let off = self.shut_down();
        let mut thinned: Vec<usize> = Vec::new();
        let mut wrecks: Vec<Hull> = Vec::new();
        for e in self.entities.iter().filter(|e| e.health <= 0) {
            let unit = usize::from(e.unit.0);
            thinned.push(unit);
            let kind = self.kind_of(e);
            if let Some(size) = self.data.unit(kind).wreck {
                wrecks.push(Hull::new(e.pos, e.facing, size));
            }
            self.events.push(Event::Death {
                entity: e.id,
                at: e.pos,
                facing: e.facing,
                kind,
                owner: self.units[unit].owner.0,
                weapon: e.weapon,
                shut_down: off.contains(&e.id),
            });
        }
        if thinned.is_empty() {
            return;
        }
        self.entities.retain(|e| e.health > 0);
        for hull in wrecks {
            self.leave_wreck(&hull);
        }
        for i in 0..self.entities.len() {
            let gone = |t: &EntityId| self.entities.binary_search_by_key(t, |e| e.id).is_err();
            let me = &self.entities[i];
            let target = me.target.filter(|t| !gone(t));
            let beside = me.beside.0.map(|arm| arm.without(gone));
            let me = &mut self.entities[i];
            (me.target, me.beside) = (target, Added(beside));
        }
        thinned.sort_unstable();
        thinned.dedup();
        for i in thinned {
            let entities = &self.entities;
            let alive = |m: &EntityId| entities.binary_search_by_key(m, |e| e.id).is_ok();
            let unit = &mut self.units[i];
            unit.members.retain(alive);
            if unit.members.is_empty() {
                unit.orders.clear();
                (unit.route, unit.halted, unit.suppression) = (None, false, 0);
                unit.assault = Added(None);
                unit.pinned = false;
            }
            self.hand_out_weapons(i);
        }
    }

    /// The first people carry the first weapons in the data. A companion never
    /// gets one.
    pub(super) fn hand_out_weapons(&mut self, unit: usize) {
        let kind = self.data.unit(self.units[unit].kind);
        for m in 0..self.people(&self.units[unit]).len() {
            let weapon = kind.weapons.get(m).copied();
            let at = self
                .entities
                .binary_search_by_key(&self.units[unit].members[m], |e| e.id);
            let e = &mut self.entities[at.expect("it is alive")];
            if e.weapon != weapon {
                (e.weapon, e.target, e.burst) = (weapon, None, 0);
                (e.set_up, e.aim) = (0, Vec2::ZERO);
                e.reload = weapon.map_or(0, |w| self.data.weapon(w).reload);
            }
            if let (Some(beside), None) = (kind.beside.0, e.beside.0) {
                let reload = self.data.weapon(beside).reload;
                e.beside = Added(Some(SideArm::new(beside, reload)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use alloc::vec;

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn spawn(w: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    fn go(w: &mut World, player: u8, unit: UnitId, to_cm: [i32; 2], attack: bool) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue: false,
            attack,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    fn run(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            w.step();
        }
    }

    fn alive(w: &World, unit: UnitId) -> usize {
        w.units()[usize::from(unit.0)].members.len()
    }

    fn unit(w: &World, unit: UnitId) -> &super::super::Unit {
        &w.units()[usize::from(unit.0)]
    }

    /// How many shots are fired at a unit in some time, by whom.
    fn shots(w: &mut World, ticks: u32) -> Vec<(EntityId, bool)> {
        let mut shots = Vec::new();
        for _ in 0..ticks {
            w.step();
            shots.extend(w.events().iter().filter_map(|e| match e {
                Event::Shot { by, hit, .. } => Some((*by, *hit)),
                _ => None,
            }));
        }
        shots
    }

    #[test]
    fn whoever_has_their_head_down_frightens_others_less() {
        let fright = |suppression: i32, pinned: bool| {
            let mut w = world(Terrain::flat(128));
            let us = spawn(&mut w, 0, "squad", [6_400, 3_000]);
            let them = spawn(&mut w, 1, "squad", [6_400, 6_500]);
            for e in w.entities.iter_mut().filter(|e| e.unit == them) {
                (e.weapon, e.health) = (None, 100_000);
            }
            for _ in 0..100 {
                let us = &mut w.units[usize::from(us.0)];
                (us.suppression, us.pinned) = (suppression, pinned);
                w.units[usize::from(them.0)].suppression = 0;
                w.step();
                let felt = w.units[usize::from(them.0)].suppression;
                if felt > 0 {
                    return felt;
                }
            }
            panic!("nobody fired");
        };
        assert!(fright(0, false) >= 2 * fright(SUPPRESSED, false));
        assert!(fright(SUPPRESSED, false) >= 2 * fright(PINNED, true));
    }

    #[test]
    fn whoever_runs_at_a_rifle_is_hit_more_often() {
        // One of two shots, and at those who run at it every one.
        let half = r#""near_percent": 50, "far_percent": 50, "runners_percent": 200"#;
        let data = DATA.replacen(r#""near_percent": 60, "far_percent": 20"#, half, 1);
        let misses = |kind: &str, to: [i32; 2]| {
            let data = GameData::from_json(&data).unwrap();
            let mut w = World::new(data, Terrain::flat(128), 1);
            spawn(&mut w, 0, "squad", [6_400, 3_000]);
            let them = spawn(&mut w, 1, kind, [6_400, 6_500]);
            for e in w.entities.iter_mut().filter(|e| e.unit == them) {
                (e.weapon, e.health) = (None, 100_000);
            }
            go(&mut w, 1, them, to, false);
            run(&mut w, 15);
            let mut missed = [0, 0];
            for _ in 0..60 {
                w.units[1].suppression = 0;
                w.step();
                for event in w.events() {
                    if let Event::Shot { hit, .. } = event {
                        missed[usize::from(*hit)] += 1;
                    }
                }
            }
            assert!(missed[0] + missed[1] > 6, "{missed:?}");
            missed[0]
        };
        assert_eq!(misses("squad", [6_400, 4_000]), 0);
        assert!(misses("squad", [6_400, 12_000]) > 0, "away from it");
        assert!(misses("squad", [12_000, 6_500]) > 0, "past it");
        assert!(misses("beasts", [6_400, 4_000]) > 0, "creatures run bent");
    }

    #[test]
    fn nobody_aims_at_the_dead() {
        let mut w = world(Terrain::flat(128));
        let squad = spawn(&mut w, 0, "squad", [6_000, 3_000]);
        let enemy = spawn(&mut w, 1, "squad", [6_000, 6_000]);
        let attack = Action::Attack {
            units: vec![squad],
            target: enemy,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &attack));
        for _ in 0..600 {
            w.step();
            for target in w.entities().iter().filter_map(|e| e.target) {
                assert!(w.entities().iter().any(|e| e.id == target));
            }
        }
    }

    #[test]
    fn enemies_in_range_shoot_until_one_side_is_gone() {
        let mut w = world(Terrain::flat(256));
        let a = spawn(&mut w, 0, "squad", [10_000, 10_000]);
        let b = spawn(&mut w, 1, "squad", [10_000, 12_500]);
        run(&mut w, 1_200);
        let left = (alive(&w, a), alive(&w, b));
        assert!(left.0 == 0 || left.1 == 0, "{left:?}");
        assert_ne!(left, (0, 0));
        assert_eq!(w.entities().len(), left.0 + left.1);
    }

    #[test]
    fn those_who_are_hard_to_frighten_go_on_longer() {
        let frightened = |percent: i32| {
            let data = DATA.replacen(
                r#""suppressible": true"#,
                &alloc::format!(r#""suppressible": true, "fright_percent": {percent}"#),
                1,
            );
            let data = GameData::from_json(&data).unwrap();
            let mut w = World::new(data, Terrain::flat(256), 1);
            let squad = spawn(&mut w, 0, "squad", [10_000, 10_000]);
            spawn(&mut w, 1, "gunners", [10_000, 14_500]);
            let mut most = 0;
            for _ in 0..120 {
                w.step();
                most = most.max(unit(&w, squad).suppression);
            }
            most
        };
        let (usual, half) = (frightened(100), frightened(50));
        assert!(half > 0 && half * 10 < usual * 7, "{half} of {usual}");
    }

    #[test]
    fn nobody_shoots_out_of_range_at_friends_or_under_a_truce() {
        let mut w = world(Terrain::flat(256));
        spawn(&mut w, 0, "squad", [10_000, 10_000]);
        spawn(&mut w, 0, "squad", [10_000, 11_000]);
        spawn(&mut w, 1, "squad", [10_000, 17_000]);
        assert_eq!(shots(&mut w, 200), []);
        spawn(&mut w, 1, "squad", [10_000, 12_000]);
        w.declare_truce();
        assert_eq!(shots(&mut w, 200), []);
    }

    #[test]
    fn a_hill_in_between_stops_the_shooting_until_it_is_gone() {
        let mut t = Terrain::flat(256);
        for x in 80..120 {
            t.build_wall(x, 112, 400);
        }
        let mut w = world(t);
        spawn(&mut w, 0, "squad", [10_000, 10_000]);
        spawn(&mut w, 1, "squad", [10_000, 12_500]);
        assert_eq!(shots(&mut w, 100), []);
        w.allow_sandbox();
        for x in 0..5 {
            let blast = Action::Explode {
                at_cm: [9_200 + x * 400, 11_250],
                radius_cm: 500,
                depth_cm: 250,
            };
            for _ in 0..3 {
                w.apply(PlayerId(0), &blast);
            }
        }
        assert!(!shots(&mut w, 100).is_empty());
    }

    #[test]
    fn rifles_do_nothing_to_a_tank_and_do_not_waste_shots_on_it() {
        let mut w = world(Terrain::flat(256));
        spawn(&mut w, 0, "squad", [10_000, 10_000]);
        let tank = spawn(&mut w, 1, "tank", [10_000, 14_000]);
        let tank_member = unit(&w, tank).members[0];
        let shots = shots(&mut w, 300);
        assert!(shots.iter().all(|(by, _)| *by == tank_member));
        assert!(!shots.is_empty());
        assert_eq!(alive(&w, tank), 1);
        assert!(w.entities().last().unwrap().health == 900);
    }

    /// What the first hit does to a tank that looks this way, and where the shot
    /// says that it struck. The gun is north of it.
    fn first_hit_on(looks: [i32; 2]) -> (i32, Option<Side>) {
        let mut w = duel("tank", [0, 1]);
        w.entities[1].facing = Vec2::from_cm(looks);
        for _ in 0..1_000 {
            w.step();
            for e in w.events() {
                if let Event::Shot { hit, weak, .. } = e {
                    if *hit {
                        return (900 - w.entities[1].health, *weak);
                    }
                    assert_eq!(*weak, None);
                }
            }
            w.entities[1].health = 900;
        }
        panic!("it never hit");
    }

    #[test]
    fn a_hit_from_the_side_or_from_behind_does_more_and_the_shot_says_so() {
        assert_eq!(first_hit_on([0, -100]), (130, None));
        assert_eq!(first_hit_on([100, 0]), (145, Some(Side::Flank)));
        assert_eq!(first_hit_on([0, 100]), (195, Some(Side::Back)));
    }

    #[test]
    fn a_shell_from_behind_does_more_too_wherever_it_lands() {
        let harm = |looks: [i32; 2]| {
            let mut w = world(Terrain::flat(256));
            spawn(&mut w, 0, "mortars", [10_000, 4_000]);
            spawn(&mut w, 1, "tank", [10_000, 10_000]);
            let tank = w.entities.len() - 1;
            w.entities[tank].facing = Vec2::from_cm(looks);
            w.entities[tank].weapon = None;
            run(&mut w, 600);
            900 - w.entities[tank].health
        };
        let (front, back) = (harm([0, -100]), harm([0, 100]));
        assert!(front > 0 && back > 5 * front, "{front} {back}");
    }

    #[test]
    fn a_gun_takes_the_tank_that_shows_its_back() {
        for back in [0, 1] {
            let mut w = duel("tank", [0, 1]);
            w.kill(UnitId(1));
            w.step();
            for x in [-1_000, 1_000] {
                spawn(&mut w, 1, "tank", [12_700 + x, 16_700]);
            }
            for i in [0, 1] {
                let z = if i == back { 100 } else { -100 };
                w.entities[1 + i].facing = Vec2::from_cm([0, z]);
                w.entities[1 + i].weapon = None;
            }
            run(&mut w, 20);
            assert_eq!(w.entities[0].target, Some(w.entities[1 + back].id));
        }
    }

    /// Hits per hundred shots by a squad at another that cannot die.
    fn hits_on(terrain: Terrain, target: [i32; 2], shooters: [i32; 2]) -> usize {
        let mut w = world(terrain);
        let them = spawn(&mut w, 1, "squad", target);
        let us = spawn(&mut w, 0, "squad", shooters);
        let mine = unit(&w, us).members.clone();
        let (mut fired, mut hit) = (0, 0);
        for _ in 0..2_000 {
            for e in &mut w.entities {
                e.health = 100;
            }
            for u in &mut w.units {
                u.suppression = 0;
            }
            w.step();
            for e in w.events() {
                if let Event::Shot { by, hit: h, .. } = e
                    && mine.contains(by)
                {
                    fired += 1;
                    hit += usize::from(*h);
                }
            }
        }
        assert!(alive(&w, them) == 4 && fired > 200, "{fired} shots");
        hit * 100 / fired
    }

    #[test]
    fn a_trench_protects_from_the_front_and_not_from_its_end() {
        let trench = || {
            let mut t = Terrain::flat(256);
            t.dig_trench(&[[11_000, 12_800], [14_600, 12_800]]);
            t
        };
        let open = hits_on(Terrain::flat(256), [12_800, 12_800], [12_800, 9_800]);
        let front = hits_on(trench(), [12_800, 12_800], [12_800, 9_800]);
        let end = hits_on(trench(), [12_800, 12_800], [9_800, 12_800]);
        assert!(front * 3 < open, "{front} against {open} in the open");
        assert!(end * 3 > open * 2, "{end} against {open} in the open");
    }

    #[test]
    fn a_heavy_gun_is_set_up_first_and_again_to_fire_to_the_side() {
        let mut w = world(Terrain::flat(256));
        let guns = spawn(&mut w, 0, "gunners", [10_000, 10_000]);
        let gunner = unit(&w, guns).members[0];
        run(&mut w, 60);
        spawn(&mut w, 1, "tank", [10_000, 30_000]);
        // In front, so it opens fire at once.
        let front = spawn(&mut w, 1, "squad", [10_000, 14_500]);
        let quick = shots(&mut w, 25);
        assert!(quick.iter().any(|(by, _)| *by == gunner));
        for m in unit(&w, front).members.clone() {
            let at = w.index_of(m);
            w.entities[at].health = 0;
        }
        run(&mut w, 30);
        // To the side, so it takes two seconds more.
        spawn(&mut w, 1, "squad", [14_500, 10_000]);
        let slow = shots(&mut w, 40);
        assert!(slow.iter().all(|(by, _)| *by != gunner));
        let then = shots(&mut w, 40);
        assert!(then.iter().any(|(by, _)| *by == gunner));
    }

    /// A tank or the like in the middle of a flat map, looking south, and
    /// someone 40 m from it who neither dies nor shoots back at it.
    fn duel(kind: &str, their_way: [i32; 2]) -> World {
        let mut w = world(Terrain::flat(256));
        spawn(&mut w, 0, kind, [12_700, 12_700]);
        w.entities[0].facing = Vec2::from_cm([0, 100]);
        w.entities[0].turret = w.entities[0].turret.map(|_| Vec2::from_cm([0, 100]));
        let [x, z] = their_way;
        spawn(&mut w, 1, "tank", [12_700 + x * 40, 12_700 + z * 40]);
        w.entities[1].weapon = None;
        // Loading takes longer than turning and would hide it.
        w.entities[0].reload = 0;
        w
    }

    /// Ticks until the first shot, and which way the hull and the gun were
    /// facing then.
    fn first_shot(w: &mut World) -> (u32, Vec2, Option<Vec2>) {
        for tick in 1..400 {
            w.entities[1].health = 900;
            w.step();
            if w.events().iter().any(|e| matches!(e, Event::Shot { .. })) {
                return (tick, w.entities[0].facing, w.entities[0].turret);
            }
        }
        panic!("it never fired");
    }

    #[test]
    fn a_turret_turns_to_the_target_before_it_fires_and_the_hull_stays() {
        let (ahead, ..) = first_shot(&mut duel("tank", [0, 100]));
        let (aside, hull, turret) = first_shot(&mut duel("tank", [100, 0]));
        let (behind, ..) = first_shot(&mut duel("tank", [0, -100]));
        assert_eq!(hull, Vec2::from_cm([0, 100]));
        assert!(turret.unwrap().x > Fx::from_cm(98), "{turret:?}");
        // 60 degrees a second, so a quarter turn takes 30 ticks.
        assert!((22..=32).contains(&(aside - ahead)), "{ahead}, {aside}");
        assert!((50..=62).contains(&(behind - ahead)), "{ahead}, {behind}");
    }

    #[test]
    fn a_vehicle_without_a_turret_turns_all_of_itself() {
        let (_, hull, turret) = first_shot(&mut duel("assault_gun", [100, 0]));
        assert!(hull.x > Fx::from_cm(90), "{hull:?}");
        assert_eq!(turret, None);
    }

    #[test]
    fn a_turret_keeps_its_aim_while_the_tank_drives_elsewhere() {
        let mut w = duel("tank", [100, 0]);
        first_shot(&mut w);
        go(&mut w, 0, UnitId(0), [12_700, 9_700], false);
        for _ in 0..80 {
            w.entities[1].health = 900;
            w.step();
        }
        let me = &w.entities[0];
        let way = (w.entities[1].pos - me.pos).with_length(Fx::from_int(1));
        assert!(me.facing.z < Fx::from_cm(-95), "{:?}", me.facing);
        assert!(me.turret.unwrap().dot(way) > Fx::from_cm(99));
    }

    #[test]
    fn a_turret_with_nobody_to_aim_at_looks_ahead_on_the_move_only() {
        let mut w = duel("tank", [100, 0]);
        first_shot(&mut w);
        w.kill(UnitId(1));
        run(&mut w, 60);
        assert!(w.entities[0].turret.unwrap().x > Fx::from_cm(98));
        go(&mut w, 0, UnitId(0), [12_700, 20_700], false);
        run(&mut w, 60);
        assert!(w.entities[0].turret.unwrap().z > Fx::from_cm(98));
    }

    #[test]
    fn a_turret_follows_the_road_under_a_truce_too() {
        let mut w = duel("tank", [100, 0]);
        w.declare_truce();
        go(&mut w, 0, UnitId(0), [4_700, 12_700], false);
        run(&mut w, 100);
        assert!(w.entities[0].turret.unwrap().x < Fx::from_cm(-98));
    }

    #[test]
    fn of_two_equal_targets_a_turret_takes_the_one_it_points_at() {
        for side in [-1, 1] {
            let mut w = duel("tank", [100, 0]);
            spawn(&mut w, 1, "tank", [12_700 - 4_000, 12_700]);
            w.entities[2].weapon = None;
            w.entities[0].turret = Some(Vec2::from_cm([side * 100, 0]));
            run(&mut w, 11);
            let expected = if side > 0 { 1 } else { 2 };
            assert_eq!(w.entities[0].target, Some(EntityId(expected)));
        }
    }

    #[test]
    fn the_next_in_line_takes_over_a_dead_gunners_weapon() {
        let mut w = world(Terrain::flat(256));
        let guns = spawn(&mut w, 0, "gunners", [10_000, 10_000]);
        let members = unit(&w, guns).members.clone();
        let gun = w.entities[0].weapon;
        assert_ne!(w.entities[1].weapon, gun);
        w.entities[0].health = 0;
        run(&mut w, 1);
        assert_eq!(unit(&w, guns).members, members[1..]);
        assert_eq!(w.entities[0].id, members[1]);
        assert_eq!(w.entities[0].weapon, gun);
    }

    #[test]
    fn heavy_fire_pins_a_squad_in_the_open_and_it_recovers() {
        let mut w = world(Terrain::flat(256));
        let guns = spawn(&mut w, 0, "gunners", [10_000, 10_000]);
        run(&mut w, 60);
        let squad = spawn(&mut w, 1, "squad", [10_000, 15_800]);
        go(&mut w, 1, squad, [10_000, 10_000], false);
        let mut pinned_at = None;
        for tick in 0..400 {
            for e in &mut w.entities {
                e.health = 100;
            }
            w.step();
            if unit(&w, squad).pinned && pinned_at.is_none() {
                pinned_at = Some((tick, w.place_of(squad).unwrap()));
            }
        }
        let (tick, at) = pinned_at.expect("it never got pinned");
        assert!(tick < 200, "only after {tick} ticks");
        let further = (w.place_of(squad).unwrap() - at).length().to_cm();
        assert!(further < 1_000, "it went on for {further} cm");
        for m in unit(&w, guns).members.clone() {
            let at = w.index_of(m);
            w.entities[at].health = 0;
        }
        run(&mut w, 150);
        assert!(!unit(&w, squad).pinned && unit(&w, squad).suppression == 0);
        run(&mut w, 400);
        let left = w.place_of(squad).unwrap() - Vec2::from_cm([10_000, 10_000]);
        assert!(left.length() < Fx::from_int(6), "it never went on");
    }

    #[test]
    fn a_pinned_squad_can_still_fall_back() {
        let mut w = world(Terrain::flat(256));
        spawn(&mut w, 0, "gunners", [10_000, 10_000]);
        let squad = spawn(&mut w, 1, "squad", [10_000, 15_000]);
        for _ in 0..100 {
            for e in &mut w.entities {
                e.health = 100;
            }
            w.step();
        }
        w.units[1].suppression = 1_000;
        w.units[1].pinned = true;
        let from = w.place_of(squad).unwrap();
        go(&mut w, 1, squad, [10_000, 22_000], false);
        for _ in 0..60 {
            w.units[1].suppression = 1_000;
            for e in &mut w.entities {
                e.health = 100;
            }
            w.step();
        }
        let back = (w.place_of(squad).unwrap() - from).to_cm()[1];
        assert!((200..600).contains(&back), "{back} cm in three seconds");
    }

    #[test]
    fn a_mortar_fires_over_a_hill_only_when_somebody_sees_the_target() {
        let mut t = Terrain::flat(256);
        for x in 60..140 {
            t.build_wall(x, 120, 600);
        }
        let mut w = world(t);
        w.allow_sandbox();
        spawn(&mut w, 0, "mortars", [10_000, 10_000]);
        spawn(&mut w, 1, "squad", [10_000, 15_000]);
        let launches = |w: &mut World, ticks: u32| {
            let mut count = 0;
            for _ in 0..ticks {
                w.step();
                let launch = |e: &&Event| matches!(e, Event::Launch { .. });
                count += w.events().iter().filter(launch).count();
            }
            count
        };
        assert_eq!(launches(&mut w, 300), 0);
        // Out of rifle range, but it can see them.
        spawn(&mut w, 0, "truck", [16_500, 15_000]);
        assert!(launches(&mut w, 300) > 0);
    }

    #[test]
    fn mortar_shells_make_craters_and_hurt_people_in_trenches() {
        let mut t = Terrain::flat(256);
        t.dig_trench(&[[9_000, 15_000], [11_000, 15_000]]);
        let mut w = world(t);
        let mortars = spawn(&mut w, 0, "mortars", [10_000, 9_000]);
        let squad = spawn(&mut w, 1, "squad", [10_000, 15_000]);
        let before = w.terrain.versions().to_vec();
        run(&mut w, 1_200);
        assert_ne!(before, w.terrain.versions());
        assert!(alive(&w, squad) < 4);
        assert_eq!(alive(&w, mortars), 2);
    }

    #[test]
    fn a_shell_that_misses_a_trench_hits_the_bank_in_front_of_it() {
        let mut terrain = Terrain::flat(128);
        terrain.dig_trench(&[[4_000, 6_050], [8_000, 6_050]]);
        let mut w = world(terrain);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_050]);
        spawn(&mut w, 1, "tank", [6_000, 2_000]);
        let mut missed = 0;
        for _ in 0..1_200 {
            w.step();
            for event in w.events() {
                if let Event::Shot { to, hit: false, .. } = event
                    && to.z > Fx::from_int(50)
                {
                    missed += 1;
                    let z = to.z.to_cm();
                    assert!((5_600..6_000).contains(&z), "{z}");
                }
            }
            if alive(&w, squad) == 0 {
                break;
            }
        }
        assert!(missed > 0);
    }

    #[test]
    fn a_dead_unit_has_no_orders_and_leaves_nothing_behind() {
        let mut w = world(Terrain::flat(256));
        let squad = spawn(&mut w, 0, "squad", [10_000, 10_000]);
        go(&mut w, 0, squad, [20_000, 10_000], false);
        run(&mut w, 5);
        for e in &mut w.entities {
            e.health = 0;
        }
        run(&mut w, 1);
        let deaths = |e: &&Event| matches!(e, Event::Death { .. });
        assert_eq!(w.events().iter().filter(deaths).count(), 4);
        assert!(w.entities().is_empty() && w.unit_is_idle(squad));
        run(&mut w, 50);
        let again = Action::Stop { units: vec![squad] };
        assert!(!w.apply(PlayerId(0), &again));
    }
}
