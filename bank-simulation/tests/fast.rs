use bank::{
    BankErrorCode, Dice, FastGame, GameState, GameStatus, Phase, active_player, bank, create_game,
    roll, winners,
};

fn dice(first: u8, second: u8) -> Dice {
    Dice::new(first, second).expect("valid dice")
}

fn pure_roll(state: &GameState, first: u8, second: u8) -> GameState {
    roll(state, dice(first, second)).expect("legal roll")
}

fn compare(fast: &FastGame, pure: &GameState) {
    let pure_scores: Vec<u64> = pure.players.iter().map(|player| player.score).collect();
    assert_eq!(fast.scores, pure_scores);
    for (index, player) in pure.players.iter().enumerate() {
        assert_eq!(fast.banked & (1u64 << index) != 0, player.banked);
    }
    assert_eq!(fast.round_number, pure.round.number);
    assert_eq!(fast.phase, pure.round.phase);
    assert_eq!(fast.roll_count, pure.round.roll_count);
    assert_eq!(fast.total, pure.round.total);
    assert_eq!(usize::from(fast.active), pure.round.active_player_index);
    assert_eq!(fast.status, pure.status);
    assert_eq!(
        fast.active_player(),
        if pure.status == GameStatus::Finished {
            None
        } else {
            Some(pure.round.active_player_index as u8)
        }
    );
    let pure_winners: Vec<u8> = winners(pure)
        .iter()
        .map(|winner| {
            pure.players
                .iter()
                .position(|player| player.id == winner.id)
                .expect("winner in roster") as u8
        })
        .collect();
    assert_eq!(fast.winner_indices(), pure_winners);
}

#[test]
fn matches_the_pure_engine_through_the_documented_example() {
    let mut fast = FastGame::new(2, 1).expect("valid game");
    let mut pure = create_game(&["Alice", "Bob"], 1).expect("valid game");

    fast.roll(5, 2).expect("legal roll");
    pure = pure_roll(&pure, 5, 2);
    compare(&fast, &pure);
    assert_eq!(fast.total, 70);

    fast.roll(3, 3).expect("legal roll");
    pure = pure_roll(&pure, 3, 3);
    compare(&fast, &pure);
    assert_eq!(fast.total, 76);

    fast.roll(1, 4).expect("legal roll");
    pure = pure_roll(&pure, 1, 4);
    compare(&fast, &pure);
    assert_eq!(fast.phase, Phase::Second);
    assert_eq!(fast.total, 81);

    fast.bank(0).expect("legal bank");
    pure = bank(&pure, "p1").expect("legal bank");
    compare(&fast, &pure);
    assert_eq!(fast.scores[0], 81);

    fast.roll(4, 4).expect("legal roll");
    pure = pure_roll(&pure, 4, 4);
    compare(&fast, &pure);
    assert_eq!(fast.total, 162);

    fast.bank(1).expect("legal bank");
    pure = bank(&pure, "p2").expect("legal bank");
    compare(&fast, &pure);
    assert_eq!(fast.status, GameStatus::Finished);
    assert_eq!(fast.winner_indices(), [1]);
}

#[test]
fn snapshots_into_the_immutable_state_shape() {
    let mut fast = FastGame::new(2, 1).expect("valid game");
    fast.roll(5, 2).expect("legal roll");

    let snapshot = fast.snapshot();
    assert_eq!(snapshot.rounds, 1);
    assert_eq!(snapshot.status, GameStatus::Playing);
    assert_eq!(snapshot.players[0].id, "p1");
    assert_eq!(snapshot.players[0].name, "Player 1");
    assert_eq!(snapshot.players[0].score, 0);
    assert!(!snapshot.players[0].banked);
    assert_eq!(snapshot.round.number, 1);
    assert_eq!(snapshot.round.phase, Phase::First);
    assert_eq!(snapshot.round.roll_count, 1);
    assert_eq!(snapshot.round.total, 70);
    assert_eq!(snapshot.round.active_player_index, 1);
    assert!(snapshot.round.last_roll.is_none());
}

#[test]
fn snapshots_into_a_state_the_pure_engine_can_continue() {
    let mut fast = FastGame::new(2, 1).expect("valid game");
    fast.roll(1, 2).expect("legal roll");
    fast.roll(1, 2).expect("legal roll");
    fast.roll(1, 2).expect("legal roll");
    fast.bank(0).expect("legal bank");

    let pure = fast.snapshot();
    let next = pure_roll(&pure, 4, 4);

    assert_eq!(next.round.total, 18);
    assert_eq!(
        next.round.last_roll.as_ref().expect("last roll").dice,
        dice(4, 4)
    );
    assert_eq!(active_player(&next).expect("active").id, "p2");
}

