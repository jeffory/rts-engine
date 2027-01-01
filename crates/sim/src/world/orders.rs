//! Turning a player's order into a route and a place for every member.

use super::rests::Edge;
use super::tactics::{POST_REACH, Seeker};
use super::{EntityId, Front, Landscape, Order, UnitId, World};
use crate::command::PlayerId;
use crate::crowd::{Circle, Crowd};
use crate::data::UnitKindId;
use crate::flow::FieldKey;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::nav::{Cell, NavGrid};
use crate::rng::Rng;
use crate::structure::StructureKindId;
use crate::trench::percent_dug;
use alloc::borrow::Cow;
use alloc::vec::Vec;
use core::cmp::Reverse;

/// Space between units of a group, on top of their own size.
const UNIT_GAP_CM: i32 = 150;
/// Units side by side in one row, if they were told which way to look.
const MOST_ABREAST: usize = 8;
/// Members of one unit side by side in one rank, in the same case.
const MOST_IN_RANK: usize = 5;
/// How far from its ideal place someone may be put when that is taken or blocked.
const PLACE_REACH: i32 = 14;

/// Where a unit takes up position.
pub(super) struct Spot {
    pub centre: Vec2,
    /// Where danger is expected. Always of length 1.
    pub ahead: Vec2,
    /// In ranks across the way ahead, and not in a block.
    pub ranks: bool,
    /// Where the route there ends.
    pub end: Vec2,
}

/// Those who are given places together.
pub(super) struct Party {
    /// Nothing if they are not on the map yet.
    pub unit: Option<usize>,
    pub id: UnitId,
    pub kind: UnitKindId,
    pub people: usize,
    pub companion: Option<UnitKindId>,
}

/// What someone would find in a place that they could be sent to.
pub struct Offer {
    pub who: EntityId,
    pub at: Vec2,
    /// In percent. Nothing for those who do not use cover.
    pub protection: Option<i32>,
    /// Which way their gun would be set up, if it has an arc.
    pub gun: Option<Vec2>,
    /// Whether it would rest on an edge there.
    pub rests: bool,
}

impl World {
    /// Sends units to a point as one group. They keep their arrangement: those
    /// in front stay in front, those on the left stay on the left. Told which
    /// way to look, they stand side by side.
    pub(super) fn order_move(
        &mut self,
        units: &[usize],
        to: Vec2,
        facing: Option<Vec2>,
        queue: bool,
        attack: bool,
        together: bool,
    ) {
        let mut units = units.to_vec();
        if queue && !together {
            units.retain(|&i| !self.goes_alone(i, to, attack));
        }
        let group = self.new_group(&units, together);
        self.send_to(&units, to, facing, queue, attack, group);
    }

    /// Sends units who already have the number of their group, or none.
    pub(super) fn send_to(
        &mut self,
        units: &[usize],
        to: Vec2,
        facing: Option<Vec2>,
        queue: bool,
        attack: bool,
        group: Added<u32>,
    ) {
        let offsets = self.formation(units, to, facing, |i| self.position(i, queue));
        self.give(units, queue, |i| Order::Move {
            to,
            offset: offsets[i],
            attack,
            facing: Added(facing),
            group,
            patrol: Added(None),
        });
    }

    /// Whoever is told once more to go where its last order takes it only
    /// leaves the group that it was to go there with. Returns whether that is
    /// so.
    fn goes_alone(&mut self, unit: usize, there: Vec2, fights: bool) -> bool {
        match self.units[unit].orders.back_mut() {
            Some(Order::Move {
                to,
                attack,
                group,
                patrol: Added(None),
                ..
            }) if *to == there && *attack == fights && group.0.is_some() => {
                *group = Added(None);
                true
            }
            _ => false,
        }
    }

