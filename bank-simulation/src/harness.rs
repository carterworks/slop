//! Mixed-strategy harness for comparing banking strategies in the same game.
//!
//! [`BankingPolicy`] applies one policy to every seat. This module assigns a
//! policy to each seat instead, so strategies can play against each other.
//!
//! A policy that is table-wide in [`crate::sim`] is evaluated per seat here:
//! every seat decides whether to bank using its own policy. That makes
//! `SharedThreshold` and `IndividualThresholds` behave like a per-seat
//! threshold, and `DynamicThreshold` is recomputed at each seat's decision.
//!
//! [`StrategySpec::parse`] maps CLI-friendly names such as `rand_60`,
//! `ind_50-200`, or `dyn_early_80` onto a [`BankingPolicy`]. Strategies added
//! later can be registered with [`StrategySpec::from_policy`].

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use rayon::prelude::*;

use crate::fast::MAX_PLAYERS;
use crate::rule::{Rule, RuleMemory};
use crate::rules::{BankError, BankErrorCode};
use crate::sim::{BankingPolicy, Param, Rng, RollObserver, TableView, game_seed, play_decisions};
use crate::stats::WinTally;

const DIRECT_BUCKETS: usize = 2_048;
const MIN_BATCH: u64 = 1_024;
const MAX_BATCH: u64 = 2_000_000;
const TARGET_BATCHES: u64 = 500;
/// Chance that a second-phase roll is not a 7.
const BANK_SURVIVAL: f64 = 5.0 / 6.0;

/// A parsed strategy with the canonical label used in reports.
#[derive(Clone, Debug)]
pub struct StrategySpec {
    /// Canonical name, such as `rand_60` or `ind_50-200`.
    pub label: String,
    /// Banking policy applied to a seat using this strategy.
    pub policy: BankingPolicy,
}

impl StrategySpec {
    /// Registers a strategy that the CLI cannot name directly.
    ///
    /// Dynamic policies with bespoke closures are the main use case.
    pub fn from_policy(label: impl Into<String>, policy: BankingPolicy) -> Self {
        Self {
            label: label.into(),
            policy,
        }
    }

    /// Parses one strategy specification.
    ///
    /// Supported forms:
    ///
    /// - `rand_<chance>` or `rand_<min>-<max>`, where an integer or a decimal
    ///   above 1 is a percentage (`rand_1`, `rand_62.5`) and a decimal of 1 or
    ///   less is a fraction (`rand_0.6`).
    /// - `ind_<threshold>` or `ind_<min>-<max>` for per-seat thresholds.
    /// - `shared_<threshold>` or `shared_<min>-<max>` for shared thresholds.
    /// - `dyn_<threshold>` or `dyn_<min>-<max>` for a constant dynamic
    ///   threshold.
    /// - `dyn_<schedule>_<threshold>` where `schedule` is `const`, `early`,
    ///   `late`, `behind`, or `ahead`.
    /// - Table-relative rules such as `always`, `timid_75`, `vulture`,
    ///   `cover_50`, `hazard_80_25`, and the other names in the README.
    ///
    /// The label is built from the parsed values with every default filled
    /// in, so equivalent specs share one label and the label parses back to
    /// the same strategy: `clinch`, `clinch_100`, and `clinch_100_0` are all
    /// `clinch_100_0`. A hazard label names the largest whole-percent risk
    /// with the same roll count, so `hazard_80_25` is `hazard_80_30`.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] for an unknown strategy, a
    /// missing, empty, surplus, or malformed parameter, or an inverted range.
    ///
    /// # Examples
    ///
    /// ```
    /// use bank::StrategySpec;
    ///
    /// assert_eq!(StrategySpec::parse("clinch_100")?.label, "clinch_100_0");
    /// assert_eq!(StrategySpec::parse("rand_33.3")?.label, "rand_33.3");
    /// assert!(StrategySpec::parse("timid_75_100").is_err());
    /// # Ok::<(), bank::BankError>(())
    /// ```
    pub fn parse(spec: &str) -> Result<Self, BankError> {
        let spec = spec.trim();
        if spec.is_empty() {
            return Err(invalid("A strategy name cannot be empty."));
        }

        let normalized = spec.to_ascii_lowercase().replace([':', '='], "_");
        let (family, rest) = match normalized.split_once('_') {
            Some((_, "")) => {
                return Err(invalid(format!("Strategy '{spec}' needs a parameter.")));
            }
            Some((family, rest)) => (family, Some(rest)),
            None => (normalized.as_str(), None),
        };

        match family {
            "rand" | "random" | "r" => parse_random(rest),
            "ind" | "individual" | "threshold" | "thr" | "i" => parse_threshold(rest, false),
            "shared" | "sh" | "s" => parse_threshold(rest, true),
            "dyn" | "dynamic" | "d" => parse_dynamic(rest),
            "always" => parse_fixed_rule(rest, Rule::Always, "always"),
            "never" => parse_fixed_rule(rest, Rule::Never, "never"),
            "timid" => parse_rule(rest, Rule::Timid, 0, "timid"),
            "vulture" | "last" | "lastman" => parse_rule(rest, Rule::Vulture, 0, "vulture"),
            "solo" => parse_base_rule(rest, "solo", None, 200, |target| Rule::Solo { target }),
            "opener" | "antiherd" => parse_rule(rest, Rule::Opener, 0, "opener"),
            "herd" => parse_herd(rest),
            "cover" => parse_rule(rest, Rule::Cover, 0, "cover"),
            "pressure" | "press" => parse_rule(rest, Rule::Pressure, 100, "pressure"),
            "catchup" | "catch" => parse_catchup(rest),
            "protect" => parse_base_rule(rest, "protect", None, 0, |ahead| Rule::Protect { ahead }),
            "clinch" => parse_base_rule(rest, "clinch", Some(100), 0, |margin| Rule::Clinch {
                margin,
            }),
            "hailmary" | "hail" => parse_base_rule(rest, "hailmary", Some(100), 200, |deficit| {
                Rule::HailMary { deficit }
            }),
            "pace" => parse_rule(rest, Rule::Pace, 100, "pace"),
            "average" | "avg" => parse_rule(rest, Rule::Average, 100, "average"),
            "roundscale" | "round" => {
                parse_base_rule(rest, "roundscale", Some(100), 10, |percent| {
                    Rule::RoundScale { percent }
                })
            }
            "playerscale" | "players" => parse_rule(rest, Rule::PlayerScale, 100, "playerscale"),
            "seatscale" | "seat" => parse_base_rule(rest, "seatscale", Some(100), 10, |percent| {
                Rule::SeatScale { percent }
            }),
            "hazard" => parse_hazard(rest),
            "turns" | "rolls" => parse_turns(rest),
            "postdouble" | "post" => parse_rule(rest, Rule::PostDouble, 100, "postdouble"),
            "doublechase" | "double" => parse_rule(rest, Rule::DoubleChase, 100, "doublechase"),
            "soft" => parse_soft(rest),
            "randomthr" | "randomthreshold" => parse_random_threshold(rest),
            "pavlov" => {
                parse_base_rule(rest, "pavlov", Some(100), 10, |step| Rule::Pavlov { step })
            }
            "bandit" => {
                parse_base_rule(rest, "bandit", Some(100), 10, |step| Rule::Bandit { step })
            }
            "copywinner" | "copy" => parse_rule(rest, Rule::CopyWinner, 100, "copywinner"),
            "jitter" | "roundjitter" => parse_base_rule(rest, "jitter", Some(100), 20, |spread| {
                Rule::RoundJitter { spread }
            }),
            _ => Err(invalid(format!(
                "Unknown strategy '{family}'. Try rand, ind, shared, dyn, or always."
            ))),
        }
    }

