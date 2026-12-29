//! How the stand-in spends the supplies of a side whose builders turn into what
//! they build: it trains everywhere without a pause, and puts one building beside
//! each point that it holds.

use super::reader::Taste;
use super::{COMPANY, Look, StandIn};
use sim::TICK_RATE;
use sim::armour::Side;
use sim::command::{Action, UnitId};
use sim::data::UnitKindId;
use sim::fx::{Fx, Vec2};
use sim::sides::{Course, Goal};
use sim::structure::Structure;
use sim::world::{Order, Unit};

/// To the right of the base and in front of it, in metres. This one comes first.
const AT_HOME: [i32; 2] = [-24, 12];
/// So many everyday ones at most, with the one at home.
const MOST: usize = 6;
/// One of each other kind comes once there are more everyday ones than this.
const FIRST: usize = 2;
/// So far behind a point, seen from the enemy, in metres.
const BEHIND_M: i32 = 15;
/// If it cannot be there, it tries the places round the point, one after the other.
const AROUND: [[i32; 2]; 5] = [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]];
/// Nobody settles this close to an enemy who is known of.
const DANGER_M: i32 = 45;
/// With another one of its own this close there is no need for one.
const TAKEN_M: i32 = 30;
/// A person puts so many into a queue.
const QUEUED: usize = 2;

impl StandIn {
    pub(super) fn settle(&mut self, look: &Look, out: &mut Vec<Action>) {
        let &Look {
            world,
            now,
            camp,
            side,
            ..
        } = look;
        let data = world.data();
        let mut purse = camp.supplies();
        let schools = look.schools();
        // The everyday one needs nothing else.
        let Some((&(everyday, price), others)) = schools.split_first() else {
            return;
        };
        let own: Vec<&Structure> = (world.structures().iter())
            .filter(|s| s.owner == self.player)
            .collect();
        let carriers = look
            .mine
            .iter()
            .filter(|unit| data.unit(unit.kind).can_build);
        let (idle, busy): (Vec<&Unit>, Vec<&Unit>) =
            carriers.copied().partition(|unit| unit.orders.is_empty());
        let begun = |s: &&&Structure| {
            let building =
                |o: &Order| matches!(o, Order::Build { structure, .. } if *structure == s.id);
            schools.iter().any(|&(kind, _)| kind == s.kind)
                && (s.health > Fx::ZERO || busy.iter().any(|u| u.orders.iter().any(building)))
        };
        let homes: Vec<&Structure> = own.iter().filter(begun).copied().collect();
        let count = |kind| homes.iter().filter(|s| s.kind == kind).count();
        let trains = |kind, unit| side.trained_in(kind).iter().any(|c| c.unit == unit);
        let other = others.iter().find(|&&(kind, _)| {
            let most = match self.taste {
                Taste::Only(unit) if trains(kind, unit) => MOST,
                Taste::Only(_) => 0,
                _ => 1,
            };
            let open = world.is_open_to(self.player, Goal::Structure(kind));
            open && count(kind) < most && (most > 1 || count(everyday) > FIRST)
        });
        let (kind, price) = other.copied().unwrap_or((everyday, price));
        let mut wanted = self.sites(look, &homes);
        if other.is_none() {
            wanted.truncate(MOST.saturating_sub(count(everyday)));
        }

        // A plan that lost its builder comes first, as it has been paid for.
        let is_school = |s: &Structure| schools.iter().any(|&(kind, _)| kind == s.kind);
        let mut plans = own.iter().filter(|s| is_school(s) && !begun(s));
        let mut sites = wanted.iter();
        for unit in &idle {
            if let Some(plan) = plans.next() {
                out.push(Action::ResumeBuilding {
                    units: vec![unit.id],
                    structure: plan.id,
                    queue: false,
                });
            } else if let Some(at) = sites.next().filter(|_| purse >= price) {
                purse -= price;
                self.built += 1;
                out.push(Action::Build {
                    units: vec![unit.id],
                    kind: data.structure(kind).name.clone(),
                    at_cm: at.to_cm(),
                    towards_cm: look.enemy.base.to_cm(),
                    queue: false,
                });
            }
        }

        // One builder at a time, and everybody else wherever the queue is shortest.
        let queued = |s: &Structure| {
            let school = now.schools().iter().find(|school| school.structure == s.id);
            school.map_or(0, |school| school.queue.len())
        };
        let coming = now.schools().iter().filter(|school| {
            let ours = own.iter().any(|s| s.id == school.structure);
            ours && school.queue.iter().any(|&unit| data.unit(unit).can_build)
        });
        // What only the main building trains is for vehicles that the others can do
        // nothing to from the front. That and what the other kinds train comes after so
        // many others.
        let open = now.schools().iter().filter(|s| s.owner == self.player);
        let queues: Vec<UnitKindId> = open.flat_map(|s| s.queue.iter().copied()).collect();
        let common = side.trained_in(everyday);
        let is_special = |unit: UnitKindId| {
            !data.unit(unit).can_build && common.iter().all(|course| course.unit != unit)
        };
        let withstands = |id: &&UnitId| {
            let kind = data.unit(world.units()[usize::from(id.0)].kind);
            let armour = kind.armour.at(Side::Front);
            let mut weapons = common
                .iter()
                .flat_map(|course| &data.unit(course.unit).weapons);
            kind.steers && weapons.all(|&weapon| data.weapon(weapon).effect_on(armour) == 0)
        };
        let hard = look.about(&self.seen).filter(withstands).count();
        let is_due = |unit: UnitKindId| {
            if let Taste::Only(only) = self.taste {
                return unit == only;
            }
            let same = look.mine.iter().filter(|other| other.kind == unit).count();
            let coming = queues.iter().filter(|&&queued| queued == unit).count();
            let next = same + coming + 1;
            let from_main = side
                .trained_in(side.main)
                .iter()
                .any(|course| course.unit == unit);
            (next <= hard || !from_main) && next * COMPANY <= look.mine.len() - same
        };
        let may_be = |course: &&Course| look.may_train(course.unit);
        let ready = own.iter().filter(|s| s.finished && queued(s) < QUEUED);
        let mut dear: Vec<&Course> = ready
            .flat_map(|s| side.trained_in(s.kind))
            .filter(may_be)
            .filter(|course| is_special(course.unit) && is_due(course.unit))
            .collect();
        dear.dedup_by_key(|course| course.unit);
        let mut saved: i32 = dear.iter().map(|course| course.supplies).sum();
        let mut wants_builder = idle.is_empty() && coming.count() == 0 && !wanted.is_empty();
        let mut trains: Vec<_> = own.iter().filter(|s| s.finished).collect();
        trains.sort_by_key(|s| (queued(s), self.trained.get(&s.id).copied(), s.id));
        for s in trains {
            for course in side.trained_in(s.kind).iter().filter(may_be) {
                let builder = data.unit(course.unit).can_build;
                let special = is_special(course.unit);
                let wanted = if builder {
                    wants_builder
                } else {
                    queued(s) < QUEUED
                        && !(wants_builder && s.id == camp.main)
                        && (!special || is_due(course.unit))
                        && self.taste.allows(course.unit)
                };
                let kept = if builder || special { 0 } else { saved };
                if !wanted || purse < course.supplies + kept {
                    continue;
                }
                purse -= course.supplies;
                if special {
                    saved -= course.supplies;
                }
                wants_builder &= !builder;
                *self.trained.entry(s.id).or_default() += 1;
                out.push(Action::Train {
                    structure: s.id,
                    kind: data.unit(course.unit).name.clone(),
                });
            }
        }
    }

