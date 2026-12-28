//! The way a unit is about to go, for showing to the player.

use super::{Entity, EntityId, Order, SUPPRESSED, World};
use crate::closing::ClosingKind;
use crate::command::UnitId;
use crate::fx::{Fx, Vec2};
use crate::nav::NavGrid;
use crate::weapon::WeaponId;
use alloc::vec::Vec;
use core::cell::RefCell;

/// How far apart the points are at which it is worked out whether someone
/// would open fire. Soldiers do not get much further between two looks either.
const LOOK_CM: i32 = 200;

#[derive(Default, Debug)]
pub struct Route {
    /// From where it is to where its last order takes it. Empty if it stays.
    pub way: Vec<Vec2>,
    /// The places its members are making for, if they will get there.
    pub places: Vec<Vec2>,
    /// Whom it was told to attack, the next one first.
    pub targets: Vec<Target>,
    /// The points between which it goes back and forth until it is told to stop.
    pub stops: Vec<Vec2>,
    /// Whom it guards, now or after its other orders.
    pub ward: Option<UnitId>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Target {
    pub unit: UnitId,
    /// The point of the way from which it opens fire. None if it goes right up
    /// to them, or fires from where it is now.
    pub from: Option<usize>,
}

/// A unit on its way to attack another, which stops as soon as it can.
struct Hunt {
    target: UnitId,
    enemies: Vec<usize>,
    guns: Vec<Gun>,
    range: Fx,
    /// Whom others see for its mortar. That is the same wherever it is itself.
    spotted: RefCell<Vec<(Sight, bool)>>,
    /// The way is searched bit by bit. How far along it the next one begins, and
    /// the next look. That is counted from its first member, and begins with the
    /// last one.
    here: Fx,
    next: Fx,
    /// Where the last one is.
    last: Vec2,
    closing: Option<Closing>,
}

/// For a unit that goes on until most of it can shoot.
struct Closing {
    kind: ClosingKind,
    /// How far it goes at most, if the first of it can shoot already.
    furthest: Option<Fx>,
}

/// One member for each kind of weapon that a unit has.
struct Gun {
    who: Entity,
    /// How far behind its first member each of those is who have one.
    behind: Vec<Fx>,
    /// How far along the way somebody with it opens fire.
    fires: Option<Fx>,
}

impl Hunt {
    /// How far along the way the unit stops, as far as that is known.
    fn stops(&self) -> Option<Fx> {
        let fires = |g: &Gun| {
            g.fires
                .map(|at| g.behind.iter().map(move |&b| at + b).collect())
        };
        let each = self.guns.iter().filter_map(fires);
        let mut fire: Vec<Fx> = each.flat_map(|at: Vec<Fx>| at).collect();
        fire.sort_unstable();
        let first = *fire.first()?;
        let Some(Closing { kind, furthest }) = &self.closing else {
            return Some(first);
        };
        let furthest = furthest.unwrap_or(first + kind.most);
        let enough = (0..fire.len()).find(|&n| kind.is_enough(n + 1, self.count()));
        Some(enough.map_or(furthest, |n| fire[n].min(furthest)))
    }

