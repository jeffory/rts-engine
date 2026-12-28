//! What a player in a match reads off the screen all the time, as 32-bit words
//! at the end of a snapshot. What never changes during a match is not in here.

use crate::command::PlayerId;
use crate::world::{Outcome, Point, School, World};
use alloc::vec::Vec;

/// First supplies, what they grow by in a minute, heads on the map, heads that
/// are being trained, the most heads, how it stands, the number of points, the
/// number of structures that train, and all that was paid so far without what came
/// back. It stands at 0 while it goes on, 1 if it is won and 2 if it is lost. Then
/// the level that the whole side has reached and how much of the way to the next one
/// is behind it, in percent, or 0 for both if it does not learn together.
pub const LEDGER_WORDS: usize = 11;
/// Each point in the order of the scenario: the owner and one more, or 0 | the
/// same for who is taking it << 4 | 1 << 8 while nothing moves because two are
/// there | for how many ticks they have been taking it << 16.
pub const POINT_WORDS: usize = 1;
/// Each structure of the player's own that has ever been told to train or where
/// to send them: its number, ticks that the first unit has been trained, how
/// many wait | 1 << 8 if they are sent somewhere, x and z of that in raw 16.16.
/// Then their kinds, four to a word.
pub const SCHOOL_WORDS: usize = 5;

/// Adds nothing if this is no match, or not theirs.
pub fn write_ledger(world: &World, player: PlayerId, out: &mut Vec<i32>) {
    let (Some(now), Some(side)) = (world.skirmish(), world.side_of(player)) else {
        return;
    };
    let camp = world.camp(player);
    let stands = match world.outcome_for(player) {
        None => 0,
        Some(Outcome::Won) => 1,
        Some(Outcome::Lost) => 2,
    };
    let schools = || now.schools().iter().filter(|s| s.owner == player);
    let (level, further) = world.level_of_side(player).unwrap_or_default();
    out.extend([
        camp.map_or(0, |camp| camp.supplies()),
        world.income_of(player),
        world.heads(player) as i32,
        world.heads_in_training(player) as i32,
        side.most_heads as i32,
        stands,
        now.points().len() as i32,
        schools().count() as i32,
        camp.map_or(0, |camp| camp.spent),
        i32::from(level),
        i32::from(further),
    ]);
    out.extend(now.points().iter().map(point_word));
    for school in schools() {
        write_school(school, out);
    }
}

fn point_word(point: &Point) -> i32 {
    let number = |player: Option<PlayerId>| player.map_or(0, |player| i32::from(player.0) + 1);
    number(point.owner)
        | number(point.taker) << 4
        | i32::from(point.fought_over) << 8
        | (point.held.min(0x7fff) as i32) << 16
}

fn write_school(school: &School, out: &mut Vec<i32>) {
    let to = school.rally.unwrap_or_default();
    out.extend([
        i32::from(school.structure.0),
        school.done as i32,
        school.queue.len() as i32 | i32::from(school.rally.is_some()) << 8,
        to.x.raw(),
        to.z.raw(),
    ]);
    out.extend(school.queue.chunks(4).map(|kinds| {
        let kinds = kinds.iter().rev();
        kinds.fold(0, |word, &kind| word << 8 | i32::from(kind))
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::testing::battle::*;
    use crate::testing::matches::{
        ME, THEM, begun, main_of, raze, scenario, seconds, supplies, train, wise,
    };
    use crate::world::World;
    use alloc::vec;

    fn ledger(world: &World, player: PlayerId) -> Vec<i32> {
        let mut out = Vec::new();
        write_ledger(world, player, &mut out);
        out
    }

    #[test]
    fn it_says_what_a_side_has_and_gets() {
        let w = begun();
        let words = ledger(&w, ME);
        let side = w.side_of(ME).unwrap();
        assert_eq!(
            words[..LEDGER_WORDS],
            [
                supplies(&w, ME),
                w.income_of(ME),
                w.heads(ME) as i32,
                0,
                side.most_heads as i32,
                0,
                w.skirmish().unwrap().points().len() as i32,
                0,
                0,
                0,
                0,
            ]
        );
        assert_ne!(words, ledger(&w, THEM));
    }

    #[test]
    fn it_says_what_a_whole_side_has_learned() {
        let data = GameData::from_json(&wise()).unwrap();
        let mut start = scenario();
        start.skirmish.as_mut().unwrap().sides[1].fought_s = Some(21);
        let w = start.build(&data, 1).unwrap();
        assert_eq!(ledger(&w, THEM)[9..11], [1, 40]);
        assert_eq!(ledger(&w, ME)[9..11], [0, 0]);
    }

    #[test]
    fn without_a_match_there_is_none() {
        assert!(ledger(&field(), ME).is_empty());
        assert!(ledger(&begun(), PlayerId(7)).is_empty());
    }

    #[test]
    fn it_says_who_has_a_point_and_who_is_taking_it() {
        let mut w = begun();
        let at = w.skirmish().unwrap().points()[0].at.to_cm();
        let word = |w: &World| ledger(w, ME)[LEDGER_WORDS];
        assert_eq!(word(&w), 0);
        let squad = spawn(&mut w, 0, "squad", at);
        w.step();
        assert_eq!(word(&w), 1 << 4 | 1 << 16);
        let enemy = spawn(&mut w, 1, "truck", at);
        w.declare_truce();
        w.step();
        assert_eq!(word(&w), 1 << 4 | 1 << 8 | 1 << 16);
        w.kill(enemy);
        seconds(&mut w, 11);
        assert_eq!(word(&w), 1);
        w.kill(squad);
        spawn(&mut w, 1, "beasts", at);
        w.step();
        assert_eq!(word(&w), 1 | 2 << 4 | 1 << 16);
    }

    #[test]
    fn it_says_what_is_trained_and_where_it_goes() {
        let mut w = begun();
        let keep = main_of(&w, ME);
        for _ in 0..5 {
            assert!(train(&mut w, ME, keep, "sappers"));
        }
        assert!(w.apply(
            ME,
            &crate::command::Action::Rally {
                structure: keep,
                at_cm: Some([3_000, 4_000]),
            },
        ));
        run(&mut w, 3);
        let points = w.skirmish().unwrap().points().len() * POINT_WORDS;
        let words = ledger(&w, ME);
        assert_eq!(words[7], 1);
        assert!(words[3] > 0);
        assert!(words[8] > 0);
        assert_eq!(words[8], w.camp(ME).unwrap().spent);
        let to = Vec2::from_cm([3_000, 4_000]);
        let kind = i32::from(w.data().find_unit("sappers").unwrap());
        assert_eq!(
            words[LEDGER_WORDS + points..],
            vec![
                i32::from(keep.0),
                3,
                5 | 1 << 8,
                to.x.raw(),
                to.z.raw(),
                kind | kind << 8 | kind << 16 | kind << 24,
                kind,
            ]
        );
        assert_eq!(ledger(&w, THEM)[7], 0, "that is not theirs to know");
    }

    #[test]
    fn it_says_how_it_ended() {
        let mut w = begun();
        let keep = main_of(&w, ME);
        let [x, z] = w.camp(ME).unwrap().base.to_cm();
        for aside in [-1_500, 0, 1_500] {
            let tank = spawn(&mut w, 1, "tank", [x + aside, (z + 4_000).min(12_000)]);
            assert!(raze(&mut w, tank, keep));
        }
        until(&mut w, 4_000, |w| w.outcome_for(ME).is_some());
        assert_eq!(ledger(&w, ME)[5], 2);
        assert_eq!(ledger(&w, THEM)[5], 1);
    }
}
