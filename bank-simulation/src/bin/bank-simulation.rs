//! `bank-simulation`: a mixed-strategy BANK Monte Carlo harness.
//!
//! Seats are assigned strategies, games are simulated in parallel batches, and
//! the live view shows dice, win, and bust distributions as they accumulate.

use std::fmt::Write as _;
use std::io::IsTerminal;
use std::process::ExitCode;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use bank::{
    ALL_STRATEGIES, BustPercentiles, HarnessConfig, HarnessReport, Progress, SeatAssignment,
    StrategySpec, WinTally, parse_strategy_list, run, stream_seed,
};
use crossterm::event::{
    self, DisableMouseCapture, EnableMouseCapture, Event, KeyCode, KeyEventKind, KeyModifiers,
    MouseButton, MouseEvent, MouseEventKind,
};
use indicatif::{ProgressBar, ProgressDrawTarget, ProgressStyle};
use ratatui::buffer::Buffer;
use ratatui::layout::{Alignment, Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Gauge, Paragraph, Widget};
use ratatui::{DefaultTerminal, Frame};
use serde::Serialize;

const DEFAULT_PLAYERS: u8 = 4;
const DEFAULT_ROUNDS: u32 = 10;
const DEFAULT_SEED: u64 = 42;
const DEFAULT_BASELINE: &str = "rand_50";
const FRAME_INTERVAL: Duration = Duration::from_millis(50);

const HELP: &str = "\
bank-simulation - mixed-strategy BANK Monte Carlo harness

USAGE:
    bank-simulation list
    bank-simulation --strategy <spec> --games <count> [OPTIONS]
    bank-simulation --strategy-all --games <count> [--benchmark] [OPTIONS]

COMMANDS:
    list                 List every built-in strategy and dynamic schedule.
                         Aliases: strategies, list-strategies.

OPTIONS:
    --strategy <spec>    Strategy for a seat; repeat or comma-separate. Missing
                         seats are filled with --baseline. Required unless
                         --strategy-all is used.
    --games <count>      Games to play. Accepts K, M, B, and G suffixes (60M).
    --players <n>        Seats per game. [default: 4]
    --rounds <n>         Rounds per game. [default: 10]
    --baseline <spec>    Strategy used for unassigned seats. [default: rand_50]
    --benchmark          Test each candidate in a four-player table against
                         three baseline seats, rotating through every seat.
    --strategy-all       Benchmark every built-in strategy; implies --benchmark.
    --seed <n>           Base RNG seed. [default: 42]
    --batch <n>          Games per progress update. [default: automatic]
    --threads <n>        Worker threads. [default: all cores]
    --json               Print only the final JSON report.
    --no-color           Disable ANSI colors.
    --list-strategies    Alias for the list command.
    -h, --help           Show this help.
    -V, --version        Show the version.

STRATEGIES:
    rand_60              bank with a 60% chance on every opportunity
    rand_40-70           draw a bank chance per game from 40%..=70%
    ind_80               bank when the shared bank reaches 80
    ind_50-200           draw one threshold per seat per game
    shared_120           same as ind_120: each seat draws its own threshold
    dyn_early_100        dynamic threshold, 100 early and 50 late
    dyn_50-200           constant dynamic base drawn per game
    always, timid_75     table-relative rules (see `list` for all and their
    cover_50, vulture    defaults)

BENCHMARK:
    --benchmark puts one candidate in a four-player table against three
    --baseline seats (default rand_50), rotating the candidate through all
    four seats. Each candidate is run separately and ranked by win share,
    which splits a tied win evenly between the tied seats.

EXAMPLES:
    bank-simulation list
    bank-simulation --strategy rand_60 --players 4 --games 60M --rounds 10
    bank-simulation --strategy vulture,cover_50,timid_75,pace_100 --players 4 --games 10M
    bank-simulation --benchmark --strategy cover_50 --games 10M
    bank-simulation --strategy-all --games 1M --json
    bank-simulation --strategy rand_30 --players 4 --games 15k --json --rounds 20
";

const STRATEGY_LIST: &str = "\
Built-in strategy families

  rand, random, r
      rand_<chance>              rand_60          bank with a 60% chance
      rand_<min>-<max>           rand_40-70       draw a chance per game

  ind, individual, threshold, thr, i
      ind_<threshold>            ind_80           bank at a fixed threshold
      ind_<min>-<max>            ind_50-200       draw one threshold per seat

  shared, sh, s
      shared_<threshold>         shared_120       same as ind in this harness
      shared_<min>-<max>         shared_50-200    draw one threshold per seat

  dyn, dynamic, d
      dyn_<threshold>            dyn_80           constant dynamic base
      dyn_<min>-<max>            dyn_50-200       draw a dynamic base
      dyn_<schedule>_<threshold> dyn_early_100    scheduled dynamic threshold
      dyn_<schedule>_<range>     dyn_behind_80-160

  Every family above requires its parameter.

Rule strategies (table-relative)

  Form                           Defaults               Policy
  always                                                bank at every opportunity
  never                                                 never bank
  timid[_floor]                  floor 0                bank after another seat banks
  vulture[_floor]                floor 0                bank only when last unbanked
  solo_<base>[_target]           target 200             base, then target when last
  opener[_floor]                 floor 0                bank only before anyone else
  herd_<k>[_floor]               floor 0                bank after k other seats bank
  cover[_margin]                 margin 0               bank to tie the leader + margin
  pressure[_base]                base 100               half the base if the next
                                                        unbanked seat is strictly ahead
  catchup_<base>[_slope[_cap]]   slope 100, cap 1000    raise the target with the deficit
  protect_<base>[_ahead]         ahead 0                use ahead while strictly ahead
  clinch[_base[_margin]]         base 100, margin 0     cover the table in the final round
  hailmary[_base[_deficit]]      base 100, deficit 200  chase a large final-round deficit
  pace[_base]                    base 100               demand the per-round catch-up gain
  average[_base]                 base 100               beat your own average round
  roundscale[_base[_pct]]        base 100, pct 10       raise the bar each round
  playerscale[_base]             base 100               base at 3 seats, scaled by seats
  seatscale[_base[_pct]]         base 100, pct 10       scale the threshold by seat index
  hazard[_base[_risk]]           base 100, risk 25      bank once the round's table-wide
                                                        rolls reach risk% bust odds
  turns_<n>[_floor]              floor 0                bank after n table-wide rolls
  postdouble[_base]              base 100               bank after a double
  doublechase[_base]             base 100               bank only after a double
  soft_<lo>_<hi>                                        ramp the bank chance with total
  randomthr_<lo>_<hi>                                   draw a threshold per decision
  jitter[_base[_spread]]         base 100, spread 20    jitter the threshold per round
  pavlov[_base[_step]]           base 100, step 10      learn from busts and losses
  bandit[_base[_step]]           base 100, step 10      move toward the round winner
  copywinner[_base]              base 100               copy the winning total, at
                                                        least the base

Dynamic schedules

  const, flat    the base threshold on every decision
  early          the base threshold early, half the base late
  late           half the base early, the base threshold late
  behind         half the base when behind the leader, the base otherwise
  ahead          half the base when strictly ahead, the base otherwise