    /// How many have a weapon that is good for anything there.
    fn count(&self) -> usize {
        self.guns.iter().map(|g| g.behind.len()).sum()
    }
}

/// A weapon, an enemy, and the point of them to be seen with its height.
type Sight = (Option<WeaponId>, EntityId, (Vec2, i32));

impl World {
    /// The way a unit is about to take, then on to its queued orders.
    pub fn route_ahead(&self, id: UnitId) -> Route {
        let i = usize::from(id.0);
        let mut route = Route::default();
        let Some(unit) = self.units.get(i).filter(|u| !u.members.is_empty()) else {
            return route;
        };
        let members = unit
            .members
            .iter()
            .map(|&m| &self.entities[self.index_of(m)]);
        let patrol = unit.orders.back().and_then(Order::patrol);
        let stops = patrol.iter().flat_map(|p| p.places());
        route.stops = stops.map(|at| self.clamp_to_map(at)).collect();
        route.ward = unit.orders.iter().find_map(|order| match order {
            Order::Guard { ward } => Some(*ward),
            _ => None,
        });
        // Beside another, their goals are only points on the way.
        let beside = self.walks_beside(i).is_some();
        if !beside {
            route.places = members.clone().filter_map(|e| e.goal).collect();
        }
        let Some(leader) = self.leader(i) else {
            return route;
        };
        route.way.push(leader.pos);
        let mut inside = self.garrisoned(i).is_some();
        for (n, order) in unit.orders.iter().enumerate() {
            let target = match order {
                Order::Attack { target } if self.known_place(unit.owner, *target).is_none() => {
                    continue;
                }
                Order::Attack { target } => Some(*target),
                _ => None,
            };
            let hunt = target.and_then(|t| self.hunt(i, t));
            let stops = if n == 0 && beside {
                false
            } else if n == 0 {
                let stops = self.follow_route(i, hunt, &mut route.way);
                if stops && !unit.halted {
                    // Their places are around the enemy. Nobody gets there.
                    route.places.clear();
                }
                stops
            } else if inside && target.is_some() {
                // They fight from there.
                false
            } else {
                self.go_straight(i, order, hunt, &mut route.way)
            };
            let from = route.way.len() - 1;
            route.targets.extend(target.map(|unit| Target {
                unit,
                from: Some(from).filter(|&from| stops && from > 0),
            }));
            inside = match order {
                Order::Attack { .. } | Order::FireAt { .. } | Order::Throw { .. } => inside,
                _ => matches!(order, Order::Enter { .. }),
            };
        }
        if route.way.len() == 1 {
            route.way.clear();
        }
        route
    }

    /// Adds the way to where a queued order leads, or to where the unit stops
    /// to fire. Returns whether it does that.
    fn go_straight(
        &self,
        unit: usize,
        order: &Order,
        hunt: Option<Hunt>,
        way: &mut Vec<Vec2>,
    ) -> bool {
        let (Some(&from), Some(to)) = (way.last(), self.target(self.units[unit].owner, order))
        else {
            return false;
        };
        let grid = self.grid(&self.units[unit]);
        let stop = hunt.and_then(|mut hunt| self.stop_between(&mut hunt, grid, from, to));
        let end = stop.unwrap_or(to);
        if end != from {
            way.push(end);
        }
        stop.is_some()
    }

    /// The same for the current order, which has a route.
    fn follow_route(&self, unit: usize, mut hunt: Option<Hunt>, way: &mut Vec<Vec2>) -> bool {
        const LONGEST: usize = 600;
        let leader = self.leader(unit);
        if hunt
            .as_ref()
            .is_some_and(|hunt| self.has_come_to_fire(unit, hunt))
        {
            return true;
        }
        let Some((leader, goal)) = leader.and_then(|e| Some((e, e.goal?))) else {
            return false;
        };
        let unit = &self.units[unit];
        let grid = self.grid(unit);
        if let Some(hunt) = &mut hunt {
            hunt.here = -(leader.pos - hunt.last).length();
            hunt.next = hunt.here;
            if self
                .stop_between(hunt, grid, hunt.last, leader.pos)
                .is_some()
            {
                return true;
            }
        }
        let mut stop = |from, to| self.stop_between(hunt.as_mut()?, grid, from, to);
        let mut pos = leader.pos;
        if let Some(view) = unit.route.and_then(|key| self.flows.view(key)) {
            for step in 0..LONGEST {
                // Looking as far as the goal at each step would cost most of all.
                if step % 4 == 0 && grid.straight(pos, goal, false) {
                    break;
                }
                let ahead = view.direction(grid, grid.cell_at(pos));
                let Some(ahead) = ahead.filter(|&ahead| ahead != Vec2::ZERO) else {
                    break;
                };
                let next = grid.slide(pos, ahead * Fx::from_cm(50), Fx::ZERO, ahead).0;
                if let Some(stop) = stop(pos, next) {
                    way.push(stop);
                    return true;
                }
                pos = next;
                if step % 6 == 5 {
                    way.push(pos);
                }
            }
        }
        let stop = stop(pos, goal);
        way.push(stop.unwrap_or(goal));
        stop.is_some()
    }

