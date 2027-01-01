//! Squads that attack a trench end it with a charge into it, as soon as they
//! are strong enough. All of a side that fight the same stretch are counted
//! together and go together. Whoever could shoot at them there counts against
//! them, but only for a part with their head down. So a squad that nobody has
//! kept down is hardly ever charged.
//!
//! In the trench they stay below its edge and fight whoever is left, stretch by
//! stretch. Then they go on with their order.

use super::digging::cell_at;
use super::{Entity, EntityId, Order, SUPPRESSED, World};
use crate::assault::AssaultKind;
use crate::command::{PlayerId, UnitId};
use crate::crowd::{Circle, Crowd};
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use alloc::vec::Vec;

/// They look at the odds this often.
const LOOK_TICKS: u32 = 10;
/// So much of a trench is fought for as one.
const STRETCH_CM: i32 = 1_500;
/// Whoever is this close to the place could stop those who run there.
const COVERED_CM: i32 = 3_000;
/// Whoever is this close to it does not turn back for others who turn up.
const ALMOST_CM: i32 = 1_000;
/// Nobody goes further than this from the nearest enemy to get below the edge.
const PLACES_CM: i32 = 900;
/// The same for those who find no more room there, in cells.
const BESIDE: i32 = 14;
/// After so long without anybody to shoot at they look for the next ones, and
/// after that they are done.
const NEXT_TICKS: u32 = 10;
const DONE_TICKS: u32 = 20;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Assault {
    Runs,
    /// They are in the trench. The number is for how many ticks nobody of them
    /// has had anybody to shoot at.
    Inside(u32),
}

impl World {
    /// Whether a unit is running at a trench to get into it.
    pub fn is_charging(&self, unit: UnitId) -> bool {
        self.units[usize::from(unit.0)].assault.0 == Some(Assault::Runs)
    }

    /// Whether a unit is in a trench that it has charged into, and stays there.
    pub(super) fn fights_below(&self, unit: usize) -> bool {
        matches!(self.units[unit].assault.0, Some(Assault::Inside(_)))
    }

    fn is_below(&self, e: &Entity) -> bool {
        e.berth.is_none() && self.is_dug(cell_at(e.pos))
    }

    pub(super) fn middle_of_people(&self, unit: usize) -> Vec2 {
        let people = self.people(&self.units[unit]).iter();
        let people: Vec<usize> = people.map(|&m| self.index_of(m)).collect();
        self.middle_of(&people, |e| self.entities[e].pos)
    }

    /// Everybody whom a side sees in a trench of those who fight against it.
    fn seen_below(&self, owner: PlayerId) -> impl Iterator<Item = &Entity> {
        self.entities.iter().filter(move |e| {
            self.units[usize::from(e.unit.0)].owner != owner
                && !e.is_companion()
                && self.is_below(e)
                && self.is_seen(owner, e)
        })
    }

    /// The nearest of those whom a unit attacks, if most of those are in a
    /// trench.
    fn attacks_below(&self, unit: usize) -> Option<Vec2> {
        let u = &self.units[unit];
        if !matches!(
            u.orders.front(),
            Some(Order::Attack { .. } | Order::Move { attack: true, .. })
        ) {
            return None;
        }
        let wanted = self.attack_target(unit);
        let targets = u.members.iter();
        let targets = targets.filter_map(|&m| self.entities[self.index_of(m)].target);
        let targets = targets.map(|t| &self.entities[self.index_of(t)]);
        let targets: Vec<&Entity> = targets
            .filter(|e| wanted.is_none_or(|unit| e.unit == unit))
            .collect();
        self.nearest_below(&targets, self.middle_of_people(unit))
    }

    /// Where the nearest of some people is, if most of them are in a trench.
    fn nearest_below(&self, people: &[&Entity], from: Vec2) -> Option<Vec2> {
        let below = people.iter().filter(|e| self.is_below(e));
        if below.clone().count() * 2 <= people.len() {
            return None;
        }
        below.map(|e| e.pos).min_by_key(|&p| (p - from).length())
    }

    fn may_charge(&self, unit: usize) -> bool {
        let u = &self.units[unit];
        self.data.unit(u.kind).assaults.0.is_some()
            && !u.members.is_empty()
            && !u.pinned
            && u.assault.0.is_none()
            && self.garrisoned(unit).is_none()
            && !self.is_clearing(unit)
    }

