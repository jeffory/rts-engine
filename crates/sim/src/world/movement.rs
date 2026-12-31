//! Moving everyone by one tick: steering, then keeping bodies apart.
//!
//! All decisions are made from the positions at the start of the tick and
//! applied together, so nobody gains from being listed first.

use super::digging::cell_at;
use super::driving::{Gear, drive};
use super::{Entity, SUPPRESSED, Unit, World};
use crate::TICK_RATE;
use crate::crowd::{Circle, Crowd};
use crate::flow::{FINENESS, View};
use crate::fx::{Fx, Vec2};
use crate::nav::{Cell, NavGrid, OPEN_COST, ROOM_CM};
use alloc::vec::Vec;

/// Close enough to a place to be there. Things that steer need more room.
const ARRIVED_CM: i32 = 12;
const PARKED_CM: i32 = 50;
/// Within this distance someone walks straight to their place if they can.
const STRAIGHT_CM: i32 = 4_000;
/// Within this distance the straight way may lead through a trench.
const STRAIGHT_CLIMB_CM: i32 = 1_200;
/// How far ahead people look for others to walk around.
const LOOK_AHEAD_CM: i32 = 350;
/// Distance that infantry keep from walls.
const WALL_MARGIN_CM: i32 = 30;
const SEPARATION_ROUNDS: u32 = 3;

/// Those this close to the end of their route look for a way round obstacles
/// themselves when they cannot see their place.
const DETOUR_METRES: i32 = 45;
/// Someone this close to a corner of a detour goes on to the next one. Less
/// than the room there is along the way between them.
const NEAR_CORNER_CM: i32 = ROOM_CM - 5;
const DETOUR_CELLS: usize = 1_500;
/// Searches per tick, over everyone. The rest wait their turn.
const DETOURS_PER_TICK: usize = 6;
const DETOUR_RETRY_TICKS: u32 = 40;

/// What is left of a squad's speed under fire, in percent.
const SUPPRESSED_SPEED: i32 = 60;
const PINNED_SPEED: i32 = 35;

/// Checks without progress before someone stops dodging and pushes through.
const PUSH_AFTER: u8 = 2;

/// How often progress is checked.
pub(super) const CHECK_TICKS: u32 = TICK_RATE as u32;

/// What someone wants to do this tick.
#[derive(Default)]
struct Wish {
    velocity: Vec2,
    /// See `Entity::ahead`.
    ahead: Vec2,
    /// Distance still to go, if known.
    left: Option<Fx>,
    arrived: bool,
}

struct Mover<'a> {
    index: usize,
    grid: &'a NavGrid,
    /// Where the route ends.
    hub: Vec2,
    route: Option<View<'a>>,
    /// Whether there is a route at all, even if the way to it is not known yet.
    routed: bool,
    speed: Fx,
    /// It does not go faster than this, because of others who were sent there
    /// with it.
    pace: Fx,
    radius: Fx,
    comfort: Fx,
    steers: bool,
    /// Members of a squad further ahead than this slow down.
    hurry_limit: Option<u32>,
    /// It is on its way somewhere, and has too much fire coming at it to go
    /// any closer to where that comes from.
    pinned: Option<&'a Unit>,
}

impl World {
    pub(super) fn move_everyone(&mut self) {
        self.let_others_past();
        self.plan_detours();
        let crowd = self.crowd();
        let paces = self.paces();
        let mut next = self.entities.clone();
        for (unit, pace) in self.units.iter().zip(paces) {
            let grid = self.grid(unit);
            let route = unit.route.and_then(|key| self.flows.view(key));
            let members: Vec<usize> = unit.members.iter().map(|&m| self.index_of(m)).collect();
            let runs = self.runs_back(unit);
            let hurry_limit = route
                .filter(|_| !unit.falls_back())
                .and_then(|r| self.pace(&members, grid, r));
            let percent = match unit.suppression {
                _ if runs => self.haste(),
                _ if unit.pinned => PINNED_SPEED,
                SUPPRESSED.. => SUPPRESSED_SPEED,
                _ => 100,
            };
            let staying = unit.orders.is_empty() || unit.halted;
            let beside = self.walks_beside(usize::from(unit.id.0));
            let packing = |e: &usize| self.is_packing(&self.entities[*e]);
            let waiting = !staying && members.iter().any(packing);
            for &index in &members {
                let kind = self.data.unit(self.kind_of(&self.entities[index]));
                let speed = match self.entities[index].gear {
                    Some(Gear::Back) => kind.reverse_per_tick,
                    _ => kind.speed_per_tick,
                };
                let beside = beside.and_then(|b| self.pace_beside(b, &self.entities[index]));
                let dodges = self.entities[index].is_dodging();
                let waits = !dodges && self.waits(pace, self.entities[index].pos);
                let together = pace.map(|p| if waits { Fx::ZERO } else { p.speed });
                let mover = Mover {
                    index,
                    grid,
                    hub: unit.route.map_or(Vec2::ZERO, |(_, hub)| grid.centre(hub)),
                    route,
                    routed: unit.route.is_some(),
                    speed: speed * Fx::from_cm(percent),
                    pace: together.or(beside).filter(|_| !dodges).unwrap_or(Fx::MAX),
                    pinned: Some(unit).filter(|u| u.pinned && !staying && !runs),
                    radius: kind.radius,
                    comfort: (kind.spacing - kind.radius - kind.radius) / Fx::from_int(2),
                    steers: kind.steers,
                    hurry_limit,
                };
                let e = &mut next[index];
                if e.berth.is_some() || e.is_carried() {
                    continue;
                }
                if e.climbing > 0 {
                    e.climbing -= 1;
                    e.velocity = Vec2::ZERO;
                    continue;
                }
                let Wish {
                    velocity: wish,
                    ahead,
                    left,
                    arrived,
                } = if waiting && !dodges || packing(&index) {
                    Wish::default()
                } else {
                    self.wish(&mover, &crowd)
                };
                if arrived {
                    e.goal = None;
                }
                e.ahead = ahead;
                if let Some(left) = left.filter(|_| kind.steers) {
                    e.gear = Some(self.choose_gear(&self.entities[index], ahead, left));
                }
                // Whoever stands still to wait for the others is not stuck.
                if !waits {
                    self.note_progress(e, left, kind.speed_per_tick);
                }
                let still = wish == Vec2::ZERO && e.goal.is_none();
                let look = self.way_to_turn(e, true);
                if kind.steers {
                    drive(e, kind, wish, look);
                } else {
                    e.velocity += (wish - e.velocity).at_most(kind.accel_per_tick);
                    if !still && e.velocity.length() > kind.speed_per_tick / Fx::from_int(4) {
                        let aim = e.velocity.with_length(Fx::from_int(1));
                        e.facing = kind.turn_per_tick.apply(e.facing, aim);
                    } else if let Some(way) = look {
                        e.facing = kind.turn_per_tick.apply(e.facing, way);
                    }
                }
                let (pos, climbed) = self.step_from(grid, e, e.velocity, e.ahead);
                e.pos = pos;
                if climbed {
                    let ticks = grid.climb_distance() / kind.speed_per_tick;
                    e.climbing = (ticks.raw() >> 16) as u16;
                }
            }
        }
        self.entities = next;
        for _ in 0..SEPARATION_ROUNDS {
            self.separate();
        }
        self.settle_or_retry();
    }