    /// Nothing if it goes right up to the target.
    fn hunt(&self, unit: usize, target: UnitId) -> Option<Hunt> {
        let charges = self.data.unit(self.units[unit].kind).charge > Fx::ZERO
            || self.is_charging(self.units[unit].id);
        if self.truce || charges || self.storms(unit, target) {
            return None;
        }
        let owner = self.units[unit].owner;
        // Nobody opens fire at those who are out of sight, so the way leads on
        // to where they were last.
        let enemies = self.units[usize::from(target.0)].members.iter();
        let enemies = enemies.map(|&m| self.index_of(m));
        let enemies: Vec<usize> = enemies
            .filter(|&e| self.is_seen(owner, &self.entities[e]))
            .collect();
        let leader = self.leader(unit)?;
        let places = enemies.iter().map(|&e| self.entities[e].pos);
        let nearest = places.min_by_key(|&at| (at - leader.pos).length());
        let closing = nearest.and_then(|at| self.closing(unit, at));
        let mut last = (Fx::ZERO, leader.pos);
        let mut guns: Vec<Gun> = Vec::new();
        for &m in &self.units[unit].members {
            let e = &self.entities[self.index_of(m)];
            let mut behind = Fx::ZERO;
            if closing.is_some() {
                // They may turn another side to it by the time it is there.
                let armour = |&t: &usize| self.data.unit(self.kind_of(&self.entities[t])).armour;
                let useful = |w| enemies.iter().any(|t| armour(t).yields_to(w));
                if !self.weapon_of(e).is_some_and(useful) {
                    continue;
                }
                behind = self.behind(unit, leader, e);
                if behind > last.0 {
                    last = (behind, e.pos);
                }
            }
            if let Some(gun) = guns.iter_mut().find(|g| g.who.weapon == e.weapon) {
                gun.behind.push(behind);
                continue;
            }
            let mut who = e.clone();
            (who.berth, who.target) = (None, None);
            (who.set_up, who.aim) = (0, Vec2::ZERO);
            guns.push(Gun {
                who,
                behind: alloc::vec![behind],
                fires: None,
            });
        }
        let ranges = guns
            .iter()
            .filter_map(|g| Some(self.weapon_of(&g.who)?.range));
        Some(Hunt {
            target,
            range: ranges.max()?,
            enemies,
            guns,
            spotted: RefCell::default(),
            here: Fx::ZERO,
            next: Fx::ZERO,
            last: last.1,
            closing,
        })
    }

    /// Nothing if it stops as soon as the first of it can shoot at those there.
    fn closing(&self, unit: usize, at: Vec2) -> Option<Closing> {
        let kind = self.data.unit(self.units[unit].kind).closes_in.0?;
        if !self.is_match_for(unit, kind, at) {
            return None;
        }
        let gone = |met: Vec2| (self.middle_of_people(unit) - met).length();
        let furthest = self.units[unit].met.0.map(|met| kind.most - gone(met));
        Some(Closing { kind, furthest })
    }

    /// How much further somebody has to go than the first of their unit.
    fn behind(&self, unit: usize, first: &Entity, e: &Entity) -> Fx {
        let Some(goal) = first.goal else {
            return Fx::ZERO;
        };
        let left = |from: Vec2| {
            let way = self.way_from(&self.units[unit], from, goal);
            way.unwrap_or((goal - from).length())
        };
        (left(e.pos) - left(first.pos)).max(Fx::ZERO)
    }

    /// Whether a unit stops where it is now.
    fn has_come_to_fire(&self, unit: usize, hunt: &Hunt) -> bool {
        let u = &self.units[unit];
        if u.halted {
            return true;
        }
        let members = u.members.iter().map(|&m| &self.entities[self.index_of(m)]);
        let mut fire = members.filter(|e| self.opens_fire(hunt, e));
        let Some(Closing { kind, .. }) = hunt.closing else {
            return fire.next().is_some();
        };
        let fire = fire.count();
        let covered = || {
            let foe = &self.entities[hunt.enemies[0]];
            self.stands_well(unit, kind, self.eyes(foe))
        };
        fire > 0 && (kind.is_enough(fire, hunt.count()) || u.suppression >= SUPPRESSED || covered())
    }

