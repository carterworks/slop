//! Curated roster of built-in strategies for tournaments and benchmarks.

/// Every strategy name in the standard tournament and benchmark roster.
pub const ALL_STRATEGIES: &[&str] = &[
    "always",
    "never",
    "timid",
    "timid_75",
    "vulture",
    "solo_100_250",
    "opener_75",
    "herd_2_75",
    "cover_50",
    "pressure_100",
    "catchup_80_100_1000",
    "protect_100_0",
    "clinch_100_0",
    "hailmary_100_200",
    "pace_80",
    "average_80",
    "roundscale_80_10",
    "playerscale_80",
    "seatscale_80_10",
    "hazard_80_25",
    "turns_3_80",
    "postdouble_80",
    "doublechase_80",
    "soft_60_140",
    "randomthr_60_140",
    "jitter_80_20",
    "pavlov_100_10",
    "bandit_100_10",
    "copywinner_100",
    "rand_50",
    "ind_100",
    "dyn_behind_100",
];

#[cfg(test)]
mod tests {
    use super::ALL_STRATEGIES;
    use crate::harness::StrategySpec;

    #[test]
    fn every_roster_name_parses() {
        for name in ALL_STRATEGIES {
            StrategySpec::parse(name).unwrap_or_else(|error| panic!("{name}: {error}"));
        }
    }
}
