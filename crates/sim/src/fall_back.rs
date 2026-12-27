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
}

#[derive(Clone, Debug)]
pub struct FallBack {
    pub speed_percent: i32,
    pub avoid_percent: i32,
    pub from_edge: Fx,
    pub radius: Fx,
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
        Ok(FallBack {
            speed_percent: def.speed_percent,
            avoid_percent: def.avoid_percent,
            from_edge: Fx::from_cm(def.from_edge_cm),
            radius: Fx::from_cm(def.radius_cm),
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
        let with = |speed: i32, edge: i32| {
            load(&format!(
                r#","fall_back":{{"speed_percent":{speed},"avoid_percent":200,
                "from_edge_cm":{edge},"radius_cm":1600}}"#
            ))
        };
        assert_eq!(with(130, 2_000), Ok(Some(130)));
        assert!(with(99, 2_000).unwrap_err().contains("speed_percent"));
        assert!(with(130, 0).unwrap_err().contains("from_edge_cm"));
    }
}
