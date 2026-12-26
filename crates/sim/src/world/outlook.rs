//! What an order would come to, for telling the player before it is given.

use super::{Entity, World};
use crate::command::UnitId;
use crate::effect::Effect;
use crate::nav::{Cell, ClassId, NavGrid};
use alloc::borrow::Cow;
use alloc::vec::Vec;

/// What there is to say about it.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Catch {
    Nothing,
    /// They have to go right up to the walls that the enemy is behind.
    AtTheWalls,
    /// Their weapons could, but not from where they are, and they would not go
    /// anywhere else for it.
    NotFromHere,
}

impl World {
    /// How well some units could hurt another one if they were told to attack
    /// it now. The best weapon among them counts. Nothing if there is nobody
    /// to attack.
    pub fn harm_ahead(&self, units: &[UnitId], target: UnitId) -> Option<(Effect, Catch)> {
        let them = self.units.get(usize::from(target.0))?;
        let enemies = them.members.iter();
        let enemies = enemies.map(|&m| &self.entities[self.index_of(m)]);
        let enemies: Vec<&Entity> = enemies.filter(|e| !e.is_stowed()).collect();
        if enemies.is_empty() {
            return None;
        }
        let mut best = (Effect::Nothing, Catch::Nothing);
        for &id in units {
            let i = usize::from(id.0);
            let hostile = self.units.get(i).filter(|u| u.owner != them.owner);
            let Some(unit) = hostile.filter(|_| !self.truce) else {
                continue;
            };
            let storms = self.storms(i, target);
            for &m in &unit.members {
                let me = &self.entities[self.index_of(m)];
                for them in &enemies {
                    let found = self.harm_by(me, them, storms);
                    // Of those who do as much, whoever has no catch counts. Of
                    // those who do nothing, whoever could from somewhere else.
                    let better = match found.0 {
                        Effect::Nothing => found.1 > best.1,
                        _ => found.1 < best.1,
                    };
                    if found.0 > best.0 || found.0 == best.0 && better {
                        best = found;
                    }
                    if best == (Effect::Well, Catch::Nothing) {
                        return Some(best);
                    }
                }
            }
        }
        Some(best)
    }

    /// The same for one of them, whose unit `storms` the walls that the enemy
    /// is behind, or does not have to.
    fn harm_by(&self, me: &Entity, them: &Entity, storms: bool) -> (Effect, Catch) {
        let Some(weapon) = self.weapon_of(me) else {
            return (Effect::Nothing, Catch::Nothing);
        };
        let on_people = self.harm_from(weapon, them, me.pos).0;
        let (percent, catch) = if storms {
            // Nobody throws shells at a wall that they lean on.
            let direct = weapon.lob.is_none() && weapon.blast.is_none();
            (if direct { on_people } else { 0 }, Catch::AtTheWalls)
        } else if let Some(through) = self.breaks_in(weapon, me, them) {
            (through, Catch::Nothing)
        } else if them.berth.is_some() {
            let kept_off = self.protection_of(them, (me.pos, 0));
            (on_people * (100 - kept_off) / 100, Catch::Nothing)
        } else {
            (on_people, Catch::Nothing)
        };
        let harm = Effect::of_share(percent);
        if harm == Effect::Nothing {
            return (harm, Catch::Nothing);
        }
        let gets_to = if me.berth.is_some() {
            self.fires_from_inside(me, them)
        } else {
            // They go closer, but nobody backs off.
            (them.pos - me.pos).length() >= weapon.min_range
        };
        if gets_to {
            (harm, catch)
        } else {
            (Effect::Nothing, Catch::NotFromHere)
        }
    }

    /// Whether someone inside a structure can hit an enemy from their port or
    /// from one that is free.
    fn fires_from_inside(&self, me: &Entity, them: &Entity) -> bool {
        let fires = |me: &Entity| {
            let weapon = self.weapon_of(me);
            weapon.is_some_and(|w| self.in_range(w, me, them))
                && self.can_fire(me, them, |them, seen| self.is_spotted(me, them, seen))
        };
        fires(me) || {
            let mut ports = self.free_ports(me);
            ports.any(|port| fires(&self.moved_to_port(me, port)))
        }
    }

