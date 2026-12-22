use bank::{
    BankErrorCode, Dice, GameState, GameStatus, Phase, RollOutcome, active_player, bank,
    create_game, roll, winners,
};

fn new_game() -> GameState {
    create_game(&["Alice", "Bob"], 10).expect("valid game")
}

fn dice(first: u8, second: u8) -> Dice {
    Dice::new(first, second).expect("valid dice")
}

fn roll_ok(state: &GameState, first: u8, second: u8) -> GameState {
    roll(state, dice(first, second)).expect("legal roll")
}

fn at_second_phase(rounds: u32, players: &[&str]) -> GameState {
    let mut game = create_game(players, rounds).expect("valid game");
    for _ in 0..3 {
        game = roll_ok(&game, 1, 2);
    }
    game
}

fn scores(game: &GameState) -> Vec<u64> {
    game.players.iter().map(|player| player.score).collect()
}

fn winner_names(game: &GameState) -> Vec<&str> {
    winners(game)
        .iter()
        .map(|player| player.name.as_str())
        .collect()
}

#[test]
fn starts_a_fresh_game_with_zero_scores_and_the_first_player_active() {
    let game = create_game(&["Alice", "Bob"], 20).expect("valid game");

    assert_eq!(game.status, GameStatus::Playing);
    assert_eq!(game.rounds, 20);
    assert_eq!(game.players.len(), 2);
    assert_eq!(game.players[0].id, "p1");
    assert_eq!(game.players[0].name, "Alice");
    assert_eq!(game.players[0].score, 0);
    assert!(!game.players[0].banked);
    assert_eq!(game.players[1].id, "p2");
    assert_eq!(game.round.number, 1);
    assert_eq!(game.round.phase, Phase::First);
    assert_eq!(game.round.roll_count, 0);
    assert_eq!(game.round.total, 0);
    assert_eq!(game.round.active_player_index, 0);
    assert!(game.round.last_roll.is_none());
    assert_eq!(active_player(&game).expect("active").name, "Alice");
}

#[test]
fn accepts_more_than_two_players() {
    let game = create_game(&["Alice", "Bob", "Carol"], 10).expect("valid game");
    let names: Vec<&str> = game
        .players
        .iter()
        .map(|player| player.name.as_str())
        .collect();
    assert_eq!(names, ["Alice", "Bob", "Carol"]);
}

#[test]
fn rejects_invalid_configuration() {
    let cases: &[(&[&str], u32)] = &[
        (&["Alice"], 10),
        (&["Alice", "Bob"], 0),
        (&["Alice", "  "], 10),
    ];

    for &(players, rounds) in cases {
        let error = create_game(players, rounds).expect_err("invalid config");
        assert_eq!(error.code(), BankErrorCode::InvalidConfig);
    }
}

#[test]
fn first_phase_adds_the_dice_sum_and_advances_the_turn() {
    let next = roll_ok(&new_game(), 2, 3);

    assert_eq!(next.round.total, 5);
    assert_eq!(next.round.roll_count, 1);
    assert_eq!(next.round.phase, Phase::First);
    assert_eq!(next.round.active_player_index, 1);
    assert_eq!(active_player(&next).expect("active").name, "Bob");

    let last = next.round.last_roll.as_ref().expect("last roll");
    assert_eq!(last.player_id, "p1");
    assert_eq!(last.dice, dice(2, 3));
    assert_eq!(last.phase, Phase::First);
    assert_eq!(last.outcome, RollOutcome::Points);
    assert_eq!(last.total, 5);
}

#[test]
fn first_phase_scores_a_7_as_70_without_ending_the_round() {
    let next = roll_ok(&new_game(), 3, 4);

    assert_eq!(next.round.total, 70);
    assert_eq!(next.round.number, 1);
    assert_eq!(next.status, GameStatus::Playing);
    assert_eq!(next.round.phase, Phase::First);
}

#[test]
fn first_phase_doubles_add_only_their_face_value() {
    let next = roll_ok(&new_game(), 5, 5);

    assert_eq!(next.round.total, 10);
    assert_eq!(
        next.round.last_roll.as_ref().expect("last roll").outcome,
        RollOutcome::Points
    );
}

