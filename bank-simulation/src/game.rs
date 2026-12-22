//! Immutable reference engine. Dice are supplied by the caller; this module
//! never generates randomness.

use crate::rules::{
    BankError, BankErrorCode, Dice, FIRST_PHASE_ROLLS, GameStatus, Phase, RollOutcome, SEVEN_BONUS,
};

/// A player's score and eligibility for the current round.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayerState {
    /// Stable identifier assigned as `p1`, `p2`, and so on.
    pub id: String,
    /// Display name supplied at setup.
    pub name: String,
    /// Total banked score across all completed rounds.
    pub score: u64,
    /// Whether the player has banked in the current round.
    pub banked: bool,
}

/// The details of the most recent roll.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RollState {
    /// Identifier of the player who rolled.
    pub player_id: String,
    /// The dice pair.
    pub dice: Dice,
    /// The phase the roll happened in.
    pub phase: Phase,
    /// The effect the roll had on the bank.
    pub outcome: RollOutcome,
    /// The shared bank after the roll.
    pub total: u64,
}

/// The current round's phase, bank, and turn information.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoundState {
    /// Round number, starting at one.
    pub number: u32,
    /// Current phase of the round.
    pub phase: Phase,
    /// Rolls completed in the current round.
    pub roll_count: u32,
    /// The shared bank total.
    pub total: u64,
    /// Seat index of the active player.
    pub active_player_index: usize,
    /// The most recent roll, or `None` at the start of a round.
    pub last_roll: Option<RollState>,
}

/// A complete immutable snapshot of a game.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GameState {
    /// Total rounds in the game.
    pub rounds: u32,
    /// Players in seating order.
    pub players: Vec<PlayerState>,
    /// Current round state.
    pub round: RoundState,
    /// Whether the game is still accepting actions.
    pub status: GameStatus,
}

/// Creates a fresh game with a zeroed scoreboard and round one ready to roll.
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when there are fewer than two
/// players, when `rounds` is zero, or when a player name is blank.
pub fn create_game(players: &[&str], rounds: u32) -> Result<GameState, BankError> {
    if players.len() < 2 {
        return Err(BankError::new(
            BankErrorCode::InvalidConfig,
            "BANK needs at least two players.",
        ));
    }
    if rounds < 1 {
        return Err(BankError::new(
            BankErrorCode::InvalidConfig,
            "Rounds must be a positive integer.",
        ));
    }
    if players.iter().any(|name| name.trim().is_empty()) {
        return Err(BankError::new(
            BankErrorCode::InvalidConfig,
            "Every player needs a name.",
        ));
    }

    Ok(GameState {
        rounds,
        players: players
            .iter()
            .enumerate()
            .map(|(index, name)| PlayerState {
                id: format!("p{}", index + 1),
                name: (*name).to_owned(),
                score: 0,
                banked: false,
            })
            .collect(),
        round: RoundState {
            number: 1,
            phase: Phase::First,
            roll_count: 0,
            total: 0,
            active_player_index: 0,
            last_roll: None,
        },
        status: GameStatus::Playing,
    })
}

/// Returns the player whose turn it is, or `None` once the game has finished.
pub fn active_player(state: &GameState) -> Option<&PlayerState> {
    if state.status == GameStatus::Finished {
        return None;
    }
    state.players.get(state.round.active_player_index)
}

/// Locks the current shared bank into a player's score. Any player who has not
/// banked may do this during the second phase, even when it is not their turn.
pub fn bank(state: &GameState, player_id: &str) -> Result<GameState, BankError> {
    assert_playing(state)?;

    if state.round.phase != Phase::Second {
        return Err(BankError::new(
            BankErrorCode::WrongPhase,
            "Players can only bank during the second phase.",
        ));
    }

    let index = state
        .players
        .iter()
        .position(|player| player.id == player_id)
        .ok_or_else(|| {
            BankError::new(
                BankErrorCode::UnknownPlayer,
                format!("Unknown player: {player_id}"),
            )
        })?;

    if state.players[index].banked {
        return Err(BankError::new(
            BankErrorCode::AlreadyBanked,
            format!("{} already banked this round.", state.players[index].name),
        ));
    }

    let mut next = state.clone();
    next.players[index].score = next.players[index].score.saturating_add(state.round.total);
    next.players[index].banked = true;

    if next.players.iter().all(|player| player.banked) {
        return Ok(end_round(&next, next.round.clone(), index));
    }

    if state.round.active_player_index == index {
        next.round.active_player_index = next_active_player_index(&next.players, index);
    }

    Ok(next)
}

