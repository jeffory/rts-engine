//! The simulation must not know any content by name. Factions differ in their
//! data and in nothing else.

use serde_json::Value;
use std::fs;
use std::path::Path;

/// Source without its tests, which may name whatever they like.
fn shipped(source: &str) -> &str {
    source.split("#[cfg(test)]\nmod ").next().unwrap_or(source)
}

fn sources(dir: &Path, out: &mut Vec<(String, String)>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, out);
        } else if !path.ends_with("testing.rs") {
            let text = fs::read_to_string(&path).unwrap();
            out.push((path.display().to_string(), shipped(&text).to_owned()));
        }
    }
}

#[test]
fn no_unit_weapon_or_structure_is_named_in_the_simulation() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut names = Vec::new();
    for file in ["units", "weapons", "structures", "movement", "sides"] {
        let text = fs::read_to_string(root.join(format!("data/{file}.json"))).unwrap();
        let data: Value = serde_json::from_str(&text).unwrap();
        names.extend(data.as_object().unwrap().keys().cloned());
    }
    assert!(names.iter().any(|n| n == "carver_pack") && names.len() > 15);
    let mut code = Vec::new();
    sources(&root.join("crates/sim/src"), &mut code);
    sources(&root.join("crates/sim-wasm/src"), &mut code);
    assert!(code.len() > 20);
    for (path, text) in &code {
        for name in &names {
            assert!(
                !text.contains(&format!("\"{name}\"")),
                "{path} names {name}"
            );
        }
    }
}
