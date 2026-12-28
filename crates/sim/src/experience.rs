//! What units learn by fighting: how long it takes, and what they get for it.

use crate::TICK_RATE;
use crate::hash::Unhashed;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LessonsDef {
    /// A fight lasts for so long after the last shot.
    lull_s: u32,
    /// The lowest first. Everybody begins below it.
    levels: Vec<LevelDef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LevelDef {
    /// What the player reads.
    name: String,
    /// Seconds in fights, all together.
    after_s: u32,
    /// How often they hit, compared to those without any level.
    hit_percent: i32,
}

/// Times are in ticks.
#[derive(Clone, Default, Debug)]
pub struct Lessons {
    pub lull: u32,
    pub levels: Vec<Level>,
}

#[derive(Clone, Debug)]
pub struct Level {
    pub name: String,
    pub after: u32,
    pub hit_percent: i32,
}

impl Lessons {
    pub(crate) fn new(def: LessonsDef) -> Result<Lessons, String> {
        const HOUR_S: u32 = 3_600;
        for level in &def.levels {
            if !(1..=HOUR_S).contains(&level.after_s) || !(100..=400).contains(&level.hit_percent) {
                return Err(format!(
                    "experience data: {}: after_s must be 1 to {HOUR_S}, and hit_percent 100 to 400",
                    level.name
                ));
            }
        }
        if !def.levels.is_sorted_by(|a, b| a.after_s < b.after_s) {
            return Err("experience data: each level has to take longer than the last".into());
        }
        // The page is told a level in 8 bits.
        if def.levels.len() > usize::from(u8::MAX) || !(1..=60).contains(&def.lull_s) {
            return Err("experience data: at most 255 levels, and lull_s must be 1 to 60".into());
        }
        let ticks = |seconds: u32| seconds * TICK_RATE as u32;
        let levels = def.levels.into_iter().map(|level| Level {
            name: level.name,
            after: ticks(level.after_s),
            hit_percent: level.hit_percent,
        });
        Ok(Lessons {
            lull: ticks(def.lull_s),
            levels: levels.collect(),
        })
    }
}

/// What a whole side learns, instead of its units.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TogetherDef {
    /// Nobody adds more seconds in fights than this.
    most_s: u32,
    /// The lowest first.
    levels: Vec<StepDef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StepDef {
    name: String,
    /// Seconds in fights of all its units together, also of the dead.
    after_s: u32,
    /// So many of the hits on them do nothing. With less harm by each hit instead,
    /// a creature that dies of two would suddenly need three.
    #[serde(default)]
    shrugs_off_percent: u32,
    /// How often they hit, compared to before.
    #[serde(default = "whole")]
    hit_percent: i32,
}

fn whole() -> i32 {
    100
}

/// Times are in ticks.
#[derive(Clone, Hash, Debug)]
pub struct Together {
    pub most: u32,
    pub levels: Vec<Step>,
}

#[derive(Clone, Hash, Debug)]
pub struct Step {
    pub name: Unhashed<String>,
    pub after: u32,
    pub shrugs_off_percent: u32,
    pub hit_percent: i32,
}

impl Together {
    pub(crate) fn new(def: TogetherDef) -> Result<Together, String> {
        const MOST_S: u32 = 100_000;
        for level in &def.levels {
            let sound = (1..=MOST_S).contains(&level.after_s)
                && level.shrugs_off_percent <= 90
                && (100..=400).contains(&level.hit_percent);
            if !sound {
                return Err(format!(
                    "{}: after_s must be 1 to {MOST_S}, shrugs_off_percent 0 to 90 and hit_percent 100 to 400",
                    level.name
                ));
            }
        }
        if !def.levels.is_sorted_by(|a, b| a.after_s < b.after_s) {
            return Err("each level has to take longer than the last".into());
        }
        if def.levels.len() > usize::from(u8::MAX) || !(1..=3_600).contains(&def.most_s) {
            return Err("at most 255 levels, and most_s must be 1 to 3600".into());
        }
        let ticks = |seconds: u32| seconds * TICK_RATE as u32;
        let levels = def.levels.into_iter().map(|level| Step {
            name: Unhashed(level.name),
            after: ticks(level.after_s),
            shrugs_off_percent: level.shrugs_off_percent,
            hit_percent: level.hit_percent,
        });
        Ok(Together {
            most: ticks(def.most_s),
            levels: levels.collect(),
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::data::GameData;
    use alloc::format;
    use alloc::string::String;
    use alloc::vec::Vec;

    fn load(lessons: &str) -> Result<Vec<(String, u32, i32)>, String> {
        let files = format!(r#"{{"units":{{}},"movement":{{}}{lessons}}}"#);
        let data = GameData::from_json(&files)?;
        let levels = data.lessons().levels.iter();
        Ok(levels
            .map(|l| (l.name.clone(), l.after, l.hit_percent))
            .collect())
    }

    #[test]
    fn without_the_data_there_are_no_levels() {
        assert_eq!(load(""), Ok(Vec::new()));
    }

    #[test]
    fn each_level_takes_longer_and_none_makes_them_worse() {
        let levels = |all: &str| load(&format!(r#","experience":{{"lull_s":5,"levels":[{all}]}}"#));
        let level = |name: &str, after: u32, hit: i32| {
            format!(r#"{{"name":"{name}","after_s":{after},"hit_percent":{hit}}}"#)
        };
        let (a, b) = (level("A", 10, 110), level("B", 30, 120));
        let good = levels(&format!("{a},{b}")).unwrap();
        assert_eq!(good, [("A".into(), 200, 110), ("B".into(), 600, 120)]);
        for (bad, why) in [
            (format!("{b},{a}"), "longer"),
            (format!("{a},{a}"), "longer"),
            (level("C", 0, 110), "C: after_s"),
            (level("C", 10, 99), "C: after_s"),
        ] {
            assert!(levels(&bad).unwrap_err().contains(why), "{bad}");
        }
        let endless = r#","experience":{"lull_s":0,"levels":[]}"#;
        assert!(load(endless).unwrap_err().contains("lull_s"));
    }
}
