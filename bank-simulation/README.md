# BANK

A Rust rules core and high-volume Monte Carlo simulator for the BANK dice game.

BANK uses two six-sided dice and one shared bank per table. The first three
rolls of a round build the bank; after that, doubles double it and a 7 busts the
round. Players bank the shared total during the second phase, once per round.
The full rule set and modelling decisions are in [`docs/rules.md`](docs/rules.md).

## Layout

- `src/rules.rs` - shared rule types, constants, and errors.
- `src/game.rs` - immutable reference engine. Dice are supplied by the caller.
- `src/fast.rs` - mutable, allocation-light engine addressed by player index.
- `src/sim.rs` - batch simulator, banking policies, and the shared decision loop.
- `src/rule.rs` - named table-relative banking rules.
- `src/roster.rs` - the standard strategy roster for tournaments and benchmarks.
- `src/harness.rs` - mixed-strategy seats, live progress, and report aggregation.
- `src/stats.rs` - win counts and split win shares, mean/median/p95/max scores.
- `src/bin/bank-simulation.rs` - CLI harness with a live btop-style TUI and JSON output.
- `examples/tournament.rs` - reproducible season and playoff across the roster.
- `benches/throughput.rs` - criterion throughput benchmarks.
- `tests/` - rule tests, engine differential tests, and simulator invariants.

The reference engine and the fast engine are differential-tested through random
playthroughs. The optimized simulator is differential-tested against the
reference simulator for every supported player count and every banking policy.

## Quick start

The toolchain is provided by the Nix flake:

```sh
nix develop
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

## Rules engine

```rust
use bank::{Dice, active_player, bank, create_game, roll, winners};

let mut game = create_game(&["Alice", "Bob", "Carol"], 20)?;
game = roll(&game, Dice::new(5, 2)?)?;
game = roll(&game, Dice::new(3, 3)?)?;
game = roll(&game, Dice::new(1, 4)?)?;
game = bank(&game, "p1")?;

assert_eq!(active_player(&game).unwrap().name, "Bob");
assert!(winners(&game).is_empty());
```

`roll` and `bank` return a new `GameState`; the previous state is untouched.

## Batch simulation

```rust
use bank::sim::{BankingPolicy, SimConfig, simulate_parallel};
use bank::stats::summarize;

let config = SimConfig {
    games: 1_000_000,
    players: 3,
    rounds: 20,
    policy: BankingPolicy::individual_thresholds(50, 200),
    seed: 42,
};

let outcome = simulate_parallel(&config)?;
let summary = summarize(&outcome);
println!("{:?}", summary.win_shares);
```

`SimOutcome` stores scores row-major in a flat `Vec<u64>` and winners as a
per-game bitmask, so large batches stay compact. Each game derives its own RNG
stream from `seed`, which makes sequential and parallel runs identical.

### Banking policies

`BankingPolicy` is the strategy surface. Every numeric parameter is a `Param`,
which is either fixed or an inclusive range drawn once per game:

```rust
use bank::sim::Param;

Param::fixed(100)      // the same value for every game
Param::range(50, 200)  // one value per game, drawn from 50..=200
```

Drawing per game means a single batch explores the whole parameter range while
staying reproducible from the seed; a degenerate range (`min == max`) behaves
exactly like the fixed value.

- `SharedThreshold(Param<u64>)` - the baseline policy. Once the bank reaches the
  threshold drawn for the game, every remaining player banks the same total and
  the round ends. This makes every player tie by construction; it is useful for
  throughput baselines, not for strategy analysis.
- `DynamicThreshold { base, threshold }` - each seat banks once the bank
  reaches the threshold computed from that seat's live `TableView` and the base
  value drawn for this game, so it can vary with the deciding seat
  (`table.seat`), the round, the scores, or the bank total. A threshold that
  depends only on the round and the bank total banks the whole table together,
  like `SharedThreshold`.
  Build it with
  `BankingPolicy::dynamic_threshold(Param::range(40, 120), |table, base| ...)`;
  the closure may capture state and must be `Send + Sync`.
- `IndividualThresholds(Param<u64>)` - draws one threshold per player per game.
  Every seat banks once the bank reaches its own threshold, whoever is rolling.
  This produces varied, strategy-like score distributions.
- `Random(Param<f64>)` - the bank chance is drawn per game, then each seat
  banks with that probability every time it is asked. Build it with
  `BankingPolicy::random(0.4)` or `BankingPolicy::random_range(0.1, 0.6)`.
- `Rule { rule, base }` - a named table-relative rule such as `Rule::Vulture`
  or `Rule::Hazard`, evaluated on the live `TableView`. The CLI exposes the
  whole set; add a `Rule` variant to add another.

Every policy except `SharedThreshold` decides per seat. Any unbanked player
may bank in the second phase, so after the third roll and after every
second-phase roll that does not bust, a decision window asks every unbanked
seat in seat order, starting with the next roller. A bank re-asks everyone
still unbanked; the window closes once all of them decline. See
[docs/rules.md](docs/rules.md#simulation-policies) for the details.

Adding a policy means adding a variant and, if it needs a fast path, a
per-player-count inner loop; the reference simulator handles every variant so
new policies can be differential-tested immediately. Rules share the generic
`play_decisions` window loop and need no new fast path.

```rust
use bank::sim::{BankingPolicy, Param, SimConfig, simulate};

