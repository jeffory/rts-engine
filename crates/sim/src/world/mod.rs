//! The complete simulation state and the rules that advance it by one tick.

mod aloft;
mod armed;
mod assault;
mod battle;
mod beside;
mod building;
mod charge;
mod clearing;
mod clinging;
mod closing;
mod combat;
mod companion;
mod digging;
mod driving;
mod errand;
mod experience;
mod fall_back;
mod fire_at;
mod front;
mod garrison;
mod grenades;
mod guard;
mod guns;
mod lane;
mod laying;
mod left_behind;
mod marching;
mod meeting;
mod mines;
mod missed;
mod movement;
mod orders;
mod outlook;
mod patrol;
mod placing;
mod raid;
mod razing;
mod refill;
mod repair;
mod rests;
mod room;
mod route;
mod sally;
mod settling;
mod skirmish;
mod smoke;
mod spending;
mod tactics;
mod throws;
mod together;
mod training;
mod tunnels;
mod unseen;
mod watch;
mod wrecks;

pub use battle::{Arrival, Battle, HoldDef, MOST_ENTITIES, Outcome};
pub use beside::SideArm;
pub(crate) use building::MOST_OF_A_KIND;
pub use clearing::Obstacle;
pub use combat::{Event, PINNED, SUPPRESSED};
pub use fall_back::Refuge;
pub use fire_at::{Firing, Landscape, Verdict};
pub use front::way_towards;
pub use garrison::Berth;
pub use guns::Stage;
pub use orders::Offer;
pub use outlook::Catch;
pub use raid::{Role, places_in};
pub use refill::Tended;
pub use route::Route;
pub use skirmish::{Camp, CampDef, Point, PointDef, Skirmish, SkirmishDef};
pub use throws::{Load, Readiness, ThrowPlan, Thrown};
pub use training::School;
pub use watch::Known;
pub(crate) use watch::roughly;

use crate::command::{Action, PlayerId, UnitId};
use crate::cover::CoverMap;
use crate::data::{GameData, UnitKind, UnitKindId};
use crate::flow::{CELLS_PER_TICK, FieldKey, Flows};
use crate::fx::{Fx, Vec2};
use crate::hash::{Added, Unhashed};
use crate::nav::NavGrid;
use crate::rng::Rng;
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use crate::terrain::{MAX_DEPTH_CM, Terrain};
use crate::trench::{LineKind, TrenchId, Trenches};
use crate::weapon::WeaponId;
use alloc::collections::VecDeque;
use alloc::vec::Vec;
use assault::Assault;
use clearing::Clearing;
use clinging::Hold;
use combat::Shell;
use driving::Gear;
use errand::Errand;
use experience::Experience;
use fall_back::{Home, Retreats};
use front::Front;
use grenades::Away;
use guard::Escort;
use meeting::LetsPast;
use orders::Spot;
use patrol::Patrol;
use raid::{Inroad, Raid};
use sally::Sally;
use smoke::Smoke;
use tactics::Threat;
use throws::Throws;
use tunnels::Passage;
use watch::Fog;
use wrecks::Wreck;

const MAX_CRATER_RADIUS_CM: i32 = 1_500;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct EntityId(pub u32);

impl EntityId {
    /// Stands for somebody of whom nothing is known.
    pub const NOBODY: EntityId = EntityId(u32::MAX);
}

/// One soldier or one vehicle, or what goes along with soldiers.
#[derive(Clone, Hash, Debug)]
pub struct Entity {
    pub id: EntityId,
    pub unit: UnitId,
    /// What it is, if it goes along with the people of its unit.
    companion: Added<UnitKindId>,
    pub pos: Vec2,
    /// Always of length 1.
    pub facing: Vec2,
    /// Which way its turret points, if it has one. It keeps to that by itself
    /// when the hull turns. Always of length 1.
    pub turret: Option<Vec2>,
    /// The place it is making its way to. Nobody else is given the same one.
    pub goal: Option<Vec2>,
    /// Distance covered per tick.
    velocity: Vec2,
    /// Ticks until it has finished climbing in or out of a trench.
    climbing: u16,
    /// The way it wants to go, with length 1. Zero without a goal.
    ahead: Vec2,
    /// For what steers, once it knows the way to its goal.
    gear: Option<Gear>,
    /// Corners to pass on the way round something close to its place, last
    /// one first.
    detour: Vec<Vec2>,
    /// Do not look for a detour again before this tick.
    detour_from: u32,
    /// The least it has had left to go.
    left: Fx,
    /// How many checks in a row it had hardly got any nearer.
    stalled: u8,
    /// It was left behind because no way led to this place. See `left_behind`.
    behind: Added<Vec2>,
    /// Where it digs, or is going to dig.
    task: Option<Task>,
    /// It is in a trench to dig that further, and does not climb out on the way
    /// to its place.
    below: bool,
    /// The place it keeps to once it is there, so nobody else is sent to it.
    spot: Option<Vec2>,
    /// Where it was told to make way to. The route of its unit does not lead
    /// there.
    aside: Added<Vec2>,
    /// It has backed out of a place where only one fits.
    lets_past: Added<LetsPast>,
    /// It runs from a grenade, whatever else it was about to do.
    dodges: Added<Away>,
    pub health: i32,
    pub weapon: Option<WeaponId>,
    /// Whom it is shooting at.
    pub target: Option<EntityId>,
    /// Ticks until it can fire again.
    reload: u16,
    /// Shots left before it has to reload.
    burst: u16,
    /// Taken out while it is the one in hand.
    pub beside: Added<SideArm>,
    /// How far its weapon is set up, if it has to be. See `guns::READY`.
    set_up: u16,
    /// The middle of the arc that it then covers. Zero when it is packed up.
    pub aim: Vec2,
    /// Its place inside a structure.
    pub berth: Option<Berth>,
    /// It is in there to clear it, or goes in or out.
    inroad: Added<Inroad>,
    /// It is below the ground, on its way to the mouth where its berth is.
    passage: Added<Passage>,
    /// It is putting up or mending a structure.
    building: bool,
    /// The enemy structure that it shoots at, or tears down.
    wall: Added<StructureId>,
    /// It is on the back of an enemy.
    hold: Added<Hold>,
}

