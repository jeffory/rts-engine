//! Who sees whom, and what each side remembers of enemies it has lost sight of.

use super::{Entity, EntityId, Event, World};
use crate::TICK_RATE;
use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::sight::{BESIDE, Eyes, Lay};
use crate::structure::StructureId;
use alloc::vec::Vec;

/// Everybody is looked for this often, in turns.
const LOOK_TICKS: u32 = 4;
/// Whoever was seen counts as seen for this long, so that nobody flickers who
/// walks along the edge of what somebody sees.
const LINGER_TICKS: u32 = 8;
/// How long a side remembers where an enemy was.
pub const MEMORY_TICKS: u32 = 30 * TICK_RATE as u32;
/// Whoever is shot at by somebody out of sight can tell the way it comes from
/// as one of these, going round from the east. Of length 1.
const WAYS: [(i32, i32); 16] = {
    const A: i32 = 25_080;
    const B: i32 = 46_341;
    const C: i32 = 60_547;
    const D: i32 = 65_536;
    [
        (D, 0),
        (C, A),
        (B, B),
        (A, C),
        (0, D),
        (-A, C),
        (-B, B),
        (-C, A),
        (-D, 0),
        (-C, -A),
        (-B, -B),
        (-A, -C),
        (0, -D),
        (A, -C),
        (B, -B),
        (C, -A),
    ]
};
/// Of members who are this close together, one looks out for all.
const TOGETHER: Fx = Fx::from_int(BESIDE);

/// What the sides know of each other, while they do not know everything.
#[derive(Clone, Hash, Debug)]
pub(super) struct Fog {
    /// How far each kind of unit sees. Those in the data are not hashed.
    sees: Vec<i32>,
    /// By player.
    sides: Vec<Side>,
}

#[derive(Clone, Hash, Debug)]
struct Side {
    player: PlayerId,
    /// By entity.
    seen: Vec<Seen>,
    /// By unit. Those in sight are among them.
    known: Vec<Known>,
}

#[derive(Clone, Hash, Debug)]
struct Seen {
    entity: EntityId,
    /// It counts as seen before this tick.
    until: u32,
}

/// Where an enemy unit was when it was last seen.
#[derive(Clone, Hash, Debug)]
pub struct Known {
    pub unit: UnitId,
    pub at: Vec2,
    /// The tick when that was.
    pub last: u32,
}

impl Fog {
    fn side(&self, player: PlayerId) -> Option<&Side> {
        self.sides.iter().find(|s| s.player == player)
    }
}

impl World {
    /// From now on each side only knows of the enemies that it sees.
    pub fn raise_fog(&mut self) {
        let sees = self.data.units().iter().map(|kind| kind.sees.0).collect();
        let sides = Vec::new();
        self.fog = Added(Some(Fog { sees, sides }));
        self.look_at_everybody();
    }

    pub fn lift_fog(&mut self) {
        self.fog = Added(None);
    }

    pub fn has_fog(&self) -> bool {
        self.fog.0.is_some()
    }

    /// Whether anybody on a player's side sees someone.
    pub fn is_seen(&self, by: PlayerId, e: &Entity) -> bool {
        let own = self.units[usize::from(e.unit.0)].owner == by;
        let Some(fog) = &self.fog.0 else {
            return own || !e.is_below();
        };
        let sees = |side: &Side| side.seen.binary_search_by_key(&e.id, |s| s.entity).is_ok();
        own || !e.is_below() && fog.side(by).is_some_and(sees)
    }

    /// Whether anybody on a player's side sees a member of a unit.
    pub fn sees_unit(&self, by: PlayerId, unit: UnitId) -> bool {
        let mut members = self.units[usize::from(unit.0)].members.iter();
        members.any(|&m| self.is_seen(by, &self.entities[self.index_of(m)]))
    }

