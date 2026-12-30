//! Tunnels: whoever goes in at one mouth comes out at another of the same side.
//!
//! All finished mouths of a side belong together. Somebody who is below has a
//! berth in the mouth that they are to come out of, away from the ports, so that
//! nothing reaches them. They go straight there, whatever is above them. Those
//! who dig a mouth do the same on their way to it, and open it from below.

use super::{Entity, Order, World};
use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::{Structure, StructureId, StructureKindId, Tunnel};
use crate::world::garrison::Berth;
use alloc::vec::Vec;

/// One at a time goes through a mouth, and takes this long.
const DOOR_TICKS: u32 = 4;
/// Close enough to go in, besides the size of the body.
const AT_DOOR_CM: i32 = 150;
/// How often someone who is not at the mouth by now sets off again.
const AGAIN_TICKS: u32 = 8;
/// Whoever has to wait stays this far away, and the next unit comes to the mouth
/// once no more than so many are in front of it.
const WAITS_CM: i32 = 900;
const AT_ONCE: usize = 6;
/// Whatever points this close to a mouth means the mouth.
const AT_MOUTH_CM: i32 = 200;
/// A group gathers this far in front of the mouth, and further if it is large.
const GATHER_CM: i32 = 700;
const GATHER_MORE_CM: i32 = 150;
const GATHER_MOST_CM: i32 = 1_600;

/// The way of somebody who is below, in a straight line.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) struct Passage {
    from: Vec2,
    /// In front of the mouth where they come out.
    to: Vec2,
    began: u32,
    /// When they are there.
    until: u32,
}

impl Passage {
    fn at(&self, tick: u32) -> Vec2 {
        if tick >= self.until {
            return self.to;
        }
        let ticks = |from: u32, to: u32| Fx::from_int((to - from) as i32);
        let done = ticks(self.began, tick) / ticks(self.began, self.until);
        self.from + (self.to - self.from) * done
    }
}

impl Entity {
    /// Whether it is on its way through a tunnel.
    pub fn is_below(&self) -> bool {
        self.passage.0.is_some()
    }

    /// Where it is, or where it is going to come out of the ground.
    pub(super) fn surfaces_at(&self) -> Vec2 {
        self.passage.0.map_or(self.pos, |passage| passage.to)
    }
}

impl World {
    fn tunnel(&self, kind: StructureKindId) -> Option<Tunnel> {
        self.data.structure(kind).tunnel.0
    }

    /// Whether this is a mouth of somebody's, finished or not.
    pub(super) fn is_mouth(&self, id: StructureId) -> bool {
        self.structure(id)
            .is_some_and(|s| self.tunnel(s.kind).is_some())
    }

    /// The finished mouths of a player, the oldest first.
    pub(crate) fn mouths(&self, player: PlayerId) -> impl Iterator<Item = &Structure> {
        let all = self.structures.iter();
        all.filter(move |s| s.owner == player && s.finished && self.tunnel(s.kind).is_some())
    }

    /// The place in front of a mouth, and the way it opens.
    fn doorstep(&self, s: &Structure) -> (Vec2, Vec2) {
        let door = s.site.door(self.data.structure(s.kind));
        door.unwrap_or((s.site.at, s.site.facing))
    }

    fn nearest_mouth(
        &self,
        player: PlayerId,
        at: Vec2,
        but: Option<StructureId>,
    ) -> Option<&Structure> {
        let all = self.mouths(player).filter(|s| Some(s.id) != but);
        all.min_by_key(|s| ((self.doorstep(s).0 - at).length(), s.id))
    }

    /// Whether a unit can put up this kind of structure: tunnel mouths are for
    /// those who dig them, and everything else is for the others.
    pub(crate) fn puts_up(&self, unit: usize, kind: StructureKindId) -> bool {
        let def = self.data.unit(self.units[unit].kind);
        def.can_build && def.digs_tunnels.0 == self.tunnel(kind).is_some()
    }

    /// The mouth that a unit is at, but for one, if it is told something now or
    /// after its orders. Whoever is below is at none. Nothing if that is all of them.
    fn mouth_near(
        &self,
        unit: usize,
        after: bool,
        but: Option<StructureId>,
    ) -> Option<StructureId> {
        let from = if after || !self.has_people_below(unit) {
            self.position(unit, after)
        } else {
            let members = self.units[unit].members.iter();
            let mut members = members.map(|&m| &self.entities[self.index_of(m)]);
            members.find(|e| !e.is_below())?.pos
        };
        let mouth = self.nearest_mouth(self.units[unit].owner, from, but);
        mouth.map(|s| s.id)
    }

    fn has_people_below(&self, unit: usize) -> bool {
        let mut members = self.units[unit].members.iter();
        members.any(|&m| self.entities[self.index_of(m)].is_below())
    }

