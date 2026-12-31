//! Mines. A side knows of its own and does not set them off. Of those of others it
//! learns only when somebody who has an eye for them comes close, and from then on
//! its people keep away from them. So that this works without anybody else
//! noticing, each side that has found some has movement grids of its own.
//!
//! One that is gone, but where nobody has looked since, is still there for those
//! who knew of it.

use super::combat::{Burst, Harm};
use super::digging::cell_at;
use super::fall_back::is_way_back;
use super::{Entity, Unit, World};
use crate::command::PlayerId;
use crate::data::UnitKindId;
use crate::flow::FieldKey;
use crate::fx::{Fx, Vec2};
use crate::nav::{ClassId, NavGrid};
use crate::terrain::Terrain;
use crate::trench::{LineKind, Section, lay_out_laid};
use alloc::vec::Vec;

/// How often people look for mines, and at places where one was.
const LOOK_TICKS: u32 = 5;
/// Two of one side are no closer together than this.
const APART_CM: i32 = 100;
/// Engineers stand up to this far from what they work on.
const AT_WORK_CM: i32 = 250;

#[derive(Clone, Hash, Debug)]
pub struct Mine {
    pub owner: PlayerId,
    pub at: Vec2,
    /// The other sides that know of it.
    found: Vec<PlayerId>,
    /// If it is gone: who still believes in it.
    missed: Option<Vec<PlayerId>>,
}

impl Mine {
    fn is_there(&self) -> bool {
        self.missed.is_none()
    }

    fn is_known_to(&self, player: PlayerId) -> bool {
        match &self.missed {
            None => self.owner == player || self.found.contains(&player),
            Some(sides) => sides.contains(&player),
        }
    }
}

#[derive(Clone, Default, Hash, Debug)]
pub(super) struct Minefield {
    mines: Vec<Mine>,
    /// Those who have found some of others, in the order in which they did. Their
    /// grids come after those for everybody else, in the same order.
    wary: Vec<PlayerId>,
}

impl World {
    /// All mines that a player knows of, or all that there are.
    pub fn mines(&self, player: Option<PlayerId>) -> impl Iterator<Item = &Mine> {
        let known = move |m: &&Mine| player.map_or(m.is_there(), |player| m.is_known_to(player));
        self.all_mines().iter().filter(known)
    }

    fn all_mines(&self) -> &[Mine] {
        self.mines.0.as_ref().map_or(&[], |field| &field.mines)
    }

    /// Does nothing where they have one already.
    pub(super) fn lay_mine(&mut self, owner: PlayerId, at: Vec2) {
        if self.has_mine_at(owner, at) {
            return;
        }
        let field = self.mines.0.get_or_insert_default();
        field.mines.push(Mine {
            owner,
            at,
            found: Vec::new(),
            missed: None,
        });
    }

    fn has_mine_at(&self, owner: PlayerId, at: Vec2) -> bool {
        let mut own = self.mines(Some(owner)).filter(|m| m.owner == owner);
        own.any(|m| is_within(m.at, at, Fx::from_cm(APART_CM - 1)))
    }

    /// Of what a player plans, takes out where they would set off a mine that they
    /// know of. Where one of their own is, there is no room for another one.
    pub(crate) fn heed_mines(&self, player: PlayerId, sections: &mut [Section]) {
        if self.all_mines().is_empty() {
            return;
        }
        let danger = self.mines_to_avoid(player);
        for section in sections {
            if section.laid() == Some(LineKind::Mines) && self.has_mine_at(player, section.at) {
                section.note_mine();
            }
            section.valid &= !is_near_any(section.at, &danger);
        }
    }

    /// Those of others, if there is any danger in them.
    fn mines_to_avoid(&self, player: PlayerId) -> Vec<Vec2> {
        let foreign = self.mines(Some(player)).filter(|m| m.owner != player);
        foreign.map(|m| m.at).collect()
    }

    /// Some that are there from the beginning.
    pub(crate) fn lay_mines(&mut self, owner: PlayerId, line_cm: &[[i32; 2]]) {
        let sections = lay_out_laid(&self.terrain, LineKind::Mines, line_cm, i32::from(u8::MAX));
        for section in &sections {
            if section.is_open(&self.terrain) {
                self.lay_mine(owner, section.at);
            }
        }
    }