#[test]
fn switches_to_the_second_phase_after_the_third_roll() {
    let mut game = new_game();
    game = roll_ok(&game, 1, 2);
    game = roll_ok(&game, 1, 2);
    assert_eq!(game.round.phase, Phase::First);

    game = roll_ok(&game, 1, 2);
    assert_eq!(game.round.phase, Phase::Second);
    assert_eq!(game.round.roll_count, 3);
    assert_eq!(game.round.total, 9);
}

#[test]
fn first_phase_cycles_turns_in_player_order() {
    let mut game = create_game(&["Alice", "Bob", "Carol"], 10).expect("valid game");

    game = roll_ok(&game, 1, 1);
    assert_eq!(active_player(&game).expect("active").name, "Bob");
    game = roll_ok(&game, 1, 1);
    assert_eq!(active_player(&game).expect("active").name, "Carol");
    game = roll_ok(&game, 1, 1);
    assert_eq!(active_player(&game).expect("active").name, "Alice");
    assert_eq!(game.round.phase, Phase::Second);
}

#[test]
fn roll_leaves_the_previous_state_untouched() {
    let game = new_game();
    let next = roll_ok(&game, 6, 6);

    assert_eq!(game.round.total, 0);
    assert_eq!(game.round.roll_count, 0);
    assert_eq!(next.round.total, 12);
}

#[test]
fn second_phase_adds_a_normal_roll_to_the_shared_bank() {
    let next = roll_ok(&at_second_phase(10, &["Alice", "Bob"]), 5, 3);

    assert_eq!(next.round.total, 17);
    assert_eq!(next.round.phase, Phase::Second);
    assert_eq!(active_player(&next).expect("active").name, "Alice");

    let last = next.round.last_roll.as_ref().expect("last roll");
    assert_eq!(last.player_id, "p2");
    assert_eq!(last.dice, dice(5, 3));
    assert_eq!(last.phase, Phase::Second);
    assert_eq!(last.outcome, RollOutcome::Points);
    assert_eq!(last.total, 17);
}

#[test]
fn second_phase_doubles_the_bank_instead_of_adding_the_dice() {
    let next = roll_ok(&at_second_phase(10, &["Alice", "Bob"]), 4, 4);

    assert_eq!(next.round.total, 18);
    assert_eq!(
        next.round.last_roll.as_ref().expect("last roll").outcome,
        RollOutcome::Doubles
    );
}

#[test]
fn second_phase_compounds_doubles() {
    let mut game = at_second_phase(10, &["Alice", "Bob"]);
    game = roll_ok(&game, 4, 4);
    game = roll_ok(&game, 4, 4);

    assert_eq!(game.round.total, 36);
}

#[test]
fn second_phase_7_wipes_the_bank_and_ends_the_round() {
    let mut game = at_second_phase(10, &["Alice", "Bob"]);
    game = roll_ok(&game, 5, 3);
    let next = roll_ok(&game, 3, 4);

    assert_eq!(next.round.number, 2);
    assert_eq!(next.round.total, 0);
    assert_eq!(next.round.phase, Phase::First);
    assert_eq!(next.round.roll_count, 0);
    assert_eq!(next.status, GameStatus::Playing);
    assert_eq!(scores(&next), [0, 0]);
    assert!(next.players.iter().all(|player| !player.banked));
    assert_eq!(active_player(&next).expect("active").name, "Bob");
}

#[test]
fn next_round_starts_after_the_player_who_rolled_the_7() {
    let mut game = at_second_phase(2, &["Alice", "Bob", "Carol"]);
    game = roll_ok(&game, 1, 2);
    game = roll_ok(&game, 1, 2);
    game = roll_ok(&game, 3, 4);

    assert_eq!(game.round.number, 2);
    assert_eq!(active_player(&game).expect("active").name, "Alice");
}

#[test]
fn final_round_bust_finishes_the_game() {
    let next = roll_ok(&at_second_phase(1, &["Alice", "Bob"]), 3, 4);

    assert_eq!(next.status, GameStatus::Finished);
    assert_eq!(next.round.number, 1);
    assert!(active_player(&next).is_none());
}

#[test]
fn roll_leaves_the_previous_second_phase_state_untouched() {
    let game = at_second_phase(10, &["Alice", "Bob"]);
    let next = roll_ok(&game, 4, 4);

    assert_eq!(game.round.total, 9);
    assert_eq!(next.round.total, 18);
}