/// Returns every player tied for the highest score, or an empty vector while
/// the game is still running.
pub fn winners(state: &GameState) -> Vec<&PlayerState> {
    if state.status != GameStatus::Finished {
        return Vec::new();
    }

    let high_score = state
        .players
        .iter()
        .map(|player| player.score)
        .max()
        .unwrap_or(0);
    state
        .players
        .iter()
        .filter(|player| player.score == high_score)
        .collect()
}

/// Rolls for the active player and advances the turn, skipping players who have
/// banked. A 7 in the second phase ends the round immediately.
pub fn roll(state: &GameState, dice: Dice) -> Result<GameState, BankError> {
    assert_playing(state)?;
    let dice = Dice::new(dice.first, dice.second)?;

    let index = state.round.active_player_index;
    let player = state.players.get(index).ok_or_else(|| {
        BankError::new(
            BankErrorCode::UnknownPlayer,
            format!("Unknown active player index: {index}"),
        )
    })?;
    let phase = state.round.phase;
    let roll_count = state.round.roll_count + 1;
    let sum = u64::from(dice.sum());

    let (total, outcome) = match phase {
        Phase::First => (
            state.round.total + if sum == 7 { SEVEN_BONUS } else { sum },
            RollOutcome::Points,
        ),
        Phase::Second if sum == 7 => (0, RollOutcome::Bust),
        Phase::Second if dice.is_doubles() => {
            (state.round.total.saturating_mul(2), RollOutcome::Doubles)
        }
        Phase::Second => (state.round.total.saturating_add(sum), RollOutcome::Points),
    };

    let round = RoundState {
        number: state.round.number,
        phase: if phase == Phase::First && roll_count < FIRST_PHASE_ROLLS {
            Phase::First
        } else {
            Phase::Second
        },
        roll_count,
        total,
        active_player_index: state.round.active_player_index,
        last_roll: Some(RollState {
            player_id: player.id.clone(),
            dice,
            phase,
            outcome,
            total,
        }),
    };

    if outcome == RollOutcome::Bust {
        return Ok(end_round(state, round, state.round.active_player_index));
    }

    let mut next = state.clone();
    next.round = round;
    next.round.active_player_index =
        next_active_player_index(&next.players, state.round.active_player_index);
    Ok(next)
}

fn end_round(state: &GameState, round: RoundState, ender_index: usize) -> GameState {
    if round.number >= state.rounds {
        return GameState {
            status: GameStatus::Finished,
            round,
            ..state.clone()
        };
    }

    let mut players = state.players.clone();
    for player in &mut players {
        player.banked = false;
    }

    GameState {
        rounds: state.rounds,
        players,
        round: RoundState {
            number: round.number + 1,
            phase: Phase::First,
            roll_count: 0,
            total: 0,
            active_player_index: (ender_index + 1) % state.players.len(),
            last_roll: None,
        },
        status: GameStatus::Playing,
    }
}

fn next_active_player_index(players: &[PlayerState], from: usize) -> usize {
    let count = players.len();
    for step in 1..=count {
        let index = (from + step) % count;
        if !players[index].banked {
            return index;
        }
    }
    from
}

fn assert_playing(state: &GameState) -> Result<(), BankError> {
    if state.status == GameStatus::Finished {
        return Err(BankError::new(BankErrorCode::GameOver, "The game is over."));
    }
    Ok(())
}