Parameters

  A chance that is an integer or a decimal above 1 is a percentage: rand_1
  is 1% and rand_62.5 is 62.5%. A decimal of 1 or less is a fraction:
  rand_0.6 is 60%. Every other parameter is a whole number.

  Bracketed parameters are optional and take the default shown. solo, herd,
  catchup, protect, turns, soft, and randomthr require their first
  parameter. A range such as 50-200 draws one value per game. A rule takes
  a range only in its first parameter, or in the floor for herd and turns;
  soft and randomthr take none. Extra or empty parameters are rejected.
  Names are case-insensitive.

  A herd count k must be below the table size. A hazard risk runs from 1 to
  99 and becomes the fewest second-phase rolls whose bust odds reach it.

  Reports use canonical labels with every default filled in: clinch and
  clinch_100 both report as clinch_100_0. A hazard label names the largest
  whole-percent risk with the same roll count, so hazard_80_25 reports as
  hazard_80_30. A chance label is the shortest percentage that parses back
  to the same chance, so rand_0.625 reports as rand_62.5.

  --strategy assigns strategies to seats in order. Any remaining seats use
  --baseline, which defaults to rand_50.

  --benchmark tests one candidate per four-player table against three
  --baseline seats and rotates the candidate through every seat.
  --strategy-all benchmarks the whole built-in roster.
";

fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .without_time()
        .with_target(false)
        .with_level(false)
        .try_init()
        .expect("global tracing subscriber must initialize");

    match parse_args(std::env::args().skip(1)) {
        Ok(Cli::Help) => {
            println!("{HELP}");
            ExitCode::SUCCESS
        }
        Ok(Cli::Version) => {
            println!("bank-simulation {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Ok(Cli::ListStrategies) => {
            println!("{STRATEGY_LIST}");
            ExitCode::SUCCESS
        }
        Ok(Cli::Run(args)) => match execute(args) {
            Ok(()) => ExitCode::SUCCESS,
            Err(message) => {
                tracing::error!("error: {message:#}");
                ExitCode::FAILURE
            }
        },
        Err(message) => {
            tracing::error!("error: {message:#}\n\n{HELP}");
            ExitCode::FAILURE
        }
    }
}

#[derive(Debug)]
struct Args {
    games: u64,
    players: u8,
    rounds: u32,
    seed: u64,
    strategies: Vec<StrategySpec>,
    baseline: StrategySpec,
    batch_size: Option<u64>,
    threads: Option<usize>,
    benchmark: bool,
    json: bool,
    no_color: bool,
}

#[derive(Debug)]
enum Cli {
    Run(Args),
    Help,
    Version,
    ListStrategies,
}

fn parse_args(arguments: impl Iterator<Item = String>) -> Result<Cli> {
    let mut arguments = arguments.peekable();

    if let Some(first) = arguments.peek() {
        let command = match first.as_str() {
            "list" | "strategies" | "list-strategies" => Some(Cli::ListStrategies),
            "help" => Some(Cli::Help),
            "version" => Some(Cli::Version),
            _ => None,
        };
        if let Some(command) = command {
            arguments.next();
            if arguments.next().is_some() {
                bail!("that command does not take arguments");
            }
            return Ok(command);
        }
    }

    let mut games = None;
    let mut players = DEFAULT_PLAYERS;
    let mut rounds = DEFAULT_ROUNDS;
    let mut seed = DEFAULT_SEED;
    let mut strategies = Vec::new();
    let mut baseline = None;
    let mut batch_size = None;
    let mut threads = None;
    let mut benchmark = false;
    let mut strategy_all = false;
    let mut json = false;
    let mut no_color = false;

    while let Some(argument) = arguments.next() {
        let (flag, inline) = match argument.split_once('=') {
            Some((flag, value)) => (flag, Some(value)),
            None => (argument.as_str(), None),
        };

        match flag {
            "--games" => {
                let value = value_for(flag, inline, &mut arguments)?;
                games = Some(parse_count(&value)?);
            }
            "--players" => {
                let value = value_for(flag, inline, &mut arguments)?;
                players =
                    parse_between(&value, "--players", 2, u64::from(bank::MAX_PLAYERS))? as u8;
            }
            "--rounds" => {
                let value = value_for(flag, inline, &mut arguments)?;
                rounds = parse_between(&value, "--rounds", 1, u64::from(u32::MAX))? as u32;
            }
            "--seed" => {
                let value = value_for(flag, inline, &mut arguments)?;
                seed = parse_number(&value, "--seed")?;
            }
            "--strategy" => {
                let value = value_for(flag, inline, &mut arguments)?;
                strategies.extend(parse_strategy_list(&value)?);
            }
            "--baseline" => {
                let value = value_for(flag, inline, &mut arguments)?;
                baseline = Some(StrategySpec::parse(&value)?);
            }
            "--batch" => {
                let value = value_for(flag, inline, &mut arguments)?;
                batch_size = Some(parse_number(&value, "--batch")?);
            }
            "--threads" => {
                let value = value_for(flag, inline, &mut arguments)?;
                threads = Some(parse_between(&value, "--threads", 1, 4_096)? as usize);
            }
            "--benchmark" => {
                no_inline(flag, inline)?;
                benchmark = true;
            }
            "--strategy-all" => {
                no_inline(flag, inline)?;
                strategy_all = true;
            }
            "--json" => {
                no_inline(flag, inline)?;
                json = true;
            }
            "--no-color" => {
                no_inline(flag, inline)?;
                no_color = true;
            }
            "--list-strategies" => {
                no_inline(flag, inline)?;
                return Ok(Cli::ListStrategies);
            }
            "-h" | "--help" => {
                no_inline(flag, inline)?;
                return Ok(Cli::Help);
            }
            "-V" | "--version" => {
                no_inline(flag, inline)?;
                return Ok(Cli::Version);
            }
            _ => bail!("unknown option '{flag}'"),
        }
    }

    let games = match games {
        Some(games) => games,
        None => bail!("--games is required"),
    };
    let baseline = match baseline {
        Some(baseline) => baseline,
        None => StrategySpec::parse(DEFAULT_BASELINE)?,
    };
    let mut strategies = strategies;
    if strategy_all {
        if !strategies.is_empty() {
            bail!("use either --strategy or --strategy-all, not both");
        }
        strategies = ALL_STRATEGIES
            .iter()
            .map(|name| StrategySpec::parse(name))
            .collect::<std::result::Result<Vec<_>, _>>()?;
        benchmark = true;
    }
    if benchmark {
        if players != 4 {
            bail!("--benchmark uses exactly four players");
        }
        if strategies.is_empty() {
            bail!("--benchmark needs --strategy or --strategy-all");
        }
    } else if strategies.is_empty() {
        bail!("--strategy is required, for example --strategy rand_60");
    }

    Ok(Cli::Run(Args {
        games,
        players,
        rounds,
        seed,
        strategies,
        baseline,
        batch_size,
        threads,
        benchmark,
        json,
        no_color,
    }))
}

fn value_for(
    flag: &str,
    inline: Option<&str>,
    arguments: &mut impl Iterator<Item = String>,
) -> Result<String> {
    match inline {
        Some(value) => Ok(value.to_owned()),
        None => match arguments.next() {
            Some(value) => Ok(value),
            None => bail!("{flag} needs a value"),
        },
    }
}

