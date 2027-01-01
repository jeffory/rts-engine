//! A computer player in a match. It plays by the rules that everybody plays by:
//! it gives the same commands and pays the same prices, and of its enemies it
//! knows what its people see or have seen. Where the main buildings and the
//! points are, and who has which, is on everybody's map.
//!
//! What makes one side play differently from another is in the data, see `Plan`.

use crate::command::{Action, PlayerId, UnitId};
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::plan::{PlanDef, Variant};
use crate::sides::Course;
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use crate::trench::{Section, TrenchId, lay_out};
use crate::world::{Entity, Order, Point, World};
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::String;
use alloc::vec::Vec;

mod tunnels;

/// An enemy this close to one of its buildings attacks that.
const ALARM_M: i32 = 45;
/// Attacks that are further apart than this are two.
const ELSEWHERE_M: i32 = 35;
/// Whoever is sent to an attack does not get another order until that has gone
/// this far.
const MOVED_M: i32 = 12;
/// Whoever has finished an order looks for enemies this far around.
const CHASE_M: i32 = 50;
/// New people wait this far in front of the base.
const GATHER_M: i32 = 26;
/// Points are in the middle unless one base is so much nearer than the other.
const MIDDLE_M: i32 = 20;
/// Buildings further away than this are no part of the base.
const NEAR_BASE_M: i32 = 70;
/// How far from the base it builds, and how far from a point.
const AROUND_BASE_M: [i32; 6] = [22, 28, 34, 41, 48, 56];
const AROUND_POINT_M: [i32; 3] = [11, 15, 20];
/// What people go into is this far from where they wait, beside their trench.
const AROUND_WAITING_M: [i32; 3] = [12, 15, 18];
/// One outpost is enough for a point.
const SERVED_M: i32 = 26;
/// To the right and ahead, seen from the base. Straight ahead is where new people
/// come out.
const WAYS: [[i32; 2]; 10] = [
    [1, 0],
    [-1, 0],
    [3, 2],
    [-3, 2],
    [3, -2],
    [-3, -2],
    [1, -2],
    [-1, -2],
    [1, 1],
    [-1, 1],
];
/// A trench is this far ahead of where people stand, or as near to that as there is
/// earth. They look for cover no further away than six metres.
const TRENCH_AHEAD_M: [i32; 3] = [4, 5, 3];
/// One that is this close to a place already will do, however short it is.
const NEAR_TRENCH_M: i32 = 8;
/// So much of it has to be earth, in percent.
const EARTH_PERCENT: usize = 75;
/// It sends somebody to the same trench only so often before it is done. Somebody or
/// something keeps them from it then.
const MOST_DIGS: usize = 5;
/// So many are in training or wait for it in one building. The price is taken at
/// once, so more would only lie there.
const QUEUED: usize = 2;
/// A column goes by a point only if that is at most this much further.
const DETOUR: [i32; 2] = [7, 5];
/// As many as this go to a point that cost it some before.
const MOST_SETBACKS: usize = 4;
/// Whoever is this close to a point is in the way of those who want it.
const AT_POINT_M: i32 = 40;
/// So many more go to a point that a building of the enemy shoots at.
const GUARDED: usize = 2;
/// After so many attacks that were beaten off, the next ones get no larger.
const MOST_BEATEN: usize = 4;
/// Whoever is this close to where a group gathers is there.
const GATHERED_M: i32 = 25;
/// Nobody waits any longer than this for others who may be stuck.
const LATE_S: u32 = 90;

pub struct Commander {
    player: PlayerId,
    /// One of those in the plan of its side, if not the usual one.
    level: Option<String>,
    /// The enemy's buildings that it has seen, and not seen gone.
    found: Vec<Target>,
    /// Which of the answers in its plan it has had a reason for.
    needed: Vec<bool>,
    errands: BTreeMap<UnitId, Errand>,
    parties: Vec<Party>,
    /// When it last gave orders.
    thought: Option<u32>,
    struck: u32,
    strikes: usize,
    /// How many groups were beaten off. Less than that once it tears something down.
    beaten: usize,
    /// How many have died on their way to each point since it had that last.
    setbacks: Vec<usize>,
    /// How often it sent somebody to dig at each point since the trench there was
    /// whole, or where people wait if there is no number.
    digs: BTreeMap<Option<usize>, usize>,
    /// How many tunnel mouths it has had dug.
    mouths: usize,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Errand {
    /// To the point with this number.
    Take(usize),
    Defend(Vec2),
    Strike,
    /// Into this building, to stay there.
    Man(StructureId),
    /// To this tunnel mouth of an enemy, to tear it down.
    Close(StructureId),
}

/// Those who were sent to strike together, by one way.
struct Party {
    units: Vec<UnitId>,
    heads: usize,
    /// Which attack it belongs to.
    strike: usize,
    /// Where it waits for the others of that, and since when it has been there.
    waits: Option<Vec2>,
    there: Option<u32>,
}

/// A unit of its own.
struct Own {
    id: UnitId,
    kind: UnitKindId,
    at: Vec2,
    heads: usize,
    /// How far the best of its weapons shoots.
    range: Fx,
    idle: bool,
    /// It has gone for somebody without being told, and will come back.
    alone: bool,
    fights: bool,
    builds: bool,
    /// It opens tunnel mouths, and builds nothing else.
    digs_tunnels: bool,
    takes: bool,
    /// It walks ahead of the others in a group.
    leads: bool,
}

/// Where it is now, for all of the questions below.
struct Now<'a> {
    world: &'a World,
    plan: &'a Variant,
    numbers: &'a PlanDef,
    me: PlayerId,
    base: Vec2,
    /// The enemy base that is nearest.
    target: Target,
    own: Vec<Own>,
    enemies: Vec<Vec2>,
    /// How many of each kind it wants, compared to the others.
    wants: Vec<(UnitKindId, u32)>,
    /// What it can still spend.
    purse: i32,
    /// Somebody is at its buildings.
    alarmed: bool,
    out: Vec<Action>,
}

#[derive(Clone, Copy)]
struct Target {
    id: StructureId,
    kind: StructureKindId,
    at: Vec2,
}

fn metres(m: i32) -> Fx {
    Fx::from_int(m)
}

fn nearest(places: impl Iterator<Item = Vec2>, to: Vec2) -> Option<Vec2> {
    places.min_by_key(|&p| (p - to).length())
}

impl<'a> Now<'a> {
    fn new(world: &'a World, me: PlayerId, level: Option<&str>) -> Option<Now<'a>> {
        let (now, camp, side) = (world.skirmish()?, world.camp(me)?, world.side_of(me)?);
        if now.is_over() || camp.fallen {
            return None;
        }
        let others = now.camps().iter().filter(|c| c.player != me && !c.fallen);
        let other = others.min_by_key(|c| (c.base - camp.base).length())?;
        let main = world.structures().iter().find(|s| s.id == other.main)?;
        let enemy = &world.side_of(other.player)?.name;
        let played = side.plan.0.against(enemy, level)?;
        Some(Now {
            world,
            plan: played,
            numbers: &played.numbers,
            me,
            base: camp.base,
            target: Target {
                id: main.id,
                kind: main.kind,
                at: other.base,
            },
            own: muster(world, me),
            enemies: world.whereabouts(me),
            wants: played.wants.clone(),
            purse: camp.supplies(),
            alarmed: false,
            out: Vec::new(),
        })
    }

    /// It has been long enough since the beginning to attack somebody, or its
    /// enemies leave it no time.
    fn is_settled(&self) -> bool {
        self.world.tick() >= self.numbers.settles_s * crate::TICK_RATE as u32 || self.hurries()
    }

    /// Everybody can see on the map who holds a point.
    fn hurries(&self) -> bool {
        let theirs = |p: &&Point| p.owner.is_some_and(|owner| owner != self.me);
        let most = self.numbers.hurries_at;
        most > 0 && self.points().iter().filter(theirs).count() >= most
    }

    /// Whether it wants such a unit only because of certain enemies.
    fn is_an_answer(&self, unit: &Own) -> bool {
        let mut answers = self.plan.answers.iter().map(|answer| answer.wants.0);
        let usual = self.plan.wants.iter().any(|&(kind, _)| kind == unit.kind);
        !usual && answers.any(|kind| kind == unit.kind)
    }

    fn is_on_its_side(&self, at: Vec2) -> bool {
        (at - self.base).length() + metres(MIDDLE_M) <= (at - self.target.at).length()
    }

    /// Whether it tells somebody to build this time.
    fn sends(&self, id: UnitId) -> bool {
        self.out.iter().any(|action| match action {
            Action::Build { units, .. } | Action::ResumeBuilding { units, .. } => {
                units.contains(&id)
            }
            _ => false,
        })
    }

    /// The line of a trench across the way from a place to the enemy. Nothing if
    /// there is too little earth.
    fn trench_ahead_of(&self, at: Vec2, length: Fx) -> Option<Vec<[i32; 2]>> {
        let ahead = (self.target.at - at).with_length(Fx::from_int(1));
        let aside = ahead.right() * (length / Fx::from_int(2));
        let lines = TRENCH_AHEAD_M.iter().map(|&out| {
            let middle = at + ahead * metres(out);
            Vec::from([(middle - aside).to_cm(), (middle + aside).to_cm()])
        });
        let land = self.world.landscape();
        let is_good = |line: &Vec<[i32; 2]>| {
            let sections = lay_out(land.terrain, line);
            let open = sections.iter().filter(|s| s.is_open(land.terrain)).count();
            open * 100 >= sections.len() * EARTH_PERCENT
        };
        lines.into_iter().find(is_good)
    }

    /// How many enemy units are at a place, as far as it knows.
    fn enemies_at(&self, place: Vec2) -> usize {
        let close = |at: Vec2| (at - place).length() <= metres(AT_POINT_M);
        let theirs = |e: &&Entity| {
            self.world.units()[usize::from(e.unit.0)].owner != self.me
                && close(e.pos)
                && self.world.is_seen(self.me, e)
        };
        let seen = self.world.entities().iter().filter(theirs);
        let seen: BTreeSet<UnitId> = seen.map(|e| e.unit).collect();
        seen.len() + self.world.lost(self.me).filter(|k| close(k.at)).count()
    }

    /// How many people it can have, or wants if that is less.
    fn most_heads(&self) -> usize {
        let side = self.world.side_of(self.me);
        let most = side.map_or(0, |side| side.most_heads);
        match self.numbers.heads_most {
            0 => most,
            wanted => most.min(wanted),
        }
    }

    /// It has about as many people as it can have.
    fn is_full(&self) -> bool {
        let heads: usize = self.own.iter().map(|u| u.heads).sum();
        heads * 10 >= self.most_heads() * 9
    }

    fn points(&self) -> &'a [Point] {
        self.world.skirmish().map_or(&[], |now| now.points())
    }

    fn mine(&self) -> impl Iterator<Item = &'a Structure> + use<'a> {
        let me = self.me;
        self.world
            .structures()
            .iter()
            .filter(move |s| s.owner == me)
    }

    fn go(&mut self, units: Vec<UnitId>, to: Vec2, how: How) {
        if units.is_empty() {
            return;
        }
        self.out.push(Action::Move {
            units,
            to_cm: to.to_cm(),
            queue: how.queue,
            attack: how.attack,
            towards_cm: None,
            together: how.together,
        });
    }

    fn raze(&mut self, units: Vec<UnitId>, structure: StructureId, queue: bool) {
        self.out.push(Action::Raze {
            units,
            structure,
            queue,
            together: self.numbers.together,
        });
    }

    fn own(&self, id: UnitId) -> Option<&Own> {
        let at = self.own.binary_search_by_key(&id, |own| own.id);
        at.ok().map(|at| &self.own[at])
    }

    /// Where new people wait.
    fn gathering(&self) -> Vec2 {
        self.base + (self.target.at - self.base).with_length(metres(GATHER_M))
    }

    /// How many units of a kind there are, with those that are in a queue.
    fn count(&self, wanted: impl Fn(UnitKindId) -> bool) -> usize {
        let there = self.own.iter().filter(|u| wanted(u.kind)).count();
        there + self.queued().filter(|&(kind, _)| wanted(kind)).count()
    }

    /// Everybody who waits to be trained, one by one, and how many heads that is.
    fn queued(&self) -> impl Iterator<Item = (UnitKindId, usize)> {
        let side = self.world.side_of(self.me);
        let schools = self.world.skirmish().map_or(&[][..], |now| now.schools());
        let schools = schools.iter().filter(|school| school.owner == self.me);
        schools.flat_map(move |school| {
            school.queue.iter().flat_map(move |&kind| {
                let courses = side.map_or(&[][..], |side| side.trained_in(school.kind));
                let course = courses.iter().find(|course| course.unit == kind);
                let count = course.map_or(0, |course| usize::from(course.count));
                core::iter::repeat_n((kind, self.world.data().unit(kind).heads()), count)
            })
        })
    }
}

#[derive(Clone, Copy, Default)]
struct How {
    queue: bool,
    attack: bool,
    together: bool,
}

const FIGHTING: How = How {
    queue: false,
    attack: true,
    together: false,
};

