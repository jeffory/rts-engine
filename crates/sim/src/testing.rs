//! Unit data for tests, so that balancing the real units breaks none of them.

/// What the game really has.
pub const SHIPPED: &str = concat!(
    r#"{"units":"#,
    include_str!("../../../data/units.json"),
    r#","movement":"#,
    include_str!("../../../data/movement.json"),
    r#","weapons":"#,
    include_str!("../../../data/weapons.json"),
    r#","structures":"#,
    include_str!("../../../data/structures.json"),
    r#","works":"#,
    include_str!("../../../data/works.json"),
    r#","experience":"#,
    include_str!("../../../data/experience.json"),
    r#","fall_back":"#,
    include_str!("../../../data/fall_back.json"),
    r#","maps":"#,
    include_str!("../../../data/maps.json"),
    r#","sides":"#,
    include_str!("../../../data/sides.json"),
    r#","skirmish":"#,
    include_str!("../../../data/skirmish.json"),
    "}"
);

pub const DATA: &str = r#"{
    "units": {
        "squad": {
            "members": 4, "learns": true, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["rifle", 4]], "can_garrison": true,
            "smoke": {
                "reach_cm": 3000, "clouds": 2, "apart_cm": 600, "radius_cm": 450,
                "every_ms": 400, "flight_ms": 1800, "lasts_s": 22, "wait_s": 60
            }
        },
        "sappers": {
            "members": 4, "learns": true, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["rifle", 4]], "digs_cm_s": 40,
            "can_build": true, "goes_on_cm": 4000, "can_garrison": true, "finds_mines_cm": 800,
            "repairs_s": 4
        },
        "moles": {
            "members": 2, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "digs_cm_s": 40,
            "goes_on_cm": 4000
        },
        "gunners": {
            "members": 3, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["heavy_gun", 1], ["rifle", 2]],
            "can_garrison": true
        },
        "team": {
            "members": 2, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["heavy_gun", 1], ["rifle", 1]],
            "can_garrison": true, 
            "smoke": {
                "reach_cm": 3000, "clouds": 2, "apart_cm": 600, "radius_cm": 450,
                "every_ms": 2000, "flight_ms": 1000, "lasts_s": 20, "wait_s": 60
            },
            "companion": { "kind": "mule", "feeds": "heavy_gun", "unfed_reload_percent": 200 }
        },
        "mule": {
            "members": 1, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 360, "radius_cm": 45, "spacing_cm": 150, "uses_cover": true,
            "health": 80, "armour": 10, "eyes_cm": 60, "sees_cm": 0, "sets_off_mines": false
        },
        "mortars": {
            "members": 2, "learns": true, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["mortar", 1]],
            "smoke": {
                "reach_cm": 10000, "clouds": 4, "apart_cm": 750, "radius_cm": 600,
                "every_ms": 2000, "flight_ms": 3000, "lasts_s": 35, "wait_s": 75,
                "stands": true
            }
        },
        "beasts": {
            "members": 6, "movement": "foot", "speed_cm_s": 800, "accel_cm_s2": 3000,
            "turn_deg_s": 720, "radius_cm": 40, "spacing_cm": 150, "health": 60,
            "charges_cm": 2200, "weapons": [["claws", 6]]
        },
        "tank": {
            "members": 1, "learns": true, "movement": "tracks", "steers": true, "speed_cm_s": 500,
            "reverse_cm_s": 300, "sees_cm": 5000,
            "accel_cm_s2": 300, "turn_deg_s": 70, "turret_deg_s": 60, "radius_cm": 200,
            "spacing_cm": 600,
            "health": 900, "armour": 45, "side_armour": 40, "back_armour": 30, "eyes_cm": 220,
            "wreck_cm": [560, 280],
            "weapons": [["cannon", 1]]
        },
        "assault_gun": {
            "members": 1, "learns": true, "movement": "tracks", "steers": true, "speed_cm_s": 500,
            "accel_cm_s2": 300, "turn_deg_s": 70, "radius_cm": 200, "spacing_cm": 600,
            "health": 900, "armour": 45, "eyes_cm": 220, "weapons": [["cannon", 1]]
        },
        "truck": {
            "members": 1, "learns": true, "movement": "wheels", "steers": true, "speed_cm_s": 1000,
            "reverse_cm_s": 600, "sees_cm": 9000,
            "accel_cm_s2": 700, "turn_deg_s": 150, "radius_cm": 150, "spacing_cm": 400
        }
    },
    "weapons": {
        "rifle": {
            "range_cm": 5000, "near_percent": 60, "far_percent": 20, "reload_ms": 1500,
            "damage": 30, "penetration": 8, "suppression": 20, "moving_percent": 40
        },
        "claws": {
            "range_cm": 170, "near_percent": 80, "far_percent": 80, "reload_ms": 800,
            "damage": 40, "penetration": 25, "moving_percent": 100, "melee": true
        },
        "heavy_gun": {
            "range_cm": 6000, "near_percent": 35, "far_percent": 10, "burst": 12,
            "burst_gap_ms": 100, "reload_ms": 1000, "damage": 25, "penetration": 14,
            "suppression": 40, "suppression_radius_cm": 600, "setup_ms": 2000,
            "pack_ms": 1000, "arc_deg": 90,
            "rest": { "setup_percent": 50, "hit_percent": 150 }
        },
        "cannon": {
            "range_cm": 6000, "near_percent": 80, "far_percent": 50, "reload_ms": 4000,
            "damage": 130, "penetration": 80, "suppression": 200, "moving_percent": 50,
            "blast": {
                "radius_cm": 300, "crater_radius_cm": 180, "crater_depth_cm": 50,
                "cover_percent": 60
            },
            "at_places": true
        },
        "mortar": {
            "range_cm": 10000, "min_range_cm": 2000, "near_percent": 100, "far_percent": 100,
            "reload_ms": 4000, "damage": 110, "penetration": 25, "suppression": 250,
            "suppression_radius_cm": 700, "setup_ms": 2000, "pack_ms": 1000,
            "blast": {
                "radius_cm": 400, "crater_radius_cm": 240, "crater_depth_cm": 80,
                "cover_percent": 50
            },
            "lob": { "shell_cm_s": 3500, "scatter_cm": 400 },
            "at_places": true
        },
        "pit": {
            "range_cm": 80, "near_percent": 100, "far_percent": 100, "reload_ms": 1000,
            "damage": 200, "penetration": 60, "suppression": 300,
            "blast": {
                "radius_cm": 300, "crater_radius_cm": 100, "crater_depth_cm": 30,
                "cover_percent": 50
            }
        }
    },
    "structures": {
        "hut": {
            "width_cm": 600, "depth_cm": 400, "height_cm": 210, "health": 400, "armour": 50,
            "build_s": 40, "protection_percent": 90, "port_height_cm": 120, "port_arc_deg": 90,
            "ports": [
                { "side": "front" }, { "side": "front", "offset_cm": 100 },
                { "side": "front", "offset_cm": -100 }, { "side": "right" }, { "side": "left" }
            ]
        },
        "shed": {
            "width_cm": 600, "depth_cm": 400, "height_cm": 300, "health": 400, "armour": 40,
            "build_s": 40
        }
    },
    "fall_back": {
        "speed_percent": 130, "avoid_percent": 200, "from_edge_cm": 2000, "radius_cm": 1600, "refill": {
        "most": 6, "person_s": 2, "companion_s": 4, "heals_s": 10, "quiet_s": 5, "clear_cm": 3000
    }
    },
    "works": {
        "low_wall": { "most_m": 60, "effort_percent": 100 },
        "wire": { "most_m": 40, "effort_percent": 100 },
        "mines": { "most": 12, "effort_percent": 300, "weapon": "pit" }
    },
    "movement": {
        "foot": {
            "max_step_cm": 110, "climb_step_cm": 260, "climb_cost_cm": 220,
            "trench_speed_percent": 85, "clearance_m": 0, "wire_speed_percent": 25
        },
        "tracks": {
            "max_step_cm": 105, "climb_step_cm": 260, "climb_cost_cm": 0,
            "trench_speed_percent": 50, "clearance_m": 1, "flattens_walls": true,
            "wire_speed_percent": 100
        },
        "wheels": {
            "max_step_cm": 65, "climb_step_cm": 0, "climb_cost_cm": 0,
            "trench_speed_percent": 100, "clearance_m": 1, "wire_speed_percent": 0
        }
    }
}"#;

