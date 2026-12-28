//! What squads do without being told: stopping to fight, and taking cover.

use super::digging::cell_at;
use super::guns::READY;
use super::orders::heading;
use super::rests::Edge;
use super::{Order, Unit, World};
use crate::command::{PlayerId, UnitId};
use crate::crowd::{Circle, Crowd};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::nav::NavGrid;
use crate::structure::StructureId;
use alloc::borrow::Cow;
use alloc::vec::Vec;
use core::hash::{Hash, Hasher};

/// Soldiers look for cover this far from where they were sent, in cells.
pub(super) const POST_REACH: i32 = 6;
/// What a metre further from the ideal place is worth, in percent of
/// protection.
const PER_METRE: i32 = 4;
/// Nobody moves again for an improvement smaller than this.
const WORTH_MOVING: i32 = 12;
/// Nor does anyone leave a gun that is ready for one smaller than this.
const WORTH_PACKING: i32 = 40;
/// How often a squad looks for better places.
const COVER_TICKS: u32 = 40;
/// Under fire means that the last shot was less than this long ago.
const UNDER_FIRE_TICKS: u32 = 60;
/// How long a squad that stopped to fight waits after the last enemy.
const QUIET_TICKS: u16 = 40;
/// The same for those who charge.
const RESTLESS_TICKS: u16 = 6;
const MOST_THREATS: usize = 4;
const FORGET_TICKS: u32 = 400;
/// Where danger is expected when none is known: this far ahead.
const AHEAD_CM: i32 = 4_000;
/// Someone who was pushed this far away goes back.
const PUSHED_CM: i32 = 80;

/// Whoever shoots.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum Foe {
    Unit(UnitId),
    Structure(StructureId),
}

/// A unit is hashed as nothing but its number, as it was before structures could
/// shoot.
impl Hash for Foe {
    fn hash<H: Hasher>(&self, state: &mut H) {
        match self {
            Foe::Unit(unit) => unit.hash(state),
            Foe::Structure(structure) => (u32::MAX, structure).hash(state),
        }
    }
}

/// An enemy that this unit has seen or been shot at by.
#[derive(Clone, Hash, Debug)]
pub(super) struct Threat {
    by: Foe,
    at: Vec2,
    seen: u32,
}

/// The protection each cell around a point gives from what is known.
#[derive(Clone)]
pub(super) struct Ground {
    cells: Vec<(Vec2, i32)>,
}

impl Ground {
    /// Leaves only some of the places.
    pub(super) fn keep(&mut self, mut which: impl FnMut(Vec2) -> bool) {
        self.cells.retain(|&(at, _)| which(at));
    }
}

impl Threat {
    /// Whether nobody has seen it for so long.
    pub(super) fn is_over(&self, now: u32, ticks: u32) -> bool {
        self.seen + ticks <= now
    }
}

/// Someone who looks for a place.
pub(super) struct Seeker<'a> {
    pub grid: &'a NavGrid,
    pub kind: UnitKindId,
    /// It has to be possible to walk there straight from here.
    pub from: Vec2,
    /// Their number, if they are there already. Their own claim is no obstacle.
    pub me: Option<usize>,
    /// Nothing if it does not matter to them.
    pub edge: Option<Edge>,
}

impl Unit {
    /// Whether going this way leads closer to a known enemy.
    pub(super) fn is_danger(&self, from: Vec2, ahead: Vec2) -> bool {
        let closer = |t: &Threat| (t.at - from).with_length(Fx::from_int(1)).dot(ahead) > Fx::ZERO;
        self.threats.iter().any(closer)
    }

    /// Whether going this way leads right at a known enemy, and not only past one.
    pub(super) fn runs_at_danger(&self, from: Vec2, ahead: Vec2) -> bool {
        let one = Fx::from_int(1);
        let at = |t: &Threat| (t.at - from).with_length(one).dot(ahead) > Fx::from_cm(40);
        self.threats.iter().any(at)
    }

    /// Where the enemy was that it knows of most recently.
    pub(super) fn last_threat(&self) -> Option<Vec2> {
        let last = self.threats.iter().max_by_key(|t| (t.seen, t.by));
        last.map(|t| t.at)
    }
}

