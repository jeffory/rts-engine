//! Compact copies of what the renderer needs, as blocks of 32-bit words.

use crate::armour::Side;
use crate::command::UnitId;
use crate::fx::Vec2;
use crate::hash::state_hash;
use crate::ledger::write_ledger;
use crate::query::{write_mines, write_structures, write_trenches};
use crate::sight::Eyes;
use crate::smoke::Disc;
use crate::terrain::{CHUNK, Surface, Terrain};
use crate::trench::LineKind;
use crate::view::View;
use crate::world::{Entity, Event, Load, Order, SUPPRESSED, Thrown, World};
use alloc::string::String;
use alloc::vec::Vec;

/// Bump this when the layout changes. `web/src/sim/snapshot.ts` checks it.
pub const SNAPSHOT_VERSION: i32 = 30;
/// Version, tick, entity count, a number that is another one whenever something
/// about a trench plan or a mine has changed, event count, the same for structures, the
/// number of marks, and how many units have learned something | the number of words
/// in the ledger << 16.
pub const HEADER_WORDS: usize = 8;
/// Entity id, x, z, unit id, kind | companion << 8 | owner << 16 | flags << 24,
/// facing, state, turret. The kind is that of the unit. For its companion, the
/// next number is the kind of that and one more, and for everybody else 0.
/// Positions are raw 16.16. Facing is x | z << 16, each a signed 16-bit number
/// where 1 is 16384. The flags are 1 for someone who is digging or building, 2
/// for being under heavy fire, 4 for being pinned down, 8 for having a target
/// and 16 for being inside a structure. In the three bits above them is what the
/// unit was told to do: 0 nothing, 1 to go somewhere, 2 to attack, 3 to dig, 4 to
/// build, 5 to go inside a structure, 6 to fire at a place, and 7 for the same
/// while something keeps it from that. The highest bit of the owner stands for 8
/// more, which makes 8 to patrol and 9 to guard another unit, and its fifth one
/// for 16 more, which makes 16 to fall back and 19 to tear a structure down. 18 is
/// to attack as well, while it charges into a trench. The two bits between those
/// are what somebody does who clears a structure, see `Role`. State is
/// health in percent, rounded up | suppression in percent << 8 | 1 << 15 if their
/// gun rests on an edge | weapon << 16, where 255 is none | how far that is set
/// up, from 0 to 63, << 24 | `Stage` << 30. Turret is the way it points, written
/// like facing. For a gun that is not packed it is the middle of its arc, and for
/// everyone else the same as facing.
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
/// the way it faced and the number is its kind. 6 is that a unit is shot at by
/// somebody out of sight. The entity is then the unit, and the end is roughly the
/// way the shot came from. In a shot from there the entity is -1. So it is in a
/// launch, which then begins where it ends. 7 is a wreck that somebody comes
/// across, like a death. 8 is that somebody begins to throw something, where the
/// number is the ticks until it comes down | the ticks until it goes off << 16.
/// Instead of a hit it has what that is: 0 smoke, 1 a grenade, and 2 one that goes
/// into a structure. 9 is that a grenade goes off inside a structure, in the middle
/// of the one with that number, and the entity is the unit that it is from. 10 is a
/// shot like 1, but the entity is the structure that it comes from.
pub const EVENT_WORDS: usize = 8;
/// Then come the marks. Each is where a player saw an enemy unit before losing
/// sight of it: the unit, its kind, x and z in raw 16.16, and the tick when that
/// was.
pub const MARK_WORDS: usize = 5;
/// Then comes a word for each unit in sight that has reached a level: unit |
/// level << 16 | how far it is to the next one, in percent, << 24. That last part
/// is 0 for an enemy, of whom nobody can tell. Last is what `write_ledger` adds in
/// a match, and without a view that of all sides, one after the other.
pub const LEVEL_WORDS: usize = 1;

/// `web/src/terrain/field.ts` checks this one.
pub const TERRAIN_VERSION: i32 = 2;
/// Chunk number, then height | original height << 16 for each cell, then the
/// surface of each cell, four to a word. Heights are in centimetres.
pub const TERRAIN_CHUNK_WORDS: usize = 1 + CHUNK * CHUNK + CHUNK * CHUNK / 4;

