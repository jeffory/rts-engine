//! Work that was ordered where something is in the way that nobody has seen.
//!
//! To refuse such an order would tell of it. So it is taken, as if there were
//! nothing. The units go there, and what cannot be done is left out as soon as
//! somebody on their side sees that. The rest is as with any other work.

use super::World;
use crate::command::PlayerId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use crate::sight::Eyes;
use crate::structure::{Site, Structure, StructureKindId};
use crate::terrain::cell_centre_cm;
use crate::trench::{Section, TrenchId};
use alloc::vec::Vec;

/// How often somebody looks whether work can be done as it was planned.
const LOOK_TICKS: u32 = 5;
/// Whoever is this close to it cannot miss what is there.
const THERE_CM: i32 = 300;

impl World {
    /// Marks the sections where nothing can be done, if the player cannot see
    /// that now. Whether they saw it before is for the page to know, which does
    /// not give such an order.
    pub(super) fn mark_unseen(&self, player: PlayerId, sections: &mut [Section]) {
        let closed = |s: &&mut Section| s.is_on_map(&self.terrain) && !s.is_open(&self.terrain);
        let mut closed = sections.iter_mut().filter(closed).peekable();
        if !self.has_fog() || closed.peek().is_none() {
            return;
        }
        let eyes = self.lookouts(player);
        for section in closed.filter(|s| !self.see_section(&eyes, s)) {
            section.keep_unseen();
        }
    }

    /// The same for a place where a structure cannot be.
    pub(super) fn may_not_know(&self, player: PlayerId, kind: StructureKindId, site: Site) -> bool {
        self.has_fog()
            && site.is_on_map(&self.terrain)
            && !self.see_site(&self.lookouts(player), kind, site)
    }

    /// Whether these see all of the ground that would be dug, or stand there.
    fn see_section(&self, eyes: &[Eyes], section: &Section) -> bool {
        let cells = section.cells(false).iter();
        let mut cells = cells.map(|&(x, z)| (x.into(), z.into()));
        cells.all(|cell| self.see_cell(eyes, cell))
    }

    fn see_site(&self, eyes: &[Eyes], kind: StructureKindId, site: Site) -> bool {
        let cells = site.cells(self.data.structure(kind), &self.terrain);
        cells.into_iter().all(|cell| self.see_cell(eyes, cell))
    }

    fn see_cell(&self, eyes: &[Eyes], (x, z): (usize, usize)) -> bool {
        self.is_looked_at(eyes, Vec2::from_cm(cell_centre_cm(x, z)))
    }

    /// Lets everybody look at the places where they are to work and which they
    /// had not seen before.
    pub(super) fn look_at_unseen(&mut self) {
        // It takes long if a ridge hides a long line from many people.
        let now = self.tick;
        let its_turn = |id: u16| (now + u32::from(id)).is_multiple_of(LOOK_TICKS);
        let trenches = self.trenches.iter().filter(|p| its_turn(p.id.0));
        let trenches = trenches.filter(|p| p.sections.iter().any(Section::is_unseen));
        let trenches: Vec<TrenchId> = trenches.map(|p| p.id).collect();
        trenches
            .into_iter()
            .for_each(|id| self.look_at_line_now(id));
        let sites = self.structures.iter().filter(|s| its_turn(s.id.0));
        let sites = sites.filter(|s| s.unseen.0.is_some());
        let sites: Vec<Structure> = sites.cloned().collect();
        sites.iter().for_each(|s| self.look_at_site_now(s));
    }

    fn look_at_line_now(&mut self, id: TrenchId) {
        let Some(at) = self.trenches.iter().position(|p| p.id == id) else {
            return;
        };
        let plan = &self.trenches[at];
        let Some(owner) = plan.owner else { return };
        let eyes = self.lookouts(owner);
        let seen = plan.sections.iter().enumerate().filter(|(_, s)| {
            let stands = |p: Vec2| (p - s.at).length() <= Fx::from_cm(THERE_CM);
            s.is_unseen() && (self.see_section(&eyes, s) || self.anybody(owner, stands))
        });
        let seen: Vec<usize> = seen.map(|(k, _)| k).collect();
        if seen.is_empty() {
            return;
        }
        let plan = &mut self.trenches[at];
        for k in seen {
            plan.sections[k].find_out(&self.terrain);
        }
        if plan.sections.iter().all(Section::is_left_out) {
            self.trenches.remove(at);
        }
        self.trench_changes += 1;
    }