#[test]
fn starts_the_next_round_after_the_player_who_ended_it() {
    let mut bust = FastGame::new(3, 2).expect("valid game");
    for _ in 0..5 {
        bust.roll(1, 2).expect("legal roll");
    }
    bust.roll(3, 4).expect("legal roll");
    assert_eq!(bust.round_number, 2);
    assert_eq!(bust.active, 0);

    let mut banked = FastGame::new(3, 2).expect("valid game");
    for _ in 0..3 {
        banked.roll(1, 2).expect("legal roll");
    }
    banked.bank(2).expect("legal bank");
    banked.bank(0).expect("legal bank");
    banked.bank(1).expect("legal bank");
    assert_eq!(banked.round_number, 2);
    assert_eq!(banked.active, 2);
}

#[test]
fn rejects_illegal_actions_with_the_shared_error_codes() {
    let mut fast = FastGame::new(2, 1).expect("valid game");

    assert_eq!(
        fast.bank(0).expect_err("wrong phase").code(),
        BankErrorCode::WrongPhase
    );
    assert_eq!(
        fast.roll(0, 3).expect_err("invalid dice").code(),
        BankErrorCode::InvalidDice
    );

    fast.roll(1, 2).expect("legal roll");
    fast.roll(1, 2).expect("legal roll");
    fast.roll(1, 2).expect("legal roll");
    fast.bank(0).expect("legal bank");

    assert_eq!(
        fast.bank(0).expect_err("already banked").code(),
        BankErrorCode::AlreadyBanked
    );
    assert_eq!(
        fast.bank(99).expect_err("unknown player").code(),
        BankErrorCode::UnknownPlayer
    );

    fast.bank(1).expect("legal bank");
    assert_eq!(
        fast.roll(1, 2).expect_err("game over").code(),
        BankErrorCode::GameOver
    );
}

struct Lcg(u32);

impl Lcg {
    fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(self.0) / 4_294_967_296.0
    }

    fn die(&mut self) -> u8 {
        (self.next_f64() * 6.0) as u8 + 1
    }
}

#[test]
fn matches_the_pure_engine_through_random_games() {
    for seed in 1..=20u32 {
        let mut rng = Lcg(seed);
        let player_count = 2 + (seed % 3);
        let rounds = 1 + (seed % 5);
        let names = &["Alice", "Bob", "Carol", "Dave"][..player_count as usize];
        let mut pure = create_game(names, rounds).expect("valid game");
        let mut fast = FastGame::new(player_count as u8, rounds).expect("valid game");
        let mut steps = 0;

        compare(&fast, &pure);

        while pure.status == GameStatus::Playing {
            steps += 1;
            assert!(steps < 100_000, "game did not finish");

            if pure.round.phase == Phase::Second && rng.next_f64() < 0.2 {
                let eligible: Vec<usize> = pure
                    .players
                    .iter()
                    .enumerate()
                    .filter(|(_, player)| !player.banked)
                    .map(|(index, _)| index)
                    .collect();
                let index = eligible[(rng.next_f64() * eligible.len() as f64) as usize];
                pure = bank(&pure, &pure.players[index].id).expect("legal bank");
                fast.bank(index as u8).expect("legal bank");
            } else {
                let first = rng.die();
                let second = rng.die();
                pure = pure_roll(&pure, first, second);
                fast.roll(first, second).expect("legal roll");
            }

            compare(&fast, &pure);
        }
    }
}

#[test]
fn saturates_the_bank_and_scores_instead_of_overflowing() {
    let mut fast = FastGame::new(2, 2).expect("valid game");
    for _ in 0..2 {
        for _ in 0..3 {
            fast.roll(1, 2).expect("legal roll");
        }
        for _ in 0..70 {
            fast.roll(1, 1).expect("legal roll");
        }
        assert_eq!(fast.total, u64::MAX);
        fast.roll(2, 3).expect("legal roll");
        assert_eq!(fast.total, u64::MAX);
        fast.bank(0).expect("legal bank");
        fast.bank(1).expect("legal bank");
    }

    assert_eq!(fast.scores, [u64::MAX, u64::MAX]);
}
