//! The sides that can meet in a match: what each starts with, what it can build
//! and train, and what it pays for that. They come from `data/sides.json`, and
//! what is the same for all from `data/skirmish.json`. Outside a match nothing
//! here counts.

use crate::TICK_RATE;
use crate::data::{UnitKind, UnitKindId};
use crate::experience::{Together, TogetherDef};
use crate::hash::{Added, Unhashed, state_hash};
use crate::plan::{Plan, PlanDef};
use crate::structure::{StructureKind, StructureKindId};
use crate::world::MOST_OF_A_KIND;
use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::Deserialize;

/// Nothing costs more, and nobody starts with more or gets more in a minute.
const MOST_SUPPLIES: i32 = 100_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SideDef {
    /// For whoever chooses a side. Changes no battle.
    #[serde(default)]
    about: String,
    /// How it gets stronger, as a part of a sentence that tells a player what to do.
    #[serde(default)]
    grows: String,
    /// The structure it stands and falls with.
    main: String,
    /// What it has at the start, and what it gets every minute without holding
    /// any points.
    supplies: i32,
    income: i32,
    /// How many people, vehicles and drones it can have at once.
    most_heads: u16,
    /// The units at the start, one after the other.
    #[serde(default)]
    starts_with: Vec<String>,
    /// What its builders can put up, and the price.
    #[serde(default)]
    builds: BTreeMap<String, i32>,
    /// What can be trained in which structure.
    #[serde(default)]
    trains: BTreeMap<String, Vec<CourseDef>>,
    /// What has to stand before it can begin a structure or train a unit: finished
    /// structures of its own, and how many of each.
    #[serde(default)]
    needs: BTreeMap<String, BTreeMap<String, usize>>,
    /// Without this only its units learn, those that do.
    learns_together: Option<TogetherDef>,
    /// How the computer plays it.
    #[serde(default)]
    plan: PlanDef,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CourseDef {
    unit: String,
    supplies: i32,
    seconds: u32,
    /// How many units come out at once for that price.
    #[serde(default = "one")]
    count: u16,
    /// How many of these units a player can have at a time, with those that wait to be
    /// trained. Without it, as many as there is room for.
    most: Option<u16>,
}

fn one() -> u16 {
    1
}

#[derive(Clone, Hash, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rules {
    /// How long somebody has to have a point to themselves to take it.
    pub take_s: u32,
    /// How close to the middle of it they have to be.
    pub radius_cm: i32,
    /// What a point brings every minute, if a scenario does not say.
    pub income: i32,
    /// How much can wait in one structure to be trained.
    pub most_queued: usize,
}

impl Default for Rules {
    fn default() -> Rules {
        Rules {
            take_s: 10,
            radius_cm: 1_000,
            income: 30,
            most_queued: 5,
        }
    }
}

#[derive(Clone, Hash, Debug)]
pub struct Side {
    pub name: String,
    pub about: Unhashed<String>,
    pub grows: Unhashed<String>,
    pub main: StructureKindId,
    pub supplies: i32,
    pub income: i32,
    pub most_heads: usize,
    pub starts_with: Vec<UnitKindId>,
    builds: Vec<(StructureKindId, i32)>,
    trains: Vec<(StructureKindId, Vec<Course>)>,
    /// A match in which nobody was refused anything for this is the same without it.
    needs: Unhashed<Vec<(Goal, Vec<Need>)>>,
    pub learns: Added<Together>,
    /// Its orders are what counts, and not why it gives them.
    pub plan: Unhashed<Plan>,
}

/// Something that a side can build or train.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Goal {
    Structure(StructureKindId),
    Unit(UnitKindId),
}

/// So many finished structures of a kind.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Need {
    pub kind: StructureKindId,
    pub count: usize,
}

/// Something that can be trained somewhere.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Course {
    pub unit: UnitKindId,
    pub supplies: i32,
    pub ticks: u32,
    pub count: u16,
    pub most: Unhashed<Option<u16>>,
}

impl Side {
    /// What it pays for a structure, if it can build that at all.
    pub fn price_of(&self, kind: StructureKindId) -> Option<i32> {
        let found = self.builds.iter().find(|(built, _)| *built == kind);
        found.map(|&(_, price)| price)
    }

