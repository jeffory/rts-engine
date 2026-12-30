//! Questions the page can ask. Answering one never changes anything.

use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Vec2};
use crate::smoke::Cloud;
use crate::structure::{Site, Structure};
use crate::terrain::Terrain;
use crate::trench::{LineKind, Section, lay_out, lay_out_laid, percent, percent_dug, whole_cm};
use crate::view::View;
use crate::world::{
    Entity, Firing, Load, Obstacle, Outcome, Readiness, Route, ThrowPlan, Verdict, World,
    way_towards,
};
use alloc::string::String;
use alloc::vec::Vec;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    /// Where units are going. See `write_routes`.
    Routes { units: Vec<UnitId> },
    /// All trenches that are unfinished or damaged. See `write_trench`.
    Trenches,
    /// What a trench along this line would be, as if it were one of them.
    TrenchPreview {
        player: PlayerId,
        line_cm: Vec<[i32; 2]>,
    },
    /// The same for a low wall, as far as the player may have one. Before that
    /// come the metres that they can still plan, and how many a side may have.
    WallPreview {
        player: PlayerId,
        line_cm: Vec<[i32; 2]>,
    },
    /// And for wire.
    WirePreview {
        player: PlayerId,
        line_cm: Vec<[i32; 2]>,
    },
    /// And for mines, with a section for each. The numbers before that are then how
    /// many of them, and not metres.
    MinePreview {
        player: PlayerId,
        line_cm: Vec<[i32; 2]>,
    },
    /// All mines that are known: x and z in centimetres, and whose it is.
    Mines,
    /// Everything that has been built or planned. See `write_structure`.
    Structures,
    /// How the battle stands. See `write_battle`. Nothing if it cannot be won.
    Battle,
    /// How much of what a unit digs, builds or repairs is done, in percent. Then 1
    /// if it was finished before, 2 more if the unit found it by itself, and 4 more
    /// if it is a vehicle. Then what the unit has to wait for, see
    /// `pack_obstacle`, and the kind of structure or vehicle, or -1. Nothing if it
    /// does none of that.
    Work { unit: UnitId },
    /// Whether a structure can be put here: 1 or 0, then the height of its
    /// floor in centimetres, and what is in the way. See `pack_obstacle`.
    SitePreview {
        player: PlayerId,
        kind: String,
        at_cm: [i32; 2],
        towards_cm: [i32; 2],
    },
    /// Where units of a player would take up position if they were sent
    /// somewhere: x and z in centimetres and the protection there in percent,
    /// or -1 for those who do not use cover, then the id of who would stand
    /// there. Then the way that a gun with an arc would be set up, as x and z in
    /// hundredths or twice 0, and whether it would rest on an edge. The rest is
    /// as in `Action::Move`.
    Places {
        player: PlayerId,
        units: Vec<UnitId>,
        to_cm: [i32; 2],
        #[serde(default)]
        towards_cm: Option<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// What the ground around a point is worth to a unit, or to someone who
    /// expects the enemy in the north. The first three numbers for each cell.
    Cover {
        unit: Option<UnitId>,
        at_cm: [i32; 2],
        reach: i32,
    },
    /// Every place that somebody keeps to or is making for: x, z and owner.
    Claims,
    /// Who aims at whom: x and z of both in centimetres, the owner of the first
    /// and how much of the fire the ground keeps off the second, in percent.
    LinesOfFire,
    /// How well units could hurt an enemy: 0 for not at all, 1 for a little and
    /// 2 for well. Then what there is to say about it: 1 if they have to go right
    /// up to the walls that it is behind, and 2 if they could from somewhere
    /// else, but would not go there. Last whether they would charge into the
    /// trench that it is in: 0 if this is not about one, or if they never do, 1
    /// if they are not strong enough now, and 2 if they are. Nothing if there is
    /// no such enemy.
    Harm { units: Vec<UnitId>, target: UnitId },
    /// What an order to fire at a place would come to for each unit that has a
    /// weapon for it. See `write_firing`. The rest is as in `Action::FireAt`.
    FireAt {
        player: PlayerId,
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        #[serde(default)]
        queue: bool,
    },
    /// The same for the places that units have been told to fire at.
    FiredAt { units: Vec<UnitId> },
    /// All smoke. See `write_cloud`.
    Smoke,
    /// What an order to throw something would come to. See `write_plan`. Nothing if
    /// none of these units has any. The rest is as in `Action::Smoke`.
    ThrowAt {
        what: Load,
        player: PlayerId,
        units: Vec<UnitId>,
        at_cm: [i32; 2],
        #[serde(default)]
        towards_cm: Option<[i32; 2]>,
        #[serde(default)]
        queue: bool,
    },
    /// For each of these units that has any: its number, the ticks until it can
    /// throw it again, and how many it waits in all.
    ThrowWaits { what: Load, units: Vec<UnitId> },
    /// Where a player's units fall back to: x and z of that place and of the one at
    /// their edge of the map, how big it is, and 1 if the player chose it, or 0.
    /// Then how many new people can still come to the edge. After that there is
    /// for each unit that waits there for some, or is wounded: its number, why
    /// nobody comes or 0, see `Kept`, how many it has and how many at full
    /// strength, 1 if the next one is a companion, or 0, how far that one is in
    /// percent, and in ticks from now, and the health of those that it has.
    /// Nothing if they cannot.
    Refuge { player: PlayerId },
    /// Where at least one of these units can get to: a bit for each cell of the
    /// ground, row by row, beginning with the lowest bit of each word.
    OpenTo { units: Vec<UnitId> },
}

/// Marks what is laid among the trenches.
fn mark(laid: Option<LineKind>) -> i32 {
    match laid {
        None => 0,
        Some(LineKind::LowWall) => 2,
        Some(LineKind::Wire) => 4,
        Some(LineKind::Mines) => 8,
    }
}

/// The largest reach of `Query::Cover`, in metres.
const MOST_REACH: i32 = 40;

