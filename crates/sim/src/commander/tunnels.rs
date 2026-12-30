//! What a computer player does with tunnels, if its plan says that it digs any:
//! one mouth where its people gather, and one near the enemy's base, where nobody
//! is that it knows of. And what it does about those of others.

use super::{AROUND_BASE_M, Commander, Errand, Now, Own, Target, around, metres};
use crate::command::{Action, UnitId};
use crate::fx::{Fx, Vec2};
use crate::structure::{Site, Structure, StructureId, StructureKindId};
use alloc::vec::Vec;

/// Ways out from the enemy's base, each as far around as the one before.
const ROUND: [[i32; 2]; 16] = [
    [0, -4],
    [2, -4],
    [-2, -4],
    [4, -4],
    [-4, -4],
    [4, -2],
    [-4, -2],
    [4, 0],
    [-4, 0],
    [4, 2],
    [-4, 2],
    [4, 4],
    [-4, 4],
    [2, 4],
    [-2, 4],
    [0, 4],
];
/// The mouth out there is so much further away or nearer than the plan says, if
/// there is no room.
const OR_M: [i32; 3] = [0, 8, -8];
/// Nor is it this close to a building that it knows of.
const FROM_WALLS_M: i32 = 22;
/// So many of the best places take turns, so that nobody can wait at one.
const PLACES: usize = 4;
/// A mouth that is no further from the base than this is the one at home.
const AT_HOME_M: i32 = 70;
/// Whoever comes out of a mouth of somebody else this close to one of its buildings
/// is there at once.
const TOO_CLOSE_M: i32 = 75;
/// So many units go and tear that down.
const CLOSERS: usize = 3;

impl Now<'_> {
    /// The kind of mouth that its side digs, if it is to have any by now.
    fn mouth_kind(&self) -> Option<StructureKindId> {
        let from = self.numbers.tunnels_from_s;
        if from == 0 || self.world.tick() < from * crate::TICK_RATE as u32 {
            return None;
        }
        let kinds = self.world.side_of(self.me)?.builds().iter();
        let mut kinds = kinds.map(|&(kind, _)| kind);
        kinds.find(|&kind| self.is_tunnel(kind))
    }

    pub(super) fn is_tunnel(&self, kind: StructureKindId) -> bool {
        self.world.data().structure(kind).tunnel.0.is_some()
    }

    /// Whether it wants somebody who digs, and has nobody.
    pub(super) fn lacks_digger(&self) -> bool {
        let digs = |kind| self.world.data().unit(kind).digs_tunnels.0;
        self.mouth_kind().is_some() && self.count(digs) == 0
    }

    fn mouths(&self) -> impl Iterator<Item = &Structure> {
        self.mine().filter(|s| self.is_tunnel(s.kind))
    }

    fn mouth_at_home(&self) -> Option<&Structure> {
        let mut all = self.mouths();
        all.find(|s| (s.site.at - self.base).length() <= metres(AT_HOME_M))
    }

    /// The one from which it attacks.
    fn mouth_out_there(&self) -> Option<&Structure> {
        let reach = metres(self.numbers.tunnels_out_m + 2 * OR_M[1]);
        let mut all = self.mouths();
        all.find(|s| (s.site.at - self.target.at).length() <= reach)
    }

    /// Whether there is room, as far as it knows. These are the enemy's buildings
    /// that it has seen. Whoever digs finds out about the others.
    fn has_room(&self, found: &[Target], kind: StructureKindId, at: Vec2) -> bool {
        let site = Site::new(at, self.target.at);
        let is_unknown = |s: &&Structure| {
            let stands = s.finished || s.health > Fx::ZERO;
            stands && s.owner != self.me && found.iter().all(|known| known.id != s.id)
        };
        let mut unknown = self.world.structures().iter().filter(is_unknown);
        if unknown.any(|s| self.world.is_crowded(kind, site, s)) {
            return true;
        }
        let land = self.world.landscape();
        let (floor, obstacle) = self.world.look_at_site(&land, self.me, kind, site);
        floor.is_some() && !obstacle.is_some_and(|o| o.stays())
    }

    /// Whether somebody or something is where a mouth is to be, and stays there.
    fn is_taken(&self, site: StructureId) -> bool {
        let obstacle = self.world.obstacle_to_building(site);
        obstacle.is_some_and(|o| o.stays())
    }
}