/// A section of trench, and where to stand to dig it.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
struct Task {
    section: u16,
    at: Vec2,
}

impl Entity {
    /// Sends it somewhere, as if it had never been on the way anywhere else. A
    /// vehicle then drives backwards if that gets it there sooner.
    fn head_for(&mut self, goal: Option<Vec2>) {
        self.goal = goal;
        self.spot = goal;
        self.aside = Added(None);
        self.lets_past = Added(None);
        self.below = false;
        self.gear = None;
        self.detour.clear();
        self.detour_from = 0;
        self.left = Fx::MAX;
        self.stalled = 0;
    }

    fn start(&mut self, task: Task, below: bool) {
        self.task = Some(task);
        self.head_for(Some(task.at));
        self.below = below;
    }

    fn makes_way(&self) -> bool {
        self.goal.is_some() && self.goal == self.aside.0
    }

    /// The place it keeps to or is making for.
    pub fn place(&self) -> Option<Vec2> {
        self.goal.or(self.spot)
    }

    /// Digging or building, so its hands are not free.
    pub fn is_working(&self) -> bool {
        self.building || self.task.is_some() && self.goal.is_none() && !self.is_dodging()
    }
}

#[derive(Clone, Hash, Debug)]
pub enum Order {
    Move {
        /// Where the whole group was sent.
        to: Vec2,
        /// This unit's place in the group, from there.
        offset: Vec2,
        /// Stop to fight on the way.
        attack: bool,
        /// The way to look once there. Always of length 1.
        facing: Added<Vec2>,
        /// The number of those who were sent there to go together.
        group: Added<u32>,
        /// After that it goes on to the next one of several points.
        patrol: Added<Patrol>,
    },
    Attack {
        target: UnitId,
    },
    Dig {
        trench: TrenchId,
    },
    Build {
        structure: StructureId,
        /// They were sent to mend it. It was finished before.
        mends: bool,
        /// Other orders came first, and meanwhile their side saw that there was
        /// nothing to do any more.
        over: Added<bool>,
    },
    Enter {
        structure: StructureId,
        /// The same.
        over: Added<bool>,
    },
    FireAt {
        at: Vec2,
        /// Shells that it has fired there.
        fired: u16,
        /// Ticks for which it has not been able to, up to now.
        held: u16,
    },
    /// Stays with a unit of its own side.
    Guard {
        ward: UnitId,
    },
    /// Throws something from where it is. It goes on with the next one then.
    Throw {
        what: Load,
        at: Vec2,
        /// Clouds stand across this way, or across the one to the place.
        way: Option<Vec2>,
        /// Ticks for which it has not been able to, up to now.
        held: u32,
        /// It has done it, or has given up.
        over: bool,
    },
    /// Leaves the fight. See `fall_back`.
    FallBack {
        /// Where the whole group goes, and this unit's place in it, from there.
        to: Vec2,
        offset: Vec2,
        /// The way to look once there: to where it came from. Of length 1, or 0 if
        /// it was there already.
        facing: Vec2,
        /// It is not the edge of the map, but a place that the player chose.
        chosen: bool,
    },
    /// Repairs a vehicle of its own side.
    Mend {
        target: UnitId,
        /// Where that was when they set off to it.
        at: Vec2,
    },
    /// Tears an enemy structure down. New orders go to the end, because the state
    /// is hashed with their places in this list.
    Raze {
        structure: StructureId,
        /// The number of those who were sent there to go together.
        group: Added<u32>,
    },
    /// Goes through a tunnel. Once all are below, it gathers at the other end.
    Pass {
        entry: StructureId,
        exit: StructureId,
        /// Where the whole group gathers, and this unit's place in it, from there.
        to: Vec2,
        offset: Vec2,
    },
}

