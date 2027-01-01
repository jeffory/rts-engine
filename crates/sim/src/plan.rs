//! How a side is played by the computer: the numbers behind `Commander`. They
//! stand with the side in `data/sides.json`, and nothing in the code knows which
//! side it plays.

use crate::data::{UnitKind, UnitKindId};
use crate::structure::{StructureKind, StructureKindId};
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::Deserialize;

/// As it stands in the data.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct PlanDef {
    /// What it puts up, in this order. A kind can be there several times.
    builds: Vec<String>,
    /// How many of each kind of unit it wants, compared to the others.
    wants: BTreeMap<String, u32>,
    /// What it wants besides, once it has met somebody whom that is good against.
    answers: Vec<AnswerDef>,
    /// It builds near the points that it has, and not at its base.
    pub outposts: bool,
    /// How many units that can build it keeps while there is something to build.
    pub builders: usize,
    /// Those who can build repair its buildings while no enemy is at one of them.
    pub repairs: bool,
    /// Whoever has nothing to build digs a trench of this length where its new
    /// people wait. With 0 there is none.
    pub digs_at_home_m: i32,
    /// The same ahead of each of its points on its own side of the map.
    pub digs_at_points_m: i32,
    /// From so many fighting heads on it puts the next building first. Before
    /// that it trains whom it can, and builds with what is left.
    pub saves_with: usize,
    /// The same for a unit of which its side can only have so many at a time. Before
    /// that it trains somebody else.
    pub saves_for_few_with: usize,
    /// Before this it attacks no base, and takes only the points on its own side
    /// of the map.
    pub settles_s: u32,
    /// How many points it goes for at once.
    pub takers: usize,
    /// Once its enemies hold so many points, it settles no longer. With 0 it
    /// never minds.
    pub hurries_at: usize,
    /// So many units then go for a point together.
    pub hurries_with: usize,
    /// It goes for a point only with so many units for each enemy unit that it
    /// knows of there. With 0 it does not look.
    pub outnumbers: usize,
    /// It attacks with so many units, or with whoever is there after some time.
    pub strikes_with: usize,
    pub strikes_after_s: u32,
    /// It attacks no base before this, but can take points everywhere.
    pub strikes_from_s: u32,
    /// How much larger the next attack is for each group that was beaten off, and
    /// how much longer it can wait for that.
    pub grows_percent: usize,
    /// Into how many groups they split at most, each of which goes another way.
    pub columns: usize,
    /// No group has fewer units than this, so a small attack goes one way.
    pub column_units: usize,
    /// Nor fewer units than this who can take a point and do not walk ahead of the
    /// others. So no machine goes without people.
    pub column_people: usize,
    /// They gather on the way and attack at once, but none of them waits longer
    /// than this for the others. With 0 each goes straight on.
    pub gathers_s: u32,
    /// How many units it keeps back from that.
    pub keeps_home: usize,
    /// A group that has less than this left goes back, in percent.
    pub turns_back_percent: usize,
    /// Those of a group go as fast as the slowest of them.
    pub together: bool,
    /// How far away from an attack somebody can be and still come to help.
    pub calls_m: i32,
    /// No attack is larger than this. With 0 all go who can.
    pub strikes_most: usize,
    /// No attack comes sooner than this after the one before.
    pub strikes_apart_s: u32,
    /// It wants no more people than this. With 0 as many as its side can have.
    pub heads_most: usize,
    /// It gives orders no more often than this. With 0 that is every time it can.
    pub thinks_every_s: u32,
    /// From here on it digs tunnels, if its side can. With 0 it never does.
    pub tunnels_from_s: u32,
    /// How far from the enemy's base it opens one.
    pub tunnels_out_m: i32,
    /// What is different against a side, by the name of that.
    against: BTreeMap<String, ChangesDef>,
    /// How else the player can choose to have it played, by name. It has the last
    /// word, against everybody who has no such level there.
    levels: BTreeMap<String, ChangesDef>,
}