impl World {
    pub(super) fn notice(&mut self, unit: usize, enemy: usize, at: Vec2) {
        self.keep_in_mind(unit, Foe::Unit(UnitId(enemy as u16)), at);
    }

    pub(super) fn keep_in_mind(&mut self, unit: usize, by: Foe, at: Vec2) {
        let seen = self.tick;
        let known = &mut self.units[unit].threats;
        if let Some(t) = known.iter_mut().find(|t| t.by == by) {
            (t.at, t.seen) = (at, seen);
            return;
        }
        if known.len() == MOST_THREATS {
            let oldest = (0..known.len()).min_by_key(|&i| (known[i].seen, i));
            known.remove(oldest.unwrap_or(0));
        }
        known.push(Threat { by, at, seen });
    }

    /// The enemies who lately fought with anybody on a player's side, the dead
    /// included: where they were seen last, and how far they can reach.
    pub(super) fn known_enemies(&self, owner: PlayerId) -> impl Iterator<Item = (Vec2, Fx)> {
        let mine = move |u: &&Unit| u.owner == owner;
        let threats = self.units.iter().filter(mine).flat_map(|u| &u.threats);
        threats.map(|t| {
            let kind = match t.by {
                Foe::Unit(unit) => self.data.unit(self.units[usize::from(unit.0)].kind),
                Foe::Structure(id) => return (t.at, self.gun_reach(id)),
            };
            let ranges = kind.weapons.iter().map(|&w| self.data.weapon(w).range);
            (t.at, ranges.max().unwrap_or(Fx::ZERO).max(kind.charge))
        })
    }

    /// Where fire is to be expected from, with the height it comes from.
    pub(super) fn dangers(
        &self,
        unit: Option<usize>,
        centre: Vec2,
        ahead: Vec2,
    ) -> Vec<(Vec2, i32)> {
        let eyes = |p: Vec2| (p, self.cover.ground_cm(&self.terrain, p) + 150);
        let known = unit.map_or(&[][..], |u| &self.units[u].threats);
        let known: Vec<_> = known.iter().map(|t| eyes(t.at)).collect();
        if !known.is_empty() {
            return known;
        }
        let far = Fx::from_cm(AHEAD_CM);
        [ahead, ahead + ahead.right(), ahead - ahead.right()]
            .into_iter()
            .map(|way| eyes(self.clamp_to_map(centre + way.with_length(far))))
            .collect()
    }

    pub(super) fn judge_ground(
        &self,
        unit: Option<usize>,
        centre: Vec2,
        ahead: Vec2,
        reach: i32,
    ) -> Ground {
        let dangers = self.dangers(unit, centre, ahead);
        let size = self.terrain.size() as i32;
        let [x, z] = [centre.x, centre.z].map(|v| (v.raw() >> 16).clamp(0, size - 1));
        let half = Fx::from_cm(50);
        let mut cells = Vec::new();
        for z in (z - reach).max(0)..=(z + reach).min(size - 1) {
            for x in (x - reach).max(0)..=(x + reach).min(size - 1) {
                let at = Vec2::new(Fx::from_int(x) + half, Fx::from_int(z) + half);
                cells.push((at, self.protection_at(at, &dangers)));
            }
        }
        Ground { cells }
    }

    /// Protection at a point from several directions, on average.
    pub(super) fn protection_at(&self, at: Vec2, dangers: &[(Vec2, i32)]) -> i32 {
        let from = |&(p, cm): &(Vec2, i32)| self.cover.protection(&self.terrain, at, p, cm);
        dangers.iter().map(from).sum::<i32>() / dangers.len().max(1) as i32
    }

    /// What the cells around a point are worth to a unit, or to someone who
    /// expects the enemy in the north.
    pub fn cover_around(&self, unit: Option<UnitId>, at: Vec2, reach: i32) -> Vec<(Vec2, i32)> {
        let unit = unit
            .map(|u| usize::from(u.0))
            .filter(|&u| u < self.units.len());
        let north = Vec2::new(Fx::ZERO, Fx::from_int(-1));
        let ahead = unit.map_or(north, |u| heading(self.position(u, true), at));
        self.judge_ground(unit, at, ahead, reach).cells
    }

