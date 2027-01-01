//! Going for whoever shoots, without being told, and coming back.
//!
//! Such a unit gives itself an order like any other, so it finds its way, fights
//! what it meets and looks busy like everybody else.

use super::combat::Harm;
use super::tactics::Foe;
use super::{Order, World};
use crate::command::UnitId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::StructureId;
use alloc::vec::Vec;

/// After so many ticks without anybody to fight it goes back.
const PAUSE_TICKS: u16 = 20;
/// How often it looks where the one is that it goes for.
const LOOK_TICKS: u32 = 40;
/// Nobody changes course for less than this, or goes back.
const MOVED_CM: i32 = 600;
const BACK_CM: i32 = 300;

/// What a unit does by itself that has its own place.
#[derive(Clone, Hash, Debug)]
pub(super) struct Sally {
    home: Vec2,
    /// The way it was told to look there.
    way: Option<Vec2>,
    /// It was told to stay there, and leaves it only for those who come close.
    holds: bool,
    doing: Doing,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Doing {
    Rests,
    /// Has no order, and runs at those who are close.
    Hunts,
    GoesFor(UnitId),
    /// Whoever had to give up does not listen before it is back.
    Returns {
        gave_up: bool,
    },
    /// Goes to tear down a structure that shoots.
    Storms(StructureId),
}

/// Somebody or something that was shot at.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Victim {
    Unit(usize),
    Structure(StructureId),
}

/// A unit that could go for somebody who shoots. The first in order come first.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Call {
    /// It is not shot at itself.
    helps: bool,
    away: Fx,
    unit: usize,
    by: Foe,
}

impl World {
    /// Whether a unit does something by itself that takes it from its place.
    pub fn acts_alone(&self, unit: UnitId) -> bool {
        let sally = &self.units[usize::from(unit.0)].sally.0;
        sally.as_ref().is_some_and(|s| s.doing != Doing::Rests)
    }

    /// Where a unit belongs that nobody has given an order since, and how far
    /// from there it may run at somebody.
    pub(super) fn leash_of(&self, unit: UnitId) -> Option<(Vec2, Fx)> {
        let unit = &self.units[usize::from(unit.0)];
        let sally = unit.sally.0.as_ref()?;
        let kind = self.data.unit(unit.kind);
        let goes = kind.answers.0.map_or(kind.charge, |answers| answers.goes);
        Some((sally.home, if sally.holds { kind.charge } else { goes }))
    }

    /// A unit that was told to stop stays there until its next order.
    pub(super) fn hold(&mut self, unit: usize) {
        let answers = self.data.unit(self.units[unit].kind).answers.0.is_some();
        let home = self.middle(unit).filter(|_| answers);
        self.units[unit].sally = Added(home.map(|home| Sally {
            home,
            way: None,
            holds: true,
            doing: Doing::Rests,
        }));
    }

    /// Another order comes before whatever a unit does by itself. Returns whether
    /// the order that it has is its own.
    pub(super) fn break_off(&mut self, unit: usize) -> bool {
        let sally = self.units[unit].sally.0.take();
        let own = |doing| {
            matches!(
                doing,
                Doing::GoesFor(_) | Doing::Storms(_) | Doing::Returns { .. }
            )
        };
        sally.is_some_and(|s| own(s.doing))
    }

    fn does(&mut self, unit: usize, doing: Doing) {
        let home = self.middle(unit).unwrap_or(self.units[unit].post);
        let unit = &mut self.units[unit];
        let way = unit.front.0.map(|front| front.way);
        let sally = unit.sally.0.get_or_insert(Sally {
            home,
            way,
            holds: false,
            doing,
        });
        sally.doing = doing;
        unit.quiet = 0;
    }

