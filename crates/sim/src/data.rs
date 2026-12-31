//! Content definitions, loaded from the JSON files in `data/`.

use crate::TICK_RATE;
use crate::answers::{AnswersDef, AnswersKind};
use crate::armour::Armour;
use crate::assault::{AssaultDef, AssaultKind};
use crate::clears::{ClearsDef, ClearsKind};
use crate::closing::{ClosingDef, ClosingKind};
use crate::experience::{Lessons, LessonsDef};
use crate::fall_back::{FallBack, FallBackDef};
use crate::fx::{Fx, Turn};
use crate::grenades::{GrenadesDef, GrenadesKind};
use crate::hash::{Added, Unhashed};
use crate::map::MapDef;
use crate::nav::{ClassDef, ClassId, MoveClass};
use crate::sides::{Rules, Side, SideDef, Sides};
use crate::smoke::{SmokeDef, SmokeKind};
use crate::structure::{StructureDef, StructureKind, StructureKindId};
use crate::trench::LineKind;
use crate::weapon::{Weapon, WeaponDef, WeaponId};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde::Deserialize;

/// Everything in `data/`, joined by whoever loads it into one object with a
/// key per file.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Files {
    units: BTreeMap<String, UnitDef>,
    movement: BTreeMap<String, ClassDef>,
    #[serde(default)]
    weapons: BTreeMap<String, WeaponDef>,
    #[serde(default)]
    structures: BTreeMap<String, StructureDef>,
    #[serde(default)]
    works: Works,
    /// Without this nobody ever gets any better.
    experience: Option<LessonsDef>,
    /// Without this nobody can fall back.
    fall_back: Option<FallBackDef>,
    #[serde(default)]
    maps: BTreeMap<String, MapDef>,
    /// Who can meet in a match.
    #[serde(default)]
    sides: BTreeMap<String, SideDef>,
    skirmish: Option<Rules>,
}

/// What engineers make along a line, other than trenches. A side cannot make
/// anything that is not in here.
#[derive(Clone, Default, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Works {
    low_wall: Option<LineWork>,
    wire: Option<LineWork>,
    mines: Option<MineWork>,
}