    /// The best free place near an ideal one, and what it is worth.
    pub(super) fn best_place(
        &self,
        ground: &Ground,
        ideal: Vec2,
        claims: &Crowd,
        seeker: &Seeker,
    ) -> Option<(Vec2, i32)> {
        let &Seeker {
            grid,
            kind,
            from,
            me,
            edge,
        } = seeker;
        let radius = self.data.unit(kind).radius;
        let mut choice: Vec<(i32, usize)> = Vec::new();
        // The ideal place itself need not be in the middle of its cell.
        let exact = |centre: Vec2| {
            let own = grid.cell_at(centre) == grid.cell_at(ideal);
            if own { ideal } else { centre }
        };
        for (k, &(at, protection)) in ground.cells.iter().enumerate() {
            let away = (at - ideal).length();
            if away <= Fx::from_int(POST_REACH) {
                let edge = self.edge_worth(exact(at), edge);
                choice.push((worth(protection, away) + edge, k));
            }
        }
        choice.sort_unstable_by_key(|&(worth, k)| (core::cmp::Reverse(worth), k));
        choice.into_iter().find_map(|(worth, k)| {
            let at = exact(ground.cells[k].0);
            let good = grid.fits(grid.cell_at(at))
                && claims.near(at, radius).all(|c| Some(c.tag) == me)
                && grid.straight(from, at, true)
                && !self.is_kept_clear(grid, kind, at);
            good.then_some((at, worth))
        })
    }

    /// Everything that squads decide for themselves each tick.
    pub(super) fn think(&mut self) {
        self.forget();
        self.begin_charges();
        self.mind_sallies();
        for i in 0..self.units.len() {
            if self.units[i].members.is_empty() {
                continue;
            }
            self.stop_or_go_on(i);
            if self.garrisoned(i).is_some() || self.is_clearing(i) {
                continue;
            }
            let unit = &self.units[i];
            let stands = matches!(
                unit.orders.front(),
                None | Some(Order::FireAt { .. } | Order::Throw { .. })
            );
            let staying = stands || unit.halted || self.holds_post(i);
            if self.data.unit(unit.kind).charge > Fx::ZERO {
                let guards = self.holds_post(i);
                let hunts = |&m| self.entities[self.index_of(m)].target.is_some();
                // Whoever guards somebody goes to a place when there is no prey.
                if staying && (!guards || unit.members.iter().any(hunts)) {
                    self.charge(i);
                }
                continue;
            }
            if staying && self.tick >= unit.cover_from {
                let under_fire = unit.fired_on > 0 && unit.fired_on + UNDER_FIRE_TICKS > self.tick;
                if (under_fire || unit.arrived)
                    && !unit.threats.is_empty()
                    && self.data.unit(unit.kind).uses_cover
                {
                    self.take_cover(i);
                }
                self.clear_lane(i);
                self.go_back(i);
                let unit = &mut self.units[i];
                (unit.cover_from, unit.arrived) = (self.tick + COVER_TICKS, false);
            }
        }
    }

    fn forget(&mut self) {
        let units = &self.units;
        let gone: Vec<bool> = units.iter().map(|u| u.members.is_empty()).collect();
        let stand: Vec<StructureId> = self.structures.iter().map(|s| s.id).collect();
        let is_gone = |foe: Foe| match foe {
            Foe::Unit(unit) => gone[usize::from(unit.0)],
            Foe::Structure(id) => !stand.contains(&id),
        };
        let now = self.tick;
        for unit in &mut self.units {
            let last = unit.last_threat();
            unit.threats
                .retain(|t| !is_gone(t.by) && t.seen + FORGET_TICKS > now);
            // The next ones will probably come from there as well.
            if let (true, Some(at), Some(_)) = (unit.threats.is_empty(), last, unit.ahead.0) {
                unit.ahead = Added(Some(heading(unit.post, at)));
            }
        }
    }