/// All units of a player, in the order of their numbers. The first of those who
/// can build do that, and any more of them fight if they can.
fn muster(world: &World, me: PlayerId) -> Vec<Own> {
    let side = world.side_of(me);
    let mut builders = side.map_or(0, |side| side.plan.0.numbers.builders);
    let mut leaders: BTreeMap<UnitId, Vec2> = BTreeMap::new();
    for e in world.entities() {
        leaders.entry(e.unit).or_insert(e.pos);
    }
    let mine = world.units().iter().filter(|u| u.owner == me);
    let mine = mine.filter_map(|unit| {
        let at = *leaders.get(&unit.id)?;
        let kind = world.data().unit(unit.kind);
        let ranges = kind.arms().map(|w| world.data().weapon(w).range);
        let armed = !kind.weapons.is_empty();
        let digs_tunnels = kind.digs_tunnels.0;
        let builds = kind.can_build && !digs_tunnels && (builders > 0 || !armed);
        builders -= usize::from(builds && armed);
        Some(Own {
            id: unit.id,
            kind: unit.kind,
            at,
            heads: unit.members.len(),
            range: ranges.max().unwrap_or(Fx::ZERO),
            idle: unit.orders.is_empty() && !world.acts_alone(unit.id),
            alone: world.acts_alone(unit.id),
            fights: armed && !builds,
            builds,
            digs_tunnels,
            takes: kind.takes_points.0,
            leads: kind.leads.0 > Fx::ZERO,
        })
    });
    mine.collect()
}

impl Commander {
    pub fn new(player: PlayerId) -> Commander {
        Commander::on_level(player, None)
    }

    pub fn on_level(player: PlayerId, level: Option<String>) -> Commander {
        Commander {
            player,
            level,
            found: Vec::new(),
            needed: Vec::new(),
            errands: BTreeMap::new(),
            parties: Vec::new(),
            thought: None,
            struck: 0,
            strikes: 0,
            beaten: 0,
            setbacks: Vec::new(),
            digs: BTreeMap::new(),
            mouths: 0,
        }
    }

    pub fn player(&self) -> PlayerId {
        self.player
    }

    /// What it orders now. Call it every `THINK_TICKS`.
    pub fn orders(&mut self, world: &World) -> Vec<Action> {
        let Some(mut now) = Now::new(world, self.player, self.level.as_deref()) else {
            return Vec::new();
        };
        let pause = now.numbers.thinks_every_s * crate::TICK_RATE as u32;
        if self
            .thought
            .is_some_and(|before| world.tick() < before + pause)
        {
            return Vec::new();
        }
        self.thought = Some(world.tick());
        self.look(&now);
        self.learn(&mut now);
        self.count_losses(&now);
        self.defend(&mut now);
        self.man(&mut now);
        self.close_mouths(&mut now);
        self.take_points(&mut now);
        self.go_on(&mut now);
        self.strike(&mut now);
        // Few people need company sooner than they need another building.
        if fighting(&now) < now.numbers.saves_with {
            train(&mut now);
            build(&mut now);
        } else {
            build(&mut now);
            train(&mut now);
        }
        repair(&mut now);
        self.tunnel(&mut now);
        self.dig(&mut now);
        now.out
    }

    /// Which enemy buildings its people see, and which of them are gone.
    fn look(&mut self, now: &Now) {
        let there = |s: &&Structure| s.owner != now.me && (s.finished || s.health > Fx::ZERO);
        let all: Vec<&Structure> = now.world.structures().iter().filter(there).collect();
        let places: Vec<Vec2> = all.iter().map(|s| s.site.at).collect();
        let seen = now.world.sees_places(now.me, &places);
        for (s, _) in all.iter().zip(seen).filter(|(_, seen)| *seen) {
            if self.found.iter().all(|known| known.id != s.id) {
                self.found.push(Target {
                    id: s.id,
                    kind: s.kind,
                    at: s.site.at,
                });
            }
        }
        let places: Vec<Vec2> = self.found.iter().map(|known| known.at).collect();
        let mut seen = now.world.sees_places(now.me, &places).into_iter();
        let before = self.found.len();
        self.found.retain(|known| {
            let looked = seen.next().unwrap_or_default();
            !looked || all.iter().any(|s| s.id == known.id)
        });
        if self.found.len() < before {
            self.beaten = self.beaten.saturating_sub(2);
        }
    }

    /// Whom it wants besides, because of the enemies that it has seen by now.
    fn learn(&mut self, now: &mut Now) {
        let (world, answers) = (now.world, &now.plan.answers);
        self.needed.resize(answers.len(), false);
        for (answer, needed) in answers.iter().zip(&mut self.needed) {
            let late = |s: u32| world.tick() >= s * crate::TICK_RATE as u32;
            let sees = |e: &Entity| {
                let unit = &world.units()[usize::from(e.unit.0)];
                unit.owner != now.me
                    && answer.to_units.contains(&unit.kind)
                    && world.is_seen(now.me, e)
            };
            let knows = |s: &Target| answer.to_structures.contains(&s.kind);
            *needed = *needed
                || answer.after_s.is_some_and(late)
                || self.found.iter().any(knows)
                || !answer.to_units.is_empty() && world.entities().iter().any(sees);
            if *needed {
                now.wants.push(answer.wants);
            }
        }
    }

    fn count_losses(&mut self, now: &Now) {
        let points = now.points();
        self.setbacks.resize(points.len(), 0);
        let setbacks = &mut self.setbacks;
        self.errands.retain(|&id, errand| {
            let alive = now.own(id).is_some();
            if let (Errand::Take(p), false) = (*errand, alive) {
                setbacks[p] = (setbacks[p] + 1).min(MOST_SETBACKS);
            }
            alive
        });
        for (point, setbacks) in points.iter().zip(setbacks) {
            if point.owner == Some(now.me) {
                *setbacks = 0;
            }
        }
    }

    /// Whoever is near comes when somebody is at one of its buildings.
    fn defend(&mut self, now: &mut Now) {
        let mut attacks: Vec<Vec2> = Vec::new();
        let mut at_main = Vec::new();
        // A mouth is dug where enemies are, and is not worth an army.
        for s in now.mine().filter(|s| !now.is_tunnel(s.kind)) {
            let near = nearest(now.enemies.iter().copied(), s.site.at);
            let near = near.filter(|&at| (at - s.site.at).length() <= metres(ALARM_M));
            let new = |at: &Vec2| {
                let mut known = attacks.iter();
                known.all(|a| (*a - *at).length() > metres(ELSEWHERE_M))
            };
            if let Some(at) = near.filter(new) {
                attacks.push(at);
                at_main.push((s.site.at - now.base).length() <= metres(ALARM_M));
            }
        }
        now.alarmed = !attacks.is_empty();
        let full = now.is_full();
        let mut called: Vec<Vec<UnitId>> = attacks.iter().map(|_| Vec::new()).collect();
        for unit in now.own.iter().filter(|u| u.fights) {
            let reach = metres(now.numbers.calls_m);
            let before = self.errands.get(&unit.id);
            if matches!(before, Some(Errand::Man(_))) {
                continue;
            }
            // An attack is not called off for an outpost. If everybody is there who can
            // be, it is not called off at all: they would be sent out again at once.
            let strikes = before == Some(&Errand::Strike);
            let nearest = (0..attacks.len())
                .filter(|&a| {
                    (attacks[a] - unit.at).length() <= reach && (at_main[a] && !full || !strikes)
                })
                .min_by_key(|&a| (attacks[a] - unit.at).length());
            let Some(a) = nearest else {
                if matches!(before, Some(Errand::Defend(_))) && unit.idle {
                    self.errands.remove(&unit.id);
                }
                continue;
            };
            let moved = |to: Vec2| (to - attacks[a]).length() > metres(MOVED_M);
            let on_it = matches!(before, Some(&Errand::Defend(to)) if !unit.idle && !moved(to));
            // Whoever can shoot from where they are does not get up for it.
            let far = (attacks[a] - unit.at).length();
            let in_place = unit.idle && far <= unit.range * Fx::from_int(3) / Fx::from_int(4);
            if !on_it && !in_place {
                called[a].push(unit.id);
                self.errands.insert(unit.id, Errand::Defend(attacks[a]));
            }
        }
        for (units, at) in called.into_iter().zip(attacks) {
            now.go(units, at, FIGHTING);
        }
    }

    fn is_free(&self, unit: &Own) -> bool {
        unit.fights && !self.errands.contains_key(&unit.id)
    }

    /// Whoever shoots furthest goes into each building that has room for people, and
    /// stays there. Those whom it only trains as an answer to somebody are needed
    /// elsewhere.
    fn man(&mut self, now: &mut Now) {
        let world = now.world;
        self.errands.retain(|&id, errand| {
            let Errand::Man(building) = *errand else {
                return true;
            };
            let there = |s: &Structure| s.id == building && s.garrison == Some(id);
            now.mine().any(there) || now.own(id).is_some_and(|u| !u.idle)
        });
        for s in now.mine().filter(|s| s.finished && s.garrison.is_none()) {
            if self.errands.values().any(|e| *e == Errand::Man(s.id)) {
                continue;
            }
            let free = now.own.iter().filter(|u| self.is_free(u));
            let fit =
                free.filter(|u| world.can_enter(usize::from(u.id.0), s.id) && !now.is_an_answer(u));
            let best = fit.min_by_key(|u| (-u.range, (u.at - s.site.at).length(), u.id));
            if let Some(id) = best.map(|u| u.id) {
                self.errands.insert(id, Errand::Man(s.id));
                now.out.push(Action::Enter {
                    units: Vec::from([id]),
                    structure: s.id,
                    queue: false,
                });
            }
        }
    }

    /// Sends somebody to the nearest points that it does not have.
    fn take_points(&mut self, now: &mut Now) {
        let radius = Fx::from_cm(now.world.data().sides().rules.radius_cm);
        self.errands.retain(|&id, errand| {
            let Errand::Take(p) = *errand else {
                return true;
            };
            let point = &now.points()[p];
            let there = now
                .own(id)
                .is_some_and(|u| (u.at - point.at).length() < radius);
            // Whoever stopped on the way gets a new order.
            point.owner != Some(now.me) && (there || now.own(id).is_some_and(|u| !u.idle))
        });
        let points = now.points();
        let going = |p: usize| self.errands.values().any(|e| *e == Errand::Take(p));
        let mut wanted: Vec<usize> = (0..points.len()).collect();
        wanted.retain(|&p| points[p].owner != Some(now.me));
        wanted.retain(|&p| now.is_settled() || now.is_on_its_side(points[p].at));
        let mut under_way = wanted.iter().filter(|&&p| going(p)).count();
        wanted.retain(|&p| !going(p));
        wanted.sort_by_key(|&p| ((points[p].at - now.base).length(), p));
        for p in wanted {
            if under_way >= now.numbers.takers {
                return;
            }
            let at = points[p].at;
            let mut free: Vec<&Own> = now.own.iter().filter(|u| self.is_free(u)).collect();
            free.sort_by_key(|u| ((u.at - at).length(), u.id));
            // They go together, or they would fall one after the other.
            let least = if self.is_guarded(now, at) { GUARDED } else { 0 };
            let mut needed = 1 + self.setbacks[p].max(least);
            if now.hurries() {
                needed = needed.max(now.numbers.hurries_with);
            }
            if now.numbers.outnumbers > 0 {
                needed = needed.max(now.numbers.outnumbers * now.enemies_at(at));
            }
            let Some(first) = free.iter().position(|u| u.takes) else {
                return;
            };
            if free.len() < needed {
                continue;
            }
            let taker = free.remove(first);
            let party = free.into_iter().take(needed - 1).chain([taker]);
            let party: Vec<UnitId> = party.map(|u| u.id).collect();
            self.errands
                .extend(party.iter().map(|&id| (id, Errand::Take(p))));
            now.go(party, at, FIGHTING);
            under_way += 1;
        }
    }

    /// Whoever has nothing to build digs in: where people wait, and then ahead of the
    /// points on its own side, the nearest first.
    fn dig(&mut self, now: &mut Now) {
        if now.alarmed {
            return;
        }
        let (world, data) = (now.world, now.world.data());
        let works_on = |id: UnitId| {
            let orders = &world.units()[usize::from(id.0)].orders;
            orders.iter().find_map(|order| match order {
                Order::Dig { trench } => Some(*trench),
                _ => None,
            })
        };
        let builders = || now.own.iter().filter(|u| u.builds);
        let busy: Vec<TrenchId> = builders().filter_map(|u| works_on(u.id)).collect();
        // Somebody has to be there for the next building.
        let most = (builders().count()).saturating_sub(usize::from(next_building(now).is_some()));
        let digs = |u: &&Own| data.unit(u.kind).digs_per_tick > Fx::ZERO;
        let free = builders()
            .filter(digs)
            .filter(|u| u.idle && !now.sends(u.id));
        let mut free: Vec<(UnitId, Vec2)> = free.map(|u| (u.id, u.at)).collect();
        free.truncate(most.saturating_sub(busy.len()));

        let points = now.points().iter().enumerate();
        let own = points.filter(|(_, p)| p.owner == Some(now.me) && now.is_on_its_side(p.at));
        let long = metres(now.numbers.digs_at_points_m);
        let mut places: Vec<_> = own.map(|(k, p)| (Some(k), p.at, long)).collect();
        places.sort_by_key(|&(k, at, _)| ((at - now.base).length(), k));
        let long = metres(now.numbers.digs_at_home_m);
        places.insert(0, (None, now.gathering(), long));
        places.retain(|&(.., long)| long > Fx::ZERO);
        let mut orders = Vec::new();
        for (place, at, long) in places {
            if free.is_empty() {
                break;
            }
            let mut known = world.all_trenches().iter().filter(|trench| {
                let is_there =
                    |s: &Section| (s.at - at).length() <= long.max(metres(NEAR_TRENCH_M));
                let is_known = trench.finished || trench.owner == Some(now.me);
                is_known && trench.laid().is_none() && trench.sections.iter().any(is_there)
            });
            let there = known.next();
            let sent = self.digs.entry(place).or_default();
            if there.is_some_and(|trench| !trench.needs_work(world.landscape().terrain)) {
                *sent = 0;
                continue;
            }
            let is_at_it = there.is_some_and(|trench| busy.contains(&trench.id));
            if is_at_it || *sent >= MOST_DIGS || now.enemies_at(at) > 0 {
                continue;
            }
            let line = || now.trench_ahead_of(at, long);
            let near = (0..free.len()).min_by_key(|&k| ((free[k].1 - at).length(), free[k].0));
            let units = |k: usize| Vec::from([free[k].0]);
            let order = near.and_then(|k| {
                let (units, queue) = (units(k), false);
                let order = match there.map(|trench| trench.id) {
                    Some(trench) => Action::ResumeDigging {
                        units,
                        trench,
                        queue,
                    },
                    None => Action::Dig {
                        units,
                        line_cm: line()?,
                        queue,
                    },
                };
                Some((k, order))
            });
            if let Some((k, order)) = order {
                *sent += 1;
                free.swap_remove(k);
                orders.push(order);
            }
        }
        now.out.append(&mut orders);
    }

