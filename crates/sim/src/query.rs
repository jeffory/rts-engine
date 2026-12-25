//! Questions the page can ask. Answering one never changes anything.

use crate::command::UnitId;
use crate::terrain::Terrain;
use crate::trench::{Section, TrenchPlan, lay_out};
use crate::world::{Entity, World};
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
}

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
    }
}

/// Per unit: its id, the number of points on its route, the number of places
/// its members are making for, then x and z of each in centimetres.
fn write_routes(world: &World, units: &[UnitId], out: &mut Vec<i32>) {
    for &id in units {
        let route = world.route_ahead(id);
        let Some(unit) = world.units().get(usize::from(id.0)) else {
            continue;
        };
        let member = |e: &&Entity| unit.members.binary_search(&e.id).is_ok();
        let goals = world
            .entities()
            .iter()
            .filter(member)
            .filter_map(|e| e.goal);
        let start = out.len();
        out.extend([i32::from(id.0), route.len() as i32, 0]);
        out.extend(route.iter().flat_map(|p| p.to_cm()));
        let before = out.len();
        out.extend(goals.flat_map(|p| p.to_cm()));
        out[start + 2] = ((out.len() - before) / 2) as i32;
    }
}

/// Its id and owner, the number of sections, then four words for each: x and z
/// in centimetres, the way it runs as x | z << 16 where 1 is 16384, and how far
/// it still has to go down in centimetres. That is -1 where nothing can be dug.
fn write_trench(terrain: &Terrain, head: [i32; 2], sections: &[Section], out: &mut Vec<i32>) {
    out.extend(head);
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
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::TRENCH_DEPTH_CM;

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
                },
            );
        }
        world.step();
        let mut out = Vec::new();
        let units = alloc::vec![id, UnitId(99)];
        answer(&world, &Query::Routes { units }, &mut out);

        let (points, places) = (out[1] as usize, out[2] as usize);
        assert_eq!((out[0], places), (0, 4));
        assert_eq!(out.len(), 3 + 2 * (points + places), "nothing for unit 99");
        let route: Vec<&[i32]> = out[3..3 + 2 * points].chunks(2).collect();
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
        assert_eq!(out[..3], [-1, -1, 20]);
        assert_eq!(out.len(), 3 + 4 * 20);
        let left = |metre: usize| out[3 + 4 * (metre - 15) + 3];
        assert_eq!((left(16), left(20), left(30)), (TRENCH_DEPTH_CM, -1, 0));
        assert_eq!(out[3..6], [1_550, 3_050, 16_384]);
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
        assert_eq!(out[..3], [0, 0, 4]);
        let mut changes = world.trench_changes();
        for _ in 0..600 {
            world.step();
            let before = core::mem::take(&mut out);
            answer(&world, &Query::Trenches, &mut out);
            let told = world.trench_changes() != changes;
            assert!(told || out == before, "the page would miss this");
            changes = world.trench_changes();
        }
        assert!(out.is_empty());
    }
}
