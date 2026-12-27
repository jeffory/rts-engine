//! Engineers at work: who digs where, and what comes next.
//!
//! Units that come from the open stand on the sections and dig them away under
//! their feet. Those in a trench already stay in there and dig at its end.

use super::clearing::Obstacle;
use super::{Entity, Order, Task, World};
use crate::command::PlayerId;
use crate::fx::{Fx, Turn, Vec2};
use crate::terrain::Surface;
use crate::trench::{self, LineKind, Section, TrenchId, TrenchPlan, lay_out};
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;

/// Close enough to a spot to dig there.
const REACH_CM: i32 = 250;
/// Sections further away than this need a new route.
const STRETCH_CM: i32 = 1_000;
/// Two can work on a section, side by side this far from its middle.
const ASIDE_CM: i32 = 55;
/// This many can lay a section of a wall or of wire.
const MOST_BESIDE: usize = 2;
/// This many can work on a section from inside a trench.
const MOST_BELOW: usize = 4;
/// Rows of cells at the end of a trench. In the first ones they dig, and in
/// those behind others wait for a place.
const DIGGING_ROWS: i32 = 2;
const ROWS: i32 = 5;
/// How far along a trench someone looks for an end to dig at, in cells: while
/// they work, and when they are sent there.
const NEAR_STEPS: u16 = 30;
const FAR_STEPS: u16 = 2_000;
/// Those who wait until they can dig somewhere stand this close to it.
const STAND_BY_CM: i32 = 600;
/// Ticks between two looks of a waiting unit at whether there is room now.
const LOOK_TICKS: u32 = 5;
const MOST_PLANS_PER_PLAYER: usize = 64;
/// How often someone sets off for a section before leaving it to others.
const MOST_TRIES: usize = 3;

type Cell = (u16, u16);

/// A trench as someone inside it sees it.
struct Below {
    /// Finished cells that can be walked to without climbing out, and how many
    /// steps away they are.
    steps: BTreeMap<Cell, u16>,
    /// Never empty.
    ends: Vec<End>,
}

/// An open section that begins where a finished part of a trench ends.
struct End {
    section: usize,
    /// The finished cells next to it.
    doors: Vec<Cell>,
}

/// Something to do for someone. The lowest rank is the best.
struct Offer {
    rank: (usize, Fx),
    task: Task,
}

impl World {
    /// Everything that was ordered, or dug before the battle.
    pub fn all_trenches(&self) -> &[TrenchPlan] {
        &self.trenches
    }

    /// Those that somebody ordered and that are not finished.
    pub fn trenches(&self) -> Vec<&TrenchPlan> {
        self.trenches.iter().filter(|p| !p.finished).collect()
    }

    /// The same, and finished ones that are damaged.
    pub fn trenches_to_dig(&self) -> impl Iterator<Item = &TrenchPlan> {
        let all = self.trenches.iter();
        all.filter(|p| !p.finished || p.needs_work(&self.terrain))
    }

    /// Goes up whenever a trench is planned, dropped, worked on or hit.
    pub fn trench_changes(&self) -> u32 {
        self.trench_changes + self.trench_hits.0
    }

    /// Makes a plan, unless there is nothing to dig along the line.
    pub(super) fn plan_trench(
        &mut self,
        owner: PlayerId,
        line_cm: &[[i32; 2]],
    ) -> Option<TrenchId> {
        self.plan_sections(owner, lay_out(&self.terrain, line_cm))
    }

    pub(super) fn plan_sections(
        &mut self,
        owner: PlayerId,
        mut sections: Vec<Section>,
    ) -> Option<TrenchId> {
        self.mark_unseen(owner, &mut sections);
        self.heed_mines(owner, &mut sections);
        let plans = self.trenches().into_iter();
        let owned = plans.filter(|p| p.owner == Some(owner)).count();
        if owned >= MOST_PLANS_PER_PLAYER || !sections.iter().any(|s| s.is_open(&self.terrain)) {
            return None;
        }
        self.add_trench(owner, false, sections)
    }

    fn add_trench(
        &mut self,
        owner: PlayerId,
        finished: bool,
        sections: Vec<Section>,
    ) -> Option<TrenchId> {
        let id = TrenchId(self.next_trench);
        if self.trenches.iter().any(|p| p.id == id) {
            return None;
        }
        self.next_trench += 1;
        self.trenches.push(TrenchPlan {
            id,
            owner: Some(owner),
            finished,
            sections,
        });
        self.trench_changes += 1;
        Some(id)
    }

    /// Remembers a trench that is there from the beginning, so that it can be
    /// mended. These are numbered from the top, which leaves those that people
    /// dig the same numbers as on a map without any.
    pub(crate) fn note_trench(&mut self, line_cm: &[[i32; 2]]) {
        self.note_sections(lay_out(&self.terrain, line_cm));
    }

    pub(super) fn note_sections(&mut self, sections: Vec<Section>) {
        let noted = self.trenches.iter().filter(|p| p.owner.is_none()).count();
        self.trenches.push(TrenchPlan {
            id: TrenchId(u16::MAX - noted as u16),
            owner: None,
            finished: true,
            sections,
        });
    }

    /// Drops a plan. What has been dug stays as it is, and is a trench of its
    /// own from now on.
    pub(super) fn abandon_trench(&mut self, owner: PlayerId, id: TrenchId) -> bool {
        let mut plans = self.trenches.iter();
        let plan = plans.position(|p| p.id == id && p.owner == Some(owner) && !p.finished);
        let Some(plan) = plan else {
            return false;
        };
        let mut sections = self.trenches.remove(plan).sections;
        self.trench_changes += 1;
        sections.retain(|s| match s.laid() {
            _ if s.is_unseen() => false,
            // Those that are there are nobody's plan any more.
            Some(LineKind::Mines) => false,
            Some(_) => s.stands(&self.terrain),
            None => s.valid && s.is_done(&self.terrain),
        });
        if !sections.is_empty() {
            self.add_trench(owner, true, sections);
        }
        true
    }

    /// A trench, if there is anything to dig.
    pub(super) fn plan(&self, id: TrenchId) -> Option<&TrenchPlan> {
        let plan = self.trenches.iter().find(|p| p.id == id);
        plan.filter(|p| p.needs_work(&self.terrain))
    }

    /// Whether a player can send people to dig there. Anybody can mend one that
    /// is finished.
    pub(super) fn may_dig(&self, player: PlayerId, id: TrenchId) -> bool {
        self.plan_known_to(player, id)
            .is_some_and(|p| p.finished || p.owner == Some(player))
    }

