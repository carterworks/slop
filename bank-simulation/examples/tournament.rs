//! Round-robin and playoff tournament for the built-in strategy roster.
//!
//! Run with `cargo run --release --example tournament -- [OPTIONS]`.
//!
//! The season puts four strategies at a table, seats every strategy in every
//! seat equally often while varying who sits next to whom, and repeats with
//! reshuffled groups. The top eight seeds then play two semifinals and a final,
//! each over every seating order of its four strategies.

use std::collections::BTreeMap;

use anyhow::{Context, Result, bail};
use bank::sim::{Rng, stream_seed};
use bank::{ALL_STRATEGIES, HarnessConfig, SeatAssignment, StrategySpec, WinTally, run};

#[derive(Clone, Debug, Default)]
struct Tally {
    wins: WinTally,
    games: u64,
}

impl Tally {
    fn share(&self) -> f64 {
        self.wins.share(self.games)
    }
}

type Totals = BTreeMap<String, Tally>;

/// A part of the tournament that draws from its own random stream.
#[derive(Clone, Copy, Debug)]
enum Phase {
    Shuffle,
    Season,
    SemifinalA,
    SemifinalB,
    Final,
}

impl Phase {
    fn seed(self, seed: u64) -> u64 {
        stream_seed(seed, self as u64)
    }
}

/// Largest heat whose season seatings cover every ordering; beyond it the
/// count of orderings grows too fast to play them all.
const MAX_EXHAUSTIVE_HEAT: usize = 5;

struct Config {
    heats: usize,
    games: u64,
    rounds: u32,
    seed: u64,
    heat_size: usize,
}