    pub fn builds(&self) -> &[(StructureKindId, i32)] {
        &self.builds
    }

    /// What can be trained in a structure, in the order of the data.
    pub fn trained_in(&self, kind: StructureKindId) -> &[Course] {
        let found = self.trains.iter().find(|(built, _)| *built == kind);
        found.map_or(&[], |(_, courses)| courses)
    }

    pub fn trains(&self) -> &[(StructureKindId, Vec<Course>)] {
        &self.trains
    }

    /// What has to stand before it can begin this.
    pub fn needs_of(&self, goal: Goal) -> &[Need] {
        let found = self.needs.0.iter().find(|(wanted, _)| *wanted == goal);
        found.map_or(&[], |(_, needs)| needs)
    }

    /// Whether it can train this anywhere.
    pub fn has(&self, unit: UnitKindId) -> bool {
        let mut courses = self.trains.iter().flat_map(|(_, courses)| courses);
        courses.any(|course| course.unit == unit)
    }
}

/// All of that together.
#[derive(Clone, Debug, Default)]
pub struct Sides {
    pub all: Vec<Side>,
    pub rules: Rules,
}

impl Sides {
    pub fn new(
        sides: BTreeMap<String, SideDef>,
        rules: Option<Rules>,
        units: &[UnitKind],
        structures: &[StructureKind],
    ) -> Result<Sides, String> {
        let rules = rules.unwrap_or_default();
        let sound = (1..=600).contains(&rules.take_s)
            && (200..=5_000).contains(&rules.radius_cm)
            && (0..=MOST_SUPPLIES).contains(&rules.income)
            && (1..=20).contains(&rules.most_queued);
        if !sound {
            return Err(String::from("skirmish data: out of range"));
        }
        let all = sides
            .into_iter()
            .map(|(name, def)| Side::new(name, def, units, structures));
        let all: Vec<Side> = all.collect::<Result<_, _>>()?;
        for side in &all {
            let mut rivals = side.plan.0.rivals();
            if let Some(unknown) = rivals.find(|&rival| all.iter().all(|s| s.name != *rival)) {
                return Err(format!(
                    "sides data: {}: plays against {unknown}, and there is no such side",
                    side.name
                ));
            }
        }
        Ok(Sides { all, rules })
    }

    /// Whether some side can have both of these.
    pub fn are_together(&self, one: UnitKindId, other: UnitKindId) -> bool {
        self.all.iter().any(|side| side.has(one) && side.has(other))
    }

    /// Stands for all of the data that only a match uses. That is not hashed by
    /// itself, so that other battles do not change with it.
    pub fn stamp(&self, units: &[UnitKind], structures: &[StructureKind]) -> u64 {
        let takes: Vec<bool> = units.iter().map(|kind| kind.takes_points.0).collect();
        let sees: Vec<i32> = structures.iter().map(|kind| kind.sees.0).collect();
        state_hash(&(&self.all, &self.rules, takes, sees))
    }
}

