use bank::{
    BankErrorCode, BankingPolicy, HarnessConfig, Param, Rule, SeatAssignment, SimConfig,
    SimOutcome, StrategySpec, TableView, WinTally, run, simulate, simulate_reference,
};

fn harness(policy: BankingPolicy, players: u8, games: u64) -> HarnessConfig {
    let strategy = StrategySpec::from_policy("test", policy);
    HarnessConfig::new(
        games,
        players,
        20,
        42,
        SeatAssignment::new(std::slice::from_ref(&strategy), &strategy),
    )
    .expect("valid harness config")
}

fn batch(policy: BankingPolicy, players: u8, games: u64) -> SimConfig {
    SimConfig {
        games,
        players,
        rounds: 20,
        policy,
        seed: 42,
    }
}

fn rule(rule: Rule) -> BankingPolicy {
    BankingPolicy::Rule {
        rule,
        base: Param::fixed(100),
    }
}

fn win_counts(outcome: &SimOutcome) -> Vec<u64> {
    let mut counts = vec![0u64; usize::from(outcome.players)];
    for &mask in &outcome.winners {
        let mut remaining = mask;
        while remaining != 0 {
            counts[remaining.trailing_zeros() as usize] += 1;
            remaining &= remaining - 1;
        }
    }
    counts
}

#[test]
fn uniform_mixed_matches_the_batch_simulator() {
    let policies = [
        BankingPolicy::shared_threshold(100),
        BankingPolicy::individual_thresholds(50, 200),
        BankingPolicy::random(0.4),
        BankingPolicy::random(0.0),
        BankingPolicy::random(1.0),
        BankingPolicy::dynamic_threshold(Param::fixed(120), |table, base| {
            if table.seat_score() < table.highest_score() {
                base / 2
            } else {
                base
            }
        }),
        rule(Rule::Pavlov { step: 10 }),
        rule(Rule::Bandit { step: 10 }),
        rule(Rule::CopyWinner),
        rule(Rule::RoundJitter { spread: 20 }),
        rule(Rule::Cover),
        rule(Rule::Pressure),
        rule(Rule::Timid),
        rule(Rule::Soft { lo: 50, hi: 150 }),
        rule(Rule::RandomThreshold { lo: 50, hi: 150 }),
    ];

    for policy in policies {
        for players in 2..=8 {
            let config = harness(policy.clone(), players, 1_000);
            let mut last_seats = Vec::new();
            let report = run(&config, |progress| {
                last_seats = progress.seat_wins.iter().map(WinTally::total).collect();
            })
            .expect("valid config");

            let reference = simulate(&batch(policy.clone(), players, 1_000)).expect("valid batch");
            assert_eq!(
                report.rolls, reference.rolls,
                "{policy:?}, {players} players"
            );
            assert_eq!(
                last_seats,
                win_counts(&reference),
                "{policy:?}, {players} players"
            );
            assert_eq!(report.games, 1_000);
            assert_eq!(report.dice.iter().sum::<u64>(), report.rolls);
        }
    }
}

#[test]
fn wide_tables_match_the_reference_simulator() {
    let policy = BankingPolicy::individual_thresholds(50, 200);
    let config = harness(policy.clone(), 9, 500);
    let mut last_seats = Vec::new();
    let report = run(&config, |progress| {
        last_seats = progress.seat_wins.iter().map(WinTally::total).collect();
    })
    .expect("valid config");
    let reference = simulate_reference(&batch(policy, 9, 500)).expect("valid batch");

    assert_eq!(report.rolls, reference.rolls);
    assert_eq!(last_seats, win_counts(&reference));
}

#[test]
fn mixed_runs_are_deterministic() {
    let first = StrategySpec::parse("rand_60").expect("valid spec");
    let second = StrategySpec::parse("ind_50-200").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(
        2_000,
        4,
        20,
        11,
        SeatAssignment::new(&[first, second], &baseline),
    )
    .expect("valid config");

    let left = run(&config, |_| {}).expect("valid config");
    let right = run(&config, |_| {}).expect("valid config");

    assert_eq!(left.games, right.games);
    assert_eq!(left.rolls, right.rolls);
    assert_eq!(left.dice, right.dice);
    assert_eq!(left.busts, right.busts);
    for (left, right) in left.strategies.iter().zip(&right.strategies) {
        assert_eq!(left.label, right.label);
        assert_eq!(left.games_won, right.games_won);
        assert_eq!(left.wins, right.wins);
        assert_eq!(left.win_share.to_bits(), right.win_share.to_bits());
    }
}