    /// Lets those of a unit who are below go to this mouth from where they are.
    fn turn_below(&mut self, unit: usize, exit: StructureId) {
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[e];
            if me.is_below() && me.berth.is_some_and(|b| b.structure != exit) {
                self.send_below(e, exit, |tunnel| tunnel.passes);
            }
        }
    }

    /// Sends units through the tunnels, to the mouth that was named. If most of
    /// them are at that one already, they go in there and come out at the newest
    /// of the others. Those who are below turn to where they are to come out.
    pub(super) fn order_through(
        &mut self,
        units: &[usize],
        named: StructureId,
        queue: bool,
    ) -> bool {
        let mut units = units.to_vec();
        units.retain(|&i| self.data.unit(self.units[i].kind).uses_tunnels.0);
        let Some(&first) = units.first() else {
            return false;
        };
        let player = self.units[first].owner;
        let later = |w: &World, i: usize| queue && !w.units[i].orders.is_empty();
        let entry_of = |w: &World, i: usize, but| w.mouth_near(i, later(w, i), but);
        let is_there = |&&i: &&usize| entry_of(self, i, None) == Some(named);
        let there = units.iter().filter(is_there).count();
        let exit = if there * 2 > units.len() {
            let others = self.mouths(player).filter(|s| s.id != named);
            others.max_by_key(|s| s.id)
        } else {
            self.mouths(player).find(|s| s.id == named)
        };
        let Some(exit) = exit.filter(|_| self.mouths(player).count() > 1) else {
            return false;
        };
        let (id, to) = (exit.id, self.gathers_before(exit, units.len()));
        let offsets = self.formation(&units, to, None, |i| self.position(i, queue));
        for &i in &units {
            if !later(self, i) {
                self.turn_below(i, id);
            }
        }
        // Those who are there already, or below, only join the others.
        let (walk, pass): (Vec<usize>, Vec<usize>) = units
            .iter()
            .partition(|&&i| entry_of(self, i, None).is_none_or(|entry| entry == id));
        let entries: Vec<Option<StructureId>> = (0..self.units.len())
            .map(|i| {
                pass.contains(&i)
                    .then(|| entry_of(self, i, Some(id)))
                    .flatten()
            })
            .collect();
        self.give(&walk, queue, |i| gather(to, offsets[i]));
        self.give(&pass, queue, |i| Order::Pass {
            entry: entries[i].unwrap_or(id),
            exit: id,
            to,
            offset: offsets[i],
        });
        true
    }

    /// The mouth of a player at a place, if one stands there.
    pub(super) fn mouth_at(&self, player: PlayerId, at: Vec2) -> Option<StructureId> {
        let on = |s: &&Structure| {
            s.site.distance(self.data.structure(s.kind), at) < Fx::from_cm(AT_MOUTH_CM)
        };
        self.mouths(player).find(on).map(|s| s.id)
    }

    /// Where so many units gather who come out of a mouth.
    fn gathers_before(&self, mouth: &Structure, units: usize) -> Vec2 {
        let more = GATHER_MORE_CM * units.min(100) as i32;
        let away = Fx::from_cm((GATHER_CM + more).min(GATHER_MOST_CM));
        let (door, way) = self.doorstep(mouth);
        self.clamp_to_map(door + way * away)
    }

    /// The mouth that a unit goes down at to open another one from below. Nothing
    /// if there is none that is nearer to it than the place.
    pub(super) fn way_down(&self, unit: usize, site: StructureId) -> Option<&Structure> {
        let there = self.structure(site)?;
        if there.finished || !self.puts_up(unit, there.kind) || !self.is_mouth(site) {
            return None;
        }
        let from = self.position(unit, false);
        let mouth = self.nearest_mouth(self.units[unit].owner, from, None)?;
        let away = |s: &Structure| (self.doorstep(s).0 - from).length();
        (away(mouth) < away(there)).then_some(mouth)
    }

    /// Where the way through the tunnels begins for a unit that has been told to
    /// take it, or to open a new mouth.
    pub(super) fn goes_down_at(&self, unit: usize) -> Option<Vec2> {
        let mouth = match *self.units[unit].orders.front()? {
            Order::Pass { entry, .. } => self.structure(entry)?,
            Order::Build { structure, .. } => self.way_down(unit, structure)?,
            _ => return None,
        };
        Some(self.doorstep(mouth).0)
    }

    /// Whether somebody is below the place where they are to open a mouth.
    pub(super) fn opens(&self, e: &Entity, site: StructureId) -> bool {
        let there = |passage: Passage| passage.until <= self.tick;
        e.passage.0.is_some_and(there) && e.berth.is_some_and(|b| b.structure == site)
    }

    /// One tick for everybody who goes in, is below or comes out.
    pub(super) fn use_tunnels(&mut self) {
        let digs = |w: &World| {
            w.data
                .structures()
                .iter()
                .any(|kind| kind.tunnel.0.is_some())
        };
        if !digs(self) {
            return;
        }
        for unit in 0..self.units.len() {
            self.look_for_other_ways(unit);
            self.go_down(unit);
        }
        self.go_on_below();
    }

    /// Whether somebody who is below can come out where they are going to.
    fn is_shut(&self, unit: usize, exit: StructureId) -> bool {
        let opens = matches!(self.units[unit].orders.front(),
            Some(&Order::Build { structure, .. }) if structure == exit);
        self.structure(exit).is_none_or(|s| !s.finished && !opens)
    }

    /// Sends those whose mouth has fallen, or who are not to open it any more, to
    /// the nearest one that there is. Without any they go on, and dig themselves
    /// out.
    fn look_for_other_ways(&mut self, unit: usize) {
        let mut turned: Option<(Vec2, Option<StructureId>)> = None;
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[e];
            let (Some(passage), Some(berth)) = (me.passage.0, me.berth) else {
                continue;
            };
            if !self.is_shut(unit, berth.structure) {
                continue;
            }
            let (from, player) = (me.pos, self.units[unit].owner);
            let other = self.nearest_mouth(player, from, None).map(|s| s.id);
            if let Some(other) = other {
                self.send_below(e, other, |tunnel| tunnel.passes);
            }
            turned = turned.or(Some((passage.to, other)));
        }
        let shut_out = matches!(self.units[unit].orders.front(),
            Some(&Order::Pass { exit, .. }) if self.is_shut(unit, exit));
        let Some((before, other)) = turned else {
            if shut_out {
                // Nobody has gone in yet.
                self.units[unit].orders.pop_front();
                self.begin_orders(&[unit]);
            }
            return;
        };
        // They were to gather there, and now do so where they come out.
        let near = |to: Vec2| (to - before).length() <= Fx::from_cm(GATHER_MOST_CM + 100);
        let offset = match self.units[unit].orders.front() {
            Some(&Order::Pass { offset, .. }) if shut_out => offset,
            Some(&Order::Move {
                to,
                offset,
                attack: true,
                ..
            }) if near(to) => offset,
            _ => return,
        };
        let other = other.and_then(|id| self.structure(id));
        let to = other.map_or(before, |s| self.gathers_before(s, 1));
        if shut_out || other.is_some() {
            self.units[unit].orders[0] = gather(to, offset);
            self.begin_orders(&[unit]);
        }
    }

    /// Those who have been told to go in and are at the mouth. Once all of them are
    /// below, they are on their way to where they gather.
    fn go_down(&mut self, unit: usize) {
        let (exit, passes) = match self.units[unit].orders.front() {
            Some(&Order::Pass { exit, .. }) => (exit, true),
            Some(&Order::Build { structure, .. }) if self.is_mouth(structure) => (structure, false),
            _ => return,
        };
        if let Some(&Order::Pass { entry, .. }) = self.units[unit].orders.front()
            && self.is_shut(unit, entry)
        {
            let from = self.position(unit, false);
            let other = self.nearest_mouth(self.units[unit].owner, from, Some(exit));
            match other.map(|s| s.id) {
                Some(other) => {
                    if let Some(Order::Pass { entry, .. }) = self.units[unit].orders.front_mut() {
                        *entry = other;
                    }
                }
                None => {
                    self.units[unit].orders.pop_front();
                }
            }
            self.begin_orders(&[unit]);
            return;
        }
        let mouth = match self.units[unit].orders.front() {
            Some(&Order::Pass { entry, .. }) => Some(entry),
            _ => self.way_down(unit, exit).map(|s| s.id),
        };
        let at = mouth.and_then(|id| self.structures.iter().position(|s| s.id == id));
        let Some(at) = at else { return };
        let (door, _) = self.doorstep(&self.structures[at]);
        if passes {
            // Some may still be on their way to another one.
            self.turn_below(unit, exit);
        }
        let its_turn = !passes || self.has_its_turn(unit, door);
        let mut left = 0;
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let me = &self.entities[e];
            if me.berth.is_some() || me.is_left_behind() {
                continue;
            }
            left += 1;
            let reach = self.radius_of(e) + Fx::from_cm(AT_DOOR_CM);
            let away = (me.pos - door).length();
            if !its_turn && away < Fx::from_cm(WAITS_CM) {
                if me.goal.is_some() {
                    self.entities[e].head_for(None);
                }
            } else if away > reach {
                let lost = me.goal.is_none() && !self.units[unit].halted;
                if lost && (self.tick + me.id.0).is_multiple_of(AGAIN_TICKS) {
                    self.entities[e].head_for(Some(door));
                }
            } else if self.tick >= self.structures[at].door_from {
                self.structures[at].door_from = self.tick + DOOR_TICKS;
                self.send_below(e, exit, |tunnel| match passes {
                    true => tunnel.passes,
                    false => tunnel.digs,
                });
                left -= 1;
            }
        }
        if let (true, 0, Some(&Order::Pass { to, offset, .. })) =
            (passes, left, self.units[unit].orders.front())
        {
            self.units[unit].orders[0] = gather(to, offset);
            self.begin_orders(&[unit]);
        }
    }

    /// Units go in one after another, so that each comes out together. The one that
    /// has begun is first, and then the nearest.
    fn has_its_turn(&self, unit: usize, door: Vec2) -> bool {
        let entry_of = |i: usize| match self.units[i].orders.front() {
            Some(&Order::Pass { entry, .. }) => Some(entry),
            _ => None,
        };
        let outside = |i: usize| {
            let members = self.units[i].members.iter();
            let members = members.map(|&m| &self.entities[self.index_of(m)]);
            members
                .filter(|e| e.berth.is_none() && !e.is_left_behind())
                .count()
        };
        let rank = |i: usize| {
            let begun = outside(i) < self.units[i].members.len();
            let away = self.leader(i).map(|e| (e.pos - door).length());
            (!begun, away, i)
        };
        let (entry, own) = (entry_of(unit), rank(unit));
        let others = (0..self.units.len()).filter(|&i| i != unit && entry_of(i) == entry);
        others
            .filter(|&i| rank(i) < own)
            .map(outside)
            .sum::<usize>()
            < AT_ONCE
    }

    /// Somebody goes from where they are to a mouth, below the ground.
    fn send_below(&mut self, e: usize, exit: StructureId, speed: impl Fn(Tunnel) -> Fx) {
        let Some(s) = self.structure(exit) else {
            return;
        };
        let Some(tunnel) = self.tunnel(s.kind) else {
            return;
        };
        let (to, facing) = self.doorstep(s);
        let from = self.entities[e].pos;
        let ticks = ((to - from).length() / speed(tunnel)).to_cm() / 100;
        let me = &mut self.entities[e];
        me.passage = Added(Some(Passage {
            from,
            to,
            began: self.tick,
            until: self.tick + 1 + ticks.max(0) as u32,
        }));
        me.berth = Some(Berth {
            structure: exit,
            port: Added(None),
        });
        me.facing = (to - from).with_length(Fx::from_int(1));
        if me.facing == Vec2::ZERO {
            me.facing = facing;
        }
        (me.velocity, me.climbing) = (Vec2::ZERO, 0);
        (me.target, me.burst, me.building) = (None, 0, false);
    }

    fn go_on_below(&mut self) {
        for e in 0..self.entities.len() {
            let me = &self.entities[e];
            let (Some(passage), Some(berth)) = (me.passage.0, me.berth) else {
                continue;
            };
            let pos = passage.at(self.tick);
            self.entities[e].pos = pos;
            if self.tick < passage.until {
                continue;
            }
            let exit = self.structures.iter().position(|s| s.id == berth.structure);
            let unit = usize::from(self.entities[e].unit.0);
            let passes = matches!(self.units[unit].orders.front(), Some(Order::Pass { .. }));
            match exit.map(|at| &self.structures[at]) {
                // They wait for the last of their unit to go in.
                Some(s) if s.finished && passes => {}
                Some(s) if s.finished => {
                    let (at, facing) = (s.door_from, self.doorstep(s).1);
                    if self.tick >= at {
                        self.structures[exit.unwrap_or(0)].door_from = self.tick + DOOR_TICKS;
                        self.come_up(e, facing);
                    }
                }
                // Somebody opens it.
                Some(_) if !self.is_shut(unit, berth.structure) => {}
                _ if self.tick.is_multiple_of(DOOR_TICKS) => {
                    let facing = self.entities[e].facing;
                    self.come_up(e, facing);
                    // The next one has to wait for its turn.
                    return;
                }
                _ => {}
            }
        }
    }

    fn come_up(&mut self, e: usize, facing: Vec2) {
        let at = self.entities[e].pos;
        let grid = self.grid_of(&self.entities[e]);
        let open = |cell| grid.fits(cell) && !grid.trapped(cell);
        let there = grid.cell_at(at);
        let place = match open(there) {
            true => at,
            false => grid
                .nearest(at, grid.size(), open)
                .map_or(at, |cell| grid.centre(cell)),
        };
        // Nobody stays right in front of the mouth, where the next one comes out.
        let id = self.entities[e].id.0 as i32;
        let (on, aside) = (400 + id % 3 * 150, (id % 5 - 2) * 150);
        let away = place + facing * Fx::from_cm(on) + facing.right() * Fx::from_cm(aside);
        let away = grid.nearest(self.clamp_to_map(away), 8, open);
        let away = away.map(|cell| grid.centre(cell));
        let me = &mut self.entities[e];
        (me.berth, me.passage) = (None, Added(None));
        (me.pos, me.facing) = (place, facing);
        if me.goal.is_none() {
            me.head_for(away);
        }
    }
}