    /// Those who are out go on, give up or come back.
    pub(super) fn mind_sallies(&mut self) {
        let mut changed = Vec::new();
        for i in 0..self.units.len() {
            let unit = &self.units[i];
            let answers = self.data.unit(unit.kind).answers.0.is_some();
            if answers && !unit.members.is_empty() && self.garrisoned(i).is_none() {
                changed.extend(self.mind_sally(i).then_some(i));
            }
        }
        if !changed.is_empty() {
            self.begin_orders(&changed);
        }
    }

    fn has_prey(&self, unit: usize) -> bool {
        let mut members = self.units[unit].members.iter();
        members.any(|&m| self.entities[self.index_of(m)].target.is_some())
    }

    /// Returns whether it has another order now, or none any more.
    fn mind_sally(&mut self, i: usize) -> bool {
        let unit = &self.units[i];
        let idle = unit.orders.is_empty();
        let doing = unit.sally.0.as_ref().map_or(Doing::Rests, |s| s.doing);
        match doing {
            Doing::Rests => {
                if idle && self.has_prey(i) {
                    self.does(i, Doing::Hunts);
                }
                false
            }
            Doing::Hunts => {
                let hunts = self.has_prey(i);
                let quiet = &mut self.units[i].quiet;
                *quiet = if hunts { 0 } else { *quiet + 1 };
                *quiet > PAUSE_TICKS && self.go_home(i, false)
            }
            Doing::GoesFor(target) => self.go_for(i, target),
            Doing::Storms(target) => self.storm(i, target),
            Doing::Returns { .. } => {
                if idle {
                    self.rest(i);
                }
                false
            }
        }
    }

    fn rest(&mut self, unit: usize) {
        let sally = &mut self.units[unit].sally.0;
        match sally {
            Some(s) if s.holds => s.doing = Doing::Rests,
            _ => *sally = None,
        }
    }

    fn go_for(&mut self, i: usize, target: UnitId) -> bool {
        let id = self.units[i].id;
        let (Some((home, leash)), Some(here)) = (self.leash_of(id), self.middle(i)) else {
            return false;
        };
        if (here - home).length() > leash {
            return self.go_home(i, true);
        }
        let there = self.known_place(self.units[i].owner, target);
        let there = there.filter(|&at| (at - home).length() <= leash);
        let unit = &mut self.units[i];
        let (Some(at), Some(Order::Move { to, .. })) = (there, unit.orders.front_mut()) else {
            unit.orders.clear();
            self.does(i, Doing::Hunts);
            return true;
        };
        // All of them at the same time, so that they share their ways.
        let moved = (at - *to).length() > Fx::from_cm(MOVED_CM);
        let turns = moved && self.tick.is_multiple_of(LOOK_TICKS) && !unit.halted;
        if turns {
            *to = at;
        }
        turns
    }

    fn storm(&mut self, i: usize, target: StructureId) -> bool {
        let id = self.units[i].id;
        let (Some((home, leash)), Some(here)) = (self.leash_of(id), self.middle(i)) else {
            return false;
        };
        if (here - home).length() > leash {
            return self.go_home(i, true);
        }
        let stands = self.structure(target).is_some();
        if !stands {
            self.units[i].orders.clear();
            self.does(i, Doing::Hunts);
        }
        !stands
    }

    /// Returns whether it has to go anywhere for that.
    fn go_home(&mut self, unit: usize, gave_up: bool) -> bool {
        let Some(sally) = self.units[unit].sally.0.clone() else {
            return false;
        };
        let away = self.middle(unit).map(|at| (at - sally.home).length());
        if away.is_none_or(|away| away <= Fx::from_cm(BACK_CM)) {
            self.rest(unit);
            return false;
        }
        self.does(unit, Doing::Returns { gave_up });
        self.send(unit, sally.home, sally.way);
        true
    }

    fn send(&mut self, unit: usize, to: Vec2, facing: Option<Vec2>) {
        let orders = &mut self.units[unit].orders;
        orders.clear();
        orders.push_back(Order::Move {
            to,
            offset: Vec2::ZERO,
            attack: true,
            facing: Added(facing),
            group: Added(None),
            patrol: Added(None),
        });
    }

