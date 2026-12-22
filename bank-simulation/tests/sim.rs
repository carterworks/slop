use std::collections::BTreeSet;

use bank::{
    BankErrorCode, BankingPolicy, Param, Rule, SimConfig, SimOutcome, TableView, game_seed,
    simulate, simulate_parallel, simulate_reference, stream_seed, summarize,
};

fn shared(games: u64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::shared_threshold(100),
        seed: 42,
    }
}

fn individual(games: u64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::individual_thresholds(50, 200),
        seed: 42,
    }
}

fn dynamic(games: u64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::dynamic_threshold(Param::range(50, 200), |table, base| {
            base + u64::from(table.round) * 5
        }),
        seed: 42,
    }
}

fn random(games: u64, bank_chance: f64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::random(bank_chance),
        seed: 42,
    }
}

#[test]
fn sequential_runs_are_deterministic() {
    for config in [shared(2_000), individual(2_000)] {
        let first = simulate(&config).expect("valid config");
        let second = simulate(&config).expect("valid config");
        assert_eq!(first, second);
    }
}

#[test]
fn parallel_matches_sequential() {
    for config in [shared(5_000), individual(5_000)] {
        let sequential = simulate(&config).expect("valid config");
        let parallel = simulate_parallel(&config).expect("valid config");
        assert_eq!(sequential, parallel);
    }
}

#[test]
fn optimized_simulator_matches_the_reference() {
    for policy in [
        BankingPolicy::shared_threshold(100),
        BankingPolicy::shared_threshold_range(50, 200),
        BankingPolicy::individual_thresholds(50, 200),
        BankingPolicy::dynamic_threshold(Param::fixed(0), |_, _| 100),
        BankingPolicy::dynamic_threshold(Param::fixed(0), |table, _| {
            if table.round % 2 == 0 { 50 } else { 150 }
        }),
        BankingPolicy::dynamic_threshold(Param::range(20, 80), |table, base| {
            base + u64::from(table.round)
        }),
        BankingPolicy::random(0.25),
        BankingPolicy::random(0.0),
        BankingPolicy::random(1.0),
        BankingPolicy::random_range(0.1, 0.6),
    ] {
        for games in [1, 17, 1_000] {
            for players in 2..=8 {
                for rounds in [1, 4, 20] {
                    let config = SimConfig {
                        games,
                        players,
                        rounds,
                        policy: policy.clone(),
                        seed: 7,
                    };
                    let optimized = simulate(&config).expect("valid config");
                    let reference = simulate_reference(&config).expect("valid config");
                    assert_eq!(optimized, reference, "{config:?}");
                }
            }
        }
    }
}

#[test]
fn shared_threshold_banks_every_player_after_the_third_roll() {
    let config = SimConfig {
        games: 200,
        players: 4,
        rounds: 5,
        policy: BankingPolicy::shared_threshold(1),
        seed: 11,
    };
    let outcome = simulate(&config).expect("valid config");

    assert_eq!(outcome.rolls, config.games * u64::from(config.rounds) * 3);
    for game in 0..outcome.games as usize {
        let scores = outcome.scores_of(game);
        assert!(scores.windows(2).all(|pair| pair[0] == pair[1]));
    }
}

#[test]
fn individual_thresholds_produce_varied_scores() {
    let outcome = simulate(&individual(2_000)).expect("valid config");
    let varied_games = (0..outcome.games as usize)
        .filter(|&game| {
            let scores = outcome.scores_of(game);
            scores.windows(2).any(|pair| pair[0] != pair[1])
        })
        .count();

    assert!(varied_games > 0, "every game tied");
}

#[test]
fn every_game_has_at_least_one_winner_at_the_highest_score() {
    for config in [shared(2_000), individual(2_000)] {
        let outcome = simulate(&config).expect("valid config");

        for game in 0..outcome.games as usize {
            let scores = outcome.scores_of(game);
            let high_score = *scores.iter().max().expect("players exist");
            let winner_mask = outcome.winners[game];
            assert_ne!(winner_mask, 0, "game {game} has no winner");

            for (player, &score) in scores.iter().enumerate() {
                let is_winner = winner_mask & (1u64 << player) != 0;
                assert_eq!(is_winner, score == high_score);
            }
        }
    }
}

#[test]
fn scores_are_row_major_and_helpers_agree() {
    let outcome = simulate(&individual(50)).expect("valid config");
    assert_eq!(
        outcome.scores.len(),
        outcome.games as usize * usize::from(outcome.players)
    );

    for game in 0..outcome.games as usize {
        let scores = outcome.scores_of(game);
        assert_eq!(scores.len(), usize::from(outcome.players));
        let mask: u64 = outcome
            .winners_of(game)
            .fold(0, |mask, player| mask | (1u64 << player));
        assert_eq!(mask, outcome.winners[game]);
    }
}