    /// How many a side has or is going to have, as far as it knows.
    pub(super) fn count_mines(&self, player: PlayerId, ground: &Terrain) -> i32 {
        let laid = self.mines(Some(player)).filter(|m| m.owner == player);
        let plans = self.trenches.iter();
        let plans = plans.filter(|p| p.laid() == Some(LineKind::Mines) && p.owner == Some(player));
        let planned = plans
            .flat_map(|p| &p.sections)
            .filter(|s| s.is_open(ground));
        (laid.count() + planned.count()) as i32
    }

    /// The grid for a kind of unit on a side: the one for everybody, unless they
    /// know of mines of others.
    pub(super) fn grid_id(&self, owner: PlayerId, kind: UnitKindId) -> ClassId {
        let class = self.data.unit(kind).movement;
        let wary = self.mines.0.iter().flat_map(|field| &field.wary);
        let place = wary.zip(1..).find(|&(&side, _)| side == owner);
        class + place.map_or(0, |(_, k)| k * self.data.classes().len() as ClassId)
    }

    /// One for each class, as the units of a player use them.
    pub(crate) fn grids_of(&self, player: PlayerId) -> &[NavGrid] {
        &self.grids[self.first_grid_of(player)..][..self.data.classes().len()]
    }

    /// Where the grids of a player begin among all of them.
    pub(super) fn first_grid_of(&self, player: PlayerId) -> usize {
        let wary = self.mines.0.iter().flat_map(|field| &field.wary);
        let place = wary.zip(1..).find(|&(&side, _)| side == player);
        place.map_or(0, |(_, k)| k * self.data.classes().len())
    }

    /// The grid that a unit uses.
    pub(super) fn grid(&self, unit: &Unit) -> &NavGrid {
        &self.grids[usize::from(self.grid_id(unit.owner, unit.kind))]
    }

    /// The same for someone who may be the companion of one.
    pub(super) fn grid_of(&self, e: &Entity) -> &NavGrid {
        let owner = self.units[usize::from(e.unit.0)].owner;
        &self.grids[usize::from(self.grid_id(owner, self.kind_of(e)))]
    }

    /// Lets people notice mines around them, and see that others are gone.
    pub(super) fn look_for_mines(&mut self) {
        if self.all_mines().is_empty() || !self.tick.is_multiple_of(LOOK_TICKS) {
            return;
        }
        self.lose_covered_mines();
        let mut wiser = self.find_mines();
        wiser.extend(self.miss_mines());
        wiser.sort_unstable();
        wiser.dedup();
        wiser.into_iter().for_each(|side| self.keep_away(side));
    }

    /// Whoever digs or builds where one lies takes it away.
    fn lose_covered_mines(&mut self) {
        let last = self.terrain.size() - 1;
        let covered = |m: &Mine| {
            let (x, z) = cell_at(m.at);
            !(self.terrain).takes_wire(usize::from(x).min(last), usize::from(z).min(last))
        };
        let mines = self.all_mines().iter().enumerate();
        let lost = mines.filter(|(_, m)| m.is_there() && covered(m));
        let lost: Vec<usize> = lost.map(|(i, _)| i).collect();
        self.lose_mines(&lost);
    }

    /// Returns the sides that have found some.
    fn find_mines(&mut self) -> Vec<PlayerId> {
        let mut found: Vec<(usize, PlayerId)> = Vec::new();
        for unit in &self.units {
            let far = self.data.unit(unit.kind).finds_mines.0;
            if far == Fx::ZERO || unit.members.is_empty() {
                continue;
            }
            let places = unit.members.iter();
            let places: Vec<Vec2> = places
                .map(|&m| self.entities[self.index_of(m)].pos)
                .collect();
            for (i, mine) in self.all_mines().iter().enumerate() {
                let new = mine.is_there() && !mine.is_known_to(unit.owner);
                if new && places.iter().any(|&at| is_within(at, mine.at, far)) {
                    found.push((i, unit.owner));
                }
            }
        }
        found.sort_unstable();
        found.dedup();
        let field = self.mines.0.get_or_insert_default();
        for &(i, side) in &found {
            field.mines[i].found.push(side);
        }
        found.into_iter().map(|(_, side)| side).collect()
    }