    /// Table-size checks wait for [`HarnessConfig::new`]; at parse time only
    /// rules that fit no table are rejected.
    fn validate(&self) -> Result<(), BankError> {
        self.policy.validate(MAX_PLAYERS)
    }
}

/// Parses a comma-separated strategy list.
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when any entry is malformed.
pub fn parse_strategy_list(specs: &str) -> Result<Vec<StrategySpec>, BankError> {
    let mut strategies = Vec::new();
    for spec in specs.split(',') {
        let spec = spec.trim();
        if spec.is_empty() {
            return Err(invalid("A strategy list cannot contain an empty entry."));
        }
        strategies.push(StrategySpec::parse(spec)?);
    }
    Ok(strategies)
}

/// Reads a strategy's underscore-separated parameters in order.
struct Params<'a> {
    family: &'static str,
    parts: Option<std::str::Split<'a, char>>,
    read: usize,
}

impl<'a> Params<'a> {
    fn new(family: &'static str, rest: Option<&'a str>) -> Self {
        Self {
            family,
            parts: rest.map(|rest| rest.split('_')),
            read: 0,
        }
    }

    fn next(&mut self) -> Result<Option<&'a str>, BankError> {
        let Some(part) = self.parts.as_mut().and_then(Iterator::next) else {
            return Ok(None);
        };
        if part.is_empty() {
            return Err(invalid(format!(
                "Strategy '{}' has an empty parameter.",
                self.family
            )));
        }
        self.read += 1;
        Ok(Some(part))
    }

    fn required(&mut self, name: &str) -> Result<&'a str, BankError> {
        self.next()?
            .ok_or_else(|| invalid(format!("Strategy '{}' needs a {name}.", self.family)))
    }

    /// Reads the per-game base, which may be a range; `None` makes it required.
    fn base(&mut self, default: Option<u64>) -> Result<Param<u64>, BankError> {
        match (self.next()?, default) {
            (Some(text), _) => parse_param(text),
            (None, Some(default)) => Ok(Param::fixed(default)),
            (None, None) => Err(invalid(format!("Strategy '{}' needs a base.", self.family))),
        }
    }

    fn number_or(&mut self, default: u64) -> Result<u64, BankError> {
        Ok(self.next()?.map(parse_u64).transpose()?.unwrap_or(default))
    }

    fn finish(mut self) -> Result<(), BankError> {
        let read = self.read;
        if self.next()?.is_none() {
            return Ok(());
        }
        let noun = if read == 1 { "parameter" } else { "parameters" };
        Err(invalid(format!(
            "Strategy '{}' takes at most {read} {noun}.",
            self.family
        )))
    }
}

fn parse_fixed_rule(
    rest: Option<&str>,
    rule: Rule,
    prefix: &str,
) -> Result<StrategySpec, BankError> {
    if rest.is_some() {
        return Err(invalid(format!(
            "Strategy '{prefix}' does not take a parameter."
        )));
    }
    build_rule(prefix.to_owned(), rule, Param::fixed(0))
}

fn build_rule(label: String, rule: Rule, base: Param<u64>) -> Result<StrategySpec, BankError> {
    let spec = StrategySpec {
        label,
        policy: BankingPolicy::Rule { rule, base },
    };
    spec.validate()?;
    Ok(spec)
}

fn parse_random(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let mut params = Params::new("rand", rest);
    let text = params.required("bank chance")?;
    params.finish()?;
    let (low, high) = split_range(text)?;
    let low = parse_chance(low)?;
    let high = high.map(parse_chance).transpose()?;

    let policy = match high {
        Some(high) => BankingPolicy::random_range(low, high),
        None => BankingPolicy::random(low),
    };
    let label = match high {
        Some(high) => format!("rand_{}-{}", chance_label(low), chance_label(high)),
        None => format!("rand_{}", chance_label(low)),
    };
    let spec = StrategySpec { label, policy };
    spec.validate()?;
    Ok(spec)
}

fn parse_threshold(rest: Option<&str>, shared: bool) -> Result<StrategySpec, BankError> {
    let family = if shared { "shared" } else { "ind" };
    let mut params = Params::new(family, rest);
    let param = parse_param(params.required("threshold")?)?;
    params.finish()?;
    let policy = if shared {
        BankingPolicy::SharedThreshold(param)
    } else {
        BankingPolicy::IndividualThresholds(param)
    };

    let label = format!("{family}_{}", param_label(param));
    let spec = StrategySpec { label, policy };
    spec.validate()?;
    Ok(spec)
}

fn parse_param(text: &str) -> Result<Param<u64>, BankError> {
    let (low, high) = split_range(text)?;
    let low = parse_u64(low)?;
    match high {
        Some(high) => Ok(Param::range(low, parse_u64(high)?)),
        None => Ok(Param::fixed(low)),
    }
}

fn param_label(param: Param<u64>) -> String {
    match param {
        Param::Fixed(value) => value.to_string(),
        Param::Range { min, max } => format!("{min}-{max}"),
    }
}

fn parse_rule(
    rest: Option<&str>,
    rule: Rule,
    default: u64,
    prefix: &'static str,
) -> Result<StrategySpec, BankError> {
    let mut params = Params::new(prefix, rest);
    let base = params.base(Some(default))?;
    params.finish()?;
    build_rule(format!("{prefix}_{}", param_label(base)), rule, base)
}

/// Parses `<prefix>_<base>_<extra>` rules, where `None` makes the base
/// required.
fn parse_base_rule(
    rest: Option<&str>,
    prefix: &'static str,
    default_base: Option<u64>,
    default_extra: u64,
    make: impl FnOnce(u64) -> Rule,
) -> Result<StrategySpec, BankError> {
    let (base, extra) = parse_base_and_extra(rest, prefix, default_base, default_extra)?;
    let label = format!("{prefix}_{}_{extra}", param_label(base));
    build_rule(label, make(extra), base)
}

fn parse_base_and_extra(
    rest: Option<&str>,
    prefix: &'static str,
    default_base: Option<u64>,
    default_extra: u64,
) -> Result<(Param<u64>, u64), BankError> {
    let mut params = Params::new(prefix, rest);
    let base = params.base(default_base)?;
    let extra = params.number_or(default_extra)?;
    params.finish()?;
    Ok((base, extra))
}

fn parse_herd(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let mut params = Params::new("herd", rest);
    let count = parse_u64(params.required("count")?)?;
    let base = params.base(Some(0))?;
    params.finish()?;
    let label = format!("herd_{count}_{}", param_label(base));
    let count = u32::try_from(count).map_err(|_| invalid("A herd count must fit a table."))?;
    build_rule(label, Rule::Herd { count }, base)
}

