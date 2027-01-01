//! Whoever flies is above everything on the ground. The rules for it are where the ones
//! for all others are, and what they come to is tried out here.

#[cfg(test)]
mod tests {
    use super::super::*;
    use crate::structure::Site;
    use crate::terrain::Surface;
    use crate::testing::battle::{self, airfield, run, spawn};
    use crate::testing::{SHIPPED, matches};
    use crate::world::combat::Harm;
    use alloc::vec;

    const ME: u8 = 0;
    const THEM: u8 = 1;

    fn go(w: &mut World, unit: UnitId, to: [i32; 2]) {
        battle::go(w, ME, unit, to, false);
    }

    fn at(w: &World, unit: UnitId) -> Vec<Vec2> {
        let all = w.entities.iter().filter(|e| e.unit == unit);
        all.map(|e| e.pos).collect()
    }

    fn health(w: &World, unit: UnitId) -> i32 {
        let all = w.entities.iter().filter(|e| e.unit == unit);
        all.map(|e| e.health).sum()
    }

    /// Steps until a unit has nothing to do.
    fn arrive(w: &mut World, unit: UnitId) -> u32 {
        for tick in 1..600 {
            w.step();
            if w.unit_is_idle(unit) {
                return tick;
            }
        }
        panic!("it never gets there");
    }

    /// A wall of rock right across the map, ten metres high.
    fn walled() -> Terrain {
        let mut ground = Terrain::flat(128);
        for x in 0..128 {
            for z in 60..64 {
                ground.shape(x, z, 1_000, Surface::Rock);
            }
        }
        ground
    }

    #[test]
    fn whoever_flies_goes_straight_over_what_stops_everybody_else() {
        let mut w = airfield(walled());
        let ship = spawn(&mut w, ME, "gunship", [6_400, 5_000]);
        let squad = spawn(&mut w, ME, "squad", [3_000, 5_000]);
        go(&mut w, ship, [6_400, 8_000]);
        go(&mut w, squad, [3_000, 8_000]);
        let ticks = arrive(&mut w, ship);
        assert!(ticks < 100, "{ticks}");
        let there = at(&w, ship)[0];
        assert!((there - Vec2::from_cm([6_400, 8_000])).length() < Fx::from_int(1));
        assert!(at(&w, squad).iter().all(|p| p.z < Fx::from_int(60)));
    }

    #[test]
    fn it_can_stop_above_a_cliff_and_a_house_too() {
        let mut w = airfield(walled());
        battle::hut(&mut w, [3_000, 8_000]);
        for place in [[6_400, 6_200], [3_000, 8_000]] {
            let ship = spawn(&mut w, ME, "gunship", [6_400, 3_000]);
            go(&mut w, ship, place);
            arrive(&mut w, ship);
            let off = (at(&w, ship)[0] - Vec2::from_cm(place)).length();
            assert!(off < Fx::from_int(1), "{place:?}: {off:?}");
            w.kill(ship);
            w.step();
        }
    }

    #[test]
    fn every_place_is_open_to_whoever_flies() {
        let mut w = airfield(walled());
        let ship = spawn(&mut w, ME, "gunship", [6_400, 5_000]);
        let squad = spawn(&mut w, ME, "squad", [3_000, 5_000]);
        assert!(w.open_to(&[ship]).iter().all(|&cells| cells == u32::MAX));
        assert_ne!(w.open_to(&[squad]), w.open_to(&[ship]));
        assert_eq!(w.open_to(&[squad, ship]), w.open_to(&[ship]));
    }

    /// Somebody who flies and a squad, sent off together. Where they are when both have
    /// nothing more to do, and how far apart they were at most before one was there.
    fn sent_together(ground: Terrain, to_cm: [i32; 2]) -> (Vec2, Vec2, Fx) {
        let mut w = airfield(ground);
        let ship = spawn(&mut w, ME, "gunship", [6_400, 3_000]);
        let squad = spawn(&mut w, ME, "squad", [5_600, 3_000]);
        let action = Action::Move {
            units: vec![ship, squad],
            to_cm,
            queue: false,
            attack: false,
            towards_cm: None,
            together: true,
        };
        assert!(w.apply(PlayerId(ME), &action));
        let mut most = Fx::ZERO;
        for _ in 0..900 {
            w.step();
            let idle = [ship, squad].map(|unit| w.unit_is_idle(unit));
            let [a, b] = [ship, squad].map(|unit| at(&w, unit)[0]);
            if idle == [false; 2] {
                most = most.max((a - b).length());
            } else if idle == [true; 2] {
                return (a, b, most);
            }
        }
        panic!("one of them waits for ever");
    }