    /// Returns the sides that have seen that one is gone.
    fn miss_mines(&mut self) -> Vec<PlayerId> {
        let mut wiser = Vec::new();
        for i in 0..self.all_mines().len() {
            let mine = &self.all_mines()[i];
            let Some(sides) = &mine.missed else { continue };
            let seen = sides.iter().copied();
            let seen: Vec<PlayerId> = seen.filter(|&side| self.sees_spot(side, mine.at)).collect();
            let field = self.mines.0.get_or_insert_default();
            if let Some(sides) = &mut field.mines[i].missed {
                sides.retain(|side| !seen.contains(side));
            }
            wiser.extend(seen);
        }
        if let Some(field) = &mut self.mines.0 {
            let believed = |m: &Mine| m.missed.as_ref().is_none_or(|sides| !sides.is_empty());
            field.mines.retain(believed);
        }
        wiser
    }

    fn sees_spot(&self, side: PlayerId, at: Vec2) -> bool {
        !self.has_fog() || self.is_looked_at(&self.lookouts(side), at)
    }

    /// Takes some out of the ground. Those who see it know at the next look.
    fn lose_mines(&mut self, lost: &[usize]) {
        let Some(field) = &mut self.mines.0 else {
            return;
        };
        for &i in lost {
            let mine = &mut field.mines[i];
            let mut sides = mine.found.clone();
            sides.push(mine.owner);
            mine.missed = Some(sides);
        }
    }

    /// A shell that comes down on one takes it away. It does not go off, or a
    /// whole field would.
    pub(super) fn lose_mines_near(&mut self, at: Vec2, reach: Fx) {
        let mines = self.all_mines().iter().enumerate();
        let hit = mines.filter(|(_, m)| m.is_there() && is_within(m.at, at, reach));
        let hit: Vec<usize> = hit.map(|(i, _)| i).collect();
        self.lose_mines(&hit);
    }

    /// Mines go off below the enemies of those who laid them.
    pub(super) fn set_off_mines(&mut self, harm: &mut Harm) {
        let Some(id) = self.data.mine().filter(|_| !self.all_mines().is_empty()) else {
            return;
        };
        let reach = self.data.weapon(id).range;
        let steps_on = |e: &Entity, mine: &Mine| {
            let kind = self.data.unit(self.kind_of(e));
            is_within(e.pos, mine.at, reach + kind.radius)
                && kind.sets_off_mines.0
                && e.treads_on_mines()
                && self.units[usize::from(e.unit.0)].owner != mine.owner
        };
        let mines = self.all_mines().iter().enumerate();
        let set_off = mines
            .filter(|(_, mine)| mine.is_there() && self.entities.iter().any(|e| steps_on(e, mine)));
        let set_off: Vec<(usize, Vec2)> = set_off.map(|(i, mine)| (i, mine.at)).collect();
        let lost: Vec<usize> = set_off.iter().map(|&(i, _)| i).collect();
        self.lose_mines(&lost);
        if let Some(blast) = self.data.weapon(id).blast {
            for (_, at) in set_off {
                let burst = Burst {
                    weapon: id,
                    blast,
                    from: at,
                    at,
                    high: false,
                };
                self.go_off(burst, None, harm);
            }
        }
    }

    /// Has the people of a side keep away from the mines of others that they know
    /// of.
    fn keep_away(&mut self, side: PlayerId) {
        let Some(id) = self.data.mine() else { return };
        let reach = self.data.weapon(id).range;
        let known = self.mines_to_avoid(side);
        let count = self.data.classes().len();
        let mut wary = self.mines.0.iter().flat_map(|field| &field.wary);
        let place = wary.position(|&s| s == side);
        if place.is_none() && known.is_empty() {
            return;
        }
        let place = place.unwrap_or_else(|| self.part_from_others(side));
        for grid in &mut self.grids[(place + 1) * count..][..count] {
            grid.fear(reach, known.iter().copied());
        }
        // Whoever is at work does not go on with it there.
        for plan in self.trenches.iter_mut() {
            if plan.owner != Some(side) || plan.finished {
                continue;
            }
            for section in &mut plan.sections {
                if section.is_open(&self.terrain) && is_near_any(section.at, &known) {
                    section.valid = false;
                    self.trench_changes += 1;
                }
            }
        }
    }