    /// Those who have nothing else to do go for whoever shoots at them, or at
    /// somebody or something close to them.
    pub(super) fn answer_fire(&mut self, harm: &Harm) {
        if harm.alarms.is_empty() && harm.hits.is_empty() && harm.stings.is_empty() {
            return;
        }
        let ready: Vec<usize> = (0..self.units.len())
            .filter(|&i| self.may_answer(i))
            .collect();
        if ready.is_empty() {
            return;
        }
        let unit = |by: usize| Foe::Unit(UnitId(by as u16));
        let units = harm
            .alarms
            .iter()
            .map(|&(hurt, by, _)| (Victim::Unit(hurt), unit(by)));
        let structures = harm
            .hits
            .iter()
            .map(|&(id, by)| (Victim::Structure(id), unit(by)));
        let stings = harm
            .stings
            .iter()
            .map(|&(hurt, by, _)| (Victim::Unit(hurt), Foe::Structure(by)));
        let mut shots: Vec<(Victim, Foe)> = units.chain(structures).chain(stings).collect();
        shots.sort_unstable();
        shots.dedup();
        let mut calls: Vec<Call> = Vec::new();
        for (victim, by) in shots {
            calls.extend(self.calls(&ready, victim, by));
        }
        calls.sort_unstable();
        let mut sent: Vec<usize> = Vec::new();
        for call in calls {
            if !sent.contains(&call.unit)
                && (!call.helps || self.takes_more(call.unit, call.by))
                && let Some(to) = self.way_to_shooter(call.unit, call.by)
            {
                match call.by {
                    Foe::Unit(enemy) => {
                        self.does(call.unit, Doing::GoesFor(enemy));
                        self.send(call.unit, to, None);
                    }
                    Foe::Structure(structure) => {
                        self.does(call.unit, Doing::Storms(structure));
                        let orders = &mut self.units[call.unit].orders;
                        orders.clear();
                        orders.push_back(Order::Raze {
                            structure,
                            group: Added(None),
                        });
                    }
                }
                sent.push(call.unit);
            }
        }
        if !sent.is_empty() {
            self.begin_orders(&sent);
        }
    }

    fn may_answer(&self, i: usize) -> bool {
        let unit = &self.units[i];
        let free = match &unit.sally.0 {
            None => unit.orders.is_empty(),
            Some(sally) => {
                !sally.holds
                    && matches!(
                        sally.doing,
                        Doing::Hunts | Doing::Returns { gave_up: false }
                    )
            }
        };
        free && !unit.members.is_empty()
            && self.data.unit(unit.kind).answers.0.is_some()
            && self.garrisoned(i).is_none()
            && !self.has_prey(i)
    }

    /// Which of these units hear a shot, know who fired it and can do something
    /// about it.
    fn calls(&self, ready: &[usize], victim: Victim, by: Foe) -> Vec<Call> {
        let (owner, site) = match victim {
            Victim::Unit(unit) => (self.units[unit].owner, None),
            Victim::Structure(id) => match self.structure(id) {
                Some(s) => (s.owner, Some((s.site, self.data.structure(s.kind)))),
                None => return Vec::new(),
            },
        };
        let there = match by {
            Foe::Unit(enemy) => {
                let theirs = self.units[usize::from(enemy.0)].owner;
                let seen = theirs != owner && self.sees_unit(owner, enemy);
                self.place_of(enemy).filter(|_| seen)
            }
            Foe::Structure(id) => {
                let at = self.structure(id).map(|s| s.site.at);
                at.filter(|&at| self.sees_places(owner, &[at])[0])
            }
        };
        let Some(there) = there else {
            return Vec::new();
        };
        let hurt = match victim {
            Victim::Unit(unit) => self.place_of(self.units[unit].id),
            Victim::Structure(_) => None,
        };
        let own = ready.iter().filter(|&&i| self.units[i].owner == owner);
        let calls = own.filter_map(|&i| {
            let unit = &self.units[i];
            let answers = self.data.unit(unit.kind).answers.0?;
            let here = self.place_of(unit.id)?;
            let helps = victim != Victim::Unit(i);
            let far = match site {
                Some((site, kind)) => site.distance(kind, here),
                None => (hurt? - here).length(),
            };
            let home = unit.sally.0.as_ref().map_or(here, |sally| sally.home);
            let hears = !helps || far <= answers.hears;
            let goes = (there - home).length() <= answers.goes && self.can_hurt(i, by, here);
            (hears && goes).then(|| Call {
                helps,
                away: (there - here).length(),
                unit: i,
                by,
            })
        });
        calls.collect()
    }

