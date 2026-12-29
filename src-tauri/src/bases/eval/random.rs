//! `random()`: no generator with a state, as a row is evaluated once for the sort and once for its
//! cells, which have to see the same number.

use std::hash::{DefaultHasher, Hash, Hasher};

use super::{Context, Value};

impl Context<'_> {
    /// A number from 0 to below 1, a hash of the time of the query, the path of the note, the call
    /// (`seed`) and the items of the list functions.
    pub(super) fn random(&self, seed: u64) -> Value {
        let mut hasher = DefaultHasher::new();
        (self.now.millis, &self.note.path, seed, self.positions()).hash(&mut hasher);
        // The 53 highest bits: a double holds them exactly, so the result never rounds up to 1.
        Value::Number((hasher.finish() >> 11) as f64 / (1u64 << 53) as f64)
    }
}
