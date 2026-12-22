//! Batch Monte Carlo simulator.
//!
//! [`BankingPolicy`] describes how players decide to bank. Numeric parameters
//! are [`Param`] values, so a policy can be fixed or draw one value per game
//! from a range.
//!
//! Any unbanked player may bank during the second phase, whoever is rolling.
//! After the third roll of a round and after every second-phase roll that does
//! not bust, a decision window offers the bank to every unbanked seat in seat
//! order, starting with the seat that rolls next. A bank changes the table, so
//! the window then asks every unbanked seat again; it closes once each has
//! declined the current table.
//!
//! - [`BankingPolicy::SharedThreshold`] banks every remaining player once the
//!   shared bank reaches the per-game table threshold, then ends the round.
//! - [`BankingPolicy::DynamicThreshold`] banks each seat once the shared bank
//!   reaches the threshold computed from that seat's [`TableView`] and a
//!   per-game base value.
//! - [`BankingPolicy::IndividualThresholds`] gives each player a threshold
//!   drawn per game; every seat banks once the bank reaches its own threshold.
//! - [`BankingPolicy::Random`] banks each seat with a per-game bank probability
//!   every time the seat is asked.
//! - [`BankingPolicy::Rule`] evaluates a named table-relative [`Rule`] for each
//!   seat it asks.
//!
//! The reference implementation in [`simulate_reference`] uses the mutable
//! [`FastGame`] engine and is deliberately simple. The optimized paths use a
//! const-generic, allocation-free inner loop and are differential-tested
//! against the reference for every supported player count.

use std::fmt;
use std::sync::Arc;

use crate::fast::{FastGame, MAX_PLAYERS};
use crate::rule::{Rule, RuleMemory};
use crate::rules::{BankError, BankErrorCode, FIRST_PHASE_ROLLS, GameStatus, Phase, SEVEN_BONUS};
use rayon::prelude::*;

const GAMES_PER_CHUNK: usize = 64;

/// Callable threshold used by [`BankingPolicy::DynamicThreshold`]. It receives
/// the live table as seen by the deciding seat and the base value drawn for
/// this game.
pub type ThresholdFn = Arc<dyn Fn(&TableView<'_>, u64) -> u64 + Send + Sync>;

/// A per-game policy parameter: either one fixed value, or a value drawn
/// uniformly from an inclusive range once per game.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Param<T> {
    /// The same value for every game.
    Fixed(T),
    /// A value drawn uniformly from `min..=max` for each game.
    Range {
        /// Inclusive lower bound.
        min: T,
        /// Inclusive upper bound.
        max: T,
    },
}

impl<T> Param<T> {
    /// Uses the same value for every game.
    pub const fn fixed(value: T) -> Self {
        Self::Fixed(value)
    }

    /// Draws one value per game from `min..=max`.
    pub const fn range(min: T, max: T) -> Self {
        Self::Range { min, max }
    }
}

impl Param<u64> {
    /// Draws this game's value.
    #[inline]
    pub(crate) fn draw(self, rng: &mut Rng) -> u64 {
        match self {
            Self::Fixed(value) => value,
            Self::Range { min, max } if min == max => min,
            Self::Range { min, max } => rng.range_inclusive(min, max),
        }
    }

    /// Returns the largest value a game can draw.
    pub(crate) const fn max(self) -> u64 {
        match self {
            Self::Fixed(value) | Self::Range { max: value, .. } => value,
        }
    }

    fn validate(self) -> Result<(), BankError> {
        match self {
            Self::Range { min, max } if min > max => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "A threshold range minimum cannot exceed its maximum.",
            )),
            _ => Ok(()),
        }
    }
}

impl Param<f64> {
    /// Draws this game's value.
    #[inline]
    pub(crate) fn draw(self, rng: &mut Rng) -> f64 {
        match self {
            Self::Fixed(value) => value,
            Self::Range { min, max } if min == max => min,
            Self::Range { min, max } => min + (max - min) * rng.unit(),
        }
    }

    fn validate(self) -> Result<(), BankError> {
        match self {
            Self::Fixed(value) => validate_chance(value),
            Self::Range { min, max } => {
                validate_chance(min)?;
                validate_chance(max)?;
                if min > max {
                    return Err(BankError::new(
                        BankErrorCode::InvalidConfig,
                        "A bank chance range minimum cannot exceed its maximum.",
                    ));
                }
                Ok(())
            }
        }
    }
}

fn validate_chance(value: f64) -> Result<(), BankError> {
    if value.is_finite() && (0.0..=1.0).contains(&value) {
        Ok(())
    } else {
        Err(BankError::new(
            BankErrorCode::InvalidConfig,
            "Bank chance must be between 0.0 and 1.0.",
        ))
    }
}