/// With a `view` it contains only what that player can know. How the post stands
/// is not kept from anybody, and neither is what the next wave brings.
pub fn answer(world: &World, view: Option<&View>, query: &Query, out: &mut Vec<i32>) {
    out.clear();
    let owns = |unit: UnitId| view.is_none_or(|v| v.owns(world, unit));
    let sees = |e: &Entity| view.is_none_or(|v| v.sees(world, e));
    // Answers about the ground go by what the player knows, or they would give
    // away what nobody has seen.
    let known = view.filter(|_| world.has_fog());
    match query {
        Query::Routes { units } => {
            let units = units.iter().copied().filter(|&unit| owns(unit));
            write_routes(world, units, out);
        }
        Query::Trenches => write_trenches(world, view, out),
        Query::TrenchPreview { player, line_cm } => {
            let ground = known.map_or(world.terrain(), View::terrain);
            let sections = lay_out(ground, line_cm);
            write_preview(world, ground, *player, sections, out);
        }
        Query::WallPreview { player, line_cm }
        | Query::WirePreview { player, line_cm }
        | Query::MinePreview { player, line_cm } => {
            let kind = match query {
                Query::WirePreview { .. } => LineKind::Wire,
                Query::MinePreview { .. } => LineKind::Mines,
                _ => LineKind::LowWall,
            };
            let ground = known.map_or(world.terrain(), View::terrain);
            let left = world.laid_left_m(*player, kind, ground);
            out.extend([left, world.most_laid_m(kind)]);
            let sections = lay_out_laid(ground, kind, line_cm, left);
            write_preview(world, ground, *player, sections, out);
        }
        Query::Mines => write_mines(world, view, out),
        Query::Structures => write_structures(world, view, out),
        Query::Battle => write_battle(world, out),
        Query::Work { unit } => {
            let walls = known.map(|v| v.structures_in(world)).unwrap_or_default();
            let land = known.map_or(world.landscape(), |v| v.landscape(world, &walls));
            let work = world.work_done(*unit, land).filter(|_| owns(*unit));
            if let Some((percent, mending)) = work {
                let found = i32::from(world.has_gone_on(*unit));
                let waits = pack_obstacle(world.waits_for(*unit));
                let kind = world.builds(*unit, land).map(i32::from);
                let vehicle = world.repairs(*unit).map(i32::from);
                let what = i32::from(mending) | found << 1 | i32::from(vehicle.is_some()) << 2;
                out.extend([percent, what, waits, vehicle.or(kind).unwrap_or(-1)]);
            }
        }
        Query::SitePreview {
            player,
            kind,
            at_cm,
            towards_cm,
        } => {
            let at = Vec2::from_cm(*at_cm);
            let site = Site::new(at, Vec2::from_cm(*towards_cm));
            let kind = world.data().find_structure(kind);
            let walls = known.map(|v| v.structures_in(world)).unwrap_or_default();
            let land = known.map_or(world.landscape(), |v| v.landscape(world, &walls));
            let answer = kind.map(|kind| world.look_at_site(&land, *player, kind, site));
            let (floor, obstacle) = answer.unwrap_or_default();
            let fits = floor.is_some() && !obstacle.is_some_and(|o| o.stays());
            let floor = floor.unwrap_or_else(|| land.ground_cm(at));
            out.extend([i32::from(fits), floor, pack_obstacle(obstacle)]);
        }
        Query::Places {
            player,
            units,
            to_cm,
            towards_cm,
            queue,
        } => {
            let (to, facing) = (Vec2::from_cm(*to_cm), way_towards(*to_cm, *towards_cm));
            for place in world.preview_move(*player, units, to, facing, *queue) {
                out.extend(place.at.to_cm());
                out.extend([place.protection.unwrap_or(-1), place.who.0 as i32]);
                out.extend(place.gun.unwrap_or(Vec2::ZERO).to_cm());
                out.push(place.rests.into());
            }
        }
        Query::Cover { unit, at_cm, reach } => {
            let (reach, unit) = ((*reach).clamp(0, MOST_REACH), unit.filter(|&u| owns(u)));
            for (at, protection) in world.cover_around(unit, Vec2::from_cm(*at_cm), reach) {
                out.extend(at.to_cm());
                out.push(protection);
            }
        }
        Query::Claims => {
            for e in world.entities().iter().filter(|e| sees(e)) {
                let owner = world.units()[usize::from(e.unit.0)].owner;
                let at = e.place().unwrap_or(e.pos);
                out.extend(at.to_cm());
                out.push(i32::from(owner.0));
            }
        }
        Query::LinesOfFire => {
            for (from, to, protection) in world.lines_of_fire() {
                if sees(from) && sees(to) {
                    let owner = world.units()[usize::from(from.unit.0)].owner;
                    out.extend(from.pos.to_cm());
                    out.extend(to.pos.to_cm());
                    out.extend([i32::from(owner.0), protection]);
                }
            }
        }
        Query::Harm { units, target } => {
            let seen = view.is_none_or(|v| world.sees_unit(v.player(), *target));
            let harm = seen.then(|| world.harm_ahead(units, *target)).flatten();
            if let Some((harm, catch)) = harm {
                let charge = match world.would_charge(units, *target) {
                    None => 0,
                    Some(false) => 1,
                    Some(true) => 2,
                };
                out.extend([harm as i32, catch as i32, charge]);
            }
        }
        Query::FireAt {
            player,
            units,
            at_cm,
            queue,
        } => {
            let walls = known.map(|v| v.structures()).unwrap_or_default();
            let land = known.map_or(world.landscape(), |v| v.landscape(world, &walls));
            let at = Vec2::from_cm(*at_cm);
            let units: Vec<_> = units.iter().copied().filter(|&unit| owns(unit)).collect();
            for firing in world.preview_fire(land, *player, &units, at, *queue) {
                write_firing(&firing, out);
            }
        }
        Query::FiredAt { units } => {
            let walls = known.map(|v| v.structures()).unwrap_or_default();
            let land = known.map_or(world.landscape(), |v| v.landscape(world, &walls));
            let units = units.iter().copied().filter(|&unit| owns(unit));
            for firing in world.fired_at(land, units) {
                write_firing(&firing, out);
            }
        }
        Query::Smoke => match view {
            Some(view) => {
                let player = view.player();
                for cloud in view.clouds(world) {
                    write_cloud(world, cloud, cloud.owner == player, out);
                }
            }
            None => world
                .clouds()
                .for_each(|c| write_cloud(world, c, true, out)),
        },
        Query::ThrowAt {
            what,
            player,
            units,
            at_cm,
            towards_cm,
            queue,
        } => {
            let units: Vec<_> = units.iter().copied().filter(|&unit| owns(unit)).collect();
            let (at, way) = (Vec2::from_cm(*at_cm), way_towards(*at_cm, *towards_cm));
            let walls = known.map(|v| v.structures());
            let walls = walls.as_deref().unwrap_or(world.structures());
            let plan = world.preview_throw(*what, *player, &units, at, way, *queue, walls);
            if let Some(plan) = plan {
                write_plan(&plan, out);
            }
        }
        Query::ThrowWaits { what, units } => {
            let units = units.iter().copied().filter(|&unit| owns(unit));
            for (unit, ticks, all) in world.throw_waits(*what, units) {
                out.extend([i32::from(unit.0), ticks as i32, all as i32]);
            }
        }
        Query::Refuge { player } => {
            let own = view.is_none_or(|v| v.player() == *player);
            if let Some(refuge) = world.refuge(*player).filter(|_| own) {
                out.extend(refuge.at.to_cm());
                out.extend(refuge.edge.to_cm());
                let left = world.can_still_come(*player) as i32;
                out.extend([refuge.radius.to_cm(), refuge.chosen.into(), left]);
                for one in world.tended(*player) {
                    out.extend([
                        i32::from(one.unit.0),
                        one.kept.map_or(0, |why| why as i32),
                        one.has as i32,
                        one.full as i32,
                        one.companion.into(),
                        one.percent as i32,
                        one.ticks as i32,
                        one.health,
                    ]);
                }
            }
        }
        Query::OpenTo { units } => {
            let open = match known {
                Some(view) => world.open_on(view.ways(), units),
                None => world.open_to(units),
            };
            out.extend(open.iter().map(|&cells| cells as i32));
        }
    }
}

pub(crate) fn write_structures(world: &World, view: Option<&View>, out: &mut Vec<i32>) {
    match view {
        Some(view) => view.write_structures(world, out),
        None => {
            let all = world.structures().iter();
            out.extend(all.flat_map(|s| write_structure(world, s)));
        }
    }
}

fn write_preview(
    world: &World,
    ground: &Terrain,
    player: PlayerId,
    mut sections: Vec<Section>,
    out: &mut Vec<i32>,
) {
    world.heed_mines(player, &mut sections);
    let laid = sections.first().and_then(Section::laid);
    let head = [-1, -1, mark(laid), percent_dug(ground, &sections)];
    let all = sections.iter().zip(world.look_at_line(player, &sections));
    let all = all.map(|(s, obstacle)| (s, s.to_dig_cm(ground), obstacle));
    write_trench(head, all, out);
}