#[derive(Clone, Hash, Debug)]
pub struct Unit {
    pub id: UnitId,
    pub owner: PlayerId,
    pub kind: UnitKindId,
    /// The oldest first, and a companion is always the last one. Empty once
    /// everyone is dead. In the list of entities they need not be neighbours, as
    /// people can join later.
    pub members: Vec<EntityId>,
    /// The first is being carried out.
    pub orders: VecDeque<Order>,
    /// The flow field that leads to the current order's destination.
    route: Option<FieldKey>,
    /// The order's target cannot be reached, so the route ends near it.
    diverted: bool,
    /// Where it was sent. Its members look for cover close to this.
    post: Vec2,
    front: Added<Front>,
    errand: Added<Errand>,
    sally: Added<Sally>,
    /// Which way was ahead when it was sent there, or where the last enemy was
    /// since. Only those with a gun that can be rested on an edge need it.
    ahead: Added<Vec2>,
    /// How frightened it is, from 0 to 1000. See `SUPPRESSED` and `PINNED`.
    pub suppression: i32,
    pub pinned: bool,
    /// The last tick it was shot at. Zero if never.
    fired_on: u32,
    threats: Vec<Threat>,
    /// It has stopped on its way to fight.
    halted: bool,
    /// Whether it digs from inside a trench. That is decided as it begins.
    inside: Option<bool>,
    /// Sections that one of them set off for and did not get to. See `miss`.
    missed: Added<Vec<(EntityId, u16)>>,
    /// It is in a trench to dig that further, but others have all the places.
    waiting: bool,
    /// Ticks since it last had somebody to shoot at.
    quiet: u16,
    /// It has just got somewhere and has not looked for cover there yet.
    arrived: bool,
    /// Do not look for cover before this tick.
    cover_from: u32,
    experience: Experience,
    raid: Added<Raid>,
    /// How many ticks somebody new has been on the way to it.
    refill: Added<u32>,
    assault: Added<Assault>,
    /// How many enemies it has killed. Nothing depends on it, so it is no part of
    /// the state.
    pub killed: Unhashed<u32>,
    /// Where it was when the first of it had somebody to shoot at, while it goes
    /// closer to them.
    met: Added<Vec2>,
}

impl Unit {
    /// Before it begins with another order.
    fn forget_dig(&mut self) {
        (self.inside, self.missed) = (None, Added(None));
    }
}

/// `Hash` is derived all the way down. Adding a field adds it to the hash.
#[derive(Clone, Hash, Debug)]
pub struct World {
    tick: u32,
    seed: u64,
    rng: Rng,
    data: GameData,
    terrain: Terrain,
    cover: CoverMap,
    sandbox: bool,
    truce: bool,
    /// One per movement class, and then the same again for each side that knows of
    /// mines. See `grid_id`.
    grids: Vec<NavGrid>,
    flows: Flows,
    units: Vec<Unit>,
    entities: Vec<Entity>,
    next_entity: u32,
    /// How many groups were sent somewhere to go together.
    groups: Added<u32>,
    trenches: Trenches,
    mines: Added<mines::Minefield>,
    next_trench: u16,
    trench_changes: u32,
    /// How often a finished one was hit. Only the page wants to know.
    trench_hits: Unhashed<u32>,
    structures: Vec<Structure>,
    /// The only kinds that may be built, if not all.
    buildable: Added<Vec<StructureKindId>>,
    /// The only things that may be laid along a line, if not all.
    layable: Added<Vec<LineKind>>,
    next_structure: u16,
    structure_changes: u32,
    /// Structures that not every side saw fall.
    fallen: Added<Vec<Structure>>,
    clearing: Added<Clearing>,
    /// By the number of whom they guard.
    escorts: Added<Vec<Escort>>,
    fog: Added<Fog>,
    /// Oldest first.
    wrecks: VecDeque<Wreck>,
    /// Those who come later, soonest first.
    arrivals: VecDeque<Arrival>,
    battle: Option<Battle>,
    shells: Vec<Shell>,
    throws: Added<Throws>,
    smoke: Added<Smoke>,
    /// Where the sides fall back to. That follows from how the battle began.
    homes: Unhashed<Vec<Home>>,
    retreats: Added<Retreats>,
    skirmish: Added<Skirmish>,
    /// What happened in the last tick.
    events: Vec<Event>,
}

impl World {
    pub fn new(data: GameData, terrain: Terrain, seed: u64) -> World {
        let grid = |class: &crate::nav::MoveClass| NavGrid::new(class.def.clone(), &terrain);
        World {
            tick: 0,
            seed,
            rng: Rng::new(seed),
            cover: CoverMap::new(&terrain),
            grids: data.classes().iter().map(grid).collect(),
            flows: Flows::new(),
            data,
            terrain,
            sandbox: false,
            truce: false,
            units: Vec::new(),
            entities: Vec::new(),
            next_entity: 0,
            groups: Added(None),
            trenches: Trenches::default(),
            mines: Added(None),
            next_trench: 0,
            trench_changes: 0,
            trench_hits: Unhashed(0),
            structures: Vec::new(),
            buildable: Added(None),
            layable: Added(None),
            next_structure: 0,
            structure_changes: 0,
            fallen: Added(None),
            clearing: Added(None),
            escorts: Added(None),
            fog: Added(None),
            wrecks: VecDeque::new(),
            arrivals: VecDeque::new(),
            battle: None,
            shells: Vec::new(),
            throws: Added(None),
            smoke: Added(None),
            homes: Unhashed(Vec::new()),
            retreats: Added(None),
            skirmish: Added(None),
            events: Vec::new(),
        }
    }