/// What of a plan is different against a side or on a level.
#[derive(Clone, Default, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangesDef {
    /// Against a side, instead of the usual level of that name.
    #[serde(default)]
    levels: BTreeMap<String, ChangesDef>,
    /// All that it wants then, and not only what is different. So it is with what it
    /// builds and with its answers.
    wants: Option<BTreeMap<String, u32>>,
    answers: Option<Vec<AnswerDef>>,
    builds: Option<Vec<String>>,
    calls_m: Option<i32>,
    digs_at_home_m: Option<i32>,
    digs_at_points_m: Option<i32>,
    settles_s: Option<u32>,
    hurries_at: Option<usize>,
    hurries_with: Option<usize>,
    outnumbers: Option<usize>,
    strikes_from_s: Option<u32>,
    takers: Option<usize>,
    strikes_with: Option<usize>,
    strikes_after_s: Option<u32>,
    strikes_most: Option<usize>,
    strikes_apart_s: Option<u32>,
    grows_percent: Option<usize>,
    keeps_home: Option<usize>,
    heads_most: Option<usize>,
    thinks_every_s: Option<u32>,
    tunnels_from_s: Option<u32>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AnswerDef {
    unit: String,
    /// How many of them, compared to the others in `wants`.
    share: u32,
    /// The units and structures of an enemy that call for it when it sees one.
    #[serde(default)]
    to: Vec<String>,
    /// From here on it wants them in any case.
    after_s: Option<u32>,
}

