//! Everything that is thrown by hand, and smoke that a gun fires: who does it,
//! when they can do it again, and what has not come down yet. What becomes of it
//! is in `smoke` and in `grenades`.

use super::fire_at::{SEEKS_CM, STOPS_CM};
use super::grenades::Grenade;
use super::orders::heading;
use super::{Entity, EntityId, Event, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::smoke::{Cloud, SmokeKind};
use crate::structure::Structure;
use crate::weapon::WeaponId;
use alloc::vec::Vec;
use serde::Deserialize;

/// Units with something else to do after it do not wait any longer than this
/// until they can throw.
const PATIENCE_TICKS: u32 = 100;
/// Nobody throws two things one right after the other.
pub(super) const BUSY_TICKS: u32 = 25;

/// What a unit can be told to throw.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Load {
    Smoke,
    Grenade,
}

/// What of it somebody throws, for the page to show.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Thrown {
    Smoke,
    Grenade,
    /// A grenade that goes into a structure.
    Inside,
}

/// All that is not over yet about what was thrown in a battle.
#[derive(Clone, Default, Hash, Debug)]
pub(super) struct Throws {
    /// What has not left the hands of its unit yet.
    due: Vec<Due>,
    /// Who can throw what again, and from which tick on.
    waits: Vec<(UnitId, Load, u32)>,
    /// Who has just thrown something, and until when they have no hand free.
    hands: Vec<(EntityId, u32)>,
    /// From the beginning of the throw until they go off.
    pub(super) grenades: Vec<Grenade>,
}

#[derive(Clone, Copy, Hash, Debug)]
struct Due {
    by: UnitId,
    tick: u32,
    what: Cargo,
}

#[derive(Clone, Copy, Hash, Debug)]
enum Cargo {
    Smoke(Cloud),
    Grenade(Vec2),
}

impl Throws {
    fn is_over(&self) -> bool {
        self.due.is_empty()
            && self.waits.is_empty()
            && self.hands.is_empty()
            && self.grenades.is_empty()
    }
}

/// Whether a unit can throw something at a place. What is over soonest comes
/// first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Readiness {
    Ready,
    /// For so many ticks. That is 0 if it is going to throw some elsewhere first.
    Waits(u32),
    /// It has to stand still for it.
    Moves,
    /// Nobody of it can throw anything now, like those inside a structure.
    Busy,
    /// It would hurt somebody of their own side.
    OwnSide,
    /// The place is inside a structure, and nobody is right beside an opening.
    Walls,
    TooFar,
}

/// A unit that has been asked to throw something at a place.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Asked {
    readiness: Readiness,
    distance: Fx,
    /// Where it would throw it from, and how far away from there it can.
    from: Vec2,
    reach: Fx,
}

/// What an order to throw something would come to.
#[derive(Clone, PartialEq, Debug)]
pub struct ThrowPlan {
    /// Who would do it. If nobody can, whoever could soonest.
    pub unit: UnitId,
    pub readiness: Readiness,
    pub from: Vec2,
    pub reach: Fx,
    /// Middle and radius of what comes of it, in centimetres.
    pub places: Vec<[i32; 3]>,
}

impl World {
    /// The nearest of these units that can throws something at a place, now or
    /// after its other orders. Returns whether any can.
    pub(super) fn order_throw(
        &mut self,
        what: Load,
        units: &[usize],
        at: Vec2,
        way: Option<Vec2>,
        queue: bool,
    ) -> bool {
        let Some((unit, asked)) = self.who_throws(what, units, at, queue, &self.structures) else {
            return false;
        };
        if asked.readiness != Readiness::Ready {
            return false;
        }
        if self.is_later(unit, queue) {
            let order = Order::Throw {
                what,
                at,
                way,
                held: 0,
                over: false,
            };
            self.give(&[unit], true, |_| order.clone());
        } else {
            self.set_about_it(what, unit, at, way);
        }
        true
    }

