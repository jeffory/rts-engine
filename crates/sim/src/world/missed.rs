//! What has changed without a side seeing it: a bunker that has fallen or is
//! taken, a trench that is mended, a low wall or wire that is flat.
//!
//! To refuse an order because of that would tell of it. So whoever cannot see how
//! something is can send people there. The order is over as soon as somebody on
//! their side sees it, or stands there.

use super::{Event, Order, World};
use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::sight::Eyes;
use crate::structure::{Structure, StructureId};
use crate::terrain::Terrain;
use crate::trench::{Section, TrenchId, TrenchPlan};
use alloc::vec::Vec;

/// How often those who look for something there set off again.
const AGAIN_TICKS: u32 = 20;
/// How often it is noted what a side sees of the places where its units go later.
const NOTE_TICKS: u32 = 5;

impl World {
    /// Everybody who takes part, each once.
    fn sides(&self) -> Vec<PlayerId> {
        let mut sides: Vec<PlayerId> = self.units.iter().map(|u| u.owner).collect();
        sides.sort_unstable();
        sides.dedup();
        sides
    }

    /// A structure, or what is left of one that a side did not see fall.
    pub(super) fn structure_or_ruin(&self, id: StructureId) -> Option<&Structure> {
        let fallen = || self.fallen.0.iter().flatten().find(|s| s.id == id);
        self.structure(id).or_else(fallen)
    }

    /// Whether a player knows how a structure is now. This has to agree with
    /// `View`, which remembers it as it was until somebody sees the middle of it.
    fn knows_state_of(&self, player: PlayerId, s: &Structure) -> bool {
        let own = |unit: crate::command::UnitId| self.units[usize::from(unit.0)].owner == player;
        !self.has_fog()
            || s.garrison.is_some_and(own)
            || s.owner == player && !s.finished
            || self.is_looked_at(&self.lookouts(player), s.site.at)
    }

    /// The same for the side of a unit, or somebody on it stands there.
    pub(super) fn has_found_out(&self, unit: usize, id: StructureId) -> bool {
        let player = self.units[unit].owner;
        self.structure_or_ruin(id).is_none_or(|s| {
            let def = self.data.structure(s.kind);
            let there = |p: Vec2| s.site.distance(def, p) <= Fx::from_cm(super::unseen::THERE_CM);
            self.anybody(player, there) || self.knows_state_of(player, s)
        })
    }

    /// Whether a unit can go into a structure, as far as its side can know.
    pub(super) fn may_enter(&self, unit: usize, id: StructureId) -> bool {
        let player = self.units[unit].owner;
        let hidden = |s: &Structure| s.finished && !self.knows_state_of(player, s);
        let ruin = self.structure_or_ruin(id);
        self.can_enter(unit, id) || ruin.is_some_and(|s| self.fits_into(unit, s) && hidden(s))
    }

    /// The same for whether there is anything for builders to do.
    pub(super) fn may_need_work(&self, player: PlayerId, id: StructureId) -> bool {
        let hidden = |s: &Structure| s.finished && !self.knows_state_of(player, s);
        self.needs_work(id) || self.structure_or_ruin(id).is_some_and(hidden)
    }

    /// Remembers a structure that has just fallen. Those inside may have been the
    /// only ones to see it, so whether anybody did is only asked once the dead are
    /// gone.
    pub(super) fn remember_fallen(&mut self, s: &Structure) {
        if self.has_fog() {
            let garrison = None;
            let fallen = self.fallen.0.get_or_insert_default();
            fallen.push(Structure {
                garrison,
                ..s.clone()
            });
        }
    }

