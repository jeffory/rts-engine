//! Ground where people build or dig has to be clear. Those on their own side
//! make way by themselves. Where somebody does not, no work is done.

use super::digging::cell_at;
use super::{Landscape, Order, Unit, World};
use crate::command::PlayerId;
use crate::crowd::{Circle, Crowd};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::nav::{Cell, ClassId, NavGrid};
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use crate::terrain::{Surface, cell_centre_cm};
use crate::trench::{Section, TrenchId, TrenchPlan};
use alloc::borrow::Cow;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

/// Builders this close to the walls, and diggers this close to the line, have
/// arrived there.
const AT_THE_WALLS_CM: i32 = 250;
const AT_THE_LINE_CM: i32 = 600;
/// Whoever makes way leaves this much more room than they have to. Things that
/// steer stop up to half a metre short of their place.
const TO_SPARE_CM: i32 = 70;
/// No cell of a section is further from its middle than this.
const SECTION_CM: i32 = 400;
/// How many cells are looked at for a place to go to, and for how many people
/// in one tick. The rest wait their turn.
const MOST_CELLS: usize = 3_000;
const LOOKS_PER_TICK: usize = 6;
/// Whoever found no place looks again after this many ticks, and counts as
/// stuck until this many have gone by without a look.
const AGAIN_TICKS: u32 = 40;
const FORGET_TICKS: u32 = 600;
/// Where a part of the map this much smaller than another can be left only
/// through the work, vehicles are cut off there.
const MUCH_SMALLER: usize = 4;

/// Why nobody can work somewhere at the moment.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Obstacle {
    /// Somebody who is going to leave.
    Leaves(UnitKindId),
    /// Somebody on their own side who has nowhere to go.
    Stuck(UnitKindId),
    Enemy(UnitKindId),
    Wreck,
}

impl Obstacle {
    /// Waiting is no use.
    pub fn stays(self) -> bool {
        !matches!(self, Obstacle::Leaves(_))
    }
}

/// Everything about ground that is kept clear. Exists only while somebody
/// builds or digs.
#[derive(Clone, Hash, Debug, Default)]
pub(super) struct Clearing {
    sites: Vec<Building>,
    trenches: Vec<Digging>,
    stuck: Vec<Stuck>,
}

#[derive(Clone, PartialEq, Hash, Debug)]
struct Building {
    id: StructureId,
    /// It was clear once. Since then vehicles have to go round it.
    begun: bool,
    obstacle: Option<Obstacle>,
}

#[derive(Clone, PartialEq, Hash, Debug)]
struct Digging {
    id: TrenchId,
    /// For each section.
    obstacles: Vec<Option<Obstacle>>,
}

/// Someone who found no place to go to.
#[derive(Clone, Hash, Debug)]
struct Stuck {
    entity: super::EntityId,
    at: Vec2,
    looked: u32,
}

/// Where people work, or are going to.
#[derive(Clone, Copy)]
enum Ground<'a> {
    Site(StructureKindId, Site),
    Trench(&'a [Section]),
}

/// Where a vehicle will be able to go once all work is done.
struct Outlook(NavGrid);

impl World {
    /// Sees to it that ground is clear where people work, and stays like that.
    pub(super) fn make_way(&mut self) {
        let before = self.clearing.0.take().unwrap_or_default();
        let now = self.look_at_work(&before);
        let empty = now.sites.is_empty() && now.trenches.is_empty() && now.stuck.is_empty();
        self.structure_changes += u32::from(before.sites != now.sites);
        self.trench_changes += u32::from(before.trenches != now.trenches);
        self.clearing = Added((!empty).then_some(now));
        self.close_ground();
        if !empty {
            self.send_aside();
        }
        self.ask_to_leave(&self.left_on_laid());
    }

    /// What goes on at the moment, and what is in its way. Work begins when
    /// somebody comes to do it, and is over when nobody has the order any more.
    fn look_at_work(&self, before: &Clearing) -> Clearing {
        let mut sites: Vec<Building> = Vec::new();
        let mut trenches: Vec<Digging> = Vec::new();
        for unit in self.units.iter().filter(|u| !u.members.is_empty()) {
            for (k, order) in unit.orders.iter().enumerate() {
                let crew = (k == 0).then_some(unit);
                match *order {
                    Order::Build { structure: id, .. } if sites.iter().all(|s| s.id != id) => {
                        sites.extend(self.look_at_building(id, crew, before));
                    }
                    Order::Dig { trench: id } if trenches.iter().all(|t| t.id != id) => {
                        trenches.extend(self.look_at_digging(id, crew, before));
                    }
                    _ => {}
                }
            }
        }
        for s in self.structures.iter().filter(|s| self.is_growing(s)) {
            if sites.iter().all(|known| known.id != s.id) {
                sites.extend(self.look_at_building(s.id, None, before));
            }
        }
        sites.sort_unstable_by_key(|s| s.id);
        trenches.sort_unstable_by_key(|t| t.id);
        let mut stuck = before.stuck.clone();
        stuck.retain(|s| {
            let e = self.entities.binary_search_by_key(&s.entity, |e| e.id);
            let e = e.ok().map(|e| &self.entities[e]);
            let there =
                |e: &super::Entity| e.goal.is_none() && (e.pos - s.at).length() < Fx::from_int(1);
            e.is_some_and(there) && s.looked + FORGET_TICKS > self.tick
        });
        Clearing {
            sites,
            trenches,
            stuck,
        }
    }

    /// `crew` are those who are to build it now.
    fn look_at_building(
        &self,
        id: StructureId,
        crew: Option<&Unit>,
        before: &Clearing,
    ) -> Option<Building> {
        let known = before.sites.iter().find(|s| s.id == id);
        let s = self.structure(id).filter(|s| !s.finished)?;
        let (def, close) = (self.data.structure(s.kind), Fx::from_cm(AT_THE_WALLS_CM));
        let near = |at: Vec2| s.site.distance(def, at) <= close;
        if known.is_none() && !self.is_growing(s) && !self.has_come(crew, near) {
            return None;
        }
        let obstacle = self.obstacle_at(s);
        let begun = known.is_some_and(|s| s.begun) || obstacle.is_none();
        Some(Building {
            id,
            begun,
            obstacle,
        })
    }

    fn look_at_digging(
        &self,
        id: TrenchId,
        crew: Option<&Unit>,
        before: &Clearing,
    ) -> Option<Digging> {
        let known = before.trenches.iter().any(|t| t.id == id);
        let plan = self.plan(id)?;
        let close = Fx::from_cm(AT_THE_LINE_CM);
        let open = || plan.sections.iter().filter(|s| s.is_open(&self.terrain));
        let near = |at: Vec2| open().any(|s| (s.at - at).length() <= close);
        (known || self.has_come(crew, near)).then(|| Digging {
            id,
            obstacles: self.look_along(plan),
        })
    }

    fn has_come(&self, crew: Option<&Unit>, near: impl Fn(Vec2) -> bool) -> bool {
        let mut members = crew.into_iter().flat_map(|unit| &unit.members);
        members.any(|&m| near(self.entities[self.index_of(m)].pos))
    }

