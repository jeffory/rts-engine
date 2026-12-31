//! Grenades: who a squad throws one at without being told, who runs from it, and
//! what becomes of it. How they are thrown is in `throws`.

use super::combat::{Burst, Harm};
use super::digging::cell_at;
use super::throws::{BUSY_TICKS, Load, Readiness, Thrown};
use super::{Entity, Event, World};
use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::grenades::GrenadesKind;
use crate::hash::Added;
use crate::structure::{Alarm, PORT_CM, Structure, StructureId};
use crate::weapon::{Weapon, left_of_blast};
use alloc::vec::Vec;

/// From the start of the movement until it leaves the hand. The page shows it so.
const RELEASE_TICKS: u32 = 12;
/// The same until one lies on the floor that is thrown in from right outside.
const TOSS_TICKS: u32 = 18;
/// How often a squad thinks about whom to throw one at.
const LOOK_TICKS: u32 = 8;
/// Their own side has to be this far outside of the blast.
const MARGIN_CM: i32 = 100;
/// So close to an opening somebody can put one through it, and it comes down so
/// far behind that.
const BESIDE_CM: i32 = 300;
const BEHIND_CM: i32 = 170;
/// Walls this close to a point are what somebody means who throws one there.
const MEANT_CM: i32 = 50;
/// Another one of their side goes off this close by, so that is enough.
const ENOUGH_CM: i32 = 500;
/// Less than this is not worth one, out of the health in the data.
const SCRATCH: i32 = 25;
/// Nobody is further than this from the others of their squad.
const SQUAD_CM: i32 = 1_200;
/// Those who come running do not run as fast all the time.
const LEAD_PERCENT: i32 = 85;
/// People run this far out of the blast, or wait outside of it.
const CLEAR_CM: i32 = 60;
/// How many ways out they look at, and in a trench how many cells of it.
const WAYS: i32 = 16;
const CELLS: usize = 60;
/// Two do not run to the same place in a trench.
const APART_CM: i32 = 70;
/// They come back so long after it has gone off.
const LULL_TICKS: u32 = 4;

/// A grenade from the beginning of the throw until it goes off.
#[derive(Clone, Copy, Hash, Debug)]
pub(super) struct Grenade {
    unit: usize,
    from: Vec2,
    to: Vec2,
    into: Option<StructureId>,
    /// The ticks when it comes down and when it goes off.
    lands: u32,
    bursts: u32,
}

/// Who throws one, and where to.
#[derive(Clone, Copy, Debug)]
pub(super) struct Aim {
    pub by: usize,
    at: Vec2,
    into: Option<StructureId>,
    /// Held back for so long that it goes off as it comes down. Nobody runs from
    /// that, but those it is for would be past one that lies there first.
    held: bool,
}

/// Where somebody runs to get away from one, and until when.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Away {
    pub at: Vec2,
    until: u32,
}

impl World {
    fn grenades(&self) -> impl Iterator<Item = &Grenade> {
        self.throws.0.iter().flat_map(|throws| &throws.grenades)
    }

    fn grenades_of(&self, unit: usize) -> Option<GrenadesKind> {
        self.data.unit(self.units[unit].kind).grenades.0
    }

    /// Who of a unit would throw one there, or what keeps them from it.
    pub(super) fn aim_grenade(
        &self,
        unit: usize,
        at: Vec2,
        walls: &[Structure],
    ) -> Result<Aim, Readiness> {
        self.aim_at(unit, at, self.walls_at(at, walls))
    }

    /// The same at a point in the open or at those inside a structure.
    fn aim_at(&self, unit: usize, at: Vec2, into: Option<StructureId>) -> Result<Aim, Readiness> {
        let kind = self.grenades_of(unit).ok_or(Readiness::Busy)?;
        if self.truce {
            return Err(Readiness::Busy);
        }
        let (weapon, owner) = (self.data.weapon(kind.weapon), self.units[unit].owner);
        if let Some(id) = into {
            if self.is_in(owner, id) {
                return Err(Readiness::OwnSide);
            }
            let beside = self.throwers(unit).filter_map(|i| {
                let (gap, to) = self.through_opening(id, self.entities[i].pos)?;
                Some((gap, i, to))
            });
            let (_, by, at) = beside
                .min_by_key(|&(gap, i, _)| (gap, i))
                .ok_or(Readiness::Walls)?;
            let held = false;
            return Ok(Aim { by, at, into, held });
        }
        let blast = weapon.blast.map_or(Fx::ZERO, |blast| blast.radius);
        if self.would_hurt(owner, weapon, at, blast + Fx::from_cm(MARGIN_CM)) {
            return Err(Readiness::OwnSide);
        }
        let gap = |i: usize| (self.entities[i].pos - at).length();
        let by = self.throwers(unit).min_by_key(|&i| (gap(i), i));
        let by = by.ok_or(Readiness::Busy)?;
        if gap(by) > weapon.range {
            return Err(Readiness::TooFar);
        }
        let held = false;
        Ok(Aim { by, at, into, held })
    }

    /// Those of a unit who have a hand free and are not behind walls.
    fn throwers(&self, unit: usize) -> impl Iterator<Item = usize> {
        let people = self.people(&self.units[unit]).iter();
        let all = people.map(|&m| self.index_of(m));
        all.filter(|&i| {
            let e = &self.entities[i];
            let free = e.berth.is_none() && e.climbing == 0 && e.set_up == 0;
            free && !e.is_dodging() && !self.is_throwing(e.id)
        })
    }

    /// The structure whose walls are around a point, or right beside it.
    fn walls_at(&self, at: Vec2, walls: &[Structure]) -> Option<StructureId> {
        let mut all = walls.iter().filter(|s| s.finished);
        let near = all.find(|s| {
            let kind = self.data.structure(s.kind);
            kind.room() > 0 && s.site.distance(kind, at) <= Fx::from_cm(MEANT_CM)
        });
        near.map(|s| s.id)
    }