/// Read-only view of a live game, used to compute dynamic thresholds.
#[derive(Debug, Clone, Copy)]
pub struct TableView<'a> {
    /// Number of players at the table.
    pub player_count: u8,
    /// Current round, starting at one.
    pub round: u32,
    /// Total rounds in the game.
    pub rounds: u32,
    /// The shared bank total.
    pub total: u64,
    /// Seat index of the player deciding whether to bank.
    pub seat: u8,
    /// Seat index of the player who rolls next.
    pub active: u8,
    /// Second-phase rolls completed this round.
    pub second_phase_rolls: u32,
    /// Whether the most recent second-phase roll was doubles.
    pub last_was_double: bool,
    /// Number of doubles rolled in this round's second phase.
    pub doubles_this_round: u32,
    /// Bit `i` is set when player `i` has banked this round.
    pub banked: u64,
    /// Banked score for each player, indexed by seat.
    pub scores: &'a [u64],
}

impl TableView<'_> {
    /// Returns the deciding seat's banked score.
    #[inline]
    pub fn seat_score(&self) -> u64 {
        self.scores[usize::from(self.seat)]
    }

    /// Returns the highest banked score at the table.
    #[inline]
    pub fn highest_score(&self) -> u64 {
        self.scores.iter().copied().max().unwrap_or(0)
    }

    /// Returns whether the deciding seat is strictly ahead of every other seat.
    #[inline]
    pub fn seat_leads(&self) -> bool {
        let mine = self.seat_score();
        self.scores
            .iter()
            .enumerate()
            .all(|(seat, &score)| seat == usize::from(self.seat) || score < mine)
    }

    /// Returns whether `player` has banked this round.
    #[inline]
    pub fn is_banked(&self, player: u8) -> bool {
        self.banked & (1u64 << player) != 0
    }
}

/// How the simulator decides when players bank.
#[derive(Clone)]
pub enum BankingPolicy {
    /// Bank every remaining player when the shared bank reaches the threshold
    /// drawn for this game, then end the round. This is the fast baseline.
    SharedThreshold(Param<u64>),
    /// Bank each seat when the shared bank reaches the threshold returned for
    /// that seat's [`TableView`] and the base value. The threshold may vary
    /// with the seat, the round, the scores, or the bank; one that ignores the
    /// seat banks the whole table together, like `SharedThreshold`.
    DynamicThreshold {
        /// Base value drawn once per game and passed to `threshold`.
        base: Param<u64>,
        /// Computes the threshold from the table and the drawn base.
        threshold: ThresholdFn,
    },
    /// Draw one threshold per player per game from the parameter. Every seat
    /// banks once the shared bank reaches its own threshold.
    IndividualThresholds(Param<u64>),
    /// Each seat banks with the bank chance drawn for this game every time it
    /// is asked, where the chance runs from 0.0 to 1.0.
    Random(Param<f64>),
    /// A table-relative rule evaluated against the live [`TableView`].
    Rule {
        /// The rule under test.
        rule: Rule,
        /// Primary threshold or floor drawn once per game.
        base: Param<u64>,
    },
}

impl BankingPolicy {
    /// Uses one fixed table-wide threshold.
    pub fn shared_threshold(value: u64) -> Self {
        Self::SharedThreshold(Param::fixed(value))
    }

    /// Draws a table-wide threshold per game from `min..=max`.
    pub fn shared_threshold_range(min: u64, max: u64) -> Self {
        Self::SharedThreshold(Param::range(min, max))
    }

