//! Questions the page can ask. Answering one never changes anything.

use crate::command::{PlayerId, UnitId};
use crate::fx::Vec2;
use crate::structure::{Site, Structure};
use crate::terrain::Terrain;
use crate::trench::{Section, TrenchPlan, lay_out, percent_dug};
use crate::world::{Entity, Outcome, Route, World, way_towards};
use alloc::string::String;
use alloc::vec::Vec;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    /// Where units are going. See `write_routes`.
    Routes { units: Vec<UnitId> },
    /// All unfinished trenches. See `write_trench`.
    Trenches,
    /// What a trench along this line would be, as if it were one of them.
    TrenchPreview { line_cm: Vec<[i32; 2]> },
    /// Everything that has been built or planned. See `write_structure`.
    Structures,
    /// How the battle stands. See `write_battle`. Nothing if it cannot be won.
    Battle,
    /// How much of what a unit digs or builds is done, in percent, then 1 if it
    /// was finished before, and 2 more if the unit found it by itself. Nothing
    /// if it does neither.
    Work { unit: UnitId },
    /// Whether a structure can be put here: 1 or 0, then the height of its
    /// floor in centimetres.
    SitePreview {
        kind: String,
        at_cm: [i32; 2],
        towards_cm: [i32; 2],
    },
    /// Where units of a player would take up position if they were sent
    /// somewhere: x and z in centimetres and the protection there in percent,
    /// or -1 for those who do not use cover, then the id of who would stand
    /// there. The rest is as in `Action::Move`.
    Places {
        player: PlayerId,
        units: Vec<UnitId>,
        to_cm: [i32; 2],
        #[serde(default)]
        towards_cm: Option<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// What the ground around a point is worth to a unit, or to someone who
    /// expects the enemy in the north. The first three numbers for each cell.
    Cover {
        unit: Option<UnitId>,
        at_cm: [i32; 2],
        reach: i32,
    },
    /// Every place that somebody keeps to or is making for: x, z and owner.
    Claims,
    /// Who aims at whom: x and z of both in centimetres, the owner of the first
    /// and how much of the fire the ground keeps off the second, in percent.
    LinesOfFire,
}

/// The largest reach of `Query::Cover`, in metres.
const MOST_REACH: i32 = 40;

pub fn answer(world: &World, query: &Query, out: &mut Vec<i32>) {
    out.clear();
    match query {
        Query::Routes { units } => write_routes(world, units, out),
        Query::Trenches => {
            for TrenchPlan {
                id,
                owner,
                sections,
            } in world.trenches()
            {
                let head = [i32::from(id.0), i32::from(owner.0)];
                write_trench(world.terrain(), head, sections, out);
            }
        }
        Query::TrenchPreview { line_cm } => {
            let sections = lay_out(world.terrain(), line_cm);
            write_trench(world.terrain(), [-1, -1], &sections, out);
        }
        Query::Structures => {
            for structure in world.structures() {
                write_structure(world, structure, out);
            }
        }
        Query::Battle => write_battle(world, out),
        Query::Work { unit } => {
            if let Some((percent, mending)) = world.work_done(*unit) {
                let found = i32::from(world.has_gone_on(*unit));
                out.extend([percent, i32::from(mending) | found << 1]);
            }
        }
        Query::SitePreview {
            kind,
            at_cm,
            towards_cm,
        } => {
            let at = Vec2::from_cm(*at_cm);
            let site = Site::new(at, Vec2::from_cm(*towards_cm));
            let kind = world.data().find_structure(kind);
            let floor = kind.and_then(|kind| world.floor_for(kind, site));
            let ground = world.ground_cm(at);
            out.extend([i32::from(floor.is_some()), floor.unwrap_or(ground)]);
        }
        Query::Places {
            player,
            units,
            to_cm,
            towards_cm,
            queue,
        } => {
            let (to, facing) = (Vec2::from_cm(*to_cm), way_towards(*to_cm, *towards_cm));
            for (at, protection, who) in world.preview_move(*player, units, to, facing, *queue) {
                out.extend(at.to_cm());
                out.extend([protection.unwrap_or(-1), who.0 as i32]);
            }
        }
        Query::Cover { unit, at_cm, reach } => {
            let reach = (*reach).clamp(0, MOST_REACH);
            for (at, protection) in world.cover_around(*unit, Vec2::from_cm(*at_cm), reach) {
                out.extend(at.to_cm());
                out.push(protection);
            }
        }
        Query::Claims => {
            for e in world.entities() {
                let owner = world.units()[usize::from(e.unit.0)].owner;
                let at = e.place().unwrap_or(e.pos);
                out.extend(at.to_cm());
                out.push(i32::from(owner.0));
            }
        }
        Query::LinesOfFire => {
            for (from, to, owner, protection) in world.lines_of_fire() {
                out.extend(from.to_cm());
                out.extend(to.to_cm());
                out.extend([i32::from(owner), protection]);
            }
        }
    }
}

