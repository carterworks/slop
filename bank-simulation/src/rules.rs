//! Shared rule types, constants, and errors.

use std::fmt;

use thiserror::Error;

/// The first three rolls of a round are shared; every later roll is `second`.
pub const FIRST_PHASE_ROLLS: u32 = 3;

/// A first-phase 7 adds this instead of its dice total.
pub const SEVEN_BONUS: u64 = 70;

/// A validated pair of six-sided dice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Dice {
    /// The first die, from 1 to 6.
    pub first: u8,
    /// The second die, from 1 to 6.
    pub second: u8,
}

impl Dice {
    /// Validates and constructs a dice pair.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidDice`] unless both values are 1 through 6.
    pub fn new(first: u8, second: u8) -> Result<Self, BankError> {
        if is_die(first) && is_die(second) {
            Ok(Self { first, second })
        } else {
            Err(BankError::new(
                BankErrorCode::InvalidDice,
                "Roll exactly two six-sided dice.",
            ))
        }
    }

    /// Returns the sum of both dice.
    #[inline]
    pub const fn sum(self) -> u8 {
        self.first + self.second
    }

    /// Returns whether both dice show the same face.
    #[inline]
    pub const fn is_doubles(self) -> bool {
        self.first == self.second
    }
}

/// Returns whether `value` is a valid six-sided die face.
#[inline]
pub const fn is_die(value: u8) -> bool {
    value.wrapping_sub(1) < 6
}

/// The first three rolls of a round are `First`; every later roll is `Second`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Phase {
    /// The shared opening phase, before anyone may bank.
    First,
    /// The banking phase, where doubles double the bank and a 7 busts.
    Second,
}

impl Phase {
    /// Returns the lowercase name used in serialized state.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::First => "first",
            Self::Second => "second",
        }
    }
}

impl fmt::Display for Phase {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Whether the game is still accepting actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum GameStatus {
    /// The game is accepting rolls and banks.
    Playing,
    /// The configured rounds are complete.
    Finished,
}

impl GameStatus {
    /// Returns the lowercase name used in serialized state.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Playing => "playing",
            Self::Finished => "finished",
        }
    }
}

impl fmt::Display for GameStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The effect a roll had on the shared bank.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RollOutcome {
    /// The dice total was added to the bank.
    Points,
    /// The bank was doubled; the dice total was not added.
    Doubles,
    /// A second-phase 7 wiped the bank and ended the round.
    Bust,
}

impl RollOutcome {
    /// Returns the lowercase name used in serialized state.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Points => "points",
            Self::Doubles => "doubles",
            Self::Bust => "bust",
        }
    }
}

impl fmt::Display for RollOutcome {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Machine-readable reason for a rejected action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum BankErrorCode {
    /// The game or simulation configuration is invalid.
    InvalidConfig,
    /// The dice are not two values from 1 through 6.
    InvalidDice,
    /// The game has already finished.
    GameOver,
    /// Banking is only legal during the second phase.
    WrongPhase,
    /// No player has the requested ID or index.
    UnknownPlayer,
    /// The player already banked this round.
    AlreadyBanked,
}

impl BankErrorCode {
    /// Returns the stable uppercase code used by callers.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidConfig => "INVALID_CONFIG",
            Self::InvalidDice => "INVALID_DICE",
            Self::GameOver => "GAME_OVER",
            Self::WrongPhase => "WRONG_PHASE",
            Self::UnknownPlayer => "UNKNOWN_PLAYER",
            Self::AlreadyBanked => "ALREADY_BANKED",
        }
    }
}

impl fmt::Display for BankErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Error returned when an action is not legal in the current game state.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{message}")]
pub struct BankError {
    code: BankErrorCode,
    message: String,
}

impl BankError {
    /// Creates an error with a machine-readable code and a human message.
    pub fn new(code: BankErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    /// Returns the machine-readable reason.
    pub const fn code(&self) -> BankErrorCode {
        self.code
    }

    /// Returns the human-readable message.
    pub fn message(&self) -> &str {
        &self.message
    }
}
