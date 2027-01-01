//! What one player is told of a battle. The simulation knows everything, so
//! whatever it hands out for a player goes through here. The ground is the task
//! of `KnownGround`.

use crate::command::{PlayerId, UnitId};
use crate::cover::CoverMap;
use crate::fx::{Fx, Vec2};
use crate::nav::{Cell, NavGrid};
use crate::query::{FLOOR_WORD, STRUCTURE_WORDS, write_structure};
use crate::sight::Eyes;
use crate::smoke::Cloud;
use crate::structure::{Structure, StructureId};
use crate::terrain::{Surface, Terrain};
use crate::trench::TrenchId;
use crate::world::{Entity, EntityId, Event, Landscape, Thrown, World, roughly};
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

/// A shot of somebody out of sight is shown from so far away on, and from only
/// roughly the right direction.
const LAST_STRETCH_M: i32 = 25;
/// A unit does not tell more often than this that it is shot at from the dark.
const ALARM_TICKS: u32 = 10;
/// Smoke that was seen counts as seen for so many ticks, so that none flickers
/// at the edge of what somebody sees.
const CLOUD_TICKS: u32 = 20;
/// Each cloud is looked for only this often. That takes long if a ridge hides
/// many of them from many people.
const CLOUD_LOOK_TICKS: u32 = 10;
/// The ground is looked at in so many parts, one in each tick.
const PARTS: usize = 16;

pub struct View {
    player: PlayerId,
    /// Of everybody on the player's side, after the last tick.
    eyes: Vec<Eyes>,
    /// As they were when somebody saw them last. Ascending.
    structures: Vec<Remembered>,
    /// Broken sections of finished trenches, with how far each has to go down
    /// again. As they were when somebody saw them last.
    damage: BTreeMap<(TrenchId, usize), i32>,
    /// The ground as the player knows it, and where each class can go on it.
    /// The page draws it from `KnownGround`, which is not there to be asked.
    terrain: Terrain,
    cover: CoverMap,
    ways: Vec<NavGrid>,
    alarms: Vec<(UnitId, u32)>,
    /// The smoke of others that somebody sees, and until which tick it counts as
    /// seen.
    clouds: Vec<(Cloud, u32)>,
    /// Vehicles whose end nobody has seen.
    wrecks: Vec<Event>,
}

struct Remembered {
    seen: Structure,
    /// Nobody has to look at what their own side plans to build.
    own_plan: bool,
    words: [i32; STRUCTURE_WORDS],
}

impl View {
    /// The player knows all of the ground as it is now.
    pub fn new(player: PlayerId, world: &World) -> View {
        let known = world.landscape();
        let mut view = View {
            player,
            eyes: Vec::new(),
            structures: Vec::new(),
            damage: BTreeMap::new(),
            terrain: known.terrain.clone(),
            cover: known.cover.clone(),
            ways: world.grids_of(player).to_vec(),
            alarms: Vec::new(),
            clouds: Vec::new(),
            wrecks: Vec::new(),
        };
        view.look(world);
        view
    }

    /// Before anybody has looked at the ground, all that is known of it is a map.
    pub fn starting_with(mut self, world: &World, map: &Terrain) -> View {
        // Most of it is like that already, and to work it all out again would take
        // as long as loading the battle.
        let size = map.size();
        for (x, z) in (0..size).flat_map(|z| (0..size).map(move |x| (x, z))) {
            self.terrain.copy(map, x, z);
        }
        self.cover.update(&self.terrain);
        for grid in &mut self.ways {
            grid.close(&[]);
            grid.update(&self.terrain);
        }
        (0..PARTS).for_each(|part| self.look_at_ground(world, part));
        self
    }

    /// The structures that the player knows of, as they were seen last.
    pub(crate) fn structures(&self) -> Vec<Structure> {
        self.structures.iter().map(|k| k.seen.clone()).collect()
    }

    /// The same, but with what the player has only just ordered.
    pub(crate) fn structures_in(&self, world: &World) -> Vec<Structure> {
        let own = world.structures().iter();
        let own = own.filter(|s| self.always_knows(world, s));
        let mut all: Vec<Structure> = own.cloned().collect();
        let others = self.structures.iter().filter(|k| !k.own_plan);
        for k in others {
            if all.iter().all(|s| s.id != k.seen.id) {
                all.push(k.seen.clone());
            }
        }
        all
    }