    /// Where a unit is, as far as a player knows. Nothing if they do not, or if
    /// it is no more.
    pub(super) fn known_place(&self, by: PlayerId, unit: UnitId) -> Option<Vec2> {
        let Some(fog) = &self.fog.0 else {
            return self.place_of(unit);
        };
        if self.units[usize::from(unit.0)].owner == by {
            return self.place_of(unit);
        }
        let known = &fog.side(by)?.known;
        let known = &known[known.binary_search_by_key(&unit, |k| k.unit).ok()?];
        (!self.saw_the_last_of(known)).then_some(known.at)
    }

    /// The same for someone who may have died in the last tick.
    pub(crate) fn is_known(&self, by: PlayerId, id: EntityId) -> bool {
        if let Ok(at) = self.entities.binary_search_by_key(&id, |e| e.id) {
            return self.is_seen(by, &self.entities[at]);
        }
        let Some(fog) = &self.fog.0 else { return true };
        let own = |event: &Event| matches!(event, Event::Death { entity, owner, .. } if *entity == id && *owner == by.0);
        let side = fog.side(by);
        side.is_some_and(|side| side.seen.binary_search_by_key(&id, |s| s.entity).is_ok())
            || self.events.iter().any(own)
    }

    /// The cells of all enemies that a player sees.
    pub(crate) fn met(&self, by: PlayerId) -> impl Iterator<Item = [i32; 2]> {
        let met = self.entities.iter().filter(move |e| {
            e.berth.is_none()
                && self.units[usize::from(e.unit.0)].owner != by
                && self.is_seen(by, e)
        });
        met.map(|e| self.cell_of(e.pos))
    }

    /// Whether any of these see the ground at a place.
    pub(crate) fn is_looked_at(&self, eyes: &[Eyes], at: Vec2) -> bool {
        let (lay, [x, z]) = (self.lay(), self.cell_of(at));
        let head = lay.head_cm(x, z);
        eyes.iter().any(|eyes| lay.sees(eyes, x, z, head))
    }

    /// Tells a unit that it was shot at, if its side does not see by whom.
    pub(super) fn raise_alarm(&mut self, unit: usize, by: usize, from: Vec2) {
        if self.has_fog() && !self.sees_unit(self.units[unit].owner, self.units[by].id) {
            self.report_fire(unit, from);
        }
    }

    /// The same if a structure did it.
    pub(super) fn raise_alarm_from(&mut self, unit: usize, by: StructureId, from: Vec2) {
        let Some(at) = self.structure(by).map(|s| s.site.at) else {
            return;
        };
        if !self.sees_places(self.units[unit].owner, &[at])[0] {
            self.report_fire(unit, from);
        }
    }

    fn report_fire(&mut self, unit: usize, from: Vec2) {
        let unit = &self.units[unit];
        if let Some(&first) = unit.members.first() {
            let (unit, at) = (unit.id, self.entities[self.index_of(first)].pos);
            let way = roughly(from - at);
            self.events.push(Event::Alarm { unit, at, way });
        }
    }

    /// Where a player sees enemies, and where they saw those they have lost sight
    /// of.
    pub fn whereabouts(&self, of: PlayerId) -> Vec<Vec2> {
        let hostile =
            |e: &&Entity| self.units[usize::from(e.unit.0)].owner != of && self.is_seen(of, e);
        let seen = self.entities.iter().filter(hostile).map(|e| e.pos);
        seen.chain(self.lost(of).map(|k| k.at)).collect()
    }

    /// The enemies that a player has lost sight of.
    pub fn lost(&self, by: PlayerId) -> impl Iterator<Item = &Known> {
        let side = self.fog.0.as_ref().and_then(|fog| fog.side(by));
        let known = side.into_iter().flat_map(|side| &side.known);
        known.filter(move |k| !self.sees_unit(by, k.unit) && !self.saw_the_last_of(k))
    }

    /// Whether a unit was in sight as its last member fell.
    fn saw_the_last_of(&self, known: &Known) -> bool {
        self.units[usize::from(known.unit.0)].members.is_empty() && known.last + 1 >= self.tick
    }