fn no_inline(flag: &str, inline: Option<&str>) -> Result<()> {
    if inline.is_some() {
        bail!("{flag} does not take a value");
    }
    Ok(())
}

fn parse_number<T>(text: &str, flag: &str) -> Result<T>
where
    T: std::str::FromStr,
{
    text.replace('_', "")
        .parse()
        .map_err(|_| anyhow::anyhow!("{flag} needs a whole number, got '{text}'"))
}

fn parse_between(text: &str, flag: &str, min: u64, max: u64) -> Result<u64> {
    let value: u64 = parse_number(text, flag)?;
    if (min..=max).contains(&value) {
        Ok(value)
    } else {
        bail!("{flag} must be between {min} and {max}")
    }
}

fn parse_count(text: &str) -> Result<u64> {
    let cleaned = text.replace(['_', ','], "");
    let (number, multiplier) = match cleaned.chars().last() {
        Some('k' | 'K') => (&cleaned[..cleaned.len() - 1], 1_000.0),
        Some('m' | 'M') => (&cleaned[..cleaned.len() - 1], 1_000_000.0),
        Some('b' | 'B') => (&cleaned[..cleaned.len() - 1], 1_000_000_000.0),
        Some('g' | 'G') => (&cleaned[..cleaned.len() - 1], 1_000_000_000.0),
        _ => (cleaned.as_str(), 1.0),
    };
    let value: f64 = number
        .parse()
        .with_context(|| format!("--games needs a count, got '{text}'"))?;
    let total = value * multiplier;
    if !total.is_finite() || total < 1.0 || total > u64::MAX as f64 {
        bail!("--games is out of range: '{text}'");
    }
    Ok(total.round() as u64)
}

fn execute(args: Args) -> Result<()> {
    if let Some(threads) = args.threads {
        rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build_global()
            .with_context(|| format!("could not start {threads} worker threads"))?;
    }

    if args.benchmark {
        return execute_benchmark(&args);
    }

    let mut config = HarnessConfig::new(
        args.games,
        args.players,
        args.rounds,
        args.seed,
        SeatAssignment::new(&args.strategies, &args.baseline),
    )?;
    if let Some(batch_size) = args.batch_size {
        config = config.with_batch_size(batch_size);
    }

    let terminal = std::io::stdout().is_terminal();
    let theme = Theme {
        color: terminal && !args.no_color,
    };

    if args.json {
        let report = run_with_progress(&config)?;
        println!("{}", render_json(&report)?);
        return Ok(());
    }

    if terminal {
        let report = run_tui(&config, theme)?;
        print!("{}", render_plain(&report));
    } else {
        let report = run_with_progress(&config)?;
        print!("{}", render_plain(&report));
    }

    Ok(())
}

const BENCHMARK_PLAYERS: u8 = 4;

/// The win share of a seat at an all-baseline table, averaged over the seats:
/// the benchmark's fixed reference. Splitting ties credits that table exactly
/// one win per game, so the average is exactly one over the table size and
/// needs no run. Single seats differ by position, and the candidate rotates
/// through every seat to match this average.
const BASELINE_SEAT_WIN_SHARE: f64 = 1.0 / BENCHMARK_PLAYERS as f64;

#[derive(Debug, Serialize)]
struct BenchmarkRow {
    name: String,
    games_won: u64,
    outright_wins: u64,
    games: u64,
    win_share: f64,
}

#[derive(Serialize)]
struct BenchmarkReport<'a> {
    players: u8,
    rounds: u32,
    rotations: u8,
    games_per_rotation: u64,
    baseline: &'a str,
    baseline_seat_win_share: f64,
    strategies: &'a [BenchmarkRow],
}

fn execute_benchmark(args: &Args) -> Result<()> {
    let rotations = BENCHMARK_PLAYERS;
    let total_games = args
        .games
        .checked_mul(u64::from(rotations))
        .and_then(|games| games.checked_mul(args.strategies.len() as u64))
        .context("the benchmark game count is too large")?;
    let progress = progress_bar(total_games);
    progress.set_message("benchmarking strategies");

    let mut rows = Vec::with_capacity(args.strategies.len());
    let mut completed = 0u64;

    for candidate in &args.strategies {
        let mut wins = WinTally::default();
        let mut games = 0u64;
        for rotation in 0..rotations {
            let mut seats = vec![args.baseline.clone(); usize::from(rotations)];
            let label = format!("candidate/{rotation}");
            seats[usize::from(rotation)] = StrategySpec {
                label: label.clone(),
                policy: candidate.policy.clone(),
            };
            // Candidates share each rotation's seed so they are ranked on the
            // same dice, which cuts the noise between them.
            let mut config = HarnessConfig::new(
                args.games,
                rotations,
                args.rounds,
                stream_seed(args.seed, u64::from(rotation)),
                SeatAssignment::new(&seats, &args.baseline),
            )?;
            if let Some(batch_size) = args.batch_size {
                config = config.with_batch_size(batch_size);
            }
            let report = run(&config, |snapshot| {
                progress.set_position(completed + snapshot.games_done);
            })?;

            let strategy = report
                .strategies
                .iter()
                .find(|strategy| strategy.label == label)
                .context("the benchmark candidate was not reported")?;
            wins += &strategy.wins;
            games += report.games;
            completed += report.games;
        }
        rows.push(BenchmarkRow {
            name: candidate.label.clone(),
            games_won: wins.total(),
            outright_wins: wins.outright(),
            games,
            win_share: wins.share(games),
        });
    }
    progress.finish_and_clear();

    rows.sort_by(|left, right| {
        right
            .win_share
            .total_cmp(&left.win_share)
            .then_with(|| right.games_won.cmp(&left.games_won))
    });

    if args.json {
        let report = BenchmarkReport {
            players: BENCHMARK_PLAYERS,
            rounds: args.rounds,
            rotations,
            games_per_rotation: args.games,
            baseline: &args.baseline.label,
            baseline_seat_win_share: BASELINE_SEAT_WIN_SHARE,
            strategies: &rows,
        };
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print!("{}", render_benchmark(&rows, args));
    }

    Ok(())
}

fn render_benchmark(rows: &[BenchmarkRow], args: &Args) -> String {
    let mut output = String::new();
    let _ = writeln!(output, "BANK STRATEGY BENCHMARK");
    let _ = writeln!(
        output,
        "{} games per rotation · {} rotations · {} rounds · one candidate + three {} seats",
        commas(args.games),
        BENCHMARK_PLAYERS,
        args.rounds,
        args.baseline.label
    );
    let _ = writeln!(
        output,
        "reference: {:.2}% win share per seat at an all-{} table (ties split evenly)",
        BASELINE_SEAT_WIN_SHARE * 100.0,
        args.baseline.label
    );
    let _ = writeln!(output);
    let _ = writeln!(
        output,
        "{:<24} {:>9} {:>12} {:>12} {:>14}",
        "strategy", "win share", "games won", "outright", "games"
    );
    for row in rows {
        let _ = writeln!(
            output,
            "{:<24} {:>8.2}% {:>12} {:>12} {:>14}",
            row.name,
            row.win_share * 100.0,
            commas(row.games_won),
            commas(row.outright_wins),
            commas(row.games)
        );
    }
    if let Some(winner) = rows.first() {
        let _ = writeln!(output, "\nWinner: {}", winner.name);
    }
    output
}