    /// Where a unit that is told to dig sets off from. It digs from inside if
    /// at least half of it is in a trench now.
    pub(super) fn begin_digging(&mut self, unit: usize) -> Vec2 {
        if let Some(&Order::Dig { trench }) = self.units[unit].orders.front()
            && let Some(plan) = self.trenches.iter_mut().find(|p| p.id == trench)
        {
            let owner = Some(self.units[unit].owner);
            self.trench_changes += u32::from(plan.owner != owner);
            plan.owner = owner;
            if let Some(kind) = plan.laid() {
                self.units[unit].inside = Some(false);
                self.leave_gaps(self.units[unit].owner, kind, trench);
            }
        }
        let members = &self.units[unit].members;
        let places = members.iter().map(|&m| self.entities[self.index_of(m)].pos);
        let below: Vec<Vec2> = places.filter(|&at| self.is_dug(cell_at(at))).collect();
        let most = !below.is_empty() && below.len() * 2 >= members.len();
        let inside = *self.units[unit].inside.get_or_insert(most);
        match below.first() {
            Some(&first) if inside => first,
            _ => self.position(unit, false),
        }
    }

    /// Where a unit starts work: the nearest end of the trench it is in, or
    /// else the nearest section that has room and can be reached.
    pub(super) fn next_stretch(
        &self,
        unit: usize,
        plan: &TrenchPlan,
        from: Vec2,
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Vec2> {
        let taken = self.taken(plan.id);
        let blocked = self.obstacles_in(plan);
        let members = &self.units[unit].members;
        let useful = |k| members.iter().any(|&m| self.may_try(self.index_of(m), k));
        let inside = self.units[unit].inside == Some(true);
        let below = || self.below(plan, &blocked, from, FAR_STEPS, useful);
        let below = inside.then(below).flatten();
        if let Some(Below { steps, ends }) = below {
            let doors = ends.iter().flat_map(|end| {
                let full = busy_with(end.section, &taken) >= MOST_BELOW;
                end.doors.iter().map(move |door| (full, door))
            });
            let nearest = doors.min_by_key(|&(full, door)| (full, steps[door], *door));
            return nearest.map(|(_, &door)| centre(door));
        }
        let open = plan.sections.iter().enumerate().filter(|(k, s)| {
            s.is_open(&self.terrain)
                && blocked[*k].is_none()
                && self.free_spot(unit, plan, *k, &taken, |_| true).is_some()
                && useful(*k)
                && (s.is_unseen() || reachable(s.at))
        });
        open.min_by_key(|(k, s)| ((s.at - from).length(), *k))
            .map(|(_, s)| s.at)
    }

    /// The nearest section where somebody is in the way, and who.
    pub(super) fn blocked_stretch(
        &self,
        plan: &TrenchPlan,
        from: Vec2,
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<(Vec2, Obstacle)> {
        let blocked = self.obstacles_in(plan);
        let sections = plan.sections.iter().zip(blocked.iter());
        let waits = sections.filter_map(|(s, obstacle)| Some((s.at, (*obstacle)?)));
        let waits = waits.filter(|&(at, _)| reachable(at));
        waits.min_by_key(|&(at, obstacle)| (obstacle.stays(), (at - from).length()))
    }

    /// Whether a unit is close enough to a place to begin there at once.
    pub(super) fn stands_by(&self, unit: usize, at: Vec2) -> bool {
        let mut members = self.units[unit].members.iter();
        let close = Fx::from_cm(STAND_BY_CM);
        members.all(|&m| (self.entities[self.index_of(m)].pos - at).length() <= close)
    }

    /// The sections of a trench that somebody digs, or is on the way to.
    pub(super) fn sections_taken(&self, trench: TrenchId) -> impl Iterator<Item = usize> {
        let taken = self.taken(trench).into_iter();
        taken.map(|task| usize::from(task.section))
    }

    /// Gives people something to do around a point, or if there is none, around
    /// where each of them is. Those left over stay where they are, or line up
    /// behind the others in a trench. Returns whether anyone waits like that.
    pub(super) fn share_out_digging(
        &mut self,
        trench: TrenchId,
        mut free: Vec<usize>,
        around: Option<Vec2>,
    ) -> bool {
        let plan = self.plan(trench);
        let blocked = plan.map_or_else(Vec::new, |p| self.obstacles_in(p).into_owned());
        loop {
            let offers = free.iter().enumerate().filter_map(|(f, &e)| {
                let me = &self.entities[e];
                let near = around.unwrap_or(me.pos);
                let Offer { rank, task } = self.offer(e, trench, &blocked, near)?;
                Some(((rank, (me.pos - task.at).length(), me.id), f, task))
            });
            let Some((_, f, task)) = offers.min_by_key(|&(rank, ..)| rank) else {
                break;
            };
            let e = free.swap_remove(f);
            let below = self.is_dug(cell_at(self.entities[e].pos))
                && self.is_dug(cell_at(task.at))
                && self.tries(e, task.section.into()) == 0;
            self.entities[e].start(task, below);
        }
        let mut waiting = false;
        for e in free {
            let near = around.unwrap_or(self.entities[e].pos);
            waiting |= self.wait_behind(e, trench, &blocked, near);
        }
        waiting
    }

    /// The best thing to do near a point.
    fn offer(
        &self,
        e: usize,
        trench: TrenchId,
        blocked: &[Option<Obstacle>],
        near: Vec2,
    ) -> Option<Offer> {
        let plan = self.plan(trench)?;
        let taken = self.taken(trench);
        let unit = &self.units[usize::from(self.entities[e].unit.0)];
        if unit.inside == Some(true) && self.is_dug(cell_at(near)) {
            let useful = |k| self.may_try(e, k);
            let below = self.below(plan, blocked, near, NEAR_STEPS, useful)?;
            return self.offer_below(e, &below, &taken);
        }
        let grid = self.grid(unit);
        let reachable = |at| grid.straight(near, at, true);
        self.offer_above(e, plan, blocked, &taken, near, reachable)
    }

    /// The best spot on a section that can be walked to straight from a point:
    /// one where nobody digs yet, or else beside somebody.
    fn offer_above(
        &self,
        e: usize,
        plan: &TrenchPlan,
        blocked: &[Option<Obstacle>],
        taken: &[Task],
        near: Vec2,
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Offer> {
        let mut best: Option<Offer> = None;
        for (k, section) in plan.sections.iter().enumerate() {
            let distance = (section.at - near).length();
            let useful = blocked[k].is_none() && section.is_open(&self.terrain);
            if distance > Fx::from_cm(STRETCH_CM) || !useful || !self.may_try(e, k) {
                continue;
            }
            let rank = (busy_with(k, taken), distance);
            if best.as_ref().is_some_and(|b| rank >= b.rank) {
                continue;
            }
            let unit = usize::from(self.entities[e].unit.0);
            if let Some(at) = self.free_spot(unit, plan, k, taken, &reachable) {
                let section = k as u16;
                let task = Task { section, at };
                best = Some(Offer { rank, task });
            }
        }
        best
    }

    /// A spot where one of a unit can work on a section.
    fn free_spot(
        &self,
        unit: usize,
        plan: &TrenchPlan,
        k: usize,
        taken: &[Task],
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Vec2> {
        let section = &plan.sections[k];
        if section.is_unseen() {
            // They go there to look. Whether they can is not known.
            return free_spot(k, section, taken);
        }
        if section.laid().is_some() {
            let room = busy_with(k, taken) < MOST_BESIDE;
            return room.then(|| self.spot_beside(unit, plan, k, taken, reachable))?;
        }
        free_spot(k, section, taken).filter(|&at| reachable(at))
    }

    /// The best place at an end of a trench: as far forward as there is room.
    fn offer_below(&self, e: usize, below: &Below, taken: &[Task]) -> Option<Offer> {
        let me = &self.entities[e];
        let used = self.used_below(e);
        let mut best: Option<((usize, i32, Fx), Task)> = None;
        for end in &below.ends {
            let others = busy_with(end.section, taken);
            if others >= MOST_BELOW {
                continue;
            }
            for &cell in below.steps.keys() {
                let (row, at) = (end.row(cell), centre(cell));
                let rank = (others, row, (at - me.pos).length());
                if row < DIGGING_ROWS
                    && best.is_none_or(|(least, _)| rank < least)
                    && !used.contains(&cell)
                {
                    let section = end.section as u16;
                    best = Some((rank, Task { section, at }));
                }
            }
        }
        best.map(|((others, row, _), task)| Offer {
            rank: (others, Fx::from_int(row)),
            task,
        })
    }

    /// Lets someone for whom there is no room at the end of a trench stand
    /// behind the others. Returns false if they are not in one.
    fn wait_behind(
        &mut self,
        e: usize,
        trench: TrenchId,
        blocked: &[Option<Obstacle>],
        near: Vec2,
    ) -> bool {
        let me = &self.entities[e];
        if self.units[usize::from(me.unit.0)].inside != Some(true) {
            return false;
        }
        let on_the_way = me.below && me.goal.is_some();
        let plan = self.plan(trench);
        let useful = |k| self.may_try(e, k);
        let below = plan.and_then(|p| self.below(p, blocked, near, NEAR_STEPS, useful));
        let Some(below) = below else {
            return on_the_way;
        };
        let row = |cell: Cell| below.ends.iter().map(|end| end.row(cell)).min();
        let own = cell_at(me.pos);
        let there = below.steps.contains_key(&own) && row(own) < Some(ROWS);
        if on_the_way || there {
            return true;
        }
        let used = self.used_below(e);
        let free = below.steps.keys().filter(|&&cell| {
            let behind = row(cell).is_some_and(|row| (DIGGING_ROWS..ROWS).contains(&row));
            behind && !used.contains(&cell)
        });
        let nearest = free.min_by_key(|&&cell| ((centre(cell) - me.pos).length(), cell));
        if let Some(&cell) = nearest {
            let inside = self.is_dug(own);
            let me = &mut self.entities[e];
            me.head_for(Some(centre(cell)));
            me.below = inside;
        }
        true
    }

    /// The trench around a point, if one is there that this plan goes on from.
    /// `useful` says which sections matter.
    fn below(
        &self,
        plan: &TrenchPlan,
        blocked: &[Option<Obstacle>],
        from: Vec2,
        most: u16,
        useful: impl Fn(usize) -> bool,
    ) -> Option<Below> {
        let start = cell_at(from);
        if !self.is_dug(start) {
            return None;
        }
        let mut steps = BTreeMap::from([(start, 0)]);
        let mut edge = Vec::from([start]);
        let mut looked_at = 0;
        while let Some(&(x, z)) = edge.get(looked_at) {
            looked_at += 1;
            let next = steps[&(x, z)] + 1;
            if next > most {
                break;
            }
            let (left, up) = (x.saturating_sub(1), z.saturating_sub(1));
            for beside in [(x + 1, z), (x, z + 1), (left, z), (x, up)] {
                if self.is_dug(beside) && !steps.contains_key(&beside) {
                    steps.insert(beside, next);
                    edge.push(beside);
                }
            }
        }
        let open = plan.sections.iter().enumerate();
        let open =
            open.filter(|&(k, s)| blocked[k].is_none() && s.is_open(&self.terrain) && useful(k));
        let ends = open.map(|(section, s)| {
            let doors = s.floor_and_edge().filter(|cell| steps.contains_key(cell));
            let doors = doors.collect();
            End { section, doors }
        });
        let ends: Vec<End> = ends.filter(|end| !end.doors.is_empty()).collect();
        (!ends.is_empty()).then_some(Below { steps, ends })
    }

    /// How often someone could not get to a section to dig it.
    fn tries(&self, e: usize, section: usize) -> usize {
        let me = &self.entities[e];
        let missed = self.units[usize::from(me.unit.0)].missed.0.iter().flatten();
        let same = missed.filter(|&&(who, k)| who == me.id && usize::from(k) == section);
        same.count()
    }

    fn may_try(&self, e: usize, section: usize) -> bool {
        self.tries(e, section) < MOST_TRIES
    }

    /// Someone does not get any closer to where they were to dig. They try
    /// again, over the top if need be, and in the end leave it to others.
    pub(super) fn miss(&mut self, e: usize) {
        let me = &mut self.entities[e];
        let Some(task) = me.task.take() else {
            me.head_for(None);
            return;
        };
        let unit = &mut self.units[usize::from(me.unit.0)];
        let missed = unit.missed.0.get_or_insert_default();
        missed.push((me.id, task.section));
        if self.may_try(e, task.section.into()) {
            self.entities[e].start(task, false);
        } else {
            self.entities[e].head_for(None);
        }
    }

    /// Whether someone is still too far from where they are to dig.
    pub(super) fn is_out_of_reach(&self, e: usize) -> bool {
        let me = &self.entities[e];
        me.task
            .is_some_and(|task| (me.pos - task.at).length() > Fx::from_cm(REACH_CM))
    }

    /// Whether someone is in a trench and stays in there to dig.
    pub(super) fn keeps_below(&self, e: &Entity) -> bool {
        let inside = self.units[usize::from(e.unit.0)].inside == Some(true);
        (e.below || inside && e.goal.is_none()) && self.is_dug(cell_at(e.pos))
    }

    pub(super) fn is_dug(&self, (x, z): Cell) -> bool {
        let (x, z) = (usize::from(x), usize::from(z));
        let inside = x < self.terrain.size() && z < self.terrain.size();
        inside && self.terrain.surface(x, z) == Surface::Trench
    }

    /// The places in trenches that others have or are on the way to.
    fn used_below(&self, me: usize) -> Vec<Cell> {
        let others = self.entities.iter().enumerate();
        let others = others.filter(|(e, other)| *e != me && (other.below || other.task.is_some()));
        others
            .filter_map(|(_, other)| other.place().map(cell_at))
            .collect()
    }

    /// What everyone at one trench does or is about to do.
    fn taken(&self, trench: TrenchId) -> Vec<Task> {
        let digging = |u: &&super::Unit| matches!(u.orders.front(), Some(&Order::Dig { trench: t }) if t == trench);
        let units = self.units.iter().filter(digging);
        let members = units.flat_map(|u| &u.members);
        members
            .filter_map(|&m| self.entities[self.index_of(m)].task)
            .collect()
    }

    /// One tick of work for everyone who has been told to dig.
    pub(super) fn dig_everyone(&mut self) {
        let mut done_here = Vec::new();
        for i in 0..self.units.len() {
            let Some(&Order::Dig { trench }) = self.units[i].orders.front() else {
                continue;
            };
            let terrain = &self.terrain;
            let mut plans = self.trenches.iter();
            let Some(plan) = plans.position(|p| p.id == trench && p.needs_work(terrain)) else {
                if !self.looks_for_damage(i, trench) {
                    self.units[i].waiting = false;
                    done_here.push(i);
                }
                continue;
            };
            let members = self.units[i].members.iter();
            let members: Vec<usize> = members.map(|&m| self.index_of(m)).collect();
            let idle = |w: &World| -> Vec<usize> {
                let free = members.iter().filter(|&&e| w.entities[e].task.is_none());
                free.copied().collect()
            };
            let before = idle(self).len();
            for &e in &members {
                self.dig(i, e, plan);
            }
            let free = idle(self);
            let looks = (self.tick + i as u32).is_multiple_of(LOOK_TICKS);
            if self.units[i].waiting && free.len() == before && !looks {
                continue;
            }
            let waited = self.units[i].waiting;
            let mut waiting = self.share_out_digging(trench, free, None);
            let busy = members.iter().any(|&e| self.entities[e].task.is_some());
            if waited && !waiting && !busy {
                waiting = self.has_to_wait(i, plan);
            }
            self.units[i].waiting = waiting;
            if !busy && !waiting {
                done_here.push(i);
            }
        }
        let ends = |p: &&TrenchPlan| !p.finished && !p.needs_work(&self.terrain);
        let ended: Vec<TrenchId> = self.trenches.iter().filter(ends).map(|p| p.id).collect();
        ended.into_iter().for_each(|id| self.finish_trench(id));
        // There may be more to do further along. If not, the order is over.
        if !done_here.is_empty() {
            self.begin_orders(&done_here);
        }
    }

    /// From now on this one stands for those that it was dug over.
    fn finish_trench(&mut self, id: TrenchId) {
        let floor = |p: &TrenchPlan| -> BTreeSet<Cell> {
            let cells = p.sections.iter().flat_map(|s| s.cells(false));
            cells.copied().collect()
        };
        let Some(plan) = self.trenches.iter_mut().find(|p| p.id == id) else {
            return;
        };
        if plan.laid() == Some(LineKind::Mines) {
            // Nobody mends them. Whoever wants more plans another line.
            self.trenches.retain(|p| p.id != id);
            self.trench_changes += 1;
            return;
        }
        plan.finished = true;
        let dug = floor(plan);
        self.trenches
            .retain(|p| p.id == id || !p.finished || !floor(p).is_subset(&dug));
        self.trench_changes += 1;
    }

    /// Whether a unit can do nothing about a trench until somebody leaves.
    fn has_to_wait(&self, unit: usize, plan: usize) -> bool {
        let (plan, from) = (&self.trenches[plan], self.position(unit, false));
        self.next_stretch(unit, plan, from, |_| true).is_none()
            && self.blocked_stretch(plan, from, |_| true).is_some()
    }

    /// One tick of work for one of them.
    fn dig(&mut self, unit: usize, e: usize, plan: usize) {
        let Some(task) = self.entities[e].task else {
            return;
        };
        let kind = self.data.unit(self.units[unit].kind);
        let amount = self.work_per_tick(kind.digs_per_tick, &self.trenches[plan]);
        let blocked = self.obstacles_in(&self.trenches[plan]);
        let blocked = blocked[usize::from(task.section)].is_some();
        let section = &self.trenches[plan].sections[usize::from(task.section)];
        let me = &mut self.entities[e];
        if blocked || !section.is_open(&self.terrain) {
            (me.task, me.goal, me.below) = (None, None, false);
        } else if me.goal.is_none() && !self.units[unit].pinned && !me.is_dodging() {
            if (me.pos - task.at).length() > Fx::from_cm(REACH_CM) {
                me.start(task, me.below);
                return;
            }
            if section.is_unseen() {
                return;
            }
            if me.below || section.laid().is_some() {
                look_at(me, section, kind.turn_per_tick);
            }
            let (terrain, section) = (&mut self.terrain, usize::from(task.section));
            if trench::dig(&mut self.trenches, plan, section, terrain, amount) {
                self.trench_changes += 1;
                self.note_mended(plan, section);
                let plan = &self.trenches[plan];
                if plan.laid() == Some(LineKind::Mines) {
                    self.lay_mine(self.units[unit].owner, plan.sections[section].at);
                }
            }
        }
    }
}

impl End {
    /// How far back from the end a cell is. 0 is right in front of it.
    fn row(&self, (x, z): Cell) -> i32 {
        let apart = |a: u16, b: u16| (i32::from(a) - i32::from(b)).abs();
        let rows = self.doors.iter();
        let rows = rows.map(|door| apart(door.0, x).max(apart(door.1, z)));
        rows.min().unwrap_or(i32::MAX)
    }
}

/// Turns someone towards what they are working on.
fn look_at(me: &mut Entity, section: &Section, turn: Turn) {
    let way = (section.at - me.pos).with_length(Fx::from_int(1));
    if way != Vec2::ZERO {
        me.facing = turn.apply(me.facing, way);
    }
}

pub(super) fn cell_at(pos: Vec2) -> Cell {
    let index = |v: Fx| (v.raw() >> 16).max(0) as u16;
    (index(pos.x), index(pos.z))
}

fn centre((x, z): Cell) -> Vec2 {
    let middle = |v: u16| Fx::from_int(i32::from(v)) + Fx::from_cm(50);
    Vec2::new(middle(x), middle(z))
}

/// How many work on a section.
fn busy_with(section: usize, taken: &[Task]) -> usize {
    let same = |t: &&Task| usize::from(t.section) == section;
    taken.iter().filter(same).count()
}

/// One of the two spots on a section, if nobody has it.
fn free_spot(k: usize, section: &Section, taken: &[Task]) -> Option<Vec2> {
    let aside = section.along.right() * Fx::from_cm(ASIDE_CM);
    let used = |at: Vec2| {
        let same = |t: &Task| usize::from(t.section) == k && t.at == at;
        taken.iter().any(same)
    };
    [section.at - aside, section.at + aside]
        .into_iter()
        .find(|&at| !used(at))
}

#[cfg(test)]
mod tests {
    use super::cell_at;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::hash::state_hash;
    use crate::rng::Rng;
    use crate::terrain::{Surface, TRENCH_DEPTH_CM, Terrain};
    use crate::testing::DATA;
    use crate::trench::TrenchId;
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn spawn(w: &mut World, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(0), kind, Vec2::from_cm(at))
    }

    fn dig(w: &mut World, units: &[UnitId], line_cm: &[[i32; 2]]) -> bool {
        let action = Action::Dig {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        w.apply(PlayerId(0), &action)
    }

    fn go(w: &mut World, unit: UnitId, to_cm: [i32; 2]) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue: false,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    fn run(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            w.step();
        }
    }

    /// Ticks until these are idle.
    fn finish(w: &mut World, units: &[UnitId], limit: u32) -> u32 {
        for tick in 0..limit {
            w.step();
            if units.iter().all(|&u| w.unit_is_idle(u)) {
                return tick;
            }
        }
        let busy = w.entities().iter().filter(|e| units.contains(&e.unit));
        let busy: Vec<_> = busy
            .filter_map(|e| Some((e.id, e.pos.to_cm(), e.goal?.to_cm(), e.stalled)))
            .collect();
        panic!("still busy after {limit} ticks: {busy:?}");
    }

    fn dug_cells(w: &World) -> usize {
        let t = w.terrain();
        let cells = (0..t.size()).flat_map(|z| (0..t.size()).map(move |x| (x, z)));
        cells
            .filter(|&(x, z)| t.surface(x, z) == Surface::Trench)
            .count()
    }

    fn positions(w: &World, unit: UnitId) -> Vec<Vec2> {
        let members = w.entities().iter().filter(|e| e.unit == unit);
        members.map(|e| e.pos).collect()
    }

    const LINE: [[i32; 2]; 2] = [[3_000, 5_050], [5_000, 5_050]];

    #[test]
    fn sappers_walk_over_and_dig_the_whole_line() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [2_000, 2_000]);
        assert!(dig(&mut w, &[sappers], &LINE));
        assert_eq!(w.trenches()[0].sections.len(), 20);
        finish(&mut w, &[sappers], 2_000);
        let mut built = Terrain::flat(96);
        built.dig_trench(&LINE);
        for z in 45..56 {
            for x in 25..55 {
                assert_eq!(w.terrain().height_cm(x, z), built.height_cm(x, z));
            }
        }
        assert!(w.trenches().is_empty(), "a finished plan is dropped");
    }

    #[test]
    fn digging_goes_down_bit_by_bit_and_several_metres_at_a_time() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        let mut depths = Vec::new();
        for _ in 0..400 {
            w.step();
            let t = w.terrain();
            let deep: Vec<i32> = (30..50).map(|x| -t.height_cm(x, 50)).collect();
            let half = |&&d: &&i32| d > 0 && d < TRENCH_DEPTH_CM;
            depths.push(deep.iter().filter(half).count());
        }
        assert_eq!(depths.iter().max(), Some(&4), "one section each");
    }

