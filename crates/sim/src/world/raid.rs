//! Squads that clear a structure. They come to its door, and whoever is next to
//! it throws a grenade in if the squad has one ready. With enough people left
//! they go in one after the other, and otherwise they shoot in from there. When
//! nobody is left inside, or when they get another order, all come out again.
//!
//! How well they fight there is in `room`, and what they can do in the data.

use super::combat::Harm;
use super::{Berth, Entity, Event, Order, World};
use crate::clears::ClearsKind;
use crate::command::{PlayerId, UnitId};
use crate::crowd::Circle;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::{Alarm, Site, Structure, StructureId, StructureKind};
use alloc::vec::Vec;

/// Between two who go through the door.
const DOOR_TICKS: u32 = 5;
/// Close enough to go in.
const AT_DOOR_CM: i32 = 150;
/// Those who are this close to it look and shoot in. See `line_up`.
const DOORWAY_CM: i32 = 135;
/// Those in front of its wall who are not further away than this wait there.
const BESIDE_CM: i32 = 700;
/// Nobody walks the last bit of the way for anybody to see.
const THERE_CM: i32 = 25;
/// Once enough are there to go in, they wait this long for the others.
const PATIENCE_TICKS: u32 = 20;
/// Whoever has nobody to shoot at from where they are looks for something
/// better this often.
const CLOSE_UP_TICKS: u32 = 20;
/// After a grenade has gone off, the first one goes in.
const DUST_TICKS: u32 = 2;
/// The first place behind the door.
const HALL_CM: i32 = 90;
/// Places inside are this far apart in a row. Those of a row look between those
/// of the one before it.
const APART_CM: i32 = 85;
const ROWS: i32 = 3;
const ASIDE: i32 = 4;
/// So far from where somebody stands who shoots out, and so far from row to row.
/// They stand closer if there would be too few places otherwise.
const CLEAR_CM: [(i32, i32); 2] = [(140, 110), (75, 85)];
const FEW: usize = 4;
/// Once this many are in, the others wait until nobody who holds it is closer to
/// their place than this.
const ENOUGH: usize = 4;
const CLOSE_CM: i32 = 155;
/// They are this far from the walls beside the door, which leaves the corners
/// to whatever else is in there, and from the other walls.
const CORNER_CM: i32 = 125;
const WALL_CM: i32 = 75;
/// Whoever was taken by surprise expects more of them for so long.
const WARY_TICKS: u32 = 200;
/// How far a grenade flies past the door.
const TOSS_CM: i32 = 170;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Stage {
    /// They get to the door. The number is the tick when enough were there, or 0.
    Gathers(u32),
    /// A grenade goes off inside at that tick.
    Waits(u32),
    GoesIn,
    FiresIn,
}

/// What a squad does about a structure that it clears.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Raid {
    structure: StructureId,
    stage: Stage,
}

/// Somebody inside who is there to clear it.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Inroad {
    leg: Leg,
    /// Their place inside.
    to: Vec2,
    leaves: bool,
}

/// How far somebody has come on their way in.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Leg {
    Doorstep,
    Doorway,
    Room,
}

/// A grenade on its way into a structure.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Tossed {
    unit: usize,
    from: Vec2,
    into: StructureId,
    /// The tick when it goes off.
    bursts: u32,
    damage: i32,
    spread: i32,
    suppression: i32,
    /// How long it dazes them, on average, in ticks.
    daze: u32,
}

/// What somebody does who clears a structure, for the page to show.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Nothing,
    /// Waits beside the door, or keeps the others covered.
    Beside,
    /// Shoots in from there.
    Doorway,
    Inside,
}

/// The door of a structure, for those who use it.
#[derive(Clone, Copy)]
struct Door {
    /// In front of it, in the wall, and behind it.
    step: Vec2,
    sill: Vec2,
    hall: Vec2,
    /// The way out.
    way: Vec2,
}

impl Door {
    fn of(site: Site, kind: &StructureKind) -> Option<Door> {
        let (step, way) = site.door(kind)?;
        let sill = step - way;
        let hall = sill - way * Fx::from_cm(HALL_CM);
        Some(Door {
            step,
            sill,
            hall,
            way,
        })
    }

    /// A point this far along the wall, to the right for who comes out, and this
    /// far in front of it.
    fn at(&self, aside: i32, before: i32) -> Vec2 {
        self.sill + self.way.right() * Fx::from_cm(aside) + self.way * Fx::from_cm(before)
    }

    fn is_near(&self, p: Vec2, cm: i32) -> bool {
        (p - self.step).length() <= Fx::from_cm(cm)
    }

    fn is_before(&self, p: Vec2) -> bool {
        (p - self.sill).dot(self.way) >= Fx::ZERO
    }
}

/// Where those go who come in to clear a structure: a step behind the door on
/// both sides, and then a row further in. Whoever comes first goes furthest to
/// the side, so that nobody is in the way of the next one.
pub fn places_in(site: Site, kind: &StructureKind) -> Vec<Vec2> {
    let Some(door) = Door::of(site, kind) else {
        return Vec::new();
    };
    let (right, one) = (door.way.right(), Fx::from_int(1));
    let within = |p: Vec2| {
        let sides = [right, -right].map(|way| way * Fx::from_cm(CORNER_CM));
        let walls = [door.way, -door.way].map(|way| way * Fx::from_cm(WALL_CM));
        let mut around = sides.into_iter().chain(walls);
        around.all(|off| site.distance(kind, p + off) == Fx::ZERO)
    };
    let used: Vec<Vec2> = (0..kind.room())
        .map(|port| {
            let (at, way) = site.port(kind, port);
            at - way * (one + Fx::from_cm(45))
        })
        .collect();
    let all = |(clear, deep): (i32, i32)| -> Vec<Vec2> {
        let is_free = |p: Vec2| {
            let gaps = used.iter().map(|&at| (at - p).length());
            gaps.min().is_none_or(|gap| gap >= Fx::from_cm(clear))
        };
        let mut places = Vec::new();
        for row in 0..ROWS {
            let first = if row % 2 == 0 { 90 } else { 45 };
            for k in (0..ASIDE).rev() {
                for side in [1, -1] {
                    let aside = side * (first + APART_CM * k);
                    places.push(door.at(aside, -HALL_CM - deep * row));
                }
            }
        }
        places.retain(|&p| within(p) && is_free(p));
        places
    };
    let [wide, tight] = CLEAR_CM.map(all);
    if wide.len() >= FEW { wide } else { tight }
}

