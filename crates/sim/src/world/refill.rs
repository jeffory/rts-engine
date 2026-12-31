//! New people for those who have fallen back. They come one after the other at a
//! side's own edge of the map, and the wounded are treated there. Nothing of that
//! happens under fire or with an enemy close by, and there is no end of a battle
//! in which it brings more than so many.

use super::{Added, Entity, EntityId, MOST_ENTITIES, Refuge, World, new_entity};
use crate::command::{PlayerId, UnitId};
use crate::data::UnitKindId;
use crate::fall_back::Refill;
use crate::fx::{Fx, Vec2};
use crate::nav::Cell;
use alloc::vec::Vec;

/// Waves that come within this time get the room that there is on a full map.
const WAVE_TICKS: u32 = 600;
/// They come on the map this far from its edge.
const GATE_M: i32 = 6;
/// How far from there somebody may stand in the way, in cells.
const NEAR: i32 = 20;
const SECOND: u32 = crate::TICK_RATE as u32;

/// A side of which somebody has fallen back.
#[derive(Clone, Hash, Debug)]
pub(super) struct Side {
    pub player: PlayerId,
    /// Those who have come so far. Companions are counted apart, for the report.
    people: u32,
    companions: u32,
}

impl Side {
    pub fn new(player: PlayerId) -> Side {
        Side {
            player,
            people: 0,
            companions: 0,
        }
    }
}

/// Why nobody comes to a unit now.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kept {
    UnderFire = 1,
    EnemyNear = 2,
    NobodyLeft = 3,
    MapFull = 4,
}

/// How it stands with a unit that is where new people come, and lacks something.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Tended {
    pub unit: UnitId,
    pub kept: Option<Kept>,
    /// How many it has now and at full strength, with companions.
    pub has: usize,
    pub full: usize,
    /// Whether the next one is a companion.
    pub companion: bool,
    /// How far the next one is, in percent, and the ticks until then.
    pub percent: u32,
    pub ticks: u32,
    /// Of those who are there, in percent.
    pub health: i32,
}

impl World {
    /// Brings new people to those who have fallen back, and heals the wounded.
    pub(super) fn refill(&mut self) {
        if self.retreats.0.as_ref().is_none_or(|r| r.sides.is_empty()) {
            return;
        }
        let Some(rules) = self.data.fall_back().map(|rules| rules.refill.clone()) else {
            return;
        };
        for i in 0..self.units.len() {
            if !self.is_tended(i) || !self.lacks_something(i) {
                continue;
            }
            let kept = self.kept_from(i, &rules);
            if matches!(kept, Some(Kept::UnderFire | Kept::EnemyNear)) {
                continue;
            }
            if self.tick.is_multiple_of(SECOND) {
                self.heal(i, rules.heals);
            }
            let Some((needs, companion)) = self.next_one(i, &rules).filter(|_| kept.is_none())
            else {
                continue;
            };
            let waited = self.units[i].refill.0.unwrap_or(0) + 1;
            let comes = waited >= needs;
            self.units[i].refill = Added(Some(if comes { 0 } else { waited }));
            if comes {
                self.join(i, companion);
            }
        }
    }

    /// Whether a unit is where new people come. Vehicles get nothing there.
    fn is_tended(&self, unit: usize) -> bool {
        let Refuge { edge, .. } = match self.refuge(self.units[unit].owner) {
            Some(refuge) => refuge,
            None => return false,
        };
        let sides = self.retreats.0.iter().flat_map(|r| &r.sides);
        sides.clone().any(|s| s.player == self.units[unit].owner)
            && !self.data.unit(self.units[unit].kind).steers
            && self.is_at_rest_near(unit, edge)
    }

    fn lacks_something(&self, unit: usize) -> bool {
        self.missing(unit) > 0 || self.health_of(unit) < 100
    }

    fn missing(&self, unit: usize) -> usize {
        let unit = &self.units[unit];
        let heads = self.data.unit(unit.kind).heads();
        heads.saturating_sub(unit.members.len())
    }

    /// Of those who are alive, in percent. Only whoever lacks nothing has 100.
    fn health_of(&self, unit: usize) -> i32 {
        let members = self.units[unit].members.iter();
        let members = members.map(|&m| &self.entities[self.index_of(m)]);
        let (has, whole) = members.fold((0, 0), |(has, whole), e| {
            let most = self.data.unit(self.kind_of(e)).health;
            (has + e.health.min(most), whole + most)
        });
        has * 100 / whole.max(1)
    }

