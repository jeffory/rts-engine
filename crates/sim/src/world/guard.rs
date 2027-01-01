//! Staying with another unit and fighting what threatens it.
//!
//! Everybody has a post in a ring around whom they guard. While that one
//! stands, they look for good places close to their posts, and do so again only
//! when something has changed. While it moves, they walk along beside it, and
//! that takes no more than a few sums twice a second.

use super::lane::Lane;
use super::orders::{block_width, heading};
use super::tactics::{Ground, Seeker};
use super::{Entity, EntityId, Order, World};
use crate::command::UnitId;
use crate::crowd::Circle;
use crate::data::UnitKindId;
use crate::fx::{Fx, Turn, Vec2};
use crate::hash::Added;
use crate::nav::Cell;
use alloc::vec::Vec;

/// How often they look at whom they guard.
const LOOK_TICKS: u32 = 10;
/// Room between that one and those next to it.
const GAP_CM: i32 = 200;
/// The part of the ring that stays free in front, in degrees.
const FREE_DEG: i32 = 90;
/// How long the rest of it is, in percent of its radius.
const ARC_PERCENT: i32 = (360 - FREE_DEG) * 314 / 180;
/// Between those side by side, on top of their own size.
const ELBOWS_CM: i32 = 50;
/// How far beyond the ring they go for cover.
const STRAY_CM: i32 = 300;
/// It moves if it gets on by this much in a second, and stands again at less
/// than the other. A step or two does not count.
const MOVES_CM: i32 = 120;
const STANDS_CM: i32 = 50;
const STEP_CM: i32 = 150;
/// Once it is this far from where it stood, they look for other places.
const MOVED_CM: i32 = 250;
/// Those further away than this from it take a route there, until they are
/// closer than the other.
const FAR_CM: i32 = 3_000;
const CLOSE_CM: i32 = 2_200;
/// That route is worked out again after this time, if it has moved this far.
const AGAIN_TICKS: u32 = 40;
const AGAIN_CM: i32 = 600;
/// On the way they walk towards a point so many ticks ahead of their post, so
/// that they never get there and stop.
const LEAD_TICKS: i32 = 25;
const LEAST_LEAD_CM: i32 = 300;
/// Someone this far behind their post goes twice as fast as whom they guard.
const CATCH_UP_CM: i32 = 400;
/// Those who guard each other stop as soon as they are this close, and set off
/// again when they are further apart than the other.
const TOGETHER_CM: i32 = 1_200;
const APART_CM: i32 = 2_000;
/// Enemies this close to it count so many times as much as others.
const UPON_IT_CM: i32 = 1_000;
const UPON_IT: i32 = 4;
const NEAR_IT_CM: i32 = 2_000;
const NEAR_IT: i32 = 2;
/// So do those who aim at it, on top of that.
const AIMS_AT_IT: i32 = 2;
/// Those who charge do not go further away from it than this.
const LEASH_CM: i32 = 2_000;
/// How long someone goes on looking where the last enemy was.
const QUIET_TICKS: u32 = 40;
/// How often those who did not get to it try again.
const RETRY_TICKS: u32 = 100;
/// How far from an ideal place someone may be put, in cells.
const PLACE_REACH: i32 = 14;

/// A unit and those who guard it.
#[derive(Clone, Hash, Debug)]
pub(super) struct Escort {
    ward: UnitId,
    /// In ascending order.
    guards: Vec<UnitId>,
    /// Where its middle was when they last looked, and when that was.
    at: Vec2,
    looked: u32,
    /// The way it goes, or the way it looks when it stands. Always of length 1.
    way: Vec2,
    /// How far it gets in a tick.
    speed: Fx,
    moves: bool,
    /// Where it stood when they last looked for places, and when that was.
    stood: Vec2,
    placed: u32,
    /// Where the gun stood that it had set up then, and which way it pointed.
    gun: Option<[Vec2; 2]>,
    /// The post of each of the people: how far ahead of it, and how far to its
    /// right. A companion has none, and stays with its people.
    posts: Vec<(EntityId, Vec2)>,
}

impl Escort {
    fn numbers(&self) -> Vec<usize> {
        self.guards.iter().map(|g| usize::from(g.0)).collect()
    }

    fn post_of(&self, e: EntityId) -> Option<Vec2> {
        let at = self.posts.binary_search_by_key(&e, |post| post.0).ok()?;
        Some(self.posts[at].1)
    }

    /// From ahead and right to a way on the map.
    fn on_map(&self, post: Vec2) -> Vec2 {
        self.way * post.x + self.way.right() * post.z
    }

    /// From a way on the map to ahead and right.
    fn in_frame(&self, way: Vec2) -> Vec2 {
        Vec2::new(self.way.dot(way), self.way.right().dot(way))
    }
}

impl World {
    /// Whom a unit guards now.
    pub fn ward_of(&self, unit: UnitId) -> Option<UnitId> {
        match self.units.get(usize::from(unit.0))?.orders.front() {
            Some(&Order::Guard { ward }) => Some(ward),
            _ => None,
        }
    }

    fn escort_of(&self, unit: usize) -> Option<&Escort> {
        let ward = self.ward_of(self.units[unit].id)?;
        let mut escorts = self.escorts.0.iter().flatten();
        escorts.find(|escort| escort.ward == ward)
    }

    /// Whether a unit stands beside whom it guards, or is about to. Then it
    /// does what every unit does that stays where it is.
    pub(super) fn holds_post(&self, unit: usize) -> bool {
        self.escort_of(unit).is_some_and(|escort| !escort.moves)
    }

    /// Whether a unit goes along with whom it guards.
    pub(super) fn goes_along(&self, unit: usize) -> bool {
        self.escort_of(unit).is_some_and(|escort| escort.moves)
    }

    /// Takes note of units that have just begun to guard somebody, or have to
    /// begin again, and sends them there.
    pub(super) fn begin_guarding(&mut self, units: &[usize]) {
        let new = units.iter().filter_map(|&i| {
            let ward = self.ward_of(self.units[i].id)?;
            self.middle(usize::from(ward.0)).map(|at| (ward, i, at))
        });
        let new: Vec<_> = new.collect();
        if new.is_empty() {
            return;
        }
        let mut escorts = self.escorts.0.take().unwrap_or_default();
        let mut wards: Vec<UnitId> = Vec::new();
        for (ward, i, at) in new {
            let unit = self.units[i].id;
            // Whoever guarded somebody else before is not missed there.
            for escort in escorts.iter_mut().filter(|e| e.ward != ward) {
                escort.guards.retain(|&g| g != unit);
            }
            let known = escorts.binary_search_by_key(&ward, |e| e.ward);
            let k = known.unwrap_or_else(|k| {
                let mut escort = Escort {
                    ward,
                    guards: Vec::new(),
                    at,
                    looked: self.tick,
                    way: Vec2::ZERO,
                    speed: Fx::ZERO,
                    moves: false,
                    stood: at,
                    placed: self.tick,
                    gun: None,
                    posts: Vec::new(),
                };
                escort.way = self.way_of(&escort);
                escorts.insert(k, escort);
                k
            });
            let guards = &mut escorts[k].guards;
            if let Err(at) = guards.binary_search(&unit) {
                guards.insert(at, unit);
                escorts[k].posts.clear();
            }
            if !wards.contains(&ward) {
                wards.push(ward);
            }
        }
        for escort in escorts.iter_mut().filter(|e| wards.contains(&e.ward)) {
            let mut who = escort.numbers();
            if escort.posts.is_empty() {
                self.share_posts(escort);
            } else {
                // Only those who begin again.
                who.retain(|i| units.contains(i));
            }
            self.send_guards(escort, &who);
        }
        self.escorts = Added(Some(escorts));
    }

    /// Those who guard somebody see to it that they stay with them.
    pub(super) fn stand_guard(&mut self) {
        let Some(mut escorts) = self.escorts.0.take() else {
            return;
        };
        for escort in &mut escorts {
            let ward = Some(escort.ward);
            let guards = |unit: &UnitId| {
                let alive = !self.units[usize::from(unit.0)].members.is_empty();
                alive && self.ward_of(*unit) == ward
            };
            escort.guards.retain(guards);
        }
        escorts.retain(|e| !e.guards.is_empty());
        for escort in &mut escorts {
            if (self.tick + u32::from(escort.ward.0)).is_multiple_of(LOOK_TICKS) {
                self.look_after(escort);
            }
        }
        self.escorts = Added((!escorts.is_empty()).then_some(escorts));
    }