fn parse_catchup(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let mut params = Params::new("catchup", rest);
    let base = params.base(None)?;
    let slope = params.number_or(100)?;
    let cap = params.number_or(1_000)?;
    params.finish()?;
    let label = format!("catchup_{}_{slope}_{cap}", param_label(base));
    build_rule(label, Rule::CatchUp { slope, cap }, base)
}

fn parse_hazard(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let (base, risk) = parse_base_and_extra(rest, "hazard", Some(100), 25)?;
    if !(1..=99).contains(&risk) {
        return Err(invalid("Hazard risk must be between 1 and 99 percent."));
    }
    let rolls = hazard_rolls(risk);
    let label = format!("hazard_{}_{}", param_label(base), hazard_label_risk(rolls));
    build_rule(label, Rule::Hazard { rolls }, base)
}

/// Returns the fewest second-phase rolls whose cumulative bust risk reaches
/// `risk` percent.
fn hazard_rolls(risk: u64) -> u32 {
    let rolls = ((1.0 - risk as f64 / 100.0).ln() / BANK_SURVIVAL.ln()).ceil() as u32;
    rolls.max(1)
}

/// Returns the largest whole-percent risk that [`hazard_rolls`] maps to
/// `rolls`, so every risk with the same roll count shares one label.
fn hazard_label_risk(rolls: u32) -> u64 {
    let survival = BANK_SURVIVAL.powi(rolls as i32);
    ((1.0 - survival) * 100.0).floor() as u64
}

fn parse_turns(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let mut params = Params::new("turns", rest);
    let turns = parse_u64(params.required("turn count")?)?;
    let base = params.base(Some(0))?;
    params.finish()?;
    if turns == 0 || turns > u64::from(u32::MAX) {
        return Err(invalid("Turn count must be a positive 32-bit integer."));
    }
    let label = format!("turns_{turns}_{}", param_label(base));
    build_rule(
        label,
        Rule::Hazard {
            rolls: turns as u32,
        },
        base,
    )
}

fn parse_soft(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let (lo, hi) = parse_low_high(rest, "soft")?;
    build_rule(
        format!("soft_{lo}_{hi}"),
        Rule::Soft { lo, hi },
        Param::fixed(0),
    )
}

fn parse_random_threshold(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let (lo, hi) = parse_low_high(rest, "randomthr")?;
    build_rule(
        format!("randomthr_{lo}_{hi}"),
        Rule::RandomThreshold { lo, hi },
        Param::fixed(0),
    )
}

fn parse_low_high(rest: Option<&str>, family: &'static str) -> Result<(u64, u64), BankError> {
    let mut params = Params::new(family, rest);
    let lo = parse_u64(params.required("low total")?)?;
    let hi = parse_u64(params.required("high total")?)?;
    params.finish()?;
    Ok((lo, hi))
}

#[derive(Clone, Copy, Debug)]
enum Schedule {
    Constant,
    Early,
    Late,
    Behind,
    Ahead,
}

fn parse_dynamic(rest: Option<&str>) -> Result<StrategySpec, BankError> {
    let mut params = Params::new("dyn", rest);
    let first = params.required("threshold")?;
    let (schedule, text) = match schedule_from_name(first) {
        Some(schedule) => (schedule, params.required("threshold")?),
        None => (Schedule::Constant, first),
    };
    params.finish()?;

    let base = parse_param(text)?;
    let policy = BankingPolicy::dynamic_threshold(base, move |table, base| match schedule {
        Schedule::Constant => base,
        Schedule::Early => {
            if table.round * 2 <= table.rounds {
                base
            } else {
                base / 2
            }
        }
        Schedule::Late => {
            if table.round * 2 > table.rounds {
                base
            } else {
                base / 2
            }
        }
        Schedule::Behind => {
            if table.seat_score() < table.highest_score() {
                base / 2
            } else {
                base
            }
        }
        Schedule::Ahead => {
            if table.seat_leads() {
                base / 2
            } else {
                base
            }
        }
    });

    let prefix = match schedule {
        Schedule::Constant => "dyn".to_owned(),
        Schedule::Early => "dyn_early".to_owned(),
        Schedule::Late => "dyn_late".to_owned(),
        Schedule::Behind => "dyn_behind".to_owned(),
        Schedule::Ahead => "dyn_ahead".to_owned(),
    };
    let label = format!("{prefix}_{}", param_label(base));
    let spec = StrategySpec { label, policy };
    spec.validate()?;
    Ok(spec)
}

fn schedule_from_name(name: &str) -> Option<Schedule> {
    Some(match name {
        "const" | "flat" => Schedule::Constant,
        "early" => Schedule::Early,
        "late" => Schedule::Late,
        "behind" => Schedule::Behind,
        "ahead" => Schedule::Ahead,
        _ => return None,
    })
}

fn split_range(rest: &str) -> Result<(&str, Option<&str>), BankError> {
    match rest.split_once('-') {
        Some((low, high)) => {
            if low.is_empty() || high.is_empty() || high.contains('-') {
                Err(invalid(format!("Malformed range '{rest}'.")))
            } else {
                Ok((low, Some(high)))
            }
        }
        None => Ok((rest, None)),
    }
}

/// Parses a bank chance: an integer or a decimal above 1 is a percentage, and
/// a decimal of 1 or less is a fraction.
fn parse_chance(token: &str) -> Result<f64, BankError> {
    let not_a_chance = || invalid(format!("'{token}' is not a bank chance."));
    let chance = if token.contains('.') {
        let value = token.parse::<f64>().map_err(|_| not_a_chance())?;
        if value > 1.0 { value / 100.0 } else { value }
    } else {
        token.parse::<u64>().map_err(|_| not_a_chance())? as f64 / 100.0
    };
    if chance.is_finite() && (0.0..=1.0).contains(&chance) {
        Ok(chance)
    } else {
        Err(invalid(format!(
            "Bank chance '{token}' must be between 0 and 100 (or 0.0 and 1.0)."
        )))
    }
}

fn parse_u64(token: &str) -> Result<u64, BankError> {
    token
        .parse::<u64>()
        .map_err(|_| invalid(format!("'{token}' is not a positive whole number.")))
}

/// Formats a chance so that [`parse_chance`] returns exactly the same value:
/// the shortest percentage that does, otherwise the shortest fraction.
fn chance_label(chance: f64) -> String {
    let percent = chance * 100.0;
    (0..=15)
        .map(|decimals| format!("{percent:.decimals$}"))
        .find(|text| parse_chance(text).is_ok_and(|parsed| parsed == chance))
        .unwrap_or_else(|| chance.to_string())
}

fn invalid(message: impl Into<String>) -> BankError {
    BankError::new(BankErrorCode::InvalidConfig, message)
}

/// One seat's strategy.
#[derive(Clone, Debug)]
pub struct Seat {
    /// Canonical strategy label.
    pub label: String,
    /// Policy governing this seat's banking decisions.
    pub policy: BankingPolicy,
}