    #[test]
    fn two_squads_are_much_faster_than_one() {
        let time = |squads: i32| {
            let mut w = world(Terrain::flat(96));
            let units: Vec<UnitId> = (0..squads)
                .map(|i| spawn(&mut w, "sappers", [3_000 + 800 * i, 4_000]))
                .collect();
            assert!(dig(&mut w, &units, &LINE));
            finish(&mut w, &units, 3_000)
        };
        let (one, two) = (time(1), time(2));
        assert!(two * 3 < one * 2, "{one} ticks alone, {two} together");
    }

    #[test]
    fn digging_can_be_broken_off_and_taken_up_again_by_someone_else() {
        let mut w = world(Terrain::flat(96));
        let first = spawn(&mut w, "sappers", [3_200, 4_800]);
        let second = spawn(&mut w, "sappers", [7_000, 7_000]);
        dig(&mut w, &[first], &LINE);
        run(&mut w, 200);
        go(&mut w, first, [2_000, 2_000]);
        run(&mut w, 5);
        let half = dug_cells(&w);
        run(&mut w, 200);
        assert_eq!(dug_cells(&w), half, "nobody digs");
        assert!(half > 0 && half < 40);

        let resume = Action::ResumeDigging {
            units: vec![second],
            trench: TrenchId(0),
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &resume));
        finish(&mut w, &[second], 2_000);
        assert!(dug_cells(&w) >= 40);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn only_diggers_dig_and_only_where_there_is_earth() {
        let mut terrain = Terrain::flat(96);
        for x in 25..55 {
            for z in 60..64 {
                terrain.shape(x, z, 0, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let squad = spawn(&mut w, "squad", [2_000, 2_000]);
        let sappers = spawn(&mut w, "sappers", [3_000, 2_000]);
        assert!(!dig(&mut w, &[squad], &LINE));
        assert!(!dig(&mut w, &[sappers], &[[3_000, 6_200], [5_000, 6_200]]));
        assert!(!dig(&mut w, &[sappers], &[]));
        assert!(w.trenches().is_empty());
        assert!(dig(&mut w, &[squad, sappers], &LINE));
        run(&mut w, 1);
        assert!(w.unit_is_idle(squad));
    }

    #[test]
    fn a_line_across_rock_is_dug_on_both_sides_of_it() {
        let mut terrain = Terrain::flat(96);
        for x in 38..42 {
            for z in 0..70 {
                terrain.shape(x, z, 600, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let sappers = spawn(&mut w, "sappers", [3_200, 4_500]);
        dig(&mut w, &[sappers], &LINE);
        finish(&mut w, &[sappers], 4_000);
        let depth = |x| -w.terrain().height_cm(x, 50);
        assert_eq!((depth(35), depth(45)), (TRENCH_DEPTH_CM, TRENCH_DEPTH_CM));
        assert_eq!(depth(40), -600, "the rock is as it was");
    }

    #[test]
    fn a_part_that_cannot_be_reached_does_not_keep_sappers_busy_for_ever() {
        let mut terrain = Terrain::flat(96);
        for x in 38..42 {
            for z in 0..96 {
                terrain.shape(x, z, 600, Surface::Rock);
            }
        }
        let mut w = world(terrain);
        let sappers = spawn(&mut w, "sappers", [3_200, 4_500]);
        dig(&mut w, &[sappers], &LINE);
        finish(&mut w, &[sappers], 4_000);
        assert_eq!(w.trenches().len(), 1, "the plan stays for others");
        assert_eq!(w.terrain().height_cm(35, 50), -TRENCH_DEPTH_CM);
    }

    #[test]
    fn plans_belong_to_a_player_and_can_be_dropped() {
        let mut w = world(Terrain::flat(96));
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        let drop = Action::AbandonTrench {
            trench: TrenchId(0),
        };
        assert!(!w.apply(PlayerId(1), &drop));
        run(&mut w, 100);
        assert!(w.apply(PlayerId(0), &drop));
        run(&mut w, 2);
        assert!(w.unit_is_idle(sappers) && w.trenches().is_empty());
    }

    #[test]
    fn a_shell_on_the_work_is_made_good() {
        let mut w = world(Terrain::flat(96));
        w.allow_sandbox();
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        run(&mut w, 250);
        let shell = Action::Explode {
            at_cm: [3_200, 5_050],
            radius_cm: 300,
            depth_cm: 100,
        };
        w.apply(PlayerId(0), &shell);
        finish(&mut w, &[sappers], 3_000);
        for x in 31..49 {
            assert_eq!(w.terrain().surface(x, 50), Surface::Trench, "at {x}");
        }
    }

    /// Puts the members of a unit next to each other in a trench that runs east.
    fn put_below(w: &mut World, unit: UnitId, from_cm: [i32; 2]) {
        let mut at = from_cm;
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            e.pos = Vec2::from_cm(at);
            e.head_for(None);
            at[0] += 100;
        }
    }

    fn surface_at(w: &World, at: Vec2) -> Surface {
        let (x, z) = cell_at(at);
        w.terrain().surface(x.into(), z.into())
    }

    /// Ticks until these are idle. Nobody may set foot outside the trench.
    fn finish_below(w: &mut World, units: &[UnitId], limit: u32) -> u32 {
        for tick in 0..limit {
            w.step();
            for &unit in units {
                for at in positions(w, unit) {
                    let below = surface_at(w, at) == Surface::Trench;
                    let depth = w.ground_cm(at);
                    assert!(
                        below,
                        "tick {tick}: someone is outside at {:?}, {depth} cm",
                        at.to_cm()
                    );
                }
            }
            if units.iter().all(|&u| w.unit_is_idle(u)) {
                return tick;
            }
        }
        panic!("still busy after {limit} ticks, with {:?}", w.trenches());
    }

    fn with_trench() -> World {
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&LINE);
        world(terrain)
    }

    #[test]
    fn from_inside_a_trench_it_is_dug_further_without_climbing_out() {
        for line in [
            // Straight on, a branch, and round two corners.
            vec![[5_000, 5_050], [6_500, 5_050]],
            vec![[4_050, 5_050], [4_050, 6_500]],
            vec![
                [5_000, 5_050],
                [5_800, 5_050],
                [5_800, 6_100],
                [6_900, 6_100],
            ],
        ] {
            let mut w = with_trench();
            let sappers = spawn(&mut w, "sappers", [4_000, 5_050]);
            put_below(&mut w, sappers, [3_850, 5_050]);
            assert!(dig(&mut w, &[sappers], &line));
            finish_below(&mut w, &[sappers], 3_000);
            assert!(w.trenches().is_empty(), "{line:?} is not finished");
        }
    }

    #[test]
    fn digging_from_inside_is_about_as_fast_as_from_above() {
        let line = [[5_000, 5_050], [7_000, 5_050]];
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [4_600, 5_050]);
        put_below(&mut w, sappers, [4_550, 5_050]);
        dig(&mut w, &[sappers], &line);
        let inside = finish_below(&mut w, &[sappers], 3_000);
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [5_500, 4_400]);
        dig(&mut w, &[sappers], &line);
        let above = finish(&mut w, &[sappers], 3_000);
        assert!(
            inside * 2 < above * 3,
            "{inside} ticks inside, {above} above"
        );
    }

    #[test]
    fn those_who_come_from_the_open_start_from_above_and_spread_out() {
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [5_700, 4_700]);
        dig(&mut w, &[sappers], &[[5_000, 5_050], [6_500, 5_050]]);
        let mut at_once = 0;
        for _ in 0..80 {
            w.step();
            let begun = |x: &usize| {
                w.terrain().surface(*x, 50) == Surface::Spoil && w.terrain().height_cm(*x, 50) < 0
            };
            at_once = at_once.max((50..65).filter(begun).count());
        }
        assert_eq!(at_once, 4, "one section each");
    }

    #[test]
    fn two_squads_in_a_narrow_trench_do_not_block_each_other() {
        let mut w = with_trench();
        let first = spawn(&mut w, "sappers", [4_600, 5_050]);
        let second = spawn(&mut w, "sappers", [3_600, 5_050]);
        put_below(&mut w, first, [4_550, 5_050]);
        put_below(&mut w, second, [3_150, 5_050]);
        dig(&mut w, &[first, second], &[[5_000, 5_050], [6_500, 5_050]]);
        for _ in 0..200 {
            w.step();
            let there = [first, second].iter().all(|&u| !w.unit_is_idle(u));
            assert!(there, "one of them gave up");
        }
        // Whoever has no room at the end is close behind the others.
        let last = w.trenches()[0]
            .sections
            .iter()
            .find(|s| s.is_open(w.terrain()));
        let end = last.unwrap().at;
        for at in positions(&w, second)
            .into_iter()
            .chain(positions(&w, first))
        {
            assert!((at - end).length() < Fx::from_int(8), "{:?}", at.to_cm());
        }
        finish_below(&mut w, &[first, second], 2_000);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn a_crowd_does_not_push_anyone_onto_the_part_that_is_half_dug() {
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [4_600, 5_050]);
        put_below(&mut w, sappers, [4_650, 5_050]);
        dig(&mut w, &[sappers], &[[5_000, 5_050], [6_500, 5_050]]);
        // Until the next section is so far down that anyone could step up to it.
        let mut edge = loop {
            w.step();
            let open = w.trenches()[0].sections.iter();
            let open = open.filter(|s| s.is_open(w.terrain())).map(|s| s.at);
            let next = open.min_by_key(|at| at.x).unwrap();
            if (-150..-60).contains(&w.ground_cm(next)) {
                break next;
            }
        };
        while surface_at(&w, edge) != Surface::Trench {
            edge.x += Fx::from_cm(-10);
        }
        for e in w.entities.iter_mut().filter(|e| e.unit == sappers) {
            e.pos = edge;
        }
        w.separate();
        for at in positions(&w, sappers) {
            assert_eq!(surface_at(&w, at), Surface::Trench, "{:?}", at.to_cm());
        }
    }

    #[test]
    fn those_waiting_behind_go_on_when_the_others_leave() {
        let mut w = with_trench();
        let first = spawn(&mut w, "sappers", [4_600, 5_050]);
        let second = spawn(&mut w, "sappers", [3_600, 5_050]);
        put_below(&mut w, first, [4_550, 5_050]);
        put_below(&mut w, second, [3_150, 5_050]);
        dig(&mut w, &[first, second], &[[5_000, 5_050], [6_500, 5_050]]);
        run(&mut w, 100);
        go(&mut w, first, [4_000, 2_000]);
        finish(&mut w, &[second], 2_000);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn a_plan_that_does_not_join_their_trench_is_dug_from_above() {
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [4_000, 5_050]);
        put_below(&mut w, sappers, [3_850, 5_050]);
        assert!(dig(&mut w, &[sappers], &[[3_000, 7_050], [4_500, 7_050]]));
        finish(&mut w, &[sappers], 3_000);
        assert!(w.trenches().is_empty());
    }

    #[test]
    fn they_look_at_the_earth_they_dig_from_inside() {
        let mut w = with_trench();
        let sappers = spawn(&mut w, "sappers", [4_600, 5_050]);
        put_below(&mut w, sappers, [4_650, 5_050]);
        dig(&mut w, &[sappers], &[[5_000, 5_050], [6_500, 5_050]]);
        run(&mut w, 60);
        for e in w.entities().iter().filter(|e| e.is_working()) {
            assert!(e.facing.x > Fx::from_cm(70), "{:?}", e.facing);
        }
    }

    /// Turns the floor of a trench into broken ground that is as deep.
    fn scorch(terrain: &mut Terrain, cells: &[(usize, usize)]) {
        for &(x, z) in cells {
            terrain.move_earth(x, z, terrain.height_cm(x, z), Surface::Scorched);
        }
    }

    #[test]
    fn those_who_cannot_get_there_through_the_trench_go_over_the_top() {
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&LINE);
        // One cell is left on this side, and one on the other. Nobody gets
        // through there without a foot on the broken ground.
        scorch(&mut terrain, &[(40, 50), (40, 51), (42, 49), (42, 50)]);
        for from in [3_350, 3_550] {
            let mut w = world(terrain.clone());
            let sappers = spawn(&mut w, "sappers", [4_000, 5_050]);
            put_below(&mut w, sappers, [from, 5_050]);
            assert!(dig(&mut w, &[sappers], &[[5_000, 5_050], [5_300, 5_050]]));
            finish(&mut w, &[sappers], 2_000);
            assert!(w.trenches().is_empty());
        }
    }

