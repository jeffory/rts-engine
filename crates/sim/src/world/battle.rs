//! What makes a fight a battle: reinforcements, a post to hold, and an end.

use super::World;
use crate::TICK_RATE;
use crate::command::PlayerId;
use crate::data::UnitKindId;
use crate::fx::{Fx, Vec2};
use crate::hash::Added;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// Nobody arrives while that would bring more than this to the map.
pub const MOST_ENTITIES: usize = 400;

/// A unit on its way to the map.
#[derive(Clone, Hash, Debug)]
pub struct Arrival {
    pub tick: u32,
    /// Units with the same number belong together.
    pub wave: u16,
    pub owner: PlayerId,
    pub kind: UnitKindId,
    pub at: Vec2,
    /// Ticks that it has been in fights before.
    pub fought: Added<u32>,
}

/// The place that one player has to hold until everybody else is beaten.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HoldDef {
    pub player: PlayerId,
    pub at_cm: [i32; 2],
    pub radius_cm: i32,
    /// How long the enemy has to have it to themselves.
    pub seconds: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Won,
    Lost,
}

#[derive(Clone, Hash, Debug)]
pub struct Battle {
    /// Whose victory or defeat it is.
    pub player: PlayerId,
    pub at: Vec2,
    pub radius: Fx,
    /// Ticks the enemy has had the place, and how many are too many.
    pub overrun: u32,
    pub limit: u32,
    /// Waves of the enemy, those still to come included.
    pub waves: u32,
    /// Stays as it is once it is settled.
    pub outcome: Option<Outcome>,
}

/// The enemy's next wave.
pub struct Coming {
    pub ticks: u32,
    /// How many waves there are from this one on.
    pub waves: u32,
    /// The ticks until each of those that follow it.
    pub later: Vec<u32>,
    /// How many units of each kind it has.
    pub units: Vec<(UnitKindId, u32)>,
}

impl World {
    pub fn expect(&mut self, mut arrivals: Vec<Arrival>) {
        arrivals.sort_by_key(|a| (a.tick, a.wave));
        self.arrivals = arrivals.into();
    }

    pub fn begin_battle(&mut self, hold: &HoldDef) {
        let hostile = self.waves_against(hold.player);
        self.battle = Some(Battle {
            player: hold.player,
            at: Vec2::from_cm(hold.at_cm),
            radius: Fx::from_cm(hold.radius_cm),
            overrun: 0,
            limit: hold.seconds * TICK_RATE as u32,
            waves: hostile.len() as u32,
            outcome: None,
        });
    }

    pub fn battle(&self) -> Option<&Battle> {
        self.battle.as_ref()
    }

    /// The numbers of the waves that still have somebody to come.
    fn waves_against(&self, player: PlayerId) -> Vec<u16> {
        let hostile = self.arrivals.iter().filter(|a| a.owner != player);
        let mut waves: Vec<u16> = hostile.map(|a| a.wave).collect();
        waves.dedup();
        waves
    }

    pub fn coming(&self) -> Option<Coming> {
        let player = self.battle.as_ref()?.player;
        let waves = self.waves_against(player);
        let next = waves.first()?;
        let mut units: Vec<(UnitKindId, u32)> = Vec::new();
        let hostile = |a: &&Arrival| a.wave == *next && a.owner != player;
        for arrival in self.arrivals.iter().filter(hostile) {
            match units.iter_mut().find(|(kind, _)| *kind == arrival.kind) {
                Some((_, count)) => *count += 1,
                None => units.push((arrival.kind, 1)),
            }
        }
        let ticks_until = |wave: &u16| {
            let mut last = self.arrivals.iter().rev();
            let last = last.find(|a| a.wave == *wave && a.owner != player);
            last.map_or(0, |a| a.tick.saturating_sub(self.tick))
        };
        Some(Coming {
            ticks: ticks_until(next),
            waves: waves.len() as u32,
            later: waves[1..].iter().map(ticks_until).collect(),
            units,
        })
    }

    /// How many people of the player who holds the post are there, and how many
    /// others.
    pub fn at_the_post(&self, battle: &Battle) -> (u32, u32) {
        let (mut mine, mut theirs) = (0, 0);
        for e in &self.entities {
            if e.is_companion() || (e.pos - battle.at).length() > battle.radius {
                continue;
            }
            let owner = self.units[usize::from(e.unit.0)].owner;
            *(if owner == battle.player {
                &mut mine
            } else {
                &mut theirs
            }) += 1;
        }
        (mine, theirs)
    }

    /// Brings those whose time has come to the map, if there is room.
    pub(super) fn reinforce(&mut self) {
        while let Some(next) = self.arrivals.front() {
            let heads = self.data.unit(next.kind).heads();
            if next.tick > self.tick || self.entities.len() + heads > MOST_ENTITIES {
                return;
            }
            let next = self.arrivals.pop_front().expect("it is there");
            let unit = self.spawn_unit(next.owner, next.kind, next.at);
            self.season(unit, next.fought.0.unwrap_or(0));
            // Help makes its own way to where it is needed.
            if let Some(battle) = self.battle.as_ref().filter(|b| b.player == next.owner) {
                self.order_move(&[usize::from(unit.0)], battle.at, None, false, false, false);
            }
        }
    }

