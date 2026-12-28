//! Headless runner. Prints JSON to stdout and problems to stderr.
//! Exit codes: 0 passed, 1 an assertion or replay check failed, 2 could not run.

use serde_json::json;
use sim::scenario::Scenario;
use sim::session::Session;
use std::fs;
use std::path::Path;
use std::process::ExitCode;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

mod matches;
mod stand_in;

const USAGE: &str = "usage:
  sim-cli run <scenario.json> [--seed N] [--save-replay FILE]
  sim-cli check <scenario.json>     run it with every seed it asks for
  sim-cli replay <replay.json>
  sim-cli play <match.json> [--seeds N] [--seed FIRST] [--sides A,B] [--minutes N]
                            [--level NAME] [--quiet | --trace]
                                    the computer plays all sides against each other,
                                    or leaves one alone if that is called nobody,
                                    for an hour at most. person is a simple script
                                    for the side of the scenario, whichever that is,
                                    careless one that sends everybody off alone,
                                    reader one that trains what the cards call good
                                    against those it has seen, only=hand_squad one
                                    that trains nothing else, and person:guild one
                                    for that side.
                                    The level is how the computer plays, if not as
                                    usual, and stands in data/sides.json
Run from the repository root, or set RTS_DATA to the data directory.";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["run", scenario, options @ ..] => run(scenario, options),
        ["check", scenario] => check(scenario),
        ["replay", replay] => verify(replay),
        ["play", scenario, options @ ..] => play(scenario, options),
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
    data_in(&std::env::var("RTS_DATA").unwrap_or_else(|_| "data".to_owned()))
}

fn data_in(dir: &str) -> Result<String, String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("{dir}: {e}"))?;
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

/// Reads a scenario. One that says it is `like` another takes everything from
/// that which it does not say itself.
fn scenario(path: &str) -> Result<String, String> {
    let text = read(path)?;
    let parse = |text: &str| {
        serde_json::from_str::<serde_json::Map<_, _>>(text).map_err(|e| format!("{path}: {e}"))
    };
    let mut own = parse(&text)?;
    let Some(like) = own.remove("like") else {
        return Ok(text);
    };
    let like = like.as_str().ok_or("scenario: like needs a name")?;
    let mut all = parse(&read(
        &Path::new(path)
            .with_file_name(format!("{like}.json"))
            .to_string_lossy(),
    )?)?;
    all.extend(own);
    Ok(serde_json::Value::Object(all).to_string())
}

fn run(path: &str, options: &[&str]) -> Result<bool, String> {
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
    let mut session = Session::from_json(&game_data()?, &scenario(path)?, seed)?;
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

fn play(path: &str, options: &[&str]) -> Result<bool, String> {
    matches::play(&game_data()?, &scenario(path)?, options)
}

/// Runs all seeds side by side and prints which of them failed.
fn check(path: &str) -> Result<bool, String> {
    let (data, text) = (game_data()?, scenario(path)?);
    let scenario = Scenario::from_json(&text)?;
    let seeds: Vec<u64> = (0..u64::from(scenario.seeds))
        .map(|i| scenario.seed.wrapping_add(i))
        .collect();
    let run = |seed: u64| {
        let mut session = Session::from_json(&data, &text, Some(seed))?;
        session.run(scenario.ticks);
        Ok::<_, String>((seed, session.report()))
    };
    let (next, reports) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    std::thread::scope(|scope| {
        for _ in 0..threads.min(seeds.len()) {
            scope.spawn(|| {
                while let Some(&seed) = seeds.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let report = run(seed);
                    reports.lock().expect("no run panicked").push(report);
                }
            });
        }
    });
    let reports = reports.into_inner().expect("no run panicked");
    let mut failed = Vec::new();
    for report in reports {
        let (seed, report) = report?;
        if !report.passed {
            let broken = report.assertions.iter().filter(|a| !a.passed);
            failed.push((
                seed,
                broken.map(|a| a.assertion.clone()).collect::<Vec<_>>(),
            ));
        }
    }
    failed.sort_by_key(|(seed, _)| *seed);
    let passed = (seeds.len() - failed.len()) * 100;
    let [least, most] = scenario.pass_percent.map(|p| p as usize * seeds.len());
    // Failed runs are news only if all of them should have passed.
    let failed = if scenario.pass_percent == [100, 100] {
        json!(failed)
    } else {
        json!(failed.len())
    };
    println!(
        "{}",
        json!({
            "scenario": scenario.name,
            "seeds": seeds.len(),
            "passed_percent": passed / seeds.len().max(1),
            "wanted_percent": scenario.pass_percent,
            "failed": failed,
        })
    );
    Ok((least..=most).contains(&passed))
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