#[test]
fn banking_adds_the_shared_total_and_keeps_the_bank() {
    let next = bank(&at_second_phase(10, &["Alice", "Bob"]), "p1").expect("legal bank");

    assert_eq!(next.players[0].score, 9);
    assert!(next.players[0].banked);
    assert_eq!(next.round.total, 9);
    assert_eq!(active_player(&next).expect("active").name, "Bob");
}

#[test]
fn allows_a_player_to_bank_out_of_turn_without_changing_the_turn() {
    let next = bank(&at_second_phase(10, &["Alice", "Bob"]), "p1").expect("legal bank");

    assert_eq!(active_player(&next).expect("active").name, "Bob");
}

#[test]
fn only_allows_one_bank_per_player_per_round() {
    let game = bank(&at_second_phase(10, &["Alice", "Bob"]), "p1").expect("legal bank");
    let error = bank(&game, "p1").expect_err("already banked");

    assert_eq!(error.code(), BankErrorCode::AlreadyBanked);
}

#[test]
fn rejects_banking_during_the_first_phase() {
    let game = new_game();
    let error = bank(&game, "p1").expect_err("wrong phase");

    assert_eq!(error.code(), BankErrorCode::WrongPhase);
}

#[test]
fn rejects_unknown_players() {
    let error = bank(&at_second_phase(10, &["Alice", "Bob"]), "nobody").expect_err("unknown");

    assert_eq!(error.code(), BankErrorCode::UnknownPlayer);
}

#[test]
fn passes_the_turn_when_the_active_player_banks() {
    let next = bank(&at_second_phase(10, &["Alice", "Bob"]), "p2").expect("legal bank");

    assert_eq!(active_player(&next).expect("active").name, "Alice");
}

#[test]
fn skips_banked_players_when_passing_the_turn() {
    let mut game = at_second_phase(10, &["Alice", "Bob", "Carol"]);
    game = bank(&game, "p2").expect("legal bank");
    game = bank(&game, "p1").expect("legal bank");

    assert_eq!(active_player(&game).expect("active").name, "Carol");
}

#[test]
fn keeps_the_last_player_rolling_until_they_bank_or_bust() {
    let mut game = at_second_phase(10, &["Alice", "Bob"]);
    game = bank(&game, "p1").expect("legal bank");
    game = roll_ok(&game, 5, 3);

    assert_eq!(active_player(&game).expect("active").name, "Bob");
    assert_eq!(game.round.total, 17);

    game = bank(&game, "p2").expect("legal bank");
    assert_eq!(game.round.number, 2);
    assert_eq!(scores(&game), [9, 17]);
}

#[test]
fn ends_the_round_when_everyone_has_banked() {
    let mut game = at_second_phase(10, &["Alice", "Bob", "Carol"]);
    game = bank(&game, "p1").expect("legal bank");
    game = bank(&game, "p2").expect("legal bank");
    game = bank(&game, "p3").expect("legal bank");

    assert_eq!(game.round.number, 2);
    assert_eq!(game.round.phase, Phase::First);
    assert_eq!(game.round.total, 0);
    assert_eq!(scores(&game), [9, 9, 9]);
    assert!(game.players.iter().all(|player| !player.banked));
    assert_eq!(active_player(&game).expect("active").name, "Alice");
}

#[test]
fn next_round_starts_after_the_last_player_to_bank() {
    let mut game = at_second_phase(10, &["Alice", "Bob", "Carol"]);
    game = bank(&game, "p3").expect("legal bank");
    game = bank(&game, "p1").expect("legal bank");
    game = bank(&game, "p2").expect("legal bank");

    assert_eq!(game.round.number, 2);
    assert_eq!(active_player(&game).expect("active").name, "Carol");
}

#[test]
fn a_7_keeps_only_banked_scores() {
    let mut game = at_second_phase(10, &["Alice", "Bob"]);
    game = bank(&game, "p1").expect("legal bank");
    game = roll_ok(&game, 3, 4);

    assert_eq!(game.round.number, 2);
    assert_eq!(scores(&game), [9, 0]);
    assert!(game.players.iter().all(|player| !player.banked));
}

#[test]
fn picks_the_highest_score_after_the_configured_rounds() {
    let mut game = at_second_phase(1, &["Alice", "Bob"]);
    game = bank(&game, "p1").expect("legal bank");
    game = roll_ok(&game, 5, 3);
    game = bank(&game, "p2").expect("legal bank");

    assert_eq!(game.status, GameStatus::Finished);
    assert_eq!(winner_names(&game), ["Bob"]);
}