    /// Creates a policy whose threshold is recomputed for each seat from the
    /// live table and a base value drawn per game from `base`.
    ///
    /// Closures that do not capture any state can also be used directly.
    pub fn dynamic_threshold<F>(base: Param<u64>, threshold: F) -> Self
    where
        F: Fn(&TableView<'_>, u64) -> u64 + Send + Sync + 'static,
    {
        Self::DynamicThreshold {
            base,
            threshold: Arc::new(threshold),
        }
    }

    /// Draws one threshold per player per game from `min..=max`.
    pub fn individual_thresholds(min: u64, max: u64) -> Self {
        Self::IndividualThresholds(Param::range(min, max))
    }

    /// Banks each seat with a fixed `bank_chance` whenever it is asked.
    pub fn random(bank_chance: f64) -> Self {
        Self::Random(Param::fixed(bank_chance))
    }

    /// Draws a bank chance per game from `min..=max`.
    pub fn random_range(min: f64, max: f64) -> Self {
        Self::Random(Param::range(min, max))
    }

    /// Checks that this policy can be simulated at a table of `players` seats.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] when a range is inverted, a
    /// bank chance is outside `0.0..=1.0`, or a rule's parameters do not fit
    /// each other, its base, or the table.
    pub fn validate(&self, players: u8) -> Result<(), BankError> {
        match *self {
            Self::SharedThreshold(param) => param.validate(),
            Self::DynamicThreshold { base, .. } => base.validate(),
            Self::IndividualThresholds(param) => param.validate(),
            Self::Random(param) => param.validate(),
            Self::Rule { rule, base } => {
                base.validate()?;
                rule.validate(base, players)
            }
        }
    }
}

impl fmt::Debug for BankingPolicy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SharedThreshold(param) => f.debug_tuple("SharedThreshold").field(param).finish(),
            Self::DynamicThreshold { base, .. } => f
                .debug_struct("DynamicThreshold")
                .field("base", base)
                .finish(),
            Self::IndividualThresholds(param) => {
                f.debug_tuple("IndividualThresholds").field(param).finish()
            }
            Self::Random(param) => f.debug_tuple("Random").field(param).finish(),
            Self::Rule { rule, base } => f
                .debug_struct("Rule")
                .field("rule", rule)
                .field("base", base)
                .finish(),
        }
    }
}

/// One batch simulation request.
#[derive(Debug, Clone)]
pub struct SimConfig {
    /// Number of independent games to play.
    pub games: u64,
    /// Number of players per game, from 2 through [`MAX_PLAYERS`].
    pub players: u8,
    /// Number of rounds per game.
    pub rounds: u32,
    /// Banking policy applied to every game.
    pub policy: BankingPolicy,
    /// Base RNG seed. Each game derives a deterministic seed from this value.
    pub seed: u64,
}

impl SimConfig {
    /// Checks that the batch can be represented and simulated.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] for zero games, an unsupported
    /// player count, zero rounds, an invalid policy, or a result set that does
    /// not fit in memory.
    pub fn validate(&self) -> Result<(), BankError> {
        if self.games == 0 {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Simulate at least one game.",
            ));
        }
        if self.players < 2 || self.players > MAX_PLAYERS {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                format!("BANK needs between 2 and {MAX_PLAYERS} players."),
            ));
        }
        if self.rounds == 0 {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Rounds must be a positive integer.",
            ));
        }
        self.policy.validate(self.players)?;
        if usize::try_from(self.games).is_err() {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Too many games for this platform.",
            ));
        }
        if self
            .games
            .checked_mul(u64::from(self.players))
            .and_then(|count| usize::try_from(count).ok())
            .is_none()
        {
            return Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "The result set is too large for this platform.",
            ));
        }
        Ok(())
    }
}

/// Flat, row-major results. Game `g`, player `p` is at `g * players + p`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SimOutcome {
    /// Number of games in the batch.
    pub games: u64,
    /// Number of players per game.
    pub players: u8,
    /// Flat, row-major scores.
    pub scores: Vec<u64>,
    /// Bit `p` is set when player `p` is a winner of that game.
    pub winners: Vec<u64>,
    /// Total rolls across every game.
    pub rolls: u64,
}

impl SimOutcome {
    /// Returns the score row for `game`.
    #[inline]
    pub fn scores_of(&self, game: usize) -> &[u64] {
        let players = usize::from(self.players);
        &self.scores[game * players..(game + 1) * players]
    }

    /// Iterates over the winning seats of `game`.
    #[inline]
    pub fn winners_of(&self, game: usize) -> impl Iterator<Item = usize> + '_ {
        let mask = self.winners[game];
        (0..usize::from(self.players)).filter(move |&index| mask & (1u64 << index) != 0)
    }
}

/// Runs the batch on the current thread.
///
/// Tables with 2 through 8 players use a const-generic allocation-free loop;
/// larger tables fall back to [`simulate_reference`].
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when [`SimConfig::validate`] fails.
pub fn simulate(config: &SimConfig) -> Result<SimOutcome, BankError> {
    simulate_batch(config, false)
}

/// Runs the batch across the rayon thread pool.
///
/// Tables with 2 through 8 players use the optimized parallel path; larger
/// tables fall back to the sequential reference implementation.
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when [`SimConfig::validate`] fails.
pub fn simulate_parallel(config: &SimConfig) -> Result<SimOutcome, BankError> {
    simulate_batch(config, true)
}