    /// Gives a side grids of its own, which are still like the others. Whoever is
    /// on the way somewhere goes on without a stop. Returns its place among those
    /// who have some.
    fn part_from_others(&mut self, side: PlayerId) -> usize {
        let classes = self.data.classes().len();
        let own = self.grids[..classes].to_vec();
        self.grids.extend(own);
        let field = self.mines.0.get_or_insert_default();
        field.wary.push(side);
        let place = field.wary.len() - 1;
        for unit in 0..self.units.len() {
            let Unit { owner, kind, .. } = self.units[unit];
            let moves = |route: &FieldKey| owner == side && !is_way_back(*route);
            let Some(old) = self.units[unit].route.filter(moves) else {
                continue;
            };
            let new = (self.grid_id(owner, kind), old.1);
            self.flows.copy(old, new);
            self.units[unit].route = Some(new);
        }
        self.move_risk(side);
        place
    }
}

fn is_near_any(at: Vec2, mines: &[Vec2]) -> bool {
    let mut mines = mines.iter();
    mines.any(|&mine| is_within(mine, at, Fx::from_cm(AT_WORK_CM)))
}

/// The same as comparing the distance, but quick for whatever is far away.
fn is_within(a: Vec2, b: Vec2, reach: Fx) -> bool {
    let way = a - b;
    let far = |v: Fx| v > reach || -v > reach;
    !far(way.x) && !far(way.z) && way.length() <= reach
}

#[cfg(test)]
impl World {
    /// As if engineers of this side had been everywhere.
    pub(super) fn find_all_mines(&mut self, side: PlayerId) {
        for mine in &mut self.mines.0.get_or_insert_default().mines {
            mine.found.push(side);
        }
        self.keep_away(side);
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::fx::{Fx, Vec2};
    use crate::query::{Query, answer};
    use crate::snapshot::write_snapshot;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::battle::*;
    use crate::trench::LineKind;
    use crate::view::View;
    use crate::world::{Event, World};
    use alloc::vec;
    use alloc::vec::Vec;

    const ME: PlayerId = PlayerId(0);
    const THEM: PlayerId = PlayerId(1);
    /// Across the way from north to south, in the middle of the field.
    const LINE: [[i32; 2]; 2] = [[5_000, 6_000], [7_500, 6_000]];

    fn lay(w: &mut World, player: u8, units: &[UnitId], line_cm: &[[i32; 2]]) -> bool {
        let action = Action::LayMines {
            units: units.to_vec(),
            line_cm: line_cm.to_vec(),
            queue: false,
        };
        w.apply(PlayerId(player), &action)
    }

    fn mined(owner: PlayerId) -> World {
        let mut w = field();
        w.lay_mines(owner, &LINE);
        assert_eq!(count(&w), 10);
        w
    }

    fn count(w: &World) -> usize {
        w.mines(None).count()
    }

    fn known(w: &World, player: PlayerId) -> usize {
        w.mines(Some(player)).count()
    }

    fn left(w: &World, player: PlayerId) -> i32 {
        w.laid_left_m(player, LineKind::Mines, w.terrain())
    }

    fn members(w: &World, unit: UnitId) -> usize {
        w.units()[usize::from(unit.0)].members.len()
    }

    fn places(w: &World, unit: UnitId) -> Vec<Vec2> {
        let all = w.entities().iter().filter(|e| e.unit == unit);
        all.map(|e| e.pos).collect()
    }

    fn health(w: &World, unit: UnitId) -> i32 {
        let all = w.entities().iter().filter(|e| e.unit == unit);
        all.map(|e| e.health).sum()
    }

    /// Ticks until these have nothing to do any more. Counts the mines that went
    /// off on the way.
    fn finish(w: &mut World, units: &[UnitId], ticks: u32) -> (u32, usize) {
        let mut blasts = 0;
        for tick in 0..ticks {
            let idle = |&u: &UnitId| w.units()[usize::from(u.0)].orders.is_empty();
            if tick > 0 && units.iter().all(idle) {
                return (tick, blasts);
            }
            w.step();
            let events = w.events().iter();
            blasts += events.filter(|e| matches!(e, Event::Blast { .. })).count();
        }
        panic!("not done after {ticks} ticks");
    }

    #[test]
    fn sappers_lay_them_one_by_one_and_then_the_plan_is_over() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        assert_eq!(left(&w, ME), 12);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        assert_eq!(left(&w, ME), 2, "what is planned counts");
        let mut seen = Vec::new();
        for _ in 0..1_200 {
            w.step();
            seen.push(count(&w));
        }
        seen.dedup();
        assert_eq!(seen.first(), Some(&0));
        assert_eq!(seen.last(), Some(&10));
        assert!(seen.len() > 5, "{seen:?}");
        assert!(w.all_trenches().is_empty(), "nobody mends them");
        assert!(w.units()[0].orders.is_empty());
        assert_eq!((left(&w, ME), left(&w, THEM)), (2, 12));
        assert_eq!((known(&w, ME), known(&w, THEM)), (10, 0));
        // The next line ends where there are no more.
        assert!(lay(
            &mut w,
            0,
            &[sappers],
            &[[5_000, 8_000], [7_500, 8_000]]
        ));
        finish(&mut w, &[sappers], 1_200);
        assert_eq!((count(&w), left(&w, ME)), (12, 0));
        assert!(!lay(&mut w, 0, &[sappers], &LINE));
    }