    /// Squads that have become strong enough begin to run.
    pub(super) fn begin_charges(&mut self) {
        if !self.tick.is_multiple_of(LOOK_TICKS) || self.truce {
            return;
        }
        let ready = (0..self.units.len()).filter(|&i| self.may_charge(i));
        let ready = ready.filter_map(|i| Some((i, self.attacks_below(i)?)));
        let mut ready: Vec<(usize, Vec2)> = ready.collect();
        while let Some(&(first, at)) = ready.first() {
            let owner = self.units[first].owner;
            let is_here = |p: Vec2| (p - at).length() <= Fx::from_cm(STRETCH_CM);
            let (group, others): (Vec<_>, Vec<_>) = ready
                .into_iter()
                .partition(|&(i, p)| self.units[i].owner == owner && is_here(p));
            ready = others;
            let group: Vec<usize> = group.into_iter().map(|(i, _)| i).collect();
            let going = self.brave_enough(&group, at);
            self.run_at_it(&going);
        }
    }

    /// Whether some units would charge if they were told to attack another one
    /// now. Nothing if it is not in a trench, or if they never do.
    pub fn would_charge(&self, units: &[UnitId], target: UnitId) -> Option<bool> {
        let them = self.units.get(usize::from(target.0))?;
        let units = units.iter().map(|id| usize::from(id.0));
        let able: Vec<usize> = units
            .filter(|&i| {
                self.units.get(i).is_some_and(|u| {
                    let kind = self.data.unit(u.kind);
                    u.owner != them.owner && !u.members.is_empty() && kind.assaults.0.is_some()
                })
            })
            .filter(|&i| self.garrisoned(i).is_none())
            .collect();
        let &first = able.first().filter(|_| !self.truce)?;
        let people = self.people(them).iter();
        let people = people.map(|&m| &self.entities[self.index_of(m)]);
        let seen = people.filter(|e| self.is_seen(self.units[first].owner, e));
        let seen: Vec<&Entity> = seen.collect();
        let at = self.nearest_below(&seen, self.middle_of_people(first))?;
        Some(!self.brave_enough(&able, at).is_empty())
    }

    /// Those of a group that are strong enough to charge the same place now.
    fn brave_enough(&self, group: &[usize], at: Vec2) -> Vec<usize> {
        let Some(&first) = group.first() else {
            return Vec::new();
        };
        let owner = self.units[first].owner;
        let Some(kind) = self.data.unit(self.units[first].kind).assaults.0 else {
            return Vec::new();
        };
        let count = |i: &usize| self.people(&self.units[*i]).len();
        // Whoever has gone before counts, or the last ones would stay behind.
        let gone = self.gone_to(owner, at, group);
        let theirs = self.strength_around(owner, at, kind);
        let close = |i: &&usize| (self.middle_of_people(**i) - at).length() <= kind.close;
        let close: Vec<usize> = group.iter().filter(close).copied().collect();
        let strong = |who: &[usize], close: bool| {
            let ours: usize = who.iter().map(count).sum();
            ours > 0 && kind.dares(ours + gone, theirs, close)
        };
        if strong(group, false) {
            group.to_vec()
        } else if strong(&close, true) {
            close
        } else {
            Vec::new()
        }
    }

    /// How many people of a side have charged there, without some units.
    fn gone_to(&self, owner: PlayerId, at: Vec2, without: &[usize]) -> usize {
        let units = self.units.iter().filter(|u| {
            let there = (u.post - at).length() <= Fx::from_cm(STRETCH_CM);
            let counts = !without.contains(&usize::from(u.id.0));
            u.owner == owner && u.assault.0.is_some() && there && counts
        });
        units.map(|u| self.people(u).len()).sum()
    }

    /// Whether a unit that charges is no longer as strong as those it runs at.
    /// Somebody may have turned up whom it did not see from further away.
    fn is_too_weak(&self, unit: usize) -> bool {
        let (owner, at) = (self.units[unit].owner, self.units[unit].post);
        let kind = self.data.unit(self.units[unit].kind).assaults.0;
        let left = (self.middle_of_people(unit) - at).length();
        kind.is_some_and(|kind| {
            left > Fx::from_cm(ALMOST_CM)
                && self.gone_to(owner, at, &[]) as i32 * 100 < self.strength_around(owner, at, kind)
        })
    }