fn simulate_batch(config: &SimConfig, parallel: bool) -> Result<SimOutcome, BankError> {
    config.validate()?;
    Ok(match config.players {
        2 => simulate_policy::<2>(config, parallel),
        3 => simulate_policy::<3>(config, parallel),
        4 => simulate_policy::<4>(config, parallel),
        5 => simulate_policy::<5>(config, parallel),
        6 => simulate_policy::<6>(config, parallel),
        7 => simulate_policy::<7>(config, parallel),
        8 => simulate_policy::<8>(config, parallel),
        _ => return simulate_reference(config),
    })
}

/// Slow, allocation-heavy implementation kept as the differential reference
/// for the optimized simulator.
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when [`SimConfig::validate`] fails.
pub fn simulate_reference(config: &SimConfig) -> Result<SimOutcome, BankError> {
    config.validate()?;

    let games = config.games as usize;
    let players = usize::from(config.players);
    let mut scores = Vec::with_capacity(games * players);
    let mut winners = Vec::with_capacity(games);
    let mut rolls = 0;

    for game_index in 0..games {
        let (game_scores, mask, game_rolls) =
            play_game_reference(config, game_seed(config.seed, game_index));
        scores.extend_from_slice(&game_scores);
        winners.push(mask);
        rolls += game_rolls;
    }

    Ok(SimOutcome {
        games: config.games,
        players: config.players,
        scores,
        winners,
        rolls,
    })
}

fn play_game_reference(config: &SimConfig, seed: u64) -> (Vec<u64>, u64, u64) {
    let mut game =
        FastGame::new(config.players, config.rounds).expect("validated simulation config");
    let mut rng = Rng::new(seed);
    let mut decide = reference_decider(&config.policy, config.players, &mut rng);
    let mut rolls = 0;

    while game.status == GameStatus::Playing {
        if game.phase == Phase::Second {
            reference_window(&mut game, &mut rng, &mut decide);
            if game.status != GameStatus::Playing {
                break;
            }
        }

        let (first, second) = rng.dice();
        game.roll(first, second).expect("generated valid dice");
        rolls += 1;
    }

    let mask = game.winner_mask();
    (game.scores, mask, rolls)
}

type Decider<'a> = Box<dyn FnMut(&TableView<'_>, &mut Rng) -> bool + 'a>;

/// Draws the policy's per-game parameters and returns its per-seat decision.
fn reference_decider<'a>(policy: &'a BankingPolicy, players: u8, rng: &mut Rng) -> Decider<'a> {
    match policy {
        BankingPolicy::SharedThreshold(param) => {
            let threshold = param.draw(rng);
            Box::new(move |table, _| table.total >= threshold)
        }
        BankingPolicy::DynamicThreshold { base, threshold } => {
            let base = base.draw(rng);
            Box::new(move |table, _| table.total >= threshold(table, base))
        }
        BankingPolicy::IndividualThresholds(param) => {
            let thresholds: Vec<u64> = (0..players).map(|_| param.draw(rng)).collect();
            Box::new(move |table, _| table.total >= thresholds[usize::from(table.seat)])
        }
        BankingPolicy::Random(param) => {
            let chance = param.draw(rng);
            Box::new(move |_, rng| rng.unit() < chance)
        }
        BankingPolicy::Rule { rule, base } => {
            let base = base.draw(rng);
            let mut memories: Vec<RuleMemory> =
                (0..players).map(|_| RuleMemory::default()).collect();
            Box::new(move |table, rng| {
                let memory = &mut memories[usize::from(table.seat)];
                rule.decide_with_memory(table, base, rng, memory)
            })
        }
    }
}

/// Offers the current table to every unbanked seat, in seat order from the
/// roller, until each has declined it. A bank changes the table, so everyone
/// still unbanked is asked again.
fn reference_window<F>(game: &mut FastGame, rng: &mut Rng, mut decide: F)
where
    F: FnMut(&TableView<'_>, &mut Rng) -> bool,
{
    let players = game.player_count;
    let mut answered = 0u64;
    let mut seat = game.active;
    let mut idle = 0;

    while idle < players {
        let bit = 1u64 << seat;
        if (game.banked | answered) & bit == 0 {
            answered |= bit;
            if decide(&reference_view(game, seat), rng) {
                game.bank(seat).expect("legal bank");
                if game.status != GameStatus::Playing || game.phase != Phase::Second {
                    return;
                }
                answered = 0;
                idle = 0;
                seat = (seat + 1) % players;
                continue;
            }
        }
        idle += 1;
        seat = (seat + 1) % players;
    }
}

fn reference_view(game: &FastGame, seat: u8) -> TableView<'_> {
    TableView {
        player_count: game.player_count,
        round: game.round_number,
        rounds: game.rounds,
        total: game.total,
        seat,
        active: game.active,
        second_phase_rolls: game.second_phase_rolls,
        last_was_double: game.last_was_double,
        doubles_this_round: game.doubles_this_round,
        banked: game.banked,
        scores: &game.scores,
    }
}