/// Replaces the contents of `out`, reusing its memory. `events` holds what
/// happened since the last snapshot, each with its tick. With a `view` it
/// contains only what that player can know. The events have to be theirs already.
pub fn write_snapshot(
    world: &World,
    view: Option<&View>,
    events: &[(u32, Event)],
    out: &mut Vec<i32>,
) {
    let seen = |e: &&Entity| view.is_none_or(|v| v.sees(world, e));
    let entities: Vec<&Entity> = world.entities().iter().filter(seen).collect();
    let [mut trenches, mut structures] = [world.trench_changes(), world.structure_changes()];
    if view.is_some() {
        // What was not told may not show in a counter either.
        let mut words = Vec::new();
        write_trenches(world, view, &mut words);
        write_mines(world, view, &mut words);
        trenches = state_hash(&words) as u32;
        words.clear();
        write_structures(world, view, &mut words);
        structures = state_hash(&words) as u32;
    }
    let mut levels = Vec::new();
    let mut units: Vec<UnitId> = entities.iter().map(|e| e.unit).collect();
    units.sort_unstable();
    units.dedup();
    for unit in units {
        let owner = world.units()[usize::from(unit.0)].owner;
        let level = world.level_of(unit);
        let ours = view.is_none_or(|v| v.player() == owner);
        let further = if ours { world.way_to_next(unit) } else { 0 };
        if level > 0 {
            levels.push(i32::from(unit.0) | i32::from(level) << 16 | i32::from(further) << 24);
        }
    }
    out.clear();
    out.extend([
        SNAPSHOT_VERSION,
        world.tick() as i32,
        entities.len() as i32,
        trenches as i32,
        events.len() as i32,
        structures as i32,
        view.map_or(0, |v| world.lost(v.player()).count()) as i32,
        (levels.len() / LEVEL_WORDS) as i32,
    ]);
    out.extend(entities.iter().map(|e| e.id.0 as i32));
    out.extend(entities.iter().map(|e| e.pos.x.raw()));
    out.extend(entities.iter().map(|e| e.pos.z.raw()));
    out.extend(entities.iter().map(|e| i32::from(e.unit.0)));
    let waits = world.who_waits();
    out.extend(entities.iter().map(|e| {
        let unit = &world.units()[usize::from(e.unit.0)];
        let told = unit.orders.front().filter(|_| {
            // Nobody can tell that of an enemy.
            view.is_none_or(|v| v.player() == unit.owner)
        });
        let order = match told {
            Some(_) if world.is_charging(unit.id) => 18,
            Some(_) if waits[usize::from(e.unit.0)] => 20,
            Some(order) => world.lays(order).map_or(order_number(told), laying_number),
            None => 0,
        };
        let flags = i32::from(e.is_working())
            | i32::from(unit.suppression >= SUPPRESSED) << 1
            | i32::from(unit.pinned) << 2
            | i32::from(e.target.is_some()) << 3
            | i32::from(e.berth.is_some()) << 4
            | (order & 7) << 5;
        let companion = e.is_companion().then(|| world.kind_of(e) + 1);
        i32::from(unit.kind)
            | i32::from(companion.unwrap_or(0)) << 8
            | i32::from(unit.owner.0) << 16
            | (world.role_of(e) as i32) << 21
            | (order >> 3 & 1) << 23
            | (order >> 4) << 20
            | flags << 24
    }));
    out.extend(entities.iter().map(|e| packed_way(e.facing)));
    out.extend(entities.iter().map(|e| {
        let unit = &world.units()[usize::from(e.unit.0)];
        let whole = world.data().unit(world.kind_of(e)).health;
        let health = (e.health * 100 + whole - 1) / whole;
        let (stage, done) = world.gun_of(e, 63);
        health
            | i32::from(world.is_dazed(e)) << 7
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
    for known in view.iter().flat_map(|v| world.lost(v.player())) {
        out.extend([
            i32::from(known.unit.0),
            i32::from(world.units()[usize::from(known.unit.0)].kind),
            known.at.x.raw(),
            known.at.z.raw(),
            known.last as i32,
        ]);
    }
    out.extend(levels);
    let before = out.len();
    let camps = world.skirmish().map_or(&[][..], |now| now.camps());
    for camp in camps {
        if view.is_none_or(|v| v.player() == camp.player) {
            write_ledger(world, camp.player, out);
        }
    }
    out[HEADER_WORDS - 1] |= ((out.len() - before) as i32) << 16;
}

const NO_WEAPON: u8 = 255;

/// To the simulation all of these are trenches. The player reads what it is.
fn laying_number(kind: LineKind) -> i32 {
    match kind {
        LineKind::LowWall => 11,
        LineKind::Wire => 13,
        LineKind::Mines => 14,
    }
}

fn order_number(order: Option<&Order>) -> i32 {
    match order {
        None => 0,
        Some(order) if order.patrol().is_some() => 8,
        Some(Order::Guard { .. }) => 9,
        Some(Order::Throw { what, .. }) => match what {
            Load::Smoke => 10,
            Load::Grenade => 15,
        },
        Some(Order::FallBack { .. }) => 16,
        Some(Order::Mend { .. }) => 17,
        Some(Order::Move { attack: false, .. }) => 1,
        Some(Order::Move { .. } | Order::Attack { .. }) => 2,
        Some(Order::Dig { .. }) => 3,
        Some(Order::Build { .. }) => 4,
        Some(Order::Enter { .. }) => 5,
        Some(Order::FireAt { held: 0, .. }) => 6,
        Some(Order::FireAt { .. }) => 7,
        Some(Order::Raze { .. }) => 19,
        // 20 is for those who wait for the others of their group.
        Some(Order::Pass { .. }) => 21,
    }
}

/// A vector of length 1 in one word.
fn packed_way(way: Vec2) -> i32 {
    ((way.x.raw() / 4) & 0xffff) | ((way.z.raw() / 4) << 16)
}

/// Where it hit a vehicle, if it did more there than in front.
fn weak_number(side: Option<Side>) -> i32 {
    match side {
        None | Some(Side::Front) => 0,
        Some(Side::Flank) => 1,
        Some(Side::Back) => 2,
    }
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
            high,
        } => {
            let head = 1 | i32::from(hit) << 16 | i32::from(high) << 17;
            words(head, weapon, by.0 as i32, from, to, weak_number(weak))
        }
        Event::ShotFrom {
            structure,
            weapon,
            from,
            to,
            hit,
            weak,
            high,
        } => {
            let head = 10 | i32::from(hit) << 16 | i32::from(high) << 17;
            words(
                head,
                weapon,
                structure.0.into(),
                from,
                to,
                weak_number(weak),
            )
        }
        Event::Launch {
            by,
            weapon,
            from,
            to,
            ticks,
        } => words(2, weapon, by.0 as i32, from, to, ticks as i32),
        Event::Blast { weapon, at, high } => words(3, weapon, -1, at, at, high.into()),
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
            shut_down,
        } => words(
            4 | i32::from(shut_down) << 16,
            weapon.unwrap_or(NO_WEAPON),
            entity.0 as i32,
            at,
            facing,
            i32::from(kind) | i32::from(owner) << 16,
        ),
        Event::Alarm { unit, at, way } => words(6, NO_WEAPON, unit.0.into(), at, way, 0),
        Event::Wreck {
            entity,
            at,
            facing,
            kind,
            owner,
        } => {
            let number = i32::from(kind) | i32::from(owner) << 16;
            words(7, NO_WEAPON, entity.0 as i32, at, facing, number)
        }
        Event::Throw {
            by,
            unit: _,
            what,
            weapon,
            from,
            to,
            lands,
            bursts,
        } => {
            let what = match what {
                Thrown::Smoke => 0,
                Thrown::Grenade => 1,
                Thrown::Inside => 2,
            };
            words(
                8 | what << 16,
                weapon.unwrap_or(NO_WEAPON),
                by.0 as i32,
                from,
                to,
                lands as i32 | (bursts as i32) << 16,
            )
        }
        Event::Burst {
            structure,
            at,
            unit,
        } => words(9, NO_WEAPON, unit.0.into(), at, at, structure.0.into()),
    }
}

