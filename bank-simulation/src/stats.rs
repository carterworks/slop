//! Aggregate statistics over a finished batch.

use std::iter::Sum;
use std::ops::AddAssign;

use crate::sim::SimOutcome;

/// Wins counted by how many seats shared each one.
///
/// Tied top scorers share the win, so a win shared by `k` seats credits each
/// of them `1 / k`. Counts stay integers so that totals are exact and do not
/// depend on how games were grouped across threads or batches; convert with
/// [`WinTally::credit`] only when reporting.
///
/// # Examples
///
/// ```
/// use bank::WinTally;
///
/// let mut tally = WinTally::new(4);
/// tally.record(1);
/// tally.record(4);
///
/// assert_eq!(tally.total(), 2);
/// assert_eq!(tally.outright(), 1);
/// assert_eq!(tally.credit(), 1.25);
/// ```
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WinTally {
    by_tie_size: Vec<u64>,
}

impl WinTally {
    /// Creates an empty tally for tables of up to `players` seats.
    pub fn new(players: usize) -> Self {
        Self {
            by_tie_size: vec![0; players],
        }
    }

    /// Records one win shared by `tie_size` seats, counting this one.
    ///
    /// # Panics
    ///
    /// Panics when `tie_size` is zero or larger than the table size passed to
    /// [`WinTally::new`].
    #[inline]
    pub fn record(&mut self, tie_size: usize) {
        self.by_tie_size[tie_size - 1] += 1;
    }

    /// Win counts where index `k - 1` holds the wins shared by `k` seats.
    pub fn by_tie_size(&self) -> &[u64] {
        &self.by_tie_size
    }

    /// Wins, counting every shared win in full.
    pub fn total(&self) -> u64 {
        self.by_tie_size.iter().sum()
    }

    /// Wins that no other seat shared.
    pub fn outright(&self) -> u64 {
        self.by_tie_size.first().copied().unwrap_or(0)
    }

    /// Games' worth of wins after splitting every tie evenly.
    pub fn credit(&self) -> f64 {
        self.by_tie_size
            .iter()
            .zip(1u32..)
            .map(|(&count, tie_size)| count as f64 / f64::from(tie_size))
            .sum()
    }

    /// [`WinTally::credit`] as a fraction of `games`, or 0 for no games.
    pub fn share(&self, games: u64) -> f64 {
        if games == 0 {
            0.0
        } else {
            self.credit() / games as f64
        }
    }
}

impl AddAssign<&WinTally> for WinTally {
    fn add_assign(&mut self, other: &WinTally) {
        if self.by_tie_size.len() < other.by_tie_size.len() {
            self.by_tie_size.resize(other.by_tie_size.len(), 0);
        }
        for (to, from) in self.by_tie_size.iter_mut().zip(&other.by_tie_size) {
            *to += from;
        }
    }
}

impl<'a> Sum<&'a WinTally> for WinTally {
    fn sum<I: Iterator<Item = &'a WinTally>>(tallies: I) -> Self {
        tallies.fold(Self::default(), |mut sum, tally| {
            sum += tally;
            sum
        })
    }
}

/// Records each set bit of a per-game winner mask in that seat's tally.
fn record_winners(tallies: &mut [WinTally], mask: u64) {
    let tie_size = mask.count_ones() as usize;
    let mut remaining = mask;
    while remaining != 0 {
        tallies[remaining.trailing_zeros() as usize].record(tie_size);
        remaining &= remaining - 1;
    }
}

/// Per-player aggregate statistics for a completed batch.
#[derive(Debug, Clone, PartialEq)]
pub struct Summary {
    /// Number of games summarized.
    pub games: u64,
    /// Number of players per game.
    pub players: u8,
    /// Total rolls across every game.
    pub rolls: u64,
    /// Average rolls per game.
    pub rolls_per_game: f64,
    /// Games won by each player, counting every shared win in full.
    pub win_counts: Vec<u64>,
    /// Share of all wins per player, with ties split evenly between the tied
    /// players, so the shares sum to 1 whenever `games > 0`.
    pub win_shares: Vec<f64>,
    /// Mean final score per player.
    pub mean_scores: Vec<f64>,
    /// Median final score per player.
    pub median_scores: Vec<u64>,
    /// 95th-percentile final score per player.
    pub p95_scores: Vec<u64>,
    /// Highest final score per player.
    pub max_scores: Vec<u64>,
}

