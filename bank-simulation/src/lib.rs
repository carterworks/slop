//! BANK dice game rules core and batch simulator.

#![warn(missing_docs)]

pub mod fast;
pub mod game;
pub mod harness;
pub mod roster;
pub mod rule;
pub mod rules;
pub mod sim;
pub mod stats;

pub use fast::{FastGame, MAX_PLAYERS};
pub use game::{
    GameState, PlayerState, RollState, RoundState, active_player, bank, create_game, roll, winners,
};
pub use harness::{
    BustPercentiles, HarnessConfig, HarnessReport, Progress, Seat, SeatAssignment, SeatGroup,
    StrategyOutcome, StrategySpec, parse_strategy_list, run,
};
pub use roster::ALL_STRATEGIES;
pub use rule::Rule;
pub use rules::{
    BankError, BankErrorCode, Dice, FIRST_PHASE_ROLLS, GameStatus, Phase, RollOutcome, SEVEN_BONUS,
};
pub use sim::{
    BankingPolicy, Param, Rng, SimConfig, SimOutcome, TableView, ThresholdFn, game_seed, simulate,
    simulate_parallel, simulate_reference, stream_seed,
};
pub use stats::{Summary, WinTally, summarize};
