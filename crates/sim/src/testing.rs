//! Unit data for tests, so that balancing the real units breaks none of them.

pub const DATA: &str = r#"{
    "units": {
        "squad": {
            "members": 4, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150
        },
        "sappers": {
            "members": 4, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "digs_cm_s": 40
        },
        "tank": {
            "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 500,
            "accel_cm_s2": 300, "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600
        },
        "truck": {
            "members": 1, "movement": "wheels", "steers": true, "speed_cm_s": 1000,
            "accel_cm_s2": 700, "turn_deg_s": 150, "radius_cm": 150, "spacing_cm": 400
        }
    },
    "movement": {
        "foot": {
            "max_step_cm": 110, "climb_step_cm": 260, "climb_cost_cm": 220,
            "trench_speed_percent": 85, "clearance_m": 0
        },
        "tracks": {
            "max_step_cm": 105, "climb_step_cm": 260, "climb_cost_cm": 300,
            "trench_speed_percent": 25, "clearance_m": 1
        },
        "wheels": {
            "max_step_cm": 65, "climb_step_cm": 0, "climb_cost_cm": 0,
            "trench_speed_percent": 100, "clearance_m": 1
        }
    }
}"#;
