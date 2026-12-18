use std::{hint::black_box, time::Instant};

fn percentile(sorted: &[u128], percent: usize) -> u128 {
    sorted[(sorted.len() * percent).div_ceil(100) - 1]
}

fn verify(input: &str, expected: Option<usize>) -> bool {
    match winq::plan(black_box(input)) {
        Ok(steps) => winq::notes::forecast(&steps).is_ok_and(|f| Some(f.notes.len()) == expected),
        Err(_) => expected.is_none(),
    }
}

fn main() {
    let rounds: usize = std::env::args()
        .nth(1)
        .map_or(100, |s| s.parse().unwrap_or(0));
    if !(30..=100000).contains(&rounds) {
        eprintln!("expected 30..100000 batches");
        std::process::exit(2);
    }
    const BATCH: usize = 1000;
    println!("case,iterations,failures,p50_ns,p95_ns");
    let mut failed = false;
    for (name, input, expected) in [
        ("save", "点击 500 320；输入 WinQ 7359；按键 Enter", Some(1)),
        ("scroll", "向下滚动；等待 800；向上滚动", Some(0)),
        ("reject", "点击 500 320；点击 -1 200", None),
    ] {
        let mut values = Vec::with_capacity(rounds);
        let mut errors = 0;
        for _ in 0..BATCH {
            black_box(verify(input, expected));
        }
        for _ in 0..rounds {
            let start = Instant::now();
            for _ in 0..BATCH {
                if !verify(input, expected) {
                    errors += 1;
                }
            }
            values.push(start.elapsed().as_nanos() / BATCH as u128);
        }
        values.sort_unstable();
        println!(
            "{name},{},{errors},{},{}",
            rounds * BATCH,
            percentile(&values, 50),
            percentile(&values, 95)
        );
        failed |= errors != 0;
    }
    if failed {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nearest_rank() {
        let values: Vec<_> = (1..=30).collect();
        assert_eq!(percentile(&values, 50), 15);
        assert_eq!(percentile(&values, 95), 29);
    }
    #[test]
    fn wrong_outcome_is_a_failure() {
        assert!(!verify("点击 500 320", None));
        assert!(!verify("点击 -1 0", Some(0)));
        assert!(!verify("向下滚动", Some(1)));
    }
}