/// What a player's side needs to look at the ground.
#[derive(Default, PartialEq, Eq, Debug)]
pub struct Sight {
    /// Nothing if there is no fog. The rest is empty then.
    pub eyes: Option<Vec<Eyes>>,
    /// The cells of enemies in sight.
    pub met: Vec<[i32; 2]>,
    /// The smoke that the player knows of.
    pub smoke: Vec<Disc>,
}

/// Whether there is fog, how many eyes and how many discs of smoke there are,
/// then x, z, height and range of each of the eyes, x, z and radius of each
/// disc, and x and z of every cell with an enemy in sight. Without a view it is
/// for somebody who only watches, and for them there is no fog.
pub fn write_eyes(world: &World, view: Option<&View>, out: &mut Vec<i32>) {
    out.clear();
    let view = view.filter(|_| world.has_fog());
    out.push(view.is_some().into());
    let Some(view) = view else { return };
    let eyes = world.lookouts(view.player());
    let smoke: Vec<Disc> = view
        .clouds(world)
        .filter_map(|cloud| cloud.disc(world.tick()))
        .collect();
    out.extend([eyes.len() as i32, smoke.len() as i32]);
    out.extend(eyes.iter().flat_map(|e| [e.x, e.z, e.cm, e.far]));
    out.extend(smoke.iter().flatten());
    out.extend(world.met(view.player()).flatten());
}