    /// The unit that this one was told to attack.
    pub(super) fn attack_target(&self, unit: usize) -> Option<UnitId> {
        match self.units[unit].orders.front() {
            Some(&Order::Attack { target }) => Some(target),
            _ => None,
        }
    }

    /// Whether a unit is to fight what it meets on its way, and whether it is
    /// in a fight now.
    fn stop_or_go_on(&mut self, i: usize) {
        if self.carry_on_charge(i) {
            return;
        }
        let wanted = self.attack_target(i);
        let fights = matches!(
            self.units[i].orders.front(),
            Some(Order::Attack { .. } | Order::Raze { .. } | Order::Move { attack: true, .. })
        );
        // Whoever storms a structure does not stop short of it to shoot.
        let storming = wanted.is_some_and(|t| self.storms(i, t));
        if !fights || storming {
            self.units[i].halted = false;
            return;
        }
        let members = &self.units[i].members;
        let engaged = members.iter().any(|&m| {
            let target = self.entities[self.index_of(m)].target;
            target.is_some_and(|t| match wanted {
                Some(unit) => self.entities[self.index_of(t)].unit == unit,
                None => true,
            })
        });
        let engaged = engaged || self.has_come_to_raze(i);
        let charges = self.data.unit(self.units[i].kind).charge > Fx::ZERO;
        let patience = if charges { RESTLESS_TICKS } else { QUIET_TICKS };
        let unit = &mut self.units[i];
        unit.quiet = if engaged {
            0
        } else {
            unit.quiet.saturating_add(1)
        };
        if engaged && !unit.halted {
            unit.halted = true;
            self.halt(i);
        } else if unit.halted && unit.quiet > patience {
            unit.halted = false;
            self.begin_orders(&[i]);
        } else if !unit.halted && unit.quiet.is_multiple_of(QUIET_TICKS) {
            let post = unit.post;
            let moved = |at: Vec2| (at - post).length() > Fx::from_int(POST_REACH);
            let owner = unit.owner;
            let there = wanted.and_then(|t| self.known_place(owner, t));
            if there.is_some_and(moved) {
                self.begin_orders(&[i]);
            }
        }
    }

    /// Everyone stops where they are, or gets into cover close by.
    pub(super) fn halt(&mut self, i: usize) {
        for m in 0..self.units[i].members.len() {
            let e = self.index_of(self.units[i].members[m]);
            self.entities[e].head_for(None);
        }
        let mut middle = Vec2::ZERO;
        let members = self.together(&self.units[i].members);
        let count = Fx::from_int(members.clone().count() as i32);
        for e in members {
            let pos = self.entities[e].pos;
            middle += Vec2::new(pos.x / count, pos.z / count);
        }
        let unit = &mut self.units[i];
        (unit.post, unit.arrived, unit.cover_from) = (middle, true, 0);
    }

