//! Hashing of simulation state, identical on every platform.

use core::hash::{Hash, Hasher};
use serde::{Deserialize, Serialize};

/// Hashes anything that derives `Hash`, so a new state field is covered as
/// soon as it exists and cannot be forgotten.
pub fn state_hash<T: Hash + ?Sized>(state: &T) -> u64 {
    let mut hasher = StateHasher::default();
    state.hash(&mut hasher);
    hasher.finish()
}

/// Something that most states do not have. Without it nothing is hashed, unlike
/// with an `Option`, so replays from before it was added stay valid.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Added<T>(pub Option<T>);

impl<T: Hash> Hash for Added<T> {
    fn hash<H: Hasher>(&self, state: &mut H) {
        if let Some(value) = &self.0 {
            value.hash(state);
        }
    }
}

/// Something in the data that replays from before know nothing of. It is never
/// hashed itself, so whoever uses it puts it into the state as well.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
pub struct Unhashed<T>(pub T);

impl<T> Hash for Unhashed<T> {
    fn hash<H: Hasher>(&self, _: &mut H) {}
}

/// Every write is widened to 64 bits. Slices of integers reach `write` as raw
/// bytes, which is safe because WASM and all our native targets are
/// little-endian.
pub struct StateHasher(u64);

impl Default for StateHasher {
    fn default() -> Self {
        StateHasher(0xcbf2_9ce4_8422_2325)
    }
}

impl StateHasher {
    fn mix(&mut self, word: u64) {
        let h = (self.0 ^ word).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        self.0 = h ^ (h >> 32);
    }
}

impl Hasher for StateHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        let (chunks, rest) = bytes.as_chunks::<8>();
        for chunk in chunks {
            self.mix(u64::from_le_bytes(*chunk));
        }
        let mut tail = [0u8; 8];
        tail[..rest.len()].copy_from_slice(rest);
        self.mix(u64::from_le_bytes(tail));
    }

    fn write_u8(&mut self, v: u8) {
        self.mix(u64::from(v));
    }
    fn write_u16(&mut self, v: u16) {
        self.mix(u64::from(v));
    }
    fn write_u32(&mut self, v: u32) {
        self.mix(u64::from(v));
    }
    fn write_u64(&mut self, v: u64) {
        self.mix(v);
    }
    fn write_usize(&mut self, v: usize) {
        self.mix(v as u64);
    }
    fn write_i8(&mut self, v: i8) {
        self.mix(v as i64 as u64);
    }
    fn write_i16(&mut self, v: i16) {
        self.mix(v as i64 as u64);
    }
    fn write_i32(&mut self, v: i32) {
        self.mix(v as i64 as u64);
    }
    fn write_i64(&mut self, v: i64) {
        self.mix(v as u64);
    }
    fn write_isize(&mut self, v: isize) {
        self.mix(v as i64 as u64);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec;
    use alloc::vec::Vec;
    use core::hash::Hasher;

    #[test]
    fn pointer_sized_values_hash_like_u64_on_every_target() {
        // Vec lengths and enum tags go through write_usize and write_isize.
        // They must not depend on 32-bit WASM against 64-bit native.
        let mut a = StateHasher::default();
        a.write_usize(42);
        a.write_isize(-3);
        let mut b = StateHasher::default();
        b.write_u64(42);
        b.write_i64(-3);
        assert_eq!(a.finish(), b.finish());
    }

    #[test]
    fn known_value_pins_the_algorithm() {
        let state: (u32, Vec<i32>, Option<u8>) = (7, vec![1, -2, 3], Some(9));
        assert_eq!(state_hash(&state), 13_421_651_837_569_276_731);
    }

    #[test]
    fn an_added_field_counts_only_where_it_is_used() {
        let with = |added| state_hash(&(7u32, Added(added), 9u32));
        assert_eq!(with(None), state_hash(&(7u32, 9u32)));
        assert_ne!(with(Some(0u32)), with(None));
        assert_ne!(with(Some(0u32)), with(Some(1)));
    }

    #[test]
    fn an_unhashed_field_never_counts() {
        assert_eq!(
            state_hash(&(7u32, Unhashed(8u32), 9u32)),
            state_hash(&(7u32, 9u32))
        );
    }

    #[test]
    fn order_and_single_bits_matter() {
        assert_ne!(state_hash(&[1u32, 2]), state_hash(&[2u32, 1]));
        assert_ne!(state_hash(&[0u32, 0]), state_hash(&[0u32, 1]));
        assert_ne!(state_hash(&vec![0u8; 3]), state_hash(&vec![0u8; 4]));
    }
}
