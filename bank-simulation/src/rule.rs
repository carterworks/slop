//! Table-relative banking rules evaluated on every decision.

use crate::fast::MAX_PLAYERS;
use crate::rules::{BankError, BankErrorCode};
use crate::sim::{Param, Rng, TableView};

/// A named banking rule evaluated against the live table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    /// Bank at every opportunity.
    Always,
    /// Never bank; the seat scores nothing for the game.
    Never,
    /// Bank only after another seat has banked this round.
    Timid,
    /// Bank only when every other seat has banked this round.
    Vulture,
    /// Play a normal threshold, then push for a bigger target when last.
    Solo {
        /// Threshold used once every other seat has banked.
        target: u64,
    },
    /// Bank only before anyone else has banked this round.
    Opener,
    /// Bank once a number of other seats have banked this round.
    Herd {
        /// Number of other seats that must bank first.
        count: u32,
    },
    /// Bank once the resulting score ties or beats the current leader.
    Cover,
    /// Bank at half the base when the next unbanked seat leads: it holds the
    /// table's highest score and is strictly ahead of the deciding seat.
    Pressure,
    /// Raise the target in proportion to the deficit behind the leader.
    CatchUp {
        /// Percentage of the deficit added to the base threshold.
        slope: u64,
        /// Upper bound on the computed threshold.
        cap: u64,
    },
    /// Bank at a lower threshold while holding the lead.
    Protect {
        /// Threshold used when the deciding seat is strictly ahead of every
        /// other seat.
        ahead: u64,
    },
    /// Play the base threshold, then cover the table in the final round.
    Clinch {
        /// Extra margin required when covering in the final round.
        margin: u64,
    },
    /// Chase the leader in the final round when the deficit is large.
    HailMary {
        /// Minimum deficit that triggers the final-round chase.
        deficit: u64,
    },
    /// Demand at least the per-round gain needed to catch the leader.
    Pace,
    /// Bank once the total beats the deciding seat's average round score.
    Average,
    /// Raise the threshold by a percentage of the base each round.
    RoundScale {
        /// Percentage of the base added per completed round.
        percent: u64,
    },
    /// Scale the threshold with the number of seats at the table; the base
    /// is the threshold for three players.
    PlayerScale,
    /// Scale the threshold with the deciding seat index.
    SeatScale {
        /// Percentage of the base added per seat index.
        percent: u64,
    },
    /// Bank after a target number of second-phase rolls.
    Hazard {
        /// Second-phase rolls the table must have taken this round.
        rolls: u32,
    },
    /// Bank on the decision after the bank has doubled.
    PostDouble,
    /// Bank only after at least one double this round.
    DoubleChase,
    /// Bank with a probability that ramps from `lo` to `hi`.
    Soft {
        /// Bank total at which the probability is zero.
        lo: u64,
        /// Bank total at which the probability is one.
        hi: u64,
    },
    /// Draw a fresh threshold from a range on every decision.
    RandomThreshold {
        /// Inclusive lower threshold.
        lo: u64,
        /// Inclusive upper threshold.
        hi: u64,
    },
    /// Lower the threshold after a bust, raise it after a losing round.
    Pavlov {
        /// Percentage of the current threshold changed each round.
        step: u64,
    },
    /// Move the threshold toward the bank total that won the last round; hold
    /// it when nobody banked.
    Bandit {
        /// Percentage of the gap closed each round.
        step: u64,
    },
    /// Copy the bank total that won the previous round, never below the base.
    CopyWinner,
    /// Offset the base by a fresh draw from the game RNG each round.
    RoundJitter {
        /// Maximum amount added or subtracted from the base.
        spread: u64,
    },
}

/// One seat's state for rules that learn from previous rounds.
#[derive(Debug)]
pub(crate) struct RuleMemory {
    /// Round of the last observation; zero before the first one.
    last_round: u32,
    start_scores: [u64; MAX_PLAYERS as usize],
    threshold: u64,
}

impl Default for RuleMemory {
    fn default() -> Self {
        Self {
            last_round: 0,
            start_scores: [0; MAX_PLAYERS as usize],
            threshold: 0,
        }
    }
}