/// 0 while it goes on, 1 if it is won and 2 if it is lost, how much of the time
/// the enemy needs at the post it has had, in percent, and whether it is there:
/// 0 if not, 1 if some of ours are too and 2 if it is alone. Then how many waves
/// there are in all and how many are still to come, the ticks until each of
/// those, and the kind and the number of each sort of unit in the next one.
fn write_battle(world: &World, out: &mut Vec<i32>) {
    let Some(battle) = world.battle() else { return };
    out.push(match battle.outcome {
        None => 0,
        Some(Outcome::Won) => 1,
        Some(Outcome::Lost) => 2,
    });
    out.push((battle.overrun * 100 / battle.limit.max(1)) as i32);
    out.push(match world.at_the_post(battle) {
        (_, 0) => 0,
        (0, _) => 2,
        _ => 1,
    });
    out.push(battle.waves as i32);
    let Some(coming) = world.coming() else {
        out.push(0);
        return;
    };
    out.extend([coming.waves as i32, coming.ticks as i32]);
    out.extend(coming.later.iter().map(|&ticks| ticks as i32));
    for (kind, count) in coming.units {
        out.extend([i32::from(kind), count as i32]);
    }
}

/// Its id, owner and kind, x and z in centimetres, the way it faces as
/// x | z << 16 where 1 is 16384, the height of its floor in centimetres, its
/// health in percent, 1 if it is finished, the unit inside or -1, and how many
/// of that are inside.
fn write_structure(world: &World, structure: &Structure, out: &mut Vec<i32>) {
    let kind = world.data().structure(structure.kind);
    let Site { at, facing } = structure.site;
    let inside = |e: &&Entity| e.berth.is_some_and(|b| b.structure == structure.id);
    out.extend([
        i32::from(structure.id.0),
        i32::from(structure.owner.0),
        i32::from(structure.kind),
    ]);
    out.extend(at.to_cm());
    out.extend([
        ((facing.x.raw() / 4) & 0xffff) | ((facing.z.raw() / 4) << 16),
        structure.floor_cm,
        kind.percent(structure.health),
        i32::from(structure.finished),
        structure.garrison.map_or(-1, |unit| i32::from(unit.0)),
        world.entities().iter().filter(inside).count() as i32,
    ]);
}

/// Per unit: its id, the number of points on its way, of places its members are
/// making for and of units it was told to attack, then x and z of each point
/// and each place in centimetres. Then for each of those units its id, and at
/// which of the points it opens fire at them, or -1.
fn write_routes(world: &World, units: &[UnitId], out: &mut Vec<i32>) {
    let known = |id: &&UnitId| usize::from(id.0) < world.units().len();
    for &id in units.iter().filter(known) {
        let Route {
            way,
            places,
            targets,
        } = world.route_ahead(id);
        out.push(i32::from(id.0));
        out.extend([way.len(), places.len(), targets.len()].map(|count| count as i32));
        out.extend(way.iter().chain(&places).flat_map(|p| p.to_cm()));
        for target in targets {
            let from = target.from.map_or(-1, |point| point as i32);
            out.extend([i32::from(target.unit.0), from]);
        }
    }
}