    /// Finds ways round for those near their place who cannot see it, and
    /// drops the corners that have been passed.
    fn plan_detours(&mut self) {
        let count = self.entities.len();
        let mut searches = 0;
        for i in 0..count {
            // Start with someone else each tick, so that everyone gets a turn.
            let i = (i + self.tick as usize) % count;
            let e = &self.entities[i];
            let Some(goal) = e
                .heads_for()
                .filter(|_| e.berth.is_none() && !e.is_carried())
            else {
                continue;
            };
            let unit = &self.units[usize::from(e.unit.0)];
            let grid = self.grid(unit);
            let cell = grid.cell_at(e.pos);
            let mut detour = e.detour.clone();
            // A corner is behind us as soon as what comes after it is in plain
            // sight.
            while let Some(&corner) = detour.last() {
                let next = detour.len().checked_sub(2).map_or(goal, |n| detour[n]);
                if !self.passed(grid, e, corner, next) {
                    break;
                }
                detour.pop();
            }
            if grid.trapped(cell) || detour.is_empty() && self.sees_place(grid, e, goal) {
                self.entities[i].detour.clear();
                continue;
            }
            let lost = !detour
                .last()
                .is_some_and(|&next| self.clear_for(grid, e, next));
            if lost {
                detour.clear();
                let route = unit.route.and_then(|key| self.flows.view(key));
                let time = route.and_then(|r| r.time(cell));
                // Without a route they only take a better place nearby.
                let close = e.below
                    || e.leaves_route()
                    || unit.route.is_none()
                    || time.is_some_and(|t| metres(t) < Fx::from_int(DETOUR_METRES));
                if !close || self.tick < e.detour_from || searches == DETOURS_PER_TICK {
                    self.entities[i].detour = detour;
                    continue;
                }
                searches += 1;
                let way = if e.below {
                    grid.detour_on(e.pos, goal, DETOUR_CELLS, |c| self.is_dug_at(grid, c))
                } else {
                    grid.detour(e.pos, goal, DETOUR_CELLS)
                };
                match way {
                    Some(way) => detour = way,
                    // Not through the trench. Then they go over the top.
                    None if e.below => self.entities[i].below = false,
                    None => self.entities[i].detour_from = self.tick + DETOUR_RETRY_TICKS,
                }
            }
            self.entities[i].detour = detour;
        }
    }

    /// Whether someone can simply walk to a point.
    pub(super) fn sees(&self, grid: &NavGrid, from: Vec2, to: Vec2) -> bool {
        (to - from).length() <= Fx::from_cm(STRAIGHT_CM) && self.clear(grid, from, to)
    }

    /// Whether someone who runs at an enemy gets there, through wire if need be.
    /// Otherwise they would stand in front of it and be shot.
    pub(super) fn gets_at(&self, grid: &NavGrid, from: Vec2, to: Vec2) -> bool {
        let distance = (to - from).length();
        let may_climb = distance <= Fx::from_cm(STRAIGHT_CLIMB_CM);
        distance <= Fx::from_cm(STRAIGHT_CM) && grid.straight_over_wire(from, to, may_climb)
    }

    /// Whether someone can simply walk to their place, the way they mean to go.
    fn sees_place(&self, grid: &NavGrid, e: &Entity, place: Vec2) -> bool {
        (place - e.pos).length() <= Fx::from_cm(STRAIGHT_CM) && self.clear_for(grid, e, place)
    }

    /// Whether nothing is in someone's way straight to a point. Those who stay
    /// below in a trench do not set foot on what is not dug.
    fn clear_for(&self, grid: &NavGrid, e: &Entity, to: Vec2) -> bool {
        if e.below {
            grid.straight_on(e.pos, to, |c| self.is_dug_at(grid, c))
        } else {
            self.clear(grid, e.pos, to)
        }
    }

    /// The same at any distance, for the way between two corners.
    fn clear(&self, grid: &NavGrid, from: Vec2, to: Vec2) -> bool {
        let may_climb = (to - from).length() <= Fx::from_cm(STRAIGHT_CLIMB_CM);
        grid.straight(from, to, may_climb)
    }

