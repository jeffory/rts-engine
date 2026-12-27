//! How a match went, for the end of it. It watches the battle and is no part of
//! its state.

use crate::TICK_RATE;
use crate::command::PlayerId;
use crate::world::World;
use alloc::string::String;
use alloc::vec::Vec;
use serde::Serialize;

/// It writes down who has how many points this often.
pub const EVERY_S: u32 = 10;

#[derive(Default)]
pub struct Chronicle {
    /// For each side of the match, in their order.
    points: Vec<Vec<u8>>,
}

/// A match in a run report.
#[derive(Serialize)]
pub struct MatchReport {
    pub over: bool,
    /// Nobody if they fell together.
    pub winner: Option<PlayerId>,
    pub sides: Vec<SideReport>,
    pub every_s: u32,
}

#[derive(Serialize)]
pub struct SideReport {
    pub player: PlayerId,
    pub side: String,
    /// All that it has paid, without what it got back.
    pub spent: i32,
    /// What it has left.
    pub supplies: i32,
    /// People, vehicles and drones that it has lost and that the others have.
    pub lost: u32,
    pub killed: u32,
    /// How many points it had at the start, and again after every `every_s`.
    pub points: Vec<u8>,
}

impl Chronicle {
    /// Call it once per tick.
    pub fn watch(&mut self, world: &World) {
        let Some(now) = world.skirmish().filter(|now| !now.is_over()) else {
            return;
        };
        if world.tick().is_multiple_of(EVERY_S * TICK_RATE as u32) {
            let held = |player| now.points().iter().filter(move |p| p.owner == Some(player));
            let camps = now.camps().iter();
            let counts = camps.map(|camp| held(camp.player).count() as u8);
            self.points.push(counts.collect());
        }
    }

    pub fn report(&self, world: &World) -> Option<MatchReport> {
        let now = world.skirmish()?;
        let lost = |player: PlayerId| {
            let mine = world.units().iter().filter(|u| u.owner == player);
            let came: usize = mine.map(|u| world.data().unit(u.kind).heads()).sum();
            (came - world.heads(player)) as u32 - world.turned_into_buildings(player)
        };
        let all: u32 = now.camps().iter().map(|camp| lost(camp.player)).sum();
        let sides = now.camps().iter().enumerate().map(|(n, camp)| SideReport {
            player: camp.player,
            side: world
                .side_of(camp.player)
                .map_or_else(String::new, |side| side.name.clone()),
            spent: camp.spent,
            supplies: camp.supplies(),
            lost: lost(camp.player),
            killed: all - lost(camp.player),
            points: self.points.iter().map(|counts| counts[n]).collect(),
        });
        Some(MatchReport {
            over: now.is_over(),
            winner: now.winner(),
            sides: sides.collect(),
            every_s: EVERY_S,
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::command::Command;
    use crate::data::GameData;
    use crate::session::Session;
    use crate::testing::matches::{ME, THEM, data_with, main_of, scenario, unit};
    use alloc::vec;

    fn session() -> Session {
        let data = GameData::from_json(&data_with("")).unwrap();
        Session::new(&data, scenario(), None).unwrap()
    }

    #[test]
    fn it_counts_points_supplies_and_losses() {
        let mut s = session();
        let keep = main_of(s.world(), ME);
        let squad = unit(s.world(), ME, "sappers");
        let at = s.world().skirmish().unwrap().points()[0].at.to_cm();
        let orders = [
            crate::command::Action::Train {
                structure: keep,
                kind: "sappers".into(),
            },
            crate::command::Action::Move {
                units: vec![squad],
                to_cm: at,
                queue: false,
                attack: false,
                towards_cm: None,
                together: false,
            },
        ];
        for action in orders {
            let player = ME;
            s.submit(Command {
                tick: 0,
                player,
                action,
            })
            .unwrap();
        }
        s.run(20 * 45);
        let report = s.report().skirmish.unwrap();
        assert!(!report.over && report.winner.is_none());
        let [mine, theirs] = &report.sides[..] else {
            panic!("not two");
        };
        assert_eq!((mine.player, theirs.player), (ME, THEM));
        // It takes ten seconds, and the way there takes less.
        assert_eq!(mine.points, [0, 0, 1, 1, 1]);
        assert_eq!(theirs.points, [0; 5]);
        assert!(mine.spent > 0 && theirs.spent == 0);
        assert_eq!((mine.lost, theirs.killed), (0, 0));
    }

    #[test]
    fn what_became_a_building_or_did_not_come_yet_is_not_lost() {
        let mut s = session();
        let mother = unit(s.world(), THEM, "mother");
        let build = crate::command::Action::Build {
            units: vec![mother],
            kind: "burrow".into(),
            at_cm: [9_800, 5_000],
            towards_cm: [9_800, 9_000],
            queue: false,
        };
        s.submit(Command {
            tick: 0,
            player: THEM,
            action: build,
        })
        .unwrap();
        s.run(20 * 40);
        assert!(s.world().units()[usize::from(mother.0)].members.is_empty());
        let report = s.report();
        assert_eq!(report.skirmish.unwrap().sides[1].lost, 0);
        let them = report.players.iter().find(|p| p.player == THEM).unwrap();
        assert_eq!(them.lost, 0);
    }

    #[test]
    fn other_battles_have_no_such_report() {
        let json = r#"{"name":"t","seed":1,"ticks":1,"map":{"size_m":128},"units":[]}"#;
        let s = Session::from_json(crate::testing::DATA, json, None).unwrap();
        assert!(s.report().skirmish.is_none());
    }
}