fn run_with_progress(config: &HarnessConfig) -> Result<HarnessReport> {
    let progress = progress_bar(config.games);
    let result = run(config, |snapshot| {
        progress.set_position(snapshot.games_done)
    });
    progress.finish_and_clear();
    Ok(result?)
}

fn progress_bar(games: u64) -> ProgressBar {
    if !std::io::stderr().is_terminal() {
        return ProgressBar::hidden();
    }

    let progress = ProgressBar::with_draw_target(Some(games), ProgressDrawTarget::stderr());
    let style = ProgressStyle::with_template(
        "{spinner:.green} {msg} [{bar:40.cyan/green}] {percent:>3}% {eta_precise}",
    )
    .expect("static progress template");
    progress.set_style(style);
    progress.set_message(format!("{} games", commas(games)));
    progress
}

fn run_tui(config: &HarnessConfig, theme: Theme) -> Result<HarnessReport> {
    let mut terminal = ratatui::try_init().context("could not initialize the terminal")?;
    let _guard = TerminalGuard;
    crossterm::execute!(std::io::stdout(), EnableMouseCapture)
        .context("could not enable mouse capture")?;

    let mut app = App::new();
    let report = run(config, |snapshot| {
        let view = Dashboard::from_progress(config, &snapshot);
        if let Err(error) = app.handle_pending_events(view.strategies.len()) {
            abort_tui(error);
        }
        if app.quit {
            exit_tui(0);
        }

        let now = Instant::now();
        if now.duration_since(app.last_draw) >= FRAME_INTERVAL
            || snapshot.games_done == snapshot.games_total
        {
            if let Err(error) = app.draw(&mut terminal, &view, theme) {
                abort_tui(error);
            }
            app.last_draw = now;
        }
    })?;

    let view = Dashboard::from_report(&report);
    loop {
        app.draw(&mut terminal, &view, theme)?;
        if event::poll(Duration::from_millis(100)).context("could not poll terminal events")? {
            let event = event::read().context("could not read terminal events")?;
            app.handle_event(event, view.strategies.len());
            if app.quit {
                break;
            }
        }
    }

    Ok(report)
}

struct TerminalGuard;

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        restore_terminal();
    }
}

fn restore_terminal() {
    let _ = crossterm::execute!(std::io::stdout(), DisableMouseCapture);
    ratatui::restore();
}

fn exit_tui(code: i32) -> ! {
    restore_terminal();
    std::process::exit(code);
}

fn abort_tui(error: anyhow::Error) -> ! {
    restore_terminal();
    tracing::error!("error: {error:#}");
    std::process::exit(1);
}

#[derive(Clone, Copy)]
struct Theme {
    color: bool,
}

impl Theme {
    fn accent(self) -> Style {
        if self.color {
            Style::new().fg(Color::Cyan).add_modifier(Modifier::BOLD)
        } else {
            Style::new().add_modifier(Modifier::BOLD)
        }
    }

    fn muted(self) -> Style {
        if self.color {
            Style::new().fg(Color::Gray)
        } else {
            Style::new()
        }
    }

    fn status(self, complete: bool) -> Style {
        if !self.color {
            return Style::new().add_modifier(Modifier::BOLD);
        }
        let color = if complete {
            Color::Green
        } else {
            Color::Yellow
        };
        Style::new().fg(color).add_modifier(Modifier::BOLD)
    }

    fn selection(self) -> Style {
        if self.color {
            Style::new().bg(Color::Indexed(236))
        } else {
            Style::new().add_modifier(Modifier::REVERSED)
        }
    }

    fn winner(self) -> Style {
        if self.color {
            Style::new().fg(Color::Yellow).add_modifier(Modifier::BOLD)
        } else {
            Style::new().add_modifier(Modifier::BOLD)
        }
    }

    fn gauge(self) -> Style {
        if self.color {
            Style::new().fg(Color::Cyan).bg(Color::Indexed(236))
        } else {
            Style::new()
        }
    }

    fn bar_color(self, position: f64) -> Color {
        if self.color {
            Color::Indexed(gradient(position))
        } else {
            Color::Reset
        }
    }

    fn empty_bar_color(self) -> Color {
        if self.color {
            Color::Indexed(238)
        } else {
            Color::Reset
        }
    }
}

struct App {
    selected: usize,
    row_offset: usize,
    row_areas: Vec<Rect>,
    last_draw: Instant,
    quit: bool,
}

impl App {
    fn new() -> Self {
        Self {
            selected: 0,
            row_offset: 0,
            row_areas: Vec::new(),
            last_draw: Instant::now() - FRAME_INTERVAL,
            quit: false,
        }
    }

    fn draw(
        &mut self,
        terminal: &mut DefaultTerminal,
        view: &Dashboard<'_>,
        theme: Theme,
    ) -> Result<()> {
        terminal.draw(|frame| draw_frame(frame, view, self, theme))?;
        Ok(())
    }

    fn handle_pending_events(&mut self, strategies: usize) -> Result<()> {
        while event::poll(Duration::ZERO)? {
            let event = event::read()?;
            self.handle_event(event, strategies);
        }
        Ok(())
    }

    fn handle_event(&mut self, event: Event, strategies: usize) {
        match event {
            Event::Key(key) if key.kind == KeyEventKind::Press => match key.code {
                KeyCode::Char('q') | KeyCode::Esc => self.quit = true,
                KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                    self.quit = true;
                }
                KeyCode::Down | KeyCode::Char('j') => self.select_next(strategies),
                KeyCode::Up | KeyCode::Char('k') => self.select_previous(),
                _ => {}
            },
            Event::Mouse(mouse) => self.handle_mouse(mouse, strategies),
            _ => {}
        }
    }

    fn handle_mouse(&mut self, mouse: MouseEvent, strategies: usize) {
        match mouse.kind {
            MouseEventKind::ScrollDown => self.select_next(strategies),
            MouseEventKind::ScrollUp => self.select_previous(),
            MouseEventKind::Down(MouseButton::Left) => {
                if let Some(selected) = self.hit_test(mouse.column, mouse.row) {
                    self.selected = selected;
                }
            }
            _ => {}
        }
    }

    fn hit_test(&self, column: u16, row: u16) -> Option<usize> {
        self.row_areas
            .iter()
            .position(|area| {
                column >= area.x
                    && column < area.x + area.width
                    && row >= area.y
                    && row < area.y + area.height
            })
            .map(|index| self.row_offset + index)
    }

    fn select_next(&mut self, strategies: usize) {
        if strategies == 0 {
            self.selected = 0;
        } else {
            self.selected = (self.selected + 1).min(strategies - 1);
        }
    }

    fn select_previous(&mut self) {
        self.selected = self.selected.saturating_sub(1);
    }

    fn ensure_visible(&mut self, strategies: usize, height: usize) {
        if strategies == 0 || height == 0 {
            self.selected = 0;
            self.row_offset = 0;
            return;
        }
        self.selected = self.selected.min(strategies - 1);
        let max_offset = strategies.saturating_sub(height);
        if self.selected < self.row_offset {
            self.row_offset = self.selected;
        } else if self.selected >= self.row_offset + height {
            self.row_offset = self.selected + 1 - height;
        }
        self.row_offset = self.row_offset.min(max_offset);
    }
}

