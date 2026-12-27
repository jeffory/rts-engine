//! Falling back: a unit leaves the fight and goes to a place on its own side of
//! the map. People on foot get up at once, run and do not shoot. Vehicles drive
//! back as they drive anywhere, and go on shooting.
//!
//! They go round enemies that their side knows of. For that the ground in sight
//! of those is dearer to them than to others, in flow fields of their own.

use super::refill::Side;
use super::{Entity, Order, Unit, World};
use crate::command::{PlayerId, UnitId};
use crate::fall_back::FallBack;
use crate::flow::{FieldKey, Ground, Grounds};
use crate::fx::{Fx, Vec2};
use crate::nav::{Cell, ClassId, NavGrid};
use crate::sight::Eyes;
use alloc::vec::Vec;

/// From here on the first part of a `FieldKey` stands for the ground as it is to
/// those of one side who fall back.
const FIRST: ClassId = 128;
/// The ground is judged in squares of this many cells.
const BLOCK: i32 = 4;
/// How often it is judged again while somebody is on the way back. An enemy who
/// has not left his square of so many cells makes no difference.
const LOOK_TICKS: u32 = 40;
const MOVED: i32 = 8;
/// An enemy is dangerous as far as he can shoot, but at least and at most this
/// far, in metres.
const DANGER_M: [i32; 2] = [25, 70];
/// This close it is bad even where he does not see them, and worst where he does.
const CLOSE_M: i32 = 20;
/// Many enemies count for no more than so many together.
const MOST_AT_ONCE: i32 = 4;
/// How far a chosen place may be from ground that anybody can stand on, in cells.
const NEAR: i32 = 20;

/// Where a side falls back to unless its player chooses another place.
#[derive(Clone, Debug)]
pub(super) struct Home {
    player: PlayerId,
    at: Vec2,
}

#[derive(Clone, Default, Hash, Debug)]
pub(super) struct Retreats {
    /// The places that players have chosen.
    chosen: Vec<(PlayerId, Vec2)>,
    risks: Vec<Risk>,
    /// Those of whom somebody was told to fall back. Only they get new people.
    pub(super) sides: Vec<Side>,
}

/// How dangerous the ground is to one side, as far as it knows.
#[derive(Clone, Hash, Debug)]
struct Risk {
    player: PlayerId,
    /// The first of the grids that its units use.
    grids: usize,
    /// See `Ground::risk`.
    cells: Vec<u8>,
    changes: u32,
    /// The enemies that it knew of, each with the square in which he was.
    known: Vec<(UnitId, [i32; 2])>,
}

/// Where the units of a side fall back to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Refuge {
    pub at: Vec2,
    /// Its own edge of the map.
    pub edge: Vec2,
    pub radius: Fx,
    /// The player chose it.
    pub chosen: bool,
}

/// All the ground that routes are worked out on.
pub(super) struct AllGround<'a> {
    grids: &'a [NavGrid],
    risks: &'a [Risk],
    classes: usize,
}

impl Grounds for AllGround<'_> {
    fn ground(&self, class: ClassId) -> Ground<'_> {
        let Some(back) = class.checked_sub(FIRST).map(usize::from) else {
            return self.grids.ground(class);
        };
        let risk = &self.risks[back / self.classes];
        let grid = &self.grids[risk.grids + back % self.classes];
        Ground {
            grid,
            risk: &risk.cells,
            changes: grid.changes() + risk.changes,
        }
    }
}

impl World {
    /// Works out where each side falls back to that has no such place yet: near
    /// the edge of the map that it has its back to, right behind its units.
    pub(crate) fn find_homes(&mut self) {
        let Some(rules) = self.data.fall_back().cloned() else {
            return;
        };
        let here = self.units.iter().filter(|u| !u.members.is_empty());
        let here: Vec<(PlayerId, Vec2)> = here.map(|u| (u.owner, u.post)).collect();
        let later: Vec<_> = self.arrivals.iter().map(|a| (a.owner, a.at)).collect();
        let all = || here.iter().chain(&later);
        let mut players: Vec<PlayerId> = all().map(|&(owner, _)| owner).collect();
        players.sort_unstable();
        players.dedup();
        for player in players {
            if self.homes.0.iter().any(|home| home.player == player) {
                continue;
            }
            let own = |&&(owner, _): &&(PlayerId, Vec2)| owner == player;
            let middle = middle_of(here.iter().filter(own));
            let Some(middle) = middle.or_else(|| middle_of(later.iter().filter(own))) else {
                continue;
            };
            let enemy = middle_of(all().filter(|&&(owner, _)| owner != player));
            let at = self.home_behind(middle, enemy, &rules);
            self.homes.0.push(Home { player, at });
        }
    }