    fn look_at_site_now(&mut self, s: &Structure) {
        let def = self.data.structure(s.kind);
        let stands = |p: Vec2| s.site.distance(def, p) <= Fx::from_cm(THERE_CM);
        let seen = self.see_site(&self.lookouts(s.owner), s.kind, s.site);
        if !seen && !self.anybody(s.owner, stands) {
            return;
        }
        let mut others = self.structures.clone();
        others.retain(|other| other.id != s.id);
        let land = super::Landscape {
            structures: &others,
            ..self.landscape()
        };
        let Some(floor_cm) = self.floor_on(&land, s.kind, s.site) else {
            self.abandon_structure(s.owner, s.id);
            return;
        };
        if let Some(plan) = self.structures.iter_mut().find(|other| other.id == s.id) {
            (plan.floor_cm, plan.unseen) = (floor_cm, Added(None));
        }
    }

    /// Whether anybody of a player is at such a place.
    fn anybody(&self, player: PlayerId, at: impl Fn(Vec2) -> bool) -> bool {
        let units = self.units.iter().filter(|u| u.owner == player);
        let mut members = units.flat_map(|u| &u.members);
        members.any(|&m| at(self.entities[self.index_of(m)].pos))
    }
}

#[cfg(test)]
mod tests {
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::query::answer;
    use crate::structure::Site;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::view::View;
    use crate::world::World;
    use alloc::format;
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    const ME: PlayerId = PlayerId(0);
    const THEM: PlayerId = PlayerId(1);
    /// Where the player wants to dig and to build.
    const LINE: [[i32; 2]; 2] = [[5_000, 3_050], [7_000, 3_050]];
    const SITE: [i32; 2] = [6_000, 3_050];

    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Thing {
        Nothing,
        Trench,
        Bunker,
        Wreck,
        LowWall,
        Rubble,
    }
    use Thing::{Bunker, LowWall, Nothing, Rubble, Trench, Wreck};
    const ALL: [Thing; 5] = [Trench, Bunker, Wreck, LowWall, Rubble];