    /// Whether anybody of a player is inside a structure.
    fn is_in(&self, owner: PlayerId, id: StructureId) -> bool {
        let there = |e: &&Entity| e.berth.is_some_and(|b| b.structure == id);
        let mut inside = self.entities.iter().filter(there);
        inside.any(|e| self.units[usize::from(e.unit.0)].owner == owner)
    }

    /// How far it is to the nearest opening that somebody is right outside of, and
    /// where one comes down that they put through it.
    fn through_opening(&self, id: StructureId, from: Vec2) -> Option<(Fx, Vec2)> {
        let s = self.structure(id)?;
        let kind = self.data.structure(s.kind);
        let slits = (0..kind.room()).map(|port| {
            let (at, out) = s.site.port(kind, port);
            (at - out * Fx::from_cm(PORT_CM), out)
        });
        let door = s.site.door(kind).map(|(step, out)| (step - out, out));
        let all = slits.chain(door).filter_map(|(at, out)| {
            let gap = (from - at).length();
            let outside = (from - at).dot(out) > Fx::ZERO;
            let near = outside && gap <= Fx::from_cm(BESIDE_CM);
            near.then(|| (gap, at - out * Fx::from_cm(BEHIND_CM)))
        });
        all.min_by_key(|&(gap, _)| gap)
    }

    /// Whether anybody of a player would be hurt by one that goes off there.
    fn would_hurt(&self, owner: PlayerId, weapon: &Weapon, at: Vec2, danger: Fx) -> bool {
        self.entities.iter().any(|e| {
            self.units[usize::from(e.unit.0)].owner == owner
                && e.berth.is_none()
                && (e.pos - at).length() < danger
                && self.harm_from(weapon, e, at).0 > 0
        })
    }

    pub(super) fn throw_grenade(&mut self, aim: &Aim) {
        let &Aim { by, at, into, held } = aim;
        let (unit, from) = (usize::from(self.entities[by].unit.0), self.entities[by].pos);
        let me = &mut self.entities[by];
        me.reload = me.reload.max(BUSY_TICKS as u16);
        if let Some(into) = into {
            self.throw_inside(by, into, at);
            return;
        }
        let Some(kind) = self.grenades_of(unit) else {
            return;
        };
        let weapon = self.data.weapon(kind.weapon).clone();
        let (Some(lob), Some(blast)) = (weapon.lob, weapon.blast) else {
            return;
        };
        let distance = (at - from).length();
        let off = self.scatter(lob.scatter * (distance / weapon.range));
        let mut to = self.clamp_to_map(at + off);
        if self.would_hurt(self.units[unit].owner, &weapon, to, blast.radius) {
            to = at;
        }
        let lands = self.flight(&weapon, distance);
        let bursts = lands + if held { 0 } else { kind.fuse };
        let throws = self.throws.0.get_or_insert_default();
        throws.grenades.push(Grenade {
            unit,
            from,
            to,
            into,
            lands: self.tick + lands,
            bursts: self.tick + bursts,
        });
        self.push_throw(by, Thrown::Grenade, Some(kind.weapon), to, (lands, bursts));
    }

    /// Ticks from the beginning of a throw until it comes down so far away.
    fn flight(&self, weapon: &Weapon, distance: Fx) -> u32 {
        let speed = weapon.lob.map_or(distance, |lob| lob.speed_per_tick);
        RELEASE_TICKS + ((distance / speed.max(Fx::from_cm(1))).raw() >> 16) as u32 + 1
    }

    /// Somebody throws a grenade into a structure, so that it comes down at a point
    /// in there. Returns when it goes off.
    pub(super) fn throw_inside(&mut self, by: usize, into: StructureId, to: Vec2) -> Option<u32> {
        let (unit, from) = (usize::from(self.entities[by].unit.0), self.entities[by].pos);
        let fuse = self.grenades_of(unit)?.inside.fuse;
        let (lands, bursts) = (TOSS_TICKS.min(fuse), self.tick + fuse);
        let throws = self.throws.0.get_or_insert_default();
        throws.grenades.push(Grenade {
            unit,
            from,
            to,
            into: Some(into),
            lands: self.tick + lands,
            bursts,
        });
        self.push_throw(by, Thrown::Inside, None, to, (lands, fuse));
        Some(bursts)
    }

    /// When a grenade of a player goes off that is on its way into a structure.
    pub(super) fn bursts_in(&self, id: StructureId, owner: PlayerId) -> Option<u32> {
        let mut own = self
            .grenades()
            .filter(|g| g.into == Some(id) && self.units[g.unit].owner == owner);
        own.next().map(|g| g.bursts)
    }

    /// Squads throw at those who cannot get away, without being told.
    pub(super) fn throw_by_themselves(&mut self) {
        for unit in 0..self.units.len() {
            if self.grenades_of(unit).is_none()
                || !(self.tick + unit as u32).is_multiple_of(LOOK_TICKS)
                || self.waits_with(Load::Grenade, self.units[unit].id) > 0
                // They keep it for that.
                || self.is_to_throw(Load::Grenade, unit)
                || self.is_to_clear(unit)
                || self.units[unit].falls_back()
            {
                continue;
            }
            if let Some(aim) = self.best_aim(unit) {
                self.count_out(Load::Grenade, unit);
                self.throw_grenade(&aim);
            }
        }
    }

    fn best_aim(&self, unit: usize) -> Option<Aim> {
        let kind = self.grenades_of(unit)?;
        let weapon = self.data.weapon(kind.weapon);
        let owner = self.units[unit].owner;
        let one = self.entities[self.throwers(unit).next()?].pos;
        let near = weapon.range + Fx::from_cm(SQUAD_CM);
        let mut best: Option<(i32, Aim)> = None;
        for them in &self.entities {
            if (them.pos - one).length() > near || !self.cannot_get_away(owner, weapon, them) {
                continue;
            }
            let into = them.berth.map(|b| b.structure);
            let charges = into.is_none() && self.charges(them);
            let at = if charges {
                self.lead(weapon, one, them)
            } else {
                them.pos
            };
            let Ok(aim) = self.aim_at(unit, at, into) else {
                continue;
            };
            let aim = Aim {
                held: charges,
                ..aim
            };
            if self.is_taken_care_of(owner, at, into) {
                continue;
            }
            let (people, harm) = self.caught(owner, &kind, &aim);
            let left = self.people(&self.units[usize::from(them.unit.0)]).len();
            let least = if charges { kind.crowd } else { kind.least };
            if people >= least.min(left) && best.is_none_or(|(most, _)| harm > most) {
                best = Some((harm, aim));
            }
        }
        best.map(|(_, aim)| aim)
    }