impl Entity {
    /// Whether it is inside a structure to clear it.
    pub fn is_raider(&self) -> bool {
        self.inroad.0.is_some()
    }

    /// Whether a mine is under it: it is outside, or still on its way to the door.
    pub(super) fn treads_on_mines(&self) -> bool {
        let on_step = self.inroad.0.is_some_and(|road| road.leg == Leg::Doorstep);
        self.berth.is_none() || on_step
    }

    /// Whether it has got to where it was going, or nearly.
    fn is_there(&self) -> bool {
        let gap = |goal: Vec2| (goal - self.pos).length();
        self.goal
            .is_none_or(|goal| gap(goal) < Fx::from_cm(THERE_CM))
    }
}

impl World {
    pub(super) fn clears_of(&self, unit: usize) -> Option<ClearsKind> {
        self.data.unit(self.units[unit].kind).clears.0
    }

    pub(super) fn is_clearing(&self, unit: usize) -> bool {
        self.units[unit].raid.0.is_some()
    }

    fn door_of(&self, id: StructureId) -> Option<Door> {
        let s = self.structure(id)?;
        Door::of(s.site, self.data.structure(s.kind))
    }

    /// The structure that a unit is to clear, if that is what its order comes to.
    fn wants_to_clear(&self, unit: usize) -> Option<StructureId> {
        self.clears_of(unit)?;
        let target = self.attack_target(unit)?;
        let id = self.shelter(target)?;
        // Once they are at it, they need not see anybody.
        let at_it = self.units[unit].raid.0.is_some_and(|r| r.structure == id);
        (at_it || self.storms(unit, target)).then_some(id)
    }

    /// Where a unit has to go that is to clear a structure.
    pub(super) fn door_to_clear(&self, unit: usize, target: UnitId) -> Option<Vec2> {
        self.clears_of(unit).filter(|_| self.storms(unit, target))?;
        Some(self.door_of(self.shelter(target)?)?.step)
    }

    /// The structure that people of a unit are inside to clear it.
    pub(super) fn raided_by(&self, unit: usize) -> Option<(&Structure, &StructureKind)> {
        let members = self.units[unit].members.iter();
        let mut members = members.map(|&m| &self.entities[self.index_of(m)]);
        members.find_map(|e| self.host_of(e).filter(|_| e.is_raider()))
    }

    /// Whether people of other units are inside to clear it.
    pub(super) fn is_raided(&self, id: StructureId, but: usize) -> bool {
        let there = |e: &Entity| e.is_raider() && e.berth.is_some_and(|b| b.structure == id);
        let mut all = self.entities.iter();
        all.any(|e| there(e) && usize::from(e.unit.0) != but)
    }

    pub fn role_of(&self, e: &Entity) -> Role {
        if e.is_raider() {
            return Role::Inside;
        }
        let raid = self.units[usize::from(e.unit.0)].raid.0;
        let Some((raid, door)) = raid.and_then(|r| Some((r, self.door_of(r.structure)?))) else {
            return Role::Nothing;
        };
        if e.berth.is_some() || e.is_companion() {
            Role::Nothing
        } else if raid.is_fought() && door.is_near(e.pos, DOORWAY_CM) {
            Role::Doorway
        } else if door.is_before(e.pos) && door.is_near(e.pos, BESIDE_CM) && e.is_there() {
            Role::Beside
        } else {
            Role::Nothing
        }
    }

    /// Whether somebody outside is at the door of the structure that another is
    /// inside, to shoot in.
    pub(super) fn shoots_in(&self, outside: &Entity, inside: &Entity) -> bool {
        let raid = self.raid_on_host(outside, inside);
        raid.is_some_and(|(raid, door)| {
            raid.is_fought() && door.is_near(outside.pos, DOORWAY_CM) && !inside.is_raider()
        })
    }

    /// Whether somebody outside is next to that door, where the wall hides them.
    pub(super) fn is_beside_door(&self, outside: &Entity, inside: &Entity) -> bool {
        let raid = self.raid_on_host(outside, inside);
        raid.is_some_and(|(_, door)| {
            door.is_near(outside.pos, BESIDE_CM) && door.is_before(outside.pos)
        })
    }

    fn raid_on_host(&self, outside: &Entity, inside: &Entity) -> Option<(Raid, Door)> {
        let raid = self.units[usize::from(outside.unit.0)].raid.0?;
        let same = inside.berth.is_some_and(|b| b.structure == raid.structure);
        same.then(|| self.door_of(raid.structure))?
            .map(|door| (raid, door))
    }

    /// Whether someone looks for a target now, and not only when it is their turn.
    pub(super) fn looks_at_once(&self, me: &Entity) -> bool {
        me.target.is_none() && matches!(self.role_of(me), Role::Inside | Role::Doorway)
    }

    /// One tick of clearing structures, for everybody who does.
    pub(super) fn clear_structures(&mut self) {
        for unit in 0..self.units.len() {
            let wanted = self.wants_to_clear(unit);
            if self.units[unit].raid.0.map(|r| r.structure) != wanted {
                self.units[unit].raid = Added(wanted.map(|structure| Raid {
                    structure,
                    stage: Stage::Gathers(0),
                }));
                if wanted.is_some() {
                    // They were on their way somewhere else.
                    self.begin_orders(&[unit]);
                }
            }
            if let Some(raid) = self.units[unit].raid.0 {
                self.carry_on(unit, raid);
                self.keep_watch(unit, raid.structure);
            }
        }
        for i in 0..self.entities.len() {
            if self.entities[i].is_raider() {
                self.walk_inside(i);
            }
        }
        self.raise_alarms();
    }