/// Its id and owner, how much of it is dug in percent, the number of sections,
/// then four words for each: x and z in centimetres, the way it runs as
/// x | z << 16 where 1 is 16384, and how far it still has to go down in
/// centimetres. That is -1 where nothing can be dug.
fn write_trench(terrain: &Terrain, head: [i32; 2], sections: &[Section], out: &mut Vec<i32>) {
    out.extend(head);
    out.push(percent_dug(terrain, sections));
    out.push(sections.len() as i32);
    for section in sections {
        out.extend(section.at.to_cm());
        let (x, z) = (section.along.x.raw() / 4, section.along.z.raw() / 4);
        out.push((x & 0xffff) | (z << 16));
        out.push(if !section.valid {
            -1
        } else if section.is_done(terrain) {
            0
        } else {
            section.left_cm(terrain).max(1)
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::fx::Fx;
    use crate::terrain::TRENCH_DEPTH_CM;
    use crate::testing::battle::*;
    use crate::world::{Arrival, HoldDef};
    use alloc::format;

    #[test]
    fn the_battle_is_reported_with_all_waves_to_come() {
        let ask = |w: &World| {
            let mut out = Vec::new();
            answer(w, &Query::Battle, &mut out);
            out
        };
        let mut w = field();
        assert!(ask(&w).is_empty());
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let [squad, tank] = ["squad", "tank"].map(|k| w.data().find_unit(k).unwrap());
        let arrival = |tick, wave, kind| Arrival {
            tick,
            wave,
            owner: PlayerId(1),
            kind,
            at: Vec2::from_cm([6_000, 2_000]),
        };
        let waves = [(50, 0, squad), (90, 1, tank), (90, 1, tank)];
        w.expect(
            waves
                .map(|(tick, wave, kind)| arrival(tick, wave, kind))
                .into(),
        );
        w.begin_battle(&HoldDef {
            player: PlayerId(0),
            at_cm: [6_000, 9_000],
            radius_cm: 1_000,
            seconds: 10,
        });
        run(&mut w, 30);
        assert_eq!(ask(&w), [0, 0, 0, 2, 2, 20, 60, i32::from(squad), 1]);
        run(&mut w, 30);
        assert_eq!(ask(&w), [0, 0, 0, 2, 1, 30, i32::from(tank), 2]);
        run(&mut w, 31);
        assert_eq!(ask(&w), [0, 0, 0, 2, 0]);
        w.kill(UnitId(0));
        run(&mut w, 1);
        assert_eq!(ask(&w)[0], 2);
    }

    #[test]
    fn the_battle_says_whose_the_post_is() {
        let mut w = field();
        w.declare_truce();
        let mine = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        w.begin_battle(&HoldDef {
            player: PlayerId(0),
            at_cm: [6_000, 9_000],
            radius_cm: 1_000,
            seconds: 60,
        });
        let post = |w: &World| {
            let mut out = Vec::new();
            answer(w, &Query::Battle, &mut out);
            out[2]
        };
        run(&mut w, 1);
        assert_eq!(post(&w), 0);
        spawn(&mut w, 1, "squad", [6_300, 9_000]);
        assert_eq!(post(&w), 1);
        go(&mut w, 0, mine, [6_000, 3_000], false);
        run(&mut w, 300);
        assert_eq!(post(&w), 2);
    }

    #[test]
    fn work_is_reported_as_far_as_it_has_come() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "sappers", [2_000, 2_600]);
        let ask = |w: &World| {
            let mut out = Vec::new();
            answer(w, &Query::Work { unit }, &mut out);
            out
        };
        assert!(ask(&w).is_empty());
        let units = alloc::vec![unit];
        let line_cm = alloc::vec![[2_000, 3_050], [2_600, 3_050]];
        let queue = false;
        w.apply(
            PlayerId(0),
            &Action::Dig {
                units: units.clone(),
                line_cm,
                queue,
            },
        );
        assert_eq!(ask(&w), [0, 0]);
        run(&mut w, 60);
        let dug = percent_dug(w.terrain(), &w.trenches()[0].sections);
        assert!(dug > 0 && ask(&w) == [dug, 0]);
        let build = Action::Build {
            units,
            kind: "hut".into(),
            at_cm: [6_000, 6_000],
            towards_cm: [6_000, 0],
            queue,
        };
        w.apply(PlayerId(0), &build);
        until(&mut w, 800, |w| w.structures()[0].health > Fx::from_int(20));
        let built = &w.structures()[0];
        let percent = w.data().structure(built.kind).percent(built.health);
        assert!(percent > 0 && ask(&w) == [percent, 0]);
        assert!(ask(&field()).is_empty(), "nobody has this number");
    }

    #[test]
    fn work_that_they_found_by_themselves_is_marked() {
        let mut w = field();
        let other = spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let unit = spawn(&mut w, 0, "sappers", [4_000, 5_000]);
        for (by, x) in [(other, 6_000), (unit, 4_000)] {
            let build = Action::Build {
                units: alloc::vec![by],
                kind: "hut".into(),
                at_cm: [x, 4_000],
                towards_cm: [x, 0],
                queue: false,
            };
            assert!(w.apply(PlayerId(0), &build));
        }
        let units = alloc::vec![other];
        w.apply(PlayerId(0), &Action::Stop { units });
        let marks = |w: &World| {
            let mut out = Vec::new();
            answer(w, &Query::Work { unit }, &mut out);
            out.get(1).copied()
        };
        until(&mut w, 600, |w| w.structures()[1].finished);
        assert_eq!(marks(&w), None);
        until(&mut w, 60, |w| marks(w) == Some(2));
    }

    #[test]
    fn routes_lead_round_obstacles_and_on_to_queued_orders() {
        let mut terrain = Terrain::flat(64);
        for x in 0..50 {
            terrain.build_wall(x, 32, 300);
        }
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, terrain, 1);
        let id = world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([1_000, 1_000]));
        for (to_cm, queue) in [([1_000, 5_500], false), ([4_000, 5_500], true)] {
            let units = alloc::vec![id];
            world.apply(
                PlayerId(0),
                &Action::Move {
                    units,
                    to_cm,
                    queue,
                    attack: false,
                    towards_cm: None,
                },
            );
        }
        world.step();
        let mut out = Vec::new();
        let units = alloc::vec![id, UnitId(99)];
        answer(&world, &Query::Routes { units }, &mut out);

        let (points, places) = (out[1] as usize, out[2] as usize);
        assert_eq!((out[0], places, out[3]), (0, 4, 0));
        assert_eq!(out.len(), 4 + 2 * (points + places), "nothing for unit 99");
        let route: Vec<&[i32]> = out[4..4 + 2 * points].chunks(2).collect();
        assert!(
            route.iter().any(|p| p[0] > 4_900),
            "round the wall: {route:?}"
        );
        assert!(
            (route[points - 1][0] - 4_000).abs() < 300,
            "the queued order"
        );
        for pair in route.windows(2) {
            let leg = Vec2::from_cm([pair[1][0] - pair[0][0], pair[1][1] - pair[0][1]]);
            assert!(leg.length() < Fx::from_int(50));
        }
    }

    #[test]
    fn a_route_says_whom_it_is_to_attack() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_000, 11_000]);
        let enemies = [2_000, 9_000].map(|x| spawn(&mut w, 1, "squad", [x, 2_000]));
        for (target, queue) in [(enemies[1], false), (enemies[0], true)] {
            let units = alloc::vec![tank];
            let attack = Action::Attack {
                units,
                target,
                queue,
            };
            assert!(w.apply(PlayerId(0), &attack));
        }
        run(&mut w, 3);
        let out = numbers(&w, r#"{"routes":{"units":[0,1]}}"#);
        let points = out[1] as usize;
        assert_eq!((out[0], out[2], out[3]), (0, 0, 2));
        assert!(points > 2);
        // The one that is next comes first, and nobody else goes anywhere.
        let last = points as i32 - 1;
        assert_eq!(out[4 + 2 * points..], [2, last - 1, 1, last, 1, 0, 0, 0]);
    }

    #[test]
    fn a_preview_marks_what_is_blocked_and_what_is_dug_already() {
        let mut terrain = Terrain::flat(64);
        terrain.build_wall(20, 30, 300);
        terrain.dig_trench(&[[3_050, 2_000], [3_050, 4_000]]);
        let world = World::new(
            GameData::from_json(crate::testing::DATA).unwrap(),
            terrain,
            1,
        );
        let mut out = Vec::new();
        let query: Query =
            serde_json::from_str(r#"{"trench_preview":{"line_cm":[[1500,3050],[3500,3050]]}}"#)
                .unwrap();
        answer(&world, &query, &mut out);
        // Of 19 sections that can be dug, three are in the trench already.
        assert_eq!(out[..4], [-1, -1, 15, 20]);
        assert_eq!(out.len(), 4 + 4 * 20);
        let left = |metre: usize| out[4 + 4 * (metre - 15) + 3];
        assert_eq!((left(16), left(20), left(30)), (TRENCH_DEPTH_CM, -1, 0));
        assert_eq!(out[4..7], [1_550, 3_050, 16_384]);
    }

    #[test]
    fn plans_are_listed_until_they_are_done() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let kind = data.find_unit("sappers").unwrap();
        let mut world = World::new(data, Terrain::flat(64), 1);
        let unit = world.spawn_unit(PlayerId(0), kind, Vec2::from_cm([2_000, 2_600]));
        let dig = Action::Dig {
            units: alloc::vec![unit],
            line_cm: alloc::vec![[2_000, 3_050], [2_400, 3_050]],
            queue: false,
        };
        world.apply(PlayerId(0), &dig);
        let mut out = Vec::new();
        answer(&world, &Query::Trenches, &mut out);
        assert_eq!(out[..4], [0, 0, 0, 4]);
        let mut changes = world.trench_changes();
        let mut steps = alloc::vec![0];
        for _ in 0..600 {
            world.step();
            let before = core::mem::take(&mut out);
            answer(&world, &Query::Trenches, &mut out);
            let told = world.trench_changes() != changes;
            assert!(told || out == before, "the page would miss this");
            changes = world.trench_changes();
            steps.extend(out.get(2));
        }
        assert!(out.is_empty());
        // How far it has come, and never all the way while there is work left.
        assert!(steps.is_sorted() && steps.iter().all(|percent| *percent < 100));
        steps.dedup();
        assert!(steps.len() > 8 && steps.last() > Some(&80), "{steps:?}");
    }

    fn numbers(world: &World, query: &str) -> Vec<i32> {
        let mut out = Vec::new();
        let before = crate::hash::state_hash(world);
        answer(world, &serde_json::from_str(query).unwrap(), &mut out);
        assert_eq!(before, crate::hash::state_hash(world));
        out
    }

    #[test]
    fn places_and_cover_agree_about_a_trench() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let (squad, tank) = (
            data.find_unit("squad").unwrap(),
            data.find_unit("tank").unwrap(),
        );
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&[[2_000, 4_050], [7_000, 4_050]]);
        let mut world = World::new(data, terrain, 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 8_000]));
        world.spawn_unit(PlayerId(0), tank, Vec2::from_cm([6_500, 8_000]));
        world.step();

        let ask = r#"{"places":{"player":0,"units":[0,1],"to_cm":[4500,4300]}}"#;
        let places = numbers(&world, ask);
        let protection: Vec<i32> = places.chunks(4).map(|p| p[2]).collect();
        assert_eq!(places.len(), 5 * 4);
        assert!(protection[..4].iter().all(|p| *p > 50), "{protection:?}");
        assert_eq!(protection[4], -1, "tanks do not use cover");
        let others = r#"{"places":{"player":1,"units":[0],"to_cm":[4500,4300]}}"#;
        assert!(numbers(&world, others).is_empty());

        let cover = numbers(
            &world,
            r#"{"cover":{"unit":null,"at_cm":[4500,4050],"reach":3}}"#,
        );
        assert_eq!(cover.len(), 7 * 7 * 3);
        let worth = |z: i32| cover.chunks(3).find(|c| c[..2] == [4_550, z]).unwrap()[2];
        assert!(worth(4_050) > 50 && worth(3_850) == 0, "{cover:?}");
    }

    #[test]
    fn places_line_up_across_the_way_that_was_asked_for() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, Terrain::flat(96), 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 8_000]));
        world.step();
        let spread = |more: &str| {
            let ask =
                format!(r#"{{"places":{{"player":0,"units":[0],"to_cm":[4500,4500]{more}}}}}"#);
            let places = numbers(&world, &ask);
            assert_eq!(places.len(), 4 * 4);
            [0, 1].map(|axis| {
                let at = || places.chunks(4).map(|p| p[axis]);
                at().max().unwrap() - at().min().unwrap()
            })
        };
        let [x, z] = spread(r#","towards_cm":[9000,4500]"#);
        assert!(z > 3 * x, "{x} {z}");
        let [x, z] = spread(r#","towards_cm":[4500,0],"queue":true"#);
        assert!(x > 3 * z, "{x} {z}");
        // The same point says nothing about a direction.
        assert_eq!(spread(r#","towards_cm":[4500,4500]"#), spread(""));
    }

    #[test]
    fn places_say_who_would_take_them() {
        let mut w = field();
        let units = ["gunners", "tank", "squad"].map(|kind| spawn(&mut w, 0, kind, [3_000, 9_000]));
        run(&mut w, 1);
        for (to_cm, towards_cm) in [
            ([8_000, 4_000], None),
            ([5_000, 6_000], Some([9_000, 6_000])),
        ] {
            let query = Query::Places {
                player: PlayerId(0),
                units: units.to_vec(),
                to_cm,
                towards_cm,
                queue: false,
            };
            let mut shown = Vec::new();
            answer(&w, &query, &mut shown);
            let order = Action::Move {
                units: units.to_vec(),
                to_cm,
                queue: false,
                attack: false,
                towards_cm,
            };
            assert!(w.apply(PlayerId(0), &order));
            assert_eq!(shown.len(), 4 * w.entities().len());
            for place in shown.chunks(4) {
                let who = w.entities().iter().find(|e| e.id.0 as i32 == place[3]);
                assert_eq!(who.unwrap().goal.unwrap().to_cm(), place[..2]);
            }
            run(&mut w, 40);
        }
    }

    #[test]
    fn claims_and_lines_of_fire_name_both_sides() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, Terrain::flat(96), 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 3_000]));
        world.spawn_unit(PlayerId(1), squad, Vec2::from_cm([4_500, 5_000]));
        world.step();
        let owners = |all: Vec<i32>, words: usize, at: usize| {
            let mut owners: Vec<i32> = all.chunks(words).map(|c| c[at]).collect();
            owners.sort_unstable();
            owners
        };
        let both = [0, 0, 0, 0, 1, 1, 1, 1];
        assert_eq!(owners(numbers(&world, r#""claims""#), 3, 2), both);
        for _ in 0..15 {
            world.step();
        }
        assert_eq!(owners(numbers(&world, r#""lines_of_fire""#), 6, 4), both);
    }
}
