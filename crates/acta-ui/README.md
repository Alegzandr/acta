# acta-ui

Acta's vendored UI layer, decided in ADR 0017. It is **not Acta's own design**:
it is the part of Longbridge's [`gpui-base`](https://crates.io/crates/gpui-base)
and [`gpui-component`](https://crates.io/crates/gpui-component) 0.10.0
(Apache-2.0, `longbridge/gpui-kit`) that Acta uses, ported from `gpui-pre`
0.3.12 to the official [GPUI](https://crates.io/crates/gpui) 0.3.0. Provenance
and licences are in [`NOTICE`](NOTICE) and [`LICENSE-APACHE`](LICENSE-APACHE).
Acta's own look lives in `docs/design/` and is written into the vendored
`Theme` by acta-app.

## Layout

| Path | Source |
| --- | --- |
| `acta_ui::base` | `gpui_base` (rope input editor, IME, selection, undo, Markdown `editor_host`, `Scrollbar`, `ScrollableMask`, ...) |
| `acta_ui::component` | `gpui_component` (`Input`, `Textarea`, `Theme`, `window_border`, ...) |
| `acta_ui::Assets` | the icons the components draw (an `AssetSource`) |
| `acta_ui::init` | what `gpui_kit::init` did for these layers |
| `acta_ui::open_window` | `gpui_kit::open_window` (a window with a `base::Root`), now returning a task |

The module paths mirror the original crates, so `gpui_kit::component::X`
becomes `acta_ui::component::X` and `gpui_kit::base::X` becomes
`acta_ui::base::X`.

## What was kept

Only the modules the inputs, the theme, the window border, the Markdown host
and the scrollbars reach. Pruned by module: the charts and most of the plot
module (only the arc shape the progress circle draws is left), the dock,
calendars, sliders, tables, tabs, trees, sidebars and the other components
Acta does not use. The input stack's code-editor parts (LSP types,
completion, display map) stay, with their dependencies, so the behaviour of
the kept inputs does not change. Syntax highlighting was off in Acta's build
(no `tree-sitter` or `syntect` feature), so only its no-op path is kept.

## Lint settings

The vendored code keeps the clippy configuration the original crates shipped
with (`[lints.clippy]` in `Cargo.toml`): the `style` group allowed, and
`almost_complete_range`, `arc_with_non_send_sync`, `borrowed_box`,
`let_underscore_future`, `manual_is_multiple_of`, `map_entry`,
`module_inception`, `non_canonical_partial_ord_impl`,
`reversed_empty_ranges`, `single_range_in_vec_init`, `type_complexity` and
`useless_conversion` allowed (`dbg_macro`, `redundant_clone` and `todo`
denied). `src/lib.rs` also allows `dead_code`: helpers that only the dropped
modules called are left in the kept ones rather than cut out.

## Changing it

Fix bugs here as Acta's own. Upgrades follow GPUI (`gpui` and
`gpui_platform` together), not Longbridge: later `gpui-kit` fixes are taken by
hand if wanted. A file changed from the original says so on its first line.