    /// Sends each member that can do clearly better to a safer place.
    fn take_cover(&mut self, i: usize) {
        let unit = &self.units[i];
        let post = unit.post;
        let ahead = self.entities[self.index_of(unit.members[0])].facing;
        let reach = self.cover_reach(i).unwrap_or(POST_REACH);
        let mut ground = self.judge_ground(Some(i), post, ahead, reach);
        self.keep_posts(i, &mut ground);
        if self.fights_below(i) {
            ground.keep(|at| self.is_dug(cell_at(at)));
        }
        let dangers = self.dangers(Some(i), post, ahead);
        let mut claims = self.claims(self.units[i].owner, &[]);
        for m in 0..self.units[i].members.len() {
            let e = self.index_of(self.units[i].members[m]);
            let me = &self.entities[e];
            let kind = self.kind_of(me);
            let now = me.goal.or(me.spot).unwrap_or(me.pos);
            let front = |at: Vec2| self.front_for_gun(i, at).unwrap_or(ahead);
            let (ideal, edge) = if me.is_companion() {
                // It stays with whoever has the gun.
                let first = &self.entities[self.index_of(self.units[i].members[0])];
                let first = first.place().unwrap_or(first.pos);
                self.place_behind(kind, first, front(first))
            } else {
                let gun = self.can_rest(me);
                (now, gun.then(|| Edge::Wants(front(now))))
            };
            let away = (now - ideal).length();
            let here = worth(self.protection_at(now, &dangers), away) + self.edge_worth(now, edge);
            let seeker = Seeker {
                grid: self.grid_of(me),
                kind,
                from: me.pos,
                me: Some(e),
                edge,
            };
            let mut free = Cow::Borrowed(&ground);
            if let Some(lane) = self.lane_of(i).filter(|lane| lane.gunner != e) {
                free.to_mut().keep(|at| !lane.is_in_front(at));
            }
            let better = self.best_place(&free, ideal, &claims, &seeker);
            let better = better
                .filter(|&(at, _)| self.keeps_in_reach(me, at) && self.keeps_in_sight(me, at));
            // What they have done to set it up would be lost.
            let lost = (WORTH_PACKING - WORTH_MOVING) * i32::from(me.set_up) / i32::from(READY);
            let worth_it = here + WORTH_MOVING + lost;
            if let Some((at, _)) = better.filter(|(_, worth)| *worth >= worth_it) {
                self.entities[e].head_for(Some(at));
                claims.add(Circle {
                    tag: e,
                    pos: at,
                    radius: self.data.unit(kind).radius,
                });
            }
        }
    }

    /// Those who were pushed off their place return to it.
    fn go_back(&mut self, i: usize) {
        for m in 0..self.units[i].members.len() {
            let e = self.index_of(self.units[i].members[m]);
            let me = &self.entities[e];
            let Some(spot) = me.spot.filter(|_| me.goal.is_none()) else {
                continue;
            };
            if (spot - me.pos).length() <= Fx::from_cm(PUSHED_CM) {
                continue;
            }
            let grid: &NavGrid = self.grid(&self.units[i]);
            let open = grid.straight(me.pos, spot, true);
            let me = &mut self.entities[e];
            // A gun is not packed up for a step or two.
            if open && me.set_up == 0 {
                me.head_for(Some(spot));
            } else {
                me.spot = Some(me.pos);
            }
        }
    }
}