    #[test]
    fn nobody_tries_for_ever_to_get_where_they_cannot_get() {
        for (from, inside) in [([4_400, 4_600], false), ([4_350, 5_050], true)] {
            let mut w = with_trench();
            let sappers = spawn(&mut w, "sappers", from);
            if inside {
                put_below(&mut w, sappers, from);
            }
            assert!(dig(&mut w, &[sappers], &[[5_000, 5_050], [5_200, 5_050]]));
            // Whatever it is that holds them there.
            let held = positions(&w, sappers);
            let mut ticks = 0;
            while !w.unit_is_idle(sappers) {
                w.step();
                for (e, &at) in w.entities.iter_mut().zip(&held) {
                    e.pos = at;
                }
                ticks += 1;
                assert!(ticks < 3_000, "they still try, inside: {inside}");
            }
            assert_eq!(w.trenches().len(), 1, "the plan stays for others");
        }
    }

    fn mend(w: &mut World, player: u8, units: &[UnitId], trench: TrenchId) -> bool {
        let action = Action::ResumeDigging {
            units: units.to_vec(),
            trench,
            queue: false,
        };
        w.apply(PlayerId(player), &action)
    }

    fn shell(w: &mut World, at_cm: [i32; 2]) {
        let (radius_cm, depth_cm) = (180, 55);
        let action = Action::Explode {
            at_cm,
            radius_cm,
            depth_cm,
        };
        assert!(w.apply(PlayerId(0), &action));
    }

