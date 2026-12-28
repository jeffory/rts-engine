//! How the stand-in spends its supplies if it reads the cards: for everybody it has
//! seen it wants one of those whom their card names first under "Stopped by" and whose
//! own card does not warn of them. The same goes for one that only ever trains one
//! kind, which shows whether that alone is enough. The one that is called person has a
//! fixed list instead, whoever it is up against.

use super::{BUILDS, BUILDS_OF_TWO, Look, SITES, StandIn, TURNS};
use sim::command::{Action, UnitId};
use sim::data::{GameData, UnitKindId};
use sim::effect::Effect;
use sim::merit::{self, What};
use sim::sides::Course;
use sim::structure::{Structure, StructureKindId};
use sim::world::Unit;
use std::cmp::Reverse;
use std::collections::BTreeMap;

/// A person puts so many into a queue.
const QUEUED: usize = 2;
/// The second one is for what the first has no time to spend.
const BUILDERS: usize = 2;
/// A card names so many of the enemy's kinds under "Beware of".
const DANGERS: usize = 3;

#[derive(Clone)]
pub(super) enum Taste {
    /// One after the other, whoever the enemy is.
    Turns,
    /// Who does well against each kind, the quickest first, as on its card.
    Cards(BTreeMap<UnitKindId, Vec<UnitKindId>>),
    Only(UnitKindId),
}

impl Taste {
    pub(super) fn cards(data: &GameData) -> Taste {
        let mut cards = BTreeMap::new();
        for target in merit::targets(data) {
            let What::Units(kinds) = target.what else {
                continue;
            };
            let good = target.by.iter().filter(|m| m.effect == Effect::Well);
            let good: Vec<UnitKindId> = good.map(|m| m.kind).collect();
            cards.extend(kinds.into_iter().map(|kind| (kind, good.clone())));
        }
        Taste::Cards(cards)
    }

    pub(super) fn allows(&self, unit: UnitKindId) -> bool {
        !matches!(self, Taste::Only(only) if *only != unit)
    }
}

/// How many of each kind there are, or should be.
type Counts = BTreeMap<UnitKindId, usize>;

/// How far a kind is behind its share. More than nothing if there are too few.
fn short(unit: UnitKindId, wanted: &Counts, have: &Counts) -> i64 {
    let count = |of: &Counts| of.get(&unit).copied().unwrap_or(0) as i64;
    let all = |of: &Counts| of.values().sum::<usize>() as i64;
    count(wanted) * (all(have) + 1) - count(have) * all(wanted)
}

fn shortest(wanted: &Counts, have: &Counts) -> Option<UnitKindId> {
    let kinds = wanted.keys().copied();
    kinds.max_by_key(|&unit| (short(unit, wanted, have), Reverse(unit)))
}

impl StandIn {
    /// One for each enemy it has seen, out of those that it can have.
    fn wanted(&self, look: &Look, can: impl Fn(UnitKindId) -> bool) -> Counts {
        let mut wanted = Counts::new();
        match &self.taste {
            Taste::Turns => {}
            Taste::Only(unit) => {
                wanted.insert(*unit, 1);
            }
            Taste::Cards(cards) => {
                let Some(theirs) = look.world.side_of(look.enemy.player) else {
                    return wanted;
                };
                // If they are all dead, more of the same will come.
                let about: Vec<&UnitId> = look.about(&self.seen).collect();
                let met = if about.is_empty() {
                    self.seen.iter().collect()
                } else {
                    about
                };
                for id in met {
                    let kind = look.world.units()[usize::from(id.0)].kind;
                    let good = cards.get(&kind).into_iter().flatten().copied();
                    let good: Vec<UnitKindId> = good.filter(|&unit| can(unit)).collect();
                    let is_warned = |unit: &UnitKindId| {
                        let dangers = cards.get(unit).into_iter().flatten();
                        let mut dangers = dangers.filter(|&&other| theirs.has(other)).take(DANGERS);
                        dangers.any(|&other| other == kind)
                    };
                    let best = good.iter().find(|unit| !is_warned(unit));
                    if let Some(&unit) = best.or(good.first()) {
                        *wanted.entry(unit).or_default() += 1;
                    }
                }
            }
        }
        wanted
    }

