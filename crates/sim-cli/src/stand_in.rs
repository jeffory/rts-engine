//! Somebody who plays a match roughly like a person who trains without a pause
//! and never looks closely. The computer player knows what it is up against when
//! it plays itself, and says little about how hard it is for anybody else.
//!
//! One unit stands at each point, the others gather in front of the base, and once
//! there are enough of them they all go for the enemy's base. Nobody digs, falls
//! back, throws anything on an order or picks a target.

use sim::TICK_RATE;
use sim::command::{Action, PlayerId, UnitId};
use sim::fx::{Fx, Vec2};
use sim::structure::{StructureId, StructureKindId};
use sim::world::World;
use std::collections::{BTreeMap, BTreeSet};

/// What it builds, as places in the list of kinds that train somebody. The next
/// one comes once all the others are busy and there is still enough left for it.
const BUILDS: [usize; 5] = [0, 1, 0, 2, 0];
/// To the right of the base and in front of it, in metres.
const SITES: [[i32; 2]; 5] = [[-26, 4], [26, 4], [-28, 24], [28, 24], [-48, 8]];
/// So many go for the enemy's base together.
const ARMY: usize = 12;
/// With less of them than this left, those who are there come back.
const TOO_FEW: usize = 3;
/// An enemy this close to the base calls everybody who is not at a point.
const ALARM_M: i32 = 50;
/// The first kind of each list is wanted twice as often as the others.
const TURNS: [usize; 4] = [0, 1, 0, 2];
/// Of what the later kinds of building train, there is one for so many others,
/// and that is saved for.
const COMPANY: usize = 4;
/// A person looks at everything once in so many seconds.
const LOOKS_EVERY_S: u32 = 4;

pub struct StandIn {
    player: PlayerId,
    /// Who stands at which point.
    posts: BTreeMap<UnitId, usize>,
    army: BTreeSet<UnitId>,
    built: usize,
    /// How many it has trained in each building.
    trained: BTreeMap<StructureId, usize>,
}

impl StandIn {
    pub fn new(player: PlayerId) -> StandIn {
        StandIn {
            player,
            posts: BTreeMap::new(),
            army: BTreeSet::new(),
            built: 0,
            trained: BTreeMap::new(),
        }
    }

    pub fn orders(&mut self, world: &World) -> Vec<Action> {
        let mut out = Vec::new();
        if !world
            .tick()
            .is_multiple_of(LOOKS_EVERY_S * TICK_RATE as u32)
        {
            return out;
        }
        self.give(world, &mut out);
        out
    }