    /// Each unit's place in a group that is sent somewhere, by unit index. `at`
    /// says where each of them comes from. Whoever leads gets one in the first row.
    pub(super) fn formation(
        &self,
        units: &[usize],
        to: Vec2,
        facing: Option<Vec2>,
        at: impl Fn(usize) -> Vec2 + Copy,
    ) -> Vec<Vec2> {
        let from = self.middle_of(units, at);
        let ahead = facing.unwrap_or_else(|| heading(from, to));
        let side = ahead.right();
        let mut sorted: Vec<(Fx, usize)> = units
            .iter()
            .map(|&i| ((at(i) - from).dot(ahead), i))
            .collect();
        let leads = |i: usize| self.data.unit(self.units[i].kind).leads.0;
        sorted.sort_by_key(|&(forward, i)| (Reverse(leads(i)), Reverse(forward), i));

        let columns = match facing {
            Some(_) => abreast(units.len(), MOST_ABREAST),
            None => block_width(units.len()),
        };
        let width = |&i: &usize| self.width(self.units[i].kind, facing.is_some());
        let widest = units.iter().map(width).max();
        let gap = widest.unwrap_or(Fx::ZERO) + Fx::from_cm(UNIT_GAP_CM);
        let rows = units.len().div_ceil(columns);
        let mut offsets = alloc::vec![Vec2::ZERO; self.units.len()];
        for (row, units) in sorted.chunks(columns).enumerate() {
            let mut units: Vec<(Fx, usize)> = units
                .iter()
                .map(|&(_, i)| ((at(i) - from).dot(side), i))
                .collect();
            units.sort();
            for (column, &(_, i)) in units.iter().enumerate() {
                offsets[i] =
                    side * centred(column, units.len(), gap) + -ahead * centred(row, rows, gap);
            }
        }
        offsets
    }

    /// Where the members of these units would take up position if they were sent
    /// somewhere, and what they would find there.
    pub fn preview_move(
        &self,
        player: PlayerId,
        ids: &[UnitId],
        to: Vec2,
        facing: Option<Vec2>,
        queue: bool,
    ) -> Vec<Offer> {
        let units = self.obeying(player, ids);
        let to = self.clamp_to_map(to);
        let offsets = self.formation(&units, to, facing, |i| self.position(i, queue));
        let mut claims = Vec::new();
        let mut hubs = Vec::new();
        let mut preview = Vec::new();
        for &i in &units {
            // Bringing the regions up to date would change the state.
            let mut grid = Cow::Borrowed(self.grid(&self.units[i]));
            if grid.regions_outdated() {
                grid.to_mut().refresh_regions();
            }
            let Some((route, middle)) = self.route_to(&grid, i, to, &mut hubs) else {
                continue;
            };
            let end = grid.centre(route.1);
            let ahead = facing.unwrap_or_else(|| heading(self.position(i, queue), middle));
            let spot = Spot {
                centre: middle + offsets[i],
                ahead,
                ranks: facing.is_some(),
                end,
            };
            let dangers = self.dangers(Some(i), spot.centre, ahead);
            let told = facing.is_some();
            let claims = self.claims_of(player, &units, self.units[i].kind, &mut claims);
            let places = self.places(&self.party(i), &spot, claims);
            let first = places
                .first()
                .map(|&at| self.expected(Some(i), at, ahead, told));
            for (who, at) in self.share_out(i, &places, first) {
                let me = &self.entities[who];
                let covered = self.data.unit(self.kind_of(me)).uses_cover;
                let front = self.expected(Some(i), at, ahead, told);
                let gun = self.weapon_of(me).filter(|w| w.has_arc());
                let edge = gun
                    .and_then(|w| w.rest)
                    .and_then(|_| self.rest_at(at, front));
                preview.push(Offer {
                    who: me.id,
                    at,
                    protection: covered.then(|| self.protection_at(at, &dangers)),
                    gun: gun.map(|_| edge.unwrap_or(front)),
                    rests: edge.is_some(),
                });
            }
        }
        preview
    }

