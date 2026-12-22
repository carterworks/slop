use std::process::Command;

fn binary() -> Command {
    Command::new(env!("CARGO_BIN_EXE_bank-simulation"))
}

#[test]
fn json_report_contains_the_documented_sections() {
    let output = binary()
        .args([
            "--strategy",
            "rand_30",
            "--players",
            "4",
            "--games",
            "2k",
            "--json",
            "--rounds",
            "20",
        ])
        .output()
        .expect("run the harness");

    assert!(
        output.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let value: serde_json::Value = serde_json::from_slice(&output.stdout).expect("valid json");
    assert_eq!(value["games"], 2_000);
    assert_eq!(value["players"], 4);
    assert_eq!(value["rounds"], 20);
    assert!(value["dice"]["2"].as_u64().is_some());
    assert!(value["bust_totals"]["p50"].as_u64().is_some());
    assert_eq!(value["strategies"].as_array().map(Vec::len), Some(2));
    assert!(value["strategies"][0]["seats"].as_array().is_some());
    assert!(value["winners"].as_array().is_some());

    let stdout = String::from_utf8(output.stdout).expect("utf-8 output");

    for section in [
        "\"games\": 2000",
        "\"players\": 4",
        "\"rounds\": 20",
        "\"wallclock_seconds\"",
        "\"games_per_second\"",
        "\"rolls\"",
        "\"dice\"",
        "\"busted_rounds\"",
        "\"bust_totals\"",
        "\"strategies\"",
        "\"winners\"",
        "\"rand_30\"",
        "\"rand_50\"",
    ] {
        assert!(stdout.contains(section), "missing {section} in {stdout}");
    }
}

#[test]
fn plain_output_ends_with_a_summary() {
    let output = binary()
        .args([
            "--strategy",
            "rand_60",
            "--players",
            "4",
            "--games",
            "1k",
            "--rounds",
            "10",
        ])
        .output()
        .expect("run the harness");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf-8 output");
    assert!(stdout.contains("BANK STRATEGY HARNESS"));
    assert!(stdout.contains("DICE VALUES"));
    assert!(stdout.contains("BUSTED ROUND TOTALS"));
    assert!(stdout.contains("STRATEGY WINS"));
    assert!(stdout.contains("WINNER"));
}

fn benchmark_json(candidate: &str, baseline: &str) -> serde_json::Value {
    let output = binary()
        .args([
            "--benchmark",
            "--strategy",
            candidate,
            "--baseline",
            baseline,
            "--games",
            "500",
            "--json",
        ])
        .output()
        .expect("run the benchmark");
    assert!(
        output.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("valid json")
}

#[test]
fn benchmark_splits_tied_wins() {
    let value = benchmark_json("never", "never");
    let row = &value["strategies"][0];

    assert_eq!(row["games"], 2_000);
    assert_eq!(row["games_won"], 2_000);
    assert_eq!(row["outright_wins"], 0);
    assert_eq!(row["win_share"], 0.25);
    assert_eq!(value["baseline_seat_win_share"], 0.25);
}

#[test]
fn benchmark_credits_outright_wins_in_full() {
    let value = benchmark_json("always", "never");
    let row = &value["strategies"][0];

    assert_eq!(row["outright_wins"], row["games"]);
    assert_eq!(row["win_share"], 1.0);
}

#[test]
fn benchmark_baseline_does_not_depend_on_the_candidates() {
    for candidates in ["always", "never", "always,never,cover_50"] {
        let value = benchmark_json(candidates, "never");
        assert_eq!(value["baseline_seat_win_share"], 0.25, "{candidates}");
    }
}

#[test]
fn benchmark_rotations_play_their_own_games() {
    let value = benchmark_json("rand_50", "rand_50");

    // A candidate identical to the baseline that replays the same games in
    // every seat would take exactly a quarter of the wins.
    assert_ne!(value["strategies"][0]["win_share"], 0.25);
}

#[test]
fn benchmark_candidates_share_each_rotation_seed() {
    let value = benchmark_json("rand_60,rand_0.6", "rand_50");
    let rows = value["strategies"].as_array().expect("rows");

    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0], rows[1]);
}

#[test]
fn help_and_strategy_listing_succeed() {
    for flag in [
        "--help",
        "--list-strategies",
        "list",
        "strategies",
        "list-strategies",
        "--version",
    ] {
        let output = binary().arg(flag).output().expect("run the harness");
        assert!(output.status.success(), "{flag}");
        assert!(!output.stdout.is_empty(), "{flag}");
    }

    let listing = binary().arg("list").output().expect("run the harness");
    let stdout = String::from_utf8(listing.stdout).expect("utf-8 output");
    for family in [
        "rand",
        "ind",
        "shared",
        "dyn",
        "dyn_early",
        "const",
        "behind",
    ] {
        assert!(stdout.contains(family), "missing {family} in {stdout}");
    }
}

#[test]
fn invalid_input_fails_without_a_report() {
    let output = binary()
        .args(["--strategy", "bogus", "--games", "10"])
        .output()
        .expect("run the harness");

    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("error:"));
}