fn simulate_policy<const PLAYERS: usize>(config: &SimConfig, parallel: bool) -> SimOutcome {
    let rounds = config.rounds;
    match &config.policy {
        BankingPolicy::SharedThreshold(param) => {
            run_games::<PLAYERS, _>(config, parallel, |rng, scores| {
                let threshold = param.draw(rng);
                let (score, rolls) = play_shared(rounds, threshold, rng);
                scores.fill(score);
                ((1u64 << PLAYERS) - 1, rolls)
            })
        }
        BankingPolicy::IndividualThresholds(param) => {
            run_games::<PLAYERS, _>(config, parallel, |rng, scores| {
                play_individual(rounds, *param, rng, scores)
            })
        }
        BankingPolicy::DynamicThreshold { base, threshold } => {
            run_games::<PLAYERS, _>(config, parallel, |rng, scores| {
                let base = base.draw(rng);
                play_decisions(PLAYERS, rounds, rng, scores, &mut (), |table, _| {
                    table.total >= threshold(table, base)
                })
            })
        }
        BankingPolicy::Random(param) => run_games::<PLAYERS, _>(config, parallel, |rng, scores| {
            let chance = param.draw(rng);
            play_decisions(PLAYERS, rounds, rng, scores, &mut (), |_, rng| {
                rng.unit() < chance
            })
        }),
        BankingPolicy::Rule { rule, base } => {
            run_games::<PLAYERS, _>(config, parallel, |rng, scores| {
                let base = base.draw(rng);
                let mut memories: [RuleMemory; PLAYERS] =
                    std::array::from_fn(|_| RuleMemory::default());
                play_decisions(PLAYERS, rounds, rng, scores, &mut (), |table, rng| {
                    let memory = &mut memories[usize::from(table.seat)];
                    rule.decide_with_memory(table, base, rng, memory)
                })
            })
        }
    }
}

/// Plays every game of the batch with `play`, which receives the game's seeded
/// RNG and zeroed score row and returns the winner mask and roll count. Games
/// are seeded by index, so the parallel and sequential runs match exactly.
fn run_games<const PLAYERS: usize, F>(config: &SimConfig, parallel: bool, play: F) -> SimOutcome
where
    F: Fn(&mut Rng, &mut [u64; PLAYERS]) -> (u64, u64) + Sync,
{
    let games = config.games as usize;
    let mut scores = vec![0u64; games * PLAYERS];
    let mut winners = vec![0u64; games];
    let play_chunk = |(chunk, (scores, winners)): (usize, (&mut [u64], &mut [u64]))| -> u64 {
        let first_game = chunk * GAMES_PER_CHUNK;
        scores
            .as_chunks_mut::<PLAYERS>()
            .0
            .iter_mut()
            .zip(winners)
            .enumerate()
            .map(|(offset, (scores, winner))| {
                let mut rng = Rng::new(game_seed(config.seed, first_game + offset));
                let (mask, rolls) = play(&mut rng, scores);
                *winner = mask;
                rolls
            })
            .sum()
    };

    let score_chunk = PLAYERS * GAMES_PER_CHUNK;
    let rolls = if parallel {
        scores
            .par_chunks_mut(score_chunk)
            .zip(winners.par_chunks_mut(GAMES_PER_CHUNK))
            .enumerate()
            .map(play_chunk)
            .sum()
    } else {
        scores
            .chunks_mut(score_chunk)
            .zip(winners.chunks_mut(GAMES_PER_CHUNK))
            .enumerate()
            .map(play_chunk)
            .sum()
    };

    SimOutcome {
        games: config.games,
        players: config.players,
        scores,
        winners,
        rolls,
    }
}

/// Receives every roll of [`play_decisions`] so the harness can collect dice
/// and bust statistics while the batch simulator pays nothing for them.
pub(crate) trait RollObserver {
    /// Called with the dice sum of every roll.
    #[inline(always)]
    fn roll(&mut self, _sum: u8) {}

    /// Called with the bank total that a second-phase 7 wiped out.
    #[inline(always)]
    fn bust(&mut self, _total: u64) {}
}

impl RollObserver for () {}