    fn carry_on(&mut self, unit: usize, raid: Raid) {
        let (Some(rules), Some(door)) = (self.clears_of(unit), self.door_of(raid.structure)) else {
            return;
        };
        let now = self.tick;
        let stage = match raid.stage {
            Stage::Gathers(since) => {
                let there = self.are_at_door(unit, &door);
                let count = self.people(&self.units[unit]).len();
                let since = match since {
                    0 if there >= rules.least_inside.min(count) => now,
                    since => since,
                };
                let ready = there == count || since > 0 && since + PATIENCE_TICKS <= now;
                if !ready || self.units[unit].pinned {
                    Stage::Gathers(since)
                } else if let Some(bursts) = self.throw_in(unit, raid.structure, &door, &rules) {
                    Stage::Waits(bursts + DUST_TICKS)
                } else {
                    self.way_to_clear(unit, &rules)
                }
            }
            Stage::Waits(until) if now >= until => self.way_to_clear(unit, &rules),
            // Those who are left at the door are too few to go in now.
            Stage::GoesIn if !self.has_raiders(unit) => self.way_to_clear(unit, &rules),
            stage => stage,
        };
        self.units[unit].raid = Added(Some(Raid { stage, ..raid }));
        let begins = stage != raid.stage;
        match stage {
            Stage::GoesIn => {
                let went = self.send_in(unit, raid.structure, &door);
                if went || self.is_due(unit, CLOSE_UP_TICKS) {
                    self.line_up(unit, raid.structure, !went);
                }
            }
            Stage::FiresIn if begins || self.is_due(unit, CLOSE_UP_TICKS) => {
                self.line_up(unit, raid.structure, true);
            }
            _ => {}
        }
    }

    fn is_due(&self, unit: usize, every: u32) -> bool {
        (self.tick + unit as u32).is_multiple_of(every)
    }

    fn has_raiders(&self, unit: usize) -> bool {
        self.raided_by(unit).is_some()
    }

    /// How many people of a unit are in their place at the door.
    fn are_at_door(&self, unit: usize, door: &Door) -> usize {
        let people = self.people(&self.units[unit]).iter();
        let people = people.map(|&m| &self.entities[self.index_of(m)]);
        let there = |e: &&Entity| {
            let near = if e.goal.is_none() {
                BESIDE_CM
            } else {
                AT_DOOR_CM
            };
            e.berth.is_none() && door.is_before(e.pos) && door.is_near(e.pos, near)
        };
        people.filter(there).count()
    }

    fn way_to_clear(&self, unit: usize, rules: &ClearsKind) -> Stage {
        if self.people(&self.units[unit]).len() >= rules.least_inside {
            Stage::GoesIn
        } else {
            Stage::FiresIn
        }
    }

    /// Whoever of a unit is next to the door throws a grenade in, if they have
    /// one and none is on its way. Returns when it goes off.
    fn throw_in(
        &mut self,
        unit: usize,
        into: StructureId,
        door: &Door,
        rules: &ClearsKind,
    ) -> Option<u32> {
        let owner = self.units[unit].owner;
        if let Some(bursts) = self.bursts_in(into, owner) {
            return Some(bursts);
        }
        let grenade = rules.grenade?;
        if self.units[unit]
            .grenade_from
            .0
            .is_some_and(|t| t > self.tick)
        {
            return None;
        }
        // Whoever has the door on their right hand.
        let by = self.next_at(unit, door.at(95, 85))?;
        let (by, from) = (self.entities[by].id, self.entities[by].pos);
        let to = door.sill + (door.sill - from).with_length(Fx::from_cm(TOSS_CM));
        let bursts = self.tick + grenade.fuse;
        self.units[unit].grenade_from = Added(Some(self.tick + grenade.wait));
        self.tossed.0.get_or_insert_default().push(Tossed {
            unit,
            from,
            into,
            bursts,
            damage: grenade.damage,
            spread: grenade.spread,
            suppression: grenade.suppression,
            daze: grenade.daze,
        });
        self.events.push(Event::Toss {
            by,
            from,
            to,
            ticks: grenade.fuse,
        });
        Some(bursts)
    }

    /// When a grenade of a player goes off that is on its way into a structure.
    fn bursts_in(&self, id: StructureId, owner: PlayerId) -> Option<u32> {
        let all = self.tossed.0.iter().flatten();
        let mut own = all.filter(|g| g.into == id && self.units[g.unit].owner == owner);
        own.next().map(|g| g.bursts)
    }

    /// Grenades go off that were thrown in. They hurt everybody inside but those
    /// of the side that threw them.
    pub(super) fn burst_inside(&mut self, harm: &mut Harm) {
        let now = self.tick;
        let Some(all) = self.tossed.0.take() else {
            return;
        };
        let (due, rest): (Vec<Tossed>, Vec<Tossed>) = all.iter().partition(|g| g.bursts <= now);
        self.tossed = Added(Some(rest).filter(|rest| !rest.is_empty()));
        for grenade in due {
            let mut all = self.structures.iter_mut();
            let Some(s) = all.find(|s| s.id == grenade.into) else {
                continue;
            };
            let at = s.site.at;
            s.alarm = Added(Some(Alarm {
                since: now,
                last: now,
                surprise: grenade.daze,
                dazed: true,
            }));
            let owner = self.units[grenade.unit].owner;
            let mut rattled = None;
            for (i, e) in self.entities.iter().enumerate() {
                let unit = usize::from(e.unit.0);
                let inside = e.berth.is_some_and(|b| b.structure == grenade.into);
                if !inside || self.units[unit].owner == owner {
                    continue;
                }
                let luck = self.rng.below(2 * grenade.spread as u32 + 1) as i32;
                harm.wounds
                    .push((i, grenade.damage - grenade.spread + luck));
                if rattled.replace(unit) != Some(unit) {
                    harm.frights.push((unit, grenade.suppression));
                    harm.alarms.push((unit, grenade.unit, grenade.from));
                }
            }
            self.events.push(Event::Burst {
                structure: grenade.into,
                at,
                unit: self.units[grenade.unit].id,
            });
        }
    }

    /// The one of a unit outside who is nearest to a point.
    fn next_at(&self, unit: usize, at: Vec2) -> Option<usize> {
        let people = self.people(&self.units[unit]).iter();
        let outside = people
            .map(|&m| self.index_of(m))
            .filter(|&i| self.entities[i].berth.is_none());
        outside.min_by_key(|&i| ((self.entities[i].pos - at).length(), i))
    }

    /// The next one of a unit goes in, if there is room. Returns whether somebody
    /// did.
    fn send_in(&mut self, unit: usize, id: StructureId, door: &Door) -> bool {
        let at = self.structures.iter().position(|s| s.id == id);
        let (Some(at), Some(i)) = (at, self.next_at(unit, door.step)) else {
            return false;
        };
        let Some(to) = self.place_inside(&self.structures[at]) else {
            return false;
        };
        if !door.is_near(self.entities[i].pos, AT_DOOR_CM) {
            if self.entities[i].goal != Some(door.step) {
                self.entities[i].head_for(Some(door.step));
            }
            return false;
        }
        if self.tick < self.structures[at].door_from {
            return false;
        }
        let me = &mut self.entities[i];
        me.head_for(None);
        (me.velocity, me.climbing) = (Vec2::ZERO, 0);
        (me.target, me.burst, me.reload) = (None, 0, 0);
        me.berth = Some(Berth {
            structure: id,
            port: Added(None),
        });
        me.inroad = Added(Some(Inroad {
            leg: Leg::Doorstep,
            to,
            leaves: false,
        }));
        self.structures[at].door_from = self.tick + DOOR_TICKS;
        true
    }

