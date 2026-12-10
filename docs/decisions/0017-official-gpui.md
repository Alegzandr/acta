# 0017 - Official GPUI, Longbridge's redistribution dropped

Status: accepted (2026-12-10, lead's decision under the user's full delegation). Supersedes ADR 0001 points 1, 3 and 7 and the `gpui-webview` part of ADR 0009.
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
   - The web view host element: **rewritten** in acta-app over **upstream `wry`** from crates.io (exact pin) and the `webview2-com` of that `wry`. `wry` is the cross-platform reference (WebView2, WKWebView, WebKitGTK) and the most solid base for all three systems; today the panel and the agent browser stay Windows-only, as ADR 0009 and 0010 decide (macOS and Linux keep the link; Linux would also need a GTK loop GPUI does not run), so nothing visible changes. The integration engineer compares `lb-wry` with upstream `wry` 0.53.3 and records any difference Acta relied on.
   - Markdown, HTML tokenizer, syntect, two-face: **unchanged** (already plain crates.io dependencies).
3. **Spikes**: `spikes/gpui-window` is **migrated** to official GPUI (91 lines; it stays the smallest proof that a GPUI window opens on a system). `spikes/chat-panel` is **removed**: its allow-list lives on in acta-app (`chat.rs`), its web view layer is the one this ADR replaces, and its code stays in git history (commit `082d6b5`). ADR 0009 points there.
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
- `scripts/licenses.sh` must ship `acta-ui`'s `LICENSE-APACHE` and `NOTICE` (cargo-about skips private workspace crates) and the copied Lucide licence.
- GPUI 0.3.0 tracks the latest stable Rust and makes no MSRV promise: the toolchain pin follows when a bump needs it.
- What cannot be checked in the Linux container that does the migration (Windows web views, macOS) is checked by CI on the three systems; anything needing real input is reported unverified.

## Changelog
- 2026-12-10: accepted.

## Evidence
To be completed with the as-built notes of the migration branches.