    /// The route that takes a unit to a point, or as near as it can get, and
    /// the point that it really leads to.
    pub(super) fn route_to(
        &self,
        grid: &NavGrid,
        unit: usize,
        to: Vec2,
        hubs: &mut Vec<(FieldKey, u32, Vec2)>,
    ) -> Option<(FieldKey, Vec2)> {
        let class = self.grid_id(self.units[unit].owner, self.units[unit].kind);
        let region = grid.region_near(self.position(unit, false))?;
        // Units of a group nearly always share these.
        let known = hubs
            .iter()
            .find(|(key, r, target)| (key.0, *r, *target) == (class, region, to));
        let hub = match known {
            Some((key, ..)) => key.1,
            None => {
                let reachable = |c: Cell| grid.fits(c) && grid.region(c) == region;
                let hub = grid.nearest(to, i32::MAX, reachable)?;
                hubs.push(((class, hub), region, to));
                hub
            }
        };
        let diverted = hub != grid.cell_at(to);
        Some(((class, hub), if diverted { grid.centre(hub) } else { to }))
    }

    /// Gives each unit an order, after those it has or in their place.
    pub(super) fn give(&mut self, units: &[usize], queue: bool, order: impl Fn(usize) -> Order) {
        for &i in units {
            let was_alone = self.break_off(i);
            let unit = &mut self.units[i];
            if !queue || was_alone {
                unit.orders.clear();
                unit.forget_dig();
            }
            unit.orders.push_back(order(i));
        }
        let starting: Vec<usize> = units
            .iter()
            .copied()
            .filter(|&i| self.units[i].orders.len() == 1)
            .collect();
        for &i in &starting {
            self.begin_errand(i);
        }
        self.begin_orders(&starting);
    }

    /// Whether a unit does what it was told to from where it is.
    fn stays_put(&self, unit: usize) -> bool {
        match self.units[unit].orders.front() {
            None | Some(Order::FireAt { .. } | Order::Throw { .. }) => true,
            Some(Order::Attack { .. }) => self.garrisoned(unit).is_some(),
            _ => false,
        }
    }