/// A unique strategy and the seats running it.
#[derive(Clone, Debug)]
pub struct SeatGroup {
    /// Canonical strategy label.
    pub label: String,
    /// Seat indexes, in seating order.
    pub seats: Vec<usize>,
}

/// Strategies to place in seats, plus the baseline for unassigned seats.
#[derive(Clone, Copy, Debug)]
pub struct SeatAssignment<'a> {
    /// Strategies assigned to seats in order.
    pub strategies: &'a [StrategySpec],
    /// Strategy used for any remaining seats.
    pub baseline: &'a StrategySpec,
}

impl<'a> SeatAssignment<'a> {
    /// Creates an assignment that fills leftover seats with `baseline`.
    pub const fn new(strategies: &'a [StrategySpec], baseline: &'a StrategySpec) -> Self {
        Self {
            strategies,
            baseline,
        }
    }
}

/// A complete mixed-strategy batch request.
#[derive(Clone, Debug)]
pub struct HarnessConfig {
    /// Number of games to play.
    pub games: u64,
    /// Number of players per game.
    pub players: u8,
    /// Number of rounds per game.
    pub rounds: u32,
    /// Base RNG seed.
    pub seed: u64,
    /// Games processed before a progress update.
    pub batch_size: u64,
    /// Strategy assigned to each seat.
    pub seats: Vec<Seat>,
    /// Unique strategies, in first-seat order.
    pub groups: Vec<SeatGroup>,
    seat_group: Vec<usize>,
}

impl HarnessConfig {
    /// Assigns the strategies in `assignment` to seats in order and fills any
    /// remaining seats with its baseline.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] for zero games, an unsupported
    /// player count, zero rounds, an invalid strategy, or more strategies than
    /// players.
    ///
    /// # Examples
    ///
    /// ```
    /// use bank::{HarnessConfig, SeatAssignment, StrategySpec};
    ///
    /// let candidate = StrategySpec::parse("rand_60")?;
    /// let baseline = StrategySpec::parse("rand_50")?;
    /// let config = HarnessConfig::new(
    ///     1_000,
    ///     4,
    ///     10,
    ///     42,
    ///     SeatAssignment::new(std::slice::from_ref(&candidate), &baseline),
    /// )?;
    ///
    /// assert_eq!(config.groups.len(), 2);
    /// assert_eq!(config.groups[1].seats, vec![1, 2, 3]);
    /// # Ok::<(), bank::BankError>(())
    /// ```
    pub fn new(
        games: u64,
        players: u8,
        rounds: u32,
        seed: u64,
        assignment: SeatAssignment<'_>,
    ) -> Result<Self, BankError> {
        let SeatAssignment {
            strategies,
            baseline,
        } = assignment;
        if games == 0 {
            return Err(invalid("Simulate at least one game."));
        }
        if !(2..=MAX_PLAYERS).contains(&players) {
            return Err(invalid(format!(
                "BANK needs between 2 and {MAX_PLAYERS} players."
            )));
        }
        if rounds == 0 {
            return Err(invalid("Rounds must be a positive integer."));
        }
        if strategies.len() > usize::from(players) {
            return Err(invalid(format!(
                "{} strategies were supplied for {players} seats.",
                strategies.len()
            )));
        }
        for strategy in strategies.iter().chain(std::iter::once(baseline)) {
            strategy.policy.validate(players)?;
        }

        let mut seats = Vec::with_capacity(usize::from(players));
        for index in 0..usize::from(players) {
            let strategy = strategies.get(index).unwrap_or(baseline);
            seats.push(Seat {
                label: strategy.label.clone(),
                policy: strategy.policy.clone(),
            });
        }

        let mut groups: Vec<SeatGroup> = Vec::new();
        let mut seat_group = Vec::with_capacity(seats.len());
        for (index, seat) in seats.iter().enumerate() {
            let group = groups
                .iter()
                .position(|group| group.label == seat.label)
                .unwrap_or_else(|| {
                    groups.push(SeatGroup {
                        label: seat.label.clone(),
                        seats: Vec::new(),
                    });
                    groups.len() - 1
                });
            groups[group].seats.push(index);
            seat_group.push(group);
        }

        Ok(Self {
            games,
            players,
            rounds,
            seed,
            batch_size: (games / TARGET_BATCHES)
                .clamp(MIN_BATCH, MAX_BATCH)
                .min(games),
            seats,
            groups,
            seat_group,
        })
    }

    /// Replaces the automatic batch size.
    pub fn with_batch_size(mut self, batch_size: u64) -> Self {
        self.batch_size = batch_size.max(1).min(self.games);
        self
    }

    /// Checks that this request can be simulated.
    ///
    /// # Errors
    ///
    /// Returns [`BankErrorCode::InvalidConfig`] for a request that
    /// [`HarnessConfig::new`] would have rejected.
    pub fn validate(&self) -> Result<(), BankError> {
        if self.games == 0 {
            return Err(invalid("Simulate at least one game."));
        }
        if !(2..=MAX_PLAYERS).contains(&self.players) {
            return Err(invalid(format!(
                "BANK needs between 2 and {MAX_PLAYERS} players."
            )));
        }
        if self.rounds == 0 {
            return Err(invalid("Rounds must be a positive integer."));
        }
        if self.seats.len() != usize::from(self.players) {
            return Err(invalid("Every seat needs exactly one strategy."));
        }
        for seat in &self.seats {
            seat.policy.validate(self.players)?;
        }
        Ok(())
    }
}

/// Percentiles of the shared bank total immediately before a round busts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BustPercentiles {
    /// Number of busted rounds observed.
    pub rounds: u64,
    /// Median bank before a bust.
    pub p50: u64,
    /// 95th-percentile bank before a bust.
    pub p95: u64,
    /// 99th-percentile bank before a bust.
    pub p99: u64,
}

/// Aggregated result for one unique strategy.
#[derive(Clone, Debug)]
pub struct StrategyOutcome {
    /// Canonical strategy label.
    pub label: String,
    /// Seat indexes running this strategy.
    pub seats: Vec<usize>,
    /// Games where at least one seat with this strategy won, including
    /// shared wins.
    pub games_won: u64,
    /// Wins by this strategy's seats, by how many seats shared each one.
    pub wins: WinTally,
    /// Share of all wins, with ties split evenly between the tied seats.
    /// Shares across strategies sum to 1.
    pub win_share: f64,
    /// `win_share / seats`, the fair cross-seat comparison.
    pub seat_win_share: f64,
}

/// A live snapshot passed to the progress callback after each batch.
#[derive(Clone, Copy, Debug)]
pub struct Progress<'a> {
    /// Games completed so far.
    pub games_done: u64,
    /// Games in the batch.
    pub games_total: u64,
    /// Time elapsed since the run started.
    pub elapsed: Duration,
    /// Total rolls so far.
    pub rolls: u64,
    /// Counts indexed by dice sum, so indexes 2 through 12 are used.
    pub dice: &'a [u64; 13],
    /// Bank totals before busts.
    pub busts: BustPercentiles,
    /// Wins per seat, by how many seats shared each one.
    pub seat_wins: &'a [WinTally],
    /// Games won per unique strategy, including shared wins.
    pub group_game_wins: &'a [u64],
}