impl Side {
    fn new(
        name: String,
        def: SideDef,
        units: &[UnitKind],
        structures: &[StructureKind],
    ) -> Result<Side, String> {
        let problem = |what: String| format!("sides data: {name}: {what}");
        let find_structure = |wanted: &str| {
            let at = structures.iter().position(|s| s.name == wanted);
            let at = at.map(|at| at as StructureKindId);
            at.ok_or_else(|| problem(format!("no structure called {wanted}")))
        };
        let find_unit = |wanted: &str| {
            let at = units.iter().position(|u| u.name == wanted);
            let at = at.map(|at| at as UnitKindId);
            at.ok_or_else(|| problem(format!("no unit called {wanted}")))
        };
        let is_price = |price: i32| (0..=MOST_SUPPLIES).contains(&price);
        if !is_price(def.supplies) || !is_price(def.income) || def.most_heads == 0 {
            return Err(problem(String::from("out of range")));
        }
        let mut builds = Vec::new();
        for (built, &price) in &def.builds {
            if !is_price(price) {
                return Err(problem(format!("{built}: out of range")));
            }
            builds.push((find_structure(built)?, price));
        }
        let mut trains = Vec::new();
        for (built, courses) in &def.trains {
            let mut there = Vec::new();
            for course in courses {
                let unit = find_unit(&course.unit)?;
                let heads = units[usize::from(unit)].heads() * usize::from(course.count);
                let sound = is_price(course.supplies)
                    && (1..=3_600).contains(&course.seconds)
                    && (1..=usize::from(def.most_heads)).contains(&heads)
                    && course.most.is_none_or(|most| most >= course.count);
                if !sound {
                    return Err(problem(format!("{}: out of range", course.unit)));
                }
                there.push(Course {
                    unit,
                    supplies: course.supplies,
                    ticks: course.seconds * TICK_RATE as u32,
                    count: course.count,
                    most: Unhashed(course.most),
                });
            }
            trains.push((find_structure(built)?, there));
        }
        let starts_with = def.starts_with.iter().map(|unit| find_unit(unit));
        let learns = def.learns_together.map(Together::new).transpose();
        let mut needs = Vec::new();
        for (wanted, first) in &def.needs {
            let goal = match find_unit(wanted) {
                Ok(unit) => Goal::Unit(unit),
                Err(_) => Goal::Structure(
                    find_structure(wanted)
                        .map_err(|_| problem(format!("no unit or structure called {wanted}")))?,
                ),
            };
            let has = match goal {
                Goal::Structure(_) => def.builds.contains_key(wanted),
                Goal::Unit(_) => def.trains.values().flatten().any(|c| c.unit == *wanted),
            };
            if !has {
                return Err(problem(format!(
                    "it cannot have {wanted}, which needs others"
                )));
            }
            let mut all = Vec::new();
            for (name, &count) in first {
                let kind = find_structure(name)?;
                if !def.builds.contains_key(name) {
                    return Err(problem(format!(
                        "{wanted} needs {name}, which it cannot build"
                    )));
                }
                if !(1..=MOST_OF_A_KIND).contains(&count) {
                    return Err(problem(format!("{wanted} needs {count} of {name}")));
                }
                all.push(Need { kind, count });
            }
            needs.push((goal, all));
        }
        if let Some(kind) = never_met(&needs) {
            let name = &structures[usize::from(kind)].name;
            return Err(problem(format!("{name} can only be had once it is there")));
        }
        Ok(Side {
            main: find_structure(&def.main)?,
            supplies: def.supplies,
            income: def.income,
            most_heads: def.most_heads.into(),
            starts_with: starts_with.collect::<Result<_, _>>()?,
            builds,
            trains,
            needs: Unhashed(needs),
            learns: Added(learns.map_err(problem)?),
            about: Unhashed(def.about),
            grows: Unhashed(def.grows),
            plan: Unhashed(def.plan.find(units, structures).map_err(problem)?),
            name,
        })
    }
}

/// A structure that needs itself, or something that does.
fn never_met(needs: &[(Goal, Vec<Need>)]) -> Option<StructureKindId> {
    let structures = needs.iter().filter_map(|(goal, needs)| match goal {
        Goal::Structure(kind) => Some((*kind, needs)),
        Goal::Unit(_) => None,
    });
    let mut left: Vec<(StructureKindId, &Vec<Need>)> = structures.collect();
    // Whatever needs none of those that are left can be had.
    loop {
        let waits = |needs: &[Need]| {
            let mut needs = needs.iter();
            needs.any(|need| left.iter().any(|(kind, _)| *kind == need.kind))
        };
        let still: Vec<_> = left.iter().copied().filter(|(_, n)| waits(n)).collect();
        if still.len() == left.len() {
            return left.first().map(|&(kind, _)| kind);
        }
        left = still;
    }
}

#[cfg(test)]
mod tests {
    use super::Goal;
    use crate::TICK_RATE;
    use crate::armour::Side;
    use crate::data::GameData;
    use crate::hash::state_hash;
    use crate::scenario::Scenario;
    use crate::testing::SHIPPED;
    use crate::testing::matches::{DATA, data_with, needy};
    use alloc::vec::Vec;

