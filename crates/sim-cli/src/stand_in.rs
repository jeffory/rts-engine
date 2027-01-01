//! Somebody who plays a match roughly like a person who trains without a pause
//! and never looks closely. The computer player knows what it is up against when
//! it plays itself, and says little about how hard it is for anybody else.
//!
//! One unit stands at each point, the others gather in front of the base, and once
//! there are enough of them they all go for the enemy's base. Nobody digs, falls
//! back, throws anything on an order or picks a target.

mod crew;
mod reader;
mod settler;

use reader::Taste;
use sim::TICK_RATE;
use sim::command::{Action, PlayerId, UnitId};
use sim::data::{GameData, UnitKindId};
use sim::fx::{Fx, Vec2};
use sim::sides::{Course, Goal, Side};
use sim::structure::{Site, StructureId, StructureKindId};
use sim::terrain::Surface;
use sim::world::{Camp, Entity, Skirmish, Unit, World};
use std::collections::{BTreeMap, BTreeSet};

/// What it builds, as places in `Look::schools`. The next one comes once all the
/// others are busy and there is still enough left for it.
const BUILDS: [usize; 7] = [0, 1, 0, 2, 0, 4, 3];
/// The same for a side with no more than four such kinds. The dear ones can wait, as
/// all that is dear comes from them.
const BUILDS_OF_FOUR: [usize; 7] = [0, 0, 1, 2, 0, 1, 3];
/// To the right of the base and in front of it, in metres.
const SITES: [[i32; 2]; 7] = [
    [-26, 4],
    [26, 4],
    [-28, 24],
    [28, 24],
    [-48, 8],
    [0, 44],
    [30, 48],
];
/// The same for whatever has to be put up again before the next one can be.
const SPARE: [[i32; 2]; 5] = [[48, 8], [-48, 28], [48, 28], [-66, 14], [66, 14]];
/// So many go for the enemy's base together.
const ARMY: usize = 12;
/// With less of them than this left, those who are there come back.
const TOO_FEW: usize = 3;
/// An enemy this close to the base calls everybody who is not at a point.
const ALARM_M: i32 = 50;
/// So close to the base nobody lets a tunnel of the enemy stay open, and so many
/// units go there who are not further away from it than this.
const TUNNEL_M: i32 = 75;
const CLOSERS: usize = 4;
/// The first kind of each list is wanted twice as often as the others.
const TURNS: [usize; 4] = [0, 1, 0, 2];
/// Of what the later kinds of building train, there is one for so many others,
/// and that is saved for.
const COMPANY: usize = 4;
/// A person looks at everything once in so many seconds.
const LOOKS_EVERY_S: u32 = 4;

#[derive(Clone)]
pub struct StandIn {
    player: PlayerId,
    /// Who stands at which point.
    posts: BTreeMap<UnitId, usize>,
    army: BTreeSet<UnitId>,
    /// Of a side with few people: whether they go for the enemy's base, and where
    /// they were sent last.
    striking: bool,
    heads_for: Option<Vec2>,
    /// The enemies that it has ever seen.
    seen: BTreeSet<UnitId>,
    /// Those of them whom it has seen in a trench.
    dug_in: BTreeSet<UnitId>,
    built: usize,
    /// How many it has trained in each building.
    trained: BTreeMap<StructureId, usize>,
    /// It sends everybody off alone, as soon as they are there.
    careless: bool,
    /// How it chooses whom to train.
    taste: Taste,
}

/// What it sees when it looks at everything.
struct Look<'a> {
    world: &'a World,
    now: &'a Skirmish,
    camp: &'a Camp,
    side: &'a Side,
    enemy: &'a Camp,
    /// Towards the enemy's base, one metre long.
    ahead: Vec2,
    mine: Vec<&'a Unit>,
    /// Where everybody is.
    at: BTreeMap<UnitId, Vec2>,
    /// Where enemies are, as far as it knows.
    known: Vec<Vec2>,
}

