//! Mutable, allocation-light engine used by the batch simulator and as the
//! differential reference for the specialized inner loop.

use crate::game::{GameState, PlayerState, RoundState};
use crate::rules::{
    BankError, BankErrorCode, FIRST_PHASE_ROLLS, GameStatus, Phase, RollOutcome, SEVEN_BONUS,
    is_die,
};

/// The largest table supported by the bitmask-based fast engine.
pub const MAX_PLAYERS: u8 = 64;

/// A game with players addressed by index. Actions mutate in place.
#[derive(Debug, Clone)]
pub struct FastGame {
    /// Number of players at the table.
    pub player_count: u8,
    /// Total rounds in the game.
    pub rounds: u32,
    /// Banked score for each player, indexed by seat.
    pub scores: Vec<u64>,
    /// Bit `i` is set when player `i` has banked this round.
    pub banked: u64,
    /// Number of players who have banked this round.
    pub banked_count: u8,
    /// Current round number, starting at one.
    pub round_number: u32,
    /// Current phase of the round.
    pub phase: Phase,
    /// Rolls completed in the current round.
    pub roll_count: u32,
    /// Second-phase rolls completed this round.
    pub second_phase_rolls: u32,
    /// Whether the most recent second-phase roll was doubles.
    pub last_was_double: bool,
    /// Number of doubles rolled in this round's second phase.
    pub doubles_this_round: u32,
    /// The shared bank total.
    pub total: u64,
    /// Seat index of the active player.
    pub active: u8,
    /// Whether the game is still accepting actions.
    pub status: GameStatus,
}