    /// Whether someone can leave a corner out and go for what comes after it. A
    /// glimpse is not enough: the next small step aside would bring the corner
    /// back, and things that turn slowly would never get away.
    fn passed(&self, grid: &NavGrid, e: &Entity, corner: Vec2, next: Vec2) -> bool {
        let near = (corner - e.pos).length() < Fx::from_cm(NEAR_CORNER_CM);
        let roomy = || {
            if e.below {
                grid.roomy_on(e.pos, next, |c| self.is_dug_at(grid, c))
            } else {
                grid.roomy(e.pos, next)
            }
        };
        self.clear_for(grid, e, next) && (near || roomy())
    }

    fn is_dug_at(&self, grid: &NavGrid, cell: Cell) -> bool {
        self.is_dug(cell_at(grid.centre(cell)))
    }

    fn crowd(&self) -> Crowd {
        let mut crowd = Crowd::new(self.terrain.size() as i32);
        for (tag, e) in self.entities.iter().enumerate() {
            if e.berth.is_some() || e.is_carried() {
                continue;
            }
            crowd.add(Circle {
                tag,
                pos: e.pos,
                radius: self.radius_of(tag),
            });
        }
        crowd
    }

    pub(super) fn radius_of(&self, entity: usize) -> Fx {
        let kind = self.kind_of(&self.entities[entity]);
        self.data.unit(kind).radius
    }

    /// The time left on the route below which a member is too far ahead of the
    /// rest of the squad.
    fn pace(&self, members: &[usize], grid: &NavGrid, route: View) -> Option<u32> {
        if members.len() < 2 {
            return None;
        }
        let mut total = 0u64;
        for &m in members {
            total += u64::from(route.time(grid.cell_at(self.entities[m].pos))?);
        }
        let lead = 3 * (OPEN_COST * FINENESS) as u32;
        Some(((total / members.len() as u64) as u32).saturating_sub(lead))
    }

    fn wish(&self, mover: &Mover, crowd: &Crowd) -> Wish {
        let me = &self.entities[mover.index];
        let Some(goal) = me.heads_for() else {
            return Wish::default();
        };
        let cell = mover.grid.cell_at(me.pos);
        let to_goal = goal - me.pos;
        let distance = to_goal.length();
        let close = if mover.steers { PARKED_CM } else { ARRIVED_CM };
        if distance <= Fx::from_cm(close) {
            return Wish {
                arrived: !me.lets_others_past() && !me.is_dodging(),
                ..Wish::default()
            };
        }
        let one = Fx::from_int(1);
        if mover.grid.trapped(cell) {
            let next = mover
                .grid
                .way_out(cell)
                .and_then(|way| way.first().copied());
            let next = next.or_else(|| {
                // Shut in on all sides. Head for the open and hope for a shell.
                mover.grid.nearest(me.pos, 14, |c| !mover.grid.trapped(c))
            });
            let way = next.map_or(Vec2::ZERO, |c| mover.grid.centre(c) - me.pos);
            return Wish {
                velocity: way.with_length(mover.speed / Fx::from_int(2)),
                ahead: way.with_length(one),
                ..Wish::default()
            };
        }

        let speed = mover.speed * Fx::from_int(OPEN_COST) / Fx::from_int(mover.grid.slowness(cell));
        let mut speed = speed.min(mover.pace);
        let route = mover.route.filter(|_| !me.leaves_route());
        let way = route.and_then(|r| r.direction(mover.grid, cell));
        let time = route.and_then(|r| r.time(cell));
        // The field may not have spread this far yet. Set off if the way is
        // clear anyway, so that orders are obeyed at once.
        let straight = match way {
            None if mover.routed && !me.leaves_route() => mover.grid.straight(me.pos, goal, false),
            _ => me.detour.is_empty() && self.sees_place(mover.grid, me, goal),
        };
        let (ahead, left) = if straight {
            (to_goal.with_length(one), distance)
        } else if let Some(&corner) = me.detour.last() {
            let legs = me.detour.windows(2).map(|w| (w[0] - w[1]).length());
            let left = legs.fold((corner - me.pos).length(), |sum, leg| sum + leg);
            ((corner - me.pos).with_length(one), left)
        } else if me.below && self.tick >= me.detour_from {
            // The way round is looked for in a moment. The route may climb out.
            return Wish::default();
        } else if let (Some(way), Some(time)) = (way, time) {
            if mover.hurry_limit.is_some_and(|limit| time < limit) {
                speed = speed * Fx::from_int(3) / Fx::from_int(4);
            }
            // Every place can be seen from the exact end of the route.
            let to_hub = mover.hub - me.pos;
            let ahead = if way != Vec2::ZERO {
                way
            } else if to_hub.length() > Fx::from_cm(10) {
                to_hub.with_length(one)
            } else {
                to_goal.with_length(one)
            };
            (ahead, metres(time) + (goal - mover.hub).length())
        } else {
            return Wish::default();
        };
        if mover
            .pinned
            .is_some_and(|unit| unit.is_danger(me.pos, ahead))
            || self.walks_into_one(me, ahead)
        {
            return Wish {
                ahead,
                ..Wish::default()
            };
        }
        // Slow down over the last stretch instead of overshooting.
        let speed = speed.min(distance / Fx::from_int(3));
        let lean = self.make_room(mover, ahead, distance, crowd);
        Wish {
            velocity: (ahead * speed + lean * speed).at_most(speed),
            ahead,
            left: Some(left),
            arrived: false,
        }
    }