impl Commander {
    /// Sends whoever digs to open the next mouth, or to go on with one.
    pub(super) fn tunnel(&mut self, now: &mut Now) {
        let Some(kind) = now.mouth_kind() else { return };
        let digger = now.own.iter().find(|u| u.digs_tunnels);
        let begun = now.mouths().find(|s| !s.finished).map(|s| s.id);
        let Some(digger) = digger else {
            // Nobody finishes it, so the supplies are of more use elsewhere.
            if let Some(structure) = begun {
                now.out.push(Action::AbandonStructure { structure });
            }
            return;
        };
        if let Some(structure) = begun.filter(|&site| now.is_taken(site)) {
            // It would wait there for ever. The next one will be somewhere else.
            now.out.push(Action::AbandonStructure { structure });
            return;
        }
        if !digger.idle {
            return;
        }
        let units = Vec::from([digger.id]);
        if let Some(structure) = begun {
            now.out.push(Action::ResumeBuilding {
                units,
                structure,
                queue: false,
            });
            return;
        }
        let price = (now.world.side_of(now.me)).and_then(|side| side.price_of(kind));
        let Some(price) = price.filter(|&price| price <= now.purse) else {
            return;
        };
        let place = if now.mouth_at_home().is_none() {
            let gathering = now.gathering();
            let mut places = AROUND_BASE_M
                .iter()
                .flat_map(|&out| around(now, gathering, out));
            places.find(|&at| now.has_room(&self.found, kind, at))
        } else if now.mouth_out_there().is_none() {
            self.way_in(now, kind)
        } else {
            None
        };
        let Some(place) = place else { return };
        self.mouths += 1;
        now.purse -= price;
        now.out.push(Action::Build {
            units,
            kind: now.world.data().structure(kind).name.clone(),
            at_cm: place.to_cm(),
            towards_cm: now.target.at.to_cm(),
            queue: false,
        });
    }

    /// Somewhere near the enemy's base, behind it if there is room.
    fn way_in(&self, now: &Now, kind: StructureKindId) -> Option<Vec2> {
        let ahead = (now.target.at - now.base).with_length(Fx::from_int(1));
        let is_quiet = |at: Vec2| {
            let near = |s: &Target| (s.at - at).length() <= metres(FROM_WALLS_M);
            now.enemies_at(at) == 0 && !self.is_guarded(now, at) && !self.found.iter().any(near)
        };
        let places = ROUND.iter().filter_map(|&[right, back]| {
            // Behind it is away from the own base.
            let way = ahead.right() * Fx::from_int(right) - ahead * Fx::from_int(back);
            let mut places = OR_M
                .iter()
                .map(|or| now.target.at + way.with_length(metres(now.numbers.tunnels_out_m + or)));
            places.find(|&at| now.has_room(&self.found, kind, at) && is_quiet(at))
        });
        let places: Vec<Vec2> = places.take(PLACES).collect();
        (!places.is_empty()).then(|| places[self.mouths % places.len()])
    }

    /// The mouth through which these can go to attack, and where they are then.
    pub(super) fn way_through(&self, now: &Now, units: &[UnitId]) -> Option<(StructureId, Vec2)> {
        let out = now.mouth_out_there().filter(|s| s.finished)?;
        let home = now.mouth_at_home().filter(|s| s.finished)?;
        let uses = |u: &Own| now.world.data().unit(u.kind).uses_tunnels.0;
        let is_nearer = |u: &Own| {
            let far = |s: &Structure| (s.site.at - u.at).length();
            far(home) < far(out)
        };
        let mut all = units.iter().filter_map(|&id| now.own(id));
        all.all(|u| uses(u) && is_nearer(u))
            .then_some((out.id, out.site.at))
    }