/// Plays a whole game for policies that decide per seat, returning the winner
/// mask and the roll count. Batch callers pass a constant `players` so the
/// loop specializes per table size once inlined.
#[inline(always)]
pub(crate) fn play_decisions<F, O>(
    players: usize,
    rounds: u32,
    rng: &mut Rng,
    scores: &mut [u64],
    observer: &mut O,
    mut bank: F,
) -> (u64, u64)
where
    F: FnMut(&TableView<'_>, &mut Rng) -> bool,
    O: RollObserver,
{
    let everyone = u64::MAX >> (64 - players);
    let mut active = 0usize;
    let mut rolls = 0u64;

    'round: for round in 1..=rounds {
        let mut total = 0u64;
        let mut banked = 0u64;
        let mut second_phase_rolls = 0u32;
        let mut last_was_double = false;
        let mut doubles_this_round = 0u32;
        for _ in 0..FIRST_PHASE_ROLLS {
            let roll = rng.roll();
            observer.roll(roll.sum());
            total += u64::from(roll.first_points());
        }
        active = (active + FIRST_PHASE_ROLLS as usize) % players;

        loop {
            let mut answered = 0u64;
            let mut seat = active;
            let mut idle = 0;
            while idle < players {
                let bit = 1u64 << seat;
                if (banked | answered) & bit == 0 {
                    answered |= bit;
                    let table = TableView {
                        player_count: players as u8,
                        round,
                        rounds,
                        total,
                        seat: seat as u8,
                        active: active as u8,
                        second_phase_rolls,
                        last_was_double,
                        doubles_this_round,
                        banked,
                        scores,
                    };
                    if bank(&table, rng) {
                        scores[seat] = scores[seat].saturating_add(total);
                        banked |= bit;
                        if banked == everyone {
                            active = next_seat(seat, players);
                            continue 'round;
                        }
                        if seat == active {
                            active = advance(active, banked, players);
                        }
                        answered = 0;
                        idle = 0;
                        seat = next_seat(seat, players);
                        continue;
                    }
                }
                idle += 1;
                seat = next_seat(seat, players);
            }

            let roll = rng.roll();
            observer.roll(roll.sum());
            rolls += 1;
            second_phase_rolls += 1;
            last_was_double = roll.doubles();
            if roll.doubles() {
                doubles_this_round += 1;
            }
            if roll.sum() == 7 {
                observer.bust(total);
                active = next_seat(active, players);
                continue 'round;
            }
            total = std::hint::select_unpredictable(
                roll.doubles(),
                total.saturating_add(total),
                total.saturating_add(u64::from(roll.sum())),
            );
            active = advance(active, banked, players);
        }
    }

    rolls += u64::from(rounds) * u64::from(FIRST_PHASE_ROLLS);
    (winner_mask(scores), rolls)
}

#[inline(always)]
fn play_shared(rounds: u32, threshold: u64, rng: &mut Rng) -> (u64, u64) {
    let mut total = 0u64;
    let mut score = 0u64;
    let mut rolls = 0u64;

    for _ in 0..rounds {
        total += u64::from(rng.roll().first_points());
        total += u64::from(rng.roll().first_points());
        total += u64::from(rng.roll().first_points());

        loop {
            if total >= threshold {
                score = score.saturating_add(total);
                total = 0;
                break;
            }

            let roll = rng.roll();
            rolls += 1;
            if roll.sum() == 7 {
                total = 0;
                break;
            }
            total = std::hint::select_unpredictable(
                roll.doubles(),
                total.saturating_add(total),
                total.saturating_add(u64::from(roll.sum())),
            );
        }
    }

    rolls += u64::from(rounds) * u64::from(FIRST_PHASE_ROLLS);
    (score, rolls)
}

#[inline(always)]
fn play_individual<const PLAYERS: usize>(
    rounds: u32,
    param: Param<u64>,
    rng: &mut Rng,
    scores: &mut [u64; PLAYERS],
) -> (u64, u64) {
    let mut thresholds = [0u64; PLAYERS];
    for threshold in &mut thresholds {
        *threshold = param.draw(rng);
    }

    let everyone = (1u64 << PLAYERS) - 1;
    let mut active = 0usize;
    let mut rolls = 0u64;

    'round: for _ in 0..rounds {
        let mut total = 0u64;
        let mut banked = 0u64;
        total += u64::from(rng.roll().first_points());
        total += u64::from(rng.roll().first_points());
        total += u64::from(rng.roll().first_points());
        active = (active + FIRST_PHASE_ROLLS as usize) % PLAYERS;

        loop {
            // A threshold answer depends only on the seat and the total, so
            // re-asking after a bank cannot change it: the window is one pass
            // in seat order from the roller, and these seats bank in it.
            let mut ready = 0u64;
            for (seat, &threshold) in thresholds.iter().enumerate() {
                ready |= u64::from(total >= threshold) << seat;
            }
            ready &= !banked;
            if ready != 0 {
                for (seat, score) in scores.iter_mut().enumerate() {
                    let banks = ready & (1u64 << seat) != 0;
                    *score =
                        std::hint::select_unpredictable(banks, score.saturating_add(total), *score);
                }
                banked |= ready;
                if banked == everyone {
                    // The round ender is the ready seat furthest from the
                    // roller in seat order: the pass's last banker.
                    let from_roller = (ready >> active | ready << (PLAYERS - active)) & everyone;
                    let last_banker = active + 63 - from_roller.leading_zeros() as usize;
                    active = next_seat(last_banker % PLAYERS, PLAYERS);
                    continue 'round;
                }
                active = std::hint::select_unpredictable(
                    banked & (1u64 << active) != 0,
                    advance(active, banked, PLAYERS),
                    active,
                );
            }

            let roll = rng.roll();
            rolls += 1;
            if roll.sum() == 7 {
                active = next_seat(active, PLAYERS);
                continue 'round;
            }
            total = std::hint::select_unpredictable(
                roll.doubles(),
                total.saturating_add(total),
                total.saturating_add(u64::from(roll.sum())),
            );
            active = advance(active, banked, PLAYERS);
        }
    }

    rolls += u64::from(rounds) * u64::from(FIRST_PHASE_ROLLS);
    (winner_mask(scores), rolls)
}