    /// Which way to lean to keep a distance from others and get round them,
    /// as a share of the full speed.
    fn make_room(&self, mover: &Mover, ahead: Vec2, left: Fx, crowd: &Crowd) -> Vec2 {
        let me = &self.entities[mover.index];
        let look = Fx::from_cm(LOOK_AHEAD_CM);
        let mut lean = Vec2::ZERO;
        for other in crowd.near(me.pos, mover.radius + look) {
            if other.tag == mover.index || self.passes_over(mover.index, other.tag) {
                continue;
            }
            let them = &self.entities[other.tag];
            let offset = other.pos - me.pos;
            let distance = offset.length();
            let gap = (distance - mover.radius - other.radius).max(Fx::ZERO);
            // Those who go along keep their distance from whoever leads them.
            let yields = gap < mover.comfort && !self.leads(mover.index, other.tag);
            if yields && distance > Fx::ZERO {
                let push = (mover.comfort - gap) / mover.comfort;
                lean += -offset.with_length(push * Fx::from_cm(60));
            }
            // Someone in the way who is not going the same way: step aside.
            // Whoever gets nowhere like that presses on instead, because those
            // standing about let others through only when they are pushed.
            let forward = offset.dot(ahead);
            let sideways = ahead.cross(offset);
            let clear = mover.radius + other.radius + Fx::from_cm(25);
            let in_the_way = me.stalled < PUSH_AFTER
                && forward > Fx::ZERO
                && forward < left
                && sideways < clear
                && -sideways < clear
                && them.velocity.dot(ahead) < mover.speed.min(mover.pace) / Fx::from_int(2);
            if in_the_way {
                let urgency = Fx::from_int(1) - gap / look;
                // Both work this out from the difference between their headings,
                // which gives both the same answer, so they never dodge into
                // each other's way. Dead ahead, everybody keeps to one side.
                let turned = (ahead - them.ahead).cross(offset);
                let side = if turned > Fx::from_cm(-5) {
                    -ahead.right()
                } else {
                    ahead.right()
                };
                lean += side * (urgency * Fx::from_cm(90));
            }
        }
        // Never so much that it cancels the way ahead. Whoever has somewhere to
        // be presses on, and those standing about are nudged out of the way.
        let forward = lean.dot(ahead);
        let least = Fx::from_cm(-40);
        if forward < least {
            lean += ahead * (least - forward);
        }
        lean
    }

    /// Whether one of two flies, drives over a trench that the other stands in, or
    /// steps over a companion that would block it. Then neither is in the
    /// other's way.
    fn passes_over(&self, a: usize, b: usize) -> bool {
        let grid = |i: usize| self.grid(&self.units[usize::from(self.entities[i].unit.0)]);
        if grid(a).is_above_all() || grid(b).is_above_all() {
            return grid(a).is_above_all() != grid(b).is_above_all();
        }
        let below =
            |i: usize| !grid(i).has_clearance() && self.is_dug(cell_at(self.entities[i].pos));
        let steps_over = |me: usize, it: usize| {
            self.entities[me].goal.is_some() && self.entities[it].is_companion()
        };
        grid(a).spans_trenches() && below(b)
            || grid(b).spans_trenches() && below(a)
            || (steps_over(a, b) || steps_over(b, a)) && below(a) && below(b)
    }

    /// Pushes overlapping bodies apart. The heavier one gives way less.
    pub(super) fn separate(&mut self) {
        let crowd = self.crowd();
        let slack = Fx::from_cm(2);
        let mut pushes = alloc::vec![Vec2::ZERO; self.entities.len()];
        for (i, push) in pushes.iter_mut().enumerate() {
            let me = &self.entities[i];
            if me.berth.is_some() || me.is_carried() {
                continue;
            }
            let radius = self.radius_of(i);
            for other in crowd.near(me.pos, radius - slack) {
                if other.tag == i || self.passes_over(i, other.tag) {
                    continue;
                }
                let offset = me.pos - other.pos;
                let distance = offset.length();
                let overlap = radius + other.radius - distance;
                let away = if distance > Fx::ZERO {
                    offset
                } else {
                    // Exactly on top of each other. Any direction will do.
                    let one = Fx::from_int(1);
                    Vec2::new(if i < other.tag { one } else { -one }, Fx::ZERO)
                };
                let share = self.yields(i, other.tag);
                *push += away.with_length(overlap * share);
            }
        }
        let most = Fx::from_cm(30);
        for (i, push) in pushes.into_iter().enumerate() {
            if push == Vec2::ZERO {
                continue;
            }
            let grid = self.grid(&self.units[usize::from(self.entities[i].unit.0)]);
            let e = &self.entities[i];
            let (pos, _) = self.step_from(grid, e, push.at_most(most), Vec2::ZERO);
            self.entities[i].pos = pos;
        }
    }

    /// Where a step takes someone, and whether they climb. Those who dig from
    /// inside a trench are not pushed out onto the part that is half dug.
    fn step_from(&self, grid: &NavGrid, e: &Entity, by: Vec2, ahead: Vec2) -> (Vec2, bool) {
        let whole = grid.slide(e.pos, by, margin(grid), ahead);
        if !self.keeps_below(e) || self.is_dug(cell_at(whole.0)) {
            return whole;
        }
        let along = [Vec2::new(by.x, Fx::ZERO), Vec2::new(Fx::ZERO, by.z)];
        let steps = along.map(|by| grid.slide(e.pos, by, margin(grid), ahead));
        let inside = steps.into_iter().find(|step| self.is_dug(cell_at(step.0)));
        inside.unwrap_or((e.pos, false))
    }

    /// Once a second, notes whether someone got any nearer to their place.
    fn note_progress(&self, e: &mut Entity, left: Option<Fx>, speed: Fx) {
        if !(self.tick + e.id.0).is_multiple_of(CHECK_TICKS) {
            return;
        }
        let Some(left) = left else {
            if self.finds_no_way(e) {
                // Whatever way there may be later is a new one.
                (e.left, e.stalled) = (Fx::MAX, e.stalled.saturating_add(1));
            }
            return;
        };
        let enough = speed * Fx::from_int(CHECK_TICKS as i32 / 8);
        if e.left == Fx::MAX || left <= e.left - enough {
            e.left = left;
            e.stalled = 0;
        } else {
            e.stalled += 1;
        }
    }

