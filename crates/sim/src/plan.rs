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
    /// From so many fighting heads on it puts the next building first. Before
    /// that it trains whom it can, and builds with what is left.
    pub saves_with: usize,
    /// Before this it attacks no base, and takes only the points on its own side
    /// of the map.
    pub settles_s: u32,
    /// How many points it goes for at once.
    pub takers: usize,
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
            saves_with: 20,
            settles_s: 0,
            takers: 2,
            strikes_with: 6,
            strikes_after_s: 180,
            strikes_from_s: 0,
            grows_percent: 0,
            columns: 1,
            column_units: 2,
            gathers_s: 0,
            keeps_home: 0,
            turns_back_percent: 0,
            together: false,
            calls_m: 80,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Plan {
    pub builds: Vec<StructureKindId>,
    pub wants: Vec<(UnitKindId, u32)>,
    pub answers: Vec<Answer>,
    pub numbers: PlanDef,
}

/// See `PlanDef::answers`.
#[derive(Clone, Debug)]
pub struct Answer {
    pub wants: (UnitKindId, u32),
    pub to_units: Vec<UnitKindId>,
    pub to_structures: Vec<StructureKindId>,
    pub after_s: Option<u32>,
}

impl PlanDef {
    pub fn find(self, units: &[UnitKind], structures: &[StructureKind]) -> Result<Plan, String> {
        let find_structure = |name: &String| {
            let at = structures.iter().position(|s| s.name == *name);
            let at = at.map(|at| at as StructureKindId);
            at.ok_or_else(|| format!("no structure called {name}"))
        };
        let builds = self.builds.iter().map(find_structure);
        let find_wanted = |name: &String, share: u32| {
            let at = units.iter().position(|u| u.name == *name && share > 0);
            let at = at.map(|at| (at as UnitKindId, share));
            at.ok_or_else(|| format!("no unit called {name}, or it is not wanted"))
        };
        let wants = self
            .wants
            .iter()
            .map(|(name, &share)| find_wanted(name, share));
        let answers = self.answers.iter().map(|answer| {
            let (mut to_units, mut to_structures) = (Vec::new(), Vec::new());
            for name in &answer.to {
                match units.iter().position(|u| u.name == *name) {
                    Some(at) => to_units.push(at as UnitKindId),
                    None => to_structures.push(find_structure(name)?),
                }
            }
            Ok::<_, String>(Answer {
                wants: find_wanted(&answer.unit, answer.share)?,
                to_units,
                to_structures,
                after_s: answer.after_s,
            })
        });
        Ok(Plan {
            builds: builds.collect::<Result<_, _>>()?,
            wants: wants.collect::<Result<_, _>>()?,
            answers: answers.collect::<Result<_, _>>()?,
            numbers: self,
        })
    }
}