    /// Forgets those of the last tick that every side has seen fall.
    pub(super) fn forget_fallen_in_sight(&mut self) {
        let Some(mut fallen) = self.fallen.0.take() else {
            return;
        };
        let fell = |e: &&Event| matches!(e, Event::Collapse { .. });
        let known = fallen
            .len()
            .saturating_sub(self.events.iter().filter(fell).count());
        let mut new = fallen.split_off(known);
        let sides = self.sides();
        new.retain(|s| sides.iter().any(|&side| !self.knows_state_of(side, s)));
        fallen.extend(new);
        self.fallen = Added((!fallen.is_empty()).then_some(fallen));
    }

    /// Notes for orders that come later whether their side sees that they come to
    /// nothing. By the time it is their turn nobody may look there any more.
    pub(super) fn note_what_is_over(&mut self) {
        for i in 0..self.units.len() {
            if !(self.tick + i as u32).is_multiple_of(NOTE_TICKS) {
                continue;
            }
            for k in 1..self.units[i].orders.len() {
                let (id, possible) = match self.units[i].orders[k] {
                    Order::Enter { structure, .. } => (structure, self.can_enter(i, structure)),
                    Order::Build {
                        structure,
                        mends: true,
                        ..
                    } => (structure, self.needs_work(structure)),
                    _ => continue,
                };
                if possible || self.has_found_out(i, id) {
                    self.units[i].orders[k].note_over(!possible);
                }
            }
        }
    }

    /// Whether an order to a structure has come to its end, if there is nothing
    /// to do there. Their side has to know that.
    pub(super) fn is_over_at(&self, unit: usize, id: StructureId, noted: Added<bool>) -> bool {
        noted.0.is_some() || self.has_found_out(unit, id)
    }

    /// What there may be in a place besides what is there, as far as a player can
    /// know: nothing, or a structure that has fallen.
    pub(super) fn guesses_at(&self, player: PlayerId, at: Vec2) -> Vec<Vec<Structure>> {
        let hidden = |s: &Structure| {
            let distance = s.site.distance(self.data.structure(s.kind), at);
            distance == Fx::ZERO && !self.knows_state_of(player, s)
        };
        let seen: Vec<Structure> = {
            let all = self.structures.iter();
            all.filter(|s| !hidden(s)).cloned().collect()
        };
        let fallen = self.fallen.0.iter().flatten().filter(|s| hidden(s));
        let with = |s: &Structure| seen.iter().chain([s]).cloned().collect();
        let mut guesses: Vec<Vec<Structure>> = fallen.map(with).collect();
        if seen.len() < self.structures.len() {
            guesses.push(seen);
        }
        guesses
    }

    /// Whether these see how a finished section is. `View` goes by the middle of
    /// it for damage, and by each cell for what is laid there.
    pub(super) fn see_change(&self, eyes: &[Eyes], section: &Section) -> bool {
        match section.laid() {
            Some(_) => self.see_section(eyes, section),
            None => !self.has_fog() || self.is_looked_at(eyes, section.at),
        }
    }

    /// Notes who does not see that a section of a finished trench has just been
    /// mended.
    pub(super) fn note_mended(&mut self, plan: usize, section: usize) {
        let there = &self.trenches[plan];
        let done = !there.sections[section].is_open(&self.terrain);
        if !there.finished || !done || !self.has_fog() {
            return;
        }
        let mut sides = self.sides();
        sides.retain(|&side| !self.see_change(&self.lookouts(side), &there.sections[section]));
        self.trenches[plan].sections[section].be_missed_by(sides);
    }

    /// Changes the ground in a way that can break low walls and wire, and notes
    /// where that happens without their owners seeing it.
    pub(super) fn break_laid(&mut self, change: impl FnOnce(&mut Terrain)) {
        let mut standing: Vec<(usize, usize)> = Vec::new();
        for (p, plan) in self.trenches.iter().enumerate() {
            if self.has_fog() && plan.finished && plan.laid().is_some() && plan.owner.is_some() {
                let sections = plan.sections.iter().enumerate();
                let sections = sections.filter(|(_, s)| s.stands(&self.terrain));
                standing.extend(sections.map(|(k, _)| (p, k)));
            }
        }
        change(&mut self.terrain);
        for (p, k) in standing {
            let section = &self.trenches[p].sections[k];
            let owner = self.trenches[p].owner;
            if let Some(owner) = owner.filter(|_| !section.stands(&self.terrain)) {
                let seen = self.see_change(&self.lookouts(owner), section);
                let sides = if seen { Vec::new() } else { Vec::from([owner]) };
                self.trenches[p].sections[k].be_missed_by(sides);
            }
        }
    }

