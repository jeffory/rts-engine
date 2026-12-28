//! Commands: the only way anything outside the simulation can change it.

use crate::structure::StructureId;
use crate::trench::TrenchId;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Serialize, Deserialize)]
pub struct PlayerId(pub u8);

/// A unit is what a player orders: a squad of soldiers or one vehicle.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Serialize, Deserialize)]
pub struct UnitId(pub u16);

#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    /// The tick this command takes effect on.
    pub tick: u32,
    pub player: PlayerId,
    pub action: Action,
}

#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Move {
        units: Vec<UnitId>,
        to_cm: [i32; 2],
        /// Run after the orders the unit already has, instead of replacing them.
        #[serde(default)]
        queue: bool,
        /// Stop to fight whoever they meet on the way.
        #[serde(default, skip_serializing_if = "no")]
        attack: bool,
        /// Once there they line up across the way to this point, and face it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        towards_cm: Option<[i32; 2]>,
        /// They go as fast as the slowest of them, and get there together.
        /// Otherwise each goes as fast as it can.
        #[serde(default, skip_serializing_if = "no")]
        together: bool,
    },
    /// Goes back and forth between where it is and a point, and stops to fight
    /// whoever it meets on the way, until there is another order.
    Patrol {
        units: Vec<UnitId>,
        to_cm: [i32; 2],
        /// Those who patrol already get one more point: they go on to that and
        /// come back the same way.
        #[serde(default)]
        queue: bool,
        /// They stay together, and wait for each other before they turn.
        #[serde(default, skip_serializing_if = "no")]
        together: bool,
    },
    /// Stays close to another unit of the player's and fights what threatens it,
    /// until there is another order or that unit is dead.
    Guard {
        units: Vec<UnitId>,
        /// If it is one of `units` itself, only the others do it.
        target: UnitId,
        #[serde(default)]
        queue: bool,
    },
    /// Goes after one enemy unit until it is destroyed.
    Attack {
        units: Vec<UnitId>,
        target: UnitId,
        #[serde(default)]
        queue: bool,
    },
    /// Fires at a place, whether anybody is there or not, until there is another
    /// order. Units do not go anywhere for it: those without a weapon for that,
    /// and those who are too far away or too close, ignore this.
    FireAt {
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        #[serde(default)]
        queue: bool,
    },
    /// Puts smoke at a place. Only the nearest unit does it of those that can do
    /// it now, and it goes on with its orders meanwhile. Nobody goes anywhere for
    /// it: those who are too far away ignore this.
    Smoke {
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        /// The clouds stand in a row across the way to this point. Without it that
        /// is the way from the place to the unit.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        towards_cm: Option<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// Throws a grenade at a place. The rest is as with smoke. Nobody throws one
    /// where it would hurt somebody of their own side.
    Grenade {
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        #[serde(default)]
        queue: bool,
    },
    /// Repairs a vehicle of their own side. Units that cannot do that ignore this.
    Mend {
        units: Vec<UnitId>,
        target: UnitId,
        #[serde(default)]
        queue: bool,
    },
    /// Leaves the fight and goes to a place on its own side of the map, at the edge
    /// of it unless the player has chosen another one. This replaces all other
    /// orders.
    FallBack {
        units: Vec<UnitId>,
    },
    /// Chooses the place that the player's units fall back to from now on. Without
    /// one that is the edge of the map again.
    FallBackTo {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at_cm: Option<[i32; 2]>,
    },
    Stop {
        units: Vec<UnitId>,
    },
    /// Digs a trench along a line. Units that cannot dig ignore this.
    Dig {
        units: Vec<UnitId>,
        line_cm: Vec<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// Lays a low wall of sandbags along a line, as far as their side may have
    /// one. From then on it is as with a trench, and has a number of the same
    /// kind.
    LayWall {
        units: Vec<UnitId>,
        line_cm: Vec<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// The same for coils of wire.
    LayWire {
        units: Vec<UnitId>,
        line_cm: Vec<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// The same for mines, by turns on one side of the line and on the other.
    LayMines {
        units: Vec<UnitId>,
        line_cm: Vec<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// Goes to work on a trench that is unfinished or damaged.
    ResumeDigging {
        units: Vec<UnitId>,
        trench: TrenchId,
        #[serde(default)]
        queue: bool,
    },
    /// Drops the plan of an unfinished trench. What is dug stays.
    AbandonTrench {
        trench: TrenchId,
    },
    /// Puts up a structure that faces a point. Units that cannot build ignore
    /// this.
    Build {
        units: Vec<UnitId>,
        kind: String,
        at_cm: [i32; 2],
        towards_cm: [i32; 2],
        #[serde(default)]
        queue: bool,
    },
    /// Goes to work on a structure that is unfinished or damaged.
    ResumeBuilding {
        units: Vec<UnitId>,
        structure: StructureId,
        #[serde(default)]
        queue: bool,
    },
    /// Gives an unfinished structure up.
    AbandonStructure {
        structure: StructureId,
    },
    /// Trains a unit in a structure of the player's own, during a match. It is
    /// paid for at once, and waits for those that were asked for before.
    Train {
        structure: StructureId,
        kind: String,
    },
    /// Takes a unit out of the queue again, and brings back what it cost. The
    /// first place is 0.
    CancelTraining {
        structure: StructureId,
        place: usize,
    },
    /// Where units go that are trained in a structure. Without a place they stay
    /// in front of it.
    Rally {
        structure: StructureId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at_cm: Option<[i32; 2]>,
    },
    /// Tears an enemy structure down, during a match. On the way they fight
    /// whoever they meet. Units that cannot do anything to it ignore this.
    Raze {
        units: Vec<UnitId>,
        structure: StructureId,
        #[serde(default)]
        queue: bool,
        /// As for `Move`.
        #[serde(default, skip_serializing_if = "no")]
        together: bool,
    },
    /// Goes into a finished structure. Only one unit fits, so the nearest of
    /// these does it. It comes out again when it is told to go somewhere.
    Enter {
        units: Vec<UnitId>,
        structure: StructureId,
        #[serde(default)]
        queue: bool,
    },
    /// Blows a crater anywhere. Only obeyed in scenarios marked `sandbox`.
    Explode {
        at_cm: [i32; 2],
        radius_cm: i32,
        depth_cm: i32,
    },
    /// Puts a unit of the player's on the map. Only obeyed in scenarios marked
    /// `sandbox`. Those that charge set off for the nearest enemy.
    Spawn {
        kind: String,
        at_cm: [i32; 2],
    },
    /// Whether each side only knows of the enemies that it sees. Only obeyed in
    /// scenarios marked `sandbox`.
    Fog {
        on: bool,
    },
}

pub(crate) fn no(flag: &bool) -> bool {
    !flag
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec;

    #[test]
    fn json_form_is_stable_because_replays_and_the_client_depend_on_it() {
        let command = Command {
            tick: 12,
            player: PlayerId(1),
            action: Action::Move {
                units: vec![UnitId(0), UnitId(3)],
                to_cm: [100, -200],
                queue: true,
                attack: false,
                towards_cm: None,
                together: false,
            },
        };
        let json = r#"{"tick":12,"player":1,"action":{"move":{"units":[0,3],"to_cm":[100,-200],"queue":true}}}"#;
        assert_eq!(serde_json::to_string(&command).unwrap(), json);
        assert_eq!(serde_json::from_str::<Command>(json).unwrap(), command);
    }

    #[test]
    fn a_direction_is_written_down_only_if_there_is_one() {
        let json = r#"{"move":{"units":[0],"to_cm":[1,2],"queue":false,"towards_cm":[1,-90]}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = json.replace(r#","towards_cm":[1,-90]"#, "");
        let action: Action = serde_json::from_str(&plain).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), plain);
    }

    #[test]
    fn going_together_is_written_down_only_if_they_do() {
        let json = r#"{"move":{"units":[0],"to_cm":[1,2],"queue":false,"together":true}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert!(matches!(action, Action::Move { together: true, .. }));
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = json.replace(r#","together":true"#, "");
        let action: Action = serde_json::from_str(&plain).unwrap();
        assert!(matches!(
            action,
            Action::Move {
                together: false,
                ..
            }
        ));
        assert_eq!(serde_json::to_string(&action).unwrap(), plain);
    }

    #[test]
    fn an_order_to_fire_at_a_place_is_written_down_like_the_others() {
        let json = r#"{"fire_at":{"units":[2],"at_cm":[100,-200],"queue":true}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = json.replace(r#","queue":true"#, "");
        let action: Action = serde_json::from_str(&plain).unwrap();
        assert!(matches!(action, Action::FireAt { queue: false, .. }));
    }

    #[test]
    fn an_order_to_patrol_is_written_down_like_the_others() {
        let json = r#"{"patrol":{"units":[2],"to_cm":[100,-200],"queue":true,"together":true}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = r#"{"patrol":{"units":[2],"to_cm":[100,-200]}}"#;
        let action: Action = serde_json::from_str(plain).unwrap();
        let (queue, together) = (false, false);
        let (units, to_cm) = (vec![UnitId(2)], [100, -200]);
        let same = Action::Patrol {
            units,
            to_cm,
            queue,
            together,
        };
        assert_eq!(action, same);
    }

    #[test]
    fn an_order_to_guard_is_written_down_like_the_others() {
        let json = r#"{"guard":{"units":[2],"target":3,"queue":true}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = json.replace(r#","queue":true"#, "");
        let action: Action = serde_json::from_str(&plain).unwrap();
        assert!(matches!(action, Action::Guard { queue: false, .. }));
    }

    #[test]
    fn an_order_for_smoke_is_written_down_like_the_others() {
        let json = r#"{"smoke":{"units":[2],"at_cm":[100,-200],"towards_cm":[1,2],"queue":true}}"#;
        let action: Action = serde_json::from_str(json).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), json);
        let plain = r#"{"smoke":{"units":[2],"at_cm":[100,-200],"queue":false}}"#;
        let action: Action = serde_json::from_str(&plain.replace(r#","queue":false"#, "")).unwrap();
        assert_eq!(serde_json::to_string(&action).unwrap(), plain);
    }

    #[test]
    fn falling_back_is_written_down_with_a_place_only_if_there_is_one() {
        for json in [
            r#"{"fall_back":{"units":[2]}}"#,
            r#"{"fall_back_to":{"at_cm":[100,-200]}}"#,
            r#"{"fall_back_to":{}}"#,
        ] {
            let action: Action = serde_json::from_str(json).unwrap();
            assert_eq!(serde_json::to_string(&action).unwrap(), json);
        }
    }

    #[test]
    fn orders_of_a_match_are_written_down_like_the_others() {
        for json in [
            r#"{"train":{"structure":3,"kind":"squad"}}"#,
            r#"{"cancel_training":{"structure":3,"place":1}}"#,
            r#"{"rally":{"structure":3,"at_cm":[100,-200]}}"#,
            r#"{"rally":{"structure":3}}"#,
            r#"{"raze":{"units":[2],"structure":3,"queue":true}}"#,
        ] {
            let action: Action = serde_json::from_str(json).unwrap();
            assert_eq!(serde_json::to_string(&action).unwrap(), json);
        }
    }

    #[test]
    fn queue_defaults_to_false() {
        let json = r#"{"tick":0,"player":0,"action":{"move":{"units":[0],"to_cm":[1,2]}}}"#;
        let command: Command = serde_json::from_str(json).unwrap();
        assert!(matches!(command.action, Action::Move { queue: false, .. }));
    }
}