impl RuleMemory {
    fn observe(&mut self, table: &TableView<'_>, base: u64, rule: Rule, rng: &mut Rng) {
        if table.round == self.last_round {
            return;
        }

        // Every seat answers in a round's first window, so this is that
        // window, and every bank so far this round was of the current total.
        let players = table.scores.len();
        let round_start = |seat: usize| {
            let score = table.scores[seat];
            if table.is_banked(seat as u8) {
                score.saturating_sub(table.total)
            } else {
                score
            }
        };
        if self.last_round == 0 {
            self.threshold = base.max(1);
        } else {
            let gain = |seat: usize| round_start(seat).saturating_sub(self.start_scores[seat]);
            let best = (0..players).map(gain).max().unwrap_or(0);
            let mine = gain(usize::from(table.seat));
            match rule {
                Rule::Pavlov { step } => {
                    let delta =
                        (self.threshold.saturating_mul(step) / 100).max(u64::from(step > 0));
                    if mine == 0 {
                        self.threshold = self.threshold.saturating_sub(delta);
                    } else if mine < best {
                        self.threshold = self.threshold.saturating_add(delta);
                    }
                }
                Rule::Bandit { step } if best > 0 => {
                    if best > self.threshold {
                        let delta = (best - self.threshold).saturating_mul(step) / 100;
                        self.threshold = self.threshold.saturating_add(delta);
                    } else if best < self.threshold {
                        let delta = (self.threshold - best).saturating_mul(step) / 100;
                        self.threshold = self.threshold.saturating_sub(delta);
                    }
                }
                Rule::CopyWinner if best > 0 => {
                    self.threshold = base.max(best);
                }
                _ => {}
            }
            self.threshold = self.threshold.max(1);
        }
        if let Rule::RoundJitter { spread } = rule {
            let offset = rng.range_inclusive(0, spread.saturating_mul(2));
            let threshold = if offset >= spread {
                base.saturating_add(offset - spread)
            } else {
                base.saturating_sub(spread - offset)
            };
            self.threshold = threshold.max(1);
        }
        self.last_round = table.round;
        for (seat, start) in self.start_scores[..players].iter_mut().enumerate() {
            *start = round_start(seat);
        }
    }
}

fn next_unbanked(table: &TableView<'_>) -> Option<u8> {
    let players = table.player_count;
    let mut index = table.seat;
    for _ in 0..players.saturating_sub(1) {
        index += 1;
        if index >= players {
            index = 0;
        }
        if !table.is_banked(index) {
            return Some(index);
        }
    }
    None
}