    /// `middle` is where the units of a side are, and `enemy` the same for all
    /// others.
    fn home_behind(&self, middle: [i32; 2], enemy: Option<[i32; 2]>, rules: &FallBack) -> Vec2 {
        let size = self.terrain.size() as i32 * 100;
        // Left, right, top and bottom.
        let edges = [(0, false), (0, true), (1, false), (1, true)];
        let away = |&(axis, far): &(usize, bool)| match enemy {
            // The edge that lies most in the way from the enemy to them.
            Some(enemy) => {
                let way = middle[axis] - enemy[axis];
                if far { -way } else { way }
            }
            None if far => size - middle[axis],
            None => middle[axis],
        };
        let nearest = edges.into_iter().min_by_key(away);
        let (axis, far) = nearest.unwrap_or((1, true));
        let from_edge = rules.from_edge.to_cm().min(size / 2);
        let mut at = middle.map(|cm| cm.clamp(from_edge, size - from_edge));
        at[axis] = if far { size - from_edge } else { from_edge };
        let at = Vec2::from_cm(at);
        let grids = &self.grids[..self.data.classes().len()];
        let open = |c: Cell| grids.iter().all(|g| g.fits(c) && !g.trapped(c));
        let near = grids.first().and_then(|g| g.nearest(at, NEAR, open));
        near.map_or(at, |cell| grids[0].centre(cell))
    }

    /// Where the units of a player fall back to. Nothing if there is no such
    /// place, because the data does not have it or the side has never had anybody.
    pub fn refuge(&self, player: PlayerId) -> Option<Refuge> {
        let rules = self.data.fall_back()?;
        let edge = self.homes.0.iter().find(|home| home.player == player)?.at;
        let chosen = self.retreats.0.iter().flat_map(|r| &r.chosen);
        let chosen = chosen.clone().find(|(owner, _)| *owner == player);
        Some(Refuge {
            at: chosen.map_or(edge, |&(_, at)| at),
            edge,
            radius: rules.radius,
            chosen: chosen.is_some(),
        })
    }

    /// Lets a player choose where their units fall back to from now on, or go back
    /// to the edge of the map. Those on the way go on to where they were sent.
    pub(super) fn choose_refuge(&mut self, player: PlayerId, at_cm: Option<[i32; 2]>) -> bool {
        if self.refuge(player).is_none() {
            return false;
        }
        let at = at_cm.map(|cm| self.clamp_to_map(Vec2::from_cm(cm)));
        let chosen = &mut self.retreats.0.get_or_insert_default().chosen;
        chosen.retain(|(owner, _)| *owner != player);
        chosen.extend(at.map(|at| (player, at)));
        true
    }

    pub(super) fn order_fall_back(&mut self, player: PlayerId, units: &[usize]) -> bool {
        let Some(Refuge { at, chosen, .. }) = self.refuge(player) else {
            return false;
        };
        let mut units = units.to_vec();
        let told = !units.is_empty();
        let sides = &mut self.retreats.0.get_or_insert_default().sides;
        if told && sides.iter().all(|side| side.player != player) {
            sides.push(Side::new(player));
        }
        units.retain(|&i| !self.is_at_rest_near(i, at));
        self.judge_risk(player);
        let offsets = self.formation(&units, at, None, |i| self.position(i, false));
        let one = Fx::from_int(1);
        let facings: Vec<Vec2> = (units.iter())
            .map(|&i| (self.position(i, false) - at).with_length(one))
            .collect();
        self.give(&units, false, |i| {
            let place = units.iter().position(|&unit| unit == i);
            Order::FallBack {
                to: at,
                offset: offsets[i],
                facing: place.map_or(Vec2::ZERO, |k| facings[k]),
                chosen,
            }
        });
        told
    }

    /// Whether a unit without orders stands where units fall back to.
    pub(super) fn is_at_rest_near(&self, unit: usize, refuge: Vec2) -> bool {
        let radius = self.data.fall_back().map_or(Fx::ZERO, |rules| rules.radius);
        let place = self.place_of(self.units[unit].id);
        self.units[unit].orders.is_empty()
            && self.garrisoned(unit).is_none()
            && place.is_some_and(|at| (at - refuge).length() <= radius)
    }

    /// Whether a unit is falling back.
    pub fn falls_back(&self, unit: UnitId) -> bool {
        let unit = self.units.get(usize::from(unit.0));
        unit.is_some_and(Unit::falls_back)
    }