    fn charges(&self, e: &Entity) -> bool {
        self.data.unit(self.kind_of(e)).charge > Fx::ZERO
    }

    /// Whether someone is an enemy in sight whom one would hurt: behind walls,
    /// pinned down, or on the run towards it.
    fn cannot_get_away(&self, owner: PlayerId, weapon: &Weapon, e: &Entity) -> bool {
        let unit = &self.units[usize::from(e.unit.0)];
        let stays = e.berth.is_some() || unit.pinned || self.charges(e);
        stays
            && unit.owner != owner
            && !e.is_raider()
            && !e.is_companion()
            && self.is_seen(owner, e)
            && self.harm_from(weapon, e, e.pos).0 > 0
    }

    /// Where one meets somebody who comes running, if it goes off as it lands.
    fn lead(&self, weapon: &Weapon, from: Vec2, them: &Entity) -> Vec2 {
        let mut at = them.pos;
        for _ in 0..3 {
            let flight = self.flight(weapon, (at - from).length()) as i32;
            at = them.pos + them.velocity * Fx::from_int(flight * LEAD_PERCENT / 100);
        }
        at
    }

    /// How many one would hurt of those who cannot get away from it, and how much
    /// health that costs them.
    fn caught(&self, owner: PlayerId, kind: &GrenadesKind, aim: &Aim) -> (usize, i32) {
        let weapon = self.data.weapon(kind.weapon);
        let Some(blast) = weapon.blast else {
            return (0, 0);
        };
        let from = self.entities[aim.by].pos;
        let (mut people, mut harm) = (0, 0);
        for e in &self.entities {
            let host = e.berth.map(|b| b.structure);
            if host != aim.into || !self.cannot_get_away(owner, weapon, e) {
                continue;
            }
            let damage = if host.is_some() {
                kind.inside.damage
            } else {
                let pos = if self.charges(e) {
                    self.lead(weapon, from, e)
                } else {
                    e.pos
                };
                let distance = (pos - aim.at).length();
                if distance > blast.radius {
                    continue;
                }
                let shelter = if self.data.unit(self.kind_of(e)).uses_cover {
                    self.cover.shelter(&self.terrain, e.pos, aim.at) * blast.cover_percent / 100
                } else {
                    0
                };
                let damage = weapon.damage * self.harm_from(weapon, e, from).0 / 100;
                damage * left_of_blast(distance, blast.radius) / 100 * (100 - shelter) / 100
            };
            if damage >= SCRATCH {
                people += 1;
                harm += damage.min(e.health);
            }
        }
        (people, harm)
    }

    /// Whether another one of the same side is on its way there already.
    fn is_taken_care_of(&self, owner: PlayerId, at: Vec2, into: Option<StructureId>) -> bool {
        let mut own = self
            .grenades()
            .filter(|g| self.units[g.unit].owner == owner && g.into == into);
        own.any(|g| into.is_some() || (g.to - at).length() < Fx::from_cm(ENOUGH_CM))
    }

    /// Has those run who see one lying next to them, and come back afterwards.
    pub(super) fn get_away(&mut self) {
        let now = self.tick;
        for e in &mut self.entities {
            if e.dodges.0.is_some_and(|away| away.until <= now) {
                e.run_from(None);
                // Not wherever the next one needs room, but back to their place.
                e.goal = e.goal.or(e.spot);
            }
        }
        let lying: Vec<Grenade> = self
            .grenades()
            .filter(|g| self.is_noticed(g))
            .copied()
            .collect();
        for g in lying {
            let Some(blast) = self.blast_of(&g) else {
                continue;
            };
            let far = blast + Fx::from_cm(CLEAR_CM);
            for i in 0..self.entities.len() {
                let e = &self.entities[i];
                let close = (e.pos - g.to).length() < blast + Fx::from_cm(CLEAR_CM / 2);
                if !close || e.is_dodging() || !self.can_dodge(e) {
                    continue;
                }
                let below = self.is_dug(cell_at(e.pos));
                if let Some(at) = self.way_clear_of(i, g.to, far, below) {
                    let until = g.bursts + LULL_TICKS;
                    self.entities[i].run_from(Some(Away { at, until }));
                    // Whoever is in a trench stays in it, on the way back too.
                    self.entities[i].below |= below;
                }
            }
        }
    }

    /// How far one reaches that goes off in the open.
    fn blast_of(&self, g: &Grenade) -> Option<Fx> {
        let weapon = self.data.weapon(self.grenades_of(g.unit)?.weapon);
        g.into.is_none().then_some(weapon.blast?.radius)
    }

    /// Whether people have seen it lie there by now.
    fn is_noticed(&self, g: &Grenade) -> bool {
        let notice = self.grenades_of(g.unit).map_or(0, |kind| kind.notice);
        g.into.is_none() && g.lands < g.bursts && g.lands + notice <= self.tick
    }

    /// Those who charge know no better, and to vehicles it does nothing.
    fn can_dodge(&self, e: &Entity) -> bool {
        let kind = self.data.unit(self.kind_of(e));
        let free = e.berth.is_none() && e.climbing == 0 && e.set_up == 0;
        free && kind.uses_cover
            && kind.charge == Fx::ZERO
            && !self.units[usize::from(e.unit.0)].pinned
    }

