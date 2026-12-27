//! How units fall back: how fast, how far round the enemy, and to where.

use crate::fx::Fx;
use alloc::string::String;
use serde::Deserialize;

/// Read from `data/fall_back.json`.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FallBackDef {
    /// How fast those on foot run, compared to their usual speed.
    speed_percent: i32,
    /// How much longer the way may be made to stay out of sight of one enemy. With
    /// 100 a metre in sight of one is as bad as two out of sight.
    avoid_percent: i32,
    /// How far from the edge of the map the place is that they go to, and how big
    /// it is.
    from_edge_cm: i32,
    radius_cm: i32,
    refill: RefillDef,
}

/// How new people come to those who are there.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RefillDef {
    /// How many can come to one side in a battle, companions included.
    most: u32,
    /// How long one takes, and what goes along with people.
    person_s: u32,
    companion_s: u32,
    /// How much health the wounded get back in a second.
    heals_s: i32,
    /// Nobody comes until so long after the last shot at them, nor with a known
    /// enemy this close to the place.
    quiet_s: u32,
    clear_cm: i32,
}

#[derive(Clone, Debug)]
pub struct FallBack {
    pub speed_percent: i32,
    pub avoid_percent: i32,
    pub from_edge: Fx,
    pub radius: Fx,
    pub refill: Refill,
}

/// Times are in ticks.
#[derive(Clone, Debug)]
pub struct Refill {
    pub most: u32,
    pub person: u32,
    pub companion: u32,
    /// In a second.
    pub heals: i32,
    pub quiet: u32,
    pub clear: Fx,
}

impl FallBack {
    pub(crate) fn new(def: FallBackDef) -> Result<FallBack, String> {
        let sound = (100..=200).contains(&def.speed_percent)
            && (0..=400).contains(&def.avoid_percent)
            && (500..=10_000).contains(&def.from_edge_cm)
            && (500..=5_000).contains(&def.radius_cm);
        if !sound {
            return Err(
                "fall_back data: speed_percent must be 100 to 200, avoid_percent 0 to 400, from_edge_cm 500 to 10000 and radius_cm 500 to 5000"
                    .into(),
            );
        }
        let RefillDef {
            most,
            person_s,
            companion_s,
            heals_s,
            quiet_s,
            clear_cm,
        } = def.refill;
        let times = [person_s, companion_s, quiet_s];
        if most > 1_000
            || times.iter().any(|s| !(1..=600).contains(s))
            || !(0..=1_000).contains(&heals_s)
            || !(0..=20_000).contains(&clear_cm)
        {
            return Err(
                "fall_back data: refill must have at most 1000 people, times of 1 to 600 s, heals_s 0 to 1000 and clear_cm 0 to 20000"
                    .into(),
            );
        }
        let second = crate::TICK_RATE as u32;
        Ok(FallBack {
            speed_percent: def.speed_percent,
            avoid_percent: def.avoid_percent,
            from_edge: Fx::from_cm(def.from_edge_cm),
            radius: Fx::from_cm(def.radius_cm),
            refill: Refill {
                most,
                person: person_s * second,
                companion: companion_s * second,
                heals: heals_s,
                quiet: quiet_s * second,
                clear: Fx::from_cm(clear_cm),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::data::GameData;
    use alloc::format;
    use alloc::string::String;

    fn load(rules: &str) -> Result<Option<i32>, String> {
        let files = format!(r#"{{"units":{{}},"movement":{{}}{rules}}}"#);
        let data = GameData::from_json(&files)?;
        Ok(data.fall_back().map(|rules| rules.speed_percent))
    }

    #[test]
    fn without_the_data_nobody_can_fall_back() {
        assert_eq!(load(""), Ok(None));
    }

    #[test]
    fn numbers_that_make_no_sense_are_refused() {
        let with = |speed: i32, edge: i32, person: i32| {
            load(&format!(
                r#","fall_back":{{"speed_percent":{speed},"avoid_percent":200,
                "from_edge_cm":{edge},"radius_cm":1600,"refill":{{"most":24,
                "person_s":{person},"companion_s":15,"heals_s":5,"quiet_s":5,
                "clear_cm":4000}}}}"#
            ))
        };
        assert_eq!(with(130, 2_000, 8), Ok(Some(130)));
        assert!(with(99, 2_000, 8).unwrap_err().contains("speed_percent"));
        assert!(with(130, 0, 8).unwrap_err().contains("from_edge_cm"));
        assert!(with(130, 2_000, 0).unwrap_err().contains("refill"));
    }
}
