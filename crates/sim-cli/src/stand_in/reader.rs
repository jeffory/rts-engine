//! How the stand-in spends its supplies if it reads the cards: for everybody it has
//! seen it wants one of those whom their card names first under "Stopped by" and whose
//! own card does not warn of them. The same goes for one that only ever trains one
//! kind, which shows whether that alone is enough. The one that is called person has a
//! fixed list instead, whoever it is up against.

use super::{BUILDS, BUILDS_OF_TWO, COMPANY, Look, SITES, StandIn};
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
    /// Who does anything against each kind, as on its card: those who do well first, and
    /// the quickest first among them. The number says how many do well.
    Cards {
        units: BTreeMap<UnitKindId, (usize, Vec<UnitKindId>)>,
        /// Who does well against each building, the quickest first.
        buildings: BTreeMap<StructureKindId, Vec<UnitKindId>>,
    },
    Only(UnitKindId),
}

impl Taste {
    pub(super) fn cards(data: &GameData) -> Taste {
        let (mut units, mut buildings) = (BTreeMap::new(), BTreeMap::new());
        for target in merit::targets(data) {
            let those = |effect| target.by.iter().filter(move |m| m.effect == effect);
            let kinds = match target.what {
                What::Units(kinds) => kinds,
                What::Structure(kind) => {
                    buildings.insert(kind, those(Effect::Well).map(|m| m.kind).collect());
                    continue;
                }
            };
            let any = those(Effect::Well).chain(those(Effect::Little));
            let any: Vec<UnitKindId> = any.map(|m| m.kind).collect();
            let card = (those(Effect::Well).count(), any);
            units.extend(kinds.into_iter().map(|kind| (kind, card.clone())));
        }
        Taste::Cards { units, buildings }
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
    /// Whether nobody who can do any harm has been seen yet.
    fn has_met_nobody(&self, look: &Look) -> bool {
        let units = look.world.units();
        let kinds = self.seen.iter().map(|id| units[usize::from(id.0)].kind);
        let mut armed = kinds.filter(|&kind| !look.world.data().unit(kind).weapons.is_empty());
        armed.next().is_none()
    }

    /// One for each enemy it has seen, out of those that it can have, and one in so
    /// many for what the enemy falls with.
    fn wanted(&self, look: &Look, can: impl Fn(UnitKindId) -> bool) -> Counts {
        let mut wanted = Counts::new();
        match &self.taste {
            Taste::Turns => {}
            Taste::Only(unit) => {
                wanted.insert(*unit, 1);
            }
            Taste::Cards {
                units: cards,
                buildings,
            } => {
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
                let main = buildings.get(&theirs.main).into_iter().flatten();
                if let Some(unit) = main.copied().find(|&unit| can(unit))
                    && met.len() >= COMPANY
                {
                    wanted.insert(unit, met.len() / COMPANY);
                }
                for id in met {
                    let kind = look.world.units()[usize::from(id.0)].kind;
                    if look.world.data().unit(kind).weapons.is_empty() {
                        continue;
                    }
                    let Some((well, any)) = cards.get(&kind) else {
                        continue;
                    };
                    let good: Vec<UnitKindId> = any[..*well]
                        .iter()
                        .copied()
                        .filter(|&unit| can(unit))
                        .collect();
                    let is_warned = |unit: &UnitKindId| {
                        let dangers = cards.get(unit).into_iter();
                        let dangers = dangers.flat_map(|(well, any)| &any[..*well]);
                        let mut dangers = dangers.filter(|&&other| theirs.has(other)).take(DANGERS);
                        dangers.any(|&other| other == kind)
                    };
                    let best = good.iter().find(|unit| !is_warned(unit));
                    // Somebody who does a little is better than nobody.
                    let weak = any[*well..].iter().find(|&&unit| can(unit));
                    if let Some(&unit) = best.or(good.first()).or(weak) {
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

        // The best that each of them trains, for as long as there are enough others beside
        // what comes from the later kinds.
        let first = kinds.first().map(|&(kind, _)| kind);
        let is_special = |kind| first != Some(kind) && kinds.iter().any(|&(k, _)| k == kind);
        let all = mine.len();
        let choose = |kind: StructureKindId, have: &Counts| -> Option<&Course> {
            let courses = side.trained_in(kind).iter();
            let courses = courses.filter(|c| !builds_things(c.unit) && look.may_train(c.unit));
            let courses: Vec<&Course> = courses.collect();
            let such = |unit: UnitKindId| courses.iter().any(|c| c.unit == unit);
            let have_such: usize = (have.iter().filter(|&(&unit, _)| such(unit)))
                .map(|(_, count)| count)
                .sum();
            let is_choosy = !matches!(self.taste, Taste::Only(_));
            if is_choosy && is_special(kind) && have_such * COMPANY >= all {
                return None;
            }
            let wanted = self.wanted(look, such);
            let unit = match shortest(&wanted, have) {
                Some(unit) => unit,
                None if is_choosy && self.has_met_nobody(look) => courses.first()?.unit,
                None => return None,
            };
            courses.into_iter().find(|c| c.unit == unit)
        };
        // Whoever can be paid now is trained. Only when there are enough others for each
        // that comes from a later kind is the next one due, and all wait until it is paid.
        let schools = own.iter().copied().filter(|s| s.finished);
        let mut turns: Vec<(usize, &Structure)> = Vec::new();
        for s in schools {
            let special = is_special(s.kind);
            for place in queue(s).len()..QUEUED {
                turns.push((if special { 0 } else { 1 + place }, s));
            }
        }
        turns.sort_by_key(|&(turn, s)| (turn, s.id));
        let (mut saved, mut all_busy) = (0, true);
        for (_, s) in turns {
            let Some(course) = choose(s.kind, &have) else {
                continue;
            };
            if purse >= course.supplies + saved {
                *have.entry(course.unit).or_default() += 1;
                train(s.id, course, &mut purse);
            } else {
                all_busy = false;
                if is_special(s.kind) {
                    saved = course.supplies;
                }
            }
        }

        let builds = if kinds.len() > 2 {
            &BUILDS
        } else {
            &BUILDS_OF_TWO
        };
        let useful = |kind| match self.taste {
            Taste::Only(unit) => trains(kind, unit),
            _ => !self.wanted(look, |unit| trains(kind, unit)).is_empty(),
        };
        let listed = builds.get(self.built).and_then(|&n| kinds.get(n));
        let next = (listed.into_iter().chain(&kinds))
            .find(|&&(kind, _)| useful(kind))
            .or(kinds.first());
        let Some((&(wanted, _), &at)) = next.zip(SITES.get(self.built)) else {
            return;
        };
        let Some((kind, price, at)) = look.towards(wanted, at) else {
            return;
        };
        let idle = |u: &&&Unit| builds_things(u.kind) && u.orders.is_empty();
        if purse < price + saved {
            return;
        }
        if let Some(unit) = mine.iter().find(idle) {
            self.built += usize::from(kind == wanted);
            out.push(Action::Build {
                units: vec![unit.id],
                kind: data.structure(kind).name.clone(),
                at_cm: at.to_cm(),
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