    #[test]
    fn sent_with_a_squad_it_flies_as_fast_as_they_walk() {
        let to = [6_400, 9_000];
        let (ship, squad, apart) = sent_together(Terrain::flat(128), to);
        assert!((ship - Vec2::from_cm(to)).length() < Fx::from_int(12));
        assert!((squad - Vec2::from_cm(to)).length() < Fx::from_int(12));
        assert!(apart < Fx::from_int(16), "{apart:?}");
    }

    #[test]
    fn it_does_not_wait_for_a_squad_that_cannot_get_there() {
        let to = [6_400, 9_000];
        let (ship, squad, _) = sent_together(walled(), to);
        assert!((ship - Vec2::from_cm(to)).length() < Fx::from_int(12));
        assert!(squad.z < Fx::from_int(60));
    }

    #[test]
    fn those_in_the_air_and_those_on_the_ground_are_not_in_each_others_way() {
        let mut w = airfield(Terrain::flat(128));
        let ship = spawn(&mut w, ME, "gunship", [6_400, 6_400]);
        let squad = spawn(&mut w, ME, "squad", [6_400, 3_000]);
        let alone = {
            let mut w = airfield(Terrain::flat(128));
            spawn(&mut w, ME, "truck", [1_000, 1_000]);
            let squad = spawn(&mut w, ME, "squad", [6_400, 3_000]);
            go(&mut w, squad, [6_400, 6_400]);
            arrive(&mut w, squad);
            at(&w, squad)
        };
        go(&mut w, squad, [6_400, 6_400]);
        arrive(&mut w, squad);
        assert_eq!(at(&w, ship), [Vec2::from_cm([6_400, 6_400])]);
        for (a, b) in at(&w, squad).into_iter().zip(alone) {
            assert!((a - b).length() < Fx::from_int(1), "{a:?} {b:?}");
        }
    }

    #[test]
    fn two_in_the_air_keep_apart() {
        let mut w = airfield(Terrain::flat(128));
        let ships = [5_000, 7_800].map(|x| spawn(&mut w, ME, "gunship", [x, 6_400]));
        for ship in ships {
            go(&mut w, ship, [6_400, 6_400]);
        }
        for ship in ships {
            arrive(&mut w, ship);
        }
        let [a, b] = ships.map(|ship| at(&w, ship)[0]);
        assert!((a - b).length() > Fx::from_cm(480), "{a:?} {b:?}");
    }

    #[test]
    fn nobody_in_the_air_is_in_the_way_of_a_house() {
        let mut w = airfield(Terrain::flat(128));
        spawn(&mut w, ME, "gunship", [6_400, 6_400]);
        let hut = w.data().find_structure("hut").unwrap();
        let site = Site::new(Vec2::from_cm([6_400, 6_400]), Vec2::from_cm([6_400, 0]));
        assert!(w.has_room(PlayerId(ME), hut, site));
        spawn(&mut w, THEM, "tank", [6_400, 6_400]);
        assert!(!w.has_room(PlayerId(ME), hut, site));
    }

    /// What a gunship is left with after so many ticks near an enemy.
    fn left_after(kind: &str, ticks: u32) -> i32 {
        let mut w = airfield(Terrain::flat(128));
        let ship = spawn(&mut w, ME, "gunship", [6_400, 6_400]);
        spawn(&mut w, THEM, kind, [6_400, 7_200]);
        let full = health(&w, ship);
        for _ in 0..ticks {
            w.step();
        }
        health(&w, ship) * 100 / full
    }

    #[test]
    fn only_what_can_be_pointed_up_there_does_harm() {
        for kind in ["tank", "mortars", "stomper", "beasts"] {
            assert_eq!(left_after(kind, 300), 100, "{kind}");
        }
        assert!(left_after("squad", 300) < 100);
        assert!(left_after("flak", 300) < left_after("squad", 300));
    }

