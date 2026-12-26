//! Compact copies of what the renderer needs, as blocks of 32-bit words.

use crate::armour::Side;
use crate::fx::Vec2;
use crate::terrain::{CHUNK, Terrain};
use crate::world::{Event, Order, SUPPRESSED, World};
use alloc::vec::Vec;

/// Bump this when the layout changes. `web/src/sim/snapshot.ts` checks it.
pub const SNAPSHOT_VERSION: i32 = 8;
/// Version, tick, entity count, `World::trench_changes`, event count,
/// `World::structure_changes`.
pub const HEADER_WORDS: usize = 6;
/// Entity id, x, z, unit id, kind | owner << 16 | flags << 24, facing, state,
/// turret.
/// Positions are raw 16.16. Facing is x | z << 16, each a signed 16-bit number
/// where 1 is 16384. The flags are 1 for someone who is digging or building, 2
/// for being under heavy fire, 4 for being pinned down, 8 for having a target
/// and 16 for being inside a structure. In the three bits above them is what the
/// unit was told to do: 0 nothing, 1 to go somewhere, 2 to attack, 3 to dig, 4 to
/// build, 5 to go inside a structure, 6 to fire at a place, and 7 for the same
/// while something keeps it from that. State is health in percent, rounded up |
/// suppression in percent << 8 | 1 << 15 if their gun rests on an edge | weapon
/// << 16, where 255 is none | how far that is set up, from 0 to 63, << 24 |
/// `Stage` << 30. Turret is the way it points, written like facing. For a gun
/// that is not packed it is the middle of its arc, and for everyone else the same
/// as facing.
pub const COLUMNS: usize = 8;
/// The events come after the columns: type | weapon << 8 | hit << 16, tick,
/// entity, then x and z of where it began, x and z of where it ended, all raw
/// 16.16, and a number.
///
/// Types: 1 a shot, where the number is 1 if it did more because it hit the side
/// of a vehicle, 2 if that was its back, and 0 otherwise. 2 a launch, where the
/// number is the ticks until it lands. 3 a blast, which begins and ends in the
/// same place. 4 a death, where the end is the way the entity faced and the
/// number is kind | owner << 16. 5 the collapse of a structure, where the end is
/// the way it faced and the number is its kind.
pub const EVENT_WORDS: usize = 8;

/// `web/src/terrain/field.ts` checks this one.
pub const TERRAIN_VERSION: i32 = 1;
/// Chunk number, then height | original height << 16 for each cell, then the
/// surface of each cell, four to a word. Heights are in centimetres.
pub const TERRAIN_CHUNK_WORDS: usize = 1 + CHUNK * CHUNK + CHUNK * CHUNK / 4;

/// Replaces the contents of `out`, reusing its memory. `events` holds what
/// happened since the last snapshot, each with its tick.
pub fn write_snapshot(world: &World, events: &[(u32, Event)], out: &mut Vec<i32>) {
    let entities = world.entities();
    out.clear();
    out.extend([
        SNAPSHOT_VERSION,
        world.tick() as i32,
        entities.len() as i32,
        world.trench_changes() as i32,
        events.len() as i32,
        world.structure_changes() as i32,
    ]);
    out.extend(entities.iter().map(|e| e.id.0 as i32));
    out.extend(entities.iter().map(|e| e.pos.x.raw()));
    out.extend(entities.iter().map(|e| e.pos.z.raw()));
    out.extend(entities.iter().map(|e| i32::from(e.unit.0)));
    out.extend(entities.iter().map(|e| {
        let unit = &world.units()[usize::from(e.unit.0)];
        let flags = i32::from(e.is_working())
            | i32::from(unit.suppression >= SUPPRESSED) << 1
            | i32::from(unit.pinned) << 2
            | i32::from(e.target.is_some()) << 3
            | i32::from(e.berth.is_some()) << 4
            | order_number(unit.orders.front()) << 5;
        i32::from(unit.kind) | i32::from(unit.owner.0) << 16 | flags << 24
    }));
    out.extend(entities.iter().map(|e| packed_way(e.facing)));
    out.extend(entities.iter().map(|e| {
        let unit = &world.units()[usize::from(e.unit.0)];
        let whole = world.data().unit(unit.kind).health;
        let health = (e.health * 100 + whole - 1) / whole;
        let (stage, done) = world.gun_of(e, 63);
        health
            | (unit.suppression / 10) << 8
            | i32::from(world.is_resting(e)) << 15
            | i32::from(e.weapon.unwrap_or(NO_WEAPON)) << 16
            | i32::from(done) << 24
            | (stage as i32) << 30
    }));
    out.extend(entities.iter().map(|e| {
        let gun = Some(e.aim).filter(|&aim| aim != Vec2::ZERO);
        packed_way(e.turret.or(gun).unwrap_or(e.facing))
    }));
    for (tick, event) in events {
        out.extend(event_words(*tick, event));
    }
}

const NO_WEAPON: u8 = 255;