    /// Gives every member of these units a place for their current order.
    /// Without an order they stop where they are.
    pub(super) fn begin_orders(&mut self, units: &[usize]) {
        for &i in units {
            let unit = &mut self.units[i];
            (unit.route, unit.diverted) = (None, false);
            (unit.halted, unit.quiet) = (false, 0);
            (unit.assault, unit.met) = (Added(None), Added(None));
            unit.waiting = false;
            // Without another order they go on looking the way they were told.
            if let Some(order) = unit.orders.front() {
                // Whoever stays where they are goes on looking that way too.
                if !matches!(order, Order::FireAt { .. } | Order::Throw { .. }) {
                    unit.front = Added(Front::of(order));
                }
            }
            for m in 0..self.units[i].members.len() {
                let e = self.index_of(self.units[i].members[m]);
                self.entities[e].head_for(None);
                self.entities[e].task = None;
            }
            if !self.stays_put(i) {
                self.forget_those_behind(i);
            }
        }
        if units.iter().all(|&i| self.units[i].orders.is_empty()) {
            return;
        }
        // Orders of several players can begin at once.
        let mut claims = Vec::new();
        let mut hubs = Vec::new();
        for &i in units {
            let Some(order) = self.units[i].orders.front().cloned() else {
                continue;
            };
            if let Order::FireAt { .. } = order {
                self.stop_to_fire(i);
                continue;
            }
            if let Order::Throw { .. } = order {
                self.stop_to_throw(i);
                continue;
            }
            self.refresh_grid(i);
            let falls_back = matches!(order, Order::FallBack { .. });
            let start = match order {
                Order::Dig { .. } => self.begin_digging(i),
                _ => self.position(i, false),
            };
            let grid = self.grid(&self.units[i]);
            let (mut waits, mut looks) = (false, false);
            let (to, offset) = match order {
                Order::Move { to, offset, .. } | Order::FallBack { to, offset, .. } => (to, offset),
                Order::FireAt { .. } | Order::Guard { .. } | Order::Throw { .. } => continue,
                // Those inside fight from there.
                Order::Attack { .. } if self.garrisoned(i).is_some() => continue,
                Order::Attack { target } => {
                    let owner = self.units[i].owner;
                    let Some(at) = self.known_place(owner, target) else {
                        continue;
                    };
                    let seen = self.sees_unit(owner, target);
                    let wall = seen.then(|| self.way_in(target, start)).flatten();
                    let door = self.door_to_clear(i, target);
                    (door.or(wall).unwrap_or(at), Vec2::ZERO)
                }
                Order::Mend { target, .. } => match self.place_of(target) {
                    Some(at) => (at, Vec2::ZERO),
                    None => continue,
                },
                Order::Raze { structure, .. } => match self.way_to_raze(i, structure, start) {
                    Some((at, _)) => (at, Vec2::ZERO),
                    None => continue,
                },
                Order::Pass { .. } => match self.goes_down_at(i) {
                    Some(at) => (at, Vec2::ZERO),
                    None => continue,
                },
                Order::Build { .. } if let Some(at) = self.goes_down_at(i) => (at, Vec2::ZERO),
                Order::Build { structure, .. } | Order::Enter { structure, .. } => {
                    let Some(s) = self.structure_or_ruin(structure) else {
                        continue;
                    };
                    let kind = self.data.structure(s.kind);
                    let door = s.site.door(kind);
                    let at = match door.filter(|_| matches!(order, Order::Enter { .. })) {
                        Some((door, _)) => door,
                        None => s.site.edge(kind, start, Fx::from_int(1)),
                    };
                    (at, Vec2::ZERO)
                }
                Order::Dig { trench } => {
                    let region = grid.region_near(start);
                    let reachable = |at| Some(grid.region(grid.cell_at(at))) == region;
                    let to = if let Some(plan) = self.plan(trench) {
                        let next = self.next_stretch(i, plan, start, reachable);
                        waits = next.is_none();
                        next.or_else(|| Some(self.blocked_stretch(plan, start, reachable)?.0))
                    } else {
                        (waits, looks) = (true, true);
                        self.mended_unseen(i, trench, start, reachable)
                    };
                    match to {
                        Some(at) => (at, Vec2::ZERO),
                        None => continue,
                    }
                }
            };
            let Some((route, middle)) = self.route_to(grid, i, to, &mut hubs) else {
                continue;
            };
            let end = grid.centre(route.1);
            let route = match order {
                Order::FallBack { .. } => self.way_back(i, route),
                _ => route,
            };
            self.units[i].post = middle + offset;
            let gun = self.gunner_of(i).is_some();
            let ahead = gun.then(|| self.still_ahead(i, middle, heading(start, middle)));
            self.units[i].ahead = Added(ahead);
            let stormed = match order {
                Order::Attack { target } if self.storms(i, target) => self.shelter(target),
                _ => None,
            };
            let torn = match order {
                Order::Raze { structure, .. } => self.way_to_raze(i, structure, start),
                _ => None,
            };
            self.units[i].waiting = waits;
            if let Order::Dig { trench } = order
                && !waits
            {
                let members = self.units[i].members.iter();
                let members = members.map(|&m| self.index_of(m)).collect();
                self.units[i].waiting = self.share_out_digging(trench, members, Some(to));
            } else if matches!(order, Order::Enter { .. }) || self.goes_down_at(i).is_some() {
                for m in 0..self.units[i].members.len() {
                    let e = self.index_of(self.units[i].members[m]);
                    self.entities[e].head_for(Some(middle));
                }
            } else if let Order::Build { structure, .. } = order {
                self.surround(i, structure);
            } else if let Order::Mend { target, .. } = order {
                self.stand_around(i, target);
            } else if let (Order::Raze { structure, .. }, Some((_, true))) = (&order, torn) {
                self.surround(i, *structure);
            } else if let Some(structure) = stormed {
                match self.clears_of(i) {
                    Some(_) => self.line_up(i, structure, false),
                    None => self.surround(i, structure),
                }
            } else if !waits || looks || !self.stands_by(i, to) {
                let facing = self.units[i].front.0.map(|front| front.way);
                let spot = Spot {
                    centre: middle + offset,
                    ahead: facing.unwrap_or_else(|| heading(start, middle)),
                    ranks: facing.is_some() && !falls_back,
                    end,
                };
                let owner = self.units[i].owner;
                let claims = self.claims_of(owner, units, self.units[i].kind, &mut claims);
                let places = self.places(&self.party(i), &spot, claims);
                self.assign(i, &places);
            }
            self.units[i].route = Some(route);
            self.units[i].diverted = middle != to;
            self.flows.request(route);
        }
        self.begin_guarding(units);
    }