impl Works {
    fn get(&self, kind: LineKind) -> Option<&LineWork> {
        match kind {
            LineKind::LowWall => self.low_wall.as_ref(),
            LineKind::Wire => self.wire.as_ref(),
            LineKind::Mines => self.mines.as_ref().map(|mines| &mines.work),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LineWork {
    /// How many metres of it a side may have, together with what it has planned.
    #[serde(rename = "most_m")]
    pub most: i32,
    /// How long it takes. With 100 it goes up as fast as a trench goes down.
    pub effort_percent: i32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(from = "MineWorkDef")]
struct MineWork {
    work: LineWork,
    weapon: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MineWorkDef {
    /// How many of them a side may have, together with those it has planned.
    most: i32,
    /// With 100 one takes as long as 30 cm of trench.
    effort_percent: i32,
    /// What goes off when an enemy comes within its range.
    weapon: String,
}

impl From<MineWorkDef> for MineWork {
    fn from(def: MineWorkDef) -> MineWork {
        let (most, effort_percent) = (def.most, def.effort_percent);
        MineWork {
            work: LineWork {
                most,
                effort_percent,
            },
            weapon: def.weapon,
        }
    }
}

/// Index into the unit table. Kinds are numbered in name order.
pub type UnitKindId = u16;

/// Quantities carry their unit in the field name and are whole numbers, so
/// loading data never involves a float.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UnitDef {
    /// What it is for, in one sentence for the player.
    #[serde(default)]
    about: String,
    members: u16,
    /// Name of a movement class.
    movement: String,
    /// Can only go the way it faces, like a vehicle.
    #[serde(default)]
    steers: bool,
    speed_cm_s: i32,
    /// How fast it drives backwards. Vehicles without this have to turn round.
    #[serde(default)]
    reverse_cm_s: i32,
    accel_cm_s2: i32,
    turn_deg_s: i32,
    /// How fast its turret turns. Without one it has to face what it shoots at.
    #[serde(default)]
    turret_deg_s: i32,
    /// Size of the space one member takes up.
    radius_cm: i32,
    spacing_cm: i32,
    /// How much deeper one member makes a metre of trench per second. Units
    /// without this cannot dig.
    #[serde(default)]
    digs_cm_s: i32,
    /// Can put up structures and mend them.
    #[serde(default)]
    can_build: bool,
    /// The first thing that it builds is made of itself, and it is gone then.
    #[serde(default)]
    used_up: bool,
    /// A player meets it in a match and nowhere else, so the cards of other battles
    /// leave it out. Changes no battle.
    #[serde(default)]
    only_in_matches: bool,
    /// When it has dug or built what it was told to, it goes on by itself to
    /// more of that, this close to where it was sent. The same goes for
    /// mending. Units without this wait to be told.
    #[serde(default)]
    goes_on_cm: i32,
    /// How much health one member gives a vehicle back in a second. Units without
    /// this cannot repair any.
    #[serde(default)]
    repairs_s: i32,
    /// Can go into structures.
    #[serde(default)]
    can_garrison: bool,
    /// Goes through the tunnels of its side.
    #[serde(default)]
    uses_tunnels: bool,
    /// What it builds are tunnel mouths, and nothing else. See `world::tunnels`.
    #[serde(default)]
    digs_tunnels: bool,
    /// How long and wide its hull is, if that stays behind and gives cover.
    #[serde(default)]
    wreck_cm: Option<[i32; 2]>,
    /// Goes after enemies this close by itself, until its weapon reaches them.
    /// Units without this stay where they are and shoot.
    #[serde(default)]
    charges_cm: i32,
    /// Climbs on large enemies, rides along and cuts their backs. See
    /// `world::clinging`.
    #[serde(default)]
    clings: bool,
    /// Goes for those first who can do it little harm.
    #[serde(default)]
    picks_harmless: bool,
    /// Without orders it goes for whoever shoots at it, or at others nearby, and
    /// comes back to its place. The others stay where they are.
    #[serde(default)]
    answers_fire: Option<AnswersDef>,
    /// How far ahead of the others it walks when they are sent somewhere
    /// together. Less than nothing for whoever stays behind them.
    #[serde(default)]
    leads_cm: i32,
    /// Of one member.
    #[serde(default = "a_hundred")]
    health: i32,
    /// See `Weapon::effect_on`.
    #[serde(default)]
    armour: i32,
    /// The same at the sides and at the back, where it can be thinner.
    side_armour: Option<i32>,
    back_armour: Option<i32>,
    /// How high it sees and shoots from.
    #[serde(default = "eye_level")]
    eyes_cm: i32,
    /// How far it sees. Zero if it does not look out for anybody.
    #[serde(default = "as_far_as_a_soldier")]
    sees_cm: i32,
    /// Looks for protected places by itself, and leans on things to fire over
    /// them.
    #[serde(default)]
    uses_cover: bool,
    /// Can be kept down by fire.
    #[serde(default)]
    suppressible: bool,
    /// How much of the fright that fire gives others gets to it, if any does.
    #[serde(default = "a_hundred")]
    fright_percent: i32,
    /// Weapons with how many members carry each. The first ones are the most
    /// important: when their carriers fall, others take them over.
    #[serde(default)]
    weapons: Vec<(String, u16)>,
    /// What each member has beside that. It fires by itself, on the move as well,
    /// at whatever it does the most to. The turret is for this one then, and to
    /// use the first weapon the whole body has to turn.
    #[serde(default)]
    side_weapon: Option<String>,
    /// Goes along with the people of this unit without being one of them.
    companion: Option<CompanionDef>,
    /// Gets better by fighting.
    #[serde(default)]
    learns: bool,
    /// Units without this cannot lay smoke.
    #[serde(default)]
    smoke: Option<SmokeDef>,
    /// Units with this get at people inside a structure through its door. All
    /// others do it from any side of it.
    #[serde(default)]
    clears: Option<ClearsDef>,
    /// Units without this have none.
    #[serde(default)]
    grenades: Option<GrenadesDef>,
    /// Ends an attack on a trench with a charge into it. The others stay
    /// outside and shoot.
    #[serde(default)]
    assaults: Option<AssaultDef>,
    /// Goes on with an attack until most of it can shoot. The others stop as soon
    /// as the first of them can.
    #[serde(default)]
    closes_in: Option<ClosingDef>,
    /// Notices the mines of others this close. Units without this never do.
    #[serde(default)]
    finds_mines_cm: i32,
    /// False for whatever does not touch the ground.
    #[serde(default = "yes")]
    sets_off_mines: bool,
    /// Can take points in a match.
    #[serde(default = "yes")]
    takes_points: bool,
    /// Obeys an order to fall back.
    #[serde(default = "yes")]
    falls_back: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CompanionDef {
    /// Name of a unit with one member and no weapon.
    kind: String,
    /// The weapon that it carries the ammunition for.
    feeds: String,
    /// How long that takes to reload without it, compared to what is normal.
    unfed_reload_percent: i32,
}

fn yes() -> bool {
    true
}

fn a_hundred() -> i32 {
    100
}

fn eye_level() -> i32 {
    150
}

fn as_far_as_a_soldier() -> i32 {
    6_500
}

#[derive(Clone, Hash, Debug)]
pub struct UnitKind {
    pub name: String,
    pub about: Unhashed<String>,
    pub members: u16,
    pub movement: ClassId,
    pub steers: bool,
    pub speed_per_tick: Fx,
    /// Zero if it cannot drive backwards.
    pub reverse_per_tick: Fx,
    /// Most that the speed changes in one tick.
    pub accel_per_tick: Fx,
    pub turn_per_tick: Turn,
    /// Nothing if it has no turret.
    pub turret_per_tick: Option<Turn>,
    pub radius: Fx,
    /// Distance between neighbours in formation.
    pub spacing: Fx,
    /// In metres. Zero if it cannot dig.
    pub digs_per_tick: Fx,
    pub can_build: bool,
    /// Only there if it is so.
    used_up: Added<bool>,
    pub only_in_matches: Unhashed<bool>,
    /// Zero if it does not go on to more work by itself.
    pub goes_on: Unhashed<Fx>,
    pub can_garrison: bool,
    pub uses_tunnels: Unhashed<bool>,
    pub digs_tunnels: Unhashed<bool>,
    /// Length and width of what it leaves behind.
    pub wreck: Option<[Fx; 2]>,
    /// Zero if it does not charge.
    pub charge: Fx,
    pub clings: Unhashed<bool>,
    pub picks_harmless: Unhashed<bool>,
    pub answers: Unhashed<Option<AnswersKind>>,
    pub leads: Unhashed<Fx>,
    pub health: i32,
    pub armour: Armour,
    pub eyes_cm: i32,
    /// How far it sees, in whole metres.
    pub sees: Unhashed<i32>,
    pub uses_cover: bool,
    pub suppressible: bool,
    pub fright_percent: Unhashed<i32>,
    /// One for each member that has one.
    pub weapons: Vec<WeaponId>,
    /// What each of them has beside that. See `world::beside`.
    pub beside: Added<WeaponId>,
    pub companion: Added<Companion>,
    pub learns: Unhashed<bool>,
    pub smoke: Unhashed<Option<SmokeKind>>,
    pub clears: Unhashed<Option<ClearsKind>>,
    pub grenades: Unhashed<Option<GrenadesKind>>,
    pub assaults: Unhashed<Option<AssaultKind>>,
    pub closes_in: Unhashed<Option<ClosingKind>>,
    /// Zero if it does not notice any.
    pub finds_mines: Unhashed<Fx>,
    pub sets_off_mines: Unhashed<bool>,
    /// In a second. Zero for those who cannot repair vehicles.
    pub repairs: Unhashed<i32>,
    pub takes_points: Unhashed<bool>,
    pub falls_back: Unhashed<bool>,
}

/// What goes along with the people of a unit.
#[derive(Clone, Copy, Hash, Debug)]
pub struct Companion {
    pub kind: UnitKindId,
    pub feeds: WeaponId,
    /// In percent.
    pub unfed_reload: u32,
}

impl UnitKind {
    /// How many there are of it on the map, with what goes along.
    pub fn heads(&self) -> usize {
        usize::from(self.members) + usize::from(self.companion.0.is_some())
    }

    /// Every kind of weapon that it has, the one beside the others last.
    pub fn arms(&self) -> impl Iterator<Item = WeaponId> + Clone {
        self.weapons.iter().copied().chain(self.beside.0)
    }

    /// Whether it is gone once it has begun to build something.
    pub fn is_used_up(&self) -> bool {
        self.used_up.0.is_some()
    }
}

#[derive(Clone, Hash, Debug)]
pub struct GameData {
    units: Vec<UnitKind>,
    classes: Vec<MoveClass>,
    weapons: Vec<Weapon>,
    structures: Vec<StructureKind>,
    maps: BTreeMap<String, MapDef>,
    works: Unhashed<Works>,
    /// What mines go off with, if there are any.
    mine: Unhashed<Option<WeaponId>>,
    lessons: Unhashed<Lessons>,
    fall_back: Unhashed<Option<FallBack>>,
    sides: Unhashed<Sides>,
}

impl GameData {
    pub fn from_json(files: &str) -> Result<GameData, String> {
        let files: Files = serde_json::from_str(files).map_err(|e| format!("data: {e}"))?;
        let classes: Vec<MoveClass> = files
            .movement
            .into_iter()
            .map(|(name, def)| MoveClass { name, def })
            .collect();
        for class in &classes {
            let def = &class.def;
            let sound = def.max_step_cm > 0
                && (0..=1_000).contains(&def.climb_cost_cm)
                && (10..=100).contains(&def.trench_speed_percent)
                && (0..=4).contains(&def.clearance_m)
                && (0..=100).contains(&def.wire_speed_percent.0);
            if !sound {
                return Err(format!("movement data: {}: out of range", class.name));
            }
        }
        for kind in LineKind::ALL {
            if let Some(&LineWork {
                most,
                effort_percent,
            }) = files.works.get(kind)
                && !((0..=1_000).contains(&most) && (10..=5_000).contains(&effort_percent))
            {
                return Err(format!(
                    "works data: {}: there can be 0 to 1000, and effort_percent must be 10 to 5000",
                    kind.name()
                ));
            }
        }
        let weapons = files.weapons.into_iter();
        let weapons: Vec<Weapon> = weapons
            .map(|(name, def)| Weapon::new(name, def))
            .collect::<Result<_, _>>()?;
        if weapons.len() > usize::from(WeaponId::MAX) {
            return Err(String::from("weapon data: too many weapons"));
        }
        let mine = files.works.mines.as_ref().map(|mines| {
            let id = weapons.iter().position(|w| w.name == mines.weapon);
            let id = id.filter(|&id| weapons[id].blast.is_some());
            id.ok_or_else(|| format!("works data: mines: no {} that goes off", mines.weapon))
        });
        let mine = mine.transpose()?.map(|id| id as WeaponId);
        let structures = files.structures.into_iter();
        let structures: Vec<StructureKind> = structures
            .map(|(name, def)| StructureKind::new(name, def, &weapons))
            .collect::<Result<_, _>>()?;
        if structures.len() > usize::from(StructureKindId::MAX) {
            return Err(String::from("structure data: too many structures"));
        }
        let names: Vec<String> = files.units.keys().cloned().collect();
        // The page is told two of their numbers in 16 bits.
        if names.len() >= usize::from(u8::MAX) {
            return Err(String::from("unit data: too many units"));
        }
        let mut units = Vec::new();
        for (name, def) in files.units {
            // Half a cell per tick, so that nothing jumps over a wall.
            let fastest = 50 * TICK_RATE;
            let positive = [
                i32::from(def.members),
                def.speed_cm_s,
                def.accel_cm_s2,
                def.turn_deg_s,
                def.radius_cm,
                def.spacing_cm,
                def.health,
                def.eyes_cm,
            ];
            if !(0..=100).contains(&def.repairs_s) {
                return Err(format!("unit data: {name}: repairs_s must be 0 to 100"));
            }
            if !(0..=400).contains(&def.digs_cm_s) || !(0..=4_000).contains(&def.charges_cm) {
                return Err(format!(
                    "unit data: {name}: digs_cm_s must be 0 to 400, and charges_cm 0 to 4000"
                ));
            }
            if !(0..=10_000).contains(&def.goes_on_cm) {
                return Err(format!("unit data: {name}: goes_on_cm must be 0 to 10000"));
            }
            if !(-3_000..=3_000).contains(&def.leads_cm) {
                return Err(format!("unit data: {name}: leads_cm must be -3000 to 3000"));
            }
            if positive.iter().any(|&v| v <= 0) || def.speed_cm_s > fastest * 6 / 5 {
                return Err(format!(
                    "unit data: {name}: members and sizes must be positive, and speed_cm_s at most {}",
                    fastest * 6 / 5
                ));
            }
            let sees = def.sees_cm == 0 || (500..=12_000).contains(&def.sees_cm);
            if !sees || def.sees_cm % 100 != 0 {
                return Err(format!(
                    "unit data: {name}: sees_cm must be 500 to 12000, in whole metres, or 0"
                ));
            }
            if !(0..=720).contains(&def.turret_deg_s) {
                return Err(format!("unit data: {name}: turret_deg_s must be 0 to 720"));
            }
            let movement = classes
                .iter()
                .position(|c| c.name == def.movement)
                .ok_or_else(|| format!("unit data: {name}: no movement called {}", def.movement))?;
            let mut carried = Vec::new();
            for (weapon, count) in &def.weapons {
                let id = weapons.iter().position(|w| w.name == *weapon);
                let id =
                    id.ok_or_else(|| format!("unit data: {name}: no weapon called {weapon}"))?;
                carried.extend((0..*count).map(|_| id as WeaponId));
            }
            if carried.len() > usize::from(def.members) {
                return Err(format!("unit data: {name}: more weapons than members"));
            }
            let by_hand = |&id: &WeaponId| weapons[usize::from(id)].melee;
            if def.clings && !(def.charges_cm > 0 && carried.iter().all(by_hand)) {
                return Err(format!(
                    "unit data: {name}: clings is for those who charge and have weapons for close quarters"
                ));
            }
            if def.picks_harmless && def.charges_cm == 0 {
                return Err(format!(
                    "unit data: {name}: picks_harmless is for those who charge"
                ));
            }
            let beside = def.side_weapon.map(|weapon| {
                let id = weapons.iter().position(|w| w.name == weapon);
                let id = id.ok_or_else(|| {
                    format!("unit data: {name}: no side_weapon called {weapon}")
                })?;
                let plain = !weapons[id].melee && weapons[id].setup == 0 && !weapons[id].at_places.0;
                if !plain || def.turret_deg_s == 0 || carried.len() < usize::from(def.members) {
                    return Err(format!(
                        "unit data: {name}: a side_weapon needs a turret and members who all have a weapon, and is none for close quarters, for places or to set up"
                    ));
                }
                Ok(id as WeaponId)
            });
            let beside = Added(beside.transpose()?);
            if !(1..=100).contains(&def.fright_percent) {
                return Err(format!(
                    "unit data: {name}: fright_percent must be 1 to 100"
                ));
            }
            let armour = Armour::new(def.armour, def.side_armour, def.back_armour);
            let armour = armour.ok_or_else(|| {
                format!(
                    "unit data: {name}: armour must be 0 to 1000, and side_armour and back_armour between a quarter of it and all of it"
                )
            })?;
            let hovers = classes[movement].def.hovers.0;
            let flies = classes[movement].def.flies.0;
            if flies && (!hovers || def.can_garrison || def.takes_points || def.uses_cover) {
                return Err(format!(
                    "unit data: {name}: whoever flies hovers too, takes no points and no cover, and goes into nothing"
                ));
            }
            let armour = match (flies, hovers) {
                (true, _) => armour.high(),
                (false, true) => armour.aloft(),
                (false, false) => armour,
            };
            if !(0..=def.speed_cm_s).contains(&def.reverse_cm_s)
                || def.reverse_cm_s > 0 && !def.steers
            {
                return Err(format!(
                    "unit data: {name}: reverse_cm_s must be 0 to speed_cm_s, and is only for those that steer"
                ));
            }
            let companion = def.companion.map(|it| {
                let kind = names.iter().position(|n| *n == it.kind);
                let kind = kind
                    .ok_or_else(|| format!("unit data: {name}: no companion called {}", it.kind))?;
                let feeds = weapons.iter().position(|w| w.name == it.feeds);
                let feeds = feeds.filter(|&w| carried.contains(&(w as WeaponId)));
                let feeds = feeds.ok_or_else(|| {
                    format!("unit data: {name}: nobody carries a {} to feed", it.feeds)
                })?;
                if !(100..=1_000).contains(&it.unfed_reload_percent) {
                    return Err(format!(
                        "unit data: {name}: unfed_reload_percent must be 100 to 1000"
                    ));
                }
                Ok(Companion {
                    kind: kind as UnitKindId,
                    feeds: feeds as WeaponId,
                    unfed_reload: it.unfed_reload_percent as u32,
                })
            });
            let smoke = def.smoke.map(SmokeKind::new).transpose();
            let smoke = smoke.map_err(|e| format!("unit data: {name}: {e}"))?;
            let clears = def.clears.map(ClearsKind::new).transpose();
            let clears = clears.map_err(|e| format!("unit data: {name}: {e}"))?;
            let grenades = def.grenades.map(|g| GrenadesKind::new(g, &weapons));
            let grenades = grenades
                .transpose()
                .map_err(|e| format!("unit data: {name}: {e}"))?;
            let assaults = def.assaults.map(AssaultKind::new).transpose();
            let assaults = assaults.map_err(|e| format!("unit data: {name}: {e}"))?;
            let closes_in = def.closes_in.map(ClosingKind::new).transpose();
            let closes_in = closes_in.map_err(|e| format!("unit data: {name}: {e}"))?;
            let charge = Fx::from_cm(def.charges_cm);
            let answers = def.answers_fire.map(|a| AnswersKind::new(a, charge));
            let answers = answers
                .transpose()
                .map_err(|e| format!("unit data: {name}: {e}"))?;
            units.push(UnitKind {
                about: Unhashed(def.about),
                companion: Added(companion.transpose()?),
                members: def.members,
                movement: movement as ClassId,
                steers: def.steers,
                speed_per_tick: Fx::from_cm(def.speed_cm_s) / Fx::from_int(TICK_RATE),
                reverse_per_tick: Fx::from_cm(def.reverse_cm_s) / Fx::from_int(TICK_RATE),
                accel_per_tick: Fx::from_cm(def.accel_cm_s2) / Fx::from_int(TICK_RATE * TICK_RATE),
                turn_per_tick: Turn::from_degrees(def.turn_deg_s, TICK_RATE),
                turret_per_tick: (def.turret_deg_s > 0)
                    .then(|| Turn::from_degrees(def.turret_deg_s, TICK_RATE)),
                radius: Fx::from_cm(def.radius_cm),
                spacing: Fx::from_cm(def.spacing_cm),
                digs_per_tick: Fx::from_cm(def.digs_cm_s) / Fx::from_int(TICK_RATE),
                can_build: def.can_build,
                used_up: Added(def.used_up.then_some(true)),
                only_in_matches: Unhashed(def.only_in_matches || def.used_up),
                goes_on: Unhashed(Fx::from_cm(def.goes_on_cm)),
                can_garrison: def.can_garrison,
                uses_tunnels: Unhashed(def.uses_tunnels),
                digs_tunnels: Unhashed(def.digs_tunnels),
                wreck: def.wreck_cm.map(|size| size.map(Fx::from_cm)),
                charge,
                clings: Unhashed(def.clings),
                picks_harmless: Unhashed(def.picks_harmless),
                answers: Unhashed(answers),
                leads: Unhashed(Fx::from_cm(def.leads_cm)),
                health: def.health,
                armour,
                eyes_cm: def.eyes_cm,
                sees: Unhashed(def.sees_cm / 100),
                uses_cover: def.uses_cover,
                suppressible: def.suppressible,
                fright_percent: Unhashed(def.fright_percent),
                weapons: carried,
                beside,
                learns: Unhashed(def.learns),
                smoke: Unhashed(smoke),
                clears: Unhashed(clears),
                grenades: Unhashed(grenades),
                assaults: Unhashed(assaults),
                closes_in: Unhashed(closes_in),
                finds_mines: Unhashed(Fx::from_cm(def.finds_mines_cm)),
                sets_off_mines: Unhashed(def.sets_off_mines && !hovers),
                repairs: Unhashed(def.repairs_s),
                takes_points: Unhashed(def.takes_points),
                falls_back: Unhashed(def.falls_back),
                name: name.to_string(),
            });
        }
        for unit in &units {
            check_companion(unit, &units)?;
        }
        let lessons = files.experience.map(Lessons::new).transpose()?;
        let fall_back = files.fall_back.map(FallBack::new).transpose()?;
        let sides = Sides::new(files.sides, files.skirmish, &units, &structures)?;
        Ok(GameData {
            units,
            classes,
            weapons,
            structures,
            maps: files.maps,
            works: Unhashed(files.works),
            mine: Unhashed(mine),
            lessons: Unhashed(lessons.unwrap_or_default()),
            fall_back: Unhashed(fall_back),
            sides: Unhashed(sides),
        })
    }

    pub fn find_unit(&self, name: &str) -> Option<UnitKindId> {
        self.units
            .iter()
            .position(|u| u.name == name)
            .map(|i| i as UnitKindId)
    }

    /// Whether this only goes along with others, so that nobody can select it.
    pub fn is_companion(&self, id: UnitKindId) -> bool {
        let mut companions = self.units.iter().filter_map(|u| u.companion.0);
        companions.any(|companion| companion.kind == id)
    }

    /// All that a player can select, and nothing that only goes along with them.
    pub fn selectable(&self) -> impl Iterator<Item = (UnitKindId, &UnitKind)> {
        let all = (0..).zip(&self.units);
        all.filter(|&(id, _)| !self.is_companion(id))
    }

    pub fn unit(&self, id: UnitKindId) -> &UnitKind {
        &self.units[usize::from(id)]
    }

    pub fn maps(&self) -> &BTreeMap<String, MapDef> {
        &self.maps
    }

    pub fn lessons(&self) -> &Lessons {
        &self.lessons.0
    }

    pub fn fall_back(&self) -> Option<&FallBack> {
        self.fall_back.0.as_ref()
    }

    pub fn sides(&self) -> &Sides {
        &self.sides.0
    }

    pub fn side(&self, name: &str) -> Option<&Side> {
        self.sides.0.all.iter().find(|side| side.name == name)
    }

    /// See `Sides::stamp`.
    pub fn match_stamp(&self) -> u64 {
        self.sides.0.stamp(&self.units, &self.structures)
    }

    pub fn line_work(&self, kind: LineKind) -> Option<&LineWork> {
        self.works.0.get(kind)
    }

    pub fn mine(&self) -> Option<WeaponId> {
        self.mine.0
    }

    pub fn classes(&self) -> &[MoveClass] {
        &self.classes
    }

    pub fn weapons(&self) -> &[Weapon] {
        &self.weapons
    }

    pub fn weapon(&self, id: WeaponId) -> &Weapon {
        &self.weapons[usize::from(id)]
    }

    pub fn find_structure(&self, name: &str) -> Option<StructureKindId> {
        self.structures
            .iter()
            .position(|s| s.name == name)
            .map(|i| i as StructureKindId)
    }

    pub fn structure(&self, id: StructureKindId) -> &StructureKind {
        &self.structures[usize::from(id)]
    }

    pub fn structures(&self) -> &[StructureKind] {
        &self.structures
    }

    pub fn units(&self) -> &[UnitKind] {
        &self.units
    }
}

/// A companion goes where its unit goes, and does nothing by itself.
fn check_companion(unit: &UnitKind, units: &[UnitKind]) -> Result<(), String> {
    let Some(Companion { kind, .. }) = unit.companion.0 else {
        return Ok(());
    };
    let it = &units[usize::from(kind)];
    let works = |kind: &UnitKind| {
        kind.can_build || kind.digs_per_tick > Fx::ZERO || kind.charge > Fx::ZERO || kind.steers
    };
    let plain = it.members == 1 && it.weapons.is_empty() && it.companion.0.is_none();
    if !plain || works(it) || works(unit) || it.movement != unit.movement {
        return Err(format!(
            "unit data: {}: a companion must be one of its kind without a weapon that moves like the unit, and neither may dig, build, charge or steer",
            unit.name
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Fx;
    use crate::hash::state_hash;
    use crate::testing::SHIPPED;

    #[test]
    fn shipped_unit_data_loads() {
        let data = GameData::from_json(SHIPPED).unwrap();
        assert!(data.maps().contains_key("broken_ridge"));
        let rifles = data.unit(data.find_unit("rifle_squad").unwrap());
        assert_eq!(rifles.members, 8);
        assert_eq!(rifles.speed_per_tick, Fx::from_cm(21));
        assert!(data.find_unit("no_such_unit").is_none());
        let team = data.unit(data.find_unit("machine_gun_squad").unwrap());
        let names: Vec<_> = team.weapons.iter().map(|&w| &data.weapon(w).name).collect();
        assert_eq!(names, ["machine_gun", "rifle"]);
        let drone = team.companion.0.map(|it| data.unit(it.kind));
        let drone = drone.expect("it carries the ammunition");
        assert!(drone.weapons.is_empty() && drone.sees.0 == 0);
    }

    fn with_unit(fields: &str) -> Result<GameData, String> {
        GameData::from_json(&format!(
            r#"{{"units":{{"a":{{"speed_cm_s":100,"accel_cm_s2":100,"turn_deg_s":90,"radius_cm":30,"spacing_cm":100,{fields}}}}},
            "movement":{{"foot":{{"max_step_cm":110,"climb_step_cm":260,"climb_cost_cm":220,"trench_speed_percent":85,"clearance_m":0,"wire_speed_percent":25}}}}}}"#
        ))
    }

    #[test]
    fn a_misspelt_field_is_an_error_not_a_silent_default() {
        assert!(with_unit(r#""members":1,"movement":"foot""#).is_ok());
        let bad = with_unit(r#""members":1,"movement":"foot","sped":1"#);
        assert!(bad.unwrap_err().contains("sped"));
    }

    #[test]
    fn without_a_limit_there_are_no_low_walls() {
        let with = |works: &str| {
            let files = format!(r#"{{"units":{{}},"movement":{{}},"works":{works}}}"#);
            GameData::from_json(&files)
                .map(|data| data.line_work(LineKind::LowWall).map(|w| w.most))
        };
        assert_eq!(with("{}"), Ok(None));
        let wall = |most: i32, effort: i32| {
            with(&format!(
                r#"{{"low_wall":{{"most_m":{most},"effort_percent":{effort}}}}}"#
            ))
        };
        assert_eq!(wall(60, 100), Ok(Some(60)));
        assert!(wall(-1, 100).unwrap_err().contains("low_wall"));
        assert!(wall(60, 0).unwrap_err().contains("effort_percent"));
    }

    #[test]
    fn weapons_must_exist_and_have_someone_to_carry_them() {
        let ghost = with_unit(r#""members":1,"movement":"foot","weapons":[["laser",1]]"#);
        assert!(ghost.unwrap_err().contains("laser"));
    }

    #[test]
    fn a_turret_is_optional_and_cannot_turn_backwards() {
        let turret = |fields: &str| with_unit(fields).map(|d| d.unit(0).turret_per_tick.is_some());
        assert_eq!(turret(r#""members":1,"movement":"foot""#), Ok(false));
        let slow = r#""members":1,"movement":"foot","turret_deg_s":40"#;
        assert_eq!(turret(slow), Ok(true));
        let bad = r#""members":1,"movement":"foot","turret_deg_s":-1"#;
        assert!(turret(bad).unwrap_err().contains("turret_deg_s"));
    }

    #[test]
    fn armour_is_the_same_all_round_unless_the_data_says_otherwise() {
        let armour = |fields: &str| {
            let fields = format!(r#""members":1,"movement":"foot",{fields}"#);
            with_unit(&fields).map(|d| d.unit(0).armour)
        };
        let whole = Armour::new(40, None, None).unwrap();
        assert_eq!(armour(r#""armour":40"#), Ok(whole));
        let thin = r#""armour":40,"side_armour":30,"back_armour":20"#;
        assert_eq!(
            armour(thin),
            Ok(Armour::new(40, Some(30), Some(20)).unwrap())
        );
        let bad = armour(r#""armour":40,"back_armour":41"#);
        assert!(bad.unwrap_err().contains("back_armour"));
    }

    #[test]
    fn only_what_steers_drives_backwards_and_never_faster_than_forwards() {
        let reverse = |fields: &str| {
            let fields = format!(r#""members":1,"movement":"foot",{fields}"#);
            with_unit(&fields).map(|d| d.unit(0).reverse_per_tick)
        };
        assert_eq!(reverse(r#""steers":true"#), Ok(Fx::ZERO));
        let slow = r#""steers":true,"reverse_cm_s":40"#;
        assert_eq!(reverse(slow), Ok(Fx::from_cm(2)));
        for bad in [
            r#""steers":true,"reverse_cm_s":101"#,
            r#""reverse_cm_s":40"#,
        ] {
            assert!(reverse(bad).unwrap_err().contains("reverse_cm_s"), "{bad}");
        }
    }

    #[test]
    fn going_on_to_more_work_is_optional_and_has_a_limit() {
        let reach = |fields: &str| with_unit(fields).map(|d| d.unit(0).goes_on.0);
        assert_eq!(reach(r#""members":1,"movement":"foot""#), Ok(Fx::ZERO));
        let near = r#""members":1,"movement":"foot","goes_on_cm":4000"#;
        assert_eq!(reach(near), Ok(Fx::from_int(40)));
        let far = r#""members":1,"movement":"foot","goes_on_cm":10001"#;
        assert!(reach(far).unwrap_err().contains("goes_on_cm"));
    }

    #[test]
    fn only_those_who_charge_can_answer_fire_and_battles_without_it_stay_as_they_were() {
        let with = |charges: i32, goes: i32| {
            with_unit(&format!(
                r#""members":1,"movement":"foot","charges_cm":{charges},
                "answers_fire":{{"hears_cm":3000,"goes_cm":{goes},"most":3}}"#
            ))
        };
        let data = with(2_000, 8_000).unwrap();
        let answers = data.unit(0).answers.0.unwrap();
        assert_eq!(answers.hears, Fx::from_int(30));
        assert_eq!(answers.goes, Fx::from_int(80));
        let without = with_unit(r#""members":1,"movement":"foot","charges_cm":2000"#).unwrap();
        assert_eq!(without.unit(0).answers.0, None);
        assert_eq!(state_hash(without.unit(0)), state_hash(data.unit(0)));
        for (charges, goes) in [(0, 8_000), (2_000, 1_900), (2_000, 20_001)] {
            let bad = with(charges, goes).unwrap_err();
            assert!(bad.contains("a: answers_fire"), "{bad}");
        }
    }

    #[test]
    fn any_kind_can_lead_and_battles_without_it_stay_as_they_were() {
        let without = with_unit(r#""members":1,"movement":"foot""#).unwrap();
        assert_eq!(without.unit(0).leads.0, Fx::ZERO);
        let leads =
            |cm: i32| with_unit(&format!(r#""members":1,"movement":"foot","leads_cm":{cm}"#));
        let data = leads(900).unwrap();
        assert_eq!(data.unit(0).leads.0, Fx::from_int(9));
        assert_eq!(state_hash(without.unit(0)), state_hash(data.unit(0)));
        assert_eq!(leads(-900).unwrap().unit(0).leads.0, Fx::from_int(-9));
        for bad in [-3_001, 3_001] {
            assert!(leads(bad).unwrap_err().contains("leads_cm"), "{bad}");
        }
    }

    #[test]
    fn everybody_sees_as_far_as_a_soldier_unless_the_data_says_otherwise() {
        let sees = |fields: &str| with_unit(fields).map(|d| d.unit(0).sees.0);
        assert_eq!(sees(r#""members":1,"movement":"foot""#), Ok(65));
        let far = |cm: i32| format!(r#""members":1,"movement":"foot","sees_cm":{cm}"#);
        assert_eq!(sees(&far(9_000)), Ok(90));
        assert_eq!(sees(&far(0)), Ok(0));
        for bad in [-100, 400, 12_100, 6_550] {
            assert!(sees(&far(bad)).unwrap_err().contains("sees_cm"));
        }
    }

    #[test]
    fn any_kind_can_be_given_smoke_and_battles_without_it_stay_as_they_were() {
        let without = with_unit(r#""members":1,"movement":"foot""#).unwrap();
        assert_eq!(without.unit(0).smoke.0, None);
        let with = |clouds: i32| {
            with_unit(&format!(
                r#""members":1,"movement":"foot","smoke":{{"reach_cm":3000,"clouds":{clouds},
                "apart_cm":600,"radius_cm":450,"every_ms":400,"flight_ms":1800,"lasts_s":22,"wait_s":60}}"#
            ))
        };
        let smoke = with(2).unwrap();
        let kind = smoke.unit(0).smoke.0.unwrap();
        assert_eq!((kind.reach, kind.wait), (Fx::from_int(30), 1_200));
        assert_eq!(state_hash(without.unit(0)), state_hash(smoke.unit(0)));
        assert!(with(0).unwrap_err().contains("a: smoke: clouds"));
    }

    #[test]
    fn what_a_kind_is_for_makes_no_difference_to_a_battle() {
        let silent = with_unit(r#""members":1,"movement":"foot""#).unwrap();
        let said = r#""members":1,"movement":"foot","about":"Holds ground.""#;
        let said = with_unit(said).unwrap();
        assert_eq!(silent.unit(0).about.0, "");
        assert_eq!(said.unit(0).about.0, "Holds ground.");
        assert_eq!(state_hash(silent.unit(0)), state_hash(said.unit(0)));
    }

    #[test]
    fn every_shipped_kind_says_in_one_sentence_what_it_is_for() {
        for (_, kind) in GameData::from_json(SHIPPED).unwrap().selectable() {
            let (name, about) = (&kind.name, &kind.about.0);
            assert!(about.starts_with(char::is_uppercase), "{name}: {about}");
            assert_eq!(about.find('.'), Some(about.len() - 1), "{name}: {about}");
            assert!((20..90).contains(&about.len()), "{name}: {about}");
        }
    }

    #[test]
    fn every_shipped_structure_says_in_one_sentence_what_it_is_for() {
        let data = GameData::from_json(SHIPPED).unwrap();
        assert!(data.structures().len() > 10);
        for kind in data.structures() {
            let (name, about) = (&kind.name, &kind.about.0);
            assert!(about.starts_with(char::is_uppercase), "{name}: {about}");
            assert_eq!(about.find('.'), Some(about.len() - 1), "{name}: {about}");
            assert!((20..90).contains(&about.len()), "{name}: {about}");
        }
    }

    #[test]
    fn mines_go_off_with_a_weapon_that_does() {
        let with = |works: &str| {
            let files = SHIPPED.replacen(include_str!("../../../data/works.json"), works, 1);
            let data = GameData::from_json(&files)?;
            let weapon = data.mine().map(|id| data.weapon(id).name.clone());
            Ok::<_, String>((data.line_work(LineKind::Mines).map(|w| w.most), weapon))
        };
        assert_eq!(with("{}"), Ok((None, None)));
        let mines = |weapon: &str| {
            with(&format!(
                r#"{{"mines":{{"most":7,"effort_percent":300,"weapon":"{weapon}"}}}}"#
            ))
        };
        assert_eq!(mines("mortar"), Ok((Some(7), Some("mortar".into()))));
        for bad in ["rifle", "fork"] {
            assert!(mines(bad).unwrap_err().contains(bad));
        }
    }

    #[test]
    fn what_a_kind_has_to_do_with_mines_is_in_the_data() {
        let of = |fields: &str| {
            let data = with_unit(&format!(r#""members":1,"movement":"foot"{fields}"#)).unwrap();
            let unit = data.unit(0);
            (unit.finds_mines.0, unit.sets_off_mines.0)
        };
        assert_eq!(of(""), (Fx::ZERO, true));
        let other = of(r#","finds_mines_cm":900,"sets_off_mines":false"#);
        assert_eq!(other, (Fx::from_int(9), false));
    }

    #[test]
    fn whoever_hovers_sets_off_no_mines() {
        let data = GameData::from_json(&crate::testing::battle::with_drones()).unwrap();
        let of = |name: &str| data.unit(data.find_unit(name).unwrap());
        assert!(!of("drones").sets_off_mines.0 && of("tank").sets_off_mines.0);
    }

    #[test]
    fn who_repairs_vehicles_is_in_the_data() {
        let repairs = |fields: &str| {
            let data = with_unit(&format!(r#""members":1,"movement":"foot"{fields}"#))?;
            Ok::<_, String>(data.unit(0).repairs.0)
        };
        assert_eq!(repairs(""), Ok(0));
        assert_eq!(repairs(r#","repairs_s":4"#), Ok(4));
        assert!(
            repairs(r#","repairs_s":-1"#)
                .unwrap_err()
                .contains("repairs_s")
        );
    }

    #[test]
    fn a_companion_exists_and_neither_fights_nor_works() {
        let unit = |fields: &str| {
            format!(
                r#"{{"speed_cm_s":100,"accel_cm_s2":100,"turn_deg_s":90,"radius_cm":30,"spacing_cm":100,"members":1,{fields}}}"#
            )
        };
        let load = |a: &str, b: &str| {
            let class = r#"{"max_step_cm":110,"climb_step_cm":260,"climb_cost_cm":220,"trench_speed_percent":85,"clearance_m":0,"wire_speed_percent":25}"#;
            let data = GameData::from_json(&format!(
                r#"{{"units":{{"a":{},"b":{}}},"movement":{{"foot":{class},"hover":{class}}},
                "weapons":{{"claws":{{"range_cm":170,"near_percent":80,"far_percent":80,"reload_ms":800,"damage":40,"penetration":25,"melee":true}}}}}}"#,
                unit(a),
                unit(b)
            ))?;
            Ok::<_, String>((
                data.unit(0).companion.0.map(|c| c.kind),
                data.unit(0).heads(),
            ))
        };
        let plain = r#""movement":"foot""#;
        let with = |kind: &str, feeds: &str, percent: i32| {
            format!(
                r#""movement":"foot","weapons":[["claws",1]],"companion":{{"kind":"{kind}","feeds":"{feeds}","unfed_reload_percent":{percent}}}"#
            )
        };
        assert_eq!(load(plain, plain), Ok((None, 1)));
        assert_eq!(load(&with("b", "claws", 150), plain), Ok((Some(1), 2)));
        for (bad, why) in [
            (with("c", "claws", 150), "no companion called c"),
            (with("b", "teeth", 150), "teeth"),
            (with("b", "claws", 99), "unfed_reload_percent"),
        ] {
            assert!(load(&bad, plain).unwrap_err().contains(why), "{bad}");
        }
        let with = &with("b", "claws", 150);
        for bad in [
            r#""movement":"hover""#,
            r#""movement":"foot","weapons":[["claws",1]]"#,
            r#""movement":"foot","digs_cm_s":10"#,
            r#""movement":"foot","can_build":true"#,
            r#""movement":"foot","charges_cm":100"#,
            r#""movement":"foot","steers":true"#,
            with,
        ] {
            assert!(load(with, bad).unwrap_err().contains("companion"), "{bad}");
        }
    }

    #[test]
    fn units_need_members_and_a_movement_class_that_exists() {
        let none = with_unit(r#""members":0,"movement":"foot""#);
        assert!(none.unwrap_err().contains("members"));
        let hover = with_unit(r#""members":1,"movement":"hover""#);
        assert!(hover.unwrap_err().contains("hover"));
    }
}