#[test]
fn an_always_bank_seat_beats_a_never_bank_seat() {
    let aggressive = StrategySpec::parse("rand_100").expect("valid spec");
    let passive = StrategySpec::parse("rand_0").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(
        500,
        2,
        20,
        3,
        SeatAssignment::new(&[aggressive, passive], &baseline),
    )
    .expect("valid config");
    let report = run(&config, |_| {}).expect("valid config");

    let aggressive = report
        .strategies
        .iter()
        .find(|strategy| strategy.label == "rand_100")
        .expect("aggressive strategy");
    let passive = report
        .strategies
        .iter()
        .find(|strategy| strategy.label == "rand_0")
        .expect("passive strategy");

    assert_eq!(passive.games_won, 0);
    assert_eq!(passive.win_share, 0.0);
    assert_eq!(aggressive.games_won, report.games);
    assert_eq!(aggressive.wins.outright(), report.games);
    assert_eq!(aggressive.win_share, 1.0);
    assert_eq!(aggressive.seat_win_share, 1.0);
    assert_eq!(report.winners, vec!["rand_100".to_owned()]);
}

fn never_table(labels: &[&str]) -> HarnessConfig {
    let strategies: Vec<StrategySpec> = labels
        .iter()
        .map(|&label| {
            StrategySpec::from_policy(
                label,
                StrategySpec::parse("never").expect("valid spec").policy,
            )
        })
        .collect();
    HarnessConfig::new(
        100,
        4,
        10,
        1,
        SeatAssignment::new(&strategies, &strategies[0]),
    )
    .expect("valid config")
}

#[test]
fn tied_seats_split_each_win() {
    let mut last_seats = Vec::new();
    let report = run(&never_table(&["a", "b", "c", "d"]), |progress| {
        last_seats = progress.seat_wins.to_vec();
    })
    .expect("valid config");

    for tally in &last_seats {
        assert_eq!(tally.by_tie_size(), &[0, 0, 0, 100]);
        assert_eq!(tally.credit(), 25.0);
    }
    for strategy in &report.strategies {
        assert_eq!(strategy.games_won, 100);
        assert_eq!(strategy.wins.outright(), 0);
        assert_eq!(strategy.win_share, 0.25);
        assert_eq!(strategy.seat_win_share, 0.25);
    }
    assert_eq!(report.winners, vec!["a", "b", "c", "d"]);
}

#[test]
fn a_strategy_tied_with_itself_shares_across_its_seats() {
    let report = run(&never_table(&["never"]), |_| {}).expect("valid config");

    let strategy = &report.strategies[0];
    assert_eq!(strategy.wins.total(), 400);
    assert_eq!(strategy.win_share, 1.0);
    assert_eq!(strategy.seat_win_share, 0.25);
}

#[test]
fn a_single_strategy_table_gives_each_seat_exactly_its_fair_share() {
    let strategy = StrategySpec::parse("rand_50").expect("valid spec");
    for players in [2, 4, 7] {
        let config = HarnessConfig::new(
            2_000,
            players,
            10,
            5,
            SeatAssignment::new(std::slice::from_ref(&strategy), &strategy),
        )
        .expect("valid config");
        let report = run(&config, |_| {}).expect("valid config");

        assert_eq!(report.strategies[0].win_share, 1.0);
        assert_eq!(
            report.strategies[0].seat_win_share,
            1.0 / f64::from(players)
        );
    }
}

#[test]
fn win_shares_total_one_per_game() {
    let first = StrategySpec::parse("rand_60").expect("valid spec");
    let second = StrategySpec::parse("cover_50").expect("valid spec");
    let baseline = StrategySpec::parse("never").expect("valid spec");
    let config = HarnessConfig::new(
        3_000,
        5,
        10,
        23,
        SeatAssignment::new(&[first, second], &baseline),
    )
    .expect("valid config");
    let mut credit = 0.0;
    let report = run(&config, |progress| {
        credit = progress.seat_wins.iter().map(WinTally::credit).sum();
    })
    .expect("valid config");

    assert!((credit - report.games as f64).abs() < 1e-6, "{credit}");
    let shares: f64 = report
        .strategies
        .iter()
        .map(|strategy| strategy.win_share)
        .sum();
    assert!((shares - 1.0).abs() < 1e-12, "{shares}");
}

#[test]
fn progress_fires_once_per_batch() {
    let strategy = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(
        1_000,
        3,
        10,
        5,
        SeatAssignment::new(std::slice::from_ref(&strategy), &strategy),
    )
    .expect("valid config")
    .with_batch_size(100);

    let mut updates = 0;
    let mut last = 0;
    let report = run(&config, |progress| {
        updates += 1;
        assert_eq!(progress.games_total, 1_000);
        assert!(progress.games_done > last);
        last = progress.games_done;
        assert!(progress.fraction() <= 1.0);
    })
    .expect("valid config");

    assert_eq!(updates, 10);
    assert_eq!(last, 1_000);
    assert_eq!(report.games, 1_000);
}

#[test]
fn batch_size_does_not_change_results() {
    let first = StrategySpec::parse("rand_60").expect("valid spec");
    let second = StrategySpec::parse("ind_50-200").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(
        5_000,
        4,
        20,
        17,
        SeatAssignment::new(&[first, second], &baseline),
    )
    .expect("valid config");

    let small = run(&config.clone().with_batch_size(37), |_| {}).expect("valid config");
    let large = run(&config.with_batch_size(5_000), |_| {}).expect("valid config");

    assert_eq!(small.games, large.games);
    assert_eq!(small.rolls, large.rolls);
    assert_eq!(small.dice, large.dice);
    assert_eq!(small.busts, large.busts);
    assert_eq!(small.winners, large.winners);
    for (left, right) in small.strategies.iter().zip(&large.strategies) {
        assert_eq!(left.label, right.label);
        assert_eq!(left.games_won, right.games_won);
        assert_eq!(left.wins, right.wins);
        assert_eq!(left.win_share.to_bits(), right.win_share.to_bits());
    }
}