    /// Looks where the guarded one is and what it does, and sends its guards
    /// after it if they have to go.
    fn look_after(&mut self, escort: &mut Escort) {
        let Some(at) = self.middle(usize::from(escort.ward.0)) else {
            return;
        };
        let step = at - escort.at;
        let ticks = self.tick - escort.looked;
        if ticks == 0 {
            return;
        }
        escort.speed = step.length() / Fx::from_int(ticks as i32);
        (escort.at, escort.looked) = (at, self.tick);
        let per_tick = |cm: i32| Fx::from_cm(cm) / Fx::from_int(crate::TICK_RATE);
        let away = (at - escort.stood).length();
        let moved = escort.moves;
        escort.moves = if moved {
            escort.speed >= per_tick(STANDS_CM)
        } else {
            escort.speed >= per_tick(MOVES_CM) && away >= Fx::from_cm(STEP_CM)
        };
        let before = escort.way;
        escort.way = if escort.moves {
            step.with_length(Fx::from_int(1))
        } else {
            self.way_of(escort)
        };
        // More than 60 degrees.
        let turned = before.dot(escort.way) < Fx::from_cm(50);
        let who = escort.numbers();
        if escort.moves {
            if turned || !moved {
                self.share_posts(escort);
            }
            self.go_along(escort, &who);
            return;
        }
        let lane = self.lane_of_ready(usize::from(escort.ward.0));
        let gun = lane.as_ref().map(Lane::line);
        let aims = gun.is_some() && gun != escort.gun;
        let blocked = aims && lane.is_some_and(|lane| self.is_anybody_in(&lane, &who));
        if aims {
            escort.gun = gun;
        }
        if moved || turned || blocked || away >= Fx::from_cm(MOVED_CM) {
            self.share_posts(escort);
            self.send_guards(escort, &who);
        } else {
            // They keep to the frame in which they have their places.
            escort.way = before;
            self.call_back(escort, &who);
        }
    }

    /// The middle of the people of a unit, unless everyone in it is dead.
    pub(super) fn middle(&self, unit: usize) -> Option<Vec2> {
        if let Some((s, _)) = self.garrisoned(unit) {
            return Some(s.site.at);
        }
        let people = self.together(self.people(&self.units[unit]));
        let first = self.entities[people.clone().next()?].pos;
        let count = Fx::from_int(people.clone().count() as i32);
        let from_first = people.map(|e| {
            let way = self.entities[e].pos - first;
            Vec2::new(way.x / count, way.z / count)
        });
        Some(from_first.fold(first, |sum, way| sum + way))
    }

    /// The way a unit looks that stands: with a gun that covers an arc, the way
    /// it points.
    fn way_of(&self, escort: &Escort) -> Vec2 {
        let ward = usize::from(escort.ward.0);
        if let Some(lane) = self.lane_of_ready(ward) {
            return lane.aim;
        }
        if let Some((s, _)) = self.garrisoned(ward) {
            return s.site.facing;
        }
        let unit = &self.units[ward];
        let told = unit.front.0.map(|front| front.way);
        let first = unit.members.first().map(|&m| self.index_of(m));
        let faces = first.map(|m| self.entities[m].facing);
        // People turn round all the time, and nobody runs round them for that.
        let keeps = Some(escort.way).filter(|&way| way != Vec2::ZERO);
        let drives = self.data.unit(unit.kind).steers;
        let way = if drives {
            faces
        } else {
            told.or(keeps).or(faces)
        };
        way.unwrap_or(heading(escort.at, escort.at))
    }

    fn is_anybody_in(&self, lane: &Lane, units: &[usize]) -> bool {
        let mut members = units.iter().flat_map(|&i| &self.units[i].members);
        members.any(|&m| {
            let e = &self.entities[self.index_of(m)];
            lane.covers(e.place().unwrap_or(e.pos))
        })
    }

    /// How far it is from the middle of a unit to its edge.
    fn girth(&self, unit: UnitId) -> Fx {
        let unit = usize::from(unit.0);
        if let Some((_, kind)) = self.garrisoned(unit) {
            return kind.half.length();
        }
        let kind = self.data.unit(self.units[unit].kind);
        if kind.members == 1 {
            return kind.radius;
        }
        let side = block_width(usize::from(kind.members)) as i32;
        kind.spacing * Fx::from_int(side) / Fx::from_int(2) + kind.radius
    }

    /// Whether two units guard each other, if need be by way of others.
    fn guards_back(&self, ward: UnitId, unit: usize) -> bool {
        let mut next = Some(ward);
        // Nobody can be in the row twice without it being a circle.
        for _ in 0..self.units.len() {
            match next {
                Some(at) if usize::from(at.0) == unit => return true,
                Some(at) => next = self.ward_of(at),
                None => return false,
            }
        }
        false
    }

    /// Gives everybody a post in one or more rings, the smallest inside. Each
    /// unit gets the part of them that it is nearest to.
    fn share_posts(&self, escort: &mut Escort) {
        escort.posts.clear();
        let mut guards = escort.numbers();
        guards.retain(|&i| !self.guards_back(escort.ward, i));
        let kind = |i: usize| self.data.unit(self.units[i].kind);
        guards.sort_by_key(|&i| (kind(i).radius, i));
        let mut edge = self.girth(escort.ward);
        for class in guards.chunk_by(|&a, &b| kind(a).radius == kind(b).radius) {
            let radius = kind(class[0]).radius;
            let wide = radius + radius + Fx::from_cm(ELBOWS_CM);
            let loose = kind(class[0]).spacing;
            let people = |i: usize| self.people(&self.units[i]);
            let count: usize = class.iter().map(|&i| people(i).len()).sum();
            let mut posts = Vec::new();
            let mut reach = edge + Fx::from_cm(GAP_CM) + radius;
            while posts.len() < count {
                let length = reach * Fx::from_cm(ARC_PERCENT);
                let fit = |width: Fx| ((length / width).raw() >> 16) as usize;
                // One more than fit at their usual distance: fewer in the
                // outer ring held a tank more often.
                let room = fit(wide).min(fit(loose) + 1).max(1);
                let here = room.min(count - posts.len());
                posts.extend((0..here).map(|k| on_ring(k, here) * reach));
                edge = reach + radius;
                reach = edge + Fx::from_cm(ELBOWS_CM) + radius;
            }
            posts.sort_by_key(|&post| (bearing(post), post.x.raw(), post.z.raw()));
            let mut class: Vec<(Fx, usize)> = class
                .iter()
                .map(|&i| {
                    let at = self.middle(i).unwrap_or(escort.at);
                    (bearing(escort.in_frame(at - escort.at)), i)
                })
                .collect();
            class.sort();
            let mut posts = posts.into_iter();
            for (_, i) in class {
                let mut free = people(i).to_vec();
                for post in posts.by_ref().take(people(i).len()) {
                    let at = escort.at + escort.on_map(post);
                    let nearest = (0..free.len()).min_by_key(|&f| {
                        let e = &self.entities[self.index_of(free[f])];
                        ((e.pos - at).length(), e.id)
                    });
                    if let Some(nearest) = nearest {
                        escort.posts.push((free.swap_remove(nearest), post));
                    }
                }
            }
        }
        escort.posts.sort_unstable_by_key(|post| post.0);
    }

    /// Where someone is to be beside whom they guard. For a companion that is
    /// behind the first of its people, on the side away from that one.
    fn post_for(&self, escort: &Escort, e: &Entity) -> Option<Vec2> {
        if !e.is_companion() {
            return escort.post_of(e.id);
        }
        let first = *self.units[usize::from(e.unit.0)].members.first()?;
        let post = escort.post_of(first)?;
        let out = Fx::from_int(if post.z < Fx::ZERO { -1 } else { 1 });
        let behind = Vec2::new(Fx::from_int(-1), out);
        Some(post + behind.with_length(self.data.unit(self.kind_of(e)).spacing))
    }