    /// Whether the people of a unit run for it, and do nothing else. Vehicles
    /// never do. To a place that the player chose nobody runs like that straight at
    /// an enemy, or it would be a way to charge.
    pub(super) fn runs_back(&self, unit: &Unit) -> bool {
        let Some(&Order::FallBack { chosen, .. }) = unit.orders.front() else {
            return false;
        };
        let into_danger = || {
            let first = unit.members.first().map(|&m| self.index_of(m));
            first.is_some_and(|e| {
                let Entity { pos, ahead, .. } = self.entities[e];
                unit.runs_at_danger(pos, ahead)
            })
        };
        !self.data.unit(unit.kind).steers && !(chosen && into_danger())
    }

    /// Whether someone is too busy with running to shoot.
    pub(super) fn only_runs(&self, e: &Entity) -> bool {
        let unit = &self.units[usize::from(e.unit.0)];
        unit.falls_back() && !self.data.unit(unit.kind).steers
    }

    /// How fast those run who do, in percent of their usual speed.
    pub(super) fn haste(&self) -> i32 {
        self.data
            .fall_back()
            .map_or(100, |rules| rules.speed_percent)
    }

    /// The enemies that a player knows of, and how far they can do harm.
    fn dangers_to(&self, player: PlayerId) -> Vec<(UnitId, Vec2, i32)> {
        let hostile = |u: &&Unit| u.owner != player && !u.members.is_empty();
        let known = self.units.iter().filter(hostile).filter_map(|u| {
            let at = self.known_place(player, u.id)?;
            let kind = self.data.unit(u.kind);
            let ranges = kind.weapons.iter().map(|&w| self.data.weapon(w).range);
            let far = ranges.max().unwrap_or(Fx::ZERO).max(kind.charge);
            let [least, most] = DANGER_M;
            Some((u.id, at, (far.raw() >> 16).clamp(least, most)))
        });
        known.collect()
    }

    /// Judges the ground for those of a side who fall back, if it knows anything
    /// new since the last time.
    fn judge_risk(&mut self, player: PlayerId) {
        let Some(percent) = self.data.fall_back().map(|rules| rules.avoid_percent) else {
            return;
        };
        let dangers = self.dangers_to(player);
        let square = |v: Fx| (v.raw() >> 16) / MOVED;
        let known = dangers.iter();
        let known: Vec<_> = known
            .map(|&(id, at, _)| (id, [square(at.x), square(at.z)]))
            .collect();
        let risks = &self.retreats.0.get_or_insert_default().risks;
        let place = risks.iter().position(|risk| risk.player == player);
        if place.is_some_and(|k| risks[k].known == known) {
            return;
        }
        let cells = self.weigh(&dangers, percent);
        let grids = self.first_grid_of(player);
        let risks = &mut self.retreats.0.get_or_insert_default().risks;
        match place {
            Some(k) => {
                let risk = &mut risks[k];
                (risk.cells, risk.known) = (cells, known);
                risk.changes += 1;
            }
            None => risks.push(Risk {
                player,
                grids,
                cells,
                changes: 0,
                known,
            }),
        }
    }

    /// How much dearer each cell is because of these enemies.
    fn weigh(&self, dangers: &[(UnitId, Vec2, i32)], percent: i32) -> Vec<u8> {
        let size = self.terrain.size() as i32;
        let blocks = (size + BLOCK - 1) / BLOCK;
        let lay = self.lay();
        let mut risk = alloc::vec![0i32; (blocks * blocks) as usize];
        for &(id, at, far) in dangers {
            let kind = self.data.unit(self.units[usize::from(id.0)].kind);
            let [x, z] = self.cell_of(at);
            let cm = self.terrain.height_cm(x as usize, z as usize) + kind.eyes_cm;
            let eyes = Eyes { x, z, cm, far };
            let near = |v: i32| ((v - far) / BLOCK).max(0)..=((v + far) / BLOCK).min(blocks - 1);
            for (bz, bx) in near(z).flat_map(|bz| near(x).map(move |bx| (bz, bx))) {
                let middle = |b: i32| (b * BLOCK + BLOCK / 2).min(size - 1);
                let (cx, cz) = (middle(bx), middle(bz));
                let away = (cx - x) * (cx - x) + (cz - z) * (cz - z);
                if away > far * far {
                    continue;
                }
                let sees = lay.sees(&eyes, cx, cz, lay.head_cm(cx, cz));
                risk[(bz * blocks + bx) as usize] += match (sees, away < CLOSE_M * CLOSE_M) {
                    (true, true) => 2 * percent,
                    (true, false) if 4 * away < far * far => percent * 3 / 2,
                    (true, false) | (false, true) => percent,
                    (false, false) => 0,
                };
            }
        }
        let cells = (0..size).flat_map(|z| (0..size).map(move |x| (x, z)));
        cells
            .map(|(x, z)| {
                let percent =
                    risk[(z / BLOCK * blocks + x / BLOCK) as usize].min(MOST_AT_ONCE * percent);
                (percent * 16 / 100).min(i32::from(u8::MAX)) as u8
            })
            .collect()
    }

