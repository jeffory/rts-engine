//! Putting structures up, mending them, and what happens when one falls.

use super::{Event, Landscape, Order, World};
use crate::command::PlayerId;
use crate::crowd::Circle;
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use alloc::vec::Vec;

/// Builders stand this far away from the walls, and this far apart.
const OUTSIDE_CM: i32 = 110;
const APART_CM: i32 = 140;
/// So much further out they can still work on them.
const REACH_CM: i32 = 140;
/// Between the walls and the body of somebody wide, who would be in the way of
/// the work otherwise.
const CLEAR_CM: i32 = 50;
/// The least room between two structures.
const GAP_CM: i32 = 200;
/// For each player.
pub(crate) const MOST_OF_A_KIND: usize = 12;
/// How often someone who is not where they should be sets off again.
const AGAIN_TICKS: u32 = 20;
/// What a falling structure does to those inside, and how much more by chance.
const BURIED: i32 = 40;
const BURIED_MORE: u32 = 90;
/// The least and the most that is left standing, in centimetres.
const RUBBLE_CM: [i32; 2] = [30, 115];

impl World {
    pub fn structures(&self) -> &[Structure] {
        &self.structures
    }

    /// Goes up whenever one is planned, given up, worked on, damaged, entered
    /// or left.
    pub fn structure_changes(&self) -> u32 {
        self.structure_changes
    }

    /// Leaves only these for the players to build. What stands there from the
    /// start may be anything.
    pub fn restrict_building(&mut self, kinds: Vec<StructureKindId>) {
        self.buildable = Added(Some(kinds));
    }

    pub fn may_build(&self, kind: StructureKindId) -> bool {
        let Added(only) = &self.buildable;
        only.as_ref().is_none_or(|only| only.contains(&kind))
    }

    pub(super) fn structure(&self, id: StructureId) -> Option<&Structure> {
        self.structures.iter().find(|s| s.id == id)
    }

    /// The height of the floor if a structure can be put on this ground, or
    /// nothing.
    pub(super) fn floor_on(
        &self,
        land: &Landscape,
        owner: PlayerId,
        kind: StructureKindId,
        site: Site,
    ) -> Option<i32> {
        let floor = site.floor_cm(self.data.structure(kind), land.terrain)?;
        // What somebody else only plans is nowhere to be seen.
        let there = |other: &&Structure| {
            other.owner == owner || !self.has_fog() || other.finished || other.health > Fx::ZERO
        };
        let mut others = land.structures.iter().filter(there);
        let free = others.all(|other| !self.is_crowded(kind, site, other));
        free.then_some(floor)
    }

    /// Whether a structure would be too close to another one.
    pub(crate) fn is_crowded(&self, kind: StructureKindId, site: Site, other: &Structure) -> bool {
        let ring = site.around(self.data.structure(kind), Fx::ZERO, Fx::from_int(1));
        let def = self.data.structure(other.kind);
        let close = |p: Vec2| other.site.distance(def, p) < Fx::from_cm(GAP_CM);
        close(site.at) || ring.iter().any(|&p| close(p))
    }

    /// Somebody else may have planned to build where work has just begun. Now
    /// they cannot, which they find out once they see it.
    fn crowd_out(&mut self, begun: usize) {
        let begun = self.structures[begun].clone();
        for at in 0..self.structures.len() {
            let s = &self.structures[at];
            let planned = s.owner != begun.owner && !s.finished && s.health == Fx::ZERO;
            if planned && self.is_crowded(s.kind, s.site, &begun) {
                self.structures[at].unseen = Added(Some(true));
            }
        }
    }

    fn found(
        &mut self,
        owner: PlayerId,
        kind: StructureKindId,
        site: Site,
        floor_cm: i32,
    ) -> Option<usize> {
        let id = StructureId(self.next_structure);
        self.next_structure = self.next_structure.checked_add(1)?;
        self.structures.push(Structure {
            id,
            kind,
            owner,
            site,
            floor_cm,
            health: Fx::ZERO,
            finished: false,
            garrison: None,
            alarm: Added(None),
            door_from: 0,
            unseen: Added(None),
            aim: Added(None),
        });
        self.structure_changes += 1;
        Some(self.structures.len() - 1)
    }