struct Dashboard<'a> {
    games_done: u64,
    games_total: u64,
    players: u8,
    rounds: u32,
    seed: u64,
    elapsed: Duration,
    rolls: u64,
    dice: &'a [u64; 13],
    busts: BustPercentiles,
    strategies: Vec<StrategyRow<'a>>,
    winners: Vec<&'a str>,
    complete: bool,
}

struct StrategyRow<'a> {
    label: &'a str,
    seats: usize,
    games_won: u64,
    outright_wins: u64,
    seat_win_share: f64,
}

impl<'a> Dashboard<'a> {
    fn from_progress(config: &'a HarnessConfig, snapshot: &Progress<'a>) -> Self {
        let games_done = snapshot.games_done;
        let mut strategies: Vec<StrategyRow<'a>> = config
            .groups
            .iter()
            .enumerate()
            .map(|(group, seats)| {
                let wins: WinTally = seats
                    .seats
                    .iter()
                    .map(|&seat| &snapshot.seat_wins[seat])
                    .sum();
                StrategyRow {
                    label: &seats.label,
                    seats: seats.seats.len(),
                    games_won: snapshot.group_game_wins[group],
                    outright_wins: wins.outright(),
                    seat_win_share: wins.share(games_done) / seats.seats.len() as f64,
                }
            })
            .collect();
        strategies.sort_by(|left, right| {
            right
                .seat_win_share
                .total_cmp(&left.seat_win_share)
                .then_with(|| right.games_won.cmp(&left.games_won))
        });
        let winners = if games_done == 0 {
            Vec::new()
        } else {
            collect_winners(&strategies)
        };

        Self {
            games_done,
            games_total: snapshot.games_total,
            players: config.players,
            rounds: config.rounds,
            seed: config.seed,
            elapsed: snapshot.elapsed,
            rolls: snapshot.rolls,
            dice: snapshot.dice,
            busts: snapshot.busts,
            strategies,
            winners,
            complete: false,
        }
    }

    fn from_report(report: &'a HarnessReport) -> Self {
        let strategies = report
            .strategies
            .iter()
            .map(|strategy| StrategyRow {
                label: &strategy.label,
                seats: strategy.seats.len(),
                games_won: strategy.games_won,
                outright_wins: strategy.wins.outright(),
                seat_win_share: strategy.seat_win_share,
            })
            .collect();
        let winners = report.winners.iter().map(String::as_str).collect();

        Self {
            games_done: report.games,
            games_total: report.games,
            players: report.players,
            rounds: report.rounds,
            seed: report.seed,
            elapsed: report.wallclock,
            rolls: report.rolls,
            dice: &report.dice,
            busts: report.busts,
            strategies,
            winners,
            complete: true,
        }
    }

    fn fraction(&self) -> f64 {
        if self.games_total == 0 {
            0.0
        } else {
            (self.games_done as f64 / self.games_total as f64).clamp(0.0, 1.0)
        }
    }

    fn rate(&self) -> f64 {
        if self.elapsed.as_secs_f64() == 0.0 {
            0.0
        } else {
            self.games_done as f64 / self.elapsed.as_secs_f64()
        }
    }
}

fn collect_winners<'a>(strategies: &[StrategyRow<'a>]) -> Vec<&'a str> {
    let best = strategies
        .iter()
        .map(|strategy| strategy.seat_win_share)
        .fold(0.0f64, f64::max);
    strategies
        .iter()
        .filter(|strategy| (strategy.seat_win_share - best).abs() < 1e-12)
        .map(|strategy| strategy.label)
        .collect()
}

struct BarRow {
    text: String,
    value: f64,
}

struct BarList<'a> {
    rows: &'a [BarRow],
    max: f64,
    selected: Option<usize>,
    row_offset: usize,
    theme: Theme,
    text_width: u16,
    row_areas: Option<&'a mut Vec<Rect>>,
}

impl Widget for BarList<'_> {
    fn render(mut self, area: Rect, buf: &mut Buffer) {
        if let Some(areas) = self.row_areas.as_deref_mut() {
            areas.clear();
        }
        if area.width == 0 || area.height == 0 {
            return;
        }

        let text_width = self.text_width.min(area.width);
        let bar_width = area.width.saturating_sub(text_width);

        for (visible, row) in self.rows.iter().enumerate() {
            if visible as u16 >= area.height {
                break;
            }
            let y = area.y + visible as u16;
            let row_area = Rect::new(area.x, y, area.width, 1);
            if let Some(areas) = self.row_areas.as_deref_mut() {
                areas.push(row_area);
            }
            if self.selected == Some(self.row_offset + visible) {
                buf.set_style(row_area, self.theme.selection());
            }

            let prefix: String = row.text.chars().take(text_width as usize).collect();
            buf.set_string(area.x, y, &prefix, self.theme.muted());

            if bar_width == 0 {
                continue;
            }
            let fraction = if self.max <= 0.0 {
                0.0
            } else {
                (row.value / self.max).clamp(0.0, 1.0)
            };
            let eighths = (fraction * f64::from(bar_width) * 8.0).round() as u16;
            let full = eighths / 8;
            let partial = eighths % 8;
            let bar_x = area.x + text_width;

            for offset in 0..full.min(bar_width) {
                let color = self
                    .theme
                    .bar_color(f64::from(offset) / f64::from(bar_width));
                buf[(bar_x + offset, y)].set_symbol("█").set_fg(color);
            }
            if partial > 0 && full < bar_width {
                let glyph = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"][partial as usize];
                let color = self.theme.bar_color(f64::from(full) / f64::from(bar_width));
                buf[(bar_x + full, y)].set_symbol(glyph).set_fg(color);
            }

            let filled = full.min(bar_width) + u16::from(partial > 0 && full < bar_width);
            for offset in filled..bar_width {
                buf[(bar_x + offset, y)]
                    .set_symbol("░")
                    .set_fg(self.theme.empty_bar_color());
            }
        }
    }
}

fn draw_frame(frame: &mut Frame, view: &Dashboard<'_>, app: &mut App, theme: Theme) {
    let area = frame.area();
    if area.width == 0 || area.height == 0 {
        return;
    }

    let [
        title_area,
        config_area,
        gauge_area,
        stats_area,
        spacer,
        main_area,
        footer_area,
    ] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Min(0),
        Constraint::Length(1),
    ])
    .areas(area);

    draw_title(frame, title_area, view, theme);
    draw_config(frame, config_area, view, theme);
    draw_gauge(frame, gauge_area, view, theme);
    draw_stats(frame, stats_area, view, theme);
    frame.render_widget(Paragraph::new(""), spacer);

    if main_area.width >= 80 {
        let [left, right] =
            Layout::horizontal([Constraint::Percentage(55), Constraint::Percentage(45)])
                .areas(main_area);
        draw_dice_panel(frame, left, view, theme);
        draw_strategy_panel(frame, right, view, app, theme);
    } else {
        let [top, bottom] =
            Layout::vertical([Constraint::Percentage(55), Constraint::Percentage(45)])
                .areas(main_area);
        draw_dice_panel(frame, top, view, theme);
        draw_strategy_panel(frame, bottom, view, app, theme);
    }

    draw_footer(frame, footer_area, view, theme);
}