    #[test]
    fn a_side_says_what_it_builds_and_trains_and_for_how_much() {
        let data = GameData::from_json(&data_with("")).unwrap();
        let side = data.side("diggers").unwrap();
        let [keep, shed] = ["keep", "shed"].map(|name| data.find_structure(name).unwrap());
        assert_eq!(side.main, keep);
        assert_eq!(side.price_of(shed), Some(40));
        assert_eq!(side.price_of(keep), None);
        let [squad, tank] = side.trained_in(shed) else {
            panic!("not two: {:?}", side.trained_in(shed));
        };
        assert_eq!(data.unit(squad.unit).name, "squad");
        assert_eq!((squad.supplies, squad.ticks), (30, 5 * TICK_RATE as u32));
        assert_eq!(data.unit(tank.unit).name, "tank");
        assert!(
            side.trained_in(data.find_structure("hut").unwrap())
                .is_empty()
        );
        assert!(data.side("nobody").is_none());
    }

    #[test]
    fn what_a_side_needs_has_to_exist() {
        for (wrong, right) in [
            (r#""main": "castle""#, r#""main": "keep""#),
            (r#""builds": { "castle": 40"#, r#""builds": { "shed": 40"#),
            (r#"{ "unit": "dragon","#, r#"{ "unit": "tank","#),
            (
                r#""starts_with": ["dragon""#,
                r#""starts_with": ["sappers""#,
            ),
        ] {
            assert!(DATA.contains(right), "{right}");
            let bad = data_with("").replacen(right, wrong, 1);
            let error = GameData::from_json(&bad).map(|_| ()).unwrap_err();
            assert!(
                error.contains("diggers") || error.contains("pack"),
                "{error}"
            );
            assert!(
                error.contains("castle") || error.contains("dragon"),
                "{error}"
            );
        }
    }

    #[test]
    fn a_side_says_what_has_to_stand_before_it_can_have_something() {
        let data = needy(r#"{ "hut": { "shed": 1 }, "tank": { "shed": 2, "hut": 1 } }"#);
        let data = GameData::from_json(&data).unwrap();
        let side = data.side("diggers").unwrap();
        let [hut, shed] = ["hut", "shed"].map(|name| data.find_structure(name).unwrap());
        let [squad, tank] = ["squad", "tank"].map(|name| data.find_unit(name).unwrap());
        let needs = |goal| {
            let needs = side.needs_of(goal).iter();
            needs
                .map(|need| (need.kind, need.count))
                .collect::<Vec<_>>()
        };
        assert_eq!(needs(Goal::Structure(hut)), [(shed, 1)]);
        let mut both = [(hut, 1), (shed, 2)];
        both.sort_unstable();
        assert_eq!(needs(Goal::Unit(tank)), both);
        assert!(needs(Goal::Structure(shed)).is_empty() && needs(Goal::Unit(squad)).is_empty());
    }

    #[test]
    fn needs_that_nobody_can_ever_meet_are_refused() {
        for (needs, says) in [
            (r#"{ "castle": { "shed": 1 } }"#, "castle"),
            (r#"{ "hut": { "castle": 1 } }"#, "castle"),
            // They exist, but this side cannot have them.
            (r#"{ "burrow": { "shed": 1 } }"#, "burrow"),
            (r#"{ "beasts": { "shed": 1 } }"#, "beasts"),
            (r#"{ "hut": { "burrow": 1 } }"#, "burrow"),
            (r#"{ "hut": { "keep": 1 } }"#, "keep"),
            (r#"{ "hut": { "squad": 1 } }"#, "squad"),
            (r#"{ "hut": { "shed": 0 } }"#, "0"),
            (r#"{ "tank": { "shed": 13 } }"#, "13"),
            (r#"{ "shed": { "shed": 1 } }"#, "shed"),
            (r#"{ "shed": { "hut": 1 }, "hut": { "shed": 1 } }"#, "hut"),
        ] {
            let error = GameData::from_json(&needy(needs)).map(|_| ());
            let error = error.expect_err(needs);
            assert!(
                error.contains("diggers") && error.contains(says),
                "{needs}: {error}"
            );
        }
    }

    #[test]
    fn what_a_side_needs_changes_no_match_by_itself() {
        let [without, with] = ["{}", r#"{ "hut": { "shed": 1 } }"#]
            .map(|needs| GameData::from_json(&needy(needs)).unwrap());
        assert_eq!(without.match_stamp(), with.match_stamp());
    }

    /// Or it would be out of the match once it has lost all of them.
    #[test]
    fn whoever_builds_for_a_shipped_side_needs_nothing_first() {
        let data = GameData::from_json(SHIPPED).unwrap();
        for side in &data.sides().all {
            let at_home = side.trained_in(side.main).iter().map(|course| course.unit);
            let mut builders = at_home.filter(|&unit| data.unit(unit).can_build);
            assert!(
                builders.any(|unit| side.needs_of(Goal::Unit(unit)).is_empty()),
                "{}",
                side.name
            );
        }
    }

    #[test]
    fn every_shipped_side_can_build_train_and_win() {
        let data = GameData::from_json(SHIPPED).unwrap();
        for side in &data.sides().all {
            let trained: Vec<_> = side.trains().iter().flat_map(|(_, all)| all).collect();
            let kinds = trained.iter().map(|course| data.unit(course.unit));
            assert!(kinds.clone().any(|kind| kind.can_build), "{}", side.name);
            assert!(
                kinds.clone().any(|kind| kind.takes_points.0),
                "{}",
                side.name
            );
            // Whatever trains somebody can be had, and from the start there is a way.
            assert!(!side.trained_in(side.main).is_empty(), "{}", side.name);
            for (there, _) in side.trains() {
                let built = *there == side.main || side.price_of(*there).is_some();
                assert!(built, "{}: {}", side.name, data.structure(*there).name);
            }
            for other in &data.sides().all {
                let walls = data.structure(other.main).armour;
                let breaks = |w: &u8| data.weapon(*w).effect_on_walls(walls) > 0;
                let mut armed = kinds.clone();
                assert!(
                    armed.any(|kind| kind.weapons.iter().any(breaks)),
                    "{}",
                    side.name
                );
            }
        }
    }

    #[test]
    fn no_shipped_main_building_stops_what_is_made_to_open_it() {
        let data = GameData::from_json(SHIPPED).unwrap();
        for side in &data.sides().all {
            let main = data.structure(side.main);
            let gun = main.gun.0.as_ref().expect("each of them shoots");
            let gun = data.weapon(gun.weapon);
            for kind in ["heavy_vehicle", "breaker", "roadheader"] {
                let armour = data.unit(data.find_unit(kind).unwrap()).armour;
                assert_eq!(armour.harm(gun, Side::Front), 0, "{}: {kind}", main.name);
            }
        }
    }

    #[test]
    fn the_shipped_match_has_room_for_everything_on_its_map() {
        let data = GameData::from_json(SHIPPED).unwrap();
        let text = include_str!("../../../scenarios/match-swarm.json");
        let world = Scenario::from_json(text).unwrap().build(&data, 1).unwrap();
        let now = world.skirmish().unwrap();
        assert!((5..=7).contains(&now.points().len()));
        for unit in world.units() {
            let open = world.open_to(&[unit.id]);
            for point in now.points() {
                let [x, z] = point.at.to_cm().map(|cm| cm as usize / 100);
                let cell = z * world.terrain().size() + x;
                let kind = &world.data().unit(unit.kind).name;
                assert!(
                    open[cell / 32] >> (cell % 32) & 1 == 1,
                    "{kind} to {x}, {z}"
                );
            }
        }
        for camp in now.camps() {
            let wanted = &world.side_of(camp.player).unwrap().starts_with;
            let there = world.units().iter().filter(|u| u.owner == camp.player);
            assert_eq!(there.count(), wanted.len());
        }
    }

    #[test]
    fn without_a_match_the_sides_are_not_part_of_the_state() {
        let plain = GameData::from_json(&data_with("")).unwrap();
        let dearer = data_with("").replacen(r#""shed": 40"#, r#""shed": 41"#, 1);
        let dearer = GameData::from_json(&dearer).unwrap();
        assert_eq!(state_hash(&plain), state_hash(&dearer));
        assert_ne!(plain.match_stamp(), dearer.match_stamp());
    }
}