    /// Which part of an overlap the first of two bodies makes room for.
    fn yields(&self, a: usize, b: usize) -> Fx {
        let owner = |i: usize| self.units[usize::from(self.entities[i].unit.0)].owner;
        let busy = |i: usize| self.entities[i].goal.is_some();
        let has_gun_up = |i: usize| self.entities[i].set_up > 0;
        if owner(a) == owner(b) && has_gun_up(a) != has_gun_up(b) {
            // Nobody on foot shoves a gunner off his gun.
            let (gunner, other) = if has_gun_up(a) { (a, b) } else { (b, a) };
            if self.radius_of(other) <= self.radius_of(gunner) {
                return Fx::from_cm(if gunner == a { 5 } else { 95 });
            }
        }
        if owner(a) == owner(b) && busy(a) != busy(b) {
            // Those standing about let their own side through.
            return Fx::from_cm(if busy(a) { 15 } else { 85 });
        }
        let weight = |i: usize| self.radius_of(i) * self.radius_of(i);
        weight(b) / (weight(a) + weight(b))
    }

    /// Lets those who cannot get to their exact place settle for being near it,
    /// and looks for new places for units that are stuck elsewhere. Those who are
    /// cut off stay where they are.
    fn settle_or_retry(&mut self) {
        let (mut stuck, mut missed) = (Vec::new(), Vec::new());
        let mut cut_off = Vec::new();
        for i in 0..self.entities.len() {
            if self.seems_cut_off(&self.entities[i]) {
                cut_off.push(i);
                continue;
            }
            let out_of_reach = self.is_out_of_reach(i);
            let e = &mut self.entities[i];
            let waits =
                e.berth.is_some() || e.is_carried() || e.lets_others_past() || e.is_dodging();
            let Some(goal) = e.goal.filter(|_| !waits) else {
                continue;
            };
            let enough = match e.stalled {
                0..2 => continue,
                2..5 => Fx::from_int(3),
                _ => Fx::from_int(8),
            };
            let near = (goal - e.pos).length() < enough;
            // Those who are to dig there have to get close enough for that.
            if near && !out_of_reach {
                e.goal = None;
                e.ahead = Vec2::ZERO;
            } else if near && e.stalled >= 5 || e.below && e.stalled >= 10 {
                missed.push(i);
            } else if e.stalled >= 10 {
                stuck.push(usize::from(e.unit.0));
            }
        }
        for i in missed {
            self.miss(i);
        }
        for i in cut_off {
            self.leave_behind(i);
        }
        stuck.sort_unstable();
        stuck.dedup();
        if !stuck.is_empty() {
            self.begin_orders(&stuck);
        }
    }
}

/// Distance that a time in a flow field stands for on open ground.
pub(super) fn metres(time: u32) -> Fx {
    let whole = i64::from(time.min(1 << 20));
    Fx::from_raw((whole * 65_536 / i64::from(OPEN_COST * FINENESS)) as i32)
}

