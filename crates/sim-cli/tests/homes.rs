//! Where units fall back to in the battles that the game offers. Nobody writes
//! that down, so it has to come out right by itself.

use serde_json::{Map, Value};
use sim::command::PlayerId;
use sim::session::Session;
use std::fs;
use std::path::Path;

fn session(scenario: &str) -> Session {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut data = Map::new();
    for entry in fs::read_dir(root.join("data")).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json") {
            let name = path.file_stem().unwrap().to_str().unwrap().to_owned();
            let text = fs::read_to_string(&path).unwrap();
            data.insert(name, serde_json::from_str(&text).unwrap());
        }
    }
    let text = fs::read_to_string(root.join(format!("scenarios/{scenario}.json"))).unwrap();
    Session::from_json(&Value::Object(data).to_string(), &text, None).unwrap()
}

/// The place is behind the player's own units in all of them, and far from where
/// the enemy is or comes from.
#[test]
fn the_player_falls_back_to_the_south_and_the_enemy_to_the_north() {
    for scenario in ["hold-the-gap", "take-the-gap", "sandbox"] {
        let battle = session(scenario);
        let world = battle.world();
        let size = world.terrain().size() as i32 * 100;
        let refuge = world.refuge(PlayerId(0)).unwrap();
        let [x, z] = refuge.at.to_cm();
        assert!(z > size - 3_000, "{scenario}: {x} {z}");
        assert!((size / 4..size * 3 / 4).contains(&x), "{scenario}: {x} {z}");
        let mine = world.units().iter().filter(|u| u.owner == PlayerId(0));
        for unit in mine {
            let at = world.entities().iter().find(|e| e.unit == unit.id).unwrap();
            let far = (at.pos - refuge.at).length().to_cm();
            assert!(far > 2_500, "{scenario}: {:?} is {far} cm away", unit.id);
        }
        let theirs = world.refuge(PlayerId(1)).unwrap().at.to_cm();
        assert!(theirs[1] < 3_000, "{scenario}: {theirs:?}");
    }
}