#[test]
fn rejects_invalid_configuration() {
    let cases = [
        SimConfig {
            games: 0,
            ..shared(1)
        },
        SimConfig {
            players: 1,
            ..shared(1)
        },
        SimConfig {
            players: 65,
            ..shared(1)
        },
        SimConfig {
            rounds: 0,
            ..shared(1)
        },
        SimConfig {
            games: u64::MAX,
            ..shared(1)
        },
        SimConfig {
            policy: BankingPolicy::individual_thresholds(200, 50),
            ..individual(1)
        },
    ];

    for config in cases {
        let error = simulate(&config).expect_err("invalid config");
        assert_eq!(error.code(), BankErrorCode::InvalidConfig);
    }
}

#[test]
fn summary_agrees_with_the_outcome() {
    for config in [shared(1_000), individual(1_000)] {
        let outcome: SimOutcome = simulate(&config).expect("valid config");
        let summary = summarize(&outcome);

        assert_eq!(summary.games, outcome.games);
        assert_eq!(summary.players, outcome.players);
        assert_eq!(summary.rolls, outcome.rolls);
        assert_eq!(summary.win_counts.len(), usize::from(outcome.players));
        assert_eq!(
            summary.win_counts.iter().sum::<u64>(),
            outcome
                .winners
                .iter()
                .map(|mask| u64::from(mask.count_ones()))
                .sum::<u64>()
        );
        assert!((summary.win_shares.iter().sum::<f64>() - 1.0).abs() < 1e-9);

        for (player, &mean) in summary.mean_scores.iter().enumerate() {
            let total: u128 = (0..outcome.games as usize)
                .map(|game| u128::from(outcome.scores_of(game)[player]))
                .sum();
            let expected = total as f64 / outcome.games as f64;
            assert!((mean - expected).abs() < 1e-9);
        }
    }
}

#[test]
fn constant_dynamic_threshold_matches_the_shared_policy() {
    for players in 2..=8 {
        let shared = SimConfig {
            players,
            ..shared(500)
        };
        let dynamic = SimConfig {
            policy: BankingPolicy::dynamic_threshold(Param::fixed(0), |_, _| 100),
            ..shared.clone()
        };

        assert_eq!(
            simulate(&dynamic).expect("valid config"),
            simulate(&shared).expect("valid config"),
            "{players} players"
        );
        assert_eq!(
            simulate_parallel(&dynamic).expect("valid config"),
            simulate_parallel(&shared).expect("valid config"),
            "{players} players"
        );
    }
}

#[test]
fn dynamic_threshold_can_capture_state_and_vary_by_round() {
    let cutoff = 60;
    let config = SimConfig {
        policy: BankingPolicy::dynamic_threshold(Param::fixed(0), move |table, _| {
            if table.round <= 5 { cutoff } else { u64::MAX }
        }),
        ..dynamic(1_000)
    };
    let fixed = SimConfig {
        policy: BankingPolicy::shared_threshold(cutoff),
        ..dynamic(1_000)
    };

    let dynamic = simulate(&config).expect("valid config");
    let fixed = simulate(&fixed).expect("valid config");
    assert_ne!(dynamic, fixed, "the round-dependent schedule had no effect");
    assert_eq!(simulate(&config).expect("valid config"), dynamic);
    assert_eq!(simulate_parallel(&config).expect("valid config"), dynamic);
    assert_eq!(simulate_reference(&config).expect("valid config"), dynamic);
}

#[test]
fn random_zero_banks_nobody() {
    let config = random(500, 0.0);
    let outcome = simulate(&config).expect("valid config");

    assert!(outcome.scores.iter().all(|&score| score == 0));
    let everyone = (1u64 << config.players) - 1;
    assert!(outcome.winners.iter().all(|&mask| mask == everyone));
    assert!(
        outcome.rolls > config.games * u64::from(config.rounds) * 3,
        "rounds must run until a second-phase 7"
    );
}

#[test]
fn random_one_banks_every_player_after_the_first_phase() {
    let config = random(500, 1.0);
    let outcome = simulate(&config).expect("valid config");

    assert_eq!(outcome.rolls, config.games * u64::from(config.rounds) * 3);
    for game in 0..outcome.games as usize {
        let scores = outcome.scores_of(game);
        assert!(scores.windows(2).all(|pair| pair[0] == pair[1]));
    }
}

#[test]
fn new_strategies_are_deterministic_and_parallel_safe() {
    for config in [dynamic(2_000), random(2_000, 0.4)] {
        let first = simulate(&config).expect("valid config");
        let second = simulate(&config).expect("valid config");
        let parallel = simulate_parallel(&config).expect("valid config");

        assert_eq!(first, second);
        assert_eq!(first, parallel);
    }
}