impl Look<'_> {
    fn new(world: &World, player: PlayerId) -> Option<Look<'_>> {
        let (now, camp, side) = (
            world.skirmish()?,
            world.camp(player)?,
            world.side_of(player)?,
        );
        let enemy = now.camps().iter().find(|c| c.player != player)?;
        let mut at: BTreeMap<UnitId, Vec2> = BTreeMap::new();
        for e in world.entities() {
            at.entry(e.unit).or_insert(e.pos);
        }
        let mine = world.units().iter().filter(|u| u.owner == player);
        Some(Look {
            world,
            now,
            camp,
            side,
            enemy,
            ahead: (enemy.base - camp.base).with_length(Fx::from_int(1)),
            mine: mine.filter(|u| at.contains_key(&u.id)).collect(),
            at,
            known: world.whereabouts(player),
        })
    }

    /// So many metres to the right of the base and in front of it.
    fn place(&self, [right, front]: [i32; 2]) -> Vec2 {
        let (right, front) = (Fx::from_int(right), Fx::from_int(front));
        self.camp.base + self.ahead.right() * right + self.ahead * front
    }

    /// Those of the enemy that it sees now.
    fn enemies(&self) -> impl Iterator<Item = UnitId> {
        let world = self.world;
        let theirs = move |id: UnitId| world.units()[usize::from(id.0)].owner == self.enemy.player;
        let seen = move |e: &&Entity| theirs(e.unit) && world.is_seen(self.camp.player, e);
        world.entities().iter().filter(seen).map(|e| e.unit)
    }

    /// Those of them who stand in a trench.
    fn dug_in(&self) -> impl Iterator<Item = UnitId> {
        let ground = self.world.terrain();
        let last = ground.size() as i32 - 1;
        let digs = move |id: &UnitId| {
            let mut places = self.world.entities().iter().filter(|e| e.unit == *id);
            places.any(|e| {
                let [x, z] = e.pos.to_cm().map(|cm| (cm / 100).clamp(0, last) as usize);
                ground.surface(x, z) == Surface::Trench
            })
        };
        self.enemies().filter(digs)
    }

    /// Those of them who are still alive.
    fn about<'a>(&'a self, them: &'a BTreeSet<UnitId>) -> impl Iterator<Item = &'a UnitId> {
        them.iter().filter(|id| self.at.contains_key(id))
    }

    /// What it can build to train somebody in: first what needs nothing else, then what
    /// needs only that, and so on, the cheapest first each time.
    fn schools(&self) -> Vec<(StructureKindId, i32)> {
        let kinds = self.side.builds().iter().copied();
        let mut kinds: Vec<(StructureKindId, i32)> = kinds
            .filter(|&(kind, _)| !self.side.trained_in(kind).is_empty())
            .collect();
        kinds.sort_by_key(|&(kind, price)| (self.needs_before(kind), price));
        kinds
    }

    /// How many others have to stand before this one, one after the other.
    fn needs_before(&self, kind: StructureKindId) -> usize {
        let needs = self.side.needs_of(Goal::Structure(kind)).iter();
        needs
            .map(|need| 1 + self.needs_before(need.kind))
            .max()
            .unwrap_or(0)
    }

    /// Whether everything stands that it needs to train these, and it can have more.
    fn may_train(&self, course: &Course) -> bool {
        self.world.may_train(self.camp.player, course)
    }

    /// What it builds to have this one, with the price and the place for it: usually
    /// that itself at `at`, or what it needs first in a place where nothing else goes.
    /// Nothing if that only has to be finished, or if there is no room.
    fn towards(&self, kind: StructureKindId, at: [i32; 2]) -> Option<(StructureKindId, i32, Vec2)> {
        let first = self.world.next_towards(self.camp.player, kind)?;
        let price = self.side.price_of(first)?;
        if first == kind {
            return Some((kind, price, self.place(at)));
        }
        let fits = |at: &Vec2| {
            let site = Site::new(*at, self.enemy.base);
            self.world.has_room(self.camp.player, first, site)
        };
        let mut places = SPARE.iter().map(|&at| self.place(at));
        Some((first, price, places.find(fits)?))
    }

    /// How many of those it has seen fly.
    fn flyers(&self, seen: &BTreeSet<UnitId>) -> usize {
        let world = self.world;
        let kind = |id: &UnitId| world.units()[usize::from(id.0)].kind;
        let flies = |id: &&UnitId| world.data().unit(kind(id)).armour.is_high();
        self.about(seen).filter(flies).count()
    }

    /// Whether its builders turn into what they build.
    fn settles(&self) -> bool {
        let mut kinds = self.side.trains().iter().flat_map(|(_, courses)| courses);
        kinds.any(|course| self.world.data().unit(course.unit).is_used_up())
    }
}

/// Whether a unit is there for whoever flies more than for anybody else.
fn is_for_flyers(data: &GameData, unit: UnitKindId) -> bool {
    let weapons = data.unit(unit).weapons.iter();
    let mut high = weapons.map(|&weapon| data.weapon(weapon).high_percent.0);
    high.any(|percent| percent > 100)
}

impl StandIn {
    pub fn new(player: PlayerId) -> StandIn {
        StandIn {
            player,
            posts: BTreeMap::new(),
            army: BTreeSet::new(),
            striking: false,
            heads_for: None,
            seen: BTreeSet::new(),
            dug_in: BTreeSet::new(),
            built: 0,
            trained: BTreeMap::new(),
            careless: false,
            taste: Taste::Turns,
        }
    }

    /// Somebody who looks up on the cards what is good against those they have seen.
    pub fn reader(player: PlayerId, data: &GameData) -> StandIn {
        StandIn {
            taste: Taste::cards(data),
            ..StandIn::new(player)
        }
    }

    /// Somebody who never trains anything but this, whoever the enemy is.
    pub fn only(player: PlayerId, unit: UnitKindId) -> StandIn {
        StandIn {
            taste: Taste::Only(unit),
            ..StandIn::new(player)
        }
    }

    /// Somebody who trains and builds in the same way, and never waits until there
    /// are enough to attack together.
    pub fn careless(player: PlayerId) -> StandIn {
        StandIn {
            careless: true,
            ..StandIn::new(player)
        }
    }

    pub fn player(&self) -> PlayerId {
        self.player
    }

    pub fn orders(&mut self, world: &World) -> Vec<Action> {
        let mut out = Vec::new();
        if !world
            .tick()
            .is_multiple_of(LOOKS_EVERY_S * TICK_RATE as u32)
        {
            return out;
        }
        if let Some(look) = Look::new(world, self.player) {
            self.seen.extend(look.enemies());
            if look.settles() {
                self.dug_in.extend(look.dug_in());
                self.settle(&look, &mut out);
            } else if matches!(self.taste, Taste::Turns) {
                self.build_up(&look, &mut out);
            } else {
                self.answer(&look, &mut out);
            }
            if self.careless {
                send_each(&look, &mut out);
            } else if look.has_few_people() {
                self.send_crew(&look, &mut out);
            } else {
                self.send(&look, &mut out);
            }
            if !self.careless {
                close_tunnels(&look, &mut out);
            }
        }
        out
    }

    /// Somebody goes on with what nobody works on any more.
    fn resume(&self, look: &Look, out: &mut Vec<Action>) {
        let &Look {
            world, ref mine, ..
        } = look;
        let data = world.data();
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
    }

