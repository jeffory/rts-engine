//! What becomes of grenades. How they are thrown is in `throws`.

use super::combat::Harm;
use super::throws::{Load, Thrown};
use super::{Event, World};
use crate::command::PlayerId;
use crate::fx::Vec2;
use crate::hash::Added;
use crate::structure::{Alarm, StructureId};
use alloc::vec::Vec;

/// A grenade from the beginning of the throw until it goes off.
#[derive(Clone, Copy, Hash, Debug)]
pub(super) struct Grenade {
    unit: usize,
    from: Vec2,
    into: StructureId,
    /// The tick when it goes off.
    bursts: u32,
}

impl World {
    fn grenades(&self) -> impl Iterator<Item = &Grenade> {
        self.throws.0.iter().flat_map(|throws| &throws.grenades)
    }

    /// Somebody throws a grenade into a structure, so that it comes down at a point
    /// in there. Returns when it goes off.
    pub(super) fn throw_inside(&mut self, by: usize, into: StructureId, to: Vec2) -> Option<u32> {
        let (unit, from) = (usize::from(self.entities[by].unit.0), self.entities[by].pos);
        let kind = self.data.unit(self.units[unit].kind).grenades.0?;
        let bursts = self.tick + kind.inside.fuse;
        self.count_out(Load::Grenade, unit);
        let throws = self.throws.0.get_or_insert_default();
        throws.grenades.push(Grenade {
            unit,
            from,
            into,
            bursts,
        });
        let fuse = kind.inside.fuse;
        self.push_throw(by, Thrown::Inside, None, to, (fuse, fuse));
        Some(bursts)
    }

    /// When a grenade of a player goes off that is on its way into a structure.
    pub(super) fn bursts_in(&self, id: StructureId, owner: PlayerId) -> Option<u32> {
        let mut own = self
            .grenades()
            .filter(|g| g.into == id && self.units[g.unit].owner == owner);
        own.next().map(|g| g.bursts)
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
        for grenade in due {
            self.burst_inside(&grenade, harm);
        }
    }

    /// It hurts everybody inside but those of the side that threw it.
    fn burst_inside(&mut self, grenade: &Grenade, harm: &mut Harm) {
        let now = self.tick;
        let owner = self.units[grenade.unit].owner;
        let kind = self.data.unit(self.units[grenade.unit].kind).grenades.0;
        let mut all = self.structures.iter_mut();
        let there = all.find(|s| s.id == grenade.into);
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
        let mut rattled = None;
        for (i, e) in self.entities.iter().enumerate() {
            let unit = usize::from(e.unit.0);
            let is_there = e.berth.is_some_and(|b| b.structure == grenade.into);
            if !is_there || self.units[unit].owner == owner {
                continue;
            }
            let luck = self.rng.below(2 * inside.spread as u32 + 1) as i32;
            harm.wounds.push((i, inside.damage - inside.spread + luck));
            if rattled.replace(unit) != Some(unit) {
                harm.frights.push((unit, inside.suppression));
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