    /// The nearest place outside of a blast that somebody can run to. Whoever is
    /// in a trench does not climb out for it.
    fn way_clear_of(&self, i: usize, from: Vec2, far: Fx, below: bool) -> Option<Vec2> {
        let e = &self.entities[i];
        let grid = self.grid(&self.units[usize::from(e.unit.0)]);
        if below {
            let dug = |cell| self.is_dug(cell_at(grid.centre(cell)));
            let others = self.entities.iter().filter_map(|e| e.dodges.0);
            let taken: Vec<Vec2> = others.map(|away| away.at).collect();
            let is_free = |at: Vec2| {
                let mut gaps = taken.iter().map(|&other| (other - at).length());
                gaps.all(|gap| gap >= Fx::from_cm(APART_CM))
            };
            let cell = grid.nearest_by_way(grid.cell_at(e.pos), CELLS, dug, |cell| {
                let at = grid.centre(cell);
                (at - from).length() >= far && is_free(at)
            });
            return cell.map(|cell| grid.centre(cell));
        }
        let ways = around().map(|way| self.clamp_to_map(from + way.with_length(far)));
        let free = ways.filter(|&to| grid.straight(e.pos, to, false));
        free.min_by_key(|&to| (to - e.pos).length())
    }

    /// Whether the next steps would take somebody into a blast that they know is
    /// coming. They wait for it instead.
    pub(super) fn walks_into_one(&self, e: &Entity, ahead: Vec2) -> bool {
        let owner = self.units[usize::from(e.unit.0)].owner;
        self.grenades().any(|g| {
            let known = self.units[g.unit].owner == owner || self.is_noticed(g);
            let Some(blast) = self.blast_of(g).filter(|_| known) else {
                return false;
            };
            let (now, then) = (e.pos - g.to, e.pos + ahead - g.to);
            let danger = blast + Fx::from_cm(CLEAR_CM);
            now.length() >= danger - Fx::from_cm(CLEAR_CM / 2)
                && then.length() < danger
                && !e.is_dodging()
                && self.can_dodge(e)
        })
    }

    /// Those go off whose time has come.
    pub(super) fn burst_grenades(&mut self, harm: &mut Harm) {
        let now = self.tick;
        let Some(throws) = &mut self.throws.0 else {
            return;
        };
        let (due, rest) = throws.grenades.iter().partition(|g| g.bursts <= now);
        throws.grenades = rest;
        let due: Vec<Grenade> = due;
        for g in due {
            if let Some(into) = g.into {
                self.burst_inside(&g, into, harm);
            } else if let Some(kind) = self.grenades_of(g.unit)
                && let Some(blast) = self.data.weapon(kind.weapon).blast
            {
                let burst = Burst {
                    weapon: kind.weapon,
                    blast,
                    from: g.from,
                    at: g.to,
                    high: false,
                };
                self.go_off(burst, Some(g.unit), harm);
            }
        }
    }

    /// It hurts everybody inside but those of the side that threw it.
    fn burst_inside(&mut self, grenade: &Grenade, into: StructureId, harm: &mut Harm) {
        let now = self.tick;
        let owner = self.units[grenade.unit].owner;
        let kind = self.grenades_of(grenade.unit);
        let there = self.structures.iter_mut().find(|s| s.id == into);
        let (Some(s), Some(kind)) = (there, kind) else {
            return;
        };
        let (at, inside) = (s.site.at, kind.inside);
        s.alarm = Added(Some(Alarm {
            since: now,
            last: now,
            surprise: inside.daze,
            dazed: true,
        }));
        // Those who joined a unit later are not next to the others in the list.
        let mut rattled: Vec<usize> = Vec::new();
        for (i, e) in self.entities.iter().enumerate() {
            let unit = usize::from(e.unit.0);
            let is_there = e.berth.is_some_and(|b| b.structure == into);
            if !is_there || self.units[unit].owner == owner {
                continue;
            }
            let luck = self.rng.below(2 * inside.spread as u32 + 1) as i32;
            let damage = inside.damage - inside.spread + luck;
            harm.wounds.push((i, damage, Some(grenade.unit)));
            if !rattled.contains(&unit) {
                rattled.push(unit);
                harm.frights.push((unit, inside.suppression));
                harm.alarms.push((unit, grenade.unit, grenade.from));
            }
        }
        self.events.push(Event::Burst {
            structure: into,
            at,
            unit: self.units[grenade.unit].id,
        });
    }
}

/// Ways in all directions, which go round a square because that needs no angles.
fn around() -> impl Iterator<Item = Vec2> {
    let side = WAYS / 4;
    let one = Fx::from_int(1);
    (0..WAYS).map(move |k| {
        let along = Fx::from_int(2 * (k % side)) / Fx::from_int(side) - one;
        match k / side {
            0 => Vec2::new(one, along),
            1 => Vec2::new(-along, one),
            2 => Vec2::new(-one, -along),
            _ => Vec2::new(along, -one),
        }
    })
}

impl Entity {
    fn run_from(&mut self, away: Option<Away>) {
        self.dodges = Added(away);
        self.gear = None;
        self.detour.clear();
        self.detour_from = 0;
        self.left = Fx::MAX;
        self.stalled = 0;
    }

    /// Whether it runs from a grenade.
    pub(super) fn is_dodging(&self) -> bool {
        self.dodges.0.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
    use crate::fx::Fx;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::battle::*;
    use crate::world::{Entity, Order, Readiness};
    use alloc::vec;

    const ME: PlayerId = PlayerId(0);
    const WAIT: u32 = 900;
    /// From when it comes down until it goes off.
    const FUSE: u32 = 30;

    fn members(w: &World, unit: UnitId) -> impl Iterator<Item = &Entity> {
        w.entities().iter().filter(move |e| e.unit == unit)
    }

    fn health(w: &World, unit: UnitId) -> i32 {
        members(w, unit).map(|e| e.health).sum()
    }

    fn middle(w: &World, unit: UnitId) -> Vec2 {
        w.middle_of(&[usize::from(unit.0)], |_| w.place_of(unit).unwrap())
    }

    /// Nobody of a unit fires or dies of a scratch, and it keeps to where it is.
    fn disarm(w: &mut World, unit: UnitId) {
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            e.weapon = None;
        }
    }