    /// All ground where people work now, and whose that is.
    fn grounds(&self) -> impl Iterator<Item = (PlayerId, Ground<'_>)> {
        self.clearing.0.iter().flat_map(|now| {
            let sites = now.sites.iter().filter_map(|s| self.structure(s.id));
            let sites = sites.map(|s| (s.owner, Ground::Site(s.kind, s.site)));
            let plans = now.trenches.iter().filter_map(|t| self.plan(t.id));
            let plans = plans.filter_map(|p| Some((p.owner?, Ground::Trench(&p.sections))));
            sites.chain(plans)
        })
    }

    /// Whether somebody at a point is in the way there, or would be if they
    /// were wider by `more`. Soldiers can stand where a trench is dug, but not
    /// where a low wall or wire is laid.
    fn is_in_the_way(&self, ground: Ground, kind: UnitKindId, at: Vec2, more: Fx) -> bool {
        let grid = self.plain_grid(kind);
        if grid.is_above_all() {
            return false;
        }
        let room = self.data.unit(kind).radius.max(grid.clear_of()) + more;
        match ground {
            Ground::Site(built, site) => site.distance(self.data.structure(built), at) < room,
            Ground::Trench(sections) => {
                let laid = sections.first().is_some_and(|s| s.laid().is_some());
                (grid.has_clearance() || laid)
                    && sections.iter().any(|s| self.is_above(s, grid, at, room))
            }
        }
    }

    /// Whether digging a section would take the ground away from under someone,
    /// or put a bank there that they cannot drive over.
    fn is_above(&self, section: &Section, grid: &NavGrid, at: Vec2, room: Fx) -> bool {
        let far = room + Fx::from_cm(SECTION_CM);
        let way = section.at - at;
        if way.x.max(-way.x) > far || way.z.max(-way.z) > far || !section.is_open(&self.terrain) {
            return false;
        }
        if !grid.has_clearance() {
            return section.cells(false).contains(&cell_at(at));
        }
        let bank = match grid.spans_trenches() {
            true => &[][..],
            false => section.cells(true),
        };
        let mut cells = section.cells(false).iter().chain(bank);
        cells.any(|&(x, z)| {
            let centre = Vec2::from_cm(cell_centre_cm(x.into(), z.into()));
            (centre - at).length() < room
        })
    }

    /// Whether nobody may take up position at a point, because people work
    /// there, because it is the top of a low wall or in wire, or because they know
    /// of a mine there.
    pub(super) fn is_kept_clear(&self, grid: &NavGrid, kind: UnitKindId, at: Vec2) -> bool {
        let more = Fx::from_cm(TO_SPARE_CM);
        if grid.is_above_all() {
            return false;
        }
        self.is_on_laid(at)
            || grid.is_feared(grid.cell_at(at))
            || self
                .grounds()
                .any(|(_, ground)| self.is_in_the_way(ground, kind, at, more))
    }

    /// What someone who is in the way of a player's work means for that.
    fn judge_obstacle(&self, owner: PlayerId, e: usize) -> Obstacle {
        let me = &self.entities[e];
        let (unit, kind) = (&self.units[usize::from(me.unit.0)], self.kind_of(me));
        let stuck = |now: &Clearing| now.stuck.iter().any(|s| s.entity == me.id);
        if me.goal.is_some() || me.task.is_some() {
            Obstacle::Leaves(kind)
        } else if unit.owner != owner {
            Obstacle::Enemy(kind)
        } else if self.clearing.0.as_ref().is_some_and(stuck) {
            Obstacle::Stuck(kind)
        } else {
            Obstacle::Leaves(kind)
        }
    }

    /// Those who are in the way on some ground.
    fn who_is_on<'a>(&'a self, ground: Ground<'a>) -> impl Iterator<Item = usize> + 'a {
        let here = self.entities.iter().enumerate();
        let here = here.filter(move |(_, e)| {
            e.berth.is_none() && self.is_in_the_way(ground, self.kind_of(e), e.pos, Fx::ZERO)
        });
        here.map(|(e, _)| e)
    }

    /// What keeps people from building something that is not finished.
    pub(super) fn obstacle_at(&self, s: &Structure) -> Option<Obstacle> {
        let cells = s.site.cells(self.data.structure(s.kind), &self.terrain);
        let wreck = |&(x, z): &(usize, usize)| self.terrain.surface(x, z) == Surface::Wreck;
        if cells.iter().any(wreck) {
            return Some(Obstacle::Wreck);
        }
        self.who_blocks(s.owner, s.kind, s.site, |e| self.judge_obstacle(s.owner, e))
    }

    /// Nobody knows of those in the way whom they do not see.
    fn who_blocks(
        &self,
        owner: PlayerId,
        kind: StructureKindId,
        site: Site,
        judge: impl Fn(usize) -> Obstacle,
    ) -> Option<Obstacle> {
        let here = self.who_is_on(Ground::Site(kind, site));
        let here = here.filter(|&e| self.is_seen(owner, &self.entities[e]));
        here.fold(None, |worst, e| self.worse(judge(e), worst))
    }

    /// The one that matters more: who stays, and of those the widest.
    fn worse(&self, one: Obstacle, other: Option<Obstacle>) -> Option<Obstacle> {
        let rank = |obstacle: Obstacle| {
            let radius = match obstacle {
                Obstacle::Leaves(kind) | Obstacle::Stuck(kind) | Obstacle::Enemy(kind) => {
                    self.data.unit(kind).radius
                }
                Obstacle::Wreck => Fx::MAX,
            };
            (obstacle.stays(), radius)
        };
        other.filter(|&o| rank(o) >= rank(one)).or(Some(one))
    }

    /// What keeps people from digging each section of a trench.
    fn look_along(&self, plan: &TrenchPlan) -> Vec<Option<Obstacle>> {
        self.obstacles_along(plan.owner, &plan.sections, |e| {
            let theirs = self.units[usize::from(self.entities[e].unit.0)].owner;
            self.judge_obstacle(plan.owner.unwrap_or(theirs), e)
        })
    }

    fn obstacles_along(
        &self,
        owner: Option<PlayerId>,
        sections: &[Section],
        judge: impl Fn(usize) -> Obstacle,
    ) -> Vec<Option<Obstacle>> {
        let mut obstacles = alloc::vec![None; sections.len()];
        for e in self.who_is_on(Ground::Trench(sections)) {
            let me = &self.entities[e];
            if owner.is_some_and(|owner| !self.is_seen(owner, me)) {
                continue;
            }
            let kind = self.kind_of(me);
            let grid = self.plain_grid(kind);
            let room = self.data.unit(kind).radius.max(grid.clear_of());
            let judged = judge(e);
            // Their own soldiers step aside while the wall goes up.
            if !grid.has_clearance() && !matches!(judged, Obstacle::Enemy(_)) {
                continue;
            }
            for (section, worst) in sections.iter().zip(&mut obstacles) {
                if self.is_above(section, grid, me.pos, room) {
                    *worst = self.worse(judged, *worst);
                }
            }
        }
        obstacles
    }