/// Helpers for tests that need a whole world.
pub mod battle {
    use super::DATA;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::structure::{Site, StructureId};
    use crate::terrain::Terrain;
    use crate::world::World;
    use alloc::format;
    use alloc::string::String;
    use alloc::vec;

    /// The same units, and two more: some that hover, and one with a hammer whose blows
    /// go round it.
    pub fn with_drones() -> String {
        DATA.replacen(
            r#""movement": {
"#,
            r#""movement": {
        "hover": {
            "max_step_cm": 130, "climb_step_cm": 260, "climb_cost_cm": 0,
            "trench_speed_percent": 100, "clearance_m": 1, "wire_speed_percent": 100,
            "hovers": true
        },
"#,
            1,
        )
        .replacen(
            r#""tank": {"#,
            r#""drones": {
                "members": 3, "movement": "hover", "speed_cm_s": 900, "accel_cm_s2": 1600,
                "turn_deg_s": 540, "radius_cm": 50, "spacing_cm": 250, "health": 60,
                "eyes_cm": 300, "weapons": [["rifle", 3]]
            },
            "stomper": {
                "members": 1, "movement": "tracks", "steers": true, "speed_cm_s": 400,
                "accel_cm_s2": 300, "turn_deg_s": 90, "radius_cm": 200, "spacing_cm": 600,
                "health": 900, "armour": 45, "eyes_cm": 220, "charges_cm": 2000,
                "weapons": [["mallet", 1]]
            },
            "tank": {"#,
            1,
        )
        .replacen(
            r#""claws": {"#,
            r#""mallet": {
                "range_cm": 300, "near_percent": 100, "far_percent": 100, "reload_ms": 3000,
                "damage": 150, "penetration": 40, "suppression": 200, "moving_percent": 100,
                "melee": true,
                "blast": {
                    "radius_cm": 350, "crater_radius_cm": 0, "crater_depth_cm": 0,
                    "cover_percent": 0
                }
            },
            "claws": {"#,
            1,
        )
    }