/// Plans are only known to those who made them, and the damage to a finished
/// trench to those who have seen it. Of such a one a player gets nothing else.
pub(crate) fn write_trenches(world: &World, view: Option<&View>, out: &mut Vec<i32>) {
    // Something can be on the line that nobody has seen.
    let known = view.filter(|_| world.has_fog());
    let terrain = known.map_or(world.terrain(), View::terrain);
    for plan in world.all_trenches() {
        let own = view.is_none_or(|v| plan.owner == Some(v.player()));
        let sections = plan.sections.iter().enumerate();
        let (dug, sections): (i32, Vec<_>) = match view.filter(|_| plan.finished) {
            Some(view) => {
                let damage = |k| view.damage(plan.id, k);
                let all = sections.clone().filter(|(_, s)| s.valid);
                let broken = sections.filter(|&(k, _)| damage(k) > 0);
                (
                    percent(all.map(|(k, _)| damage(k)), whole_cm(&plan.sections)),
                    broken.map(|(k, s)| (k, s, Some(damage(k)))).collect(),
                )
            }
            None if own && (!plan.finished || plan.needs_work(terrain)) => (
                percent_dug(terrain, &plan.sections),
                sections
                    .map(|(k, s)| (k, s, s.to_dig_cm(terrain)))
                    .collect(),
            ),
            None => continue,
        };
        if sections.is_empty() {
            continue;
        }
        let owner = plan.owner.filter(|_| own);
        let owner = owner.map_or(-1, |player| i32::from(player.0));
        let state = i32::from(plan.finished) | mark(plan.laid());
        let head = [i32::from(plan.id.0), owner, state, dug];
        let obstacles = world.obstacles_to_digging(plan.id);
        let obstacle = |k: usize| obstacles.get(k).copied().flatten().filter(|_| own);
        let sections = sections.into_iter();
        let sections = sections.map(|(k, s, to_dig)| (s, to_dig, obstacle(k)));
        write_trench(head, sections, out);
    }
}

/// Of a mine that nobody on their side has found, a player gets nothing.
pub(crate) fn write_mines(world: &World, view: Option<&View>, out: &mut Vec<i32>) {
    for mine in world.mines(view.map(View::player)) {
        out.extend(mine.at.to_cm());
        out.push(i32::from(mine.owner.0));
    }
}

/// 0 if there is none. Otherwise 1 if it is going to leave, 2 if it is one of
/// their own who has nowhere to go, 3 for an enemy and 4 for a wreck, and from
/// bit 3 on the kind of unit, counted from 1.
fn pack_obstacle(obstacle: Option<Obstacle>) -> i32 {
    let (why, kind) = match obstacle {
        None => return 0,
        Some(Obstacle::Leaves(kind)) => (1, Some(kind)),
        Some(Obstacle::Stuck(kind)) => (2, Some(kind)),
        Some(Obstacle::Enemy(kind)) => (3, Some(kind)),
        Some(Obstacle::Wreck) => (4, None),
    };
    why | kind.map_or(0, |kind| i32::from(kind) + 1) << 3
}

/// The unit, whether it fires at the place: 0 if it does, 1 if it does but
/// something stops the shells on the way, 2 if not while its own side is in
/// danger, 3 if that is too close, 4 if it is too far and 5 if something right in
/// front of it is in the way. Then the kind of unit that is in danger or -1,
/// and 1 if other orders come first. Then in centimetres where it fires from, x
/// and z, the middle of where the shells land, x and z, how far from there they
/// land at most, and how far from there they do harm. Last what they do to the
/// walls that stand there: -1 if there are none, 0 for nothing, 1 for a little
/// and 2 for a lot.
fn write_firing(firing: &Firing, out: &mut Vec<i32>) {
    let (verdict, kind) = match firing.verdict {
        Verdict::Fires => (0, None),
        Verdict::FallsShort => (1, None),
        Verdict::OwnSide(kind) => (2, Some(kind)),
        Verdict::TooClose => (3, None),
        Verdict::TooFar => (4, None),
        Verdict::Blocked => (5, None),
    };
    out.extend([i32::from(firing.unit.0), verdict]);
    out.push(kind.map_or(-1, i32::from));
    out.push(i32::from(firing.queued));
    out.extend(firing.from.to_cm());
    out.extend(firing.landing.at.to_cm());
    out.extend([firing.landing.spread, firing.landing.danger].map(Fx::to_cm));
    out.push(firing.walls.map_or(-1, |effect| effect as i32));
}

/// X and z in centimetres, the radius that it spreads to and the one it has, and
/// 1 if it is the player's own. Then the ticks until it lands and until nothing
/// is left of it, and the unit that lays it. Of the smoke of others nobody knows
/// who that was or how long it is going to last, so both are -1.
fn write_cloud(world: &World, cloud: &Cloud, own: bool, out: &mut Vec<i32>) {
    let now = world.tick();
    out.extend(cloud.at_cm);
    out.extend([cloud.wide_cm, cloud.radius_cm(now), own.into()]);
    out.push(cloud.from.saturating_sub(now) as i32);
    let (left, by) = ((cloud.until - now) as i32, i32::from(cloud.by.0.0));
    out.extend(if own { [left, by] } else { [-1, -1] });
}

/// The unit that would throw it, and whether it can: 0 if so, 1 if it has to wait,
/// 2 if it has to stand still first, 3 if it is too far away, 4 if nobody of it
/// has a hand free, 5 if it would hurt their own side and 6 if walls are in the
/// way. If nobody can, it is whoever could soonest. Then the ticks that it has to
/// wait, which are 0 if it is going to throw some elsewhere first. Then in
/// centimetres where it does that from, x and z, and how far away from there it
/// can. Last x, z and radius of each cloud, or of the blast.
fn write_plan(plan: &ThrowPlan, out: &mut Vec<i32>) {
    let (readiness, ticks) = match plan.readiness {
        Readiness::Ready => (0, 0),
        Readiness::Waits(ticks) => (1, ticks),
        Readiness::Moves => (2, 0),
        Readiness::TooFar => (3, 0),
        Readiness::Busy => (4, 0),
        Readiness::OwnSide => (5, 0),
        Readiness::Walls => (6, 0),
    };
    out.extend([i32::from(plan.unit.0), readiness, ticks as i32]);
    out.extend(plan.from.to_cm());
    out.push(plan.reach.to_cm());
    out.extend(plan.places.iter().flatten());
}

/// 0 while it goes on, 1 if it is won and 2 if it is lost, how much of the time
/// the enemy needs at the post it has had, in percent, and whether it is there:
/// 0 if not, 1 if some of ours are too and 2 if it is alone. Then how many waves
/// there are in all and how many are still to come, the ticks until each of
/// those, and the kind and the number of each sort of unit in the next one.
fn write_battle(world: &World, out: &mut Vec<i32>) {
    let Some(battle) = world.battle() else { return };
    out.push(match battle.outcome {
        None => 0,
        Some(Outcome::Won) => 1,
        Some(Outcome::Lost) => 2,
    });
    out.push((battle.overrun * 100 / battle.limit.max(1)) as i32);
    out.push(match world.at_the_post(battle) {
        (_, 0) => 0,
        (0, _) => 2,
        _ => 1,
    });
    out.push(battle.waves as i32);
    let Some(coming) = world.coming() else {
        out.push(0);
        return;
    };
    out.extend([coming.waves as i32, coming.ticks as i32]);
    out.extend(coming.later.iter().map(|&ticks| ticks as i32));
    for (kind, count) in coming.units {
        out.extend([i32::from(kind), count as i32]);
    }
}

/// See `write_structure`.
pub const STRUCTURE_WORDS: usize = 13;
/// Where the height of the floor is among them.
pub const FLOOR_WORD: usize = 6;