fn order_number(order: Option<&Order>) -> i32 {
    match order {
        None => 0,
        Some(Order::Move { attack: false, .. }) => 1,
        Some(Order::Move { .. } | Order::Attack { .. }) => 2,
        Some(Order::Dig { .. }) => 3,
        Some(Order::Build { .. }) => 4,
        Some(Order::Enter { .. }) => 5,
        Some(Order::FireAt { held: 0, .. }) => 6,
        Some(Order::FireAt { .. }) => 7,
    }
}

/// A vector of length 1 in one word.
fn packed_way(way: Vec2) -> i32 {
    ((way.x.raw() / 4) & 0xffff) | ((way.z.raw() / 4) << 16)
}

fn event_words(tick: u32, event: &Event) -> [i32; EVENT_WORDS] {
    let words = |kind: i32, weapon: u8, who: i32, from: Vec2, to: Vec2, number: i32| {
        [
            kind | i32::from(weapon) << 8,
            tick as i32,
            who,
            from.x.raw(),
            from.z.raw(),
            to.x.raw(),
            to.z.raw(),
            number,
        ]
    };
    match *event {
        Event::Shot {
            by,
            weapon,
            from,
            to,
            hit,
            weak,
        } => {
            let head = 1 | i32::from(hit) << 16;
            let number = match weak {
                None | Some(Side::Front) => 0,
                Some(Side::Flank) => 1,
                Some(Side::Back) => 2,
            };
            words(head, weapon, by.0 as i32, from, to, number)
        }
        Event::Launch {
            by,
            weapon,
            from,
            to,
            ticks,
        } => words(2, weapon, by.0 as i32, from, to, ticks as i32),
        Event::Blast { weapon, at } => words(3, weapon, -1, at, at, 0),
        Event::Collapse { kind, at, facing } => {
            words(5, NO_WEAPON, -1, at, facing, i32::from(kind))
        }
        Event::Death {
            entity,
            at,
            facing,
            kind,
            owner,
            weapon,
        } => words(
            4,
            weapon.unwrap_or(NO_WEAPON),
            entity.0 as i32,
            at,
            facing,
            i32::from(kind) | i32::from(owner) << 16,
        ),
    }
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

#[cfg(test)]
mod tests {
    const TERRAIN_HEADER_WORDS: usize = 4;

    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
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
        write_snapshot(&world, &[], &mut out);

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
        let rifle = i32::from(world.entities()[1].weapon.unwrap());
        assert_eq!(column(6)[1], 100 | rifle << 16, "state");
        assert_eq!(column(7), column(5), "nobody here has a turret");
    }

    #[test]
    fn everyone_shows_what_their_unit_was_told_to_do() {
        use crate::testing::battle::*;
        let mut w = field();
        let hut = hut(&mut w, [9_000, 9_000]);
        let units = [
            "squad", "squad", "sappers", "sappers", "squad", "squad", "mortars", "mortars",
        ];
        let mut row = 0;
        let ids = units.map(|kind| {
            row += 1;
            spawn(&mut w, 0, kind, [1_500 * row, 3_000])
        });
        go(&mut w, 0, ids[1], [3_000, 9_000], false);
        go(&mut w, 0, ids[4], [7_500, 9_000], true);
        enter(&mut w, 0, ids[5], hut);
        fire_at(&mut w, ids[6], [11_500, 8_000], false);
        // Their own squad stands there.
        fire_at(&mut w, ids[7], [3_000, 3_000], false);
        let units = |i: usize| alloc::vec![ids[i]];
        let (queue, to) = (false, [4_500, 3_600]);
        let dig = Action::Dig {
            units: units(2),
            line_cm: alloc::vec![to, [4_500, 4_600]],
            queue,
        };
        let build = Action::Build {
            units: units(3),
            kind: "hut".into(),
            at_cm: [6_000, 4_500],
            towards_cm: [6_000, 0],
            queue,
        };
        assert!(w.apply(PlayerId(0), &dig) && w.apply(PlayerId(0), &build));
        run(&mut w, 2);
        let mut out = Vec::new();
        write_snapshot(&w, &[], &mut out);
        let n = w.entities().len();
        let packed = &out[HEADER_WORDS + 4 * n..][..n];
        let mut told: Vec<u32> = packed.iter().map(|&p| p as u32 >> 29).collect();
        told.dedup();
        assert_eq!(told, [0, 1, 3, 4, 2, 5, 6, 7]);
    }

    #[test]
    fn a_turret_has_a_direction_of_its_own() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let tank = data.find_unit("tank").unwrap();
        let mut world = World::new(data, Terrain::flat(128), 1);
        world.spawn_unit(PlayerId(0), tank, Vec2::from_cm([6_000, 5_000]));
        world.spawn_unit(PlayerId(1), tank, Vec2::from_cm([10_000, 5_000]));
        for _ in 0..60 {
            world.step();
        }
        let mut out = Vec::new();
        write_snapshot(&world, &[], &mut out);
        let column = |c: usize| &out[HEADER_WORDS + c * 2..HEADER_WORDS + (c + 1) * 2];
        assert_eq!(column(5)[0], 16_384 << 16, "the hull still faces south");
        let turret = column(7)[0];
        assert!(turret as i16 > 16_300, "but the turret points east");
        assert!((turret >> 16).abs() < 1_000);
    }

    #[test]
    fn a_gun_that_is_set_up_tells_how_far_and_which_way_it_points() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let gunners = data.find_unit("gunners").unwrap();
        let mut world = World::new(data, Terrain::flat(128), 1);
        let unit = world.spawn_unit(PlayerId(0), gunners, Vec2::from_cm([6_000, 5_000]));
        // 40 ticks to set up, and 20 to pack up.
        let after = |world: &mut World, ticks: u32| {
            for _ in 0..ticks {
                world.step();
            }
            let mut out = Vec::new();
            write_snapshot(world, &[], &mut out);
            let n = world.entities().len();
            let column = |c: usize| &out[HEADER_WORDS + c * n..HEADER_WORDS + (c + 1) * n];
            let state = column(6)[0] as u32;
            assert_eq!(column(6)[1] >> 24, 0, "only one of them has a gun");
            (state >> 30, state >> 24 & 63, column(7)[0])
        };
        let south = 16_384 << 16;
        assert_eq!(after(&mut world, 0), (0, 0, south));
        assert_eq!(after(&mut world, 20), (1, 31, south));
        assert_eq!(after(&mut world, 20), (2, 63, south));
        crate::testing::battle::go(&mut world, 0, unit, [9_000, 5_000], false);
        let (stage, done, _) = after(&mut world, 10);
        assert_eq!((stage, done), (3, 31));
    }

    #[test]
    fn a_gun_that_rests_on_an_edge_has_a_flag() {
        for (height, rests) in [(0, false), (120, true)] {
            let data = GameData::from_json(crate::testing::DATA).unwrap();
            let gunners = data.find_unit("gunners").unwrap();
            let mut terrain = Terrain::flat(128);
            for x in 50..70 {
                terrain.build_wall(x, 51, height);
            }
            let mut world = World::new(data, terrain, 1);
            world.spawn_unit(PlayerId(0), gunners, Vec2::from_cm([6_050, 5_050]));
            let mut out = Vec::new();
            for _ in 0..5 {
                world.step();
            }
            write_snapshot(&world, &[], &mut out);
            let n = world.entities().len();
            let state = &out[HEADER_WORDS + 6 * n..][..n];
            let flags: Vec<bool> = state.iter().map(|s| s & 1 << 15 != 0).collect();
            assert_eq!(flags, [rests, false, false]);
        }
    }

    #[test]
    fn events_come_after_the_columns_with_their_ticks() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, Terrain::flat(128), 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([5_000, 5_000]));
        world.spawn_unit(PlayerId(1), squad, Vec2::from_cm([5_000, 7_000]));
        while world.events().is_empty() {
            world.step();
        }
        let events: Vec<_> = world.events().iter().map(|e| (7, e.clone())).collect();
        let mut out = Vec::new();
        write_snapshot(&world, &events, &mut out);

        assert_eq!(out[4], events.len() as i32);
        let first = &out[HEADER_WORDS + world.entities().len() * COLUMNS..];
        assert_eq!(first.len(), events.len() * EVENT_WORDS);
        let Event::Shot { by, from, hit, .. } = events[0].1 else {
            panic!("{events:?}");
        };
        assert_eq!(first[0] & 0xff, 1);
        assert_eq!(first[0] >> 16, i32::from(hit));
        assert_eq!(first[1..4], [7, by.0 as i32, from.x.raw()]);
    }

    #[test]
    fn terrain_is_sent_whole_once_and_then_only_where_it_changed() {
        let mut terrain = Terrain::flat(96);
        terrain.shape(33, 1, -250, Surface::Rock);
        let (mut seen, mut out) = (Vec::new(), Vec::new());

        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 9);
        assert_eq!(&out[..4], &[TERRAIN_VERSION, 96, CHUNK as i32, 9]);
        assert_eq!(out.len(), TERRAIN_HEADER_WORDS + 9 * TERRAIN_CHUNK_WORDS);
        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 0);

        terrain.explode(Vec2::from_cm([4_800, 4_800]), 200, 100);
        assert_eq!(write_terrain(&terrain, &mut seen, &mut out), 1);
        assert_eq!(out[TERRAIN_HEADER_WORDS], 4, "the middle chunk of nine");
    }

    #[test]
    fn a_terrain_chunk_holds_both_heights_and_the_surface_of_each_cell() {
        let mut terrain = Terrain::flat(64);
        terrain.shape(35, 1, -250, Surface::Rock);
        terrain.build_wall(35, 1, 300);
        let (mut seen, mut out) = (Vec::new(), Vec::new());
        write_terrain(&terrain, &mut seen, &mut out);

        let chunk = &out[TERRAIN_HEADER_WORDS + TERRAIN_CHUNK_WORDS..][..TERRAIN_CHUNK_WORDS];
        assert_eq!(chunk[0], 1);
        let cell = CHUNK + 3;
        let heights = chunk[1 + cell];
        assert_eq!((heights as i16, (heights >> 16) as i16), (50, -250));
        let surfaces = chunk[1 + CHUNK * CHUNK + cell / 4];
        assert_eq!(surfaces.to_le_bytes()[cell % 4], Surface::Masonry as u8);
    }
}