fn draw_title(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let [left, right] =
        Layout::horizontal([Constraint::Min(0), Constraint::Length(10)]).areas(area);
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            "BANK STRATEGY HARNESS",
            theme.accent(),
        ))),
        left,
    );
    let status = if view.complete { "COMPLETE" } else { "RUNNING" };
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            status,
            theme.status(view.complete),
        )))
        .alignment(Alignment::Right),
        right,
    );
}

fn draw_config(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let [left, right] =
        Layout::horizontal([Constraint::Min(0), Constraint::Length(20)]).areas(area);
    let summary = format!(
        "{} games · {} players · {} rounds · seed {}",
        commas(view.games_total),
        view.players,
        view.rounds,
        view.seed
    );
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(summary, theme.muted()))),
        left,
    );
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            format_rate(view.rate()),
            theme.muted(),
        )))
        .alignment(Alignment::Right),
        right,
    );
}

fn draw_gauge(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let gauge = Gauge::default()
        .ratio(view.fraction())
        .label(format!(
            "{:>5.1}%   {} / {} games",
            view.fraction() * 100.0,
            human(view.games_done),
            human(view.games_total)
        ))
        .gauge_style(theme.gauge());
    frame.render_widget(gauge, area);
}

fn draw_stats(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let line = format!(
        "elapsed {} · {} rolls · {} busted rounds",
        duration(view.elapsed),
        human(view.rolls),
        human(view.busts.rounds)
    );
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(line, theme.muted()))),
        area,
    );
}

fn draw_dice_panel(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let block = Block::bordered()
        .title(Span::styled(" DICE VALUES ", theme.accent()))
        .border_style(theme.muted());
    let inner = block.inner(area);
    frame.render_widget(block, area);
    if inner.width == 0 || inner.height == 0 {
        return;
    }

    let [chart_area, bust_area] =
        Layout::vertical([Constraint::Min(0), Constraint::Length(3)]).areas(inner);
    let total = view.rolls.max(1);
    let max = view.dice[2..=12].iter().copied().max().unwrap_or(0).max(1) as f64;
    let rows: Vec<BarRow> = view
        .dice
        .iter()
        .enumerate()
        .skip(2)
        .map(|(sum, &count)| {
            let percent = count as f64 / total as f64 * 100.0;
            BarRow {
                text: format!("{sum:>2} {percent:>5.1}% {:>8} ", human(count)),
                value: count as f64,
            }
        })
        .collect();
    let text_width = text_width(&rows, chart_area.width);
    frame.render_widget(
        BarList {
            rows: &rows,
            max,
            selected: None,
            row_offset: 0,
            theme,
            text_width,
            row_areas: None,
        },
        chart_area,
    );

    let bust_lines = vec![
        Line::from(Span::styled(
            format!(
                "p50 {}   p95 {}   p99 {}",
                commas(view.busts.p50),
                commas(view.busts.p95),
                commas(view.busts.p99)
            ),
            theme.muted(),
        )),
        Line::from(Span::styled(
            format!("{} busted rounds", human(view.busts.rounds)),
            theme.muted(),
        )),
    ];
    frame.render_widget(Paragraph::new(bust_lines), bust_area);
}

fn draw_strategy_panel(
    frame: &mut Frame,
    area: Rect,
    view: &Dashboard<'_>,
    app: &mut App,
    theme: Theme,
) {
    let block = Block::bordered()
        .title(Span::styled(
            " STRATEGY WINS · seat share / games won ",
            theme.accent(),
        ))
        .border_style(theme.muted());
    let inner = block.inner(area);
    frame.render_widget(block, area);
    if inner.width == 0 || inner.height == 0 {
        return;
    }

    let [list_area, detail_area] =
        Layout::vertical([Constraint::Min(0), Constraint::Length(3)]).areas(inner);
    app.ensure_visible(view.strategies.len(), list_area.height as usize);

    let max_rate = view
        .strategies
        .iter()
        .map(|strategy| strategy.seat_win_share)
        .fold(0.0f64, f64::max)
        .max(1e-12);
    let rows: Vec<BarRow> = view
        .strategies
        .iter()
        .skip(app.row_offset)
        .take(list_area.height as usize)
        .map(|strategy| {
            let seats = if strategy.seats > 1 {
                format!("×{}", strategy.seats)
            } else {
                String::new()
            };
            let name = format!("{}{}", truncate(strategy.label, 9), seats);
            BarRow {
                text: format!(
                    "{name:<11} {:>5.1}% {:>9} ",
                    strategy.seat_win_share * 100.0,
                    human(strategy.games_won)
                ),
                value: strategy.seat_win_share,
            }
        })
        .collect();
    let text_width = text_width(&rows, list_area.width);
    frame.render_widget(
        BarList {
            rows: &rows,
            max: max_rate,
            selected: Some(app.selected),
            row_offset: app.row_offset,
            theme,
            text_width,
            row_areas: Some(&mut app.row_areas),
        },
        list_area,
    );

    let winner_line = if view.winners.is_empty() {
        Line::from(Span::styled("WINNER  —", theme.muted()))
    } else if view.winners.len() == 1 {
        Line::from(vec![
            Span::styled("WINNER  ", theme.winner()),
            Span::styled(view.winners[0], theme.winner()),
        ])
    } else {
        Line::from(vec![
            Span::styled("TIE  ", theme.winner()),
            Span::styled(view.winners.join(", "), theme.winner()),
        ])
    };
    let detail = view
        .strategies
        .get(app.selected)
        .map(|strategy| {
            format!(
                "{} · {} games won · {} outright",
                strategy.label,
                commas(strategy.games_won),
                commas(strategy.outright_wins)
            )
        })
        .unwrap_or_default();
    frame.render_widget(
        Paragraph::new(vec![
            winner_line,
            Line::from(Span::styled(detail, theme.muted())),
        ]),
        detail_area,
    );
}

fn draw_footer(frame: &mut Frame, area: Rect, view: &Dashboard<'_>, theme: Theme) {
    let help = if view.complete {
        "q quit · ↑/↓ select · mouse wheel/click"
    } else {
        "q stop · ↑/↓ select · mouse wheel/click"
    };
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(help, theme.muted()))),
        area,
    );
}

fn text_width(rows: &[BarRow], width: u16) -> u16 {
    let max = rows
        .iter()
        .map(|row| row.text.chars().count())
        .max()
        .unwrap_or(0)
        .saturating_add(1);
    (max as u16).min(width.saturating_sub(4))
}

fn gradient(position: f64) -> u8 {
    const COLORS: [u8; 8] = [51, 50, 49, 48, 47, 46, 118, 226];
    let index = ((position * (COLORS.len() - 1) as f64).round() as usize).min(COLORS.len() - 1);
    COLORS[index]
}