    /// Whether a unit has anything that harms somebody whom it sees of another
    /// one, on the side that they turn to it.
    fn can_hurt(&self, unit: usize, enemy: Foe, from: Vec2) -> bool {
        let unit = &self.units[unit];
        let enemy = match enemy {
            Foe::Unit(enemy) => usize::from(enemy.0),
            Foe::Structure(id) => {
                let kind = self.structure(id).map(|s| s.kind);
                let can = kind.is_some_and(|kind| self.kind_can_raze(unit.kind, kind));
                // Whoever dies of it does that only if the player says so.
                let weapons = self.data.unit(unit.kind).weapons.iter();
                let mut weapons = weapons.map(|&w| self.data.weapon(w));
                return can && self.skirmish.0.is_some() && !weapons.any(|w| w.spends_itself.0);
            }
        };
        let weapons = &self.data.unit(unit.kind).weapons;
        let mut enemies = (self.units[enemy].members.iter())
            .map(|&m| &self.entities[self.index_of(m)])
            .filter(|them| self.is_seen(unit.owner, them));
        enemies.any(|them| {
            let mut weapons = weapons.iter().map(|&w| self.data.weapon(w));
            weapons.any(|weapon| {
                !World::is_out_of_its_reach(weapon, them)
                    && self.harm_from(weapon, them, from).0 > 0
            })
        })
    }

    /// Whether there is work for one more unit on an enemy.
    fn takes_more(&self, unit: usize, enemy: Foe) -> bool {
        let owner = self.units[unit].owner;
        let doing = match enemy {
            Foe::Unit(enemy) => Doing::GoesFor(enemy),
            Foe::Structure(id) => Doing::Storms(id),
        };
        let go = |s: &Sally| s.doing == doing;
        let all = self.units.iter().filter(|u| u.owner == owner);
        let there = all.filter(|u| u.sally.0.as_ref().is_some_and(go)).count();
        let answers = self.data.unit(self.units[unit].kind).answers.0;
        answers.is_some_and(|answers| there < answers.most)
    }