    /// Whether someone would shoot at the target from where they are. This is
    /// what makes a unit stop on its way there (see `stop_or_go_on`).
    fn opens_fire(&self, hunt: &Hunt, me: &Entity) -> bool {
        let wanted = Some(hunt.target);
        let spotted = |them: &Entity, seen| {
            let mut known = hunt.spotted.borrow_mut();
            let sight = (me.weapon, them.id, seen);
            if let Some(&(_, spotted)) = known.iter().find(|(s, _)| *s == sight) {
                return spotted;
            }
            let spotted = self.is_spotted(me, them, seen);
            known.push((sight, spotted));
            spotted
        };
        let chosen = |t: Option<usize>| t.is_some_and(|t| self.entities[t].unit == hunt.target);
        // Only if they could is it worth asking whether they would.
        let mut targets = hunt.enemies.iter().map(|&t| &self.entities[t]);
        targets.any(|them| self.can_fire(me, them, spotted))
            && chosen(self.choose_among(hunt.enemies.iter().copied(), me, wanted, spotted))
            && chosen(self.choose_among(0..self.entities.len(), me, wanted, spotted))
    }

    /// The first point on a straight way from which a unit opens fire. Goes on
    /// where it left off, so a way can be searched bit by bit.
    fn stop_between(&self, hunt: &mut Hunt, grid: &NavGrid, from: Vec2, to: Vec2) -> Option<Vec2> {
        let way = to - from;
        let end = hunt.here + way.length();
        let look = Fx::from_cm(LOOK_CM);
        while hunt.next <= end && hunt.stops().is_none_or(|stop| stop > hunt.next) {
            let at = from + way.with_length(hunt.next - hunt.here);
            let distance = |&t: &usize| (self.entities[t].pos - at).length();
            let nearest = hunt.enemies.iter().map(distance).min()?;
            if nearest > hunt.range {
                // It has at least that far to go, whichever way it takes.
                hunt.next += (nearest - hunt.range).max(look);
                continue;
            }
            for k in 0..hunt.guns.len() {
                hunt.guns[k].who.pos = at;
                let quiet = hunt.guns[k].fires.is_none() && grid.fits(grid.cell_at(at));
                if quiet && self.opens_fire(hunt, &hunt.guns[k].who) {
                    hunt.guns[k].fires = Some(hunt.next);
                }
            }
            hunt.next += look;
        }
        let stop = hunt.stops().filter(|&stop| stop <= end);
        let at = stop.map(|stop| from + way.with_length((stop - hunt.here).max(Fx::ZERO)));
        hunt.here = end;
        at
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::{closers, closers_on, enter, field, go, hut, run, spawn, until};
    use alloc::vec;

    const MIDDLE: i32 = 12_800;

    /// A bank from west to east, 4 m high, that people and tanks can cross.
    fn ridge(size: usize, z: usize) -> Terrain {
        let mut t = Terrain::flat(size);
        for x in 0..size {
            for off in 0..10 {
                let height = 400 - 40 * off as i32;
                t.shape(x, z - off, height, Surface::Grass);
                t.shape(x, z + off, height, Surface::Grass);
            }
        }
        t
    }

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    /// An enemy that does not shoot back, so that nobody is held up.
    fn harmless(w: &mut World, kind: &str, at: [i32; 2]) -> UnitId {
        let unit = spawn(w, 1, kind, at);
        disarm(w, unit);
        unit
    }

    fn disarm(w: &mut World, unit: UnitId) {
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            e.weapon = None;
        }
    }

    fn attack(w: &mut World, unit: UnitId, target: UnitId, queue: bool) {
        let player = w.units[usize::from(unit.0)].owner;
        let action = Action::Attack {
            units: vec![unit],
            target,
            queue,
        };
        assert!(w.apply(player, &action));
    }