    pub fn tick(&self) -> u32 {
        self.tick
    }

    pub fn data(&self) -> &GameData {
        &self.data
    }

    pub fn terrain(&self) -> &Terrain {
        &self.terrain
    }

    /// Height of the ground under a point.
    pub fn ground_cm(&self, at: Vec2) -> i32 {
        self.cover.ground_cm(&self.terrain, self.clamp_to_map(at))
    }

    /// Lets players use the commands that exist for testing.
    pub fn allow_sandbox(&mut self) {
        self.sandbox = true;
    }

    /// Nobody shoots from now on.
    pub fn declare_truce(&mut self) {
        self.truce = true;
    }

    /// What there was to see and hear in the last tick.
    pub fn events(&self) -> &[Event] {
        &self.events
    }

    pub fn units(&self) -> &[Unit] {
        &self.units
    }

    /// Always in ascending id order.
    pub fn entities(&self) -> &[Entity] {
        &self.entities
    }

    /// The movement grid for a kind of unit that knows nothing of mines.
    fn plain_grid(&self, kind: UnitKindId) -> &NavGrid {
        &self.grids[usize::from(self.data.unit(kind).movement)]
    }

    /// Whether a kind of unit is above everything on the ground.
    fn flies(&self, kind: UnitKindId) -> bool {
        self.plain_grid(kind).is_above_all()
    }

    fn index_of(&self, id: EntityId) -> usize {
        self.entities
            .binary_search_by_key(&id, |e| e.id)
            .expect("units only list entities that exist")
    }

    pub fn spawn_unit(&mut self, owner: PlayerId, kind: UnitKindId, at: Vec2) -> UnitId {
        let id = UnitId(u16::try_from(self.units.len()).expect("too many units"));
        // Face the far side of the map.
        let one = Fx::from_int(1);
        let south = at.z + at.z < Fx::from_int(self.terrain.size() as i32);
        let facing = Vec2::new(Fx::ZERO, if south { one } else { -one });
        let mut members = Vec::new();
        let mut claims = self.claims(owner, &[], kind);
        let party = self.party_of_kind(id, kind);
        let ground = Spot {
            centre: at,
            ahead: facing,
            ranks: false,
            end: at,
        };
        let places = self.places(&party, &ground, &mut claims);
        for (n, pos) in places.into_iter().enumerate() {
            let companion = Added(party.companion.filter(|_| n >= party.people));
            let def = self.data.unit(companion.0.unwrap_or(kind));
            let member = EntityId(self.next_entity);
            self.next_entity += 1;
            members.push(member);
            self.entities
                .push(new_entity(member, id, companion, def, pos, facing));
        }
        self.units.push(Unit {
            id,
            owner,
            kind,
            members,
            orders: VecDeque::new(),
            route: None,
            diverted: false,
            post: at,
            front: Added(None),
            errand: Added(None),
            sally: Added(None),
            ahead: Added(None),
            suppression: 0,
            pinned: false,
            fired_on: 0,
            threats: Vec::new(),
            halted: false,
            inside: None,
            missed: Added(None),
            waiting: false,
            quiet: 0,
            arrived: false,
            cover_from: 0,
            experience: Experience::default(),
            raid: Added(None),
            refill: Added(None),
            assault: Added(None),
            killed: Unhashed(0),
            met: Added(None),
        });
        self.hand_out_weapons(usize::from(id.0));
        id
    }