    /// A trench where a player can send people to dig, as far as they can know.
    pub(super) fn plan_known_to(&self, player: PlayerId, id: TrenchId) -> Option<&TrenchPlan> {
        let hidden = || {
            let mut all = self.trenches.iter();
            all.find(|p| p.id == id && self.is_mended_unseen(p, player))
        };
        self.plan(id).or_else(hidden)
    }

    /// Whether a side may still take a section for one that is damaged, or for a
    /// low wall or wire that stands.
    pub(super) fn has_missed(&self, player: PlayerId, section: &Section) -> bool {
        self.has_fog() && section.missed_by().contains(&player)
    }

    fn is_mended_unseen(&self, plan: &TrenchPlan, player: PlayerId) -> bool {
        let mended = |s: &Section| self.has_missed(player, s) && !s.is_open(&self.terrain);
        plan.finished && plan.sections.iter().any(mended)
    }

    /// The nearest section that a unit can get to and which its side may still take
    /// for damaged.
    pub(super) fn mended_unseen(
        &self,
        unit: usize,
        id: TrenchId,
        from: Vec2,
        reachable: impl Fn(Vec2) -> bool,
    ) -> Option<Vec2> {
        let player = self.units[unit].owner;
        let sections = &self.plan_known_to(player, id)?.sections;
        let hidden = sections
            .iter()
            .filter(|s| self.has_missed(player, s) && !s.is_open(&self.terrain) && reachable(s.at));
        hidden.map(|s| s.at).min_by_key(|&at| (at - from).length())
    }

    /// Whether a unit that finds nothing to dig in a trench is still on its way to
    /// a section that its side takes for damaged. Now and then it sets off again.
    pub(super) fn looks_for_damage(&self, unit: usize, id: TrenchId) -> bool {
        let me = &self.units[unit];
        let walks = |m: &super::EntityId| self.entities[self.index_of(*m)].goal.is_some();
        let its_turn = (self.tick + unit as u32).is_multiple_of(AGAIN_TICKS);
        me.waiting
            && self.plan_known_to(me.owner, id).is_some()
            && (!its_turn || me.members.iter().any(walks))
    }
}

