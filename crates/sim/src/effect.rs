//! How well a weapon does against armour, in the three steps that a player is
//! told. This is the only place that knows where one step ends.

use crate::armour::{Armour, Side};
use crate::weapon::Weapon;

/// It does well from this share of its damage on, in percent. Below that it
/// does a little, as long as there is anything left.
const WELL: i32 = 50;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Effect {
    Nothing,
    Little,
    Well,
}

impl Effect {
    /// For the share of its damage that a weapon does, in percent.
    pub fn of_share(percent: i32) -> Effect {
        match percent {
            ..=0 => Effect::Nothing,
            WELL.. => Effect::Well,
            _ => Effect::Little,
        }
    }

    /// For a weapon that hits one side of something.
    pub fn of(weapon: &Weapon, armour: Armour, side: Side) -> Effect {
        Effect::of_share(armour.harm(weapon, side))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::testing::DATA;

    #[test]
    fn half_of_the_damage_is_well_and_anything_else_is_a_little() {
        let shares = [-20, 0, 1, 49, 50, 300].map(Effect::of_share);
        use Effect::{Little, Nothing, Well};
        assert_eq!(shares, [Nothing, Nothing, Little, Little, Well, Well]);
    }

    #[test]
    fn a_weapon_can_do_better_from_behind() {
        let data = GameData::from_json(DATA).unwrap();
        let kind = |name: &str| data.unit(data.find_unit(name).unwrap());
        let [mortar, rifle] = ["mortars", "squad"].map(|name| data.weapon(kind(name).weapons[0]));
        let tank = kind("tank").armour;
        let sides = [Side::Front, Side::Flank, Side::Back];
        let of = |weapon| sides.map(|side| Effect::of(weapon, tank, side));
        assert_eq!(of(mortar), [Effect::Little, Effect::Little, Effect::Well]);
        assert_eq!(of(rifle), [Effect::Nothing; 3]);
    }
}