fn render_plain(report: &HarnessReport) -> String {
    let mut output = String::new();
    let _ = writeln!(output, "BANK STRATEGY HARNESS");
    let _ = writeln!(
        output,
        "{} games · {} players · {} rounds · seed {}",
        commas(report.games),
        report.players,
        report.rounds,
        report.seed
    );
    let _ = writeln!(
        output,
        "elapsed {} · {} · {} rolls",
        duration(report.wallclock),
        format_rate(report.games_per_second()),
        commas(report.rolls)
    );
    let _ = writeln!(output);

    let _ = writeln!(output, "DICE VALUES");
    let total = report.rolls.max(1);
    let max_dice = report.dice[2..=12]
        .iter()
        .copied()
        .max()
        .unwrap_or(0)
        .max(1);
    for (sum, &count) in report.dice.iter().enumerate().skip(2) {
        let percent = count as f64 / total as f64 * 100.0;
        let _ = writeln!(
            output,
            "  {sum:>2} {percent:>5.1}% {:>9} {}",
            human(count),
            ascii_bar(count as f64 / max_dice as f64, 30)
        );
    }
    let _ = writeln!(output);

    let _ = writeln!(output, "BUSTED ROUND TOTALS");
    let _ = writeln!(
        output,
        "  p50 {}   p95 {}   p99 {}   ({} busted rounds)",
        commas(report.busts.p50),
        commas(report.busts.p95),
        commas(report.busts.p99),
        commas(report.busts.rounds)
    );
    let _ = writeln!(output);

    let _ = writeln!(output, "STRATEGY WINS  (seat share, ties split evenly)");
    let max_rate = report
        .strategies
        .iter()
        .map(|strategy| strategy.seat_win_share)
        .fold(0.0f64, f64::max)
        .max(1e-12);
    for strategy in &report.strategies {
        let _ = writeln!(
            output,
            "  {:<14} seats {:<2} {:>5.1}% {:>8} games won {:>8} outright  {}",
            truncate(&strategy.label, 14),
            strategy.seats.len(),
            strategy.seat_win_share * 100.0,
            human(strategy.games_won),
            human(strategy.wins.outright()),
            ascii_bar(strategy.seat_win_share / max_rate, 24)
        );
    }
    let _ = writeln!(output);

    if report.winners.is_empty() {
        let _ = writeln!(output, "WINNER  —");
    } else if report.winners.len() == 1 {
        let _ = writeln!(output, "WINNER  {}", report.winners[0]);
    } else {
        let _ = writeln!(output, "TIE  {}", report.winners.join(", "));
    }
    output
}

fn ascii_bar(fraction: f64, width: usize) -> String {
    let filled = (fraction.clamp(0.0, 1.0) * width as f64).round() as usize;
    format!("{}{}", "█".repeat(filled), "░".repeat(width - filled))
}

fn render_json(report: &HarnessReport) -> Result<String> {
    let dice = (2..=12).map(|sum| (sum as u8, report.dice[sum])).collect();
    let strategies = report
        .strategies
        .iter()
        .map(|strategy| JsonStrategy {
            name: &strategy.label,
            seats: &strategy.seats,
            games_won: strategy.games_won,
            seat_wins: strategy.wins.total(),
            outright_wins: strategy.wins.outright(),
            wins_by_tie_size: strategy.wins.by_tie_size(),
            win_share: strategy.win_share,
            seat_win_share: strategy.seat_win_share,
        })
        .collect();
    let view = JsonReport {
        games: report.games,
        players: report.players,
        rounds: report.rounds,
        seed: report.seed,
        wallclock_seconds: report.wallclock.as_secs_f64(),
        games_per_second: report.games_per_second(),
        rolls: report.rolls,
        dice,
        busted_rounds: report.busts.rounds,
        bust_totals: JsonBusts {
            p50: report.busts.p50,
            p95: report.busts.p95,
            p99: report.busts.p99,
        },
        strategies,
        winners: &report.winners,
    };
    serde_json::to_string_pretty(&view).context("could not serialize the report")
}

#[derive(Serialize)]
struct JsonReport<'a> {
    games: u64,
    players: u8,
    rounds: u32,
    seed: u64,
    wallclock_seconds: f64,
    games_per_second: f64,
    rolls: u64,
    dice: std::collections::BTreeMap<u8, u64>,
    busted_rounds: u64,
    bust_totals: JsonBusts,
    strategies: Vec<JsonStrategy<'a>>,
    winners: &'a [String],
}

#[derive(Serialize)]
struct JsonBusts {
    p50: u64,
    p95: u64,
    p99: u64,
}

#[derive(Serialize)]
struct JsonStrategy<'a> {
    name: &'a str,
    seats: &'a [usize],
    games_won: u64,
    seat_wins: u64,
    outright_wins: u64,
    wins_by_tie_size: &'a [u64],
    win_share: f64,
    seat_win_share: f64,
}

fn truncate(text: &str, width: usize) -> String {
    if text.chars().count() <= width {
        text.to_owned()
    } else {
        let mut output: String = text.chars().take(width.saturating_sub(1)).collect();
        output.push('…');
        output
    }
}

fn commas(value: u64) -> String {
    let digits = value.to_string();
    let mut output = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, character) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            output.push(',');
        }
        output.push(character);
    }
    output
}

fn human(value: u64) -> String {
    let value = value as f64;
    if value >= 1e9 {
        format!("{:.2}B", value / 1e9)
    } else if value >= 1e6 {
        format!("{:.2}M", value / 1e6)
    } else if value >= 1e3 {
        format!("{:.1}K", value / 1e3)
    } else {
        format!("{}", value as u64)
    }
}

fn duration(elapsed: Duration) -> String {
    let seconds = elapsed.as_secs_f64();
    if seconds < 60.0 {
        format!("{seconds:.2}s")
    } else if seconds < 3_600.0 {
        format!("{}m {:02}s", elapsed.as_secs() / 60, elapsed.as_secs() % 60)
    } else {
        format!(
            "{}h {:02}m",
            elapsed.as_secs() / 3_600,
            (elapsed.as_secs() % 3_600) / 60
        )
    }
}