    /// Decides whether the battle is over.
    pub(super) fn judge(&mut self) {
        let Some(battle) = &self.battle else { return };
        if battle.outcome.is_some() {
            return;
        }
        let owner = |e: &super::Entity| self.units[usize::from(e.unit.0)].owner;
        let mine = self.entities.iter().filter(|e| owner(e) == battle.player);
        let mine = mine.count();
        let theirs = self.entities.len() - mine;
        let present = self.at_the_post(battle);
        let more = !self.waves_against(battle.player).is_empty();
        let Some(battle) = &mut self.battle else {
            return;
        };
        battle.overrun = match present {
            (_, 0) => battle.overrun.saturating_sub(1),
            (0, _) => battle.overrun + 1,
            _ => battle.overrun,
        };
        battle.outcome = if mine == 0 || battle.overrun >= battle.limit {
            Some(Outcome::Lost)
        } else if theirs == 0 && !more {
            Some(Outcome::Won)
        } else {
            None
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::battle::*;
    use alloc::vec;

    const POST: HoldDef = HoldDef {
        player: PlayerId(0),
        at_cm: [6_000, 9_000],
        radius_cm: 800,
        seconds: 5,
    };

    fn arrival(w: &World, tick: u32, wave: u16, owner: u8, kind: &str) -> Arrival {
        Arrival {
            tick,
            wave,
            owner: PlayerId(owner),
            kind: w.data().find_unit(kind).unwrap(),
            at: Vec2::from_cm([6_000, 2_000]),
            fought: Added(None),
        }
    }

    fn outcome(w: &World) -> Option<Outcome> {
        w.battle().unwrap().outcome
    }

    #[test]
    fn waves_arrive_when_their_time_has_come() {
        let mut w = field();
        let waves = vec![
            arrival(&w, 60, 1, 1, "beasts"),
            arrival(&w, 20, 0, 1, "squad"),
            arrival(&w, 30, 2, 0, "squad"),
            arrival(&w, 60, 1, 1, "beasts"),
            arrival(&w, 60, 1, 1, "tank"),
        ];
        w.expect(waves);
        w.begin_battle(&POST);
        assert_eq!(w.battle().unwrap().waves, 2);
        let coming = w.coming().unwrap();
        assert_eq!((coming.ticks, coming.waves), (20, 2));
        run(&mut w, 20);
        assert_eq!(w.units().len(), 0);
        run(&mut w, 1);
        assert_eq!(w.units().len(), 1);
        let coming = w.coming().unwrap();
        assert_eq!((coming.ticks, coming.waves), (39, 1));
        let kinds: Vec<u32> = coming.units.iter().map(|&(_, count)| count).collect();
        assert_eq!(kinds, [2, 1]);
        run(&mut w, 40);
        assert_eq!(w.units().len(), 5);
        assert!(w.coming().is_none());
    }

    #[test]
    fn help_comes_to_the_post_by_itself() {
        let mut w = field();
        w.declare_truce();
        let waves = [0, 1].map(|owner| arrival(&w, 5, 0, owner, "squad"));
        w.expect(waves.into());
        w.begin_battle(&HoldDef {
            at_cm: [6_000, 5_000],
            ..POST
        });
        run(&mut w, 400);
        let near = |unit: u16| {
            let post = Vec2::from_cm([6_000, 5_000]);
            let mut members = w.entities().iter().filter(|e| e.unit.0 == unit);
            members.all(|e| (e.pos - post).length() < Fx::from_int(8))
        };
        assert!(near(0) && !near(1));
    }

    #[test]
    fn nobody_arrives_while_the_map_is_full() {
        let mut w = field();
        let mut first = UnitIdOf::default();
        for i in 0..99 {
            let at = [1_000 + i % 10 * 1_000, 4_000 + i / 10 * 700];
            first.0.push(spawn(&mut w, 0, "squad", at));
        }
        let waves = vec![arrival(&w, 1, 0, 0, "squad"), arrival(&w, 1, 0, 0, "squad")];
        w.expect(waves);
        run(&mut w, 5);
        assert_eq!(w.entities().len(), MOST_ENTITIES);
        w.kill(first.0[0]);
        run(&mut w, 1);
        assert_eq!(w.entities().len(), MOST_ENTITIES);
        assert_eq!(w.units().len(), 101);
    }

    #[derive(Default)]
    struct UnitIdOf(Vec<crate::command::UnitId>);

    #[test]
    fn it_is_won_when_the_last_wave_is_beaten() {
        let mut w = field();
        w.declare_truce();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let last = arrival(&w, 40, 0, 1, "squad");
        w.expect(vec![last]);
        w.begin_battle(&POST);
        run(&mut w, 45);
        assert_eq!(outcome(&w), None);
        w.kill(crate::command::UnitId(1));
        run(&mut w, 1);
        assert_eq!(outcome(&w), Some(Outcome::Won));
        // Nothing that happens later changes that.
        w.kill(crate::command::UnitId(0));
        run(&mut w, 1);
        assert_eq!(outcome(&w), Some(Outcome::Won));
    }

    #[test]
    fn it_is_lost_when_everybody_is_dead() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [6_000, 1_000]);
        w.begin_battle(&POST);
        run(&mut w, 1);
        assert_eq!(outcome(&w), None);
        w.kill(squad);
        run(&mut w, 1);
        assert_eq!(outcome(&w), Some(Outcome::Lost));
    }

    #[test]
    fn it_is_lost_when_the_enemy_has_the_post_to_themselves() {
        let mut w = field();
        w.declare_truce();
        let squad = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [6_300, 9_000]);
        w.begin_battle(&POST);
        run(&mut w, 150);
        assert_eq!(w.battle().unwrap().overrun, 0, "somebody is still there");
        go(&mut w, 0, squad, [6_000, 4_000], false);
        let took = until(&mut w, 400, |w| outcome(w).is_some());
        assert!((100..200).contains(&took), "after {took} ticks");
        assert_eq!(outcome(&w), Some(Outcome::Lost));
    }
}