    /// Engineers in the south. A wall hides the north from them, which can be
    /// reached by a way round it in the east. Something is there on the line, or
    /// on all of it.
    fn dark(thing: Thing, all: bool) -> (World, View) {
        let mut map = Terrain::flat(128);
        for x in 0..108 {
            map.build_wall(x, 62, 500);
        }
        let mut t = map.clone();
        let (from, to) = if all { (48, 73) } else { (58, 63) };
        let line = [[from as i32 * 100, 3_050], [to as i32 * 100, 3_050]];
        let cells = (from..to).flat_map(|x| (28..34).map(move |z| (x, z)));
        match thing {
            Trench => t.dig_trench(&line),
            LowWall => t.lay_wall(&line),
            Wreck => cells.for_each(|(x, z)| {
                t.leave_wreck(x, z);
            }),
            Rubble => cells.for_each(|(x, z)| t.ruin(x, z, 60)),
            Nothing | Bunker => {}
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        spawn(&mut w, 0, "sappers", [6_000, 9_000]);
        if thing == Bunker {
            let kind = w.data().find_structure("hut").unwrap();
            for x in if all { vec![51, 60, 69] } else { vec![60] } {
                let at = Vec2::from_cm([x * 100, 3_050]);
                let site = Site::new(at, Vec2::from_cm([x * 100, 0]));
                w.place_structure(THEM, kind, site).unwrap();
            }
        }
        run(&mut w, 1);
        let view = View::new(ME, &w).starting_with(&w, &map);
        (w, view)
    }

    fn step(w: &mut World, view: &mut View, ticks: u32) {
        for _ in 0..ticks {
            w.step();
            view.look(w);
        }
    }

    fn asked(w: &World, view: &View, query: &str) -> Vec<i32> {
        let (mut out, query) = (Vec::new(), serde_json::from_str(query).unwrap());
        answer(w, Some(view), &query, &mut out);
        out
    }

    /// Everything that the page can ask about work before it is ordered.
    fn previews() -> [String; 3] {
        let line = format!("{LINE:?}");
        [
            format!(r#"{{"trench_preview":{{"player":0,"line_cm":{line}}}}}"#),
            format!(r#"{{"wall_preview":{{"player":0,"line_cm":{line}}}}}"#),
            format!(
                r#"{{"site_preview":{{"player":0,"kind":"hut","at_cm":{SITE:?},"towards_cm":[6000,0]}}}}"#
            ),
        ]
    }

    fn dig(units: Vec<UnitId>) -> Action {
        Action::Dig {
            units,
            line_cm: LINE.to_vec(),
            queue: false,
        }
    }

    fn lay(units: Vec<UnitId>) -> Action {
        Action::LayWall {
            units,
            line_cm: LINE.to_vec(),
            queue: false,
        }
    }

    fn build(units: Vec<UnitId>) -> Action {
        Action::Build {
            units,
            kind: "hut".into(),
            at_cm: SITE,
            towards_cm: [6_000, 0],
            queue: false,
        }
    }

    #[test]
    fn a_preview_does_not_tell_of_anything_that_nobody_has_seen() {
        let mut leaks = Vec::new();
        for all in [false, true] {
            let (w, view) = dark(Nothing, all);
            let expected = previews().map(|query| asked(&w, &view, &query));
            for thing in ALL {
                let (mut w, mut view) = dark(thing, all);
                let told = previews().map(|query| asked(&w, &view, &query));
                for (which, _) in ["trench", "wall", "bunker"]
                    .iter()
                    .zip(0..)
                    .filter(|&(_, k)| told[k as usize] != expected[k as usize])
                {
                    leaks.push((*which, thing, all));
                }
                // From here the scouts see it.
                spawn(&mut w, 0, "squad", [6_000, 2_000]);
                step(&mut w, &mut view, 20);
                let now = previews().map(|query| asked(&w, &view, &query));
                // The sandbags of a low wall are cleared away for a trench and a
                // bunker, and rubble can be below one.
                let differ = [0, 1, 2].map(|k| now[k] != expected[k]);
                let clears = thing != LowWall;
                assert_eq!(differ, [clears, thing != Rubble, clears], "{thing:?} {all}");
            }
        }
        assert_eq!(leaks, []);
    }

    #[test]
    fn an_order_over_something_that_nobody_has_seen_is_accepted_like_any_other() {
        let mut leaks = Vec::new();
        for (order, query) in [
            (dig as fn(Vec<UnitId>) -> Action, "\"trenches\""),
            (lay, "\"trenches\""),
            (build, "\"structures\""),
        ] {
            for all in [false, true] {
                let answers = |thing: Thing| {
                    let (mut w, mut view) = dark(thing, all);
                    let accepted = w.apply(ME, &order(vec![UnitId(0)]));
                    let mut told = vec![asked(&w, &view, query)];
                    step(&mut w, &mut view, 20);
                    told.extend([query, r#"{"work":{"unit":0}}"#].map(|q| asked(&w, &view, q)));
                    // Structures are numbered whoever builds them.
                    let numbered = query == r#""structures""#;
                    told[..2]
                        .iter_mut()
                        .filter(|_| numbered)
                        .for_each(|s| s[0] = 0);
                    (accepted, told)
                };
                let expected = answers(Nothing);
                assert!(expected.0 && !expected.1[2].is_empty());
                for thing in ALL {
                    let (accepted, told) = answers(thing);
                    if accepted != expected.0 {
                        leaks.push((query, thing, all, "refused"));
                    } else if told != expected.1 {
                        leaks.push((query, thing, all, "shown"));
                    }
                }
            }
        }
        assert_eq!(leaks, []);
    }

    /// Whether anybody on the player's side sees any of the line.
    fn is_line_in_sight(w: &World) -> bool {
        let eyes = w.lookouts(ME);
        (48..73).any(|x| w.is_looked_at(&eyes, Vec2::from_cm([x * 100 + 50, 3_050])))
    }

    /// Lets the engineers carry out an order. Until somebody sees something of
    /// the line, nothing changes in what the player is told of it.
    fn carry_out(w: &mut World, view: &mut View, order: &Action, query: &str) -> u32 {
        assert!(w.apply(ME, order));
        let told = asked(w, view, query);
        let mut dark = 0;
        for tick in 0..6_000 {
            if w.unit_is_idle(UnitId(0)) {
                assert!(dark > 100, "it was in sight after {dark} ticks");
                return tick;
            }
            step(w, view, 1);
            if !is_line_in_sight(w) && dark == tick {
                assert_eq!(asked(w, view, query), told, "after {tick} ticks");
                dark += 1;
            }
        }
        panic!("it never came to an end");
    }

    #[test]
    fn what_cannot_be_dug_is_left_out_as_soon_as_somebody_sees_it() {
        for thing in [Nothing, Trench, Bunker, Wreck, LowWall, Rubble] {
            for all in [false, true] {
                let (mut w, mut view) = dark(thing, all);
                let before = w.terrain().clone();
                carry_out(&mut w, &mut view, &dig(vec![UnitId(0)]), "\"trenches\"");
                for x in 50..70 {
                    let kept = matches!(before.surface(x, 30), Surface::Structure | Surface::Wreck);
                    let now = w.terrain().surface(x, 30);
                    assert_eq!(now == Surface::Trench, !kept, "{thing:?} {all} {x} {now:?}");
                }
                assert!(w.trenches().is_empty(), "{thing:?} {all}");
                assert!(
                    asked(&w, &view, "\"trenches\"").is_empty(),
                    "{thing:?} {all}"
                );
            }
        }
    }

    #[test]
    fn what_cannot_be_laid_is_left_out_in_the_same_way() {
        for thing in [Nothing, Trench, Bunker, Wreck, LowWall] {
            for all in [false, true] {
                let (mut w, mut view) = dark(thing, all);
                let before = w.terrain().clone();
                carry_out(&mut w, &mut view, &lay(vec![UnitId(0)]), "\"trenches\"");
                for x in 50..70 {
                    let free = before.takes_wall(x, 30);
                    let stands = w.terrain().surface(x, 30).low_wall().is_some();
                    assert_eq!(stands, free, "{thing:?} {all} {x}");
                }
                assert!(w.trenches().is_empty(), "{thing:?} {all}");
                // The wall of somebody else is none of theirs.
                if thing == LowWall && all {
                    assert_eq!(w.wall_left_m(ME, w.terrain()), w.most_wall_m());
                }
            }
        }
    }

    #[test]
    fn a_structure_that_cannot_be_there_is_given_up_when_somebody_sees_why() {
        for thing in [Nothing, Trench, Bunker, Wreck, LowWall, Rubble] {
            let (mut w, mut view) = dark(thing, false);
            let before = w.structures().len();
            carry_out(&mut w, &mut view, &build(vec![UnitId(0)]), "\"structures\"");
            let stands = matches!(thing, Nothing | LowWall | Rubble);
            assert_eq!(
                w.structures().len(),
                before + usize::from(stands),
                "{thing:?}"
            );
            assert!(w.structures().iter().all(|s| s.finished));
        }
    }

    #[test]
    fn where_everything_is_in_sight_the_answer_is_what_it_was() {
        for fog in [false, true] {
            for thing in [Trench, Wreck] {
                let (mut w, _) = dark(thing, true);
                spawn(&mut w, 0, "squad", [6_000, 2_000]);
                if !fog {
                    w.lift_fog();
                }
                for order in [dig, lay, build] {
                    assert!(!w.apply(ME, &order(vec![UnitId(0)])), "{thing:?} {fog}");
                }
            }
        }
    }

    #[test]
    fn what_became_free_in_the_meantime_is_dug_after_all() {
        let (mut w, mut view) = dark(Trench, true);
        assert!(w.apply(ME, &dig(vec![UnitId(0)])));
        // Shells fill half of it, and nobody sees that either.
        for (x, z) in (60..70).flat_map(|x| (29..33).map(move |z| (x, z))) {
            w.terrain.ruin(x, z, 0);
        }
        until(&mut w, 6_000, |w| w.unit_is_idle(UnitId(0)));
        assert!((50..70).all(|x| w.terrain().surface(x, 30) == Surface::Trench));
        step(&mut w, &mut view, 1);
    }

    #[test]
    fn a_plan_that_is_given_up_before_that_takes_nothing_with_it() {
        let (mut w, view) = dark(Trench, true);
        assert!(w.apply(ME, &dig(vec![UnitId(0)])));
        let trench = w.trenches()[0].id;
        assert!(w.apply(ME, &Action::AbandonTrench { trench }));
        assert!(w.all_trenches().is_empty());
        assert!(asked(&w, &view, "\"trenches\"").is_empty());
    }

    #[test]
    fn who_watches_makes_no_difference() {
        let ends = |watched: bool| {
            let (mut w, mut view) = dark(Bunker, true);
            assert!(w.apply(ME, &dig(vec![UnitId(0)])));
            for _ in 0..1_500 {
                w.step();
                if watched {
                    view.look(&w);
                    asked(&w, &view, "\"trenches\"");
                }
            }
            crate::hash::state_hash(&w)
        };
        assert_eq!(ends(false), ends(true));
    }
}