impl Progress<'_> {
    /// Returns completed games per second.
    pub fn games_per_second(&self) -> f64 {
        let seconds = self.elapsed.as_secs_f64();
        if seconds == 0.0 {
            0.0
        } else {
            self.games_done as f64 / seconds
        }
    }

    /// Returns the completion fraction in `0.0..=1.0`.
    pub fn fraction(&self) -> f64 {
        if self.games_total == 0 {
            0.0
        } else {
            self.games_done as f64 / self.games_total as f64
        }
    }
}

/// The complete result of a mixed-strategy batch.
#[derive(Clone, Debug)]
pub struct HarnessReport {
    /// Games played.
    pub games: u64,
    /// Players per game.
    pub players: u8,
    /// Rounds per game.
    pub rounds: u32,
    /// Base RNG seed.
    pub seed: u64,
    /// Total simulation wallclock time.
    pub wallclock: Duration,
    /// Total rolls across every game.
    pub rolls: u64,
    /// Counts indexed by dice sum, so indexes 2 through 12 are used.
    pub dice: [u64; 13],
    /// Bank totals before busts.
    pub busts: BustPercentiles,
    /// One entry per unique strategy.
    pub strategies: Vec<StrategyOutcome>,
    /// Strategies with the highest seat win share; more than one on a tie.
    pub winners: Vec<String>,
}

impl HarnessReport {
    /// Returns completed games per second.
    pub fn games_per_second(&self) -> f64 {
        let seconds = self.wallclock.as_secs_f64();
        if seconds == 0.0 {
            0.0
        } else {
            self.games as f64 / seconds
        }
    }
}

#[derive(Clone, Copy, Debug)]
enum Drawn {
    Threshold(u64),
    Random(f64),
    Dynamic(u64),
    Rule(u64),
}

impl Drawn {
    const DEFAULT: Self = Self::Threshold(0);
}

fn draw_seat(policy: &BankingPolicy, rng: &mut Rng) -> Drawn {
    match policy {
        BankingPolicy::SharedThreshold(param) | BankingPolicy::IndividualThresholds(param) => {
            Drawn::Threshold(param.draw(rng))
        }
        BankingPolicy::DynamicThreshold { base, .. } => Drawn::Dynamic(base.draw(rng)),
        BankingPolicy::Random(param) => Drawn::Random(param.draw(rng)),
        BankingPolicy::Rule { base, .. } => Drawn::Rule(base.draw(rng)),
    }
}

#[inline]
fn decide(
    policy: &BankingPolicy,
    drawn: Drawn,
    table: &TableView<'_>,
    rng: &mut Rng,
    memory: &mut RuleMemory,
) -> bool {
    match (policy, drawn) {
        (
            BankingPolicy::SharedThreshold(_) | BankingPolicy::IndividualThresholds(_),
            Drawn::Threshold(threshold),
        ) => table.total >= threshold,
        (BankingPolicy::Random(_), Drawn::Random(chance)) => rng.unit() < chance,
        (BankingPolicy::DynamicThreshold { threshold, .. }, Drawn::Dynamic(base)) => {
            table.total >= threshold(table, base)
        }
        (BankingPolicy::Rule { rule, .. }, Drawn::Rule(base)) => {
            rule.decide_with_memory(table, base, rng, memory)
        }
        _ => unreachable!("seat policy and drawn parameter stay in sync"),
    }
}

fn play_mixed(
    config: &HarnessConfig,
    rng: &mut Rng,
    scores: &mut [u64],
    stats: &mut RoundStats,
) -> (u64, u64) {
    let players = usize::from(config.players);
    let policies = config.seats.as_slice();
    let mut memories: Vec<RuleMemory> = (0..players).map(|_| RuleMemory::default()).collect();
    let mut drawn = [Drawn::DEFAULT; MAX_PLAYERS as usize];
    for seat in 0..players {
        drawn[seat] = draw_seat(&policies[seat].policy, rng);
    }

    play_decisions(players, config.rounds, rng, scores, stats, |table, rng| {
        let seat = usize::from(table.seat);
        decide(
            &policies[seat].policy,
            drawn[seat],
            table,
            rng,
            &mut memories[seat],
        )
    })
}

impl RollObserver for RoundStats {
    #[inline]
    fn roll(&mut self, sum: u8) {
        self.dice[usize::from(sum)] += 1;
    }

    #[inline]
    fn bust(&mut self, total: u64) {
        self.busts.record(total);
    }
}

#[derive(Clone)]
struct Histogram {
    direct: Vec<u64>,
    max_bucket: usize,
    overflow: BTreeMap<u64, u64>,
    total: u64,
}

impl Histogram {
    fn new() -> Self {
        Self {
            direct: vec![0; DIRECT_BUCKETS],
            max_bucket: 0,
            overflow: BTreeMap::new(),
            total: 0,
        }
    }

    #[inline]
    fn record(&mut self, value: u64) {
        if let Some(count) = self.direct.get_mut(value as usize) {
            *count += 1;
            self.max_bucket = self.max_bucket.max(value as usize);
        } else {
            *self.overflow.entry(value).or_default() += 1;
        }
        self.total += 1;
    }

    fn merge(&mut self, other: &Self) {
        for (to, from) in self.direct[..=other.max_bucket]
            .iter_mut()
            .zip(&other.direct[..=other.max_bucket])
        {
            *to += from;
        }
        self.max_bucket = self.max_bucket.max(other.max_bucket);
        for (&value, &count) in &other.overflow {
            *self.overflow.entry(value).or_default() += count;
        }
        self.total += other.total;
    }

    fn percentile(&self, fraction: f64) -> u64 {
        if self.total == 0 {
            return 0;
        }
        let index = (((self.total - 1) as f64) * fraction).round() as u64;
        let mut seen = 0u64;
        for (value, &count) in self.direct[..=self.max_bucket].iter().enumerate() {
            if count == 0 {
                continue;
            }
            if index < seen + count {
                return value as u64;
            }
            seen += count;
        }
        for (&value, &count) in &self.overflow {
            if index < seen + count {
                return value;
            }
            seen += count;
        }
        0
    }

    fn percentiles(&self) -> BustPercentiles {
        BustPercentiles {
            rounds: self.total,
            p50: self.percentile(0.50),
            p95: self.percentile(0.95),
            p99: self.percentile(0.99),
        }
    }
}

struct RoundStats {
    dice: [u64; 13],
    busts: Histogram,
}

impl RoundStats {
    fn new() -> Self {
        Self {
            dice: [0; 13],
            busts: Histogram::new(),
        }
    }

    fn merge(&mut self, other: &Self) {
        for (to, from) in self.dice.iter_mut().zip(&other.dice) {
            *to += from;
        }
        self.busts.merge(&other.busts);
    }
}

struct Chunk {
    games: u64,
    rolls: u64,
    seat_wins: Vec<WinTally>,
    group_game_wins: Vec<u64>,
    stats: RoundStats,
}