    /// Attacked without going anywhere, or by going right up to it.
    fn here(unit: UnitId) -> Target {
        Target { unit, from: None }
    }

    fn leader(w: &World, unit: UnitId) -> Vec2 {
        w.place_of(unit).unwrap()
    }

    fn halted(w: &World, unit: UnitId) -> bool {
        w.units[usize::from(unit.0)].halted
    }

    fn end(w: &World, unit: UnitId) -> Vec2 {
        *w.route_ahead(unit).way.last().expect("it goes somewhere")
    }

    /// Sends a unit to attack another, and compares where the hint ends with
    /// where it stops. Returns how far from the enemy that is, in metres.
    fn compare(mut w: World, kind: &str, from: [i32; 2], enemy: [i32; 2]) -> i32 {
        let unit = spawn(&mut w, 0, kind, from);
        let target = harmless(&mut w, "squad", enemy);
        attack(&mut w, unit, target, false);
        // Until it is known which way leads there.
        run(&mut w, 5);
        let mut hints = Vec::new();
        for tick in 0..1_200 {
            if halted(&w, unit) {
                break;
            }
            // Later on there is hardly anything left to go wrong.
            if tick % 20 == 0 && tick < 200 {
                let route = w.route_ahead(unit);
                assert!(route.places.is_empty(), "nobody goes to {route:?}");
                let from = Some(route.way.len() - 1);
                assert_eq!(route.targets, [Target { unit: target, from }]);
                hints.push(end(&w, unit));
            }
            w.step();
        }
        assert!(halted(&w, unit), "it never opened fire");
        // A tank needs a moment to stop.
        run(&mut w, 15);
        let stop = leader(&w, unit);
        assert!(hints.len() > 3, "it had nowhere to go");
        for hint in hints {
            let off = (hint - stop).length();
            let [hint, stop] = [hint, stop].map(Vec2::to_cm);
            assert!(
                off < Fx::from_cm(450),
                "{kind}: {hint:?}, stops at {stop:?}"
            );
        }
        (stop - leader(&w, target)).length().to_cm() / 100
    }

    #[test]
    fn an_attack_leads_to_where_they_open_fire() {
        let cases = [
            ("squad", 50),
            // One gun reaches further than the rifles.
            ("gunners", 60),
            ("tank", 60),
            ("mortars", 100),
        ];
        for (kind, range) in cases {
            for from in [[MIDDLE, 24_000], [4_000, 23_000]] {
                let stop = compare(world(Terrain::flat(256)), kind, from, [MIDDLE, 4_000]);
                assert!((range - 8..=range + 4).contains(&stop), "{kind}: {stop} m");
            }
        }
    }

    #[test]
    fn behind_a_ridge_it_leads_on_until_the_enemy_can_be_seen() {
        for kind in ["squad", "gunners", "tank", "mortars"] {
            let enemy = [MIDDLE, 9_500];
            let stop = compare(world(ridge(256, 120)), kind, [MIDDLE, 20_000], enemy);
            assert!((18..34).contains(&stop), "{kind}: {stop} m");
        }
    }

    #[test]
    fn it_leads_round_a_wall_until_the_enemy_can_be_seen() {
        let mut t = Terrain::flat(256);
        for x in 60..256 {
            t.build_wall(x, 120, 400);
        }
        for kind in ["squad", "tank"] {
            let stop = compare(world(t.clone()), kind, [MIDDLE, 15_000], [9_000, 10_500]);
            assert!(stop < 45, "{kind}: {stop} m");
        }
    }

    #[test]
    fn for_those_who_close_in_it_leads_to_where_most_can_fire() {
        for from in [[MIDDLE, 24_000], [4_000, 23_000]] {
            let gap = |w: World| compare(w, "squad", from, [MIDDLE, 4_000]);
            let closer = gap(closers_on(Terrain::flat(256), 1_500));
            assert!((40..50).contains(&closer), "{closer} m");
            // No further than they may go.
            let little = gap(closers_on(Terrain::flat(256), 100));
            assert!(little > closer, "{little} m, {closer} m");
        }
        let enemy = [MIDDLE, 9_500];
        let w = closers_on(ridge(256, 120), 1_500);
        let stop = compare(w, "squad", [MIDDLE, 20_000], enemy);
        assert!((15..34).contains(&stop), "{stop} m");
    }