    /// The same, and some that fly: one large and one small kind.
    pub fn with_flyers() -> String {
        with_drones()
            .replacen(
                r#""movement": {
"#,
                r#""movement": {
        "fly": {
            "max_step_cm": 100, "climb_step_cm": 0, "climb_cost_cm": 0,
            "trench_speed_percent": 100, "clearance_m": 0, "wire_speed_percent": 100,
            "hovers": true, "flies": true
        },
"#,
                1,
            )
            .replacen(
                r#""tank": {"#,
                r#""gunship": {
                "members": 1, "movement": "fly", "takes_points": false, "speed_cm_s": 900, "accel_cm_s2": 1200,
                "turn_deg_s": 180, "radius_cm": 250, "spacing_cm": 700, "health": 400,
                "armour": 4, "eyes_cm": 1200, "weapons": [["rifle", 1]]
            },
            "flak": {
                "members": 1, "movement": "wheels", "steers": true, "speed_cm_s": 500,
                "accel_cm_s2": 500, "turn_deg_s": 120, "radius_cm": 150, "spacing_cm": 500,
                "health": 200, "eyes_cm": 200, "weapons": [["flak", 1]]
            },
            "flock": {
                "members": 6, "movement": "fly", "takes_points": false, "speed_cm_s": 1000, "accel_cm_s2": 2000,
                "turn_deg_s": 540, "radius_cm": 40, "spacing_cm": 200, "health": 30,
                "eyes_cm": 1200, "weapons": [["rifle", 6]]
            },
            "tank": {"#,
                1,
            )
            .replacen(
                r#""claws": {"#,
                r#""flak": {
                "range_cm": 4000, "near_percent": 100, "far_percent": 100, "reload_ms": 1000,
                "damage": 30, "penetration": 20, "suppression": 100, "high_percent": 100,
                "blast": {
                    "radius_cm": 500, "crater_radius_cm": 0, "crater_depth_cm": 0,
                    "cover_percent": 50
                }
            },
            "claws": {"#,
                1,
            )
            .replacen(r#""rifle": {"#, r#""rifle": { "high_percent": 25,"#, 1)
    }

    /// The first units, and some that blow themselves up.
    pub fn with_bursters() -> String {
        bursting(DATA)
    }

    /// The same for any data that has those units.
    pub fn bursting(data: &str) -> String {
        data.replacen(
            r#""tank": {"#,
            r#""bursters": {
                "members": 4, "movement": "foot", "speed_cm_s": 800, "accel_cm_s2": 3000,
                "turn_deg_s": 720, "radius_cm": 40, "spacing_cm": 200, "health": 60,
                "charges_cm": 2200, "weapons": [["bladder", 4]]
            },
            "tank": {"#,
            1,
        )
        .replacen(
            r#""claws": {"#,
            r#""bladder": {
                "range_cm": 150, "near_percent": 100, "far_percent": 100, "reload_ms": 500,
                "damage": 250, "penetration": 5, "suppression": 300, "moving_percent": 100,
                "melee": true, "spends_itself": true,
                "blast": {
                    "radius_cm": 400, "crater_radius_cm": 150, "crater_depth_cm": 40,
                    "cover_percent": 20
                }
            },
            "claws": {"#,
            1,
        )
    }

    pub fn airfield(ground: Terrain) -> World {
        World::new(GameData::from_json(&with_flyers()).unwrap(), ground, 1)
    }

    pub fn aloft() -> World {
        let data = GameData::from_json(&with_drones()).unwrap();
        World::new(data, crate::terrain::Terrain::flat(128), 1)
    }

    pub fn field() -> World {
        World::new(GameData::from_json(DATA).unwrap(), Terrain::flat(128), 1)
    }

    /// The same ground, but whoever fights there learns something: the first level
    /// takes 5 seconds, and the second one 10.
    pub fn school() -> World {
        let lessons = r#"{"experience":{"lull_s":5,"levels":[
            {"name":"Trained","after_s":5,"hit_percent":150},
            {"name":"Master","after_s":10,"hit_percent":200}
        ]},"#;
        let data = DATA.replacen('{', lessons, 1);
        World::new(GameData::from_json(&data).unwrap(), Terrain::flat(128), 1)
    }

    /// Squads of eight and sappers here go on with an attack until most of them can
    /// shoot, but no further than so many centimetres. All others in the test data
    /// stop with the first who can.
    pub fn closers_on(ground: Terrain, most_cm: i32) -> World {
        World::new(GameData::from_json(&closers(most_cm)).unwrap(), ground, 1)
    }

    pub fn closers(most_cm: i32) -> String {
        let closes = format!(
            r#"{{"closes_in": {{ "percent": 75, "most_cm": {most_cm}, "cover_percent": 40,
                "gun_counts": 12 }},"#
        );
        let data = ["squad", "sappers"]
            .iter()
            .fold(DATA.into(), |data: String, kind| {
                let kind = format!(r#""{kind}": "#);
                data.replacen(&format!("{kind}{{"), &format!("{kind}{closes}"), 1)
            });
        // The squad comes first.
        let data = data.replacen(r#""members": 4"#, r#""members": 8"#, 1);
        data.replacen(r#"["rifle", 4]"#, r#"["rifle", 8]"#, 1)
    }

    /// The same field for those who throw grenades. Of the units in the test data
    /// nobody does, as the tests of other things count those.
    pub fn throwing_range() -> World {
        range_on(Terrain::flat(128))
    }

    pub fn range_on(ground: Terrain) -> World {
        const THROWERS: &str = r#""throwers": {
            "members": 8, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 35, "spacing_cm": 150, "uses_cover": true,
            "suppressible": true, "weapons": [["rifle", 8]], "can_garrison": true,
            "clears": {
                "least_inside": 4, "hit_percent": 60, "hit_back_percent": 30,
                "walls_percent": 50, "frame_percent": 75,
                "reload_percent": 40, "surprise_ms": 1000
            },
            "grenades": {
                "weapon": "grenade", "wait_s": 45, "fuse_ms": 1500, "notice_ms": 300,
                "least": 3, "crowd": 5,
                "inside": {
                    "fuse_ms": 2000, "damage": 70, "damage_spread": 40, "suppression": 250,
                    "daze_ms": 2000
                }
            }
        }, "truck": {"#;
        const GRENADE: &str = r#""grenade": {
            "range_cm": 2500, "near_percent": 100, "far_percent": 100, "reload_ms": 1000,
            "damage": 100, "penetration": 4, "suppression": 250,
            "blast": {
                "radius_cm": 300, "crater_radius_cm": 0, "crater_depth_cm": 0,
                "cover_percent": 60
            },
            "lob": { "shell_cm_s": 1600, "scatter_cm": 100 }
        }, "claws": {"#;
        let data = DATA.replace(r#""truck": {"#, THROWERS);
        let data = data.replace(r#""claws": {"#, GRENADE);
        World::new(GameData::from_json(&data).unwrap(), ground, 1)
    }

    pub fn throw(w: &mut World, units: &[UnitId], at_cm: [i32; 2], queue: bool) -> bool {
        let action = Action::Grenade {
            units: units.to_vec(),
            at_cm,
            queue,
        };
        w.apply(w.units()[usize::from(units[0].0)].owner, &action)
    }

    pub fn spawn(w: &mut World, player: u8, kind: &str, at: [i32; 2]) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        w.spawn_unit(PlayerId(player), kind, Vec2::from_cm(at))
    }

    /// A finished hut that faces north.
    pub fn hut(w: &mut World, at: [i32; 2]) -> StructureId {
        let kind = w.data().find_structure("hut").unwrap();
        let site = Site::new(Vec2::from_cm(at), Vec2::from_cm([at[0], 0]));
        w.place_structure(PlayerId(0), kind, site).unwrap()
    }

    pub fn go(w: &mut World, player: u8, unit: UnitId, to_cm: [i32; 2], attack: bool) {
        let action = Action::Move {
            units: vec![unit],
            to_cm,
            queue: false,
            attack,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(player), &action));
    }

    pub fn enter(w: &mut World, player: u8, unit: UnitId, structure: StructureId) -> bool {
        let action = Action::Enter {
            units: vec![unit],
            structure,
            queue: false,
        };
        w.apply(PlayerId(player), &action)
    }

    pub fn fire_at(w: &mut World, unit: UnitId, at_cm: [i32; 2], queue: bool) -> bool {
        let action = Action::FireAt {
            units: vec![unit],
            at_cm,
            queue,
        };
        w.apply(w.units()[usize::from(unit.0)].owner, &action)
    }

    pub fn smoke(w: &mut World, units: &[UnitId], at_cm: [i32; 2], queue: bool) -> bool {
        let action = Action::Smoke {
            units: units.to_vec(),
            at_cm,
            towards_cm: None,
            queue,
        };
        w.apply(w.units()[usize::from(units[0].0)].owner, &action)
    }

    pub fn run(w: &mut World, ticks: u32) {
        for _ in 0..ticks {
            w.step();
        }
    }

    pub fn alive(w: &World, unit: UnitId) -> usize {
        w.units()[usize::from(unit.0)].members.len()
    }

    /// Runs until something is so. Fails if it takes longer than that.
    pub fn until(w: &mut World, ticks: u32, so: impl Fn(&World) -> bool) -> u32 {
        for tick in 0..ticks {
            if so(w) {
                return tick;
            }
            w.step();
        }
        panic!("it did not happen within {ticks} ticks");
    }
}

/// Battles in which a player does not see the ground where they want to work.
pub mod dark {
    use super::DATA;
    use super::battle::*;
    use crate::command::PlayerId;
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::query::answer;
    use crate::structure::Site;
    use crate::terrain::Terrain;
    use crate::view::View;
    use crate::world::World;
    use alloc::vec;
    use alloc::vec::Vec;

    pub const ME: PlayerId = PlayerId(0);
    pub const THEM: PlayerId = PlayerId(1);
    /// Where the player wants to dig and to build.
    pub const LINE: [[i32; 2]; 2] = [[5_000, 3_050], [7_000, 3_050]];
    pub const SITE: [i32; 2] = [6_000, 3_050];

    #[derive(Clone, Copy, PartialEq, Debug)]
    pub enum Thing {
        Nothing,
        Trench,
        Bunker,
        Wreck,
        LowWall,
        Rubble,
    }
    use Thing::{Bunker, LowWall, Nothing, Rubble, Trench, Wreck};

    /// Engineers in the south. A wall hides the north from them, which can be
    /// reached by a way round it in the east. Something is there on the line, or
    /// on all of it.
    pub fn dark(thing: Thing, all: bool) -> (World, View) {
        let mut map = Terrain::flat(128);
        for x in 0..108 {
            map.build_wall(x, 62, 500);
        }
        let mut t = map.clone();
        let (from, to) = if all { (48, 73) } else { (58, 63) };
        let line = [[from as i32 * 100, 3_050], [to as i32 * 100, 3_050]];
        let cells = (from..to).flat_map(|x| (28..34).map(move |z| (x, z)));
        match thing {
            Trench => t.dig_trench(&line),
            LowWall => t.lay_wall(&line),
            Wreck => cells.for_each(|(x, z)| {
                t.leave_wreck(x, z);
            }),
            Rubble => cells.for_each(|(x, z)| t.ruin(x, z, 60)),
            Nothing | Bunker => {}
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        spawn(&mut w, 0, "sappers", [6_000, 9_000]);
        if thing == Bunker {
            let kind = w.data().find_structure("hut").unwrap();
            for x in if all { vec![51, 60, 69] } else { vec![60] } {
                let at = Vec2::from_cm([x * 100, 3_050]);
                let site = Site::new(at, Vec2::from_cm([x * 100, 0]));
                w.place_structure(THEM, kind, site).unwrap();
            }
        }
        run(&mut w, 1);
        let view = View::new(ME, &w).starting_with(&w, &map);
        (w, view)
    }

    pub fn step(w: &mut World, view: &mut View, ticks: u32) {
        for _ in 0..ticks {
            w.step();
            view.look(w);
        }
    }

    pub fn asked(w: &World, view: &View, query: &str) -> Vec<i32> {
        let (mut out, query) = (Vec::new(), serde_json::from_str(query).unwrap());
        answer(w, Some(view), &query, &mut out);
        out
    }
}

/// Matches between two sides that only exist here.
pub mod matches {
    use super::battle::run;
    use crate::command::{Action, PlayerId, UnitId};
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::scenario::Scenario;
    use crate::structure::{Structure, StructureId};
    use crate::world::World;
    use alloc::format;
    use alloc::string::String;
    use alloc::vec;

    pub const ME: PlayerId = PlayerId(0);
    pub const THEM: PlayerId = PlayerId(1);

    /// What there is besides what is in `super::DATA`.
    pub const DATA: &str = r#"
    "skirmish": { "take_s": 10, "radius_cm": 1000, "income": 30, "most_queued": 5 },
    "sides": {
        "diggers": {
            "main": "keep", "supplies": 100, "income": 60, "most_heads": 30,
            "starts_with": ["sappers", "squad"],
            "builds": { "shed": 40, "hut": 20 },
            "trains": {
                "keep": [{ "unit": "sappers", "supplies": 20, "seconds": 5 }],
                "shed": [
                    { "unit": "squad", "supplies": 30, "seconds": 5 },
                    { "unit": "tank", "supplies": 90, "seconds": 20 }
                ]
            }
        },
        "pack": {
            "main": "keep", "supplies": 60, "income": 60, "most_heads": 60,
            "starts_with": ["beasts", "mother"],
            "builds": { "burrow": 30 },
            "trains": {
                "keep": [
                    { "unit": "beasts", "supplies": 20, "seconds": 5, "count": 2 },
                    { "unit": "mother", "supplies": 25, "seconds": 5 }
                ],
                "burrow": [{ "unit": "beasts", "supplies": 20, "seconds": 5, "count": 2 }]
            }
        }
    }"#;

    const UNITS: &str = r#"
        "mother": {
            "members": 1, "movement": "foot", "speed_cm_s": 300, "accel_cm_s2": 1600,
            "turn_deg_s": 540, "radius_cm": 60, "spacing_cm": 200, "health": 300,
            "can_build": true, "used_up": true
        },"#;

    const STRUCTURES: &str = r#"
        "keep": {
            "width_cm": 1000, "depth_cm": 800, "height_cm": 400, "health": 1000, "armour": 20,
            "build_s": 100, "sees_cm": 4000
        },
        "burrow": {
            "width_cm": 600, "depth_cm": 600, "height_cm": 200, "health": 400, "armour": 5,
            "build_s": 20, "sees_cm": 3000, "grows": true
        },"#;

    /// All data files, with more on top.
    pub fn data_with(more: &str) -> String {
        let data = super::DATA.replacen(
            r#""units": {"#,
            &format!(r#"{DATA}, {more} "units": {{ {UNITS}"#),
            1,
        );
        let vehicle = r#""steers": true, "#;
        let data = data.replace(vehicle, &format!(r#"{vehicle}"takes_points": false, "#));
        let structures = format!(r#""structures": {{ {STRUCTURES}"#);
        data.replacen(r#""structures": {"#, &structures, 1)
    }

    /// These data, but the beasts use tunnels, and a badger digs them. The pack has one.
    pub fn with_tunnels(data: &str) -> String {
        let data = data.replace(
            r#""builds": { "burrow": 30 },"#,
            r#""builds": { "burrow": 30, "hole": 15 },"#,
        );
        let data = data.replace(
            r#"{ "unit": "mother", "supplies": 25, "seconds": 5 }"#,
            r#"{ "unit": "mother", "supplies": 25, "seconds": 5 },
                    { "unit": "badger", "supplies": 15, "seconds": 5 }"#,
        );
        let data = data.replacen(
            r#""beasts": {"#,
            r#""badger": {
                "members": 1, "movement": "foot", "speed_cm_s": 400, "accel_cm_s2": 1600,
                "turn_deg_s": 540, "radius_cm": 120, "spacing_cm": 300, "health": 200,
                "can_build": true, "digs_tunnels": true, "uses_tunnels": true
            },
            "beasts": { "uses_tunnels": true,"#,
            1,
        );
        data.replacen(
            r#""structures": {"#,
            r#""structures": {
            "hole": {
                "width_cm": 600, "depth_cm": 400, "height_cm": 180, "health": 400, "armour": 0,
                "build_s": 5, "door": { "side": "front" },
                "tunnel": { "passes_cm_s": 1200, "digs_cm_s": 600 }
            },"#,
            1,
        )
    }

    const THORNS: &str = r#""thorns": {
        "range_cm": 4000, "near_percent": 80, "far_percent": 40, "reload_ms": 1000,
        "burst": 2, "burst_gap_ms": 200, "damage": 40, "penetration": 8, "suppression": 60
    }, "claws": {"#;
    const ARMED: &str = r#""sees_cm": 3000, "grows": true,
        "gun": { "weapon": "thorns", "from_cm": [0, 100, 260] }"#;

    /// The same data, but the burrows shoot.
    pub fn thorny() -> String {
        let data = data_with("").replace(r#""claws": {"#, THORNS);
        data.replace(r#""sees_cm": 3000, "grows": true"#, ARMED)
    }

    /// The same data, but the pack learns together.
    pub fn wise() -> String {
        let lull = r#""experience": { "lull_s": 5, "levels": [] }, "#;
        let learns = r#""learns_together": { "most_s": 10, "levels": [
            { "name": "Tough", "after_s": 15, "shrugs_off_percent": 50 },
            { "name": "Tougher", "after_s": 30, "shrugs_off_percent": 80, "hit_percent": 140 }
        ] }, "main": "keep", "supplies": 60"#;
        data_with(lull).replace(r#""main": "keep", "supplies": 60"#, learns)
    }

    /// The same data, but the diggers need this first for some of what they have.
    pub fn needy(needs: &str) -> String {
        let diggers = r#""main": "keep", "supplies": 100,"#;
        let with = format!(r#"{diggers} "needs": {needs},"#);
        data_with("").replacen(diggers, &with, 1)
    }

    /// The diggers in the south against the pack in the north, with two points on
    /// the line between them.
    pub fn scenario() -> Scenario {
        scenario_of("diggers", "pack")
    }

    pub fn scenario_of(me: &str, them: &str) -> Scenario {
        Scenario::from_json(&format!(
            r#"{{"name":"t","seed":1,"ticks":100,"map":{{"size_m":128}},"fog":false,
            "units":[],"skirmish":{{"sides":[
                {{"player":0,"side":"{me}","base_cm":[6400,11500],"towards_cm":[6400,0]}},
                {{"player":1,"side":"{them}","base_cm":[6400,1300],"towards_cm":[6400,12800]}}
            ],"points":[{{"at_cm":[3000,6400]}},{{"at_cm":[9800,6400],"income":120}}]}}}}"#
        ))
        .unwrap()
    }

    pub fn build(scenario: &Scenario) -> World {
        let data = GameData::from_json(&data_with("")).unwrap();
        scenario.build(&data, 1).unwrap()
    }

    /// A match in which nobody is anywhere but in the bases.
    pub fn begun() -> World {
        build(&scenario())
    }

    /// The first unit of a kind that a player has.
    pub fn unit(w: &World, player: PlayerId, kind: &str) -> UnitId {
        let kind = w.data().find_unit(kind).unwrap();
        let mut all = w.units().iter();
        let found = all.find(|u| u.owner == player && u.kind == kind && !u.members.is_empty());
        found.unwrap_or_else(|| panic!("{player:?} has none")).id
    }

    pub fn count(w: &World, player: PlayerId, kind: &str) -> usize {
        let kind = w.data().find_unit(kind).unwrap();
        let mine = w.units().iter().filter(|u| u.owner == player);
        mine.filter(|u| u.kind == kind && !u.members.is_empty())
            .count()
    }

    /// The last structure of a kind that a player has.
    pub fn structure<'a>(w: &'a World, player: PlayerId, kind: &str) -> Option<&'a Structure> {
        let kind = w.data().find_structure(kind).unwrap();
        let mut all = w.structures().iter().rev();
        all.find(|s| s.owner == player && s.kind == kind)
    }

    pub fn main_of(w: &World, player: PlayerId) -> StructureId {
        structure(w, player, "keep").unwrap().id
    }

    pub fn supplies(w: &World, player: PlayerId) -> i32 {
        w.camp(player).unwrap().supplies()
    }

    pub fn train(w: &mut World, player: PlayerId, structure: StructureId, kind: &str) -> bool {
        let kind = kind.into();
        w.apply(player, &Action::Train { structure, kind })
    }

    pub fn build_at(
        w: &mut World,
        player: PlayerId,
        unit: UnitId,
        kind: &str,
        at_cm: [i32; 2],
    ) -> bool {
        let action = Action::Build {
            units: vec![unit],
            kind: kind.into(),
            at_cm,
            towards_cm: [at_cm[0], 6_400],
            queue: false,
        };
        w.apply(player, &action)
    }

    /// Puts a finished structure on the map, as if it had always been there.
    pub fn place(w: &mut World, player: PlayerId, kind: &str, at_cm: [i32; 2]) -> StructureId {
        let kind = w.data().find_structure(kind).unwrap();
        let site =
            crate::structure::Site::new(Vec2::from_cm(at_cm), Vec2::from_cm([at_cm[0], 6_400]));
        w.place_structure(player, kind, site).unwrap()
    }

    pub fn raze(w: &mut World, unit: UnitId, structure: StructureId) -> bool {
        raze_with(w, &[unit], structure, false)
    }

    pub fn raze_with(w: &mut World, units: &[UnitId], id: StructureId, together: bool) -> bool {
        let action = Action::Raze {
            units: units.to_vec(),
            structure: id,
            queue: false,
            together,
        };
        w.apply(w.units()[usize::from(units[0].0)].owner, &action)
    }

    pub fn seconds(w: &mut World, seconds: u32) {
        run(w, seconds * 20);
    }
}