impl Chunk {
    fn new(players: usize, groups: usize) -> Self {
        Self {
            games: 0,
            rolls: 0,
            seat_wins: vec![WinTally::new(players); players],
            group_game_wins: vec![0; groups],
            stats: RoundStats::new(),
        }
    }

    fn merge(&mut self, other: &Self) {
        self.games += other.games;
        self.rolls += other.rolls;
        for (to, from) in self.seat_wins.iter_mut().zip(&other.seat_wins) {
            *to += from;
        }
        for (to, from) in self.group_game_wins.iter_mut().zip(&other.group_game_wins) {
            *to += from;
        }
        self.stats.merge(&other.stats);
    }
}

fn simulate_batch(
    config: &HarnessConfig,
    start_game: u64,
    count: u64,
    seat_group: &[usize],
) -> Chunk {
    let players = usize::from(config.players);
    let groups = config.groups.len();

    (0..count)
        .into_par_iter()
        .fold(
            || Chunk::new(players, groups),
            |mut chunk, offset| {
                let mut scores = [0u64; MAX_PLAYERS as usize];
                let scores = &mut scores[..players];
                let seed = game_seed(config.seed, (start_game + offset) as usize);
                let mut rng = Rng::new(seed);
                let (mask, rolls) = play_mixed(config, &mut rng, scores, &mut chunk.stats);

                chunk.games += 1;
                chunk.rolls += rolls;

                let tie_size = mask.count_ones() as usize;
                let mut group_mask = 0u64;
                for (seat, &group) in seat_group.iter().enumerate() {
                    if mask & (1u64 << seat) != 0 {
                        chunk.seat_wins[seat].record(tie_size);
                        group_mask |= 1u64 << group;
                    }
                }
                while group_mask != 0 {
                    let group = group_mask.trailing_zeros() as usize;
                    chunk.group_game_wins[group] += 1;
                    group_mask &= group_mask - 1;
                }

                chunk
            },
        )
        .reduce(
            || Chunk::new(players, groups),
            |mut left, right| {
                left.merge(&right);
                left
            },
        )
}

