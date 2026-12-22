use std::hint::black_box;
use std::time::Duration;

use bank::sim::{BankingPolicy, SimConfig, simulate, simulate_parallel, simulate_reference};
use criterion::{Criterion, Throughput, criterion_group, criterion_main};

const GAMES: u64 = 100_000;

fn shared(games: u64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::shared_threshold(100),
        seed: 42,
    }
}

fn individual(games: u64) -> SimConfig {
    SimConfig {
        games,
        players: 3,
        rounds: 20,
        policy: BankingPolicy::individual_thresholds(50, 200),
        seed: 42,
    }
}

fn bench_group(
    c: &mut Criterion,
    name: &str,
    config: SimConfig,
    run: fn(&SimConfig) -> Result<bank::SimOutcome, bank::BankError>,
) {
    let mut group = c.benchmark_group(name);
    group.sample_size(20);
    group.measurement_time(Duration::from_secs(3));
    group.throughput(Throughput::Elements(GAMES));
    group.bench_function("100k", |b| {
        b.iter(|| black_box(run(black_box(&config)).expect("valid config")));
    });
    group.finish();
}

fn batch(c: &mut Criterion) {
    bench_group(c, "shared_ref", shared(GAMES), simulate_reference);
    bench_group(c, "shared_seq", shared(GAMES), simulate);
    bench_group(c, "shared_par", shared(GAMES), simulate_parallel);
    bench_group(c, "individual_ref", individual(GAMES), simulate_reference);
    bench_group(c, "individual_seq", individual(GAMES), simulate);
    bench_group(c, "individual_par", individual(GAMES), simulate_parallel);
}

criterion_group!(benches, batch);
criterion_main!(benches);
