// Modified for Acta (ADR 0017): ported to gpui 0.3.0.
mod language_name;
pub use crate::base::input::{
    Diagnostic, DiagnosticEntry, DiagnosticRelatedInformation, DiagnosticSet, DiagnosticSeverity,
    DiagnosticSummary, DiagnosticTag, RelatedInformation,
};
pub(crate) use language_name::language_name;

mod diagnostic_styles;
pub(crate) use diagnostic_styles::*;

// The lighter highlighter, used when tree-sitter is not enabled.

pub(crate) fn input_highlighter_factory() -> crate::base::input::InputHighlighterFactory {
    std::rc::Rc::new(|_| None)
}

// Native implementation with full tree-sitter support

// WASM stub implementation (no tree-sitter support or disabled)
mod wasm_stub;
pub use wasm_stub::*;