    /// The same for one that is planned already.
    pub(super) fn obstacles_in(&self, plan: &TrenchPlan) -> Cow<'_, [Option<Obstacle>]> {
        let now = self.clearing.0.as_ref();
        let known = now.and_then(|now| now.trenches.iter().find(|t| t.id == plan.id));
        match known {
            Some(t) => Cow::Borrowed(&t.obstacles),
            None => Cow::Owned(self.look_along(plan)),
        }
    }

    /// What is in the way where people are working on a structure or a trench,
    /// as they last saw it. For a trench that is one for each section.
    pub fn obstacle_to_building(&self, id: StructureId) -> Option<Obstacle> {
        let mut sites = self.clearing.0.iter().flat_map(|now| &now.sites);
        sites.find(|s| s.id == id)?.obstacle
    }

    pub fn obstacles_to_digging(&self, id: TrenchId) -> &[Option<Obstacle>] {
        let mut trenches = self.clearing.0.iter().flat_map(|now| &now.trenches);
        trenches.find(|t| t.id == id).map_or(&[], |t| &t.obstacles)
    }

    /// Vehicles go round the sites that people build on and the sections that
    /// they dig. The rest of a trench is still open, so that nobody has to turn
    /// back before there is anything to turn back from.
    fn close_ground(&mut self) {
        let mut cells: Vec<Cell> = Vec::new();
        if let Some(now) = &self.clearing.0 {
            let grid = &self.grids[0];
            let mut close = |x: i32, z: i32| cells.extend(grid.join(x, z));
            for s in now.sites.iter().filter(|s| s.begun) {
                let Some(s) = self.structure(s.id) else {
                    continue;
                };
                for (x, z) in s.site.cells(self.data.structure(s.kind), &self.terrain) {
                    close(x as i32, z as i32);
                }
            }
            for t in &now.trenches {
                let Some(plan) = self.plan(t.id) else {
                    continue;
                };
                for k in self.sections_taken(t.id) {
                    let section = &plan.sections[k];
                    for &(x, z) in section.cells(false).iter().chain(section.cells(true)) {
                        close(x.into(), z.into());
                    }
                }
            }
        }
        cells.sort_unstable();
        cells.dedup();
        for grid in self.grids.iter_mut().filter(|g| g.has_clearance()) {
            grid.close(&cells);
        }
    }

    /// Gives those who are in the way another place, unless they are only
    /// passing through.
    fn send_aside(&mut self) {
        let mut others = Vec::new();
        let mut asked = Vec::new();
        for (i, e) in self.entities.iter().enumerate() {
            let (unit, kind) = (&self.units[usize::from(e.unit.0)], self.kind_of(e));
            if e.berth.is_some() || e.task.is_some() {
                continue;
            }
            let on = |at: Vec2| {
                let mut mine = self.grounds().filter(|&(owner, _)| owner == unit.owner);
                mine.any(|(_, ground)| self.is_in_the_way(ground, kind, at, Fx::ZERO))
            };
            if !on(e.goal.unwrap_or(e.pos)) {
                // Pushed off the ground, nobody goes back there.
                if e.goal.is_none() && e.spot.is_some_and(on) {
                    others.push((i, None));
                }
                continue;
            }
            let moves = matches!(
                unit.orders.front(),
                Some(Order::Move { .. } | Order::Attack { .. } | Order::Raze { .. })
            );
            if e.goal.is_some() && self.goes_along(usize::from(unit.id.0)) {
                // That is only a point on its way.
                continue;
            }
            if e.goal.is_some() && moves && !unit.halted {
                others.push((i, Some(usize::from(unit.id.0))));
            } else {
                asked.push(i);
            }
        }
        let mut replanned: Vec<usize> = Vec::new();
        for (i, unit) in others {
            match unit {
                None => self.entities[i].spot = Some(self.entities[i].pos),
                Some(unit) if !replanned.contains(&unit) => replanned.push(unit),
                _ => {}
            }
        }
        replanned.retain(|&i| (self.tick + i as u32).is_multiple_of(AGAIN_TICKS / 4));
        if !replanned.is_empty() {
            self.begin_orders(&replanned);
        }
        self.ask_to_leave(&asked);
    }

    fn ask_to_leave(&mut self, asked: &[usize]) {
        let tick = self.tick;
        let waits = |w: &World, e: usize| {
            let id = w.entities[e].id;
            let mut stuck = w.clearing.0.iter().flat_map(|now| &now.stuck);
            stuck.any(|s| s.entity == id && s.looked + AGAIN_TICKS > tick)
        };
        let asked = asked.iter().filter(|&&e| !waits(self, e));
        let asked: Vec<usize> = asked.copied().take(LOOKS_PER_TICK).collect();
        if asked.is_empty() {
            return;
        }
        let class = |w: &World, e: usize| {
            let unit = usize::from(w.entities[e].unit.0);
            w.grid_id(w.units[unit].owner, w.units[unit].kind)
        };
        for &e in &asked {
            let class = usize::from(class(self, e));
            self.grids[class].refresh_regions();
        }
        let mut claims = Vec::new();
        let mut outlooks: BTreeMap<ClassId, Outlook> = BTreeMap::new();
        for e in asked {
            let class = class(self, e);
            let unit = &self.units[usize::from(self.entities[e].unit.0)];
            let kind = self.kind_of(&self.entities[e]);
            let (owner, radius) = (unit.owner, self.data.unit(kind).radius);
            let claims = self.claims_of(owner, &[], kind, &mut claims);
            let grid = &self.grids[usize::from(class)];
            let work: Vec<Ground> = self.grounds().map(|(_, ground)| ground).collect();
            let known = &mut outlooks;
            let place = self.place_aside(e, grid, &work, claims, || {
                let new = || Outlook::new(self, grid, &work);
                let wide = grid.has_clearance();
                wide.then(move || &*known.entry(class).or_insert_with(new))
            });
            let me = &mut self.entities[e];
            let now = self.clearing.0.get_or_insert_default();
            now.stuck.retain(|s| s.entity != me.id);
            if let Some(pos) = place {
                me.head_for(Some(pos));
                me.aside = Added(Some(pos));
                claims.add(Circle {
                    tag: e,
                    pos,
                    radius,
                });
            } else {
                now.stuck.push(Stuck {
                    entity: me.id,
                    at: me.pos,
                    looked: tick,
                });
            }
        }
    }

    /// The nearest place, by the way there, where someone is not in the way of
    /// any work. With an outlook, one is preferred from which they can still get
    /// away when the work is done. That is costly, so it is asked for only if
    /// there is a place at all.
    fn place_aside<'a>(
        &self,
        e: usize,
        grid: &NavGrid,
        work: &[Ground],
        claims: &Crowd,
        outlook: impl FnOnce() -> Option<&'a Outlook>,
    ) -> Option<Vec2> {
        let me = &self.entities[e];
        let unit = &self.units[usize::from(me.unit.0)];
        let kind = self.kind_of(me);
        let radius = self.data.unit(kind).radius;
        let more = Fx::from_cm(TO_SPARE_CM);
        let own = grid.cell_at(me.goal.unwrap_or(me.pos));
        let start = grid.way_out(own)?.last().copied().unwrap_or(own);
        let free = |cell: Cell| {
            let at = grid.centre(cell);
            let mut work = work.iter();
            !grid.trapped(cell)
                && !self.is_on_laid(at)
                && !grid.is_feared(cell)
                && claims.near(at, radius).all(|c| c.tag == e)
                && !work.any(|&ground| self.is_in_the_way(ground, kind, at, more))
        };
        let nearest = grid.nearest_by_way(start, MOST_CELLS, |_| true, free)?;
        let better = outlook().and_then(|outlook| {
            let target = unit
                .orders
                .front()
                .and_then(|order| self.target(unit.owner, order));
            let open = outlook.ways_on(grid, start, target);
            let Outlook(then) = outlook;
            let good = |cell| !then.trapped(cell) && open.contains(&then.region(cell));
            if good(nearest) {
                return None;
            }
            let fits = |cell| good(cell) && free(cell);
            grid.nearest_by_way(start, MOST_CELLS, |_| true, fits)
        });
        Some(grid.centre(better.unwrap_or(nearest)))
    }

    /// Whether a player can have something built on this ground: the height of its
    /// floor, if it is good, and who is in the way.
    pub(crate) fn look_at_site(
        &self,
        land: &Landscape,
        player: PlayerId,
        kind: StructureKindId,
        site: Site,
    ) -> (Option<i32>, Option<Obstacle>) {
        // Wrecks are no good ground.
        let floor = self.floor_on(land, player, kind, site);
        let obstacle = floor.and_then(|_| {
            let judge = |e| self.foresee(player, Ground::Site(kind, site), e);
            self.who_blocks(player, kind, site, judge)
        });
        (floor, obstacle)
    }

    /// Whether a player can have something built there, with nobody in the way.
    pub fn has_room(&self, player: PlayerId, kind: StructureKindId, site: Site) -> bool {
        let (floor, obstacle) = self.look_at_site(&self.landscape(), player, kind, site);
        floor.is_some() && obstacle.is_none()
    }

    /// The same for each section of a trench.
    pub fn look_at_line(&self, player: PlayerId, sections: &[Section]) -> Vec<Option<Obstacle>> {
        self.obstacles_along(Some(player), sections, |e| {
            self.foresee(player, Ground::Trench(sections), e)
        })
    }

    /// What someone will mean for work that has not begun. Only vehicles are
    /// asked where they would go, because soldiers always find some place.
    fn foresee(&self, owner: PlayerId, new: Ground, e: usize) -> Obstacle {
        let judged = self.judge_obstacle(owner, e);
        let me = &self.entities[e];
        let kind = self.kind_of(me);
        if judged.stays() || me.goal.is_some() || !self.plain_grid(kind).has_clearance() {
            return judged;
        }
        // Bringing the regions up to date would change the state.
        let mut grid = Cow::Borrowed(self.grid_of(me));
        if grid.regions_outdated() {
            grid.to_mut().refresh_regions();
        }
        let mut work: Vec<Ground> = self.grounds().map(|(_, ground)| ground).collect();
        work.push(new);
        let claims = self.claims(owner, &[], kind);
        match self.place_aside(e, &grid, &work, &claims, || None) {
            Some(_) => judged,
            None => Obstacle::Stuck(kind),
        }
    }

    /// Lets everyone step out of something that has just been put on the map.
    pub(super) fn step_out_of(&mut self, at: usize) {
        let s = &self.structures[at];
        let ground = Ground::Site(s.kind, s.site);
        let inside: Vec<usize> = self.who_is_on(ground).collect();
        if inside.is_empty() {
            return;
        }
        for grid in &mut self.grids {
            grid.update(&self.terrain);
        }
        for e in inside {
            let s = &self.structures[at];
            let ground = Ground::Site(s.kind, s.site);
            let unit = &self.units[usize::from(self.entities[e].unit.0)];
            let kind = self.kind_of(&self.entities[e]);
            let claims = self.claims(unit.owner, &[], kind);
            let grid = self.grid_of(&self.entities[e]);
            let radius = self.data.unit(kind).radius;
            let more = Fx::from_cm(TO_SPARE_CM);
            let place = grid.nearest(self.entities[e].pos, grid.size(), |cell| {
                let at = grid.centre(cell);
                grid.fits(cell)
                    && claims.near(at, radius).all(|c| c.tag == e)
                    && !self.is_in_the_way(ground, kind, at, more)
            });
            if let Some(pos) = place.map(|cell| grid.centre(cell)) {
                let me = &mut self.entities[e];
                me.head_for(None);
                (me.pos, me.spot, me.climbing) = (pos, Some(pos), 0);
            }
        }
    }
}