    /// Sends guards to where they are to be now.
    fn send_guards(&mut self, escort: &mut Escort, who: &[usize]) {
        if escort.moves {
            self.go_along(escort, who);
        } else {
            self.take_posts(escort, who);
        }
    }

    /// Finds places for guards around someone who stands.
    fn take_posts(&mut self, escort: &mut Escort, who: &[usize]) {
        if who.len() == escort.guards.len() {
            (escort.stood, escort.placed) = (escort.at, self.tick);
        }
        let lane = self.lane_of_ready(usize::from(escort.ward.0));
        escort.gun = lane.as_ref().map(Lane::line);
        let (circle, who): (Vec<usize>, Vec<usize>) =
            who.iter().partition(|&&i| self.guards_back(escort.ward, i));
        for i in circle {
            self.meet(escort, i);
        }
        let Some(&first) = who.first() else { return };
        let owner = self.units[first].owner;
        let (all, mut known) = (who.clone(), Vec::new());
        let mut hubs = Vec::new();
        for i in who {
            let kind = self.units[i].kind;
            let class = usize::from(self.grid_id(self.units[i].owner, kind));
            self.grids[class].refresh_regions();
            let grid = &self.grids[class];
            let Some((route, middle)) = self.route_to(grid, i, escort.at, &mut hubs) else {
                // It is somewhere from where nothing leads anywhere.
                self.units[i].route = None;
                continue;
            };
            let gun = self.gunner_of(i).is_some();
            self.units[i].ahead = Added(gun.then_some(escort.way));
            let grid = &self.grids[class];
            let hub = grid.centre(route.1);
            let ward = self.lane_of_ready(usize::from(escort.ward.0));
            let reach = self.reach_of(escort) + 1;
            let ground = self.data.unit(kind).uses_cover.then(|| {
                let mut ground = self.judge_ground(Some(i), escort.at, escort.way, reach);
                ground.keep(|at| self.is_post(escort, kind, ward.as_ref(), at));
                ground
            });
            let claims = self.claims_of(owner, &all, kind, &mut known);
            let mut places: Vec<(usize, Vec2)> = Vec::new();
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                let me = &self.entities[e];
                let kind = self.kind_of(me);
                let radius = self.data.unit(kind).radius;
                let Some(post) = self.post_for(escort, me) else {
                    continue;
                };
                let post = middle + escort.on_map(post);
                let first = places.first().filter(|_| me.is_companion());
                let (ideal, edge) = first.map_or((post, None), |&(_, first)| {
                    let front = self.front_for_gun(i, first).unwrap_or(escort.way);
                    self.place_behind(kind, first, front)
                });
                let ideal = self.clamp_to_map(ideal);
                let mine = grid.cell_at(ideal);
                let exact = |c: Cell| if c == mine { ideal } else { grid.centre(c) };
                let seeker = Seeker {
                    grid,
                    kind,
                    from: hub,
                    me: None,
                    edge,
                };
                let covered = ground
                    .as_ref()
                    .and_then(|g| self.best_place(g, ideal, claims, &seeker))
                    .map(|(at, _)| at);
                let free = |at: Vec2| {
                    grid.fits(grid.cell_at(at))
                        && claims.near(at, radius).next().is_none()
                        && !self.is_kept_clear(grid, kind, at)
                        && self.is_open(escort, i, hub, at)
                };
                let good = |c: Cell| {
                    let at = exact(c);
                    free(at) && self.is_post(escort, kind, ward.as_ref(), at)
                };
                let near = || grid.nearest(ideal, PLACE_REACH, good).map(exact);
                // There may be no room but in front.
                let anywhere = || grid.nearest(ideal, PLACE_REACH, |c| free(exact(c)));
                let place = covered
                    .or_else(near)
                    .or_else(|| anywhere().map(exact))
                    .unwrap_or(hub);
                claims.add(Circle {
                    tag: usize::MAX,
                    pos: place,
                    radius,
                });
                places.push((e, place));
            }
            let direct = places.iter().all(|&(e, at)| {
                let grid = self.grid(&self.units[i]);
                self.sees(grid, self.entities[e].pos, at)
            });
            for (e, at) in places {
                let me = &mut self.entities[e];
                let there = me.goal.is_none() && (me.pos - at).length() < Fx::from_cm(50);
                if there {
                    me.spot = Some(at);
                } else {
                    me.head_for(Some(at));
                }
            }
            let unit = &mut self.units[i];
            unit.post = escort.at;
            unit.route = (!direct).then_some(route);
            unit.diverted = middle != escort.at;
            (unit.arrived, unit.cover_from) = (true, 0);
            if !direct {
                self.flows.request(route);
            }
        }
    }

    /// Those who guard each other only have to be close, and do not walk round
    /// each other for ever.
    fn meet(&mut self, escort: &Escort, i: usize) {
        let Some(at) = self.middle(i) else { return };
        let away = (at - escort.at).length();
        let goes = self.units[i].members.iter();
        let goes = goes
            .map(|&m| &self.entities[self.index_of(m)])
            .any(|e| e.goal.is_some());
        if away <= Fx::from_cm(TOGETHER_CM) {
            if goes {
                self.units[i].route = None;
                self.halt(i);
            }
        } else if away > Fx::from_cm(APART_CM) || goes {
            self.take_route(escort, i);
        }
    }

    /// How far from the guarded one a place may be, in whole metres.
    fn reach_of(&self, escort: &Escort) -> i32 {
        let far = escort.posts.iter().map(|post| post.1.length()).max();
        let far = far.unwrap_or(Fx::ZERO) + Fx::from_cm(STRAY_CM);
        (far.raw() >> 16) + 1
    }

    /// Whether a guard of some kind may stand somewhere: near enough, but not in
    /// front of whom they guard, where a `lane` is if that one has a gun set up,
    /// or where it could run them over.
    fn is_post(&self, escort: &Escort, guard: UnitKindId, lane: Option<&Lane>, at: Vec2) -> bool {
        let ward = &self.units[usize::from(escort.ward.0)];
        let kind = self.data.unit(ward.kind);
        let radius = self.data.unit(guard).radius;
        let way = at - escort.at;
        let away = way.length();
        let near = if kind.members == 1 {
            kind.radius + radius + Fx::from_cm(ELBOWS_CM)
        } else {
            Fx::ZERO
        };
        // The cosine of half of what is to stay free.
        let ahead = way.dot(escort.way) > away * Fx::from_cm(70);
        away >= near
            && away <= Fx::from_int(self.reach_of(escort))
            && !ahead
            && !lane.is_some_and(|lane| lane.covers(at))
            && !self.is_before_port(escort.ward, at)
    }

    /// Whether a place can be seen from the ports of the structure that a unit is
    /// inside.
    fn is_before_port(&self, unit: UnitId, at: Vec2) -> bool {
        self.garrisoned(usize::from(unit.0))
            .is_some_and(|(s, kind)| {
                (0..kind.room()).any(|port| {
                    let (port, faces) = s.site.port(kind, port);
                    kind.in_arc(faces, at - port)
                })
            })
    }

    /// Whether someone can get to a place without going a long way round.
    /// Nobody walks straight through a structure, so nothing is in the way
    /// around one.
    fn is_open(&self, escort: &Escort, unit: usize, hub: Vec2, at: Vec2) -> bool {
        let grid = self.grid(&self.units[unit]);
        let region = |at: Vec2| grid.region(grid.cell_at(at));
        grid.straight(hub, at, true)
            || self.garrisoned(usize::from(escort.ward.0)).is_some() && region(hub) == region(at)
    }

    /// Moves everybody's goal along with someone who moves.
    fn go_along(&mut self, escort: &mut Escort, who: &[usize]) {
        for &i in who {
            if self.guards_back(escort.ward, i) {
                self.meet(escort, i);
                continue;
            }
            let Some(at) = self.middle(i) else { continue };
            let unit = &self.units[i];
            let by_route = unit.route.is_some();
            let far = if by_route { CLOSE_CM } else { FAR_CM };
            let grid = self.grid(unit);
            let mut goals = Vec::new();
            for &m in &unit.members {
                let e = self.index_of(m);
                let Some(post) = self.post_for(escort, &self.entities[e]) else {
                    continue;
                };
                goals.push((e, self.beside(escort, i, post)));
            }
            let lost = |&(e, goal): &(usize, Option<Vec2>)| {
                let me = &self.entities[e];
                let clear = goal.is_some_and(|goal| self.sees(grid, me.pos, goal));
                !clear && (by_route || me.detour_from > self.tick)
            };
            if (at - escort.at).length() > Fx::from_cm(far) || goals.iter().any(lost) {
                self.take_route(escort, i);
                continue;
            }
            self.units[i].route = None;
            self.units[i].post = escort.at;
            for (e, goal) in goals {
                let Some(goal) = goal else { continue };
                let me = &mut self.entities[e];
                if me.goal.is_none() || me.makes_way() {
                    me.head_for(Some(goal));
                }
                (me.goal, me.spot) = (Some(goal), Some(goal));
                me.detour.clear();
                // It is not stuck because it gets no closer to that.
                me.left = Fx::MAX;
            }
        }
    }

    /// Where someone walks to who goes along beside another: a point ahead of
    /// their post, or closer to it if there is no room.
    fn beside(&self, escort: &Escort, unit: usize, post: Vec2) -> Option<Vec2> {
        let grid = self.grid(&self.units[unit]);
        let hub = if grid.fits(grid.cell_at(escort.at)) {
            escort.at
        } else {
            grid.centre(grid.nearest(escort.at, PLACE_REACH, |c| grid.fits(c))?)
        };
        let lead = (escort.speed * Fx::from_int(LEAD_TICKS)).max(Fx::from_cm(LEAST_LEAD_CM));
        let half = Fx::from_cm(50);
        let behind = Vec2::new(-post.length(), Fx::ZERO);
        let ways = [
            post + Vec2::new(lead, Fx::ZERO),
            Vec2::new(post.x + lead * half, post.z),
            post,
            Vec2::new(post.x, post.z * half),
            behind,
        ];
        let places = ways.map(|post| self.clamp_to_map(escort.at + escort.on_map(post)));
        let mut places = places.into_iter();
        let open = |at: &Vec2| grid.fits(grid.cell_at(*at)) && grid.straight(hub, *at, true);
        places.find(open).or(Some(hub))
    }

    /// Sends a unit after whom it guards by the way that leads there, as near as
    /// it can get.
    fn take_route(&mut self, escort: &Escort, i: usize) {
        let unit = &self.units[i];
        let mut members = unit.members.iter().map(|&m| self.index_of(m));
        let walks = members.any(|e| self.entities[e].goal.is_some());
        let moved = (unit.post - escort.at).length() > Fx::from_cm(AGAIN_CM);
        let due = (self.tick / LOOK_TICKS).is_multiple_of(AGAIN_TICKS / LOOK_TICKS);
        if unit.route.is_some() && !(moved && (due || !walks)) {
            return;
        }
        self.refresh_grid(i);
        let grid = self.grid(&self.units[i]);
        let Some((route, middle)) = self.route_to(grid, i, escort.at, &mut Vec::new()) else {
            self.units[i].route = None;
            return;
        };
        let hub = grid.centre(route.1);
        let mut goals = Vec::new();
        for (k, &m) in self.units[i].members.iter().enumerate() {
            let e = self.index_of(m);
            let post = self.post_for(escort, &self.entities[e]);
            let post = post.unwrap_or_else(|| {
                on_ring(k, self.units[i].members.len()) * self.data.unit(self.units[i].kind).spacing
            });
            let ideal = self.clamp_to_map(middle + escort.on_map(post));
            let own = grid.cell_at(ideal);
            let open = |c: Cell| grid.fits(c) && grid.straight(hub, grid.centre(c), true);
            let place = grid.nearest(ideal, PLACE_REACH, open);
            let place = place.map(|c| if c == own { ideal } else { grid.centre(c) });
            goals.push((e, place.unwrap_or(hub)));
        }
        for (e, goal) in goals {
            self.entities[e].head_for(Some(goal));
        }
        let unit = &mut self.units[i];
        (unit.route, unit.post) = (Some(route), escort.at);
        unit.diverted = middle != escort.at;
        self.flows.request(route);
    }

    /// Those who ran at somebody go back to their places when that is over. From
    /// time to time so do those who found no way there, or were pushed away.
    fn call_back(&mut self, escort: &mut Escort, who: &[usize]) {
        for &i in who {
            if self.guards_back(escort.ward, i) {
                self.meet(escort, i);
                continue;
            }
            let members = self.units[i].members.iter().map(|&m| self.index_of(m));
            let members: Vec<usize> = members.collect();
            if members.iter().all(|&e| self.entities[e].goal.is_none()) {
                // Nobody needs it any more.
                self.units[i].route = None;
            }
            let unit = &self.units[i];
            let charges = self.data.unit(unit.kind).charge > Fx::ZERO;
            let reach = Fx::from_int(self.reach_of(escort));
            let strayed = members.iter().any(|&e| {
                let e = &self.entities[e];
                let idle = e.goal.is_none() && e.target.is_none();
                idle && (e.pos - escort.at).length() > reach
            });
            let again = (self.tick / LOOK_TICKS).is_multiple_of(RETRY_TICKS / LOOK_TICKS);
            if strayed && (charges || again) {
                self.take_posts(escort, &[i]);
            }
        }
    }

    /// The most that someone does in a tick who goes along beside another: as
    /// fast as that one, and faster only to catch up.
    pub(super) fn pace_beside(&self, escort: &Escort, e: &Entity) -> Option<Fx> {
        let post = self.post_for(escort, e)?;
        let since = Fx::from_int((self.tick - escort.looked) as i32);
        let now = escort.at + escort.way * (escort.speed * since) + escort.on_map(post);
        let late = (now - e.pos).dot(escort.way) / Fx::from_cm(CATCH_UP_CM);
        let share = (Fx::from_int(1) + late).max(Fx::from_cm(50));
        Some(escort.speed.max(Fx::from_cm(5)) * share.min(Fx::from_int(8)))
    }

    /// Those with whom a unit goes along, if it needs no route for that.
    pub(super) fn walks_beside(&self, unit: usize) -> Option<&Escort> {
        let escort = self.escort_of(unit)?;
        (escort.moves && self.units[unit].route.is_none()).then_some(escort)
    }

    /// Whom someone guards, and where that one is.
    pub(super) fn whom_guards(&self, unit: UnitId) -> Option<(UnitId, Vec2)> {
        let ward = self.ward_of(unit)?;
        Some((ward, self.middle(usize::from(ward.0))?))
    }

    /// How many times as much an enemy counts for someone who guards another.
    pub(super) fn threat_to(&self, (ward, at): (UnitId, Vec2), them: &Entity) -> i32 {
        let away = (them.pos - at).length();
        let near = match () {
            () if away <= Fx::from_cm(UPON_IT_CM) => UPON_IT,
            () if away <= Fx::from_cm(NEAR_IT_CM) => NEAR_IT,
            () => 1,
        };
        let members = &self.units[usize::from(ward.0)].members;
        let aims = them.target.is_some_and(|t| members.contains(&t));
        near * if aims { AIMS_AT_IT } else { 1 }
    }

    /// Whether an enemy is so close to whom a unit guards, or to its own place,
    /// that it may run at him. Whoever has neither may always.
    pub(super) fn is_on_leash(&self, unit: UnitId, them: &Entity) -> bool {
        let ward = self.whom_guards(unit);
        let ward = ward.map(|(_, at)| (at, Fx::from_cm(LEASH_CM)));
        let from = ward.or_else(|| self.leash_of(unit));
        from.is_none_or(|(at, leash)| (them.pos - at).length() <= leash)
    }

    /// The way for someone in their place beside another to look when there is no
    /// enemy: away from that one. Not for those with a gun to set up.
    pub(super) fn looks_out(&self, e: &Entity) -> Option<Vec2> {
        let escort = self.escort_of(usize::from(e.unit.0))?;
        let unit = &self.units[usize::from(e.unit.0)];
        let quiet = unit
            .threats
            .iter()
            .all(|t| t.is_over(self.tick, QUIET_TICKS));
        let idle = e.goal.is_none() && e.berth.is_none() && e.target.is_none();
        let free = idle && !e.is_companion();
        let carries = self.weapon_of(e).is_some_and(|w| w.has_arc());
        let still = !escort.moves && !carries && free && quiet;
        still.then(|| heading(escort.at, e.pos))
    }

    /// How far from whom it guards a unit may look for cover, in cells.
    pub(super) fn cover_reach(&self, unit: usize) -> Option<i32> {
        Some(self.reach_of(self.escort_of(unit)?))
    }

    /// Leaves only places where someone who guards another may stand.
    pub(super) fn keep_posts(&self, unit: usize, ground: &mut Ground) {
        let escort = self.escort_of(unit);
        if let Some(escort) = escort.filter(|it| !self.guards_back(it.ward, unit)) {
            let kind = self.units[unit].kind;
            let lane = self.lane_of_ready(usize::from(escort.ward.0));
            ground.keep(|at| self.is_post(escort, kind, lane.as_ref(), at));
        }
    }
}

