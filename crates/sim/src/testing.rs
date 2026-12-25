//! Unit data for tests, so that balancing the real units breaks none of them.

pub const DATA: &str = r#"{
    "units": {
        "squad": {
            "members": 4, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["rifle", 4]]
        },
        "sappers": {
            "members": 4, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["rifle", 4]], "digs_cm_s": 40
        },
        "gunners": {
            "members": 3, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["heavy_gun", 1], ["rifle", 2]]
        },
        "mortars": {
            "members": 2, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["mortar", 1]]
        },
        "tank": {
            "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 500,
            "accel_cm_s2": 300, "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600,
            "health": 900, "armour": 45, "eyes_cm": 220, "weapons": [["cannon", 1]]
        },
        "truck": {
            "members": 1, "movement": "wheels", "steers": true, "speed_cm_s": 1000,
            "accel_cm_s2": 700, "turn_deg_s": 150, "radius_cm": 150, "spacing_cm": 400
        }
    },
    "weapons": {
        "rifle": {
            "range_cm": 5000, "near_percent": 60, "far_percent": 20, "reload_ms": 1500,
            "damage": 30, "penetration": 8, "suppression": 20, "moving_percent": 40
        },
        "heavy_gun": {
            "range_cm": 6000, "near_percent": 35, "far_percent": 10, "burst": 12,
            "burst_gap_ms": 100, "reload_ms": 1000, "damage": 25, "penetration": 14,
            "suppression": 40, "suppression_radius_cm": 600, "setup_ms": 2000, "arc_deg": 90
        },
        "cannon": {
            "range_cm": 6000, "near_percent": 80, "far_percent": 50, "reload_ms": 4000,
            "damage": 130, "penetration": 80, "suppression": 200, "moving_percent": 50,
            "blast": {
                "radius_cm": 300, "crater_radius_cm": 180, "crater_depth_cm": 50,
                "cover_percent": 60
            }
        },
        "mortar": {
            "range_cm": 10000, "min_range_cm": 2000, "near_percent": 100, "far_percent": 100,
            "reload_ms": 4000, "damage": 110, "penetration": 25, "suppression": 250,
            "suppression_radius_cm": 700, "setup_ms": 2000,
            "blast": {
                "radius_cm": 400, "crater_radius_cm": 240, "crater_depth_cm": 80,
                "cover_percent": 50
            },
            "lob": { "shell_cm_s": 3500, "scatter_cm": 400 }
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
