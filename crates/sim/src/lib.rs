//! Deterministic battle simulation.
//!
//! `no_std` is deliberate: the compiler then refuses clocks, files, sockets,
//! threads and hash maps, which are the usual ways determinism gets lost.
#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

pub mod answers;
pub mod armour;
pub mod assault;
pub mod attacker;
pub mod chronicle;
pub mod clears;
pub mod closing;
pub mod command;
pub mod commander;
pub mod cover;
pub mod crowd;
pub mod data;
pub mod effect;
pub mod experience;
pub mod fall_back;
pub mod flow;
pub mod fx;
pub mod grenades;
pub mod hash;
pub mod known;
pub mod ledger;
pub mod map;
pub mod merit;
pub mod nav;
pub mod plan;
pub mod query;
pub mod rng;
pub mod scenario;
pub mod session;
pub mod sides;
pub mod sight;
pub mod smoke;
pub mod snapshot;
pub mod structure;
pub mod terrain;
#[cfg(test)]
mod testing;
pub mod trench;
pub mod view;
pub mod weapon;
pub mod world;

/// Simulation ticks per second.
pub const TICK_RATE: i32 = 20;