#[inline(always)]
fn next_seat(seat: usize, players: usize) -> usize {
    let next = seat + 1;
    if next == players { 0 } else { next }
}

#[inline(always)]
fn advance(active: usize, banked: u64, players: usize) -> usize {
    if players == 3 {
        NEXT_ACTIVE_3[active & 3][banked as usize & 0x7] as usize
    } else if banked == 0 {
        next_seat(active, players)
    } else {
        next_unbanked(active, banked, players)
    }
}

#[inline(always)]
fn next_unbanked(mut seat: usize, banked: u64, players: usize) -> usize {
    loop {
        seat = next_seat(seat, players);
        if banked & (1u64 << seat) == 0 {
            return seat;
        }
    }
}

#[inline(always)]
fn winner_mask(scores: &[u64]) -> u64 {
    let high_score = scores.iter().copied().max().unwrap_or(0);
    let mut mask = 0;
    for (index, &score) in scores.iter().enumerate() {
        if score == high_score {
            mask |= 1u64 << index;
        }
    }
    mask
}

/// Packed dice outcome: sum (4 bits), first-phase points (7 bits), doubles
/// (1 bit), and both faces (3 bits each).
#[derive(Debug, Clone, Copy)]
struct Roll(u32);

impl Roll {
    #[inline(always)]
    const fn sum(self) -> u8 {
        (self.0 & 0xF) as u8
    }

    #[inline(always)]
    const fn first_points(self) -> u8 {
        ((self.0 >> 4) & 0x7F) as u8
    }

    #[inline(always)]
    const fn doubles(self) -> bool {
        self.0 & (1 << 11) != 0
    }

    #[inline(always)]
    const fn first(self) -> u8 {
        ((self.0 >> 12) & 0x7) as u8
    }

    #[inline(always)]
    const fn second(self) -> u8 {
        ((self.0 >> 15) & 0x7) as u8
    }
}

const ROLL_TABLE: [Roll; 36] = {
    let mut table = [Roll(0); 36];
    let mut index = 0;
    while index < 36 {
        let first = (index / 6) as u32 + 1;
        let second = (index % 6) as u32 + 1;
        let sum = first + second;
        let first_points = if sum == 7 { SEVEN_BONUS as u32 } else { sum };
        table[index] = Roll(
            sum | (first_points << 4)
                | ((first == second) as u32) << 11
                | (first << 12)
                | (second << 15),
        );
        index += 1;
    }
    table
};

/// Next unbanked seat for a three-player table. The generic loop is faster for
/// larger tables, but three players is the common simulation case. The fourth
/// row is unused; it lets the hot path index with `active & 3` and skip a
/// bounds check.
const NEXT_ACTIVE_3: [[u8; 8]; 4] = {
    let mut table = [[0u8; 8]; 4];
    let mut active = 0;
    while active < 4 {
        let mut banked = 0;
        while banked < 8 {
            let mut next = active;
            let mut step = 0;
            while step < 3 {
                next = (next + 1) % 3;
                if banked & (1 << next) == 0 {
                    break;
                }
                step += 1;
            }
            table[active][banked] = next as u8;
            banked += 1;
        }
        active += 1;
    }
    table
};

