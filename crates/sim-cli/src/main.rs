//! Headless runner. Prints JSON to stdout and problems to stderr.
//! Exit codes: 0 passed, 1 an assertion or replay check failed, 2 could not run.

use serde_json::json;
use sim::session::Session;
use std::fs;
use std::process::ExitCode;
use std::time::Instant;

const USAGE: &str = "usage:
  sim-cli run <scenario.json> [--seed N] [--save-replay FILE]
  sim-cli replay <replay.json>
Run from the repository root, or set RTS_DATA to the data directory.";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["run", scenario, options @ ..] => run(scenario, options),
        ["replay", replay] => verify(replay),
        _ => Err(USAGE.to_owned()),
    };
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(message) => {
            eprintln!("{message}");
            ExitCode::from(2)
        }
    }
}

fn read(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))
}

/// Joins the files in the data directory into one object, keyed by file name.
fn game_data() -> Result<String, String> {
    let dir = std::env::var("RTS_DATA").unwrap_or_else(|_| "data".to_owned());
    let entries = fs::read_dir(&dir).map_err(|e| format!("{dir}: {e}"))?;
    let mut files = Vec::new();
    for entry in entries {
        let path = entry.map_err(|e| format!("{dir}: {e}"))?.path();
        let (Some(path), Some(name)) = (path.to_str(), path.file_stem()) else {
            continue;
        };
        if let Some(name) = name.to_str().filter(|_| path.ends_with(".json")) {
            files.push(format!("{}:{}", json!(name), read(path)?));
        }
    }
    files.sort();
    Ok(format!("{{{}}}", files.join(",")))
}

fn run(scenario: &str, options: &[&str]) -> Result<bool, String> {
    let (mut seed, mut save_replay) = (None, None);
    for option in options.chunks(2) {
        match option {
            ["--seed", value] => {
                seed = Some(value.parse().map_err(|e| format!("--seed {value}: {e}"))?);
            }
            ["--save-replay", path] => save_replay = Some(*path),
            _ => return Err(USAGE.to_owned()),
        }
    }
    let mut session = Session::from_json(&game_data()?, &read(scenario)?, seed)?;
    let mut micros = Vec::new();
    for _ in 0..session.scenario().ticks {
        let start = Instant::now();
        session.step();
        micros.push(start.elapsed().as_secs_f64() * 1e6);
    }
    if let Some(path) = save_replay {
        fs::write(path, session.replay_json()).map_err(|e| format!("{path}: {e}"))?;
    }
    let report = session.report();
    let mut output = serde_json::to_value(&report).expect("a report always serialises");
    output["timings"] = timings(&mut micros);
    println!("{output}");
    Ok(report.passed)
}

fn timings(micros: &mut [f64]) -> serde_json::Value {
    micros.sort_by(f64::total_cmp);
    let at = |fraction: f64| {
        let last = micros.len().saturating_sub(1);
        micros
            .get((last as f64 * fraction).round() as usize)
            .copied()
    };
    let round = |v: Option<f64>| v.map(|v| (v * 10.0).round() / 10.0);
    let mean = micros.iter().sum::<f64>() / micros.len().max(1) as f64;
    json!({ "mean_us": round(Some(mean)), "p99_us": round(at(0.99)), "max_us": round(at(1.0)) })
}

fn verify(replay: &str) -> Result<bool, String> {
    let (data, text) = (game_data()?, read(replay)?);
    match Session::verify_replay(&data, &text) {
        Ok(ticks) => {
            println!("{}", json!({ "passed": true, "ticks": ticks }));
            Ok(true)
        }
        Err(problem) => {
            println!("{}", json!({ "passed": false, "problem": problem }));
            Ok(false)
        }
    }
}
