use std::process::{Command, Output};

const SCENARIO: &str = r#"{
  "name": "cli-test", "seed": 3, "ticks": 200, "map": {"size_m": 128},
  "units": [{"player": 0, "kind": "rifle_squad", "at_cm": [1000, 1000]}],
  "commands": [{"tick": 0, "player": 0, "action": {"move": {"units": [0], "to_cm": [3000, 1000]}}}],
  "assertions": [{"units_near": {"units": [0], "at_cm": [3000, 1000], "radius_cm": RADIUS}}]
}"#;

fn write(name: &str, text: &str) -> String {
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    std::fs::write(&path, text).unwrap();
    path.to_str().unwrap().to_owned()
}

fn cli(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_sim-cli"))
        .args(args)
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
        .output()
        .unwrap()
}

fn json(output: &Output) -> serde_json::Value {
    serde_json::from_slice(&output.stdout).unwrap_or_else(|e| panic!("{e}: {output:?}"))
}

#[test]
fn run_prints_a_json_report_with_losses_timings_and_hashes() {
    let scenario = write("pass.json", &SCENARIO.replace("RADIUS", "600"));
    let output = cli(&["run", &scenario]);
    assert!(output.status.success(), "{output:?}");
    let report = json(&output);
    assert_eq!(report["passed"], true);
    assert_eq!(report["tick"], 200);
    assert_eq!(report["players"][0]["lost"], 0);
    assert_eq!(report["hashes"].as_array().unwrap().len(), 3);
    assert!(report["timings"]["p99_us"].is_number());
}

#[test]
fn a_failed_assertion_fails_the_process() {
    let scenario = write("fail.json", &SCENARIO.replace("RADIUS", "1"));
    let output = cli(&["run", &scenario]);
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(json(&output)["passed"], false);
}

#[test]
fn a_saved_replay_verifies() {
    let scenario = write("replayed.json", &SCENARIO.replace("RADIUS", "600"));
    let replay = write("saved.replay.json", "");
    assert!(
        cli(&["run", &scenario, "--seed", "99", "--save-replay", &replay])
            .status
            .success()
    );
    let output = cli(&["replay", &replay]);
    assert!(output.status.success(), "{output:?}");
    assert_eq!(json(&output)["ticks"], 200);
}

#[test]
fn mistakes_are_explained_on_stderr() {
    let output = cli(&["run", "no-such-file.json"]);
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("no-such-file.json"));
    assert_eq!(cli(&["dance"]).status.code(), Some(2));
}

#[test]
fn who_trains_one_kind_has_to_be_able_to() {
    let play = |who: &str| {
        let sides = format!("{who},swarm");
        let options = ["--seeds", "1", "--minutes", "1", "--sides", &sides];
        cli(&[&["play", "scenarios/match-swarm.json"], &options[..]].concat())
    };
    for (who, says) in [
        ("only=nobody_at_all:guild", "nobody_at_all"),
        ("only=rifle_squad:guild", "rifle_squad"),
    ] {
        let output = play(who);
        assert_eq!(output.status.code(), Some(2), "{output:?}");
        assert!(String::from_utf8_lossy(&output.stderr).contains(says));
    }
    assert_ne!(play("only=hand_squad:guild").status.code(), Some(2));
}

#[test]
fn a_trace_says_who_is_being_trained_and_who_is_at_the_base() {
    let match_ = "scenarios/match-swarm.json";
    let sides = "person:guild,swarm";
    let options = [
        "--seeds",
        "1",
        "--minutes",
        "3",
        "--sides",
        sides,
        "--trace",
    ];
    let output = cli(&[&["play", match_], &options[..]].concat());
    let text = String::from_utf8(output.stdout).unwrap();
    let lines = text.lines().map(|l| serde_json::from_str(l).unwrap());
    let minutes: Vec<serde_json::Value> = lines
        .filter(|l: &serde_json::Value| l["minute"].is_number())
        .collect();
    assert!(minutes.len() > 2);
    assert!(minutes.iter().all(|m| m["at_base"].is_object()));
    let trains = |m: &serde_json::Value| m["queued"].as_array().is_some_and(|q| !q.is_empty());
    assert!(minutes.iter().any(trains), "{text}");
}