    /// Throws earth onto the floor of the trench along `LINE`.
    fn raise(w: &mut World, xs: core::ops::Range<usize>, by_cm: i32) {
        for (x, z) in xs.flat_map(|x| [(x, 49), (x, 50), (x, 51)]) {
            if w.terrain.surface(x, z) == Surface::Trench {
                let height = w.terrain.height_cm(x, z) + by_cm;
                w.terrain.move_earth(x, z, height, Surface::Trench);
            }
        }
    }

    /// The trench along `LINE`, dug by sappers who stand beside it afterwards.
    fn with_dug_trench() -> (World, UnitId) {
        let mut w = world(Terrain::flat(96));
        w.allow_sandbox();
        let sappers = spawn(&mut w, "sappers", [4_000, 4_600]);
        assert!(dig(&mut w, &[sappers], &LINE));
        finish(&mut w, &[sappers], 2_000);
        go(&mut w, sappers, [4_000, 4_000]);
        finish(&mut w, &[sappers], 400);
        (w, sappers)
    }

    fn assert_whole(w: &World) {
        for x in 31..49 {
            assert_eq!(w.terrain().surface(x, 50), Surface::Trench, "at {x}");
            assert_eq!(w.terrain().height_cm(x, 50), -TRENCH_DEPTH_CM, "at {x}");
        }
    }