/// Derives a stable per-game seed so parallel runs match sequential runs.
#[inline]
pub fn game_seed(seed: u64, game_index: usize) -> u64 {
    seed ^ (game_index as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

/// Derives the base seed of one of several runs that share `seed`, such as
/// each table of a tournament.
///
/// [`game_seed`] is linear, so runs seeded with `game_seed(seed, stream)` would
/// replay each other's games, and stream 0 would equal `seed` itself. Mixing
/// through [`Rng`] keeps every stream's games apart.
pub fn stream_seed(seed: u64, stream: u64) -> u64 {
    // A multiplier other than game_seed's keeps stream `k` from reusing the
    // Rng of game `k`.
    Rng::new(seed ^ stream.wrapping_mul(0xD1B5_4A32_D192_ED03)).next_u64()
}

/// xorshift64* seeded through splitmix64. Fast enough for dice and stable
/// across optimization passes, so runs are exactly reproducible.
#[derive(Debug, Clone)]
pub struct Rng {
    state: u64,
    buffer: u64,
    available: u32,
}

impl Rng {
    /// Creates a generator from a seed, mixing it so nearby seeds diverge.
    pub fn new(seed: u64) -> Self {
        let mut z = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        Self {
            state: z | 1,
            buffer: 0,
            available: 0,
        }
    }

    /// Returns the next raw 64-bit value.
    #[inline(always)]
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    #[inline(always)]
    fn roll(&mut self) -> Roll {
        if self.available == 0 {
            self.buffer = self.next_u64();
            self.available = 4;
        }
        // 65536 mod 36 leaves a 16/65536 bias, which is immaterial for dice.
        let chunk = (self.buffer & 0xFFFF) as u32;
        self.buffer >>= 16;
        self.available -= 1;
        ROLL_TABLE[(chunk % 36) as usize]
    }

    /// Returns a uniform value in `0.0..1.0`.
    #[inline(always)]
    pub fn unit(&mut self) -> f64 {
        const SCALE: f64 = 1.0 / (1u64 << 53) as f64;
        ((self.next_u64() >> 11) as f64) * SCALE
    }

    /// Returns a random pair of six-sided dice.
    #[inline(always)]
    pub fn dice(&mut self) -> (u8, u8) {
        let roll = self.roll();
        (roll.first(), roll.second())
    }

    /// Returns a uniform value in `min..=max`, including the full `u64` range.
    #[inline(always)]
    pub fn range_inclusive(&mut self, min: u64, max: u64) -> u64 {
        let span = max.wrapping_sub(min).wrapping_add(1);
        if span == 0 {
            self.next_u64()
        } else {
            min.wrapping_add(self.next_u64() % span)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Three players in round one's first window: seat 0 rolls next and the
    /// bank holds 15.
    fn opening_window() -> FastGame {
        let mut game = FastGame::new(3, 2).expect("valid game");
        for _ in 0..3 {
            game.roll(2, 3).expect("legal roll");
        }
        game
    }

    fn window(game: &mut FastGame, decide: impl FnMut(&TableView<'_>, &mut Rng) -> bool) {
        reference_window(game, &mut Rng::new(1), decide);
    }

    #[test]
    fn a_seat_banks_on_another_seats_roll() {
        let mut game = opening_window();
        window(&mut game, |table, _| table.seat == 2 && table.total >= 10);

        assert_eq!(game.banked, 0b100);
        assert_eq!(game.scores, [0, 0, 15]);
        assert_eq!(game.active, 0);
    }

    #[test]
    fn an_earlier_timid_seat_follows_a_later_banker_in_the_same_window() {
        let mut game = opening_window();
        window(&mut game, |table, _| match table.seat {
            0 => table.banked != 0,
            1 => true,
            _ => false,
        });

        assert_eq!(game.banked, 0b011);
        assert_eq!(game.scores, [15, 15, 0]);
    }

    #[test]
    fn the_roller_moves_only_when_the_roller_banks() {
        let mut other = opening_window();
        window(&mut other, |table, _| table.seat == 1);
        assert_eq!(other.active, 0);

        let mut roller = opening_window();
        window(&mut roller, |table, _| table.seat == 0);
        assert_eq!(roller.active, 1);
    }

    #[test]
    fn every_unbanked_seat_answers_each_table_once() {
        let mut asked = Vec::new();
        let mut game = opening_window();
        window(&mut game, |table, _| {
            asked.push((table.seat, table.banked));
            table.seat == 1
        });

        assert_eq!(asked, [(0, 0), (1, 0), (2, 0b010), (0, 0b010)]);
    }

    #[test]
    fn the_last_banker_ends_the_round() {
        let mut game = opening_window();
        window(&mut game, |table, _| {
            table.seat != 1 || table.banked.count_ones() == 2
        });

        assert_eq!(game.round_number, 2);
        assert_eq!(game.scores, [15, 15, 15]);
        assert_eq!(game.active, 2);
    }
}
