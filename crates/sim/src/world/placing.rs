//! Where those begin who are put on the map, by a scenario or in a sandbox.
//!
//! Whoever is put into rock, or up on a ledge, could never leave it, and nobody
//! could get at them. So they begin at the nearest place from where they can get
//! about.

use super::World;
use crate::data::UnitKindId;
use crate::fx::Vec2;
use crate::nav::{ClassId, NavGrid};
use alloc::vec::Vec;

/// The ground of one movement class.
pub struct Ground {
    class: ClassId,
    grid: NavGrid,
    /// The parts of it that are large enough to get about in.
    wide: Vec<u32>,
}

impl World {
    /// Where a unit of some kind begins that is put at a point. What had to be
    /// worked out for that is kept in `known`, for as long as the ground stays the
    /// same.
    pub fn place_for(&self, kind: UnitKindId, at: Vec2, known: &mut Vec<Ground>) -> Vec2 {
        let class = self.data.unit(kind).movement;
        let ground = known.iter().position(|ground| ground.class == class);
        let ground = ground.unwrap_or_else(|| {
            // Bringing the regions up to date would change the state.
            let mut grid = self.plain_grid(kind).clone();
            grid.refresh_regions();
            let wide = grid.wide_regions();
            known.push(Ground { class, grid, wide });
            known.len() - 1
        });
        let Ground { grid, wide, .. } = &known[ground];
        if grid.gets_to(grid.cell_at(at), wide) {
            return at;
        }
        let open = |cell| !grid.trapped(cell) && wide.contains(&grid.region(cell));
        let nearest = grid.nearest(at, grid.size(), open);
        nearest.map_or(at, |cell| grid.centre(cell))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::fx::Fx;
    use crate::scenario::Scenario;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::{DATA, SHIPPED};
    use alloc::string::{String, ToString};
    use serde_json::{Map, Value};

    /// A block of rock from 40 to 88 and from 40 to 60 m. One can stand on it, but
    /// not get up there.
    fn with_rock() -> Terrain {
        let mut t = Terrain::flat(128);
        for x in 40..88 {
            for z in 40..60 {
                t.shape(x, z, 1_000, Surface::Rock);
            }
        }
        t
    }

    fn put(w: &mut World, player: u8, kind: &str, at_cm: [i32; 2]) {
        let kind = kind.into();
        w.allow_sandbox();
        assert!(w.apply(PlayerId(player), &Action::Spawn { kind, at_cm }));
    }

    #[test]
    fn a_breaker_gets_at_a_tank_wherever_that_was_put() {
        for z in [4_020, 5_100, 5_950] {
            let mut w = World::new(GameData::from_json(SHIPPED).unwrap(), with_rock(), 1);
            put(&mut w, 0, "heavy_vehicle", [6_400, z]);
            w.entities[0].weapon = None;
            let full = w.entities[0].health;
            put(&mut w, 1, "breaker", [6_400, 9_500]);
            for _ in 0..900 {
                w.step();
            }
            let apart = (w.entities[0].pos - w.entities[w.entities.len() - 1].pos).length();
            let hit = w.entities[0].health < full;
            assert!(hit, "put at {z}, it is {} cm away", apart.to_cm());
        }
    }

    #[test]
    fn whoever_can_get_about_begins_exactly_where_they_were_put() {
        let mut t = with_rock();
        // Whoever is in this hole climbs out of it.
        for x in 20..26 {
            for z in 20..26 {
                t.shape(x, z, -400, Surface::Soil);
            }
        }
        let w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        for kind in ["squad", "truck"] {
            let kind = w.data.find_unit(kind).unwrap();
            for at in [[1_234, 5_678], [2_310, 2_290], [6_400, 6_390]] {
                let at = Vec2::from_cm(at);
                assert_eq!(w.place_for(kind, at, &mut Vec::new()), at);
            }
            let up = Vec2::from_cm([6_400, 5_500]);
            let down = w.place_for(kind, up, &mut Vec::new());
            let away = (down - up).length();
            assert!(
                down.z > Fx::from_int(60) && away < Fx::from_int(9),
                "{down:?}"
            );
        }
    }

    #[test]
    fn a_map_in_two_parts_has_room_in_both() {
        let mut t = Terrain::flat(128);
        for x in 0..128 {
            t.shape(x, 40, 1_000, Surface::Rock);
        }
        let w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        let truck = w.data.find_unit("truck").unwrap();
        for z in [2_000, 9_000] {
            let at = Vec2::from_cm([6_400, z]);
            assert_eq!(w.place_for(truck, at, &mut Vec::new()), at);
        }
    }

    #[test]
    fn so_do_those_of_a_scenario_and_those_who_come_later() {
        // Straight across a ridge, from one side to the other.
        let put = |player: u8, kind: &str| {
            let units = (48..80).step_by(2).map(|z| {
                alloc::format!(r#"{{"player":{player},"kind":"{kind}","at_cm":[6400,{z}50]}}"#)
            });
            units.collect::<Vec<_>>().join(",")
        };
        let json = alloc::format!(
            r#"{{"name":"t","seed":1,"ticks":1,"truce":true,
            "map":{{"size_m":128,"ridges":[{{"line_cm":[[3000,6400],[9800,6400]],
                "height_cm":1100,"width_cm":2600,"flank_cm":420}}]}},
            "units":[{}],"waves":[{{"tick":5,"units":[{}]}}]}}"#,
            put(0, "truck"),
            put(1, "tank")
        );
        let data = GameData::from_json(DATA).unwrap();
        let mut w = Scenario::from_json(&json).unwrap().build(&data, 1).unwrap();
        let mut looked_at = 0;
        for _ in 0..7 {
            // Those who have just come have not been pushed about yet.
            for e in w.entities.iter().skip(looked_at) {
                let mut grid = w.grid_of(e).clone();
                grid.refresh_regions();
                let cell = grid.cell_at(e.pos);
                let there = grid.gets_to(cell, &grid.wide_regions());
                assert!(there, "{:?}", e.pos.to_cm());
            }
            looked_at = w.entities.len();
            w.step();
        }
        assert_eq!(looked_at, 32);
    }

    /// They are there to measure with, so all of them have to be in the battle.
    #[test]
    fn the_big_battles_put_nobody_where_they_cannot_get_about() {
        let read = |text| serde_json::from_str::<Map<String, Value>>(text).unwrap();
        let data = GameData::from_json(SHIPPED).unwrap();
        let first = include_str!("../../../../scenarios/big-battle.json");
        for text in [
            first,
            include_str!("../../../../scenarios/big-battle-seen.json"),
            include_str!("../../../../scenarios/big-battle-cleared.json"),
            include_str!("../../../../scenarios/big-battle-obstacles.json"),
        ] {
            let mut all = read(first);
            all.extend(read(text));
            all.remove("like");
            let scenario = Scenario::from_json(&Value::Object(all).to_string()).unwrap();
            let world = scenario.build(&data, scenario.seed).unwrap();
            let mut known = Vec::new();
            for unit in &scenario.units {
                let (kind, at) = (data.find_unit(&unit.kind).unwrap(), unit.at_cm);
                let begins = world.place_for(kind, Vec2::from_cm(at), &mut known);
                assert_eq!(begins.to_cm(), at, "{} in {}", unit.kind, scenario.name);
            }
        }
    }
}