/// Runs a mixed-strategy batch, calling `on_progress` after every batch.
///
/// # Errors
///
/// Returns [`BankErrorCode::InvalidConfig`] when the configuration is invalid.
pub fn run<F>(config: &HarnessConfig, mut on_progress: F) -> Result<HarnessReport, BankError>
where
    F: FnMut(Progress<'_>),
{
    config.validate()?;

    let mut stats = Chunk::new(usize::from(config.players), config.groups.len());
    let start = Instant::now();
    let batch_size = config.batch_size.max(1);
    let mut done = 0u64;

    while done < config.games {
        let count = batch_size.min(config.games - done);
        let chunk = simulate_batch(config, done, count, &config.seat_group);
        stats.merge(&chunk);
        done += count;

        on_progress(Progress {
            games_done: done,
            games_total: config.games,
            elapsed: start.elapsed(),
            rolls: stats.rolls,
            dice: &stats.stats.dice,
            busts: stats.stats.busts.percentiles(),
            seat_wins: &stats.seat_wins,
            group_game_wins: &stats.group_game_wins,
        });
    }

    let wallclock = start.elapsed();
    let busts = stats.stats.busts.percentiles();
    let games = stats.games;
    let mut strategies: Vec<StrategyOutcome> = config
        .groups
        .iter()
        .enumerate()
        .map(|(group, seats)| {
            let wins: WinTally = seats.seats.iter().map(|&seat| &stats.seat_wins[seat]).sum();
            let win_share = wins.share(games);
            StrategyOutcome {
                label: seats.label.clone(),
                seats: seats.seats.clone(),
                games_won: stats.group_game_wins[group],
                wins,
                win_share,
                seat_win_share: win_share / seats.seats.len() as f64,
            }
        })
        .collect();

    let best = strategies
        .iter()
        .map(|strategy| strategy.seat_win_share)
        .fold(0.0f64, f64::max);
    let winners: Vec<String> = strategies
        .iter()
        .filter(|strategy| (strategy.seat_win_share - best).abs() < 1e-12)
        .map(|strategy| strategy.label.clone())
        .collect();
    strategies.sort_by(|left, right| {
        right
            .seat_win_share
            .total_cmp(&left.seat_win_share)
            .then_with(|| right.games_won.cmp(&left.games_won))
    });

    Ok(HarnessReport {
        games,
        players: config.players,
        rounds: config.rounds,
        seed: config.seed,
        wallclock,
        rolls: stats.rolls,
        dice: stats.stats.dice,
        busts,
        strategies,
        winners,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::roster::ALL_STRATEGIES;

    #[test]
    fn parses_random_percentages_and_fractions() {
        for (input, label, expected) in [
            ("rand_60", "rand_60", 0.6),
            ("rand_1", "rand_1", 0.01),
            ("rand_0", "rand_0", 0.0),
            ("rand_100", "rand_100", 1.0),
            ("rand_0.6", "rand_60", 0.6),
            ("rand_0.07", "rand_7", 0.07),
            ("rand_1.0", "rand_100", 1.0),
            ("rand_62.5", "rand_62.5", 0.625),
            ("rand_0.625", "rand_62.5", 0.625),
            ("rand_33.3", "rand_33.3", 33.3 / 100.0),
            ("rand_0.005", "rand_0.005", 0.005),
            ("rand_100.0", "rand_100", 1.0),
        ] {
            let spec = StrategySpec::parse(input).expect("valid spec");
            assert_eq!(spec.label, label, "{input}");
            assert!(
                matches!(spec.policy, BankingPolicy::Random(Param::Fixed(chance)) if chance == expected),
                "{input}: {:?}",
                spec.policy
            );
        }
    }

    #[test]
    fn chance_labels_parse_back_to_the_same_chance() {
        let fractions = (0..=1_000).map(|permille| f64::from(permille) / 1_000.0);
        let percents = (100..=10_000)
            .step_by(7)
            .map(|hundredths| f64::from(hundredths) / 100.0);
        let inputs = fractions
            .chain(percents)
            .map(|value| format!("rand_{value}"))
            .chain(["rand_0.123456789".to_owned(), "rand_33.3333".to_owned()]);
        for input in inputs {
            let spec = StrategySpec::parse(&input).expect("valid spec");
            let reparsed = StrategySpec::parse(&spec.label).expect("label parses");
            assert_eq!(reparsed.label, spec.label, "{input}");
            assert_eq!(
                format!("{:?}", reparsed.policy),
                format!("{:?}", spec.policy),
                "{input}"
            );
        }
    }

    #[test]
    fn parses_ranges_for_every_family() {
        let cases = [
            ("rand_40-70", "rand_40-70"),
            ("ind_50-200", "ind_50-200"),
            ("shared_100-300", "shared_100-300"),
            ("dyn_50-200", "dyn_50-200"),
            ("dyn_early_80-120", "dyn_early_80-120"),
            ("dyn_behind_80", "dyn_behind_80"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                StrategySpec::parse(input).expect("valid spec").label,
                expected,
                "{input}"
            );
        }
    }

    #[test]
    fn parses_rule_strategies() {
        let spec = StrategySpec::parse("always").expect("valid spec");
        assert_eq!(spec.label, "always");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Always,
                ..
            }
        ));

        let spec = StrategySpec::parse("never").expect("valid spec");
        assert_eq!(spec.label, "never");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Never,
                ..
            }
        ));

        let spec = StrategySpec::parse("timid_75").expect("valid spec");
        assert_eq!(spec.label, "timid_75");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Timid,
                base: Param::Fixed(75)
            }
        ));

        let spec = StrategySpec::parse("vulture").expect("valid spec");
        assert_eq!(spec.label, "vulture_0");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Vulture,
                ..
            }
        ));

        let spec = StrategySpec::parse("solo_100_250").expect("valid spec");
        assert_eq!(spec.label, "solo_100_250");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Solo { target: 250 },
                base: Param::Fixed(100)
            }
        ));

        let spec = StrategySpec::parse("opener_60").expect("valid spec");
        assert_eq!(spec.label, "opener_60");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Opener,
                base: Param::Fixed(60)
            }
        ));

        let spec = StrategySpec::parse("herd_2_50").expect("valid spec");
        assert_eq!(spec.label, "herd_2_50");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Herd { count: 2 },
                base: Param::Fixed(50)
            }
        ));

        let spec = StrategySpec::parse("cover_50").expect("valid spec");
        assert_eq!(spec.label, "cover_50");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Cover,
                base: Param::Fixed(50)
            }
        ));

        let spec = StrategySpec::parse("pressure_120").expect("valid spec");
        assert_eq!(spec.label, "pressure_120");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Pressure,
                base: Param::Fixed(120)
            }
        ));

        let spec = StrategySpec::parse("catchup_50_100_500").expect("valid spec");
        assert_eq!(spec.label, "catchup_50_100_500");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::CatchUp {
                    slope: 100,
                    cap: 500
                },
                base: Param::Fixed(50)
            }
        ));

        let spec = StrategySpec::parse("protect_120_0").expect("valid spec");
        assert_eq!(spec.label, "protect_120_0");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Protect { ahead: 0 },
                base: Param::Fixed(120)
            }
        ));

        let spec = StrategySpec::parse("clinch").expect("valid spec");
        assert_eq!(spec.label, "clinch_100_0");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Clinch { margin: 0 },
                base: Param::Fixed(100)
            }
        ));

        let spec = StrategySpec::parse("hailmary_75_150").expect("valid spec");
        assert_eq!(spec.label, "hailmary_75_150");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::HailMary { deficit: 150 },
                base: Param::Fixed(75)
            }
        ));

        let spec = StrategySpec::parse("pace_80").expect("valid spec");
        assert_eq!(spec.label, "pace_80");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Pace,
                base: Param::Fixed(80)
            }
        ));

        let spec = StrategySpec::parse("average_60").expect("valid spec");
        assert_eq!(spec.label, "average_60");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Average,
                base: Param::Fixed(60)
            }
        ));

        let spec = StrategySpec::parse("roundscale_80_25").expect("valid spec");
        assert_eq!(spec.label, "roundscale_80_25");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::RoundScale { percent: 25 },
                base: Param::Fixed(80)
            }
        ));

        let spec = StrategySpec::parse("playerscale_70").expect("valid spec");
        assert_eq!(spec.label, "playerscale_70");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::PlayerScale,
                base: Param::Fixed(70)
            }
        ));

        let spec = StrategySpec::parse("seatscale_60_5").expect("valid spec");
        assert_eq!(spec.label, "seatscale_60_5");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::SeatScale { percent: 5 },
                base: Param::Fixed(60)
            }
        ));

        let spec = StrategySpec::parse("hazard_80_50").expect("valid spec");
        assert_eq!(spec.label, "hazard_80_51");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Hazard { rolls: 4 },
                base: Param::Fixed(80)
            }
        ));

        let spec = StrategySpec::parse("hazard").expect("valid spec");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Hazard { rolls: 2 },
                base: Param::Fixed(100)
            }
        ));

        let spec = StrategySpec::parse("turns_4_60").expect("valid spec");
        assert_eq!(spec.label, "turns_4_60");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Hazard { rolls: 4 },
                base: Param::Fixed(60)
            }
        ));

        let spec = StrategySpec::parse("postdouble_90").expect("valid spec");
        assert_eq!(spec.label, "postdouble_90");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::PostDouble,
                base: Param::Fixed(90)
            }
        ));

        let spec = StrategySpec::parse("doublechase_70").expect("valid spec");
        assert_eq!(spec.label, "doublechase_70");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::DoubleChase,
                base: Param::Fixed(70)
            }
        ));

        let spec = StrategySpec::parse("soft_50_150").expect("valid spec");
        assert_eq!(spec.label, "soft_50_150");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Soft { lo: 50, hi: 150 },
                base: Param::Fixed(0)
            }
        ));

        let spec = StrategySpec::parse("randomthr_40_160").expect("valid spec");
        assert_eq!(spec.label, "randomthr_40_160");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::RandomThreshold { lo: 40, hi: 160 },
                base: Param::Fixed(0)
            }
        ));

        let spec = StrategySpec::parse("pavlov_100_25").expect("valid spec");
        assert_eq!(spec.label, "pavlov_100_25");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Pavlov { step: 25 },
                base: Param::Fixed(100)
            }
        ));

        let spec = StrategySpec::parse("bandit_80_20").expect("valid spec");
        assert_eq!(spec.label, "bandit_80_20");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::Bandit { step: 20 },
                base: Param::Fixed(80)
            }
        ));

        let spec = StrategySpec::parse("copywinner_90").expect("valid spec");
        assert_eq!(spec.label, "copywinner_90");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::CopyWinner,
                base: Param::Fixed(90)
            }
        ));

        let spec = StrategySpec::parse("jitter_80_10").expect("valid spec");
        assert_eq!(spec.label, "jitter_80_10");
        assert!(matches!(
            spec.policy,
            BankingPolicy::Rule {
                rule: Rule::RoundJitter { spread: 10 },
                base: Param::Fixed(80)
            }
        ));
    }

    #[test]
    fn aliases_canonicalize_to_the_same_label() {
        for (input, expected) in [
            ("random:0.5", "rand_50"),
            ("r=50", "rand_50"),
            ("threshold_50", "ind_50"),
            ("individual:50", "ind_50"),
            ("sh_50", "shared_50"),
            ("dynamic_50", "dyn_50"),
            ("DYN_EARLY_80", "dyn_early_80"),
            ("Dyn_Behind:80-120", "dyn_behind_80-120"),
        ] {
            assert_eq!(
                StrategySpec::parse(input).expect("valid spec").label,
                expected
            );
        }
    }

    #[test]
    fn rejects_malformed_specs() {
        for spec in [
            "",
            "rand",
            "rand_",
            "rand_101",
            "rand_-5",
            "ind_",
            "ind_5-x",
            "ind_9-3",
            "dyn_bogus_10",
            "nope_10",
            "herd_0",
            "herd_64",
        ] {
            assert!(StrategySpec::parse(spec).is_err(), "{spec}");
        }
        assert!(StrategySpec::parse("herd_63").is_ok());
    }

    #[test]
    fn hazard_uses_the_fewest_rolls_that_reach_the_risk() {
        let survive = |rolls: u32| (5.0f64 / 6.0).powi(rolls as i32);
        for risk in 1..=99 {
            let spec = StrategySpec::parse(&format!("hazard_100_{risk}")).expect("valid spec");
            let BankingPolicy::Rule {
                rule: Rule::Hazard { rolls },
                ..
            } = spec.policy
            else {
                panic!("hazard_100_{risk} is not a hazard rule");
            };
            let target = risk as f64 / 100.0;
            assert!(1.0 - survive(rolls) >= target, "{risk}% -> {rolls}");
            assert!(
                rolls == 1 || 1.0 - survive(rolls - 1) < target,
                "{risk}% -> {rolls}"
            );
        }
    }

    #[test]
    fn labels_fill_in_defaults() {
        for (input, label) in [
            ("timid", "timid_0"),
            ("vulture", "vulture_0"),
            ("pressure", "pressure_100"),
            ("solo_100", "solo_100_200"),
            ("herd_2", "herd_2_0"),
            ("catchup_80", "catchup_80_100_1000"),
            ("catchup_80_50", "catchup_80_50_1000"),
            ("protect_100", "protect_100_0"),
            ("clinch", "clinch_100_0"),
            ("clinch_100", "clinch_100_0"),
            ("clinch_100_0", "clinch_100_0"),
            ("hailmary", "hailmary_100_200"),
            ("roundscale_80", "roundscale_80_10"),
            ("seatscale", "seatscale_100_10"),
            ("turns_3", "turns_3_0"),
            ("jitter", "jitter_100_20"),
            ("pavlov", "pavlov_100_10"),
            ("pavlov_100", "pavlov_100_10"),
            ("bandit_80", "bandit_80_10"),
            ("copywinner", "copywinner_100"),
            ("TIMID_75", "timid_75"),
            ("cover:50", "cover_50"),
            ("herd_2_50-100", "herd_2_50-100"),
            ("dyn_const_80", "dyn_80"),
            ("dyn_flat_80-120", "dyn_80-120"),
        ] {
            assert_eq!(
                StrategySpec::parse(input).expect("valid spec").label,
                label,
                "{input}"
            );
        }
    }

    #[test]
    fn hazard_labels_name_the_largest_risk_for_their_roll_count() {
        for (input, label) in [
            ("hazard", "hazard_100_30"),
            ("hazard_80", "hazard_80_30"),
            ("hazard_80_17", "hazard_80_30"),
            ("hazard_80_25", "hazard_80_30"),
            ("hazard_80_30", "hazard_80_30"),
            ("hazard_80_31", "hazard_80_42"),
            ("hazard_80_50", "hazard_80_51"),
            ("hazard_80_1", "hazard_80_16"),
            ("hazard_80_99", "hazard_80_99"),
        ] {
            assert_eq!(
                StrategySpec::parse(input).expect("valid spec").label,
                label,
                "{input}"
            );
        }
    }

    #[test]
    fn rejects_empty_parameters() {
        for spec in [
            "pavlov_100_",
            "clinch__0",
            "solo_100_",
            "catchup_80__1000",
            "herd_2_",
            "soft_50_",
            "dyn_early_",
        ] {
            let error = StrategySpec::parse(spec).expect_err(spec);
            assert!(error.message().contains("empty"), "{spec}: {error}");
        }
    }

    #[test]
    fn labels_parse_back_to_the_same_strategy() {
        let extras = [
            "timid",
            "clinch_100",
            "hazard",
            "hazard_80_26",
            "hazard_80-120_50",
            "pavlov_100",
            "rand_0.625",
            "rand_62.5",
            "rand_0.1-0.65",
            "rand_1",
            "rand_1.0",
            "ind_50-200",
            "shared_120",
            "dyn_early_80-120",
            "dyn_const_90",
            "DYN_LATE_80",
            "herd_3_40-80",
            "turns_4",
            "catchup_50-90_75",
            "solo_80-120",
            "soft_50_150",
            "randomthr_40_160",
            "jitter_90-110_5",
        ];
        let hazards = (1..=99).map(|risk| format!("hazard_80_{risk}"));
        let inputs = ALL_STRATEGIES
            .iter()
            .chain(&extras)
            .map(|name| (*name).to_owned())
            .chain(hazards);
        for input in inputs {
            let spec = StrategySpec::parse(&input).expect("valid spec");
            let reparsed = StrategySpec::parse(&spec.label).expect("label parses");
            assert_eq!(reparsed.label, spec.label, "{input}");
            assert_eq!(
                format!("{:?}", reparsed.policy),
                format!("{:?}", spec.policy),
                "{input}"
            );
        }
    }

    #[test]
    fn rejects_surplus_parameters() {
        for spec in [
            "rand_50_10",
            "ind_50_100",
            "shared_50_100",
            "dyn_10_20",
            "dyn_early_80_5",
            "timid_75_100",
            "cover_50_10",
            "pressure_100_1",
            "copywinner_100_1",
            "solo_100_250_5",
            "herd_2_75_1",
            "catchup_80_100_1000_1",
            "protect_100_0_1",
            "clinch_100_0_1",
            "hailmary_100_200_1",
            "roundscale_80_10_1",
            "seatscale_80_10_1",
            "hazard_80_25_1",
            "turns_3_80_1",
            "soft_50_150_200",
            "randomthr_60_140_1",
            "jitter_80_20_1",
            "pavlov_100_10_1",
            "bandit_100_10_1",
        ] {
            let error = StrategySpec::parse(spec).expect_err(spec);
            assert!(error.message().contains("at most"), "{spec}: {error}");
        }
    }

    #[test]
    fn seats_fill_with_the_baseline() {
        let strategies = vec![StrategySpec::parse("rand_60").expect("valid spec")];
        let baseline = StrategySpec::parse("rand_50").expect("valid spec");
        let config = HarnessConfig::new(10, 4, 10, 7, SeatAssignment::new(&strategies, &baseline))
            .expect("valid config");

        assert_eq!(config.seats.len(), 4);
        assert_eq!(config.groups.len(), 2);
        assert_eq!(config.groups[0].label, "rand_60");
        assert_eq!(config.groups[0].seats, vec![0]);
        assert_eq!(config.groups[1].label, "rand_50");
        assert_eq!(config.groups[1].seats, vec![1, 2, 3]);
    }

    #[test]
    fn more_strategies_than_seats_is_rejected() {
        let strategies = vec![
            StrategySpec::parse("rand_60").expect("valid spec"),
            StrategySpec::parse("rand_50").expect("valid spec"),
        ];
        let baseline = StrategySpec::parse("rand_50").expect("valid spec");
        assert!(
            HarnessConfig::new(10, 2, 10, 7, SeatAssignment::new(&strategies, &baseline)).is_ok()
        );
        assert!(
            HarnessConfig::new(
                10,
                1,
                10,
                7,
                SeatAssignment::new(&strategies[..1], &baseline)
            )
            .is_err()
        );
    }
}