    #[test]
    fn a_line_along_a_trench_whose_floor_was_raised_can_be_planned_and_is_dug_out() {
        for inside in [false, true] {
            let (mut w, sappers) = with_dug_trench();
            assert!(!dig(&mut w, &[sappers], &LINE), "there is nothing to dig");
            raise(&mut w, 38..42, 100);
            if inside {
                put_below(&mut w, sappers, [3_250, 5_050]);
            }
            assert!(dig(&mut w, &[sappers], &LINE));
            if inside {
                finish_below(&mut w, &[sappers], 1_000);
            } else {
                finish(&mut w, &[sappers], 1_000);
            }
            assert!(w.trenches().is_empty());
            assert_whole(&w);
            assert_eq!(w.trenches.len(), 1, "it is known only once");
        }
    }

    #[test]
    fn a_damaged_trench_is_mended_like_a_damaged_bunker() {
        let (mut w, sappers) = with_dug_trench();
        let trench = TrenchId(0);
        assert!(!mend(&mut w, 0, &[sappers], trench), "nothing is broken");
        assert_eq!(w.trenches_to_dig().count(), 0);
        raise(&mut w, 44..46, 60);
        shell(&mut w, [3_500, 4_950]);
        assert!(w.trenches().is_empty(), "it is no plan");
        let damaged: Vec<_> = w.trenches_to_dig().map(|t| (t.id, t.finished)).collect();
        assert_eq!(damaged, [(trench, true)]);

        assert!(mend(&mut w, 0, &[sappers], trench));
        let (percent, mending) = w.work_done(sappers, w.landscape()).unwrap();
        assert!(mending && (80..100).contains(&percent), "{percent}");
        finish(&mut w, &[sappers], 1_000);
        assert_whole(&w);
        assert_eq!(w.trenches_to_dig().count(), 0);
        // Nobody can give up what is finished.
        shell(&mut w, [3_500, 4_950]);
        assert!(!w.apply(PlayerId(0), &Action::AbandonTrench { trench }));
        assert_eq!(w.trenches_to_dig().count(), 1);
    }