    /// Who of a player's units would throw it, and where, as far as the player
    /// knows of the structures there. Nothing if none of them has any.
    #[allow(clippy::too_many_arguments)]
    pub fn preview_throw(
        &self,
        what: Load,
        player: PlayerId,
        ids: &[UnitId],
        at: Vec2,
        way: Option<Vec2>,
        queue: bool,
        walls: &[Structure],
    ) -> Option<ThrowPlan> {
        let at = self.clamp_to_map(at);
        let (unit, asked) = self.who_throws(what, &self.obeying(player, ids), at, queue, walls)?;
        let (unit, from) = (&self.units[unit], asked.from);
        let places = match what {
            Load::Smoke => {
                let kind = self.data.unit(unit.kind).smoke.0?;
                let row = kind.row(at, across(at, way, from), self.tick, player, unit.id);
                let places = row.map(|(_, cloud)| [cloud.at_cm[0], cloud.at_cm[1], cloud.wide_cm]);
                places.collect()
            }
            Load::Grenade => {
                let kind = self.data.unit(unit.kind).grenades.0?;
                let radius = self.data.weapon(kind.weapon).blast?.radius;
                let [x, z] = at.to_cm();
                Vec::from([[x, z, radius.to_cm()]])
            }
        };
        Some(ThrowPlan {
            unit: unit.id,
            readiness: asked.readiness,
            from,
            reach: asked.reach,
            places,
        })
    }

    /// For each of these units that has any of it, the ticks until it can throw it
    /// again and how many it waits in all.
    pub fn throw_waits(
        &self,
        what: Load,
        units: impl Iterator<Item = UnitId>,
    ) -> impl Iterator<Item = (UnitId, u32, u32)> {
        let units = units.filter_map(|id| self.units.get(usize::from(id.0)));
        units.filter_map(move |unit| {
            let all = self.wait_of(what, usize::from(unit.id.0))?;
            Some((unit.id, self.waits_with(what, unit.id), all))
        })
    }

    /// How long a unit has to wait after one throw until the next. Nothing if its
    /// kind has none of it.
    fn wait_of(&self, what: Load, unit: usize) -> Option<u32> {
        let kind = self.data.unit(self.units[unit].kind);
        match what {
            Load::Smoke => kind.smoke.0.map(|smoke| smoke.wait),
            Load::Grenade => kind.grenades.0.map(|grenades| grenades.wait),
        }
    }

    /// The nearest unit that can throw it at a place, or else the one that could
    /// soonest.
    fn who_throws(
        &self,
        what: Load,
        units: &[usize],
        at: Vec2,
        queue: bool,
        walls: &[Structure],
    ) -> Option<(usize, Asked)> {
        let all = units.iter().filter_map(|&i| {
            let asked = self.throw_ahead(what, i, at, self.is_later(i, queue), walls)?;
            Some((i, asked))
        });
        all.min_by_key(|(i, asked)| (asked.readiness, asked.distance, *i))
    }

    /// Whether a unit comes to an order only after others.
    fn is_later(&self, unit: usize, queue: bool) -> bool {
        queue && !self.units[unit].orders.is_empty()
    }

    /// Whether a unit can throw something at a place from where it is, or else
    /// from where its orders take it. Nothing if its kind has none of it.
    fn throw_ahead(
        &self,
        what: Load,
        index: usize,
        at: Vec2,
        later: bool,
        walls: &[Structure],
    ) -> Option<Asked> {
        let unit = &self.units[index];
        let kind = self.data.unit(unit.kind);
        let mut reach = match what {
            Load::Smoke => kind.smoke.0?.reach,
            Load::Grenade => self.data.weapon(kind.grenades.0?.weapon).range,
        };
        let mut from = self.place_of(unit.id)?;
        let mut hindrance = Readiness::Ready;
        if !later {
            hindrance = match what {
                Load::Smoke if self.is_steady(unit.id, &kind.smoke.0?) => Readiness::Ready,
                Load::Smoke => Readiness::Moves,
                Load::Grenade => match self.aim_grenade(index, at, walls) {
                    Ok(aim) => {
                        from = self.entities[aim.by].pos;
                        Readiness::Ready
                    }
                    Err(hindrance) => hindrance,
                },
            };
        } else if let Some(&end) = self.route_ahead(unit.id).way.last() {
            // Nobody knows yet where exactly they are going to stand.
            from = end;
            reach -= Fx::from_cm(if kind.uses_cover { SEEKS_CM } else { STOPS_CM });
        }
        let distance = (at - from).length();
        let ordered = later && self.is_to_throw(what, index);
        let readiness = match self.waits_with(what, unit.id) {
            _ if distance > reach => Readiness::TooFar,
            // That goes for everybody else as well.
            _ if hindrance == Readiness::OwnSide => hindrance,
            0 if ordered => Readiness::Waits(0),
            0 => hindrance,
            ticks => Readiness::Waits(ticks),
        };
        Some(Asked {
            readiness,
            distance,
            from,
            reach,
        })
    }