    #[test]
    fn one_place_has_room_for_one_mine() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        // The second line is planned before there is anything of the first.
        let short = [[5_000, 6_000], [6_250, 6_000]];
        assert!(lay(&mut w, 0, &[sappers], &short));
        assert!(lay(&mut w, 0, &[sappers], &short));
        finish(&mut w, &[sappers], 1_200);
        run(&mut w, 200);
        assert_eq!((count(&w), left(&w, ME)), (5, 7));
        assert!(
            !lay(&mut w, 0, &[sappers], &short),
            "nothing is missing there"
        );
        let preview = Query::MinePreview {
            player: ME,
            line_cm: vec![[5_000, 6_000], [7_500, 6_000]],
        };
        let told = ask(&w, None, &preview);
        assert_eq!(told[..5], [7, 12, -1, -1, 8]);
        let left_cm: Vec<i32> = told[7..].chunks(5).map(|s| s[3]).collect();
        assert_eq!(left_cm.iter().filter(|&&cm| cm == 0).count(), 5);
        assert_eq!(left_cm.len(), 7);
    }

    #[test]
    fn engineers_do_not_work_beside_mines_that_they_have_found() {
        let line = vec![[5_000, 6_000], [7_500, 6_000]];
        let plan = |w: &mut World| {
            w.lay_mines(THEM, &[[6_200, 6_000], [6_450, 6_000]]);
            spawn(w, 0, "sappers", [5_000, 6_300])
        };
        // One digs from the west towards a mine that nobody knows of yet.
        let mut w = field();
        let sappers = plan(&mut w);
        let dig = Action::Dig {
            units: vec![sappers],
            line_cm: line.clone(),
            queue: false,
        };
        assert!(w.apply(ME, &dig));
        assert!(w.all_trenches()[0].sections.iter().all(|s| s.valid));
        finish(&mut w, &[sappers], 4_000);
        assert_eq!((count(&w), members(&w, sappers)), (1, 4));
        assert_eq!(w.terrain().surface(52, 60), Surface::Trench);
    }

    #[test]
    fn a_plan_that_is_dropped_leaves_what_is_in_the_ground() {
        let mut w = field();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        assert!(lay(&mut w, 0, &[sappers], &LINE));
        until(&mut w, 1_200, |w| count(w) >= 3);
        let trench = w.all_trenches()[0].id;
        assert!(w.apply(ME, &Action::AbandonTrench { trench }));
        run(&mut w, 200);
        assert!(w.all_trenches().is_empty());
        let there = count(&w) as i32;
        assert!((3..6).contains(&there), "{there}");
        assert_eq!(left(&w, ME), 12 - there);
    }

    #[test]
    fn only_enemies_set_them_off() {
        for (owner, expected) in [(ME, 0), (THEM, 1)] {
            let mut w = mined(owner);
            let squad = spawn(&mut w, 0, "squad", [6_250, 4_500]);
            go(&mut w, 0, squad, [6_250, 7_500], false);
            let (_, blasts) = finish(&mut w, &[squad], 600);
            assert_eq!(blasts.min(1), expected);
            assert_eq!(members(&w, squad) == 4, expected == 0);
            assert_eq!(count(&w), 10 - blasts);
        }
    }

    #[test]
    fn they_hurt_vehicles_and_nobody_at_all_during_a_truce() {
        for (kind, truce) in [("tank", false), ("truck", false), ("tank", true)] {
            let mut w = mined(THEM);
            if truce {
                w.declare_truce();
            }
            let it = spawn(&mut w, 0, kind, [6_250, 4_000]);
            let whole = health(&w, it);
            go(&mut w, 0, it, [6_250, 8_000], false);
            run(&mut w, 300);
            assert_eq!(health(&w, it) < whole, !truce, "{kind}");
            assert_eq!(count(&w) < 10, !truce);
        }
    }

    #[test]
    fn a_vehicle_gets_all_of_it_although_its_middle_is_far_from_the_mine() {
        let mut w = mined(THEM);
        let mine = w.mines(None).nth(5).unwrap().at;
        let tank = spawn(&mut w, 0, "tank", [6_250, 2_000]);
        let whole = health(&w, tank);
        // It is as far away as it can be and still set it off.
        let radius = w.data().unit(w.data().find_unit("tank").unwrap()).radius;
        w.entities[0].pos = mine - Vec2::new(Fx::ZERO, radius + Fx::from_cm(70));
        w.step();
        let pit = w.data().weapon(w.data().mine().unwrap());
        let armour = w.data().unit(w.data().find_unit("tank").unwrap()).armour;
        let most = pit.damage * armour.harm(pit, crate::armour::Side::Front) / 100;
        let lost = whole - health(&w, tank);
        assert!(lost * 10 >= most * 7, "{lost} of {most}");
    }

    #[test]
    fn whatever_does_not_touch_the_ground_sets_none_off() {
        let mut w = mined(THEM);
        let team = spawn(&mut w, 0, "team", [6_250, 5_000]);
        let mine = w.mines(None).nth(5).unwrap().at;
        for e in &mut w.entities {
            let is_drone = e.is_companion();
            e.pos = if is_drone {
                mine
            } else {
                Vec2::from_cm([1_000, 1_000])
            };
        }
        w.step();
        assert_eq!((count(&w), members(&w, team)), (10, 3));
    }

    /// Where these have got to in the end, how many mines went off, and how long
    /// it took.
    fn cross(kind: &str, scout: bool, width: [i32; 2]) -> (usize, u32) {
        let mut w = field();
        w.lay_mines(THEM, &[[width[0], 6_000], [width[1], 6_000]]);
        if scout {
            // They stand just near enough to see all of them, one after another.
            let sappers = spawn(&mut w, 0, "sappers", [width[0], 5_400]);
            go(&mut w, 0, sappers, [width[1], 5_400], false);
            finish(&mut w, &[sappers], 2_000);
            assert_eq!(known(&w, ME), count(&w));
        }
        let unit = spawn(&mut w, 0, kind, [6_250, 3_500]);
        go(&mut w, 0, unit, [6_250, 8_500], false);
        let (ticks, blasts) = finish(&mut w, &[unit], 2_000);
        let end = Vec2::from_cm([6_250, 8_500]);
        let there = |at: &Vec2| (*at - end).length() < Fx::from_int(6);
        assert!(places(&w, unit).iter().all(there), "{kind}");
        (blasts, ticks)
    }

    #[test]
    fn those_who_know_of_them_go_round() {
        for kind in ["squad", "truck", "tank"] {
            assert!(cross(kind, false, [5_600, 6_900]).0 > 0, "{kind}");
            assert_eq!(cross(kind, true, [5_600, 6_900]).0, 0, "{kind}");
        }
    }

    #[test]
    fn whoever_hovers_goes_straight_over_mines_that_everybody_knows_of() {
        let mut w = aloft();
        w.lay_mines(THEM, &LINE);
        w.find_all_mines(ME);
        let drones = spawn(&mut w, 0, "drones", [6_250, 4_000]);
        go(&mut w, 0, drones, [6_250, 8_000], false);
        let (mut aside, mut ticks) = (Fx::ZERO, 0);
        while !w.unit_is_idle(drones) || ticks == 0 {
            w.step();
            ticks += 1;
            assert!(ticks < 200, "it takes too long");
            for at in places(&w, drones) {
                let way = at.x - Fx::from_cm(6_250);
                aside = aside.max(way).max(-way);
            }
        }
        assert!(aside < Fx::from_int(5), "{aside:?}");
        assert_eq!((count(&w), members(&w, drones)), (10, 3));
    }

    #[test]
    fn nobody_is_locked_in_by_mines() {
        // From one edge of the map to the other, so that there is no way round.
        let (blasts, ticks) = cross("squad", true, [400, 12_400]);
        assert!(blasts > 0);
        assert!(ticks < 400, "{ticks}");
    }

    #[test]
    fn only_those_with_an_eye_for_them_find_any_and_only_close_by() {
        let mut w = mined(THEM);
        let squad = spawn(&mut w, 0, "squad", [5_600, 5_500]);
        run(&mut w, 20);
        assert_eq!(known(&w, ME), 0, "{squad:?}");
        spawn(&mut w, 0, "sappers", [5_600, 5_200]);
        run(&mut w, 20);
        let some = known(&w, ME);
        assert!((1..9).contains(&some), "{some}");
        let near = |w: &World| {
            let known = w.mines(Some(ME)).map(|m| m.at);
            let us: Vec<Vec2> = places(w, UnitId(1));
            known
                .into_iter()
                .all(|at| us.iter().any(|&e| (e - at).length() < Fx::from_int(9)))
        };
        assert!(near(&w));
        assert!(
            w.grids_of(THEM)
                .iter()
                .zip(w.grids_of(PlayerId(2)))
                .all(|(a, b)| a.changes() == b.changes())
        );
    }

    #[test]
    fn those_who_are_on_their_way_when_they_find_out_do_not_stop() {
        let mut w = field();
        // So few that the sappers find all of them from one place.
        w.lay_mines(THEM, &[[5_900, 6_000], [6_650, 6_000]]);
        spawn(&mut w, 0, "sappers", [6_250, 2_500]);
        let squad = spawn(&mut w, 0, "squad", [6_250, 2_000]);
        go(&mut w, 0, UnitId(0), [6_250, 5_400], false);
        go(&mut w, 0, squad, [6_250, 9_500], false);
        let mut found_at = None;
        let mut before = places(&w, squad);
        let mut still = 0;
        for tick in 0..500 {
            w.step();
            if found_at.is_none() && known(&w, ME) > 0 {
                found_at = Some(tick);
            }
            let now = places(&w, squad);
            let there = now.iter().any(|at| at.z > Fx::from_int(92));
            if now.iter().zip(&before).any(|(a, b)| a == b) && tick > 5 && !there {
                still += 1;
            }
            before = now;
        }
        assert!(found_at.is_some());
        assert_eq!((count(&w), members(&w, squad)), (3, 4));
        assert!(still < 10, "{still}");
        assert!(before.iter().all(|at| at.z > Fx::from_int(90)));
    }

    fn ask(w: &World, view: Option<&View>, query: &Query) -> Vec<i32> {
        let mut out = Vec::new();
        answer(w, view, query, &mut out);
        out
    }

    /// Everything that the page of a player can ask for or is told.
    fn all_that_is_told(w: &World, view: &View) -> Vec<Vec<i32>> {
        let mut told = vec![Vec::new()];
        write_snapshot(w, Some(view), &[], &mut told[0]);
        let units = vec![UnitId(0), UnitId(1)];
        let line_cm = LINE.to_vec();
        let (player, at_cm) = (view.player(), [6_250, 6_000]);
        for query in [
            Query::Routes {
                units: units.clone(),
            },
            Query::Trenches,
            Query::Mines,
            Query::Structures,
            Query::Claims,
            Query::MinePreview {
                player,
                line_cm: line_cm.clone(),
            },
            Query::WirePreview {
                player,
                line_cm: line_cm.clone(),
            },
            Query::TrenchPreview { player, line_cm },
            Query::Places {
                player,
                units: units.clone(),
                to_cm: at_cm,
                towards_cm: None,
                queue: false,
            },
            Query::SitePreview {
                player,
                kind: "hut".into(),
                at_cm,
                towards_cm: [6_250, 0],
            },
            Query::Cover {
                unit: Some(UnitId(0)),
                at_cm,
                reach: 5,
            },
            Query::OpenTo { units },
        ] {
            told.push(ask(w, Some(view), &query));
        }
        told
    }

    #[test]
    fn nothing_that_a_page_is_told_gives_a_mine_away() {
        for fog in [true, false] {
            let battle = |mines: bool| {
                let mut w = field();
                if fog {
                    w.raise_fog();
                }
                spawn(&mut w, 0, "squad", [6_250, 2_000]);
                spawn(&mut w, 0, "truck", [7_000, 2_000]);
                spawn(&mut w, 1, "squad", [6_250, 12_000]);
                if mines {
                    w.lay_mines(THEM, &LINE);
                }
                go(&mut w, 0, UnitId(0), [6_250, 9_000], false);
                go(&mut w, 0, UnitId(1), [7_000, 9_000], false);
                let view = View::new(ME, &w);
                (w, view)
            };
            let [mut with, mut without] = [true, false].map(battle);
            let mut same = 0;
            loop {
                let told = [&with, &without].map(|(w, view)| all_that_is_told(w, view));
                if with.0.mines(None).count() < 10 {
                    break;
                }
                assert_eq!(told[0], told[1], "after {same} ticks");
                same += 1;
                assert!(same < 400, "nobody stepped on any");
                for (w, view) in [&mut with, &mut without] {
                    w.step();
                    view.look(w);
                }
            }
            assert!(same > 50);
        }
    }

    #[test]
    fn a_page_shows_own_ones_and_those_that_were_found() {
        let mut w = mined(THEM);
        w.lay_mines(ME, &[[5_000, 9_000], [5_500, 9_000]]);
        spawn(&mut w, 0, "sappers", [5_000, 5_500]);
        run(&mut w, 10);
        let view = View::new(ME, &w);
        let told = ask(&w, Some(&view), &Query::Mines);
        let mines: Vec<&[i32]> = told.chunks(3).collect();
        let own = mines.iter().filter(|m| m[2] == 0).count();
        assert_eq!(own, 2);
        assert_eq!(mines.len(), known(&w, ME));
        assert!(mines.len() > 2 && mines.len() < 12);
        assert_eq!(ask(&w, None, &Query::Mines).len(), 3 * 12);
    }

    #[test]
    fn a_shell_takes_those_away_that_it_comes_down_on() {
        let mut w = mined(THEM);
        w.spawn_unit(
            ME,
            w.data().find_unit("squad").unwrap(),
            Vec2::from_cm([1_000, 1_000]),
        );
        let at = w.mines(None).nth(4).unwrap().at;
        w.lose_mines_near(at, Fx::from_int(2));
        assert_eq!(count(&w), 9, "the next one is further away");
        let mortars = spawn(&mut w, 0, "mortars", [6_250, 1_500]);
        let before = count(&w);
        assert!(fire_at(&mut w, mortars, [6_250, 6_000], false));
        run(&mut w, 1_200);
        assert!(count(&w) < before);
    }

    #[test]
    fn one_that_goes_unseen_is_there_for_those_who_knew_until_they_look() {
        let mut w = field();
        w.raise_fog();
        w.lay_mines(ME, &LINE);
        let squad = spawn(&mut w, 0, "squad", [6_250, 6_600]);
        run(&mut w, 10);
        let at = w.mines(None).next().unwrap().at;
        // Nobody is near when it goes.
        for e in &mut w.entities {
            e.pos = Vec2::from_cm([12_000, 12_400]);
        }
        run(&mut w, 1);
        w.lose_mines_near(at, Fx::from_cm(50));
        run(&mut w, 20);
        assert_eq!((count(&w), known(&w, ME), left(&w, ME)), (9, 10, 2));
        go(&mut w, 0, squad, [6_250, 7_000], false);
        finish(&mut w, &[squad], 800);
        assert_eq!((count(&w), known(&w, ME), left(&w, ME)), (9, 9, 3));
    }

    #[test]
    fn whoever_digs_there_takes_them_away() {
        let mut w = mined(ME);
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_000]);
        let dig = Action::Dig {
            units: vec![sappers],
            line_cm: vec![[5_800, 5_900], [6_800, 5_900]],
            queue: false,
        };
        assert!(w.apply(ME, &dig));
        finish(&mut w, &[sappers], 1_500);
        run(&mut w, 10);
        assert!(count(&w) < 10);
        let on_open_ground = |w: &World| {
            w.mines(None).all(|m| {
                let [x, z] = m.at.to_cm().map(|cm| cm as usize / 100);
                w.terrain().surface(x, z) != Surface::Trench
            })
        };
        assert!(on_open_ground(&w));
        assert_eq!(known(&w, ME), count(&w));
    }

    #[test]
    fn battles_without_any_know_nothing_of_all_this() {
        let mut w = field();
        spawn(&mut w, 0, "squad", [6_250, 6_600]);
        run(&mut w, 20);
        assert!(w.mines.0.is_none());
        assert_eq!(w.grids.len(), w.data().classes().len());
        let _: &Terrain = w.terrain();
    }
}