    #[test]
    fn anybody_can_mend_a_trench_that_came_with_the_map() {
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&LINE);
        let mut w = world(terrain);
        w.allow_sandbox();
        let before = state_hash(&w);
        w.note_trench(&LINE);
        assert_eq!(state_hash(&w), before, "older replays stay valid");
        let trench = w.trenches[0].id;
        let sappers = spawn(&mut w, "sappers", [4_000, 4_600]);
        assert!(!mend(&mut w, 0, &[sappers], trench));
        shell(&mut w, [4_000, 5_050]);
        assert!(mend(&mut w, 0, &[sappers], trench));
        finish(&mut w, &[sappers], 1_000);
        assert_whole(&w);
    }

    #[test]
    fn what_was_dug_before_a_plan_was_dropped_can_be_mended() {
        let mut w = world(Terrain::flat(96));
        w.allow_sandbox();
        let sappers = spawn(&mut w, "sappers", [3_200, 4_800]);
        dig(&mut w, &[sappers], &LINE);
        run(&mut w, 300);
        assert!(dug_cells(&w) > 10 && w.trenches().len() == 1);
        let trench = TrenchId(0);
        assert!(w.apply(PlayerId(0), &Action::AbandonTrench { trench }));
        assert_eq!(w.trenches_to_dig().count(), 0);
        let before = dug_cells(&w);
        shell(&mut w, [3_200, 5_050]);
        assert!(dug_cells(&w) < before);
        let left: Vec<_> = w.trenches_to_dig().map(|t| t.id).collect();
        assert!(mend(&mut w, 0, &[sappers], left[0]));
        finish(&mut w, &[sappers], 1_000);
        assert_eq!(dug_cells(&w), before);
    }

    /// Every fault of this kind so far was a trench that came close to being
    /// finished. So one is hit at random places, and somebody is sent to it.
    #[test]
    fn squads_always_finish_a_trench_that_was_shelled() {
        let mut dice = Rng::new(44);
        for round in 0..3 {
            let places = (0..12).map(|i| [1_000 + 3_000 * (i % 4), 2_050 + 4_000 * (i / 4)]);
            let lines: Vec<_> = places
                .map(|[x, z]| [[x, z], [x + 800, z + 300], [x + 1_600, z]])
                .collect();
            let mut terrain = Terrain::flat(128);
            lines.iter().for_each(|line| terrain.dig_trench(line));
            let mut w = world(terrain);
            w.allow_sandbox();
            let mut squads = Vec::new();
            for (i, line) in lines.iter().enumerate() {
                w.note_trench(line);
                let trench = w.trenches.last().unwrap().id;
                let [x, z] = line[0];
                let squad = spawn(&mut w, "sappers", [x + 800, z - 700]);
                if i % 2 == 0 {
                    put_below(&mut w, squad, [x + 100, z + 50]);
                }
                for _ in 0..1 + dice.below(12) {
                    let (radius_cm, depth_cm) =
                        [(180, 55), (240, 80), (90, 15)][dice.below(3) as usize];
                    let mut near =
                        |at: i32, reach: i32| at + dice.below(2 * reach as u32) as i32 - reach;
                    let at_cm = [near(x + 800, 1_000), near(z + 150, 400)];
                    let blast = Action::Explode {
                        at_cm,
                        radius_cm,
                        depth_cm,
                    };
                    w.apply(PlayerId(0), &blast);
                }
                // Not every shell does any harm.
                let told = if i % 3 == 0 {
                    mend(&mut w, 0, &[squad], trench)
                } else {
                    dig(&mut w, &[squad], line)
                };
                assert_eq!(told, w.plan(trench).is_some());
                squads.push(squad);
            }
            finish(&mut w, &squads, 4_000);
            assert!(w.trenches().is_empty(), "round {round}: {:?}", w.trenches());
            let damaged = w.trenches_to_dig().count();
            assert_eq!(damaged, 0, "round {round}");
        }
    }

    #[test]
    fn squads_that_dig_close_to_each_other_all_finish() {
        // Two long ones, and many short ones that are begun all at once.
        for apart in [100, 150, 200, 300] {
            let mut w = world(Terrain::flat(96));
            let mut squads = Vec::new();
            for i in 0..2 {
                let squad = spawn(&mut w, "sappers", [3_500 + 800 * i, 3_000]);
                let z = 4_050 + apart * i;
                assert!(dig(&mut w, &[squad], &[[3_000, z], [4_500, z]]));
                squads.push(squad);
            }
            for i in 0..9 {
                let [x, z] = [5_500 + (200 + apart) * (i % 3), 4_050 + apart * (i / 3)];
                let squad = spawn(&mut w, "sappers", [x + 100, z + 100]);
                assert!(dig(&mut w, &[squad], &[[x, z], [x + 200, z]]));
                squads.push(squad);
            }
            finish(&mut w, &squads, 3_000);
            assert!(w.trenches().is_empty(), "{apart} cm apart");
        }
    }

    /// The gate of milestone 4.
    #[test]
    fn a_trench_across_its_route_turns_a_truck_aside_while_infantry_use_it() {
        // The trench runs from the west edge and leaves a way round in the east.
        let line = [[500, 6_050], [9_000, 6_050]];
        let mut w = world(Terrain::flat(128));
        let truck = spawn(&mut w, "truck", [4_000, 1_000]);
        let squad = spawn(&mut w, "squad", [3_000, 3_000]);
        let sappers: Vec<UnitId> = (0..6)
            .map(|i| spawn(&mut w, "sappers", [1_000 + 1_400 * i, 5_500]))
            .collect();

        // While there is no trench, the truck drives straight on.
        go(&mut w, truck, [4_000, 11_500]);
        let mut furthest = Fx::ZERO;
        while !w.unit_is_idle(truck) {
            w.step();
            furthest = furthest.max(positions(&w, truck)[0].x);
        }
        assert!(furthest < Fx::from_int(45));

        // On the way back the trench is dug in front of it.
        assert!(dig(&mut w, &sappers, &line));
        run(&mut w, 60);
        go(&mut w, truck, [4_000, 1_000]);
        run(&mut w, 20);
        go(&mut w, squad, [4_000, 6_050]);
        finish(&mut w, &sappers, 3_000);
        for x in 6..89 {
            assert_eq!(w.terrain().surface(x, 60), Surface::Trench, "at {x}");
        }
        assert!(w.unit_is_idle(truck) || positions(&w, truck)[0].z > Fx::from_int(63));

        go(&mut w, truck, [4_000, 11_500]);
        finish(&mut w, &[truck, squad], 3_000);
        go(&mut w, truck, [4_000, 1_000]);
        let mut furthest = Fx::ZERO;
        while !w.unit_is_idle(truck) {
            w.step();
            let at = positions(&w, truck)[0];
            furthest = furthest.max(at.x);
            let [x, z] = at.to_cm().map(|cm| (cm / 100) as usize);
            assert_ne!(w.terrain().surface(x, z), Surface::Trench);
        }
        assert!(furthest > Fx::from_int(90), "round the end of the trench");
        assert!(
            (positions(&w, truck)[0] - Vec2::from_cm([4_000, 1_000])).length() < Fx::from_int(3)
        );

        // The squad is down in the trench, and can move along it.
        go(&mut w, squad, [7_000, 6_050]);
        let mut below = 0;
        let ticks = finish(&mut w, &[squad], 1_000);
        for at in positions(&w, squad) {
            let [x, z] = at.to_cm().map(|cm| (cm / 100) as usize);
            below += i32::from(w.terrain().height_cm(x, z) < -100);
        }
        assert!(below >= 2, "{below} of 4 stand in the trench after {ticks}");
    }
}