/// A way from the middle of a ring to one of `count` posts on it, as far ahead
/// and to the right. They are spread evenly over all of it that is not free.
pub(super) fn on_ring(k: usize, count: usize) -> Vec2 {
    let mut degrees =
        FREE_DEG / 2 + (360 - FREE_DEG) * (2 * k as i32 + 1) / (2 * count.max(1) as i32);
    let mut way = Vec2::new(Fx::from_int(1), Fx::ZERO);
    while degrees > 0 {
        let step = degrees.min(45);
        way = Turn::from_degrees(step, 1).apply(way, way.right());
        degrees -= step;
    }
    way
}

/// Grows from 0 to 4 for ways from straight ahead round by the right.
fn bearing(way: Vec2) -> Fx {
    let ahead = way.with_length(Fx::from_int(1)).x;
    if way.z >= Fx::ZERO {
        Fx::from_int(1) - ahead
    } else {
        Fx::from_int(3) + ahead
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::guns::READY;
    use alloc::vec;

    const MIDDLE: [i32; 2] = [6_400, 6_400];

    fn guard(w: &mut World, units: &[UnitId], target: UnitId) -> bool {
        tell_to_guard(w, units, target, false)
    }

    fn tell_to_guard(w: &mut World, units: &[UnitId], target: UnitId, queue: bool) -> bool {
        let units = units.to_vec();
        let action = Action::Guard {
            units,
            target,
            queue,
        };
        w.apply(PlayerId(0), &action)
    }

    fn stop(w: &mut World, unit: UnitId) {
        let units = vec![unit];
        assert!(w.apply(PlayerId(0), &Action::Stop { units }));
    }

    fn peace() -> World {
        let mut w = field();
        w.declare_truce();
        w
    }

    fn members(w: &World, unit: UnitId) -> impl Iterator<Item = &Entity> {
        w.entities().iter().filter(move |e| e.unit == unit)
    }

    fn middle(w: &World, unit: UnitId) -> Vec2 {
        w.middle(usize::from(unit.0)).unwrap()
    }

    /// The most centimetres that somebody of these is from the middle of a unit.
    fn furthest(w: &World, units: &[UnitId], from: UnitId) -> i32 {
        let at = middle(w, from);
        let all = units.iter().flat_map(|&u| members(w, u));
        all.map(|e| (e.pos - at).length().to_cm()).max().unwrap()
    }

    fn all_stand(w: &World, units: &[UnitId]) -> bool {
        let mut all = units.iter().flat_map(|&u| members(w, u));
        all.all(|e| e.goal.is_none())
    }

    /// Whether somebody is in the quarter in front of a vehicle.
    fn in_front(w: &World, units: &[UnitId], of: UnitId) -> bool {
        let tank = members(w, of).next().unwrap();
        let mut all = units.iter().flat_map(|&u| members(w, u));
        all.any(|e| {
            let way = (e.pos - tank.pos).with_length(Fx::from_int(1));
            way.dot(tank.facing) > Fx::from_cm(74)
        })
    }

    fn give(w: &mut World, unit: UnitId, to_cm: [i32; 2], attack: bool) {
        go(w, 0, unit, to_cm, attack);
    }

    #[test]
    fn they_stand_around_a_tank_but_not_in_front_of_it_or_under_its_tracks() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let one = spawn(&mut w, 0, "squad", [6_400, 8_400]);
        let two = spawn(&mut w, 0, "squad", [6_400, 4_000]);
        assert!(guard(&mut w, &[one, two], tank));
        run(&mut w, 300);
        let units = [one, two];
        assert!(all_stand(&w, &units));
        assert!(furthest(&w, &units, tank) < 900);
        assert!(!in_front(&w, &units, tank));
        let at = middle(&w, tank);
        let all = || units.iter().flat_map(|&u| members(&w, u));
        assert!(all().all(|e| (e.pos - at).length() > Fx::from_cm(300)));
        // On both sides and behind it.
        assert!(all().any(|e| (e.pos - at).x > Fx::from_cm(200)));
        assert!(all().any(|e| (e.pos - at).x < Fx::from_cm(-200)));
        let ahead = members(&w, tank).next().unwrap().facing;
        assert!(all().any(|e| (e.pos - at).dot(ahead) < Fx::from_cm(-200)));
        // And they stay there.
        let before: Vec<_> = all().map(|e| e.pos).collect();
        run(&mut w, 200);
        let after = units.iter().flat_map(|&u| members(&w, u));
        for (e, before) in after.zip(before) {
            assert!((e.pos - before).length() < Fx::from_cm(50));
        }
    }

    #[test]
    fn many_of_them_stand_in_several_rings() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let at = |i: i32| [2_000 + 1_200 * i, 9_000];
        let mut units: Vec<_> = (0..7).map(|i| spawn(&mut w, 0, "squad", at(i))).collect();
        units.push(spawn(&mut w, 0, "truck", at(7)));
        assert!(guard(&mut w, &units, tank));
        run(&mut w, 700);
        assert!(all_stand(&w, &units));
        assert!(furthest(&w, &units, tank) < 1_600);
        assert!(!in_front(&w, &units, tank));
        // The truck is outside, where it is in nobody's way.
        assert!(furthest(&w, &units[..7], tank) < furthest(&w, &units[7..], tank));
    }

    #[test]
    fn they_go_where_it_goes_and_stay_beside_it() {
        let mut w = peace();
        let gunners = spawn(&mut w, 0, "gunners", [6_400, 2_500]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_500]);
        guard(&mut w, &[squad], gunners);
        run(&mut w, 200);
        give(&mut w, gunners, [6_400, 11_000], false);
        let mut late = 0;
        while !w.unit_is_idle(gunners) {
            w.step();
            late = late.max(furthest(&w, &[squad], gunners));
        }
        assert!(late < 1_300, "{late}");
        run(&mut w, 200);
        assert!(all_stand(&w, &[squad]));
        assert!(furthest(&w, &[squad], gunners) < 900);
    }

    #[test]
    fn those_who_are_faster_do_not_run_ahead() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", [6_400, 2_500]);
        let truck = spawn(&mut w, 0, "truck", [6_400, 1_200]);
        guard(&mut w, &[truck], squad);
        run(&mut w, 200);
        give(&mut w, squad, [6_400, 11_000], false);
        run(&mut w, 60);
        while !w.unit_is_idle(squad) {
            w.step();
            let far = furthest(&w, &[truck], squad);
            assert!(far < 1_200, "{far} at {}", w.tick());
        }
    }

    #[test]
    fn they_catch_up_with_a_tank_that_is_faster() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", [6_400, 1_500]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 900]);
        guard(&mut w, &[squad], tank);
        run(&mut w, 100);
        give(&mut w, tank, [6_400, 11_500], false);
        until(&mut w, 600, |w| w.unit_is_idle(tank));
        // 100 m at 4 m/s instead of 5.
        until(&mut w, 200, |w| furthest(w, &[squad], tank) < 900);
        run(&mut w, 100);
        assert!(all_stand(&w, &[squad]) && !in_front(&w, &[squad], tank));
    }

    #[test]
    fn they_come_from_far_away_and_round_obstacles() {
        let mut terrain = Terrain::flat(128);
        for x in 20..110 {
            for z in 60..62 {
                terrain.build_wall(x, z, 500);
            }
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        let tank = spawn(&mut w, 0, "tank", [6_400, 9_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 4_000]);
        guard(&mut w, &[squad], tank);
        until(&mut w, 900, |w| furthest(w, &[squad], tank) < 900);
        // It goes back round the same way, and so do they.
        give(&mut w, tank, [6_400, 4_000], false);
        run(&mut w, 1_100);
        assert!(w.unit_is_idle(tank));
        assert!(furthest(&w, &[squad], tank) < 900);
    }

    #[test]
    fn where_they_cannot_get_to_they_wait_as_near_as_they_get() {
        let mut terrain = Terrain::flat(128);
        for z in 0..128 {
            for x in 60..62 {
                terrain.build_wall(x, z, 500);
            }
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        w.declare_truce();
        let tank = spawn(&mut w, 0, "tank", [8_000, 6_000]);
        let squad = spawn(&mut w, 0, "squad", [2_000, 6_000]);
        guard(&mut w, &[squad], tank);
        run(&mut w, 400);
        assert!(!w.unit_is_idle(squad));
        for e in members(&w, squad) {
            assert!((5_000..6_000).contains(&e.pos.x.to_cm()), "{:?}", e.pos);
        }
        give(&mut w, tank, [8_000, 10_000], false);
        run(&mut w, 600);
        for e in members(&w, squad) {
            let [x, z] = e.pos.to_cm();
            assert!((5_000..6_000).contains(&x), "{x}");
            assert!((9_000..11_000).contains(&z), "{z}");
        }
    }

    #[test]
    fn they_go_on_to_it_as_soon_as_there_is_a_way() {
        let mut w = peace();
        // They are in a yard with a wall around it.
        for i in 0..12 {
            for (x, z) in [(20 + i, 30), (20 + i, 41), (20, 30 + i), (31, 30 + i)] {
                w.terrain.build_wall(x, z, 500);
            }
        }
        let squad = spawn(&mut w, 0, "squad", [2_600, 3_600]);
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        assert!(guard(&mut w, &[squad], tank));
        run(&mut w, 200);
        assert!(!w.unit_is_idle(squad) && all_stand(&w, &[squad]));
        assert!(furthest(&w, &[squad], tank) > 3_000);
        for z in 34..38 {
            w.terrain.ruin(31, z, 0);
        }
        until(&mut w, 600, |w| furthest(w, &[squad], tank) < 900);
    }

    #[test]
    fn they_fight_from_beside_it_and_do_not_go_after_anybody() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "assault_gun", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_600]);
        guard(&mut w, &[squad], tank);
        run(&mut w, 200);
        let enemy = spawn(&mut w, 1, "sappers", [6_400, 11_000]);
        let mut fired = false;
        for _ in 0..300 {
            w.step();
            fired |= members(&w, squad).any(|e| e.target.is_some());
            assert!(furthest(&w, &[squad], tank) < 1_000);
        }
        assert!(fired);
        w.kill(enemy);
        run(&mut w, 100);
        assert!(all_stand(&w, &[squad]) && furthest(&w, &[squad], tank) < 1_000);
    }

    #[test]
    fn those_who_charge_come_back_after_a_fight() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "truck", MIDDLE);
        let pack = spawn(&mut w, 0, "beasts", [6_400, 5_600]);
        guard(&mut w, &[pack], tank);
        run(&mut w, 200);
        assert!(all_stand(&w, &[pack]));
        let enemy = spawn(&mut w, 1, "sappers", [6_400, 7_900]);
        until(&mut w, 200, |w| alive(w, enemy) == 0);
        run(&mut w, 200);
        assert!(all_stand(&w, &[pack]));
        assert!(furthest(&w, &[pack], tank) < 1_000);
        // Nobody runs after one who is no danger to it.
        spawn(&mut w, 1, "sappers", [6_400, 9_000]);
        run(&mut w, 60);
        assert!(furthest(&w, &[pack], tank) < 1_000);
    }

    #[test]
    fn they_shoot_at_what_is_close_to_it_first() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "assault_gun", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_600]);
        let near = spawn(&mut w, 1, "beasts", [6_400, 7_200]);
        // In the open and closer to them.
        let other = spawn(&mut w, 1, "sappers", [6_400, 4_300]);
        let choice = |w: &World| {
            let me = members(w, squad).next().unwrap();
            w.choose_target(me).map(|t| w.entities()[t].unit)
        };
        assert_eq!(choice(&w), Some(other));
        guard(&mut w, &[squad], tank);
        assert_eq!(choice(&w), Some(near));
    }

    #[test]
    fn they_shoot_at_who_aims_at_it_before_others_like_that() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 6_900]);
        let idle = spawn(&mut w, 1, "squad", [4_900, 10_400]);
        let hunts = spawn(&mut w, 1, "squad", [7_900, 10_600]);
        let aims_at = members(&w, tank).next().unwrap().id;
        let hunter = w.units()[usize::from(hunts.0)].members[0];
        let hunter = w.index_of(hunter);
        w.entities[hunter].target = Some(aims_at);
        let choice = |w: &World| {
            let me = members(w, squad).next().unwrap();
            w.choose_target(me).map(|t| w.entities()[t].unit)
        };
        assert_eq!(choice(&w), Some(idle));
        guard(&mut w, &[squad], tank);
        assert_eq!(choice(&w), Some(hunts));
    }

    #[test]
    fn when_it_is_dead_they_stand_where_they_are() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", [6_400, 2_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_200]);
        guard(&mut w, &[squad], tank);
        give(&mut w, tank, [6_400, 11_000], false);
        run(&mut w, 200);
        assert!(!w.unit_is_idle(squad));
        w.kill(tank);
        w.step();
        assert!(w.unit_is_idle(squad));
        w.step();
        let at = middle(&w, squad);
        run(&mut w, 100);
        assert!((middle(&w, squad) - at).length() < Fx::from_int(2));
        assert!(w.escorts.0.is_none());
    }

    #[test]
    fn after_that_they_do_what_they_were_told_to_do_next() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", [6_400, 2_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_200]);
        go(&mut w, 0, squad, [6_400, 1_600], false);
        assert!(tell_to_guard(&mut w, &[squad], tank, true));
        let later = Action::Move {
            units: vec![squad],
            to_cm: [2_000, 2_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &later));
        run(&mut w, 300);
        assert!(furthest(&w, &[squad], tank) < 900);
        w.kill(tank);
        run(&mut w, 300);
        let there = Vec2::from_cm([2_000, 2_000]);
        assert!((middle(&w, squad) - there).length() < Fx::from_int(3));
    }

    #[test]
    fn stop_and_any_other_order_end_it() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", [6_400, 2_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_200]);
        guard(&mut w, &[squad], tank);
        stop(&mut w, squad);
        run(&mut w, 2);
        assert!(w.escorts.0.is_none());
        give(&mut w, tank, [6_400, 9_000], false);
        run(&mut w, 300);
        assert!(furthest(&w, &[squad], tank) > 5_000);
        guard(&mut w, &[squad], tank);
        go(&mut w, 0, squad, [2_000, 2_000], false);
        run(&mut w, 400);
        assert!(w.unit_is_idle(squad));
        assert!(furthest(&w, &[squad], tank) > 5_000);
    }

    #[test]
    fn only_others_of_the_same_side_can_be_guarded() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_600]);
        let enemy = spawn(&mut w, 1, "squad", [6_400, 9_000]);
        assert!(!guard(&mut w, &[squad], enemy));
        assert!(!guard(&mut w, &[squad], squad));
        assert!(!guard(&mut w, &[squad], UnitId(77)));
        assert!(!guard(&mut w, &[enemy], tank));
        assert!(w.unit_is_idle(squad));
        // Among several, only the others do it.
        assert!(guard(&mut w, &[tank, squad], tank));
        assert!(w.unit_is_idle(tank) && !w.unit_is_idle(squad));
        w.kill(tank);
        w.step();
        assert!(!guard(&mut w, &[squad], tank));
    }

    #[test]
    fn those_who_guard_each_other_meet_and_then_stand_still() {
        let mut w = peace();
        let kinds = ["squad", "sappers", "gunners"];
        let at = [[3_000, 3_000], [9_000, 3_000], [6_000, 8_000]];
        for count in [2, 3] {
            let units: Vec<_> = (0..count)
                .map(|i| spawn(&mut w, 0, kinds[i], at[i]))
                .collect();
            for i in 0..count {
                assert!(guard(&mut w, &[units[i]], units[(i + 1) % count]));
            }
            run(&mut w, 500);
            for i in 0..count {
                let away = middle(&w, units[i]) - middle(&w, units[(i + 1) % count]);
                assert!(
                    away.length() < Fx::from_int(16),
                    "{}",
                    away.length().to_cm()
                );
            }
            let before: Vec<_> = units.iter().map(|&u| middle(&w, u)).collect();
            run(&mut w, 200);
            for (&u, before) in units.iter().zip(before) {
                assert!((middle(&w, u) - before).length() < Fx::from_cm(60));
            }
            // An order for one of them takes the others along.
            give(&mut w, units[0], [10_000, 11_000], false);
            run(&mut w, 700);
            for &u in &units[1..] {
                let away = middle(&w, u) - middle(&w, units[0]);
                assert!(away.length() < Fx::from_int(16));
            }
            for u in units {
                w.kill(u);
            }
        }
    }

    #[test]
    fn two_who_guard_a_third_do_not_chase_it_when_it_guards_one_of_them() {
        let mut w = peace();
        let third = spawn(&mut w, 0, "gunners", MIDDLE);
        let at = [
            [4_400, 6_400],
            [8_400, 6_400],
            [6_400, 8_400],
            [6_400, 4_400],
        ];
        let units = at.map(|at| spawn(&mut w, 0, "squad", at));
        assert!(guard(&mut w, &units, third));
        assert!(guard(&mut w, &[third], units[0]));
        run(&mut w, 400);
        let before = middle(&w, third);
        run(&mut w, 600);
        let far = (middle(&w, third) - before).length().to_cm();
        assert!(far < 100, "it wandered {far} cm");
    }

    #[test]
    fn whoever_guards_can_be_guarded() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", [6_400, 2_000]);
        let one = spawn(&mut w, 0, "squad", [6_400, 1_200]);
        let two = spawn(&mut w, 0, "sappers", [5_400, 1_200]);
        guard(&mut w, &[one], tank);
        guard(&mut w, &[two], one);
        give(&mut w, tank, [6_400, 9_000], false);
        run(&mut w, 700);
        assert!(all_stand(&w, &[one, two]));
        assert!(furthest(&w, &[one], tank) < 900);
        assert!(furthest(&w, &[two], one) < 1_600);
    }

    #[test]
    fn they_go_along_on_a_patrol() {
        let mut w = peace();
        let ward = spawn(&mut w, 0, "gunners", [6_400, 2_000]);
        let squad = spawn(&mut w, 0, "squad", [6_400, 1_200]);
        guard(&mut w, &[squad], ward);
        let action = Action::Patrol {
            units: vec![ward],
            to_cm: [6_400, 7_000],
            queue: false,
            together: true,
        };
        assert!(w.apply(PlayerId(0), &action));
        run(&mut w, 100);
        for _ in 0..1_200 {
            w.step();
            assert!(furthest(&w, &[squad], ward) < 1_500, "at {}", w.tick());
        }
    }

    #[test]
    fn they_stand_around_a_hut_but_not_in_front_of_its_ports() {
        let mut w = peace();
        let house = hut(&mut w, MIDDLE);
        let inside = spawn(&mut w, 0, "gunners", [6_400, 7_200]);
        assert!(enter(&mut w, 0, inside, house));
        run(&mut w, 200);
        let squad = spawn(&mut w, 0, "squad", [6_400, 8_400]);
        assert!(guard(&mut w, &[squad], inside));
        run(&mut w, 300);
        assert!(all_stand(&w, &[squad]));
        assert!(furthest(&w, &[squad], inside) < 1_200);
        let house = w.structure(house).unwrap();
        let kind = w.data().structure(house.kind);
        for e in members(&w, squad) {
            for port in 0..kind.room() {
                let (from, faces) = house.site.port(kind, port);
                assert!(!kind.in_arc(faces, e.pos - from), "{:?}", e.pos);
            }
        }
    }

    #[test]
    fn those_inside_a_hut_come_out_to_guard_somebody() {
        let mut w = peace();
        let house = hut(&mut w, MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 7_200]);
        assert!(enter(&mut w, 0, squad, house));
        run(&mut w, 200);
        let tank = spawn(&mut w, 0, "tank", [9_000, 9_000]);
        assert!(guard(&mut w, &[squad], tank));
        run(&mut w, 400);
        assert!(all_stand(&w, &[squad]));
        assert!(furthest(&w, &[squad], tank) < 900);
    }

    #[test]
    fn nobody_stands_in_front_of_the_gun_of_those_they_guard() {
        for way in [[0, 3_000], [3_000, 1_000], [-2_000, -2_500]] {
            let mut w = field();
            let gunners = spawn(&mut w, 0, "gunners", MIDDLE);
            let squad = spawn(&mut w, 0, "squad", [6_400, 5_000]);
            let more = spawn(&mut w, 0, "squad", [5_000, 6_400]);
            assert!(guard(&mut w, &[squad, more], gunners));
            run(&mut w, 200);
            let enemy = [MIDDLE[0] + way[0], MIDDLE[1] + way[1]];
            let enemy = spawn(&mut w, 1, "tank", enemy);
            let i = w.index_of(w.units()[usize::from(enemy.0)].members[0]);
            // It is there to be aimed at.
            w.entities[i].weapon = None;
            let i = w.index_of(w.units()[usize::from(gunners.0)].members[0]);
            // The rifles in the team do nothing to it, and neither does the gun.
            // So it is told where to look.
            let to_cm = middle(&w, gunners).to_cm();
            let look = Action::Move {
                units: vec![gunners],
                to_cm,
                queue: false,
                attack: false,
                towards_cm: Some([to_cm[0] + way[0], to_cm[1] + way[1]]),
                together: false,
            };
            assert!(w.apply(PlayerId(0), &look));
            until(&mut w, 300, |w| w.entities()[i].set_up == READY);
            run(&mut w, 200);
            let gun = &w.entities()[i];
            let weapon = w.weapon_of(gun).unwrap();
            let guards = members(&w, squad).chain(members(&w, more));
            for e in guards {
                let to = e.pos - gun.pos;
                let clear = !weapon.covers(gun.aim, to);
                assert!(clear, "{way:?}: {:?} is in the way", to.to_cm());
            }
            assert!(all_stand(&w, &[squad, more]));
        }
    }

    /// The gunner of a team, and what goes along with it.
    fn gunner_and_mule(w: &World, team: UnitId) -> [&Entity; 2] {
        let mut all = members(w, team);
        [all.next().unwrap(), all.last().unwrap()]
    }

    /// Whether somebody of these stands right in front of the gun of a team.
    fn before_the_gun(w: &World, units: &[UnitId], team: UnitId) -> bool {
        let [gun, _] = gunner_and_mule(w, team);
        let mut all = units.iter().flat_map(|&u| members(w, u));
        all.any(|e| {
            let to = e.pos - gun.pos;
            let (along, side) = (to.dot(gun.aim).to_cm(), to.dot(gun.aim.right()).to_cm());
            gun.set_up > 0 && (1..400).contains(&along) && side.abs() < 65
        })
    }

    #[test]
    fn a_companion_stays_with_the_gunner_and_takes_no_post() {
        for others in [0, 1, 3] {
            let mut w = field();
            let tank = spawn(&mut w, 0, "tank", MIDDLE);
            let team = spawn(&mut w, 0, "team", [6_400, 9_000]);
            let mut units = vec![team];
            units
                .extend((0..others).map(|i| spawn(&mut w, 0, "squad", [5_000 + 1_000 * i, 4_000])));
            assert!(guard(&mut w, &units, tank));
            run(&mut w, 400);
            assert!(all_stand(&w, &units));
            assert!(!in_front(&w, &units, tank));
            let [gunner, mule] = gunner_and_mule(&w, team);
            assert_eq!(gunner.set_up, READY);
            let away = (gunner.pos - mule.pos).length().to_cm();
            assert!(away < 300, "with {others} more: {away}");
            // Its body is wider than that of a soldier.
            let far = (mule.pos - middle(&w, tank)).length().to_cm();
            assert!(far > 200 + 45 + 40, "with {others} more: {far}");
            assert!(!before_the_gun(&w, &[team], team), "with {others} more");
        }
    }

    /// The nearest place beside the gun is right in front of the tank here.
    #[test]
    fn whoever_steps_aside_for_their_own_gun_keeps_out_of_the_way_of_the_tank() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let team = spawn(&mut w, 0, "team", [6_400, 7_200]);
        assert!(guard(&mut w, &[team], tank));
        run(&mut w, 200);
        let first = w.index_of(w.units()[usize::from(team.0)].members[0]);
        for (k, [x, z]) in [[-400, -150], [-380, -330], [-540, -20]]
            .into_iter()
            .enumerate()
        {
            let at = Vec2::from_cm([MIDDLE[0] + x, MIDDLE[1] + z]);
            (w.entities[first + k].pos, w.entities[first + k].spot) = (at, Some(at));
        }
        // In the north, like all that the tank looks at.
        spawn(&mut w, 1, "truck", [6_000, 2_500]);
        assert!(before_the_gun(&w, &[team], team));
        assert!(!in_front(&w, &[team], tank));
        run(&mut w, 200);
        assert!(!before_the_gun(&w, &[team], team));
        assert!(!in_front(&w, &[team], tank));
    }

    #[test]
    fn on_the_way_a_companion_goes_along_with_its_people() {
        let mut w = peace();
        let squad = spawn(&mut w, 0, "squad", [6_400, 2_500]);
        let team = spawn(&mut w, 0, "team", [6_400, 1_500]);
        let more = spawn(&mut w, 0, "squad", [5_400, 1_500]);
        guard(&mut w, &[team, more], squad);
        run(&mut w, 200);
        give(&mut w, squad, [6_400, 11_000], false);
        run(&mut w, 60);
        while !w.unit_is_idle(squad) {
            w.step();
            let [gunner, mule] = gunner_and_mule(&w, team);
            let to = mule.pos - gunner.pos;
            assert!(to.length().to_cm() < 400, "{:?} at {}", to.to_cm(), w.tick);
            assert!(furthest(&w, &[team], squad) < 1_300);
        }
    }

    #[test]
    fn those_who_guard_a_team_leave_room_for_its_companion() {
        for way in [[0, 3_000], [3_000, 1_000], [-2_000, -2_500]] {
            let mut w = field();
            let team = spawn(&mut w, 0, "team", MIDDLE);
            let one = spawn(&mut w, 0, "squad", [6_400, 5_000]);
            let two = spawn(&mut w, 0, "squad", [5_000, 6_400]);
            let to_cm = [7_000, 7_000];
            let look = Action::Move {
                units: vec![team],
                to_cm,
                queue: false,
                attack: false,
                towards_cm: Some([to_cm[0] + way[0], to_cm[1] + way[1]]),
                together: false,
            };
            assert!(w.apply(PlayerId(0), &look));
            run(&mut w, 200);
            assert!(guard(&mut w, &[one, two], team));
            let alone: Vec<Vec2> = members(&w, team).map(|e| e.pos).collect();
            for _ in 0..400 {
                w.step();
                // They do not push it about on their way either.
                for (e, before) in members(&w, team).zip(&alone) {
                    let pushed = (e.pos - *before).length().to_cm();
                    assert!(pushed < 60, "{way:?}: by {pushed} at {}", w.tick);
                }
            }
            assert!(all_stand(&w, &[team, one, two]));
            assert!(!before_the_gun(&w, &[team, one, two], team), "{way:?}");
            // Everybody is around the two people, and the companion is among them.
            let [gunner, mule] = gunner_and_mule(&w, team);
            assert!((mule.pos - gunner.pos).length().to_cm() < 350);
            for e in members(&w, one).chain(members(&w, two)) {
                assert!((e.pos - mule.pos).length().to_cm() > 45 + 35 + 40);
            }
            assert!(furthest(&w, &[one, two], team) < 900);
        }
    }

    /// Wherever its companion has got to.
    #[test]
    fn those_who_guard_a_team_stand_around_its_people() {
        let mut w = peace();
        let team = spawn(&mut w, 0, "team", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_000]);
        run(&mut w, 40);
        let i = w.entities.iter().rposition(|e| e.unit == team).unwrap();
        let far = Vec2::from_cm([6_400, 9_400]);
        (w.entities[i].pos, w.entities[i].spot) = (far, None);
        assert!(guard(&mut w, &[squad], team));
        run(&mut w, 300);
        let at = members(&w, team).next().unwrap().pos;
        for e in members(&w, squad) {
            let away = (e.pos - at).length().to_cm();
            assert!(away < 700, "{away}");
        }
    }

    #[test]
    fn beside_a_unit_in_a_trench_they_stand_in_it_too() {
        let dug = |w: &World, e: &Entity| {
            let [x, z] = e.pos.to_cm().map(|cm| (cm / 100) as usize);
            w.terrain().original_cm(x, z) - w.terrain().height_cm(x, z) > 60
        };
        let mut terrain = Terrain::flat(128);
        terrain.dig_trench(&[[5_000, 6_400], [7_800, 6_400]]);
        let mut w = World::new(GameData::from_json(DATA).unwrap(), terrain, 1);
        let one = spawn(&mut w, 0, "gunners", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 7_600]);
        run(&mut w, 40);
        assert!(guard(&mut w, &[squad], one));
        run(&mut w, 300);
        let inside = members(&w, squad).filter(|e| dug(&w, e)).count();
        assert!(inside >= 3, "{inside} of 4");
        assert!(furthest(&w, &[squad], one) < 1_000);
    }

    #[test]
    fn a_gun_is_set_up_beside_it_and_packed_when_it_leaves() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_400, 3_000]);
        let gunners = spawn(&mut w, 0, "gunners", [6_400, 2_000]);
        guard(&mut w, &[gunners], tank);
        let gun = |w: &World| members(w, gunners).next().unwrap().set_up;
        until(&mut w, 300, |w| gun(w) == READY);
        give(&mut w, tank, [6_400, 9_000], false);
        until(&mut w, 120, |w| gun(w) == 0);
        until(&mut w, 600, |w| {
            gun(w) == READY && furthest(w, &[gunners], tank) < 1_000
        });
    }

    #[test]
    fn engineers_do_no_other_work_meanwhile() {
        let mut w = peace();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let sappers = spawn(&mut w, 0, "sappers", [6_400, 5_400]);
        let dig = |line_cm: Vec<[i32; 2]>| Action::Dig {
            units: vec![sappers],
            line_cm,
            queue: false,
        };
        let first = dig(vec![[4_000, 4_000], [4_600, 4_000]]);
        assert!(w.apply(PlayerId(0), &first));
        assert!(w.apply(PlayerId(0), &dig(vec![[4_000, 5_000], [4_600, 5_000]])));
        guard(&mut w, &[sappers], tank);
        run(&mut w, 400);
        assert!(furthest(&w, &[sappers], tank) < 900);
        assert!(!w.units()[usize::from(sappers.0)].orders.is_empty());
    }

    #[test]
    fn places_are_not_looked_for_again_while_nothing_changes() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", MIDDLE);
        let squad = spawn(&mut w, 0, "squad", [6_400, 5_400]);
        guard(&mut w, &[squad], tank);
        run(&mut w, 300);
        let placed = w.escorts.0.as_ref().unwrap()[0].placed;
        run(&mut w, 400);
        assert_eq!(w.escorts.0.as_ref().unwrap()[0].placed, placed);
        // A step or two is no reason either.
        give(&mut w, tank, [6_400, 6_500], false);
        run(&mut w, 100);
        assert_eq!(w.escorts.0.as_ref().unwrap()[0].placed, placed);
    }
}
