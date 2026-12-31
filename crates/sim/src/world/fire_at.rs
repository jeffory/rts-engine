//! Orders to fire at a place, whether anybody is there or not.
//!
//! What such an order comes to is worked out once, in `firing`: for giving it,
//! for telling the player, and for the gun before each shell. The player is told
//! by the `Landscape` as they know it, and the others go by what is there.

use super::combat::{BANK_CM, Burst, COVERED, Harm, MISS_CM, WALL_CM};
use super::{Entity, Event, Order, World};
use crate::command::{PlayerId, UnitId};
use crate::cover::{CoverMap, first_hit};
use crate::data::{GameData, UnitKindId};
use crate::effect::Effect;
use crate::fx::{Fx, Vec2};
use crate::structure::{Structure, StructureKind};
use crate::terrain::Terrain;
use crate::weapon::Weapon;
use alloc::vec::Vec;

/// If there is something else to do after it, so many shells are enough.
const ENOUGH: u16 = 5;
/// Then they do not wait any longer than this until they can fire either.
const PATIENCE_TICKS: u16 = 100;
/// Straight shots are aimed at the height of someone who stands there.
const STANDING_CM: i32 = 150;
/// Units stop this close to where they were sent, and those who use cover look
/// for some around there.
pub(super) const STOPS_CM: i32 = 100;
pub(super) const SEEKS_CM: i32 = 800;

/// Whether someone fires at a place that they were told to fire at.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Verdict {
    Fires,
    /// They do, but something in the way stops the shells.
    FallsShort,
    /// Not while somebody of their own side is in danger there. The kind of
    /// unit that is closest.
    OwnSide(UnitKindId),
    TooClose,
    TooFar,
    /// The shells would go off right in front of them, or no port faces it.
    Blocked,
}

/// Where the shells of someone go who fires at a place.
#[derive(Clone, Copy, Debug)]
pub struct Landing {
    pub at: Vec2,
    /// None lands further from there than this.
    pub spread: Fx,
    /// Nor does any harm further from there than this.
    pub danger: Fx,
}

/// What an order to fire at a place comes to for one unit.
#[derive(Clone, Debug)]
pub struct Firing {
    pub unit: UnitId,
    /// Other orders come first.
    pub queued: bool,
    pub from: Vec2,
    pub verdict: Verdict,
    pub landing: Landing,
    /// What it does to the walls that stand there, if any do.
    pub walls: Option<Effect>,
}

impl Verdict {
    fn fires(self) -> bool {
        matches!(self, Verdict::Fires | Verdict::FallsShort)
    }

    /// Whether the order is worth giving. Their own side can still leave.
    pub fn allows(self) -> bool {
        self.fires() || matches!(self, Verdict::OwnSide(_))
    }
}

/// What shells can hit: all that is there, or what a player knows of it.
#[derive(Clone, Copy)]
pub struct Landscape<'a> {
    pub data: &'a GameData,
    pub terrain: &'a Terrain,
    pub cover: &'a CoverMap,
    pub structures: &'a [Structure],
}

impl Landscape<'_> {
    pub fn ground_cm(&self, at: Vec2) -> i32 {
        let last = Fx::from_int(self.terrain.size() as i32) - Fx::from_raw(1);
        let [x, z] = [at.x, at.z].map(|v| v.clamp(Fx::ZERO, last));
        self.cover.ground_cm(self.terrain, Vec2::new(x, z))
    }

    /// The structure that a place is on, if it is finished.
    fn walls_at(&self, at: Vec2) -> Option<(&Structure, &StructureKind)> {
        let all = self.structures.iter().filter(|s| s.finished);
        let mut all = all.map(|s| (s, self.data.structure(s.kind)));
        all.find(|(s, kind)| s.site.distance(kind, at) == Fx::ZERO)
    }

    /// The point to aim at from another one to hit a place, and its height. The
    /// inside of a structure is behind its walls for whatever flies straight.
    fn mark(&self, weapon: &Weapon, from: Vec2, at: Vec2) -> (Vec2, i32) {
        let walls = self.walls_at(at).filter(|_| weapon.lob.is_none());
        if let Some((s, kind)) = walls {
            let wall = s.site.met(kind, from, at, Fx::from_cm(WALL_CM));
            return (wall, s.floor_cm + kind.port_height_cm);
        }
        (at, self.standing_cm(at))
    }

    fn standing_cm(&self, at: Vec2) -> i32 {
        self.cover.ground_cm(self.terrain, at) + self.cover.lookout_cm(at, STANDING_CM)
    }
}