    /// One bit for each cell of the ground, row by row, that is set where at
    /// least one of these units can get to.
    pub fn open_to(&self, units: &[UnitId]) -> Vec<u32> {
        self.open_on(&self.grids, units)
    }

    /// The same on the ground as somebody knows it, with a grid for each class.
    pub(crate) fn open_on(&self, grids: &[NavGrid], units: &[UnitId]) -> Vec<u32> {
        let cells = self.terrain.size() * self.terrain.size();
        let mut open = alloc::vec![0; cells.div_ceil(32)];
        let known = units.iter().filter_map(|id| {
            let unit = self.units.get(usize::from(id.0))?;
            let class = self.data.unit(unit.kind).movement;
            (!unit.members.is_empty()).then_some((class, usize::from(id.0)))
        });
        let mut known: Vec<(ClassId, usize)> = known.collect();
        known.sort_unstable();
        for of_a_class in known.chunk_by(|a, b| a.0 == b.0) {
            // Bringing the regions up to date would change the state.
            let mut grid = Cow::Borrowed(&grids[usize::from(of_a_class[0].0)]);
            if grid.regions_outdated() {
                grid.to_mut().refresh_regions();
            }
            let mut regions: Vec<u32> = Vec::new();
            for &(_, i) in of_a_class {
                let region = grid.region_near(self.position(i, false));
                regions.extend(region.filter(|r| !regions.contains(r)));
            }
            for cell in 0..cells {
                if regions.contains(&grid.region(cell as Cell)) {
                    open[cell / 32] |= 1 << (cell % 32);
                }
            }
        }
        open
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Action, PlayerId};
    use crate::data::GameData;
    use crate::fx::Vec2;
    use crate::merit::{self, Merit, What};
    use crate::terrain::Terrain;
    use crate::testing::DATA;
    use crate::testing::battle::{enter, field, hut, run, spawn, until};
    use alloc::vec;

    use Catch::{AtTheWalls, NotFromHere};
    use Effect::{Little, Well};

    fn turn(w: &mut World, unit: UnitId, facing: [i32; 2]) {
        for e in w.entities.iter_mut().filter(|e| e.unit == unit) {
            e.facing = Vec2::from_cm(facing);
        }
    }

    /// How well a unit 60 m to the north could hurt an enemy that faces this way.
    fn harm(kind: &str, enemy: &str, facing: [i32; 2]) -> Effect {
        let mut w = field();
        let me = spawn(&mut w, 0, kind, [6_000, 3_000]);
        let them = spawn(&mut w, 1, enemy, [6_000, 9_000]);
        turn(&mut w, them, facing);
        let (harm, catch) = w.harm_ahead(&[me], them).unwrap();
        assert_eq!(catch, Catch::Nothing);
        harm
    }

    const TOWARDS: [i32; 2] = [0, -100];
    const ASIDE: [i32; 2] = [100, 0];
    const AWAY: [i32; 2] = [0, 100];

    #[test]
    fn it_depends_on_the_weapon_and_on_the_side_that_they_turn_to_it() {
        assert_eq!(harm("squad", "squad", TOWARDS), Well);
        assert_eq!(harm("tank", "tank", TOWARDS), Well);
        assert_eq!(harm("squad", "tank", TOWARDS), Effect::Nothing);
        assert_eq!(harm("squad", "tank", AWAY), Effect::Nothing);
        // It breaks 25, and the sides have 45, 40 and 30.
        assert_eq!(harm("mortars", "tank", TOWARDS), Little);
        assert_eq!(harm("mortars", "tank", ASIDE), Little);
        assert_eq!(harm("mortars", "tank", AWAY), Well);
        assert_eq!(harm("moles", "squad", TOWARDS), Effect::Nothing, "unarmed");
    }