    fn kept_from(&self, unit: usize, rules: &Refill) -> Option<Kept> {
        let Refuge { edge, .. } = self.refuge(self.units[unit].owner)?;
        let waits = self.missing(unit) > 0;
        let unit = &self.units[unit];
        if unit.fired_on > 0 && unit.fired_on + rules.quiet > self.tick {
            return Some(Kept::UnderFire);
        }
        let near = |at: &Vec2| (*at - edge).length() < rules.clear;
        if self.whereabouts(unit.owner).iter().any(near) {
            return Some(Kept::EnemyNear);
        }
        // Whoever is only wounded waits for nobody.
        if !waits {
            return None;
        }
        if self.can_still_come(unit.owner) == 0 {
            return Some(Kept::NobodyLeft);
        }
        let soon = self.arrivals.iter();
        let soon = soon.take_while(|a| a.tick < self.tick + WAVE_TICKS);
        let soon: usize = soon.map(|a| self.data.unit(a.kind).heads()).sum();
        let at_limit = self.side_of(unit.owner).is_some() && !self.has_room_for(unit.owner, 1);
        (at_limit || self.entities.len() + soon >= MOST_ENTITIES).then_some(Kept::MapFull)
    }

    /// How many new people a side can still get in this battle.
    pub fn can_still_come(&self, player: PlayerId) -> u32 {
        let most = self.data.fall_back().map_or(0, |rules| rules.refill.most);
        let mut sides = self.retreats.0.iter().flat_map(|r| &r.sides);
        let came = sides.find(|s| s.player == player);
        most.saturating_sub(came.map_or(0, |s| s.people + s.companions))
    }

    /// How many people have come to a side, without companions.
    pub(crate) fn came(&self, player: PlayerId) -> u32 {
        let mut sides = self.retreats.0.iter().flat_map(|r| &r.sides);
        sides.find(|s| s.player == player).map_or(0, |s| s.people)
    }

    /// How long it takes until the next one is there, and what that is if it is
    /// a companion.
    fn next_one(&self, unit: usize, rules: &Refill) -> Option<(u32, Option<UnitKindId>)> {
        let kind = self.data.unit(self.units[unit].kind);
        if self.people(&self.units[unit]).len() < usize::from(kind.members) {
            return Some((rules.person, None));
        }
        let it = kind.companion.0.filter(|_| self.missing(unit) > 0)?;
        Some((rules.companion, Some(it.kind)))
    }