/// Computes [`Summary`] from a completed [`SimOutcome`].
pub fn summarize(outcome: &SimOutcome) -> Summary {
    let games = outcome.games as usize;
    let players = usize::from(outcome.players);

    let mut tallies = vec![WinTally::new(players); players];
    for &mask in &outcome.winners {
        record_winners(&mut tallies, mask);
    }

    let mut columns = vec![Vec::with_capacity(games); players];
    let mut sums = vec![0u128; players];
    let mut max_scores = vec![0u64; players];

    for game in 0..games {
        let row = outcome.scores_of(game);
        for (player, &score) in row.iter().enumerate() {
            columns[player].push(score);
            sums[player] += u128::from(score);
            max_scores[player] = max_scores[player].max(score);
        }
    }

    let mut mean_scores = vec![0.0; players];
    let mut median_scores = vec![0; players];
    let mut p95_scores = vec![0; players];

    for player in 0..players {
        let column = &mut columns[player];
        mean_scores[player] = if games == 0 {
            0.0
        } else {
            sums[player] as f64 / games as f64
        };
        median_scores[player] = quantile(column, 0.5);
        p95_scores[player] = quantile(column, 0.95);
    }

    let win_counts = tallies.iter().map(WinTally::total).collect();
    let win_shares = tallies
        .iter()
        .map(|tally| tally.share(outcome.games))
        .collect();

    Summary {
        games: outcome.games,
        players: outcome.players,
        rolls: outcome.rolls,
        rolls_per_game: if outcome.games == 0 {
            0.0
        } else {
            outcome.rolls as f64 / outcome.games as f64
        },
        win_counts,
        win_shares,
        mean_scores,
        median_scores,
        p95_scores,
        max_scores,
    }
}

fn quantile(values: &mut [u64], q: f64) -> u64 {
    if values.is_empty() {
        return 0;
    }
    let index = (((values.len() - 1) as f64) * q).round() as usize;
    *values.select_nth_unstable(index).1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outcome(players: u8, winners: Vec<u64>) -> SimOutcome {
        SimOutcome {
            games: winners.len() as u64,
            players,
            scores: vec![0; winners.len() * usize::from(players)],
            winners,
            rolls: 0,
        }
    }

    #[test]
    fn a_full_table_tie_gives_each_seat_an_equal_share() {
        let summary = summarize(&outcome(4, vec![0b1111; 10]));

        assert_eq!(summary.win_counts, vec![10; 4]);
        assert_eq!(summary.win_shares, vec![0.25; 4]);
    }

    #[test]
    fn ties_split_one_win_per_game() {
        let summary = summarize(&outcome(3, vec![0b001, 0b011, 0b111]));

        assert_eq!(summary.win_counts, vec![3, 2, 1]);
        let expected = [
            (1.0 + 1.0 / 2.0 + 1.0 / 3.0) / 3.0,
            (1.0 / 2.0 + 1.0 / 3.0) / 3.0,
            (1.0 / 3.0) / 3.0,
        ];
        for (share, expected) in summary.win_shares.iter().zip(expected) {
            assert!((share - expected).abs() < 1e-12, "{share} != {expected}");
        }
        assert!((summary.win_shares.iter().sum::<f64>() - 1.0).abs() < 1e-12);
    }

    #[test]
    fn tallies_split_credit_by_tie_size() {
        let mut tally = WinTally::new(4);
        tally.record(1);
        tally.record(2);
        tally.record(4);
        tally.record(4);

        assert_eq!(tally.by_tie_size(), &[1, 1, 0, 2]);
        assert_eq!(tally.total(), 4);
        assert_eq!(tally.outright(), 1);
        assert_eq!(tally.credit(), 2.0);
        assert_eq!(tally.share(4), 0.5);
        assert_eq!(WinTally::new(4).share(0), 0.0);
    }

    #[test]
    fn tallies_of_different_table_sizes_add() {
        let mut small = WinTally::new(2);
        small.record(2);
        let mut large = WinTally::new(3);
        large.record(3);

        small += &large;
        assert_eq!(small.by_tie_size(), &[0, 1, 1]);
        assert_eq!(
            [small, large].iter().sum::<WinTally>().by_tie_size(),
            &[0, 1, 2]
        );
    }
}