    fn give(&mut self, world: &World, out: &mut Vec<Action>) -> Option<()> {
        let (now, camp, side) = (
            world.skirmish()?,
            world.camp(self.player)?,
            world.side_of(self.player)?,
        );
        let enemy = now.camps().iter().find(|c| c.player != self.player)?;
        let ahead = (enemy.base - camp.base).with_length(Fx::from_int(1));
        let place = |[right, front]: [i32; 2]| {
            camp.base + ahead.right() * Fx::from_int(right) + ahead * Fx::from_int(front)
        };
        let data = world.data();
        let mut at: BTreeMap<UnitId, Vec2> = BTreeMap::new();
        for e in world.entities() {
            at.entry(e.unit).or_insert(e.pos);
        }
        let mine = world.units().iter().filter(|u| u.owner == self.player);
        let mine: Vec<_> = mine.filter(|u| at.contains_key(&u.id)).collect();
        let fights = |unit: UnitId| {
            let kind = world.units()[usize::from(unit.0)].kind;
            !data.unit(kind).can_build
        };
        let alive = |id: &UnitId| at.contains_key(id);
        self.posts.retain(|id, _| alive(id));
        self.army.retain(alive);

        let mut purse = camp.supplies();
        let kinds = side.builds().iter().copied();
        let kinds: Vec<(StructureKindId, i32)> = kinds
            .filter(|&(kind, _)| !side.trained_in(kind).is_empty())
            .collect();
        let works_on = |id: StructureId| {
            let mut orders = mine.iter().flat_map(|u| &u.orders);
            orders.any(
                |o| matches!(o, sim::world::Order::Build { structure, .. } if *structure == id),
            )
        };
        for s in world.structures().iter().filter(|s| s.owner == self.player) {
            let idle = mine
                .iter()
                .find(|u| data.unit(u.kind).can_build && u.orders.is_empty());
            if let Some(unit) = idle.filter(|_| !s.finished && !works_on(s.id)) {
                out.push(Action::ResumeBuilding {
                    units: vec![unit.id],
                    structure: s.id,
                    queue: false,
                });
            }
        }

        // Training, one kind after the other.
        let mut saved = 0;
        let has_builder = mine.iter().any(|u| data.unit(u.kind).can_build);
        let first = kinds.first().map(|&(kind, _)| kind);
        let mut trains: Vec<_> = world
            .structures()
            .iter()
            .filter(|s| s.owner == self.player && s.finished)
            .collect();
        let dearest = |kind| side.trained_in(kind).iter().map(|c| c.supplies).max();
        trains.sort_by_key(|s| (std::cmp::Reverse(dearest(s.kind)), s.id));
        for s in trains {
            let school = now.schools().iter().find(|school| school.structure == s.id);
            let queued = school.map_or(0, |school| school.queue.len());
            let mut courses = side.trained_in(s.kind).to_vec();
            // Of those who build it wants one at a time.
            courses.retain(|c| !data.unit(c.unit).can_build || !has_builder && queued == 0);
            let done = self.trained.entry(s.id).or_default();
            if courses.is_empty() || queued > 1 {
                continue;
            }
            let special = first != Some(s.kind) && kinds.iter().any(|&(kind, _)| kind == s.kind);
            let such = |u: &&&sim::world::Unit| courses.iter().any(|c| c.unit == u.kind);
            let have = mine.iter().filter(such).count() + queued;
            if special && have * COMPANY >= mine.len() {
                continue;
            }
            let course = courses[TURNS[*done % TURNS.len()] % courses.len()];
            if purse >= course.supplies + saved {
                purse -= course.supplies;
                *done += 1;
                out.push(Action::Train {
                    structure: s.id,
                    kind: data.unit(course.unit).name.clone(),
                });
            } else if special {
                saved += course.supplies;
            }
        }

        let next = BUILDS.get(self.built).and_then(|&n| kinds.get(n));
        let builder = mine
            .iter()
            .find(|u| data.unit(u.kind).can_build && u.orders.is_empty());
        if let (Some(&(kind, _)), Some(builder)) =
            (next.filter(|(_, price)| purse >= *price), builder)
        {
            out.push(Action::Build {
                units: vec![builder.id],
                kind: data.structure(kind).name.clone(),
                at_cm: place(SITES[self.built]).to_cm(),
                towards_cm: enemy.base.to_cm(),
                queue: false,
            });
            self.built += 1;
        }

        // Somebody at each point, the nearest first.
        let free = |posts: &BTreeMap<UnitId, usize>, army: &BTreeSet<UnitId>| -> Vec<UnitId> {
            let all = mine.iter().map(|u| u.id).filter(|&id| fights(id));
            all.filter(|id| !posts.contains_key(id) && !army.contains(id))
                .collect()
        };
        let mut points: Vec<usize> = (0..now.points().len()).collect();
        points.sort_by_key(|&p| (now.points()[p].at - camp.base).length());
        // Half of them, and nobody runs to the enemy's door for more.
        points.truncate(now.points().len() / 2 + 1);
        for p in points {
            let to = now.points()[p].at;
            if self.posts.values().any(|&post| post == p) {
                continue;
            }
            let mut near = free(&self.posts, &self.army);
            near.retain(|id| {
                let kind = world.units()[usize::from(id.0)].kind;
                data.unit(kind).takes_points.0
            });
            near.sort_by_key(|id| (at[id] - to).length());
            if let Some(&id) = near.first() {
                self.posts.insert(id, p);
                out.push(go(vec![id], to, true));
            }
        }

        // Everybody else.
        let gathering = place([0, 30]);
        let alarm = world.whereabouts(self.player).into_iter();
        let alarm = alarm
            .filter(|&at| (at - camp.base).length() <= Fx::from_int(ALARM_M))
            .min_by_key(|&at| (at - camp.base).length());
        let waiting = free(&self.posts, &self.army);
        if waiting.len() >= ARMY {
            self.army.extend(&waiting);
            out.push(go(waiting.clone(), now.points().last()?.at, true));
            out.push(Action::Raze {
                units: waiting,
                structure: enemy.main,
                queue: true,
            });
        } else {
            let idle = |id: &UnitId| world.units()[usize::from(id.0)].orders.is_empty();
            let to = alarm.unwrap_or(gathering);
            let far = |id: &UnitId| (at[id] - to).length() > Fx::from_int(15);
            let sent: Vec<UnitId> = waiting
                .into_iter()
                .filter(|id| idle(id) && far(id))
                .collect();
            if !sent.is_empty() {
                out.push(go(sent, to, true));
            }
        }
        if !self.army.is_empty() && self.army.len() < TOO_FEW {
            let left = std::mem::take(&mut self.army).into_iter().collect();
            out.push(go(left, gathering, false));
        } else {
            let idle = |id: &&UnitId| world.units()[usize::from(id.0)].orders.is_empty();
            let units: Vec<UnitId> = self.army.iter().filter(idle).copied().collect();
            if !units.is_empty() {
                out.push(Action::Raze {
                    units,
                    structure: enemy.main,
                    queue: false,
                });
            }
        }
        Some(())
    }
}

fn go(units: Vec<UnitId>, to: Vec2, attack: bool) -> Action {
    Action::Move {
        units,
        to_cm: to.to_cm(),
        queue: false,
        attack,
        towards_cm: None,
        together: true,
    }
}