/// Its id, owner and kind, x and z in centimetres, the way it faces as
/// x | z << 16 where 1 is 16384, the height of its floor in centimetres, its
/// health in percent, 1 if it is finished, the unit inside or -1, how many
/// people of that are inside, what keeps people from building it, and whose unit is
/// inside or -1.
pub fn write_structure(world: &World, structure: &Structure) -> [i32; STRUCTURE_WORDS] {
    let kind = world.data().structure(structure.kind);
    let Site { at, facing } = structure.site;
    let inside = |e: &&Entity| {
        let guest = e.is_companion() || e.is_raider() || e.is_below();
        !guest && e.berth.is_some_and(|b| b.structure == structure.id)
    };
    let owner_of = |unit: UnitId| world.units()[usize::from(unit.0)].owner;
    let [x, z] = at.to_cm();
    [
        i32::from(structure.id.0),
        i32::from(structure.owner.0),
        i32::from(structure.kind),
        x,
        z,
        ((facing.x.raw() / 4) & 0xffff) | ((facing.z.raw() / 4) << 16),
        structure.floor_cm,
        kind.percent(structure.health),
        i32::from(structure.finished),
        structure.garrison.map_or(-1, |unit| i32::from(unit.0)),
        world.entities().iter().filter(inside).count() as i32,
        pack_obstacle(world.obstacle_to_building(structure.id)),
        (structure.garrison).map_or(-1, |unit| i32::from(owner_of(unit).0)),
    ]
}

/// Per unit: its id, the number of points on its way, of places its members are
/// making for, of units it was told to attack and of points between which it goes
/// back and forth, and the unit that it guards or -1. Then x and z of each of
/// these points and places in centimetres, those of the way first and those of
/// the patrol last. Then for each unit to attack its id, and at which point of
/// the way it opens fire at them, or -1.
fn write_routes(world: &World, units: impl Iterator<Item = UnitId>, out: &mut Vec<i32>) {
    let known = |id: &UnitId| usize::from(id.0) < world.units().len();
    for id in units.filter(known) {
        let Route {
            way,
            places,
            targets,
            stops,
            ward,
        } = world.route_ahead(id);
        out.push(i32::from(id.0));
        let counts = [way.len(), places.len(), targets.len(), stops.len()];
        out.extend(counts.map(|count| count as i32));
        out.push(ward.map_or(-1, |ward| i32::from(ward.0)));
        let points = way.iter().chain(&places).chain(&stops);
        out.extend(points.flat_map(|p| p.to_cm()));
        for target in targets {
            let from = target.from.map_or(-1, |point| point as i32);
            out.extend([i32::from(target.unit.0), from]);
        }
    }
}

