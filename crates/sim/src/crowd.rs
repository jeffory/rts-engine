//! Finds what is near a point without looking at everything on the map.

use crate::fx::{Fx, Vec2};
use alloc::vec;
use alloc::vec::Vec;

/// Side of a bucket, in metres.
const BUCKET: i32 = 4;

/// Circles on the ground, sorted into square buckets.
pub struct Crowd {
    per_side: i32,
    buckets: Vec<Vec<Circle>>,
    widest: Fx,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Circle {
    /// Whatever the caller needs to know which one this is.
    pub tag: usize,
    pub pos: Vec2,
    pub radius: Fx,
}

impl Crowd {
    pub fn new(map_size: i32) -> Crowd {
        let per_side = map_size / BUCKET + 1;
        Crowd {
            per_side,
            buckets: vec![Vec::new(); (per_side * per_side) as usize],
            widest: Fx::ZERO,
        }
    }

    fn bucket(&self, v: Fx) -> i32 {
        ((v.raw() >> 16) / BUCKET).clamp(0, self.per_side - 1)
    }

    pub fn add(&mut self, circle: Circle) {
        let at = self.bucket(circle.pos.z) * self.per_side + self.bucket(circle.pos.x);
        self.buckets[at as usize].push(circle);
        self.widest = self.widest.max(circle.radius);
    }

    /// Everything whose edge is within `reach` of the point, in an order that
    /// depends only on where things are and when they were added.
    pub fn near(&self, pos: Vec2, reach: Fx) -> impl Iterator<Item = Circle> + '_ {
        let out = reach + self.widest;
        let columns = self.bucket(pos.x - out)..=self.bucket(pos.x + out);
        (self.bucket(pos.z - out)..=self.bucket(pos.z + out))
            .flat_map(move |z| columns.clone().map(move |x| z * self.per_side + x))
            .flat_map(|at| &self.buckets[at as usize])
            .filter(move |c| (c.pos - pos).length() < reach + c.radius)
            .copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::Rng;
    use alloc::vec::Vec;

    #[test]
    fn finds_the_same_as_looking_at_everything() {
        let mut rng = Rng::new(5);
        let mut crowd = Crowd::new(64);
        let mut all = Vec::new();
        for tag in 0..300 {
            let mut cm = || rng.below(6_400) as i32;
            let circle = Circle {
                tag,
                pos: Vec2::from_cm([cm(), cm()]),
                radius: Fx::from_cm(30 + cm() / 32),
            };
            crowd.add(circle);
            all.push(circle);
        }
        for probe in &all {
            let reach = Fx::from_cm(250);
            let mut found: Vec<_> = crowd.near(probe.pos, reach).map(|c| c.tag).collect();
            found.sort();
            let expected: Vec<_> = all
                .iter()
                .filter(|c| (c.pos - probe.pos).length() < reach + c.radius)
                .map(|c| c.tag)
                .collect();
            assert_eq!(found, expected);
        }
    }
}