    /// The places of a player's own soldiers, except of the units about to be
    /// given new ones, and where enemies are that the player sees. Where they
    /// mean to go is not known, and nobody is kept out of there. Whoever flies
    /// takes no place from those on the ground, and they none from it.
    pub(super) fn claims(&self, player: PlayerId, moving: &[usize], kind: UnitKindId) -> Crowd {
        let flies = self.flies(kind);
        let mut leaving = alloc::vec![false; self.units.len()];
        for &i in moving {
            leaving[i] = true;
        }
        let mut claims = Crowd::new(self.terrain.size() as i32);
        for (tag, e) in self.entities.iter().enumerate() {
            let unit = usize::from(e.unit.0);
            let above = e.berth.is_none() || e.is_below();
            let level = self.flies(self.kind_of(e)) == flies;
            if !leaving[unit] && above && level && self.is_seen(player, e) {
                let place = e.place().filter(|_| self.units[unit].owner == player);
                claims.add(Circle {
                    tag,
                    pos: place.unwrap_or(e.pos),
                    radius: self.data.unit(self.kind_of(e)).radius,
                });
            }
        }
        claims
    }

    /// The same, worked out only once for each player, on the ground and in the air.
    pub(super) fn claims_of<'a>(
        &self,
        player: PlayerId,
        moving: &[usize],
        kind: UnitKindId,
        known: &'a mut Vec<((PlayerId, bool), Crowd)>,
    ) -> &'a mut Crowd {
        let whose = (player, self.flies(kind));
        let at = known.iter().position(|c| c.0 == whose);
        let at = at.unwrap_or_else(|| {
            known.push((whose, self.claims(player, moving, kind)));
            known.len() - 1
        });
        &mut known[at].1
    }

    /// Places for one unit: a loose block or line, looking ahead. Each is free,
    /// and can be walked to in a straight line from where the route ends. Those
    /// who use cover look for some close to their place. The first is for a gun
    /// that can be rested on an edge, if the unit has one. The last is for the
    /// companion, close behind the first.
    pub(super) fn places(&self, who: &Party, spot: &Spot, claims: &mut Crowd) -> Vec<Vec2> {
        let &Party {
            unit,
            id,
            kind,
            people,
            companion,
        } = who;
        let &Spot {
            centre,
            ahead,
            ranks,
            end,
        } = spot;
        let def = self.data.unit(kind);
        let spacing = def.spacing;
        let columns = columns(people, ranks);
        let rows = people.div_ceil(columns);
        let grid = match unit {
            Some(unit) => self.grid(&self.units[unit]),
            None => self.plain_grid(kind),
        };
        let wide = (spacing * Fx::from_int(columns as i32)).raw() >> 17;
        let ground = def
            .uses_cover
            .then(|| self.judge_ground(unit, centre, ahead, POST_REACH + wide));
        let gun = match unit {
            Some(unit) => self.gunner_of(unit).is_some(),
            None => self.comes_with_gun(kind),
        };
        let mut places = Vec::new();
        let mut take = |kind: UnitKindId, ideal: Vec2, edge: Option<Edge>| {
            let radius = self.data.unit(kind).radius;
            let ideal = self.clamp_to_map(ideal);
            let own = grid.cell_at(ideal);
            let exact = |cell: Cell| {
                if cell == own {
                    ideal
                } else {
                    grid.centre(cell)
                }
            };
            let covered = ground
                .as_ref()
                .and_then(|g| {
                    let seeker = Seeker {
                        grid,
                        kind,
                        from: end,
                        me: None,
                        edge,
                    };
                    self.best_place(g, ideal, claims, &seeker)
                })
                .map(|(place, _)| place);
            let place = covered.unwrap_or_else(|| {
                let free = |c: Cell| {
                    grid.fits(c)
                        && claims.near(exact(c), radius).next().is_none()
                        && grid.straight(end, exact(c), true)
                        && !self.is_kept_clear(grid, kind, exact(c))
                };
                let near = |at: Vec2| grid.nearest(at, PLACE_REACH, free).map(exact);
                // A long line can reach far beyond a wall or a cliff. Those who
                // would be behind it close up to the others.
                let closer = || near(end + (ideal - end) * Fx::from_cm(50)).or_else(|| near(end));
                near(ideal)
                    .or_else(|| ranks.then(closer).flatten())
                    .unwrap_or(end)
            });
            claims.add(Circle {
                tag: usize::MAX,
                pos: place,
                radius,
            });
            place
        };
        for member in 0..people {
            let (row, column) = (member / columns, member % columns);
            let in_row = columns.min(people - row * columns);
            // Nudged about, so that squads do not look like they are on parade.
            // Always in the same way, so that a preview can be relied on.
            let who = u64::from(id.0) << 16 | member as u64;
            let mut dice = Rng::new(self.seed.wrapping_add(who));
            let nudge = if people > 1 {
                spacing / Fx::from_int(5)
            } else {
                Fx::ZERO
            };
            let ideal = centre
                + ahead.right() * centred(column, in_row, spacing)
                + -ahead * centred(row, rows, spacing)
                + Vec2::new(dice.spread(nudge), dice.spread(nudge));
            let gun = gun && member == 0;
            let edge = gun.then(|| {
                let front = self.expected(unit, self.clamp_to_map(ideal), ahead, ranks);
                Edge::Wants(front)
            });
            places.push(take(kind, ideal, edge));
        }
        if let Some(kind) = companion {
            let first = places.first().copied().unwrap_or(centre);
            let front = self.expected(unit, first, ahead, ranks);
            let (ideal, edge) = self.place_behind(kind, first, front);
            places.push(take(kind, ideal, edge));
        }
        places
    }

    pub(super) fn assign(&mut self, unit: usize, places: &[Vec2]) {
        let front = places.first().and_then(|&at| self.front_for_gun(unit, at));
        for (who, place) in self.share_out(unit, places, front) {
            self.entities[who].head_for(Some(place));
        }
    }

    /// Which member gets which of the places, so that nobody walks further than
    /// they need to. If there is an edge at the first one towards the `front`,
    /// whoever has the gun for it goes there. The companion gets the last.
    fn share_out(&self, unit: usize, places: &[Vec2], front: Option<Vec2>) -> Vec<(usize, Vec2)> {
        let people = self.people(&self.units[unit]);
        let mut free: Vec<usize> = people.iter().map(|&m| self.index_of(m)).collect();
        let companion = self.companion_of(&self.units[unit]);
        let (for_people, others) = places.split_at(places.len().min(free.len()));
        let mut shared = Vec::new();
        let first = places.first().zip(front);
        let edge = first.and_then(|(&at, way)| self.rest_at(at, way));
        let gunner = self.gunner_of(unit).filter(|_| edge.is_some());
        for (k, &place) in for_people.iter().enumerate() {
            let nearest = (0..free.len()).min_by_key(|&f| {
                let e = &self.entities[free[f]];
                ((e.pos - place).length(), e.id)
            });
            let nearest = gunner.filter(|_| k == 0).or(nearest);
            let Some(nearest) = nearest else { break };
            shared.push((free.swap_remove(nearest), place));
        }
        shared.extend(companion.zip(others.first().copied()));
        shared
    }

    /// After a field was finished: sends units somewhere else if it does not
    /// reach them, or if the place they were first sent to is open again.
    pub(super) fn check_routes(&mut self, finished: &[FieldKey]) {
        let mut lost = Vec::new();
        for (i, unit) in self.units.iter().enumerate() {
            let Some(route) = unit.route.filter(|r| finished.contains(r)) else {
                continue;
            };
            let grid = self.grid(unit);
            let start = self.position(i, false);
            let from = grid.nearest(start, PLACE_REACH, |c| !grid.trapped(c));
            let view = self.flows.view(route);
            let reached = from.is_none_or(|c| view.is_some_and(|v| v.time(c).is_some()));
            let reopened = unit.diverted
                && matches!(unit.orders.front(), Some(Order::Move { to, .. })
                    if view.is_some_and(|v| v.time(grid.cell_at(*to)).is_some()));
            if !reached || reopened {
                lost.push(i);
            }
        }
        self.begin_orders(&lost);
    }

    /// How much of what a unit was told to dig or to build is done, in percent,
    /// and whether it was finished before. Whoever asks may not know the ground
    /// as it is, so it goes by what is `known`.
    pub fn work_done(&self, unit: UnitId, known: Landscape) -> Option<(i32, bool)> {
        let unit = self.units.get(usize::from(unit.0))?;
        match *unit.orders.front()? {
            Order::Dig { trench } => {
                let plan = self.plan_known_to(unit.owner, trench)?;
                let percent = percent_dug(known.terrain, &plan.sections);
                Some((percent, plan.finished))
            }
            Order::Build { structure, .. } => {
                let mut structures = known.structures.iter();
                let structure = structures.find(|s| s.id == structure)?;
                let kind = self.data.structure(structure.kind);
                Some((kind.percent(structure.health), structure.finished))
            }
            Order::Mend { target, .. } => Some((self.repaired(target)?, true)),
            _ => None,
        }
    }

    /// What a unit was told to build or to repair, if it is about that now.
    pub fn builds(&self, unit: UnitId, known: Landscape) -> Option<StructureKindId> {
        let unit = self.units.get(usize::from(unit.0))?;
        let Order::Build { structure, .. } = *unit.orders.front()? else {
            return None;
        };
        let structure = known.structures.iter().find(|s| s.id == structure)?;
        Some(structure.kind)
    }

    pub(super) fn finish_orders(&mut self) {
        let mut next = Vec::new();
        let mut patrols = Vec::new();
        for i in 0..self.units.len() {
            let unit = &self.units[i];
            let there = |m: &super::EntityId| {
                let e = &self.entities[self.index_of(*m)];
                e.goal.is_none() && e.task.is_none()
            };
            let done = match unit.orders.front() {
                None => false,
                Some(&Order::Attack { target }) => self.known_place(unit.owner, target).is_none(),
                Some(&Order::Build {
                    structure, over, ..
                }) => !self.needs_work(structure) && self.is_over_at(i, structure, over),
                Some(Order::FireAt { .. }) => self.has_fired_enough(i),
                Some(&Order::Raze { structure, .. }) => self.is_razed(i, structure),
                Some(&Order::Guard { ward }) => self.units[usize::from(ward.0)].members.is_empty(),
                Some(&Order::Throw { over, .. }) => over,
                Some(&Order::Mend { target, .. }) => !self.needs_repair(unit.owner, target),
                Some(&Order::Enter { structure, over }) => {
                    self.is_all_inside(i, structure)
                        || !self.can_enter(i, structure) && self.is_over_at(i, structure, over)
                }
                // They are over once everybody is below.
                Some(Order::Pass { .. }) => false,
                Some(order) => {
                    // Nobody stays at one end because a companion is stuck.
                    let who = match order.patrol() {
                        Some(_) => self.people(unit),
                        None => &unit.members,
                    };
                    let charges = unit.assault.0.is_some();
                    !unit.halted && !unit.waiting && !charges && who.iter().all(there)
                }
            };
            if done && self.is_on_patrol(i) {
                patrols.push(i);
            } else if done {
                let unit = &mut self.units[i];
                let over = unit.orders.pop_front();
                unit.forget_dig();
                (unit.arrived, unit.cover_from) = (true, 0);
                next.push(i);
                if let Some(over) = over {
                    self.end_errand(i, &over);
                }
            }
        }
        next.extend(self.turn_patrols(&patrols));
        if !next.is_empty() {
            self.begin_orders(&next);
        }
        let units = &self.units;
        self.flows
            .keep(|key| units.iter().any(|u| u.route == Some(key)));
        self.forget_risks();
    }

    /// Where a unit is, or where its last order will take it.
    pub(super) fn position(&self, unit: usize, after_orders: bool) -> Vec2 {
        let unit = &self.units[unit];
        let mut leading = unit.orders.iter().rev();
        let stays = |o: &Order| matches!(o, Order::FireAt { .. } | Order::Throw { .. });
        let last = leading.find(|order| !stays(order));
        let last = last.filter(|_| after_orders && !self.acts_alone(unit.id));
        let door = || {
            let index = usize::from(unit.id.0);
            let (s, kind) = self.garrisoned(index).or_else(|| self.raided_by(index))?;
            Some(s.site.door(kind)?.0)
        };
        last.and_then(|order| self.target(unit.owner, order))
            .or_else(door)
            .or_else(|| Some(self.leader(usize::from(unit.id.0))?.surfaces_at()))
            .unwrap_or(unit.post)
    }

    /// Where a unit is, unless everyone in it is dead.
    pub(super) fn place_of(&self, id: UnitId) -> Option<Vec2> {
        Some(self.leader(usize::from(id.0))?.pos)
    }

    /// Where an order of a player leads. For a trench that is its far end.
    pub(super) fn target(&self, owner: PlayerId, order: &Order) -> Option<Vec2> {
        match order {
            Order::Move { to, offset, .. }
            | Order::FallBack { to, offset, .. }
            | Order::Pass { to, offset, .. } => Some(self.clamp_to_map(*to + *offset)),
            Order::Attack { target } => self.known_place(owner, *target),
            Order::Guard { ward } => self.place_of(*ward),
            Order::Mend { target, .. } => self.place_of(*target),
            Order::Dig { trench } => {
                let plan = self.plan_known_to(owner, *trench)?;
                Some(plan.sections.last()?.at)
            }
            Order::Build { structure, .. }
            | Order::Enter { structure, .. }
            | Order::Raze { structure, .. } => {
                let s = self.structure_or_ruin(*structure)?;
                let kind = self.data.structure(s.kind);
                let door = s.site.door(kind).map(|(door, _)| door);
                Some(door.unwrap_or_else(|| s.site.edge(kind, s.site.at, Fx::from_int(1))))
            }
            // It is carried out from where they are.
            Order::FireAt { .. } | Order::Throw { .. } => None,
        }
    }

    pub(super) fn middle_of(&self, units: &[usize], at: impl Fn(usize) -> Vec2) -> Vec2 {
        let mut middle = Vec2::ZERO;
        let share = Fx::from_int(units.len().max(1) as i32);
        for &i in units {
            let pos = at(i);
            middle += Vec2::new(pos.x / share, pos.z / share);
        }
        middle
    }

    /// How wide a unit is when it stands still, in ranks or in a block.
    fn width(&self, kind: UnitKindId, ranks: bool) -> Fx {
        let def = self.data.unit(kind);
        def.spacing * Fx::from_int(columns(usize::from(def.members), ranks) as i32)
    }

    pub fn unit_is_idle(&self, id: UnitId) -> bool {
        self.units[usize::from(id.0)].orders.is_empty()
    }
}

/// Columns in a block of this many: nearly square, and wider than it is deep.
pub(super) fn block_width(members: usize) -> usize {
    (members.max(1) - 1).isqrt() + 1
}

/// Members of a unit side by side.
fn columns(members: usize, ranks: bool) -> usize {
    if ranks {
        abreast(members, MOST_IN_RANK)
    } else {
        block_width(members)
    }
}

/// Columns for this many in as few rows as they fit in, all about as long.
fn abreast(count: usize, most: usize) -> usize {
    count.div_ceil(count.div_ceil(most).max(1))
}

/// Position of one of `count` things spaced evenly around zero.
fn centred(index: usize, count: usize, gap: Fx) -> Fx {
    Fx::from_int(2 * index as i32 - (count as i32 - 1)) * gap / Fx::from_int(2)
}

/// Direction from one point to another, with length 1.
pub(super) fn heading(from: Vec2, to: Vec2) -> Vec2 {
    let one = Fx::from_int(1);
    match (to - from).with_length(one) {
        Vec2::ZERO => Vec2::new(Fx::ZERO, -one),
        ahead => ahead,
    }
}