    /// Whether an enemy building that it knows of shoots at whoever is there.
    fn is_guarded(&self, now: &Now, at: Vec2) -> bool {
        let data = now.world.data();
        self.found.iter().any(|known| {
            let gun = data.structure(known.kind).gun.0;
            gun.is_some_and(|gun| (known.at - at).length() < data.weapon(gun.weapon).range)
        })
    }

    /// Those who strike and have nobody left there, or too few of them.
    fn go_on(&mut self, now: &mut Now) {
        let least = now.numbers.turns_back_percent;
        for mut party in core::mem::take(&mut self.parties) {
            let striking = |id: &UnitId| self.errands.get(id) == Some(&Errand::Strike);
            party.units.retain(striking);
            let left = party.units.iter().filter_map(|&id| now.own(id));
            let left: usize = left.map(|u| u.heads).sum();
            if left == 0 || left * 100 < party.heads * least {
                self.beaten = (self.beaten + 1).min(MOST_BEATEN);
                for id in &party.units {
                    self.errands.remove(id);
                }
                let home = now.gathering();
                now.go(party.units, home, How::default());
                continue;
            }
            if let Some(via) = party.waits {
                let close = |u: &&Own| (u.at - via).length() <= metres(GATHERED_M);
                let there = party.units.iter().filter_map(|&id| now.own(id));
                let there: usize = there.filter(close).map(|u| u.heads).sum();
                if there * 2 >= left {
                    party.there = party.there.or(Some(now.world.tick()));
                }
                self.parties.push(party);
                continue;
            }
            for &id in &party.units {
                let free = now.own(id).filter(|u| u.idle || u.alone);
                if let Some((at, kind)) = free.map(|u| (u.at, u.kind)) {
                    self.find_more(now, id, at, kind);
                }
            }
            self.parties.push(party);
        }
        self.charge(now);
    }

    /// Groups that have waited for each other go on together.
    fn charge(&mut self, now: &mut Now) {
        let passed = |since: u32, s: u32| now.world.tick() - since >= s * crate::TICK_RATE as u32;
        let patience = now.numbers.gathers_s;
        let mut ready: Vec<usize> = Vec::new();
        for strike in self.parties.iter().map(|party| party.strike) {
            let waiting = || {
                let all = self.parties.iter();
                all.filter(move |party| party.strike == strike && party.waits.is_some())
            };
            let late = strike + 1 < self.strikes || passed(self.struck, LATE_S);
            let bored = waiting().any(|p| p.there.is_some_and(|since| passed(since, patience)));
            if late || bored || waiting().all(|party| party.there.is_some()) {
                ready.push(strike);
            }
        }
        for party in &mut self.parties {
            if party.waits.is_some() && ready.contains(&party.strike) {
                party.waits = None;
                now.raze(party.units.clone(), now.target.id, false);
            }
        }
    }

    /// The nearest enemies, or else the nearest building that it can do something
    /// to. Those who cannot do anything to buildings stay with the others.
    fn find_more(&self, now: &mut Now, id: UnitId, at: Vec2, kind: UnitKindId) {
        let near = nearest(now.enemies.iter().copied(), at);
        if let Some(near) = near.filter(|&p| (p - at).length() <= metres(CHASE_M)) {
            now.go(Vec::from([id]), near, FIGHTING);
            return;
        }
        let known = self.found.iter().chain([&now.target]).copied();
        let nearest = known.min_by_key(|s| ((s.at - at).length(), s.id));
        let target = nearest.unwrap_or(now.target);
        if now.world.kind_can_raze(kind, target.kind) {
            now.raze(Vec::from([id]), target.id, false);
        } else if (target.at - at).length() > metres(CHASE_M / 2) {
            now.go(Vec::from([id]), target.at, FIGHTING);
        }
    }

    /// Attacks once there are enough of them, or once it has waited long enough.
    fn strike(&mut self, now: &mut Now) {
        let numbers = now.numbers;
        let striking = |u: &&Own| self.errands.get(&u.id) == Some(&Errand::Strike);
        let mans = |u: &&Own| matches!(self.errands.get(&u.id), Some(Errand::Man(_)));
        let others = now
            .own
            .iter()
            .filter(|u| u.fights && !striking(u) && !mans(u));
        // Nobody else can come, so waiting makes no attack any larger.
        let all_in = now.is_full() && others.clone().count() >= numbers.strikes_with;
        let mut free: Vec<&Own> = others.filter(|u| all_in || self.is_free(u)).collect();
        let waited = now.world.tick() - self.struck;
        // Whoever was beaten off comes back with more, and takes the time for it.
        let percent = 100 + self.beaten * numbers.grows_percent;
        let after_s = numbers.strikes_after_s * percent as u32 / 100;
        let restless = waited >= after_s * crate::TICK_RATE as u32;
        let enough = free.len() * 100 >= numbers.strikes_with * percent;
        // Even a side that has everybody it can have leaves this time in between.
        let apart = numbers.strikes_apart_s * crate::TICK_RATE as u32;
        let too_soon = self.strikes > 0 && waited < apart;
        let early = now.world.tick() < numbers.strikes_from_s * crate::TICK_RATE as u32;
        if !now.is_settled() || early || too_soon || !(enough || restless || all_in) {
            return;
        }
        // Whoever is nearest to the base stays there, besides those inside something.
        free.sort_by_key(|u| ((u.at - now.base).length(), u.id));
        let inside = now.own.iter().filter(mans).count();
        let stay = if all_in {
            0
        } else {
            numbers.keeps_home.saturating_sub(inside)
        };
        let mut free: Vec<&Own> = free.split_off(stay.min(free.len()));
        if numbers.strikes_most > 0 {
            free.truncate(numbers.strikes_most);
        }
        if free.is_empty() {
            return;
        }
        let mut most = free.len() / numbers.column_units.max(1);
        let is_people = |u: &Own| u.takes && !u.leads;
        let people = free.iter().filter(|u| is_people(u)).count();
        if let Some(groups) = people.checked_div(numbers.column_people) {
            most = most.min(groups);
        }
        let columns = numbers.columns.min(most).max(1);
        // All columns get some of each kind, and of people if they need any.
        let last = |u: &Own| numbers.column_people > 0 && !is_people(u);
        free.sort_by_key(|u| (last(u), u.kind, u.id));
        let column = |k: usize| free.iter().skip(k).step_by(columns);
        let columns: Vec<(Vec<UnitId>, usize)> = (0..columns)
            .map(|k| {
                let heads = column(k).map(|u| u.heads).sum();
                (column(k).map(|u| u.id).collect(), heads)
            })
            .collect();
        let ways = ways_to(now);
        let gathers = numbers.gathers_s > 0;
        let how = How {
            together: numbers.together,
            ..FIGHTING
        };
        for (k, (units, heads)) in columns.into_iter().enumerate() {
            let mut way = (!ways.is_empty()).then(|| ways[(self.strikes + k) % ways.len()]);
            // One of them goes below the ground, if there is a tunnel.
            let mouth = (k == 0).then(|| self.way_through(now, &units)).flatten();
            if let Some((structure, out)) = mouth {
                way = Some(out);
                now.out.push(Action::Enter {
                    units: units.clone(),
                    structure,
                    queue: false,
                });
            } else if let Some(via) = way {
                now.go(units.clone(), via, how);
            }
            let waits = way.filter(|_| gathers);
            if waits.is_none() {
                now.raze(units.clone(), now.target.id, way.is_some());
            }
            for &id in &units {
                self.errands.insert(id, Errand::Strike);
            }
            self.parties.push(Party {
                units,
                heads,
                strike: self.strikes,
                waits,
                there: None,
            });
        }
        (self.struck, self.strikes) = (now.world.tick(), self.strikes + 1);
    }
}

fn fighting(now: &Now) -> usize {
    now.own.iter().filter(|u| u.fights).map(|u| u.heads).sum()
}

/// The points by which a column can go to the enemy's base, from one side to the
/// other.
fn ways_to(now: &Now) -> Vec<Vec2> {
    let (from, to) = (now.base, now.target.at);
    let straight = (to - from).length();
    let furthest = straight * Fx::from_int(DETOUR[0]) / Fx::from_int(DETOUR[1]);
    let points = now.points().iter().map(|point| point.at);
    let mut ways: Vec<Vec2> = points
        .filter(|&at| {
            let way = (at - from).length() + (to - at).length();
            way <= furthest && (to - at).length() > straight / Fx::from_int(4)
        })
        .collect();
    let right = (to - from).with_length(Fx::from_int(1)).right();
    ways.sort_by_key(|&at| ((at - from).dot(right), at.x, at.z));
    ways
}

/// Puts up the next building of the list, and goes on with what nobody finishes.
fn build(now: &mut Now) {
    let works_on = |id: StructureId| {
        let units = now.world.units().iter().filter(|u| u.owner == now.me);
        let mut orders = units.flat_map(|u| &u.orders);
        orders.any(|o| matches!(o, Order::Build { structure, .. } if *structure == id))
    };
    let used_up = |u: &Own| now.world.data().unit(u.kind).is_used_up();
    let grows = |s: &Structure| s.health > Fx::ZERO && now.world.data().structure(s.kind).grows();
    let mut idle: Vec<(UnitId, Vec2, bool)> = Vec::new();
    let builders = now.own.iter().filter(|u| u.builds && u.idle);
    idle.extend(builders.map(|u| (u.id, u.at, used_up(u))));
    let mut resumed = Vec::new();
    for s in now
        .mine()
        .filter(|s| !s.finished && !grows(s) && !now.is_tunnel(s.kind) && !works_on(s.id))
    {
        let fits = |used_up: bool| !used_up || s.health == Fx::ZERO;
        let near = idle
            .iter()
            .enumerate()
            .filter(|(_, (.., used_up))| fits(*used_up));
        let near = near.min_by_key(|(_, (id, at, _))| ((*at - s.site.at).length(), *id));
        match near.map(|(k, _)| k) {
            Some(k) => resumed.push(Action::ResumeBuilding {
                units: Vec::from([idle.swap_remove(k).0]),
                structure: s.id,
                queue: false,
            }),
            // Nobody will come, so the supplies are of more use elsewhere.
            None if now.own.iter().all(|u| !u.builds) => {
                resumed.push(Action::AbandonStructure { structure: s.id });
            }
            None => {}
        }
    }
    now.out.append(&mut resumed);
    // What that needs may only have to be finished. Then it waits.
    let next = next_building(now).and_then(|kind| now.world.next_towards(now.me, kind));
    let (Some(kind), Some(&(builder, at, _))) = (next, idle.first()) else {
        return;
    };
    let price = now
        .world
        .side_of(now.me)
        .and_then(|side| side.price_of(kind));
    let Some(price) = price.filter(|&price| price <= now.purse) else {
        return;
    };
    let Some(place) = find_place(now, kind, at) else {
        return;
    };
    now.purse -= price;
    now.out.push(Action::Build {
        units: Vec::from([builder]),
        kind: now.world.data().structure(kind).name.clone(),
        at_cm: place.to_cm(),
        towards_cm: now.target.at.to_cm(),
        queue: false,
    });
}

/// Whoever has nothing to build goes to the nearest building that is damaged.
fn repair(now: &mut Now) {
    if !now.numbers.repairs || now.alarmed {
        return;
    }
    let data = now.world.data();
    let hurt = |s: &&Structure| s.finished && s.health < data.structure(s.kind).health;
    let mut hurt: Vec<&Structure> = now.mine().filter(hurt).collect();
    let can = |u: &&Own| u.builds && u.idle && !data.unit(u.kind).is_used_up();
    let mut orders = Vec::new();
    for unit in now.own.iter().filter(can).filter(|u| !now.sends(u.id)) {
        let far = |s: &Structure| ((s.site.at - unit.at).length(), s.id);
        let Some(k) = (0..hurt.len()).min_by_key(|&k| far(hurt[k])) else {
            break;
        };
        orders.push(Action::ResumeBuilding {
            units: Vec::from([unit.id]),
            structure: hurt.swap_remove(k).id,
            queue: false,
        });
    }
    now.out.append(&mut orders);
}