impl Rule {
    /// Checks that this rule's parameters are consistent with each other, with
    /// every `base` the game can draw, and with a table of `players` seats.
    pub(crate) fn validate(self, base: Param<u64>, players: u8) -> Result<(), BankError> {
        let others = u32::from(players).saturating_sub(1);
        match self {
            Self::Soft { lo, hi } if lo >= hi => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Soft strategy needs a low total below its high total.",
            )),
            Self::RandomThreshold { lo, hi } if lo > hi => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Random threshold needs a low total at or below its high total.",
            )),
            Self::Herd { count } if count == 0 || count > others => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                format!("A herd count must be between 1 and {others} for {players} players."),
            )),
            Self::CatchUp { cap, .. } if cap < base.max() => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Catch-up needs a cap at or above its base.",
            )),
            Self::Solo { target } if target < base.max() => Err(BankError::new(
                BankErrorCode::InvalidConfig,
                "Solo needs a target at or above its base.",
            )),
            _ => Ok(()),
        }
    }

    /// Decides without persistent state; test-only convenience.
    #[cfg(test)]
    fn decide(self, table: &TableView<'_>, base: u64, rng: &mut Rng) -> bool {
        self.decide_with_memory(table, base, rng, &mut RuleMemory::default())
    }

    /// Decides whether the deciding seat banks at this decision.
    pub(crate) fn decide_with_memory(
        self,
        table: &TableView<'_>,
        base: u64,
        rng: &mut Rng,
        memory: &mut RuleMemory,
    ) -> bool {
        match self {
            Self::Always => true,
            Self::Never => false,
            Self::Timid => table.banked != 0 && table.total >= base,
            Self::Vulture => {
                let last_unbanked = table.banked.count_ones() + 1 == u32::from(table.player_count);
                last_unbanked && table.total >= base
            }
            Self::Solo { target } => {
                let last_unbanked = table.banked.count_ones() + 1 == u32::from(table.player_count);
                let threshold = if last_unbanked { target } else { base };
                table.total >= threshold
            }
            Self::Opener => table.banked == 0 && table.total >= base,
            Self::Herd { count } => table.banked.count_ones() >= count && table.total >= base,
            Self::Cover => {
                table.seat_score().saturating_add(table.total)
                    >= table.highest_score().saturating_add(base)
            }
            Self::Pressure => {
                let pressing = next_unbanked(table).is_some_and(|next| {
                    let next_score = table.scores[usize::from(next)];
                    next_score == table.highest_score() && next_score > table.seat_score()
                });
                let threshold = if pressing { base / 2 } else { base };
                table.total >= threshold
            }
            Self::CatchUp { slope, cap } => {
                let deficit = table.highest_score().saturating_sub(table.seat_score());
                let target = base
                    .saturating_add(deficit.saturating_mul(slope) / 100)
                    .min(cap);
                table.total >= target
            }
            Self::Protect { ahead } => {
                let threshold = if table.seat_leads() { ahead } else { base };
                table.total >= threshold
            }
            Self::Clinch { margin } => {
                if table.round == table.rounds {
                    table.seat_score().saturating_add(table.total)
                        >= table.highest_score().saturating_add(margin)
                } else {
                    table.total >= base
                }
            }
            Self::HailMary { deficit } => {
                let gap = table.highest_score().saturating_sub(table.seat_score());
                if table.round == table.rounds && gap >= deficit {
                    table.total >= gap
                } else {
                    table.total >= base
                }
            }
            Self::Pace => {
                let remaining = u64::from(table.rounds.saturating_sub(table.round) + 1);
                let deficit = table.highest_score().saturating_sub(table.seat_score());
                let needed = deficit.div_ceil(remaining);
                table.total >= base.max(needed)
            }
            Self::Average => {
                let completed = table.round.saturating_sub(1);
                let mean = if completed == 0 {
                    0
                } else {
                    table.seat_score() / u64::from(completed)
                };
                table.total >= base.max(mean)
            }
            Self::RoundScale { percent } => {
                let step = base
                    .saturating_mul(percent)
                    .saturating_mul(u64::from(table.round.saturating_sub(1)))
                    / 100;
                table.total >= base.saturating_add(step)
            }
            Self::PlayerScale => {
                let threshold = base.saturating_mul(u64::from(table.player_count)) / 3;
                table.total >= threshold.max(1)
            }
            Self::SeatScale { percent } => {
                let step = base
                    .saturating_mul(percent)
                    .saturating_mul(u64::from(table.seat))
                    / 100;
                table.total >= base.saturating_add(step)
            }
            Self::Hazard { rolls } => table.second_phase_rolls >= rolls && table.total >= base,
            Self::PostDouble => table.last_was_double && table.total >= base,
            Self::DoubleChase => table.doubles_this_round > 0 && table.total >= base,
            Self::Soft { lo, hi } => {
                if table.total >= hi {
                    true
                } else if table.total <= lo {
                    false
                } else {
                    let chance = (table.total - lo) as f64 / (hi - lo) as f64;
                    rng.unit() < chance
                }
            }
            Self::RandomThreshold { lo, hi } => table.total >= rng.range_inclusive(lo, hi),
            Self::Pavlov { .. }
            | Self::Bandit { .. }
            | Self::CopyWinner
            | Self::RoundJitter { .. } => {
                memory.observe(table, base, self, rng);
                table.total >= memory.threshold
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn table<'a>(total: u64, seat: u8, banked: u64, scores: &'a [u64]) -> TableView<'a> {
        table_at(5, 10, total, seat, banked, scores)
    }

    fn table_at<'a>(
        round: u32,
        rounds: u32,
        total: u64,
        seat: u8,
        banked: u64,
        scores: &'a [u64],
    ) -> TableView<'a> {
        TableView {
            player_count: scores.len() as u8,
            round,
            rounds,
            total,
            seat,
            active: seat,
            second_phase_rolls: 0,
            last_was_double: false,
            doubles_this_round: 0,
            banked,
            scores,
        }
    }

    #[test]
    fn always_banks_every_opportunity() {
        let scores = [10, 20, 30];
        let table = table(80, 1, 0b101, &scores);

        assert!(Rule::Always.decide(&table, 0, &mut Rng::new(1)));
    }

    #[test]
    fn never_banks() {
        let scores = [10, 20, 30];
        let table = table(80, 1, 0b101, &scores);

        assert!(!Rule::Never.decide(&table, 0, &mut Rng::new(1)));
    }

    #[test]
    fn timid_waits_for_another_banker_and_a_floor() {
        let scores = [10, 20, 30];
        let nobody_banked = table(80, 1, 0, &scores);
        let someone_banked = table(80, 1, 0b001, &scores);
        let below_floor = table(40, 1, 0b001, &scores);

        assert!(!Rule::Timid.decide(&nobody_banked, 50, &mut Rng::new(1)));
        assert!(Rule::Timid.decide(&someone_banked, 50, &mut Rng::new(1)));
        assert!(!Rule::Timid.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn vulture_waits_for_the_last_seat() {
        let scores = [10, 20, 30];
        let one_left = table(80, 2, 0b011, &scores);
        let two_left = table(80, 2, 0b001, &scores);
        let below_floor = table(40, 2, 0b011, &scores);

        assert!(Rule::Vulture.decide(&one_left, 50, &mut Rng::new(1)));
        assert!(!Rule::Vulture.decide(&two_left, 50, &mut Rng::new(1)));
        assert!(!Rule::Vulture.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn solo_raises_the_target_when_last() {
        let scores = [10, 20, 30];
        let not_last = table(80, 2, 0b001, &scores);
        let last_below_target = table(80, 2, 0b011, &scores);
        let last_at_target = table(250, 2, 0b011, &scores);

        assert!(Rule::Solo { target: 200 }.decide(&not_last, 50, &mut Rng::new(1)));
        assert!(!Rule::Solo { target: 200 }.decide(&last_below_target, 50, &mut Rng::new(1)));
        assert!(Rule::Solo { target: 200 }.decide(&last_at_target, 50, &mut Rng::new(1)));
    }

    #[test]
    fn opener_banks_only_before_the_herd() {
        let scores = [10, 20, 30];
        let untouched = table(80, 2, 0, &scores);
        let someone_banked = table(80, 2, 0b001, &scores);
        let below_floor = table(40, 2, 0, &scores);

        assert!(Rule::Opener.decide(&untouched, 50, &mut Rng::new(1)));
        assert!(!Rule::Opener.decide(&someone_banked, 50, &mut Rng::new(1)));
        assert!(!Rule::Opener.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn herd_banks_after_the_configured_count() {
        let scores = [10, 20, 30];
        let two_banked = table(80, 2, 0b011, &scores);
        let one_banked = table(80, 2, 0b001, &scores);
        let below_floor = table(40, 2, 0b011, &scores);

        assert!(Rule::Herd { count: 2 }.decide(&two_banked, 50, &mut Rng::new(1)));
        assert!(!Rule::Herd { count: 2 }.decide(&one_banked, 50, &mut Rng::new(1)));
        assert!(!Rule::Herd { count: 2 }.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn cover_banks_when_the_total_reaches_the_leader() {
        let scores = [10, 20, 30];
        let covers = table(25, 0, 0, &scores);
        let needs_more = table(25, 0, 0, &scores);
        let leader_short = table(0, 2, 0, &scores);

        assert!(Rule::Cover.decide(&covers, 0, &mut Rng::new(1)));
        assert!(!Rule::Cover.decide(&needs_more, 20, &mut Rng::new(1)));
        assert!(!Rule::Cover.decide(&leader_short, 10, &mut Rng::new(1)));
    }

    #[test]
    fn leader_comparisons_survive_a_saturated_bank() {
        let scores = [10, u64::MAX, 30];
        let saturated = table_at(10, 10, u64::MAX, 0, 0, &scores);

        assert!(Rule::Cover.decide(&saturated, 5, &mut Rng::new(1)));
        assert!(Rule::Clinch { margin: 5 }.decide(&saturated, 5, &mut Rng::new(1)));
    }

    #[test]
    fn pressure_banks_earlier_when_the_leader_is_next() {
        let scores = [10, 50, 20];
        let pressing = table(30, 2, 0b001, &scores);
        let not_pressing = table(30, 2, 0b010, &scores);

        assert!(Rule::Pressure.decide(&pressing, 60, &mut Rng::new(1)));
        assert!(!Rule::Pressure.decide(&not_pressing, 60, &mut Rng::new(1)));
    }

    #[test]
    fn pressure_ignores_a_next_seat_tied_with_me() {
        let tied = [50, 50, 20];
        let opening = [0, 0, 0];

        assert!(!Rule::Pressure.decide(&table(30, 0, 0, &tied), 60, &mut Rng::new(1)));
        assert!(!Rule::Pressure.decide(&table(30, 0, 0, &opening), 60, &mut Rng::new(1)));
    }

    #[test]
    fn next_unbanked_ignores_the_deciding_seat() {
        let scores = [10, 50, 20];
        let last = table(30, 2, 0b011, &scores);

        assert_eq!(next_unbanked(&last), None);
    }

    #[test]
    fn catchup_scales_with_the_deficit() {
        let scores = [100, 10, 20];
        let behind = table(150, 1, 0, &scores);
        let short = table(130, 1, 0, &scores);
        let capped = table(120, 1, 0, &scores);

        let rule = Rule::CatchUp {
            slope: 100,
            cap: 1_000,
        };
        assert!(rule.decide(&behind, 50, &mut Rng::new(1)));
        assert!(!rule.decide(&short, 50, &mut Rng::new(1)));

        let capped_rule = Rule::CatchUp {
            slope: 100,
            cap: 100,
        };
        assert!(capped_rule.decide(&capped, 50, &mut Rng::new(1)));
    }

    #[test]
    fn protect_banks_earlier_while_ahead() {
        let scores = [50, 10, 20];
        let leading = table(0, 0, 0, &scores);
        let behind = table(40, 1, 0, &scores);

        assert!(Rule::Protect { ahead: 0 }.decide(&leading, 50, &mut Rng::new(1)));
        assert!(!Rule::Protect { ahead: 0 }.decide(&behind, 50, &mut Rng::new(1)));
    }

    #[test]
    fn protect_treats_a_tie_as_not_leading() {
        let tied = [50, 50, 20];
        let opening = [0, 0, 0];

        assert!(!Rule::Protect { ahead: 0 }.decide(&table(40, 0, 0, &tied), 50, &mut Rng::new(1)));
        assert!(!Rule::Protect { ahead: 0 }.decide(
            &table(40, 0, 0, &opening),
            50,
            &mut Rng::new(1)
        ));
    }

    #[test]
    fn clinch_covers_the_table_in_the_final_round() {
        let scores = [50, 10, 20];
        let final_covers = table_at(10, 10, 40, 1, 0, &scores);
        let final_short = table_at(10, 10, 30, 1, 0, &scores);
        let earlier = table_at(9, 10, 40, 1, 0, &scores);

        assert!(Rule::Clinch { margin: 0 }.decide(&final_covers, 50, &mut Rng::new(1)));
        assert!(!Rule::Clinch { margin: 0 }.decide(&final_short, 50, &mut Rng::new(1)));
        assert!(!Rule::Clinch { margin: 0 }.decide(&earlier, 50, &mut Rng::new(1)));
    }

    #[test]
    fn hail_mary_chases_a_large_final_round_deficit() {
        let scores = [100, 10, 20];
        let final_covers = table_at(10, 10, 90, 1, 0, &scores);
        let final_short = table_at(10, 10, 80, 1, 0, &scores);
        let not_final = table_at(9, 10, 90, 1, 0, &scores);

        assert!(Rule::HailMary { deficit: 50 }.decide(&final_covers, 50, &mut Rng::new(1)));
        assert!(!Rule::HailMary { deficit: 50 }.decide(&final_short, 50, &mut Rng::new(1)));
        assert!(Rule::HailMary { deficit: 50 }.decide(&not_final, 50, &mut Rng::new(1)));
    }

    #[test]
    fn pace_requires_the_needed_per_round_gain() {
        let scores = [400, 10, 20];
        let on_pace = table_at(6, 10, 80, 1, 0, &scores);
        let behind_pace = table_at(6, 10, 70, 1, 0, &scores);

        assert!(Rule::Pace.decide(&on_pace, 50, &mut Rng::new(1)));
        assert!(!Rule::Pace.decide(&behind_pace, 50, &mut Rng::new(1)));
    }

    #[test]
    fn average_rejects_below_average_rounds() {
        let scores = [200, 0, 0];
        let at_average = table(50, 0, 0, &scores);
        let below_average = table(45, 0, 0, &scores);
        let first_round = table_at(1, 10, 40, 0, 0, &scores);

        assert!(Rule::Average.decide(&at_average, 40, &mut Rng::new(1)));
        assert!(!Rule::Average.decide(&below_average, 40, &mut Rng::new(1)));
        assert!(Rule::Average.decide(&first_round, 40, &mut Rng::new(1)));
    }

    #[test]
    fn round_scale_raises_the_bar_over_time() {
        let scores = [0, 0, 0];
        let late = table_at(5, 10, 140, 0, 0, &scores);
        let late_short = table_at(5, 10, 130, 0, 0, &scores);
        let early = table_at(1, 10, 100, 0, 0, &scores);

        assert!(Rule::RoundScale { percent: 10 }.decide(&late, 100, &mut Rng::new(1)));
        assert!(!Rule::RoundScale { percent: 10 }.decide(&late_short, 100, &mut Rng::new(1)));
        assert!(Rule::RoundScale { percent: 10 }.decide(&early, 100, &mut Rng::new(1)));
    }

    #[test]
    fn player_scale_normalizes_by_table_size() {
        let six = [0; 6];
        let two = [0; 2];
        let on_six = table(200, 0, 0, &six);
        let short_six = table(199, 0, 0, &six);
        let on_two = table(66, 0, 0, &two);

        assert!(Rule::PlayerScale.decide(&on_six, 100, &mut Rng::new(1)));
        assert!(!Rule::PlayerScale.decide(&short_six, 100, &mut Rng::new(1)));
        assert!(Rule::PlayerScale.decide(&on_two, 100, &mut Rng::new(1)));
    }

    #[test]
    fn seat_scale_raises_the_bar_later_in_the_order() {
        let scores = [0, 0, 0, 0];
        let last_seat = table(130, 3, 0, &scores);
        let last_short = table(129, 3, 0, &scores);
        let first_seat = table(100, 0, 0, &scores);

        assert!(Rule::SeatScale { percent: 10 }.decide(&last_seat, 100, &mut Rng::new(1)));
        assert!(!Rule::SeatScale { percent: 10 }.decide(&last_short, 100, &mut Rng::new(1)));
        assert!(Rule::SeatScale { percent: 10 }.decide(&first_seat, 100, &mut Rng::new(1)));
    }

    #[test]
    fn hazard_banks_after_the_target_table_roll_count() {
        let scores = [0, 0, 0];
        let mut ready = table(80, 0, 0, &scores);
        ready.second_phase_rolls = 3;
        let mut early = table(80, 0, 0, &scores);
        early.second_phase_rolls = 2;
        let mut below_floor = table(40, 0, 0, &scores);
        below_floor.second_phase_rolls = 3;

        assert!(Rule::Hazard { rolls: 3 }.decide(&ready, 50, &mut Rng::new(1)));
        assert!(!Rule::Hazard { rolls: 3 }.decide(&early, 50, &mut Rng::new(1)));
        assert!(!Rule::Hazard { rolls: 3 }.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn post_double_banks_after_the_bank_doubles() {
        let scores = [0, 0, 0];
        let mut doubled = table(80, 0, 0, &scores);
        doubled.last_was_double = true;
        let not_doubled = table(80, 0, 0, &scores);
        let mut below_floor = table(40, 0, 0, &scores);
        below_floor.last_was_double = true;

        assert!(Rule::PostDouble.decide(&doubled, 50, &mut Rng::new(1)));
        assert!(!Rule::PostDouble.decide(&not_doubled, 50, &mut Rng::new(1)));
        assert!(!Rule::PostDouble.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn double_chase_waits_for_a_double() {
        let scores = [0, 0, 0];
        let mut doubled = table(80, 0, 0, &scores);
        doubled.doubles_this_round = 1;
        let no_double = table(80, 0, 0, &scores);
        let mut below_floor = table(40, 0, 0, &scores);
        below_floor.doubles_this_round = 1;

        assert!(Rule::DoubleChase.decide(&doubled, 50, &mut Rng::new(1)));
        assert!(!Rule::DoubleChase.decide(&no_double, 50, &mut Rng::new(1)));
        assert!(!Rule::DoubleChase.decide(&below_floor, 50, &mut Rng::new(1)));
    }

    #[test]
    fn soft_threshold_is_certain_at_the_edges() {
        let scores = [0, 0, 0];
        let below = table(40, 0, 0, &scores);
        let above = table(150, 0, 0, &scores);

        let rule = Rule::Soft { lo: 50, hi: 150 };
        assert!(!rule.decide(&below, 0, &mut Rng::new(1)));
        assert!(rule.decide(&above, 0, &mut Rng::new(1)));
    }

    #[test]
    fn random_threshold_draws_between_the_bounds() {
        let scores = [0, 0, 0];
        let at_threshold = table(100, 0, 0, &scores);
        let below_threshold = table(99, 0, 0, &scores);

        let rule = Rule::RandomThreshold { lo: 100, hi: 100 };
        assert!(rule.decide(&at_threshold, 0, &mut Rng::new(1)));
        assert!(!rule.decide(&below_threshold, 0, &mut Rng::new(1)));
    }

    #[test]
    fn pavlov_lowers_after_a_bust_and_raises_after_a_loss() {
        let rule = Rule::Pavlov { step: 50 };
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let start = [100, 100, 100];
        let busted = [100, 200, 200];
        let lost = [150, 300, 300];

        let first = table_at(1, 10, 0, 0, 0, &start);
        assert!(!rule.decide_with_memory(&first, 100, &mut rng, &mut memory));

        let next = table_at(2, 10, 60, 0, 0, &busted);
        assert!(rule.decide_with_memory(&next, 100, &mut rng, &mut memory));

        let behind = table_at(3, 10, 70, 0, 0, &lost);
        assert!(!rule.decide_with_memory(&behind, 100, &mut rng, &mut memory));
        let caught_up = table_at(3, 10, 80, 0, 0, &lost);
        assert!(rule.decide_with_memory(&caught_up, 100, &mut rng, &mut memory));
    }

    #[test]
    fn pavlov_keeps_adapting_small_thresholds() {
        let rule = Rule::Pavlov { step: 10 };
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let scores = [0, 0, 0];

        assert!(!rule.decide_with_memory(
            &table_at(1, 10, 4, 0, 0, &scores),
            5,
            &mut rng,
            &mut memory
        ));
        assert!(rule.decide_with_memory(
            &table_at(2, 10, 4, 0, 0, &scores),
            5,
            &mut rng,
            &mut memory
        ));
    }

    #[test]
    fn bandit_moves_toward_the_round_winner() {
        let rule = Rule::Bandit { step: 50 };
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let start = [0, 0, 0];
        let winner_gain = [0, 100, 100];

        let first = table_at(1, 10, 0, 0, 0, &start);
        assert!(!rule.decide_with_memory(&first, 50, &mut rng, &mut memory));

        let below = table_at(2, 10, 74, 0, 0, &winner_gain);
        assert!(!rule.decide_with_memory(&below, 50, &mut rng, &mut memory));
        let at_threshold = table_at(2, 10, 75, 0, 0, &winner_gain);
        assert!(rule.decide_with_memory(&at_threshold, 50, &mut rng, &mut memory));
    }

    #[test]
    fn bandit_holds_its_threshold_when_every_seat_busts() {
        let rule = Rule::Bandit { step: 50 };
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let scores = [0, 0, 0];

        rule.decide_with_memory(
            &table_at(1, 10, 0, 0, 0, &scores),
            100,
            &mut rng,
            &mut memory,
        );
        let busted = table_at(2, 10, 99, 0, 0, &scores);
        assert!(!rule.decide_with_memory(&busted, 100, &mut rng, &mut memory));
    }

    #[test]
    fn copy_winner_sets_the_threshold_to_the_winning_gain() {
        let rule = Rule::CopyWinner;
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let start = [0, 0, 0];
        let winner_gain = [0, 120, 80];

        let first = table_at(1, 10, 0, 0, 0, &start);
        assert!(!rule.decide_with_memory(&first, 50, &mut rng, &mut memory));

        let below = table_at(2, 10, 119, 0, 0, &winner_gain);
        assert!(!rule.decide_with_memory(&below, 50, &mut rng, &mut memory));
        let at_threshold = table_at(2, 10, 120, 0, 0, &winner_gain);
        assert!(rule.decide_with_memory(&at_threshold, 50, &mut rng, &mut memory));
    }

    #[test]
    fn copy_winner_never_drops_below_a_large_base() {
        let rule = Rule::CopyWinner;
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);
        let base = 2_000_000;

        let start = [0, 0, 0];
        rule.decide_with_memory(
            &table_at(1, 10, 0, 0, 0, &start),
            base,
            &mut rng,
            &mut memory,
        );
        let small_win = [0, 120, 0];
        rule.decide_with_memory(
            &table_at(2, 10, 0, 0, 0, &small_win),
            base,
            &mut rng,
            &mut memory,
        );

        assert_eq!(memory.threshold, base);
    }

    #[test]
    fn the_last_seat_learns_from_round_start_scores_after_an_earlier_bank() {
        let rule = Rule::CopyWinner;
        let mut memory = RuleMemory::default();
        let mut rng = Rng::new(1);

        let opening = [0, 0, 0];
        rule.decide_with_memory(
            &table_at(1, 10, 0, 2, 0, &opening),
            50,
            &mut rng,
            &mut memory,
        );

        let seat_zero_banked = [600, 40, 0];
        let second = table_at(2, 10, 500, 2, 0b001, &seat_zero_banked);
        rule.decide_with_memory(&second, 50, &mut rng, &mut memory);
        assert_eq!(memory.threshold, 100);

        let third = table_at(3, 10, 0, 2, 0, &seat_zero_banked);
        rule.decide_with_memory(&third, 50, &mut rng, &mut memory);
        assert_eq!(memory.threshold, 500);
    }

    #[test]
    fn round_jitter_draws_a_fresh_threshold_for_each_game() {
        let rule = Rule::RoundJitter { spread: 50 };
        let scores = [0, 0, 0];
        let thresholds: std::collections::BTreeSet<u64> = (1..=20)
            .map(|seed| {
                let mut memory = RuleMemory::default();
                let mut rng = Rng::new(seed);
                (0..=200)
                    .find(|&total| {
                        let table = table_at(1, 10, total, 0, 0, &scores);
                        rule.decide_with_memory(&table, 100, &mut rng, &mut memory)
                    })
                    .expect("banks by the top of the spread")
            })
            .collect();

        assert!(thresholds.len() > 1, "{thresholds:?}");
        assert!(
            thresholds
                .iter()
                .all(|threshold| (50..=150).contains(threshold))
        );
    }

    #[test]
    fn round_jitter_with_zero_spread_uses_the_base() {
        let scores = [0, 0, 0];
        let at_threshold = table(100, 0, 0, &scores);
        let below_threshold = table(99, 0, 0, &scores);

        let rule = Rule::RoundJitter { spread: 0 };
        assert!(rule.decide(&at_threshold, 100, &mut Rng::new(1)));
        assert!(!rule.decide(&below_threshold, 100, &mut Rng::new(1)));
    }
}