#[test]
fn rejects_invalid_random_chance() {
    for bank_chance in [-0.1, 1.1, f64::NAN] {
        let error = simulate(&random(1, bank_chance)).expect_err("invalid chance");
        assert_eq!(error.code(), BankErrorCode::InvalidConfig);
    }
}

#[test]
fn table_view_reports_scores_and_seats() {
    let scores = [10, 40, 25];
    let table = TableView {
        player_count: 3,
        round: 2,
        rounds: 20,
        total: 80,
        seat: 1,
        active: 2,
        second_phase_rolls: 5,
        last_was_double: true,
        doubles_this_round: 1,
        banked: 0b101,
        scores: &scores,
    };

    assert_eq!(table.seat_score(), 40);
    assert_eq!(table.highest_score(), 40);
    assert!(table.seat_leads());
    assert!(!TableView { seat: 2, ..table }.seat_leads());
    assert!(
        !TableView {
            scores: &[40, 40, 25],
            ..table
        }
        .seat_leads()
    );
    assert!(table.is_banked(0));
    assert!(!table.is_banked(1));
    assert!(table.is_banked(2));
}

#[test]
fn shared_threshold_ranges_draw_per_game() {
    let config = SimConfig {
        games: 500,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::shared_threshold_range(10, 300),
        seed: 3,
    };
    let outcome = simulate(&config).expect("valid config");

    let mut game_scores: Vec<u64> = (0..outcome.games as usize)
        .map(|game| {
            let scores = outcome.scores_of(game);
            assert!(scores.windows(2).all(|pair| pair[0] == pair[1]));
            scores[0]
        })
        .collect();
    game_scores.sort_unstable();
    game_scores.dedup();
    assert!(
        game_scores.len() > 1,
        "per-game thresholds did not vary the scores"
    );
}

#[test]
fn dynamic_threshold_base_ranges_match_shared_threshold_ranges() {
    let config = SimConfig {
        games: 500,
        players: 4,
        rounds: 15,
        policy: BankingPolicy::dynamic_threshold(Param::range(25, 150), |_, base| base),
        seed: 5,
    };
    let equivalent = SimConfig {
        policy: BankingPolicy::shared_threshold_range(25, 150),
        ..config.clone()
    };

    assert_eq!(
        simulate(&config).expect("valid config"),
        simulate(&equivalent).expect("valid config")
    );
}

#[test]
fn degenerate_ranges_match_fixed_values() {
    let ranged = SimConfig {
        policy: BankingPolicy::shared_threshold_range(100, 100),
        ..shared(500)
    };
    let fixed = shared(500);

    assert_eq!(
        simulate(&ranged).expect("valid config"),
        simulate(&fixed).expect("valid config")
    );
}

#[test]
fn rejects_invalid_ranges() {
    let cases = [
        BankingPolicy::shared_threshold_range(200, 50),
        BankingPolicy::individual_thresholds(200, 50),
        BankingPolicy::dynamic_threshold(Param::range(200, 50), |_, base| base),
        BankingPolicy::random_range(0.6, 0.2),
        BankingPolicy::random_range(-0.1, 0.5),
        BankingPolicy::Rule {
            rule: Rule::Soft { lo: 150, hi: 50 },
            base: Param::fixed(0),
        },
        BankingPolicy::Rule {
            rule: Rule::RandomThreshold { lo: 150, hi: 50 },
            base: Param::fixed(0),
        },
        BankingPolicy::Rule {
            rule: Rule::Herd { count: 0 },
            base: Param::fixed(0),
        },
        BankingPolicy::Rule {
            rule: Rule::Herd { count: 3 },
            base: Param::fixed(0),
        },
        BankingPolicy::Rule {
            rule: Rule::CatchUp {
                slope: 100,
                cap: 50,
            },
            base: Param::fixed(100),
        },
        BankingPolicy::Rule {
            rule: Rule::CatchUp {
                slope: 100,
                cap: 150,
            },
            base: Param::range(50, 200),
        },
        BankingPolicy::Rule {
            rule: Rule::Solo { target: 50 },
            base: Param::fixed(100),
        },
        BankingPolicy::Rule {
            rule: Rule::Solo { target: 150 },
            base: Param::range(50, 200),
        },
    ];

    for policy in cases {
        let config = SimConfig {
            policy,
            ..shared(1)
        };
        let error = simulate(&config).expect_err("invalid range");
        assert_eq!(error.code(), BankErrorCode::InvalidConfig);
    }
}

