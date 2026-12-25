//! The simulation's only source of randomness.

use crate::fx::Fx;

/// SplitMix64. Small, fast, and its whole state is one hashable integer.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct Rng(u64);

impl Rng {
    pub const fn new(seed: u64) -> Rng {
        Rng(seed)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform in `0..limit`. The bias is below one part in 2^32.
    pub fn below(&mut self, limit: u32) -> u32 {
        (((self.next_u64() >> 32) * u64::from(limit)) >> 32) as u32
    }

    /// Uniform in `-limit..=limit`.
    pub fn spread(&mut self, limit: Fx) -> Fx {
        let raw = limit.raw();
        Fx::from_raw(self.below(2 * raw as u32 + 1) as i32 - raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fx::Fx;

    #[test]
    fn matches_the_published_splitmix64_sequence() {
        // Reference outputs for seed 1234567, from the SplitMix64 test vectors.
        let mut rng = Rng::new(1_234_567);
        assert_eq!(rng.next_u64(), 6_457_827_717_110_365_317);
        assert_eq!(rng.next_u64(), 3_203_168_211_198_807_973);
    }

    #[test]
    fn below_stays_in_range_and_reaches_every_value() {
        let mut rng = Rng::new(7);
        let mut seen = [0u32; 6];
        for _ in 0..6_000 {
            seen[rng.below(6) as usize] += 1;
        }
        assert!(seen.iter().all(|&n| (850..1_150).contains(&n)), "{seen:?}");
    }

    #[test]
    fn spread_is_centred_on_zero() {
        let mut rng = Rng::new(9);
        let limit = Fx::from_int(2);
        let mut sum = 0i64;
        for _ in 0..10_000 {
            let v = rng.spread(limit);
            assert!(v >= -limit && v <= limit);
            sum += i64::from(v.raw());
        }
        assert!((sum / 10_000).abs() < i64::from(Fx::from_cm(5).raw()));
    }
}
