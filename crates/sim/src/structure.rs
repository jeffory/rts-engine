//! Things that are built, such as bunkers: what they are, loaded from
//! `data/structures.json`, where one fits, and which part of it is where.
//!
//! A finished structure is part of the ground. Its cells are as high as its
//! roof, so it blocks the way and the view, and gives cover to those outside,
//! like any wall does.

use crate::TICK_RATE;
use crate::command::{PlayerId, UnitId};
use crate::fx::{Fx, Turn, Vec2};
use crate::hash::{Added, Unhashed};
use crate::terrain::{Surface, Terrain, cell_centre_cm};
use crate::weapon::{Weapon, WeaponId};
use crate::world::EntityId;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// Index into the structure table. Kinds are numbered in name order.
pub type StructureKindId = u8;

/// Structures keep this far from the edge of the map.
const EDGE_CM: i32 = 600;
/// The most that the ground may go up and down below one.
const LEVEL_CM: i32 = 120;
/// How far in front of the wall someone at a port counts as being. No cell of
/// the structure reaches this far out.
pub(crate) const PORT_CM: i32 = 75;
/// Outside, and this close to the wall: close enough to fight those inside
/// through the ports and the door.
const TOUCHING_CM: i32 = 250;
/// How far in front of the door people go in and out.
const DOORSTEP_CM: i32 = 100;
/// A port on the same wall is at least this far from the middle of the door.
const BESIDE_DOOR_CM: i32 = 100;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Serialize, Deserialize)]
pub struct StructureId(pub u16);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StructureDef {
    /// For whoever chooses what to build. Changes no battle.
    #[serde(default)]
    about: String,
    width_cm: i32,
    /// From the front to the back.
    depth_cm: i32,
    height_cm: i32,
    health: i32,
    /// See `Weapon::effect_on`.
    armour: i32,
    /// How long one builder needs for it.
    build_s: i32,
    /// Nobody can put it up in any other battle, whatever that says. Only for the
    /// page, as nobody builds without having been told to.
    #[serde(default)]
    only_in_matches: bool,
    /// How much of the fire that goes at a port is kept off whoever is behind.
    #[serde(default)]
    protection_percent: i32,
    #[serde(default)]
    port_height_cm: i32,
    #[serde(default = "right_angle")]
    port_arc_deg: i32,
    /// One for everyone who fits inside. The first are taken first. Nobody can
    /// go into a structure that has none.
    #[serde(default)]
    ports: Vec<OpeningDef>,
    /// The only way in and out. If nothing is said, it is in the middle of the
    /// back, or missing where there is no room for anybody.
    #[serde(default)]
    door: Option<OpeningDef>,
    /// How far its side sees from its roof, but only in a match.
    #[serde(default)]
    sees_cm: i32,
    /// Once begun, it is finished without anybody.
    #[serde(default)]
    grows: bool,
    /// Whoever goes in at one comes out at another. It needs a door for that.
    #[serde(default)]
    tunnel: Option<TunnelDef>,
    /// What it shoots with by itself, once it is finished.
    #[serde(default)]
    gun: Option<GunDef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TunnelDef {
    /// How fast everybody goes through it.
    passes_cm_s: i32,
    /// How fast those go who dig their way to a new one.
    digs_cm_s: i32,
}

/// How far somebody gets below the ground in one tick.
#[derive(Clone, Copy, Debug)]
pub struct Tunnel {
    pub passes: Fx,
    pub digs: Fx,
}

impl Tunnel {
    fn new(def: TunnelDef) -> Option<Tunnel> {
        let sound = |cm: &i32| (50..=5_000).contains(cm);
        let speeds = [def.passes_cm_s, def.digs_cm_s];
        let [passes, digs] = speeds.map(|cm| Fx::from_cm(cm) / Fx::from_int(TICK_RATE));
        speeds.iter().all(sound).then_some(Tunnel { passes, digs })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GunDef {
    weapon: String,
    /// Where the shots come from: to the right of the middle, to the front of it,
    /// and above the floor.
    from_cm: [i32; 3],
}

const IN_THE_BACK: OpeningDef = OpeningDef {
    side: Side::Back,
    offset_cm: 0,
};

fn right_angle() -> i32 {
    90
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpeningDef {
    side: Side,
    /// From the middle of that side, to the right for someone looking out.
    #[serde(default)]
    offset_cm: i32,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Side {
    Front,
    Right,
    Back,
    Left,
}

impl OpeningDef {
    /// Where it is, this far in front of the wall, and the way it faces. Seen
    /// from above with the front at the top, x goes to the right and z to the
    /// front.
    fn place(&self, half: Vec2, before: i32) -> (Vec2, Vec2) {
        let one = Fx::from_int(1);
        let way = match self.side {
            Side::Front => Vec2::new(Fx::ZERO, one),
            Side::Right => Vec2::new(one, Fx::ZERO),
            Side::Back => Vec2::new(Fx::ZERO, -one),
            Side::Left => Vec2::new(-one, Fx::ZERO),
        };
        let out = match self.side {
            Side::Front | Side::Back => half.z,
            Side::Left | Side::Right => half.x,
        };
        // The front is up here, so clockwise is the other way round than on the
        // map.
        let right = Vec2::new(way.z, -way.x);
        let at = way * (out + Fx::from_cm(before)) + right * Fx::from_cm(self.offset_cm);
        (at, way)
    }
}

#[derive(Clone, Hash, Debug)]
pub struct StructureKind {
    pub name: String,
    pub about: Unhashed<String>,
    /// How long one builder needs for it.
    pub build_s: Unhashed<i32>,
    pub only_in_matches: Unhashed<bool>,
    /// Half of its width and half of its depth.
    pub half: Vec2,
    pub height_cm: i32,
    pub health: Fx,
    pub armour: i32,
    /// Health that one builder adds in a tick.
    pub built_per_tick: Fx,
    pub protection: i32,
    pub port_height_cm: i32,
    /// What someone at a port can see and hit, and the cosine of half of it.
    pub arc_deg: i32,
    arc: Fx,
    /// See `OpeningDef::place`.
    ports: Vec<(Vec2, Vec2)>,
    /// The doorstep, and which way somebody faces who comes out.
    door: Unhashed<Option<(Vec2, Vec2)>>,
    /// In whole metres.
    pub sees: Unhashed<i32>,
    /// Only there if it is so.
    grows: Added<bool>,
    /// Leads to the others of its side.
    pub tunnel: Unhashed<Option<Tunnel>>,
    pub gun: Added<Gun>,
}

/// What a structure shoots with.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Gun {
    pub weapon: WeaponId,
    /// Where the shots come from: to the right and to the front of its middle, and
    /// how far above the floor.
    pub at: Vec2,
    pub up_cm: i32,
}

impl Gun {
    /// Only for what flies straight and hits nobody else, in any direction and at
    /// any time. Nobody is there to turn it, to set it up or to look after others.
    fn new(def: GunDef, half: Vec2, weapons: &[Weapon]) -> Result<Gun, String> {
        let GunDef { weapon, from_cm } = def;
        let id = weapons.iter().position(|w| w.name == weapon);
        let id = id.ok_or_else(|| format!("no weapon called {weapon}"))?;
        let it = &weapons[id];
        if it.melee || it.lob.is_some() || it.blast.is_some() || it.setup > 0 || it.has_arc() {
            return Err(format!("a structure cannot shoot with {weapon}"));
        }
        let [right, front, up_cm] = from_cm;
        let at = Vec2::from_cm([right, front]);
        let inside = |v: Fx, half: Fx| v <= half && -v <= half;
        if !inside(at.x, half.x) || !inside(at.z, half.z) || !(50..=1_500).contains(&up_cm) {
            return Err(String::from("its gun is not on it"));
        }
        let weapon = id as WeaponId;
        Ok(Gun { weapon, at, up_cm })
    }
}

impl StructureKind {
    pub fn new(
        name: String,
        def: StructureDef,
        weapons: &[Weapon],
    ) -> Result<StructureKind, String> {
        let sound = (100..=2_000).contains(&def.width_cm)
            && (100..=2_000).contains(&def.depth_cm)
            && (120..=800).contains(&def.height_cm)
            && (1..=20_000).contains(&def.health)
            && (0..=1_000).contains(&def.armour)
            && (1..=3_600).contains(&def.build_s)
            && (0..=100).contains(&def.protection_percent)
            && (0..=def.height_cm).contains(&def.port_height_cm)
            // Half of it is worked out with `Turn`, which ends at 45 degrees.
            && (1..=90).contains(&def.port_arc_deg)
            && (0..=12_000).contains(&def.sees_cm)
            && def.ports.len() <= 32;
        if !sound {
            return Err(format!("structure data: {name}: out of range"));
        }
        let door = def.door.or((!def.ports.is_empty()).then_some(IN_THE_BACK));
        let fits = |door: &OpeningDef| {
            let wall = match door.side {
                Side::Front | Side::Back => def.width_cm,
                Side::Left | Side::Right => def.depth_cm,
            };
            let beside = |port: &OpeningDef| {
                port.side != door.side || (port.offset_cm - door.offset_cm).abs() >= BESIDE_DOOR_CM
            };
            door.offset_cm.abs() <= wall / 2 - BESIDE_DOOR_CM / 2 && def.ports.iter().all(beside)
        };
        if !door.as_ref().is_none_or(fits) {
            return Err(format!("structure data: {name}: no room for the door"));
        }
        let tunnel = match def.tunnel.map(Tunnel::new) {
            Some(None) => return Err(format!("structure data: {name}: out of range")),
            Some(_) if door.is_none() || !def.ports.is_empty() || def.grows => {
                return Err(format!(
                    "structure data: {name}: a tunnel has a door, no ports, and does not grow"
                ));
            }
            tunnel => tunnel.flatten(),
        };
        let half = Vec2::from_cm([def.width_cm / 2, def.depth_cm / 2]);
        let ports = def.ports.iter().map(|port| port.place(half, PORT_CM));
        let health = Fx::from_int(def.health);
        let gun = def.gun.map(|gun| Gun::new(gun, half, weapons)).transpose();
        let gun = gun.map_err(|e| format!("structure data: {name}: {e}"))?;
        Ok(StructureKind {
            name,
            about: Unhashed(def.about),
            build_s: Unhashed(def.build_s),
            only_in_matches: Unhashed(def.only_in_matches),
            half,
            height_cm: def.height_cm,
            health,
            armour: def.armour,
            built_per_tick: health / Fx::from_int(def.build_s * TICK_RATE),
            protection: def.protection_percent,
            port_height_cm: def.port_height_cm,
            arc_deg: def.port_arc_deg,
            arc: Turn::from_degrees(def.port_arc_deg, 2).cos(),
            ports: ports.collect(),
            door: Unhashed(door.map(|door| door.place(half, DOORSTEP_CM))),
            sees: Unhashed(def.sees_cm / 100),
            grows: Added(def.grows.then_some(true)),
            tunnel: Unhashed(tunnel),
            gun: Added(gun),
        })
    }

    /// Whether it is finished without anybody, once it is begun.
    pub fn grows(&self) -> bool {
        self.grows.0.is_some()
    }

    /// The doorstep and the way it faces, to the right and to the front.
    pub fn door(&self) -> Option<(Vec2, Vec2)> {
        self.door.0
    }

    /// Where each port is and the way it faces, to the right and to the front.
    pub fn ports(&self) -> &[(Vec2, Vec2)] {
        &self.ports
    }

    /// How many people fit inside.
    pub fn room(&self) -> usize {
        self.ports.len()
    }

    /// How much of its health is left, in whole percent.
    pub fn percent(&self, health: Fx) -> i32 {
        (i64::from(health.raw()) * 100 / i64::from(self.health.raw())) as i32
    }

    /// Whether something in this direction can be seen from a port.
    pub fn in_arc(&self, port_faces: Vec2, way: Vec2) -> bool {
        port_faces.dot(way.with_length(Fx::from_int(1))) >= self.arc
    }
}

/// Where something stands and which way it faces.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Site {
    pub at: Vec2,
    /// With length 1.
    pub facing: Vec2,
}

impl Site {
    pub fn new(at: Vec2, towards: Vec2) -> Site {
        let one = Fx::from_int(1);
        let facing = match (towards - at).with_length(one) {
            Vec2::ZERO => Vec2::new(Fx::ZERO, -one),
            facing => facing,
        };
        Site { at, facing }
    }

    /// A point that is so far to the right and to the front of its middle.
    pub(crate) fn to_map(self, inside: Vec2) -> Vec2 {
        self.at + self.turn(inside)
    }

    fn turn(self, way: Vec2) -> Vec2 {
        self.facing.right() * way.x + self.facing * way.z
    }

    fn inside_of(self, p: Vec2) -> Vec2 {
        let from = p - self.at;
        Vec2::new(from.dot(self.facing.right()), from.dot(self.facing))
    }

    /// How far a point is from the walls. Zero inside.
    pub fn distance(self, kind: &StructureKind, p: Vec2) -> Fx {
        let p = self.inside_of(p);
        let beyond = |v: Fx, half: Fx| (v.max(-v) - half).max(Fx::ZERO);
        Vec2::new(beyond(p.x, kind.half.x), beyond(p.z, kind.half.z)).length()
    }

    /// Whether someone is close enough to fight hand to hand with those inside.
    pub fn touches(self, kind: &StructureKind, p: Vec2) -> bool {
        self.distance(kind, p) <= Fx::from_cm(TOUCHING_CM)
    }

    /// The point nearest to another one that is this far outside the walls.
    pub fn edge(self, kind: &StructureKind, p: Vec2, out: Fx) -> Vec2 {
        let p = self.inside_of(p);
        let most = Vec2::new(kind.half.x + out, kind.half.z + out);
        let mut near = Vec2::new(p.x.clamp(-most.x, most.x), p.z.clamp(-most.z, most.z));
        let gap = Vec2::new(most.x - p.x.max(-p.x), most.z - p.z.max(-p.z));
        if gap.x > Fx::ZERO && gap.z > Fx::ZERO {
            // Inside that line. Go out by the shortest way.
            if gap.x < gap.z {
                near.x = if p.x < Fx::ZERO { -most.x } else { most.x };
            } else {
                near.z = if p.z < Fx::ZERO { -most.z } else { most.z };
            }
        }
        self.to_map(near)
    }

    /// Where someone is this far outside the walls who goes straight from one
    /// point to another inside.
    pub fn met(self, kind: &StructureKind, from: Vec2, to: Vec2, out: Fx) -> Vec2 {
        let way = to - from;
        let (mut outside, mut inside) = (Fx::ZERO, Fx::from_int(1));
        for _ in 0..12 {
            let between = (outside + inside) / Fx::from_int(2);
            if self.distance(kind, from + way * between) > out {
                outside = between;
            } else {
                inside = between;
            }
        }
        from + way * outside
    }

    /// Places for people around the walls, this far outside and apart.
    pub fn around(self, kind: &StructureKind, out: Fx, gap: Fx) -> Vec<Vec2> {
        let most = Vec2::new(kind.half.x + out, kind.half.z + out);
        let two = Fx::from_int(2);
        let mut places = Vec::new();
        let sides = [(most.x, most.z, false), (most.z, most.x, true)];
        for (length, away, turned) in sides {
            let count = ((length * two / gap).raw() >> 16).max(1);
            for i in 0..count {
                let along = length * Fx::from_int(2 * i + 1 - count) / Fx::from_int(count);
                for away in [away, -away] {
                    places.push(self.to_map(if turned {
                        Vec2::new(away, along)
                    } else {
                        Vec2::new(along, away)
                    }));
                }
            }
        }
        places
    }

    /// Just outside the door, and which way somebody faces who comes out of it.
    pub fn door(self, kind: &StructureKind) -> Option<(Vec2, Vec2)> {
        let (at, way) = kind.door()?;
        Some((self.to_map(at), self.turn(way)))
    }

    /// Where someone at a port is, and which way they look.
    pub fn port(self, kind: &StructureKind, port: usize) -> (Vec2, Vec2) {
        let (at, way) = kind.ports[port];
        (self.to_map(at), self.turn(way))
    }

    /// The cells it stands on.
    pub fn cells(self, kind: &StructureKind, terrain: &Terrain) -> Vec<(usize, usize)> {
        let reach = kind.half.length().to_cm();
        let all = terrain.cells_around(&[self.at.to_cm()], reach);
        all.filter(|&(x, z)| self.distance(kind, Vec2::from_cm(cell_centre_cm(x, z))) == Fx::ZERO)
            .collect()
    }

    /// Whether it is far enough from the edge of the map.
    pub fn is_on_map(self, terrain: &Terrain) -> bool {
        let edge = Fx::from_cm(EDGE_CM);
        let last = Fx::from_int(terrain.size() as i32) - edge;
        let inside = |v: Fx| v >= edge && v <= last;
        inside(self.at.x) && inside(self.at.z)
    }

    /// The height its floor would have, or nothing if the ground is no good.
    pub fn floor_cm(self, kind: &StructureKind, terrain: &Terrain) -> Option<i32> {
        if !self.is_on_map(terrain) {
            return None;
        }
        let cells = self.cells(kind, terrain);
        let earth = |&(x, z): &(usize, usize)| {
            use Surface::{Grass, Scorched, Soil, Spoil};
            let surface = terrain.surface(x, z);
            // Sandbags and wire are cleared away for it.
            let laid = surface.low_wall().is_some() || surface.coils().is_some();
            laid || matches!(surface, Soil | Grass | Spoil | Scorched)
        };
        let heights = cells.iter().map(|&(x, z)| terrain.bare_cm(x, z));
        let (low, high) = (heights.clone().min()?, heights.clone().max()?);
        let sum: i32 = heights.sum();
        (cells.iter().all(earth) && high - low <= LEVEL_CM).then(|| sum / cells.len() as i32)
    }
}

/// Somebody has come in through the door to fight, or a grenade has.
#[derive(Clone, Copy, Hash, Debug)]
pub(crate) struct Alarm {
    /// The ticks when that was, and when somebody was last there.
    pub since: u32,
    pub last: u32,
    /// How long those inside need to notice, on average, in ticks.
    pub surprise: u32,
    /// Whether that is because of a grenade.
    pub dazed: bool,
}

/// What the gun of a structure is doing.
#[derive(Clone, Copy, Default, Hash, Debug)]
pub(crate) struct Aim {
    pub target: Option<EntityId>,
    pub reload: u16,
    /// Shots left before it has to reload.
    pub burst: u16,
}

/// One that was ordered, whether it is finished or not.
#[derive(Clone, Hash, Debug)]
pub struct Structure {
    pub id: StructureId,
    pub kind: StructureKindId,
    /// Who had it built. Anybody can use it once it is finished.
    pub owner: PlayerId,
    pub site: Site,
    /// Height of its floor.
    pub floor_cm: i32,
    pub health: Fx,
    pub finished: bool,
    /// Who is inside, or going in or out.
    pub garrison: Option<UnitId>,
    /// Those inside have been taken by surprise. See `world::raid`.
    pub(crate) alarm: Added<Alarm>,
    /// Nobody can use the door before this tick.
    pub door_from: u32,
    /// It cannot be here, but those who planned it had not seen why.
    pub unseen: Added<bool>,
    /// Only of those that shoot, once they can.
    pub(crate) aim: Added<Aim>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::GameData;
    use crate::terrain::WHOLE;
    use crate::testing::DATA;

    fn hut() -> StructureKind {
        // 6 m wide and 4 m deep.
        let data = GameData::from_json(DATA).unwrap();
        data.structure(data.find_structure("hut").unwrap()).clone()
    }

    fn site(at: [i32; 2], towards: [i32; 2]) -> Site {
        Site::new(Vec2::from_cm(at), Vec2::from_cm(towards))
    }

    fn near(a: Vec2, cm: [i32; 2]) -> bool {
        (a - Vec2::from_cm(cm)).length() < Fx::from_cm(3)
    }

    #[test]
    fn its_door_is_behind_it_and_its_ports_look_out() {
        let kind = hut();
        let north = site([5_000, 5_000], [5_000, 0]);
        assert!(near(north.door(&kind).unwrap().0, [5_000, 5_300]));
        let (at, way) = north.port(&kind, 0);
        assert!(near(at, [5_000, 4_725]) && way.z < Fx::ZERO, "{at:?}");
        let east = site([5_000, 5_000], [9_000, 5_000]);
        assert!(near(east.door(&kind).unwrap().0, [4_700, 5_000]));
        // The second is 1 m to the right of the first, which is south there.
        let (at, way) = east.port(&kind, 1);
        assert!(near(at, [5_275, 5_100]) && way.x > Fx::ZERO, "{at:?}");
        // The last one is on the left, which is north there.
        let (at, way) = east.port(&kind, kind.room() - 1);
        assert!(near(at, [5_000, 4_625]) && way.z < Fx::ZERO, "{at:?}");
    }

    /// The hut with a door somewhere else.
    fn with_door(door: &str) -> Result<StructureKind, String> {
        let door = format!(r#""ports": [{{ "side": "back" }}], "door": {door}"#);
        let hut = format!(
            r#"{{ "width_cm": 600, "depth_cm": 400, "height_cm": 210, "health": 400,
                "armour": 50, "build_s": 40, "protection_percent": 90,
                "port_height_cm": 120, "port_arc_deg": 90, {door} }}"#
        );
        StructureKind::new("hut".into(), serde_json::from_str(&hut).unwrap(), &[])
    }

    #[test]
    fn its_door_is_where_the_data_says() {
        let kind = with_door(r#"{ "side": "right", "offset_cm": 100 }"#).unwrap();
        let north = site([5_000, 5_000], [5_000, 0]);
        // 1 m in front of the wall, and to the right for who looks out.
        let (door, way) = north.door(&kind).unwrap();
        assert!(near(door, [5_400, 5_100]) && way.x > Fx::from_cm(99));
        let east = site([5_000, 5_000], [9_000, 5_000]);
        let (door, way) = east.door(&kind).unwrap();
        assert!(near(door, [4_900, 5_400]) && way.z > Fx::from_cm(99));
        let behind = with_door(r#"{ "side": "back", "offset_cm": -200 }"#).unwrap();
        assert!(near(north.door(&behind).unwrap().0, [5_200, 5_300]));
    }

    #[test]
    fn only_what_has_room_for_somebody_needs_a_door() {
        let kind = |ports: &str| {
            let def = format!(
                r#"{{ "width_cm": 600, "depth_cm": 400, "height_cm": 210, "health": 400,
                    "armour": 50, "build_s": 40, "protection_percent": 90,
                    "port_height_cm": 120, "port_arc_deg": 90, "ports": [{ports}] }}"#
            );
            StructureKind::new("shed".into(), serde_json::from_str(&def).unwrap(), &[]).unwrap()
        };
        let north = site([5_000, 5_000], [5_000, 0]);
        assert_eq!(kind("").room(), 0);
        assert!(north.door(&kind("")).is_none());
        let (door, _) = north.door(&kind(r#"{ "side": "front" }"#)).unwrap();
        assert!(near(door, [5_000, 5_300]), "in the back if nothing is said");
    }

    #[test]
    fn a_tunnel_has_a_door_and_room_for_nobody() {
        let kind = |rest: &str| {
            let def = format!(
                r#"{{ "width_cm": 600, "depth_cm": 400, "height_cm": 180, "health": 400,
                    "armour": 50, "build_s": 40, {rest},
                    "tunnel": {{ "passes_cm_s": 1000, "digs_cm_s": 500 }} }}"#
            );
            StructureKind::new("hole".into(), serde_json::from_str(&def).unwrap(), &[])
        };
        let hole = kind(r#""door": { "side": "front" }"#).unwrap();
        let tunnel = hole.tunnel.0.unwrap();
        assert_eq!(tunnel.passes, tunnel.digs + tunnel.digs);
        assert!(kind(r#""ports": []"#).is_err());
        assert!(kind(r#""ports": [{ "side": "right" }]"#).is_err());
        assert!(kind(r#""door": { "side": "front" }, "grows": true"#).is_err());
    }

    #[test]
    fn a_door_needs_room_on_its_wall() {
        for door in [
            r#"{ "side": "back" }"#,
            r#"{ "side": "back", "offset_cm": 90 }"#,
            r#"{ "side": "right", "offset_cm": 160 }"#,
        ] {
            assert!(with_door(door).is_err(), "{door}");
        }
        assert!(with_door(r#"{ "side": "left" }"#).is_ok());
    }

    #[test]
    fn the_nearest_point_outside_is_found_from_anywhere() {
        let kind = hut();
        let north = site([5_000, 5_000], [5_000, 0]);
        let edge = |x, z| north.edge(&kind, Vec2::from_cm([x, z]), Fx::from_int(1));
        assert!(near(edge(5_050, 1_000), [5_050, 4_700]));
        assert!(near(edge(9_000, 5_020), [5_400, 5_020]));
        assert!(near(edge(5_290, 5_010), [5_400, 5_010]), "from inside");
        assert!(near(edge(5_000, 5_190), [5_000, 5_300]), "from inside");
        let met = |x, z| {
            let [from, to] = [[x, z], [5_000, 5_000]].map(Vec2::from_cm);
            north.met(&kind, from, to, Fx::from_int(1))
        };
        // Beside the corner, where the nearest point would be.
        assert!(near(met(6_500, 2_000), [5_150, 4_700]));
        assert!(near(met(9_000, 5_800), [5_400, 5_080]));
        assert!(near(met(5_020, 5_010), [5_020, 5_010]), "from inside");
        assert_eq!(
            north.distance(&kind, Vec2::from_cm([5_100, 5_100])),
            Fx::ZERO
        );
        let away = north.distance(&kind, Vec2::from_cm([5_600, 5_600]));
        assert!((away.to_cm() - 500).abs() < 3);
    }

    #[test]
    fn ports_and_places_around_it_are_never_on_its_own_cells() {
        let kind = hut();
        let terrain = Terrain::flat(96);
        for angle in 0..40 {
            let towards = [5_000 + 100 * (angle - 20), 5_000 - 37 * angle];
            let site = site([5_013, 5_071], towards);
            let cells = site.cells(&kind, &terrain);
            assert!((18..=30).contains(&cells.len()), "{} cells", cells.len());
            let ports = (0..kind.room()).map(|p| site.port(&kind, p).0);
            let around = site.around(&kind, Fx::from_cm(PORT_CM), Fx::from_int(1));
            assert!(around.len() > 15);
            let door = site.door(&kind).map(|(door, _)| door);
            for p in ports.chain(around).chain(door) {
                let cell = p.to_cm().map(|cm| cm as usize / 100);
                assert!(!cells.contains(&(cell[0], cell[1])), "{p:?} at {angle}");
                assert!(site.touches(&kind, p));
            }
        }
    }

    #[test]
    fn it_needs_level_earth_away_from_the_edge() {
        let kind = hut();
        let mut terrain = Terrain::flat(96);
        let ok = |t: &Terrain, x, z| site([x, z], [x, 0]).floor_cm(&kind, t).is_some();
        assert!(ok(&terrain, 5_000, 5_000));
        assert!(!ok(&terrain, 300, 5_000));
        terrain.shape(50, 50, 80, Surface::Soil);
        assert!(ok(&terrain, 5_000, 5_000));
        // A low wall on top of that is no hindrance.
        (0..WHOLE).for_each(|_| terrain.add_layer(50, 50));
        assert!(ok(&terrain, 5_000, 5_000));
        terrain.shape(50, 50, 150, Surface::Soil);
        assert!(!ok(&terrain, 5_000, 5_000));
        terrain.dig_trench(&[[7_000, 6_000], [8_000, 6_000]]);
        assert!(!ok(&terrain, 7_500, 6_000));
        terrain.build_wall(30, 30, 200);
        assert!(!ok(&terrain, 3_000, 3_000));
    }
}