/// Goes to where a group gathers after it has come out, ready to fight.
fn gather(to: Vec2, offset: Vec2) -> Order {
    Order::Move {
        to,
        offset,
        attack: true,
        facing: Added(None),
        group: Added(None),
        patrol: Added(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, UnitId};
    use crate::data::GameData;
    use crate::structure::Site;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::testing::matches;
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    const ME: PlayerId = PlayerId(0);

    /// The same data, but the beasts use tunnels, and a badger digs them.
    fn data() -> GameData {
        GameData::from_json(&matches::with_tunnels(DATA)).unwrap()
    }

    fn ground() -> World {
        let mut w = World::new(data(), Terrain::flat(128), 1);
        w.declare_truce();
        w
    }

    /// A finished mouth that opens to the north.
    fn hole_of(w: &mut World, player: u8, at: [i32; 2]) -> StructureId {
        let kind = w.data().find_structure("hole").unwrap();
        let site = Site::new(Vec2::from_cm(at), Vec2::from_cm([at[0], 0]));
        w.place_structure(PlayerId(player), kind, site).unwrap()
    }

    fn hole(w: &mut World, at: [i32; 2]) -> StructureId {
        hole_of(w, 0, at)
    }

    fn enter_all(w: &mut World, units: &[UnitId], structure: StructureId, queue: bool) -> bool {
        let action = Action::Enter {
            units: units.to_vec(),
            structure,
            queue,
        };
        w.apply(ME, &action)
    }

    fn dig(w: &mut World, unit: UnitId, kind: &str, at_cm: [i32; 2]) -> bool {
        let action = Action::Build {
            units: vec![unit],
            kind: String::from(kind),
            at_cm,
            towards_cm: [at_cm[0], 0],
            queue: false,
        };
        w.apply(ME, &action)
    }

    fn people(w: &World, unit: UnitId) -> Vec<&Entity> {
        let all = w.entities().iter();
        all.filter(|e| e.unit == unit).collect()
    }

    fn below(w: &World, unit: UnitId) -> usize {
        let people = people(w, unit).into_iter();
        people.filter(|e| e.is_below()).count()
    }

    /// Whether everybody is above the ground and close to a place.
    fn all_near(w: &World, unit: UnitId, at: [i32; 2], metres: i32) -> bool {
        let near = |e: &&Entity| {
            !e.is_below() && (e.pos - Vec2::from_cm(at)).length() < Fx::from_int(metres)
        };
        people(w, unit).iter().all(near)
    }

    fn is_open(w: &World, at: [i32; 2]) -> bool {
        let there = |s: &&Structure| s.site.at == Vec2::from_cm(at);
        w.structures()
            .iter()
            .find(there)
            .is_some_and(|s| s.finished)
    }

    #[test]
    fn whoever_goes_in_at_one_mouth_comes_out_at_the_other() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_500, 9_000]);
        assert!(enter(&mut w, 0, pack, far));
        let first = until(&mut w, 200, |w| below(w, pack) > 0);
        assert!(below(&w, pack) < 3, "one after another");
        until(&mut w, 60, |w| below(w, pack) == 6);
        until(&mut w, 400, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 2_000], 14));
        // It is 114 m there, and above the ground they do 8 m in a second.
        assert!(first < 60);
    }

    #[test]
    fn below_they_go_straight_and_faster_whatever_is_above_them() {
        let mut w = ground();
        for x in 0..128 {
            w.terrain.build_wall(x, 64, 500);
        }
        hole(&mut w, [6_000, 10_000]);
        let far = hole(&mut w, [6_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [6_000, 9_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 200, |w| below(w, pack) == 6);
        let took = until(&mut w, 200, |w| below(w, pack) < 6);
        // 117 for the first, who went in some ticks before the last.
        assert!((85..105).contains(&took), "{took} ticks for 70 m");
        until(&mut w, 200, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [6_000, 2_000], 14));
        // And there they can go on, though no way leads there from where they were.
        go(&mut w, 0, pack, [9_000, 2_000], false);
        until(&mut w, 200, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [9_000, 2_000], 6));
    }

    #[test]
    fn at_the_mouth_where_they_are_they_go_in_and_come_out_at_the_newest() {
        let mut w = ground();
        let here = hole(&mut w, [2_000, 10_000]);
        hole(&mut w, [6_000, 3_000]);
        hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
        assert!(enter(&mut w, 0, pack, here));
        until(&mut w, 600, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 2_000], 14));
    }

    #[test]
    fn a_group_goes_the_way_of_most_and_whoever_is_there_already_walks() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let packs = [[2_000, 9_000], [3_500, 9_000], [9_500, 2_000]]
            .map(|at| spawn(&mut w, 0, "beasts", at));
        assert!(enter_all(&mut w, &packs, far, false));
        let mut ever = 0;
        for _ in 0..700 {
            w.step();
            ever = ever.max(below(&w, packs[2]));
        }
        assert_eq!(ever, 0);
        for pack in packs {
            assert!(w.unit_is_idle(pack));
            assert!(all_near(&w, pack, [11_000, 1_800], 22));
        }
    }

    #[test]
    fn it_takes_two_mouths_of_their_own_and_a_kind_that_uses_them() {
        let mut w = ground();
        let one = hole(&mut w, [2_000, 10_000]);
        let theirs = hole_of(&mut w, 1, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
        let squad = spawn(&mut w, 0, "squad", [4_000, 9_000]);
        assert!(!enter(&mut w, 0, pack, one));
        assert!(!enter(&mut w, 0, pack, theirs));
        let two = hole(&mut w, [6_000, 3_000]);
        assert!(!enter(&mut w, 0, squad, two));
        assert!(w.unit_is_idle(squad));
        assert!(enter(&mut w, 0, pack, two));
    }

    #[test]
    fn nobody_sees_or_hits_them_below_and_they_do_neither() {
        let mut w = World::new(data(), Terrain::flat(128), 1);
        w.raise_fog();
        hole(&mut w, [2_000, 6_000]);
        let far = hole(&mut w, [12_000, 6_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 5_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 300, |w| below(w, pack) == 6);
        run(&mut w, 10);
        // Right above them, half way there.
        let guns = spawn(&mut w, 1, "gunners", [7_000, 5_800]);
        let mut passed = false;
        while below(&w, pack) == 6 {
            assert!(!w.sees_unit(PlayerId(1), pack) && !w.sees_unit(ME, guns));
            let all = w.entities().iter();
            assert!(all.clone().all(|e| e.target.is_none()), "nobody shoots");
            let under = |e: &Entity| (e.pos - Vec2::from_cm([7_000, 5_800])).length();
            passed |= all
                .filter(|e| e.unit == pack)
                .any(|e| under(e) < Fx::from_int(4));
            w.step();
        }
        assert!(passed);
        assert_eq!((alive(&w, pack), alive(&w, guns)), (6, 3));
    }

    #[test]
    fn if_the_mouth_falls_they_come_out_of_another_one() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        hole(&mut w, [11_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 300, |w| below(w, pack) == 6);
        run(&mut w, 120);
        w.strike_structures(&[(far, 1_000)]);
        assert_eq!(alive(&w, pack), 6);
        assert!(people(&w, pack).iter().all(|e| e.health == 60), "unhurt");
        until(&mut w, 500, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 9_000], 14));
    }

    #[test]
    fn with_no_mouth_left_they_dig_themselves_out_where_it_was() {
        let mut w = ground();
        let near = hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 300, |w| below(w, pack) == 6);
        run(&mut w, 40);
        w.strike_structures(&[(near, 1_000), (far, 1_000)]);
        until(&mut w, 500, |w| below(w, pack) == 0);
        until(&mut w, 300, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 2_500], 14));
        go(&mut w, 0, pack, [6_000, 6_000], false);
        until(&mut w, 300, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [6_000, 6_000], 6));
    }

    #[test]
    fn whoever_has_not_gone_in_yet_stays_if_there_is_no_way_out_any_more() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 6_000]);
        assert!(enter(&mut w, 0, pack, far));
        run(&mut w, 10);
        w.strike_structures(&[(far, 1_000)]);
        until(&mut w, 40, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [2_000, 7_000], 20));
    }

    #[test]
    fn those_below_obey_a_new_order_once_they_are_out() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 300, |w| below(w, pack) == 6);
        go(&mut w, 0, pack, [11_000, 7_000], false);
        until(&mut w, 600, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 7_000], 6));
    }

    /// Two mouths far from each other, and packs at the first that are sent to the
    /// second, until so many of the last pack are below.
    fn on_their_way(packs: usize, gone: usize) -> (World, [StructureId; 2], Vec<UnitId>) {
        let mut w = ground();
        let near = hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let at = [
            [2_000, 9_000],
            [3_500, 9_000],
            [2_000, 7_800],
            [3_500, 7_800],
        ];
        let packs: Vec<UnitId> = at[..packs]
            .iter()
            .map(|&at| spawn(&mut w, 0, "beasts", at))
            .collect();
        assert!(enter_all(&mut w, &packs, far, false));
        until(&mut w, 500, |w| {
            packs.iter().all(|&pack| below(w, pack) >= gone)
        });
        (w, [near, far], packs)
    }

    fn all_arrive(w: &mut World, packs: &[UnitId], at: [i32; 2]) {
        until(w, 900, |w| packs.iter().all(|&pack| w.unit_is_idle(pack)));
        for &pack in packs {
            assert!(all_near(w, pack, at, 22), "{pack:?}");
        }
    }

    #[test]
    fn a_second_click_on_the_same_mouth_changes_nothing() {
        for (count, gone) in [(1, 6), (1, 3), (4, 1)] {
            let (mut w, [_, far], packs) = on_their_way(count, gone);
            assert!(enter_all(&mut w, &packs, far, false));
            all_arrive(&mut w, &packs, [11_000, 1_800]);
        }
    }

    #[test]
    fn a_second_click_on_the_mouth_where_they_go_in_changes_nothing() {
        let (mut w, [near, _], packs) = on_their_way(1, 3);
        assert!(enter_all(&mut w, &packs, near, false));
        all_arrive(&mut w, &packs, [11_000, 1_800]);
    }

    #[test]
    fn those_below_can_be_called_back() {
        let (mut w, [near, _], packs) = on_their_way(1, 6);
        run(&mut w, 40);
        assert!(enter_all(&mut w, &packs, near, false));
        let took = until(&mut w, 200, |w| below(w, packs[0]) < 6);
        assert!(took < 100, "they turn round at once: {took}");
        all_arrive(&mut w, &packs, [2_000, 8_800]);
    }

    #[test]
    fn those_below_can_be_sent_to_a_third_mouth_where_no_way_leads() {
        for queue in [false, true] {
            let mut w = ground();
            for x in 0..128 {
                w.terrain.build_wall(x, 64, 500);
            }
            hole(&mut w, [2_000, 10_000]);
            let second = hole(&mut w, [11_000, 10_000]);
            let third = hole(&mut w, [6_000, 3_000]);
            let pack = spawn(&mut w, 0, "beasts", [2_000, 9_000]);
            assert!(enter(&mut w, 0, pack, second));
            until(&mut w, 300, |w| below(w, pack) == 6);
            assert!(enter_all(&mut w, &[pack], third, queue));
            all_arrive(&mut w, &[pack], [6_000, 1_800]);
        }
    }

    #[test]
    fn those_below_are_at_no_point_above_them() {
        let data = matches::with_tunnels(&matches::data_with(""));
        let data = GameData::from_json(&data).unwrap();
        let mut w = matches::scenario().build(&data, 1).unwrap();
        w.declare_truce();
        hole(&mut w, [6_400, 6_400]);
        let far = hole(&mut w, [12_000, 6_400]);
        spawn(&mut w, 1, "squad", [9_800, 6_400]);
        let pack = spawn(&mut w, 0, "beasts", [6_400, 5_500]);
        assert!(enter(&mut w, 0, pack, far));
        let (mut under, mut before) = (false, 0);
        while below(&w, pack) > 0 || before == 0 {
            w.step();
            before = before.max(below(&w, pack));
            let point = &w.skirmish().unwrap().points()[1];
            under |= people(&w, pack)
                .iter()
                .any(|e| e.is_below() && (e.pos - point.at).length() < Fx::from_int(4));
            assert!(!point.fought_over);
            assert!(w.tick() < 500);
        }
        assert!(under);
    }

    #[test]
    fn whoever_watches_a_mouth_does_not_learn_where_it_leads() {
        let mut w = World::new(data(), Terrain::flat(128), 1);
        w.declare_truce();
        w.raise_fog();
        hole(&mut w, [6_000, 10_000]);
        let far = hole(&mut w, [6_000, 1_000]);
        let pack = spawn(&mut w, 0, "beasts", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [8_500, 9_500]);
        assert!(enter(&mut w, 0, pack, far));
        let mut seen = false;
        while below(&w, pack) < 6 {
            seen |= w.sees_unit(PlayerId(1), pack);
            w.step();
            for e in people(&w, pack).iter().filter(|e| e.is_below()) {
                assert!(!w.is_seen(PlayerId(1), e));
            }
            assert!(w.tick() < 300);
        }
        assert!(seen);
        for lost in w.lost(PlayerId(1)) {
            assert!((lost.at - Vec2::from_cm([6_000, 9_800])).length() < Fx::from_int(4));
        }
    }

    #[test]
    fn a_mouth_does_not_say_how_many_are_coming() {
        let (w, [_, far], _) = on_their_way(1, 6);
        let mouth = w.structure(far).unwrap();
        assert_eq!(crate::query::write_structure(&w, mouth)[10], 0);
    }

    #[test]
    fn a_later_order_waits_for_the_tunnel() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 3_000]);
        let pack = spawn(&mut w, 0, "beasts", [6_000, 9_000]);
        go(&mut w, 0, pack, [2_000, 7_000], false);
        assert!(enter_all(&mut w, &[pack], far, true));
        let action = Action::Move {
            units: vec![pack],
            to_cm: [11_000, 8_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(ME, &action));
        until(&mut w, 400, |w| below(w, pack) == 6);
        until(&mut w, 600, |w| w.unit_is_idle(pack));
        assert!(all_near(&w, pack, [11_000, 8_000], 6));
    }

    #[test]
    fn the_first_mouth_is_dug_from_above_and_the_next_one_from_below() {
        let mut w = ground();
        let badger = spawn(&mut w, 0, "badger", [2_000, 9_000]);
        assert!(dig(&mut w, badger, "hole", [2_000, 10_000]));
        let mut ever = 0;
        while !is_open(&w, [2_000, 10_000]) {
            ever = ever.max(below(&w, badger));
            w.step();
            assert!(w.tick() < 400);
        }
        assert_eq!(ever, 0);
        until(&mut w, 20, |w| w.unit_is_idle(badger));

        assert!(dig(&mut w, badger, "hole", [11_000, 3_000]));
        until(&mut w, 100, |w| below(w, badger) == 1);
        let health = |w: &World| w.structures()[1].health;
        // 114 m at 6 m in a second.
        let took = until(&mut w, 500, |w| health(w) > Fx::ZERO);
        assert!((340..400).contains(&took), "{took}");
        let took = until(&mut w, 200, |w| is_open(w, [11_000, 3_000]));
        assert!((95..105).contains(&took), "5 seconds of work: {took}");
        until(&mut w, 40, |w| {
            w.unit_is_idle(badger) && below(w, badger) == 0
        });
        assert!(all_near(&w, badger, [11_000, 2_500], 8));
    }

    #[test]
    fn a_place_nearer_than_the_mouth_is_dug_from_above() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let badger = spawn(&mut w, 0, "badger", [10_000, 4_000]);
        assert!(dig(&mut w, badger, "hole", [11_000, 3_000]));
        for _ in 0..300 {
            w.step();
            assert_eq!(below(&w, badger), 0);
        }
        assert!(is_open(&w, [11_000, 3_000]));
    }

    #[test]
    fn if_the_new_mouth_is_shot_to_pieces_the_digger_turns_back() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let badger = spawn(&mut w, 0, "badger", [2_000, 9_000]);
        assert!(dig(&mut w, badger, "hole", [8_000, 10_000]));
        until(&mut w, 500, |w| w.structures()[1].health > Fx::from_int(50));
        let site = w.structures()[1].id;
        w.structures.retain(|s| s.id != site);
        run(&mut w, 5);
        assert_eq!((below(&w, badger), alive(&w, badger)), (1, 1));
        until(&mut w, 300, |w| below(w, badger) == 0);
        assert!(all_near(&w, badger, [2_000, 9_500], 8));
        assert!(w.unit_is_idle(badger));
    }

    #[test]
    fn a_digger_who_is_called_off_below_comes_back_out() {
        let mut w = ground();
        hole(&mut w, [2_000, 10_000]);
        let badger = spawn(&mut w, 0, "badger", [2_000, 9_000]);
        assert!(dig(&mut w, badger, "hole", [11_000, 10_000]));
        until(&mut w, 100, |w| below(w, badger) == 1);
        run(&mut w, 100);
        go(&mut w, 0, badger, [2_000, 6_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(badger));
        assert!(all_near(&w, badger, [2_000, 6_000], 3));
        assert!(!is_open(&w, [11_000, 10_000]));
    }

    #[test]
    fn diggers_build_mouths_and_others_build_the_rest() {
        let mut w = ground();
        let badger = spawn(&mut w, 0, "badger", [2_000, 9_000]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 9_000]);
        assert!(!dig(&mut w, badger, "hut", [2_000, 6_000]));
        assert!(!dig(&mut w, sappers, "hole", [6_000, 6_000]));
        assert!(dig(&mut w, badger, "hole", [2_000, 6_000]));
        assert!(dig(&mut w, sappers, "hut", [6_000, 6_000]));
        let site = w.structures()[0].id;
        let resume = Action::ResumeBuilding {
            units: vec![sappers],
            structure: site,
            queue: false,
        };
        assert!(!w.apply(ME, &resume));
    }

    #[test]
    fn new_units_go_through_if_they_are_sent_to_a_mouth() {
        let data = matches::with_tunnels(&matches::data_with(""));
        let data = GameData::from_json(&data).unwrap();
        let scenario = matches::scenario_of("pack", "diggers");
        let mut w = scenario.build(&data, 1).unwrap();
        w.declare_truce();
        let keep = matches::main_of(&w, ME);
        hole(&mut w, [4_000, 11_500]);
        hole(&mut w, [10_000, 4_000]);
        let rally = |at_cm| Action::Rally {
            structure: keep,
            at_cm: Some(at_cm),
        };
        assert!(w.apply(ME, &rally([10_100, 4_100])));
        assert!(matches::train(&mut w, ME, keep, "beasts"));
        let before = w.units().len();
        until(&mut w, 200, |w| w.units().len() == before + 2);
        let new = [before, before + 1].map(|i| w.units()[i].id);
        until(&mut w, 300, |w| new.iter().all(|&u| below(w, u) == 6));
        until(&mut w, 300, |w| new.iter().all(|&u| w.unit_is_idle(u)));
        assert!(new.iter().all(|&u| all_near(&w, u, [10_000, 3_000], 14)));
        // Whoever does not fit through walks there.
        assert!(matches::train(&mut w, ME, keep, "mother"));
        until(&mut w, 200, |w| w.units().len() == before + 3);
        run(&mut w, 40);
        assert!(!w.unit_is_idle(w.units()[before + 2].id));
    }

    #[test]
    fn a_whole_swarm_gets_through_and_nobody_is_left() {
        let mut w = ground();
        hole(&mut w, [3_000, 10_000]);
        let far = hole(&mut w, [9_000, 4_000]);
        let packs: Vec<UnitId> = (0..12)
            .map(|i| {
                spawn(
                    &mut w,
                    0,
                    "beasts",
                    [1_500 + i % 4 * 900, 6_500 + i / 4 * 900],
                )
            })
            .collect();
        assert!(enter_all(&mut w, &packs, far, false));
        let took = until(&mut w, 1_200, |w| packs.iter().all(|&p| w.unit_is_idle(p)));
        // 72 of them, five in a second.
        assert!((400..700).contains(&took), "{took}");
        assert!(packs.iter().all(|&p| all_near(&w, p, [9_000, 2_500], 26)));
        assert!(w.entities().iter().all(|e| e.berth.is_none()));
    }

    #[test]
    fn those_who_come_up_among_enemies_fight_at_once() {
        let mut w = World::new(data(), Terrain::flat(128), 1);
        hole(&mut w, [2_000, 10_000]);
        let far = hole(&mut w, [11_000, 6_000]);
        let packs = [[2_000, 9_000], [3_500, 9_000]].map(|at| spawn(&mut w, 0, "beasts", at));
        assert!(enter_all(&mut w, &packs, far, false));
        until(&mut w, 400, |w| packs.iter().all(|&p| below(w, p) == 6));
        let guns = spawn(&mut w, 1, "gunners", [11_000, 4_800]);
        until(&mut w, 600, |w| alive(w, guns) == 0);
        assert!(packs.iter().map(|&p| alive(&w, p)).sum::<usize>() > 4);
        until(&mut w, 400, |w| packs.iter().all(|&p| w.unit_is_idle(p)));
        assert!(w.entities().iter().all(|e| e.berth.is_none()));
    }

    #[test]
    fn a_mine_above_them_does_not_go_off() {
        let mut w = World::new(data(), Terrain::flat(128), 1);
        hole(&mut w, [2_000, 6_000]);
        let far = hole(&mut w, [12_000, 6_000]);
        let layers = spawn(&mut w, 1, "sappers", [7_000, 9_000]);
        let line_cm = vec![[7_000, 5_000], [7_000, 7_000]];
        let mines = Action::LayMines {
            units: vec![layers],
            line_cm,
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &mines));
        until(&mut w, 3_000, |w| w.unit_is_idle(layers));
        w.declare_truce();
        let pack = spawn(&mut w, 0, "beasts", [2_000, 5_000]);
        assert!(enter(&mut w, 0, pack, far));
        until(&mut w, 900, |w| w.unit_is_idle(pack));
        assert_eq!(alive(&w, pack), 6);
        assert!(all_near(&w, pack, [12_000, 5_000], 14));
    }
}