    /// Trains and builds for a side whose builders stay who they are.
    pub(super) fn answer(&mut self, look: &Look, out: &mut Vec<Action>) {
        let &Look {
            world,
            now,
            camp,
            side,
            enemy,
            ref mine,
            ..
        } = look;
        let data = world.data();
        let mut purse = camp.supplies();
        self.resume(look, out);

        let own: Vec<&Structure> = (world.structures().iter())
            .filter(|s| s.owner == self.player)
            .collect();
        let queue = |s: &Structure| -> &[UnitKindId] {
            let school = now.schools().iter().find(|school| school.structure == s.id);
            school.map_or(&[], |school| &school.queue)
        };
        let trains = |kind: StructureKindId, unit: UnitKindId| {
            side.trained_in(kind).iter().any(|c| c.unit == unit)
        };
        let builds_things = |unit: UnitKindId| data.unit(unit).can_build;
        let kinds = look.schools_by_price();
        let mut have = Counts::new();
        let queued = own.iter().flat_map(|&s| queue(s).iter().copied());
        for unit in mine.iter().map(|u| u.kind).chain(queued) {
            *have.entry(unit).or_default() += 1;
        }
        let (builders, mut have): (Counts, Counts) =
            have.into_iter().partition(|&(unit, _)| builds_things(unit));
        let builders: usize = builders.values().sum();
        let builder = own.iter().filter(|s| s.finished).find_map(|s| {
            let course = side
                .trained_in(s.kind)
                .iter()
                .find(|c| builds_things(c.unit));
            course.map(|course| (s.id, course))
        });
        let mut train = |structure, course: &Course, purse: &mut i32| {
            *purse -= course.supplies;
            out.push(Action::Train {
                structure,
                kind: data.unit(course.unit).name.clone(),
            });
        };
        if let Some((there, course)) = builder.filter(|_| builders == 0)
            && purse >= course.supplies
        {
            train(there, course, &mut purse);
        }

        // The dearest first, and nobody spends what is meant for whom it needs most.
        let here = |unit| own.iter().any(|s| s.finished && trains(s.kind, unit));
        let wanted = self.wanted(look, here);
        let mut schools: Vec<&Structure> = own.iter().copied().filter(|s| s.finished).collect();
        let dearest = |s: &&Structure| side.trained_in(s.kind).iter().map(|c| c.supplies).max();
        schools.sort_by_key(|s| (Reverse(dearest(s)), s.id));
        let (mut saved, mut all_busy) = (0, true);
        for s in schools {
            let courses = side.trained_in(s.kind).iter();
            let courses: Vec<&Course> = courses.filter(|c| !builds_things(c.unit)).collect();
            if courses.is_empty() || queue(s).len() >= QUEUED {
                continue;
            }
            let done = self.trained.entry(s.id).or_default();
            let course = if wanted.is_empty() {
                Some(courses[TURNS[*done % TURNS.len()] % courses.len()])
            } else {
                let good = courses.iter().filter(|c| wanted.contains_key(&c.unit));
                good.copied()
                    .max_by_key(|c| (short(c.unit, &wanted, &have), Reverse(c.unit)))
            };
            let Some(course) = course else { continue };
            if purse >= course.supplies + saved {
                *done += 1;
                *have.entry(course.unit).or_default() += 1;
                train(s.id, course, &mut purse);
            } else {
                all_busy = false;
                if shortest(&wanted, &have) == Some(course.unit) {
                    saved += course.supplies;
                }
            }
        }

        // What trains those it needs most, where those that will come out of what is
        // being built are there already.
        let wanted = self.wanted(look, |unit| side.has(unit));
        for s in own.iter().filter(|s| !s.finished) {
            for course in side.trained_in(s.kind) {
                *have.entry(course.unit).or_default() +=
                    usize::from(wanted.contains_key(&course.unit));
            }
        }
        let by_list = || {
            let builds = if kinds.len() > 2 {
                BUILDS
            } else {
                BUILDS_OF_TWO
            };
            builds.get(self.built).and_then(|&n| kinds.get(n))
        };
        let is_first = self.built == 0 && !matches!(self.taste, Taste::Only(_));
        let next = match shortest(&wanted, &have).filter(|_| !is_first) {
            Some(unit) => kinds.iter().find(|&&(kind, _)| trains(kind, unit)),
            None => by_list(),
        };
        let Some((&(kind, price), at)) = next.zip(SITES.get(self.built)) else {
            return;
        };
        let idle = |u: &&&Unit| builds_things(u.kind) && u.orders.is_empty();
        if purse < price + saved {
            return;
        }
        if let Some(unit) = mine.iter().find(idle) {
            self.built += 1;
            out.push(Action::Build {
                units: vec![unit.id],
                kind: data.structure(kind).name.clone(),
                at_cm: look.place(*at).to_cm(),
                towards_cm: enemy.base.to_cm(),
                queue: false,
            });
        } else if let Some((there, course)) = builder.filter(|_| all_busy)
            && (1..BUILDERS).contains(&builders)
            && purse >= price + saved + course.supplies
        {
            train(there, course, &mut purse);
        }
    }
}