impl World {
    pub(crate) fn landscape(&self) -> Landscape<'_> {
        Landscape {
            data: &self.data,
            terrain: &self.terrain,
            cover: &self.cover,
            structures: &self.structures,
        }
    }

    /// Lets units begin with firing at a place, which they do from where they
    /// are.
    pub(super) fn stop_to_fire(&mut self, unit: usize) {
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            if self.place_to_hit(&self.entities[e]).is_some() {
                (self.entities[e].target, self.entities[e].burst) = (None, 0);
            }
        }
        if self.garrisoned(unit).is_none() {
            self.halt(unit);
        }
    }

    /// The place that someone was told to fire at with what they have.
    pub(super) fn place_to_hit(&self, me: &Entity) -> Option<Vec2> {
        let Some(&Order::FireAt { at, .. }) = self.units[usize::from(me.unit.0)].orders.front()
        else {
            return None;
        };
        self.weapon_of(me).filter(|w| w.at_places.0).map(|_| at)
    }

    /// Which way someone aims: at whom they shoot at, or else at the place that
    /// they were told to fire at.
    pub(super) fn aims_at(&self, me: &Entity) -> Option<Vec2> {
        let target = me.target.map(|t| {
            let them = &self.entities[self.index_of(t)];
            self.aims_inside(me, them).unwrap_or(them.pos)
        });
        target.or_else(|| {
            let Some(at) = self.place_to_hit(me) else {
                return self.wall_to_hit(me);
            };
            Some(self.landscape().mark(self.weapon_of(me)?, me.pos, at).0)
        })
    }

    /// Those of a player's units that have a weapon for it, and what the order
    /// would come to for each, on the ground as it is or as the player knows it.
    pub fn preview_fire(
        &self,
        land: Landscape,
        player: PlayerId,
        ids: &[UnitId],
        at: Vec2,
        queue: bool,
    ) -> Vec<Firing> {
        let at = self.clamp_to_map(at);
        let units = self.obeying(player, ids).into_iter();
        units
            .filter_map(|i| self.fire_ahead(land, i, at, queue))
            .collect()
    }

    /// The units among some that can carry out the order, as far as the player can
    /// know.
    pub(super) fn able_to_fire(
        &self,
        player: PlayerId,
        mut units: Vec<usize>,
        at: Vec2,
        queue: bool,
    ) -> Vec<usize> {
        let able = |i: usize, land: Landscape| {
            let firing = self.fire_ahead(land, i, at, queue);
            firing.is_some_and(|firing| firing.verdict.allows())
        };
        units.retain(|&i| {
            able(i, self.landscape())
                || self.guesses_at(player, at).iter().any(|structures| {
                    let land = Landscape {
                        structures,
                        ..self.landscape()
                    };
                    able(i, land)
                })
        });
        units
    }

    /// The places that units were told to fire at, also those they come to
    /// later, and what becomes of it.
    pub fn fired_at(&self, land: Landscape, ids: impl Iterator<Item = UnitId>) -> Vec<Firing> {
        let mut all = Vec::new();
        for id in ids {
            let Some(unit) = self.units.get(usize::from(id.0)) else {
                continue;
            };
            let Some(me) = self.gun_for_places(usize::from(id.0)) else {
                continue;
            };
            let mut stands = None;
            for (n, order) in unit.orders.iter().enumerate() {
                match *order {
                    Order::FireAt { at, .. } => all.push(Firing {
                        queued: n > 0,
                        ..self.firing_from(land, me, at, stands)
                    }),
                    _ => stands = self.target(unit.owner, order).or(stands),
                }
            }
        }
        all
    }

    /// Whoever fires at places for a unit. If there are several, one stands for
    /// all, as they are close together.
    fn gun_for_places(&self, unit: usize) -> Option<&Entity> {
        let mut members = self.units[unit].members.iter();
        members.find_map(|&m| {
            let e = &self.entities[self.index_of(m)];
            self.weapon_of(e).filter(|w| w.at_places.0).map(|_| e)
        })
    }

    fn fire_ahead(&self, land: Landscape, unit: usize, at: Vec2, queue: bool) -> Option<Firing> {
        let me = self.gun_for_places(unit)?;
        let unit = &self.units[unit];
        // Those who are told to go somewhere first fire from there.
        let stands = queue.then(|| self.route_ahead(unit.id).way.last().copied());
        Some(Firing {
            queued: queue && !unit.orders.is_empty(),
            ..self.firing_from(land, me, at, stands.flatten())
        })
    }

    /// What comes of an order for someone who is sent somewhere else first, or
    /// who is there already.
    fn firing_from(&self, land: Landscape, me: &Entity, at: Vec2, stands: Option<Vec2>) -> Firing {
        let Some(stands) = stands else {
            return self.firing(land, me, at);
        };
        let mut then = me.clone();
        (then.pos, then.berth) = (stands, None);
        let mut firing = self.firing(land, &then, at);
        // Nobody knows yet where exactly they are going to stand.
        let kind = self.data.unit(self.units[usize::from(me.unit.0)].kind);
        let off = Fx::from_cm(if kind.uses_cover { SEEKS_CM } else { STOPS_CM });
        let weapon = self.weapon_of(me).expect("it is a gun for places");
        let distance = (at - stands).length();
        firing.verdict = match firing.verdict {
            Verdict::TooClose | Verdict::TooFar => firing.verdict,
            _ if distance + off > weapon.range => Verdict::TooFar,
            _ if weapon.min_range > Fx::ZERO && distance - off < weapon.min_range => {
                Verdict::TooClose
            }
            Verdict::Blocked => Verdict::Fires,
            verdict => verdict,
        };
        firing
    }

    /// The same for someone who fires from where they are. Those inside a
    /// structure go to another port if they have to.
    fn firing(&self, land: Landscape, me: &Entity, at: Vec2) -> Firing {
        let here = self.firing_here(land, me, at);
        if here.verdict != Verdict::Blocked || me.berth.is_none() {
            return here;
        }
        let other = self.port_for(land, me, at);
        other.map_or(here, |there| self.firing_here(land, &there, at))
    }

    /// Someone at another port, from which they can fire at a place.
    fn port_for(&self, land: Landscape, me: &Entity, at: Vec2) -> Option<Entity> {
        let others = self.free_ports(me).map(|port| self.moved_to_port(me, port));
        let mut others = others.collect::<Vec<_>>().into_iter();
        others.find(|there| self.firing_here(land, there, at).verdict.allows())
    }

    fn firing_here(&self, land: Landscape, me: &Entity, at: Vec2) -> Firing {
        let weapon = self.weapon_of(me).expect("it is a gun for places");
        let (mark, _) = land.mark(weapon, me.pos, at);
        let landing = self.landing(land, me, weapon, at);
        let distance = (mark - me.pos).length();
        let through_the_roof = me.berth.is_some() && weapon.lob.is_some();
        let verdict = match () {
            () if distance > weapon.range => Verdict::TooFar,
            () if distance < weapon.min_range || distance <= landing.danger => Verdict::TooClose,
            () if through_the_roof || !self.faces(me, mark - me.pos) => Verdict::Blocked,
            () if (landing.at - me.pos).length() <= landing.danger => Verdict::Blocked,
            () => match self.own_side_near(me, &landing) {
                Some(kind) => Verdict::OwnSide(kind),
                None if (landing.at - mark).length() > landing.spread => Verdict::FallsShort,
                None => Verdict::Fires,
            },
        };
        let there = land.structures.iter().find(|s| {
            let kind = self.data.structure(s.kind);
            s.site.distance(kind, at) == Fx::ZERO
        });
        Firing {
            unit: me.unit,
            queued: false,
            from: me.pos,
            verdict,
            landing,
            walls: there.map(|s| {
                let armour = self.data.structure(s.kind).armour;
                Effect::of_share(weapon.effect_on_walls(armour))
            }),
        }
    }

    /// The kind of unit on the side of someone that is closest to where their
    /// shells land, if any harm could come to it there.
    fn own_side_near(&self, me: &Entity, landing: &Landing) -> Option<UnitKindId> {
        let owner = self.units[usize::from(me.unit.0)].owner;
        let far = |way: Fx| way > landing.danger || -way > landing.danger;
        let near = self.entities.iter().filter_map(|e| {
            let unit = &self.units[usize::from(e.unit.0)];
            let way = e.pos - landing.at;
            if unit.owner != owner || self.is_high(e) || far(way.x) || far(way.z) {
                return None;
            }
            let distance = way.length();
            (distance <= landing.danger).then_some((distance, e.id, self.kind_of(e)))
        });
        near.min().map(|(.., kind)| kind)
    }

    fn landing(&self, land: Landscape, me: &Entity, weapon: &Weapon, at: Vec2) -> Landing {
        let mark = land.mark(weapon, me.pos, at);
        let (at, spread) = match weapon.lob {
            Some(lob) => {
                let way = (at - me.pos).length() / weapon.range;
                (at, self.spread_of(me, lob, way))
            }
            None => (
                first_hit(land.terrain, self.eyes_on(land, me), mark),
                Fx::from_cm(MISS_CM),
            ),
        };
        let blast = weapon.blast.map_or(Fx::ZERO, |b| b.radius);
        Landing {
            at,
            spread,
            danger: spread + blast,
        }
    }

    /// Notes who is not able to fire at the place that they were told to.
    pub(super) fn watch_places(&mut self) {
        for i in 0..self.units.len() {
            let Some(&Order::FireAt { at, .. }) = self.units[i].orders.front() else {
                continue;
            };
            let gun = self.gun_for_places(i);
            let fires = gun.is_some_and(|me| self.firing(self.landscape(), me, at).verdict.fires());
            if let Some(Order::FireAt { held, .. }) = self.units[i].orders.front_mut() {
                *held = if fires { 0 } else { held.saturating_add(1) };
            }
        }
    }

    /// Whether a unit has done enough of its first order, which is to fire at a
    /// place. If there is nothing else to do, it never has.
    pub(super) fn has_fired_enough(&self, unit: usize) -> bool {
        let orders = &self.units[unit].orders;
        matches!(orders.front(), Some(&Order::FireAt { fired, held, .. })
            if orders.len() > 1 && (fired >= ENOUGH || held >= PATIENCE_TICKS))
    }

    /// Whom someone shoots at instead of the place that they were told to fire
    /// at: only an enemy who can hurt them from where he is, and whom nobody
    /// else in their unit can do anything about.
    pub(super) fn choose_attacker(&self, me: &Entity) -> Option<usize> {
        let attackers = (0..self.entities.len()).filter(|&t| self.is_up_to(me, &self.entities[t]));
        let spotted = |them: &Entity, seen| self.is_spotted(me, them, seen);
        self.choose_among(attackers, me, None, spotted)
    }

    fn is_up_to(&self, me: &Entity, them: &Entity) -> bool {
        let [mine, theirs] = [me, them].map(|e| &self.units[usize::from(e.unit.0)]);
        let Some(weapon) = self.weapon_of(them).filter(|_| mine.owner != theirs.owner) else {
            return false;
        };
        let reach = weapon.range.max(self.data.unit(theirs.kind).charge);
        if (them.pos - me.pos).length() > reach || self.harm_from(weapon, me, them.pos).0 == 0 {
            return false;
        }
        let mut others = mine
            .members
            .iter()
            .map(|&m| &self.entities[self.index_of(m)]);
        !others.any(|e| {
            let other = self.weapon_of(e).filter(|w| !w.at_places.0);
            other.is_some_and(|w| self.harm_from(w, them, e.pos).0 > 0)
        })
    }

    /// Someone inside a structure goes to the port that faces the place.
    pub(super) fn go_to_port(&mut self, i: usize) {
        let me = &self.entities[i];
        let Some(at) = self.place_to_hit(me).filter(|_| me.berth.is_some()) else {
            return;
        };
        if self.firing_here(self.landscape(), me, at).verdict == Verdict::Blocked
            && let Some(there) = self.port_for(self.landscape(), me, at)
        {
            self.entities[i] = there;
        }
    }

    /// Whether someone may fire at their place now. Somebody may have walked
    /// into it since the last shell.
    pub(super) fn may_fire_there(&self, me: &Entity) -> bool {
        let Some(at) = self.place_to_hit(me) else {
            return self.may_strike(me);
        };
        self.firing_here(self.landscape(), me, at).verdict.fires()
    }

    /// Whether someone could still fire at their place from somewhere else.
    pub(super) fn keeps_in_reach(&self, me: &Entity, stands: Vec2) -> bool {
        self.place_to_hit(me).is_none_or(|at| {
            let mut then = me.clone();
            then.pos = stands;
            self.firing_here(self.landscape(), &then, at)
                .verdict
                .allows()
        })
    }

    pub(super) fn fire_at_place(
        &mut self,
        i: usize,
        weapon: &Weapon,
        moving: bool,
        harm: &mut Harm,
    ) {
        let me = &self.entities[i];
        let Some(at) = self.place_to_hit(me) else {
            self.fire_at_wall(i, weapon, harm);
            return;
        };
        let (by, from, unit) = (me.id, me.pos, usize::from(me.unit.0));
        let id = me.weapon.expect("it is firing one");
        let landing = self.landing(self.landscape(), me, weapon, at);
        if let Some(Order::FireAt { fired, .. }) = self.units[unit].orders.front_mut() {
            *fired = fired.saturating_add(1);
        }
        if let Some(lob) = weapon.lob {
            let off = self.scatter_within(landing.spread);
            self.launch(i, lob, at, self.clamp_to_map(at + off));
            return;
        }
        let to = self.straight_shot(i, weapon, moving, at, &landing);
        let to = self.clamp_to_map(to);
        self.events.push(Event::Shot {
            by,
            weapon: id,
            from,
            to,
            hit: false,
            weak: None,
            high: false,
        });
        if let Some(blast) = weapon.blast {
            let burst = Burst {
                weapon: id,
                blast,
                from,
                at: to,
                high: false,
            };
            self.go_off(burst, Some(unit), harm);
        }
    }

    /// Where a straight shell goes off. It is as hard to hit a place as it is
    /// to hit someone who stands there.
    fn straight_shot(
        &mut self,
        i: usize,
        weapon: &Weapon,
        moving: bool,
        at: Vec2,
        landing: &Landing,
    ) -> Vec2 {
        /// A shell that would hit something far from the place is not fired.
        const TRIES: usize = 8;
        let me = &self.entities[i];
        let (from, eyes, unit) = (me.pos, self.eyes(me), usize::from(me.unit.0));
        let (mark, mark_cm) = self.landscape().mark(weapon, from, at);
        let walls = self
            .landscape()
            .walls_at(at)
            .map(|(_, kind)| kind.protection);
        let kept_off =
            walls.unwrap_or_else(|| self.cover.protection(&self.terrain, mark, from, eyes.1));
        let chance = weapon.chance_at((mark - from).length())
            * (100 - kept_off * weapon.cover_percent() / 100);
        let chance = self.shaken(unit, self.steady(me, weapon, moving, chance));
        if (self.rng.below(10_000) as i32) < chance {
            return landing.at;
        }
        for _ in 0..TRIES {
            let aim = if walls.is_none() && kept_off >= COVERED {
                let short = (mark - from).with_length(Fx::from_cm(BANK_CM));
                mark - short + self.scatter_within(Fx::from_cm(BANK_CM / 4))
            } else {
                mark + self.scatter_within(Fx::from_cm(MISS_CM))
            };
            let cm = walls.map_or_else(|| self.landscape().standing_cm(aim), |_| mark_cm);
            let to = first_hit(&self.terrain, eyes, (aim, cm));
            if (to - landing.at).length() <= landing.spread {
                return to;
            }
        }
        landing.at
    }

    /// Up to so far away in any direction.
    fn scatter_within(&mut self, most: Fx) -> Vec2 {
        loop {
            let off = self.scatter(most);
            if off.length() <= most {
                return off;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::{Event, Order, World};
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    /// Where the guns stand. Everything they fire at is south of them.
    const GUN: [i32; 2] = [10_000, 6_000];
    const PLACE: [i32; 2] = [10_000, 11_000];

    fn world(data: &str, terrain: Terrain) -> World {
        World::new(GameData::from_json(data).unwrap(), terrain, 1)
    }

    fn flat() -> World {
        world(DATA, Terrain::flat(256))
    }

    /// Where the shells of a player's units go off in some time.
    fn blasts(w: &mut World, ticks: u32) -> Vec<Vec2> {
        let mut at = Vec::new();
        for _ in 0..ticks {
            w.step();
            at.extend(w.events().iter().filter_map(|e| match e {
                Event::Blast { at, .. } => Some(*at),
                _ => None,
            }));
        }
        at
    }

    fn furthest(blasts: &[Vec2], from: [i32; 2]) -> i32 {
        let away = blasts.iter().map(|&at| (at - Vec2::from_cm(from)).length());
        away.max().map_or(0, Fx::to_cm)
    }

    fn stop(w: &mut World, unit: UnitId) {
        assert!(w.apply(PlayerId(0), &Action::Stop { units: vec![unit] }));
    }

    fn unhurt(w: &mut World) {
        for e in &mut w.entities {
            e.health = 10_000;
        }
    }

    #[test]
    fn a_mortar_shells_a_place_that_nobody_sees_until_it_is_told_otherwise() {
        let mut t = Terrain::flat(256);
        for x in 60..140 {
            t.build_wall(x, 90, 600);
        }
        let mut w = world(DATA, t);
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        let shells = blasts(&mut w, 1_600);
        assert!(shells.len() > 12, "{} shells", shells.len());
        assert!(furthest(&shells, PLACE) <= 200, "{shells:?}");
        assert!(!w.unit_is_idle(mortars));

        go(&mut w, 0, mortars, [12_000, 6_000], false);
        // What is in the air still lands.
        blasts(&mut w, 100);
        assert!(blasts(&mut w, 600).is_empty());
    }

    #[test]
    fn it_sets_up_first_and_stops_when_told_to() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        assert!(fire_at(&mut w, mortars, [15_000, 6_000], false));
        assert!(blasts(&mut w, 40).is_empty());
        assert!(!blasts(&mut w, 200).is_empty());
        let gunner = &w.entities()[0];
        assert!(gunner.facing.x > Fx::from_cm(95), "{:?}", gunner.facing);
        stop(&mut w, mortars);
        blasts(&mut w, 100);
        assert!(blasts(&mut w, 300).is_empty());
        assert!(w.unit_is_idle(mortars));
    }

    #[test]
    fn a_unit_on_its_way_stops_to_do_it() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        go(&mut w, 0, mortars, [16_000, 6_000], false);
        run(&mut w, 60);
        let from = w.entities()[0].pos;
        assert!(fire_at(&mut w, mortars, PLACE, false));
        assert!(!blasts(&mut w, 300).is_empty());
        assert!((w.entities()[0].pos - from).length() < Fx::from_int(2));
    }

    #[test]
    fn what_is_too_close_or_too_far_is_not_fired_at_and_they_go_on_as_before() {
        for (kind, at) in [
            ("mortars", [10_000, 7_900]),
            ("mortars", [10_000, 16_200]),
            ("tank", [10_000, 6_500]),
            ("tank", [10_000, 12_200]),
        ] {
            let mut w = flat();
            let guns = spawn(&mut w, 0, kind, GUN);
            go(&mut w, 0, guns, [10_000, 6_300], false);
            assert!(!fire_at(&mut w, guns, at, false), "{kind} at {at:?}");
            assert!(matches!(
                w.units()[0].orders.front(),
                Some(Order::Move { .. })
            ));
            until(&mut w, 200, |w| w.unit_is_idle(guns));
            assert!(blasts(&mut w, 300).is_empty(), "{kind} at {at:?}");
        }
    }

    #[test]
    fn only_shells_that_burst_can_be_fired_at_a_place() {
        for (kind, can) in [
            ("squad", false),
            ("gunners", false),
            ("truck", false),
            ("beasts", false),
            ("mortars", true),
            ("tank", true),
        ] {
            let mut w = flat();
            let unit = spawn(&mut w, 0, kind, GUN);
            assert_eq!(fire_at(&mut w, unit, [10_000, 9_000], false), can, "{kind}");
        }
    }

    #[test]
    fn it_holds_its_fire_while_its_own_side_is_in_the_danger_area() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        // 2 m of scatter half way to full range, and a blast of 4 m.
        let friend = spawn(&mut w, 0, "truck", [10_550, 11_000]);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        assert!(blasts(&mut w, 400).is_empty());
        go(&mut w, 0, friend, [12_000, 11_000], false);
        assert!(!blasts(&mut w, 300).is_empty());
        // One who walks in stops it again.
        go(&mut w, 0, friend, [10_500, 11_000], false);
        blasts(&mut w, 300);
        assert!(blasts(&mut w, 400).is_empty());
        assert_eq!(alive(&w, friend), 1);
    }

    #[test]
    fn the_enemy_in_the_danger_area_does_not_stop_it() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        let enemy = spawn(&mut w, 1, "squad", PLACE);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        run(&mut w, 1_200);
        assert!(alive(&w, enemy) < 4);
    }

    #[test]
    fn it_can_be_queued_after_a_move_and_other_orders_after_it() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        // Out of range from where it is, and not from where it is sent.
        let far = [10_000, 18_000];
        assert!(!fire_at(&mut w, mortars, far, true));
        go(&mut w, 0, mortars, [10_000, 10_500], false);
        assert!(fire_at(&mut w, mortars, far, true));
        assert!(fire_at(&mut w, mortars, [14_000, 14_000], true));
        let shells = blasts(&mut w, 1_500);
        let first = shells
            .iter()
            .filter(|at| (**at - Vec2::from_cm(far)).length() < Fx::from_int(5));
        assert_eq!(first.count(), 5);
        assert!(shells.len() > 8);
        assert!(furthest(&shells[5..], [14_000, 14_000]) < 500);
        // The last one goes on for good.
        assert!(!blasts(&mut w, 400).is_empty());
    }

    #[test]
    fn what_comes_after_it_does_not_wait_for_ever() {
        let mut w = flat();
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        spawn(&mut w, 0, "truck", PLACE);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        assert!(fire_at(&mut w, mortars, [14_000, 11_000], true));
        let shells = blasts(&mut w, 500);
        assert!(!shells.is_empty());
        assert!(furthest(&shells, [14_000, 11_000]) < 500);
    }

    #[test]
    fn a_tank_breaks_an_empty_hut_and_its_hull_stays() {
        let mut w = flat();
        let hut = hut(&mut w, [14_000, 6_000]);
        let tank = spawn(&mut w, 0, "tank", GUN);
        let hull = w.entities()[0].facing;
        // The middle of the hut, which no shell reaches.
        assert!(fire_at(&mut w, tank, [14_000, 6_000], false));
        let shells = blasts(&mut w, 700);
        assert!(w.structures().iter().all(|s| s.id != hut), "it stands");
        for at in shells.iter().take(3) {
            assert!(at.x < Fx::from_cm(13_700), "behind the wall: {at:?}");
        }
        let tank = &w.entities()[0];
        assert_eq!(tank.facing, hull);
        assert!(tank.turret.unwrap().x > Fx::from_cm(98));
        // It is not told that the hut has fallen.
        assert!(!blasts(&mut w, 200).is_empty());
    }

    #[test]
    fn a_shell_that_is_lobbed_breaks_a_hut_too() {
        let strong = DATA.replace(
            r#""penetration": 25, "suppression": 250"#,
            r#""penetration": 60, "suppression": 250"#,
        );
        assert_ne!(strong, DATA);
        let mut w = world(&strong, Terrain::flat(256));
        let hut = hut(&mut w, PLACE);
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        run(&mut w, 1_000);
        assert!(w.structures().iter().all(|s| s.id != hut), "it stands");
    }

    #[test]
    fn walls_stop_a_straight_shot_at_what_is_behind_them() {
        let mut w = flat();
        // It faces north, and the tank is in the west.
        hut(&mut w, [12_000, 6_000]);
        w.structures[0].health = Fx::from_int(30_000);
        let behind = spawn(&mut w, 1, "truck", [12_900, 6_000]);
        let tank = spawn(&mut w, 0, "tank", GUN);
        assert!(fire_at(&mut w, tank, [12_900, 6_000], false));
        let shells = blasts(&mut w, 1_500);
        assert!(shells.len() > 10);
        for at in &shells {
            assert!(at.x < Fx::from_cm(11_750), "through the wall: {at:?}");
        }
        assert_eq!(alive(&w, behind), 1);
        assert_eq!(w.entities()[0].health, 100, "nothing got to it");
    }

    #[test]
    fn a_hill_stops_a_straight_shot_as_well() {
        let mut t = Terrain::flat(256);
        for x in 60..140 {
            t.build_wall(x, 80, 600);
        }
        let mut w = world(DATA, t);
        let tank = spawn(&mut w, 0, "tank", GUN);
        assert!(fire_at(&mut w, tank, PLACE, false));
        for at in blasts(&mut w, 200) {
            assert!(at.z < Fx::from_int(80), "through the hill: {at:?}");
        }
    }

    #[test]
    fn a_tank_answers_whoever_can_hurt_it_and_then_goes_on() {
        let mut w = flat();
        let tank = spawn(&mut w, 0, "tank", GUN);
        assert!(fire_at(&mut w, tank, PLACE, false));
        run(&mut w, 200);
        // Riflemen can do nothing to it.
        let rifles = spawn(&mut w, 1, "squad", [14_000, 6_000]);
        for _ in 0..200 {
            w.step();
            assert_eq!(w.entities()[0].target, None);
        }
        w.kill(rifles);
        let enemy = spawn(&mut w, 1, "tank", [6_000, 6_000]);
        let theirs = w.units()[usize::from(enemy.0)].members[0];
        until(&mut w, 20, |w| w.entities()[0].target == Some(theirs));
        w.kill(enemy);
        let shells = blasts(&mut w, 300);
        assert!(!shells.is_empty() && furthest(&shells, PLACE) < 300);
    }

    #[test]
    fn those_with_other_weapons_defend_a_gun_that_goes_on() {
        let guarded = DATA.replace(r#"[["mortar", 1]]"#, r#"[["mortar", 1], ["rifle", 1]]"#);
        assert_ne!(guarded, DATA);
        let mut w = world(&guarded, Terrain::flat(256));
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        assert!(fire_at(&mut w, mortars, PLACE, false));
        run(&mut w, 100);
        spawn(&mut w, 1, "squad", [6_000, 6_000]);
        let mut fought = false;
        for _ in 0..300 {
            unhurt(&mut w);
            w.step();
            assert_eq!(w.entities()[0].target, None);
            fought |= w.entities()[1].target.is_some();
        }
        assert!(fought);
    }

    /// A squad with one gun like that of a tank.
    fn hunters() -> String {
        let data = DATA.replace(
            r#"[["heavy_gun", 1], ["rifle", 2]]"#,
            r#"[["cannon", 1], ["rifle", 2]]"#,
        );
        assert_ne!(data, DATA);
        data
    }

    #[test]
    fn from_inside_it_fires_through_the_port_that_faces_the_place() {
        let mut w = world(&hunters(), Terrain::flat(256));
        // It faces north. There is no port at the back.
        let hut = hut(&mut w, GUN);
        let unit = spawn(&mut w, 0, "gunners", [10_000, 6_600]);
        assert!(enter(&mut w, 0, unit, hut));
        until(&mut w, 200, |w| w.unit_is_idle(unit));
        assert!(!fire_at(&mut w, unit, PLACE, false));
        assert!(fire_at(&mut w, unit, [14_000, 6_000], false));
        let shells = blasts(&mut w, 400);
        assert!(!shells.is_empty() && furthest(&shells, [14_000, 6_000]) < 300);
        assert!(w.entities().iter().all(|e| e.berth.is_some()));
        // They come out if they are sent somewhere, and fire from there then.
        go(&mut w, 0, unit, [10_000, 7_500], false);
        assert!(fire_at(&mut w, unit, PLACE, true));
        assert!(!blasts(&mut w, 600).is_empty());
        assert!(w.entities().iter().all(|e| e.berth.is_none()));
    }

    #[test]
    fn a_gunner_looking_for_cover_does_not_go_out_of_range() {
        let mut t = Terrain::flat(256);
        t.dig_trench(&[[8_000, 5_600], [12_000, 5_600]]);
        let mut w = world(DATA, t);
        let mortars = spawn(&mut w, 0, "mortars", GUN);
        let enemy = spawn(&mut w, 1, "truck", [10_000, 20_000]);
        w.notice(0, usize::from(enemy.0), Vec2::from_cm([10_000, 20_000]));
        let gunner = w.entities()[0].pos;
        let far = gunner + Vec2::from_cm([0, 9_950]);
        assert!(fire_at(&mut w, mortars, far.to_cm(), false));
        assert!(!blasts(&mut w, 400).is_empty());
        let away = (w.entities()[0].pos - far).length();
        assert!(away <= Fx::from_int(100), "{} cm", away.to_cm());
    }

    #[test]
    fn it_does_nothing_for_others_units() {
        let mut w = flat();
        let theirs = spawn(&mut w, 1, "mortars", GUN);
        let action = Action::FireAt {
            units: vec![theirs],
            at_cm: PLACE,
            queue: false,
        };
        assert!(!w.apply(PlayerId(0), &action));
        assert!(w.unit_is_idle(theirs));
    }
}
