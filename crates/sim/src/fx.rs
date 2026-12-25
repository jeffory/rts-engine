//! Fixed-point numbers and vectors. One unit is one metre.

use core::ops::{Add, AddAssign, Div, Mul, Neg, Sub, SubAssign};

const FRAC_BITS: u32 = 16;
const SCALE: i64 = 1 << FRAC_BITS;

/// Signed 16.16 fixed-point number.
///
/// Multiplication and division round towards zero. An arithmetic shift would
/// round towards minus infinity and give units heading west or north a tiny
/// but systematic advantage.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Debug)]
pub struct Fx(i32);

impl Fx {
    pub const ZERO: Fx = Fx(0);
    pub const MAX: Fx = Fx(i32::MAX);
    pub const MIN: Fx = Fx(i32::MIN);

    pub const fn from_raw(raw: i32) -> Fx {
        Fx(raw)
    }

    pub const fn raw(self) -> i32 {
        self.0
    }

    pub const fn from_int(value: i32) -> Fx {
        Fx(value << FRAC_BITS)
    }

    /// Saturates, because centimetre values arrive from outside the simulation.
    pub fn from_cm(cm: i32) -> Fx {
        Fx::saturate(i64::from(cm) * SCALE / 100)
    }

    /// Rounds to the nearest centimetre.
    pub fn to_cm(self) -> i32 {
        let scaled = i64::from(self.0) * 100;
        let half = if scaled < 0 { -SCALE / 2 } else { SCALE / 2 };
        ((scaled + half) / SCALE) as i32
    }

    fn saturate(raw: i64) -> Fx {
        Fx(raw.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32)
    }

    fn checked(raw: i64) -> Fx {
        Fx(i32::try_from(raw).expect("fixed-point overflow"))
    }
}

impl Add for Fx {
    type Output = Fx;
    fn add(self, rhs: Fx) -> Fx {
        Fx(self.0 + rhs.0)
    }
}

impl AddAssign for Fx {
    fn add_assign(&mut self, rhs: Fx) {
        *self = *self + rhs;
    }
}

impl Sub for Fx {
    type Output = Fx;
    fn sub(self, rhs: Fx) -> Fx {
        Fx(self.0 - rhs.0)
    }
}

impl SubAssign for Fx {
    fn sub_assign(&mut self, rhs: Fx) {
        *self = *self - rhs;
    }
}

impl Neg for Fx {
    type Output = Fx;
    fn neg(self) -> Fx {
        Fx(-self.0)
    }
}

impl Mul for Fx {
    type Output = Fx;
    fn mul(self, rhs: Fx) -> Fx {
        Fx::checked(i64::from(self.0) * i64::from(rhs.0) / SCALE)
    }
}

impl Div for Fx {
    type Output = Fx;
    fn div(self, rhs: Fx) -> Fx {
        Fx::checked(i64::from(self.0) * SCALE / i64::from(rhs.0))
    }
}

/// A position or direction on the ground plane.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Default, Debug)]
pub struct Vec2 {
    pub x: Fx,
    pub z: Fx,
}

impl Vec2 {
    pub const ZERO: Vec2 = Vec2 {
        x: Fx::ZERO,
        z: Fx::ZERO,
    };

    pub const fn new(x: Fx, z: Fx) -> Vec2 {
        Vec2 { x, z }
    }

    pub fn from_cm([x, z]: [i32; 2]) -> Vec2 {
        Vec2::new(Fx::from_cm(x), Fx::from_cm(z))
    }

    pub fn to_cm(self) -> [i32; 2] {
        [self.x.to_cm(), self.z.to_cm()]
    }

    pub fn length(self) -> Fx {
        let (x, z) = (i64::from(self.x.0), i64::from(self.z.0));
        let squared = (x * x) as u64 + (z * z) as u64;
        Fx::checked(squared.isqrt() as i64)
    }

    /// Same direction, given length. The zero vector stays zero.
    pub fn with_length(self, length: Fx) -> Vec2 {
        let current = i64::from(self.length().0);
        if current == 0 {
            return Vec2::ZERO;
        }
        let scale = |v: Fx| Fx::checked(i64::from(v.0) * i64::from(length.0) / current);
        Vec2::new(scale(self.x), scale(self.z))
    }
}

impl Add for Vec2 {
    type Output = Vec2;
    fn add(self, rhs: Vec2) -> Vec2 {
        Vec2::new(self.x + rhs.x, self.z + rhs.z)
    }
}

impl AddAssign for Vec2 {
    fn add_assign(&mut self, rhs: Vec2) {
        *self = *self + rhs;
    }
}

impl Sub for Vec2 {
    type Output = Vec2;
    fn sub(self, rhs: Vec2) -> Vec2 {
        Vec2::new(self.x - rhs.x, self.z - rhs.z)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_centimetres_exactly_enough_to_round_trip() {
        for cm in [-25_600, -1, 0, 1, 99, 100, 12_345, 25_600] {
            assert_eq!(Fx::from_cm(cm).to_cm(), cm);
        }
    }

    #[test]
    fn from_cm_saturates_instead_of_overflowing_on_hostile_input() {
        assert_eq!(Fx::from_cm(i32::MAX), Fx::MAX);
        assert_eq!(Fx::from_cm(i32::MIN), Fx::MIN);
    }

    #[test]
    fn multiplies_and_divides() {
        assert_eq!(Fx::from_cm(250) * Fx::from_int(4), Fx::from_int(10));
        assert_eq!(Fx::from_int(10) / Fx::from_int(4), Fx::from_cm(250));
    }

    #[test]
    fn rounding_is_symmetric_so_neither_side_of_the_map_is_favoured() {
        let tiny = Fx::from_raw(3);
        let third = Fx::from_int(1) / Fx::from_int(3);
        assert_eq!(tiny * third, -(-tiny * third));
        assert_eq!(tiny / Fx::from_int(2), -(-tiny / Fx::from_int(2)));
    }

    #[test]
    fn vector_length_covers_the_whole_map_diagonal() {
        let v = Vec2::from_cm([25_600, 25_600]);
        assert_eq!(v.length().to_cm(), 36_204); // 256 m times root two
        assert_eq!(Vec2::from_cm([300, -400]).length(), Fx::from_int(5));
        assert_eq!(Vec2::ZERO.length(), Fx::ZERO);
    }

    #[test]
    fn with_length_keeps_direction() {
        let v = Vec2::from_cm([300, -400]).with_length(Fx::from_int(10));
        assert_eq!(v.to_cm(), [600, -800]);
    }

    #[test]
    fn with_length_of_zero_vector_is_zero() {
        assert_eq!(Vec2::ZERO.with_length(Fx::from_int(3)), Vec2::ZERO);
    }
}