    /// Whether a whole flock goes for the mortars, with a squad a little closer to it.
    fn prey_of(picks: bool) -> bool {
        let claws = r#""eyes_cm": 1200, "charges_cm": 3000, "weapons": [["claws", 6]]"#;
        let picky = alloc::format!(r#""picks_harmless": {picks}, {claws}"#);
        let rifles = r#""eyes_cm": 1200, "weapons": [["rifle", 6]]"#;
        let data = crate::testing::battle::with_flyers().replacen(rifles, &picky, 1);
        assert!(data.contains(&picky));
        let mut w = World::new(GameData::from_json(&data).unwrap(), Terrain::flat(128), 1);
        let flock = spawn(&mut w, THEM, "flock", [6_400, 4_400]);
        spawn(&mut w, ME, "squad", [6_100, 6_200]);
        let mortars = spawn(&mut w, ME, "mortars", [6_900, 6_200]);
        // Not all of them look for somebody in the same step.
        run(&mut w, 10);
        let targets = w.entities.iter().filter(|e| e.unit == flock);
        let mut units = targets.map(|e| w.entities[w.index_of(e.target.unwrap())].unit);
        units.all(|unit| unit == mortars)
    }

    #[test]
    fn who_picks_the_harmless_goes_past_those_who_can_shoot_at_it() {
        assert!(prey_of(true));
        assert!(!prey_of(false));
    }

    #[test]
    fn a_rifle_does_a_part_of_its_harm_to_them() {
        let w = airfield(Terrain::flat(128));
        let kind = |name: &str| w.data().unit(w.data().find_unit(name).unwrap());
        let all = w.data().weapons();
        let rifle = all.iter().find(|weapon| weapon.name == "rifle").unwrap();
        let side = crate::armour::Side::Front;
        let [low, high] = ["drones", "flock"].map(|name| kind(name).armour.harm(rifle, side));
        assert_eq!((low, high), (100, 25));
    }

    fn hurt_by(weapon: &str, high: bool) -> [bool; 2] {
        let mut w = airfield(Terrain::flat(128));
        let there = [6_400, 6_400];
        let flock = spawn(&mut w, ME, "flock", there);
        let squad = spawn(&mut w, ME, "squad", there);
        let place = w.data().weapons().iter().position(|one| one.name == weapon);
        let weapon = place.unwrap() as crate::weapon::WeaponId;
        let mut harm = Harm::default();
        let burst = combat::Burst {
            weapon,
            blast: w.data().weapon(weapon).blast.unwrap(),
            from: Vec2::from_cm(there),
            at: Vec2::from_cm(there),
            high,
        };
        w.go_off(burst, None, &mut harm);
        [flock, squad].map(|unit| {
            let hit = |&(e, health, _): &(usize, i32, _)| w.entities[e].unit == unit && health > 0;
            harm.wounds.iter().any(hit)
        })
    }

    #[test]
    fn a_burst_up_there_harms_nobody_below_and_the_other_way_round() {
        assert_eq!(hurt_by("flak", true), [true, false]);
        assert_eq!(hurt_by("mortar", false), [false, true]);
    }

    #[test]
    fn one_burst_takes_several_of_a_flock() {
        let mut w = airfield(Terrain::flat(128));
        let flock = spawn(&mut w, ME, "flock", [6_400, 6_400]);
        spawn(&mut w, THEM, "flak", [6_400, 9_000]);
        let whole = |w: &World| {
            let all = w.entities.iter().filter(|e| e.unit == flock);
            all.filter(|e| e.health == 30).count()
        };
        // It fires once a second, so whoever is hurt in the same step was hurt by one.
        let most = (0..400).map(|_| {
            let before = whole(&w);
            w.step();
            before - whole(&w)
        });
        assert!(most.max() > Some(1));
    }

    /// A field with everything that the game has.
    fn real() -> World {
        World::new(GameData::from_json(SHIPPED).unwrap(), Terrain::flat(128), 1)
    }

    /// The same as a match, in which nobody has any units yet. The base of the enemy is
    /// too far away from this place for its guns.
    const PLACE: [i32; 2] = [3_000, 9_000];

    fn real_match() -> World {
        let data = GameData::from_json(SHIPPED).unwrap();
        let sides = matches::scenario_of("guild", "swarm");
        let mut w = sides.build(&data, 1).unwrap();
        for unit in w.units().iter().map(|u| u.id).collect::<Vec<_>>() {
            w.kill(unit);
        }
        w
    }

    fn walls(w: &World, id: crate::structure::StructureId) -> Fx {
        w.structure(id).map_or(Fx::ZERO, |s| s.health)
    }

    #[test]
    fn a_lifter_tears_down_what_is_small_too_from_every_side() {
        for kind in ["bunker", "sentry_gun", "rivet_tower", "nest", "barracks"] {
            for from in [[3_000, 11_500], [6_000, 9_000], [600, 7_600]] {
                let mut w = real_match();
                let house = matches::place(&mut w, PlayerId(THEM), kind, PLACE);
                let lifter = spawn(&mut w, ME, "lifter", from);
                assert!(matches::raze(&mut w, lifter, house));
                let whole = walls(&w, house);
                run(&mut w, 600);
                assert!(walls(&w, house) < whole, "{kind} from {from:?}");
            }
        }
    }

    #[test]
    fn a_lifter_gets_at_those_inside_a_bunker() {
        let mut w = real();
        let bunker = matches::place(&mut w, PlayerId(THEM), "bunker", [6_400, 6_400]);
        let gunners = spawn(&mut w, THEM, "machine_gun_squad", [6_400, 7_000]);
        assert!(battle::enter(&mut w, THEM, gunners, bunker));
        run(&mut w, 200);
        assert!(w.shelter(gunners).is_some());
        let lifter = spawn(&mut w, ME, "lifter", [6_400, 3_000]);
        let action = Action::Attack {
            units: vec![lifter],
            target: gunners,
            queue: false,
        };
        assert!(w.apply(PlayerId(ME), &action));
        run(&mut w, 1_600);
        assert_eq!(battle::alive(&w, gunners), 0);
    }

    /// Whether somebody who is told to tear a house down gets a tenth of it down in a
    /// while, with a flock of the same side above it.
    fn torn_below(breaker: &str) -> bool {
        let mut w = real_match();
        let house = matches::place(&mut w, PlayerId(THEM), "barracks", PLACE);
        // It bites people, and does nothing to walls.
        spawn(&mut w, ME, "flock", PLACE);
        let breaker = spawn(&mut w, ME, breaker, [7_500, 9_600]);
        assert!(matches::raze(&mut w, breaker, house));
        let whole = walls(&w, house);
        run(&mut w, 800);
        walls(&w, house) < whole - whole / Fx::from_int(10)
    }

    #[test]
    fn own_aircraft_above_a_house_keep_nobody_from_shelling_it() {
        for breaker in ["mortar_squad", "heavy_vehicle"] {
            assert!(torn_below(breaker), "{breaker}");
        }
    }

    #[test]
    fn own_aircraft_above_a_place_keep_nobody_from_shelling_it() {
        let mut w = real();
        spawn(&mut w, ME, "gunship", [6_400, 6_400]);
        let mortars = spawn(&mut w, ME, "mortar_squad", [6_400, 11_000]);
        assert!(battle::fire_at(&mut w, mortars, [6_400, 6_400], false));
        let mut launched = 0;
        for _ in 0..400 {
            w.step();
            let is_shell = |e: &&Event| matches!(e, Event::Launch { .. });
            launched += w.events().iter().filter(is_shell).count();
        }
        assert!(launched > 0);
    }

    /// A bank of earth right across the map, four metres high, with somebody on each
    /// side of it.
    fn behind_a_bank(kind: &str) -> (World, UnitId, UnitId) {
        let mut ground = Terrain::flat(128);
        for x in 0..128 {
            for z in 62..66 {
                ground.shape(x, z, 400, Surface::Soil);
            }
        }
        let mut w = airfield(ground);
        w.raise_fog();
        w.declare_truce();
        let one = spawn(&mut w, ME, kind, [6_400, 5_900]);
        let other = spawn(&mut w, THEM, "squad", [6_400, 6_900]);
        w.step();
        (w, one, other)
    }

    #[test]
    fn whoever_flies_sees_over_a_bank_and_is_seen_over_it() {
        let seen = |kind: &str| {
            let (w, one, other) = behind_a_bank(kind);
            let sees = |by: u8, unit| w.sees_unit(PlayerId(by), unit);
            [sees(ME, other), sees(THEM, one)]
        };
        assert_eq!(seen("squad"), [false, false]);
        assert_eq!(seen("gunship"), [true, true]);
    }

    #[test]
    fn whoever_flies_shoots_into_a_trench_from_above() {
        let kept_off = |kind: &str| {
            let mut ground = Terrain::flat(128);
            ground.dig_trench(&[[3_000, 6_400], [9_800, 6_400]]);
            let mut w = airfield(ground);
            let one = spawn(&mut w, ME, kind, [6_400, 5_400]);
            let squad = spawn(&mut w, THEM, "squad", [6_400, 6_400]);
            let me = w.entities.iter().find(|e| e.unit == one).unwrap();
            let eyes = w.eyes(me);
            let them = w.entities.iter().filter(|e| e.unit == squad);
            let below = them.filter(|e| w.is_dug(digging::cell_at(e.pos)));
            below.map(|e| w.protection_of(e, eyes)).max().unwrap()
        };
        let (high, low) = (kept_off("gunship"), kept_off("squad"));
        assert!(high * 3 < low * 2, "{high} {low}");
    }

    #[test]
    fn whoever_flies_takes_no_points_and_needs_no_cover() {
        let bad = |field: &str| {
            let data = crate::testing::battle::with_flyers();
            let data = data.replacen(
                r#""members": 6, "movement": "fly", "takes_points": false,"#,
                &alloc::format!(r#""members": 6, "movement": "fly", {field},"#),
                1,
            );
            GameData::from_json(&data).err()
        };
        for field in [
            r#""takes_points": true"#,
            r#""takes_points": false, "can_garrison": true"#,
        ] {
            assert!(bad(field).unwrap().contains("flies"), "{field}");
        }
    }
}
