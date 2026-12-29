//! Armour that need not be as thick at the sides and at the back as in front.

use crate::fx::Vec2;
use crate::hash::Unhashed;
use crate::weapon::Weapon;

/// Where something is hit. Each of the four sides is a quarter of the circle.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Side {
    Front,
    Flank,
    Back,
}

impl Side {
    /// The side that something turns to whoever is this way from it.
    pub fn towards(facing: Vec2, way: Vec2) -> Side {
        let (ahead, across) = (facing.dot(way), facing.cross(way));
        let across = across.max(-across);
        if ahead >= across {
            Side::Front
        } else if -ahead >= across {
            Side::Back
        } else {
            Side::Flank
        }
    }
}

/// See `Weapon::effect_on`.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Armour {
    front: i32,
    flank: i32,
    back: i32,
    /// So high above the ground that no blade gets there, and shells that come down
    /// burst below.
    aloft: Unhashed<bool>,
}

impl Armour {
    /// Sides that nothing is said about are like the front. Nothing if they are
    /// thicker than that, or thinner than a quarter of it.
    pub fn new(front: i32, flank: Option<i32>, back: Option<i32>) -> Option<Armour> {
        let [flank, back] = [flank, back].map(|side| side.unwrap_or(front));
        let sound = |side: i32| side <= front && side * 4 >= front;
        ((0..=1_000).contains(&front) && sound(flank) && sound(back)).then_some(Armour {
            front,
            flank,
            back,
            aloft: Unhashed(false),
        })
    }

    /// The same on somebody who hovers.
    pub fn aloft(self) -> Armour {
        Armour {
            aloft: Unhashed(true),
            ..self
        }
    }

    /// The same on all sides.
    pub fn even(armour: i32) -> Armour {
        let [front, flank, back] = [armour; 3];
        let aloft = Unhashed(false);
        Armour {
            front,
            flank,
            back,
            aloft,
        }
    }

    pub fn at(self, side: Side) -> i32 {
        match side {
            Side::Front => self.front,
            Side::Flank => self.flank,
            Side::Back => self.back,
        }
    }

    /// How much of its damage a weapon does on one side, in percent. What gets
    /// through a thinner side does more harm behind it, in proportion. Without
    /// that, a gun that breaks the front would gain nothing by going round it.
    pub fn harm(self, weapon: &Weapon, side: Side) -> i32 {
        if self.is_out_of_reach(weapon) {
            return 0;
        }
        let there = self.at(side);
        weapon.effect_on(there) * self.front.max(1) / there.max(1)
    }

    /// Whether a weapon does any harm, at least from behind.
    pub fn yields_to(self, weapon: &Weapon) -> bool {
        !self.is_out_of_reach(weapon) && weapon.effect_on(self.flank.min(self.back)) > 0
    }

    fn is_out_of_reach(self, weapon: &Weapon) -> bool {
        self.aloft.0 && (weapon.melee || weapon.lob.is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::testing::DATA;

    #[test]
    fn each_side_is_a_quarter_of_the_circle() {
        let south = Vec2::from_cm([0, 100]);
        let side = |x: i32, z: i32| Side::towards(south, Vec2::from_cm([x, z]));
        for x in [-99, 0, 99] {
            assert_eq!(side(x, 100), Side::Front);
            assert_eq!(side(x, -100), Side::Back);
        }
        for z in [-99, 0, 99] {
            assert_eq!(side(100, z), Side::Flank);
            assert_eq!(side(-100, z), Side::Flank);
        }
    }

    #[test]
    fn thinner_sides_let_more_through_and_what_gets_through_does_more() {
        let data = GameData::from_json(DATA).unwrap();
        let weapon = |name: &str| data.weapons().iter().find(|w| w.name == name).unwrap();
        let tank = Armour::new(45, Some(30), Some(15)).unwrap();
        let harm =
            |name| [Side::Front, Side::Flank, Side::Back].map(|s| tank.harm(weapon(name), s));
        // It breaks every side.
        assert_eq!(harm("cannon"), [100, 150, 300]);
        // Up to 28 it does some harm.
        assert_eq!(harm("heavy_gun"), [0, 0, 86 * 3]);
        assert_eq!(harm("rifle"), [0, 0, 6 * 3]);
        assert!(tank.yields_to(weapon("rifle")));
        let even = Armour::new(45, None, None).unwrap();
        assert!(!even.yields_to(weapon("rifle")));
        let none = Armour::new(0, None, None).unwrap();
        assert_eq!(none.harm(weapon("rifle"), Side::Back), 100);
    }

    #[test]
    fn no_side_is_thicker_than_the_front_or_missing() {
        assert!(Armour::new(45, None, Some(12)).is_some());
        assert!(Armour::new(45, None, Some(11)).is_none());
        assert!(Armour::new(45, Some(46), None).is_none());
        assert!(Armour::new(-1, None, None).is_none());
        assert!(Armour::new(1_001, None, None).is_none());
    }
}