let schedule = SimConfig {
    games: 100_000,
    players: 3,
    rounds: 20,
    policy: BankingPolicy::dynamic_threshold(Param::range(40, 120), |table, base| {
        // Take the sure thing late, chase value early.
        if table.round <= 10 { base } else { base / 2 }
    }),
    seed: 42,
};

let outcome = simulate(&schedule)?;
```

The reference engine supports arbitrary banking; the policies only constrain the
batch simulator.

## CLI harness

`bank-simulation` pits strategies against each other at the same table. It runs
a mixed-strategy batch, streams distributions into a live btop-style TUI, and
prints a JSON report with `--json`.

```sh
cargo build --release

# Every built-in strategy family, form, and dynamic schedule.
./target/release/bank-simulation list

# Three 50/50 random seats against one 60/40 random seat, 60 million games.
./target/release/bank-simulation --strategy rand_60 --players 4 --games 60M --rounds 10

# The same table with a 30/70 seat, machine-readable output.
./target/release/bank-simulation --strategy rand_30 --players 4 --games 15k --json --rounds 20
```

`list`, `strategies`, `list-strategies`, and `--list-strategies` all print the
same strategy listing.

`--strategy` is assigned to seats in order. Any seat without a strategy is
filled by `--baseline`, which defaults to `rand_50`. Repeat `--strategy` or use
a comma-separated list to assign several seats; remaining seats still use the
baseline:

```sh
--strategy rand_60 --strategy ind_50-200 --players 4
--strategy rand_60,rand_60,rand_30 --players 4
```

### Strategy names

| Form | Policy |
| --- | --- |
| `rand_60` | Bank with a 60% chance on every opportunity. |
| `rand_40-70` | Draw a bank chance per game from 40%..=70%. |
| `ind_80` | Bank when the shared bank reaches 80. |
| `ind_50-200` | Draw one threshold per seat per game from 50..=200. |
| `shared_120` | Same as `ind_120` in the harness: each seat draws its own threshold. |
| `dyn_80` | Constant dynamic threshold with a per-game base. |
| `dyn_early_80` | Dynamic threshold: 80 early, 40 late. |
| `dyn_late_80` | Dynamic threshold: 40 early, 80 late. |
| `dyn_behind_80` | Dynamic threshold: 40 when behind the leader, 80 otherwise. |
| `dyn_ahead_80` | Dynamic threshold: 40 when strictly ahead, 80 otherwise. |

Each of these families requires its parameter.

### Rule strategies

The `Rule` policy evaluates a named, table-relative rule on every decision.
Bracketed parameters are optional and take the default shown below, which
`bank-simulation list` also prints. `solo`, `herd`, `catchup`, `protect`,
`turns`, `soft`, and `randomthr` require their first parameter. A rule takes a
range such as `80-120` only in its first parameter, or in the floor for `herd`
and `turns`; every other parameter is a single whole number, and `soft` and
`randomthr` take no range. Surplus or empty parameters are rejected.

| Form | Defaults | Policy |
| --- | --- | --- |
| `always` | | Bank at every opportunity. |
| `never` | | Never bank. |
| `timid[_floor]` | floor 0 | Bank only after another seat banks. |
| `vulture[_floor]` | floor 0 | Bank only when every other seat has banked. |
| `solo_<base>[_target]` | target 200 | Play `base`, then push for `target` when last. |
| `opener[_floor]` | floor 0 | Bank only before anyone else banks. |
| `herd_<k>[_floor]` | floor 0 | Bank after `k` other seats have banked; `k` must be below the table size. |
| `cover[_margin]` | margin 0 | Bank when the total ties or beats the leader plus `margin`. |
| `pressure[_base]` | base 100 | Use half of `base` when the next unbanked seat holds the highest score and is strictly ahead of you. |
| `catchup_<base>[_slope[_cap]]` | slope 100, cap 1000 | Raise the target in proportion to the deficit. |
| `protect_<base>[_ahead]` | ahead 0 | Use `ahead` instead of `base` while strictly ahead of every other seat. |
| `clinch[_base[_margin]]` | base 100, margin 0 | Cover the table in the final round. |
| `hailmary[_base[_deficit]]` | base 100, deficit 200 | Chase a large final-round deficit. |
| `pace[_base]` | base 100 | Demand the per-round gain needed to catch up. |
| `average[_base]` | base 100 | Reject rounds below your own average. |
| `roundscale[_base[_pct]]` | base 100, pct 10 | Raise the threshold by a percentage each round. |
| `playerscale[_base]` | base 100 | `base` is the three-player threshold; scale it linearly with the table size. |
| `seatscale[_base[_pct]]` | base 100, pct 10 | Scale the threshold with the seat index. |
| `hazard[_base[_risk]]` | base 100, risk 25 | Bank once the round's table-wide second-phase rolls reach a cumulative bust risk of `risk`%. |
| `turns_<n>[_floor]` | floor 0 | Bank once the round has had `n` second-phase rolls, counted across the table. |
| `postdouble[_base]` | base 100 | Bank on the decision after a double. |
| `doublechase[_base]` | base 100 | Bank only after a double this round. |
| `soft_<lo>_<hi>` | | Ramp the bank probability from `lo` to `hi`. |
| `randomthr_<lo>_<hi>` | | Draw a fresh threshold on every decision. |
| `jitter[_base[_spread]]` | base 100, spread 20 | Draw a fresh threshold offset per seat each round. |
| `pavlov[_base[_step]]` | base 100, step 10 | Lower after a bust, raise after a losing round. |
| `bandit[_base[_step]]` | base 100, step 10 | Move the threshold toward the round winner. |
| `copywinner[_base]` | base 100 | Copy the previous round's winning total, but never go below `base`. |

`hazard` turns `risk` (1 to 99) into the fewest rolls `k` with
`1 - (5/6)^k >= risk/100`, so the default 25% is two rolls and 50% is four.

`Rule` strategies read the live `TableView`, including the phase-two roll
counters and the last-roll flags, so they can react to doubles, hazards, and
the number of seats that have already banked. Add a variant to `Rule` to add a
new one; the batch simulator's reference path covers every rule through the
same differential test.

Aliases (`random`, `individual`, `shared`, `dynamic`, and short forms) and
`name:value` / `name=value` are accepted, and names are case-insensitive. A
chance that is an integer or a decimal above 1 is a percentage (`rand_1` is 1%,
`rand_62.5` is 62.5%); a decimal of 1 or less is a fraction (`rand_0.6` is
60%). Every `Param` range draws one value per game. The harness draws one per
seat for every strategy, so `shared_X` behaves exactly like `ind_X` there.

Reports use canonical labels built from the parsed values with every default
filled in, and every label parses back to the same strategy:

- `clinch`, `clinch_100`, and `clinch_100_0` all report as `clinch_100_0`.
- A hazard label names the largest whole-percent risk that needs the same
  number of rolls, so `hazard_80_17` through `hazard_80_30` all report as
  `hazard_80_30`, and the default `hazard` reports as `hazard_100_30`.
- A chance label is the shortest percentage that parses back to the same
  chance, and the shortest fraction when none does: `rand_0.6` reports as
  `rand_60`, `rand_0.625` as `rand_62.5`, and `rand_0.005` stays `rand_0.005`.

### Strategy benchmark

`--benchmark` tests one candidate per table: the candidate takes one seat and
the other three are `--baseline` seats, which default to `rand_50`. The
candidate rotates through all four seats, and every candidate is ranked by its
win share. Each rotation draws its own games from `--seed`, and every
candidate replays the same games for a given rotation so that candidates are
compared on the same dice. `--strategy-all` benchmarks the whole built-in roster.

```sh
./target/release/bank-simulation --benchmark --strategy cover_50 --games 10M
./target/release/bank-simulation --strategy-all --games 1M
./target/release/bank-simulation --strategy-all --games 1M --json
```

### Report

The live view and the final report show:

- Counts for every dice total from 2 through 12.
- p50, p95, and p99 shared-bank totals immediately before a bust.
- Games won by each unique strategy, including shared wins, and how many of
  those were outright.
- A win share per strategy and per seat. A game tied between `k` seats credits
  each of them `1/k`, so the shares of every game sum to exactly one win.
- Total rolls, total games, wallclock time, and throughput.
- The winner, chosen by per-seat win share so a strategy with more seats is not
  favored by seat count. Strategies tied on that share are reported as ties.

The interactive view is built with `ratatui` and `crossterm`. Press `q` to
leave, use the arrow keys or mouse wheel to select a strategy, and click a
strategy row to inspect its game wins. The final dashboard stays on screen until
you quit; the plain report is printed afterwards.

`--json` prints the same data as one object, including exact counts and seat
assignments. Each strategy reports `games_won`, `seat_wins` (winning seats,
counting shared wins in full), `outright_wins`, `wins_by_tie_size` (entry
`k - 1` counts wins shared by `k` seats), `win_share`, and `seat_win_share`.
The benchmark JSON reports `games_won`, `outright_wins`, `games`, and
`win_share` per candidate, plus `baseline_seat_win_share`, the fixed
reference a seat earns at an all-baseline table, averaged over its seats.
Because ties are split, that average is exactly one over the table size (25%
for the four-seat benchmark); single seats differ by position, which the
candidate's rotation through every seat averages out. Progress updates are
emitted after each batch; `--batch <n>`
controls the batch size, `--threads <n>` sizes the rayon pool, and `--seed <n>`
makes a run reproducible.

New policies can be added to the harness without changing the CLI by building a
`StrategySpec::from_policy(label, policy)` in code. The CLI parser recognizes
every `BankingPolicy` family, the built-in dynamic schedules, and the rule
strategies above.

Seats are fixed across games: the first `--strategy` goes to seat 0 and the
baseline fills the rest. Reorder the same strategies to measure positional
effects.

## Tournament

`cargo run --release --example tournament` runs a reproducible season and
playoff across the built-in rule roster. Every heat seats each strategy in
every seat equally often and varies who sits next to whom: heats of up to five
play every seating order, and larger heats play every rotation of several
shuffled orders. The top eight seeds play two semifinals and the final four play
for the championship, each over all 24 seating orders. Use `--heats`, `--games`, `--rounds`, `--seed`, and
`--heat` to resize the run. `--heat` must divide the roster evenly, and
`--heats` must be a multiple of the heats it takes to seat every strategy once
(8 heats of 4, or 4 heats of 8, for the 32-strategy roster).

```sh
cargo run --release --example tournament
cargo run --release --example tournament -- --heats 32 --games 500000 --heat 8
```

## Benchmarks

```sh
cargo bench --bench throughput
```

Criterion runs a 100k-game batch (3 players, 20 rounds) for the shared and
individual threshold baselines and reports elements per second. On the
development machine (Intel i7-8700K, 12 threads, release profile, no
`RUSTFLAGS`):

| Policy | Sequential | Parallel |
| --- | ---: | ---: |
| Shared threshold | 2.6M games/s | 20.2M games/s |
| Individual thresholds | 1.5M games/s | 11.8M games/s |

For 2-8 players the optimized paths are allocation-free per game, use a packed
dice lookup, a buffered xorshift64* RNG, const-generic player counts, and rayon
for the parallel batch. The sequential and parallel results are exactly
reproducible.

### SIMD and assembly

A safe SIMD prototype using the `wide` crate was differential-tested against the
scalar loop. It matched scores exactly but ran about 25% slower (48 ms versus
38 ms for 100k shared-policy games) on the default target. The game loop is
branchy and lane-divergent, and `wide` falls back to SSE2 unless AVX2 is enabled
globally. Hand-written assembly and `std::arch` intrinsics would require
`unsafe`, which this project does not use. The scalar loop remains the fastest
safe path.