    /// Carries out one player's command. Units that do not exist or belong to
    /// someone else are skipped. Returns whether anything obeyed.
    pub fn apply(&mut self, player: PlayerId, action: &Action) -> bool {
        match action {
            Action::Move {
                units,
                to_cm,
                queue,
                attack,
                towards_cm,
                together,
            } => {
                let units = self.obeying(player, units);
                let to = self.clamp_to_map(Vec2::from_cm(*to_cm));
                let facing = way_towards(*to_cm, *towards_cm);
                self.order_move(&units, to, facing, *queue, *attack, *together);
                !units.is_empty()
            }
            Action::Patrol {
                units,
                to_cm,
                queue,
                together,
            } => {
                let units = self.obeying(player, units);
                let to = self.clamp_to_map(Vec2::from_cm(*to_cm));
                self.order_patrol(&units, to, *queue, *together);
                !units.is_empty()
            }
            Action::Guard {
                units,
                target,
                queue,
            } => {
                let mut units = self.obeying(player, units);
                units.retain(|&i| i != usize::from(target.0));
                let own = !self.obeying(player, &[*target]).is_empty();
                if units.is_empty() || !own {
                    return false;
                }
                self.give(&units, *queue, |_| Order::Guard { ward: *target });
                true
            }
            Action::Attack {
                units,
                target,
                queue,
            } => {
                let units = self.obeying(player, units);
                let enemy = self.units.get(usize::from(target.0));
                if units.is_empty()
                    || enemy.is_none_or(|e| e.owner == player || e.members.is_empty())
                    || !self.sees_unit(player, *target)
                {
                    return false;
                }
                self.give(&units, *queue, |_| Order::Attack { target: *target });
                true
            }
            Action::FireAt {
                units,
                at_cm,
                queue,
            } => {
                let at = self.clamp_to_map(Vec2::from_cm(*at_cm));
                let units = self.obeying(player, units);
                let units = self.able_to_fire(player, units, at, *queue);
                self.give(&units, *queue, |_| Order::FireAt {
                    at,
                    fired: 0,
                    held: 0,
                });
                !units.is_empty()
            }
            Action::Smoke {
                units,
                at_cm,
                towards_cm,
                queue,
            } => {
                let at = self.clamp_to_map(Vec2::from_cm(*at_cm));
                let units = self.obeying(player, units);
                let way = way_towards(*at_cm, *towards_cm);
                self.order_throw(Load::Smoke, &units, at, way, *queue)
            }
            Action::Grenade {
                units,
                at_cm,
                queue,
            } => {
                let at = self.clamp_to_map(Vec2::from_cm(*at_cm));
                let units = self.obeying(player, units);
                self.order_throw(Load::Grenade, &units, at, None, *queue)
            }
            Action::Mend {
                units,
                target,
                queue,
            } => {
                let units = self.menders(player, units);
                if units.is_empty() || !self.needs_repair(player, *target) {
                    return false;
                }
                let Some(at) = self.place_of(*target) else {
                    return false;
                };
                let target = *target;
                self.give(&units, *queue, |_| Order::Mend { target, at });
                true
            }
            Action::FallBack { units } => {
                let mut units = self.obeying(player, units);
                units.retain(|&i| self.data.unit(self.units[i].kind).falls_back.0);
                self.order_fall_back(player, &units)
            }
            Action::FallBackTo { at_cm } => self.choose_refuge(player, *at_cm),
            Action::Stop { units } => {
                let units = self.obeying(player, units);
                for &unit in &units {
                    self.forget_those_behind(unit);
                    self.units[unit].orders.clear();
                    self.units[unit].front = Added(None);
                    self.units[unit].errand = Added(None);
                    self.units[unit].ahead = Added(None);
                    self.hold(unit);
                }
                self.begin_orders(&units);
                !units.is_empty()
            }
            Action::Dig {
                units,
                line_cm,
                queue,
            } => {
                let units = self.diggers(player, units);
                if units.is_empty() {
                    return false;
                }
                let Some(trench) = self.plan_trench(player, line_cm) else {
                    return false;
                };
                self.give(&units, *queue, |_| Order::Dig { trench });
                true
            }
            Action::LayWall {
                units,
                line_cm,
                queue,
            } => self.order_laying(player, units, LineKind::LowWall, line_cm, *queue),
            Action::LayWire {
                units,
                line_cm,
                queue,
            } => self.order_laying(player, units, LineKind::Wire, line_cm, *queue),
            Action::LayMines {
                units,
                line_cm,
                queue,
            } => self.order_laying(player, units, LineKind::Mines, line_cm, *queue),
            Action::ResumeDigging {
                units,
                trench,
                queue,
            } => {
                let units = self.diggers(player, units);
                if units.is_empty() || !self.may_dig(player, *trench) {
                    return false;
                }
                self.give(&units, *queue, |_| Order::Dig { trench: *trench });
                true
            }
            Action::AbandonTrench { trench } => self.abandon_trench(player, *trench),
            Action::Build {
                units,
                kind,
                at_cm,
                towards_cm,
                queue,
            } => {
                let mut units = self.builders(player, units);
                units.retain(|&i| !(*queue && self.is_spoken_for(i)));
                let site = Site::new(Vec2::from_cm(*at_cm), Vec2::from_cm(*towards_cm));
                let kind = self.data.find_structure(kind);
                units.retain(|&i| kind.is_some_and(|kind| self.puts_up(i, kind)));
                let Some(kind) = kind.filter(|_| !units.is_empty()) else {
                    return false;
                };
                let Some(structure) = self.plan_structure(player, kind, site) else {
                    return false;
                };
                let units = self.who_builds(units, structure, *queue);
                let before: Vec<_> = units.iter().flat_map(|&i| self.plans_of(i)).collect();
                self.give(&units, *queue, |_| Order::Build {
                    structure,
                    mends: false,
                    over: Added(None),
                });
                self.drop_plans(player, &before);
                true
            }
            Action::ResumeBuilding {
                units,
                structure,
                queue,
            } => {
                let structure = *structure;
                let mut units = self.builders(player, units);
                let there = self.structure_or_ruin(structure).map(|s| s.kind);
                units.retain(|&i| there.is_some_and(|kind| self.puts_up(i, kind)));
                let units = self.who_builds(units, structure, *queue);
                if units.is_empty() || !self.may_need_work(player, structure) {
                    return false;
                }
                let there = self.structure_or_ruin(structure);
                let mends = there.is_some_and(|s| s.finished);
                self.give(&units, *queue, |_| Order::Build {
                    structure,
                    mends,
                    over: Added(None),
                });
                true
            }
            Action::AbandonStructure { structure } => self.abandon_structure(player, *structure),
            Action::Train { structure, kind } => self.order_training(player, *structure, kind),
            Action::CancelTraining { structure, place } => {
                self.cancel_training(player, *structure, *place)
            }
            Action::Rally { structure, at_cm } => self.set_rally(player, *structure, *at_cm),
            Action::Raze {
                units,
                structure,
                queue,
                together,
            } => self.order_razing(player, units, *structure, *queue, *together),
            Action::Enter {
                units,
                structure,
                queue,
            } => {
                let mut units = self.obeying(player, units);
                if self.is_mouth(*structure) {
                    return self.order_through(&units, *structure, *queue);
                }
                units.retain(|&i| self.may_enter(i, *structure));
                let Some((door, _)) = self
                    .structure_or_ruin(*structure)
                    .and_then(|s| s.site.door(self.data.structure(s.kind)))
                else {
                    return false;
                };
                let nearest = units
                    .into_iter()
                    .min_by_key(|&i| ((self.position(i, *queue) - door).length(), i));
                let Some(unit) = nearest else { return false };
                self.give(&[unit], *queue, |_| Order::Enter {
                    structure: *structure,
                    over: Added(None),
                });
                true
            }
            Action::Explode {
                at_cm,
                radius_cm,
                depth_cm,
            } => {
                if self.sandbox {
                    let radius_cm = (*radius_cm).min(MAX_CRATER_RADIUS_CM);
                    let depth_cm = (*depth_cm).min(MAX_DEPTH_CM);
                    let at = Vec2::from_cm(*at_cm);
                    self.break_laid(|ground| ground.explode(at, radius_cm, depth_cm));
                    // It may have undone somebody's work.
                    self.trench_changes += 1;
                }
                self.sandbox
            }
            Action::Spawn { kind, at_cm } => {
                self.sandbox && self.drop_in(player, kind, Vec2::from_cm(*at_cm))
            }
            Action::Fog { on } => {
                match on {
                    _ if !self.sandbox => {}
                    false => self.lift_fog(),
                    true if self.has_fog() => {}
                    true => self.raise_fog(),
                }
                self.sandbox
            }
        }
    }