    /// Where it would like to have one next: at home first, and then behind its
    /// points, the nearest first.
    fn sites(&self, look: &Look, homes: &[&Structure]) -> Vec<Vec2> {
        let camp = look.camp;
        let free = |at: Vec2| {
            let near = |to: Vec2, metres: i32| (to - at).length() <= Fx::from_int(metres);
            !homes.iter().any(|s| near(s.site.at, TAKEN_M))
                && !look.known.iter().any(|&enemy| near(enemy, DANGER_M))
        };
        let mut points: Vec<Vec2> = (look.now.points().iter())
            .filter(|point| point.owner == Some(self.player))
            .map(|point| point.at)
            .collect();
        points.sort_by_key(|&at| (at - camp.base).length());
        // Another place every few seconds, for as long as nobody can go there.
        let turn = look.world.tick() / (super::LOOKS_EVERY_S * TICK_RATE as u32);
        let [right, front] = AROUND[turn as usize % AROUND.len()];
        let behind = points.into_iter().map(|at| {
            let ahead = look.ahead * Fx::from_int(BEHIND_M);
            at + ahead.right() * Fx::from_int(right) + ahead * Fx::from_int(front)
        });
        let home = look.place(AT_HOME);
        std::iter::once(home)
            .chain(behind)
            .filter(|&at| free(at))
            .collect()
    }
}