    /// How much those count who could stop a charge there, in percent of
    /// somebody with a rifle.
    fn strength_around(&self, owner: PlayerId, at: Vec2, kind: AssaultKind) -> i32 {
        let near = |e: &&Entity| (e.pos - at).length() <= Fx::from_cm(COVERED_CM);
        let armed = self.entities.iter().filter(|e| e.weapon.is_some());
        let mut sum = 0;
        for e in armed.filter(near) {
            let unit = &self.units[usize::from(e.unit.0)];
            if unit.owner == owner || e.is_companion() || !self.is_seen(owner, e) {
                continue;
            }
            let gun = self.weapon_of(e).is_some_and(|w| w.has_arc());
            let heavy = gun || self.data.unit(unit.kind).steers;
            let low = unit.pinned || unit.suppression >= SUPPRESSED;
            sum += if heavy { kind.gun } else { 1 } * if low { kind.low } else { 100 };
        }
        sum
    }

    /// Sends units into the trench, each to where the nearest enemy is.
    fn run_at_it(&mut self, units: &[usize]) {
        let Some(&first) = units.first() else { return };
        let owner = self.units[first].owner;
        let mut claims = self.claims(owner, units, self.units[first].kind);
        for &i in units {
            let from = self.middle_of_people(i);
            let below = self.seen_below(owner).map(|e| e.pos);
            let Some(at) = below.min_by_key(|&p| (p - from).length()) else {
                continue;
            };
            self.refresh_grid(i);
            let grid = self.grid(&self.units[i]);
            let Some((route, post)) = self.route_to(grid, i, at, &mut Vec::new()) else {
                continue;
            };
            let places = self.places_below(i, at, &mut claims);
            self.assign(i, &places);
            self.flows.request(route);
            let unit = &mut self.units[i];
            (unit.route, unit.diverted, unit.post) = (Some(route), false, post);
            (unit.halted, unit.quiet) = (false, 0);
            unit.assault = Added(Some(Assault::Runs));
        }
    }

    /// A place in the trench for each of a unit, as close to somebody there as
    /// possible, or beside it once that is full.
    fn places_below(&self, unit: usize, at: Vec2, claims: &mut Crowd) -> Vec<Vec2> {
        let grid = self.grid(&self.units[unit]);
        let radius = self.data.unit(self.units[unit].kind).radius;
        let mut below: Vec<Vec2> = Vec::new();
        grid.each_within(at, Fx::from_cm(PLACES_CM), |cell| {
            let place = grid.centre(cell);
            if grid.fits(cell) && self.is_dug(cell_at(place)) {
                below.push(place);
            }
        });
        below.sort_unstable_by_key(|&p| ((p - at).length(), p.x, p.z));
        let mut below = below.into_iter();
        let mut places = Vec::new();
        for _ in self.people(&self.units[unit]) {
            let is_free = |p: Vec2| claims.near(p, radius).next().is_none();
            let place = below.find(|&p| is_free(p)).unwrap_or_else(|| {
                let free = |cell| grid.fits(cell) && is_free(grid.centre(cell));
                let beside = grid.nearest(at, BESIDE, free);
                beside.map_or(at, |cell| grid.centre(cell))
            });
            claims.add(Circle {
                tag: usize::MAX,
                pos: place,
                radius,
            });
            places.push(place);
        }
        places
    }

    /// What those do who charge, instead of what is usual on the way. Returns
    /// false for all others.
    pub(super) fn carry_on_charge(&mut self, i: usize) -> bool {
        let Some(assault) = self.units[i].assault.0 else {
            return false;
        };
        match assault {
            // They get down where they are, and may try again later.
            Assault::Runs
                if self.units[i].pinned
                    || self.tick.is_multiple_of(LOOK_TICKS) && self.is_too_weak(i) =>
            {
                self.units[i].assault = Added(None);
                self.units[i].halted = true;
                self.halt(i);
            }
            Assault::Runs => {
                let there = |m: &EntityId| self.entities[self.index_of(*m)].goal.is_none();
                if self.people(&self.units[i]).iter().all(there) {
                    self.units[i].halted = true;
                    self.halt(i);
                    self.units[i].assault = Added(Some(Assault::Inside(0)));
                }
            }
            Assault::Inside(quiet) => {
                let members = self.units[i].members.iter();
                let mut aims = members.map(|&m| self.entities[self.index_of(m)].target);
                let quiet = if aims.any(|t| t.is_some()) {
                    0
                } else {
                    quiet + 1
                };
                self.units[i].assault = Added(Some(Assault::Inside(quiet)));
                if quiet >= NEXT_TICKS && !self.units[i].pinned && self.is_next_close(i) {
                    self.run_at_it(&[i]);
                } else if quiet >= DONE_TICKS {
                    self.begin_orders(&[i]);
                }
            }
        }
        true
    }

