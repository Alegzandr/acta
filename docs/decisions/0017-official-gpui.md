# 0017 - Official GPUI, Longbridge's redistribution dropped

Status: superseded by 0021. Was: accepted (2026-12-10, lead's decision under the user's full delegation). Supersedes ADR 0001 points 1, 3 and 7 and the `gpui-webview` part of ADR 0009.
Date: 2026-12-10

## Context
The user asked (2026-12-10) to move Acta onto the official GPUI and to stop depending on Longbridge's redistribution, then to release v0.7.0. Facts checked on 2026-12-10:

- **Official GPUI is published.** `gpui` 0.3.0 and `gpui_platform` 0.3.0 were published on crates.io on 2026-12-09 from `zed-industries/gpui` (Apache-2.0), with their sub-crates (`gpui-macros`, `gpui_util`, `gpui_sum_tree`, `gpui_platform_{windows,macos,linux}`, `gpui_renderer_wgpu`, ...) all pinned `=0.3.0` among themselves. ADR 0001 rejected official GPUI because 0.2.2 was 13 months old and `gpui_platform` was not published: both reasons are gone.
- **What Acta took from Longbridge** (`gpui-kit` 0.10.0 and what it brings): `gpui-pre` 0.3.12 (a weekly snapshot of `zed@d2a4fb6`, single crates.io owner, not Zed), `gpui-base` 0.10.0, `gpui-component` 0.10.0, `gpui-component-macros`, `gpui-kit-assets` 0.10.0, and on Windows `gpui-webview` 0.10.0 over `lb-wry` 0.53.3 (Longbridge's republication of `wry`). All Apache-2.0 (Lucide icons: ISC).
- **API distance.** Official 0.3.0 is newer than the `gpui-pre` snapshot. Seen while compiling `gpui-base` against it: `IntoElement` is now a blanket impl over `Element` (the explicit impls `gpui-base` keeps for `gpui-pre` collide; its own `gpui-fast` cfg already drops them), `Path` is no longer generic, `paint_layer` takes a closure only, `App::open_window` returns a `Task`, action registries use `FxHashMap`. About 60 first-pass errors in `gpui-base`, all mechanical.

### Inventory (what Acta uses, and where)
| Element | Used in | From |
|---|---|---|
| GPUI core: elements, styling, entities, actions (`actions!`, `#[derive(IntoElement)]`), windows, events, text system, assets trait, `application()` | acta-app, acta-terminal (every view), spikes/gpui-window | `gpui-pre` + `gpui_platform` via `gpui_kit::*` |
| `Input`, `InputState`, `Textarea`, `TextareaState`, `InputEvent`, `InputEditsEvent`, the input actions (`Escape`, `Enter`, `Undo`, `Redo`, `MoveUp`, `MoveDown`, `IndentInline`) and their key bindings | acta-app (search fields, titles, dialogs, pickers, note and entry editors, settings; about 30 files) | `gpui-component` input over `gpui-base` input (rope editor, IME, selection, undo) |
| `Theme`, `ThemeMode` (`Theme::change`, `Theme::update`), written from Acta's tokens | acta-app `theme.rs` | `gpui-component` theme |
| `window_border` (client-side decorations on Linux) | acta-app `shell.rs` | `gpui-component` |
| `editor_host` (Markdown parse into `BlockNode`, `InlineNode`, `Paragraph`, `TextMark`; `RenderContext`, `FlowPosition`, `LeafGeometry`) | acta-app `markdown_view`, `md_editor` | `gpui-base` text |
| `Scrollbar`, `ScrollbarMode`, `ScrollableMask` | acta-app `markdown_view` (code blocks) | `gpui-base` |
| Asset bundle behind Acta's own (`gpui_kit::assets::Assets`), for icons the components ask for | acta-app `icons.rs` | `gpui-kit-assets` (Lucide) |
| `gpui_kit::init` (component key bindings, theme global) | acta-app `main.rs`, acta-terminal example | `gpui-kit` |
| Linux platform choice (`gpui_kit::platform::linux(WindowingModes::X11)`) | spikes/chat-panel only | `gpui-pre-platform` |
| Web view host element (`gpui_webview::WebView`) and `wry` | acta-app chat panel and agent browser, Windows only | `gpui-webview`, `lb-wry` |
| Markdown parser `markdown =1.0.0`, `html5ever =0.27.0`, `syntect` + `two-face` highlighting | acta-app, acta-editor | crates.io, not Longbridge (pinned to the versions gpui-base used) |
| acta-editor | no GPUI at all | - |
| `spikes/gpui-window` (ADR 0001), `spikes/chat-panel` (ADR 0009) | standalone, own lockfiles | `gpui-kit`, `gpui-webview` |

## Decision
1. **GPUI from crates.io, exact pins**: `gpui = "=0.3.0"` and `gpui_platform = "=0.3.0"` (features `font-kit`, `x11`, `wayland`, `runtime_shaders`: what gpui-kit enabled), declared once in `[workspace.dependencies]`. No git dependency, so `deny.toml` keeps `allow-git = []`. Code imports `gpui::*` directly; the app starts with `gpui_platform::application()`.
2. **One option per element:**
   - GPUI core, `actions!`, `IntoElement` derive, platform: **provided by official GPUI**.
   - Inputs and textareas (with the rope editor, IME, selection, undo, key bindings), `Theme` / `ThemeMode`, `window_border`, `editor_host` and the text layer it needs, `Scrollbar` / `ScrollableMask`, the `init` that registers the input bindings: **vendored** from `gpui-base` 0.10.0 and `gpui-component` 0.10.0 (Apache-2.0, `longbridge/gpui-kit`) into a new workspace crate **`acta-ui`**, ported to GPUI 0.3.0. Only the modules Acta reaches are kept (pruned by module, not rewritten); the code-editor extras those modules need stay as they are. `acta-ui` carries `LICENSE-APACHE` and a `NOTICE` naming the source crates, versions and copyright (Longbridge, and Zed Industries where `gpui-base` itself notes it), its `license` is `Apache-2.0`, and each file changed for the port says so in a header line (Apache-2.0, 4 b). Rewriting the input stack was rejected: about 30,000 lines of IME, selection and undo behaviour that Acta must not change.
   - The asset fallback: **vendored**: the Lucide SVGs the kept components ask for are copied into `acta-ui` (with Lucide's ISC licence), served by Acta's `Assets` after its own icons; nothing else of `gpui-kit-assets`.
   - The web view host element: **adapted** from gpui-webview 0.10.0's Windows path into a new workspace crate **`acta-webview`** (Apache-2.0, with `LICENSE-APACHE` and a `NOTICE`, since it follows the original closely), over **upstream `wry` `=0.53.3`** from crates.io, re-exported as `acta_webview::wry`, and the `webview2-com =0.38.2` of that `wry`. `wry` is the cross-platform reference (WebView2, WKWebView, WebKitGTK) and the most solid base for all three systems; today the panel and the agent browser stay Windows-only, as ADR 0009 and 0010 decide (macOS and Linux keep the link; Linux would also need a GTK loop GPUI does not run), so `wry` is only a Windows dependency and nothing visible changes. `lb-wry` 0.53.3 differs from upstream 0.53.3 only by async builders (`build_async`, `build_as_child_async`), a `WebViewId<'_>` lifetime and a WebKitGTK `load_uri` change: Acta calls only `build_as_child`, so it relied on nothing that differs.
   - Markdown, HTML tokenizer, syntect, two-face: **unchanged** (already plain crates.io dependencies).
3. **Spikes**: `spikes/gpui-window` is **migrated** to official GPUI (91 lines; it stays the smallest proof that a GPUI window opens on a system). It keeps its input and theme demo through a path dependency on `crates/acta-ui`, so it is no longer fully standalone: a change to `acta-ui` can break it. `spikes/agent-browser` moves from `lb-wry` to upstream `wry =0.53.3`. `spikes/chat-panel` is **removed**: its allow-list lives on in acta-app (`chat.rs`), its web view layer is the one this ADR replaces, and its code stays in git history (commit `082d6b5`). ADR 0009 points there.
4. **Order of commits.** `acta-ui` lands first, beside `gpui-kit` (the workspace still builds). acta-terminal's view is embedded by acta-app with GPUI types in its signatures, so the two crates switch in one commit; the web view host is replaced in that same step (it needs GPUI's window). Each commit builds and passes clippy and tests.
5. **No behaviour change.** Visible behaviour, layout, colours (still written from `docs/design` tokens into the vendored `Theme`), key bindings and the agent-facing CLI / MCP output stay as they are. Where GPUI 0.3.0 changed behaviour under Acta (for example `open_window` returning a task), the call site keeps the old outcome.
6. **Upgrades stay deliberate** (ADR 0001, 7): bump `gpui` and `gpui_platform` together on a branch, read the release notes, run all three OS jobs. `acta-ui` follows GPUI, not Longbridge: later fixes from `gpui-kit` are taken by hand if wanted.

## Alternatives
- Stay on `gpui-kit`: what the user asked to leave; one republisher between Acta and Zed.
- `gpui` as a git rev of `zed-industries/gpui`: not needed now that 0.3.0 is on crates.io; would need an `allow-git` entry and a large fetch.
- Depend on `gpui-base` / `gpui-component` from crates.io against official GPUI: impossible, they pin `gpui-pre =0.3.12` under the renamed package.
- Rewrite inputs and the Markdown host on plain GPUI: weeks of work and a certain behaviour drift (IME, selection, undo).
- Keep `lb-wry` with upstream GPUI: still Longbridge; upstream `wry` is maintained by Tauri and is what `lb-wry` republishes.

## Consequences
- Acta owns a vendored UI layer (`acta-ui`). Bugs in it are ours to fix; its source and licence are recorded in its `NOTICE`.
- `scripts/licenses.sh` ships `acta-ui`'s and `acta-webview`'s `LICENSE-APACHE` and `NOTICE` and acta-ui's copied Lucide licence (cargo-about skips private workspace crates), and fails without them. `deny.toml` bans the Longbridge crates (`[bans]`, checked by CI's `deny` job), so they cannot come back through a new dependency.
- GPUI 0.3.0 tracks the latest stable Rust and makes no MSRV promise: the toolchain pin follows when a bump needs it.
- What cannot be checked in the Linux container that does the migration (Windows web views, macOS) is checked by CI on the three systems; anything needing real input is reported unverified.

## Changelog
- 2026-12-10: accepted.

## Evidence
As built on 2026-12-10, on `gpui-engineer/acta-ui`, `integration-engineer/webview`, `gpui-engineer/official-gpui`, `release-engineer/licences` and `gpui-engineer/launch-order`, reviewed by the reviewer (approved; its two should-fix findings applied):
- **acta-ui**: gpui-base modules kept: input (rope editor, IME, selection, undo, LSP-shaped extras), text (incl. `editor_host`), scrollbar, scrollable_mask, theme, and what they reach (dialog, popover, select, toast, tooltip, motion, root, ...); dropped: accordion, calendar, dock, grid_layout, resizable, slider, table, tabs, tree, most of plot, and others. gpui-component kept: input, theme, window_border, icon, menu, root, and what they reach; dropped: charts, dock, sidebar, table, tree, speech, the tree-sitter and syntect highlighter backends, and others. `gpui-component-macros` not needed. `instant`, `web-time` and `paste` (unmaintained) replaced by `std::time` and spelled-out colour helpers. 203 changed files carry `// Modified for Acta (ADR 0017)`; 45 are unchanged. Clippy: the original crates' `[lints.clippy]` table plus `#![allow(dead_code)]` (helpers only dropped modules called). 1,610 tests pass (vendored ones that need `gpui-fast` or gpui-base's test support were dropped).
- **Porting choices**: explicit `IntoElement` impls removed (blanket impl); `Path` non-generic, so plot's path cache went with the dropped charts; `paint_layer` closure-only (the layer is always pushed, the scrollbar still draws on top); `dismiss_system_notification` returns a task, detached; `acta_ui::open_window` (adapted from `gpui_kit::open_window`) returns a task. In acta-app the main window opening is a task: on a normal launch it is detached and a failure still logs and quits; on the updater path the updater window is removed only once the main window has opened (a test covers that order on a failed apply, `close_after_opening`; the normal updater path writes the same order inline), so the app never has zero windows.
- **Checks**: `cargo fmt`, clippy `-D warnings`, `cargo test --workspace` on Linux; CI clippy, test, build and the Windows smoke start green on Linux, macOS and Windows; `cargo deny check advisories sources bans` clean (serde moved from the yanked 1.0.229 to 1.0.230); `scripts/licenses.sh` run with cargo-about 0.9.3: no new licence id among the 101 crates the move brought in; no Longbridge crate in any `Cargo.lock`.
- **Smoke tests on Linux** (Xvfb, Mesa lavapipe, temporary data directory): the shell in dark and light themes with icons, a Markdown page, the palette and due-date inputs taking text through the test hooks, the Markdown editor with its caret, the embedded terminal (bash, and Claude Code's onboarding screen), the migrated spike; acta-editor's segmentation and caret tests; `acta-cli` (`--help`, `mcp` over stdio: `initialize` and `tools/list`, and its stdio tests).
- **Not verified**: the web views on Windows beyond CI's build and smoke start (placement, clipping, focus handback, a real page), anything on macOS beyond CI, typing by hand and IME, the client-side window border under a real compositor.
