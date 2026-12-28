//! Which kinds of units go for whoever shoots at them. `world::sally` is what
//! comes of it.

use crate::fx::Fx;
use alloc::string::String;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnswersDef {
    /// Shots at others on its side count as well, if those are this close.
    hears_cm: i32,
    /// It goes no further than this from its place.
    goes_cm: i32,
    /// So many at most go for the same enemy, apart from those who are shot at
    /// themselves.
    most: u8,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct AnswersKind {
    pub hears: Fx,
    pub goes: Fx,
    pub most: usize,
}

impl AnswersKind {
    /// `charge` is how far the kind goes after enemies anyway.
    pub fn new(def: AnswersDef, charge: Fx) -> Result<AnswersKind, String> {
        let goes = Fx::from_cm(def.goes_cm.clamp(0, 20_000));
        if !(0..=10_000).contains(&def.hears_cm) || def.goes_cm > 20_000 || def.most == 0 {
            return Err(String::from("answers_fire: out of range"));
        }
        if charge == Fx::ZERO || goes < charge {
            return Err(String::from(
                "answers_fire is only for those with charges_cm, and goes_cm must not be less than that",
            ));
        }
        Ok(AnswersKind {
            hears: Fx::from_cm(def.hears_cm),
            goes,
            most: usize::from(def.most),
        })
    }
}