    /// Trains and builds for a side whose builders stay who they are.
    fn build_up(&mut self, look: &Look, out: &mut Vec<Action>) {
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
        let kinds = look.schools();
        self.resume(look, out);

        // Training, one kind after the other.
        let mut saved = 0;
        let has_builder = mine.iter().any(|u| data.unit(u.kind).can_build);
        let first = kinds.first().map(|&(kind, _)| kind);
        let mut trains: Vec<_> = world
            .structures()
            .iter()
            .filter(|s| s.owner == self.player && s.finished)
            .collect();
        let has_seen_flyers = look.flyers(&self.seen) > 0;
        let dearest = |kind| side.trained_in(kind).iter().map(|c| c.supplies).max();
        trains.sort_by_key(|s| (std::cmp::Reverse(dearest(s.kind)), s.id));
        for s in trains {
            let school = now.schools().iter().find(|school| school.structure == s.id);
            let queued = school.map_or(0, |school| school.queue.len());
            let mut courses = side.trained_in(s.kind).to_vec();
            // Of those who build it wants one at a time.
            courses.retain(|c| !data.unit(c.unit).can_build || !has_builder && queued == 0);
            courses.retain(|c| look.may_train(c));
            // Nobody saves for the biggest one. It comes when there is enough for it.
            courses.retain(|c| c.most.0.is_none() || purse >= c.supplies + saved);
            courses.retain(|c| has_seen_flyers || !is_for_flyers(data, c.unit));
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

        let builds = if kinds.len() > 4 {
            BUILDS
        } else {
            BUILDS_OF_FOUR
        };
        let listed = builds.get(self.built).and_then(|&n| kinds.get(n));
        let next = listed.and_then(|&(kind, _)| look.towards(kind, SITES[self.built]));
        let builder = mine
            .iter()
            .find(|u| data.unit(u.kind).can_build && u.orders.is_empty());
        if let (Some((kind, _, at)), Some(builder)) =
            (next.filter(|(_, price, _)| purse >= *price), builder)
        {
            out.push(Action::Build {
                units: vec![builder.id],
                kind: data.structure(kind).name.clone(),
                at_cm: at.to_cm(),
                towards_cm: enemy.base.to_cm(),
                queue: false,
            });
            self.built += usize::from(listed.is_some_and(|&(wanted, _)| wanted == kind));
        }
    }

    /// Tells everybody who fights where to go.
    fn send(&mut self, look: &Look, out: &mut Vec<Action>) -> Option<()> {
        let &Look {
            world,
            now,
            camp,
            enemy,
            ref mine,
            ref at,
            ..
        } = look;
        let data = world.data();
        let fights = |unit: UnitId| {
            let kind = world.units()[usize::from(unit.0)].kind;
            !data.unit(kind).can_build
        };
        let alive = |id: &UnitId| at.contains_key(id);
        self.posts.retain(|id, _| alive(id));
        self.army.retain(alive);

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
        let gathering = look.place([0, 30]);
        let alarm = (look.known.iter().copied())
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
                together: true,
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
                    together: true,
                });
            }
        }
        Some(())
    }
}

/// Everybody who has nothing to do, and cannot build, goes to the nearest point that is not theirs, or
/// else for the enemy's base.
fn send_each(look: &Look, out: &mut Vec<Action>) {
    let data = look.world.data();
    let idle = look.mine.iter().filter(|u| u.orders.is_empty());
    let fights = |u: &&&Unit| {
        let kind = data.unit(u.kind);
        !kind.weapons.is_empty() && !kind.can_build
    };
    for unit in idle.filter(fights) {
        let from = look.at[&unit.id];
        let points = look.now.points().iter();
        let open = points.filter(|point| point.owner != Some(look.camp.player));
        let nearest = open.min_by_key(|point| (point.at - from).length());
        let takes = data.unit(unit.kind).takes_points.0;
        out.push(match nearest.filter(|_| takes) {
            Some(point) => go(vec![unit.id], point.at, true),
            None => Action::Raze {
                units: vec![unit.id],
                structure: look.enemy.main,
                queue: false,
                together: true,
            },
        });
    }
}