    /// Whether somebody is left in the trench whom they do not see from where
    /// they are.
    fn is_next_close(&self, unit: usize) -> bool {
        let from = self.middle_of_people(unit);
        let mut below = self.seen_below(self.units[unit].owner);
        below.any(|e| (e.pos - from).length() <= Fx::from_cm(STRETCH_CM))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::{alive, go, run, spawn};
    use alloc::vec;

    const BEHIND: [i32; 2] = [6_400, 11_000];
    const AWAY: [i32; 2] = [6_400, 1_000];

    /// Flat ground on which squads assault, with a trench or a low wall from
    /// west to east at z = 80 m.
    fn ground(line: impl Fn(&mut Terrain)) -> World {
        let assaults = r#""squad": { "assaults": {
            "odds_percent": 250, "close_odds_percent": 150, "close_cm": 2500,
            "low_percent": 50, "gun_counts": 12
        },"#;
        let data = DATA.replacen(r#""squad": {"#, assaults, 1);
        let mut terrain = Terrain::flat(128);
        line(&mut terrain);
        World::new(GameData::from_json(&data).unwrap(), terrain, 1)
    }

    fn trench() -> World {
        ground(|t| t.dig_trench(&[[4_000, 8_000], [9_000, 8_000]]))
    }

    /// Nobody is hurt, and a unit is as frightened as that all the time.
    fn hold(w: &mut World, ticks: u32, frights: &[(UnitId, i32)], charging: &mut Vec<UnitId>) {
        for _ in 0..ticks {
            for e in &mut w.entities {
                e.health = 10_000;
            }
            for &(unit, fright) in frights {
                let unit = &mut w.units[usize::from(unit.0)];
                unit.suppression = fright;
                unit.pinned = fright >= crate::world::PINNED;
            }
            w.step();
            for i in 0..w.units.len() {
                let unit = w.units[i].id;
                if w.is_charging(unit) && !charging.contains(&unit) {
                    charging.push(unit);
                }
            }
        }
    }

    /// Those who have charged by then.
    fn who(w: &mut World, ticks: u32, frights: &[(UnitId, i32)]) -> Vec<UnitId> {
        let mut charging = Vec::new();
        hold(w, ticks, frights, &mut charging);
        charging.sort_unstable();
        charging
    }

    fn below(w: &World, unit: UnitId) -> usize {
        let mine = w.entities.iter().filter(|e| e.unit == unit);
        mine.filter(|e| w.is_below(e)).count()
    }

    /// Two squads of four in range of the trench, where another one is.
    fn two_against_one(w: &mut World) -> [UnitId; 3] {
        let them = spawn(w, 0, "squad", [6_400, 8_000]);
        let one = spawn(w, 1, "squad", [6_000, 4_000]);
        let two = spawn(w, 1, "squad", [6_800, 4_000]);
        [them, one, two]
    }

    #[test]
    fn they_charge_into_the_trench_once_those_inside_have_their_heads_down() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        let calm = [(them, 0), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 200, &calm), [], "8 against 4 is not enough");
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 300, &low), [one, two]);
        assert_eq!([below(&w, one), below(&w, two)], [4, 4]);
        assert!(!w.is_charging(one), "they are there");
    }

    #[test]
    fn they_are_counted_together_and_go_together() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        go(&mut w, 1, one, BEHIND, true);
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 200, &low), [], "4 against 4 with heads down");
        go(&mut w, 1, two, BEHIND, true);
        let start = |w: &World| [w.is_charging(one), w.is_charging(two)];
        while start(&w) == [false; 2] {
            assert!(w.tick() < 400, "nobody goes");
            who(&mut w, 1, &low);
        }
        assert_eq!(start(&w), [true; 2]);
    }

    #[test]
    fn fewer_go_from_close_by() {
        let mut w = trench();
        let them = spawn(&mut w, 0, "squad", [6_400, 8_000]);
        let one = spawn(&mut w, 1, "squad", [6_000, 6_000]);
        let two = spawn(&mut w, 1, "squad", [6_800, 6_000]);
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        assert_eq!(
            who(&mut w, 60, &[(them, 0), (one, 0), (two, 0)]),
            [one, two]
        );
    }

    #[test]
    fn whoever_covers_the_trench_counts_too_and_a_gun_for_many() {
        let try_with = |kind: &str, at: [i32; 2]| {
            let mut w = trench();
            let [them, one, two] = two_against_one(&mut w);
            let other = spawn(&mut w, 0, kind, at);
            go(&mut w, 1, one, BEHIND, true);
            go(&mut w, 1, two, BEHIND, true);
            let low = [(them, SUPPRESSED), (other, 0), (one, 0), (two, 0)];
            who(&mut w, 200, &low).len()
        };
        assert_eq!(try_with("squad", [6_400, 9_500]), 0);
        assert_eq!(try_with("gunners", [6_400, 9_500]), 0);
        assert_eq!(try_with("tank", [6_400, 9_500]), 0);
        assert_eq!(try_with("squad", [6_400, 12_500]), 2, "too far away");
    }

    #[test]
    fn an_order_to_attack_somebody_ends_in_a_charge_as_well() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        let action = Action::Attack {
            units: vec![one, two],
            target: them,
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &action));
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        let end = |w: &World| {
            let last = w.route_ahead(one).way.last().copied();
            last.is_some_and(|at| w.is_dug(cell_at(at)))
        };
        assert!(!end(&w), "they will shoot from outside");
        assert_eq!(who(&mut w, 40, &low), [one, two]);
        assert!(end(&w), "the way that is shown leads into the trench");
        who(&mut w, 260, &low);
        assert_eq!([below(&w, one), below(&w, two)], [4, 4]);
        w.kill(them);
        who(&mut w, 60, &[]);
        assert!(w.unit_is_idle(one) && w.unit_is_idle(two));
        assert_eq!([below(&w, one), below(&w, two)], [4, 4], "it is theirs now");
    }

    #[test]
    fn only_an_attack_ends_in_a_charge_and_only_one_on_a_trench() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 60, &low), [], "nobody told them to attack");
        go(&mut w, 1, one, [6_000, 5_000], false);
        let guard = Action::Guard {
            units: vec![two],
            target: one,
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &guard));
        assert_eq!(who(&mut w, 200, &low), []);

        let mut w = ground(|t| t.lay_wall(&[[4_000, 8_000], [9_000, 8_000]]));
        let [them, one, two] = two_against_one(&mut w);
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 200, &low), [], "a low wall is no trench");
    }

    #[test]
    fn they_run_round_mines_that_they_know_of() {
        for known in [true, false] {
            let mut w = trench();
            let [them, one, two] = two_against_one(&mut w);
            for x in [5_600, 5_900, 6_200, 6_500, 6_800, 7_100] {
                w.lay_mine(PlayerId(0), Vec2::from_cm([x, 7_000]));
            }
            if known {
                w.find_all_mines(PlayerId(1));
            }
            go(&mut w, 1, one, BEHIND, true);
            go(&mut w, 1, two, BEHIND, true);
            let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
            assert_eq!(who(&mut w, 400, &low), [one, two]);
            assert_eq!([below(&w, one), below(&w, two)], [4, 4]);
            assert_eq!(w.mines(None).count() == 6, known);
        }
    }

    #[test]
    fn any_order_ends_it_at_once() {
        for stop in [false, true] {
            let mut w = trench();
            let [them, one, two] = two_against_one(&mut w);
            go(&mut w, 1, one, BEHIND, true);
            go(&mut w, 1, two, BEHIND, true);
            who(&mut w, 60, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
            assert!(w.is_charging(one));
            if stop {
                let units = vec![one];
                assert!(w.apply(PlayerId(1), &Action::Stop { units }));
            } else {
                go(&mut w, 1, one, AWAY, false);
            }
            assert!(!w.is_charging(one));
            assert!(w.is_charging(two), "nobody told them anything");
            who(&mut w, 300, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
            assert_eq!([below(&w, one), below(&w, two)], [0, 4]);
        }
    }

    #[test]
    fn whoever_is_pinned_on_the_way_gets_down_and_tries_again_later() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        who(&mut w, 60, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
        assert!(w.is_charging(one));
        let caught = [(them, SUPPRESSED), (one, crate::world::PINNED), (two, 0)];
        who(&mut w, 2, &caught);
        assert!(!w.is_charging(one));
        assert_eq!(who(&mut w, 200, &caught), [two]);
        assert_eq!([below(&w, one), below(&w, two)], [0, 4]);
        // The others are in there already, so they count.
        who(&mut w, 300, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
        assert_eq!(below(&w, one), 4);
    }

    #[test]
    fn they_give_up_when_more_turn_up_than_they_are_unless_they_are_almost_there() {
        for (ticks, stays) in [(60, 0), (190, 8)] {
            let mut w = trench();
            let [them, one, two] = two_against_one(&mut w);
            go(&mut w, 1, one, BEHIND, true);
            go(&mut w, 1, two, BEHIND, true);
            who(&mut w, ticks, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
            assert!(w.is_charging(one) && w.is_charging(two));
            let gun = spawn(&mut w, 0, "gunners", [6_400, 9_500]);
            let more = [(them, SUPPRESSED), (gun, 0), (one, 0), (two, 0)];
            who(&mut w, 200, &more);
            assert_eq!(
                below(&w, one) + below(&w, two),
                stays,
                "after {ticks} ticks"
            );
        }
    }

    #[test]
    fn they_take_the_trench_and_go_on_with_their_order() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        let three = spawn(&mut w, 1, "squad", [7_600, 4_000]);
        let further = spawn(&mut w, 0, "squad", [8_200, 8_000]);
        let ours = [one, two, three];
        for unit in ours {
            go(&mut w, 1, unit, BEHIND, true);
        }
        for _ in 0..1_500 {
            for unit in [them, further] {
                w.units[usize::from(unit.0)].suppression = SUPPRESSED;
            }
            run(&mut w, 1);
        }
        assert_eq!([alive(&w, them), alive(&w, further)], [0, 0]);
        let left: Vec<UnitId> = ours.into_iter().filter(|&u| alive(&w, u) > 0).collect();
        assert!(!left.is_empty());
        for unit in left {
            assert!(w.unit_is_idle(unit), "it is still on its way");
            let at = w.middle_of_people(usize::from(unit.0));
            assert!((at - Vec2::from_cm(BEHIND)).length() < Fx::from_int(12));
        }
    }

    #[test]
    fn it_can_be_told_before_the_order_is_given() {
        let mut w = trench();
        let [them, one, two] = two_against_one(&mut w);
        let open = spawn(&mut w, 0, "squad", [6_400, 6_000]);
        let gunners = spawn(&mut w, 1, "gunners", [6_400, 3_000]);
        assert_eq!(w.would_charge(&[one, two], them), Some(false));
        w.kill(open);
        w.units[usize::from(them.0)].suppression = SUPPRESSED;
        assert_eq!(w.would_charge(&[one, two], them), Some(true));
        assert_eq!(w.would_charge(&[one], them), Some(false));
        assert_eq!(w.would_charge(&[gunners], them), None, "they never do");
        assert_eq!(w.would_charge(&[them], one), None, "nobody is in a trench");
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        who(&mut w, 60, &[(them, SUPPRESSED), (one, 0), (two, 0)]);
        assert!(w.is_charging(one));
        let fresh = |w: &mut World| w.units[usize::from(them.0)].suppression = 0;
        fresh(&mut w);
        assert_eq!(w.would_charge(&[one], them), Some(false), "counted once");
        assert_eq!(w.would_charge(&[], them), None);
    }

    #[test]
    fn those_who_find_no_room_in_it_stay_beside_it() {
        let mut w = ground(|t| t.dig_trench(&[[6_200, 8_000], [6_600, 8_000]]));
        let [them, one, two] = two_against_one(&mut w);
        go(&mut w, 1, one, BEHIND, true);
        go(&mut w, 1, two, BEHIND, true);
        let low = [(them, SUPPRESSED), (one, 0), (two, 0)];
        assert_eq!(who(&mut w, 400, &low), [one, two]);
        assert!(
            !w.is_charging(one) && !w.is_charging(two),
            "they wait for room"
        );
    }
}
