//! The Markdown editor's model (components-editor.md 5, The editor), with
//! no GPUI: the draft as a string edited one byte range at a time, its
//! blocks and active block from the parser's positions, rendered-to-source
//! offsets, every command of the key table, HTML paste, undo grouping and
//! the dominant line ending. The live-preview element in acta-app draws and
//! drives it; everything here is testable without a window.
//!
//! The round-trip rule holds by construction: nothing here rewrites the
//! text except an [`Edit`], and an edit replaces one byte range.

pub mod chunks;
pub mod commands;
pub mod draft;
pub mod guard;
pub mod html;
pub mod lex;
pub mod map;
pub mod outline;
pub mod paste;
pub mod text;
pub mod undo;
pub mod view;

pub use commands::{Ctx, KeyResult, ListKind, Mark, SlashItem};
pub use draft::{Command, Draft, Formats};
pub use map::{InlineMap, inline_map};
pub use outline::{Block, BlockKind, Outline, active_blocks, blocks};
pub use paste::{Clipboard, PasteOutcome};
pub use text::{Change, Edit, LineEnding, Selection};
pub use undo::EditKind;