    /// Puts a new unit on the map, if there is room for it. Those that charge
    /// set off for the nearest enemy.
    fn drop_in(&mut self, player: PlayerId, kind: &str, at: Vec2) -> bool {
        let Some(kind) = self.data.find_unit(kind) else {
            return false;
        };
        let def = self.data.unit(kind);
        let charges = def.charge > Fx::ZERO;
        if self.entities.len() + def.heads() > MOST_ENTITIES {
            return false;
        }
        let at = self.place_for(kind, self.clamp_to_map(at), &mut Vec::new());
        let unit = usize::from(self.spawn_unit(player, kind, at).0);
        let hostile = |e: &&Entity| self.units[usize::from(e.unit.0)].owner != player;
        let enemies = self.entities.iter().filter(hostile);
        let nearest = enemies.min_by_key(|e| ((e.pos - at).length(), e.id));
        if let Some(to) = nearest.filter(|_| charges).map(|e| e.pos) {
            self.order_move(&[unit], to, None, false, true, false);
        }
        self.look_at_everybody();
        self.find_homes();
        true
    }

    /// The units in the list that belong to the player, each once.
    fn obeying(&self, player: PlayerId, ids: &[UnitId]) -> Vec<usize> {
        let mut units: Vec<usize> = ids.iter().map(|id| usize::from(id.0)).collect();
        units.sort_unstable();
        units.dedup();
        units.retain(|&i| {
            let unit = self.units.get(i);
            unit.is_some_and(|u| u.owner == player && !u.members.is_empty())
        });
        units
    }

    fn diggers(&self, player: PlayerId, ids: &[UnitId]) -> Vec<usize> {
        let mut units = self.obeying(player, ids);
        units.retain(|&i| self.data.unit(self.units[i].kind).digs_per_tick > Fx::ZERO);
        units
    }

    fn builders(&self, player: PlayerId, ids: &[UnitId]) -> Vec<usize> {
        let mut units = self.obeying(player, ids);
        units.retain(|&i| self.data.unit(self.units[i].kind).can_build);
        units
    }

    pub fn step(&mut self) {
        self.events.clear();
        self.reinforce();
        self.refill();
        for grid in &mut self.grids {
            grid.update(&self.terrain);
        }
        self.cover.update(&self.terrain);
        self.watch_ways_back();
        let finished = self.work_out_ways(CELLS_PER_TICK);
        self.start_measuring_again(&finished);
        self.check_routes(&finished);
        self.watch_fronts();
        self.think();
        self.close_in();
        self.go_on();
        self.follow_up();
        self.stand_guard();
        self.handle_guns();
        self.use_doors();
        self.use_tunnels();
        self.clear_structures();
        self.look_at_unseen();
        self.note_what_is_over();
        self.make_way();
        self.get_away();
        self.move_everyone();
        self.ride_along();
        self.flatten_below();
        self.dig_everyone();
        self.build_everyone();
        self.repair_everyone();
        self.look_for_mines();
        self.handle_throws();
        self.handle_smoke();
        self.look_around();
        self.fight();
        self.watch_places();
        self.finish_orders();
        self.judge();
        self.run_match();
        self.tick += 1;
    }