/// The other way round.
pub fn read_eyes(words: &[i32]) -> Option<Sight> {
    let (&foggy, rest) = words.split_first()?;
    if foggy == 0 {
        return Some(Sight::default());
    }
    let (&[eyes, smoke], rest) = rest.split_first_chunk()?;
    let (eyes, rest) = rest.split_at_checked(usize::try_from(eyes).ok()? * 4)?;
    let (smoke, met) = rest.split_at_checked(usize::try_from(smoke).ok()? * 3)?;
    let (eyes, _) = eyes.as_chunks();
    let eyes = eyes.iter().map(|&[x, z, cm, far]| Eyes { x, z, cm, far });
    Some(Sight {
        eyes: Some(eyes.collect()),
        met: met.as_chunks().0.to_vec(),
        smoke: smoke.as_chunks().0.to_vec(),
    })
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

/// Does to a ground what was written by `write_terrain`. One of another size is
/// replaced, which takes all chunks.
pub fn read_terrain(words: &[i32], terrain: &mut Terrain) -> Result<(), String> {
    let (&[version, size, chunk_size, count], chunks) =
        words.split_first_chunk().ok_or("no terrain header")?;
    if (version, chunk_size) != (TERRAIN_VERSION, CHUNK as i32) {
        return Err("another version of terrain".into());
    }
    if size as usize != terrain.size() {
        *terrain = Terrain::flat(size as usize);
    }
    let per_side = terrain.size() / CHUNK;
    if chunks.len() != count as usize * TERRAIN_CHUNK_WORDS {
        return Err("terrain is cut off".into());
    }
    for words in chunks.as_chunks::<TERRAIN_CHUNK_WORDS>().0 {
        let (heights, surfaces) = words[1..].split_at(CHUNK * CHUNK);
        let chunk = words[0] as usize;
        let (left, top) = (chunk % per_side * CHUNK, chunk / per_side * CHUNK);
        for (i, &height) in heights.iter().enumerate() {
            let surface = surfaces[i / 4].to_le_bytes()[i % 4];
            let surface = Surface::from_number(surface).ok_or("no such surface")?;
            let (x, z) = (left + i % CHUNK, top + i / CHUNK);
            terrain.put(x, z, height >> 16, (height as i16).into(), surface);
        }
    }
    Ok(())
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
        write_snapshot(&world, None, &[], &mut out);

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
        write_snapshot(&w, None, &[], &mut out);
        let n = w.entities().len();
        let packed = &out[HEADER_WORDS + 4 * n..][..n];
        let mut told: Vec<u32> = packed.iter().map(|&p| p as u32 >> 29).collect();
        told.dedup();
        assert_eq!(told, [0, 1, 3, 4, 2, 5, 6, 7]);
    }

    #[test]
    fn it_says_who_patrols_guards_or_lays_smoke_and_the_owner_stays_readable() {
        use crate::testing::battle::{field, spawn};
        let mut w = field();
        let [one, two] = [3_000, 6_000].map(|x| spawn(&mut w, 1, "squad", [x, 3_000]));
        let patrol = Action::Patrol {
            units: alloc::vec![one],
            to_cm: [3_000, 9_000],
            queue: false,
            together: false,
        };
        let guard = Action::Guard {
            units: alloc::vec![two],
            target: one,
            queue: false,
        };
        for action in [patrol, guard] {
            assert!(w.apply(PlayerId(1), &action));
        }
        let mut out = Vec::new();
        write_snapshot(&w, None, &[], &mut out);
        let n = w.entities().len();
        let packed = &out[HEADER_WORDS + 4 * n..][..n];
        for (&packed, order) in packed.iter().zip([8, 8, 8, 8, 9, 9, 9, 9]) {
            let packed = packed as u32;
            assert_eq!(packed >> 29 | packed >> 20 & 8, order);
            assert_eq!(packed >> 16 & 127, 1, "the owner");
        }
        let fall_back = Action::FallBack {
            units: alloc::vec![one],
        };
        w.find_homes();
        assert!(w.apply(PlayerId(1), &fall_back));
        write_snapshot(&w, None, &[], &mut out);
        let packed = out[HEADER_WORDS + 4 * n] as u32;
        assert_eq!(packed >> 29 | packed >> 20 & 8 | packed >> 16 & 16, 16);
        assert_eq!(packed >> 16 & 15, 1, "the owner");
        assert_eq!(packed >> 21 & 3, 0, "the role");
        let smoke = Order::Throw {
            what: Load::Smoke,
            at: Vec2::ZERO,
            way: None,
            held: 0,
            over: false,
        };
        assert_eq!(order_number(Some(&smoke)), 10);
        let (target, at) = (one, Vec2::ZERO);
        assert_eq!(order_number(Some(&Order::Mend { target, at })), 17);
    }

    #[test]
    fn a_side_is_told_which_of_its_units_wait_for_the_others() {
        use crate::testing::battle::{run, spawn};
        use crate::testing::matches::{ME, THEM, begun, place, raze_with};
        let mut w = begun();
        w.declare_truce();
        let keep = place(&mut w, ME, "keep", [2_400, 1_500]);
        let units = [8_000, 12_500].map(|z| spawn(&mut w, 1, "beasts", [2_400, z]));
        assert!(raze_with(&mut w, &units, keep, true));
        run(&mut w, 60);
        let told = |player: PlayerId, unit: crate::command::UnitId| {
            let mut out = Vec::new();
            write_snapshot(&w, Some(&View::new(player, &w)), &[], &mut out);
            let n = out[2] as usize;
            let units = &out[HEADER_WORDS + 3 * n..][..n];
            let at = units.iter().position(|&u| u == i32::from(unit.0))?;
            let packed = out[HEADER_WORDS + 4 * n + at] as u32;
            Some(packed >> 29 | packed >> 20 & 8 | packed >> 16 & 16)
        };
        assert_eq!(units.map(|unit| told(THEM, unit)), [Some(20), Some(19)]);
        assert!(
            units
                .iter()
                .all(|&unit| told(ME, unit).is_none_or(|order| order == 0))
        );
    }

    #[test]
    fn a_side_is_told_which_of_its_squads_charge() {
        use crate::testing::SHIPPED;
        use crate::testing::battle::{go, spawn, until};
        let mut land = Terrain::flat(128);
        land.dig_trench(&[[4_000, 8_000], [9_000, 8_000]]);
        let mut w = World::new(GameData::from_json(SHIPPED).unwrap(), land, 1);
        spawn(&mut w, 0, "rifle_squad", [6_400, 8_000]);
        let squads = [5_000, 6_400, 7_800].map(|x| spawn(&mut w, 1, "rifle_squad", [x, 4_500]));
        for squad in squads {
            go(&mut w, 1, squad, [6_400, 11_000], true);
        }
        until(&mut w, 200, |w| w.is_charging(squads[1]));
        let told = |player: u8| {
            let mut out = Vec::new();
            let view = View::new(PlayerId(player), &w);
            write_snapshot(&w, Some(&view), &[], &mut out);
            let n = out[2] as usize;
            let units = &out[HEADER_WORDS + 3 * n..][..n];
            let at = units
                .iter()
                .position(|&unit| unit == i32::from(squads[1].0));
            let packed = out[HEADER_WORDS + 4 * n + at.unwrap()] as u32;
            assert_eq!(packed >> 16 & 15, 1, "the owner");
            packed >> 29 | packed >> 20 & 8 | packed >> 16 & 16
        };
        assert_eq!([told(1), told(0)], [18, 0]);
    }

    #[test]
    fn what_somebody_lays_is_told_from_digging_and_only_to_its_owner() {
        use crate::testing::battle::{field, spawn};
        let mut w = field();
        let units = [3_000, 6_000].map(|x| spawn(&mut w, 1, "sappers", [x, 3_000]));
        let lay = Action::LayWall {
            units: alloc::vec![units[0]],
            line_cm: alloc::vec![[2_000, 3_550], [3_000, 3_550]],
            queue: false,
        };
        let dig = Action::Dig {
            units: alloc::vec![units[1]],
            line_cm: alloc::vec![[5_000, 3_550], [6_000, 3_550]],
            queue: false,
        };
        let wire = Action::LayWire {
            units: alloc::vec![spawn(&mut w, 1, "moles", [9_000, 3_000])],
            line_cm: alloc::vec![[8_000, 3_500], [9_000, 3_500]],
            queue: false,
        };
        for action in [lay, dig, wire] {
            assert!(w.apply(PlayerId(1), &action));
        }
        let orders = |view: Option<&View>| {
            let mut out = Vec::new();
            write_snapshot(&w, view, &[], &mut out);
            let n = w.entities().len();
            let packed = out[HEADER_WORDS + 4 * n..][..n].iter().map(|&p| p as u32);
            let packed: Vec<u32> = packed.collect();
            assert!(packed.iter().all(|p| p >> 16 & 127 == 1), "the owner");
            packed.iter().map(|p| p >> 29 | p >> 20 & 8).collect()
        };
        let all: Vec<u32> = orders(None);
        assert_eq!(all, [11, 11, 11, 11, 3, 3, 3, 3, 13, 13]);
        assert_eq!(orders(Some(&View::new(PlayerId(1), &w))), all);
        assert_eq!(orders(Some(&View::new(PlayerId(0), &w))), [0; 10]);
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
        write_snapshot(&world, None, &[], &mut out);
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
            write_snapshot(world, None, &[], &mut out);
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
            write_snapshot(&world, None, &[], &mut out);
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
        write_snapshot(&world, None, &events, &mut out);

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
    fn it_ends_with_what_units_have_learned_as_far_as_the_player_can_tell() {
        use crate::testing::battle::*;
        let mut w = school();
        let mine = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        spawn(&mut w, 0, "truck", [6_000, 3_000]);
        let theirs = spawn(&mut w, 1, "tank", [3_000, 6_000]);
        let hidden = spawn(&mut w, 1, "tank", [3_000, 12_500]);
        let levels = |w: &World, view: Option<&View>| {
            let mut out = Vec::new();
            write_snapshot(w, view, &[], &mut out);
            let all = out.split_off(out.len() - out[7] as usize);
            let marks = out[6] as usize * MARK_WORDS;
            assert_eq!(out.len(), HEADER_WORDS + out[2] as usize * COLUMNS + marks);
            all.iter()
                .map(|w| (w & 0xffff, w >> 16 & 255, w >> 24))
                .collect::<Vec<_>>()
        };
        assert_eq!(levels(&w, None), []);
        w.season(mine, 140);
        w.season(theirs, 140);
        w.season(hidden, 1_000);
        w.raise_fog();
        assert_eq!(levels(&w, None), [(0, 1, 40), (2, 1, 40), (3, 2, 100)]);
        let ours = View::new(PlayerId(0), &w);
        assert_eq!(levels(&w, Some(&ours)), [(0, 1, 40), (2, 1, 0)]);

        // Each once, also if some of them came later than others.
        w.thin_out(mine, 2);
        w.find_homes();
        let units = [mine].to_vec();
        assert!(w.apply(PlayerId(0), &Action::FallBack { units }));
        until(&mut w, 2_000, |w| w.entities().last().unwrap().unit == mine);
        w.season(mine, 140);
        let units: Vec<i32> = levels(&w, None).iter().map(|level| level.0).collect();
        assert_eq!(units, [0, 2, 3]);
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

    #[test]
    fn what_was_written_of_the_ground_can_be_read_again() {
        let mut ground = Terrain::flat(2 * CHUNK);
        ground.shape(40, 3, 250, Surface::Rock);
        ground.explode(Vec2::from_cm([1_500, 1_500]), 200, 80);
        ground.dig_trench(&[[4_000, 4_000], [5_500, 5_500]]);
        let (mut seen, mut words) = (Vec::new(), Vec::new());
        let mut copy = Terrain::flat(CHUNK);
        let same = |a: &Terrain, b: &Terrain| {
            let size = a.size();
            let cells = (0..size).flat_map(|z| (0..size).map(move |x| (x, z)));
            cells.clone().count() == size * size
                && cells.into_iter().all(|(x, z)| {
                    a.height_cm(x, z) == b.height_cm(x, z)
                        && a.original_cm(x, z) == b.original_cm(x, z)
                        && a.surface(x, z) == b.surface(x, z)
                })
        };
        for more in 0..2 {
            write_terrain(&ground, &mut seen, &mut words);
            read_terrain(&words, &mut copy).unwrap();
            assert!(
                copy.size() == ground.size() && same(&ground, &copy),
                "{more}"
            );
            ground.explode(Vec2::from_cm([4_500, 1_500]), 200, 80);
            assert!(!same(&ground, &copy));
        }
        assert!(read_terrain(&words[..words.len() - 1], &mut copy).is_err());
        assert!(read_terrain(&[], &mut copy).is_err());
    }

    #[test]
    fn whoever_only_watches_gets_the_figures_of_all_sides() {
        use crate::ledger::write_ledger;
        use crate::testing::matches::{ME, THEM, begun};
        let w = begun();
        let mut words = Vec::new();
        write_snapshot(&w, None, &[], &mut words);
        let mut both = Vec::new();
        write_ledger(&w, ME, &mut both);
        let one = both.len();
        write_ledger(&w, THEM, &mut both);
        assert!(both.len() > one);
        assert_eq!(words[HEADER_WORDS - 1] >> 16, both.len() as i32);
        assert_eq!(words[words.len() - both.len()..], both);
    }

    #[test]
    fn whoever_only_watches_sees_all_of_the_ground() {
        use crate::testing::battle::*;
        let mut w = field();
        spawn(&mut w, 0, "squad", [3_000, 3_000]);
        w.raise_fog();
        let mut words = Vec::new();
        write_eyes(&w, None, &mut words);
        assert_eq!(read_eyes(&words), Some(Sight::default()));
        assert!(w.has_fog(), "it is still there for those who fight");
    }

    #[test]
    fn eyes_are_read_as_they_were_written() {
        use crate::command::PlayerId;
        use crate::testing::battle::*;
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [3_000, 3_000]);
        spawn(&mut w, 0, "truck", [6_000, 3_000]);
        spawn(&mut w, 1, "tank", [6_000, 6_000]);
        w.raise_fog();
        let mut words = Vec::new();
        write_eyes(&w, Some(&View::new(PlayerId(0), &w)), &mut words);
        let Sight { eyes, met, smoke } = read_eyes(&words).unwrap();
        assert_eq!(smoke, [[0; 3]; 0]);
        let eyes = eyes.unwrap();
        // One of the squad looks out for those beside them.
        assert_eq!(eyes.len(), 2);
        assert_eq!([eyes[1].x, eyes[1].z], [60, 30]);
        assert!(eyes[1].far > eyes[0].far, "{eyes:?}");
        assert_eq!(met, [[60, 60]]);
        assert!(read_eyes(&words[..4]).is_none());
        assert!(crate::testing::battle::smoke(
            &mut w,
            &[squad],
            [3_000, 4_500],
            false
        ));
        run(&mut w, 150);
        write_eyes(&w, Some(&View::new(PlayerId(0), &w)), &mut words);
        let sight = read_eyes(&words).unwrap();
        assert_eq!(sight.eyes.unwrap().len(), 2);
        assert_eq!(sight.met, [[60, 60]]);
        assert_eq!(sight.smoke.len(), 2);
        for [x, z, radius] in sight.smoke {
            assert!((x - 3_000).abs() < 500 && (z - 4_500).abs() < 100);
            assert_eq!(radius, 450);
        }
        w.lift_fog();
        write_eyes(&w, Some(&View::new(PlayerId(0), &w)), &mut words);
        assert_eq!(read_eyes(&words), Some(Sight::default()));
        assert_eq!(read_eyes(&[]), None);
    }
}
