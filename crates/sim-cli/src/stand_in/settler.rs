//! How the stand-in spends the supplies of a side whose builders turn into what
//! they build: it trains everywhere without a pause, and puts one building beside
//! each point that it holds.

use super::reader::Taste;
use super::{COMPANY, Look, StandIn, is_for_flyers};
use sim::TICK_RATE;
use sim::armour::Side;
use sim::command::{Action, UnitId};
use sim::data::UnitKindId;
use sim::fx::{Fx, Vec2};
use sim::sides::{Course, Goal};
use sim::structure::{Site, Structure};
use sim::world::{Order, Unit};

/// To the right of the base and in front of it, in metres. This one comes first.
const AT_HOME: [i32; 2] = [-24, 12];
/// Where the other kinds go, which are only there for whom they train.
const BESIDE: [[i32; 2]; 4] = [[24, 12], [40, 4], [-40, 4], [0, 34]];
/// So many everyday ones at most, with the one at home. One of each other kind comes
/// once it has seen somebody for whom it is needed.
const MOST: usize = 6;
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
        // Whom the everyday one trains first cannot harm those who hover, and loses too
        // many on the way to those who are dug in.
        let everybody = side.trained_in(everyday);
        let common = &everybody[..everybody.len().min(1)];
        let far = |id: &&UnitId| {
            let armour = data.unit(world.units()[usize::from(id.0)].kind).armour;
            let mut weapons = (common.iter()).flat_map(|course| &data.unit(course.unit).weapons);
            self.dug_in.contains(id) || !weapons.any(|&w| armour.yields_to(data.weapon(w)))
        };
        // How many of those somebody can harm who is there for them. Whoever is made to
        // shoot at flyers is for those alone.
        let far: Vec<UnitId> = look.about(&self.seen).filter(far).copied().collect();
        let far = |unit: UnitKindId| {
            let weapons = &data.unit(unit).weapons;
            let is_for_them = |id: &&UnitId| {
                let armour = data.unit(world.units()[usize::from(id.0)].kind).armour;
                armour.is_high() == is_for_flyers(data, unit)
                    && (weapons.iter()).any(|&w| armour.yields_to(data.weapon(w)))
            };
            far.iter().filter(is_for_them).count()
        };
        let other = others.iter().find(|&&(kind, _)| {
            let most = match self.taste {
                Taste::Only(unit) if trains(kind, unit) => MOST,
                Taste::Only(_) => 0,
                _ => {
                    let courses = side.trained_in(kind).iter();
                    courses.map(|c| far(c.unit)).max().unwrap_or(0).min(1)
                }
            };
            let open = world.is_open_to(self.player, Goal::Structure(kind));
            open && count(kind) < most
        });
        let (kind, price) = other.copied().unwrap_or((everyday, price));
        let wanted: Vec<Vec2> = if other.is_some() {
            let fits =
                |at: &Vec2| world.has_room(self.player, kind, Site::new(*at, look.enemy.base));
            let mut places = BESIDE.iter().map(|&at| look.place(at));
            places.find(fits).into_iter().collect()
        } else {
            let mut free = self.sites(look, &homes);
            free.truncate(MOST.saturating_sub(count(everyday)));
            free
        };

        // A plan that lost its builder comes first, as it has been paid for.
        let is_school = |s: &Structure| schools.iter().any(|&(kind, _)| kind == s.kind);
        let mut plans = own.iter().filter(|s| is_school(s) && !begun(s));
        let mut sites = wanted.iter();
        // The everyday one is built from what is left. For the others it saves.
        let mut kept_for_it = if other.is_some() { price } else { 0 };
        for unit in &idle {
            if let Some(plan) = plans.next() {
                out.push(Action::ResumeBuilding {
                    units: vec![unit.id],
                    structure: plan.id,
                    queue: false,
                });
            } else if let Some(at) = sites.next().filter(|_| purse >= price) {
                purse -= price;
                kept_for_it = 0;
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
        // What only the main building trains, and what the everyday one has besides, is
        // for vehicles that the others can do nothing to from the front. What the other
        // kinds train is for those whom they cannot get at. Both come after so many
        // others.
        let open = now.schools().iter().filter(|s| s.owner == self.player);
        let queues: Vec<UnitKindId> = open.flat_map(|s| s.queue.iter().copied()).collect();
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
            let needed = if trains(side.main, unit) || trains(everyday, unit) {
                hard
            } else {
                far(unit)
            };
            next <= needed && next * COMPANY <= look.mine.len() - same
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
        saved += kept_for_it;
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