    /// The same way for a unit that falls back, but on the ground as it is to
    /// those.
    pub(super) fn way_back(&self, unit: usize, (class, hub): FieldKey) -> FieldKey {
        let player = self.units[unit].owner;
        let risks = self.retreats.0.iter().flat_map(|r| &r.risks);
        let own = risks.zip(0..).find(|(risk, _)| risk.player == player);
        let classes = self.data.classes().len() as ClassId;
        own.map_or((class, hub), |(_, k)| {
            (FIRST + k * classes + class % classes, hub)
        })
    }

    /// While anybody falls back, their side looks again and again whether the way
    /// is still a good one.
    pub(super) fn watch_ways_back(&mut self) {
        if self.retreats.0.is_none() || !self.tick.is_multiple_of(LOOK_TICKS) {
            return;
        }
        let back = self.units.iter().filter(|u| u.falls_back());
        let mut players: Vec<PlayerId> = back.map(|u| u.owner).collect();
        players.sort_unstable();
        players.dedup();
        for player in players {
            self.judge_risk(player);
        }
    }

    /// Works on the routes of everybody for a tick. Returns those that are done.
    pub(super) fn work_out_ways(&mut self, budget: u32) -> Vec<FieldKey> {
        let ground = AllGround {
            grids: &self.grids,
            risks: self.retreats.0.as_ref().map_or(&[], |r| &r.risks),
            classes: self.data.classes().len(),
        };
        self.flows.work(&ground, budget)
    }

    /// The way back of a unit may be another one than before, and longer. That
    /// does not mean that it gets nowhere.
    pub(super) fn start_measuring_again(&mut self, finished: &[FieldKey]) {
        for unit in &self.units {
            if unit
                .route
                .is_none_or(|r| r.0 < FIRST || !finished.contains(&r))
            {
                continue;
            }
            for &m in &unit.members {
                let at = self.entities.binary_search_by_key(&m, |e| e.id);
                let e = &mut self.entities[at.expect("it is alive")];
                (e.left, e.stalled) = (Fx::MAX, 0);
            }
        }
    }

    /// Once nobody needs the ways back any more.
    pub(super) fn forget_risks(&mut self) {
        let mut routes = self.units.iter().filter_map(|u| u.route);
        if let Some(retreats) = &mut self.retreats.0
            && !retreats.risks.is_empty()
            && !routes.any(|(class, _)| class >= FIRST)
        {
            retreats.risks.clear();
        }
    }

    /// After a side was given grids of its own.
    pub(super) fn move_risk(&mut self, side: PlayerId) {
        let grids = self.first_grid_of(side);
        let risks = self.retreats.0.iter_mut().flat_map(|r| &mut r.risks);
        for risk in risks.filter(|risk| risk.player == side) {
            risk.grids = grids;
        }
    }
}

impl Unit {
    pub(super) fn falls_back(&self) -> bool {
        matches!(self.orders.front(), Some(Order::FallBack { .. }))
    }
}

/// The middle of some places, in centimetres. Nothing if there are none.
fn middle_of<'a>(places: impl Iterator<Item = &'a (PlayerId, Vec2)>) -> Option<[i32; 2]> {
    let (mut sum, mut count) = ([0i64; 2], 0);
    for (_, at) in places {
        let [x, z] = at.to_cm();
        sum = [sum[0] + i64::from(x), sum[1] + i64::from(z)];
        count += 1;
    }
    (count > 0).then(|| sum.map(|cm| (cm / count) as i32))
}