fn worth(protection: i32, away: Fx) -> i32 {
    protection - (away * Fx::from_int(PER_METRE)).to_cm() / 100
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use alloc::vec;

    fn world(terrain: Terrain) -> World {
        World::new(GameData::from_json(DATA).unwrap(), terrain, 1)
    }

    fn spawn(w: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    fn go(w: &mut World, player: u8, unit: UnitId, to_cm: [i32; 2], attack: bool) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue: false,
            attack,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    /// Nobody dies in the meantime.
    fn run(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            for e in &mut w.entities {
                e.health = 10_000;
            }
            w.step();
        }
    }

    fn places(w: &World, unit: UnitId) -> Vec<Vec2> {
        let mine = w.entities().iter().filter(|e| e.unit == unit);
        mine.map(|e| e.pos).collect()
    }

    fn in_trench(w: &World, unit: UnitId) -> usize {
        let mine = places(w, unit).into_iter();
        mine.filter(|p| {
            let [x, z] = p.to_cm().map(|cm| (cm / 100) as usize);
            w.terrain().surface(x, z) == Surface::Trench
        })
        .count()
    }

    /// A trench from west to east at z = 128 m.
    fn trench() -> Terrain {
        let mut t = Terrain::flat(256);
        t.dig_trench(&[[11_000, 12_800], [14_600, 12_800]]);
        t
    }

    #[test]
    fn soldiers_sent_near_a_trench_get_into_it() {
        let mut w = world(trench());
        let squad = spawn(&mut w, 0, "squad", [12_800, 20_000]);
        go(&mut w, 0, squad, [12_800, 13_200], false);
        run(&mut w, 600);
        assert!(w.unit_is_idle(squad));
        assert_eq!(in_trench(&w, squad), 4);
        for (i, a) in places(&w, squad).iter().enumerate() {
            for b in &places(&w, squad)[i + 1..] {
                assert!((*a - *b).length() > Fx::from_cm(65), "two in one place");
            }
        }
    }

    /// Nobody knows where the enemy means to go, and it takes up no room yet.
    #[test]
    fn an_enemy_on_its_way_keeps_nobody_out_of_a_trench() {
        let mut w = world(trench());
        let squad = spawn(&mut w, 0, "squad", [12_800, 20_000]);
        let to = [12_800, 13_200];
        let ask = |w: &World| w.preview_move(PlayerId(0), &[squad], Vec2::from_cm(to), None, false);
        let before: Vec<Vec2> = ask(&w).iter().map(|p| p.at).collect();
        for x in [12_300, 12_800, 13_300] {
            let enemy = spawn(&mut w, 1, "squad", [x, 2_000]);
            go(&mut w, 1, enemy, [x, 12_800], false);
        }
        run(&mut w, 1);
        let after: Vec<Vec2> = ask(&w).iter().map(|p| p.at).collect();
        assert_eq!(before, after);
    }

    #[test]
    fn they_stay_close_to_where_they_were_sent() {
        let mut w = world(trench());
        let squad = spawn(&mut w, 0, "squad", [12_800, 20_000]);
        // The trench is 12 m away. That is not here.
        go(&mut w, 0, squad, [12_800, 14_000], false);
        run(&mut w, 600);
        assert_eq!(in_trench(&w, squad), 0);
        let post = Vec2::from_cm([12_800, 14_000]);
        let far = places(&w, squad).into_iter().map(|p| (p - post).length());
        assert!(far.max().unwrap() < Fx::from_int(4));
    }

    #[test]
    fn a_squad_that_is_shot_at_moves_into_cover_nearby() {
        let mut t = Terrain::flat(256);
        t.explode(Vec2::from_cm([12_300, 13_600]), 450, 180);
        let mut w = world(t);
        // They expect the enemy in the north, and the crater is to the west.
        let squad = spawn(&mut w, 0, "squad", [12_800, 13_600]);
        run(&mut w, 100);
        let protection = |w: &World| {
            let from = (Vec2::from_cm([8_500, 13_600]), 150);
            let mine = w.entities().iter().filter(|e| e.unit == squad);
            mine.map(|e| w.protection_of(e, from)).sum::<i32>() / 4
        };
        let before = protection(&w);
        spawn(&mut w, 1, "squad", [8_500, 13_600]);
        run(&mut w, 200);
        let after = protection(&w);
        assert!(after > before + 25, "from {before} to {after}");
        let post = Vec2::from_cm([12_800, 13_600]);
        let far = places(&w, squad).into_iter().map(|p| (p - post).length());
        assert!(far.max().unwrap() < Fx::from_int(10));
    }

    #[test]
    fn a_move_order_always_breaks_them_out_of_cover() {
        let mut w = world(trench());
        let squad = spawn(&mut w, 0, "squad", [12_800, 12_800]);
        spawn(&mut w, 1, "squad", [12_800, 9_000]);
        run(&mut w, 100);
        assert_eq!(in_trench(&w, squad), 4);
        go(&mut w, 0, squad, [12_800, 20_000], false);
        run(&mut w, 700);
        let to = Vec2::from_cm([12_800, 20_000]);
        let far = places(&w, squad).into_iter().map(|p| (p - to).length());
        assert!(far.max().unwrap() < Fx::from_int(8));
    }

    #[test]
    fn an_attack_move_stops_to_fight_and_then_goes_on() {
        let mut w = world(Terrain::flat(256));
        let squad = spawn(&mut w, 0, "squad", [12_800, 22_000]);
        let enemy = spawn(&mut w, 1, "squad", [12_800, 12_800]);
        go(&mut w, 0, squad, [12_800, 5_000], true);
        run(&mut w, 400);
        let gap = |w: &World| (places(w, squad)[0] - Vec2::from_cm([12_800, 12_800])).length();
        assert!(gap(&w) > Fx::from_int(38), "{}", gap(&w).to_cm());
        assert!(!w.unit_is_idle(squad));
        for e in &mut w.entities {
            if e.unit == enemy {
                e.health = 0;
            }
        }
        w.step();
        run(&mut w, 1_000);
        let to = Vec2::from_cm([12_800, 5_000]);
        assert!((places(&w, squad)[0] - to).length() < Fx::from_int(6));
        assert!(w.unit_is_idle(squad));
    }

    #[test]
    fn an_attack_follows_its_target_and_ends_with_it() {
        let mut w = world(Terrain::flat(256));
        let tank = spawn(&mut w, 0, "tank", [12_800, 24_000]);
        let truck = spawn(&mut w, 1, "truck", [12_800, 12_800]);
        let attack = Action::Attack {
            units: vec![tank],
            target: truck,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &attack));
        go(&mut w, 1, truck, [2_000, 12_800], false);
        run(&mut w, 900);
        let gap = (places(&w, tank)[0] - places(&w, truck)[0]).length();
        assert!(gap < Fx::from_int(62), "{}", gap.to_cm());
        w.entities[1].health = 0;
        w.step();
        assert!(w.unit_is_idle(tank));
    }

    #[test]
    fn those_who_stand_beside_a_trench_get_into_it_under_fire() {
        // Right behind the bank, and a few steps away from it.
        for z in [13_250, 13_450] {
            let mut w = world(trench());
            let squad = spawn(&mut w, 0, "squad", [12_800, z]);
            for (m, e) in w.entities.iter_mut().enumerate() {
                e.pos = Vec2::from_cm([12_500 + 200 * m as i32, z]);
                e.spot = Some(e.pos);
            }
            run(&mut w, 40);
            let enemy = spawn(&mut w, 1, "squad", [12_800, 9_000]);
            let them = Vec2::from_cm([12_800, 9_000]);
            for _ in 0..200 {
                w.notice(usize::from(squad.0), usize::from(enemy.0), them);
                w.units[usize::from(squad.0)].fired_on = w.tick;
                for e in &mut w.entities {
                    e.health = 100;
                }
                w.step();
            }
            let mine = w.entities().iter().filter(|e| e.unit == squad);
            let goals: Vec<_> = mine.map(|e| (e.pos.to_cm(), e.goal)).collect();
            assert!(goals.iter().all(|(_, goal)| goal.is_none()), "{goals:?}");
            let inside = goals
                .iter()
                .filter(|(at, _)| (12_700..12_900).contains(&at[1]));
            assert_eq!(inside.count(), 4, "{goals:?}");
        }
    }

    #[test]
    fn a_preview_is_what_they_then_do() {
        let mut w = world(trench());
        let squad = spawn(&mut w, 0, "squad", [12_800, 20_000]);
        let to = Vec2::from_cm([12_800, 13_100]);
        let mut preview = w.preview_move(PlayerId(0), &[squad], to, None, false);
        assert_eq!(preview.len(), 4);
        assert!(preview.iter().all(|place| place.protection.unwrap() > 60));
        go(&mut w, 0, squad, [12_800, 13_100], false);
        let mut goals: Vec<Vec2> = w.entities().iter().filter_map(|e| e.goal).collect();
        goals.sort_by_key(|p| p.to_cm());
        preview.sort_by_key(|p| p.at.to_cm());
        assert_eq!(goals, preview.iter().map(|p| p.at).collect::<Vec<_>>());
        // In the open there is nothing to show.
        let to = Vec2::from_cm([12_800, 18_000]);
        let open = w.preview_move(PlayerId(0), &[squad], to, None, false);
        assert!(open.iter().all(|place| place.protection == Some(0)));
    }

    #[test]
    fn those_who_are_pushed_away_go_back() {
        let mut w = world(Terrain::flat(256));
        let squad = spawn(&mut w, 0, "squad", [12_800, 12_800]);
        let before = places(&w, squad);
        w.entities[2].pos += Vec2::from_cm([200, 0]);
        run(&mut w, 100);
        for (a, b) in before.iter().zip(places(&w, squad)) {
            assert!((*a - b).length() < Fx::from_cm(PUSHED_CM));
        }
    }
}