fn margin(grid: &NavGrid) -> Fx {
    // Classes with clearance already keep a whole cell away.
    Fx::from_cm(if grid.has_clearance() {
        0
    } else {
        WALL_MARGIN_CM
    })
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::{Surface, Terrain};
    use crate::testing::{DATA, SHIPPED};
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;

    /// Nobody shoots here. These tests are about getting somewhere.
    fn world(terrain: Terrain) -> World {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        w
    }

    fn spawn(w: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    fn go(w: &mut World, player: u8, units: &[UnitId], to_cm: [i32; 2]) {
        let units = units.to_vec();
        let action = Action::Move {
            units,
            to_cm,
            queue: false,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    /// Steps until everyone is idle. Returns the ticks that took.
    fn settle(w: &mut World, limit: u32) -> u32 {
        for tick in 0..limit {
            if w.units().iter().all(|u| w.unit_is_idle(u.id)) {
                return tick;
            }
            w.step();
        }
        let left: Vec<_> = w
            .entities()
            .iter()
            .filter(|e| e.goal.is_some())
            .map(|e| (e.id.0, e.pos.to_cm(), e.goal.unwrap().to_cm()))
            .collect();
        panic!("not there after {limit} ticks: {left:?}");
    }

    fn furthest(w: &World, units: &[UnitId], from: [i32; 2]) -> i32 {
        let near = w.entities().iter().filter(|e| units.contains(&e.unit));
        near.map(|e| (e.pos - Vec2::from_cm(from)).length().to_cm())
            .max()
            .unwrap()
    }

    /// Largest overlap between any two bodies, in centimetres.
    fn overlap(w: &World) -> i32 {
        let bodies: Vec<_> = (0..w.entities().len())
            .map(|i| (w.entities()[i].pos, w.radius_of(i)))
            .collect();
        let mut worst = Fx::ZERO;
        for (i, a) in bodies.iter().enumerate() {
            for b in &bodies[i + 1..] {
                worst = worst.max(a.1 + b.1 - (a.0 - b.0).length());
            }
        }
        worst.to_cm()
    }

    /// Two halves of a map with one opening of so many metres between them.
    fn gate(width: usize) -> Terrain {
        let mut terrain = Terrain::flat(128);
        for x in 0..128 {
            if x < 64 - width / 2 || x >= 64 + width.div_ceil(2) {
                terrain.build_wall(x, 64, 300);
            }
        }
        terrain
    }

    #[test]
    fn a_mixed_group_squeezes_through_a_narrow_gate_and_settles() {
        let mut w = world(gate(6));
        let mut units = Vec::new();
        for i in 0..6 {
            units.push(spawn(&mut w, 0, "squad", [4_000 + i * 900, 3_000]));
            units.push(spawn(
                &mut w,
                0,
                ["truck", "tank"][i as usize % 2],
                [4_000 + i * 900, 1_800],
            ));
        }
        go(&mut w, 0, &units, [6_400, 10_000]);
        let ticks = settle(&mut w, 1_600);
        assert!(
            furthest(&w, &units, [6_400, 10_000]) < 2_200,
            "after {ticks} ticks"
        );
        assert!(overlap(&w) < 10, "{} cm", overlap(&w));

        // The last vehicle may still be braking.
        for _ in 0..20 {
            w.step();
        }
        let before: Vec<Vec2> = w.entities().iter().map(|e| e.pos).collect();
        for _ in 0..100 {
            w.step();
        }
        for (e, before) in w.entities().iter().zip(before) {
            assert_eq!(e.pos, before, "jitter: {e:?}");
        }
    }

    #[test]
    fn groups_meeting_head_on_in_a_corridor_get_past_each_other() {
        let mut terrain = Terrain::flat(128);
        for x in 0..128 {
            for z in 40..90 {
                if !(58..70).contains(&x) {
                    terrain.build_wall(x, z, 300);
                }
            }
        }
        let mut w = world(terrain);
        let (mut north, mut south) = (Vec::new(), Vec::new());
        for i in 0..4 {
            north.push(spawn(&mut w, 0, "squad", [5_500 + i * 600, 2_500]));
            south.push(spawn(&mut w, 1, "squad", [5_500 + i * 600, 10_500]));
        }
        go(&mut w, 0, &north, [6_400, 11_000]);
        go(&mut w, 1, &south, [6_400, 2_000]);
        settle(&mut w, 1_200);
        assert!(furthest(&w, &north, [6_400, 11_000]) < 1_500);
        assert!(furthest(&w, &south, [6_400, 2_000]) < 1_500);
    }

    #[test]
    fn a_group_keeps_its_arrangement() {
        let mut w = world(Terrain::flat(128));
        let line = [2_000, 3_000, 4_000, 5_000].map(|x| spawn(&mut w, 0, "truck", [x, 2_000]));
        go(&mut w, 0, &line, [8_000, 9_000]);
        settle(&mut w, 600);
        let at = |i: usize| w.entities()[i].pos;
        // Two rows of two. The way there leads south-east, so those who were
        // further east are ahead, and the pairs did not swap sides.
        let ahead = Vec2::from_cm([65, 76]);
        assert!(at(2).dot(ahead).min(at(3).dot(ahead)) > at(0).dot(ahead).max(at(1).dot(ahead)));
        assert!(at(2).dot(ahead.right()) < at(3).dot(ahead.right()) || at(3).x > at(2).x);
        assert!(overlap(&w) <= 0);
    }

    #[test]
    fn a_wall_that_appears_on_the_way_is_walked_around() {
        let mut w = world(Terrain::flat(128));
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_500]);
        go(&mut w, 0, &[squad], [6_400, 11_000]);
        for _ in 0..60 {
            w.step();
        }
        for x in 30..98 {
            w.terrain.build_wall(x, 64, 300);
        }
        settle(&mut w, 1_200);
        assert!(furthest(&w, &[squad], [6_400, 11_000]) < 400);
    }

    #[test]
    fn a_target_that_cannot_be_reached_is_approached_as_far_as_possible() {
        // A closed yard. The nearest point outside its wall is to the west.
        let mut terrain = Terrain::flat(128);
        for i in 60..81 {
            for (x, z) in [(i, 50), (i, 70), (60, i - 10), (80, i - 10)] {
                terrain.build_wall(x, z, 300);
            }
        }
        let mut w = world(terrain);
        let squad = spawn(&mut w, 0, "squad", [2_000, 6_000]);
        go(&mut w, 0, &[squad], [6_250, 6_050]);
        settle(&mut w, 600);
        assert!(furthest(&w, &[squad], [5_950, 6_050]) < 500);
    }

    #[test]
    fn a_vehicle_goes_round_a_trench_that_was_dug_across_its_way() {
        let mut w = world(Terrain::flat(128));
        let truck = spawn(&mut w, 0, "truck", [6_400, 2_000]);
        go(&mut w, 0, &[truck], [6_400, 11_000]);
        for _ in 0..40 {
            w.step();
        }
        w.terrain.dig_trench(&[[2_000, 7_000], [9_000, 7_000]]);
        let mut furthest_east = Fx::ZERO;
        for _ in 0..500 {
            w.step();
            furthest_east = furthest_east.max(w.entities()[0].pos.x);
        }
        assert!(furthest_east > Fx::from_int(92), "{furthest_east:?}");
        assert!(w.unit_is_idle(truck));
        assert!(furthest(&w, &[truck], [6_400, 11_000]) < 100);
    }

    #[test]
    fn soldiers_climb_into_a_trench_and_walk_along_it() {
        let mut terrain = Terrain::flat(128);
        terrain.dig_trench(&[[2_000, 6_450], [10_000, 6_450]]);
        let mut w = world(terrain);
        let squad = spawn(&mut w, 0, "squad", [3_000, 5_000]);
        go(&mut w, 0, &[squad], [3_050, 6_450]);
        settle(&mut w, 400);
        let inside = |w: &World| {
            let deep = |e: &&crate::world::Entity| {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
                w.terrain().height_cm(x, z) < -100
            };
            w.entities().iter().filter(deep).count()
        };
        assert!(inside(&w) >= 1, "at least the one in the middle");

        go(&mut w, 0, &[squad], [9_050, 6_450]);
        settle(&mut w, 800);
        assert!(furthest(&w, &[squad], [9_050, 6_450]) < 400);
    }

    #[test]
    fn a_tank_slows_down_over_a_trench_but_keeps_rolling() {
        // Rows of cells two and three wide.
        for middle in [6_400, 6_450] {
            let mut terrain = Terrain::flat(128);
            terrain.dig_trench(&[[1_000, middle], [11_800, middle]]);
            let mut w = world(terrain);
            let tank = spawn(&mut w, 0, "tank", [6_400, 4_400]);
            go(&mut w, 0, &[tank], [6_400, 8_800]);
            let full = w
                .data()
                .unit(w.data().find_unit("tank").unwrap())
                .speed_per_tick;
            let mut ticks = 0;
            while w.entities()[0].pos.z < Fx::from_int(70) {
                let before = w.entities()[0].pos;
                w.step();
                let moved = (w.entities()[0].pos - before).length();
                if (58..70).contains(&(before.to_cm()[1] / 100)) {
                    ticks += 1;
                    assert!(moved > full / Fx::from_int(3), "{moved:?} at {before:?}");
                    assert!(moved <= full + Fx::from_cm(1), "{moved:?} at {before:?}");
                }
                assert!(ticks < 200);
            }
            let open = (Fx::from_int(12) / full).raw() >> 16;
            assert!(
                (open + 15..open + 30).contains(&ticks),
                "{ticks}, not {open}"
            );
        }
    }

    /// How far its hull turns on the way there, beyond what the change of its
    /// heading takes. In hundredths of a radian, so half a circle is 314.
    fn wasted_turning(w: &mut World, tank: UnitId, limit: u32) -> i32 {
        let (mut all, mut net) = (Fx::ZERO, Fx::ZERO);
        for tick in 0.. {
            assert!(tick < limit, "stuck at {:?}", w.entities()[0].pos.to_cm());
            let before = w.entities()[0].facing;
            w.step();
            // It turns so little in a tick that the sine is as good as the angle.
            let turn = before.cross(w.entities()[0].facing);
            (all, net) = (all + turn.max(-turn), net + turn);
            if w.unit_is_idle(tank) {
                break;
            }
        }
        (all - net.max(-net)).to_cm()
    }

    /// Bends like the one in the sandbox.
    fn bent_trench() -> Terrain {
        let mut terrain = Terrain::flat(128);
        let bends = [
            [1_000, 6_800],
            [2_400, 6_100],
            [4_000, 6_900],
            [5_600, 6_100],
        ];
        let on = [
            [7_200, 6_900],
            [8_800, 6_100],
            [10_400, 6_900],
            [12_000, 6_200],
        ];
        terrain.dig_trench(&[bends, on].concat());
        terrain
    }

    #[test]
    fn a_tank_does_not_turn_about_at_a_trench() {
        let mut wasted = Vec::new();
        for step in 0..12 {
            let mut w = world(bent_trench());
            let (from, to) = (3_000 + step * 500, 8_500 - step * 400);
            let tank = spawn(&mut w, 0, "tank", [from, 8_800]);
            go(&mut w, 0, &[tank], [to, 4_200]);
            wasted.push(wasted_turning(&mut w, tank, 600));
        }
        assert!(wasted.iter().all(|&w| w < 140), "{wasted:?}");
    }

    #[test]
    fn a_tank_drives_over_the_heads_of_those_in_a_trench() {
        for middle in [3_600, 5_600, 7_200] {
            let mut w = world(bent_trench());
            let tank = spawn(&mut w, 0, "tank", [middle, 8_800]);
            let squad = spawn(&mut w, 0, "squad", [middle, 6_500]);
            go(
                &mut w,
                0,
                &[squad],
                [middle, if middle == 5_600 { 6_100 } else { 6_850 }],
            );
            for _ in 0..200 {
                w.step();
            }
            assert!(w.unit_is_idle(squad));
            let deep = |w: &World, i: usize| {
                let [x, z] = w.entities()[i].pos.to_cm().map(|cm| (cm / 100) as usize);
                w.terrain().height_cm(x, z) < -100
            };
            let below: Vec<usize> = (1..w.entities().len()).filter(|&i| deep(&w, i)).collect();
            assert!(below.len() > 1, "{below:?}");
            let before: Vec<Vec2> = w.entities().iter().map(|e| e.pos).collect();
            go(&mut w, 0, &[tank], [middle, 4_200]);
            let wasted = wasted_turning(&mut w, tank, 400);
            assert!(wasted < 100, "{wasted}");
            for i in below {
                assert_eq!(w.entities()[i].pos, before[i], "pushed");
            }
        }
    }

    /// Everybody waits at one point, as in front of a hive. How far the bodies reach
    /// to the side, and ahead and back, is measured on the models.
    #[test]
    fn nobody_stands_in_the_body_of_a_large_creature() {
        for (large, wide, long) in [("breaker", 210, 110), ("brood_carrier", 200, 170)] {
            let data = GameData::from_json(SHIPPED).unwrap();
            let mut w = World::new(data, Terrain::flat(128), 1);
            let it = spawn(&mut w, 0, large, [6_400, 3_000]);
            go(&mut w, 0, &[it], [6_400, 6_400]);
            for n in 0..4 {
                let pack = spawn(&mut w, 0, "carver_pack", [5_000 + 900 * n, 2_000]);
                go(&mut w, 0, &[pack], [6_400, 6_400]);
            }
            for _ in 0..800 {
                w.step();
            }
            let me = w.entities.iter().find(|e| e.unit == it).unwrap();
            let inside = w.entities.iter().filter(|e| {
                let offset = e.pos - me.pos;
                let [ahead, aside] = [me.facing, me.facing.right()].map(|way| offset.dot(way));
                e.unit != it && ahead.to_cm().abs() < long && aside.to_cm().abs() < wide
            });
            assert_eq!(inside.count(), 0, "{large}");
        }
    }

    #[test]
    fn nobody_ends_up_inside_a_wall() {
        let mut w = world(gate(3));
        let squads = [0, 1, 2].map(|i| spawn(&mut w, 0, "squad", [5_000 + i * 700, 4_500]));
        go(&mut w, 0, &squads, [6_400, 8_000]);
        for _ in 0..500 {
            w.step();
            for e in w.entities() {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
                assert!(w.terrain().height_cm(x, z) < 50, "{:?}", e.pos.to_cm());
            }
        }
        assert!(furthest(&w, &squads, [6_400, 8_000]) < 900);
    }

    #[test]
    fn mirrored_battles_stay_mirrored_closely_enough_to_be_fair() {
        // The same group walks east and west. Rounding must not favour a side.
        let run = |from: i32, to: i32| {
            let mut w = world(Terrain::flat(128));
            let tank = spawn(&mut w, 0, "tank", [from, 6_400]);
            go(&mut w, 0, &[tank], [to, 6_400]);
            settle(&mut w, 1_000)
        };
        let (east, west) = (run(2_000, 10_800), run(10_800, 2_000));
        assert!(east.abs_diff(west) <= 1, "{east} against {west}");
    }

    #[test]
    fn a_vehicle_gets_past_a_corner_that_friends_are_parked_at() {
        let mut slow = Vec::new();
        for step in 0..40 {
            let mut t = Terrain::flat(64);
            for z in 15..23 {
                t.build_wall(32, z, 200);
            }
            let mut w = world(t);
            let at = [3_380 + (step % 10) * 2, 2_515 + (step / 10) * 5];
            let tank = spawn(&mut w, 0, "tank", at);
            // Two more are parked where it wants to pass, and make it lean.
            for (i, parked) in [[3_573, 2_060], [3_779, 2_403]].into_iter().enumerate() {
                spawn(&mut w, 0, "tank", parked);
                w.entities[i + 1].pos = Vec2::from_cm(parked);
                w.entities[i + 1].spot = Some(Vec2::from_cm(parked));
            }
            w.entities[0].pos = Vec2::from_cm(at);
            go(&mut w, 0, &[tank], [3_550, 850]);
            for _ in 0..400 {
                w.step();
            }
            if !w.unit_is_idle(tank) {
                slow.push((at, w.entities[0].pos.to_cm()));
            }
        }
        assert_eq!(slow, []);
    }

    #[test]
    fn a_long_way_past_the_last_corner_of_a_detour_is_no_obstacle() {
        let mut t = Terrain::flat(64);
        for z in 0..58 {
            t.build_wall(32, z, 200);
        }
        let mut w = world(t);
        let squad = spawn(&mut w, 0, "squad", [2_900, 5_500]);
        go(&mut w, 0, &[squad], [3_500, 1_200]);
        let ticks = settle(&mut w, 400);
        assert!(ticks < 400, "{ticks} ticks");
        assert!(furthest(&w, &[squad], [3_500, 1_200]) < 400);
    }

    #[test]
    fn a_crater_under_a_vehicle_does_not_trap_it() {
        let mut w = world(Terrain::flat(128));
        w.allow_sandbox();
        let truck = spawn(&mut w, 0, "truck", [6_400, 6_400]);
        for _ in 0..4 {
            let action = Action::Explode {
                at_cm: [6_500, 6_300],
                radius_cm: 520,
                depth_cm: 250,
            };
            w.apply(PlayerId(0), &action);
        }
        go(&mut w, 0, &[truck], [10_000, 10_000]);
        settle(&mut w, 600);
        assert!(furthest(&w, &[truck], [10_000, 10_000]) < 100);
    }

    #[test]
    fn whoever_shells_leave_on_a_ledge_of_rock_gets_down_from_it() {
        for kind in ["truck", "tank", "squad"] {
            for drop in [80, 150, 300] {
                // At the foot of a ridge, with a crater in front of it.
                let mut terrain = Terrain::flat(64);
                for z in 0..64 {
                    for x in 32..64 {
                        terrain.shape(x, z, 1_000, Surface::Rock);
                    }
                }
                terrain.shape(32, 32, drop, Surface::Rock);
                let mut w = world(terrain);
                let unit = spawn(&mut w, 0, kind, [2_500, 3_250]);
                w.entities[0].pos = Vec2::from_cm([3_250, 3_250]);
                go(&mut w, 0, &[unit], [1_000, 3_250]);
                settle(&mut w, 300);
                assert!(furthest(&w, &[unit], [1_000, 3_250]) < 400, "{kind} {drop}");
            }
        }
    }

    #[test]
    fn units_near_each_other_are_never_given_the_same_place() {
        let mut w = world(Terrain::flat(128));
        let a = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        let b = spawn(&mut w, 0, "squad", [9_000, 3_000]);
        go(&mut w, 0, &[a], [6_000, 9_000]);
        go(&mut w, 0, &[b], [6_000, 9_000]);
        let goals: Vec<Vec2> = w.entities().iter().filter_map(|e| e.goal).collect();
        assert_eq!(goals.len(), 8);
        for (i, a) in goals.iter().enumerate() {
            for b in &goals[i + 1..] {
                assert!((*a - *b).length() >= Fx::from_cm(69));
            }
        }
    }

    #[test]
    fn an_empty_order_list_is_harmless() {
        let mut w = world(Terrain::flat(64));
        let nobody = Action::Move {
            units: vec![],
            to_cm: [100, 100],
            queue: false,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(!w.apply(PlayerId(0), &nobody));
        w.step();
    }

    #[test]
    fn walking_past_others_in_a_trench_nobody_climbs_out() {
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&[[500, 5_050], [9_000, 5_050]]);
        let mut w = world(terrain);
        for x in [3_000, 4_500, 6_000] {
            spawn(&mut w, 0, "squad", [x, 5_050]);
        }
        let squad = spawn(&mut w, 0, "squad", [1_500, 5_050]);
        go(&mut w, 0, &[squad], [7_500, 5_050]);
        for tick in 0.. {
            w.step();
            assert!(tick < 600, "still not there");
            for e in w.entities().iter().filter(|e| e.unit == squad) {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
                assert!(w.terrain().height_cm(x, z) < -100, "out at {x}, {z}");
            }
            if w.unit_is_idle(squad) {
                break;
            }
        }
    }
}