    /// Those who look out for a player: everybody, except for those who stand
    /// right beside one of their own unit who does.
    pub(crate) fn lookouts(&self, player: PlayerId) -> Vec<Eyes> {
        let mut lookouts = Vec::new();
        for unit in self.units.iter().filter(|u| u.owner == player) {
            let mut looking: Vec<Vec2> = Vec::new();
            for &member in &unit.members {
                let e = &self.entities[self.index_of(member)];
                let far = self.data.unit(self.kind_of(e)).sees.0;
                if far == 0 || e.is_below() {
                    continue;
                }
                // From inside a structure they look out to all sides.
                let at = self.host_of(e).map_or(e.pos, |(s, _)| s.site.at);
                if looking.iter().all(|&p| (p - at).length() > TOGETHER) {
                    looking.push(at);
                    let ([x, z], cm) = (self.cell_of(at), self.eyes(e).1);
                    lookouts.push(Eyes { x, z, cm, far });
                }
            }
        }
        self.look_from_roofs(player, &mut lookouts);
        lookouts
    }

    pub(super) fn cell_of(&self, at: Vec2) -> [i32; 2] {
        let last = self.terrain.size() as i32 - 1;
        [at.x, at.z].map(|v| (v.raw() >> 16).clamp(0, last))
    }

    pub(crate) fn lay(&self) -> Lay<'_> {
        Lay {
            terrain: &self.terrain,
            cover: &self.cover,
            smoke: self.smoke_map(),
        }
    }

    /// Whether any of these see someone. That is a question of the ground they
    /// are on, unless they are taller than a person.
    fn see(&self, lookouts: &[Eyes], e: &Entity) -> bool {
        if e.is_below() {
            return false;
        }
        let lay = self.lay();
        let ([x, z], eyes_cm) = match self.host_of(e) {
            Some((s, _)) => (self.cell_of(s.site.at), 0),
            None => {
                let kind = self.data.unit(self.kind_of(e));
                (self.cell_of(e.pos), kind.eyes_cm)
            }
        };
        let eyes_cm = self.terrain.height_cm(x as usize, z as usize) + eyes_cm;
        let head = lay.head_cm(x, z).max(eyes_cm);
        lookouts.iter().any(|eyes| lay.sees(eyes, x, z, head))
    }

    /// Every side looks round, for some of its enemies in each tick.
    pub(super) fn look_around(&mut self) {
        self.look(false);
    }

    /// The same for all of them, for when a battle begins or somebody has just
    /// appeared.
    pub(super) fn look_at_everybody(&mut self) {
        self.look(true);
    }

    fn look(&mut self, everybody: bool) {
        let Some(mut fog) = self.fog.0.take() else {
            return;
        };
        for unit in &self.units {
            if let Err(at) = fog.sides.binary_search_by_key(&unit.owner, |s| s.player) {
                let side = Side {
                    player: unit.owner,
                    seen: Vec::new(),
                    known: Vec::new(),
                };
                fog.sides.insert(at, side);
            }
        }
        for side in &mut fog.sides {
            self.look_for(side, everybody);
        }
        self.fog = Added(Some(fog));
    }

    fn look_for(&self, side: &mut Side, everybody: bool) {
        let (now, lookouts) = (self.tick, self.lookouts(side.player));
        let is_due = |id: u32| everybody || (now + id).is_multiple_of(LOOK_TICKS);
        // Whoever goes into a tunnel is gone at once.
        let hostile =
            |e: &&Entity| self.units[usize::from(e.unit.0)].owner != side.player && !e.is_below();
        let mut before = side.seen.iter().peekable();
        let mut seen: Vec<Seen> = Vec::new();
        for e in self.entities.iter().filter(hostile) {
            while before.next_if(|s| s.entity < e.id).is_some() {}
            let mut until = before.next_if(|s| s.entity == e.id).map(|s| s.until);
            if is_due(e.id.0) && self.see(&lookouts, e) {
                until = Some(now + LINGER_TICKS);
            }
            if let Some(until) = until.filter(|&until| until > now) {
                let entity = e.id;
                seen.push(Seen { entity, until });
            }
        }
        let known = &mut side.known;
        let mut last = None;
        for Seen { entity, .. } in &seen {
            let e = &self.entities[self.index_of(*entity)];
            if last.replace(e.unit) == Some(e.unit) {
                continue;
            }
            let now = Known {
                unit: e.unit,
                at: e.pos,
                last: now,
            };
            match known.binary_search_by_key(&e.unit, |k| k.unit) {
                Ok(at) => known[at] = now,
                Err(at) => known.insert(at, now),
            }
        }
        known.retain(|k| {
            if k.last == now {
                return true;
            }
            now - k.last < MEMORY_TICKS
                && !self.saw_the_last_of(k)
                && !(is_due(k.unit.0.into()) && self.is_looked_at(&lookouts, k.at))
        });
        side.seen = seen;
    }
}