    /// A place in a structure that nobody has yet who came in to clear it. The
    /// first ones take the best there is, and the others one with nobody next to it.
    fn place_inside(&self, s: &Structure) -> Option<Vec2> {
        let here = |e: &&Entity| e.berth.is_some_and(|b| b.structure == s.id);
        let inside = || self.entities.iter().filter(here);
        let roads = inside().filter_map(|e| e.inroad.0);
        let taken: Vec<Vec2> = roads.filter(|r| !r.leaves).map(|r| r.to).collect();
        let held: Vec<Vec2> = inside()
            .filter(|e| !e.is_raider())
            .map(|e| self.stands_at(e))
            .collect();
        let gap = |p: Vec2| held.iter().map(|&at| (at - p).length()).min();
        let mut free = places_in(s.site, self.data.structure(s.kind));
        free.retain(|p| !taken.contains(p));
        let far = |&&p: &&Vec2| gap(p).is_none_or(|gap| gap >= Fx::from_cm(CLOSE_CM));
        let best = free.iter().find(far);
        let forced = || free.iter().rev().max_by_key(|&&p| gap(p));
        best.or_else(|| forced().filter(|_| taken.len() < ENOUGH))
            .copied()
    }

    /// Someone inside goes on to their place, or out again.
    fn walk_inside(&mut self, i: usize) {
        let me = &self.entities[i];
        let unit = usize::from(me.unit.0);
        let host = me.berth.map(|b| b.structure);
        let (Some(mut road), Some(id)) = (me.inroad.0, host) else {
            return;
        };
        let (Some(door), Some(s)) = (self.door_of(id), self.structure(id)) else {
            return;
        };
        let is_free = s.door_from <= self.tick;
        let stays = matches!(self.units[unit].orders.front(),
            Some(&Order::Enter { structure, .. }) if structure == id && self.can_enter(unit, id));
        road.leaves = !stays && self.units[unit].raid.0.is_none_or(|r| r.structure != id);
        let next = match (road.leaves, road.leg) {
            (false, Leg::Doorstep) | (true, Leg::Doorway) => door.sill,
            (false, Leg::Doorway) | (true, Leg::Room) => door.hall,
            (false, Leg::Room) => road.to,
            (true, Leg::Doorstep) => door.step,
        };
        let kind = self.data.unit(self.units[unit].kind);
        let (step, turn) = (kind.speed_per_tick, kind.turn_per_tick);
        let sets_off = road.leaves && road.leg == Leg::Room && self.entities[i].pos == road.to;
        if sets_off {
            // One after the other.
            if !is_free {
                self.entities[i].inroad = Added(Some(road));
                return;
            }
            let s = self.structures.iter_mut().find(|s| s.id == id);
            s.expect("it stands").door_from = self.tick + DOOR_TICKS;
        }
        let me = &mut self.entities[i];
        let gap = next - me.pos;
        if gap.length() <= step {
            me.pos = next;
            road.leg = match (road.leaves, road.leg) {
                (false, Leg::Doorstep) => Leg::Doorway,
                (false, _) => Leg::Room,
                (true, Leg::Room) => Leg::Doorway,
                (true, Leg::Doorway) => Leg::Doorstep,
                (true, Leg::Doorstep) => {
                    self.step_out(i, id, &door);
                    return;
                }
            };
        } else {
            let way = gap.with_length(Fx::from_int(1));
            me.pos += way * step;
            if me.target.is_none() {
                me.facing = turn.apply(me.facing, way);
            }
        }
        me.inroad = Added(Some(road));
    }

    fn step_out(&mut self, i: usize, id: StructureId, door: &Door) {
        let me = &mut self.entities[i];
        (me.berth, me.inroad) = (None, Added(None));
        (me.pos, me.facing, me.velocity) = (door.step, door.way, Vec2::ZERO);
        (me.target, me.burst) = (None, 0);
        if me.goal.is_none() {
            // Not in front of the door, where the next one comes out.
            let unit = usize::from(me.unit.0);
            let claims = self.claims(self.units[unit].owner, &[]);
            let mut posts = self.posts(unit, id, false).into_iter();
            let radius = self.data.unit(self.units[unit].kind).radius;
            let free = posts.find(|&p| claims.near(p, radius).next().is_none());
            self.entities[i].head_for(free);
        }
    }

    /// Places outside for those who clear a structure, the best ones first: beside
    /// its door, on both sides. With `fights` those from where one can shoot in
    /// come before them, at the door and then at the nearest other openings.
    fn posts(&self, unit: usize, id: StructureId, fights: bool) -> Vec<Vec2> {
        let (Some(s), Some(door)) = (self.structure(id), self.door_of(id)) else {
            return Vec::new();
        };
        let kind = self.data.structure(s.kind);
        let grid = self.grid(&self.units[unit]);
        let fits = |p: &Vec2| grid.fits(grid.cell_at(*p));
        let both = |aside: i32, before: i32| [aside, -aside].map(|aside| door.at(aside, before));
        let mut posts = Vec::new();
        if fights {
            posts.extend(both(95, 85));
            posts.extend(both(80, 175));
            let mut slits: Vec<Vec2> = (0..kind.room())
                .map(|port| s.site.port(kind, port))
                .map(|(at, way)| at + way.right() * Fx::from_cm(45))
                .filter(|&p| !door.is_near(p, DOORWAY_CM) && door.is_near(p, BESIDE_CM))
                .collect();
            slits.sort_by_key(|&p| (p - door.step).length());
            posts.extend(slits);
        }
        for row in 0..4 {
            for k in 0..7 {
                let aside = 95 + 75 * k;
                for (p, wall) in both(aside, 85 + 95 * row).into_iter().zip(both(aside, 0)) {
                    if s.site.distance(kind, wall) <= Fx::from_cm(5) {
                        posts.push(p);
                    }
                }
            }
        }
        posts.retain(fits);
        // Beside a mine that they know of only if there is no room anywhere else.
        posts.sort_by_key(|&p| grid.is_feared(grid.cell_at(p)));
        posts
    }