    /// Where a unit has to go to get at an enemy, if a way leads there.
    fn way_to_shooter(&mut self, unit: usize, enemy: Foe) -> Option<Vec2> {
        self.refresh_grid(unit);
        let here = self.place_of(self.units[unit].id)?;
        let there = match enemy {
            Foe::Unit(enemy) => self.way_in(enemy, here).or_else(|| self.place_of(enemy))?,
            Foe::Structure(id) => self.way_to_raze(unit, id, here)?.0,
        };
        let grid = self.grid(&self.units[unit]);
        (grid.region_near(here) == grid.region_near(there)).then_some(there)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::battle::*;
    use crate::testing::{DATA, matches};
    use alloc::string::String;
    use alloc::{format, vec};

    /// Where the pack stands in these tests, and a squad that reaches it. Beasts
    /// charge at 22 m, and rifles reach 50 m.
    const PLACE: [i32; 2] = [12_800, 20_000];
    const NORTH: [i32; 2] = [12_800, 15_500];

    /// Beasts that answer fire, and that nobody can kill.
    fn answering(data: &str) -> String {
        let answers = r#""answers_fire": { "hears_cm": 3000, "goes_cm": 6000, "most": 2 }"#;
        changed(
            data,
            &[(
                r#""health": 60,"#,
                &format!(r#""health": 30000, {answers},"#),
            )],
        )
    }

    fn changed(data: &str, changes: &[(&str, &str)]) -> String {
        changes
            .iter()
            .fold(data.into(), |data: String, (from, to)| {
                data.replace(from, to)
            })
    }

    fn wild_on(ground: Terrain, changes: &[(&str, &str)]) -> World {
        let data = changed(&answering(DATA), changes);
        World::new(GameData::from_json(&data).unwrap(), ground, 1)
    }

    fn wild() -> World {
        wild_on(Terrain::flat(256), &[])
    }

    /// Trucks with a gun, which are faster than any beast.
    fn wild_with_scouts() -> World {
        let truck = r#""reverse_cm_s": 600, "sees_cm": 9000,"#;
        let armed = r#""reverse_cm_s": 600, "sees_cm": 9000, "health": 30000,
            "turret_deg_s": 360, "weapons": [["rifle", 1]],"#;
        wild_on(Terrain::flat(256), &[(truck, armed)])
    }

    /// Somebody who is shot at, and does not shoot back.
    fn target(w: &mut World, at: [i32; 2]) -> UnitId {
        let unit = spawn(w, 1, "squad", at);
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            (e.weapon, e.health) = (None, 30_000);
        }
        unit
    }

    /// How far from a place the furthest of a unit is, in centimetres.
    fn furthest(w: &World, unit: UnitId, from: [i32; 2]) -> i32 {
        let all = w.entities().iter().filter(|e| e.unit == unit);
        let away = all.map(|e| (e.pos - Vec2::from_cm(from)).length().to_cm());
        away.max().unwrap()
    }

    /// The most that it is during some time.
    fn strays(w: &mut World, unit: UnitId, from: [i32; 2], ticks: u32) -> i32 {
        let after = |_| {
            w.step();
            furthest(w, unit, from)
        };
        (0..ticks).map(after).max().unwrap()
    }

    fn is_back(w: &World, unit: UnitId, to: [i32; 2]) -> bool {
        w.unit_is_idle(unit) && !w.acts_alone(unit) && furthest(w, unit, to) < 700
    }

    fn stop(w: &mut World, unit: UnitId) {
        let units = vec![unit];
        assert!(w.apply(PlayerId(1), &Action::Stop { units }));
    }

    #[test]
    fn a_pack_without_orders_goes_for_whoever_shoots_at_it_and_comes_back() {
        let mut w = wild();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        let squad = spawn(&mut w, 0, "squad", NORTH);
        until(&mut w, 400, |w| alive(w, squad) == 0);
        until(&mut w, 400, |w| is_back(w, beasts, PLACE));
        assert!(strays(&mut w, beasts, PLACE, 200) < 700);
    }

    #[test]
    fn whoever_is_not_of_such_a_kind_stays_where_it_is() {
        let tough = changed(DATA, &[(r#""health": 60,"#, r#""health": 30000,"#)]);
        let mut w = World::new(GameData::from_json(&tough).unwrap(), Terrain::flat(256), 1);
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        spawn(&mut w, 0, "squad", NORTH);
        assert!(strays(&mut w, beasts, PLACE, 200) < 700);
    }

    #[test]
    fn it_goes_for_whoever_shoots_at_friends_nearby_and_not_further_away() {
        for (metres, goes) in [(20, true), (45, false)] {
            let mut w = wild();
            let beasts = spawn(&mut w, 1, "beasts", PLACE);
            let west = PLACE[0] - metres * 100;
            target(&mut w, [west, PLACE[1]]);
            // It reaches the target, and not the pack.
            let squad = spawn(&mut w, 0, "squad", [west - 3_500, PLACE[1]]);
            let went = (0..300).any(|_| {
                w.step();
                w.acts_alone(beasts)
            });
            assert_eq!(went, goes, "{metres} m");
            if goes {
                until(&mut w, 400, |w| alive(w, squad) == 0);
                until(&mut w, 400, |w| is_back(w, beasts, PLACE));
            }
        }
    }

    #[test]
    fn no_more_go_to_help_than_it_takes() {
        let mut w = wild();
        let shot_at = target(&mut w, PLACE);
        let places = [-1_800, -1_200, -600, 600, 1_200].map(|x| [PLACE[0] + x, PLACE[1] + 1_500]);
        let packs = places.map(|at| spawn(&mut w, 1, "beasts", at));
        let squad = spawn(&mut w, 0, "squad", [12_800, 15_800]);
        let mut most = 0;
        while alive(&w, squad) > 0 {
            w.step();
            assert!(w.tick() < 600);
            most = most.max(packs.iter().filter(|&&pack| w.acts_alone(pack)).count());
        }
        assert_eq!(most, 2);
        assert_eq!(alive(&w, shot_at), 4);
    }

    #[test]
    fn it_goes_for_whoever_shoots_at_a_building_nearby() {
        let data = answering(&matches::data_with(""));
        let data = GameData::from_json(&data).unwrap();
        let mut w = matches::scenario().build(&data, 1).unwrap();
        let all: Vec<UnitId> = w.units().iter().map(|u| u.id).collect();
        for unit in all {
            w.kill(unit);
        }
        let burrow = matches::place(&mut w, matches::THEM, "burrow", [6_400, 5_000]);
        // It stands behind the burrow, out of range of the rifles.
        let beasts = spawn(&mut w, 1, "beasts", [6_400, 3_800]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 9_600]);
        assert!(matches::raze(&mut w, squad, burrow));
        until(&mut w, 400, |w| w.acts_alone(beasts));
        let fired_on = w.units[usize::from(beasts.0)].fired_on;
        assert_eq!(fired_on, 0, "not at the pack");
        until(&mut w, 600, |w| alive(w, squad) == 0);
    }

    #[test]
    fn it_goes_for_whoever_shoots_from_inside_a_building() {
        let mut w = wild();
        // It faces the pack.
        let id = hut(&mut w, [12_800, 24_500]);
        let squad = spawn(&mut w, 0, "squad", [12_800, 25_000]);
        assert!(enter(&mut w, 0, squad, id));
        until(&mut w, 200, |w| w.is_all_inside(0, id));
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        until(&mut w, 600, |w| alive(w, squad) == 0);
        until(&mut w, 400, |w| is_back(w, beasts, PLACE));
    }

    #[test]
    fn it_only_goes_for_those_whom_its_side_sees() {
        let short = (r#""charges_cm""#, r#""sees_cm": 2000, "charges_cm""#);
        let mut w = wild_on(Terrain::flat(256), &[short]);
        w.raise_fog();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        let squad = spawn(&mut w, 0, "squad", NORTH);
        // They are shot at only while somebody sees them.
        spawn(&mut w, 0, "truck", [12_800, 15_000]);
        run(&mut w, 200);
        assert!(w.units[0].fired_on > 0);
        assert!(furthest(&w, beasts, PLACE) < 700);
        spawn(&mut w, 1, "truck", [12_800, 20_800]);
        until(&mut w, 400, |w| alive(w, squad) == 0);
    }

    #[test]
    fn it_does_not_go_for_those_whom_it_cannot_hurt_from_there() {
        let thick = (
            r#""armour": 45, "side_armour": 40, "back_armour": 30"#,
            r#""armour": 90, "side_armour": 80, "back_armour": 30"#,
        );
        for (faces, goes) in [([0, 1], false), ([1, 0], false), ([0, -1], true)] {
            let mut w = wild_on(Terrain::flat(256), &[thick]);
            let beasts = spawn(&mut w, 1, "beasts", PLACE);
            let tank = spawn(&mut w, 0, "tank", [12_800, 15_000]);
            for e in w.entities.iter_mut().filter(|e| e.unit == tank) {
                let [x, z] = faces.map(Fx::from_int);
                (e.facing, e.turret) = (Vec2::new(x, z), Some(Vec2::new(x, z)));
            }
            let went = strays(&mut w, beasts, PLACE, 160) > 1_500;
            assert!(w.units[0].fired_on > 0);
            assert_eq!(went, goes, "{faces:?}");
        }
    }

    /// A truck that always keeps out of their reach, and comes back when they do.
    fn lure(w: &mut World, truck: UnitId, beasts: UnitId) {
        let at = |w: &World, unit| w.place_of(unit).unwrap().to_cm();
        if w.tick().is_multiple_of(10) {
            let [x, z] = at(w, truck);
            let near = furthest(w, beasts, [x, z]) < 3_800;
            let to = if near { z - 1_500 } else { z + 600 };
            go(w, 0, truck, [x, to.max(1_000)], false);
        }
        w.step();
    }

    #[test]
    fn it_gives_up_when_that_one_gets_too_far_away_and_nobody_lures_it_any_further() {
        let mut w = wild_with_scouts();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        let truck = spawn(&mut w, 0, "truck", NORTH);
        let (mut most, mut trips) = (0, 0);
        for _ in 0..3_000 {
            let was_out = w.acts_alone(beasts);
            lure(&mut w, truck, beasts);
            most = most.max(furthest(&w, beasts, PLACE));
            trips += u32::from(was_out && !w.acts_alone(beasts));
        }
        assert!(trips > 2, "{trips}");
        assert!((2_500..6_800).contains(&most), "{most}");
        w.kill(truck);
        until(&mut w, 400, |w| is_back(w, beasts, PLACE));
    }

    #[test]
    fn it_comes_back_from_those_it_ran_at_because_they_were_close() {
        let mut w = wild_with_scouts();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        let truck = spawn(&mut w, 0, "truck", [12_800, 18_200]);
        let mut most = 0;
        // It creeps away, and they stay beside it.
        for _ in 0..1_500 {
            if w.tick().is_multiple_of(40) {
                let z = w.place_of(truck).unwrap().to_cm()[1];
                go(&mut w, 0, truck, [12_800, (z - 400).max(1_000)], false);
            }
            w.step();
            most = most.max(furthest(&w, beasts, PLACE));
        }
        assert!((2_500..6_800).contains(&most), "{most}");
        w.kill(truck);
        until(&mut w, 400, |w| is_back(w, beasts, PLACE));
    }

    #[test]
    fn an_order_wins_at_once_and_its_old_place_is_forgotten() {
        for queue in [false, true] {
            let mut w = wild();
            let beasts = spawn(&mut w, 1, "beasts", PLACE);
            spawn(&mut w, 0, "squad", NORTH);
            until(&mut w, 200, |w| furthest(w, beasts, PLACE) > 1_200);
            assert!(w.acts_alone(beasts));
            let there = [20_000, 22_000];
            let order = Action::Move {
                units: vec![beasts],
                to_cm: there,
                queue,
                attack: false,
                towards_cm: None,
                together: false,
            };
            assert!(w.apply(PlayerId(1), &order));
            assert!(!w.acts_alone(beasts));
            assert_eq!(w.units()[0].orders.len(), 1);
            let before = furthest(&w, beasts, there);
            until(&mut w, 30, |w| furthest(w, beasts, there) < before - 200);
            until(&mut w, 600, |w| w.unit_is_idle(beasts));
            assert!(strays(&mut w, beasts, there, 200) < 700);
        }
    }

    #[test]
    fn after_stop_it_holds_its_place_until_the_next_order() {
        let mut w = wild();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        let squad = spawn(&mut w, 0, "squad", NORTH);
        stop(&mut w, beasts);
        assert!(strays(&mut w, beasts, PLACE, 200) < 700);
        // Whoever comes close is still attacked.
        go(&mut w, 0, squad, [12_800, 18_200], false);
        until(&mut w, 600, |w| alive(w, squad) == 0);
        until(&mut w, 200, |w| is_back(w, beasts, PLACE));
        spawn(&mut w, 0, "squad", NORTH);
        assert!(strays(&mut w, beasts, PLACE, 200) < 700);
        go(&mut w, 1, beasts, [12_800, 20_100], false);
        until(&mut w, 200, |w| furthest(w, beasts, PLACE) > 2_500);
    }

    #[test]
    fn stopped_on_the_way_it_stays_there() {
        let mut w = wild();
        let beasts = spawn(&mut w, 1, "beasts", PLACE);
        spawn(&mut w, 0, "squad", [12_800, 15_100]);
        until(&mut w, 200, |w| furthest(w, beasts, PLACE) > 1_200);
        stop(&mut w, beasts);
        let at = w.place_of(beasts).unwrap().to_cm();
        assert!(strays(&mut w, beasts, at, 200) < 900);
    }

    #[test]
    fn those_with_orders_carry_them_out() {
        let mut w = wild();
        let friend = target(&mut w, PLACE);
        let guards = spawn(&mut w, 1, "beasts", [12_800, 20_800]);
        let moves = spawn(&mut w, 1, "beasts", [10_800, 20_000]);
        let patrols = spawn(&mut w, 1, "beasts", [15_000, 20_000]);
        let guard = Action::Guard {
            units: vec![guards],
            target: friend,
            queue: false,
        };
        assert!(w.apply(PlayerId(1), &guard));
        go(&mut w, 1, moves, [4_000, 20_000], false);
        let patrol = Action::Patrol {
            units: vec![patrols],
            to_cm: [20_000, 20_000],
            queue: false,
            together: false,
        };
        assert!(w.apply(PlayerId(1), &patrol));
        spawn(&mut w, 0, "squad", NORTH);
        for _ in 0..300 {
            w.step();
            assert!([guards, moves, patrols].iter().all(|&u| !w.acts_alone(u)));
            assert!(furthest(&w, guards, PLACE) < 1_500);
        }
        assert!(furthest(&w, moves, [4_000, 20_000]) < 700);
    }

    /// A ditch that nobody gets across, but everybody can shoot over. It goes from
    /// the west to so many metres past the pack.
    fn ditch(past: usize) -> Terrain {
        let mut ground = Terrain::flat(256);
        for x in 0..(128 + past).min(256) {
            for z in 176..180 {
                ground.shape(x, z, -600, Surface::Rock);
            }
        }
        ground
    }

    #[test]
    fn it_goes_round_what_is_in_the_way_and_stays_if_no_way_leads_there() {
        for (past, there, most) in [(128, false, 700), (20, true, 6_800), (100, false, 6_800)] {
            let mut w = wild_on(ditch(past), &[]);
            let beasts = spawn(&mut w, 1, "beasts", PLACE);
            let squad = spawn(&mut w, 0, "squad", [12_800, 15_800]);
            let went = strays(&mut w, beasts, PLACE, 600);
            assert!(went < most, "{past}: {went}");
            assert_eq!(alive(&w, squad) == 0, there, "{past}");
        }
    }

    #[test]
    fn a_whole_group_that_is_shot_at_goes_and_everybody_gets_back_to_their_place() {
        let mut w = wild();
        let places = [0, 1, 2, 3, 4, 5, 6, 7].map(|k| [11_600 + k % 4 * 900, 20_000 + k / 4 * 900]);
        let packs = places.map(|at| spawn(&mut w, 1, "beasts", at));
        let squad = spawn(&mut w, 0, "squad", NORTH);
        until(&mut w, 400, |w| alive(w, squad) == 0);
        until(&mut w, 600, |w| {
            let mut all = packs.iter().zip(places);
            all.all(|(&pack, at)| is_back(w, pack, at))
        });
    }
}