fn format_rate(rate: f64) -> String {
    if rate >= 1e6 {
        format!("{:.2}M games/s", rate / 1e6)
    } else if rate >= 1e3 {
        format!("{:.1}K games/s", rate / 1e3)
    } else {
        format!("{rate:.0} games/s")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(input: &[&str]) -> Result<Cli> {
        parse_args(input.iter().map(|value| (*value).to_owned()))
    }

    #[test]
    fn parses_game_counts_with_suffixes() {
        assert_eq!(parse_count("60M").expect("valid"), 60_000_000);
        assert_eq!(parse_count("15k").expect("valid"), 15_000);
        assert_eq!(parse_count("1.5M").expect("valid"), 1_500_000);
        assert_eq!(parse_count("2_000").expect("valid"), 2_000);
        assert_eq!(parse_count("42").expect("valid"), 42);
        assert!(parse_count("0").is_err());
        assert!(parse_count("nope").is_err());
    }

    #[test]
    fn accepts_listing_commands() {
        for command in ["list", "strategies", "list-strategies"] {
            assert!(
                matches!(args(&[command]), Ok(Cli::ListStrategies)),
                "{command}"
            );
        }
        assert!(matches!(args(&["help"]), Ok(Cli::Help)));
        assert!(matches!(args(&["version"]), Ok(Cli::Version)));
        assert!(args(&["list", "extra"]).is_err());
    }

    #[test]
    fn parses_the_documented_example() {
        let Cli::Run(args) = args(&[
            "--strategy",
            "rand_60",
            "--players",
            "4",
            "--games",
            "60M",
            "--rounds",
            "10",
        ])
        .expect("valid args") else {
            panic!("expected a run");
        };

        assert_eq!(args.games, 60_000_000);
        assert_eq!(args.players, 4);
        assert_eq!(args.rounds, 10);
        assert_eq!(args.strategies.len(), 1);
        assert_eq!(args.strategies[0].label, "rand_60");
        assert_eq!(args.baseline.label, "rand_50");
        assert!(!args.json);
    }

    #[test]
    fn parses_json_and_repeated_strategies() {
        let Cli::Run(args) = args(&[
            "--games=15k",
            "--strategy",
            "rand_30",
            "--strategy",
            "ind_50-200",
            "--json",
            "--rounds",
            "20",
        ])
        .expect("valid args") else {
            panic!("expected a run");
        };

        assert_eq!(args.games, 15_000);
        assert_eq!(args.rounds, 20);
        assert!(args.json);
        assert_eq!(args.strategies.len(), 2);
    }

    #[test]
    fn parses_benchmark_modes() {
        let Cli::Run(parsed) = args(&["--games", "1k", "--benchmark", "--strategy", "cover_50"])
            .expect("valid benchmark args")
        else {
            panic!("expected a run");
        };
        assert!(parsed.benchmark);
        assert_eq!(parsed.players, 4);
        assert_eq!(parsed.strategies.len(), 1);
        assert_eq!(parsed.strategies[0].label, "cover_50");

        let Cli::Run(parsed) =
            args(&["--games", "1k", "--strategy-all"]).expect("valid strategy-all args")
        else {
            panic!("expected a run");
        };
        assert!(parsed.benchmark);
        assert_eq!(parsed.strategies.len(), ALL_STRATEGIES.len());

        assert!(args(&["--games", "1k", "--benchmark"]).is_err());
        assert!(
            args(&[
                "--games",
                "1k",
                "--benchmark",
                "--strategy",
                "cover_50",
                "--players",
                "5"
            ])
            .is_err()
        );
        assert!(args(&["--games", "1k", "--strategy-all", "--strategy", "cover_50"]).is_err());
    }

    #[test]
    fn rejects_bad_options() {
        assert!(args(&["--games", "10"]).is_err());
        assert!(args(&["--games", "10", "--strategy", "rand_60", "--players", "1"]).is_err());
        assert!(args(&["--games", "10", "--strategy", "bogus"]).is_err());
        assert!(args(&["--games", "10", "--strategy", "rand_60", "--json=yes"]).is_err());
        assert!(args(&["--games", "10", "--strategy", "rand_60", "--wat"]).is_err());
    }

    #[test]
    fn formats_counts_and_durations() {
        assert_eq!(commas(60_000_000), "60,000,000");
        assert_eq!(human(1_500_000), "1.50M");
        assert_eq!(human(999), "999");
        assert_eq!(duration(Duration::from_millis(1_250)), "1.25s");
    }

    #[test]
    fn ascii_bars_span_the_full_width() {
        assert_eq!(ascii_bar(0.0, 4), "░░░░");
        assert_eq!(ascii_bar(1.0, 4), "████");
        assert_eq!(ascii_bar(0.5, 4), "██░░");
    }

    #[test]
    fn selection_and_hit_testing_account_for_scrolling() {
        let mut app = App::new();
        app.select_next(3);
        assert_eq!(app.selected, 1);
        app.select_previous();
        assert_eq!(app.selected, 0);
        app.select_next(0);
        assert_eq!(app.selected, 0);

        app.selected = 9;
        app.ensure_visible(10, 3);
        assert_eq!(app.row_offset, 7);
        app.row_areas = vec![
            Rect::new(0, 0, 10, 1),
            Rect::new(0, 1, 10, 1),
            Rect::new(0, 2, 10, 1),
        ];
        assert_eq!(app.hit_test(4, 1), Some(8));
        assert_eq!(app.hit_test(20, 1), None);

        app.handle_mouse(
            MouseEvent {
                kind: MouseEventKind::Down(MouseButton::Left),
                column: 4,
                row: 1,
                modifiers: KeyModifiers::NONE,
            },
            10,
        );
        assert_eq!(app.selected, 8);
        app.handle_mouse(
            MouseEvent {
                kind: MouseEventKind::ScrollUp,
                column: 0,
                row: 0,
                modifiers: KeyModifiers::NONE,
            },
            10,
        );
        assert_eq!(app.selected, 7);
    }

    #[test]
    fn text_width_leaves_room_for_bars() {
        let rows = [BarRow {
            text: "abc".to_owned(),
            value: 1.0,
        }];
        assert_eq!(text_width(&rows, 100), 4);
        assert_eq!(text_width(&rows, 2), 0);
    }

    fn sample_report() -> HarnessReport {
        let mut tally = WinTally::new(4);
        for tie_size in [1, 1, 1, 4] {
            tally.record(tie_size);
        }
        let mut dice = [0u64; 13];
        dice[7] = 50;
        HarnessReport {
            games: 10,
            players: 4,
            rounds: 10,
            seed: 1,
            wallclock: Duration::from_secs(2),
            rolls: 50,
            dice,
            busts: BustPercentiles {
                rounds: 7,
                p50: 12,
                p95: 34,
                p99: 56,
            },
            strategies: vec![bank::StrategyOutcome {
                label: "rand_60".to_owned(),
                seats: vec![0],
                games_won: 4,
                wins: tally,
                win_share: 0.35,
                seat_win_share: 0.35,
            }],
            winners: vec!["rand_60".to_owned()],
        }
    }

    #[test]
    fn json_report_uses_the_expected_shape() {
        let report = sample_report();
        let json = render_json(&report).expect("valid json");
        let value: serde_json::Value = serde_json::from_str(&json).expect("valid json");
        assert_eq!(value["games"], 10);
        assert_eq!(value["dice"]["7"], 50);
        assert_eq!(value["bust_totals"]["p50"], 12);
        assert_eq!(value["strategies"][0]["name"], "rand_60");
        assert_eq!(value["strategies"][0]["seats"][0], 0);
        assert_eq!(value["strategies"][0]["games_won"], 4);
        assert_eq!(value["strategies"][0]["seat_wins"], 4);
        assert_eq!(value["strategies"][0]["outright_wins"], 3);
        assert_eq!(
            value["strategies"][0]["wins_by_tie_size"],
            serde_json::json!([3, 0, 0, 1])
        );
        assert_eq!(value["strategies"][0]["win_share"], 0.35);
        assert_eq!(value["strategies"][0]["seat_win_share"], 0.35);
        assert_eq!(value["winners"][0], "rand_60");
    }

    #[test]
    fn dashboard_renders_to_a_test_backend() {
        use ratatui::Terminal;
        use ratatui::backend::TestBackend;

        let report = sample_report();
        let view = Dashboard::from_report(&report);
        let backend = TestBackend::new(100, 30);
        let mut terminal = Terminal::new(backend).expect("test terminal");
        let mut app = App::new();
        terminal
            .draw(|frame| draw_frame(frame, &view, &mut app, Theme { color: false }))
            .expect("draw the dashboard");

        let buffer = terminal.backend().buffer();
        let mut text = String::new();
        for y in 0..buffer.area.height {
            for x in 0..buffer.area.width {
                text.push_str(buffer[(x, y)].symbol());
            }
            text.push('\n');
        }

        assert!(text.contains("BANK STRATEGY HARNESS"));
        assert!(text.contains("DICE VALUES"));
        assert!(text.contains("STRATEGY WINS"));
        assert!(text.contains("WINNER"));
    }
}