#[test]
fn bust_percentiles_are_ordered() {
    let strategy = StrategySpec::parse("rand_30").expect("valid spec");
    let config = HarnessConfig::new(
        2_000,
        4,
        10,
        9,
        SeatAssignment::new(std::slice::from_ref(&strategy), &strategy),
    )
    .expect("valid config");
    let report = run(&config, |_| {}).expect("valid config");

    assert!(report.busts.rounds > 0);
    assert!(report.busts.p50 <= report.busts.p95);
    assert!(report.busts.p95 <= report.busts.p99);
}

#[test]
fn reports_are_sorted_by_seat_win_share() {
    let strategy = StrategySpec::parse("rand_60").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(2_000, 4, 10, 9, SeatAssignment::new(&[strategy], &baseline))
        .expect("valid config");
    let report = run(&config, |_| {}).expect("valid config");

    assert_eq!(report.strategies.len(), 2);
    assert!(
        report.strategies[0].seat_win_share >= report.strategies[1].seat_win_share,
        "{:?}",
        report.strategies
    );
    assert_eq!(report.winners, vec![report.strategies[0].label.clone()]);
}

#[test]
fn rejects_invalid_requests() {
    let strategy = StrategySpec::parse("rand_50").expect("valid spec");
    let assignment = SeatAssignment::new(std::slice::from_ref(&strategy), &strategy);
    assert_eq!(
        HarnessConfig::new(0, 4, 10, 1, assignment)
            .expect_err("zero games")
            .code(),
        BankErrorCode::InvalidConfig
    );
    assert!(HarnessConfig::new(10, 1, 10, 1, assignment).is_err());
    assert!(HarnessConfig::new(10, 4, 0, 1, assignment).is_err());

    let ranged = StrategySpec::from_policy("bad", BankingPolicy::random_range(0.8, 0.2));
    assert!(HarnessConfig::new(10, 4, 10, 1, SeatAssignment::new(&[ranged], &strategy)).is_err());

    let too_many = vec![
        StrategySpec::parse("rand_10").expect("valid spec"),
        StrategySpec::parse("rand_20").expect("valid spec"),
        StrategySpec::parse("rand_30").expect("valid spec"),
        StrategySpec::parse("rand_40").expect("valid spec"),
        StrategySpec::parse("rand_50").expect("valid spec"),
    ];
    assert!(HarnessConfig::new(10, 4, 10, 1, SeatAssignment::new(&too_many, &strategy)).is_err());
}

#[test]
fn dynamic_seats_are_evaluated_per_decision() {
    let early = StrategySpec::parse("dyn_early_100").expect("valid spec");
    let behind = StrategySpec::parse("dyn_behind_200").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let config = HarnessConfig::new(
        1_000,
        3,
        20,
        2,
        SeatAssignment::new(&[early, behind], &baseline),
    )
    .expect("valid config");
    let report = run(&config, |_| {}).expect("valid config");

    assert_eq!(report.games, 1_000);
    assert_eq!(report.dice.iter().sum::<u64>(), report.rolls);
    assert_eq!(
        report
            .strategies
            .iter()
            .map(|strategy| strategy.seats.len())
            .sum::<usize>(),
        3
    );
}

#[test]
fn dyn_ahead_halves_the_threshold_only_for_a_strict_leader() {
    let BankingPolicy::DynamicThreshold { threshold, .. } = StrategySpec::parse("dyn_ahead_100")
        .expect("valid spec")
        .policy
    else {
        panic!("dyn_ahead is a dynamic threshold");
    };
    let at = |scores: &[u64]| {
        let table = TableView {
            player_count: scores.len() as u8,
            round: 2,
            rounds: 10,
            total: 0,
            seat: 0,
            active: 0,
            second_phase_rolls: 0,
            last_was_double: false,
            doubles_this_round: 0,
            banked: 0,
            scores,
        };
        threshold(&table, 100)
    };

    assert_eq!(at(&[60, 50, 20]), 50);
    assert_eq!(at(&[50, 50, 20]), 100);
    assert_eq!(at(&[0, 0, 0]), 100);
}

#[test]
fn rejects_a_herd_larger_than_the_rest_of_the_table() {
    let herd = StrategySpec::parse("herd_3").expect("valid spec");
    let baseline = StrategySpec::parse("rand_50").expect("valid spec");
    let assignment = SeatAssignment::new(std::slice::from_ref(&herd), &baseline);

    let error = HarnessConfig::new(10, 3, 10, 1, assignment).expect_err("herd too large");
    assert_eq!(error.code(), BankErrorCode::InvalidConfig);
    HarnessConfig::new(10, 4, 10, 1, assignment).expect("herd fits");
}