    fn pin(w: &mut World, unit: UnitId) {
        let unit = &mut w.units[usize::from(unit.0)];
        (unit.pinned, unit.suppression) = (true, 1_000);
    }

    /// Runs on, and pins some units in each step.
    fn run_pinned(w: &mut World, ticks: u32, units: &[UnitId]) {
        for _ in 0..ticks {
            for &unit in units {
                pin(w, unit);
            }
            w.step();
        }
    }

    /// Who began to throw a grenade in the last step, where to, and when it comes
    /// down and goes off.
    fn thrown(w: &World) -> Option<(UnitId, Vec2, u32, u32)> {
        w.events().iter().find_map(|e| match *e {
            Event::Throw {
                unit,
                what: Thrown::Grenade | Thrown::Inside,
                to,
                lands,
                bursts,
                ..
            } => Some((unit, to, lands, bursts)),
            _ => None,
        })
    }

    fn has_blast(w: &World) -> bool {
        let mut all = w.events().iter();
        all.any(|e| matches!(e, Event::Blast { .. }))
    }

    fn ask(w: &World, units: &[UnitId], at: [i32; 2], queue: bool) -> Option<Readiness> {
        let plan = w.preview_throw(
            Load::Grenade,
            ME,
            units,
            Vec2::from_cm(at),
            None,
            queue,
            w.structures(),
        );
        plan.map(|plan| plan.readiness)
    }

    /// Steps until somebody throws, for so long at most.
    fn wait_for_throw(w: &mut World, ticks: u32) -> Option<(UnitId, Vec2, u32, u32)> {
        (0..ticks).find_map(|_| {
            w.step();
            thrown(w)
        })
    }