/// Whoever is near tears down the tunnel mouths of the enemy that it sees at its base.
fn close_tunnels(look: &Look, out: &mut Vec<Action>) {
    let (world, data) = (look.world, look.world.data());
    let near = |a: Vec2, b: Vec2| (a - b).length() <= Fx::from_int(TUNNEL_M);
    let is_mouth = |s: &&sim::structure::Structure| {
        s.owner != look.camp.player
            && data.structure(s.kind).tunnel.0.is_some()
            && near(s.site.at, look.camp.base)
    };
    for mouth in world.structures().iter().filter(is_mouth) {
        if world.sees_places(look.camp.player, &[mouth.site.at]) != [true] {
            continue;
        }
        let is_at_it = |u: &&&Unit| {
            matches!(u.orders.front(), Some(sim::world::Order::Raze { structure, .. })
                if *structure == mouth.id)
        };
        let able = |u: &&&Unit| {
            let builds = data.unit(u.kind).can_build;
            !builds
                && world.kind_can_raze(u.kind, mouth.kind)
                && near(look.at[&u.id], mouth.site.at)
        };
        let sent = look.mine.iter().filter(is_at_it).count();
        let mut units: Vec<UnitId> = (look.mine.iter().filter(able))
            .filter(|u| !is_at_it(u))
            .map(|u| u.id)
            .collect();
        units.sort_by_key(|id| ((look.at[id] - mouth.site.at).length(), *id));
        units.truncate(CLOSERS.saturating_sub(sent));
        if !units.is_empty() {
            out.push(Action::Raze {
                units,
                structure: mouth.id,
                queue: false,
                together: false,
            });
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use sim::command::Command;
    use sim::data::GameData;
    use sim::scenario::Scenario;
    use sim::session::Session;
    use sim::sides::Goal;

    const ME: PlayerId = PlayerId(0);
    const NOBODY: &str = r#""units": []"#;

    /// A match in which nobody plays the other side.
    fn alone(scenario: &str) -> Session {
        alone_with(scenario, NOBODY)
    }

    /// The same with some units, who only defend themselves.
    fn alone_with(scenario: &str, units: &str) -> Session {
        alone_as(scenario, units, None)
    }

    /// The same, but I have another side than the scenario says.
    fn alone_as(scenario: &str, units: &str, mine: Option<&str>) -> Session {
        let data = crate::data_in("../../data").unwrap();
        session(&data, &text_of(scenario), units, mine)
    }

    fn text_of(scenario: &str) -> String {
        crate::scenario(&format!("../../scenarios/{scenario}.json")).unwrap()
    }

    fn session(data: &str, scenario: &str, units: &str, mine: Option<&str>) -> Session {
        assert!(scenario.contains(NOBODY));
        let scenario = scenario.replacen(NOBODY, units, 1);
        let mut scenario = Scenario::from_json(&scenario).unwrap();
        for side in &mut scenario.skirmish.as_mut().unwrap().sides {
            side.computer = false;
            if let Some(name) = mine.filter(|_| side.player == ME) {
                name.clone_into(&mut side.side);
            }
        }
        Session::new(&GameData::from_json(data).unwrap(), scenario, None).unwrap()
    }

    /// Nobody may order what still needs something else.
    fn expect_open(world: &World, action: &Action) {
        let data = world.data();
        let goal = match action {
            Action::Build { kind, .. } => Goal::Structure(data.find_structure(kind).unwrap()),
            Action::Train { kind, .. } => Goal::Unit(data.find_unit(kind).unwrap()),
            _ => return,
        };
        assert!(world.is_open_to(ME, goal), "{action:?}");
    }

    fn play(session: &mut Session, person: &mut StandIn, seconds: u32) {
        for _ in 0..seconds * TICK_RATE as u32 {
            for action in person.orders(session.world()) {
                expect_open(session.world(), &action);
                let command = Command {
                    tick: session.world().tick(),
                    player: ME,
                    action,
                };
                session.submit(command).unwrap();
            }
            session.step();
        }
    }

    /// The kinds of its finished buildings, apart from the first one.
    fn built(world: &World) -> Vec<&str> {
        let own = world.structures().iter();
        own.filter(|s| s.owner == ME && s.finished)
            .skip(1)
            .map(|s| world.data().structure(s.kind).name.as_str())
            .collect()
    }

    #[test]
    fn it_can_play_a_side_whose_builders_stay() {
        let mut s = alone("match-swarm");
        let mut person = StandIn::new(ME);
        play(&mut s, &mut person, 300);
        let built = built(s.world());
        assert!(built.contains(&"barracks") && built.len() > 1, "{built:?}");
        play(&mut s, &mut person, 600);
        assert_eq!(s.world().skirmish().unwrap().winner(), Some(ME));
    }

    #[test]
    fn a_careless_one_builds_as_well() {
        let mut s = alone("match-swarm");
        play(&mut s, &mut StandIn::careless(ME), 180);
        let built = built(s.world());
        assert!(built.contains(&"barracks"), "{built:?}");
    }

    #[test]
    fn whoever_has_lost_what_the_next_building_needs_puts_that_up_again() {
        for (side, lost, next) in [
            ("regulars", "barracks", "motor_pool"),
            ("guild", "shift_house", "conversion_yard"),
        ] {
            for who in ["person", "careless", "reader"] {
                let mut s = alone_as("match-swarm", &two_of("carver_pack"), Some(side));
                let data = s.world().data();
                let mut person = match who {
                    "person" => StandIn::new(ME),
                    "careless" => StandIn::careless(ME),
                    _ => StandIn::reader(ME, data),
                };
                // The first ones have been there, and have fallen.
                let first = if side == "guild" { 2 } else { 1 };
                person.built = first;
                play(&mut s, &mut person, 240);
                let built = built(s.world());
                assert_eq!(built[0], lost, "{who} {side}");
                assert!(built.contains(&next), "{who} {side}: {built:?}");
            }
        }
    }

    #[test]
    fn it_puts_up_each_kind_of_building_and_trains_there() {
        for (scenario, side, building, unit) in [
            ("match-swarm", "regulars", "drone_hangar", "gun_drone"),
            ("match-swarm", "guild", "crusher", "walker"),
            ("match-regulars", "swarm", "larder", "slinger"),
        ] {
            // With the usual income the fourth one hardly ever comes.
            let data = crate::data_in("../../data").unwrap();
            let rich = data.replace(r#""income": 80"#, r#""income": 400"#);
            assert_ne!(rich, data);
            let units = if side == "swarm" {
                two_of("gun_drone")
            } else {
                NOBODY.into()
            };
            let mut s = session(&rich, &text_of(scenario), &units, Some(side));
            let mut person = StandIn::new(ME);
            let trained = trained(&mut s, &mut person, 540);
            let count = trained.iter().filter(|kind| *kind == unit).count();
            assert!(
                count > 0 && (count - 1) * COMPANY <= trained.len(),
                "{trained:?}"
            );
            let built = built(s.world());
            let new = built.iter().filter(|&&kind| kind == building).count();
            assert_eq!(new, 1, "{built:?}");
        }
    }

    #[test]
    fn it_can_play_a_side_with_fewer_kinds_of_buildings() {
        let mut s = alone_as("match-swarm", NOBODY, Some("guild"));
        let mut person = StandIn::new(ME);
        play(&mut s, &mut person, 420);
        let built = built(s.world());
        assert_eq!(built[0], "shift_house");
        assert!(built.contains(&"conversion_yard"), "{built:?}");
        play(&mut s, &mut person, 780);
        assert_eq!(s.world().skirmish().unwrap().winner(), Some(ME));
    }

    #[test]
    fn few_people_leave_nobody_at_a_point_and_go_together() {
        let mut s = alone_as("match-swarm", NOBODY, Some("guild"));
        let mut person = StandIn::new(ME);
        play(&mut s, &mut person, 240);
        let world = s.world();
        let points = world.skirmish().unwrap().points().iter();
        assert!(points.filter(|p| p.owner == Some(ME)).count() > 4);
        let fights = |u: &&Unit| u.owner == ME && !world.data().unit(u.kind).can_build;
        let fighters: Vec<UnitId> = world.units().iter().filter(fights).map(|u| u.id).collect();
        let places: Vec<Vec2> = (fighters.iter())
            .filter_map(|&id| world.entities().iter().find(|e| e.unit == id))
            .map(|e| e.pos)
            .collect();
        let near = |a: &&Vec2| {
            let with = places
                .iter()
                .filter(|&&b| (**a - b).length() < Fx::from_int(45));
            with.count() * 2 > places.len()
        };
        assert!(places.len() > 6, "{places:?}");
        assert!(places.iter().any(|a| near(&a)), "{places:?}");
    }

    #[test]
    fn somebody_who_looks_closes_a_tunnel_at_the_base() {
        let mouth = r#""structures": [{
            "player": 1, "kind": "tunnel_mouth", "at_cm": [16500, 21500], "towards_cm": [12800, 23000]
        }], "units": []"#;
        let sends = |mut person: StandIn| {
            let mut s = alone_with("match-swarm", mouth);
            let world = s.world();
            let mut all = world.structures().iter();
            let mouth = all.find(|s| world.data().structure(s.kind).tunnel.0.is_some());
            let mouth = mouth.unwrap().id;
            for _ in 0..60 {
                play(&mut s, &mut person, 1);
                let is_at_it = |u: &Unit| {
                    matches!(u.orders.front(), Some(sim::world::Order::Raze { structure, .. })
                        if *structure == mouth)
                };
                if s.world().units().iter().any(is_at_it) {
                    return true;
                }
            }
            false
        };
        assert!(sends(StandIn::new(ME)));
        assert!(!sends(StandIn::careless(ME)));
    }

    /// Two enemies in front of the base, where whoever sets out sees them.
    fn two_of(kind: &str) -> String {
        let two = [12_800, 13_800]
            .map(|x| format!(r#"{{ "player": 1, "kind": "{kind}", "at_cm": [{x}, 12000] }}"#));
        format!(r#""units": [{}]"#, two.join(","))
    }

    /// The kinds that it has told its buildings to train, apart from builders.
    fn trained(session: &mut Session, person: &mut StandIn, seconds: u32) -> Vec<String> {
        let mut all = Vec::new();
        for _ in 0..seconds * TICK_RATE as u32 {
            for action in person.orders(session.world()) {
                if let Action::Train { kind, .. } = &action {
                    all.push(kind.clone());
                }
                expect_open(session.world(), &action);
                let command = Command {
                    tick: session.world().tick(),
                    player: ME,
                    action,
                };
                session.submit(command).unwrap();
            }
            session.step();
        }
        let data = session.world().data();
        all.retain(|kind| !data.unit(data.find_unit(kind).unwrap()).can_build);
        all
    }

    /// Whom it trains for as long as it has seen nobody but two of these: in the shift
    /// houses, and anywhere else.
    fn answers_to(kind: &str, scenario: &str) -> (Vec<String>, Vec<String>) {
        let mut s = alone_as(scenario, &two_of(kind), Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        let mut all = Vec::new();
        for _ in 0..120 {
            let has_seen = !reader.seen.is_empty();
            let trained = trained(&mut s, &mut reader, LOOKS_EVERY_S);
            let world = s.world();
            let is_it = |id: &UnitId| {
                let unit = world.units()[usize::from(id.0)].kind;
                world.data().unit(unit).name == kind
            };
            // What it does in this look may already be about somebody else.
            if !reader.seen.iter().all(is_it) {
                break;
            }
            all.extend(trained.into_iter().filter(|_| has_seen));
        }
        assert!(all.len() > 4, "{all:?}");
        let data = s.world().data();
        let house = data.find_structure("shift_house").unwrap();
        let courses = data.side("guild").unwrap().trained_in(house);
        let is_person = |unit: &String| {
            let mut kinds = courses.iter().map(|c| &data.unit(c.unit).name);
            kinds.any(|name| name == unit)
        };
        all.into_iter().partition(is_person)
    }

    #[test]
    fn a_reader_trains_what_the_card_of_those_it_has_seen_names_first() {
        for (kind, scenario) in [
            ("rifle_squad", "match-regulars"),
            ("carver_pack", "match-swarm"),
        ] {
            let (people, _) = answers_to(kind, scenario);
            assert!(people.iter().all(|kind| kind == "hand_squad"), "{people:?}");
        }
    }

    /// Whom it trains first in a shift house once it sees so many packs.
    fn among_packs(count: i32) -> Vec<String> {
        let house = r#""structures": [{
            "player": 0, "kind": "shift_house", "at_cm": [10000, 21500], "towards_cm": [12800, 0]
        }]"#;
        let packs: Vec<String> = (0..count)
            .map(|i| {
                let x = 10_000 + 700 * i;
                format!(r#"{{ "player": 1, "kind": "carver_pack", "at_cm": [{x}, 17000] }}"#)
            })
            .collect();
        let with = format!(r#"{house}, "units": [{}]"#, packs.join(","));
        let mut s = alone_as("match-swarm", &with, Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        let mut all = Vec::new();
        for _ in 0..30 {
            all.extend(trained(&mut s, &mut reader, LOOKS_EVERY_S));
        }
        all
    }

    #[test]
    fn a_reader_brings_somebody_who_opens_the_main_building() {
        // Hands stop packs, but do nothing to a hive.
        let few = among_packs(2);
        assert!(few.iter().all(|kind| kind != "driller_team"), "{few:?}");
        let many = among_packs(8);
        let count = |kind: &str| many.iter().filter(|one| *one == kind).count();
        assert!(count("driller_team") > 0, "{many:?}");
        assert!(count("hand_squad") > count("driller_team"), "{many:?}");
    }

    #[test]
    fn whoever_a_reader_can_pay_now_is_trained() {
        // It has a house and a yard, two packs in sight, which call for roadheaders, and
        // no points.
        let with = r#""structures": [
            { "player": 0, "kind": "shift_house", "at_cm": [10000, 21500], "towards_cm": [12800, 0] },
            { "player": 0, "kind": "conversion_yard", "at_cm": [15600, 21500], "towards_cm": [12800, 0] }
          ],
          "units": [
            { "player": 1, "kind": "carver_pack", "at_cm": [12400, 17000] },
            { "player": 1, "kind": "carver_pack", "at_cm": [13200, 17000] }
          ]"#;
        let mut s = alone_as("match-swarm", with, Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        let data = GameData::from_json(&crate::data_in("../../data").unwrap()).unwrap();
        let guild = data.side("guild").unwrap();
        let find = |name| data.find_structure(name).unwrap();
        let hand = guild.trained_in(find("shift_house"))[0];
        let (mut still, mut longest, mut machines) = ([0; 2], [0; 2], 0);
        for _ in 0..180 {
            for action in reader.orders(s.world()) {
                let Action::Train { kind, .. } = &action else {
                    continue;
                };
                machines += usize::from(kind == "roadheader");
                let command = Command {
                    tick: s.world().tick(),
                    player: ME,
                    action,
                };
                s.submit(command).unwrap();
            }
            for _ in 0..LOOKS_EVERY_S * TICK_RATE as u32 {
                s.step();
            }
            let now = s.world().skirmish().unwrap();
            let mut mine = s.world().structures().iter();
            let house = mine.find(|h| h.owner == ME && h.kind == find("shift_house"));
            let school = now
                .schools()
                .iter()
                .find(|x| x.structure == house.unwrap().id);
            let is_still = school.is_none_or(|x| x.queue.is_empty());
            let has_money = now.camps()[0].supplies() >= hand.supplies;
            for (n, is) in [is_still, is_still && has_money].into_iter().enumerate() {
                still[n] = if is {
                    still[n] + LOOKS_EVERY_S as i32
                } else {
                    0
                };
                longest[n] = longest[n].max(still[n]);
            }
        }
        assert!(machines > 1, "nothing to save for");
        // As long as it takes to earn one machine, and then a hand.
        let courses = guild.trained_in(find("conversion_yard")).iter();
        let machine = courses.map(|c| c.supplies).max().unwrap();
        let earned_in = |supplies: i32| supplies * 60 / guild.income + 2 * LOOKS_EVERY_S as i32;
        let most = [earned_in(machine + hand.supplies), earned_in(machine)];
        assert!(longest[0] <= most[0], "{longest:?} {most:?}");
        assert!(longest[1] <= most[1], "{longest:?} {most:?}");
    }

    #[test]
    fn a_reader_trains_people_beside_its_machines() {
        let mut s = alone_as("match-swarm", &two_of("carver_pack"), Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        let (mut people, mut machines) = (0, 0);
        for _ in 0..90 {
            for kind in trained(&mut s, &mut reader, 4) {
                if ["hauler", "roadheader"].contains(&kind.as_str()) {
                    machines += 1;
                } else {
                    people += 1;
                }
                assert!(machines * COMPANY <= people + 8, "{machines} {people}");
            }
        }
        assert!(machines > 0 && people > 8, "{machines} {people}");
    }

    #[test]
    fn a_reader_leaves_out_whoever_has_to_beware_of_them() {
        // The card of packs names haulers first, and theirs warns of packs.
        let mut s = alone_as("match-swarm", &two_of("carver_pack"), Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        let all = trained(&mut s, &mut reader, 360);
        assert!(all.iter().any(|kind| kind == "roadheader"), "{all:?}");
        assert!(!all.iter().any(|kind| kind == "hauler"), "{all:?}");
        // The card of tanks names drillers before throwers, and theirs warns of tanks.
        let (people, _) = answers_to("heavy_vehicle", "match-regulars");
        assert!(
            people.iter().all(|kind| kind == "charge_thrower"),
            "{people:?}"
        );
    }

    #[test]
    fn a_reader_wants_nothing_special_against_nobody_or_the_unarmed() {
        let (people, machines) = answers_to("brood_carrier", "match-swarm");
        assert!(people.iter().all(|kind| kind == "hand_squad"), "{people:?}");
        assert!(machines.iter().all(|kind| kind == "hauler"), "{machines:?}");
        let mut s = alone_as("match-swarm", NOBODY, Some("guild"));
        let mut reader = StandIn::reader(ME, s.world().data());
        while reader.seen.is_empty() {
            let all = trained(&mut s, &mut reader, 4);
            assert!(all.iter().all(|kind| kind == "hand_squad"), "{all:?}");
        }
    }

    #[test]
    fn a_reader_knows_nothing_of_those_it_has_not_seen() {
        let far = r#""units": [{ "player": 1, "kind": "heavy_vehicle", "at_cm": [15000, 1500] }]"#;
        let mut all = [far, NOBODY].map(|units| {
            let s = alone_as("match-swarm", units, Some("guild"));
            let reader = StandIn::reader(ME, s.world().data());
            (s, reader)
        });
        let mut looks = 0;
        while all[0].1.seen.is_empty() {
            let trained = all.each_mut().map(|(s, reader)| trained(s, reader, 4));
            if all[0].1.seen.is_empty() {
                assert_eq!(trained[0], trained[1]);
                looks += 1;
            }
        }
        assert!(looks > 10, "{looks}");
    }

    #[test]
    fn a_reader_takes_a_second_builder_for_what_the_first_cannot_spend() {
        let most_at_once = |mut who: StandIn| {
            let mut s = alone_as("match-swarm", NOBODY, Some("guild"));
            let mut most = 0;
            for _ in 0..60 {
                play(&mut s, &mut who, 2);
                let sites = s.world().structures().iter();
                most = most.max(sites.filter(|b| b.owner == ME && !b.finished).count());
            }
            most
        };
        let s = alone("match-swarm");
        assert_eq!(most_at_once(StandIn::reader(ME, s.world().data())), 2);
        assert_eq!(most_at_once(StandIn::new(ME)), 1);
    }

    #[test]
    fn somebody_who_trains_one_kind_builds_only_what_trains_it_and_what_that_needs() {
        for (kind, builds) in [
            ("hand_squad", &["shift_house"][..]),
            ("roadheader", &["shift_house", "conversion_yard"]),
            ("walker", &["shift_house", "conversion_yard", "crusher"]),
            ("slinger", &["nest", "larder"]),
        ] {
            let mut s = if kind == "slinger" {
                alone_with("match-regulars", &two_of("rifle_squad"))
            } else {
                alone_as("match-swarm", &two_of("carver_pack"), Some("guild"))
            };
            let only = s.world().data().find_unit(kind).unwrap();
            let mut person = StandIn::only(ME, only);
            let trained = trained(&mut s, &mut person, 400);
            assert!(!trained.is_empty());
            assert!(trained.iter().all(|one| one == kind), "{trained:?}");
            let mut built = built(s.world());
            built.dedup();
            assert_eq!(built, builds);
        }
    }

    #[test]
    fn it_can_play_a_side_whose_builders_turn_into_buildings() {
        let mut s = alone("match-regulars");
        let mut person = StandIn::new(ME);
        play(&mut s, &mut person, 240);
        let built = built(s.world());
        assert!(built.len() > 2, "{built:?}");
        assert!(built[..2].iter().all(|&kind| kind == "nest"), "{built:?}");
        // They stand apart, near what it holds.
        let sites: Vec<Vec2> = (s.world().structures().iter())
            .filter(|b| b.owner == ME)
            .map(|b| b.site.at)
            .collect();
        for (n, &a) in sites.iter().enumerate() {
            for &b in &sites[n + 1..] {
                assert!((a - b).length() > Fx::from_int(20), "{a:?} {b:?}");
            }
        }
        play(&mut s, &mut person, 360);
        assert_eq!(s.world().skirmish().unwrap().winner(), Some(ME));
    }

    #[test]
    fn whoever_may_not_train_a_breaker_yet_goes_on_with_packs() {
        // Two tanks are there from the beginning, and nobody can settle without a carrier.
        let tanks = two_of("heavy_vehicle");
        let mut s = alone_with("match-regulars", &tanks);
        let mut person = StandIn::new(ME);
        let nests = |world: &World| built(world).iter().filter(|&&kind| kind == "nest").count();
        let (mut packs, mut breakers) = (0, 0);
        for _ in 0..60 {
            let few = nests(s.world()) < 2;
            for kind in trained(&mut s, &mut person, LOOKS_EVERY_S) {
                breakers += usize::from(kind == "breaker");
                packs += usize::from(few && kind == "carver_pack");
            }
        }
        assert!(packs > 2 && breakers > 0, "{packs} {breakers}");
    }

    #[test]
    fn what_only_the_main_building_trains_is_for_what_the_others_do_nothing_to() {
        let leaders = |world: &World| {
            let mine = world.units().iter().filter(|u| u.owner == ME);
            let of = |u: &&Unit| world.data().unit(u.kind).name == "breaker";
            let (leaders, others): (Vec<&Unit>, Vec<&Unit>) = mine.partition(of);
            assert!(leaders.len() * COMPANY <= others.len());
            leaders.len()
        };
        let most_against = |kind: &str| {
            let two = [12_800, 13_800]
                .map(|x| format!(r#"{{ "player": 1, "kind": "{kind}", "at_cm": [{x}, 12000] }}"#));
            let two = format!(r#""units": [{}]"#, two.join(","));
            let (mut s, mut person) = (alone_with("match-regulars", &two), StandIn::new(ME));
            let mut most = 0;
            for _ in 0..200 {
                play(&mut s, &mut person, 1);
                most = most.max(leaders(s.world()));
            }
            most
        };
        assert_eq!(most_against("light_vehicle"), 0, "packs tear those up");
        assert!((1..=2).contains(&most_against("heavy_vehicle")));
    }

    #[test]
    fn a_larder_is_for_whom_packs_cannot_get_at() {
        let most_against = |kind: &str, dug: bool| {
            let two = [12_800, 13_800]
                .map(|x| format!(r#"{{ "player": 1, "kind": "{kind}", "at_cm": [{x}, 15000] }}"#));
            let units = format!(r#""units": [{}]"#, two.join(","));
            let map = r#""base": "three_ways""#;
            let trench = format!(r#"{map}, "trenches": [[[11600, 15000], [15000, 15000]]]"#);
            let mut scenario = text_of("match-regulars");
            assert!(scenario.contains(map));
            if dug {
                scenario = scenario.replacen(map, &trench, 1);
            }
            // With the usual income all of it goes into packs that fall before the trench.
            let data = crate::data_in("../../data").unwrap();
            let rich = data.replace(r#""income": 80"#, r#""income": 160"#);
            assert_ne!(rich, data);
            let mut s = session(&rich, &scenario, &units, None);
            let mut person = StandIn::new(ME);
            let mut most = 0;
            for _ in 0..480 {
                play(&mut s, &mut person, 1);
                let mine = s.world().units().iter().filter(|u| u.owner == ME);
                let throws = |u: &&Unit| s.world().data().unit(u.kind).name == "slinger";
                most = most.max(mine.filter(throws).count());
            }
            (built(s.world()).contains(&"larder"), most)
        };
        assert_eq!(most_against("rifle_squad", false), (false, 0));
        for (kind, dug) in [("rifle_squad", true), ("gun_drone", false)] {
            let (larder, most) = most_against(kind, dug);
            assert!(larder && (1..=2).contains(&most), "{kind}: {larder} {most}");
        }
    }

    /// What stands against one side replaces the usual level, with all that it builds.
    #[test]
    fn on_the_easier_level_the_computer_goes_without_the_newest_buildings_and_units() {
        let data = GameData::from_json(&crate::data_in("../../data").unwrap()).unwrap();
        let newest = [
            (
                "regulars",
                &["drone_hangar", "sentry_gun", "gun_pit", "landing_pad"][..],
                &["flak_car"][..],
            ),
            (
                "swarm",
                &["larder", "roost"],
                &["latcher_pack", "quillback", "burster"],
            ),
            (
                "guild",
                &["crusher", "rivet_tower", "hoist"],
                &["rod_gun", "scrap_thrower", "excavator"],
            ),
        ];
        for (side, buildings, units) in newest {
            let buildings = buildings.iter().map(|b| data.find_structure(b).unwrap());
            let buildings: Vec<_> = buildings.collect();
            let units = units.iter().map(|unit| data.find_unit(unit).unwrap());
            let units: Vec<_> = units.collect();
            let plan = &data.side(side).unwrap().plan.0;
            for other in ["regulars", "swarm", "guild"] {
                let has = |level| {
                    let played = plan.against(other, level).unwrap();
                    let answers = played.answers.iter().map(|answer| answer.wants.0);
                    let trains = played.wants.iter().map(|&(unit, _)| unit).chain(answers);
                    let trains: Vec<_> = trains.collect();
                    let built = buildings.iter().map(|b| played.builds.contains(b));
                    built
                        .chain(units.iter().map(|unit| trains.contains(unit)))
                        .collect::<Vec<_>>()
                };
                assert!(has(None).iter().all(|&it| it), "{side}, {other}");
                assert!(has(Some("harder")).iter().all(|&it| it), "{side}, {other}");
                assert!(
                    !has(Some("easier")).contains(&true),
                    "{side} against {other}"
                );
            }
        }
    }

    /// Whoever takes up more room than anybody else needs a way that is wide enough.
    #[test]
    fn the_biggest_machine_can_drive_to_every_point_and_to_the_other_base() {
        let data = GameData::from_json(&crate::data_in("../../data").unwrap()).unwrap();
        let played = crate::scenario("../../scenarios/match-swarm.json").unwrap();
        let played = Scenario::from_json(&played).unwrap();
        let skirmish = played.skirmish.as_ref().unwrap();
        let bases = [0, 1].map(|side| skirmish.sides[side].base_cm);
        let points = skirmish.points.iter().map(|point| point.at_cm);
        let targets: Vec<_> = points.chain(bases).collect();
        for (from, to) in bases
            .iter()
            .flat_map(|&b| targets.iter().map(move |&t| (b, t)))
        {
            if from == to {
                continue;
            }
            let mut scenario = played.clone();
            scenario.skirmish = None;
            let units = format!(r#"[{{ "player": 0, "kind": "excavator", "at_cm": {from:?} }}]"#);
            scenario.units = serde_json::from_str(&units).unwrap();
            let goes = format!(
                r#"[{{ "tick": 0, "player": 0, "action": {{ "move": {{ "units": [0], "to_cm": {to:?} }} }} }}]"#
            );
            scenario.commands = serde_json::from_str(&goes).unwrap();
            let mut session = Session::new(&data, scenario, None).unwrap();
            for _ in 0..3_000 {
                session.step();
            }
            let left = (session.world().entities()[0].pos - Vec2::from_cm(to)).length();
            assert!(
                left <= Fx::from_cm(600),
                "{from:?} to {to:?}: {left:?} left"
            );
        }
    }

    /// Nobody can learn from a base that falls before they have looked round.
    #[test]
    fn whoever_does_nothing_has_a_base_for_three_minutes_even_on_the_harder_level() {
        let data = GameData::from_json(&crate::data_in("../../data").unwrap()).unwrap();
        let scenario = crate::scenario("../../scenarios/match-swarm.json").unwrap();
        for offer in [
            "regulars,swarm",
            "guild,swarm",
            "swarm,regulars",
            "guild,regulars",
            "regulars,guild",
        ] {
            let mut scenario = Scenario::from_json(&scenario).unwrap();
            let sides = &mut scenario.skirmish.as_mut().unwrap().sides;
            for (side, name) in sides.iter_mut().zip(offer.split(',')) {
                name.clone_into(&mut side.side);
                side.plays = side.computer.then(|| "harder".into());
            }
            let mut s = Session::new(&data, scenario, None).unwrap();
            s.run(180 * TICK_RATE as u32);
            assert!(!s.world().skirmish().unwrap().is_over(), "{offer}");
        }
    }
}