    fn heal(&mut self, unit: usize, more: i32) {
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let most = self.data.unit(self.kind_of(&self.entities[e])).health;
            let health = &mut self.entities[e].health;
            *health = (*health).max((*health + more).min(most));
        }
    }

    /// Somebody new comes on the map and goes to stand with a unit.
    fn join(&mut self, unit: usize, companion: Option<UnitKindId>) {
        let post = self.place_of(self.units[unit].id);
        let post = post.unwrap_or(self.units[unit].post);
        let refuge = self.refuge(self.units[unit].owner);
        let gate = refuge.map_or(post, |refuge| self.gate_to(refuge.edge));
        let kind = companion.unwrap_or(self.units[unit].kind);
        let def = self.data.unit(kind);
        let owner = self.units[unit].owner;
        let grid = &self.grids_of(owner)[usize::from(def.movement)];
        let open = |c: Cell| grid.fits(c) && !grid.trapped(c);
        let clear = |c: Cell| {
            let at = grid.centre(c);
            let apart = |e: &Entity| def.radius + self.data.unit(self.kind_of(e)).radius;
            let mut all = self.entities.iter();
            open(c) && all.all(|e| (e.pos - at).length() > apart(e))
        };
        let claims = self.claims(owner, &[], self.units[unit].kind);
        let room = def.spacing / Fx::from_int(2);
        let free = |c: Cell| open(c) && claims.near(grid.centre(c), room).next().is_none();
        let find = |at: Vec2, fits: &dyn Fn(Cell) -> bool| {
            let cell = grid.nearest(at, NEAR, fits);
            cell.map_or(at, |c| grid.centre(c))
        };
        let (from, goal) = (find(gate, &clear), find(post, &free));
        let id = EntityId(self.next_entity);
        self.next_entity += 1;
        let ahead = (post - gate).with_length(Fx::from_int(1));
        let name = self.units[unit].id;
        let mut new = new_entity(id, name, Added(companion), def, from, ahead);
        new.head_for(Some(goal));
        self.entities.push(new);
        // A companion stays the last one.
        let last = companion.is_none() && self.companion_of(&self.units[unit]).is_some();
        let members = &mut self.units[unit].members;
        members.insert(members.len() - usize::from(last), id);
        if companion.is_none() {
            self.share_lessons(unit);
        }
        self.hand_out_weapons(unit);
        for side in self.retreats.0.iter_mut().flat_map(|r| &mut r.sides) {
            if side.player == owner {
                side.people += u32::from(companion.is_none());
                side.companions += u32::from(companion.is_some());
            }
        }
    }

    /// Where new people come on the map, if they are to go to a place near its edge.
    fn gate_to(&self, edge: Vec2) -> Vec2 {
        let size = Fx::from_int(self.terrain.size() as i32);
        let near = Fx::from_int(GATE_M);
        let gates = [
            (edge.x, Vec2::new(near, edge.z)),
            (size - edge.x, Vec2::new(size - near, edge.z)),
            (edge.z, Vec2::new(edge.x, near)),
            (size - edge.z, Vec2::new(edge.x, size - near)),
        ];
        let nearest = gates.into_iter().min_by_key(|gate| gate.0);
        nearest.map_or(edge, |gate| gate.1)
    }

    /// Those of a player's units that are where new people come and lack something.
    pub fn tended(&self, player: PlayerId) -> Vec<Tended> {
        let Some(rules) = self.data.fall_back().map(|rules| &rules.refill) else {
            return Vec::new();
        };
        let own = (0..self.units.len()).filter(|&i| self.units[i].owner == player);
        let own = own.filter(|&i| self.is_tended(i) && self.lacks_something(i));
        own.map(|i| {
            let waited = self.units[i].refill.0.unwrap_or(0);
            let next = self.next_one(i, rules);
            let needs = next.map_or(0, |(needs, _)| needs);
            Tended {
                unit: self.units[i].id,
                kept: self.kept_from(i, rules),
                has: self.units[i].members.len(),
                full: self.data.unit(self.units[i].kind).heads(),
                companion: next.is_some_and(|(_, companion)| companion.is_some()),
                percent: (waited * 100).checked_div(needs).unwrap_or(0).min(100),
                ticks: needs.saturating_sub(waited),
                health: self.health_of(i),
            }
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::hash::state_hash;
    use crate::testing::battle::*;
    use crate::testing::dark::asked;
    use crate::view::View;
    use crate::weapon::WeaponId;
    use crate::world::combat::Harm;
    use alloc::format;

    const ME: PlayerId = PlayerId(0);
    const NORTH: [i32; 2] = [6_400, 1_000];
    /// Near the edge that is theirs with an enemy in the north.
    const BACK: [i32; 2] = [6_400, 10_500];

    fn fall_back(w: &mut World, units: &[UnitId]) {
        let units = units.to_vec();
        assert!(w.apply(ME, &Action::FallBack { units }));
    }

    fn cut_down(w: &mut World, unit: UnitId, to: usize) {
        w.thin_out(unit, to);
        assert_eq!(alive(w, unit), to);
    }

    /// A unit at its edge of the map, of whom so many are left.
    fn thinned(kind: &str, left: usize) -> (World, UnitId) {
        let mut w = field();
        let unit = spawn(&mut w, 0, kind, BACK);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        cut_down(&mut w, unit, left);
        (w, unit)
    }

    fn members(w: &World, unit: UnitId) -> Vec<&Entity> {
        w.entities.iter().filter(|e| e.unit == unit).collect()
    }

    fn heads(w: &World, unit: UnitId) -> usize {
        w.units()[usize::from(unit.0)].members.len()
    }

    fn told(w: &World, unit: UnitId) -> Option<Tended> {
        w.tended(ME).into_iter().find(|one| one.unit == unit)
    }

    #[test]
    fn a_side_in_a_match_gets_nobody_beyond_its_limit() {
        use crate::testing::matches::{begun, seconds, unit};
        let mut w = begun();
        let squad = unit(&w, ME, "squad");
        w.thin_out(squad, 1);
        fall_back(&mut w, &[squad]);
        seconds(&mut w, 1);
        // The limit of this side is 30.
        while w.heads(ME) + 4 <= 30 {
            spawn(&mut w, 0, "squad", [6_400, 9_000]);
        }
        while w.heads(ME) < 30 {
            spawn(&mut w, 0, "tank", [3_000, 9_000]);
        }
        seconds(&mut w, 30);
        assert_eq!(heads(&w, squad), 1);
        assert_eq!(told(&w, squad).unwrap().kept, Some(Kept::MapFull));
        let tank = unit(&w, ME, "tank");
        w.kill(tank);
        seconds(&mut w, 30);
        assert_eq!(heads(&w, squad), 2);
    }

    #[test]
    fn one_comes_after_the_other_until_all_are_there() {
        let (mut w, squad) = thinned("squad", 1);
        run(&mut w, 100);
        assert_eq!(heads(&w, squad), 1, "nobody has said that they fall back");
        fall_back(&mut w, &[squad]);
        assert!(w.unit_is_idle(squad), "they are there already");
        // Two seconds for each.
        run(&mut w, 39);
        let one = told(&w, squad).unwrap();
        assert_eq!((one.kept, one.has, one.full), (None, 1, 4));
        assert_eq!((one.percent, one.ticks), (97, 1));
        for has in 2..=4 {
            run(&mut w, if has == 2 { 1 } else { 40 });
            assert_eq!(heads(&w, squad), has);
        }
        run(&mut w, 200);
        assert_eq!(heads(&w, squad), 4);
        assert_eq!(told(&w, squad), None);
        assert_eq!((w.came(ME), w.can_still_come(ME)), (3, 3));
        // They stand together, each with room for themselves and with a weapon.
        let places: Vec<Vec2> = members(&w, squad).iter().map(|e| e.pos).collect();
        for (i, a) in places.iter().enumerate() {
            assert!((*a - places[0]).length() < Fx::from_int(6));
            let mut others = places[i + 1..].iter();
            assert!(others.all(|b| (*a - *b).length() > Fx::from_cm(100)));
        }
        assert!(
            members(&w, squad)
                .iter()
                .all(|e| e.weapon.is_some() && e.goal.is_none())
        );
    }

    #[test]
    fn a_page_is_told_how_it_stands_with_its_own_people() {
        let (mut w, squad) = thinned("squad", 1);
        w.raise_fog();
        let view = View::new(ME, &w);
        let ask = |w: &World, player: u8| {
            asked(w, &view, &format!(r#"{{"refuge":{{"player":{player}}}}}"#))
        };
        let edge = [6_450, 10_850, 6_450, 10_850, 1_600, 0];
        assert_eq!(ask(&w, 0), [&edge[..], &[6]].concat());
        fall_back(&mut w, &[squad]);
        run(&mut w, 60);
        let waits = [0, 0, 2, 4, 0, 50, 20, 100];
        assert_eq!(ask(&w, 0), [&edge[..], &[5], &waits].concat());
        w.units[0].fired_on = w.tick;
        assert_eq!(ask(&w, 0)[8], Kept::UnderFire as i32);
        assert!(ask(&w, 1).is_empty());
    }

    #[test]
    fn they_come_from_the_edge_of_the_map() {
        let (mut w, squad) = thinned("squad", 3);
        fall_back(&mut w, &[squad]);
        run(&mut w, 40);
        let new = w.entities().last().unwrap();
        assert_eq!(new.unit, squad);
        assert!(new.pos.z > Fx::from_int(128 - 8), "{:?}", new.pos.to_cm());
        assert!(new.goal.is_some());
    }

    #[test]
    fn a_unit_that_falls_back_is_full_again_some_time_later() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_000]);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        cut_down(&mut w, squad, 2);
        fall_back(&mut w, &[squad]);
        run(&mut w, 60);
        assert_eq!(
            (heads(&w, squad), told(&w, squad)),
            (2, None),
            "still on the way"
        );
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        until(&mut w, 100, |w| heads(w, squad) == 4);
    }

    #[test]
    fn a_team_gets_its_people_first_and_then_its_companion() {
        let (mut w, team) = thinned("team", 1);
        let kind = |w: &World| w.data().unit(w.units()[0].kind).clone();
        assert!(kind(&w).companion.0.is_some());
        fall_back(&mut w, &[team]);
        run(&mut w, 20);
        let is_it = |w: &World| w.companion_of(&w.units()[0]).is_some();
        assert!(!is_it(&w));
        assert!(!told(&w, team).unwrap().companion);
        until(&mut w, 200, |w| {
            alive(w, team) == usize::from(kind(w).members)
        });
        assert!(told(&w, team).unwrap().companion);
        let waited = until(&mut w, 200, is_it);
        assert_eq!(waited, 80, "that takes longer");
        assert_eq!(told(&w, team), None);
        assert_eq!(heads(&w, team), kind(&w).heads());
        assert_eq!(w.came(ME) + 1, 6 - w.can_still_come(ME));
        // Another person who comes later is still in front of it.
        let first = w.units()[0].members[0];
        let i = w.index_of(first);
        w.entities[i].health = 0;
        w.bury_the_dead();
        until(&mut w, 200, |w| heads(w, team) == kind(w).heads());
        assert!(is_it(&w));
        assert_eq!(w.people(&w.units()[0]).len(), usize::from(kind(&w).members));
        assert!(members(&w, team)[0].weapon.is_some());
    }

    #[test]
    fn the_wounded_are_treated_and_vehicles_are_not() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", BACK);
        let truck = spawn(&mut w, 0, "truck", [7_400, 10_500]);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        for i in [1, 4] {
            w.entities[i].health = 35;
        }
        fall_back(&mut w, &[squad, truck]);
        until(&mut w, 200, |w| {
            w.unit_is_idle(squad) && w.unit_is_idle(truck)
        });
        let before = w.entities[1].health;
        run(&mut w, 40);
        assert_eq!(w.entities[1].health, before + 20);
        assert!((80..100).contains(&told(&w, squad).unwrap().health));
        run(&mut w, 200);
        assert_eq!((w.entities[1].health, w.entities[4].health), (100, 35));
        assert_eq!(told(&w, squad), None);
        assert_eq!(told(&w, truck), None);
        assert_eq!(w.came(ME), 0);
    }

    #[test]
    fn nobody_comes_under_fire_or_with_an_enemy_close_by() {
        let (mut w, squad) = thinned("squad", 1);
        fall_back(&mut w, &[squad]);
        run(&mut w, 30);
        w.units[0].fired_on = w.tick;
        run(&mut w, 99);
        assert_eq!(told(&w, squad).unwrap().kept, Some(Kept::UnderFire));
        assert_eq!(heads(&w, squad), 1);
        // The time before that is not lost.
        run(&mut w, 11);
        assert_eq!(heads(&w, squad), 2);

        w.declare_truce();
        let enemy = spawn(&mut w, 1, "truck", [6_400, 8_500]);
        run(&mut w, 200);
        assert_eq!(told(&w, squad).unwrap().kept, Some(Kept::EnemyNear));
        assert_eq!(heads(&w, squad), 2);
        w.kill(enemy);
        run(&mut w, 60);
        assert!(heads(&w, squad) > 2);
    }

    #[test]
    fn a_side_only_gets_so_many_in_a_battle() {
        let (mut w, first) = thinned("squad", 1);
        let second = spawn(&mut w, 0, "squad", [7_400, 10_500]);
        let third = spawn(&mut w, 0, "squad", [5_400, 10_500]);
        for unit in [second, third] {
            cut_down(&mut w, unit, 1);
        }
        fall_back(&mut w, &[first, second, third]);
        run(&mut w, 400);
        let all: usize = [first, second, third].map(|u| heads(&w, u)).iter().sum();
        assert_eq!((all, w.came(ME), w.can_still_come(ME)), (3 + 6, 6, 0));
        let short = w.tended(ME);
        assert!(!short.is_empty());
        assert!(short.iter().all(|one| one.kept == Some(Kept::NobodyLeft)));
    }

    #[test]
    fn a_full_map_has_no_room_for_anybody() {
        let (mut w, squad) = thinned("squad", 1);
        fall_back(&mut w, &[squad]);
        while w.entities.len() < MOST_ENTITIES {
            let x = 200 + 100 * (w.entities.len() as i32 % 100);
            spawn(&mut w, 0, "truck", [x, 3_000]);
        }
        run(&mut w, 60);
        assert_eq!(told(&w, squad).unwrap().kept, Some(Kept::MapFull));
        assert_eq!(heads(&w, squad), 1);
    }

    #[test]
    fn nobody_comes_to_a_place_that_was_chosen() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_400, 6_400]);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        cut_down(&mut w, squad, 1);
        let at_cm = Some([3_000, 6_400]);
        assert!(w.apply(ME, &Action::FallBackTo { at_cm }));
        fall_back(&mut w, &[squad]);
        run(&mut w, 400);
        assert!(w.unit_is_idle(squad));
        assert_eq!((heads(&w, squad), told(&w, squad)), (1, None));
        // They do to whoever is sent to the edge from there.
        go(&mut w, 0, squad, BACK, false);
        until(&mut w, 400, |w| heads(w, squad) == 4);
    }

    #[test]
    fn those_who_are_somewhere_else_or_have_orders_get_nobody() {
        let (mut w, squad) = thinned("squad", 1);
        fall_back(&mut w, &[squad]);
        go(&mut w, 0, squad, [6_400, 5_000], false);
        run(&mut w, 400);
        assert_eq!(heads(&w, squad), 1);
    }

    fn knowing(left: usize) -> (World, UnitId) {
        let mut w = school();
        let squad = spawn(&mut w, 0, "squad", BACK);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        w.season(squad, 200);
        assert_eq!(w.level_of(squad), 2);
        cut_down(&mut w, squad, left);
        fall_back(&mut w, &[squad]);
        until(&mut w, 400, |w| heads(w, squad) == 4);
        (w, squad)
    }

    /// Or it would pay to have the best squad shot to pieces.
    #[test]
    fn what_a_unit_has_learned_is_shared_out_over_the_new_ones() {
        // Three quarters of the way to the second level are left, and a quarter.
        let (w, squad) = knowing(3);
        assert_eq!((w.level_of(squad), w.way_to_next(squad)), (1, 50));
        let (w, squad) = knowing(1);
        assert_eq!((w.level_of(squad), w.way_to_next(squad)), (0, 49));
    }

    /// New people are not next to the others in the list of all.
    #[test]
    fn whatever_frightens_a_unit_does_it_once_and_not_twice() {
        let (mut w, squad) = thinned("squad", 2);
        let others = spawn(&mut w, 0, "squad", [6_800, 10_500]);
        let third = spawn(&mut w, 0, "squad", [6_000, 10_500]);
        fall_back(&mut w, &[squad]);
        until(&mut w, 200, |w| heads(w, squad) == 4);
        let order: Vec<UnitId> = w.entities.iter().map(|e| e.unit).collect();
        assert!(order.starts_with(&[squad, squad]) && order.ends_with(&[squad, squad]));
        let at = Vec2::from_cm(BACK);
        for e in &mut w.entities {
            e.pos = if e.unit == squad || e.unit == others || e.unit == third {
                at
            } else {
                e.pos
            };
        }
        let once = |harm: &Harm| {
            let mut units: Vec<usize> = harm.frights.iter().map(|f| f.0).collect();
            units.sort_unstable();
            units.dedup();
            units.len() == harm.frights.len() && units.len() == 3
        };
        let named = |name: &str| {
            let place = w.data.weapons().iter().position(|one| one.name == name);
            place.unwrap() as WeaponId
        };
        let (mortar, gun) = (named("mortar"), named("heavy_gun"));
        let blast = w.data.weapon(mortar).blast.unwrap();
        let mut harm = Harm::default();
        let burst = crate::world::combat::Burst {
            weapon: mortar,
            blast,
            from: at,
            at,
            high: false,
        };
        w.go_off(burst, None, &mut harm);
        assert!(once(&harm), "{:?}", harm.frights);
        let mut harm = Harm::default();
        let gun = w.data.weapon(gun).clone();
        w.frighten(
            &gun,
            Vec2::from_cm(NORTH),
            at,
            usize::from(third.0),
            0,
            &mut harm,
        );
        assert!(once(&harm), "{:?}", harm.frights);
    }

    #[test]
    fn the_same_happens_every_time() {
        let run = || {
            let (mut w, squad) = thinned("squad", 1);
            let team = spawn(&mut w, 0, "team", [7_600, 10_500]);
            cut_down(&mut w, team, 1);
            fall_back(&mut w, &[squad, team]);
            run(&mut w, 300);
            state_hash(&w)
        };
        assert_eq!(run(), run());
    }
}