    /// Everybody of a unit who is not inside goes to one of the `posts`.
    pub(super) fn line_up(&mut self, unit: usize, id: StructureId, fights: bool) {
        let posts = self.posts(unit, id, fights);
        let radius = self.data.unit(self.units[unit].kind).radius;
        let mut claims = self.claims(self.units[unit].owner, &[unit]);
        let members = self.units[unit].members.iter().map(|&m| self.index_of(m));
        // Those too who come out of another one first.
        let is_in = |i: usize| self.entities[i].berth.is_some_and(|b| b.structure == id);
        let mut outside: Vec<usize> = members.filter(|&i| !is_in(i)).collect();
        for pos in posts {
            let away = |&k: &usize| ((self.entities[outside[k]].pos - pos).length(), k);
            let Some(k) = (0..outside.len()).min_by_key(away) else {
                break;
            };
            if claims.near(pos, radius).next().is_some() {
                continue;
            }
            let i = outside.remove(k);
            claims.add(Circle {
                tag: i,
                pos,
                radius,
            });
            let place = self.entities[i].place();
            if place.is_none_or(|at| (at - pos).length() > Fx::from_cm(20)) {
                self.entities[i].head_for(Some(pos));
            }
        }
    }

    /// Of those who wait beside the door, the nearest ones look at it, and the
    /// others keep them covered.
    fn keep_watch(&mut self, unit: usize, id: StructureId) {
        let Some(door) = self.door_of(id) else { return };
        let turn = self.data.unit(self.units[unit].kind).turn_per_tick;
        for m in 0..self.units[unit].members.len() {
            let i = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[i];
            if self.role_of(me) != Role::Beside || me.target.is_some() {
                continue;
            }
            let aside = (me.pos - door.sill).dot(door.way.right());
            let way = if aside.max(-aside) < Fx::from_cm(210) {
                door.sill + door.way - me.pos
            } else {
                let out = if aside > Fx::ZERO { 1 } else { -1 };
                door.way + door.way.right() * Fx::from_int(out)
            };
            let way = way.with_length(Fx::from_int(1));
            if way != Vec2::ZERO {
                self.entities[i].facing = turn.apply(me.facing, way);
            }
        }
    }

    /// Those inside notice when somebody comes in or shoots in through the door,
    /// each after a while.
    fn raise_alarms(&mut self) {
        let mut found: Vec<(StructureId, u32)> = Vec::new();
        for e in &self.entities {
            let raid = self.units[usize::from(e.unit.0)].raid.0;
            let Some(raid) = raid.filter(|_| e.is_raider() || self.role_of(e) == Role::Doorway)
            else {
                continue;
            };
            let surprise = self.clears_of(usize::from(e.unit.0));
            found.push((raid.structure, surprise.map_or(0, |rules| rules.surprise)));
        }
        let now = self.tick;
        for (id, surprise) in found {
            let Some(s) = self.structures.iter_mut().find(|s| s.id == id) else {
                continue;
            };
            let known = s.alarm.0.filter(|alarm| alarm.last + WARY_TICKS > now);
            let first = Alarm {
                since: now,
                last: now,
                surprise,
                dazed: false,
            };
            s.alarm = Added(Some(Alarm {
                last: now,
                ..known.unwrap_or(first)
            }));
        }
    }
}