impl Default for PlanDef {
    fn default() -> PlanDef {
        PlanDef {
            builds: Vec::new(),
            wants: BTreeMap::new(),
            answers: Vec::new(),
            outposts: false,
            builders: 1,
            repairs: false,
            digs_at_home_m: 0,
            digs_at_points_m: 0,
            saves_with: 20,
            saves_for_few_with: 20,
            settles_s: 0,
            takers: 2,
            hurries_at: 0,
            hurries_with: 1,
            outnumbers: 0,
            strikes_with: 6,
            strikes_after_s: 180,
            strikes_from_s: 0,
            grows_percent: 0,
            columns: 1,
            column_units: 2,
            column_people: 0,
            gathers_s: 0,
            keeps_home: 0,
            turns_back_percent: 0,
            together: false,
            calls_m: 80,
            strikes_most: 0,
            strikes_apart_s: 0,
            heads_most: 0,
            thinks_every_s: 0,
            tunnels_from_s: 0,
            tunnels_out_m: 48,
            against: BTreeMap::new(),
            levels: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Plan {
    pub numbers: PlanDef,
    variants: Vec<Variant>,
}

/// What holds on one level, against one side or against all others.
#[derive(Clone, Debug)]
pub struct Variant {
    against: Option<String>,
    level: Option<String>,
    pub numbers: PlanDef,
    pub wants: Vec<(UnitKindId, u32)>,
    pub builds: Vec<StructureKindId>,
    pub answers: Vec<Answer>,
}

impl Plan {
    /// Nothing if it has no such level.
    pub fn against(&self, side: &str, level: Option<&str>) -> Option<&Variant> {
        let find = |against: Option<&str>| {
            let mut all = self.variants.iter();
            all.find(|v| v.against.as_deref() == against && v.level.as_deref() == level)
        };
        find(Some(side)).or_else(|| find(None))
    }

    pub fn has_level(&self, level: Option<&str>) -> bool {
        self.variants.iter().any(|v| v.level.as_deref() == level)
    }

    /// The sides against which it has other numbers.
    pub fn rivals(&self) -> impl Iterator<Item = &String> {
        self.variants.iter().filter_map(|v| v.against.as_ref())
    }
}

/// See `PlanDef::answers`.
#[derive(Clone, Debug)]
pub struct Answer {
    pub wants: (UnitKindId, u32),
    pub to_units: Vec<UnitKindId>,
    pub to_structures: Vec<StructureKindId>,
    pub after_s: Option<u32>,
}

fn find_wanted(units: &[UnitKind], name: &str, share: u32) -> Result<(UnitKindId, u32), String> {
    let at = units.iter().position(|u| u.name == name && share > 0);
    let at = at.map(|at| (at as UnitKindId, share));
    at.ok_or_else(|| format!("no unit called {name}, or it is not wanted"))
}

fn find_structure(structures: &[StructureKind], name: &str) -> Result<StructureKindId, String> {
    let at = structures.iter().position(|s| s.name == name);
    let at = at.map(|at| at as StructureKindId);
    at.ok_or_else(|| format!("no structure called {name}"))
}

impl PlanDef {
    fn with(&self, changes: &ChangesDef) -> PlanDef {
        PlanDef {
            wants: changes.wants.clone().unwrap_or_else(|| self.wants.clone()),
            answers: (changes.answers.clone()).unwrap_or_else(|| self.answers.clone()),
            builds: (changes.builds.clone()).unwrap_or_else(|| self.builds.clone()),
            calls_m: changes.calls_m.unwrap_or(self.calls_m),
            digs_at_home_m: changes.digs_at_home_m.unwrap_or(self.digs_at_home_m),
            digs_at_points_m: (changes.digs_at_points_m).unwrap_or(self.digs_at_points_m),
            settles_s: changes.settles_s.unwrap_or(self.settles_s),
            hurries_at: changes.hurries_at.unwrap_or(self.hurries_at),
            hurries_with: changes.hurries_with.unwrap_or(self.hurries_with),
            outnumbers: changes.outnumbers.unwrap_or(self.outnumbers),
            strikes_from_s: changes.strikes_from_s.unwrap_or(self.strikes_from_s),
            takers: changes.takers.unwrap_or(self.takers),
            strikes_with: changes.strikes_with.unwrap_or(self.strikes_with),
            strikes_after_s: changes.strikes_after_s.unwrap_or(self.strikes_after_s),
            strikes_most: changes.strikes_most.unwrap_or(self.strikes_most),
            strikes_apart_s: changes.strikes_apart_s.unwrap_or(self.strikes_apart_s),
            grows_percent: changes.grows_percent.unwrap_or(self.grows_percent),
            keeps_home: changes.keeps_home.unwrap_or(self.keeps_home),
            heads_most: changes.heads_most.unwrap_or(self.heads_most),
            thinks_every_s: changes.thinks_every_s.unwrap_or(self.thinks_every_s),
            tunnels_from_s: changes.tunnels_from_s.unwrap_or(self.tunnels_from_s),
            ..self.clone()
        }
    }

    fn variants(
        &self,
        units: &[UnitKind],
        structures: &[StructureKind],
    ) -> Result<Vec<Variant>, String> {
        let rivals = self
            .against
            .iter()
            .map(|(side, changes)| (Some(side), changes));
        let mut all = Vec::new();
        for (side, changes) in core::iter::once((None, &ChangesDef::default())).chain(rivals) {
            let usual = self.with(changes);
            for name in changes.levels.keys() {
                if !self.levels.contains_key(name) {
                    return Err(format!("no level called {name}, except against one side"));
                }
            }
            let levels = self.levels.iter().map(|(name, level)| {
                let level = changes.levels.get(name).unwrap_or(level);
                (Some(name.clone()), usual.with(level))
            });
            let levels = core::iter::once((None, usual.clone())).chain(levels);
            for (level, numbers) in levels {
                let wants = numbers.wants.iter();
                let wants = wants.map(|(name, &share)| find_wanted(units, name, share));
                all.push(Variant {
                    against: side.cloned(),
                    level,
                    wants: wants.collect::<Result<_, _>>()?,
                    builds: numbers.find_builds(structures)?,
                    answers: numbers.find_answers(units, structures)?,
                    numbers,
                });
            }
        }
        Ok(all)
    }

    fn find_builds(&self, structures: &[StructureKind]) -> Result<Vec<StructureKindId>, String> {
        let builds = self.builds.iter();
        builds
            .map(|name| find_structure(structures, name))
            .collect()
    }

    fn find_answers(
        &self,
        units: &[UnitKind],
        structures: &[StructureKind],
    ) -> Result<Vec<Answer>, String> {
        let answers = self.answers.iter().map(|answer| {
            let (mut to_units, mut to_structures) = (Vec::new(), Vec::new());
            for name in &answer.to {
                match units.iter().position(|u| u.name == *name) {
                    Some(at) => to_units.push(at as UnitKindId),
                    None => to_structures.push(find_structure(structures, name)?),
                }
            }
            Ok::<_, String>(Answer {
                wants: find_wanted(units, &answer.unit, answer.share)?,
                to_units,
                to_structures,
                after_s: answer.after_s,
            })
        });
        answers.collect()
    }

    pub fn find(self, units: &[UnitKind], structures: &[StructureKind]) -> Result<Plan, String> {
        Ok(Plan {
            variants: self.variants(units, structures)?,
            numbers: self,
        })
    }
}