    /// Those who are near tear down a mouth of somebody else at its buildings.
    pub(super) fn close_mouths(&mut self, now: &mut Now) {
        let gone = |id: StructureId| self.found.iter().all(|known| known.id != id);
        let done: Vec<UnitId> = (self.errands.iter())
            .filter(|&(&id, errand)| match *errand {
                Errand::Close(mouth) => gone(mouth) || now.own(id).is_some_and(|u| u.idle),
                _ => false,
            })
            .map(|(&id, _)| id)
            .collect();
        for id in done {
            self.errands.remove(&id);
        }
        let is_close = |at: Vec2| {
            let mut own = now.mine().filter(|s| !now.is_tunnel(s.kind));
            own.any(|s| (s.site.at - at).length() <= metres(TOO_CLOSE_M))
        };
        let mouths = self.found.iter().filter(|known| now.is_tunnel(known.kind));
        let mouths: Vec<_> = mouths.filter(|known| is_close(known.at)).copied().collect();
        for mouth in mouths {
            let sent = self.errands.values();
            let sent = sent.filter(|e| **e == Errand::Close(mouth.id)).count();
            let mut free: Vec<&Own> = (now.own.iter())
                .filter(|u| self.is_free(u) && now.world.kind_can_raze(u.kind, mouth.kind))
                .collect();
            free.sort_by_key(|u| ((u.at - mouth.at).length(), u.id));
            let units = free.iter().map(|u| u.id);
            let units: Vec<UnitId> = units.take(CLOSERS.saturating_sub(sent)).collect();
            if units.is_empty() {
                continue;
            }
            self.errands
                .extend(units.iter().map(|&id| (id, Errand::Close(mouth.id))));
            now.raze(units, mouth.id, false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::PlayerId;
    use crate::data::GameData;
    use crate::testing::battle::spawn;
    use crate::testing::matches::*;
    use crate::world::World;
    use alloc::format;

    const PACK: &str = r#""main": "keep", "supplies": 60,"#;
    const DIGGERS: &str = r#""main": "keep", "supplies": 100,"#;

    /// The same, but nobody shoots: the bases are close together here.
    fn quiet_with(plan: &str) -> World {
        let mut w = begun_with(plan);
        w.declare_truce();
        w
    }

    /// A match in which the pack is played like this, and the diggers send nobody out.
    fn begun_with(plan: &str) -> World {
        let data = with_tunnels(&data_with(""));
        assert!(data.contains(PACK) && data.contains(DIGGERS));
        let data = data.replacen(
            PACK,
            &format!(r#"{PACK} "plan": {{ "wants": {{ "beasts": 1 }}, {plan} }},"#),
            1,
        );
        let idle = r#""plan": { "wants": { "squad": 1 }, "strikes_with": 99, "takers": 0 },"#;
        let data = data.replacen(DIGGERS, &format!("{DIGGERS} {idle}"), 1);
        let data = GameData::from_json(&data).unwrap();
        scenario().build(&data, 1).unwrap()
    }

    /// Lets one side play for so many seconds, or until `done`. All that it orders
    /// has to be possible.
    fn play(
        w: &mut World,
        player: PlayerId,
        commander: &mut Commander,
        s: u32,
        done: impl Fn(&World, &[Action]) -> bool,
    ) -> bool {
        for _ in 0..s {
            let orders = commander.orders(w);
            for action in &orders {
                let is_work =
                    matches!(action, Action::Build { .. } | Action::ResumeBuilding { .. });
                assert!(w.apply(player, action) || !is_work, "{action:?}");
            }
            if done(w, &orders) {
                return true;
            }
            seconds(w, 1);
        }
        false
    }

    fn holes(w: &World) -> Vec<&Structure> {
        let kind = w.data().find_structure("hole").unwrap();
        let all = w.structures().iter();
        all.filter(|s| s.kind == kind && s.finished).collect()
    }

    const DIGS: &str = r#""tunnels_from_s": 5, "tunnels_out_m": 40, "strikes_with": 99,
        "strikes_after_s": 9000, "takers": 0"#;

    #[test]
    fn it_opens_one_mouth_at_home_and_one_at_the_enemys_base() {
        let mut w = quiet_with(DIGS);
        let mut them = Commander::new(THEM);
        let two = |w: &World, _: &[Action]| holes(w).len() == 2;
        assert!(play(&mut w, THEM, &mut them, 150, two));
        let holes = holes(&w);
        let (own, other) = (w.camp(THEM).unwrap().base, w.camp(ME).unwrap().base);
        let away = |s: &Structure, from: Vec2| (s.site.at - from).length().to_cm() / 100;
        assert!(away(holes[0], own) < 60, "{}", away(holes[0], own));
        let out = away(holes[1], other);
        assert!((30..=50).contains(&out), "{out}");
        // And then it digs no more.
        play(&mut w, THEM, &mut them, 60, |_, _| false);
        assert_eq!(super::tests::holes(&w).len(), 2);
        assert_eq!(count(&w, THEM, "badger"), 1);
    }

    #[test]
    fn it_digs_nothing_if_the_plan_does_not_say_so() {
        let mut w = begun_with(r#""strikes_with": 99, "takers": 0"#);
        let mut them = Commander::new(THEM);
        play(&mut w, THEM, &mut them, 120, |_, _| false);
        assert_eq!((holes(&w).len(), count(&w, THEM, "badger")), (0, 0));
    }

    #[test]
    fn a_mouth_that_is_torn_down_is_dug_again_somewhere_else() {
        let mut w = quiet_with(DIGS);
        let mut them = Commander::new(THEM);
        let two = |w: &World, _: &[Action]| holes(w).len() == 2;
        assert!(play(&mut w, THEM, &mut them, 150, two));
        let (id, at) = (holes(&w)[1].id, holes(&w)[1].site.at);
        w.strike_structures(&[(id, 9_999)]);
        assert_eq!(holes(&w).len(), 1);
        assert!(play(&mut w, THEM, &mut them, 150, two));
        assert_ne!(holes(&w)[1].site.at, at);
    }

    /// All of them, and those that are not finished.
    fn planned(w: &World) -> Vec<&Structure> {
        let kind = w.data().find_structure("hole").unwrap();
        w.structures().iter().filter(|s| s.kind == kind).collect()
    }

    #[test]
    fn if_somebody_stands_where_it_digs_it_tries_another_place() {
        let mut w = quiet_with(DIGS);
        let mut them = Commander::new(THEM);
        assert!(play(&mut w, THEM, &mut them, 150, |w, _| planned(w).len() == 2));
        let at = planned(&w)[1].site.at;
        spawn(&mut w, 0, "squad", at.to_cm());
        let two = |w: &World, _: &[Action]| holes(w).len() == 2;
        assert!(play(&mut w, THEM, &mut them, 150, two));
        assert_ne!(holes(&w)[1].site.at, at);
    }

    #[test]
    fn it_does_not_know_of_buildings_that_it_has_not_seen() {
        let chosen = |hut: Option<[i32; 2]>| {
            let mut w = quiet_with(DIGS);
            w.raise_fog();
            if let Some(at) = hut {
                place(&mut w, ME, "hut", at);
            }
            let mut them = Commander::new(THEM);
            assert!(play(&mut w, THEM, &mut them, 150, |w, _| planned(w).len() == 2));
            let at = planned(&w)[1].site.at.to_cm();
            let two = |w: &World, _: &[Action]| holes(w).len() == 2;
            assert!(play(&mut w, THEM, &mut them, 250, two));
            (at, holes(&w)[1].site.at.to_cm())
        };
        let (at, open) = chosen(None);
        assert_eq!(at, open);
        // Its digger finds out when it is there, and goes somewhere else.
        let (again, open) = chosen(Some(at));
        assert_eq!(again, at);
        assert_ne!(open, at);
    }

    #[test]
    fn those_who_attack_go_through_and_gather_out_there() {
        let mut w = quiet_with(
            r#""tunnels_from_s": 5, "tunnels_out_m": 40, "strikes_with": 3, "strikes_from_s": 90,
                "takers": 0, "gathers_s": 5, "columns": 1"#,
        );
        let mut them = Commander::new(THEM);
        let enters =
            |_: &World, orders: &[Action]| orders.iter().any(|a| matches!(a, Action::Enter { .. }));
        assert!(play(&mut w, THEM, &mut them, 200, enters));
        let out = holes(&w)[1].site.at;
        let razes =
            |_: &World, orders: &[Action]| orders.iter().any(|a| matches!(a, Action::Raze { .. }));
        assert!(play(&mut w, THEM, &mut them, 60, razes));
        let party = &them.parties[0];
        let near = |id: &UnitId| {
            let mut all = w.entities().iter().filter(|e| e.unit == *id);
            all.all(|e| (e.pos - out).length() < metres(30))
        };
        assert!(party.units.iter().filter(|id| near(id)).count() * 2 >= party.units.len());
    }

    #[test]
    fn a_mouth_of_somebody_else_near_its_buildings_is_torn_down() {
        let closes = |at: [i32; 2]| {
            let mut w = begun_with(r#""takers": 0"#);
            for x in [5_400, 6_400, 7_400] {
                spawn(&mut w, 0, "squad", [x, 9_500]);
            }
            let mouth = place(&mut w, THEM, "hole", at);
            let mut me = Commander::new(ME);
            let gone = |w: &World, _: &[Action]| w.structures().iter().all(|s| s.id != mouth);
            play(&mut w, ME, &mut me, 60, gone)
        };
        assert!(closes([9_000, 9_000]));
        // One that is far away is nobody's business.
        assert!(!closes([6_400, 2_800]));
    }
}