impl Raid {
    /// Whether they are past waiting.
    fn is_fought(&self) -> bool {
        matches!(self.stage, Stage::GoesIn | Stage::FiresIn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::battle::{alive, enter, go, hut, run, spawn, until};
    use crate::testing::{DATA, SHIPPED};
    use crate::world::EntityId;

    /// Of the units in the test data nobody has it. The tests of other modules
    /// count those, so this one is only here.
    const WRECKERS: &str = r#""wreckers": {
        "members": 8, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
        "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
        "suppressible": true, "weapons": [["rifle", 8]], "can_garrison": true, "learns": true,
        "clears": {
            "least_inside": 4, "hit_percent": 60, "hit_back_percent": 30,
            "walls_percent": 50, "frame_percent": 75,
            "reload_percent": 40, "surprise_ms": 1000,
            "grenade": {
                "wait_s": 45, "fuse_ms": 2000, "damage": 70, "damage_spread": 40,
                "suppression": 250, "daze_ms": 2000
            }
        }
    }, "truck": {"#;

    /// A hut with some of player 0 inside, and wreckers of player 1 behind it.
    fn held(by: &str) -> (World, UnitId, UnitId, StructureId) {
        held_in(DATA, by)
    }

    fn held_in(data: &str, by: &str) -> (World, UnitId, UnitId, StructureId) {
        let data = GameData::from_json(&data.replace(r#""truck": {"#, WRECKERS)).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        let id = hut(&mut w, [6_000, 6_000]);
        let holders = spawn(&mut w, 0, by, [6_000, 6_600]);
        assert!(enter(&mut w, 0, holders, id));
        until(&mut w, 200, |w| w.unit_is_idle(holders));
        let wreckers = spawn(&mut w, 1, "wreckers", [6_000, 8_000]);
        (w, holders, wreckers, id)
    }

    /// Player 1 has the unit clear the hut that a unit of player 0 is in.
    fn storm(w: &mut World, unit: UnitId) {
        let action = Action::Attack {
            units: alloc::vec![unit],
            target: w.structures()[0].garrison.expect("somebody is inside"),
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &action));
    }

    fn members(w: &World, unit: UnitId) -> impl Iterator<Item = &Entity> {
        w.entities().iter().filter(move |e| e.unit == unit)
    }

    fn raiders(w: &World, unit: UnitId) -> usize {
        members(w, unit).filter(|e| e.is_raider()).count()
    }

    fn cut_down(w: &mut World, unit: UnitId, to: usize) {
        let ids = w.units()[usize::from(unit.0)].members[to..].to_vec();
        for id in ids {
            let i = w.index_of(id);
            w.entities[i].health = 0;
        }
        w.bury_the_dead();
        assert_eq!(alive(w, unit), to);
    }

    fn no_grenade(w: &mut World, unit: UnitId) {
        w.units[usize::from(unit.0)].grenade_from = Added(Some(u32::MAX));
    }

    #[test]
    fn a_grenade_goes_in_first_and_then_they_do() {
        let (mut w, holders, wreckers, id) = held("squad");
        storm(&mut w, wreckers);
        let toss = |w: &World| {
            let mut all = w.events().iter();
            all.find_map(|e| match *e {
                Event::Toss { by, ticks, to, .. } => Some((by, ticks, to)),
                _ => None,
            })
        };
        until(&mut w, 400, |w| toss(w).is_some());
        let (by, ticks, to) = toss(&w).unwrap();
        assert_eq!(ticks, 40);
        assert!((to - Vec2::from_cm([6_000, 6_000])).length() < Fx::from_int(2));
        let thrower = &w.entities[w.index_of(by)];
        assert_eq!(thrower.unit, wreckers);
        assert!((thrower.pos - Vec2::from_cm([6_000, 6_200])).length() < Fx::from_int(3));
        // They come out to the south, so the right side is the west.
        assert!(
            thrower.pos.x < Fx::from_int(60),
            "it is thrown with the right hand"
        );
        let burst = |w: &World| {
            let mut all = w.events().iter();
            all.any(|e| matches!(*e, Event::Burst { structure, .. } if structure == id))
        };
        let waited = until(&mut w, 100, |w| burst(w) || raiders(w, wreckers) > 0);
        assert!(burst(&w), "nobody goes in before that");
        assert_eq!(waited, ticks);
        until(&mut w, 10, |w| raiders(w, wreckers) > 0);
        until(&mut w, 400, |w| alive(w, holders) == 0);
        until(&mut w, 200, |w| {
            members(w, wreckers).all(|e| e.berth.is_none())
        });
        assert!(!w.is_clearing(usize::from(wreckers.0)));
        assert_eq!(alive(&w, wreckers), 8);
    }

    #[test]
    fn without_a_grenade_they_go_in_at_once() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        storm(&mut w, wreckers);
        let door = Vec2::from_cm([6_000, 6_200]);
        let near = |e: &Entity| (e.pos - door).length() < Fx::from_int(5);
        until(&mut w, 400, |w| {
            members(w, wreckers).filter(|e| near(e)).count() >= 4
        });
        let waited = until(&mut w, 100, |w| raiders(w, wreckers) > 0);
        assert!(waited < 40, "{waited}");
        until(&mut w, 400, |w| {
            assert!(!w.events().iter().any(|e| matches!(e, Event::Toss { .. })));
            alive(w, holders) == 0
        });
    }

    #[test]
    fn a_grenade_hurts_nobody_of_the_side_that_threw_it() {
        let (mut w, holders, wreckers, id) = held("squad");
        storm(&mut w, wreckers);
        until(&mut w, 400, |w| w.tossed.0.is_some());
        // Friends of whoever threw it are in there already.
        let friends = spawn(&mut w, 1, "squad", [9_000, 9_000]);
        for m in w.units[usize::from(friends.0)].members.clone() {
            let i = w.index_of(m);
            w.entities[i].berth = Some(Berth {
                structure: id,
                port: Added(None),
            });
        }
        let mut harm = Harm::default();
        w.tick += 100;
        w.burst_inside(&mut harm);
        let hurt: Vec<UnitId> = harm
            .wounds
            .iter()
            .map(|&(i, _)| w.entities[i].unit)
            .collect();
        assert_eq!(hurt, alloc::vec![holders; 4]);
        assert!(w.tossed.0.is_none());
    }

    #[test]
    fn too_few_shoot_in_from_the_door() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        cut_down(&mut w, wreckers, 3);
        storm(&mut w, wreckers);
        let at_door = |w: &World| {
            let there = |e: &&Entity| w.role_of(e) == Role::Doorway;
            members(w, wreckers).filter(there).count()
        };
        until(&mut w, 600, |w| at_door(w) >= 2);
        let before: i32 = members(&w, holders).map(|e| e.health).sum();
        for _ in 0..600 {
            w.step();
            assert_eq!(raiders(&w, wreckers), 0);
        }
        let after: i32 = members(&w, holders).map(|e| e.health).sum();
        assert!(after < before || alive(&w, wreckers) == 0);
    }

    /// The holders stand for as long as the test needs them.
    fn toughen(w: &mut World, unit: UnitId) {
        for m in w.units[usize::from(unit.0)].members.clone() {
            let i = w.index_of(m);
            w.entities[i].health = 1_000_000;
        }
    }

    #[test]
    fn they_go_further_in_once_nobody_is_there_any_more() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        for unit in [holders, wreckers] {
            toughen(&mut w, unit);
        }
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) >= ENOUGH);
        run(&mut w, 100);
        let near = |w: &World| {
            let gap = |e: &Entity, by: &Entity| (e.pos - w.stands_at(by)).length();
            let close =
                |e: &&Entity| members(w, holders).any(|by| gap(e, by) < Fx::from_cm(CLOSE_CM - 5));
            let inside = members(w, wreckers).filter(|e| e.is_raider());
            inside.filter(close).count()
        };
        let before = raiders(&w, wreckers);
        assert!(
            (ENOUGH..8).contains(&before) && near(&w) < 3,
            "nose to nose"
        );
        // Those at the sides fall.
        cut_down(&mut w, holders, 1);
        run(&mut w, 60);
        assert_eq!(raiders(&w, wreckers), 8);
        assert!(near(&w) < 3);
    }

    #[test]
    fn whoever_is_inside_fires_again_and_again() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        toughen(&mut w, holders);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) > 0);
        let me = members(&w, wreckers).find(|e| e.is_raider()).unwrap().id;
        let mut shots = Vec::new();
        for tick in 0..200 {
            w.step();
            let mine = |e: &Event| matches!(*e, Event::Shot { by, .. } if by == me);
            if w.events().iter().any(mine) {
                shots.push(tick);
            }
            if !w.entities.iter().any(|e| e.id == me) {
                break;
            }
        }
        let usual = w
            .weapon_of(members(&w, wreckers).next().unwrap())
            .unwrap()
            .reload;
        assert!(shots[0] <= 10, "at once: {shots:?}");
        let gaps: Vec<i32> = shots.windows(2).map(|pair| pair[1] - pair[0]).collect();
        assert!(gaps.len() > 3);
        assert!(
            gaps.iter().all(|&gap| gap <= i32::from(usual) * 3 / 5),
            "{gaps:?}"
        );
    }

    #[test]
    fn nobody_fires_through_the_back_of_a_friend() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        toughen(&mut w, holders);
        toughen(&mut w, wreckers);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) >= 4);
        run(&mut w, 60);
        let inside: Vec<&Entity> = members(&w, wreckers).filter(|e| e.is_raider()).collect();
        let blocked = |me: &Entity, them: &Entity| {
            let way = w.stands_at(them) - me.pos;
            let ahead = way.with_length(Fx::from_int(1));
            inside.iter().filter(|e| e.id != me.id).any(|friend| {
                let to = friend.pos - me.pos;
                let (along, aside) = (to.dot(ahead), to.dot(ahead.right()));
                let between = along > Fx::ZERO && along < way.length();
                between && aside.max(-aside) < Fx::from_cm(30)
            })
        };
        let mut clear = 0;
        for me in &inside {
            let them = &w.entities[w.index_of(me.target.expect("somebody to shoot at"))];
            clear += usize::from(!blocked(me, them));
            let better = members(&w, holders).any(|e| !blocked(me, e));
            assert!(!blocked(me, them) || !better, "there is somebody else");
        }
        assert!(clear + 1 >= inside.len(), "{clear}");
    }

    #[test]
    fn a_grenade_kills_some_and_dazes_the_others() {
        let (mut w, holders, wreckers, _) = held("squad");
        storm(&mut w, wreckers);
        let bursts = |w: &World| w.events().iter().any(|e| matches!(e, Event::Burst { .. }));
        until(&mut w, 600, bursts);
        // Whoever it killed is gone with the flash. The others are hurt unequally.
        let left: Vec<i32> = members(&w, holders).map(|e| e.health).collect();
        assert!(
            left.iter().all(|&health| (0..=70).contains(&health)),
            "{left:?}"
        );
        assert!(left.len() < 4 || left.iter().any(|&health| health != left[0]));
        // Nobody holds it any more who could shoot, or turn round.
        toughen(&mut w, holders);
        let ways: Vec<Vec2> = members(&w, holders).map(|e| e.facing).collect();
        // The first ones come to after 60 percent of two seconds.
        for _ in 0..22 {
            assert!(members(&w, holders).all(|e| w.is_dazed(e)));
            assert!(members(&w, wreckers).all(|e| !w.is_dazed(e)));
            w.step();
            let theirs = |by: EntityId| members(&w, holders).any(|e| e.id == by);
            let mut shots = w.events().iter();
            assert!(!shots.any(|e| matches!(*e, Event::Shot { by, .. } if theirs(by))));
        }
        assert_eq!(
            ways,
            members(&w, holders).map(|e| e.facing).collect::<Vec<_>>()
        );
        run(&mut w, 40);
        assert!(members(&w, holders).all(|e| !w.is_dazed(e)), "it wears off");
    }

    #[test]
    fn those_inside_need_a_moment_to_turn_round() {
        let (mut w, holders, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) > 0);
        let since = w.tick;
        let mut first = None;
        for _ in 0..200 {
            w.step();
            let theirs = |by: EntityId| members(&w, holders).any(|e| e.id == by);
            let mut shots = w.events().iter();
            let fired = shots.any(|e| matches!(*e, Event::Shot { by, .. } if theirs(by)));
            if fired {
                first = first.or(Some(w.tick - since));
            }
            for e in members(&w, holders) {
                let inside = |t: EntityId| w.entities[w.index_of(t)].is_raider();
                assert!(!e.target.is_some_and(inside) || w.has_noticed(e));
            }
        }
        // They take 60 to 140 percent of a second.
        assert!(first.is_none_or(|ticks| ticks >= 12), "{first:?}");
    }

    #[test]
    fn whoever_has_fought_before_hits_more_often_inside_too() {
        let lessons = r#"{"experience": {
            "lull_s": 5, "levels": [{ "name": "Trained", "after_s": 60, "hit_percent": 150 }]
        },"#;
        let (mut w, holders, wreckers, _) = held_in(&DATA.replacen('{', lessons, 1), "squad");
        no_grenade(&mut w, wreckers);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) > 0);
        let chance = |w: &World| {
            let me = members(w, wreckers).find(|e| e.is_raider()).unwrap();
            w.odds_inside(me, members(w, holders).next().unwrap())
        };
        let before = chance(&w);
        assert_eq!(before, 6_000);
        w.season(wreckers, 1_000_000);
        assert_eq!(chance(&w), before * 3 / 2);
    }

    #[test]
    fn nobody_just_stands_there() {
        let (mut w, holders, wreckers, _) = held("squad");
        let more = spawn(&mut w, 1, "wreckers", [6_600, 8_000]);
        // They hold out, so that there is something to see.
        toughen(&mut w, holders);
        for unit in [wreckers, more] {
            toughen(&mut w, unit);
            no_grenade(&mut w, unit);
            storm(&mut w, unit);
        }
        until(&mut w, 600, |w| {
            raiders(w, wreckers) + raiders(w, more) >= ENOUGH
        });
        run(&mut w, 120);
        let theirs = |e: &&Entity| e.unit == wreckers || e.unit == more;
        let role = |w: &World, role: Role| {
            let there = |e: &&Entity| w.role_of(e) == role;
            w.entities().iter().filter(theirs).filter(there).count()
        };
        assert!(role(&w, Role::Inside) >= ENOUGH);
        // The others are at the door, or shoot in through an opening further on, or
        // are on their way there.
        let busy =
            |e: &&Entity| w.role_of(e) == Role::Beside || e.target.is_some() || e.goal.is_some();
        assert_eq!(w.entities().iter().filter(theirs).filter(busy).count(), 16);
        assert!(role(&w, Role::Doorway) >= 2);
    }

    #[test]
    fn called_away_they_all_come_out() {
        let (mut w, holders, wreckers, _) = held("squad");
        toughen(&mut w, holders);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) == 4);
        go(&mut w, 1, wreckers, [9_000, 9_000], false);
        until(&mut w, 60, |w| {
            members(w, wreckers).all(|e| e.berth.is_none())
        });
        until(&mut w, 400, |w| w.unit_is_idle(wreckers));
        let place = Vec2::from_cm([9_000, 9_000]);
        for e in members(&w, wreckers) {
            assert!((e.pos - place).length() < Fx::from_int(10));
            assert_eq!(w.role_of(e), Role::Nothing);
        }
    }

    #[test]
    fn whoever_has_cleared_it_can_stay() {
        let (mut w, holders, wreckers, id) = held("squad");
        // There is a port for each of five.
        cut_down(&mut w, wreckers, 5);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) > 0);
        until(&mut w, 400, |w| alive(w, holders) == 0);
        until(&mut w, 3, |w| w.structures()[0].garrison.is_none());
        assert!(raiders(&w, wreckers) > 0);
        assert!(enter(&mut w, 1, wreckers, id));
        until(&mut w, 200, |w| {
            w.is_all_inside(usize::from(wreckers.0), id)
        });
        assert_eq!(raiders(&w, wreckers), 0);
        assert_eq!(w.structures()[0].garrison, Some(wreckers));
        assert!(members(&w, wreckers).all(|e| e.berth.is_some_and(|b| b.port.0.is_some())));
    }

    #[test]
    fn from_one_they_go_on_to_the_next() {
        for queued in [true, false] {
            let (mut w, _, wreckers, _) = held("squad");
            let next = hut(&mut w, [8_500, 6_000]);
            let others = spawn(&mut w, 0, "squad", [8_500, 6_600]);
            assert!(enter(&mut w, 0, others, next));
            until(&mut w, 200, |w| w.unit_is_idle(others));
            storm(&mut w, wreckers);
            if !queued {
                until(&mut w, 600, |w| raiders(w, wreckers) > 2);
            }
            let action = Action::Attack {
                units: alloc::vec![wreckers],
                target: others,
                queue: queued,
            };
            assert!(w.apply(PlayerId(1), &action));
            until(&mut w, 1_600, |w| alive(w, others) == 0);
            // Those too who were inside the first one when the second one's turn came.
            let far = |e: &Entity| (e.pos - Vec2::from_cm([8_500, 6_000])).length();
            assert!(members(&w, wreckers).all(|e| far(e) < Fx::from_int(12)));
        }
    }

    #[test]
    fn a_structure_that_falls_lets_them_out() {
        let (mut w, _, wreckers, _) = held("squad");
        no_grenade(&mut w, wreckers);
        storm(&mut w, wreckers);
        until(&mut w, 600, |w| raiders(w, wreckers) > 1);
        w.collapse(0);
        assert_eq!(raiders(&w, wreckers), 0);
        run(&mut w, 200);
        assert!(!w.is_clearing(usize::from(wreckers.0)));
    }

    /// Those who hold the hut have mines at these places. The door is at the
    /// south, and its doorstep at [6000, 6300].
    fn mined(at_cm: &[[i32; 2]], known: bool) -> (World, UnitId, UnitId) {
        mined_in(DATA, at_cm, known)
    }

    fn mined_in(data: &str, at_cm: &[[i32; 2]], known: bool) -> (World, UnitId, UnitId) {
        let (mut w, holders, wreckers, _) = held_in(data, "squad");
        for &at in at_cm {
            w.lay_mine(PlayerId(0), Vec2::from_cm(at));
        }
        if known {
            w.find_all_mines(PlayerId(1));
            run(&mut w, 1);
        }
        storm(&mut w, wreckers);
        (w, holders, wreckers)
    }

    fn mines(w: &World) -> usize {
        w.mines(None).count()
    }

    #[test]
    fn nobody_waits_on_a_mine_beside_the_door_that_they_know_of() {
        let beside = [[6_290, 6_330], [5_710, 6_330], [6_290, 6_600]];
        let (mut w, holders, wreckers) = mined(&beside, true);
        let step = Vec2::from_cm([6_000, 6_300]);
        until(&mut w, 900, |w| {
            for goal in members(w, wreckers).filter_map(|e| e.goal) {
                let near = |at: [i32; 2]| (goal - Vec2::from_cm(at)).length() < Fx::from_cm(150);
                assert!(goal == step || !beside.into_iter().any(near), "{goal:?}");
            }
            alive(w, holders) == 0
        });
        until(&mut w, 200, |w| w.unit_is_idle(wreckers));
        assert_eq!((mines(&w), alive(&w, wreckers)), (3, 8));
    }

    #[test]
    fn a_mine_on_the_doorstep_goes_off_and_the_others_go_in() {
        // Those who wait beside the door do not touch the second one.
        let small = DATA.replace(
            r#""pit": {
            "range_cm": 80"#,
            r#""pit": {
            "range_cm": 50"#,
        );
        assert_ne!(small, DATA);
        for (data, known) in [(DATA, true), (DATA, false), (&small, true), (&small, false)] {
            let (mut w, holders, wreckers) = mined_in(data, &[[6_000, 6_300]], known);
            until(&mut w, 900, |w| mines(w) == 0);
            assert!(alive(&w, holders) > 0, "before anybody was in");
            run(&mut w, 1);
            assert!(alive(&w, wreckers) < 8, "whoever stepped on it");
            assert!(alive(&w, wreckers) > 0);
            until(&mut w, 1_500, |w| {
                alive(w, holders) == 0 || alive(w, wreckers) == 0
            });
        }
    }

    #[test]
    fn a_whole_field_before_the_door_locks_nobody_out() {
        let field: Vec<[i32; 2]> = (0..12)
            .map(|k| [5_000 + 180 * k, 6_330 + 200 * (k % 2)])
            .collect();
        let (mut w, holders, wreckers) = mined(&field, true);
        until(&mut w, 2_500, |w| {
            alive(w, holders) == 0 || alive(w, wreckers) == 0
        });
        assert!(mines(&w) < 12);
    }

    #[test]
    fn places_inside_are_free_of_everybody_elses() {
        for data in [DATA, SHIPPED] {
            let data = GameData::from_json(data).unwrap();
            let site = Site::new(Vec2::from_cm([6_000, 6_000]), Vec2::from_cm([7_000, 5_000]));
            for kind in data.structures().iter().filter(|kind| kind.room() > 0) {
                let places = places_in(site, kind);
                assert!(places.len() >= 4, "{}: {}", kind.name, places.len());
                let held: Vec<Vec2> = (0..kind.room())
                    .map(|port| site.port(kind, port))
                    .map(|(at, way)| at - way * Fx::from_cm(145))
                    .collect();
                for (k, &p) in places.iter().enumerate() {
                    let near = held.iter().map(|&at| (at - p).length()).min().unwrap();
                    assert!(near >= Fx::from_cm(CLEAR_CM[1].0), "nose to nose");
                    let gaps = places[..k].iter().map(|&q| (p - q).length());
                    assert!(gaps.min().is_none_or(|gap| gap >= Fx::from_cm(80)));
                    assert!(site.distance(kind, p) == Fx::ZERO);
                }
            }
        }
    }
}