    /// What the player knows of the ground, with those structures on it.
    pub(crate) fn landscape<'a>(
        &'a self,
        world: &'a World,
        structures: &'a [Structure],
    ) -> Landscape<'a> {
        Landscape {
            data: world.data(),
            terrain: &self.terrain,
            cover: &self.cover,
            structures,
        }
    }

    pub(crate) fn ways(&self) -> &[NavGrid] {
        &self.ways
    }

    pub fn player(&self) -> PlayerId {
        self.player
    }

    /// The ground as the player last saw it.
    pub fn terrain(&self) -> &Terrain {
        &self.terrain
    }

    /// Whether the player knows where someone is now.
    pub fn sees(&self, world: &World, e: &Entity) -> bool {
        world.is_seen(self.player, e)
    }

    pub fn owns(&self, world: &World, unit: UnitId) -> bool {
        let unit = world.units().get(usize::from(unit.0));
        unit.is_some_and(|u| u.owner == self.player)
    }

    fn sees_ground(&self, world: &World, at: Vec2) -> bool {
        !world.has_fog() || world.is_looked_at(&self.eyes, at)
    }

    /// Takes note of what is in sight. Has to be called after every tick.
    pub fn look(&mut self, world: &World) {
        self.eyes = world.lookouts(self.player);
        let mut known = core::mem::take(&mut self.structures);
        let exists = |id: StructureId| world.structures().iter().any(|s| s.id == id);
        known.retain(|k| {
            exists(k.seen.id) || !k.own_plan && !self.sees_ground(world, k.seen.site.at)
        });
        for s in world.structures() {
            // Nothing of a plan is on the ground yet.
            let begun = s.finished || s.health > Fx::ZERO || !world.has_fog();
            let seen = begun && self.sees_ground(world, s.site.at);
            if !seen && !self.always_knows(world, s) {
                continue;
            }
            let now = Remembered {
                seen: s.clone(),
                own_plan: s.owner == self.player && !s.finished,
                words: write_structure(world, s),
            };
            match known.binary_search_by_key(&s.id, |k| k.seen.id) {
                Ok(at) => known[at] = now,
                Err(at) => known.insert(at, now),
            }
        }
        self.structures = known;
        self.look_at_smoke(world);
        self.look_at_trenches(world);
        self.look_at_ground(world, world.tick() as usize % PARTS);
    }

    fn look_at_smoke(&mut self, world: &World) {
        let now = world.tick();
        self.clouds.retain(|&(_, until)| until > now);
        for &cloud in world.clouds().filter(|c| c.owner != self.player) {
            let Some(disc) = cloud.disc(now) else {
                continue;
            };
            let its_turn = (now - cloud.from).is_multiple_of(CLOUD_LOOK_TICKS);
            if world.has_fog() && !(its_turn && world.is_smoke_seen(&self.eyes, disc)) {
                continue;
            }
            let until = now + CLOUD_TICKS;
            match self.clouds.iter_mut().find(|(known, _)| *known == cloud) {
                Some(known) => known.1 = until,
                None => self.clouds.push((cloud, until)),
            }
        }
        self.clouds.retain(|(cloud, _)| cloud.disc(now).is_some());
    }

    /// The smoke that the player knows of: all of their own, also what is still to
    /// come, and that of others while somebody sees it.
    pub fn clouds<'a>(&'a self, world: &'a World) -> impl Iterator<Item = &'a Cloud> {
        let own = world.clouds().filter(|cloud| cloud.owner == self.player);
        own.chain(self.clouds.iter().map(|(cloud, _)| cloud))
    }

    /// Takes note of the ground in sight and of where it is open, in one part of
    /// the map.
    fn look_at_ground(&mut self, world: &World, part: usize) {
        let (now, size) = (world.terrain(), world.terrain().size());
        let all = size * size;
        let mut ways = core::mem::take(&mut self.ways);
        for cell in all * part / PARTS..all * (part + 1) / PARTS {
            let (x, z) = (cell % size, cell / size);
            let mut both = ways.iter().zip(world.grids_of(self.player));
            if self.terrain.is_like(now, x, z)
                && both.all(|(known, now)| known.agrees_with(now, cell as Cell))
            {
                continue;
            }
            let [x_cm, z_cm] = [x, z].map(|v| v as i32 * 100 + 50);
            if self.sees_ground(world, Vec2::from_cm([x_cm, z_cm])) {
                self.terrain.copy(now, x, z);
                let both = ways.iter_mut().zip(world.grids_of(self.player));
                both.for_each(|(known, now)| known.learn(now, cell as Cell));
            }
        }
        self.ways = ways;
        self.cover.update(&self.terrain);
    }

    fn look_at_trenches(&mut self, world: &World) {
        let trenches = world.all_trenches();
        let mut known = core::mem::take(&mut self.damage);
        known.retain(|&(id, _), _| trenches.iter().any(|t| t.id == id));
        let terrain = world.terrain();
        for trench in trenches.iter().filter(|t| t.finished) {
            for (k, section) in trench.sections.iter().enumerate() {
                let open = section.is_open(terrain);
                let now = section.to_dig_cm(terrain).filter(|_| open);
                let before = known.get(&(trench.id, k)).copied();
                if now == before || !self.sees_ground(world, section.at) {
                    continue;
                }
                match now {
                    Some(left) => known.insert((trench.id, k), left),
                    None => known.remove(&(trench.id, k)),
                };
            }
        }
        self.damage = known;
    }

    /// How far a section of a finished trench still has to go down, as far as the
    /// player knows. That is 0 if they know of no damage.
    pub fn damage(&self, trench: TrenchId, section: usize) -> i32 {
        self.damage.get(&(trench, section)).copied().unwrap_or(0)
    }

    /// Whether the player knows how a structure is without looking at it.
    fn always_knows(&self, world: &World, s: &Structure) -> bool {
        let holds = s.garrison.is_some_and(|unit| self.owns(world, unit));
        holds || s.owner == self.player && !s.finished
    }

    /// Everything that the player knows to have been built or planned.
    /// While the battle stands still, `world` has the latest orders in it.
    pub fn write_structures(&self, world: &World, out: &mut Vec<i32>) {
        let mut known = self.structures.iter().peekable();
        for s in world.structures() {
            while let Some(gone) = known.next_if(|k| k.seen.id < s.id) {
                out.extend(gone.words.iter().filter(|_| !gone.own_plan));
            }
            let known = known.next_if(|k| k.seen.id == s.id);
            if self.always_knows(world, s) {
                let mut words = write_structure(world, s);
                if world.has_fog() && !s.finished && s.health == Fx::ZERO {
                    // Nobody has looked yet how the ground there is by now.
                    let floor = s
                        .site
                        .floor_cm(world.data().structure(s.kind), &self.terrain);
                    words[FLOOR_WORD] =
                        floor.unwrap_or_else(|| self.landscape(world, &[]).ground_cm(s.site.at));
                }
                out.extend(words);
            } else if let Some(known) = known {
                out.extend(known.words);
            }
        }
        for gone in known.filter(|k| !k.own_plan) {
            out.extend(gone.words);
        }
    }

    /// Wrecks that somebody sees now for the first time. The ground alone does
    /// not say whose they were.
    pub fn find_wrecks(&mut self, world: &World) -> Vec<Event> {
        let mut found = Vec::new();
        for wreck in core::mem::take(&mut self.wrecks) {
            let Event::Wreck { at, .. } = wreck else {
                continue;
            };
            let [x, z] = [at.x, at.z].map(|v| (v.raw() >> 16) as usize);
            if world.terrain().surface(x, z) != Surface::Wreck {
                continue;
            }
            let list = match self.sees_ground(world, at) {
                true => &mut found,
                false => &mut self.wrecks,
            };
            list.push(wreck);
        }
        found
    }

    /// What the player gets to know of something that has just happened.
    pub fn tell(&mut self, world: &World, event: &Event) -> Option<Event> {
        let told = match *event {
            Event::Shot { by, .. } if !world.is_known(self.player, by) => {
                return self.shot_from_the_dark(world, event);
            }
            Event::Shot { .. } => true,
            Event::ShotFrom { structure, .. } => {
                let mut known = self.structures.iter();
                if known.all(|k| k.seen.id != structure) {
                    return self.shot_from_the_dark(world, event);
                }
                true
            }
            Event::Launch { by, to, .. } if !world.is_known(self.player, by) => {
                return self.sees_ground(world, to).then(|| whistle(event));
            }
            Event::Launch { .. } => true,
            Event::Death {
                entity,
                at,
                facing,
                kind,
                owner,
                ..
            } => {
                let known = world.is_known(self.player, entity);
                if !known && world.data().unit(kind).wreck.is_some() {
                    self.wrecks.push(Event::Wreck {
                        entity,
                        at,
                        facing,
                        kind,
                        owner,
                    });
                }
                known
            }
            Event::Wreck { .. } => true,
            Event::Blast { weapon, at, .. } if world.data().weapon(weapon).spends_itself.0 => {
                self.sees_ground(world, at) || self.knows_who_died(world, at)
            }
            Event::Blast { at, .. } | Event::Collapse { at, .. } => self.sees_ground(world, at),
            Event::Alarm { unit, .. } => self.owns(world, unit) && self.is_due(unit, world.tick()),
            // Smoke of others is only told of where somebody sees it.
            Event::Throw {
                unit,
                what: Thrown::Smoke,
                ..
            } => self.owns(world, unit),
            Event::Throw {
                by,
                what: Thrown::Grenade,
                to,
                ..
            } if !world.is_known(self.player, by) => {
                return self.sees_ground(world, to).then(|| whistle(event));
            }
            Event::Throw { by, .. } => world.is_known(self.player, by),
            Event::Burst {
                structure,
                at,
                unit,
            } => {
                let mut all = world.structures().iter();
                let garrison = all.find(|s| s.id == structure).and_then(|s| s.garrison);
                let own = |unit: UnitId| self.owns(world, unit);
                own(unit) || garrison.is_some_and(own) || self.sees_ground(world, at)
            }
        };
        told.then(|| event.clone())
    }

    /// Whether somebody died right here whom the player knows of. Those who blow
    /// themselves up may have been the only ones who saw the place.
    fn knows_who_died(&self, world: &World, place: Vec2) -> bool {
        world.events().iter().any(|event| {
            matches!(event, Event::Death { entity, at, .. }
                if *at == place && world.is_known(self.player, *entity))
        })
    }

    /// A shot that comes from somebody out of sight. The end of its way can be
    /// seen, but not where it began.
    fn shot_from_the_dark(&self, world: &World, event: &Event) -> Option<Event> {
        let (&Event::Shot {
            weapon,
            from,
            to,
            hit,
            weak,
            high,
            ..
        }
        | &Event::ShotFrom {
            weapon,
            from,
            to,
            hit,
            weak,
            high,
            ..
        }) = event
        else {
            return None;
        };
        self.sees_ground(world, to).then(|| Event::Shot {
            by: EntityId::NOBODY,
            weapon,
            from: to + roughly(from - to) * Fx::from_int(LAST_STRETCH_M),
            to,
            hit,
            weak,
            high,
        })
    }

    fn is_due(&mut self, unit: UnitId, now: u32) -> bool {
        self.alarms.retain(|&(_, told)| told + ALARM_TICKS > now);
        let due = self.alarms.iter().all(|&(told, _)| told != unit);
        if due {
            self.alarms.push((unit, now));
        }
        due
    }
}