/// Whether a `FieldKey` is that of somebody who falls back.
pub(super) fn is_way_back((class, _): FieldKey) -> bool {
    class >= FIRST
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::{format, vec};

    const ME: PlayerId = PlayerId(0);
    /// In the middle of the map, which is 128 m wide.
    const HERE: [i32; 2] = [6_400, 6_400];
    /// An enemy in the north makes the south the edge of the map to fall back to.
    const NORTH: [i32; 2] = [6_400, 1_000];
    const HOME: [i32; 2] = [6_400, 10_800];

    fn fall_back(w: &mut World, units: &[UnitId]) -> bool {
        let units = units.to_vec();
        w.apply(ME, &Action::FallBack { units })
    }

    fn choose(w: &mut World, at_cm: Option<[i32; 2]>) -> bool {
        w.apply(ME, &Action::FallBackTo { at_cm })
    }

    fn middle(w: &World, unit: UnitId) -> [i32; 2] {
        w.middle(usize::from(unit.0)).unwrap().to_cm()
    }

    fn away(w: &World, unit: UnitId, from: [i32; 2]) -> i32 {
        let middle = w.middle(usize::from(unit.0)).unwrap();
        (middle - Vec2::from_cm(from)).length().to_cm()
    }

    /// A unit of the player's in the middle, and an enemy in the north who does
    /// not do anything.
    fn scene(kind: &str) -> (World, UnitId) {
        let mut w = field();
        let unit = spawn(&mut w, 0, kind, HERE);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        (w, unit)
    }

    #[test]
    fn everybody_has_the_edge_behind_them() {
        let (w, _) = scene("squad");
        let edge = |player: u8| w.refuge(PlayerId(player)).unwrap().edge.to_cm();
        assert_eq!(edge(0), [6_450, 10_850]);
        assert_eq!(edge(1), [6_450, 2_050]);
        assert_eq!(w.refuge(PlayerId(2)), None);
    }

    #[test]
    fn without_an_enemy_it_is_the_nearest_edge() {
        let mut w = field();
        spawn(&mut w, 0, "squad", [2_500, 6_000]);
        w.find_homes();
        assert_eq!(w.refuge(ME).unwrap().edge.to_cm(), [2_050, 6_050]);
    }

    #[test]
    fn it_is_on_ground_that_everybody_can_stand_on() {
        let mut t = Terrain::flat(128);
        for (x, z) in (55..75).flat_map(|x| (100..115).map(move |z| (x, z))) {
            t.build_wall(x, z, 300);
        }
        let mut w = World::new(crate::data::GameData::from_json(DATA).unwrap(), t, 1);
        spawn(&mut w, 0, "squad", HERE);
        spawn(&mut w, 1, "squad", NORTH);
        w.find_homes();
        let edge = w.refuge(ME).unwrap().edge;
        for grid in &w.grids {
            assert!(grid.fits(grid.cell_at(edge)), "{edge:?}");
        }
    }

    #[test]
    fn where_it_is_changes_nothing_until_somebody_falls_back() {
        let world = |homes: bool| {
            let mut w = field();
            spawn(&mut w, 0, "squad", HERE);
            spawn(&mut w, 1, "squad", NORTH);
            if homes {
                w.find_homes();
            }
            run(&mut w, 50);
            state_hash(&w)
        };
        assert_eq!(world(true), world(false));
    }

    #[test]
    fn without_such_a_place_the_order_is_refused() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", HERE);
        assert!(!fall_back(&mut w, &[squad]));
        assert!(!choose(&mut w, Some(HOME)));
        w.find_homes();
        assert!(fall_back(&mut w, &[squad]));
        assert!(!w.apply(PlayerId(1), &Action::FallBack { units: vec![squad] }));
    }

    #[test]
    fn kinds_that_never_fall_back_are_left_out() {
        let kind = r#""beasts": {"#;
        let data = DATA.replacen(kind, &format!(r#"{kind} "falls_back": false,"#), 1);
        assert_ne!(data, DATA);
        let mut w = World::new(GameData::from_json(&data).unwrap(), Terrain::flat(128), 1);
        let beasts = spawn(&mut w, 0, "beasts", HERE);
        let squad = spawn(&mut w, 0, "squad", HERE);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        assert!(!fall_back(&mut w, &[beasts]));
        let told = |w: &World| w.retreats.0.as_ref().map_or(0, |r| r.sides.len());
        assert_eq!(told(&w), 0, "and nobody is promised new people");
        assert!(fall_back(&mut w, &[beasts, squad]));
        assert!(w.falls_back(squad) && !w.falls_back(beasts));
        // It is about orders, and so nothing that a battle would be told apart by.
        let hash = |data: &str| {
            state_hash(&World::new(
                GameData::from_json(data).unwrap(),
                Terrain::flat(32),
                1,
            ))
        };
        assert_eq!(hash(&data), hash(DATA));
    }

    #[test]
    fn a_squad_runs_to_its_edge_of_the_map_faster_than_it_walks() {
        let (mut w, squad) = scene("squad");
        assert!(fall_back(&mut w, &[squad]));
        run(&mut w, 20);
        let before = middle(&w, squad)[1];
        run(&mut w, 40);
        // 4 m/s and 30 percent more, for two seconds.
        let ran = middle(&w, squad)[1] - before;
        assert!((1_000..=1_050).contains(&ran), "{ran}");
        assert!(w.falls_back(squad));
        until(&mut w, 200, |w| w.unit_is_idle(squad));
        assert!(away(&w, squad, HOME) < 300);
        // They look to where they came from.
        run(&mut w, 30);
        assert!(w.entities()[0].facing.z < Fx::from_cm(-90));
    }

    #[test]
    fn those_who_are_pinned_down_get_up_at_once_and_stay_up() {
        let (mut w, squad) = scene("squad");
        let shaken = |w: &mut World| {
            let unit = &mut w.units[usize::from(squad.0)];
            (unit.suppression, unit.fired_on) = (1_000, w.tick);
        };
        shaken(&mut w);
        run(&mut w, 1);
        assert!(w.units()[0].pinned);
        fall_back(&mut w, &[squad]);
        let before = middle(&w, squad)[1];
        for _ in 0..40 {
            shaken(&mut w);
            w.step();
            assert!(!w.units()[0].pinned);
        }
        let ran = middle(&w, squad)[1] - before;
        assert!(ran > 900, "{ran}");
    }

    /// Those who are with the first weapon in the data shoot at what they see.
    fn shots(w: &mut World, ticks: u32, owner: u8) -> usize {
        let mut shots = 0;
        for _ in 0..ticks {
            w.step();
            let by_them = |e: &&Event| match e {
                Event::Shot { by, .. } => {
                    let by = w.entities.iter().find(|e| e.id == *by);
                    by.is_some_and(|e| w.owner(e) == owner)
                }
                _ => false,
            };
            shots += w.events().iter().filter(by_them).count();
        }
        shots
    }

    #[test]
    fn nobody_shoots_on_the_way_but_everybody_does_once_there() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", HERE);
        let enemy = spawn(&mut w, 1, "beasts", NORTH);
        w.find_homes();
        for e in w.entities.iter_mut() {
            e.health = 100_000;
        }
        // They come after the squad, but do not get close enough to bite.
        choose(&mut w, Some([6_400, 8_400]));
        fall_back(&mut w, &[squad]);
        go(&mut w, 1, enemy, [6_400, 4_400], false);
        assert_eq!(shots(&mut w, 60, 0), 0);
        until(&mut w, 200, |w| w.unit_is_idle(squad));
        assert!(shots(&mut w, 100, 0) > 0);
    }

    #[test]
    fn a_vehicle_drives_back_as_usual_and_goes_on_shooting() {
        let speed = |back: bool| {
            let mut w = field();
            let tank = spawn(&mut w, 0, "tank", HERE);
            let enemy = spawn(&mut w, 1, "squad", [6_400, 3_000]);
            w.find_homes();
            for e in w.entities.iter_mut() {
                e.health = 100_000;
            }
            if back {
                fall_back(&mut w, &[tank]);
            } else {
                go(&mut w, 0, tank, HOME, false);
            }
            let fired = shots(&mut w, 160, 0);
            let _ = enemy;
            (fired, middle(&w, tank)[1])
        };
        let ((fired, at), (_, as_usual)) = (speed(true), speed(false));
        assert!(fired > 0);
        assert!((at - as_usual).abs() < 50, "{at} and not {as_usual}");
    }

    #[test]
    fn any_other_order_ends_it() {
        let (mut w, squad) = scene("squad");
        for stops in [false, true] {
            fall_back(&mut w, &[squad]);
            run(&mut w, 20);
            assert!(w.falls_back(squad));
            if stops {
                w.apply(ME, &Action::Stop { units: vec![squad] });
            } else {
                go(&mut w, 0, squad, HERE, false);
            }
            run(&mut w, 1);
            assert!(!w.falls_back(squad));
            run(&mut w, 100);
            assert!(away(&w, squad, HOME) > 1_500);
        }
    }

    #[test]
    fn it_replaces_all_other_orders() {
        let (mut w, squad) = scene("squad");
        go(&mut w, 0, squad, [2_000, 6_400], false);
        let later = Action::Move {
            units: vec![squad],
            to_cm: [2_000, 2_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        w.apply(ME, &later);
        fall_back(&mut w, &[squad]);
        assert_eq!(w.units()[0].orders.len(), 1);
    }

    #[test]
    fn several_units_find_room_beside_each_other() {
        let (mut w, first) = scene("squad");
        let mut units = vec![first];
        for x in [3_400, 4_900, 7_900, 9_400] {
            units.push(spawn(&mut w, 0, "squad", [x, 6_400]));
        }
        units.push(spawn(&mut w, 0, "tank", [6_400, 7_400]));
        fall_back(&mut w, &units);
        until(&mut w, 600, |w| units.iter().all(|&u| w.unit_is_idle(u)));
        for &unit in &units {
            assert!(away(&w, unit, HOME) < 1_600, "{unit:?}");
        }
    }

    #[test]
    fn whoever_is_there_already_stays_where_they_are() {
        let (mut w, squad) = scene("squad");
        fall_back(&mut w, &[squad]);
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        run(&mut w, 40);
        assert!(fall_back(&mut w, &[squad]));
        assert!(w.unit_is_idle(squad));
    }

    /// How far to the side a squad gets on its way, with an enemy in it whom its
    /// side sees or does not see.
    fn detour(seen: bool) -> i32 {
        // The wall hides the enemy as long as nobody is close to it.
        let mut t = Terrain::flat(256);
        for x in 118..138 {
            t.build_wall(x, 150, 500);
        }
        let mut w = World::new(crate::data::GameData::from_json(DATA).unwrap(), t, 1);
        w.declare_truce();
        let squad = spawn(&mut w, 0, "squad", [12_800, 8_000]);
        spawn(&mut w, 1, "truck", [12_800, 1_000]);
        w.find_homes();
        if !seen {
            w.raise_fog();
        }
        spawn(&mut w, 1, "squad", [12_800, 17_000]);
        w.apply(ME, &Action::FallBack { units: vec![squad] });
        let mut most = 0;
        for _ in 0..200 {
            w.step();
            most = most.max((middle(&w, squad)[0] - 12_800).abs());
        }
        most
    }

    #[test]
    fn they_go_round_an_enemy_whom_their_side_knows_of() {
        let (known, unknown) = (detour(true), detour(false));
        assert!(known > unknown + 1_000, "{known} {unknown}");
    }

    /// The way is looked at again while they are on it.
    #[test]
    fn they_go_round_an_enemy_who_turns_up_later() {
        let mut w = field();
        w.declare_truce();
        let squad = spawn(&mut w, 0, "squad", [6_400, 2_000]);
        spawn(&mut w, 1, "truck", [6_400, 500]);
        w.find_homes();
        fall_back(&mut w, &[squad]);
        run(&mut w, 20);
        spawn(&mut w, 1, "squad", [6_400, 7_500]);
        let mut nearest = i32::MAX;
        let mut ticks = 0;
        while !w.unit_is_idle(squad) && ticks < 1_000 {
            w.step();
            ticks += 1;
            nearest = nearest.min(away(&w, squad, [6_400, 7_500]));
        }
        assert!(nearest > 1_500, "{nearest}");
        assert!(
            away(&w, squad, HOME) < 300,
            "{ticks} {:?}",
            middle(&w, squad)
        );
    }

    #[test]
    fn once_all_are_back_nothing_is_left_of_the_ways() {
        let (mut w, squad) = scene("squad");
        fall_back(&mut w, &[squad]);
        run(&mut w, 5);
        assert!(!w.retreats.0.as_ref().unwrap().risks.is_empty());
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        assert!(w.retreats.0.as_ref().unwrap().risks.is_empty());
    }

    #[test]
    fn a_player_can_choose_another_place_and_take_that_back() {
        let (mut w, squad) = scene("squad");
        assert!(choose(&mut w, Some([3_000, 7_000])));
        let refuge = w.refuge(ME).unwrap();
        assert!(refuge.chosen);
        assert_eq!(refuge.edge.to_cm(), [6_450, 10_850]);
        fall_back(&mut w, &[squad]);
        until(&mut w, 300, |w| w.unit_is_idle(squad));
        assert!(away(&w, squad, [3_000, 7_000]) < 300);
        assert!(choose(&mut w, None));
        assert!(!w.refuge(ME).unwrap().chosen);
        fall_back(&mut w, &[squad]);
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        assert!(away(&w, squad, HOME) < 300);
    }

    /// Or it would be a better way to charge than to charge.
    #[test]
    fn nobody_runs_like_that_at_an_enemy_to_a_place_that_was_chosen() {
        let ran = |towards_enemy: bool| {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", HERE);
            let enemy = spawn(&mut w, 1, "truck", NORTH);
            w.find_homes();
            let at = Vec2::from_cm(NORTH);
            w.notice(usize::from(squad.0), usize::from(enemy.0), at);
            let to = if towards_enemy { 1_500 } else { 11_300 };
            choose(&mut w, Some([6_400, to]));
            fall_back(&mut w, &[squad]);
            run(&mut w, 20);
            let before = middle(&w, squad)[1];
            run(&mut w, 40);
            (middle(&w, squad)[1] - before).abs()
        };
        let (at_them, away) = (ran(true), ran(false));
        assert!(at_them <= 810 && away > 1_000, "{at_them} {away}");
    }

    #[test]
    fn people_in_a_bunker_pack_up_quickly_and_leave_it() {
        let mut w = field();
        let hut = hut(&mut w, HERE);
        let gunners = spawn(&mut w, 0, "gunners", [6_400, 7_200]);
        spawn(&mut w, 1, "truck", NORTH);
        w.find_homes();
        assert!(enter(&mut w, 0, gunners, hut));
        until(&mut w, 300, |w| w.unit_is_idle(gunners));
        run(&mut w, 80);
        fall_back(&mut w, &[gunners]);
        let out = until(&mut w, 200, |w| {
            w.entities.iter().all(|e| e.berth.is_none())
        });
        // A third of the second that packing up takes, and then one by one.
        assert!(out <= 7 + 3 * 6, "{out}");
        until(&mut w, 300, |w| w.unit_is_idle(gunners));
        assert!(away(&w, gunners, HOME) < 300);
    }

    #[test]
    fn those_at_work_drop_it_and_do_not_go_back_by_themselves() {
        let (mut w, sappers) = scene("sappers");
        let line_cm = vec![[6_000, 6_000], [6_800, 6_000]];
        let units = vec![sappers];
        let queue = false;
        w.apply(
            ME,
            &Action::Dig {
                units,
                line_cm,
                queue,
            },
        );
        run(&mut w, 80);
        assert!(w.entities()[0].is_working());
        fall_back(&mut w, &[sappers]);
        until(&mut w, 300, |w| w.unit_is_idle(sappers));
        run(&mut w, 200);
        assert!(w.unit_is_idle(sappers) && away(&w, sappers, HOME) < 300);
        assert_eq!(w.all_trenches().len(), 1, "the plan is still there");
    }

    #[test]
    fn smoke_that_was_ordered_for_later_is_forgotten_but_can_be_thrown_on_the_way() {
        let (mut w, squad) = scene("squad");
        go(&mut w, 0, squad, [6_400, 7_000], false);
        assert!(smoke(&mut w, &[squad], [6_400, 8_000], true));
        fall_back(&mut w, &[squad]);
        run(&mut w, 60);
        assert_eq!(w.clouds().count(), 0);
        let [x, z] = middle(&w, squad);
        assert!(smoke(&mut w, &[squad], [x, z - 1_500], false));
        run(&mut w, 60);
        assert!(w.falls_back(squad), "it is still running");
        assert!(w.clouds().count() > 0);
    }

    #[test]
    fn they_keep_away_from_mines_that_they_find_on_the_way() {
        let mut w = field();
        spawn(&mut w, 1, "truck", NORTH);
        let squad = spawn(&mut w, 0, "squad", [6_400, 3_000]);
        w.lay_mines(PlayerId(1), &[[5_800, 8_000], [7_000, 8_000]]);
        w.find_homes();
        fall_back(&mut w, &[squad]);
        run(&mut w, 20);
        // They do not lose their way over it.
        w.find_all_mines(ME);
        until(&mut w, 400, |w| w.unit_is_idle(squad));
        assert_eq!(alive(&w, squad), 4);
        assert!(away(&w, squad, HOME) < 300);
        assert!(w.mines(None).count() > 3);
    }

    /// Runs home from a wire of theirs behind them. Returns the ticks until the
    /// last of them is there, and how often somebody was in the wire.
    fn across_wire(line_cm: &[[i32; 2]]) -> (u32, usize) {
        let mut t = Terrain::flat(128);
        t.lay_wire(line_cm);
        let mut w = World::new(crate::data::GameData::from_json(DATA).unwrap(), t, 1);
        spawn(&mut w, 1, "truck", NORTH);
        let squad = spawn(&mut w, 0, "squad", [6_400, 4_000]);
        w.find_homes();
        fall_back(&mut w, &[squad]);
        let (mut ticks, mut caught) = (0, 0);
        while !w.unit_is_idle(squad) && ticks < 1_000 {
            w.step();
            ticks += 1;
            let inside = w.entities().iter().filter(|e| {
                let [x, z] = w.cell_of(e.pos);
                let surface = w.terrain().surface(x as usize, z as usize);
                e.unit == squad && surface.is_wire()
            });
            caught += inside.count();
        }
        assert_eq!(alive(&w, squad), 4);
        (ticks, caught)
    }

    #[test]
    fn they_run_round_wire_if_its_end_is_near_and_through_it_if_not() {
        let (open, _) = across_wire(&[]);
        let (round, caught) = across_wire(&[[4_000, 7_000], [6_900, 7_000]]);
        assert_eq!(caught, 0);
        assert!(round < open + 40, "{round} {open}");
        let (through, caught) = across_wire(&[[0, 7_000], [12_800, 7_000]]);
        assert!(caught > 0);
        assert!(
            (open + 10..open + 200).contains(&through),
            "{through} {open}"
        );
    }

    #[test]
    fn the_same_happens_every_time() {
        let run = || {
            let mut w = field();
            let squad = spawn(&mut w, 0, "squad", HERE);
            let gun = spawn(&mut w, 0, "gunners", [7_400, 6_400]);
            spawn(&mut w, 1, "squad", [6_400, 2_400]);
            w.raise_fog();
            w.find_homes();
            run(&mut w, 100);
            fall_back(&mut w, &[squad, gun]);
            run(&mut w, 200);
            state_hash(&w)
        };
        assert_eq!(run(), run());
    }
}
