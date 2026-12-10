// Modified for Acta (ADR 0017): ported to gpui 0.3.0.
use std::rc::Rc;

use crate::base::input::SyntaxContextProvider;

/// No tree-sitter support: no provider, engine falls back to heuristics.
pub(crate) fn syntax_context_provider(_language: &str) -> Option<Rc<dyn SyntaxContextProvider>> {
    None
}
