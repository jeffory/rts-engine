//! Compact copy of what the renderer needs, as one block of 32-bit words.

use crate::world::World;
use alloc::vec::Vec;

/// Bump this when the layout changes. `web/src/sim/snapshot.ts` checks it.
pub const SNAPSHOT_VERSION: i32 = 1;
/// Version, tick, entity count, reserved.
pub const HEADER_WORDS: usize = 4;
/// Entity id, x, z, unit id, kind | owner << 16. Positions are raw 16.16.
pub const COLUMNS: usize = 5;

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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::PlayerId;
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::world::World;
    use alloc::vec::Vec;

    #[test]
    fn lays_out_a_header_then_one_column_per_field() {
        let data = GameData::from_json(
            r#"{"a":{"members":1,"speed_cm_s":100,"spacing_cm":100},"b":{"members":2,"speed_cm_s":100,"spacing_cm":100}}"#,
        )
        .unwrap();
        let mut world = World::new(data, 64, 1);
        world.spawn_unit(PlayerId(0), 0, Vec2::from_cm([100, 200]));
        world.spawn_unit(PlayerId(3), 1, Vec2::from_cm([500, 600]));
        world.step();

        let mut out = Vec::new();
        write_snapshot(&world, &mut out);

        let n = 3;
        assert_eq!(out.len(), HEADER_WORDS + n * COLUMNS);
        assert_eq!(&out[..3], &[SNAPSHOT_VERSION, 1, n as i32]);
        let column = |c: usize| &out[HEADER_WORDS + c * n..HEADER_WORDS + (c + 1) * n];
        assert_eq!(column(0), &[0, 1, 2], "entity ids");
        assert_eq!(column(1)[0], world.entities()[0].pos.x.raw(), "x");
        assert_eq!(column(2)[2], world.entities()[2].pos.z.raw(), "z");
        assert_eq!(column(3), &[0, 1, 1], "unit ids");
        assert_eq!(column(4), &[0, 1 | 3 << 16, 1 | 3 << 16], "kind and owner");
    }
}