#[test]
fn accepts_rule_parameters_that_fit_the_table() {
    for (rule, base) in [
        (Rule::Herd { count: 2 }, Param::fixed(0)),
        (
            Rule::CatchUp {
                slope: 100,
                cap: 200,
            },
            Param::range(50, 200),
        ),
        (Rule::Solo { target: 100 }, Param::fixed(100)),
    ] {
        let config = SimConfig {
            policy: BankingPolicy::Rule { rule, base },
            ..shared(1)
        };
        simulate(&config).expect("valid rule");
    }
}

#[test]
fn rule_always_banks_the_whole_table_on_one_total() {
    let config = SimConfig {
        games: 200,
        policy: BankingPolicy::Rule {
            rule: Rule::Always,
            base: Param::fixed(0),
        },
        ..shared(200)
    };

    let outcome = simulate(&config).expect("valid config");
    for game in 0..outcome.games as usize {
        let row = outcome.scores_of(game);
        assert!(row.iter().all(|&score| score == row[0]));
    }

    let reference = simulate_reference(&config).expect("valid reference");
    assert_eq!(outcome.scores, reference.scores);
    assert_eq!(outcome.winners, reference.winners);
}

#[test]
fn rule_policies_match_the_reference() {
    let rules = [
        Rule::Always,
        Rule::Never,
        Rule::Timid,
        Rule::Vulture,
        Rule::Solo { target: 200 },
        Rule::Opener,
        Rule::Herd { count: 1 },
        Rule::Cover,
        Rule::Pressure,
        Rule::CatchUp {
            slope: 100,
            cap: 1_000,
        },
        Rule::Protect { ahead: 0 },
        Rule::Clinch { margin: 0 },
        Rule::HailMary { deficit: 200 },
        Rule::Pace,
        Rule::Average,
        Rule::RoundScale { percent: 10 },
        Rule::PlayerScale,
        Rule::SeatScale { percent: 10 },
        Rule::Hazard { rolls: 3 },
        Rule::PostDouble,
        Rule::DoubleChase,
        Rule::Soft { lo: 50, hi: 150 },
        Rule::RandomThreshold { lo: 50, hi: 150 },
        Rule::Pavlov { step: 10 },
        Rule::Bandit { step: 10 },
        Rule::CopyWinner,
        Rule::RoundJitter { spread: 20 },
    ];

    for rule in rules {
        for players in [2, 3, 4, 5, 8] {
            let config = SimConfig {
                games: 300,
                players,
                rounds: 10,
                policy: BankingPolicy::Rule {
                    rule,
                    base: Param::fixed(100),
                },
                seed: 7,
            };
            let fast = simulate(&config).expect("valid fast batch");
            let parallel = simulate_parallel(&config).expect("valid parallel batch");
            let reference = simulate_reference(&config).expect("valid reference batch");

            assert_eq!(fast.scores, reference.scores, "{rule:?}, {players} players");
            assert_eq!(
                fast.winners, reference.winners,
                "{rule:?}, {players} players"
            );
            assert_eq!(fast.scores, parallel.scores, "{rule:?}, {players} players");
            assert_eq!(
                fast.winners, parallel.winners,
                "{rule:?}, {players} players"
            );
        }
    }
}

#[test]
fn random_chances_below_one_per_mille_still_bank() {
    let outcome = simulate(&random(2_000, 0.0004)).expect("valid config");

    assert!(outcome.scores.iter().any(|&score| score > 0));
}

#[test]
fn seat_dependent_dynamic_thresholds_match_the_reference() {
    for players in 2..=9 {
        let config = SimConfig {
            games: 300,
            players,
            rounds: 10,
            policy: BankingPolicy::dynamic_threshold(Param::fixed(0), |table, _| {
                if table.seat == 0 { 0 } else { u64::MAX }
            }),
            seed: 7,
        };
        let reference = simulate_reference(&config).expect("valid config");

        assert_eq!(simulate(&config).expect("valid config"), reference);
        assert_eq!(simulate_parallel(&config).expect("valid config"), reference);
        for game in 0..reference.games as usize {
            let row = reference.scores_of(game);
            assert!(row[0] > 0, "{players} players: seat 0 never banked");
            assert!(
                row[1..].iter().all(|&score| score == 0),
                "{players} players"
            );
        }
    }
}

fn game_seeds(seed: u64) -> BTreeSet<u64> {
    (0..1_000).map(|game| game_seed(seed, game)).collect()
}

#[test]
fn stream_seeds_never_share_games() {
    let seed = 42;
    let streams: Vec<u64> = (0..64).map(|stream| stream_seed(seed, stream)).collect();

    assert_eq!(streams.iter().collect::<BTreeSet<_>>().len(), streams.len());
    assert_ne!(stream_seed(seed, 0), stream_seed(seed + 1, 0));
    let mut seen = game_seeds(seed);
    for &stream in &streams {
        let games = game_seeds(stream);
        assert!(seen.is_disjoint(&games), "stream seed {stream}");
        seen.extend(games);
    }
}