    #[test]
    fn one_that_is_ordered_lies_there_for_a_moment_and_then_goes_off() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_300]);
        disarm(&mut w, theirs);
        disarm(&mut w, mine);
        assert!(throw(&mut w, &[mine], [6_000, 4_300], false));
        run_pinned(&mut w, 1, &[theirs]);
        let (unit, to, lands, bursts) = thrown(&w).expect("it is thrown at once");
        assert_eq!((unit, bursts - lands), (mine, FUSE));
        assert!((to - Vec2::from_cm([6_000, 4_300])).length() < Fx::from_cm(150));
        // About a second in the air after the arm has come round.
        assert!((25..40).contains(&lands), "{lands}");
        run_pinned(&mut w, bursts - 1, &[theirs]);
        assert_eq!(health(&w, theirs), 400);
        run_pinned(&mut w, 1, &[theirs]);
        assert!(has_blast(&w));
        assert!(health(&w, theirs) < 300, "{}", health(&w, theirs));
        assert_eq!(health(&w, mine), 800);
    }

    #[test]
    fn a_squad_has_one_and_then_waits_for_the_next() {
        let mut w = throwing_range();
        let mine = [5_000, 6_500].map(|x| spawn(&mut w, 0, "throwers", [x, 6_000]));
        let at = [6_500, 4_300];
        let waits = |w: &World| -> Vec<(UnitId, u32, u32)> {
            w.throw_waits(Load::Grenade, mine.into_iter()).collect()
        };
        assert!(throw(&mut w, &mine, at, false));
        let all = [(mine[0], 0, WAIT), (mine[1], WAIT, WAIT)];
        assert_eq!(waits(&w), all, "the nearest one throws");
        assert!(throw(&mut w, &mine, at, false));
        assert!(!throw(&mut w, &mine, at, false), "no more");
        assert_eq!(ask(&w, &mine, at, false), Some(Readiness::Waits(WAIT)));
        run(&mut w, WAIT - 1);
        assert!(!throw(&mut w, &mine, at, false));
        run(&mut w, 1);
        assert!(throw(&mut w, &mine, at, false));
    }

    #[test]
    fn nobody_goes_anywhere_or_throws_if_it_is_too_far_away() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 8_000]);
        let before = middle(&w, mine);
        assert_eq!(
            ask(&w, &[mine], [6_000, 5_000], false),
            Some(Readiness::TooFar)
        );
        assert!(!throw(&mut w, &[mine], [6_000, 5_000], false));
        run(&mut w, 60);
        assert_eq!(middle(&w, mine), before);
        assert!(throw(&mut w, &[mine], [6_000, 5_800], false));
        let nobody = spawn(&mut w, 0, "squad", [9_000, 8_000]);
        assert_eq!(ask(&w, &[nobody], [9_000, 7_000], false), None);
        assert!(!throw(&mut w, &[nobody], [9_000, 7_000], false));
    }

    #[test]
    fn nobody_throws_where_it_would_hurt_their_own_side() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        spawn(&mut w, 0, "squad", [6_000, 4_000]);
        spawn(&mut w, 0, "tank", [8_000, 5_000]);
        let own = Some(Readiness::OwnSide);
        assert_eq!(
            ask(&w, &[mine], [6_000, 6_100], false),
            own,
            "at their feet"
        );
        assert_eq!(ask(&w, &[mine], [6_000, 4_200], false), own);
        assert!(!throw(&mut w, &[mine], [6_000, 4_200], false));
        // It does nothing to a tank.
        assert_eq!(
            ask(&w, &[mine], [8_000, 5_000], false),
            Some(Readiness::Ready)
        );
    }

    #[test]
    fn it_never_comes_down_so_far_off_that_it_hurts_them() {
        for seed in 0..60 {
            let mut w = throwing_range();
            w.rng = crate::rng::Rng::new(seed);
            let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
            let friends = spawn(&mut w, 0, "squad", [6_000, 3_800]);
            for unit in [mine, friends] {
                disarm(&mut w, unit);
            }
            let south = members(&w, friends).map(|e| e.pos.z.to_cm()).max();
            // Just far enough from the nearest of them.
            let at = [6_000, south.unwrap() + 410];
            assert!(throw(&mut w, &[mine], at, false));
            run_pinned(&mut w, 100, &[friends]);
            assert_eq!(health(&w, friends), 400, "{seed}");
        }
    }

    #[test]
    fn vehicles_do_not_notice_it() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let tank = spawn(&mut w, 1, "tank", [6_000, 4_000]);
        disarm(&mut w, tank);
        disarm(&mut w, mine);
        w.units[usize::from(tank.0)].pinned = true;
        let before = w.entities[8].pos;
        assert_eq!(wait_for_throw(&mut w, 60), None, "nobody wastes one on it");
        assert!(throw(&mut w, &[mine], [6_000, 4_000], false));
        run(&mut w, 100);
        assert_eq!((w.entities[8].health, w.entities[8].pos), (900, before));
    }

    #[test]
    fn after_other_orders_it_is_thrown_from_where_those_end() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 11_000]);
        go(&mut w, 0, mine, [6_000, 6_000], false);
        assert!(
            !throw(&mut w, &[mine], [6_000, 4_200], false),
            "not from here"
        );
        assert!(throw(&mut w, &[mine], [6_000, 4_200], true));
        assert_eq!(
            ask(&w, &[mine], [6_000, 4_200], true),
            Some(Readiness::Waits(0)),
            "one is enough"
        );
        let orders = &w.units[usize::from(mine.0)].orders;
        assert!(matches!(orders[1], Order::Throw { .. }));
        go(&mut w, 0, mine, [6_000, 6_000], false);
        assert!(throw(&mut w, &[mine], [6_000, 4_200], true));
        until(&mut w, 600, |w| thrown(w).is_some());
        assert!((middle(&w, mine) - Vec2::from_cm([6_000, 6_000])).length() < Fx::from_int(3));
        until(&mut w, 10, |w| w.unit_is_idle(mine));
    }

    #[test]
    fn those_on_their_way_throw_without_stopping() {
        let walk = |throws: bool| {
            let mut w = throwing_range();
            let mine = spawn(&mut w, 0, "throwers", [6_000, 10_000]);
            go(&mut w, 0, mine, [6_000, 7_000], false);
            run(&mut w, 40);
            assert!(!throws || throw(&mut w, &[mine], [8_000, 9_000], false));
            run(&mut w, 40);
            middle(&w, mine)
        };
        assert_eq!(walk(true), walk(false));
    }

    #[test]
    fn a_squad_throws_by_itself_only_at_those_who_cannot_get_away() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_000]);
        for unit in [mine, theirs] {
            disarm(&mut w, unit);
        }
        assert_eq!(wait_for_throw(&mut w, 100), None, "they would run");
        pin(&mut w, theirs);
        let (unit, to, ..) = wait_for_throw(&mut w, 10).expect("now they cannot");
        assert_eq!(unit, mine);
        assert!((to - middle(&w, theirs)).length() < Fx::from_int(3));
        for _ in 0..WAIT - 20 {
            pin(&mut w, theirs);
            w.step();
            assert_eq!(thrown(&w), None);
        }
        assert!(health(&w, theirs) < 300);
    }

    /// They do not shoot either.
    #[test]
    fn those_who_fall_back_throw_only_if_they_are_told_to() {
        let retreat = || {
            let mut w = throwing_range();
            let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
            let theirs = spawn(&mut w, 1, "squad", [6_000, 4_300]);
            w.find_homes();
            disarm(&mut w, theirs);
            let units = vec![mine];
            assert!(w.apply(ME, &Action::FallBack { units }));
            (w, mine, theirs)
        };
        let (mut w, mine, theirs) = retreat();
        for _ in 0..40 {
            pin(&mut w, theirs);
            w.step();
            assert_eq!(thrown(&w), None);
        }
        assert!(w.falls_back(mine));
        let (mut w, mine, _) = retreat();
        assert!(throw(&mut w, &[mine], [6_000, 4_300], false));
        assert!(wait_for_throw(&mut w, 5).is_some());
        assert!(w.falls_back(mine), "they run on");
    }

    /// Under fire that would pin anybody else.
    #[test]
    fn those_who_fall_back_run_from_one_on_their_way_and_go_on() {
        let retreat = |throws: bool| {
            let mut w = throwing_range();
            let mine = spawn(&mut w, 0, "throwers", [6_000, 5_600]);
            let theirs = spawn(&mut w, 1, "squad", [6_000, 4_300]);
            w.find_homes();
            disarm(&mut w, mine);
            disarm(&mut w, theirs);
            pin(&mut w, theirs);
            let units = vec![theirs];
            assert!(w.apply(PlayerId(1), &Action::FallBack { units }));
            assert!(!throws || throw(&mut w, &[mine], [6_000, 3_300], false));
            let mut dodged = 0;
            for _ in 0..100 {
                w.units[usize::from(theirs.0)].suppression = 1_000;
                w.step();
                dodged = dodged.max(members(&w, theirs).filter(|e| e.is_dodging()).count());
            }
            assert!(w.falls_back(theirs));
            (dodged, health(&w, theirs), middle(&w, theirs).z)
        };
        let (_, all, far) = retreat(false);
        let (dodged, left, z) = retreat(true);
        assert!(dodged > 0, "it lands beside them");
        assert!(left >= all - 60, "{left} of {all}");
        assert!(z < Fx::from_int(30), "past it");
        assert!(z - far < Fx::from_int(12), "{z:?} and {far:?}");
    }

    #[test]
    fn a_squad_wastes_none_on_a_few_unless_nobody_else_is_left() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_000]);
        for unit in [mine, theirs] {
            disarm(&mut w, unit);
        }
        // Too far from each other for one to hurt three of them.
        for (k, e) in w.entities[8..].iter_mut().enumerate() {
            e.pos = Vec2::from_cm([4_500 + 900 * k as i32, 4_000]);
            e.spot = Some(e.pos);
        }
        let mut one = w.clone();
        for _ in 0..50 {
            pin(&mut w, theirs);
            w.step();
            assert_eq!(thrown(&w), None);
        }
        for e in &mut one.entities[9..] {
            e.health = 0;
        }
        one.bury_the_dead();
        pin(&mut one, theirs);
        assert!(wait_for_throw(&mut one, 10).is_some());
    }

    #[test]
    fn one_at_those_who_come_running_goes_off_as_it_lands() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 8_000]);
        disarm(&mut w, mine);
        let pack = spawn(&mut w, 1, "beasts", [6_000, 3_000]);
        go(&mut w, 1, pack, [6_000, 8_000], true);
        let whole = health(&w, pack);
        let (unit, _, lands, bursts) = wait_for_throw(&mut w, 200).expect("there are six");
        assert_eq!((unit, lands), (mine, bursts));
        run(&mut w, bursts);
        assert!(has_blast(&w));
        assert!(health(&w, pack) < whole * 2 / 3, "{}", health(&w, pack));
        assert_eq!(health(&w, mine), 800);
    }

    #[test]
    fn a_few_that_come_running_are_shot_instead() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 8_000]);
        disarm(&mut w, mine);
        let pack = spawn(&mut w, 1, "beasts", [6_000, 3_000]);
        for (k, e) in w.entities[8..].iter_mut().enumerate() {
            e.pos = Vec2::from_cm([3_000 + 1_200 * k as i32, 3_000]);
        }
        go(&mut w, 1, pack, [6_000, 8_000], false);
        assert_eq!(wait_for_throw(&mut w, 60), None);
    }

    /// A hut with some of player 1 inside, and nobody else.
    fn held() -> (World, UnitId, StructureId) {
        let mut w = throwing_range();
        let id = hut(&mut w, [6_000, 6_000]);
        let holders = spawn(&mut w, 1, "squad", [6_000, 6_600]);
        disarm(&mut w, holders);
        assert!(enter(&mut w, 1, holders, id));
        until(&mut w, 200, |w| w.unit_is_idle(holders));
        (w, holders, id)
    }

    #[test]
    fn whoever_is_right_beside_a_slit_puts_one_through_it() {
        let (mut w, holders, id) = held();
        // The slits are in the north, the west and the east. Here is none.
        let mine = spawn(&mut w, 0, "throwers", [6_000, 8_300]);
        disarm(&mut w, mine);
        assert_eq!(wait_for_throw(&mut w, 60), None);
        assert_eq!(
            ask(&w, &[mine], [6_000, 6_000], false),
            Some(Readiness::Walls)
        );
        assert!(!throw(&mut w, &[mine], [6_000, 6_000], false));
        let (mut w, holders) = (w, holders);
        let mine = spawn(&mut w, 0, "throwers", [6_000, 5_300]);
        disarm(&mut w, mine);
        let (unit, to, _, bursts) = wait_for_throw(&mut w, 10).expect("in it goes");
        assert_eq!((unit, bursts), (mine, 40));
        assert!((to - Vec2::from_cm([6_000, 6_000])).length() < Fx::from_int(2));
        let before = health(&w, holders);
        run(&mut w, bursts);
        let inside = |e: &Event| matches!(*e, Event::Burst { structure, .. } if structure == id);
        assert!(w.events().iter().any(inside));
        assert!(health(&w, holders) < before - 100);
        assert_eq!(health(&w, mine), 800, "nobody who threw it is hurt");
    }

    #[test]
    fn those_who_are_to_storm_a_structure_keep_theirs_for_the_door() {
        let (mut w, holders, _) = held();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 5_000]);
        disarm(&mut w, mine);
        let attack = Action::Attack {
            units: vec![mine],
            target: holders,
            queue: false,
        };
        assert!(w.apply(ME, &attack));
        let (_, to, ..) = wait_for_throw(&mut w, 400).expect("they come to the door");
        let near = members(&w, mine).min_by_key(|e| (e.pos - to).length());
        let near = near.unwrap().pos;
        assert!(near.z > Fx::from_int(61), "behind it, where the door is");
    }

    #[test]
    fn those_who_can_run_from_it_and_come_back() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_000]);
        for unit in [mine, theirs] {
            disarm(&mut w, unit);
        }
        let before: Vec<Vec2> = members(&w, theirs).map(|e| e.pos).collect();
        assert!(throw(&mut w, &[mine], [6_000, 4_000], false));
        let (_, to, lands, bursts) = wait_for_throw(&mut w, 1).unwrap();
        run(&mut w, lands);
        let now: Vec<Vec2> = members(&w, theirs).map(|e| e.pos).collect();
        assert_eq!(now, before, "nobody knows of it before it is there");
        run(&mut w, bursts - lands);
        for e in members(&w, theirs) {
            assert!(
                (e.pos - to).length() > Fx::from_int(3),
                "{:?}",
                e.pos.to_cm()
            );
        }
        assert_eq!(health(&w, theirs), 400);
        run(&mut w, 60);
        for (e, before) in members(&w, theirs).zip(before) {
            assert!((e.pos - before).length() < Fx::from_cm(50));
        }
        assert!(w.unit_is_idle(theirs));
    }

    #[test]
    fn those_who_are_pinned_stay_and_so_does_whoever_has_a_gun_set_up() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let gunners = spawn(&mut w, 1, "gunners", [6_000, 4_000]);
        disarm(&mut w, mine);
        run(&mut w, 60);
        let gun = w
            .entities
            .iter()
            .find(|e| e.set_up > 0)
            .expect("the gun is up");
        let (gun, before) = (gun.id, gun.pos);
        assert!(throw(&mut w, &[mine], before.to_cm(), false));
        let (_, to, _, bursts) = wait_for_throw(&mut w, 1).unwrap();
        run(&mut w, bursts - 2);
        assert_eq!(w.entities[w.index_of(gun)].pos, before);
        for e in members(&w, gunners).filter(|e| e.set_up == 0) {
            assert!((e.pos - to).length() > Fx::from_int(3), "the others run");
        }
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_000]);
        disarm(&mut w, theirs);
        let before: Vec<Vec2> = members(&w, theirs).map(|e| e.pos).collect();
        assert!(throw(&mut w, &[mine], [6_000, 4_000], false));
        run_pinned(&mut w, 60, &[theirs]);
        let now: Vec<Vec2> = members(&w, theirs).map(|e| e.pos).collect();
        assert_eq!(now, before);
    }

    /// A trench with a corner in it, and a squad of player 1 near that.
    fn in_a_trench() -> (World, UnitId) {
        let mut ground = Terrain::flat(128);
        ground.dig_trench(&[[4_000, 4_050], [6_050, 4_050], [6_050, 2_000]]);
        let mut w = range_on(ground);
        let theirs = spawn(&mut w, 1, "squad", [9_000, 2_000]);
        disarm(&mut w, theirs);
        let places = [
            [6_050, 3_950],
            [5_900, 4_050],
            [5_750, 4_050],
            [6_050, 3_750],
        ];
        for (e, at) in w.entities.iter_mut().zip(places) {
            e.pos = Vec2::from_cm(at);
            e.spot = Some(e.pos);
        }
        w.units[usize::from(theirs.0)].post = Vec2::from_cm([6_050, 4_050]);
        (w, theirs)
    }

    #[test]
    fn those_in_a_trench_run_along_it_and_come_back_the_same_way() {
        let (mut w, theirs) = in_a_trench();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        disarm(&mut w, mine);
        let before: Vec<Vec2> = members(&w, theirs).map(|e| e.pos).collect();
        assert!(throw(&mut w, &[mine], [6_050, 4_050], false));
        let (_, to, _, bursts) = wait_for_throw(&mut w, 1).unwrap();
        let below =
            |w: &World| members(w, theirs).all(|e| w.is_dug(crate::world::digging::cell_at(e.pos)));
        for tick in 1..bursts + 100 {
            w.step();
            assert!(below(&w), "after {tick} ticks");
            if tick == bursts - 1 {
                let near = members(&w, theirs).map(|e| (e.pos - to).length()).min();
                assert!(near > Some(Fx::from_int(3)), "{near:?}");
            }
        }
        for (e, before) in members(&w, theirs).zip(before) {
            assert!((e.pos - before).length() < Fx::from_cm(100));
        }
    }

    #[test]
    fn friends_on_their_way_wait_until_it_has_gone_off() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_400]);
        let friends = spawn(&mut w, 0, "squad", [4_000, 4_400]);
        go(&mut w, 0, friends, [8_000, 4_400], false);
        run(&mut w, 8);
        let at = [6_000, 4_400];
        assert!(throw(&mut w, &[mine], at, false));
        let (_, to, _, bursts) = wait_for_throw(&mut w, 1).unwrap();
        for _ in 1..bursts {
            w.step();
            let near = members(&w, friends).map(|e| (e.pos - to).length()).min();
            assert!(near > Some(Fx::from_int(3)), "{near:?}");
        }
        until(&mut w, 300, |w| w.unit_is_idle(friends));
        assert_eq!(health(&w, friends), 400);
        assert!(middle(&w, friends).x > Fx::from_int(77));
    }

    #[test]
    fn diggers_drop_their_spades_and_take_them_up_again() {
        let mut w = throwing_range();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        disarm(&mut w, mine);
        let sappers = spawn(&mut w, 1, "sappers", [6_000, 4_500]);
        let dig = Action::Dig {
            units: vec![sappers],
            line_cm: vec![[5_700, 4_050], [6_300, 4_050]],
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &dig));
        disarm(&mut w, sappers);
        until(&mut w, 200, |w| members(w, sappers).all(Entity::is_working));
        assert!(throw(&mut w, &[mine], [6_000, 4_100], false));
        let (_, to, _, bursts) = wait_for_throw(&mut w, 1).unwrap();
        run(&mut w, bursts);
        for e in members(&w, sappers) {
            let away = (e.pos - to).length();
            assert!(away > Fx::from_int(3) && !e.is_working(), "{away:?}");
        }
        until(&mut w, 100, |w| members(w, sappers).all(Entity::is_working));
        assert_eq!(health(&w, sappers), 400);
        until(&mut w, 4_000, |w| w.unit_is_idle(sappers));
    }

    #[test]
    fn nobody_throws_any_in_a_truce() {
        let mut w = throwing_range();
        w.declare_truce();
        let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_000, 4_000]);
        for _ in 0..50 {
            pin(&mut w, theirs);
            w.step();
            assert_eq!(thrown(&w), None);
        }
        assert!(!throw(&mut w, &[mine], [6_000, 4_000], false));
    }

    #[test]
    fn those_inside_a_structure_throw_none() {
        let mut w = throwing_range();
        let id = hut(&mut w, [6_000, 6_000]);
        let mine = spawn(&mut w, 0, "squad", [6_000, 6_600]);
        assert!(enter(&mut w, 0, mine, id));
        let theirs = spawn(&mut w, 0, "throwers", [6_000, 9_000]);
        run(&mut w, 100);
        for m in w.units[usize::from(theirs.0)].members.clone() {
            let i = w.index_of(m);
            w.entities[i].berth = w.entities[0].berth;
        }
        let asked = ask(&w, &[theirs], [6_000, 7_500], false);
        assert_eq!(asked, Some(Readiness::Busy));
    }

    #[test]
    fn it_is_in_the_state_while_it_makes_a_difference() {
        let battle = |throws: bool| {
            let mut w = throwing_range();
            let mine = spawn(&mut w, 0, "throwers", [6_000, 6_000]);
            disarm(&mut w, mine);
            // Aiming off takes a throw of the dice.
            let dice = w.rng.clone();
            assert!(!throws || throw(&mut w, &[mine], [6_000, 4_500], false));
            w.step();
            w.rng = dice;
            w
        };
        let (mut one, mut other, mut none) = (battle(true), battle(true), battle(false));
        for ticks in [0, 20, 40, 100, 400] {
            for w in [&mut one, &mut other, &mut none] {
                run(w, ticks);
            }
            assert_eq!(state_hash(&one), state_hash(&other));
            assert_ne!(state_hash(&one), state_hash(&none), "{ticks}");
        }
        for w in [&mut one, &mut none] {
            run(w, WAIT);
        }
        assert_eq!(state_hash(&one), state_hash(&none), "nothing is left of it");
    }
}