impl Order {
    fn note_over(&mut self, is_over: bool) {
        if let Order::Enter { over, .. } | Order::Build { over, .. } = self {
            *over = Added(is_over.then_some(true));
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, UnitId};
    use crate::fx::Vec2;
    use crate::structure::StructureId;
    use crate::testing::battle::*;
    use crate::testing::dark::Thing::{Bunker, Nothing};
    use crate::testing::dark::*;
    use crate::trench::LineKind;
    use crate::view::View;
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;
    use core::ops::Range;

    /// The engineers in the south, see `dark`.
    const SAPPERS: UnitId = UnitId(0);
    const STRUCTURES: &str = "\"structures\"";
    const TRENCHES: &str = "\"trenches\"";
    const WORK: &str = r#"{"work":{"unit":0}}"#;

    /// Somebody looks at the north for a moment, so that the player knows it.
    fn scout(w: &mut World, view: &mut View) {
        let scout = spawn(w, ME.0, "truck", [6_000, 2_000]);
        step(w, view, 20);
        w.kill(scout);
        step(w, view, 20);
    }

    fn enter(structure: StructureId, queue: bool) -> Action {
        Action::Enter {
            units: vec![SAPPERS],
            structure,
            queue,
        }
    }

    fn mend(structure: StructureId, queue: bool) -> Action {
        Action::ResumeBuilding {
            units: vec![SAPPERS],
            structure,
            queue,
        }
    }

    /// Where the way of the engineers ends, as the player is shown it.
    fn way_ends(w: &World) -> Option<[i32; 2]> {
        w.route_ahead(SAPPERS).way.last().map(|at| at.to_cm())
    }

    /// Whether anybody of the player sees the ground at a point.
    fn is_seen(w: &World, at: [i32; 2]) -> bool {
        w.is_looked_at(&w.lookouts(ME), Vec2::from_cm(at))
    }

    /// What can become of a bunker while nobody looks.
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Fate {
        Stays,
        Falls,
        IsMended,
        IsTaken,
    }
    use Fate::{Falls, IsMended, IsTaken, Stays};

    /// The player remembers a damaged bunker that stands empty.
    fn remembered() -> (World, View, StructureId) {
        let (mut w, mut view) = dark(Bunker, false);
        let id = w.structures()[0].id;
        w.strike_structures(&[(id, 100)]);
        scout(&mut w, &mut view);
        assert!(!is_seen(&w, SITE));
        (w, view, id)
    }

    fn befall(w: &mut World, view: &mut View, id: StructureId, fate: Fate) {
        match fate {
            Stays => {}
            Falls => w.strike_structures(&[(id, 4_000)]),
            IsMended => {
                let whole = w.data().structure(0).health;
                w.structures[0].health = whole;
            }
            IsTaken => {
                let squad = spawn(w, THEM.0, "squad", [6_000, 3_400]);
                assert!(crate::testing::battle::enter(w, THEM.0, squad, id));
                until(w, 100, |w| w.is_all_inside(usize::from(squad.0), id));
            }
        }
        step(w, view, 40);
    }

    #[test]
    fn an_order_to_a_bunker_does_not_tell_what_has_become_of_it() {
        for (order, fates) in [
            (enter as fn(StructureId, bool) -> Action, [Falls, IsTaken]),
            (mend, [Falls, IsMended]),
        ] {
            // What the player is told until somebody sees it.
            let told = |fate: Fate| {
                let (mut w, mut view, id) = remembered();
                befall(&mut w, &mut view, id, fate);
                assert!(w.apply(ME, &order(id, false)), "{fate:?}");
                let mut told = Vec::new();
                while !is_seen(&w, SITE) {
                    let idle = w.unit_is_idle(SAPPERS);
                    let answers = [STRUCTURES, WORK].map(|q| asked(&w, &view, q));
                    told.push((idle, way_ends(&w), answers));
                    assert!(told.len() < 3_000, "nobody goes there: {fate:?}");
                    step(&mut w, &mut view, 1);
                }
                // From here on they know, and that is the end of it.
                if fate != Stays {
                    let left = until(&mut w, 40, |w| w.unit_is_idle(SAPPERS));
                    assert!(left <= 10, "{fate:?} after {left} ticks");
                }
                told
            };
            let expected = told(Stays);
            assert!(expected.len() > 100);
            for fate in fates {
                let told = told(fate);
                let same = told.iter().zip(&expected).take_while(|(a, b)| a == b);
                assert_eq!(same.count(), told.len().min(expected.len()), "{fate:?}");
            }
        }
    }

    #[test]
    fn a_bunker_that_falls_while_they_are_on_their_way_ends_nothing_before_they_see_it() {
        for order in [enter, mend] {
            let (mut w, mut view, id) = remembered();
            assert!(w.apply(ME, &order(id, false)));
            step(&mut w, &mut view, 60);
            befall(&mut w, &mut view, id, Falls);
            until(&mut w, 3_000, |w| {
                is_seen(w, SITE) || w.unit_is_idle(SAPPERS)
            });
            assert!(is_seen(&w, SITE));
            until(&mut w, 10, |w| w.unit_is_idle(SAPPERS));
        }
    }

    #[test]
    fn a_garrison_that_dies_as_the_walls_fall_tells_nobody() {
        let (mut w, mut view) = dark(Nothing, false);
        let id = hut(&mut w, SITE);
        let squad = spawn(&mut w, ME.0, "squad", [6_000, 3_400]);
        assert!(crate::testing::battle::enter(&mut w, ME.0, squad, id));
        until(&mut w, 100, |w| w.is_all_inside(usize::from(squad.0), id));
        for e in &mut w.entities {
            e.health = if e.unit == squad { 1 } else { e.health };
        }
        // The last shell of a tank brings it down on them.
        w.strike_structures(&[(id, 395)]);
        step(&mut w, &mut view, 1);
        let tank = spawn(&mut w, THEM.0, "tank", [6_000, 600]);
        assert!(fire_at(&mut w, tank, SITE, false));
        until(&mut w, 2_000, |w| w.structures().is_empty());
        w.kill(tank);
        assert_eq!(alive(&w, squad), 0);
        assert!(w.apply(ME, &mend(id, false)));
    }

    #[test]
    fn whatever_their_side_has_seen_sends_nobody_there_later() {
        for (order, fate) in [
            (enter as fn(_, _) -> _, IsTaken),
            (mend, IsMended),
            (mend, Falls),
        ] {
            let (mut w, mut view, id) = remembered();
            go(&mut w, ME.0, SAPPERS, [2_000, 9_000], false);
            assert!(w.apply(ME, &order(id, true)));
            let taken = |w: &World| w.units()[0].orders.len();
            assert_eq!(taken(&w), 2);
            befall(&mut w, &mut view, id, fate);
            scout(&mut w, &mut view);
            until(&mut w, 600, |w| taken(w) < 2);
            run(&mut w, 2);
            assert!(w.unit_is_idle(SAPPERS), "{fate:?}");
        }
    }

    #[test]
    fn an_order_to_a_bunker_in_sight_is_answered_as_before() {
        for fog in [true, false] {
            for (order, fate) in [
                (enter as fn(_, _) -> _, Falls),
                (enter, IsTaken),
                (mend, Falls),
                (mend, IsMended),
            ] {
                let (mut w, mut view, id) = remembered();
                match fog {
                    true => _ = spawn(&mut w, ME.0, "truck", [6_000, 2_000]),
                    false => w.lift_fog(),
                }
                befall(&mut w, &mut view, id, fate);
                assert!(!w.apply(ME, &order(id, false)), "{fate:?} {fog}");
            }
        }
    }

    /// The player remembers a trench that is damaged in one place, or in two. The
    /// second is behind a corner, where nobody at the first one sees it.
    fn broken(both: bool) -> (World, View) {
        let (mut w, mut view) = dark(Nothing, false);
        let line: &[[i32; 2]] = match both {
            true => &[[9_000, 3_050], [7_050, 3_050], [7_050, 1_000]],
            false => &LINE,
        };
        w.terrain.dig_trench(line);
        w.note_trench(line);
        if both {
            (0..29).for_each(|z| w.terrain.build_wall(74, z, 500));
            fill(&mut w, 86..88, 29..33);
            fill(&mut w, 69..73, 12..15);
        } else {
            fill(&mut w, 66..69, 29..33);
        }
        scout(&mut w, &mut view);
        assert!(!asked(&w, &view, TRENCHES).is_empty());
        (w, view)
    }

    fn fill(w: &mut World, x: Range<usize>, z: Range<usize>) {
        let cells = x.flat_map(|x| z.clone().map(move |z| (x, z)));
        cells.for_each(|(x, z)| w.terrain.ruin(x, z, 0));
    }

    /// Others come, mend what there is as far south as that, and leave.
    fn mend_unseen(w: &mut World, view: &mut View, south: i32) {
        let moles = spawn(w, THEM.0, "moles", [7_000, 1_600]);
        let trench = w.all_trenches()[0].id;
        let units = vec![moles];
        let queue = false;
        assert!(w.apply(
            THEM,
            &Action::ResumeDigging {
                units,
                trench,
                queue
            }
        ));
        let whole = |w: &World| {
            let sections = w.all_trenches()[0].sections.iter();
            let mut sections = sections.filter(|s| s.at.z.to_cm() <= south);
            sections.all(|s| !s.is_open(w.terrain()))
        };
        for _ in 0..2_000 {
            if whole(w) {
                break;
            }
            step(w, view, 1);
        }
        assert!(whole(w));
        w.kill(moles);
        step(w, view, 40);
    }

    fn resume(w: &World) -> Action {
        Action::ResumeDigging {
            units: vec![SAPPERS],
            trench: w.all_trenches()[0].id,
            queue: false,
        }
    }

    #[test]
    fn an_order_to_mend_a_trench_does_not_tell_that_somebody_has() {
        let told = |mended: bool| {
            let (mut w, mut view) = broken(false);
            if mended {
                mend_unseen(&mut w, &mut view, 12_800);
            }
            assert!(w.apply(ME, &resume(&w)), "{mended}");
            let mut told = Vec::new();
            while !is_seen(&w, [6_750, 3_050]) {
                let idle = w.unit_is_idle(SAPPERS);
                let known = [TRENCHES, WORK].map(|q| asked(&w, &view, q));
                told.push((idle, known));
                assert!(told.len() < 3_000, "nobody goes there: {mended}");
                step(&mut w, &mut view, 1);
            }
            if mended {
                until(&mut w, 40, |w| w.unit_is_idle(SAPPERS));
                step(&mut w, &mut view, 20);
                assert!(asked(&w, &view, TRENCHES).is_empty());
            }
            told
        };
        let (expected, told) = (told(false), told(true));
        assert!(expected.len() > 100);
        let same = told.iter().zip(&expected).take_while(|(a, b)| a == b);
        assert_eq!(same.count(), told.len().min(expected.len()));
    }

    #[test]
    fn after_the_damage_that_is_there_they_look_at_the_rest_that_they_know_of() {
        let (mut w, mut view) = broken(true);
        mend_unseen(&mut w, &mut view, 2_000);
        assert!(w.all_trenches()[0].needs_work(w.terrain()));
        assert!(w.apply(ME, &resume(&w)));
        for _ in 0..6_000 {
            if w.unit_is_idle(SAPPERS) {
                break;
            }
            step(&mut w, &mut view, 1);
        }
        assert!(w.unit_is_idle(SAPPERS));
        step(&mut w, &mut view, 20);
        assert!(asked(&w, &view, TRENCHES).is_empty());
        assert!(!w.all_trenches()[0].needs_work(w.terrain()));
    }

    #[test]
    fn a_trench_that_their_side_has_seen_whole_needs_nobody() {
        let (mut w, mut view) = broken(false);
        mend_unseen(&mut w, &mut view, 12_800);
        scout(&mut w, &mut view);
        assert!(asked(&w, &view, TRENCHES).is_empty());
        assert!(!w.apply(ME, &resume(&w)));
        // Those who did it know, and so does everybody without fog.
        let (mut w, mut view) = broken(false);
        mend_unseen(&mut w, &mut view, 12_800);
        let moles = spawn(&mut w, THEM.0, "moles", [6_700, 11_000]);
        let units = vec![moles];
        let trench = w.all_trenches()[0].id;
        let queue = false;
        assert!(!w.apply(
            THEM,
            &Action::ResumeDigging {
                units,
                trench,
                queue
            }
        ));
        w.lift_fog();
        assert!(!w.apply(ME, &resume(&w)));
    }

    /// Whether the player's tank takes an order to fire at the site from so far
    /// away, and whether the page says that it can.
    fn fires(w: &mut World, view: &View, from: i32) -> (bool, bool) {
        w.kill(SAPPERS);
        let tank = spawn(w, ME.0, "tank", [6_000, SITE[1] + from]);
        let query = alloc::format!(
            r#"{{"fire_at":{{"player":0,"units":[{}],"at_cm":{SITE:?}}}}}"#,
            tank.0
        );
        // It fires, or does so but falls short.
        let says = asked(w, view, &query)[1] < 2;
        (fire_at(w, tank, SITE, false), says)
    }

    #[test]
    fn an_order_to_fire_at_a_bunker_does_not_tell_that_it_has_fallen() {
        // Its near wall is in range of the cannon, and its middle is not.
        const FROM: i32 = 6_100;
        for fate in [Stays, Falls] {
            let (mut w, mut view, id) = remembered();
            befall(&mut w, &mut view, id, fate);
            assert_eq!(fires(&mut w, &view, FROM), (true, true), "{fate:?}");
            assert!(!is_seen(&w, SITE));
            // They cannot reach it, so they go on after a while like others.
            let tank = UnitId(w.units().len() as u16 - 1);
            let action = Action::Move {
                units: vec![tank],
                to_cm: [2_000, 9_000],
                queue: true,
                attack: false,
                towards_cm: None,
                together: false,
            };
            assert!(w.apply(ME, &action));
            until(&mut w, 1_000, |w| w.unit_is_idle(tank));
        }
        // Whoever sees that it is gone is told so, and that is too far for all.
        let (mut w, mut view, id) = remembered();
        befall(&mut w, &mut view, id, Falls);
        scout(&mut w, &mut view);
        spawn(&mut w, ME.0, "truck", [6_000, 2_000]);
        step(&mut w, &mut view, 20);
        assert_eq!(fires(&mut w, &view, FROM), (false, false));
        let (mut w, view, _) = remembered();
        assert_eq!(fires(&mut w, &view, FROM + 300), (false, false));
    }

    /// The player has a low wall of so many metres in the north, and sees none of
    /// it any more.
    fn walled(metres: i32) -> (World, View) {
        let (mut w, mut view) = dark(Nothing, false);
        let line = [[2_000, 3_050], [2_000 + metres * 100, 3_050]];
        w.terrain.lay_wall(&line);
        w.note_laid(LineKind::LowWall, &line);
        w.trenches[0].owner = Some(ME);
        scout(&mut w, &mut view);
        assert_eq!(metres_left(&w, &view), 60 - metres);
        (w, view)
    }

    /// How many metres the page says that the player can still plan.
    fn metres_left(w: &World, view: &View) -> i32 {
        asked(w, view, r#"{"wall_preview":{"player":0,"line_cm":[]}}"#)[0]
    }

    /// How many metres of wall an order for a long one comes to.
    fn lays(w: &World) -> i32 {
        let mut w = w.clone();
        let before = w.all_trenches().len();
        let action = Action::LayWall {
            units: vec![SAPPERS],
            line_cm: vec![[2_000, 9_050], [10_000, 9_050]],
            queue: false,
        };
        match w.apply(ME, &action) {
            true => w.all_trenches()[before].sections.len() as i32,
            false => 0,
        }
    }

    #[test]
    fn a_low_wall_gets_no_longer_because_another_was_broken_unseen() {
        for shelled in [false, true] {
            let (mut w, mut view) = walled(50);
            assert_eq!(lays(&w), 10);
            let tank = spawn(&mut w, THEM.0, "tank", [4_000, 1_000]);
            let broken = |w: &World| {
                let sections = w.all_trenches()[0].sections.iter();
                sections.filter(|s| !s.stands(w.terrain())).count() as i32
            };
            if shelled {
                assert!(fire_at(&mut w, tank, [4_000, 3_050], false));
                for _ in 0..4_000 {
                    if broken(&w) > 2 {
                        break;
                    }
                    step(&mut w, &mut view, 1);
                }
            } else {
                go(&mut w, THEM.0, tank, [4_000, 5_000], false);
                step(&mut w, &mut view, 300);
            }
            w.kill(tank);
            step(&mut w, &mut view, 40);
            let gone = broken(&w);
            assert!(gone > 2, "{gone}");
            assert_eq!((metres_left(&w, &view), lays(&w)), (10, 10), "{shelled}");
            // As soon as somebody has seen it, they can have as much elsewhere.
            scout(&mut w, &mut view);
            let now = (metres_left(&w, &view), lays(&w));
            assert_eq!(now, (10 + gone, 10 + gone), "{shelled}");
        }
    }

    fn build(unit: UnitId, x: i32) -> Action {
        Action::Build {
            units: vec![unit],
            kind: "hut".into(),
            at_cm: [x, SITE[1]],
            towards_cm: [x, 0],
            queue: false,
        }
    }

    #[test]
    fn what_an_enemy_only_plans_is_in_nobodys_way() {
        let (mut w, mut view) = dark(Nothing, false);
        let theirs = spawn(&mut w, THEM.0, "sappers", [11_800, 1_000]);
        assert!(w.apply(THEM, &build(theirs, SITE[0] + 300)));
        w.kill(theirs);
        assert!(w.apply(ME, &build(SAPPERS, SITE[0])));
        step(&mut w, &mut view, 1);
        let mine = |w: &World| w.structures().iter().any(|s| s.owner == ME && s.finished);
        until(&mut w, 6_000, |w| mine(w) || w.unit_is_idle(SAPPERS));
        assert!(mine(&w));
        // What they planned there cannot be any more, once they see that.
        assert_eq!(w.structures().len(), 2);
        w.declare_truce();
        spawn(&mut w, THEM.0, "squad", [6_000, 1_000]);
        run(&mut w, 10);
        assert_eq!(w.structures().len(), 1);
    }

    #[test]
    fn of_two_who_build_in_one_place_the_first_does() {
        for first in [ME, THEM] {
            let (mut w, _) = dark(Nothing, false);
            let theirs = spawn(&mut w, THEM.0, "sappers", [6_000, 1_000]);
            let own = spawn(&mut w, ME.0, "sappers", [6_000, 5_500]);
            w.declare_truce();
            w.apply(ME, &build(own, SITE[0]));
            w.apply(THEM, &build(theirs, SITE[0] + 300));
            assert_eq!(w.structures().len(), 2);
            let late = if first == ME { theirs } else { own };
            let owner = w.units()[usize::from(late.0)].owner;
            go(
                &mut w,
                owner.0,
                late,
                [1_000, if first == ME { 600 } else { 5_900 }],
                false,
            );
            let plan = w.structures().iter().find(|s| s.owner == owner).unwrap().id;
            let (units, queue) = (vec![late], true);
            let back = Action::ResumeBuilding {
                units,
                structure: plan,
                queue,
            };
            assert!(w.apply(owner, &back));
            until(&mut w, 4_000, |w| {
                w.unit_is_idle(own) && w.unit_is_idle(theirs)
            });
            let left: Vec<_> = w
                .structures()
                .iter()
                .map(|s| (s.owner, s.finished))
                .collect();
            assert_eq!(left, [(first, true)]);
        }
    }

    #[test]
    fn who_watches_makes_no_difference() {
        let ends = |watched: bool| {
            let (mut w, mut view, id) = remembered();
            befall(&mut w, &mut view, id, Falls);
            assert!(w.apply(ME, &mend(id, false)));
            for _ in 0..1_500 {
                w.step();
                if watched {
                    view.look(&w);
                    asked(&w, &view, STRUCTURES);
                }
            }
            crate::hash::state_hash(&w)
        };
        assert_eq!(ends(false), ends(true));
    }
}
