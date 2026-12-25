//! Compact copies of what the renderer needs, as blocks of 32-bit words.

use crate::command::UnitId;
use crate::terrain::{CHUNK, Terrain};
use crate::world::{Entity, World};
use alloc::vec::Vec;

/// Bump this when the layout changes. `web/src/sim/snapshot.ts` checks it.
pub const SNAPSHOT_VERSION: i32 = 2;
/// Version, tick, entity count, reserved.
pub const HEADER_WORDS: usize = 4;
/// Entity id, x, z, unit id, kind | owner << 16, facing. Positions are raw
/// 16.16. Facing is x | z << 16, each a signed 16-bit number where 1 is 16384.
pub const COLUMNS: usize = 6;

/// `web/src/terrain/field.ts` checks this one.
pub const TERRAIN_VERSION: i32 = 1;
/// Chunk number, then height | original height << 16 for each cell, then the
/// surface of each cell, four to a word. Heights are in centimetres.
pub const TERRAIN_CHUNK_WORDS: usize = 1 + CHUNK * CHUNK + CHUNK * CHUNK / 4;

/// Replaces the contents of `out`, reusing its memory.
pub fn write_snapshot(world: &World, out: &mut Vec<i32>) {
    let entities = world.entities();
    out.clear();
    out.extend([
        SNAPSHOT_VERSION,
        world.tick() as i32,
        entities.len() as i32,
        0,
    ]);
    out.extend(entities.iter().map(|e| e.id.0 as i32));
    out.extend(entities.iter().map(|e| e.pos.x.raw()));
    out.extend(entities.iter().map(|e| e.pos.z.raw()));
    out.extend(entities.iter().map(|e| i32::from(e.unit.0)));
    out.extend(entities.iter().map(|e| {
        let unit = &world.units()[usize::from(e.unit.0)];
        i32::from(unit.kind) | i32::from(unit.owner.0) << 16
    }));
    out.extend(
        entities
            .iter()
            .map(|e| ((e.facing.x.raw() / 4) & 0xffff) | ((e.facing.z.raw() / 4) << 16)),
    );
}

/// Writes every chunk that changed since `seen` was last passed in, and brings
/// `seen` up to date. An empty `seen` means nothing has been sent yet.
/// The header is version, map size, chunk size, chunk count.
pub fn write_terrain(terrain: &Terrain, seen: &mut Vec<u32>, out: &mut Vec<i32>) -> usize {
    let versions = terrain.versions();
    seen.resize(versions.len(), 0);
    let size = terrain.size();
    out.clear();
    out.extend([TERRAIN_VERSION, size as i32, CHUNK as i32, 0]);
    let mut count = 0;
    for (chunk, (seen, &version)) in seen.iter_mut().zip(versions).enumerate() {
        if *seen == version {
            continue;
        }
        *seen = version;
        count += 1;
        let per_side = size / CHUNK;
        let (left, top) = (chunk % per_side * CHUNK, chunk / per_side * CHUNK);
        let cell = |i: usize| (left + i % CHUNK, top + i / CHUNK);
        out.push(chunk as i32);
        out.extend((0..CHUNK * CHUNK).map(|i| {
            let (x, z) = cell(i);
            (terrain.height_cm(x, z) & 0xffff) | (terrain.original_cm(x, z) << 16)
        }));
        out.extend((0..CHUNK * CHUNK / 4).map(|word| {
            i32::from_le_bytes(core::array::from_fn(|byte| {
                let (x, z) = cell(word * 4 + byte);
                terrain.surface(x, z) as u8
            }))
        }));
    }
    out[3] = count as i32;
    count
}

/// Where units are going, for overlays and order feedback. Per unit: its id,
/// the number of points on its route, the number of places its members are
/// making for, then x and z of each in centimetres.
pub fn write_routes(world: &World, units: &[UnitId], out: &mut Vec<i32>) {
    out.clear();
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::terrain::{CHUNK, Surface};
    use crate::world::World;
    use alloc::vec::Vec;

    #[test]
    fn lays_out_a_header_then_one_column_per_field() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let (squad, truck) = (
            data.find_unit("squad").unwrap(),
            data.find_unit("truck").unwrap(),
        );
        let mut world = World::new(data, Terrain::flat(64), 1);
        world.spawn_unit(PlayerId(0), truck, Vec2::from_cm([1_000, 2_000]));
        world.spawn_unit(PlayerId(3), squad, Vec2::from_cm([5_000, 5_500]));
        world.step();

        let mut out = Vec::new();
        write_snapshot(&world, &mut out);

        let n = 5;
        assert_eq!(out.len(), HEADER_WORDS + n * COLUMNS);
        assert_eq!(&out[..3], &[SNAPSHOT_VERSION, 1, n as i32]);
        let column = |c: usize| &out[HEADER_WORDS + c * n..HEADER_WORDS + (c + 1) * n];
        assert_eq!(column(0), &[0, 1, 2, 3, 4], "entity ids");
        assert_eq!(column(1)[0], world.entities()[0].pos.x.raw(), "x");
        assert_eq!(column(2)[2], world.entities()[2].pos.z.raw(), "z");
        assert_eq!(column(3), &[0, 1, 1, 1, 1], "unit ids");
        let (first, second) = (i32::from(truck), i32::from(squad) | 3 << 16);
        assert_eq!(
            column(4),
            &[first, second, second, second, second],
            "kind and owner"
        );
        let north = &world.entities()[0].facing;
        assert_eq!(column(5)[0] as i16, (north.x.raw() / 4) as i16, "facing, x");
        assert_eq!(
            (column(5)[0] >> 16) as i16,
            (north.z.raw() / 4) as i16,
            "facing, z"
        );
    }

    #[test]
    fn terrain_is_sent_whole_once_and_then_only_where_it_changed() {
        let mut terrain = Terrain::flat(96);
        terrain.shape(33, 1, -250, Surface::Rock);
        let (mut seen, mut out) = (Vec::new(), Vec::new());

        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 9);
        assert_eq!(&out[..4], &[TERRAIN_VERSION, 96, CHUNK as i32, 9]);
        assert_eq!(out.len(), HEADER_WORDS + 9 * TERRAIN_CHUNK_WORDS);
        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 0);

        terrain.explode(Vec2::from_cm([4_800, 4_800]), 200, 100);
        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 1);
        assert_eq!(out[HEADER_WORDS], 4, "the middle chunk of nine");
    }

    #[test]
    fn a_terrain_chunk_holds_both_heights_and_the_surface_of_each_cell() {
        let mut terrain = Terrain::flat(64);
        terrain.shape(35, 1, -250, Surface::Rock);
        terrain.build_wall(35, 1, 300);
        let (mut seen, mut out) = (Vec::new(), Vec::new());
        write_terrain(&terrain, &mut seen, &mut out);

        let chunk = &out[HEADER_WORDS + TERRAIN_CHUNK_WORDS..][..TERRAIN_CHUNK_WORDS];
        assert_eq!(chunk[0], 1);
        let cell = CHUNK + 3;
        let heights = chunk[1 + cell];
        assert_eq!((heights as i16, (heights >> 16) as i16), (50, -250));
        let surfaces = chunk[1 + CHUNK * CHUNK + cell / 4];
        assert_eq!(surfaces.to_le_bytes()[cell % 4], Surface::Masonry as u8);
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
                },
            );
        }
        world.step();
        let mut out = Vec::new();
        write_routes(&world, &[id, UnitId(99)], &mut out);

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
}