    /// Ticks until a unit can throw something again.
    pub(super) fn waits_with(&self, what: Load, unit: UnitId) -> u32 {
        let waits = self.throws.0.iter().flat_map(|t| &t.waits);
        let mut waits = waits.filter(|w| (w.0, w.1) == (unit, what));
        waits.next().map_or(0, |w| w.2.saturating_sub(self.tick))
    }

    /// Whether whoever has the most important weapon of a unit stands still, if
    /// it takes that for smoke.
    fn is_steady(&self, unit: UnitId, smoke: &SmokeKind) -> bool {
        let unit = &self.units[usize::from(unit.0)];
        let gun = self.data.unit(unit.kind).weapons.first();
        let people = self.people(unit).iter();
        let mut people = people.map(|&m| &self.entities[self.index_of(m)]);
        let moves = |e: &Entity| e.weapon.as_ref() == gun && self.on_the_move(e);
        !(smoke.stands && people.any(moves))
    }

    /// A unit begins with it in the next step, as nobody is told of anything that
    /// happens between two of them.
    fn set_about_it(&mut self, what: Load, unit: usize, at: Vec2, way: Option<Vec2>) {
        let (by, owner) = (self.units[unit].id, self.units[unit].owner);
        let (smoke, now) = (self.data.unit(self.units[unit].kind).smoke.0, self.tick);
        let mut due = Vec::new();
        match (what, smoke, self.place_of(by)) {
            (Load::Smoke, Some(smoke), Some(from)) => {
                let row = smoke.row(at, across(at, way, from), now, owner, by);
                due.extend(row.map(|(tick, cloud)| (tick, Cargo::Smoke(cloud))));
            }
            (Load::Grenade, ..) => due.push((now, Cargo::Grenade(at))),
            _ => return,
        }
        let throws = self.throws.0.get_or_insert_default();
        let due = due.into_iter().map(|(tick, what)| Due { by, tick, what });
        throws.due.extend(due);
        self.count_out(what, unit);
    }

    /// From now on a unit has to wait until it can throw another one.
    pub(super) fn count_out(&mut self, what: Load, unit: usize) {
        let wait = self.wait_of(what, unit).unwrap_or(0);
        let (id, until) = (self.units[unit].id, self.tick + wait);
        let throws = self.throws.0.get_or_insert_default();
        throws.waits.push((id, what, until));
    }

    fn count_in(&mut self, what: Load, unit: UnitId) {
        if let Some(throws) = &mut self.throws.0 {
            throws.waits.retain(|w| (w.0, w.1) != (unit, what));
        }
    }

    /// Whether a unit has been told to throw something that it still has.
    pub(super) fn is_to_throw(&self, what: Load, unit: usize) -> bool {
        let mut orders = self.units[unit].orders.iter();
        orders.any(|o| matches!(o, Order::Throw { what: w, .. } if *w == what))
    }

    /// Lets units begin with a throw after their other orders.
    pub(super) fn stop_to_throw(&mut self, unit: usize) {
        if self.garrisoned(unit).is_none() {
            self.halt(unit);
        }
    }

    /// Units come to an order to throw something, and to what they still have to
    /// throw.
    pub(super) fn handle_throws(&mut self) {
        for i in 0..self.units.len() {
            if let Some(&Order::Throw {
                what,
                at,
                way,
                held,
                ..
            }) = self.units[i].orders.front()
            {
                let done = self.try_throw(what, i, at, way, held);
                if let Some(Order::Throw { held, over, .. }) = self.units[i].orders.front_mut() {
                    (*held, *over) = (*held + 1, done);
                }
            }
        }
        let Some(throws) = &mut self.throws.0 else {
            return;
        };
        let now = self.tick;
        let (due, rest) = throws.due.iter().partition(|t| t.tick <= now);
        throws.due = rest;
        let due: Vec<Due> = due;
        for Due { by, what, .. } in due {
            match what {
                Cargo::Smoke(cloud) => self.throw_smoke(by, cloud),
                Cargo::Grenade(at) => {
                    match self.aim_grenade(usize::from(by.0), at, &self.structures) {
                        Ok(aim) => self.throw_grenade(&aim),
                        // Somebody has got in the way in the meantime, so they keep it.
                        Err(_) => self.count_in(Load::Grenade, by),
                    }
                }
            }
        }
        // As it is once the tick is over. That is when the page looks at it.
        let now = self.tick + 1;
        if let Some(throws) = &mut self.throws.0 {
            throws.waits.retain(|w| w.2 > now);
            throws.hands.retain(|h| h.1 > now);
        }
        self.throws = Added(self.throws.0.take().filter(|t| !t.is_over()));
    }

