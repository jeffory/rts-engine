//! Deterministic battle simulation.
//!
//! `no_std` is deliberate: the compiler then refuses clocks, files, sockets,
//! threads and hash maps, which are the usual ways determinism gets lost.
#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

pub mod command;
pub mod data;
pub mod fx;
pub mod hash;
pub mod map;
pub mod rng;
pub mod scenario;
pub mod session;
pub mod snapshot;
pub mod terrain;
pub mod world;

/// Simulation ticks per second.
pub const TICK_RATE: i32 = 20;