    #[test]
    fn the_best_of_several_units_and_of_their_weapons_counts() {
        let mut w = field();
        let units = ["squad", "mortars", "tank"].map(|k| spawn(&mut w, 0, k, [6_000, 3_000]));
        let them = spawn(&mut w, 1, "tank", [6_000, 9_000]);
        turn(&mut w, them, TOWARDS);
        let ask = |w: &World, units: &[UnitId]| w.harm_ahead(units, them).unwrap().0;
        assert_eq!(ask(&w, &units[..1]), Effect::Nothing);
        assert_eq!(ask(&w, &units[..2]), Little);
        assert_eq!(ask(&w, &units), Well);
        assert_eq!(ask(&w, &[units[0], UnitId(99)]), Effect::Nothing);
        w.kill(units[2]);
        assert_eq!(ask(&w, &units), Little);
        // Nobody is told anything about their own, about the dead or about
        // somebody who never was.
        assert_eq!(
            w.harm_ahead(&units, units[0]),
            Some((Effect::Nothing, Catch::Nothing))
        );
        assert_eq!(w.harm_ahead(&units, units[2]), None);
        assert_eq!(w.harm_ahead(&units, UnitId(99)), None);
        w.declare_truce();
        assert_eq!(ask(&w, &units), Effect::Nothing);
    }

    #[test]
    fn what_is_too_close_for_a_weapon_is_not_hurt_by_it() {
        let mut w = field();
        let mortars = spawn(&mut w, 0, "mortars", [6_000, 3_000]);
        let near = spawn(&mut w, 1, "squad", [6_000, 4_500]);
        let far = spawn(&mut w, 1, "squad", [6_000, 6_000]);
        let answer = Some((Effect::Nothing, NotFromHere));
        assert_eq!(w.harm_ahead(&[mortars], near), answer);
        assert_eq!(w.harm_ahead(&[mortars], far), Some((Well, Catch::Nothing)));
        // Rifles do.
        let squad = spawn(&mut w, 0, "squad", [6_000, 3_000]);
        let both = w.harm_ahead(&[mortars, squad], near);
        assert_eq!(both, Some((Well, Catch::Nothing)));
    }

    /// A hut at 60, 60 that faces north with a squad of some player inside.
    fn manned(player: u8) -> (World, UnitId) {
        let mut w = field();
        w.declare_truce();
        let id = hut(&mut w, [6_000, 6_000]);
        let unit = spawn(&mut w, player, "squad", [6_000, 6_600]);
        assert!(enter(&mut w, player, unit, id));
        until(&mut w, 200, |w| w.is_all_inside(usize::from(unit.0), id));
        w.truce = false;
        (w, unit)
    }

    #[test]
    fn behind_walls_only_what_breaks_them_counts_or_going_right_up_to_them() {
        let (mut w, them) = manned(1);
        let units = ["tank", "squad", "mortars"].map(|k| spawn(&mut w, 0, k, [6_000, 2_000]));
        let ask = |unit: UnitId| w.harm_ahead(&[unit], them).unwrap();
        assert_eq!(ask(units[0]), (Well, Catch::Nothing));
        assert_eq!(ask(units[1]), (Well, AtTheWalls));
        assert_eq!(ask(units[2]), (Effect::Nothing, Catch::Nothing));
        // With the tank among them nobody has to.
        assert_eq!(w.harm_ahead(&units, them), Some((Well, Catch::Nothing)));
    }

    #[test]
    fn those_inside_do_not_go_to_whoever_is_out_of_their_sight() {
        let (mut w, us) = manned(0);
        let mut ask = |kind: &str, at: [i32; 2]| {
            let them = spawn(&mut w, 1, kind, at);
            turn(&mut w, them, TOWARDS);
            w.harm_ahead(&[us], them).unwrap()
        };
        assert_eq!(ask("squad", [6_000, 3_000]), (Well, Catch::Nothing));
        // Too far away, and behind them, where there is no opening.
        assert_eq!(ask("squad", [6_000, 200]), (Effect::Nothing, NotFromHere));
        assert_eq!(ask("squad", [6_000, 9_000]), (Effect::Nothing, NotFromHere));
        assert_eq!(
            ask("tank", [6_000, 3_000]),
            (Effect::Nothing, Catch::Nothing)
        );
    }