    /// Returns whether a unit is done with an order to throw something, one way
    /// or the other.
    fn try_throw(
        &mut self,
        what: Load,
        unit: usize,
        at: Vec2,
        way: Option<Vec2>,
        held: u32,
    ) -> bool {
        let asked = self.throw_ahead(what, unit, at, false, &self.structures);
        match asked.map(|asked| asked.readiness) {
            Some(Readiness::Ready) => {
                self.set_about_it(what, unit, at, way);
                true
            }
            // All of that may be over soon.
            Some(Readiness::Moves | Readiness::Busy | Readiness::OwnSide | Readiness::Walls) => {
                held >= PATIENCE_TICKS
            }
            Some(Readiness::Waits(ticks)) => held + ticks > PATIENCE_TICKS,
            Some(Readiness::TooFar) | None => true,
        }
    }

    /// Somebody of a unit throws smoke or fires it, if they still can.
    fn throw_smoke(&mut self, unit: UnitId, cloud: Cloud) {
        let of = &self.units[usize::from(unit.0)];
        let kind = self.data.unit(of.kind);
        let Some(smoke) = kind.smoke.0.filter(|s| self.is_steady(unit, s)) else {
            return;
        };
        let (at, gun) = (Vec2::from_cm(cloud.at_cm), kind.weapons.first().copied());
        let by = if smoke.stands {
            let people = self.people(of).iter().map(|&m| self.index_of(m));
            let mut people = people.filter(|&i| self.entities[i].weapon == gun);
            people.next()
        } else {
            self.nearest_hand(usize::from(unit.0), at)
        };
        let Some(by) = by.or_else(|| Some(self.index_of(*self.people(of).first()?))) else {
            return;
        };
        self.add_cloud(cloud);
        let lands = cloud.from.saturating_sub(self.tick);
        let weapon = gun.filter(|_| smoke.stands);
        self.push_throw(by, Thrown::Smoke, weapon, at, (lands, lands));
    }

    /// The one of a unit nearest to a place who has a hand free.
    fn nearest_hand(&self, unit: usize, at: Vec2) -> Option<usize> {
        let people = self.people(&self.units[unit]).iter();
        let free = people.filter(|&&m| !self.is_throwing(m));
        let all = free.map(|&m| self.index_of(m));
        all.min_by_key(|&i| ((self.entities[i].pos - at).length(), i))
    }

    pub(super) fn is_throwing(&self, id: EntityId) -> bool {
        let mut hands = self.throws.0.iter().flat_map(|t| &t.hands);
        hands.any(|&(who, until)| who == id && until > self.tick)
    }

    /// Somebody begins to throw something, or fires it. It comes down and goes off
    /// after so many ticks.
    pub(super) fn push_throw(
        &mut self,
        by: usize,
        what: Thrown,
        weapon: Option<WeaponId>,
        to: Vec2,
        (lands, bursts): (u32, u32),
    ) {
        let Entity {
            id,
            unit,
            pos: from,
            ..
        } = self.entities[by];
        let until = self.tick + BUSY_TICKS;
        let throws = self.throws.0.get_or_insert_default();
        throws.hands.push((id, until));
        self.events.push(Event::Throw {
            by: id,
            unit,
            what,
            weapon,
            from,
            to,
            lands,
            bursts,
        });
    }

    /// Clouds that are still to be thrown.
    pub(super) fn clouds_to_come(&self) -> impl Iterator<Item = &Cloud> {
        let due = self.throws.0.iter().flat_map(|throws| &throws.due);
        due.filter_map(|due| match &due.what {
            Cargo::Smoke(cloud) => Some(cloud),
            Cargo::Grenade(_) => None,
        })
    }
}

/// The direction that the clouds stand along: across the way there from whoever
/// lays them, or across another one.
fn across(at: Vec2, way: Option<Vec2>, from: Vec2) -> Vec2 {
    way.unwrap_or_else(|| heading(at, from)).right()
}