impl Outlook {
    fn new(world: &World, grid: &NavGrid, work: &[Ground]) -> Outlook {
        let mut cells: Vec<Cell> = Vec::new();
        for ground in work {
            match *ground {
                Ground::Site(kind, site) => {
                    let taken = site.cells(world.data.structure(kind), &world.terrain);
                    let taken = taken.into_iter();
                    cells.extend(taken.filter_map(|(x, z)| grid.join(x as i32, z as i32)));
                }
                Ground::Trench(_) if grid.spans_trenches() => {}
                Ground::Trench(sections) => {
                    let sections = sections.iter().filter(|s| s.valid);
                    let taken = sections.flat_map(|s| s.cells(false).iter().chain(s.cells(true)));
                    cells.extend(taken.filter_map(|&(x, z)| grid.join(x.into(), z.into())));
                }
            }
        }
        cells.sort_unstable();
        cells.dedup();
        let mut grid = grid.clone();
        grid.close(&cells);
        grid.update(&world.terrain);
        grid.refresh_regions();
        Outlook(grid)
    }

    /// The regions from which someone who sets off now can still get on: to the
    /// place they are ordered to, or else about most of the map.
    fn ways_on(&self, now: &NavGrid, from: Cell, target: Option<Vec2>) -> Vec<u32> {
        let own = now.region(from);
        let sizes = self.0.region_sizes(|cell| now.region(cell) == own);
        let wanted = target.and_then(|at| self.0.region_near(at));
        if let Some(wanted) = wanted.filter(|region| sizes.contains_key(region)) {
            return Vec::from([wanted]);
        }
        let most = sizes.values().copied().max().unwrap_or(0);
        let big = sizes
            .into_iter()
            .filter(|(_, size)| size * MUCH_SMALLER >= most);
        big.map(|(region, _)| region).collect()
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::structure::StructureId;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::trench::TrenchId;
    use crate::world::{Obstacle, Order, Stage, World};
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    /// Where all huts of these tests go. Its walls are at 57, 63, 58 and 62 m.
    const SITE: [i32; 2] = [6_000, 6_000];
    /// Nobody moves further than this in one tick, not even if pushed.
    const STRIDE_CM: i32 = 130;

    fn on(terrain: Terrain) -> World {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        w
    }

    fn open() -> World {
        on(Terrain::flat(128))
    }

    fn ordered(w: &mut World, player: u8, action: &Action) -> bool {
        w.apply(PlayerId(player), action)
    }

    fn build_at(at_cm: [i32; 2], units: &[UnitId]) -> Action {
        Action::Build {
            units: units.to_vec(),
            kind: String::from("hut"),
            at_cm,
            towards_cm: [at_cm[0], 0],
            queue: false,
        }
    }

    fn build(w: &mut World, units: &[UnitId]) -> StructureId {
        assert!(ordered(w, 0, &build_at(SITE, units)));
        w.structures().last().unwrap().id
    }

    fn dig(w: &mut World, units: &[UnitId], line_cm: &[[i32; 2]]) -> TrenchId {
        let action = Action::Dig {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        assert!(ordered(w, 0, &action));
        w.trenches().last().unwrap().id
    }

    fn at(w: &World, unit: UnitId) -> Vec2 {
        w.entities().iter().find(|e| e.unit == unit).unwrap().pos
    }

    fn all_at(w: &World, unit: UnitId) -> Vec<Vec2> {
        let members = w.entities().iter().filter(|e| e.unit == unit);
        members.map(|e| e.pos).collect()
    }

    /// From the walls of the hut, however far that is.
    fn from_walls(p: Vec2) -> Fx {
        let [x, z] = [p.x - Fx::from_int(60), p.z - Fx::from_int(60)];
        let beyond = |v: Fx, half: i32| (v.max(-v) - Fx::from_int(half)).max(Fx::ZERO);
        Vec2::new(beyond(x, 3), beyond(z, 2)).length()
    }

    fn work_on(w: &World, id: StructureId) -> Fx {
        w.structures().iter().find(|s| s.id == id).unwrap().health
    }

    fn finished(w: &World, id: StructureId) -> bool {
        w.structures().iter().any(|s| s.id == id && s.finished)
    }

    /// One tick, in which nobody may jump.
    fn step(w: &mut World) {
        let before: Vec<Vec2> = w.entities().iter().map(|e| e.pos).collect();
        w.step();
        for (e, before) in w.entities().iter().zip(before) {
            let way = (e.pos - before).length();
            let (tick, from, to) = (w.tick(), before.to_cm(), e.pos.to_cm());
            assert!(
                way < Fx::from_cm(STRIDE_CM),
                "tick {tick}: {:?} jumped from {from:?} to {to:?}",
                e.id
            );
        }
    }

    fn steps(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            step(w);
        }
    }

    fn soon(w: &mut World, ticks: u32, so: impl Fn(&World) -> bool) {
        for _ in 0..ticks {
            if so(w) {
                return;
            }
            step(w);
        }
        panic!("it did not happen within {ticks} ticks");
    }

    /// A field with a wall of rock around the site, without a gap. Inside there
    /// is room for people around the hut, but for nothing wider.
    fn yard() -> Terrain {
        let mut t = Terrain::flat(128);
        for x in 53..=66 {
            for z in 54..=65 {
                if x == 53 || x == 66 || z == 54 || z == 65 {
                    t.shape(x, z, 500, Surface::Rock);
                }
            }
        }
        t
    }

    fn open_the_yard(w: &mut World) {
        for x in 57..63 {
            w.terrain.shape(x, 65, 0, Surface::Soil);
        }
    }

    // Buildings

    #[test]
    fn a_parked_vehicle_leaves_before_anybody_builds_there() {
        for kind in ["tank", "truck"] {
            let mut w = open();
            let parked = spawn(&mut w, 0, kind, SITE);
            let sappers = spawn(&mut w, 0, "sappers", [6_000, 8_000]);
            let radius = w.data().unit(w.units()[0].kind).radius;
            let hut = build(&mut w, &[sappers]);
            while !finished(&w, hut) {
                step(&mut w);
                assert!(w.tick() < 700, "{kind}: it takes too long");
                let begun = work_on(&w, hut) > Fx::ZERO;
                assert!(!begun || from_walls(at(&w, parked)) >= radius, "{kind}");
            }
            let place = at(&w, parked);
            assert!((place - Vec2::from_cm(SITE)).length() < Fx::from_int(9));
            assert!(w.unit_is_idle(parked));
            steps(&mut w, 200);
            assert!(
                (at(&w, parked) - place).length() < Fx::from_cm(30),
                "{kind}"
            );
        }
    }

    #[test]
    fn it_stays_until_the_builders_are_there() {
        let mut w = open();
        let tank = spawn(&mut w, 0, "tank", SITE);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 12_000]);
        build(&mut w, &[sappers]);
        let near = |w: &World| {
            let places = all_at(w, sappers).into_iter();
            places.map(from_walls).min().unwrap() < Fx::from_int(3)
        };
        while !near(&w) {
            step(&mut w);
            assert_eq!(at(&w, tank).to_cm(), SITE);
        }
        soon(&mut w, 100, |w| at(w, tank).to_cm() != SITE);
    }

    #[test]
    fn one_that_stands_half_on_the_edge_leaves_too() {
        let mut w = open();
        // Its middle is 1.5 m outside the wall, and its body reaches 2 m.
        let tank = spawn(&mut w, 0, "tank", [6_450, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 700, |w| finished(w, hut));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
    }

    #[test]
    fn nothing_is_built_on_a_vehicle_that_cannot_get_away() {
        let mut w = on(yard());
        let sappers = spawn(&mut w, 0, "sappers", [5_600, 6_340]);
        let hut = build(&mut w, &[sappers]);
        let tank = spawn(&mut w, 0, "tank", SITE);
        for _ in 0..500 {
            step(&mut w);
            assert_eq!(work_on(&w, hut), Fx::ZERO);
            assert!(!w.unit_is_idle(sappers), "they wait");
        }
        assert!(from_walls(at(&w, tank)) < Fx::from_int(2));
        // Once there is a way out, it takes it.
        open_the_yard(&mut w);
        soon(&mut w, 1_000, |w| finished(w, hut));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
    }

    #[test]
    fn nothing_is_built_on_an_enemy_until_it_has_gone() {
        for kind in ["tank", "squad"] {
            let mut w = open();
            let sappers = spawn(&mut w, 0, "sappers", [6_000, 9_000]);
            let hut = build(&mut w, &[sappers]);
            let enemy = spawn(&mut w, 1, kind, SITE);
            let place = at(&w, enemy);
            for _ in 0..400 {
                step(&mut w);
                assert_eq!(work_on(&w, hut), Fx::ZERO, "{kind}");
                assert!(!w.unit_is_idle(sappers), "they wait");
            }
            assert!((at(&w, enemy) - place).length() < Fx::from_int(1));
            go(&mut w, 1, enemy, [6_000, 2_000], false);
            soon(&mut w, 700, |w| finished(w, hut));
        }
    }

    #[test]
    fn soldiers_step_aside_too() {
        let mut w = open();
        let squad = spawn(&mut w, 0, "squad", SITE);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 700, |w| finished(w, hut));
        for p in all_at(&w, squad) {
            assert!(from_walls(p) > Fx::from_cm(70), "{:?}", p.to_cm());
            assert!(from_walls(p) < Fx::from_int(3), "{:?}", p.to_cm());
        }
        assert!(w.unit_is_idle(squad));
        // Nobody is shut in or pushed about afterwards.
        go(&mut w, 0, squad, [9_000, 6_000], false);
        soon(&mut w, 400, |w| w.unit_is_idle(squad));
    }

    #[test]
    fn a_gun_is_packed_up_before_it_makes_way_and_set_up_again_beside_it() {
        for kind in ["gunners", "mortars"] {
            let mut w = open();
            w.truce = false;
            let team = spawn(&mut w, 0, kind, SITE);
            let ready = |w: &World| {
                let mut mine = w.entities().iter().filter(|e| e.unit == team);
                mine.any(|e| w.gun_of(e, 100).0 == Stage::Ready)
            };
            soon(&mut w, 100, ready);
            let gunner = w.entities().iter().position(|e| e.set_up > 0).unwrap();
            let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
            let hut = build(&mut w, &[sappers]);
            while from_walls(w.entities()[gunner].pos) == Fx::ZERO {
                let before = w.entities()[gunner].clone();
                step(&mut w);
                let moved = (w.entities()[gunner].pos - before.pos).length();
                let waits = before.set_up == 0 || moved < Fx::from_cm(10);
                assert!(waits, "{kind}: walks off with a gun that stands");
                assert!(w.tick() < 700, "{kind}: stays on the site");
            }
            soon(&mut w, 700, |w| finished(w, hut));
            soon(&mut w, 100, ready);
            for p in all_at(&w, team) {
                assert!(from_walls(p) > Fx::from_cm(70), "{kind}: {:?}", p.to_cm());
            }
        }
    }

    #[test]
    fn builders_who_stand_on_the_site_step_off_it_themselves() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", SITE);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 400, |w| finished(w, hut));
        assert!(
            all_at(&w, sappers)
                .into_iter()
                .all(|p| from_walls(p) > Fx::from_cm(70))
        );
    }

    #[test]
    fn nobody_parks_there_while_they_build() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 200, |w| work_on(w, hut) > Fx::ZERO);
        go(&mut w, 0, tank, SITE, false);
        while !finished(&w, hut) {
            step(&mut w);
            assert!(w.tick() < 700);
            assert!(from_walls(at(&w, tank)) > Fx::from_int(1), "on the site");
        }
        soon(&mut w, 300, |w| w.unit_is_idle(tank));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
        assert!(
            from_walls(at(&w, tank)) < Fx::from_int(8),
            "it went elsewhere"
        );
    }

    #[test]
    fn a_vehicle_on_its_way_to_the_site_stops_beside_it() {
        let mut w = open();
        let tank = spawn(&mut w, 0, "tank", [6_000, 1_500]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        go(&mut w, 0, tank, SITE, false);
        steps(&mut w, 20);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 900, |w| finished(w, hut) && w.unit_is_idle(tank));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
        assert!(
            from_walls(at(&w, tank)) < Fx::from_int(8),
            "it went elsewhere"
        );
    }

    #[test]
    fn vehicles_that_pass_drive_round_the_site_and_arrive() {
        for owner in [0, 1] {
            let mut w = open();
            let sappers = spawn(&mut w, 0, "sappers", [6_000, 6_700]);
            let truck = spawn(&mut w, owner, "truck", [1_500, 6_000]);
            let hut = build(&mut w, &[sappers]);
            soon(&mut w, 200, |w| work_on(w, hut) > Fx::ZERO);
            go(&mut w, owner, truck, [10_500, 6_000], false);
            while !w.unit_is_idle(truck) {
                step(&mut w);
                assert!(w.tick() < 700);
                assert!(from_walls(at(&w, truck)) >= Fx::from_int(1), "on the site");
            }
            let there = (at(&w, truck) - Vec2::from_cm([10_500, 6_000])).length();
            assert!(there < Fx::from_int(1));
        }
    }

    #[test]
    fn whoever_is_only_passing_when_they_come_goes_on() {
        let mut w = open();
        let tank = spawn(&mut w, 0, "tank", [6_000, 5_400]);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 6_500]);
        let hut = build(&mut w, &[sappers]);
        go(&mut w, 0, tank, [6_000, 10_500], false);
        soon(&mut w, 400, |w| w.unit_is_idle(tank));
        let there = (at(&w, tank) - Vec2::from_cm([6_000, 10_500])).length();
        assert!(there < Fx::from_int(1));
        soon(&mut w, 700, |w| finished(w, hut));
    }

    #[test]
    fn whoever_has_made_way_goes_on_with_their_orders() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_000, 8_000]);
        let target = spawn(&mut w, 1, "truck", [6_000, 1_000]);
        let hardy = |w: &mut World| {
            for e in &mut w.entities {
                e.health = 100_000;
            }
        };
        hardy(&mut w);
        go(&mut w, 0, tank, [6_000, 3_000], true);
        until(&mut w, 200, |w| w.units[0].halted);
        run(&mut w, 40);
        let place = at(&w, tank).to_cm();
        let beside = [place[0] + 900, place[1]];
        let sappers = spawn(&mut w, 0, "sappers", beside);
        hardy(&mut w);
        assert!(ordered(&mut w, 0, &build_at(place, &[sappers])));
        let hut = w.structures()[0].id;
        until(&mut w, 700, |w| finished(w, hut));
        assert!(w.units[0].halted, "it still fights");
        w.kill(target);
        until(&mut w, 700, |w| w.unit_is_idle(tank));
        let there = (at(&w, tank) - Vec2::from_cm([6_000, 3_000])).length();
        assert!(there < Fx::from_int(2));
    }

    #[test]
    fn the_site_is_open_again_when_nobody_builds() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        let hut = build(&mut w, &[sappers]);
        soon(&mut w, 200, |w| work_on(w, hut) > Fx::ZERO);
        go(&mut w, 0, sappers, [9_000, 9_000], false);
        steps(&mut w, 5);
        go(&mut w, 0, tank, SITE, false);
        soon(&mut w, 400, |w| w.unit_is_idle(tank));
        assert!((at(&w, tank) - Vec2::from_cm(SITE)).length() < Fx::from_int(1));
        // And it leaves again when they come back.
        let resume = Action::ResumeBuilding {
            units: vec![sappers],
            structure: hut,
            queue: false,
        };
        assert!(ordered(&mut w, 0, &resume));
        soon(&mut w, 900, |w| finished(w, hut));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
    }

    #[test]
    fn the_site_is_open_again_when_the_builders_are_dead() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        let hut = build(&mut w, &[sappers]);
        until(&mut w, 200, |w| work_on(w, hut) > Fx::ZERO);
        w.kill(sappers);
        run(&mut w, 5);
        go(&mut w, 0, tank, SITE, false);
        until(&mut w, 400, |w| w.unit_is_idle(tank));
        assert!((at(&w, tank) - Vec2::from_cm(SITE)).length() < Fx::from_int(1));
    }

    #[test]
    fn nobody_can_plan_a_building_where_somebody_will_not_leave() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 8_000]);
        let enemy = spawn(&mut w, 1, "tank", SITE);
        assert!(!ordered(&mut w, 0, &build_at(SITE, &[sappers])));
        go(&mut w, 1, enemy, [6_000, 2_000], false);
        run(&mut w, 3);
        assert!(
            ordered(&mut w, 0, &build_at(SITE, &[sappers])),
            "it is leaving"
        );
        let mut w = on(yard());
        let sappers = spawn(&mut w, 0, "sappers", [5_600, 6_340]);
        spawn(&mut w, 0, "tank", SITE);
        assert!(!ordered(&mut w, 0, &build_at(SITE, &[sappers])));
        open_the_yard(&mut w);
        run(&mut w, 1);
        assert!(ordered(&mut w, 0, &build_at(SITE, &[sappers])));
    }

    // Trenches

    const LINE: [[i32; 2]; 2] = [[4_000, 6_050], [8_000, 6_050]];

    fn dug(w: &World, x: std::ops::Range<usize>) -> usize {
        x.filter(|&x| w.terrain().surface(x, 60) == Surface::Trench)
            .count()
    }

    #[test]
    fn vehicles_leave_the_line_of_a_trench_and_the_rest_is_dug_meanwhile() {
        for kind in ["tank", "truck"] {
            let mut w = open();
            let parked = spawn(&mut w, 0, kind, [6_000, 6_000]);
            let sappers = spawn(&mut w, 0, "sappers", [4_400, 6_600]);
            dig(&mut w, &[sappers], &LINE);
            let radius = w.data().unit(w.units()[0].kind).radius;
            soon(&mut w, 200, |w| w.terrain().height_cm(44, 60) < 0);
            soon(&mut w, 300, |w| {
                let away = at(w, parked).z - Fx::from_cm(6_050);
                away.max(-away) >= radius + Fx::from_int(1)
            });
            soon(&mut w, 2_500, |w| w.unit_is_idle(sappers));
            assert_eq!(dug(&w, 41..79), 38, "{kind}");
            let away = (at(&w, parked) - Vec2::from_cm([6_000, 6_000])).length();
            assert!(away < Fx::from_int(9), "{kind}");
            assert!(w.unit_is_idle(parked));
        }
    }

    #[test]
    fn only_the_part_below_a_vehicle_waits() {
        // One cannot get away, and the other belongs to the enemy.
        for (owner, kind, terrain) in [(0, "truck", pen()), (1, "tank", Terrain::flat(128))] {
            let mut w = on(terrain);
            let parked = spawn(&mut w, owner, kind, [6_050, 6_050]);
            let sappers = spawn(&mut w, 0, "sappers", [4_400, 6_050]);
            dig(&mut w, &[sappers], &LINE);
            for _ in 0..3_000 {
                step(&mut w);
                for x in 59..62 {
                    assert_eq!(w.terrain().height_cm(x, 60), 0, "below it");
                }
                assert!(!w.unit_is_idle(sappers), "they wait");
            }
            assert!(dug(&w, 41..79) >= 26, "{}", dug(&w, 41..79));
            assert_eq!(w.trenches().len(), 1);
            assert!((at(&w, parked) - Vec2::from_cm([6_050, 6_050])).length() < Fx::from_int(1));
            // Then the way is free.
            for z in 56..65 {
                for x in 55..67 {
                    if w.terrain().surface(x, z) == Surface::Rock {
                        w.terrain.shape(x, z, 0, Surface::Soil);
                    }
                }
            }
            if owner == 1 {
                go(&mut w, 1, parked, [6_000, 2_000], false);
            }
            soon(&mut w, 1_500, |w| w.unit_is_idle(sappers));
            assert_eq!(dug(&w, 41..79), 38);
        }
    }

    #[test]
    fn a_tank_with_no_other_way_leaves_over_the_part_that_is_finished() {
        let mut w = on(pen());
        spawn(&mut w, 0, "tank", [6_050, 6_050]);
        let sappers = spawn(&mut w, 0, "sappers", [4_400, 6_050]);
        dig(&mut w, &[sappers], &LINE);
        soon(&mut w, 3_000, |w| w.unit_is_idle(sappers));
        assert_eq!(dug(&w, 41..79), 38);
    }

    /// A field with rock on both sides of the line and past its ends, so close
    /// that a vehicle on it can only go along it.
    fn pen() -> Terrain {
        let mut t = Terrain::flat(128);
        for x in 35..86 {
            for z in 56..=64 {
                if !(37..84).contains(&x) || !(59..=61).contains(&z) {
                    t.shape(x, z, 500, Surface::Rock);
                }
            }
        }
        t
    }

    #[test]
    fn a_vehicle_leaves_to_the_side_from_which_it_can_get_away() {
        // North of the line is a yard with rock on the other three sides.
        let mut t = Terrain::flat(128);
        for x in 48..=72 {
            for z in 46..=60 {
                if x <= 49 || x >= 71 || z <= 47 {
                    t.shape(x, z, 500, Surface::Rock);
                }
            }
        }
        let mut w = on(t);
        // Nearer to the yard than to the open.
        let truck = spawn(&mut w, 0, "truck", [6_000, 5_950]);
        let sappers = spawn(&mut w, 0, "sappers", [5_200, 6_700]);
        dig(&mut w, &[sappers], &[[5_000, 6_050], [7_100, 6_050]]);
        soon(&mut w, 2_500, |w| w.unit_is_idle(sappers));
        assert!(
            at(&w, truck).z > Fx::from_int(61),
            "{:?}",
            at(&w, truck).to_cm()
        );
        go(&mut w, 0, truck, [6_000, 11_000], false);
        soon(&mut w, 300, |w| w.unit_is_idle(truck));
        assert!((at(&w, truck) - Vec2::from_cm([6_000, 11_000])).length() < Fx::from_int(1));
    }

    #[test]
    fn soldiers_stay_on_the_line_of_a_trench() {
        let mut w = open();
        let squad = spawn(&mut w, 0, "squad", [6_000, 6_050]);
        let before = all_at(&w, squad);
        let sappers = spawn(&mut w, 0, "sappers", [4_400, 6_600]);
        dig(&mut w, &[sappers], &LINE);
        soon(&mut w, 2_500, |w| w.unit_is_idle(sappers));
        assert_eq!(dug(&w, 41..79), 38);
        for (now, before) in all_at(&w, squad).into_iter().zip(before) {
            assert!((now - before).length() < Fx::from_int(2));
        }
    }

    #[test]
    fn nobody_parks_where_they_dig_and_nobody_is_run_over() {
        let mut w = open();
        let sappers = spawn(&mut w, 0, "sappers", [4_400, 6_600]);
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        let passing = spawn(&mut w, 0, "tank", [4_500, 2_000]);
        dig(&mut w, &[sappers], &LINE);
        soon(&mut w, 200, |w| w.terrain().height_cm(44, 60) < 0);
        go(&mut w, 0, tank, [6_000, 6_050], false);
        go(&mut w, 0, passing, [4_500, 10_000], false);
        while !w.unit_is_idle(sappers) {
            step(&mut w);
            assert!(w.tick() < 2_500);
            for e in w.entities().iter().filter(|e| e.unit == sappers) {
                let gap = (at(&w, passing) - e.pos).length();
                let below = w.ground_cm(e.pos) < -100;
                assert!(
                    !e.is_working() || below || gap > Fx::from_cm(150),
                    "{gap:?}"
                );
            }
        }
        assert!(w.unit_is_idle(passing) && w.unit_is_idle(tank));
        assert_eq!(dug(&w, 41..79), 38);
        let away = at(&w, tank).z - Fx::from_cm(6_050);
        assert!(away.max(-away) >= Fx::from_int(3), "{away:?}");
        assert!((at(&w, passing) - Vec2::from_cm([4_500, 10_000])).length() < Fx::from_int(1));
    }

    #[test]
    fn those_in_the_trench_do_the_other_end_while_one_is_blocked() {
        let mut t = Terrain::flat(128);
        t.dig_trench(&[[5_000, 6_050], [6_000, 6_050]]);
        let mut w = on(t);
        let sappers = spawn(&mut w, 0, "sappers", [5_500, 6_050]);
        for (i, e) in w.entities.iter_mut().enumerate() {
            e.pos = Vec2::from_cm([5_350 + 100 * i as i32, 6_050]);
        }
        let enemy = spawn(&mut w, 1, "tank", [6_300, 6_050]);
        dig(&mut w, &[sappers], &[[5_000, 6_050], [7_500, 6_050]]);
        for _ in 0..1_500 {
            step(&mut w);
            assert!(!w.unit_is_idle(sappers));
        }
        assert_eq!(dug(&w, 68..74), 6, "the far end");
        go(&mut w, 1, enemy, [6_000, 2_000], false);
        soon(&mut w, 1_500, |w| w.unit_is_idle(sappers));
        assert_eq!(dug(&w, 51..74), 23);
    }

    // Work that they found by themselves

    fn left_hut(w: &mut World, at_cm: [i32; 2]) -> StructureId {
        let planner = UnitId(0);
        assert!(ordered(w, 0, &build_at(at_cm, &[planner])));
        assert!(ordered(
            w,
            0,
            &Action::Stop {
                units: vec![planner]
            }
        ));
        w.structures().last().unwrap().id
    }

    fn site_of(w: &World, unit: UnitId) -> Option<StructureId> {
        match w.units()[usize::from(unit.0)].orders.front() {
            Some(&Order::Build { structure, .. }) => Some(structure),
            _ => None,
        }
    }

    #[test]
    fn by_themselves_they_go_only_where_there_is_room_to_work() {
        let mut w = open();
        spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let blocked = left_hut(&mut w, SITE);
        let further = left_hut(&mut w, [7_500, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_500, 7_500]);
        let enemy = spawn(&mut w, 1, "truck", SITE);
        assert!(ordered(&mut w, 0, &build_at([4_500, 6_000], &[sappers])));
        soon(&mut w, 1_500, |w| finished(w, further));
        assert_eq!(work_on(&w, blocked), Fx::ZERO);
        steps(&mut w, 100);
        assert!(w.unit_is_idle(sappers), "there is nothing else to do");
        go(&mut w, 1, enemy, [6_000, 2_000], false);
        soon(&mut w, 900, |w| finished(w, blocked));
    }

    #[test]
    fn they_leave_what_they_found_if_it_is_blocked_for_good() {
        let mut w = open();
        spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let first = left_hut(&mut w, SITE);
        let further = left_hut(&mut w, [8_500, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [4_500, 7_500]);
        assert!(ordered(&mut w, 0, &build_at([4_500, 6_000], &[sappers])));
        soon(&mut w, 900, |w| site_of(w, sappers) == Some(first));
        spawn(&mut w, 1, "truck", SITE);
        soon(&mut w, 1_500, |w| finished(w, further));
        assert_eq!(work_on(&w, first), Fx::ZERO);
    }

    #[test]
    fn what_a_player_sent_them_to_is_not_forgotten_meanwhile() {
        let mut w = open();
        spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let further = left_hut(&mut w, [7_500, 6_000]);
        let sappers = spawn(&mut w, 0, "sappers", [5_000, 7_500]);
        let hut = build(&mut w, &[sappers]);
        let enemy = spawn(&mut w, 1, "truck", SITE);
        soon(&mut w, 300, |w| work_on(w, further) > Fx::ZERO);
        let blocked = w.obstacle_to_building(hut);
        assert!(blocked.is_some_and(Obstacle::stays), "the player sees why");
        soon(&mut w, 1_000, |w| finished(w, further));
        assert_eq!(work_on(&w, hut), Fx::ZERO);
        steps(&mut w, 200);
        assert_eq!(site_of(&w, sappers), Some(hut), "they wait there now");
        assert!(!w.has_gone_on(sappers));
        go(&mut w, 1, enemy, [6_000, 2_000], false);
        soon(&mut w, 700, |w| finished(w, hut));
    }

    #[test]
    fn a_vehicle_that_will_leave_is_no_reason_to_go_elsewhere() {
        let mut w = open();
        spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let nearest = left_hut(&mut w, SITE);
        let further = left_hut(&mut w, [7_500, 6_000]);
        let tank = spawn(&mut w, 0, "tank", SITE);
        let sappers = spawn(&mut w, 0, "sappers", [4_500, 7_500]);
        assert!(ordered(&mut w, 0, &build_at([4_500, 6_000], &[sappers])));
        soon(&mut w, 1_300, |w| finished(w, nearest));
        assert!(!finished(&w, further));
        assert!(from_walls(at(&w, tank)) >= Fx::from_int(2));
    }

    #[test]
    fn nothing_is_remembered_where_nobody_builds_or_digs() {
        let mut w = open();
        let tank = spawn(&mut w, 0, "tank", [2_000, 2_000]);
        let sappers = spawn(&mut w, 0, "sappers", SITE);
        left_hut_of(&mut w, sappers);
        go(&mut w, 0, tank, SITE, false);
        run(&mut w, 300);
        // Nothing in the hash, so replays without such work stay valid.
        assert!(w.clearing.0.is_none());
        assert!(w.entities.iter().all(|e| e.aside.0.is_none()));
        assert!((at(&w, tank) - Vec2::from_cm(SITE)).length() < Fx::from_int(1));
    }

    fn left_hut_of(w: &mut World, planner: UnitId) {
        assert!(ordered(w, 0, &build_at(SITE, &[planner])));
        assert!(ordered(
            w,
            0,
            &Action::Stop {
                units: vec![planner]
            }
        ));
        go(w, 0, planner, [9_000, 9_000], false);
    }
}
