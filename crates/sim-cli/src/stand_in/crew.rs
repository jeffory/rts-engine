//! What the stand-in does with a side that has few people: nobody stays behind at a
//! point that they have taken. They go from one to the next as one crew, and to the
//! enemy's base once there are enough of them.

use super::{ALARM_M, Look, StandIn, go};
use sim::command::{Action, UnitId};
use sim::fx::{Fx, Vec2};

/// With no more heads than this at best, a side has few people.
const FEW: usize = 140;
/// So many points, the nearest ones, are taken by a unit that goes there alone,
/// as long as nobody else has them. It joins the others once that is done.
const POSTS: usize = 5;
/// So many units set out together, and so many go for the enemy's base.
const CREW: usize = 3;
const STRIKE: usize = 9;
/// Whoever is this far from the crew has to catch up first, in metres.
const BEHIND_M: i32 = 28;

impl Look<'_> {
    pub(super) fn has_few_people(&self) -> bool {
        self.side.most_heads <= FEW
    }
}

impl StandIn {
    pub(super) fn send_crew(&mut self, look: &Look, out: &mut Vec<Action>) {
        let &Look {
            world,
            now,
            camp,
            enemy,
            ref mine,
            ref at,
            ..
        } = look;
        let data = world.data();
        let mut points: Vec<usize> = (0..now.points().len()).collect();
        points.sort_by_key(|&p| (now.points()[p].at - camp.base).length());

        let nobodys = |p: usize| now.points()[p].owner.is_none();
        self.posts
            .retain(|id, p| at.contains_key(id) && nobodys(*p));
        let mut crew: Vec<UnitId> = (mine.iter())
            .filter(|u| !data.unit(u.kind).can_build && !self.posts.contains_key(&u.id))
            .map(|u| u.id)
            .collect();
        for &p in points.iter().take(POSTS) {
            if !nobodys(p) || self.posts.values().any(|&post| post == p) {
                continue;
            }
            let to = now.points()[p].at;
            let takes = |id: &&UnitId| {
                let kind = world.units()[usize::from(id.0)].kind;
                data.unit(kind).takes_points.0
            };
            let nearest = crew.iter().filter(takes);
            let Some(&id) = nearest.min_by_key(|id| (at[id] - to).length()) else {
                continue;
            };
            crew.retain(|&other| other != id);
            self.posts.insert(id, p);
            out.push(go(vec![id], to, true));
        }

        // Where to go: home if it is in danger, to the enemy if there are enough of
        // them, and otherwise to the nearest point that is not ours.
        let near_base = |&at: &Vec2| (at - camp.base).length() <= Fx::from_int(ALARM_M);
        let alarm = (look.known.iter().copied())
            .filter(near_base)
            .min_by_key(|&at| (at - camp.base).length());
        let strikes = crew.len() >= STRIKE || self.striking && crew.len() >= CREW;
        self.striking = strikes && alarm.is_none();
        let wanted = points.iter().map(|&p| &now.points()[p]);
        let wanted = wanted.filter(|point| point.owner != Some(self.player));
        let next = wanted.map(|point| point.at).next();
        let to = match alarm {
            Some(at) => at,
            None if strikes => enemy.base,
            None if crew.len() < CREW => look.place([0, 30]),
            None => next.unwrap_or(enemy.base),
        };

        // The one in the middle of them is the one to follow.
        let far = |id: &UnitId| -> Fx {
            let each = crew.iter().map(|other| (at[other] - at[id]).length());
            each.fold(Fx::ZERO, |sum, far| sum + far)
        };
        let Some(middle) = crew
            .iter()
            .min_by_key(|id| (far(id), **id))
            .map(|id| at[id])
        else {
            return;
        };
        let is_behind = |id: &UnitId| {
            let way = (to - middle).with_length(Fx::from_int(1));
            (at[id] - middle).dot(way) < Fx::from_int(-BEHIND_M)
        };
        let idle = |id: &UnitId| world.units()[usize::from(id.0)].orders.is_empty();
        let moved = self
            .heads_for
            .is_none_or(|was| (was - to).length() > Fx::from_int(12));
        self.heads_for = Some(to);
        let (late, there): (Vec<UnitId>, Vec<UnitId>) = crew.iter().partition(|id| is_behind(id));
        let there: Vec<UnitId> = there.into_iter().filter(|id| moved || idle(id)).collect();
        if !there.is_empty() {
            if strikes && alarm.is_none() {
                out.push(Action::Raze {
                    units: there,
                    structure: enemy.main,
                    queue: false,
                    together: true,
                });
            } else {
                out.push(go(there, to, true));
            }
        }
        let late: Vec<UnitId> = late.into_iter().filter(|id| moved || idle(id)).collect();
        if !late.is_empty() {
            out.push(go(late, middle, true));
        }
    }
}