/// The first of its list that it does not have, or that it has too few of.
fn next_building(now: &Now) -> Option<StructureKindId> {
    let list = &now.plan.builds;
    let missing = |k: &usize| {
        let wanted = list[..=*k].iter().filter(|kind| **kind == list[*k]);
        now.mine().filter(|s| s.kind == list[*k]).count() < wanted.count()
    };
    (0..list.len()).find(missing).map(|k| list[k])
}

/// Somewhere around the base, or around a point that has no building yet. What
/// people go into comes to where they wait, and so does what only shoots.
fn find_place(now: &Now, kind: StructureKindId, builder: Vec2) -> Option<Vec2> {
    let land = now.world.landscape();
    let fits = |at: &Vec2| {
        let site = Site::new(*at, now.target.at);
        let (floor, obstacle) = now.world.look_at_site(&land, now.me, kind, site);
        floor.is_some() && !obstacle.is_some_and(|o| o.stays())
    };
    let around = |middle: Vec2, out: i32| around(now, middle, out);
    let def = now.world.data().structure(kind);
    let side = now.world.side_of(now.me);
    let trains = side.is_some_and(|side| !side.trained_in(kind).is_empty());
    let guards = def.gun.0.is_some() && !trains;
    if def.room() > 0 || guards {
        let waiting = now.gathering();
        let mut places = AROUND_WAITING_M
            .iter()
            .flat_map(|&out| around(waiting, out));
        return places.find(fits);
    }
    if !now.numbers.outposts {
        let places = AROUND_BASE_M.iter().flat_map(|&out| around(now.base, out));
        return places.into_iter().find(fits);
    }
    let served = |at: Vec2| {
        let mut others = now.mine().filter(|s| s.kind == kind);
        others.any(|s| (s.site.at - at).length() <= metres(SERVED_M))
    };
    let points = now.points().iter();
    let own = points.filter(|p| p.owner == Some(now.me) && !served(p.at));
    let mut own: Vec<Vec2> = own.map(|p| p.at).collect();
    own.sort_by_key(|&p| (p - builder).length());
    let mut places = own.iter().flat_map(|&point| {
        AROUND_POINT_M
            .iter()
            .flat_map(move |&out| around(point, out))
    });
    places.find(fits)
}

/// Places so far away from another one, on all sides of it.
fn around(now: &Now, middle: Vec2, out: i32) -> impl Iterator<Item = Vec2> + use<> {
    let ahead = (now.target.at - now.base).with_length(Fx::from_int(1));
    WAYS.iter().map(move |&[right, front]| {
        let way = ahead.right() * Fx::from_int(right) + ahead * Fx::from_int(front);
        middle + way.with_length(metres(out))
    })
}