/// Its id, its owner or -1, 1 if it was finished once with 2 more for a low wall and
/// 4 for wire, how much of it is dug in percent, the number of sections, then five
/// words for each: x and z in centimetres, the way it runs as x | z << 16 where
/// 1 is 16384, how far it still has to go down, or up, in centimetres, which is
/// -1 where nothing can be dug, and what is in the way.
fn write_trench<'a>(
    head: [i32; 4],
    sections: impl ExactSizeIterator<Item = (&'a Section, Option<i32>, Option<Obstacle>)>,
    out: &mut Vec<i32>,
) {
    out.extend(head);
    out.push(sections.len() as i32);
    for (section, to_dig, obstacle) in sections {
        out.extend(section.at.to_cm());
        let (x, z) = (section.along.x.raw() / 4, section.along.z.raw() / 4);
        out.push((x & 0xffff) | (z << 16));
        out.extend([to_dig.unwrap_or(-1), pack_obstacle(obstacle)]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Action;
    use crate::data::GameData;
    use crate::hash::Added;
    use crate::terrain::{TRENCH_DEPTH_CM, Terrain};
    use crate::testing::DATA;
    use crate::testing::battle::*;
    use crate::world::{Arrival, Event, HoldDef};
    use alloc::format;

    #[test]
    fn the_battle_is_reported_with_all_waves_to_come() {
        let ask = |w: &World| {
            let mut out = Vec::new();
            answer(w, None, &Query::Battle, &mut out);
            out
        };
        let mut w = field();
        assert!(ask(&w).is_empty());
        spawn(&mut w, 0, "squad", [6_000, 9_000]);
        let [squad, tank] = ["squad", "tank"].map(|k| w.data().find_unit(k).unwrap());
        let arrival = |tick, wave, kind| Arrival {
            tick,
            wave,
            owner: PlayerId(1),
            kind,
            at: Vec2::from_cm([6_000, 2_000]),
            fought: Added(None),
        };
        let waves = [(50, 0, squad), (90, 1, tank), (90, 1, tank)];
        w.expect(
            waves
                .map(|(tick, wave, kind)| arrival(tick, wave, kind))
                .into(),
        );
        w.begin_battle(&HoldDef {
            player: PlayerId(0),
            at_cm: [6_000, 9_000],
            radius_cm: 1_000,
            seconds: 10,
        });
        run(&mut w, 30);
        assert_eq!(ask(&w), [0, 0, 0, 2, 2, 20, 60, i32::from(squad), 1]);
        run(&mut w, 30);
        assert_eq!(ask(&w), [0, 0, 0, 2, 1, 30, i32::from(tank), 2]);
        run(&mut w, 31);
        assert_eq!(ask(&w), [0, 0, 0, 2, 0]);
        w.kill(UnitId(0));
        run(&mut w, 1);
        assert_eq!(ask(&w)[0], 2);
    }

    #[test]
    fn the_battle_says_whose_the_post_is() {
        let mut w = field();
        w.declare_truce();
        let mine = spawn(&mut w, 0, "squad", [6_000, 9_000]);
        w.begin_battle(&HoldDef {
            player: PlayerId(0),
            at_cm: [6_000, 9_000],
            radius_cm: 1_000,
            seconds: 60,
        });
        let post = |w: &World| {
            let mut out = Vec::new();
            answer(w, None, &Query::Battle, &mut out);
            out[2]
        };
        run(&mut w, 1);
        assert_eq!(post(&w), 0);
        spawn(&mut w, 1, "squad", [6_300, 9_000]);
        assert_eq!(post(&w), 1);
        go(&mut w, 0, mine, [6_000, 3_000], false);
        run(&mut w, 300);
        assert_eq!(post(&w), 2);
    }

    /// Each unit's answer to being asked about firing at a place.
    fn aimed(w: &World, units: &[UnitId], at_cm: [i32; 2], queue: bool) -> Vec<Vec<i32>> {
        let query = Query::FireAt {
            player: PlayerId(0),
            units: units.into(),
            at_cm,
            queue,
        };
        let mut out = Vec::new();
        answer(w, None, &query, &mut out);
        out.chunks(11).map(Vec::from).collect()
    }

    #[test]
    fn firing_at_a_place_is_answered_for_each_unit_that_can() {
        let mut w = field();
        let units = [
            spawn(&mut w, 0, "mortars", [6_000, 1_000]),
            spawn(&mut w, 0, "squad", [2_000, 6_000]),
            spawn(&mut w, 0, "tank", [6_000, 6_000]),
        ];
        let [gun, tank] = [0, 6].map(|e: usize| w.entities()[e].pos.to_cm());
        // Half way to full range, half of the 4 m of scatter are left.
        let at = [gun[0], gun[1] + 5_000];
        let mortar = [0, 3, -1, 0, gun[0], gun[1], at[0], at[1], 200, 600, -1];
        let answers = aimed(&w, &units, at, false);
        assert_eq!(answers.len(), 2);
        // The tank stands there itself.
        let own = i32::from(w.data().find_unit("tank").unwrap());
        assert_eq!(answers[0][..3], [0, 2, own]);
        assert_eq!(answers[0][3..], mortar[3..]);
        assert_eq!(answers[1][..3], [2, 3, -1]);

        let at = [6_000, 11_500];
        let answers = aimed(&w, &units, at, false);
        assert_eq!(answers[0][1], 4, "too far for the mortar");
        assert_eq!(
            answers[1],
            [2, 0, -1, 0, tank[0], tank[1], at[0], at[1], 250, 550, -1]
        );
        // After going closer it could.
        go(&mut w, 0, units[0], [6_000, 4_000], false);
        let answers = aimed(&w, &units, at, true);
        assert_eq!((answers[0][1], answers[0][3]), (0, 1));
        let from = Vec2::from_cm([answers[0][4], answers[0][5]]);
        assert!((from - Vec2::from_cm([6_000, 4_000])).length() < Fx::from_int(2));
        assert_eq!(answers[1][3], 0);
    }

    #[test]
    fn walls_and_whatever_stops_a_shell_are_in_the_answer() {
        let mut w = field();
        hut(&mut w, [6_000, 6_000]);
        let units = [
            spawn(&mut w, 0, "mortars", [2_000, 2_000]),
            spawn(&mut w, 0, "tank", [2_000, 6_000]),
        ];
        let answers = aimed(&w, &units, [6_000, 6_000], false);
        // Mortars do nothing to it, and the tank hits the wall towards it.
        assert_eq!((answers[0][1], answers[0][10]), (0, 0));
        assert_eq!((answers[1][1], answers[1][10]), (0, 2));
        assert!((5_620..=5_625).contains(&answers[1][6]), "{answers:?}");
        assert_eq!(answers[1][7], 6_000);
        let behind = aimed(&w, &units, [6_800, 6_000], false);
        assert_eq!((behind[0][1], behind[1][1]), (0, 1));
        assert!(behind[1][6] < 5_700, "{behind:?}");
    }

    #[test]
    fn no_shell_lands_outside_of_the_area_that_was_shown() {
        for (kind, at) in [
            ("mortars", [6_000, 10_900]),
            ("tank", [6_000, 6_500]),
            // A trench, where most of them hit the bank.
            ("tank", [6_000, 5_050]),
            // The side of a hut, which many go past.
            ("tank", [9_250, 1_600]),
        ] {
            let mut ground = Terrain::flat(128);
            ground.dig_trench(&[[4_000, 5_050], [8_000, 5_050]]);
            let mut w = World::new(GameData::from_json(DATA).unwrap(), ground, 1);
            hut(&mut w, [9_000, 1_500]);
            let unit = spawn(&mut w, 0, kind, [6_000, 1_500]);
            assert!(fire_at(&mut w, unit, at, false));
            let (mut shells, mut furthest, mut spread) = (0, 0, 0);
            while shells < 60 {
                // Until the hut falls down, its wall is in the way.
                let answer = &aimed(&w, &[unit], at, false)[0];
                let middle = Vec2::from_cm([answer[6], answer[7]]);
                spread = answer[8];
                assert_eq!(answer[9], spread + if kind == "tank" { 300 } else { 400 });
                w.step();
                for event in w.events() {
                    if let Event::Blast { at, .. } = event {
                        shells += 1;
                        furthest = furthest.max((*at - middle).length().to_cm());
                    }
                }
            }
            assert!(furthest <= spread + 1, "{kind}: {furthest} of {spread}");
            assert!(furthest * 3 > spread * 2, "{kind}: {furthest} of {spread}");
        }
    }

    #[test]
    fn places_that_are_fired_at_are_listed_with_what_keeps_them_from_it() {
        let mut w = field();
        let mortars = spawn(&mut w, 0, "mortars", [6_000, 1_000]);
        let ask = |w: &World| {
            let mut out = Vec::new();
            let units = alloc::vec![mortars, UnitId(9)];
            answer(w, None, &Query::FiredAt { units }, &mut out);
            out.chunks(11).map(Vec::from).collect::<Vec<_>>()
        };
        assert!(ask(&w).is_empty());
        assert!(fire_at(&mut w, mortars, [6_000, 6_000], false));
        assert!(fire_at(&mut w, mortars, [6_000, 8_000], true));
        let told = ask(&w);
        assert_eq!([told[0][1], told[0][3], told[1][3]], [0, 0, 1]);
        assert_eq!([told[0][7], told[1][7]], [6_000, 8_000]);
        spawn(&mut w, 0, "squad", [6_000, 6_300]);
        let kind = i32::from(w.data().find_unit("squad").unwrap());
        assert_eq!(ask(&w)[0][1..3], [2, kind]);
        assert_eq!(ask(&w)[1][1..3], [0, -1]);
    }

    #[test]
    fn smoke_is_answered_with_whoever_lays_it_and_where_it_stands() {
        let mut w = field();
        let units = [
            spawn(&mut w, 0, "squad", [6_000, 6_000]),
            spawn(&mut w, 0, "gunners", [7_000, 6_000]),
            spawn(&mut w, 1, "squad", [6_000, 4_500]),
        ];
        let ask = |w: &World, units: &[UnitId], towards_cm: Option<[i32; 2]>| {
            let query = Query::ThrowAt {
                what: Load::Smoke,
                player: PlayerId(0),
                units: units.into(),
                at_cm: [6_000, 4_000],
                towards_cm,
                queue: false,
            };
            let mut out = Vec::new();
            answer(w, None, &query, &mut out);
            out
        };
        assert!(ask(&w, &units[1..], None).is_empty());
        let east = Some([9_000, 4_000]);
        let told = ask(&w, &units, east);
        let near = |i: usize, to: i32| (told[i] - to).abs() < 100;
        assert_eq!([told[0], told[1], told[2], told[5]], [0, 0, 0, 3_000]);
        assert!(near(3, 6_000) && near(4, 6_000), "{told:?}");
        assert_eq!(told[6..], [6_000, 4_300, 450, 6_000, 3_700, 450]);
        assert!(smoke(&mut w, &units, [6_000, 4_000], false));
        run(&mut w, 100);
        assert_eq!(ask(&w, &units, east)[..3], [0, 1, 1_100]);
        assert_eq!(ask(&w, &units, east)[6..], told[6..]);
        let mut out = Vec::new();
        let units = units.into();
        let what = Load::Smoke;
        answer(&w, None, &Query::ThrowWaits { what, units }, &mut out);
        assert_eq!(out, [0, 1_100, 1_200, 2, 0, 1_200]);
    }

    #[test]
    fn work_is_reported_as_far_as_it_has_come() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "sappers", [2_000, 2_600]);
        let ask = |w: &World| {
            let mut out = Vec::new();
            answer(w, None, &Query::Work { unit }, &mut out);
            out
        };
        assert!(ask(&w).is_empty());
        let units = alloc::vec![unit];
        let line_cm = alloc::vec![[2_000, 3_050], [2_600, 3_050]];
        let queue = false;
        w.apply(
            PlayerId(0),
            &Action::Dig {
                units: units.clone(),
                line_cm,
                queue,
            },
        );
        assert_eq!(ask(&w), [0, 0, 0, -1]);
        run(&mut w, 60);
        let dug = percent_dug(w.terrain(), &w.trenches()[0].sections);
        assert!(dug > 0 && ask(&w) == [dug, 0, 0, -1]);
        let build = Action::Build {
            units,
            kind: "hut".into(),
            at_cm: [6_000, 6_000],
            towards_cm: [6_000, 0],
            queue,
        };
        w.apply(PlayerId(0), &build);
        until(&mut w, 800, |w| w.structures()[0].health > Fx::from_int(20));
        let built = &w.structures()[0];
        let percent = w.data().structure(built.kind).percent(built.health);
        let kind = i32::from(built.kind);
        assert!(percent > 0 && ask(&w) == [percent, 0, 0, kind]);
        assert!(ask(&field()).is_empty(), "nobody has this number");
    }

    #[test]
    fn a_low_wall_is_reported_like_a_trench_that_goes_up() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "sappers", [3_000, 3_600]);
        let ask = |w: &World, query: &Query| {
            let mut out = Vec::new();
            answer(w, None, query, &mut out);
            out
        };
        let line_cm = alloc::vec![[2_000, 3_050], [2_600, 3_050]];
        let preview = Query::WallPreview {
            player: PlayerId(0),
            line_cm: line_cm.clone(),
        };
        let words = ask(&w, &preview);
        assert_eq!(
            words[..2],
            [60, 60],
            "what is left, and what a side may have"
        );
        assert_eq!(words[2..7], [-1, -1, 2, 0, 6]);
        assert_eq!(words[7..12], [2_050, 3_050, 1 << 14, 90, 0]);
        let lay = Action::LayWall {
            units: alloc::vec![unit],
            line_cm,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &lay));
        assert_eq!(ask(&w, &preview)[0], 54);
        assert_eq!(ask(&w, &Query::Trenches)[..5], [0, 0, 2, 0, 6]);
        until(&mut w, 200, |w| w.terrain().height_cm(23, 30) == 30);
        let percent = percent_dug(w.terrain(), &w.trenches()[0].sections);
        let words = ask(&w, &Query::Trenches);
        assert!((1..100).contains(&percent) && words[3] == percent);
        assert_eq!(words[5 + 3 * 5 + 3], 60);
        assert_eq!(ask(&w, &Query::Work { unit }), [percent, 0, 0, -1]);
        until(&mut w, 600, |w| w.unit_is_idle(unit));
        assert!(ask(&w, &Query::Trenches).is_empty());
        w.allow_sandbox();
        let blast = Action::Explode {
            at_cm: [2_250, 3_050],
            radius_cm: 180,
            depth_cm: 55,
        };
        assert!(w.apply(PlayerId(0), &blast));
        assert_eq!(
            ask(&w, &Query::Trenches)[2],
            3,
            "finished, a wall, and damaged"
        );
    }

    #[test]
    fn wire_is_reported_in_the_same_way_with_a_mark_of_its_own() {
        let mut w = field();
        let unit = spawn(&mut w, 0, "sappers", [3_000, 3_600]);
        let ask = |w: &World, query: &Query| {
            let mut out = Vec::new();
            answer(w, None, query, &mut out);
            out
        };
        let line_cm = alloc::vec![[2_000, 3_000], [2_600, 3_000]];
        let preview = Query::WirePreview {
            player: PlayerId(0),
            line_cm: line_cm.clone(),
        };
        let words = ask(&w, &preview);
        assert_eq!(words[..7], [40, 40, -1, -1, 4, 0, 6]);
        assert_eq!(words[7..12], [2_050, 3_000, 1 << 14, 60, 0]);
        let lay = Action::LayWire {
            units: alloc::vec![unit],
            line_cm,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &lay));
        assert_eq!(ask(&w, &preview)[0], 34);
        assert_eq!(ask(&w, &Query::Trenches)[..5], [0, 0, 4, 0, 6]);
        until(&mut w, 600, |w| w.unit_is_idle(unit));
        assert!(ask(&w, &Query::Trenches).is_empty());
    }

    #[test]
    fn work_that_they_found_by_themselves_is_marked() {
        let mut w = field();
        let other = spawn(&mut w, 0, "sappers", [1_000, 12_000]);
        let unit = spawn(&mut w, 0, "sappers", [4_000, 5_000]);
        for (by, x) in [(other, 6_000), (unit, 4_000)] {
            let build = Action::Build {
                units: alloc::vec![by],
                kind: "hut".into(),
                at_cm: [x, 4_000],
                towards_cm: [x, 0],
                queue: false,
            };
            assert!(w.apply(PlayerId(0), &build));
        }
        let units = alloc::vec![other];
        w.apply(PlayerId(0), &Action::Stop { units });
        let marks = |w: &World| {
            let mut out = Vec::new();
            answer(w, None, &Query::Work { unit }, &mut out);
            out.get(1).copied()
        };
        until(&mut w, 600, |w| w.structures()[1].finished);
        assert_eq!(marks(&w), None);
        until(&mut w, 60, |w| marks(w) == Some(2));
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
                    attack: false,
                    towards_cm: None,
                    together: false,
                },
            );
        }
        world.step();
        let mut out = Vec::new();
        let units = alloc::vec![id, UnitId(99)];
        answer(&world, None, &Query::Routes { units }, &mut out);

        let (points, places) = (out[1] as usize, out[2] as usize);
        assert_eq!((out[0], places, out[3]), (0, 4, 0));
        assert_eq!(out.len(), 6 + 2 * (points + places), "nothing for unit 99");
        let route: Vec<&[i32]> = out[6..6 + 2 * points].chunks(2).collect();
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

    #[test]
    fn a_route_says_whom_it_is_to_attack() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_000, 11_000]);
        let enemies = [2_000, 9_000].map(|x| spawn(&mut w, 1, "squad", [x, 2_000]));
        for (target, queue) in [(enemies[1], false), (enemies[0], true)] {
            let units = alloc::vec![tank];
            let attack = Action::Attack {
                units,
                target,
                queue,
            };
            assert!(w.apply(PlayerId(0), &attack));
        }
        run(&mut w, 3);
        let out = numbers(&w, r#"{"routes":{"units":[0,1]}}"#);
        let points = out[1] as usize;
        assert_eq!((out[0], out[2], out[3]), (0, 0, 2));
        assert!(points > 2);
        // The one that is next comes first, and nobody else goes anywhere.
        let last = points as i32 - 1;
        let nobody_else = [1, 0, 0, 0, 0, -1];
        assert_eq!(out[6 + 2 * points..][..4], [2, last - 1, 1, last]);
        assert_eq!(out[10 + 2 * points..], nobody_else);
    }

    #[test]
    fn a_route_says_between_which_points_it_goes_back_and_forth() {
        let mut w = field();
        let tank = spawn(&mut w, 0, "tank", [6_000, 2_000]);
        for (to_cm, queue) in [([6_000, 9_000], false), ([9_000, 9_000], true)] {
            let units = alloc::vec![tank];
            let patrol = Action::Patrol {
                units,
                to_cm,
                queue,
                together: false,
            };
            assert!(w.apply(PlayerId(0), &patrol));
        }
        run(&mut w, 3);
        let out = numbers(&w, r#"{"routes":{"units":[0]}}"#);
        let (points, places) = (out[1] as usize, out[2] as usize);
        assert_eq!((places, out[3], out[4], out[5]), (1, 0, 3, -1));
        let stops = [6_000, 2_000, 6_000, 9_000, 9_000, 9_000];
        assert_eq!(out[6 + 2 * (points + places)..], stops);

        // With another order after it, it does not come back.
        let then = Action::Move {
            units: alloc::vec![tank],
            to_cm: [2_000, 2_000],
            queue: true,
            attack: false,
            towards_cm: None,
            together: false,
        };
        assert!(w.apply(PlayerId(0), &then));
        assert_eq!(numbers(&w, r#"{"routes":{"units":[0]}}"#)[4], 0);
    }

    #[test]
    fn a_route_says_whom_a_unit_guards() {
        let mut w = field();
        let squad = spawn(&mut w, 0, "squad", [6_000, 2_000]);
        let tank = spawn(&mut w, 0, "tank", [6_000, 6_000]);
        let units = alloc::vec![squad];
        let guard = Action::Guard {
            units,
            target: tank,
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &guard));
        // Before anything has moved, as it can be told that during a pause.
        let ask = |w: &World| numbers(w, r#"{"routes":{"units":[0]}}"#);
        let out = ask(&w);
        assert!(out[1] >= 2 && out[2] == 4, "{out:?}");
        assert_eq!(out[3..6], [0, 0, 1]);

        // Also if it has something else to do before.
        let to_cm = [2_000, 6_000];
        go(&mut w, 0, squad, to_cm, false);
        let guard = Action::Guard {
            units: alloc::vec![squad],
            target: tank,
            queue: true,
        };
        assert!(w.apply(PlayerId(0), &guard));
        assert_eq!(ask(&w)[5], 1);
        run(&mut w, 800);
        assert_eq!(ask(&w), [0, 0, 0, 0, 0, 1]);
        go(&mut w, 0, tank, [6_000, 11_000], false);
        run(&mut w, 100);
        assert_eq!(
            ask(&w),
            [0, 0, 0, 0, 0, 1],
            "only while it has to get there"
        );
    }

    #[test]
    fn a_preview_marks_what_is_blocked_and_what_is_dug_already() {
        let mut terrain = Terrain::flat(64);
        terrain.build_wall(20, 30, 300);
        terrain.dig_trench(&[[3_050, 2_000], [3_050, 4_000]]);
        let world = World::new(
            GameData::from_json(crate::testing::DATA).unwrap(),
            terrain,
            1,
        );
        let mut out = Vec::new();
        let query: Query = serde_json::from_str(
            r#"{"trench_preview":{"player":0,"line_cm":[[1500,3050],[3500,3050]]}}"#,
        )
        .unwrap();
        answer(&world, None, &query, &mut out);
        // Of 19 sections that can be dug, three are in the trench already.
        assert_eq!(out[..5], [-1, -1, 0, 15, 20]);
        assert_eq!(out.len(), 5 + 5 * 20);
        let left = |metre: usize| out[5 + 5 * (metre - 15) + 3];
        assert_eq!((left(16), left(20), left(30)), (TRENCH_DEPTH_CM, -1, 0));
        assert_eq!(out[5..8], [1_550, 3_050, 16_384]);
    }

    #[test]
    fn plans_are_listed_until_they_are_done() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let kind = data.find_unit("sappers").unwrap();
        let mut world = World::new(data, Terrain::flat(64), 1);
        let unit = world.spawn_unit(PlayerId(0), kind, Vec2::from_cm([2_000, 2_600]));
        let dig = Action::Dig {
            units: alloc::vec![unit],
            line_cm: alloc::vec![[2_000, 3_050], [2_400, 3_050]],
            queue: false,
        };
        world.apply(PlayerId(0), &dig);
        let mut out = Vec::new();
        answer(&world, None, &Query::Trenches, &mut out);
        assert_eq!(out[..5], [0, 0, 0, 0, 4]);
        let mut changes = world.trench_changes();
        let mut steps = alloc::vec![0];
        for _ in 0..600 {
            world.step();
            let before = core::mem::take(&mut out);
            answer(&world, None, &Query::Trenches, &mut out);
            let told = world.trench_changes() != changes;
            assert!(told || out == before, "the page would miss this");
            changes = world.trench_changes();
            steps.extend(out.get(3));
        }
        assert!(out.is_empty());
        // How far it has come, and never all the way while there is work left.
        assert!(steps.is_sorted() && steps.iter().all(|percent| *percent < 100));
        steps.dedup();
        assert!(steps.len() > 8 && steps.last() > Some(&80), "{steps:?}");
    }

    #[test]
    fn a_finished_trench_is_listed_while_it_is_damaged() {
        let mut terrain = Terrain::flat(64);
        let line = [[2_000, 3_050], [2_400, 3_050]];
        terrain.dig_trench(&line);
        let mut world = World::new(
            GameData::from_json(crate::testing::DATA).unwrap(),
            terrain,
            1,
        );
        world.allow_sandbox();
        world.note_trench(&line);
        assert!(numbers(&world, "\"trenches\"").is_empty());
        let before = world.trench_changes();
        let blast = Action::Explode {
            at_cm: [2_200, 3_050],
            radius_cm: 180,
            depth_cm: 55,
        };
        world.apply(PlayerId(0), &blast);
        assert_ne!(world.trench_changes(), before, "the page would miss this");
        let out = numbers(&world, "\"trenches\"");
        assert_eq!(out[1..3], [-1, 1]);
        assert!((1..100).contains(&out[3]) && out[4] == 4, "{out:?}");
    }

    fn numbers(world: &World, query: &str) -> Vec<i32> {
        let mut out = Vec::new();
        let before = crate::hash::state_hash(world);
        answer(world, None, &serde_json::from_str(query).unwrap(), &mut out);
        assert_eq!(before, crate::hash::state_hash(world));
        out
    }

    /// What is said about someone in the way: why, and which kind.
    fn word(w: &World, why: i32, kind: &str) -> i32 {
        why | (i32::from(w.data().find_unit(kind).unwrap()) + 1) << 3
    }

    #[test]
    fn a_preview_says_who_is_in_the_way_and_whether_they_will_leave() {
        let mut w = field();
        w.declare_truce();
        spawn(&mut w, 0, "tank", [6_000, 6_000]);
        // They matter less.
        spawn(&mut w, 0, "squad", [6_000, 6_000]);
        spawn(&mut w, 1, "truck", [6_000, 9_000]);
        let site = |z: i32| {
            format!(
                r#"{{"site_preview":{{"player":0,"kind":"hut","at_cm":[6000,{z}],"towards_cm":[6000,0]}}}}"#
            )
        };
        assert_eq!(numbers(&w, &site(3_000)), [1, 0, 0]);
        assert_eq!(numbers(&w, &site(6_000)), [1, 0, word(&w, 1, "tank")]);
        assert_eq!(numbers(&w, &site(9_000)), [0, 0, word(&w, 3, "truck")]);
        let line = |z: i32| {
            let ask =
                format!(r#"{{"trench_preview":{{"player":0,"line_cm":[[5000,{z}],[7000,{z}]]}}}}"#);
            let sections: Vec<i32> = numbers(&w, &ask)[5..].to_vec();
            sections.chunks(5).map(|s| s[4]).collect::<Vec<i32>>()
        };
        assert!(line(3_050).iter().all(|&word| word == 0));
        for (z, why, kind) in [(6_050, 1, "tank"), (9_050, 3, "truck")] {
            let words = line(z);
            assert_eq!((words[0], words[19]), (0, 0), "too far away");
            assert_eq!(words[9..11], [word(&w, why, kind); 2]);
        }
    }

    #[test]
    fn a_preview_knows_who_cannot_leave() {
        let mut terrain = Terrain::flat(128);
        for x in 56..65 {
            for z in 56..65 {
                if x == 56 || x == 64 || z == 56 || z == 64 {
                    terrain.build_wall(x, z, 300);
                }
            }
        }
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let mut w = World::new(data, terrain, 1);
        spawn(&mut w, 0, "tank", [6_050, 6_050]);
        let ask = r#"{"site_preview":{"player":0,"kind":"hut","at_cm":[6050,6050],"towards_cm":[6050,0]}}"#;
        assert_eq!(numbers(&w, ask), [0, 0, word(&w, 2, "tank")]);
    }

    #[test]
    fn those_who_wait_say_for_whom_and_the_page_hears_of_it() {
        let mut w = field();
        w.declare_truce();
        let sappers = spawn(&mut w, 0, "sappers", [6_000, 7_500]);
        let build = Action::Build {
            units: alloc::vec![sappers],
            kind: "hut".into(),
            at_cm: [6_000, 6_000],
            towards_cm: [6_000, 0],
            queue: false,
        };
        assert!(w.apply(PlayerId(0), &build));
        spawn(&mut w, 0, "tank", [6_000, 6_000]);
        let enemy = spawn(&mut w, 1, "squad", [5_900, 6_100]);
        let ask = |w: &World| {
            let work = numbers(w, r#"{"work":{"unit":0}}"#);
            (numbers(w, r#""structures""#)[11], work[2])
        };
        let mut said = alloc::vec![0];
        let mut before = (w.structure_changes(), ask(&w));
        for tick in 0..900 {
            if tick == 300 {
                go(&mut w, 1, enemy, [6_000, 1_000], false);
            }
            w.step();
            if w.structures()[0].finished {
                break;
            }
            let now = (w.structure_changes(), ask(&w));
            assert_eq!(now.1.0, now.1.1);
            assert!(now.0 != before.0 || now.1 == before.1, "it would miss this");
            before = now;
            said.push(now.1.0);
        }
        assert!(w.structures()[0].finished);
        said.dedup();
        let [enemy, leaving] = [3, 1].map(|why| word(&w, why, "squad"));
        assert_eq!(said, [0, enemy, leaving, 0], "the tank matters less");
    }

    #[test]
    fn places_and_cover_agree_about_a_trench() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let (squad, tank) = (
            data.find_unit("squad").unwrap(),
            data.find_unit("tank").unwrap(),
        );
        let mut terrain = Terrain::flat(96);
        terrain.dig_trench(&[[2_000, 4_050], [7_000, 4_050]]);
        let mut world = World::new(data, terrain, 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 8_000]));
        world.spawn_unit(PlayerId(0), tank, Vec2::from_cm([6_500, 8_000]));
        world.step();

        let ask = r#"{"places":{"player":0,"units":[0,1],"to_cm":[4500,4300]}}"#;
        let places = numbers(&world, ask);
        let protection: Vec<i32> = places.chunks(7).map(|p| p[2]).collect();
        assert_eq!(places.len(), 5 * 7);
        assert!(
            places.chunks(7).all(|p| p[4..] == [0, 0, 0]),
            "they have no gun"
        );
        assert!(protection[..4].iter().all(|p| *p > 50), "{protection:?}");
        assert_eq!(protection[4], -1, "tanks do not use cover");
        let others = r#"{"places":{"player":1,"units":[0],"to_cm":[4500,4300]}}"#;
        assert!(numbers(&world, others).is_empty());

        let cover = numbers(
            &world,
            r#"{"cover":{"unit":null,"at_cm":[4500,4050],"reach":3}}"#,
        );
        assert_eq!(cover.len(), 7 * 7 * 3);
        let worth = |z: i32| cover.chunks(3).find(|c| c[..2] == [4_550, z]).unwrap()[2];
        assert!(worth(4_050) > 50 && worth(3_850) == 0, "{cover:?}");
    }

    #[test]
    fn places_line_up_across_the_way_that_was_asked_for() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, Terrain::flat(96), 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 8_000]));
        world.step();
        let spread = |more: &str| {
            let ask =
                format!(r#"{{"places":{{"player":0,"units":[0],"to_cm":[4500,4500]{more}}}}}"#);
            let places = numbers(&world, &ask);
            assert_eq!(places.len(), 4 * 7);
            [0, 1].map(|axis| {
                let at = || places.chunks(7).map(|p| p[axis]);
                at().max().unwrap() - at().min().unwrap()
            })
        };
        let [x, z] = spread(r#","towards_cm":[9000,4500]"#);
        assert!(z > 3 * x, "{x} {z}");
        let [x, z] = spread(r#","towards_cm":[4500,0],"queue":true"#);
        assert!(x > 3 * z, "{x} {z}");
        // The same point says nothing about a direction.
        assert_eq!(spread(r#","towards_cm":[4500,4500]"#), spread(""));
    }

    #[test]
    fn places_say_who_would_take_them() {
        let mut w = field();
        let units = ["gunners", "tank", "squad"].map(|kind| spawn(&mut w, 0, kind, [3_000, 9_000]));
        run(&mut w, 1);
        for (to_cm, towards_cm) in [
            ([8_000, 4_000], None),
            ([5_000, 6_000], Some([9_000, 6_000])),
        ] {
            let query = Query::Places {
                player: PlayerId(0),
                units: units.to_vec(),
                to_cm,
                towards_cm,
                queue: false,
            };
            let mut shown = Vec::new();
            answer(&w, None, &query, &mut shown);
            let order = Action::Move {
                units: units.to_vec(),
                to_cm,
                queue: false,
                attack: false,
                towards_cm,
                together: false,
            };
            assert!(w.apply(PlayerId(0), &order));
            assert_eq!(shown.len(), 7 * w.entities().len());
            for place in shown.chunks(7) {
                let who = w.entities().iter().find(|e| e.id.0 as i32 == place[3]);
                assert_eq!(who.unwrap().goal.unwrap().to_cm(), place[..2]);
            }
            run(&mut w, 40);
        }
    }

    #[test]
    fn claims_and_lines_of_fire_name_both_sides() {
        let data = GameData::from_json(crate::testing::DATA).unwrap();
        let squad = data.find_unit("squad").unwrap();
        let mut world = World::new(data, Terrain::flat(96), 1);
        world.spawn_unit(PlayerId(0), squad, Vec2::from_cm([4_500, 3_000]));
        world.spawn_unit(PlayerId(1), squad, Vec2::from_cm([4_500, 5_000]));
        world.step();
        let owners = |all: Vec<i32>, words: usize, at: usize| {
            let mut owners: Vec<i32> = all.chunks(words).map(|c| c[at]).collect();
            owners.sort_unstable();
            owners
        };
        let both = [0, 0, 0, 0, 1, 1, 1, 1];
        assert_eq!(owners(numbers(&world, r#""claims""#), 3, 2), both);
        for _ in 0..15 {
            world.step();
        }
        assert_eq!(owners(numbers(&world, r#""lines_of_fire""#), 6, 4), both);
    }

    #[test]
    fn the_page_is_told_what_an_attack_would_do_and_where_the_way_is_open() {
        let mut w = field();
        for (player, kind, z) in [(0, "squad", 3_000), (0, "tank", 3_000), (1, "tank", 9_000)] {
            spawn(&mut w, player, kind, [6_000, z]);
        }
        assert_eq!(
            numbers(&w, r#"{"harm":{"units":[0],"target":2}}"#),
            [0, 0, 0]
        );
        assert_eq!(
            numbers(&w, r#"{"harm":{"units":[0,1],"target":2}}"#),
            [2, 0, 0]
        );
        assert!(numbers(&w, r#"{"harm":{"units":[0],"target":7}}"#).is_empty());
        let open = numbers(&w, r#"{"open_to":{"units":[0]}}"#);
        // The outermost cells are closed to a tank, and nothing is to a soldier.
        assert_eq!(open, [-1; 128 * 128 / 32]);
        let open = numbers(&w, r#"{"open_to":{"units":[1]}}"#);
        assert_eq!((open[0], open[4]), (0, -2));
    }
}