    /// Whether the way to wherever units have been sent is still being worked out.
    pub(crate) fn seeks_ways(&self) -> bool {
        self.flows.has_unfinished()
    }

    /// Works out all of that at once, which takes some ticks while the battle
    /// goes on.
    pub(crate) fn find_ways(&mut self) {
        /// Whoever cannot get there is sent elsewhere, which begins another one.
        const MOST_ROUNDS: usize = 500;
        for _ in 0..MOST_ROUNDS {
            if !self.seeks_ways() {
                break;
            }
            let finished = self.work_out_ways(CELLS_PER_TICK);
            self.check_routes(&finished);
        }
    }

    fn clamp_to_map(&self, p: Vec2) -> Vec2 {
        let size = Fx::from_int(self.terrain.size() as i32);
        Vec2::new(p.x.clamp(Fx::ZERO, size), p.z.clamp(Fx::ZERO, size))
    }
}

/// Somebody whole who stands there and has no weapon yet.
fn new_entity(
    id: EntityId,
    unit: UnitId,
    companion: Added<UnitKindId>,
    def: &UnitKind,
    pos: Vec2,
    facing: Vec2,
) -> Entity {
    Entity {
        id,
        unit,
        companion,
        pos,
        facing,
        turret: def.turret_per_tick.map(|_| facing),
        goal: None,
        velocity: Vec2::ZERO,
        climbing: 0,
        ahead: Vec2::ZERO,
        gear: None,
        detour: Vec::new(),
        detour_from: 0,
        left: Fx::MAX,
        stalled: 0,
        behind: Added(None),
        task: None,
        below: false,
        spot: Some(pos),
        aside: Added(None),
        lets_past: Added(None),
        dodges: Added(None),
        health: def.health,
        weapon: None,
        target: None,
        reload: 0,
        burst: 0,
        beside: Added(None),
        set_up: 0,
        aim: Vec2::ZERO,
        berth: None,
        inroad: Added(None),
        passage: Added(None),
        building: false,
        wall: Added(None),
        hold: Added(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use alloc::vec;

    fn world() -> World {
        World::new(GameData::from_json(DATA).unwrap(), Terrain::flat(256), 1)
    }

    fn spawn(world: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = world.data().find_unit(kind).unwrap();
        world.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    fn go(world: &mut World, player: u8, unit: UnitId, to_cm: [i32; 2], queue: bool) -> bool {
        world.apply(
            PlayerId(player),
            &Action::Move {
                units: vec![unit],
                to_cm,
                queue,
                attack: false,
                towards_cm: None,
                together: false,
            },
        )
    }

    fn run(world: &mut World, ticks: u32) {
        for _ in 0..ticks {
            world.step();
        }
    }

    #[test]
    fn a_squad_spawns_one_entity_per_member_near_its_position() {
        let mut w = world();
        spawn(&mut w, 0, "squad", [5_000, 5_000]);
        assert_eq!(w.entities().len(), 4);
        for e in w.entities() {
            assert!((e.pos - Vec2::from_cm([5_000, 5_000])).length() < Fx::from_int(3));
        }
    }

    #[test]
    fn members_never_share_a_position() {
        let mut w = world();
        let squad = spawn(&mut w, 0, "squad", [5_000, 5_000]);
        go(&mut w, 0, squad, [9_000, 5_000], false);
        run(&mut w, 400);
        for (i, a) in w.entities().iter().enumerate() {
            for b in &w.entities()[i + 1..] {
                assert!((a.pos - b.pos).length() > Fx::from_cm(50));
            }
        }
    }

    #[test]
    fn a_vehicle_gets_up_to_its_data_speed_and_stops_at_the_target() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [9_000, 1_000], false);
        run(&mut w, 60);
        let early = w.entities()[0].pos;
        run(&mut w, 40);
        // 10 m/s for two seconds.
        let travelled = (w.entities()[0].pos - early).length().to_cm();
        assert!((1_950..=2_005).contains(&travelled), "{travelled}");
        run(&mut w, 200);
        assert!(w.unit_is_idle(truck));
        assert!((w.entities()[0].pos - Vec2::from_cm([9_000, 1_000])).length() < Fx::from_int(1));
    }

    #[test]
    fn queued_moves_run_in_order_and_a_plain_move_replaces_them() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [3_000, 1_000], false);
        go(&mut w, 0, truck, [3_000, 4_000], true);
        run(&mut w, 200);
        assert!((w.entities()[0].pos - Vec2::from_cm([3_000, 4_000])).length() < Fx::from_int(3));

        go(&mut w, 0, truck, [9_000, 4_000], false);
        go(&mut w, 0, truck, [9_000, 9_000], true);
        go(&mut w, 0, truck, [1_000, 4_000], false);
        run(&mut w, 200);
        assert!((w.entities()[0].pos - Vec2::from_cm([1_000, 4_000])).length() < Fx::from_int(3));
        assert!(w.unit_is_idle(truck));
    }

    #[test]
    fn stop_clears_the_current_and_queued_orders() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [1_000, 1_000]);
        go(&mut w, 0, truck, [9_000, 1_000], false);
        go(&mut w, 0, truck, [9_000, 9_000], true);
        run(&mut w, 10);
        assert!(w.apply(PlayerId(0), &Action::Stop { units: vec![truck] }));
        let before = w.entities()[0].pos;
        run(&mut w, 20);
        let braked = w.entities()[0].pos;
        assert!((braked - before).length() < Fx::from_int(2));
        run(&mut w, 20);
        assert_eq!(w.entities()[0].pos, braked);
    }

    #[test]
    fn commands_for_missing_or_enemy_units_change_nothing() {
        let mut w = world();
        let theirs = spawn(&mut w, 1, "truck", [1_000, 1_000]);
        let before = state_hash(&w);
        assert!(!go(&mut w, 0, theirs, [5_000, 5_000], false));
        assert!(!go(&mut w, 0, UnitId(99), [5_000, 5_000], false));
        assert_eq!(state_hash(&w), before);
    }

    #[test]
    fn explosions_dent_the_ground_only_in_a_sandbox() {
        let explode = Action::Explode {
            at_cm: [5_050, 5_050],
            radius_cm: 300,
            depth_cm: 100,
        };
        let mut w = world();
        let before = state_hash(&w);
        assert!(!w.apply(PlayerId(0), &explode));
        assert_eq!(state_hash(&w), before, "not a move a player can make");

        w.allow_sandbox();
        assert!(w.apply(PlayerId(0), &explode));
        assert!(w.terrain().height_cm(50, 50) < -80);
        assert_ne!(state_hash(&w), before);
    }

    fn drop_in(w: &mut World, player: u8, kind: &str, at_cm: [i32; 2]) -> bool {
        let kind = kind.into();
        w.apply(PlayerId(player), &Action::Spawn { kind, at_cm })
    }

    #[test]
    fn units_can_be_put_on_the_map_only_in_a_sandbox() {
        let mut w = world();
        let before = state_hash(&w);
        assert!(!drop_in(&mut w, 1, "squad", [5_000, 5_000]));
        assert_eq!(state_hash(&w), before, "not a move a player can make");

        w.allow_sandbox();
        let before = state_hash(&w);
        assert!(!drop_in(&mut w, 1, "dragon", [5_000, 5_000]));
        assert_eq!(state_hash(&w), before, "there are no dragons");
        assert!(drop_in(&mut w, 1, "squad", [5_000, 5_000]));
        assert_eq!(w.units()[0].owner, PlayerId(1));
        assert_eq!(w.entities().len(), 4);
        for e in w.entities() {
            let away = (e.pos - Vec2::from_cm([5_000, 5_000])).length();
            assert!(away < Fx::from_int(5));
        }
        // They wait there to be told what to do.
        run(&mut w, 100);
        assert!(w.unit_is_idle(UnitId(0)));
    }

    #[test]
    fn beasts_put_on_the_map_set_off_for_the_nearest_enemy() {
        let mut w = world();
        w.allow_sandbox();
        // There is nobody to go for yet.
        assert!(drop_in(&mut w, 1, "beasts", [2_000, 2_000]));
        run(&mut w, 20);
        assert!(w.unit_is_idle(UnitId(0)));

        let far = spawn(&mut w, 0, "truck", [24_000, 5_000]);
        let near = spawn(&mut w, 0, "truck", [12_000, 18_000]);
        assert!(drop_in(&mut w, 1, "beasts", [12_000, 8_000]));
        let distance = |w: &World, to: UnitId| {
            let place = |unit: UnitId| {
                let mut of = w.entities().iter().filter(|e| e.unit == unit);
                of.next().unwrap().pos
            };
            (place(UnitId(3)) - place(to)).length()
        };
        let before = distance(&w, near);
        assert!(before < distance(&w, far));
        run(&mut w, 60);
        assert!(distance(&w, near) < before - Fx::from_int(10));
    }

    #[test]
    fn a_full_map_takes_no_more_units() {
        let mut w = world();
        w.allow_sandbox();
        let mut dropped = 0;
        while drop_in(&mut w, 0, "squad", [12_800, 12_800]) {
            dropped += 1;
            assert!(dropped < 1_000);
        }
        assert_eq!(w.entities().len(), MOST_ENTITIES);
    }

    #[test]
    fn absurd_explosions_are_cut_down_to_size() {
        let mut w = world();
        w.allow_sandbox();
        let explode = Action::Explode {
            at_cm: [12_800, 12_800],
            radius_cm: i32::MAX,
            depth_cm: i32::MAX,
        };
        assert!(w.apply(PlayerId(0), &explode));
        assert_eq!(w.terrain().height_cm(10, 10), 0);
    }

    #[test]
    fn targets_outside_the_map_are_pulled_back_inside() {
        let mut w = world();
        let truck = spawn(&mut w, 0, "truck", [25_000, 25_000]);
        go(&mut w, 0, truck, [i32::MAX, i32::MIN], false);
        run(&mut w, 1_000);
        let pos = w.entities()[0].pos;
        assert!(pos.x <= Fx::from_int(256) && pos.z >= Fx::ZERO, "{pos:?}");
        assert!(w.unit_is_idle(truck));
    }
}