/// The nearest of the `WAYS`.
pub(crate) fn roughly(way: Vec2) -> Vec2 {
    let ways = WAYS.map(|(x, z)| Vec2::new(Fx::from_raw(x), Fx::from_raw(z)));
    let along = |w: &Vec2| w.dot(way);
    ways.into_iter().max_by_key(along).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::fx::Fx;
    use crate::hash::state_hash;
    use crate::terrain::Surface;
    use crate::testing::battle::*;
    use crate::world::{Event, Stage};
    use alloc::vec;
    use alloc::vec::Vec;

    const ME: PlayerId = PlayerId(0);
    const THEM: PlayerId = PlayerId(1);

    fn foggy() -> World {
        let mut w = field();
        w.raise_fog();
        w
    }

    /// Cuts the field in two, except for a gap in the east.
    fn wall(w: &mut World) {
        for x in 0..100 {
            for z in 62..64 {
                w.terrain.build_wall(x, z, 500);
            }
        }
    }

    fn attack(w: &mut World, player: PlayerId, unit: UnitId, target: UnitId) -> bool {
        let action = Action::Attack {
            units: vec![unit],
            target,
            queue: false,
        };
        w.apply(player, &action)
    }

    /// Whether a unit fires within this many ticks.
    fn fires(w: &mut World, unit: UnitId, ticks: u32) -> bool {
        let members = w.units()[usize::from(unit.0)].members.clone();
        (0..ticks).any(|_| {
            w.step();
            w.events().iter().any(|event| match event {
                Event::Shot { by, .. } | Event::Launch { by, .. } => members.contains(by),
                _ => false,
            })
        })
    }

    fn marks(w: &World, player: PlayerId) -> Vec<(UnitId, [i32; 2])> {
        w.lost(player).map(|k| (k.unit, k.at.to_cm())).collect()
    }

    #[test]
    fn someone_is_seen_from_as_far_as_the_kind_of_unit_sees() {
        // Squads see 65 m, tanks 50 m and trucks 90 m.
        for (kind, metres, seen) in [
            ("squad", 60, true),
            ("squad", 70, false),
            ("tank", 45, true),
            ("tank", 55, false),
            ("truck", 85, true),
            ("truck", 95, false),
        ] {
            let mut w = foggy();
            w.declare_truce();
            spawn(&mut w, 0, kind, [6_000, 1_000]);
            let there = spawn(&mut w, 1, "truck", [6_000, 1_000 + metres * 100]);
            run(&mut w, 5);
            assert_eq!(w.sees_unit(ME, there), seen, "{kind} at {metres} m");
            assert!(w.sees_unit(THEM, there), "it is their own");
        }
    }

    #[test]
    fn without_fog_everybody_is_seen() {
        let mut w = field();
        spawn(&mut w, 0, "squad", [6_000, 1_000]);
        let there = spawn(&mut w, 1, "squad", [6_000, 12_000]);
        run(&mut w, 5);
        assert!(w.sees_unit(ME, there));
        w.raise_fog();
        assert!(!w.sees_unit(ME, there));
        w.lift_fog();
        assert!(w.sees_unit(ME, there));
    }

    /// A gap among the places would tell that somebody is there.
    #[test]
    fn the_places_that_a_player_is_shown_do_not_give_away_who_is_hidden() {
        for hidden in [true, false] {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", [6_000, 1_000]);
            let to = [6_000, 11_000];
            let ask = |w: &World| -> Vec<Vec2> {
                let places = w.preview_move(ME, &[squad], Vec2::from_cm(to), None, false);
                places.iter().map(|p| p.at).collect()
            };
            let before = ask(&w);
            if hidden {
                w.raise_fog();
            }
            spawn(&mut w, 1, "squad", to);
            run(&mut w, 1);
            assert_eq!(ask(&w) == before, hidden);
        }
    }

    #[test]
    fn nobody_packs_up_in_a_hurry_for_an_enemy_they_do_not_know_of() {
        for (hidden, stage) in [(true, Stage::PackingUp), (false, Stage::Packed)] {
            let mut w = foggy();
            wall(&mut w);
            let unit = spawn(&mut w, 0, "gunners", [6_000, 5_900]);
            run(&mut w, 45);
            spawn(
                &mut w,
                1,
                "truck",
                [6_000, if hidden { 6_800 } else { 5_000 }],
            );
            run(&mut w, 5);
            go(&mut w, 0, unit, [6_000, 1_000], false);
            run(&mut w, 10);
            assert_eq!(w.gun_of(&w.entities()[0], 100).0, stage);
        }
    }

    #[test]
    fn only_a_sandbox_has_a_switch_for_the_fog() {
        let mut w = field();
        let fog = |w: &mut World, on: bool| w.apply(ME, &Action::Fog { on });
        assert!(!fog(&mut w, true));
        assert!(!w.has_fog());
        w.allow_sandbox();
        assert!(fog(&mut w, true));
        assert!(w.has_fog());
        assert!(fog(&mut w, false));
        assert!(!w.has_fog());
    }

    #[test]
    fn whoever_is_dropped_in_is_seen_at_once() {
        let mut w = foggy();
        w.allow_sandbox();
        spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let drop = |w: &mut World, at_cm: [i32; 2]| {
            let kind = "moles".into();
            assert!(w.apply(THEM, &Action::Spawn { kind, at_cm }));
            UnitId(w.units().len() as u16 - 1)
        };
        let near = drop(&mut w, [6_000, 8_000]);
        assert!(w.sees_unit(ME, near));
        let far = drop(&mut w, [6_000, 12_800]);
        assert!(!w.sees_unit(ME, far));
    }

    #[test]
    fn a_tank_fires_beyond_its_own_sight_only_if_somebody_spots_for_it() {
        let mut w = foggy();
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        spawn(&mut w, 1, "moles", [6_000, 7_600]);
        assert!(!fires(&mut w, tank, 200), "nobody sees them");
        // From the side, and too far away to be in the fight.
        spawn(&mut w, 0, "truck", [11_500, 7_600]);
        assert!(fires(&mut w, tank, 200));
    }

    #[test]
    fn nobody_fires_at_what_is_hidden_from_themselves_except_mortars() {
        let mut w = foggy();
        wall(&mut w);
        let (tank, mortars) = (
            spawn(&mut w, 0, "tank", [6_000, 3_500]),
            spawn(&mut w, 0, "mortars", [5_000, 3_500]),
        );
        let there = spawn(&mut w, 1, "moles", [6_000, 8_000]);
        assert!(!fires(&mut w, mortars, 200), "nobody sees them");
        spawn(&mut w, 0, "truck", [2_000, 8_500]);
        run(&mut w, 5);
        assert!(w.sees_unit(ME, there));
        let mut dark = w.clone();
        assert!(!fires(&mut dark, tank, 200));
        assert!(fires(&mut w, mortars, 200));
    }

    #[test]
    fn those_who_charge_do_not_smell_enemies_over_a_hill() {
        let target = |fog: bool| {
            let mut w = field();
            // Low enough to run over, and too high to look over.
            for (z, height) in [(62, 100), (63, 200), (64, 300), (65, 200), (66, 100)] {
                for x in 0..128 {
                    w.terrain.shape(x, z, height, Surface::Rock);
                }
            }
            if fog {
                w.raise_fog();
            }
            let pack = spawn(&mut w, 1, "beasts", [6_000, 5_600]);
            spawn(&mut w, 0, "moles", [6_000, 7_200]);
            run(&mut w, 11);
            let member = w.units()[usize::from(pack.0)].members[0];
            w.entities()[w.index_of(member)].target
        };
        assert!(target(false).is_some());
        assert_eq!(target(true), None);
    }

    #[test]
    fn an_order_to_attack_needs_an_enemy_in_sight() {
        let mut w = foggy();
        let squad = spawn(&mut w, 0, "squad", [6_000, 1_000]);
        let (near, far) = (
            spawn(&mut w, 1, "truck", [6_000, 7_000]),
            spawn(&mut w, 1, "truck", [6_000, 12_000]),
        );
        run(&mut w, 5);
        assert!(!attack(&mut w, ME, squad, far));
        assert!(w.unit_is_idle(squad));
        assert!(attack(&mut w, ME, squad, near));
        w.lift_fog();
        assert!(attack(&mut w, ME, squad, far));
    }

    #[test]
    fn who_goes_after_someone_looks_where_they_were_last_and_then_gives_up() {
        let mut w = foggy();
        wall(&mut w);
        w.declare_truce();
        let squad = spawn(&mut w, 0, "squad", [9_000, 5_000]);
        let car = spawn(&mut w, 1, "truck", [11_000, 5_000]);
        run(&mut w, 5);
        assert!(attack(&mut w, ME, squad, car));
        // Round the end of the wall and away.
        go(&mut w, 1, car, [11_000, 7_000], false);
        until(&mut w, 200, |w| w.unit_is_idle(car));
        go(&mut w, 1, car, [700, 12_000], false);
        until(&mut w, 400, |w| !w.sees_unit(ME, car));
        let [(_, last)] = marks(&w, ME)[..] else {
            panic!("one mark")
        };
        assert!(!w.unit_is_idle(squad));
        let away = |w: &World| {
            let at = w.place_of(squad).unwrap();
            (at - Vec2::from_cm(last)).length()
        };
        let before = away(&w);
        until(&mut w, 700, |w| w.unit_is_idle(squad));
        assert!(!w.sees_unit(ME, car), "it got away");
        assert!(away(&w) < before);
        assert_eq!(marks(&w, ME), [], "there is nobody");
    }

    #[test]
    fn a_side_remembers_where_enemies_were_for_half_a_minute() {
        let mut w = foggy();
        w.declare_truce();
        let scout = spawn(&mut w, 0, "truck", [6_000, 4_000]);
        let there = spawn(&mut w, 1, "squad", [6_000, 11_000]);
        run(&mut w, 5);
        assert!(w.sees_unit(ME, there));
        assert_eq!(marks(&w, ME), [], "it is still in sight");
        go(&mut w, 0, scout, [6_000, 700], false);
        until(&mut w, 200, |w| !w.sees_unit(ME, there));
        let from = w.tick();
        let first = w.units()[usize::from(there.0)].members[0];
        let at = w.entities()[w.index_of(first)].pos.to_cm();
        assert_eq!(marks(&w, ME), [(there, at)]);
        // What they do now is not known.
        go(&mut w, 1, there, [9_000, 12_000], false);
        run(&mut w, 300);
        assert_eq!(marks(&w, ME), [(there, at)]);
        until(&mut w, 400, |w| w.lost(ME).next().is_none());
        assert!(
            (595..=605).contains(&(w.tick() - from)),
            "{}",
            w.tick() - from
        );
    }

    #[test]
    fn a_mark_goes_when_somebody_looks_there_again_or_finds_them() {
        for moves in [true, false] {
            let mut w = foggy();
            w.declare_truce();
            let scout = spawn(&mut w, 0, "truck", [6_000, 4_000]);
            let there = spawn(&mut w, 1, "squad", [6_000, 11_000]);
            run(&mut w, 5);
            go(&mut w, 0, scout, [6_000, 700], false);
            until(&mut w, 200, |w| !w.sees_unit(ME, there));
            until(&mut w, 200, |w| w.unit_is_idle(scout));
            if moves {
                w.kill(there);
            }
            run(&mut w, 5);
            assert_eq!(marks(&w, ME).len(), 1, "nobody saw that");
            go(&mut w, 0, scout, [6_000, 4_000], false);
            run(&mut w, 120);
            assert_eq!(marks(&w, ME), []);
            assert_eq!(w.sees_unit(ME, there), !moves);
        }
    }

    #[test]
    fn those_who_die_in_sight_leave_no_mark() {
        let mut w = foggy();
        spawn(&mut w, 0, "moles", [6_000, 4_000]);
        let there = spawn(&mut w, 1, "moles", [6_000, 8_000]);
        run(&mut w, 5);
        w.kill(there);
        run(&mut w, 1);
        assert_eq!(marks(&w, ME), []);
    }

    #[test]
    fn those_in_a_structure_look_out_and_are_seen_with_it() {
        let mut w = foggy();
        w.declare_truce();
        let hut = hut(&mut w, [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, squad, hut));
        until(&mut w, 200, |w| w.is_all_inside(usize::from(squad.0), hut));
        let places = [
            [6_000, 1_000],
            [6_000, 11_500],
            [1_000, 6_000],
            [11_000, 6_300],
        ];
        let around = places.map(|at| spawn(&mut w, 1, "moles", at));
        run(&mut w, 5);
        for unit in around {
            assert!(w.sees_unit(ME, unit), "{unit:?}");
            assert!(w.sees_unit(THEM, squad));
        }
    }

    #[test]
    fn a_wall_hides_who_is_behind_it() {
        let mut w = foggy();
        wall(&mut w);
        spawn(&mut w, 0, "squad", [6_000, 5_000]);
        let there = spawn(&mut w, 1, "tank", [6_000, 7_500]);
        run(&mut w, 5);
        assert!(!w.sees_unit(ME, there));
        go(&mut w, 1, there, [11_500, 7_000], false);
        run(&mut w, 60);
        assert!(!w.sees_unit(ME, there));
        go(&mut w, 1, there, [11_500, 4_000], false);
        until(&mut w, 600, |w| w.sees_unit(ME, there));
    }

    #[test]
    fn being_seen_and_remembered_belongs_to_the_state() {
        let mut w = foggy();
        w.declare_truce();
        spawn(&mut w, 0, "squad", [6_000, 1_000]);
        spawn(&mut w, 1, "squad", [6_000, 6_000]);
        run(&mut w, 8);
        let mut other = w.clone();
        assert_eq!(state_hash(&other), state_hash(&w));
        other.lift_fog();
        assert_ne!(state_hash(&other), state_hash(&w));
        let mut plain = field();
        plain.declare_truce();
        spawn(&mut plain, 0, "squad", [6_000, 1_000]);
        spawn(&mut plain, 1, "squad", [6_000, 6_000]);
        run(&mut plain, 8);
        assert_eq!(
            state_hash(&other),
            state_hash(&plain),
            "as if there never was any"
        );
    }

    #[test]
    fn whoever_comes_into_sight_is_noticed_within_a_fifth_of_a_second() {
        let mut w = foggy();
        w.declare_truce();
        spawn(&mut w, 0, "squad", [6_000, 1_000]);
        let units: Vec<_> = (0..4)
            .map(|i| spawn(&mut w, 1, "truck", [5_000 + 700 * i, 9_000]))
            .collect();
        run(&mut w, 8);
        assert!(units.iter().all(|&u| !w.sees_unit(ME, u)));
        for e in &mut w.entities {
            if e.pos.z > Fx::from_int(60) {
                e.pos.z = Fx::from_int(50);
            }
        }
        run(&mut w, 4);
        assert!(units.iter().all(|&u| w.sees_unit(ME, u)));
    }
}