    pub(super) fn plan_structure(
        &mut self,
        owner: PlayerId,
        kind: StructureKindId,
        site: Site,
    ) -> Option<StructureId> {
        if !self.may_build(kind) {
            return None;
        }
        let price = self.price_to_build(owner, kind)?;
        let alike = |s: &&Structure| s.owner == owner && s.kind == kind;
        let owned = self.structures.iter().filter(alike).count();
        let (floor, obstacle) = self.look_at_site(&self.landscape(), owner, kind, site);
        let unseen = floor.is_none() && self.may_not_know(owner, kind, site);
        if owned >= MOST_OF_A_KIND || obstacle.is_some_and(|o| o.stays()) {
            return None;
        }
        let floor = floor.or_else(|| unseen.then(|| self.ground_cm(site.at)))?;
        let at = self.found(owner, kind, site, floor)?;
        self.structures[at].unseen = Added(unseen.then_some(true));
        self.pay(owner, price);
        Some(self.structures[at].id)
    }

    /// Puts a finished structure on the map before the battle begins.
    pub fn place_structure(
        &mut self,
        owner: PlayerId,
        kind: StructureKindId,
        site: Site,
    ) -> Option<StructureId> {
        let floor = self.floor_on(&self.landscape(), owner, kind, site)?;
        let at = self.found(owner, kind, site, floor)?;
        self.complete(at);
        self.step_out_of(at);
        Some(self.structures[at].id)
    }

    /// Leaves a structure with a part of its health, before the battle begins.
    pub fn wear_down(&mut self, id: StructureId, percent: i32) {
        if let Some(s) = self.structures.iter_mut().find(|s| s.id == id) {
            let whole = self.data.structure(s.kind).health;
            let left = i64::from(whole.raw()) * i64::from(percent) / 100;
            s.health = Fx::from_raw(left as i32);
        }
    }

    pub(super) fn abandon_structure(&mut self, owner: PlayerId, id: StructureId) -> bool {
        let mut all = self.structures.iter();
        let Some(at) = all.position(|s| s.id == id && s.owner == owner && !s.finished) else {
            return false;
        };
        let plan = self.structures.remove(at);
        self.refund_plan(&plan);
        self.structure_changes += 1;
        true
    }

    /// Whether there is anything for builders to do.
    pub(super) fn needs_work(&self, id: StructureId) -> bool {
        self.structure(id)
            .is_some_and(|s| s.health < self.data.structure(s.kind).health)
    }

    /// How far from the walls this kind of unit stands to work on them.
    fn outside(&self, kind: UnitKindId) -> Fx {
        let clear = self.data.unit(kind).radius + Fx::from_cm(CLEAR_CM);
        clear.max(Fx::from_cm(OUTSIDE_CM))
    }

    /// Where this kind of unit can stand to work on a structure.
    pub(super) fn places_around(
        &self,
        s: &Structure,
        kind: UnitKindId,
    ) -> impl Iterator<Item = Vec2> {
        let def = self.data.structure(s.kind);
        let (out, apart) = (self.outside(kind), Fx::from_cm(APART_CM));
        let grid = self.plain_grid(kind);
        let places = s.site.around(def, out, apart).into_iter();
        places.filter(|&p| grid.fits(grid.cell_at(p)))
    }

    /// Gives every member of a unit a place at the walls, near where they are.
    pub(super) fn surround(&mut self, unit: usize, id: StructureId) {
        let Some(s) = self.structure_or_ruin(id) else {
            return;
        };
        let kind: UnitKindId = self.units[unit].kind;
        let places: Vec<Vec2> = self.places_around(s, kind).collect();
        self.take_places(unit, &places);
    }

    /// Sends each member of a unit to the nearest of some places that is free.
    pub(super) fn take_places(&mut self, unit: usize, places: &[Vec2]) {
        let kind = self.units[unit].kind;
        let mut claims = self.claims(self.units[unit].owner, &[unit], kind);
        let radius = self.data.unit(kind).radius;
        for m in 0..self.units[unit].members.len() {
            let e = self.index_of(self.units[unit].members[m]);
            let from = self.entities[e].pos;
            let free = places
                .iter()
                .filter(|&&p| claims.near(p, radius).next().is_none());
            let nearest = free.min_by_key(|&&p| (p - from).length());
            let place = nearest.copied();
            if let Some(pos) = place {
                claims.add(Circle {
                    tag: e,
                    pos,
                    radius,
                });
            }
            self.entities[e].head_for(place);
        }
    }