/// Keeps every building busy with whatever there is too little of.
fn train(now: &mut Now) {
    let Some(side) = now.world.side_of(now.me) else {
        return;
    };
    let data = now.world.data();
    let schools = now.world.skirmish().map_or(&[][..], |now| now.schools());
    let school = |s: &Structure| schools.iter().find(|school| school.structure == s.id);
    let open: Vec<&Structure> = now
        .mine()
        .filter(|s| s.finished && !side.trained_in(s.kind).is_empty())
        .collect();
    let gathering = now.gathering();
    for s in &open {
        let near = (s.site.at - now.base).length() <= metres(NEAR_BASE_M);
        if near && school(s).is_none_or(|school| school.rally.is_none()) {
            now.out.push(Action::Rally {
                structure: s.id,
                at_cm: Some(gathering.to_cm()),
            });
        }
    }
    let next = next_building(now).map(|kind| now.world.next_towards(now.me, kind).unwrap_or(kind));
    let digs = |kind: UnitKindId| data.unit(kind).digs_tunnels.0;
    let builds = |kind: UnitKindId| data.unit(kind).can_build && !digs(kind);
    let lacks_digger = now.lacks_digger();
    let lacks_builders = next.is_some() && now.count(builds) < now.numbers.builders;
    let has_builder = now.own.iter().any(|u| u.builds);
    let price = next.and_then(|kind| side.price_of(kind)).unwrap_or(0);
    let saves = has_builder && !now.alarmed && fighting(now) >= now.numbers.saves_with;
    let reserve = if saves { price } else { 0 };
    let mut heads: usize = now.own.iter().map(|u| u.heads).sum();
    heads += now.queued().map(|(_, heads)| heads).sum::<usize>();

    let mut choices = Vec::new();
    for s in &open {
        if school(s).is_some_and(|school| school.queue.len() >= QUEUED) {
            continue;
        }
        // Whoever there can only be so many of is dear, and nothing for a side without
        // an army.
        let has_army = fighting(now) >= now.numbers.saves_for_few_with;
        let open = |c: &&Course| now.world.may_train(now.me, c) && (has_army || c.most.0.is_none());
        for course in side.trained_in(s.kind).iter().filter(open) {
            let shares = now.wants.iter().filter(|(kind, _)| *kind == course.unit);
            let share: u32 = shares.map(|(_, share)| share).sum();
            let lack = if builds(course.unit) && lacks_builders {
                // Without a builder nothing else is worth waiting for.
                Some(0)
            } else if digs(course.unit) && lacks_digger {
                Some(1)
            } else if share > 0 {
                Some(1 + now.count(|k| k == course.unit) as i32 * 1_000 / share as i32)
            } else {
                None
            };
            choices.extend(lack.map(|lack| (lack, s.id, course)));
        }
    }
    choices.sort_by_key(|(lack, id, course)| (*lack, course.supplies, *id));
    let mut busy: Vec<StructureId> = Vec::new();
    for (lack, id, course) in choices {
        let more = data.unit(course.unit).heads() * usize::from(course.count);
        if busy.contains(&id) || heads + more > now.most_heads() {
            continue;
        }
        let kept = if lack == 0 { 0 } else { reserve };
        if now.purse < course.supplies + kept {
            // Somebody else is better than nobody when there is no time to wait.
            if now.alarmed {
                continue;
            }
            break;
        }
        now.purse -= course.supplies;
        heads += more;
        busy.push(id);
        now.out.push(Action::Train {
            structure: id,
            kind: data.unit(course.unit).name.clone(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Command;
    use crate::data::GameData;
    use crate::scenario::Scenario;
    use crate::session::Session;
    use crate::testing::matches::*;
    use alloc::format;
    use alloc::vec;

    /// How these two are played here.
    const PLANS: [(&str, &str); 2] = [
        (
            r#""main": "keep", "supplies": 100,"#,
            r#""plan": { "builds": ["shed"], "wants": { "squad": 2, "tank": 1 },
                "strikes_with": 3, "strikes_after_s": 60, "takers": 1, "columns": 1 },"#,
        ),
        (
            r#""main": "keep", "supplies": 60,"#,
            r#""plan": { "builds": ["burrow", "burrow"], "wants": { "beasts": 1 },
                "outposts": true, "strikes_with": 4, "strikes_after_s": 20, "takers": 2,
                "columns": 2 },"#,
        ),
    ];

    fn planned(data: &str) -> String {
        PLANS
            .iter()
            .fold(data.into(), |data: String, (side, plan)| {
                assert!(data.contains(side));
                data.replacen(side, &format!("{side} {plan}"), 1)
            })
    }

    fn data() -> GameData {
        GameData::from_json(&planned(&data_with(""))).unwrap()
    }

    /// A match in which the computer plays some of the sides.
    fn session_of(scenario: Scenario, computers: &[PlayerId]) -> Session {
        let mut scenario = scenario;
        for side in &mut scenario.skirmish.as_mut().unwrap().sides {
            side.computer = computers.contains(&side.player);
        }
        Session::new(&data(), scenario, None).unwrap()
    }

    fn session(computers: &[PlayerId]) -> Session {
        session_of(scenario(), computers)
    }

    fn points_of(s: &Session, player: PlayerId) -> usize {
        let points = s.world().skirmish().unwrap().points().iter();
        points.filter(|p| p.owner == Some(player)).count()
    }

    fn built(s: &Session, player: PlayerId, kind: &str) -> usize {
        let kind = s.world().data().find_structure(kind).unwrap();
        let all = s.world().structures().iter();
        all.filter(|b| b.owner == player && b.kind == kind && b.finished)
            .count()
    }

    #[test]
    fn it_takes_points_trains_and_builds_whichever_side_it_plays() {
        for (side, unit, building) in [("diggers", "squad", "shed"), ("pack", "beasts", "burrow")] {
            let mut s = session_of(scenario_of("diggers", side), &[THEM]);
            let before = count(s.world(), THEM, unit);
            s.run(20 * 90);
            assert!(points_of(&s, THEM) > 0, "{side}");
            assert!(count(s.world(), THEM, unit) > before, "{side}");
            assert!(built(&s, THEM, building) > 0, "{side}");
            // Nobody gives orders for the other one.
            assert_eq!(s.world().camp(ME).unwrap().spent, 0);
        }
    }

    #[test]
    fn it_goes_for_the_base_until_that_falls() {
        let mut s = session(&[THEM]);
        for _ in 0..20 * 600 {
            s.step();
            if s.world().skirmish().unwrap().is_over() {
                assert_eq!(s.world().skirmish().unwrap().winner(), Some(THEM));
                return;
            }
        }
        panic!("nobody has won after ten minutes, against nobody");
    }

    #[test]
    fn it_can_play_against_itself_and_be_replayed() {
        let mut s = session(&[ME, THEM]);
        s.run(20 * 120);
        let replay = s.replay_json();
        assert!(!replay.contains("computer"), "its orders are in the log");
        let planned = PLANS.iter().fold(data_with(""), |data, (side, plan)| {
            data.replacen(side, &format!("{side} {plan}"), 1)
        });
        assert_eq!(Session::verify_replay(&planned, &replay), Ok(20 * 120));
    }

    #[test]
    fn a_side_of_builders_that_are_used_up_can_have_others_without_new_code() {
        // The burrow is then put up like everything else.
        let planned = PLANS.iter().fold(data_with(""), |data, (side, plan)| {
            data.replacen(side, &format!("{side} {plan}"), 1)
        });
        let planned = planned
            .replace(
                r#""starts_with": ["beasts", "mother"]"#,
                r#""starts_with": ["beasts", "sappers"]"#,
            )
            .replace(r#""unit": "mother""#, r#""unit": "sappers""#)
            // They stay at home, or it would all be over too soon.
            .replace(
                r#""strikes_with": 4, "strikes_after_s": 20"#,
                r#""strikes_with": 40"#,
            )
            .replace(
                r#""outposts": true"#,
                r#""strikes_after_s": 900, "outposts": true"#,
            );
        let mut scenario = scenario();
        scenario.skirmish.as_mut().unwrap().sides[1].computer = true;
        let data = GameData::from_json(&planned).unwrap();
        let mut s = Session::new(&data, scenario, None).unwrap();
        s.run(20 * 90);
        assert_eq!(built(&s, THEM, "burrow"), 2);
        assert!(count(s.world(), THEM, "sappers") > 0);
    }

    fn commander(player: PlayerId) -> Commander {
        Commander::new(player)
    }

    #[test]
    fn it_never_spends_more_than_it_has() {
        let mut s = session(&[ME, THEM]);
        for _ in 0..20 * 200 {
            s.step();
            for camp in s.world().skirmish().unwrap().camps() {
                assert!(camp.supplies() >= 0);
            }
        }
        // Nor does it ask for what it cannot pay.
        let mut w = begun();
        let mut them = commander(THEM);
        let mut asked = 0;
        for action in them.orders(&w) {
            if matches!(action, Action::Train { .. } | Action::Build { .. }) {
                asked += 1;
                assert!(w.apply(THEM, &action), "{action:?}");
            }
        }
        assert!(asked < 10);
    }

    #[test]
    fn whoever_is_near_comes_when_it_is_attacked() {
        let mut w = data_world(|_| {});
        w.declare_truce();
        let beasts = unit(&w, THEM, "beasts");
        crate::testing::battle::spawn(&mut w, 0, "squad", [6_400, 3_400]);
        w.step();
        let sent = commander(THEM).orders(&w);
        let to = sent.iter().find_map(|action| match action {
            Action::Move {
                units,
                to_cm,
                attack: true,
                ..
            } if units.contains(&beasts) => Some(*to_cm),
            _ => None,
        });
        let [x, z] = to.expect("nobody was sent");
        assert!((x - 6_400).abs() < 600 && (z - 3_400).abs() < 600);
    }

    fn data_world(change: impl Fn(&mut Scenario)) -> World {
        let mut scenario = scenario();
        change(&mut scenario);
        scenario.build(&data(), 1).unwrap()
    }

    #[test]
    fn it_only_knows_the_buildings_that_its_people_have_seen() {
        let mut w = data_world(|scenario| scenario.fog = true);
        let shed = place(&mut w, ME, "shed", [11_000, 11_500]);
        let mut them = commander(THEM);
        for _ in 0..3 {
            w.step();
            them.orders(&w);
        }
        assert!(them.found.is_empty());
        w.declare_truce();
        crate::testing::battle::spawn(&mut w, 1, "beasts", [11_000, 9_000]);
        for _ in 0..30 {
            w.step();
        }
        them.orders(&w);
        assert!(them.found.iter().any(|known| known.id == shed));
    }

    #[test]
    fn many_strike_in_several_columns() {
        let mut w = data_world(|_| {});
        for x in [2_000, 4_000, 6_000, 8_000, 10_000, 11_500] {
            crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
        }
        w.step();
        let sent = commander(THEM).orders(&w);
        let main = main_of(&w, ME);
        let strikes = sent.iter().filter(
            |action| matches!(action, Action::Raze { structure, .. } if *structure == main),
        );
        assert_eq!(strikes.count(), 2);
        let mut vias: Vec<[i32; 2]> = Vec::new();
        for action in &sent {
            if let Action::Move {
                units,
                to_cm,
                queue: false,
                ..
            } = action
                && units.len() > 1
            {
                vias.push(*to_cm);
            }
        }
        vias.dedup();
        assert_eq!(vias.len(), 2, "{sent:?}");
    }

    #[test]
    fn at_first_it_keeps_to_its_own_half() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "settles_s": 60, "takers": 2"#;
        let data = data_where(from, to);
        let mut scenario = scenario();
        // One is on its side, and one in the middle.
        scenario.skirmish.as_mut().unwrap().points[0].at_cm = [3_000, 4_500];
        let mut w = scenario.build(&data, 1).unwrap();
        for x in [2_000, 4_000, 6_000, 8_000] {
            crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
        }
        let mut them = commander(THEM);
        let goes = |orders: &[Action], to: [i32; 2]| {
            let mut orders = orders.iter();
            orders.any(|a| matches!(a, Action::Move { to_cm, .. } if *to_cm == to))
        };
        let first = them.orders(&w);
        assert!(goes(&first, [3_000, 4_500]));
        assert!(!goes(&first, [9_800, 6_400]) && charges(&first) == 0);
        play(&mut w, &mut them, 90, |orders| charges(orders) > 0);
        assert!(w.tick() >= 20 * 60, "{}", w.tick());
    }

    #[test]
    fn it_hurries_once_its_enemies_hold_many_points() {
        // To whom of its own half and of the middle it sends how many.
        let parties = |hurries_at: usize| {
            let to = format!(
                r#""strikes_after_s": 20, "settles_s": 60, "takers": 2,
                "hurries_at": {hurries_at}, "hurries_with": 3"#
            );
            let data = data_where(r#""strikes_after_s": 20, "takers": 2"#, &to);
            let mut scenario = scenario();
            scenario.skirmish.as_mut().unwrap().points[0].at_cm = [3_000, 4_500];
            let mut w = scenario.build(&data, 1).unwrap();
            crate::testing::battle::spawn(&mut w, 0, "squad", [9_800, 6_400]);
            seconds(&mut w, 15);
            let held = w.skirmish().unwrap().points().iter();
            assert_eq!(held.filter(|p| p.owner == Some(ME)).count(), 1);
            for x in [2_000, 3_000, 4_000, 5_000, 6_000, 7_000, 8_000] {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_000]);
            }
            let orders = commander(THEM).orders(&w);
            [[3_000, 4_500], [9_800, 6_400]].map(|at| {
                let sent = orders.iter().map(|action| match action {
                    Action::Move { units, to_cm, .. } if *to_cm == at => units.len(),
                    _ => 0,
                });
                sent.sum::<usize>()
            })
        };
        assert_eq!(parties(0), [1, 0]);
        assert_eq!(parties(2), [1, 0]);
        assert_eq!(parties(1), [3, 3]);
    }

    #[test]
    fn it_goes_to_a_point_with_more_than_it_has_seen_there_or_not_at_all() {
        // How many of its own go to a point where two enemy squads are, and how many
        // to the other one.
        let sent = |plan: &str, own: i32| {
            let from = r#""strikes_with": 4, "strikes_after_s": 20, "takers": 2"#;
            let to = format!(r#""strikes_with": 90, "takers": 2 {plan}"#);
            let data = data_where(from, &to);
            let mut w = scenario().build(&data, 1).unwrap();
            for x in [2_500, 3_500] {
                crate::testing::battle::spawn(&mut w, 0, "squad", [x, 6_900]);
            }
            // The first of its units is there from the beginning.
            for i in 1..own {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [3_000 + 1_000 * i, 2_500]);
            }
            w.step();
            let orders = commander(THEM).orders(&w);
            [[3_000, 6_400], [9_800, 6_400]].map(|at| {
                let sent = orders.iter().map(|action| match action {
                    Action::Move { units, to_cm, .. } if *to_cm == at => units.len(),
                    _ => 0,
                });
                sent.sum::<usize>()
            })
        };
        assert_eq!(sent("", 6), [1, 1]);
        assert_eq!(sent(r#", "outnumbers": 2"#, 6), [4, 1]);
        assert_eq!(sent(r#", "outnumbers": 2"#, 3), [0, 1]);
    }

    #[test]
    fn it_can_take_points_everywhere_before_it_attacks_a_base() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "strikes_from_s": 60, "takers": 2"#;
        let mut w = scenario().build(&data_where(from, to), 1).unwrap();
        for x in [2_000, 4_000, 6_000, 8_000] {
            crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
        }
        let mut them = commander(THEM);
        let first = them.orders(&w);
        let goes = |to: [i32; 2]| {
            let mut orders = first.iter();
            orders.any(|a| matches!(a, Action::Move { to_cm, .. } if *to_cm == to))
        };
        assert!(goes([3_000, 6_400]) && goes([9_800, 6_400]), "{first:?}");
        assert_eq!(charges(&first), 0);
        play(&mut w, &mut them, 90, |orders| charges(orders) > 0);
        assert!(w.tick() >= 20 * 60, "{}", w.tick());
    }

    #[test]
    fn on_an_easier_level_it_comes_later_with_fewer_and_thinks_less_often() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "takers": 0, "levels": { "easier": {
            "settles_s": 60, "strikes_most": 3, "strikes_apart_s": 50, "thinks_every_s": 5 } }"#;
        let data = data_where(from, to);
        // When how many are sent to attack, in seconds.
        let strikes = |level: Option<&str>| {
            let mut w = scenario().build(&data, 1).unwrap();
            for x in [2_000, 4_000, 6_000, 8_000, 10_000, 11_500] {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
            }
            let mut them = Commander::on_level(THEM, level.map(String::from));
            let (mut all, mut orders_at) = (Vec::new(), Vec::new());
            for second in 0..150 {
                w.take_supplies(THEM);
                let before = them.strikes;
                let orders = them.orders(&w);
                if them.strikes > before {
                    let sent = them.parties.iter().filter(|party| party.strike == before);
                    all.push((second, sent.map(|party| party.units.len()).sum()));
                }
                if !orders.is_empty() {
                    orders_at.push(second);
                }
                seconds(&mut w, 1);
            }
            (all, orders_at)
        };
        let (usual, _): (Vec<(u32, usize)>, _) = strikes(None);
        assert!(usual[0].0 < 5 && usual[0].1 >= 6, "{usual:?}");
        let (easier, thoughts) = strikes(Some("easier"));
        assert_eq!((easier[0].0, easier[0].1), (60, 3), "{easier:?}");
        assert!(easier.len() > 1, "{easier:?}");
        for pair in easier.windows(2) {
            assert!(pair[1].1 <= 3 && pair[1].0 >= pair[0].0 + 50, "{easier:?}");
        }
        assert!(thoughts.iter().all(|s| s % 5 == 0), "{thoughts:?}");
    }

    /// It keeps the supplies then, and has not been given any less.
    #[test]
    fn on_an_easier_level_it_can_want_a_smaller_army() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 4000, "takers": 2,
            "levels": { "easier": { "heads_most": 30 } }"#;
        let data = data_where(from, to);
        let heads = |level: Option<&str>| {
            let mut w = scenario().build(&data, 1).unwrap();
            let mut them = Commander::on_level(THEM, level.map(String::from));
            for _ in 0..240 {
                for action in them.orders(&w) {
                    if matches!(action, Action::Train { .. }) {
                        w.apply(THEM, &action);
                    }
                }
                seconds(&mut w, 1);
            }
            let heads: usize = muster(&w, THEM).iter().map(|u| u.heads).sum();
            (heads, supplies(&w, THEM))
        };
        let ((usual, _), (easier, saved)) = (heads(None), heads(Some("easier")));
        assert!(usual > 40, "{usual}");
        assert!(
            (18..=30).contains(&easier) && saved > 50,
            "{easier} {saved}"
        );
    }

    #[test]
    fn a_level_has_to_be_in_the_plan_of_the_side() {
        let data = data_where(
            r#""columns": 2"#,
            r#""columns": 2, "levels": { "easier": {} }"#,
        );
        let begin = |level: &str| {
            let mut scenario = scenario();
            let them = &mut scenario.skirmish.as_mut().unwrap().sides[1];
            (them.computer, them.plays) = (true, Some(level.into()));
            Session::new(&data, scenario, None).map(|_| ())
        };
        assert_eq!(begin("easier"), Ok(()));
        let wrong = begin("harder").unwrap_err();
        assert!(
            wrong.contains("harder") && wrong.contains("pack"),
            "{wrong}"
        );
    }

    #[test]
    fn a_plan_can_have_other_numbers_against_one_side_and_the_level_has_the_last_word() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "takers": 0,
            "against": { "diggers": { "strikes_most": 3, "levels": { "own": { "strikes_most": 4 } } } },
            "levels": { "easier": { "strikes_most": 2 }, "later": { "settles_s": 9 },
                "own": { "strikes_most": 1, "settles_s": 9 } }"#;
        let data = data_where(from, to);
        // When the first attack is sent, in seconds, and how many go.
        let first = |enemy: &str, level: Option<&str>| {
            let mut w = scenario_of(enemy, "pack").build(&data, 1).unwrap();
            for x in [2_000, 4_000, 6_000, 8_000, 10_000, 11_500] {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
            }
            let mut them = Commander::on_level(THEM, level.map(String::from));
            for second in 0..60 {
                them.orders(&w);
                if them.strikes > 0 {
                    let sent = them.parties.iter().map(|party| party.units.len()).sum();
                    return (second, sent);
                }
                seconds(&mut w, 1);
            }
            panic!("nobody attacks");
        };
        let (soon, all): (u32, usize) = first("pack", None);
        assert!(soon < 5 && all >= 6, "{soon} {all}");
        assert_eq!(first("diggers", None), (soon, 3));
        assert_eq!(first("diggers", Some("easier")), (soon, 2));
        // What a level says nothing about stays as it is against that side.
        assert_eq!(first("diggers", Some("later")), (9, 3));
        assert_eq!(first("pack", Some("later")), (9, all));
        // Against a side it can have a level of its own, instead of the usual one.
        assert_eq!(first("diggers", Some("own")), (soon, 4));
        assert_eq!(first("pack", Some("own")), (9, 1));
    }

    #[test]
    fn whom_a_plan_has_other_numbers_against_has_to_exist() {
        let planned = planned(&data_with(""));
        let against = |side: &str, levels: &str| {
            let to = format!(
                r#""columns": 2, "levels": {{ "easier": {{}} }},
                "against": {{ "{side}": {{ "levels": {levels} }} }}"#
            );
            GameData::from_json(&planned.replace(r#""columns": 2"#, &to)).map(|_| ())
        };
        assert_eq!(against("diggers", "{}"), Ok(()));
        assert_eq!(against("diggers", r#"{ "easier": {} }"#), Ok(()));
        // Nobody could choose a level that is there against one side only.
        for (side, levels, unknown) in [
            ("dragons", "{}", "dragons"),
            ("diggers", r#"{ "harder": {} }"#, "harder"),
        ] {
            let wrong = against(side, levels).unwrap_err();
            assert!(wrong.contains(unknown) && wrong.contains("pack"), "{wrong}");
        }
    }

    #[test]
    fn whoever_builds_repairs_if_the_plan_says_so_and_no_enemy_is_there() {
        let missing_after = |plan: &str, enemy: Option<[i32; 2]>| {
            let data = data_where(r#""strikes_after_s": 60"#, plan);
            let mut w = scenario().build(&data, 1).unwrap();
            let base = w.structures().iter().find(|s| s.owner == ME).unwrap();
            let (id, whole) = (base.id, base.health);
            w.strike_structures(&[(id, 60)]);
            if let Some(at) = enemy {
                let tank = w.data().find_unit("tank").unwrap();
                w.spawn_unit(THEM, tank, Vec2::from_cm(at));
            }
            let mut me = commander(ME);
            let mut sent = 0;
            for _ in 0..90 {
                for action in me.orders(&w) {
                    // Nobody trains or fights here.
                    let works = match &action {
                        Action::ResumeBuilding { structure, .. } => {
                            sent += usize::from(*structure == id);
                            true
                        }
                        Action::Build { .. } => true,
                        _ => false,
                    };
                    if works {
                        w.apply(ME, &action);
                    }
                }
                seconds(&mut w, 1);
            }
            let left = w.structures().iter().find(|s| s.id == id);
            let left = left.map(|s| s.health);
            (sent, left.map(|left| whole - left))
        };
        let (never, always) = (
            r#""strikes_after_s": 60"#,
            r#""strikes_after_s": 60, "repairs": true"#,
        );
        assert_eq!(missing_after(never, None), (0, Some(Fx::from_int(60))));
        let (sent, missing) = missing_after(always, None);
        assert!(sent > 0);
        assert_eq!(missing, Some(Fx::ZERO));
        assert_eq!(missing_after(always, Some([6_400, 9_500])).0, 0);
    }

    /// The diggers with enough to pay for everything, who need something first.
    fn in_order(needs: &str, builds: &str, wants: &str) -> World {
        let data = planned(&needy(needs));
        let from = r#""builds": ["shed"], "wants": { "squad": 2, "tank": 1 }"#;
        assert!(data.contains(from));
        let to = format!(r#""builds": {builds}, "wants": {wants}"#);
        let data = data.replacen(from, &to, 1);
        // Nobody has to die to make room.
        let data = data.replacen(r#""most_heads": 30"#, r#""most_heads": 200"#, 1);
        let data = GameData::from_json(&data).unwrap();
        let mut w = scenario().build(&data, 1).unwrap();
        w.declare_truce();
        w.pay_back(ME, 1_000);
        let at = [7_000, 10_500];
        crate::testing::battle::spawn(&mut w, 0, "sappers", at);
        w
    }

    /// What it orders to build and to train for so long. All of it has to be accepted.
    fn asked(w: &mut World, me: &mut Commander, s: u32) -> Vec<String> {
        let mut asked = Vec::new();
        for _ in 0..s {
            for action in me.orders(w) {
                // Nobody leaves, so that nobody dies.
                let kind = match &action {
                    Action::Build { kind, .. } | Action::Train { kind, .. } => kind.clone(),
                    Action::ResumeBuilding { .. } => String::new(),
                    _ => continue,
                };
                assert!(w.apply(ME, &action), "{action:?} at {}", w.tick());
                asked.extend(Some(kind).filter(|kind| !kind.is_empty()));
            }
            seconds(w, 1);
        }
        asked
    }

    fn fall(w: &mut World, kinds: &[&str]) {
        let kinds = kinds
            .iter()
            .map(|kind| w.data().find_structure(kind).unwrap());
        let kinds: Vec<StructureKindId> = kinds.collect();
        let mine = w.structures().iter().filter(|s| s.owner == ME);
        let gone = mine.filter(|s| kinds.contains(&s.kind));
        let harm: Vec<_> = gone.map(|s| (s.id, 10_000)).collect();
        assert!(!harm.is_empty());
        w.strike_structures(&harm);
    }

    #[test]
    fn it_builds_in_order_and_again_after_a_loss() {
        let needs = r#"{ "hut": { "shed": 1 } }"#;
        // Also if its plan does not say it, or in the wrong order.
        for builds in [r#"["shed", "hut"]"#, r#"["hut"]"#, r#"["hut", "shed"]"#] {
            let mut w = in_order(needs, builds, "{}");
            let mut me = commander(ME);
            assert_eq!(asked(&mut w, &mut me, 60), ["shed", "hut"], "{builds}");
            fall(&mut w, &["shed", "hut"]);
            assert_eq!(asked(&mut w, &mut me, 60), ["shed", "hut"], "{builds}");
        }
    }

    #[test]
    fn it_saves_for_the_one_it_can_only_have_once_as_soon_as_it_has_an_army() {
        // It lacks the tank most, and cannot pay for it yet.
        let first = |army: usize, most: &str| {
            let plan = r#""builds": ["shed"], "wants": { "squad": 2, "tank": 1 }"#;
            let to = format!(
                r#""builds": [], "saves_for_few_with": {army}, "wants": {{ "squad": 1, "tank": 9 }}"#
            );
            let tank = r#""unit": "tank", "supplies": 90,"#;
            let data = planned(&data_with(""));
            assert!(data.contains(plan) && data.contains(tank));
            let data = data.replacen(plan, &to, 1);
            let data = data.replacen(tank, &format!("{tank} {most}"), 1);
            let mut w = scenario()
                .build(&GameData::from_json(&data).unwrap(), 1)
                .unwrap();
            w.declare_truce();
            place(&mut w, ME, "shed", [9_000, 9_500]);
            w.take_supplies(ME);
            w.pay_back(ME, 60);
            asked(&mut w, &mut commander(ME), 1)
        };
        assert_eq!(first(500, r#""most": 1,"#), ["squad"]);
        assert!(first(1, r#""most": 1,"#).is_empty());
        assert!(first(500, "").is_empty());
    }

    #[test]
    fn whom_it_may_not_train_is_not_in_the_way_of_the_others() {
        // It wants far more tanks than squads, and always lacks them most.
        let needs = r#"{ "tank": { "shed": 2 } }"#;
        let wants = r#"{ "squad": 1, "tank": 9 }"#;
        let mut w = in_order(needs, r#"["shed", "shed"]"#, wants);
        let mut me = commander(ME);
        place(&mut w, ME, "shed", [9_000, 9_500]);
        let first = asked(&mut w, &mut me, 2);
        assert!(first.contains(&"shed".into()), "{first:?}");
        assert!(first.contains(&"squad".into()), "{first:?}");
        assert!(!first.contains(&"tank".into()), "{first:?}");
        assert!(asked(&mut w, &mut me, 60).contains(&"tank".into()));
        // With one of them it goes on with whoever needs only that.
        let mut sheds = w.structures().iter().filter(|s| s.owner == ME).skip(1);
        let lost = sheds.next().unwrap().id;
        w.strike_structures(&[(lost, 10_000)]);
        w.take_supplies(ME);
        w.pay_back(ME, 200);
        let then = asked(&mut w, &mut me, 2);
        assert!(!then.contains(&"tank".into()), "{then:?}");
        assert!(asked(&mut w, &mut me, 90).contains(&"tank".into()));
    }

    #[test]
    fn a_match_that_is_over_gets_no_more_orders() {
        let mut s = session(&[THEM]);
        for _ in 0..20 * 600 {
            if !s.world().skirmish().unwrap().is_over() {
                s.step();
            }
        }
        assert!(s.world().skirmish().unwrap().is_over());
        assert!(commander(THEM).orders(s.world()).is_empty());
    }

    fn data_where(from: &str, to: &str) -> GameData {
        let planned = PLANS.iter().fold(data_with(""), |data, (side, plan)| {
            data.replacen(side, &format!("{side} {plan}"), 1)
        });
        assert!(planned.contains(from));
        GameData::from_json(&planned.replace(from, to)).unwrap()
    }

    /// Lets it give its orders, as in a match, until `done`.
    fn play(w: &mut World, them: &mut Commander, s: u32, done: impl Fn(&[Action]) -> bool) {
        for _ in 0..s {
            let orders = them.orders(w);
            for action in &orders {
                w.apply(THEM, action);
            }
            if done(&orders) {
                return;
            }
            seconds(w, 1);
        }
        panic!("it never happened");
    }

    fn charges(orders: &[Action]) -> usize {
        let razes = orders.iter().filter(|a| matches!(a, Action::Raze { .. }));
        razes.count()
    }

    #[test]
    fn columns_wait_for_each_other_and_charge_together() {
        let data = data_where(r#""columns": 2"#, r#""columns": 2, "gathers_s": 30"#);
        let mut w = scenario().build(&data, 1).unwrap();
        for x in [2_000, 4_000, 6_000, 8_000, 10_000, 11_500] {
            crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
        }
        w.step();
        let mut them = commander(THEM);
        play(&mut w, &mut them, 60, |orders| charges(orders) == 2);
        // They are where they were to gather, and not at the base.
        let waited: Vec<Vec2> = muster(&w, THEM).iter().map(|own| own.at).collect();
        assert!(waited.iter().all(|at| at.to_cm()[1] < 8_500), "{waited:?}");
        let near = |x: i32| {
            waited
                .iter()
                .filter(move |at| (at.to_cm()[0] - x).abs() < 2_500)
        };
        assert!(
            near(3_000).count() >= 2 && near(9_800).count() >= 2,
            "{waited:?}"
        );
    }

    #[test]
    fn a_small_attack_goes_one_way_and_a_large_one_several() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "takers": 0, "column_units": 3"#;
        let data = data_where(from, to);
        for (units, columns) in [(5, 1), (6, 2)] {
            let mut w = scenario().build(&data, 1).unwrap();
            // One is there from the beginning.
            for i in 1..units {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [1_000 + 1_800 * i, 3_500]);
            }
            w.step();
            let mut them = commander(THEM);
            play(&mut w, &mut them, 60, |orders| {
                let count = charges(orders);
                assert!(count == 0 || count == columns, "{units}: {count}");
                count > 0
            });
        }
    }

    #[test]
    fn no_group_is_without_people_if_the_plan_says_so() {
        let to = r#""strikes_after_s": 20, "takers": 0, "column_people": 1"#;
        let planned = planned(&data_with(""))
            .replace(r#""strikes_after_s": 20, "takers": 2"#, to)
            .replace(r#""squad": {"#, r#""squad": { "leads_cm": 500,"#);
        for (more, columns) in [
            (["tank", "tank", "tank"], 1),
            (["squad", "squad", "squad"], 1),
            (["tank", "tank", "beasts"], 2),
            (["beasts", "beasts", "beasts"], 2),
        ] {
            let data = GameData::from_json(&planned).unwrap();
            let mut w = scenario().build(&data, 1).unwrap();
            // Beasts are there from the beginning.
            for (kind, x) in more.iter().zip([2_000, 4_000, 9_000]) {
                crate::testing::battle::spawn(&mut w, 1, kind, [x, 3_500]);
            }
            w.step();
            let mut them = commander(THEM);
            play(&mut w, &mut them, 60, |orders| charges(orders) > 0);
            assert_eq!(them.parties.len(), columns, "{more:?}");
            for party in &them.parties {
                let kinds = party
                    .units
                    .iter()
                    .map(|id| w.units()[usize::from(id.0)].kind);
                let beasts = w.data().find_unit("beasts");
                assert!(
                    kinds.into_iter().any(|kind| Some(kind) == beasts),
                    "{more:?}"
                );
            }
        }
    }

    #[test]
    fn nobody_waits_for_ever_for_those_who_do_not_come() {
        let after = |patience: u32| {
            let wait = format!(r#""columns": 2, "gathers_s": {patience}"#);
            let data = data_where(r#""columns": 2"#, &wait);
            let mut w = scenario().build(&data, 1).unwrap();
            for x in [2_000, 4_000, 6_000, 8_000, 10_000, 11_500] {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
            }
            w.step();
            let mut them = commander(THEM);
            for second in 0..200 {
                // More people would be another attack, or fill up the side.
                w.take_supplies(THEM);
                let orders = them.orders(&w);
                if charges(&orders) > 0 {
                    return second;
                }
                // Those who should go by the right hand side never hear of it.
                let heard =
                    |a: &&Action| !matches!(a, Action::Move { to_cm: [x, _], .. } if *x > 6_400);
                for action in orders.iter().filter(heard) {
                    w.apply(THEM, action);
                }
                seconds(&mut w, 1);
            }
            panic!("they still wait");
        };
        let (soon, later) = (after(5), after(25));
        assert!(later >= soon + 15, "{soon} {later}");
        assert!(after(1_000) <= LATE_S + 1);
    }

    #[test]
    fn nobody_goes_alone_to_a_point_that_a_building_shoots_at() {
        // How many are sent to the nearest point.
        let sent = |data: &str, seen: bool| {
            let data = GameData::from_json(&planned(data)).unwrap();
            let mut w = scenario().build(&data, 1).unwrap();
            for i in 0..4 {
                crate::testing::battle::spawn(&mut w, 0, "squad", [3_000 + 1_500 * i, 9_500]);
            }
            if seen {
                place(&mut w, THEM, "burrow", [3_000, 4_000]);
            }
            w.step();
            let orders = commander(ME).orders(&w);
            // Taking points comes first. Whoever attacks may pass there as well.
            let mut to_it = orders.iter().filter_map(|action| match action {
                Action::Move { units, to_cm, .. } if *to_cm == [3_000, 6_400] => Some(units.len()),
                _ => None,
            });
            to_it.next().unwrap()
        };
        assert_eq!(sent(&thorny(), true), 1 + GUARDED);
        assert_eq!(sent(&thorny(), false), 1);
        assert_eq!(sent(&data_with(""), true), 1);
    }

    #[test]
    fn whoever_was_beaten_off_comes_back_with_more() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 40, "grows_percent": 50, "takers": 0"#;
        let data = data_where(from, to);
        let mut w = scenario().build(&data, 1).unwrap();
        w.take_supplies(THEM);
        let mut them = commander(THEM);
        let reinforce = |w: &mut World, count: i32| {
            for i in 0..count {
                crate::testing::battle::spawn(w, 1, "beasts", [2_000 + 1_500 * i, 3_500]);
            }
            w.step();
        };
        reinforce(&mut w, 3);
        assert_eq!(charges(&them.orders(&w)), 2, "four are enough at first");
        let all: Vec<UnitId> = muster(&w, THEM).iter().map(|own| own.id).collect();
        for unit in all {
            w.kill(unit);
        }
        w.step();
        them.orders(&w);
        assert_eq!(them.beaten, 2);
        // Two groups were beaten off, so twice as many are needed now.
        reinforce(&mut w, 7);
        assert_eq!(charges(&them.orders(&w)), 0);
        reinforce(&mut w, 1);
        assert_eq!(charges(&them.orders(&w)), 2);
    }

    /// An enemy near a nest used to call off everybody who passed by, and one
    /// that nobody could get at did so for ever.
    #[test]
    fn whoever_attacks_only_turns_back_for_the_main_building() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 20, "takers": 0, "calls_m": 60"#;
        for (enemy_at, called) in [([6_400, 6_900], false), ([6_400, 2_700], true)] {
            let mut w = scenario().build(&data_where(from, to), 1).unwrap();
            let nest = place(&mut w, THEM, "burrow", [6_400, 6_400]);
            assert!(w.structures().iter().any(|s| s.id == nest));
            for x in [2_000, 4_000, 8_000, 10_000] {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [x, 3_500]);
            }
            w.step();
            let mut them = commander(THEM);
            let mut struck = Vec::new();
            for action in them.orders(&w) {
                w.apply(THEM, &action);
                if let Action::Raze { units, .. } = action {
                    struck.extend(units);
                }
            }
            assert!(struck.len() > 2);
            crate::testing::battle::spawn(&mut w, 0, "squad", enemy_at);
            seconds(&mut w, 1);
            let turned = them.orders(&w).into_iter().any(
                |a| matches!(a, Action::Move { units, .. } if units.iter().any(|u| struck.contains(u))),
            );
            assert_eq!(turned, called, "{enemy_at:?}");
        }
    }

    /// Otherwise it could wait for more people who cannot come any more.
    #[test]
    fn a_side_that_is_full_attacks_with_everybody() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 4000, "takers": 2, "grows_percent": 900, "keeps_home": 2"#;
        for (more, attacks) in [(5, false), (9, true)] {
            let mut w = scenario().build(&data_where(from, to), 1).unwrap();
            for i in 0..more {
                crate::testing::battle::spawn(&mut w, 1, "beasts", [1_000 + 1_100 * i, 3_500]);
            }
            w.step();
            let mut them = commander(THEM);
            them.beaten = MOST_BEATEN;
            let mut sent: Vec<UnitId> = Vec::new();
            for action in them.orders(&w) {
                if let Action::Raze { units, .. } = action {
                    sent.extend(units);
                }
            }
            let fighting = muster(&w, THEM).iter().filter(|u| u.fights).count();
            assert_eq!(
                sent.len(),
                if attacks { fighting } else { 0 },
                "{more} more"
            );
        }
    }

    /// Otherwise they would turn round every second for as long as somebody is there.
    #[test]
    fn a_full_side_is_not_called_back_by_whoever_stands_at_its_door() {
        let from = r#""strikes_after_s": 20, "takers": 2"#;
        let to = r#""strikes_after_s": 4000, "takers": 0"#;
        let mut w = scenario().build(&data_where(from, to), 1).unwrap();
        for i in 0..9 {
            crate::testing::battle::spawn(&mut w, 1, "beasts", [1_000 + 1_100 * i, 3_500]);
        }
        crate::testing::battle::spawn(&mut w, 0, "squad", [6_400, 2_700]);
        w.step();
        let mut them = commander(THEM);
        let mut struck: Vec<UnitId> = Vec::new();
        for action in them.orders(&w) {
            w.apply(THEM, &action);
            if let Action::Raze { units, .. } = action {
                struck.extend(units);
            }
        }
        assert!(struck.len() > 8);
        for _ in 0..3 {
            seconds(&mut w, 1);
            for action in them.orders(&w) {
                w.apply(THEM, &action);
                let (Action::Move { units, .. } | Action::Raze { units, .. }) = action else {
                    continue;
                };
                let turned = units.iter().filter(|u| struck.contains(u)).count();
                assert_eq!(turned, 0, "tick {}", w.tick());
            }
        }
    }

    /// What is left of a side that has lost nearly everything.
    #[test]
    fn it_gets_back_on_its_feet_whichever_side_it_plays() {
        for side in ["diggers", "pack"] {
            let mut s = session_of(scenario_of("diggers", side), &[THEM]);
            let everybody: Vec<UnitId> = s.world().units().iter().map(|u| u.id).collect();
            for unit in everybody {
                s.world_mut().kill(unit);
            }
            s.world_mut().take_supplies(THEM);
            s.run(20 * 240);
            assert!(points_of(&s, THEM) > 0, "{side}");
            assert!(s.world().heads(THEM) > 4, "{side}");
        }
    }

    /// A world in which the diggers have enough supplies and a shed, and have
    /// seen nobody yet. Their plan has an answer to somebody.
    fn with_answer(answer: &str) -> World {
        with_plan(&format!(r#""answers": [{answer}]"#))
    }

    /// The same with this in their plan.
    fn with_plan(more: &str) -> World {
        let (side, plan) = PLANS[0];
        let wants = r#""wants": { "squad": 2, "tank": 1 }"#;
        assert!(plan.contains(wants));
        let plan = plan.replace(wants, &format!(r#""wants": {{ "squad": 1 }}, {more}"#));
        let rich = side.replace("100", "5000");
        let data = data_with("").replacen(side, &format!("{rich} {plan}"), 1);
        let mut scenario = scenario_of("pack", "diggers");
        scenario.fog = true;
        let data = GameData::from_json(&data).unwrap();
        let mut w = scenario.build(&data, 1).unwrap();
        place(&mut w, THEM, "shed", [9_000, 1_500]);
        w.declare_truce();
        w.step();
        w
    }

    fn trains(them: &mut Commander, w: &World, kind: &str) -> bool {
        let orders = them.orders(w);
        let mut orders = orders.iter();
        orders.any(|a| matches!(a, Action::Train { kind: trained, .. } if trained == kind))
    }

    #[test]
    fn what_it_has_seen_changes_whom_it_trains_from_then_on() {
        let answer = r#"{ "unit": "tank", "share": 9, "to": ["burrow", "beasts"] }"#;
        let mut w = with_answer(answer);
        let mut them = commander(THEM);
        assert!(!trains(&mut them, &w, "tank"));
        let beasts = crate::testing::battle::spawn(&mut w, 0, "beasts", [6_400, 4_500]);
        seconds(&mut w, 1);
        assert!(trains(&mut them, &w, "tank"));
        w.kill(beasts);
        seconds(&mut w, 1);
        assert!(trains(&mut them, &w, "tank"), "it remembers them");

        let mut w = with_answer(answer);
        let mut them = commander(THEM);
        place(&mut w, ME, "burrow", [6_400, 4_500]);
        seconds(&mut w, 1);
        assert!(trains(&mut them, &w, "tank"));
    }

    #[test]
    fn a_level_can_build_other_things() {
        let w = with_plan(r#""levels": { "same": {}, "more": { "builds": ["shed", "shed"] } }"#);
        let builds = |level: Option<&str>| {
            let mut them = Commander::on_level(THEM, level.map(String::from));
            let orders = them.orders(&w);
            orders.iter().any(|a| matches!(a, Action::Build { .. }))
        };
        // They have one shed.
        assert!(!builds(None) && !builds(Some("same")));
        assert!(builds(Some("more")));
    }

    #[test]
    fn a_level_can_have_other_answers() {
        let answer = r#"{ "unit": "tank", "share": 9, "after_s": 0 }"#;
        let w = with_plan(&format!(
            r#""levels": {{ "same": {{}}, "other": {{ "answers": [{answer}] }} }}"#
        ));
        let tanks = |level: Option<&str>| {
            let mut them = Commander::on_level(THEM, level.map(String::from));
            trains(&mut them, &w, "tank")
        };
        assert!(!tanks(None) && !tanks(Some("same")));
        assert!(tanks(Some("other")));
    }

    #[test]
    fn some_answers_come_at_a_time_even_if_it_has_seen_nobody() {
        let mut w = with_answer(r#"{ "unit": "tank", "share": 9, "after_s": 20 }"#);
        let mut them = commander(THEM);
        assert!(!trains(&mut them, &w, "tank"));
        seconds(&mut w, 18);
        assert!(!trains(&mut them, &w, "tank"));
        seconds(&mut w, 2);
        assert!(trains(&mut them, &w, "tank"));
    }

    /// Those who can build carry weapons on some sides, and are an answer too.
    #[test]
    fn builders_that_it_wants_besides_fight_and_do_not_build() {
        let answer = r#"{ "unit": "sappers", "share": 9, "to": ["beasts"] }"#;
        let mut w = with_answer(answer);
        let mut them = commander(THEM);
        crate::testing::battle::spawn(&mut w, 0, "beasts", [6_400, 4_500]);
        seconds(&mut w, 1);
        assert!(trains(&mut them, &w, "sappers"));
        for x in [5_000, 7_000] {
            crate::testing::battle::spawn(&mut w, 1, "sappers", [x, 2_000]);
        }
        w.step();
        let own = muster(&w, THEM);
        let sappers = w.data().find_unit("sappers").unwrap();
        let does: Vec<(bool, bool)> = own
            .iter()
            .filter(|u| u.kind == sappers)
            .map(|u| (u.builds, u.fights))
            .collect();
        assert_eq!(does, [(true, false), (false, true), (false, true)]);
    }

    #[test]
    fn a_plan_can_only_have_what_exists() {
        let (side, plan) = PLANS[0];
        for (right, wrong) in [
            (r#"["shed"]"#, r#"["castle"]"#),
            (r#""squad": 2"#, r#""elf": 2"#),
            (
                r#""takers": 1"#,
                r#""answers": [{ "unit": "elf", "share": 1 }]"#,
            ),
            (
                r#""takers": 1"#,
                r#""answers": [{ "unit": "tank", "share": 1, "to": ["elf"] }]"#,
            ),
        ] {
            let bad =
                data_with("").replacen(side, &format!("{side} {}", plan.replace(right, wrong)), 1);
            let error: String = GameData::from_json(&bad).map(|_| ()).unwrap_err();
            assert!(
                error.contains("diggers") && error.contains("no "),
                "{error}"
            );
        }
        let _ = (
            vec![0],
            Command {
                tick: 0,
                player: ME,
                action: Action::Stop { units: vec![] },
            },
        );
    }

    /// A pack at the first point, and somebody whom it has gone for by itself.
    fn out_by_itself() -> (World, UnitId) {
        let from = r#""health": 60,"#;
        let to = r#""health": 30000,
            "answers_fire": { "hears_cm": 3000, "goes_cm": 6000, "most": 3 },"#;
        let mut w = scenario().build(&data_where(from, to), 1).unwrap();
        let all: Vec<UnitId> = w.units().iter().map(|u| u.id).collect();
        for unit in all {
            w.kill(unit);
        }
        let point = w.skirmish().unwrap().points()[0].at;
        let [x, z] = point.to_cm();
        let beasts = crate::testing::battle::spawn(&mut w, 1, "beasts", [x, z]);
        crate::testing::battle::spawn(&mut w, 0, "squad", [x, z + 4_500]);
        crate::testing::battle::until(&mut w, 200, |w| {
            let at = w.entities().iter().find(|e| e.unit == beasts).unwrap().pos;
            w.acts_alone(beasts) && (at - point).length() > metres(12)
        });
        (w, beasts)
    }

    fn is_told(action: &Action, unit: UnitId) -> bool {
        match action {
            Action::Move { units, .. } | Action::Raze { units, .. } => units.contains(&unit),
            _ => false,
        }
    }

    #[test]
    fn whoever_takes_a_point_may_go_for_somebody_and_come_back() {
        let (mut w, beasts) = out_by_itself();
        let mut them = commander(THEM);
        them.errands.insert(beasts, Errand::Take(0));
        while w.acts_alone(beasts) {
            let sent = them.orders(&w);
            assert!(!sent.iter().any(|a| is_told(a, beasts)), "{sent:?}");
            w.step();
            assert!(w.tick() < 1_000);
        }
        let point = w.skirmish().unwrap().points()[0].at;
        assert!((muster(&w, THEM)[0].at - point).length() < metres(10));
    }

    #[test]
    fn whoever_attacks_goes_on_and_not_back() {
        let (w, beasts) = out_by_itself();
        let mut them = commander(THEM);
        them.errands.insert(beasts, Errand::Strike);
        them.parties.push(Party {
            units: vec![beasts],
            heads: 6,
            strike: 0,
            waits: None,
            there: None,
        });
        let sent = them.orders(&w);
        assert!(sent.iter().any(|a| is_told(a, beasts)), "{sent:?}");
    }

    #[test]
    fn a_level_can_want_other_units() {
        let planned = planned(&data_with(""));
        let wanting = |own: &str, usual: &str| {
            let from = r#""takers": 1, "columns": 1 }"#;
            let to = format!(
                r#""takers": 0, "columns": 1,
                "against": {{ "pack": {{ "levels": {{ "harder": {{ "wants": {own} }} }} }} }},
                "levels": {{ "harder": {{ "wants": {usual} }}, "later": {{}} }} }}"#
            );
            assert!(planned.contains(from));
            GameData::from_json(&planned.replacen(from, &to, 1))
        };
        let data = wanting(r#"{ "squad": 1 }"#, r#"{ "tank": 1 }"#).unwrap();
        let trained = |enemy: &str, level: Option<&str>| {
            let mut w = scenario_of(enemy, "diggers").build(&data, 1).unwrap();
            place(&mut w, THEM, "shed", [9_000, 1_500]);
            w.pay_back(THEM, 2_000);
            w.step();
            let mut them = Commander::on_level(THEM, level.map(String::from));
            let mut kinds = BTreeSet::new();
            for _ in 0..60 {
                for action in them.orders(&w) {
                    if let Action::Train { kind, .. } = &action {
                        assert!(w.apply(THEM, &action), "{action:?}");
                        kinds.insert(kind.clone());
                    }
                }
                seconds(&mut w, 1);
            }
            kinds.retain(|kind| kind != "sappers");
            kinds.into_iter().collect::<Vec<_>>()
        };
        assert_eq!(trained("pack", Some("harder")), ["squad"]);
        assert_eq!(trained("diggers", Some("harder")), ["tank"]);
        for level in [None, Some("later")] {
            assert_eq!(trained("pack", level), ["squad", "tank"], "{level:?}");
        }
        let wrong = wanting(r#"{ "elf": 1 }"#, "{}").map(|_| ()).unwrap_err();
        assert!(
            wrong.contains("elf") && wrong.contains("diggers"),
            "{wrong}"
        );
    }

    /// The diggers with this in their plan. Nobody fights in there.
    fn digging(more: &str) -> World {
        let from = r#""builds": ["shed"], "wants": { "squad": 2, "tank": 1 }"#;
        let to = format!(r#"{more}, "wants": {{ "squad": 1 }}"#);
        // The first of the points is on their side, and the other is in the middle.
        let mut scenario = scenario();
        scenario.skirmish.as_mut().unwrap().points[0].at_cm = [3_000, 8_000];
        let mut w = scenario.build(&data_where(from, &to), 1).unwrap();
        w.declare_truce();
        w
    }

    /// Only lets them dig and build, and says what they were told about trenches.
    /// All of it has to be accepted.
    fn digs(w: &mut World, me: &mut Commander, s: u32) -> Vec<Action> {
        let mut told = Vec::new();
        for _ in 0..s {
            for action in me.orders(w) {
                let digs = matches!(action, Action::Dig { .. } | Action::ResumeDigging { .. });
                if digs || matches!(action, Action::Build { .. }) {
                    assert!(w.apply(ME, &action), "{action:?} at {}", w.tick());
                    told.extend(digs.then_some(action));
                }
            }
            seconds(w, 1);
        }
        told
    }

    /// The finished trenches: the two ends of each, in metres.
    fn trenches(w: &World) -> Vec<[[i32; 2]; 2]> {
        let done = w.all_trenches().iter().filter(|t| t.finished);
        let metres = |at: Vec2| at.to_cm().map(|cm| cm / 100);
        let ends = done.filter_map(|t| Some([t.sections.first()?.at, t.sections.last()?.at]));
        ends.map(|ends| ends.map(metres)).collect()
    }

    #[test]
    fn whoever_has_nothing_to_build_digs_in_where_people_wait() {
        let mut w = digging(r#""builds": []"#);
        assert_eq!(digs(&mut w, &mut commander(ME), 60), []);

        let mut w = digging(r#""builds": [], "digs_at_home_m": 8"#);
        let told = digs(&mut w, &mut commander(ME), 90);
        assert!(matches!(told[..], [Action::Dig { .. }]), "{told:?}");
        // They wait 26 m ahead of the base, which is at 64, 115.
        let [[left, right]] = trenches(&w)[..] else {
            panic!("{:?}", trenches(&w));
        };
        assert_eq!((left[1], right[1]), (85, 85), "across the way to the enemy");
        assert_eq!((left[0].min(right[0]), left[0].max(right[0])), (60, 67));
    }

    #[test]
    fn a_level_can_leave_the_digging_out() {
        let plan =
            r#""builds": [], "digs_at_home_m": 8, "levels": { "easier": { "digs_at_home_m": 0 } }"#;
        for (level, trenches) in [(None, 1), (Some("easier"), 0)] {
            let mut me = Commander::on_level(ME, level.map(String::from));
            assert_eq!(digs(&mut digging(plan), &mut me, 2).len(), trenches);
        }
    }

    #[test]
    fn somebody_stays_free_as_long_as_there_is_something_to_build() {
        let plan =
            r#""builds": ["shed", "shed", "shed", "shed"], "digs_at_home_m": 8, "builders": 2"#;
        // There is only one of them.
        let mut w = digging(plan);
        assert_eq!(digs(&mut w, &mut commander(ME), 40), []);
        let mut w = digging(plan);
        crate::testing::battle::spawn(&mut w, 0, "sappers", [7_000, 10_500]);
        let mut me = commander(ME);
        for _ in 0..40 {
            digs(&mut w, &mut me, 1);
            let dig = |o: &Order| matches!(o, Order::Dig { .. });
            let at_it = w.units().iter().filter(|u| u.orders.iter().any(dig));
            assert!(at_it.count() <= 1);
        }
        assert_eq!(trenches(&w).len(), 1);
    }

    #[test]
    fn it_plays_on_when_nobody_is_left_who_digs() {
        let mut w = digging(r#""builds": ["shed"], "digs_at_home_m": 8"#);
        w.kill(unit(&w, ME, "sappers"));
        w.step();
        let orders = commander(ME).orders(&w);
        assert!(!orders.iter().any(|a| matches!(a, Action::Dig { .. })));
        let trains = |a: &Action| matches!(a, Action::Train { kind, .. } if kind == "sappers");
        assert!(orders.iter().any(trains), "{orders:?}");
    }

    /// Lets a side have a point, with somebody who stays there.
    fn takes(w: &mut World, player: u8, kind: &str, at: [i32; 2]) {
        crate::testing::battle::spawn(w, player, kind, at);
        seconds(w, 12);
        let points = w.skirmish().unwrap().points().iter();
        let mut there = points.filter(|p| p.at == Vec2::from_cm(at));
        assert_eq!(there.next().unwrap().owner, Some(PlayerId(player)));
    }

    #[test]
    fn it_digs_in_ahead_of_the_points_on_its_side_but_not_where_it_sees_enemies() {
        let ahead = |point: [i32; 2], enemy: bool| {
            let mut w = digging(r#""builds": [], "digs_at_points_m": 8"#);
            takes(&mut w, 0, "squad", point);
            if enemy {
                let there = [point[0], point[1] - 2_000];
                crate::testing::battle::spawn(&mut w, 1, "beasts", there);
            }
            digs(&mut w, &mut commander(ME), 240);
            let at = point.map(|cm| cm / 100);
            let close = |&[x, z]: &[i32; 2]| (x - at[0]).abs() < 10 && (z - at[1]).abs() < 10;
            let all = trenches(&w);
            assert!(
                all.iter().flatten().all(close),
                "none where people wait: {all:?}"
            );
            all.len()
        };
        assert_eq!(ahead([3_000, 8_000], false), 1);
        assert_eq!(ahead([3_000, 8_000], true), 0);
        assert_eq!(ahead([9_800, 6_400], false), 0, "that one is in the middle");
    }

    #[test]
    fn it_goes_on_with_a_trench_and_mends_it_but_not_for_ever() {
        let mut w = digging(r#""builds": [], "digs_at_home_m": 8"#);
        let mut me = commander(ME);
        assert_eq!(digs(&mut w, &mut me, 5).len(), 1);
        let sappers = unit(&w, ME, "sappers");
        let stop = Action::Stop {
            units: vec![sappers],
        };
        w.apply(ME, &stop);
        let told = digs(&mut w, &mut me, 60);
        assert!(
            matches!(told[..], [Action::ResumeDigging { .. }]),
            "{told:?}"
        );
        assert_eq!(trenches(&w).len(), 1);

        // Somebody always calls them away.
        let mut w = digging(r#""builds": [], "digs_at_home_m": 8"#);
        let mut me = commander(ME);
        let mut told = 0;
        for _ in 0..60 {
            told += digs(&mut w, &mut me, 1).len();
            w.apply(ME, &stop);
        }
        assert_eq!(told, MOST_DIGS);
    }
    /// Has all its orders carried out for so long, and says which they were.
    fn obeyed(w: &mut World, me: &mut Commander, s: u32) -> Vec<Action> {
        let mut told = Vec::new();
        for _ in 0..s {
            for action in me.orders(w) {
                let enters = matches!(action, Action::Enter { .. });
                assert!(w.apply(ME, &action) || !enters, "{action:?}");
                told.push(action);
            }
            seconds(w, 1);
        }
        told
    }

    /// Those who were told to go somewhere, or to tear something down.
    fn sent(told: &[Action]) -> BTreeSet<UnitId> {
        let units = told.iter().filter_map(|action| match action {
            Action::Move { units, .. } | Action::Raze { units, .. } => Some(units),
            _ => None,
        });
        units.flatten().copied().collect()
    }

    /// Where new people wait, with a hut beside it and gunners who can go in.
    fn with_a_hut(more: &str) -> (World, UnitId) {
        let mut w = digging(&format!(r#""builds": []{more}"#));
        place(&mut w, ME, "hut", [7_600, 8_900]);
        let gunners = crate::testing::battle::spawn(&mut w, 0, "gunners", [6_000, 9_600]);
        for x in [7_400, 7_800, 8_200] {
            crate::testing::battle::spawn(&mut w, 0, "squad", [x, 9_300]);
        }
        (w, gunners)
    }

    #[test]
    fn what_people_go_into_is_built_where_they_wait_and_looks_at_the_enemy() {
        let mut w = digging(r#""builds": ["hut"]"#);
        digs(&mut w, &mut commander(ME), 1);
        let site = structure(&w, ME, "hut").unwrap().site;
        let away = (site.at - Vec2::from_cm([6_400, 8_900])).length();
        assert!(away <= metres(18), "{:?}", site.at.to_cm());
        assert!(site.facing.z < Fx::ZERO);
    }

    #[test]
    fn what_shoots_by_itself_is_built_there_too_unless_somebody_is_trained_in_it() {
        let away_from_where_they_wait = |trains: &str| {
            let changes = [
                (r#""shed": 40, "#, r#""shed": 40, "burrow": 20, "#),
                (r#""shed": ["#, &format!(r#"{trains} "shed": ["#)),
                (
                    r#""diggers": {"#,
                    r#""diggers": { "plan": { "builds": ["burrow"], "wants": { "squad": 1 } },"#,
                ),
            ];
            let data = changes.iter().fold(thorny(), |data, (from, to)| {
                assert!(data.contains(from), "{from}");
                data.replacen(from, to, 1)
            });
            let data = GameData::from_json(&data).unwrap();
            let mut w = scenario().build(&data, 1).unwrap();
            w.declare_truce();
            digs(&mut w, &mut commander(ME), 1);
            let site = structure(&w, ME, "burrow").unwrap().site;
            (site.at - Vec2::from_cm([6_400, 8_900])).length()
        };
        let away = away_from_where_they_wait("");
        assert!(away <= metres(18), "{:?}", away.to_cm());
        let course = r#""burrow": [{ "unit": "squad", "supplies": 30, "seconds": 5 }],"#;
        let away = away_from_where_they_wait(course);
        assert!(away > metres(18), "{:?}", away.to_cm());
    }

    #[test]
    fn whoever_shoots_furthest_goes_in_and_stays_while_the_others_attack() {
        let (mut w, gunners) = with_a_hut("");
        let told = obeyed(&mut w, &mut commander(ME), 60);
        assert_eq!(structure(&w, ME, "hut").unwrap().garrison, Some(gunners));
        let enters = told.iter().filter(|a| matches!(a, Action::Enter { .. }));
        assert_eq!(enters.count(), 1);
        let sent = sent(&told);
        assert!(sent.len() >= 3 && !sent.contains(&gunners), "{sent:?}");
    }

    #[test]
    fn whoever_is_an_answer_to_somebody_does_not_go_in() {
        let answer = r#", "answers": [{ "unit": "gunners", "share": 1, "to": ["tank"] }]"#;
        let (mut w, gunners) = with_a_hut(answer);
        obeyed(&mut w, &mut commander(ME), 60);
        let inside = structure(&w, ME, "hut").unwrap().garrison;
        assert!(inside.is_some() && inside != Some(gunners), "{inside:?}");
    }

    #[test]
    fn whoever_is_inside_does_not_come_out_for_an_attack_elsewhere() {
        let (mut w, gunners) = with_a_hut("");
        let mut me = commander(ME);
        obeyed(&mut w, &mut me, 30);
        // Behind the base, too far away for them.
        crate::testing::battle::spawn(&mut w, 1, "beasts", [2_900, 12_400]);
        let told = obeyed(&mut w, &mut me, 5);
        assert!(!sent(&told).is_empty(), "somebody comes");
        assert!(!sent(&told).contains(&gunners));
        assert_eq!(structure(&w, ME, "hut").unwrap().garrison, Some(gunners));
    }

    #[test]
    fn whoever_did_not_get_in_is_sent_again() {
        let (w, gunners) = with_a_hut("");
        let mut me = commander(ME);
        for _ in 0..2 {
            // Nobody carries it out.
            let orders = me.orders(&w);
            let enters =
                |a: &Action| matches!(a, Action::Enter { units, .. } if units[..] == [gunners]);
            assert!(orders.iter().any(enters), "{orders:?}");
        }
    }

    #[test]
    fn whoever_is_inside_counts_as_somebody_who_stays_at_home() {
        let strikers = |keeps: usize, hut: bool| {
            let more = format!(r#", "keeps_home": {keeps}"#);
            let mut w = with_a_hut(&more).0;
            if !hut {
                w = digging(&format!(r#""builds": []{more}"#));
                for x in [7_400, 7_800, 8_200] {
                    crate::testing::battle::spawn(&mut w, 0, "squad", [x, 9_300]);
                }
            }
            let mut me = commander(ME);
            obeyed(&mut w, &mut me, 2);
            let all = me.errands.values().filter(|e| **e == Errand::Strike);
            all.count()
        };
        assert_eq!(strikers(0, false), strikers(1, false) + 1);
        assert_eq!(strikers(0, true), strikers(1, true));
    }
}
