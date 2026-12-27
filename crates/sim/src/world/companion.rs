//! What goes along with the people of a unit without being one of them. It
//! takes up room and can be hit as what it is, and never carries a weapon.

use super::orders::Party;
use super::rests::Edge;
use super::{Entity, EntityId, Unit, World};
use crate::command::UnitId;
use crate::data::UnitKindId;
use crate::fx::Vec2;
use alloc::vec::Vec;

impl Entity {
    pub fn is_companion(&self) -> bool {
        self.companion.0.is_some()
    }
}

impl World {
    /// What someone is. For all but companions that is the kind of their unit.
    pub fn kind_of(&self, e: &Entity) -> UnitKindId {
        let unit = &self.units[usize::from(e.unit.0)];
        e.companion.0.unwrap_or(unit.kind)
    }

    /// The members of a unit without its companion.
    pub fn people<'a>(&self, unit: &'a Unit) -> &'a [EntityId] {
        let all = &unit.members;
        &all[..all.len() - usize::from(self.companion_of(unit).is_some())]
    }

    pub(super) fn companion_of(&self, unit: &Unit) -> Option<usize> {
        self.data.unit(unit.kind).companion.0?;
        let last = self.index_of(*unit.members.last()?);
        self.entities[last].is_companion().then_some(last)
    }

    /// Where one that goes along would like to stand: close to whoever has the
    /// first weapon, behind them on the side where the others are not, and not
    /// at an edge that somebody could fire over.
    pub(super) fn place_behind(
        &self,
        kind: UnitKindId,
        first: Vec2,
        front: Vec2,
    ) -> (Vec2, Option<Edge>) {
        let away = (-front - front.right()).with_length(self.data.unit(kind).spacing);
        let grid = self.plain_grid(kind);
        // In the middle of a cell, and not right at the wall of a trench.
        let behind = grid.centre(grid.cell_at(self.clamp_to_map(first + away)));
        (behind, Some(Edge::Leaves(front)))
    }

    /// How long someone takes to reload. It takes longer without the companion
    /// that carries the ammunition.
    pub(super) fn reload_of(&self, me: &Entity) -> u16 {
        let (Some(id), Some(weapon)) = (me.weapon, self.weapon_of(me)) else {
            return 0;
        };
        let unit = &self.units[usize::from(me.unit.0)];
        let fed_by = self.data.unit(unit.kind).companion.0;
        let missed = fed_by.filter(|it| it.feeds == id && self.companion_of(unit).is_none());
        let ticks = u32::from(weapon.reload) * missed.map_or(100, |it| it.unfed_reload) / 100;
        ticks.min(u16::MAX.into()) as u16
    }

    /// Companions with nobody left to go along with are no use to anyone.
    pub(super) fn shut_down(&mut self) -> Vec<EntityId> {
        let mut off = Vec::new();
        for i in 0..self.entities.len() {
            let me = &self.entities[i];
            if !me.is_companion() || me.health <= 0 {
                continue;
            }
            let mut people = self.people(&self.units[usize::from(me.unit.0)]).iter();
            if people.all(|&m| self.entities[self.index_of(m)].health <= 0) {
                self.entities[i].health = 0;
                off.push(self.entities[i].id);
            }
        }
        off
    }

    /// The members that a unit has now.
    pub(super) fn party(&self, unit: usize) -> Party {
        let Unit { id, kind, .. } = self.units[unit];
        let companion = self.companion_of(&self.units[unit]);
        Party {
            unit: Some(unit),
            id,
            kind,
            people: self.people(&self.units[unit]).len(),
            companion: companion.and_then(|e| self.entities[e].companion.0),
        }
    }

    /// Those whom a new unit of some kind has.
    pub(super) fn party_of_kind(&self, id: UnitId, kind: UnitKindId) -> Party {
        let def = self.data.unit(kind);
        Party {
            unit: None,
            id,
            kind,
            people: usize::from(def.members),
            companion: def.companion.0.map(|it| it.kind),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::PlayerId;
    use crate::data::GameData;
    use crate::fx::{Fx, Vec2};
    use crate::scenario::Assertion;
    use crate::snapshot::{HEADER_WORDS, write_snapshot};
    use crate::structure::StructureId;
    use crate::terrain::{Surface, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::Event;
    use alloc::vec::Vec;

    const PLACE: [i32; 2] = [6_000, 6_000];

    fn weapons(w: &World) -> Vec<Option<&str>> {
        let name = |id| w.data().weapon(id).name.as_str();
        w.entities().iter().map(|e| e.weapon.map(name)).collect()
    }

    fn name_of(w: &World, e: &Entity) -> &'static str {
        let kind = w.data().unit(w.kind_of(e));
        ["team", "mule"]
            .into_iter()
            .find(|n| *n == kind.name)
            .unwrap()
    }

    #[test]
    fn it_comes_with_its_people_and_is_what_the_data_says() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "team", PLACE);
        let kinds: Vec<_> = w.entities().iter().map(|e| name_of(&w, e)).collect();
        assert_eq!(kinds, ["team", "team", "mule"]);
        let health: Vec<_> = w.entities().iter().map(|e| e.health).collect();
        assert_eq!(health, [100, 100, 80]);
        assert_eq!(weapons(&w), [Some("heavy_gun"), Some("rifle"), None]);
        assert_eq!(w.people(&w.units()[usize::from(unit.0)]).len(), 2);
    }

    #[test]
    fn it_never_gets_the_weapon_of_the_dead() {
        for dead in [0, 1] {
            let mut w = field();
            let unit = spawn(&mut w, 0, "team", PLACE);
            w.entities[dead].health = 0;
            w.bury_the_dead();
            assert_eq!(weapons(&w), [Some("heavy_gun"), None]);
            assert_eq!(w.people(&w.units()[usize::from(unit.0)]).len(), 1);
        }
    }

    #[test]
    fn it_keeps_up_with_them_and_stands_behind_the_first() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "team", PLACE);
        go(&mut w, 0, unit, [6_000, 9_000], false);
        for _ in 0..200 {
            w.step();
            let [a, .., it] = w.entities() else { panic!() };
            assert!((a.pos - it.pos).length() < Fx::from_int(8));
        }
        assert!(w.unit_is_idle(unit));
        let [a, b, it] = w.entities() else { panic!() };
        for (one, other, least) in [(a, b, 65), (a, it, 75), (b, it, 75)] {
            assert!((one.pos - other.pos).length() > Fx::from_cm(least));
        }
        // They came from the north.
        let near = |e: &Entity| (e.pos - it.pos).length() < Fx::from_cm(200);
        assert!(it.pos.z < a.pos.z.max(b.pos.z) && (near(a) || near(b)));
    }

    #[test]
    fn it_is_hit_as_what_it_is() {
        let mut w = field();
        spawn(&mut w, 0, "team", PLACE);
        let [a, _, it] = w.entities() else { panic!() };
        let rifle = w.data().weapon(w.entities()[1].weapon.unwrap());
        let from = Vec2::from_cm([6_000, 2_000]);
        let harm = |e| w.harm_from(rifle, e, from).0;
        assert_eq!(harm(a), 100);
        assert!((1..100).contains(&harm(it)), "{}", harm(it));
    }

    #[test]
    fn its_death_is_told_as_its_own() {
        let mut w = field();
        spawn(&mut w, 0, "team", PLACE);
        w.entities[2].health = 0;
        w.bury_the_dead();
        let mule = w.data().find_unit("mule");
        let kinds = w.events().iter().map(|event| match event {
            Event::Death { kind, .. } => Some(*kind),
            _ => None,
        });
        assert_eq!(kinds.collect::<Vec<_>>(), [mule]);
        assert_eq!(weapons(&w), [Some("heavy_gun"), Some("rifle")]);
    }

    /// Otherwise it would be another pair of eyes, and one that nobody minds
    /// losing.
    #[test]
    fn it_does_not_look_out_but_is_seen() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "team", PLACE);
        let enemy = spawn(&mut w, 1, "squad", [6_000, 11_000]);
        // Far away from the others, right in front of the enemy.
        w.entities[2].pos = Vec2::from_cm([6_000, 10_000]);
        for e in &mut w.entities[..2] {
            e.pos.z = Fx::from_int(10);
        }
        w.raise_fog();
        assert_eq!(w.lookouts(PlayerId(0)).len(), 1);
        assert!(!w.sees_unit(PlayerId(0), enemy));
        assert!(w.sees_unit(PlayerId(1), unit));
        assert!(!w.is_seen(PlayerId(1), &w.entities()[0]));
    }

    #[test]
    fn the_page_gets_its_kind_and_its_own_health() {
        let mut w = field();
        spawn(&mut w, 0, "team", PLACE);
        w.entities[2].health = 40;
        let mut out = Vec::new();
        write_snapshot(&w, None, &[], &mut out);
        let column = |c: usize| &out[HEADER_WORDS + c * 3..][..3];
        let kinds: Vec<_> = column(4).iter().map(|k| k & 0xffff).collect();
        let number = |name| i32::from(w.data().find_unit(name).unwrap());
        let (team, mule) = (number("team"), number("mule"));
        assert_eq!(kinds, [team, team, team | (mule + 1) << 8]);
        let health: Vec<_> = column(6).iter().map(|s| s & 0xff).collect();
        assert_eq!(health, [100, 100, 50]);
    }

    /// A world with a team in a hut at 60, 60 that faces north.
    fn manned() -> (World, UnitId, StructureId) {
        let mut w = field();
        let hut = hut(&mut w, PLACE);
        let unit = spawn(&mut w, 0, "team", [6_000, 6_600]);
        assert!(enter(&mut w, 0, unit, hut));
        until(&mut w, 300, |w| w.unit_is_idle(unit));
        (w, unit, hut)
    }

    #[test]
    fn it_goes_into_a_structure_without_taking_a_port() {
        let (mut w, unit, _) = manned();
        let ports = |w: &World| -> Vec<_> {
            let berths = w.entities().iter().map(|e| e.berth.map(|b| b.port.0));
            berths.collect()
        };
        assert_eq!(ports(&w), [Some(Some(0)), Some(Some(1)), Some(None)]);
        go(&mut w, 0, unit, [6_000, 9_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        assert_eq!(ports(&w), [None; 3]);
        let there = Vec2::from_cm([6_000, 9_000]);
        let near = |e: &Entity| (e.pos - there).length() < Fx::from_int(8);
        assert!(w.entities().iter().all(near));
    }

    #[test]
    fn a_structure_has_room_for_it_when_it_has_room_for_the_people() {
        let (before, ports) = DATA.split_once(r#""ports": ["#).unwrap();
        let (_, after) = ports.split_once(']').unwrap();
        for (ports, fits) in [(2, true), (1, false)] {
            let ports = [r#"{ "side": "front" }"#; 2][..ports].join(",");
            let data = alloc::format!(r#"{before}"ports": [{ports}]{after}"#);
            let data = GameData::from_json(&data).unwrap();
            let mut w = World::new(data, Terrain::flat(128), 1);
            let hut = hut(&mut w, PLACE);
            let unit = spawn(&mut w, 0, "team", [6_000, 6_600]);
            assert_eq!(enter(&mut w, 0, unit, hut), fits);
        }
    }

    #[test]
    fn nobody_can_hit_it_inside_while_the_walls_stand() {
        let (mut w, unit, _) = manned();
        spawn(&mut w, 1, "squad", [6_000, 3_000]);
        spawn(&mut w, 1, "beasts", [6_600, 6_600]);
        let it = w.entities()[2].id;
        let mut hurt = false;
        while alive(&w, unit) == 3 {
            w.step();
            assert!(w.entities().iter().all(|e| e.target != Some(it)));
            let mule = w.entities().iter().find(|e| e.id == it);
            assert!(mule.is_none_or(|e| e.health == 80));
            hurt |= w.entities()[0].health < 100;
        }
        assert!(hurt);
    }

    #[test]
    fn it_can_get_out_when_the_walls_come_down() {
        let (mut w, unit, hut) = manned();
        w.strike_structures(&[(hut, 10_000)]);
        for e in &mut w.entities {
            e.health = 100;
        }
        go(&mut w, 0, unit, [6_000, 9_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        assert_eq!(alive(&w, unit), 3);
    }

    #[test]
    fn it_is_gone_at_once_with_the_last_of_the_people() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "team", PLACE);
        let enemy = spawn(&mut w, 1, "squad", [6_000, 9_000]);
        w.entities[0].health = 0;
        w.bury_the_dead();
        assert_eq!(alive(&w, unit), 2);
        let it = w.entities()[1].id;
        let theirs = w.units()[usize::from(enemy.0)].members[0];
        let theirs = w.index_of(theirs);
        w.entities[theirs].target = Some(it);
        w.events.clear();
        w.entities[0].health = 0;
        w.bury_the_dead();
        assert_eq!(alive(&w, unit), 0);
        assert!(w.entities().iter().all(|e| e.target.is_none()));
        assert_eq!(w.events().len(), 2);
    }

    /// The page shows the one as a wreck and the other as switched off.
    #[test]
    fn it_is_told_whether_it_was_hit_or_shut_down() {
        for (hit, told) in [(false, [false, false, true]), (true, [false; 3])] {
            let mut w = field();
            spawn(&mut w, 0, "team", PLACE);
            w.entities[0].health = 0;
            w.entities[1].health = 0;
            if hit {
                w.entities[2].health = 0;
            }
            w.bury_the_dead();
            let off = w.events().iter().map(|event| match event {
                Event::Death { shut_down, .. } => *shut_down,
                _ => panic!("{event:?}"),
            });
            assert_eq!(off.collect::<Vec<_>>(), told);
        }
    }

    /// How long the gun takes to reload each time, and the rifle.
    fn reloads(w: &mut World) -> [Vec<u16>; 2] {
        let mut all = [Vec::new(), Vec::new()];
        for _ in 0..1_500 {
            for e in &mut w.entities {
                e.health = 10_000;
            }
            let before = [0, 1].map(|i| w.entities[i].reload);
            w.step();
            for (i, all) in all.iter_mut().enumerate() {
                let me = &w.entities[i];
                if me.burst == 0 && me.reload > before[i] {
                    all.push(me.reload);
                }
            }
        }
        all
    }

    #[test]
    fn without_it_the_gun_takes_longer_to_reload_and_nothing_else() {
        let duel = |alone: bool| {
            let mut w = field();
            spawn(&mut w, 0, "team", PLACE);
            if alone {
                w.entities[2].health = 0;
                w.bury_the_dead();
            }
            spawn(&mut w, 1, "squad", [6_000, 9_000]);
            reloads(&mut w)
        };
        let ([gun, rifle], [slow, same]) = (duel(false), duel(true));
        let range = |all: &[u16]| (*all.iter().min().unwrap(), *all.iter().max().unwrap());
        // From three quarters of what the data says to five quarters.
        assert!((15..18).contains(&range(&gun).0) && (23..=25).contains(&range(&gun).1));
        assert!((30..34).contains(&range(&slow).0) && (46..=50).contains(&range(&slow).1));
        assert_eq!(range(&rifle), range(&same));
    }

    fn cell(at: Vec2) -> [i32; 2] {
        at.to_cm().map(|cm| cm / 100)
    }

    #[test]
    fn in_a_trench_it_leaves_the_edge_to_the_others() {
        let mut w = field();
        w.terrain.dig_trench(&[[4_000, 6_000], [8_000, 6_000]]);
        w.step();
        let unit = spawn(&mut w, 0, "team", [6_000, 9_000]);
        let to = Vec2::from_cm([6_000, 6_000]);
        let preview = w.preview_move(PlayerId(0), &[unit], to, None, false);
        go(&mut w, 0, unit, [6_000, 6_000], false);
        until(&mut w, 400, |w| w.unit_is_idle(unit));
        run(&mut w, 50);
        let [gunner, _, it] = w.entities() else {
            panic!()
        };
        // They came from the south.
        assert!(w.is_resting(gunner));
        assert_eq!((cell(gunner.pos)[1], cell(it.pos)[1]), (59, 60));
        assert!((gunner.pos - it.pos).length() < Fx::from_cm(250));
        let shown = preview.iter().find(|p| p.who == it.id).unwrap();
        assert!((shown.at - it.pos).length() < Fx::from_cm(50));
        assert!(!shown.rests && shown.gun.is_none());
    }

    /// Otherwise a gunner and the one behind him would block it for everybody.
    #[test]
    fn whoever_comes_along_a_trench_steps_over_it() {
        let mut w = field();
        // One cell wide and too deep to climb out, so there is no way round.
        for x in 40..80 {
            w.terrain.shape(x, 60, -300, Surface::Trench);
        }
        w.step();
        spawn(&mut w, 0, "team", [7_700, 6_050]);
        let middle = Vec2::from_cm([6_050, 6_050]);
        (w.entities[2].pos, w.entities[2].spot) = (middle, Some(middle));
        let squad = spawn(&mut w, 0, "squad", [4_400, 6_050]);
        go(&mut w, 0, squad, [6_900, 6_050], false);
        until(&mut w, 300, |w| w.unit_is_idle(squad));
        let people = w.entities().iter().filter(|e| e.unit == squad);
        assert!(people.into_iter().all(|e| e.pos.x > Fx::from_int(62)));
        assert!((w.entities[2].pos - middle).length() < Fx::from_cm(10));
    }

    #[test]
    fn it_does_not_count_as_one_of_the_people() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "team", PLACE);
        let alive = |w: &World, min| {
            let units = [unit].to_vec();
            Assertion::Alive { units, min }.holds(w)
        };
        assert!(alive(&w, 2) && !alive(&w, 3));
    }
}