    /// One tick of work for everyone who has been told to build.
    pub(super) fn build_everyone(&mut self) {
        for e in &mut self.entities {
            e.building = false;
        }
        for i in 0..self.units.len() {
            let Some(&Order::Build { structure, .. }) = self.units[i].orders.front() else {
                continue;
            };
            let Some(s) = self.structures.iter().position(|s| s.id == structure) else {
                continue;
            };
            let used_up = self.is_used_up(i);
            if used_up && self.structures[s].health > Fx::ZERO {
                // Somebody else was first.
                self.leave_work(i);
                continue;
            }
            let blocked = {
                let s = &self.structures[s];
                !s.finished && (s.unseen.0.is_some() || self.obstacle_at(s).is_some())
            };
            let out = self.outside(self.units[i].kind);
            let goes_down = self.goes_down_at(i).is_some();
            let mut working = 0;
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                let def = self.data.structure(self.structures[s].kind);
                let site = self.structures[s].site;
                let opens = self.opens(&self.entities[e], structure);
                let me = &mut self.entities[e];
                if opens {
                    me.building = !blocked;
                    working += i32::from(me.building);
                    continue;
                }
                if goes_down || me.goal.is_some() || me.berth.is_some() || me.is_dodging() {
                    continue;
                }
                if site.distance(def, me.pos) <= out + Fx::from_cm(REACH_CM) {
                    me.building = !self.units[i].pinned && !blocked;
                    working += i32::from(me.building);
                } else if !me.is_left_behind() && (self.tick + me.id.0).is_multiple_of(AGAIN_TICKS)
                {
                    let edge = site.edge(def, me.pos, out);
                    me.head_for(Some(edge));
                }
            }
            let def = self.data.structure(self.structures[s].kind);
            let more = def.built_per_tick * Fx::from_int(working);
            if working > 0 && self.structures[s].health == Fx::ZERO {
                self.crowd_out(s);
            }
            if blocked {
                continue;
            }
            self.add_work(s, more);
            if working > 0 && used_up {
                self.use_up(i);
            }
        }
        self.grow();
    }

    /// Makes a structure stronger. With all of its health it is finished.
    pub(super) fn add_work(&mut self, at: usize, more: Fx) {
        let s = &self.structures[at];
        let most = self.data.structure(s.kind).health;
        self.set_health(at, (s.health + more).min(most));
        if self.structures[at].health == most && !self.structures[at].finished {
            self.complete(at);
        }
    }

    fn set_health(&mut self, at: usize, health: Fx) {
        let s = &mut self.structures[at];
        let kind = self.data.structure(s.kind);
        self.structure_changes += u32::from(kind.percent(s.health) != kind.percent(health));
        s.health = health;
    }

    /// Makes a structure part of the ground. Nobody may be there any more.
    fn complete(&mut self, at: usize) {
        let s = &mut self.structures[at];
        let def = self.data.structure(s.kind);
        (s.health, s.finished) = (def.health, true);
        for (x, z) in s.site.cells(def, &self.terrain) {
            self.terrain.build_on(x, z, s.floor_cm + def.height_cm);
        }
        self.structure_changes += 1;
    }

    /// Takes health off structures. Those that have none left fall down on
    /// whoever is inside.
    pub(crate) fn strike_structures(&mut self, harm: &[(StructureId, i32)]) {
        for &(id, damage) in harm {
            if let Some(at) = self.structures.iter().position(|s| s.id == id) {
                let before = self.structures[at].health;
                self.set_health(at, (before - Fx::from_int(damage)).max(Fx::ZERO));
                let s = &self.structures[at];
                let beaten = !s.finished && before > Fx::ZERO && s.health == Fx::ZERO;
                let lost = self.skirmish.0.is_some() || self.data.structure(s.kind).grows();
                if beaten && lost {
                    // Elsewhere the plan stays, and costs nothing.
                    self.structures.remove(at);
                    self.structure_changes += 1;
                }
            }
        }
        while let Some(at) = self
            .structures
            .iter()
            .position(|s| s.finished && s.health == Fx::ZERO)
        {
            self.collapse(at);
        }
    }

    pub(super) fn collapse(&mut self, at: usize) {
        let s = self.structures.remove(at);
        self.remember_fallen(&s);
        self.structure_changes += 1;
        let [least, most] = RUBBLE_CM;
        for (x, z) in s.site.cells(self.data.structure(s.kind), &self.terrain) {
            let left = least + self.rng.below((most - least) as u32) as i32;
            self.terrain.ruin(x, z, s.floor_cm + left);
        }
        for e in &mut self.entities {
            if e.berth.is_some_and(|b| b.structure == s.id) && !e.is_below() {
                let door = s.site.door(self.data.structure(s.kind));
                if let Some((door, _)) = door.filter(|_| e.is_stowed()) {
                    e.pos = door;
                }
                (e.berth, e.inroad) = (None, Added(None));
                e.spot = Some(e.pos);
                e.health -= BURIED + self.rng.below(BURIED_MORE) as i32;
            }
        }
        self.events.push(Event::Collapse {
            kind: s.kind,
            at: s.site.at,
            facing: s.site.facing,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::terrain::Surface;
    use crate::testing::battle::*;
    use crate::world::Entity;
    use alloc::string::String;
    use alloc::vec;

    fn build(w: &mut World, unit: crate::command::UnitId, at_cm: [i32; 2]) -> bool {
        let action = Action::Build {
            units: vec![unit],
            kind: String::from("hut"),
            at_cm,
            towards_cm: [at_cm[0], 0],
            queue: false,
        };
        w.apply(PlayerId(0), &action)
    }

    #[test]
    fn builders_put_up_a_structure_that_is_part_of_the_ground() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        assert!(build(&mut w, sappers, [6_000, 6_000]));
        run(&mut w, 100);
        let half = w.structures()[0].health;
        assert!(!w.structures()[0].finished && half > Fx::ZERO, "{half:?}");
        assert_eq!(w.terrain().height_cm(60, 60), 0);
        assert!(w.entities().iter().all(Entity::is_working));
        // 40 seconds of work for one, so 10 for these four.
        let took = until(&mut w, 200, |w| w.structures()[0].finished);
        assert!(took > 50, "after {took} more ticks");
        assert_eq!(w.terrain().height_cm(60, 60), 210);
        assert_eq!(w.terrain().surface(60, 60), Surface::Structure);
        run(&mut w, 2);
        assert!(w.unit_is_idle(sappers));
    }

    #[test]
    fn only_builders_build_and_only_on_free_ground() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 7_500]);
        assert!(!build(&mut w, squad, [6_000, 6_000]));
        let sappers = spawn(&mut w, 0, "sappers", [7_000, 7_500]);
        assert!(build(&mut w, sappers, [6_000, 6_000]));
        assert!(!build(&mut w, sappers, [6_500, 6_100]), "in the same place");
        assert!(!build(&mut w, sappers, [6_750, 6_000]), "wall to wall");
        assert!(build(&mut w, sappers, [6_900, 6_000]));
        assert_eq!(w.structures().len(), 2);
    }

    #[test]
    fn only_what_the_battle_allows_is_built() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let hut = w.data().find_structure("hut").unwrap();
        assert!(w.may_build(hut));
        w.restrict_building(Vec::new());
        assert!(!w.may_build(hut) && !build(&mut w, sappers, [6_000, 6_000]));
        w.restrict_building(vec![hut]);
        assert!(build(&mut w, sappers, [6_000, 6_000]));
    }

    #[test]
    fn nobody_goes_into_what_has_no_room() {
        let mut w = field();
        let (sappers, shed) = (spawn(&mut w, 0, "sappers", [6_000, 7_500]), "shed");
        let kind = w.data().find_structure(shed).unwrap();
        assert_eq!(w.data().structure(kind).room(), 0);
        let site = Site::new(Vec2::from_cm([6_000, 6_000]), Vec2::ZERO);
        let id = w.place_structure(PlayerId(0), kind, site).unwrap();
        assert!(!enter(&mut w, 0, sappers, id));
        run(&mut w, 40);
        assert!(w.unit_is_idle(sappers) && w.structures()[0].garrison.is_none());
        // It can fall like any other.
        w.strike_structures(&[(id, 10_000)]);
        assert!(w.structures().is_empty());
    }

    #[test]
    fn there_is_a_limit_for_each_kind() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 11_000]);
        let mut put = |kind: &str, x: i32, z: i32| {
            let at_cm = [1_500 + 900 * x, 1_500 + 900 * z];
            let (units, kind) = (vec![sappers], String::from(kind));
            let towards_cm = [at_cm[0], 0];
            let queue = true;
            let order = Action::Build {
                units,
                kind,
                at_cm,
                towards_cm,
                queue,
            };
            w.apply(PlayerId(0), &order)
        };
        assert!((0..MOST_OF_A_KIND as i32).all(|i| put("hut", i % 6, i / 6)));
        assert!(!put("hut", 0, 4));
        assert!(put("shed", 0, 4));
    }

    #[test]
    fn an_unfinished_one_can_be_given_up_and_a_finished_one_cannot() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let done = hut(&mut w, [3_000, 3_000]);
        assert!(build(&mut w, sappers, [6_000, 6_000]));
        run(&mut w, 60);
        let id = w.structures()[1].id;
        let give_up = |structure| Action::AbandonStructure { structure };
        assert!(!w.apply(PlayerId(1), &give_up(id)));
        assert!(!w.apply(PlayerId(0), &give_up(done)));
        assert!(w.apply(PlayerId(0), &give_up(id)));
        run(&mut w, 2);
        assert!(w.unit_is_idle(sappers));
        assert!(!w.entities()[0].is_working());
    }

    #[test]
    fn whoever_stands_in_the_way_is_outside_when_it_is_finished() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_000]);
        let tank = spawn(&mut w, 0, "tank", [3_000, 3_100]);
        hut(&mut w, [6_000, 6_000]);
        hut(&mut w, [3_000, 3_000]);
        go(&mut w, 0, squad, [9_000, 6_000], false);
        go(&mut w, 0, tank, [3_000, 9_000], false);
        until(&mut w, 400, |w| {
            w.unit_is_idle(squad) && w.unit_is_idle(tank)
        });
    }

    #[test]
    fn shells_and_spades_leave_the_ground_below_it_alone() {
        let mut w = field();
        hut(&mut w, [6_000, 6_000]);
        w.terrain.explode(Vec2::from_cm([6_000, 5_700]), 400, 150);
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        let site = w.structures()[0].site;
        for (x, z) in site.cells(w.data().structure(0), w.terrain()) {
            assert_eq!(w.terrain().height_cm(x, z), 210);
        }
        assert!(w.terrain().height_cm(60, 56) < 0);
    }

    #[test]
    fn damage_can_be_mended() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        let mend = Action::ResumeBuilding {
            units: vec![sappers],
            structure: id,
            queue: false,
        };
        assert!(!w.apply(PlayerId(0), &mend), "nothing to do");
        w.strike_structures(&[(id, 100)]);
        assert_eq!(w.structures()[0].health, Fx::from_int(300));
        assert!(w.apply(PlayerId(0), &mend));
        until(&mut w, 200, |w| w.unit_is_idle(sappers));
        assert_eq!(w.structures()[0].health, Fx::from_int(400));
    }

    #[test]
    fn it_falls_on_those_inside_and_leaves_rubble() {
        let mut w = field();
        let id = hut(&mut w, [6_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_500]);
        assert!(enter(&mut w, 0, squad, id));
        until(&mut w, 100, |w| w.is_all_inside(0, id));
        w.strike_structures(&[(id, 399)]);
        assert_eq!(w.structures().len(), 1);
        assert!(w.entities().iter().all(|e| e.health == 100));
        w.strike_structures(&[(id, 1)]);
        assert!(w.structures().is_empty());
        let hurt = |e: &Entity| e.berth.is_none() && e.health <= 60;
        assert!(w.entities().iter().all(hurt));
        let fell = |e: &Event| matches!(e, Event::Collapse { .. });
        assert!(w.events().iter().any(fell));
        let left = w.terrain().height_cm(60, 60);
        assert!((30..=115).contains(&left), "{left} cm");
        // The survivors, if any, can walk away over it.
        w.bury_the_dead();
        if alive(&w, squad) > 0 {
            go(&mut w, 0, squad, [6_000, 9_000], false);
            until(&mut w, 300, |w| w.unit_is_idle(squad));
        }
    }
}