#[test]
fn returns_every_player_tied_for_the_highest_score() {
    let mut game = at_second_phase(1, &["Alice", "Bob"]);
    game = bank(&game, "p1").expect("legal bank");
    game = bank(&game, "p2").expect("legal bank");

    assert_eq!(game.status, GameStatus::Finished);
    assert_eq!(winner_names(&game), ["Alice", "Bob"]);
}

#[test]
fn returns_no_winners_while_the_game_is_running() {
    assert!(winners(&at_second_phase(10, &["Alice", "Bob"])).is_empty());
}

#[test]
fn rejects_rolls_and_banks_after_the_game_is_over() {
    let mut game = at_second_phase(1, &["Alice", "Bob"]);
    game = bank(&game, "p1").expect("legal bank");
    game = bank(&game, "p2").expect("legal bank");

    assert_eq!(
        roll(&game, dice(1, 2)).expect_err("game over").code(),
        BankErrorCode::GameOver
    );
    assert_eq!(
        bank(&game, "p1").expect_err("game over").code(),
        BankErrorCode::GameOver
    );
    assert!(active_player(&game).is_none());
}

#[test]
fn every_first_phase_7_scores_70_without_ending_the_round() {
    let mut game = create_game(&["Alice", "Bob", "Carol"], 10).expect("valid game");
    game = roll_ok(&game, 3, 4);
    game = roll_ok(&game, 1, 6);
    game = roll_ok(&game, 5, 2);

    assert_eq!(game.round.total, 210);
    assert_eq!(game.round.phase, Phase::Second);
    assert_eq!(game.round.number, 1);
    assert_eq!(game.status, GameStatus::Playing);
}

#[test]
fn moves_to_the_second_phase_when_the_third_roll_is_a_7() {
    let mut game = create_game(&["Alice", "Bob"], 10).expect("valid game");
    game = roll_ok(&game, 1, 2);
    game = roll_ok(&game, 1, 2);
    game = roll_ok(&game, 3, 4);

    assert_eq!(game.round.total, 76);
    assert_eq!(game.round.phase, Phase::Second);
}

#[test]
fn cloned_state_resumes_identically() {
    let mut game = create_game(&["Alice", "Bob"], 2).expect("valid game");
    game = roll_ok(&game, 2, 3);
    game = roll_ok(&game, 6, 1);

    let restored = game.clone();
    assert_eq!(restored, game);
    assert_eq!(roll_ok(&restored, 4, 4), roll_ok(&game, 4, 4));
}

#[test]
fn rejects_invalid_dice_at_construction() {
    for (first, second) in [(0, 3), (3, 7), (3, 0), (7, 1)] {
        let error = Dice::new(first, second).expect_err("invalid dice");
        assert_eq!(error.code(), BankErrorCode::InvalidDice);
    }
}

#[test]
fn roll_rejects_dice_built_without_validation() {
    for dice in [
        Dice {
            first: 0,
            second: 3,
        },
        Dice {
            first: 3,
            second: 9,
        },
        Dice {
            first: 255,
            second: 255,
        },
    ] {
        let error = roll(&new_game(), dice).expect_err("invalid dice");
        assert_eq!(error.code(), BankErrorCode::InvalidDice);
    }
}

#[test]
fn roll_reports_an_out_of_range_active_player() {
    let mut game = new_game();
    game.round.active_player_index = 5;

    let error = roll(&game, dice(1, 2)).expect_err("unknown player");
    assert_eq!(error.code(), BankErrorCode::UnknownPlayer);
}

#[test]
fn saturates_the_bank_and_scores_instead_of_overflowing() {
    let mut game = create_game(&["Alice", "Bob"], 2).expect("valid game");
    for _ in 0..2 {
        for _ in 0..3 {
            game = roll_ok(&game, 1, 2);
        }
        for _ in 0..70 {
            game = roll_ok(&game, 1, 1);
        }
        assert_eq!(game.round.total, u64::MAX);
        game = roll_ok(&game, 2, 3);
        assert_eq!(game.round.total, u64::MAX);
        game = bank(&game, "p1").expect("legal bank");
        game = bank(&game, "p2").expect("legal bank");
    }

    assert_eq!(scores(&game), [u64::MAX, u64::MAX]);
}