fn main() -> Result<()> {
    let config = parse_args()?;
    let baseline = StrategySpec::parse("rand_50")?;
    let mut roster = Vec::with_capacity(ALL_STRATEGIES.len());
    for name in ALL_STRATEGIES {
        roster.push(StrategySpec::parse(name).with_context(|| format!("parsing {name}"))?);
    }
    check_roster(&roster, config.heat_size)?;
    let cycles = season_cycles(roster.len(), config.heat_size, config.heats)?;
    let heats = config.heats;
    let mut rng = Rng::new(Phase::Shuffle.seed(config.seed));
    let season_seed = Phase::Season.seed(config.seed);
    let mut season = Totals::new();
    let mut heat_index = 0usize;

    for _ in 0..cycles {
        let mut order = roster.clone();
        shuffle(&mut order, &mut rng);
        for heat in order.chunks(config.heat_size) {
            let seed = stream_seed(season_seed, heat_index as u64);
            let seatings = season_seatings(heat.len(), &mut rng);
            let totals = play_heat(
                heat,
                &seatings,
                config.games,
                config.rounds,
                seed,
                &baseline,
            )?;
            merge(&mut season, &totals);
            heat_index += 1;
        }
        println!("season {heat_index}/{heats} heats");
    }

    print_table("Season", &season);
    let ranked = rank(&season);
    let top_eight: Vec<String> = ranked
        .iter()
        .take(8)
        .map(|(name, _)| name.clone())
        .collect();
    println!("\nTop eight: {}", top_eight.join(", "));

    let semifinal_a = pick(&roster, &top_eight, &[0, 3, 4, 7])?;
    let semifinal_b = pick(&roster, &top_eight, &[1, 2, 5, 6])?;
    let playoff_games = config.games.saturating_mul(3);
    let final_games = config.games.saturating_mul(5);
    let playoff_seatings = permutations(4);

    let a_totals = play_heat(
        &semifinal_a,
        &playoff_seatings,
        playoff_games,
        config.rounds,
        Phase::SemifinalA.seed(config.seed),
        &baseline,
    )?;
    print_table("Semifinal A", &a_totals);
    let b_totals = play_heat(
        &semifinal_b,
        &playoff_seatings,
        playoff_games,
        config.rounds,
        Phase::SemifinalB.seed(config.seed),
        &baseline,
    )?;
    print_table("Semifinal B", &b_totals);

    let finalists = top_two(&a_totals, &roster)?
        .into_iter()
        .chain(top_two(&b_totals, &roster)?)
        .collect::<Vec<_>>();
    println!(
        "\nFinalists: {}",
        finalists
            .iter()
            .map(|spec| spec.label.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    );

    let final_totals = play_heat(
        &finalists,
        &playoff_seatings,
        final_games,
        config.rounds,
        Phase::Final.seed(config.seed),
        &baseline,
    )?;
    print_table("Final", &final_totals);
    let champion = rank(&final_totals)
        .into_iter()
        .next()
        .map(|(name, _)| name)
        .context("the final produced no strategies")?;
    println!("\nChampion: {champion}");
    Ok(())
}

fn parse_args() -> Result<Config> {
    let mut config = Config {
        heats: 64,
        games: 1_000_000,
        rounds: 10,
        seed: 2026,
        heat_size: 4,
    };
    let mut args = std::env::args().skip(1);
    while let Some(argument) = args.next() {
        match argument.as_str() {
            "--heats" => config.heats = next_value(&mut args, "--heats")?,
            "--games" => config.games = next_value(&mut args, "--games")?,
            "--rounds" => config.rounds = next_value(&mut args, "--rounds")?,
            "--seed" => config.seed = next_value(&mut args, "--seed")?,
            "--heat" => config.heat_size = next_value(&mut args, "--heat")?,
            "--help" | "-h" => {
                println!(
                    "usage: tournament [--heats N] [--games N] [--rounds N] [--seed N] [--heat N]"
                );
                std::process::exit(0);
            }
            other => bail!("unknown argument '{other}'"),
        }
    }
    if config.heat_size < 2 {
        bail!("--heat must be at least two");
    }
    if config.games == 0 {
        bail!("--games must be positive");
    }
    if config.heats == 0 {
        bail!("--heats must be positive");
    }
    if config.rounds == 0 {
        bail!("--rounds must be positive");
    }
    Ok(config)
}

fn check_roster(roster: &[StrategySpec], heat_size: usize) -> Result<()> {
    let players = u8::try_from(heat_size).context("--heat is too large")?;
    for spec in roster {
        spec.policy
            .validate(players)
            .with_context(|| format!("{} cannot play in a heat of {heat_size}", spec.label))?;
    }
    Ok(())
}

/// Returns how many times the season deals the whole roster into heats.
///
/// Every cycle seats each strategy in exactly one heat, so `heats` must be a
/// whole number of cycles for every strategy to play equally often.
fn season_cycles(roster: usize, heat_size: usize, heats: usize) -> Result<usize> {
    if !roster.is_multiple_of(heat_size) {
        let sizes: Vec<String> = (2..=roster)
            .filter(|&size| roster.is_multiple_of(size))
            .map(|size| size.to_string())
            .collect();
        bail!(
            "--heat {heat_size} does not divide the {roster}-strategy roster; use one of {}",
            sizes.join(", ")
        );
    }
    let per_cycle = roster / heat_size;
    if !heats.is_multiple_of(per_cycle) {
        bail!(
            "--heats {heats} is not a multiple of {per_cycle}, the number of heats of \
             {heat_size} that seat every strategy once"
        );
    }
    Ok(heats / per_cycle)
}

fn next_value<T>(args: &mut impl Iterator<Item = String>, flag: &str) -> Result<T>
where
    T: std::str::FromStr,
    T::Err: std::fmt::Display,
{
    args.next()
        .with_context(|| format!("{flag} needs a value"))?
        .parse()
        .map_err(|error| anyhow::anyhow!("{flag}: {error}"))
}

fn shuffle<T>(items: &mut [T], rng: &mut Rng) {
    for index in (1..items.len()).rev() {
        let swap = rng.range_inclusive(0, index as u64) as usize;
        items.swap(index, swap);
    }
}

/// Every ordering of `0..size`, in a fixed order.
fn permutations(size: usize) -> Vec<Vec<usize>> {
    let mut orders = vec![Vec::with_capacity(size)];
    for item in 0..size {
        orders = orders
            .into_iter()
            .flat_map(|order: Vec<usize>| {
                (0..=order.len()).map(move |at| {
                    let mut next = order.clone();
                    next.insert(at, item);
                    next
                })
            })
            .collect();
    }
    orders
}

/// Seatings for one season heat of `size` strategies, as heat indexes by seat.
///
/// Every strategy takes every seat equally often. Small heats play every
/// ordering. Larger heats play every rotation of `size - 1` shuffled orders,
/// enough for a strategy to sit behind several rivals rather than one.
fn season_seatings(size: usize, rng: &mut Rng) -> Vec<Vec<usize>> {
    if size <= MAX_EXHAUSTIVE_HEAT {
        return permutations(size);
    }
    let mut seatings = Vec::with_capacity(size * (size - 1));
    for _ in 1..size {
        let mut order: Vec<usize> = (0..size).collect();
        shuffle(&mut order, rng);
        for _ in 0..size {
            seatings.push(order.clone());
            order.rotate_left(1);
        }
    }
    seatings
}

/// Plays `heat` once per seating and returns each strategy's totals.
///
/// `games` is the number of games each strategy plays per seat, so the heat
/// plays `games * heat.len()` games split evenly across `seatings`. Each
/// seating draws its games from its own stream of `seed`.
fn play_heat(
    heat: &[StrategySpec],
    seatings: &[Vec<usize>],
    games: u64,
    rounds: u32,
    seed: u64,
    baseline: &StrategySpec,
) -> Result<Totals> {
    let games_per_seating = games
        .saturating_mul(heat.len() as u64)
        .div_ceil(seatings.len() as u64);
    let mut totals = Totals::new();
    for (index, seating) in seatings.iter().enumerate() {
        let seated: Vec<StrategySpec> = seating.iter().map(|&index| heat[index].clone()).collect();
        let config = HarnessConfig::new(
            games_per_seating,
            seated.len() as u8,
            rounds,
            stream_seed(seed, index as u64),
            SeatAssignment::new(&seated, baseline),
        )?;
        let report = run(&config, |_| {})?;
        let played = report.games;
        for strategy in report.strategies {
            let entry = totals.entry(strategy.label).or_default();
            entry.wins += &strategy.wins;
            entry.games += played;
        }
    }
    Ok(totals)
}

fn merge(into: &mut Totals, from: &Totals) {
    for (name, tally) in from {
        let entry = into.entry(name.clone()).or_default();
        entry.wins += &tally.wins;
        entry.games += tally.games;
    }
}

fn rank(totals: &Totals) -> Vec<(String, Tally)> {
    let mut rows: Vec<(String, Tally)> = totals
        .iter()
        .map(|(name, tally)| (name.clone(), tally.clone()))
        .collect();
    rows.sort_by(|left, right| {
        right
            .1
            .share()
            .total_cmp(&left.1.share())
            .then_with(|| right.1.wins.total().cmp(&left.1.wins.total()))
    });
    rows
}

fn print_table(title: &str, totals: &Totals) {
    println!("\n{title}");
    println!(
        "{:<24} {:>9} {:>14} {:>14} {:>16}",
        "strategy", "win share", "games won", "outright", "games"
    );
    for (name, tally) in rank(totals) {
        println!(
            "{name:<24} {:>8.2}% {:>14} {:>14} {:>16}",
            100.0 * tally.share(),
            tally.wins.total(),
            tally.wins.outright(),
            tally.games
        );
    }
}

fn pick(roster: &[StrategySpec], seeds: &[String], indexes: &[usize]) -> Result<Vec<StrategySpec>> {
    indexes
        .iter()
        .map(|&index| {
            let label = seeds
                .get(index)
                .with_context(|| format!("missing seed {index}"))?;
            roster
                .iter()
                .find(|spec| &spec.label == label)
                .cloned()
                .with_context(|| format!("missing strategy '{label}'"))
        })
        .collect()
}

fn top_two(totals: &Totals, roster: &[StrategySpec]) -> Result<Vec<StrategySpec>> {
    rank(totals)
        .into_iter()
        .take(2)
        .map(|(name, _)| {
            roster
                .iter()
                .find(|spec| spec.label == name)
                .cloned()
                .with_context(|| format!("missing strategy '{name}'"))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn never_heat() -> (Vec<StrategySpec>, StrategySpec) {
        let never = StrategySpec::parse("never").expect("valid spec");
        let heat = ["a", "b", "c", "d"]
            .map(|label| StrategySpec::from_policy(label, never.policy.clone()))
            .to_vec();
        (heat, never)
    }

    #[test]
    fn every_roster_strategy_must_fit_the_heat() {
        let roster = [StrategySpec::parse("herd_2_75").expect("valid spec")];

        assert!(check_roster(&roster, 2).is_err());
        assert!(check_roster(&roster, 3).is_ok());
    }

    #[test]
    fn heat_counts_must_fill_whole_cycles() {
        assert_eq!(season_cycles(32, 4, 64).expect("valid"), 8);
        assert_eq!(season_cycles(32, 8, 32).expect("valid"), 8);
        assert!(season_cycles(32, 4, 10).is_err());
        assert!(season_cycles(32, 4, 4).is_err());
        assert!(season_cycles(32, 6, 32).is_err());
    }

    #[test]
    fn tied_heats_split_each_win() {
        let (heat, never) = never_heat();
        let totals = play_heat(&heat, &permutations(4), 600, 10, 1, &never).expect("valid heat");

        assert_eq!(totals.len(), 4);
        for tally in totals.values() {
            assert_eq!(tally.games, 2_400);
            assert_eq!(tally.share(), 0.25);
        }
    }

    #[test]
    fn every_seating_plays_its_own_games() {
        let coin = StrategySpec::parse("rand_50").expect("valid spec");
        let heat = ["a", "b", "c", "d"]
            .map(|label| StrategySpec::from_policy(label, coin.policy.clone()))
            .to_vec();
        let totals = play_heat(&heat, &permutations(4), 600, 10, 1, &coin).expect("valid heat");

        // Identical policies replaying the same games in every seat would each
        // take exactly a quarter of the wins.
        assert!(totals.values().any(|tally| tally.share() != 0.25));
    }

    #[test]
    fn every_phase_has_its_own_seed() {
        let phases = [
            Phase::Shuffle,
            Phase::Season,
            Phase::SemifinalA,
            Phase::SemifinalB,
            Phase::Final,
        ];
        let seeds: std::collections::BTreeSet<u64> =
            phases.iter().map(|&phase| phase.seed(7)).collect();

        assert_eq!(seeds.len(), phases.len());
        assert!(!seeds.contains(&7));
        assert_ne!(Phase::Final.seed(7), Phase::Final.seed(8));
    }

    fn assert_seat_balanced(seatings: &[Vec<usize>], size: usize) {
        let per_seat = seatings.len() / size;
        for seat in 0..size {
            let mut counts = vec![0; size];
            for seating in seatings {
                counts[seating[seat]] += 1;
            }
            assert_eq!(counts, vec![per_seat; size], "seat {seat}");
        }
    }

    fn followers(seatings: &[Vec<usize>], strategy: usize) -> BTreeMap<usize, usize> {
        let mut counts = BTreeMap::new();
        for seating in seatings {
            let seat = seating.iter().position(|&s| s == strategy).expect("seated");
            *counts
                .entry(seating[(seat + 1) % seating.len()])
                .or_default() += 1;
        }
        counts
    }

    #[test]
    fn permutations_cover_every_order_once() {
        let orders = permutations(4);
        let unique: std::collections::BTreeSet<_> = orders.iter().collect();

        assert_eq!(orders.len(), 24);
        assert_eq!(unique.len(), 24);
        assert_seat_balanced(&orders, 4);
        for strategy in 0..4 {
            assert_eq!(followers(&orders, strategy).values().sum::<usize>(), 24);
            assert_eq!(followers(&orders, strategy).len(), 3);
        }
    }

    #[test]
    fn small_season_heats_play_every_order() {
        let mut rng = Rng::new(1);
        assert_eq!(season_seatings(4, &mut rng), permutations(4));
    }

    #[test]
    fn large_season_heats_vary_neighbours_and_stay_seat_balanced() {
        let mut rng = Rng::new(1);
        let seatings = season_seatings(8, &mut rng);

        assert_eq!(seatings.len(), 56);
        assert_seat_balanced(&seatings, 8);
        for strategy in 0..8 {
            assert!(followers(&seatings, strategy).len() > 1, "{strategy}");
        }
    }
}