impl FastGame {
    /// Creates a fresh game for `player_count` players and `rounds` rounds.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] when the table has fewer than
    /// two or more than [`MAX_PLAYERS`] players, or when `rounds` is zero.
    pub fn new(player_count: u8, rounds: u32) -> Result<Self, BankError> {
        if !(2..=MAX_PLAYERS).contains(&player_count) {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                format!("BANK needs between 2 and {MAX_PLAYERS} players."),
            ));
        }
        if rounds < 1 {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Rounds must be a positive integer.",
            ));
        }

        Ok(Self {
            player_count,
            rounds,
            scores: vec![0; usize::from(player_count)],
            banked: 0,
            banked_count: 0,
            round_number: 1,
            phase: Phase::First,
            roll_count: 0,
            second_phase_rolls: 0,
            last_was_double: false,
            doubles_this_round: 0,
            total: 0,
            active: 0,
            status: GameStatus::Playing,
        })
    }

    /// Rolls for the active player and advances the turn.
    pub fn roll(&mut self, first: u8, second: u8) -> Result<RollOutcome, BankError> {
        if self.status == GameStatus::Finished {
            return Err(BankError::new(BankErrorCode::GameOver, "The game is over."));
        }
        if !is_die(first) || !is_die(second) {
            return Err(BankError::new(
                BankErrorCode::InvalidDice,
                "Roll exactly two six-sided dice.",
            ));
        }

        let sum = u64::from(first + second);
        self.roll_count += 1;

        if self.phase == Phase::Second {
            self.second_phase_rolls += 1;
            self.last_was_double = first == second;
            if first == second {
                self.doubles_this_round += 1;
            }
        }

        if self.phase == Phase::First {
            self.total += if sum == 7 { SEVEN_BONUS } else { sum };
            if self.roll_count == FIRST_PHASE_ROLLS {
                self.phase = Phase::Second;
            }
            self.advance();
            return Ok(RollOutcome::Points);
        }

        if sum == 7 {
            self.total = 0;
            self.end_round(self.active);
            return Ok(RollOutcome::Bust);
        }

        if first == second {
            self.total = self.total.saturating_mul(2);
            self.advance();
            return Ok(RollOutcome::Doubles);
        }

        self.total = self.total.saturating_add(sum);
        self.advance();
        Ok(RollOutcome::Points)
    }

    /// Banks the shared total for the player at `player_index`.
    pub fn bank(&mut self, player_index: u8) -> Result<(), BankError> {
        self.check_banking_open()?;
        if player_index >= self.player_count {
            return Err(BankError::new(
                BankErrorCode::UnknownPlayer,
                format!("Unknown player index: {player_index}"),
            ));
        }

        let bit = 1u64 << player_index;
        if self.banked & bit != 0 {
            return Err(BankError::new(
                BankErrorCode::AlreadyBanked,
                "That player already banked this round.",
            ));
        }

        let score = &mut self.scores[usize::from(player_index)];
        *score = score.saturating_add(self.total);
        self.banked |= bit;
        self.banked_count += 1;

        if self.banked_count == self.player_count {
            self.end_round(player_index);
        } else if self.active == player_index {
            self.advance();
        }

        Ok(())
    }

    /// Returns the active player's index, or `None` once the game has finished.
    pub fn active_player(&self) -> Option<u8> {
        (self.status == GameStatus::Playing).then_some(self.active)
    }

    /// Returns the indices of all players tied for the highest score.
    pub fn winner_indices(&self) -> Vec<u8> {
        if self.status != GameStatus::Finished {
            return Vec::new();
        }

        let high_score = self.high_score();
        let mut winners = Vec::new();
        for (index, &score) in self.scores.iter().enumerate() {
            if score == high_score {
                winners.push(index as u8);
            }
        }
        winners
    }

    /// Bit `i` is set when player `i` is a winner. Zero while the game is live.
    pub fn winner_mask(&self) -> u64 {
        if self.status != GameStatus::Finished {
            return 0;
        }

        let high_score = self.high_score();
        let mut mask = 0;
        for (index, &score) in self.scores.iter().enumerate() {
            if score == high_score {
                mask |= 1u64 << index;
            }
        }
        mask
    }

    /// Converts the mutable state to the immutable reference shape.
    pub fn snapshot(&self) -> GameState {
        GameState {
            rounds: self.rounds,
            players: self
                .scores
                .iter()
                .enumerate()
                .map(|(index, &score)| PlayerState {
                    id: format!("p{}", index + 1),
                    name: format!("Player {}", index + 1),
                    score,
                    banked: self.banked & (1u64 << index) != 0,
                })
                .collect(),
            round: RoundState {
                number: self.round_number,
                phase: self.phase,
                roll_count: self.roll_count,
                total: self.total,
                active_player_index: usize::from(self.active),
                last_roll: None,
            },
            status: self.status,
        }
    }

    fn check_banking_open(&self) -> Result<(), BankError> {
        if self.status == GameStatus::Finished {
            return Err(BankError::new(BankErrorCode::GameOver, "The game is over."));
        }
        if self.phase != Phase::Second {
            return Err(BankError::new(
                BankErrorCode::WrongPhase,
                "Players can only bank during the second phase.",
            ));
        }
        Ok(())
    }

    #[inline]
    fn high_score(&self) -> u64 {
        self.scores.iter().copied().max().unwrap_or(0)
    }

    #[inline]
    fn advance(&mut self) {
        let count = self.player_count;
        let mut index = self.active;
        loop {
            index += 1;
            if index == count {
                index = 0;
            }
            if self.banked & (1u64 << index) == 0 {
                self.active = index;
                return;
            }
        }
    }

    fn end_round(&mut self, ender_index: u8) {
        if self.round_number >= self.rounds {
            self.status = GameStatus::Finished;
            return;
        }

        self.round_number += 1;
        self.phase = Phase::First;
        self.roll_count = 0;
        self.second_phase_rolls = 0;
        self.last_was_double = false;
        self.doubles_this_round = 0;
        self.total = 0;
        self.active = (ender_index + 1) % self.player_count;
        self.banked = 0;
        self.banked_count = 0;
    }
}