    #[test]
    fn an_attack_does_what_was_said_about_it() {
        let kinds = [
            "squad", "gunners", "mortars", "beasts", "tank", "truck", "moles",
        ];
        for kind in kinds {
            for enemy in ["squad", "beasts", "tank", "assault_gun", "truck"] {
                let mut w = field();
                let me = spawn(&mut w, 0, kind, [6_000, 2_000]);
                let them = spawn(&mut w, 1, enemy, [6_000, 8_000]);
                turn(&mut w, them, TOWARDS);
                for e in w.entities.iter_mut().filter(|e| e.unit == them) {
                    e.weapon = None;
                }
                let health = |w: &World| -> i32 {
                    let theirs = w.entities.iter().filter(|e| e.unit == them);
                    theirs.map(|e| e.health).sum()
                };
                let (said, before) = (w.harm_ahead(&[me], them).unwrap().0, health(&w));
                let attack = Action::Attack {
                    units: vec![me],
                    target: them,
                    queue: false,
                };
                assert!(w.apply(PlayerId(0), &attack));
                let hurt = (0..500).any(|_| {
                    w.step();
                    health(&w) < before
                });
                assert_eq!(said > Effect::Nothing, hurt, "{kind} at {enemy}");
            }
        }
    }

    #[test]
    fn and_so_does_one_on_somebody_behind_walls() {
        for kind in ["squad", "gunners", "mortars", "beasts", "tank", "truck"] {
            let (mut w, them) = manned(1);
            let me = spawn(&mut w, 0, kind, [6_000, 1_500]);
            for e in w.entities.iter_mut().filter(|e| e.unit == them) {
                e.weapon = None;
            }
            let health = |w: &World| -> i32 {
                let theirs = w.entities.iter().filter(|e| e.unit == them);
                let walls: i32 = w.structures.iter().map(|s| s.health.raw()).sum();
                walls + theirs.map(|e| e.health).sum::<i32>()
            };
            let (said, before) = (w.harm_ahead(&[me], them).unwrap().0, health(&w));
            let attack = Action::Attack {
                units: vec![me],
                target: them,
                queue: false,
            };
            assert!(w.apply(PlayerId(0), &attack));
            let hurt = (0..800).any(|_| {
                w.step();
                health(&w) < before
            });
            assert_eq!(said > Effect::Nothing, hurt, "{kind}");
        }
    }

    /// What the cards say about a kind that is to fight another one, or a hut.
    fn on_the_card(data: &GameData, kind: &str, target: &str) -> Merit {
        let unit = |name| data.find_unit(name);
        let is_it = |what: &What| match what {
            What::Units(kinds) => unit(target).is_some_and(|unit| kinds.contains(&unit)),
            What::Structure(id) => data.structure(*id).name == target,
        };
        let targets = merit::targets(data);
        let by = &targets.iter().find(|t| is_it(&t.what)).unwrap().by;
        *by.iter().find(|m| Some(m.kind) == unit(kind)).unwrap()
    }

    #[test]
    fn the_cards_never_contradict_the_signs() {
        let w = field();
        let kinds = || w.data().selectable().map(|(_, kind)| kind.name.as_str());
        for (kind, enemy) in kinds().flat_map(|k| kinds().map(move |e| (k, e))) {
            let front = harm(kind, enemy, TOWARDS);
            let sides = [ASIDE, AWAY].map(|way| harm(kind, enemy, way));
            let best = front.max(sides[0]).max(sides[1]);
            let said = on_the_card(w.data(), kind, enemy).effect;
            let useless = said == Effect::Nothing;
            assert_eq!(useless, best == Effect::Nothing, "{kind} at {enemy}");
            assert!(said != Well || front == Well, "{kind} at {enemy}");
        }
    }

