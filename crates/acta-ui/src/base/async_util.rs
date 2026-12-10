// Modified for Acta (ADR 0017): ported to gpui 0.3.0.
//! Cross-platform async channel primitives for native and WASM targets.

pub use smol::channel::{Receiver, Sender, unbounded};