/// A shell of somebody out of sight can be heard where it is going to land, and a
/// grenade is seen when it lies there.
fn whistle(sent: &Event) -> Event {
    let mut event = sent.clone();
    if let Event::Launch { by, from, to, .. } | Event::Throw { by, from, to, .. } = &mut event {
        (*by, *from) = (EntityId::NOBODY, *to);
    }
    event
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::known::KnownGround;
    use crate::query::{Query, answer};
    use crate::sight::SEEN;
    use crate::snapshot::*;
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::EntityId;
    use alloc::vec;

    const ME: PlayerId = PlayerId(0);
    const THEM: PlayerId = PlayerId(1);
    const NOTHING: [i32; 0] = [];

    /// What the page gets, taken apart.
    struct Told {
        units: Vec<i32>,
        trenches: i32,
        structures: i32,
        marks: Vec<[i32; MARK_WORDS]>,
        orders: Vec<i32>,
    }

    fn told(w: &World, view: &View) -> Told {
        let mut out = Vec::new();
        write_snapshot(w, Some(view), &[], &mut out);
        let count = out[2] as usize;
        let column = |c: usize| out[HEADER_WORDS + c * count..][..count].to_vec();
        let marks = &out[HEADER_WORDS + COLUMNS * count..];
        assert_eq!(marks.len(), out[6] as usize * MARK_WORDS);
        let mut units = column(3);
        units.dedup();
        Told {
            units,
            trenches: out[3],
            structures: out[5],
            marks: marks.as_chunks().0.to_vec(),
            orders: column(4).iter().map(|&p| (p as u32 >> 29) as i32).collect(),
        }
    }

    fn asked(w: &World, view: &View, query: &str) -> Vec<i32> {
        let mut out = Vec::new();
        answer(
            w,
            Some(view),
            &serde_json::from_str(query).unwrap(),
            &mut out,
        );
        out
    }

    /// Everything that a player is told in so many ticks.
    fn listen(w: &mut World, view: &mut View, ticks: u32) -> Vec<Event> {
        let mut told = Vec::new();
        for _ in 0..ticks {
            w.step();
            view.look(w);
            told.extend(w.events().iter().filter_map(|e| view.tell(w, e)));
        }
        told
    }

    /// A wall from west to east cuts the field in two.
    fn divided() -> World {
        let mut t = Terrain::flat(128);
        for x in 0..128 {
            t.build_wall(x, 62, 500);
        }
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        w
    }

    #[test]
    fn enemies_out_of_sight_are_not_in_the_snapshot() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [6_000, 3_000]);
        spawn(&mut w, 1, "truck", [9_000, 9_000]);
        run(&mut w, 8);
        let view = View::new(ME, &w);
        assert_eq!(told(&w, &view).units, [0, 2]);
        assert_eq!(told(&w, &View::new(THEM, &w)).units, [0, 1, 2]);
        let mut all = Vec::new();
        write_snapshot(&w, None, &[], &mut all);
        assert_eq!(all[2], 9);
        w.lift_fog();
        assert_eq!(told(&w, &view).units, [0, 1, 2]);
    }

    #[test]
    fn nobody_can_tell_what_an_enemy_was_told_to_do() {
        let mut w = field();
        w.raise_fog();
        w.declare_truce();
        let mine = spawn(&mut w, 0, "truck", [6_000, 9_000]);
        let theirs = spawn(&mut w, 1, "truck", [6_000, 7_000]);
        go(&mut w, 0, mine, [9_000, 9_000], false);
        go(&mut w, 1, theirs, [9_000, 7_000], false);
        run(&mut w, 8);
        assert_eq!(told(&w, &View::new(ME, &w)).orders, [1, 0]);
    }

    #[test]
    fn whoever_goes_out_of_sight_leaves_a_mark() {
        let mut w = divided();
        w.declare_truce();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let car = spawn(&mut w, 1, "truck", [6_000, 9_000]);
        run(&mut w, 8);
        let view = View::new(ME, &w);
        assert!(told(&w, &view).marks.is_empty());
        go(&mut w, 1, car, [12_700, 9_000], false);
        until(&mut w, 200, |w| !w.sees_unit(ME, car));
        run(&mut w, 20);
        let seen = told(&w, &view);
        assert_eq!(seen.units, [0]);
        let [[unit, kind, x, z, tick]] = seen.marks[..] else {
            panic!("{:?}", seen.marks);
        };
        assert_eq!(unit, i32::from(car.0));
        assert_eq!(kind, i32::from(w.units()[1].kind));
        let at = Vec2::new(Fx::from_raw(x), Fx::from_raw(z)).to_cm();
        assert!((12_000..12_700).contains(&at[0]), "{at:?}");
        assert!((20..28).contains(&(w.tick() as i32 - tick)));
    }

    #[test]
    fn a_shot_from_the_dark_shows_where_it_ends_and_roughly_where_from() {
        let mut w = field();
        w.raise_fog();
        // My tank sees 50 metres. Theirs shoots 60, and the squad spots for it.
        let mine = spawn(&mut w, 0, "tank", [3_000, 6_000]);
        let theirs = spawn(&mut w, 1, "tank", [8_600, 7_900]);
        spawn(&mut w, 1, "squad", [8_300, 6_000]);
        let mut view = View::new(ME, &w);
        let told = listen(&mut w, &mut view, 100);
        assert!(!w.sees_unit(ME, theirs));
        let shots: Vec<_> = told
            .iter()
            .filter_map(|e| match e {
                Event::Shot { by, from, to, .. } => Some((*by, *from, *to)),
                _ => None,
            })
            .collect();
        let (by, from, to) = shots[0];
        assert_eq!(by, EntityId::NOBODY);
        assert!((from - to).length() < Fx::from_int(26));
        let place = |unit: UnitId| w.entities().iter().find(|e| e.unit == unit).unwrap().pos;
        let (hit, real) = (place(mine), place(theirs));
        assert!((to - hit).length() < Fx::from_int(6));
        let ways = [from - to, real - hit].map(|way| way.with_length(Fx::from_int(1)));
        assert!(ways[0].dot(ways[1]) > Fx::from_cm(97), "roughly the way");
        assert!(ways[0].dot(ways[1]) < Fx::from_cm(100), "but not exactly");
        // The same for whoever looks at the ground instead of the tracers.
        let alarms = told.iter().filter_map(|e| match e {
            Event::Alarm { unit, way, .. } => Some((*unit, *way)),
            _ => None,
        });
        let alarms: Vec<_> = alarms.collect();
        assert_eq!(alarms.len(), 1, "one shell: {alarms:?}");
        assert_eq!(alarms[0], (mine, roughly(real - hit)));
        assert!(told.iter().any(|e| matches!(e, Event::Blast { .. })));
        // They see what they shoot at, and need no alarm.
        let mut view = View::new(THEM, &w);
        let told = listen(&mut w, &mut view, 120);
        assert!(!told.iter().any(|e| matches!(e, Event::Alarm { .. })));
        let known = |e: &Event| matches!(e, Event::Shot { by, .. } if *by != EntityId::NOBODY);
        assert!(told.iter().any(known));
    }

    #[test]
    fn a_shell_from_the_dark_can_be_heard_but_not_seen_until_it_lands() {
        let mut w = field();
        w.raise_fog();
        let mine = spawn(&mut w, 0, "squad", [2_000, 6_000]);
        let theirs = spawn(&mut w, 1, "mortars", [11_300, 6_000]);
        spawn(&mut w, 1, "truck", [10_000, 6_000]);
        let mut view = View::new(ME, &w);
        let told = listen(&mut w, &mut view, 200);
        assert!(!w.sees_unit(ME, theirs));
        let coming = told.iter().filter_map(|e| match e {
            Event::Launch {
                by,
                from,
                to,
                ticks,
                ..
            } => Some((*by, *from, *to, *ticks)),
            _ => None,
        });
        let (by, from, to, ticks) = coming.clone().next().unwrap();
        assert_eq!((by, from), (EntityId::NOBODY, to));
        assert!(ticks > 20);
        assert!(told.iter().any(|e| matches!(e, Event::Blast { .. })));
        let alarm = |e: &Event| matches!(e, Event::Alarm { unit, .. } if *unit == mine);
        assert!(told.iter().any(alarm));
    }

    #[test]
    fn whoever_blows_themselves_up_is_seen_to_even_if_nobody_else_was_there() {
        let data = GameData::from_json(&with_bursters()).unwrap();
        let mut w = World::new(data, Terrain::flat(128), 1);
        w.raise_fog();
        let bursters = spawn(&mut w, 0, "bursters", [6_000, 5_000]);
        // One on their own each time, so that nobody is left who sees it.
        for (i, x) in [5_000, 6_000, 7_000, 8_000].into_iter().enumerate() {
            spawn(&mut w, 1, "truck", [x, 6_200 + i as i32 * 900]);
        }
        let mut views = [ME, THEM].map(|player| View::new(player, &w));
        let mut all = 0;
        for _ in 0..400 {
            w.step();
            let events = w.events().to_vec();
            for view in &mut views {
                view.look(&w);
                let told = events.iter().filter_map(|e| view.tell(&w, e));
                let told: Vec<Event> = told.collect();
                let ours = |e: &&Event| matches!(e, Event::Death { owner: 0, .. });
                let bodies = told.iter().filter(ours).count();
                let blasts = told.iter().filter(|e| matches!(e, Event::Blast { .. }));
                assert_eq!(blasts.count(), bodies, "{:?}", view.player);
                all += bodies;
            }
        }
        assert!(alive(&w, bursters) < 4);
        assert!(all >= 4, "{all}");
    }

    #[test]
    fn a_grenade_from_the_dark_is_seen_only_where_it_comes_down() {
        // Over the wall between them.
        let battle = |mine: [i32; 2]| {
            let mut ground = Terrain::flat(128);
            for x in 0..128 {
                ground.build_wall(x, 62, 500);
            }
            let mut w = range_on(ground);
            w.raise_fog();
            spawn(&mut w, 0, "squad", mine);
            let theirs = spawn(&mut w, 1, "throwers", [6_000, 5_400]);
            let mut view = View::new(ME, &w);
            listen(&mut w, &mut view, 20);
            assert!(throw(&mut w, &[theirs], [6_000, 7_000], false));
            let told = listen(&mut w, &mut view, 1);
            assert!(!w.sees_unit(ME, theirs));
            told.into_iter().find_map(|e| match e {
                Event::Throw { by, from, to, .. } => Some((by, from == to)),
                _ => None,
            })
        };
        assert_eq!(battle([6_000, 8_000]), Some((EntityId::NOBODY, true)));
        assert_eq!(battle([12_600, 12_600]), None);
    }

    #[test]
    fn a_unit_does_not_call_out_for_every_single_shot() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let mut view = View::new(ME, &w);
        let alarm = |unit| Event::Alarm {
            unit: UnitId(unit),
            at: Vec2::ZERO,
            way: Vec2::ZERO,
        };
        spawn(&mut w, 1, "squad", [6_000, 3_000]);
        let times = (0..30).filter(|_| {
            w.step();
            view.tell(&w, &alarm(0)).is_some()
        });
        assert_eq!(times.count(), 3);
        assert_eq!(view.tell(&w, &alarm(1)), None, "that is theirs");
    }

    #[test]
    fn what_happens_out_of_sight_is_not_told() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let doomed = spawn(&mut w, 1, "truck", [6_000, 3_000]);
        spawn(&mut w, 2, "tank", [6_000, 1_000]);
        spawn(&mut w, 2, "mortars", [9_000, 1_000]);
        let mut view = View::new(ME, &w);
        let mut all = Vec::new();
        for _ in 0..600 {
            assert_eq!(listen(&mut w, &mut view, 1), []);
            all.extend(w.events().iter().cloned());
        }
        assert!(alive(&w, doomed) == 0);
        for some in [
            |e: &Event| matches!(e, Event::Shot { .. }),
            |e: &Event| matches!(e, Event::Launch { .. }),
            |e: &Event| matches!(e, Event::Blast { .. }),
            |e: &Event| matches!(e, Event::Death { .. }),
        ] {
            assert!(all.iter().any(some));
        }
    }

    #[test]
    fn everybody_hears_of_their_own_dead_and_of_those_who_fall_in_sight() {
        let mut w = divided();
        let mine = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let theirs = spawn(&mut w, 1, "squad", [6_500, 9_000]);
        let hidden = spawn(&mut w, 1, "squad", [6_000, 3_000]);
        w.declare_truce();
        run(&mut w, 8);
        let mut view = View::new(ME, &w);
        for unit in [mine, theirs, hidden] {
            w.kill(unit);
        }
        let dead: Vec<_> = w.events().iter().filter_map(|e| view.tell(&w, e)).collect();
        let owners: Vec<u8> = dead
            .iter()
            .map(|e| match e {
                Event::Death { owner, .. } => *owner,
                _ => panic!("{e:?}"),
            })
            .collect();
        assert_eq!(owners, [0, 0, 0, 0, 1, 1, 1, 1]);
        view.look(&w);
    }

    #[test]
    fn a_wreck_is_told_of_when_somebody_finds_it() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [2_000, 9_000]);
        let tank = spawn(&mut w, 1, "tank", [6_000, 3_000]);
        w.declare_truce();
        let mut view = View::new(ME, &w);
        w.kill(tank);
        let mut listen = |w: &mut World, ticks: u32| {
            let mut told = Vec::new();
            for _ in 0..ticks {
                told.extend(w.events().iter().filter_map(|e| view.tell(w, e)));
                w.step();
                view.look(w);
                told.extend(view.find_wrecks(w));
            }
            told
        };
        assert_eq!(listen(&mut w, 20), []);
        spawn(&mut w, 0, "truck", [9_000, 2_000]);
        let told = listen(&mut w, 20);
        let [Event::Wreck { at, owner: 1, .. }] = told[..] else {
            panic!("{told:?}");
        };
        assert!((at - Vec2::from_cm([6_000, 3_000])).length() < Fx::from_int(2));
    }

    #[test]
    fn structures_stay_as_they_were_seen_last() {
        let mut w = divided();
        w.declare_truce();
        let hut = hut(&mut w, [6_000, 3_000]);
        let theirs = spawn(&mut w, 0, "squad", [6_000, 2_000]);
        let scout = spawn(&mut w, 1, "truck", [9_000, 9_000]);
        let mut view = View::new(THEM, &w);
        let ask = |w: &World, view: &View| asked(w, view, r#""structures""#);
        assert_eq!(ask(&w, &view), NOTHING, "behind the wall");
        let unknown = told(&w, &view).structures;
        // Somebody lands on the other side.
        let there = spawn(&mut w, 1, "truck", [9_000, 2_000]);
        listen(&mut w, &mut view, 1);
        let seen = ask(&w, &view);
        assert_eq!((seen[0], seen[7], seen[10], seen[12]), (0, 100, 0, -1));
        assert_ne!(told(&w, &view).structures, unknown);
        w.kill(there);
        let before = told(&w, &view).structures;
        enter(&mut w, 0, theirs, hut);
        w.wear_down(hut, 40);
        listen(&mut w, &mut view, 200);
        assert_eq!(w.structures()[0].garrison, Some(theirs));
        assert_eq!(ask(&w, &view), seen, "nobody has looked since");
        assert_eq!(told(&w, &view).structures, before);
        spawn(&mut w, 1, "truck", [9_000, 2_000]);
        listen(&mut w, &mut view, 1);
        let now = ask(&w, &view);
        assert_eq!((now[7], now[10], now[12]), (40, 4, 0));
        assert_ne!(told(&w, &view).structures, before);
        assert!(!w.sees_unit(PlayerId(0), scout));
    }

    #[test]
    fn a_structure_that_is_gone_is_forgotten_when_somebody_looks() {
        let mut w = divided();
        let hut = hut(&mut w, [6_000, 3_000]);
        let squad = spawn(&mut w, 0, "squad", [6_000, 2_600]);
        enter(&mut w, 0, squad, hut);
        until(&mut w, 200, |w| w.structures()[0].garrison.is_some());
        let there = spawn(&mut w, 1, "truck", [9_000, 2_000]);
        let mut view = View::new(THEM, &w);
        w.kill(there);
        w.wear_down(hut, 1);
        let gun = spawn(&mut w, 2, "tank", [6_000, 5_500]);
        let told = listen(&mut w, &mut view, 400);
        assert!(w.structures().is_empty());
        assert!(!told.iter().any(|e| matches!(e, Event::Collapse { .. })));
        assert_eq!(asked(&w, &view, r#""structures""#).len(), STRUCTURE_WORDS);
        w.kill(gun);
        spawn(&mut w, 1, "truck", [9_000, 2_000]);
        view.look(&w);
        assert_eq!(asked(&w, &view, r#""structures""#), NOTHING);
    }

    #[test]
    fn plans_are_known_only_to_those_who_made_them() {
        let mut w = divided();
        let crew = spawn(&mut w, 0, "sappers", [2_000, 9_000]);
        spawn(&mut w, 1, "truck", [6_000, 8_000]);
        let views = [ME, THEM].map(|p| View::new(p, &w));
        let before = [0, 1].map(|i| told(&w, &views[i]));
        let build = Action::Build {
            units: vec![crew],
            kind: "hut".into(),
            at_cm: [6_000, 9_500],
            towards_cm: [6_000, 0],
            queue: false,
        };
        let dig = Action::Dig {
            units: vec![crew],
            line_cm: vec![[9_000, 9_000], [9_600, 9_000]],
            queue: true,
        };
        assert!(w.apply(ME, &build) && w.apply(ME, &dig));
        for (i, knows) in [(0, true), (1, false)] {
            let now = told(&w, &views[i]);
            assert_eq!(now.trenches != before[i].trenches, knows);
            assert_eq!(now.structures != before[i].structures, knows);
            for query in [r#""trenches""#, r#""structures""#] {
                assert_eq!(!asked(&w, &views[i], query).is_empty(), knows);
            }
        }
        // As soon as something of it stands there, everybody sees it.
        let mut view = View::new(THEM, &w);
        let begun = |w: &World| w.structures()[0].health > Fx::ZERO;
        until(&mut w, 800, begun);
        view.look(&w);
        assert_eq!(asked(&w, &view, r#""structures""#).len(), STRUCTURE_WORDS);
        assert_eq!(asked(&w, &view, r#""trenches""#), NOTHING);
        // Whoever gives a plan up knows that too.
        let mut mine = View::new(ME, &w);
        assert!(w.apply(
            ME,
            &Action::AbandonStructure {
                structure: StructureId(0)
            }
        ));
        assert_eq!(asked(&w, &mine, r#""structures""#), NOTHING);
        mine.look(&w);
        assert_eq!(asked(&w, &mine, r#""structures""#), NOTHING);
    }

    /// Which trenches a player knows to be damaged, and how far each section of
    /// them that they know of still has to go down.
    fn damage(w: &World, view: &View) -> Vec<(i32, Vec<i32>)> {
        let words = asked(w, view, r#""trenches""#);
        let (mut rest, mut all) = (&words[..], Vec::new());
        while let [id, _, finished, percent, count, more @ ..] = rest {
            assert_eq!(*finished, 1);
            assert!((1..100).contains(percent), "{percent}");
            let (sections, others) = more.split_at(5 * *count as usize);
            all.push((*id, sections.chunks(5).map(|s| s[3]).collect()));
            rest = others;
        }
        all
    }

    #[test]
    fn a_damaged_trench_is_known_as_it_was_seen_last() {
        let lines = [3_050, 9_050].map(|z| [[5_000, z], [6_000, z]]);
        let mut t = Terrain::flat(128);
        for x in 0..128 {
            t.build_wall(x, 62, 500);
        }
        lines.iter().for_each(|line| t.dig_trench(line));
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        w.declare_truce();
        w.allow_sandbox();
        lines.iter().for_each(|line| w.note_trench(line));
        let scouts = spawn(&mut w, 0, "squad", [4_000, 8_500]);
        run(&mut w, 1);
        let mut view = View::new(ME, &w);
        let shell = |w: &mut World, at_cm: [i32; 2]| {
            let (radius_cm, depth_cm) = (180, 55);
            assert!(w.apply(
                ME,
                &Action::Explode {
                    at_cm,
                    radius_cm,
                    depth_cm
                }
            ));
        };
        let before = told(&w, &view).trenches;
        shell(&mut w, [5_550, 3_050]);
        run(&mut w, 1);
        view.look(&w);
        assert_eq!(w.trenches_to_dig().count(), 1);
        assert_eq!(damage(&w, &view), [], "nobody has seen that");
        assert_eq!(told(&w, &view).trenches, before);
        assert_eq!(damage(&w, &View::new(THEM, &w)), []);

        // This one lands before their eyes.
        shell(&mut w, [5_250, 9_050]);
        run(&mut w, 1);
        view.look(&w);
        assert_ne!(told(&w, &view).trenches, before);
        let near = damage(&w, &view);
        let [(id, sections)] = &near[..] else {
            panic!("{near:?}");
        };
        assert_eq!(*id, i32::from(u16::MAX) - 1);
        assert!((2..9).contains(&sections.len()), "only what is broken");
        assert!(sections.iter().all(|&left| left > 0));

        // They walk away, and another one lands.
        go(&mut w, 0, scouts, [12_500, 11_500], false);
        until(&mut w, 900, |w| w.unit_is_idle(scouts));
        view.look(&w);
        assert_eq!(damage(&w, &view), near);
        shell(&mut w, [5_750, 9_050]);
        run(&mut w, 1);
        view.look(&w);
        assert_eq!(damage(&w, &view), near, "as it was when they left");

        // Nobody can tell that the enemy is about to mend it.
        let before = asked(&w, &view, r#""trenches""#);
        let menders = spawn(&mut w, 1, "sappers", [5_500, 7_000]);
        let resume = Action::ResumeDigging {
            units: vec![menders],
            trench: TrenchId(u16::MAX - 1),
            queue: false,
        };
        assert!(w.apply(THEM, &resume));
        let mended = |w: &World| w.all_trenches().iter().any(|t| t.owner == Some(THEM));
        until(&mut w, 400, mended);
        view.look(&w);
        assert_eq!(asked(&w, &view, r#""trenches""#), before);
        assert!(w.apply(
            THEM,
            &Action::Stop {
                units: vec![menders]
            }
        ));

        // Now somebody looks at both.
        for z in [3_500, 8_500] {
            spawn(&mut w, 0, "squad", [4_000, z]);
        }
        run(&mut w, 1);
        view.look(&w);
        let both = damage(&w, &view);
        assert_eq!(both.len(), 2);
        assert!(both.iter().all(|(_, sections)| sections.len() > 1));
        assert!(!both.contains(&near[0]));
    }

    fn lay(w: &mut World, player: PlayerId, unit: UnitId, line_cm: [[i32; 2]; 2]) {
        let action = Action::LayWall {
            units: vec![unit],
            line_cm: line_cm.into(),
            queue: false,
        };
        assert!(w.apply(player, &action));
    }

    #[test]
    fn nobody_learns_of_a_low_wall_that_they_have_not_seen() {
        let mut w = divided();
        let line = [[5_000, 3_050], [6_000, 3_050]];
        let mine = spawn(&mut w, 0, "sappers", [11_000, 9_000]);
        let theirs = spawn(&mut w, 1, "sappers", [5_500, 3_500]);
        let mut view = View::new(ME, &w);
        let before = told(&w, &view).trenches;
        lay(&mut w, THEM, theirs, line);
        until(&mut w, 1_000, |w| w.unit_is_idle(theirs));
        listen(&mut w, &mut view, PARTS as u32);
        assert_eq!(w.terrain().height_cm(55, 30), 90);
        assert_eq!(view.terrain().height_cm(55, 30), 0);
        assert_eq!(told(&w, &view).trenches, before);
        assert_eq!(asked(&w, &view, r#""trenches""#), NOTHING);

        // Their own plan may cross it, and that does not show either.
        let preview = r#"{"wall_preview":{"player":0,"line_cm":[[5550,2000],[5550,4000]]}}"#;
        let words = asked(&w, &view, preview);
        assert_eq!([words[4], words[5], words[6]], [2, 0, 20]);
        assert!(words[7..].chunks(5).all(|section| section[3] == 90));
        lay(&mut w, ME, mine, [[5_550, 2_000], [5_550, 4_000]]);
        let words = asked(&w, &view, r#""trenches""#);
        assert_eq!(words[2..5], [2, 0, 20]);
        assert!(words[5..].chunks(5).all(|section| section[3] == 90));
        let work = alloc::format!(r#"{{"work":{{"unit":{}}}}}"#, mine.0);
        assert_eq!(asked(&w, &view, &work)[0], 0);

        // Somebody looks, and it stays known when they are gone.
        let scout = spawn(&mut w, 0, "truck", [6_000, 5_000]);
        listen(&mut w, &mut view, PARTS as u32);
        assert_eq!(view.terrain().height_cm(55, 30), 90);
        assert!(asked(&w, &view, r#""trenches""#)[3] > 0);
        w.kill(scout);
        w.allow_sandbox();
        let blast = Action::Explode {
            at_cm: [5_550, 3_050],
            radius_cm: 180,
            depth_cm: 55,
        };
        assert!(w.apply(ME, &blast));
        listen(&mut w, &mut view, PARTS as u32);
        assert_eq!(view.terrain().height_cm(55, 30), 90, "as they saw it last");
        spawn(&mut w, 0, "truck", [6_000, 5_000]);
        listen(&mut w, &mut view, PARTS as u32);
        assert!(view.terrain().height_cm(55, 30) < 0);
    }

    #[test]
    fn nobody_learns_of_wire_that_they_have_not_seen() {
        let mut w = divided();
        let theirs = spawn(&mut w, 1, "sappers", [5_500, 3_500]);
        let truck = spawn(&mut w, 0, "truck", [11_000, 9_000]);
        let mut view = View::new(ME, &w);
        let before = told(&w, &view).trenches;
        let action = Action::LayWire {
            units: vec![theirs],
            line_cm: [[4_500, 3_000], [6_500, 3_000]].into(),
            queue: false,
        };
        assert!(w.apply(THEM, &action));
        until(&mut w, 2_000, |w| w.unit_is_idle(theirs));
        listen(&mut w, &mut view, PARTS as u32);
        let wheels = w.data().unit(w.units()[usize::from(truck.0)].kind).movement;
        let fits = |grids: &[NavGrid]| {
            let grid = &grids[usize::from(wheels)];
            grid.fits(grid.cell_at(Vec2::from_cm([5_550, 3_050])))
        };
        assert!(w.terrain().surface(55, 30).is_wire() && !fits(w.grids_of(PlayerId(0))));
        assert!(!view.terrain().surface(55, 30).is_wire() && fits(view.ways()));
        assert_eq!(told(&w, &view).trenches, before);
        assert_eq!(asked(&w, &view, r#""trenches""#), NOTHING);
        // Somebody looks, and then it is known.
        spawn(&mut w, 0, "truck", [6_000, 5_000]);
        listen(&mut w, &mut view, PARTS as u32);
        assert!(view.terrain().surface(55, 30).is_wire() && !fits(view.ways()));
    }

    #[test]
    fn at_the_beginning_the_ground_is_known_as_it_is_on_the_map() {
        let mut map = Terrain::flat(128);
        (20..108).for_each(|x| map.build_wall(x, 62, 500));
        let mut t = map.clone();
        t.dig_trench(&[[2_000, 3_050], [10_000, 3_050]]);
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        hut(&mut w, [3_000, 2_000]);
        // Somebody digs there, so it is closed for vehicles.
        let sappers = spawn(&mut w, 1, "sappers", [9_000, 1_500]);
        let units = alloc::vec![sappers];
        let line_cm = alloc::vec![[8_000, 2_000], [10_000, 2_000]];
        let (queue, dig) = (false, line_cm);
        assert!(w.apply(
            THEM,
            &Action::Dig {
                units,
                line_cm: dig,
                queue
            }
        ));
        run(&mut w, 40);
        assert!(!w.terrain().is_like(&map, 60, 30));
        let view = View::new(ME, &w).starting_with(&w, &map);
        let cover = CoverMap::new(&map);
        for (class, known) in w.data().classes().iter().zip(view.ways()) {
            let grid = NavGrid::new(class.def.clone(), &map);
            assert!((0..128 * 128).all(|cell| known.agrees_with(&grid, cell)));
        }
        for (x, z) in (0..128).flat_map(|z| (0..128).map(move |x| (x, z))) {
            assert!(view.terrain.is_like(&map, x, z), "{x}, {z}");
            assert_eq!(view.cover.lookout_in(x, z, 0), cover.lookout_in(x, z, 0));
        }
    }

    #[test]
    fn no_way_there_is_only_said_of_ground_that_somebody_has_seen() {
        let mut map = Terrain::flat(128);
        for x in 20..108 {
            map.build_wall(x, 62, 500);
        }
        let mut t = map.clone();
        t.dig_trench(&[[5_000, 3_050], [7_000, 3_050]]);
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        let truck = spawn(&mut w, 0, "truck", [6_000, 9_000]);
        run(&mut w, 1);
        let mut view = View::new(ME, &w).starting_with(&w, &map);
        let question = alloc::format!(r#"{{"open_to":{{"units":[{}]}}}}"#, truck.0);
        let is_open = |w: &World, view: Option<&View>, [x, z]: [usize; 2]| {
            let mut out = Vec::new();
            let question = serde_json::from_str(&question).unwrap();
            answer(w, view, &question, &mut out);
            out[(z * 128 + x) / 32] >> (x % 32) & 1 == 1
        };
        let (trench, wall) = ([60, 30], [60, 62]);
        let look = |w: &mut World, view: &mut View| {
            for _ in 0..20 {
                run(w, 1);
                view.look(w);
            }
        };
        assert!(!is_open(&w, None, trench));
        look(&mut w, &mut view);
        assert!(is_open(&w, Some(&view), trench), "nobody knows of it");
        assert!(!is_open(&w, Some(&view), wall), "it is on the map");
        let scouts = spawn(&mut w, 0, "squad", [6_000, 1_500]);
        look(&mut w, &mut view);
        assert!(!is_open(&w, Some(&view), trench));
        w.kill(scouts);
        look(&mut w, &mut view);
        assert!(!is_open(&w, Some(&view), trench), "they have told of it");
        w.lift_fog();
        let fresh = View::new(ME, &w).starting_with(&w, &map);
        assert!(!is_open(&w, Some(&fresh), trench));
    }

    #[test]
    fn questions_are_only_answered_about_those_in_sight() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let hidden = spawn(&mut w, 1, "squad", [6_000, 3_000]);
        spawn(&mut w, 2, "squad", [7_000, 3_500]);
        go(&mut w, 1, hidden, [2_000, 3_000], true);
        run(&mut w, 40);
        let view = View::new(ME, &w);
        assert_eq!(asked(&w, &view, r#""claims""#).len(), 4 * 3);
        assert_eq!(asked(&w, &view, r#""lines_of_fire""#), NOTHING);
        assert_eq!(asked(&w, &view, r#"{"routes":{"units":[1]}}"#), NOTHING);
        assert_eq!(asked(&w, &view, r#"{"routes":{"units":[0]}}"#).len(), 6);
        let mut all = Vec::new();
        answer(&w, None, &Query::LinesOfFire, &mut all);
        assert!(!all.is_empty());
    }

    #[test]
    fn what_an_attack_would_do_is_only_said_of_enemies_in_sight() {
        let mut w = divided();
        spawn(&mut w, 0, "tank", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [6_000, 3_000]);
        spawn(&mut w, 1, "squad", [3_000, 9_000]);
        run(&mut w, 1);
        let mut view = View::new(ME, &w);
        let ask = |w: &World, view: &View, target: u16| {
            let query = r#"{"harm":{"units":[0],"target":TARGET}}"#;
            let target = alloc::format!("{target}");
            asked(w, view, &query.replace("TARGET", &target)).len()
        };
        assert_eq!([1, 2].map(|target| ask(&w, &view, target)), [0, 3]);
        w.lift_fog();
        view.look(&w);
        assert_eq!([1, 2].map(|target| ask(&w, &view, target)), [3, 3]);
    }

    /// How a unit's shells would come down at a place: whether they get there,
    /// how far to the east, and what they do to walls.
    fn landing(w: &World, view: &View, query: &str) -> Vec<[i32; 3]> {
        let words = asked(w, view, query);
        words.chunks(11).map(|f| [f[1], f[6], f[10]]).collect()
    }

    #[test]
    fn firing_at_a_place_goes_by_what_the_player_knows_of_it() {
        let map = Terrain::flat(128);
        let mut t = map.clone();
        (20..40).for_each(|z| t.build_wall(56, z, 500));
        let mut w = World::new(GameData::from_json(DATA).unwrap(), t, 1);
        w.raise_fog();
        let tank = spawn(&mut w, 0, "tank", [1_000, 6_000]);
        hut(&mut w, [6_500, 6_000]);
        run(&mut w, 1);
        let mut view = View::new(ME, &w).starting_with(&w, &map);
        let look = |w: &mut World, view: &mut View| {
            for _ in 0..20 {
                run(w, 1);
                view.look(w);
            }
        };
        let at_hut = r#"{"fire_at":{"player":0,"units":[0],"at_cm":[6500,6000]}}"#;
        let behind_wall = r#"{"fire_at":{"player":0,"units":[0],"at_cm":[6000,3500]}}"#;
        let told = r#"{"fired_at":{"units":[0]}}"#;
        let ask = |w: &World, view: &View| {
            let all = [at_hut, told, behind_wall].map(|query| landing(w, view, query));
            all.concat()
        };
        assert!(fire_at(&mut w, tank, [6_500, 6_000], false));
        let nothing = [[0, 6_500, -1], [0, 6_500, -1], [0, 6_000, -1]];
        assert_eq!(ask(&w, &view), nothing, "nobody has seen any walls");
        look(&mut w, &mut view);
        assert_eq!(ask(&w, &view), nothing, "it is still out of sight");

        let scout = spawn(&mut w, 0, "truck", [6_500, 9_000]);
        look(&mut w, &mut view);
        let seen = ask(&w, &view);
        assert!((6_120..=6_130).contains(&seen[0][1]), "{seen:?}");
        assert_eq!((seen[0], seen[0][2]), (seen[1], 2));
        assert_eq!((seen[2][0], seen[2][2]), (1, -1));
        assert!((5_500..5_600).contains(&seen[2][1]), "{seen:?}");

        w.kill(scout);
        while !w.structures().is_empty() {
            look(&mut w, &mut view);
        }
        assert_eq!(ask(&w, &view), seen, "nobody saw it fall");
        spawn(&mut w, 0, "truck", [6_500, 9_000]);
        look(&mut w, &mut view);
        assert_eq!(ask(&w, &view)[..2], nothing[..2]);
    }

    #[test]
    fn nobody_is_told_what_the_enemy_fires_at() {
        let mut w = divided();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let guns = spawn(&mut w, 1, "mortars", [2_000, 2_000]);
        let at = [2_000, 6_000];
        let units = alloc::vec![guns];
        let order = Action::FireAt {
            units,
            at_cm: at,
            queue: false,
        };
        assert!(w.apply(THEM, &order));
        let told = r#"{"fired_at":{"units":[1]}}"#;
        let ahead = r#"{"fire_at":{"player":1,"units":[1],"at_cm":[2000,6000]}}"#;
        let ask = |w: &World| [told, ahead].map(|query| asked(w, &View::new(ME, w), query));
        assert_eq!(ask(&w), [NOTHING; 2]);
        w.lift_fog();
        assert_eq!(ask(&w), [NOTHING; 2]);
        let theirs = View::new(THEM, &w);
        assert_eq!(
            asked(&w, &theirs, r#"{"fired_at":{"units":[1]}}"#).len(),
            11
        );
    }

    #[test]
    fn a_plan_does_not_give_away_who_is_hidden_there() {
        let mut w = divided();
        spawn(&mut w, 0, "sappers", [6_000, 9_000]);
        spawn(&mut w, 1, "tank", [6_000, 3_000]);
        let ask = |w: &World, player: PlayerId| {
            let query = r#"{"site_preview":{"player":PLAYER,"kind":"hut","at_cm":[6000,3000],"towards_cm":[6000,0]}}"#;
            let player = alloc::format!("{}", player.0);
            asked(w, &View::new(ME, w), &query.replace("PLAYER", &player))
        };
        assert_eq!(ask(&w, ME)[2], 0);
        w.lift_fog();
        assert_ne!(ask(&w, ME)[2], 0);
    }

    #[test]
    fn without_fog_everything_is_told() {
        let mut w = divided();
        w.lift_fog();
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        spawn(&mut w, 1, "squad", [6_000, 3_000]);
        spawn(&mut w, 2, "squad", [7_000, 3_500]);
        let mut view = View::new(ME, &w);
        let mut all = Vec::new();
        for _ in 0..100 {
            let told = listen(&mut w, &mut view, 1);
            assert_eq!(told, w.events());
            all.extend(told);
        }
        assert!(!all.is_empty());
    }

    /// Clouds as the page gets them.
    fn clouds(w: &World, view: &View) -> Vec<[i32; 8]> {
        asked(w, view, r#""smoke""#).as_chunks().0.to_vec()
    }

    #[test]
    fn a_player_knows_all_about_their_own_smoke_wherever_it_is() {
        let mut w = divided();
        let mortars = spawn(&mut w, 0, "mortars", [6_000, 11_000]);
        let mut view = View::new(ME, &w);
        assert_eq!(asked(&w, &view, r#""smoke""#), NOTHING);
        assert!(smoke(&mut w, &[mortars], [6_000, 3_000], false));
        let known = clouds(&w, &view);
        assert_eq!(known.len(), 4, "as soon as it is ordered");
        for [x, z, wide, radius, own, ..] in &known {
            assert!((x - 6_000).abs() < 1_200 && (z - 3_000).abs() < 100);
            assert_eq!([*wide, *radius, *own], [600, 0, 1]);
        }
        assert_eq!(known[0][5..], [60, 760, 0]);
        assert_eq!(known[3][5..], [180, 880, 0]);
        listen(&mut w, &mut view, 110);
        let [_, _, _, radius, _, lands, left, _] = clouds(&w, &view)[0];
        assert_eq!([radius, lands, left], [600, 0, 650]);
        listen(&mut w, &mut view, 800);
        assert_eq!(clouds(&w, &view).len(), 0);
    }

    #[test]
    fn of_the_smoke_of_others_a_player_only_knows_what_somebody_sees() {
        let mut w = divided();
        w.declare_truce();
        let me = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let theirs = [4_000, 8_000].map(|x| spawn(&mut w, 1, "squad", [x, 5_500]));
        let mut view = View::new(ME, &w);
        // One behind the wall, which is higher, and one on this side of it.
        assert!(smoke(&mut w, &theirs, [4_000, 5_000], false));
        assert!(smoke(&mut w, &theirs, [8_000, 8_000], false));
        listen(&mut w, &mut view, 30);
        assert_eq!(clouds(&w, &view).len(), 0, "nothing of what is in the air");
        listen(&mut w, &mut view, 70);
        let known = clouds(&w, &view);
        assert_eq!(known.len(), 2, "{known:?}");
        for [_, z, wide, radius, own, lands, left, by] in known {
            assert_eq!([wide, radius, own], [450, 450, 0]);
            assert_eq!([lands, left, by], [0, -1, -1]);
            assert!(z > 7_500);
        }
        assert_eq!(clouds(&w, &View::new(THEM, &w)).len(), 4);
        w.kill(me);
        listen(&mut w, &mut view, 25);
        assert_eq!(clouds(&w, &view).len(), 0, "nobody is left to see it");
        w.lift_fog();
        view.look(&w);
        assert_eq!(
            clouds(&w, &view).len(),
            4,
            "without fog everything is known"
        );
    }

    #[test]
    fn smoke_in_sight_is_told_soon_and_does_not_flicker() {
        for i in 0..10 {
            let place = [4_000 + i * 430, 7_400 + i % 3 * 350];
            let mut w = divided();
            w.declare_truce();
            spawn(&mut w, 0, "squad", [6_000, 9_000]);
            let theirs = spawn(&mut w, 1, "squad", [place[0], 5_500]);
            let mut view = View::new(ME, &w);
            assert!(smoke(&mut w, &[theirs], place, false));
            let mut late = 0;
            for _ in 0..500 {
                listen(&mut w, &mut view, 1);
                let there = w.clouds().filter(|c| c.disc(w.tick()).is_some()).count();
                let known = clouds(&w, &view).len();
                late += there - known;
                assert!(known == there || w.tick() < 80, "{place:?} {}", w.tick());
            }
            assert!((1..=2 * 15).contains(&late), "{place:?} {late}");
            assert_eq!(w.clouds().count(), 0);
        }
    }

    #[test]
    fn nothing_that_a_player_is_told_gives_hidden_smoke_away() {
        let battle = |lays: bool| {
            let mut w = divided();
            spawn(&mut w, 0, "squad", [6_000, 9_000]);
            let theirs = spawn(&mut w, 1, "squad", [6_000, 5_000]);
            let mut view = View::new(ME, &w);
            assert!(!lays || smoke(&mut w, &[theirs], [6_000, 3_000], false));
            let mut told = Vec::new();
            for _ in 0..600 {
                assert_eq!(listen(&mut w, &mut view, 1), []);
                let (mut words, mut eyes) = (Vec::new(), Vec::new());
                write_snapshot(&w, Some(&view), &[], &mut words);
                write_eyes(&w, Some(&view), &mut eyes);
                told.push((words, eyes, asked(&w, &view, r#""smoke""#)));
            }
            told
        };
        assert!(battle(true) == battle(false));
    }

    /// Hills, ruins and a trench, with more of the last where they fight.
    fn country() -> Terrain {
        let mut t = Terrain::flat(128);
        for (x, z) in (0..128).flat_map(|x| (0..128).map(move |z| (x, z))) {
            let hill = |hx: i32, hz: i32, high: i32| {
                high - ((x as i32 - hx).pow(2) + (z as i32 - hz).pow(2)) * 2
            };
            let height = hill(40, 55, 900).max(hill(95, 70, 600)).max(0);
            t.shape(x, z, height, Surface::Grass);
        }
        for i in 0..14 {
            t.build_wall(60 + i, 50 + i / 2, 250);
            t.build_wall(75, 85 + i, 180);
        }
        t.dig_trench(&[[2_000, 8_600], [5_000, 9_400], [7_000, 8_800]]);
        t
    }

    /// The page draws which ground is seen with `KnownGround`, and the
    /// simulation asks for each person. Nobody may stand unseen on ground that is
    /// drawn as seen, or the other way round.
    #[test]
    fn who_is_shown_and_which_ground_is_drawn_as_seen_agree() {
        compare_with_the_picture(false);
    }

    /// If smoke that the player is not told of hid something from them, the
    /// ground there would be drawn as seen.
    #[test]
    fn they_agree_in_a_battle_full_of_smoke_too() {
        compare_with_the_picture(true);
    }

    fn compare_with_the_picture(smoky: bool) {
        let mut w = World::new(GameData::from_json(DATA).unwrap(), country(), 1);
        w.raise_fog();
        let mut theirs = Vec::new();
        for i in 0..5 {
            let x = 1_500 + 2_400 * i;
            for (player, z, to) in [(0, 11_500, 3_500), (1, 1_500, 9_500)] {
                let kind = ["squad", "beasts", "tank", "truck", "mortars"][i as usize];
                let unit = spawn(&mut w, player, kind, [x, z]);
                go(&mut w, player, unit, [12_800 - x, to], true);
                if player == 1 {
                    theirs.push(unit);
                }
            }
        }
        let mut layers = Vec::new();
        for (player, z, to, ahead) in [(1, 1_000, 8_000, 1_500), (0, 12_000, 5_000, -2_000)] {
            for i in 0..if smoky { 6 } else { 0 } {
                let unit = spawn(&mut w, player, "squad", [1_000 + 2_000 * i, z]);
                go(&mut w, player, unit, [1_000 + 2_000 * i, to], true);
                layers.push((unit, ahead));
            }
        }
        let mut dice = crate::rng::Rng::new(3);
        let (mut own, mut foreign, mut secret) = (0, 0, 0);
        let mut view = View::new(ME, &w);
        let mut ground = KnownGround::new(country());
        let (mut sent, mut words) = (Vec::new(), Vec::new());
        // The eyes may be elsewhere at the end of the tick in which one of those
        // looks was, and with so many people that does happen.
        let most = if smoky { 9 } else { 5 };
        // By entity: for how many ticks the two have not agreed.
        let (mut late, mut early) = ([0; 64], [0; 64]);
        let (mut shown, mut hidden, mut craters) = (0, 0, 0);
        for tick in 0..900 {
            // The first of theirs is there before anybody sees it.
            if tick % 30 == 0
                && let Some(&(unit, ahead)) = layers.get(tick / 30)
                && let Some(from) = w.route_ahead(unit).way.first()
            {
                let [x, z] = from.to_cm();
                let off = dice.below(1_500) as i32 - 750;
                smoke(&mut w, &[unit], [x + off, z + ahead], false);
            }
            w.step();
            view.look(&w);
            for cloud in w.clouds().filter(|c| c.radius_cm(w.tick()) > 0) {
                *match () {
                    () if cloud.owner == ME => &mut own,
                    () if view.clouds(&w).any(|c| c == cloud) => &mut foreign,
                    () => &mut secret,
                } += 1;
            }
            craters += write_terrain(w.terrain(), &mut sent, &mut words);
            read_terrain(&words, ground.terrain_mut()).unwrap();
            ground.update();
            write_eyes(&w, Some(&view), &mut words);
            let Sight { eyes, met, smoke } = read_eyes(&words).unwrap();
            ground.fill(smoke);
            ground.look(eyes.as_deref(), &[]);
            let plain = ground.now().to_vec();
            ground.look(eyes.as_deref(), &met);
            for e in w.entities().iter().filter(|e| theirs.contains(&e.unit)) {
                let [x, z] = e.pos.to_cm().map(|cm| cm / 100);
                let (id, cell) = (e.id.0 as usize, (z * 128 + x) as usize);
                if w.is_seen(ME, e) {
                    shown += 1;
                    assert!(ground.now()[cell] >= SEEN, "{id} at {x} {z}");
                    // Without the light around them. They count as seen for a
                    // little longer, and vehicles are taller than people.
                    let kind = w.units()[usize::from(e.unit.0)].kind;
                    let dark = plain[cell] < SEEN && w.data().unit(kind).members > 1;
                    early[id] = if dark { early[id] + 1 } else { 0 };
                    assert!(early[id] < 9, "{id} at {x} {z}");
                } else {
                    hidden += 1;
                    let drawn = plain[cell] >= SEEN;
                    late[id] = if drawn { late[id] + 1 } else { 0 };
                    assert!(late[id] < most, "{id} at {x} {z}");
                }
            }
        }
        assert!(shown > 1_000 && hidden > 1_000, "{shown} and {hidden}");
        assert!(craters > 30, "the ground has changed: {craters}");
        if smoky {
            let all = [own, foreign, secret];
            assert!(all.iter().all(|&ticks| ticks > 300), "{all:?}");
        }
    }
}