    #[test]
    fn it_ends_beside_those_who_carry_plates_in_front_of_them() {
        // Bullets do nothing to them from where the way begins.
        let plates = r#""squad": { "armour": 20, "side_armour": 5,"#;
        let data = closers(1_500).replacen(r#""squad": {"#, plates, 1);
        let mut t = Terrain::flat(256);
        for x in 60..256 {
            t.build_wall(x, 120, 400);
        }
        let mut w = World::new(GameData::from_json(&data).unwrap(), t, 1);
        let unit = spawn(&mut w, 0, "sappers", [MIDDLE, 15_000]);
        let target = harmless(&mut w, "squad", [9_000, 10_500]);
        let there = leader(&w, unit) - leader(&w, target);
        for e in w.entities.iter_mut().filter(|e| e.unit == target) {
            e.facing = there.with_length(Fx::from_int(1));
        }
        attack(&mut w, unit, target, false);
        run(&mut w, 5);
        let gap = (end(&w, unit) - leader(&w, target)).length();
        assert!(gap > Fx::from_int(20), "{gap:?}");
    }

    #[test]
    fn whoever_can_fire_already_goes_nowhere() {
        for kind in ["squad", "tank"] {
            let mut w = world(Terrain::flat(128));
            let unit = spawn(&mut w, 0, kind, [6_400, 10_000]);
            let target = harmless(&mut w, "squad", [6_400, 7_000]);
            attack(&mut w, unit, target, false);
            for _ in 0..60 {
                let route = w.route_ahead(unit);
                assert!(route.way.is_empty(), "{route:?}");
                assert_eq!(route.targets, [here(target)]);
                let enemy = leader(&w, target);
                let near = |p: &Vec2| (*p - enemy).length() < Fx::from_int(15);
                assert!(!route.places.iter().any(near), "{route:?}");
                w.step();
            }
            assert!(halted(&w, unit));
        }
    }

    #[test]
    fn the_end_follows_an_enemy_who_moves() {
        let mut w = world(Terrain::flat(256));
        let tank = spawn(&mut w, 0, "tank", [MIDDLE, 24_000]);
        let truck = spawn(&mut w, 1, "truck", [MIDDLE, 9_000]);
        attack(&mut w, tank, truck, false);
        run(&mut w, 5);
        go(&mut w, 1, truck, [MIDDLE, 3_000], false);
        let mut ends = Vec::new();
        for _ in 0..6 {
            let gap = (end(&w, tank) - leader(&w, truck)).length().to_cm();
            assert!((5_700..6_100).contains(&gap), "{gap} cm from the truck");
            ends.push(end(&w, tank).z);
            run(&mut w, 20);
        }
        assert!(ends.is_sorted_by(|a, b| a >= b), "{ends:?}");
        assert!(ends[0] - ends[5] > Fx::from_int(20), "{ends:?}");
    }

    #[test]
    fn queued_attacks_end_there_too_and_the_next_order_goes_on_from_there() {
        let mut w = world(ridge(256, 120));
        let squad = spawn(&mut w, 0, "squad", [5_000, 20_000]);
        let enemy = harmless(&mut w, "squad", [15_000, 9_500]);
        go(&mut w, 0, squad, [15_000, 20_000], false);
        attack(&mut w, squad, enemy, true);
        run(&mut w, 5);
        let route = w.route_ahead(squad);
        assert_eq!(route.places.len(), 4, "they do get to the first place");
        let hint = end(&w, squad);
        let action = Action::Move {
            units: vec![squad],
            to_cm: [20_000, 20_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &action));
        let Route { way, targets, .. } = w.route_ahead(squad);
        assert_eq!(way[way.len() - 2], hint);
        let from = Some(way.len() - 2);
        assert_eq!(targets, [Target { unit: enemy, from }]);
        assert_eq!(end(&w, squad).to_cm(), [20_000, 20_000]);

        until(&mut w, 1_500, |w| halted(w, squad));
        let off = (leader(&w, squad) - hint).length();
        assert!(off < Fx::from_cm(450), "{} cm", off.to_cm());
        let way = w.route_ahead(squad).way;
        assert_eq!((way.len(), way[0]), (2, leader(&w, squad)));
    }

    #[test]
    fn those_who_charge_or_storm_are_shown_right_up_to_the_enemy() {
        let mut w = field();
        let beasts = spawn(&mut w, 0, "beasts", [6_000, 12_000]);
        let target = harmless(&mut w, "squad", [6_000, 3_000]);
        attack(&mut w, beasts, target, false);
        run(&mut w, 5);
        let near = |w: &World, at: Vec2| (at - leader(w, target)).length() < Fx::from_int(5);
        assert!(near(&w, end(&w, beasts)));
        assert_eq!(w.route_ahead(beasts).places.len(), 6);
        assert_eq!(w.route_ahead(beasts).targets, [here(target)]);
        attack(&mut w, beasts, target, true);
        assert!(near(&w, end(&w, beasts)));

        // Rifles do nothing to the walls, and a cannon breaks them.
        let mut w = field();
        let id = hut(&mut w, [6_000, 3_000]);
        let inside = spawn(&mut w, 0, "squad", [6_000, 2_000]);
        disarm(&mut w, inside);
        assert!(enter(&mut w, 0, inside, id));
        until(&mut w, 200, |w| w.is_all_inside(0, id));
        let squad = spawn(&mut w, 1, "squad", [5_000, 12_000]);
        let tank = spawn(&mut w, 1, "tank", [8_000, 12_000]);
        for unit in [squad, tank] {
            attack(&mut w, unit, inside, false);
        }
        run(&mut w, 5);
        let gap = |w: &World, unit| {
            let away = end(w, unit) - Vec2::from_cm([6_000, 3_000]);
            away.length().to_cm()
        };
        assert!(gap(&w, squad) < 650, "{}", gap(&w, squad));
        assert_eq!(w.route_ahead(squad).places.len(), 4);
        assert!(gap(&w, tank) > 5_000, "{}", gap(&w, tank));
        assert!(w.route_ahead(tank).places.is_empty());
    }

    #[test]
    fn whoever_cannot_hurt_the_enemy_is_shown_right_up_to_it() {
        // That is what they do, and the same goes for all during a truce.
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 12_000]);
        let tank = harmless(&mut w, "tank", [6_000, 3_000]);
        attack(&mut w, squad, tank, false);
        run(&mut w, 5);
        let gap = |w: &World| (end(w, squad) - leader(w, tank)).length();
        assert!(gap(&w) < Fx::from_int(8), "{}", gap(&w).to_cm());
        assert_eq!(w.route_ahead(squad).places.len(), 4);
        let truck = harmless(&mut w, "truck", [9_000, 3_000]);
        w.declare_truce();
        attack(&mut w, squad, truck, false);
        run(&mut w, 5);
        let gap = (end(&w, squad) - leader(&w, truck)).length();
        assert!(gap < Fx::from_int(8), "{}", gap.to_cm());
    }

    #[test]
    fn those_inside_a_structure_fight_from_there() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 3_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 3_800]);
        assert!(enter(&mut w, 0, squad, id));
        let enemy = harmless(&mut w, "squad", [6_000, 11_000]);
        attack(&mut w, squad, enemy, true);
        run(&mut w, 2);
        let door = end(&w, squad);
        assert!((door - Vec2::from_cm([6_000, 3_000])).length() < Fx::from_int(5));
        until(&mut w, 300, |w| w.is_all_inside(0, id));
        run(&mut w, 5);
        assert!(w.route_ahead(squad).way.is_empty());
        assert_eq!(w.route_ahead(squad).targets, [here(enemy)]);
    }
}
