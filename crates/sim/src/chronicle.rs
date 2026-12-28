//! How a match went, for the end of it. It watches the battle and is no part of
//! its state.

use crate::TICK_RATE;
use crate::command::PlayerId;
use crate::world::{Camp, World};
use alloc::string::String;
use alloc::vec::Vec;
use serde::Serialize;

/// It writes down who has how many points this often.
pub const EVERY_S: u32 = 10;

#[derive(Default)]
pub struct Chronicle {
    /// For each side of the match, in their order.
    points: Vec<Vec<u8>>,
    /// Who had each point when it was looked at last.
    owners: Vec<Option<PlayerId>>,
    taken: Vec<Taken>,
    /// Of each side, how little was left of its main building, and when.
    least: Vec<(i32, u32)>,
}

/// Another side has a point from now on.
#[derive(Clone, Serialize)]
pub struct Taken {
    pub tick: u32,
    /// Its place in the list of points.
    pub point: usize,
    pub owner: Option<PlayerId>,
}

/// The unit of a side that has killed the most.
#[derive(Serialize)]
pub struct Best {
    pub kind: String,
    pub killed: u32,
    /// Whether some of it are still alive.
    pub stands: bool,
}

/// A match in a run report.
#[derive(Serialize)]
pub struct MatchReport {
    pub over: bool,
    /// Nobody if they fell together.
    pub winner: Option<PlayerId>,
    pub sides: Vec<SideReport>,
    pub every_s: u32,
    /// Every time that a point was taken, in this order.
    pub taken: Vec<Taken>,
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
    /// Undefined if none has killed anybody.
    pub best: Option<Best>,
    /// How much there was of its main building at the worst moment, in percent,
    /// and in which tick that was.
    pub least_percent: i32,
    pub least_at: u32,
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
        self.owners.resize(now.points().len(), None);
        for (point, (was, p)) in self.owners.iter_mut().zip(now.points()).enumerate() {
            if *was != p.owner {
                *was = p.owner;
                self.taken.push(Taken {
                    tick: world.tick(),
                    point,
                    owner: p.owner,
                });
            }
        }
        self.least.resize(now.camps().len(), (100, 0));
        for (least, camp) in self.least.iter_mut().zip(now.camps()) {
            let left = left_of_main(world, camp);
            if left < least.0 {
                *least = (left, world.tick());
            }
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
            best: best_of(world, camp.player),
            least_percent: self.least.get(n).map_or(100, |least| least.0),
            least_at: self.least.get(n).map_or(0, |least| least.1),
        });
        Some(MatchReport {
            over: now.is_over(),
            winner: now.winner(),
            sides: sides.collect(),
            every_s: EVERY_S,
            taken: self.taken.clone(),
        })
    }
}

/// In percent. Nothing once it has fallen.
fn left_of_main(world: &World, camp: &Camp) -> i32 {
    let main = world.structures().iter().find(|s| s.id == camp.main);
    main.map_or(0, |s| world.data().structure(s.kind).percent(s.health))
}

/// The first of them, if several have killed equally many.
fn best_of(world: &World, player: PlayerId) -> Option<Best> {
    let mine = world.units().iter().filter(|u| u.owner == player);
    let most = mine.rev().max_by_key(|u| u.killed.0)?;
    (most.killed.0 > 0).then(|| Best {
        kind: world.data().unit(most.kind).name.clone(),
        killed: most.killed.0,
        stands: !most.members.is_empty(),
    })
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
        assert!(theirs.best.is_none());
        assert_eq!((mine.least_percent, mine.least_at), (100, 0));
        let [taken] = &report.taken[..] else {
            panic!("not one");
        };
        assert_eq!((taken.point, taken.owner), (0, Some(ME)));
        assert!((200..=400).contains(&taken.tick), "{}", taken.tick);
    }

    #[test]
    fn it_knows_who_has_killed_the_most_and_when_a_main_building_was_nearly_lost() {
        let mut s = session();
        let squad = unit(s.world(), ME, "squad");
        let base = s.world().skirmish().unwrap().camps()[1].base.to_cm();
        s.submit(Command {
            tick: 0,
            player: ME,
            action: crate::command::Action::Move {
                units: vec![squad],
                to_cm: [base[0], base[1] + 1_500],
                queue: false,
                attack: true,
                towards_cm: None,
                together: false,
            },
        })
        .unwrap();
        s.run(20 * 90);
        let sides = s.report().skirmish.unwrap().sides;
        let [mine, theirs] = &sides[..] else {
            panic!("not two");
        };
        let kills = |player| {
            let of = s.world().units().iter().filter(move |u| u.owner == player);
            of.map(|u| u.killed.0).sum::<u32>()
        };
        assert!(kills(ME) > 0);
        assert_eq!((kills(ME), kills(THEM)), (mine.killed, theirs.killed));
        let best = mine.best.as_ref().unwrap();
        assert_eq!((best.kind.as_str(), best.killed), ("squad", kills(ME)));
        assert_eq!(
            best.stands,
            !s.world().units()[usize::from(squad.0)].members.is_empty()
        );
        let main = main_of(s.world(), THEM);
        let left = s.world().structures().iter().find(|t| t.id == main);
        let left = left.map(|t| s.world().data().structure(t.kind).percent(t.health));
        assert_eq!(theirs.least_percent, left.unwrap_or(0));
        assert_eq!(theirs.least_percent < 100, theirs.least_at > 0);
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