    #[test]
    fn nor_do_they_about_those_behind_walls() {
        let data = GameData::from_json(DATA).unwrap();
        for (_, kind) in data.selectable() {
            let (mut w, them) = manned(1);
            let who = &kind.name;
            let me = spawn(&mut w, 0, who, [6_000, 1_500]);
            let (sign, catch) = w.harm_ahead(&[me], them).unwrap();
            let said = on_the_card(&data, who, "hut");
            let useless = said.effect == Effect::Nothing;
            assert_eq!(useless, sign == Effect::Nothing, "{who}");
            assert!(said.effect != Well || sign == Well, "{who}");
            let storms = !useless && catch == AtTheWalls;
            assert_eq!(said.catch == Some(merit::Catch::UpClose), storms, "{who}");
        }
    }

    /// A wall from west to east with a trench instead of a gate, and a yard in
    /// the south-east that nobody gets into.
    fn walled() -> World {
        let mut t = Terrain::flat(64);
        for x in (0..64).filter(|x| !(28..36).contains(x)) {
            t.build_wall(x, 32, 300);
        }
        for i in 0..10 {
            t.build_wall(50 + i, 50, 300);
            t.build_wall(50 + i, 59, 300);
            t.build_wall(50, 50 + i, 300);
            t.build_wall(59, 50 + i, 300);
        }
        t.dig_trench(&[[2_700, 3_250], [3_700, 3_250]]);
        World::new(GameData::from_json(DATA).unwrap(), t, 1)
    }

    fn open(cells: &[u32], x: usize, z: usize) -> bool {
        let cell = z * 64 + x;
        cells[cell / 32] & 1 << (cell % 32) != 0
    }

    #[test]
    fn what_is_open_depends_on_how_they_move_and_on_where_they_are() {
        let mut w = walled();
        let squad = spawn(&mut w, 0, "squad", [3_200, 1_000]);
        let truck = spawn(&mut w, 0, "truck", [2_000, 1_000]);
        let (on_foot, driving) = (w.open_to(&[squad]), w.open_to(&[truck]));
        assert_eq!(on_foot.len(), 64 * 64 / 32);
        let places = [(20, 20), (32, 32), (20, 45), (55, 55), (50, 55)];
        let each = |cells: &[u32]| places.map(|(x, z)| open(cells, x, z));
        assert_eq!(each(&on_foot), [true, true, true, false, false]);
        assert_eq!(each(&driving), [true, false, false, false, false]);
        assert_eq!(w.open_to(&[truck, squad]), on_foot, "whoever gets there");
        let inside = spawn(&mut w, 0, "squad", [5_500, 5_500]);
        let yard = w.open_to(&[inside]);
        assert_eq!(each(&yard), [false, false, false, true, false]);
        assert_eq!(w.open_to(&[UnitId(99)]), vec![0; 128]);
    }

    #[test]
    fn it_says_what_the_order_then_finds() {
        for kind in ["squad", "truck", "tank"] {
            let mut w = walled();
            let unit = spawn(&mut w, 0, kind, [2_000, 1_000]);
            // A crater that nobody has looked at yet.
            w.terrain.explode(Vec2::from_cm([4_000, 2_000]), 500, 250);
            run(&mut w, 1);
            let cells = w.open_to(&[unit]);
            for i in 0..64 * 64 / 13 {
                let cell = i * 13;
                let (x, z) = (cell % 64, cell / 64);
                let to_cm = [x as i32 * 100 + 50, z as i32 * 100 + 50];
                crate::testing::battle::go(&mut w, 0, unit, to_cm, false);
                let diverted = w.units[usize::from(unit.0)].diverted;
                assert_eq!(open(&cells, x, z), !diverted, "{kind} to {x}, {z}");
            }
        }
    }
}
