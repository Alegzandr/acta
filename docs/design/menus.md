# Acta design: menu bar and commands

Part of the Acta design system, written for the GPUI app (before 2026-12-24). It says what each part does. How it looks and how pages are laid out is in [DESIGN.md](../../DESIGN.md) and [electron.md](electron.md), which win. The index, with the direction and the principles, is [gpui.md](gpui.md). Section numbers are shared across all parts.

## 4. Spacing, sizing and layout (continued)

### 4.10 Menu bar and commands

**Status: approved by the user on 2026-12-16 (decisions in 4.10.12). Built on 2026-12-16 (branch `gpui-engineer/menus`, design review the same day); the items whose command does not exist yet and the context menus still to build are listed in PLAN.md.** The rewrites of 4.10.10 are made: 4.3, 4.8.5, 4.8.11, 5 (menus, palette, Menu bar), 6.1, 6.2 and the shortcuts page now describe what runs; where one of them and this section disagree, this section wins.

The user, 2026-12-16: "There are icons everywhere in our app; handy once you know them. But I think we now have enough features to design a good File, Edit… menu. Rethink how we arrange everything for the best UX."

#### 4.10.1 Why, and what changes in the Direction

The Direction's JetBrains row left out the "menu bar" with the action toolbar and gutter icons, because "an IDE's density of affordances is wrong for a record that is mostly read". That held while Acta had a dozen commands. It has well over 150 palette commands now (`commands.rs`), 15 titlebar controls on Windows, about 20 menus reached by right click or an `ellipsis` that has no tooltip, and 151 key bindings. What the user meets is the density the Direction feared, only spread out as icons, where each one has to be learnt by hovering it.

A menu bar is the opposite of that density when it is the **one named catalogue**: seven words in the titlebar, every command listed under them by name with its shortcut, nothing on screen until asked for. It costs about 290 px of titlebar on Windows and nothing on macOS, where the system bar exists anyway. It teaches: the palette needs you to guess a word, the menu shows you the words.

**The amendment**, added to the Direction: *Decided by the user on 2026-12-16: Acta has a menu bar, as the catalogue of its commands. One registry of commands feeds the menu bar, the palette, the context menus, the tooltips and the shortcuts page, so they cannot drift. Icons stay only for the few toggles used many times an hour. What stays refused from the JetBrains row: the action toolbar, gutter icons, hover popups and double-Shift.*

#### 4.10.2 Inventory (2026-12-16, from `crates/acta-app/src` and the design docs)

How often each is used is a judgment from the workflow the docs describe (reading a topic, working with Claude Code beside it), not a measurement: Acta collects no usage data, and will not.

**Titlebar today (Windows, 15 controls besides the window controls).**

| Control | Does | Also reachable by | Likely use | Note |
|---|---|---|---|---|
| Back, Forward (`arrow-left`, `arrow-right`) | Tab history | `Alt+Left/Right`, `Cmd+[ ]`, palette | Many times an hour | **No tooltip** (titlebar.rs:298, :307): breaks the tooltip rule (name + shortcut). |
| Search pill | Palette | `Mod+K`, `Mod+Shift+K` | Constant | Fine. |
| Projects toggle (`list-tree`) | Show/hide the tree | `Mod+B` (area), `Mod+1` (focus), Layout menu, palette | Several a day | Duplicates the left-sidebar toggle in the default layout. |
| Inbox, Knowledge toggles (`inbox`, `library`) | Go to the page (or the view) | Tree rows, `Mod+I`, `Mod+L`, palette | Daily | Third and fourth way to the same page. |
| Terminal (`square-terminal`) | Show/hide Claude Code sessions | ``Ctrl+` ``, `Mod+Shift+J`, palette | Many times an hour | Core; carries the busy dot. |
| Chat (`message-circle`, Windows) | Show/hide the chat | `Mod+Shift+H`, palette | Hourly | Carries the busy dot. |
| Agent browser (`globe`, Windows) | Show/hide | Palette, Layout menu | Rare by hand: Claude Code opens it | No key. |
| Claude Code (no project) (`terminal`) | Show/hide | `Ctrl+Alt+J`, palette | Weekly | Its icon differs from Terminal's by a frame only. |
| Claude Code sessions (`bot`) | Show/hide | Status bar Claude Code item, palette | Rare | Duplicates the status bar item. |
| Area toggles (`panel-left`, `panel-bottom`, `panel-right`) | Show/hide areas | `Mod+B`, `Mod+J`, `Mod+Shift+B`, Layout menu | Left: daily; bottom, right: rare (the view toggles show them) | Right click opens the Layout menu. |
| Layout menu (`panels-top-left`) | Views, areas, split, undo, reset | Palette | Rare | Its items are a View menu under another name. |

**Menus today** (right click, `Shift+F10`, or an `ellipsis`):

| Menu | Opened from | Items | Note |
|---|---|---|---|
| Tree row (tree.rs:333) | Right click, `Shift+F10` | Topic: Open, Open in new tab, Rename (`E`), Set status (`S`), Move to epic (`M`), Delete. Project, epic: Open, Open in new tab, Rename, Delete. Inbox, Knowledge: Open, Open in new tab | No Set due date (`D` works), no Set Report to (`R` works), no Start Claude Code here. Pinned rows (Contacts, Trash, Settings) have none. |
| View menu (shell_layout.rs:3489) | Header `ellipsis` "View actions", right click on a header, view tab or view toggle | Per view (Projects: Collapse all; Files: Show ignored files, Collapse all, Refresh `F5`, Open in VS Code), the four Move to, Split from group, Hide | Fine; stays (4.10.6). |
| Page tab | Right click | Inbox and Knowledge pages: the four Move to. **Other page tabs: no menu** | No Close tab, Close other tabs or Split right on a tab. |
| Entry (record_page.rs:4616) | Hover `ellipsis` (**no tooltip**), `Shift+F10` | Edit, Copy as Markdown, Change type, Delete | Copy as Markdown and Change type are **not in the palette** (orphans). |
| Question (questions.rs:2130) | Hover `ellipsis` (no tooltip), right click, `Shift+F10` | Mark answered (`A`), Edit (`E`), Set answer date (`D`), Clear answer date, Drop question, Move to (`M`), Delete | Labels differ from the palette's ("Edit" here, "Edit question" there). |
| Report to row | Right click, `Shift+F10` | Change person… (`R`), Mark reported, Go to {name}, Clear | "Change person…" vs the palette's "Set Report to…": two names, one command. |
| Folder row (folders.rs:2373) | Hover `ellipsis` (no tooltip), `Shift+F10` | Set as active here, Folder settings…, Show in Explorer, Copy path, Browse files, Show commits, Open in VS Code, Move up/down, Choose another folder…, Remove | Browse files and Show commits are **not in the palette**. Palette says "Make folder active", menu "Set as active here". |
| Folder switcher, branch menu | The page's folder row | Folders; Pull, Fetch, branches, New branch… | New branch… is **not in the palette**. |
| Document page (kb_page.rs:2902) | `ellipsis` (no tooltip) | Go to heading, Save as file, Move to…, Delete | Edit and History are text buttons; "Edit", "Show history", "Restore this version", "Open document or memory…", "Search knowledge…", "New document from file…", "Change kind to…" are in 6.1's list but **not in `commands.rs`**. |
| Contacts row, contact page | Right click, `Shift+F10`, `ellipsis` | Open, Rename (`F2`), Move to (`M`), Merge into…, Delete / Delete contact | Same command, "Delete" in one, "Delete contact" in the other. |
| Transcript page | `ellipsis`, `Shift+F10` | Process with Claude Code, Copy command, or Mark as not processed; Rename, Delete transcript | |
| Chat, agent browser headers | `ellipsis` "More" | Sign-in help, Sign out and clear chat data…; Open developer tools (`F12`), Clear browser data…; then the view menu | Clear browser data… is **not in the palette**. |
| Files row (files_view.rs:896) | Right click | Open, Open in default app, Show in Explorer, Show changes, Show file history, Copy path, Copy relative path | None of these is in the palette (acceptable: they act on a file row, 4.10.6). |
| File chip (attach_ui.rs:1638) | Right click, `Shift+F10` | View, Open in another app, Save as… (`Mod+S`), Remove | `Mod+S` is bound here only. |
| Markdown editor (md_editor) | Right click | Cut, Copy, Paste, Paste as plain text, Bold, Italic, Inline code, Link…, Turn into… | The only Cut/Copy/Paste in the app. |
| Status bar "N files being edited" | Click | Done with {file}, Show {file}, Delete the copy | |
| Voice model | `ellipsis` (no tooltip) | Delete model | |

**Icon-only buttons inside pages**, outside menus: the inbox note row's five hover icons, `corner-down-right` (make a topic), `arrow-right` (file to…), `inbox` (unfile), `pencil` (edit), `trash-2` (delete), **all without a tooltip and without a menu or a palette command**: the worst orphans in the app, reachable only by an unlabelled icon. Also without tooltips: the topic table's `plus`, toast `x`, the Settings zoom and text size `minus`/`plus`, every row `ellipsis` above.

**Keys and the palette.**
- *Hints written twice.* `Command::shortcut` (its keys from commands.rs:1047) hand-writes each command's keys beside the real bindings (shell.rs:320 to 430), and the spec is a third copy. They have already drifted: 6.1 gives `Mod+D` to "Open knowledge", and the keymap binds it **nowhere**.
- *Keys with no command* (no palette row, no menu, so no name and no way to learn them): `Mod+1` to `Mod+4` (focus Projects, page, terminal, chat), `Ctrl+Tab` / `Ctrl+Shift+Tab`, `Ctrl+PageUp/PageDown` (instances), `Mod+Enter` (open in new tab; 6.1 lists "Open in new tab" as a palette command, `commands.rs` has none).
- *No Quit* on Windows and Linux except the window's close button; on macOS the app menu holds only "Quit" (main.rs:408). **macOS has no Edit menu**, which 6.1 requires ("without it `Cmd+C`, `Cmd+V`, `Cmd+X`, `Cmd+A` and `Cmd+Z` do nothing inside the web view"): a defect to fix even if the rest of this spec were refused.
- *Three naming patterns* for the same kind of command: "Toggle terminal" (verb first), "Terminal: Show" (`{view}: Show`), "Projects: Collapse all" (object first). "Open trash", "Open settings" beside "Go to inbox", "Go to contacts".
- *One palette group* "Commands" for every command, so the palette cannot show where a command belongs.
- *Contrast.* A shortcut hint in `text.tertiary` on a highlighted menu or palette row (`fill.selected` over `bg.overlay`) measures **3.72** in dark (5.02 light), under AA; it is drawn that way today in every menu with hints and in the palette. Fixed in 4.10.5.

**Duplicates worth keeping**, because each serves a different moment: the tree's Inbox and Knowledge rows (where you are) and `Mod+I` / `Mod+L` (from anywhere); the status bar's Claude Code item (a signal) and a menu item (a command). **Duplicates to remove**: the Projects, Inbox, Knowledge, Sessions and Layout titlebar buttons (4.10.4).

#### 4.10.3 One registry, four surfaces

Every command is one entry of one registry (the `Command` enum of `commands.rs`, extended). An entry has:

| Field | What | Used by |
|---|---|---|
| Label key | The `cmd.*` catalogue key of its menu label (4.10.8) | All surfaces |
| Home | Its one place in the menu bar: menu, optional submenu, group; or **row-only** (4.10.6) | Menu bar, palette path |
| Action | The GPUI action it dispatches; the keymap binds keys to actions | Everything |
| Availability | From the existing `Context`: hidden, disabled or enabled, and checked or not | Menus disable, the palette hides (below) |
| Target | What it acts on: nothing, the page, the focused row else the page (6.1's rule for due dates) | Page menu header, palette path |

**Shortcut hints are read from the keymap**, never written by hand: on Windows and Linux, the hint of a command is the first binding of its action valid in the context it will run in (GPUI's `bindings_for_action`); on macOS the system draws the hints, under the rule of 4.10.5 (only bindings with no context); both formatted by the existing kbd rules (5, Keyboard shortcut hint). `Command::shortcut` is deleted. A test asserts that every key binding of `shell.rs`, `md_editor`, `due_picker` and the record pages is reachable from a registry entry or is listed as a navigation key (arrows, `Home`, `End`, `Esc`, `Tab`, type-ahead), and that every entry with a home has a label in both languages.

The four surfaces:
1. **The menu bar** (4.10.4, 4.10.5): every command with a home, in its place, **disabled rather than hidden** when it does not apply now, so the menu always shows where things are. Hidden only for what does not exist on this platform or has not been set up yet (the chat outside Windows; "Lock vault" before a vault exists).
2. **The palette** (5, Command palette): the same entries, **hidden when they do not apply** (unchanged: the palette acts, it does not teach), each row's path giving its home ("View › Layout") unless the command acts on a record, whose path then names the record as today ("Acta / Terminal / Embed the terminal").
3. **Context menus** (4.10.6): the entries that act on what was right-clicked, with the same labels, the same hints and in the order of their home menus.
4. **Tooltips** of the icon buttons that remain: the entry's label and hint, `ui::tip_keys` as today.

The **Keyboard shortcuts page** (components-app.md 5) groups its rows by home menu (File, Edit, View, Go, Page, Tools, Help), then the row-only keys under "Lists and tree", "Editors", "Terminal and chat" as today. It is generated from the registry, so it is complete by construction. A command is listed once, under its home menu; the row-only groups hold only what has no home. On Windows and Linux the Help group ends with "Menu bar" (`shortcuts.menu_bar`, pending in catalogue 10.4.27), keys `Alt` and `F10`: the menu bar's own keys are no registry entry, and without that row the page would not teach them.

#### 4.10.4 The titlebar on Windows and Linux

Left to right (replacing the content list of 4.3; heights, drag region, double-click and window controls unchanged):

1. App icon 16, x = 12, then 8 (unchanged).
2. **Menu bar**: File, Edit, View, Go, Page, Tools, Help (4.10.5), titles adjacent with no gap.
3. 12, **Left sidebar toggle** (`panel-left`, 28 x 28 ghost, selected while the left sidebar is shown; tooltip "Left sidebar" `Mod+B`; right click opens the Layout menu of 4.8.5, as the area toggles' right click did). It comes back to where it was before 2026-11-21: on the left, above the area it toggles. 12, not 8 (changed at the design review of 2026-12-16, to what was built): the titles carry 8 of padding, so 8 more would put the toggle 16 from "Help", the same step as between two titles, and it would read as an eighth title; 12 (20 from the text) marks the end of the menu bar.
4. 4, **Back** and **Forward** (unchanged, gap 4), now with tooltips: "Back" `Alt+←`, "Forward" `Alt+→` (`cmd.back`, `cmd.forward`).
5. 12, the **breadcrumb** (4.3, unchanged), then the drag region.
6. **Search** pill (unchanged: icon only under 1040 of window width).
7. 12, **Terminal** (`square-terminal`) and, on Windows, **Chat** (`message-circle`), gap 4: the view toggles of 4.8.5, unchanged in look, busy dot and right click (view menu). 12 after the search pill, as the build has always drawn it (the old 4.3 said 8).
8. 8, window controls (unchanged).

**What leaves the titlebar, and where it goes.**

| Control | Now reached by | Why it can go |
|---|---|---|
| Projects toggle | Left sidebar toggle (same thing in the default layout), View › Projects, `Mod+1` | Two buttons for one sidebar. |
| Inbox, Knowledge toggles | Tree rows, `Mod+I`, `Mod+L`, Go menu, View menu while they are views | They are pages; the tree already lists them under every project. |
| Agent browser toggle | View › Agent browser, palette | Claude Code opens it; a person rarely does. Its busy dot, while it is hidden, moves to the Terminal toggle and to its View menu item (components-app.md 5; added at the design review of 2026-12-16, the first build having dropped it). |
| Claude Code (no project) toggle | View › Claude Code (no project), Tools › New Claude Code (no project), `Ctrl+Alt+J` | Weekly use; its icon was the easiest to confuse with Terminal's. Its busy dot goes where the agent browser's does. |
| Claude Code sessions toggle | Status bar Claude Code item (unchanged), View menu | The status bar item is the better signal and already opens it. |
| Bottom and right sidebar toggles | View menu, `Mod+J`, `Mod+Shift+B`, the area header's `minus` to hide; the Terminal and Chat toggles show the right sidebar with their view | Rare by hand: views bring their area with them. |
| Layout menu | The View menu holds its items (4.10.5) | Same menu, now named. |

From 15 controls to 6 (5 outside Windows): Back, Forward, Search, Left sidebar, Terminal, Chat. Rule 1 of 4.8.11 ("every view always has a visible way back") is kept by the View menu, whose title is always visible (on narrow windows, inside the menu button below); 4.10.10 rewrites the rule.

**The rule for an icon in the titlebar** (new; a later feature that wants one must meet all three): it is used several times an hour; it is a toggle whose state is worth seeing at a glance, or the way to the palette; and its menu item and its key exist too, named in its tooltip. Nothing else earns titlebar space: the menu bar is where commands live.

**Menu bar title** (Windows and Linux): height 28, vertically centred in the 36 bar, padding 0 x 8, `radius.sm`, `type.menu` (13 / 18), no icon.

| State | Fill | Text | Contrast, dark / light |
|---|---|---|---|
| Rest | none | `text.secondary` | 8.02 / 6.82 on `bg.sunken` |
| Hover (no menu open) | `fill.hover` | `text.primary` | 11.64 / 10.86 |
| Open | `fill.selected` | `text.primary` | 10.73 / 10.28 |
| Keyboard focus (menu bar mode, nothing open) | focus ring inside (2px `focus.ring`, 7.26 / 5.33 against `bg.sunken`) | `text.primary` | as hover |
| Disabled (the Page menu on a page with nothing to do, 4.10.5) | none | `text.disabled` (exempt) | |
| Window inactive | none | `text.tertiary` | 6.18 / 5.33 |

Access keys are underlined (1px under the letter, the text's colour) only from the keyboard: while `Alt` is held, in menu bar mode (an `Alt` tap or `F10`, 4.10.7) and in a menu the keyboard opened (from menu bar mode, or `Alt+letter`); never at rest, and never in a menu opened or switched to with the pointer, even from menu bar mode (a click on a title there opens its menu without them; `Esc` back to menu bar mode shows them again). A key used in a menu the pointer opened (an arrow, `Left` / `Right` to the next menu, type-ahead) makes it the keyboard's and shows them, as native menus do: English **F**ile, **E**dit, **V**iew, **G**o, **P**age, **T**ools, **H**elp; French **F**ichier, **É**dition (`Alt+E`), **A**ffichage, A**l**ler, **P**age, **O**utils, A**i**de. Titles are part of no drag region; a click on one opens its menu; with a menu open, moving the pointer over another title opens that one (no click), as every desktop menu bar does.

**Widths** (Segoe UI at 13, measured with fontTools; Inter, on Linux, about 10% wider): English titles 19.4 + 21.8 + 27.4 + 16.5 + about 29 + 30.7 + 26.8 = about 172, plus 7 x 16 of padding = **about 284**; French 37.3 + 39.9 + 54.1 + 26.0 + about 29 + 33.4 + 26.0 = about 246, plus 112 = **about 358**. With the app icon, the left sidebar toggle, back and forward on the left (about 440 in all in English) and the search pill, Terminal, Chat and the window controls on the right (about 365), what is left for the breadcrumb and the drag region at 1440 x 900 is about 650 in English and 550 in French ("Rechercher" widens the pill); at 1920, about 1130 and 1030.

**Narrow windows.** When the breadcrumb would have less than 240 (measured on the previous frame, as the view tabs are, 4.8.4; in practice under about 1000 of window width in English, 1100 in French, the search pill having turned into its icon under 1040), the seven titles fold into one **menu button** (`menu`, 28 x 28 ghost, tooltip "Menu" with `Alt` as its hint) in their place. It opens a menu listing the seven menus as submenus, in order, with the same keys: `Alt` and `F10` focus it, `Alt+F` opens File's submenu directly. Nothing else changes; the breadcrumb's own collapse (4.3) still applies under that.

**Linux with server-side decorations** (4.3): the bar keeps the menu bar at its left; it is the only menu bar the window has. GPUI 0.3.0 cannot export a global menu (KDE, Unity appmenu); not planned.

**First run, key loss, open failed** (4.3: icon, "Acta", window controls only): no menu bar, since there is nothing to act on yet. "Quit Acta" stays the window's close button there.

#### 4.10.5 The menus

The menu panel is the context menu component of 5 with three additions for the menu bar: min width 220, max 360 (hints are wider than in a context menu); its top 2 below the title's bottom edge (y = 34) and its left edge 4 left of the title's, so the items' leading slot lines up under the title's text (title padding 8 = menu padding 4 + item padding 8, minus 4) and the labels start one slot and its 8 gap further, 24 right of it, in every menu alike; and a **check slot**: a `check` (or a 6 dot for a choice among several) sits in a 16 leading slot reserved on every item of every menu and submenu of the bar, so labels align from one menu to the next and hints keep the right edge (the folded menu button's list of the seven menus has no slot: it holds no check). Context menus and menus of choices without hints (the status picker, value pickers) keep the trailing `check` of 5.

**Submenus** (5 allowed them only for "Move to epic"; now one level, never deeper): the parent item has a trailing `chevron-right` 14 in `text.tertiary` instead of a hint; the submenu opens beside it at once on hover or `Right`, its first item level with the parent; it stays open while the pointer moves toward it (the triangle between the pointer and the submenu's near edge), and closes when the pointer rests on another item. No delay: principle 5.

**Hints on the highlighted row** turn `text.secondary` (4.83 dark, 6.42 light on `fill.selected` over `bg.overlay`); at rest they stay `text.tertiary` (4.74 / 5.92 on `bg.overlay`). This fixes the 3.72 of 4.10.2 in every menu and in the palette's selected row. Disabled items and their hints: `text.disabled`. A disabled item under the keyboard (a stop, 4.10.7) is highlighted with the same `fill.selected` as any other, so the highlight never changes tone as it moves.

**Destructive items** (Edit › Delete, the Trash page's Empty trash…, every context menu's Delete): `danger` text at rest (4.52 dark, 5.78 light on `bg.overlay`), last, after a separator. **Highlighted, the label turns `text.primary`** (8.08 / 11.37 on `fill.selected` over `bg.overlay`): `danger` on that row measures **3.54** in dark (4.90 light), under AA, and on `fill.hover` 3.85, so no fill keeps it readable. The item's place, its separator and its word carry the meaning while it is highlighted. Measured at the design review of 2026-12-16; this applies to every menu of 5, where the highlighted Delete was drawn in `danger` until then.

Below, "Mod" as everywhere; a hint is shown for Windows and Linux, then macOS where it differs. **New** marks a command or key that does not exist today. "Off" says when the item is disabled. Labels are the catalogue's (10.4, 10.4.27 for the new ones). French labels follow in 4.10.8 for the titles and in the catalogue for the items.

**File** (Fichier)

| Item | Hint | Off, or hidden | Note |
|---|---|---|---|
| New topic | `Mod+T` | Off with no active project | In the current epic, as today |
| New epic… | | Off with no active project | |
| New project… | | | |
| New contact | | | |
| New vault entry | | Hidden until the vault exists | components-vault.md 5 |
| New document from file… | | Off with no active project | In 6.1, **new** in `commands.rs` |
| — | | | |
| Capture a note | `Mod+N` | Off with no active project | |
| Add a transcript… | | Off unless a project, epic or topic page is open | |
| Attach files… | `Mod+Shift+A` | Off unless an editor that takes files has or last had focus | |
| — | | | |
| Back up… | | | `cmd.export` |
| Import… | | | |
| Hand over topics… | | | `cmd.handover` (built 2026-12-16) |
| Export for the client… | | Off with no active project | `cmd.client` (ADR 0024); also in the menu of a project |
| Restore from snapshot… | | | |
| — | | | |
| Close tab | `Mod+W` | Off with one tab | |
| Close other tabs | | Off with one tab | |
| Reopen closed tab | `Mod+Shift+T` **new** | Off with no closed tab | The browsers' key; the terminal passes it through (6.1) |
| — | | | |
| Open settings | `Mod+,` | | macOS: in the app menu as "Settings…" |
| — | | | |
| Quit Acta | Linux `Ctrl+Q` **new**, none while the terminal has focus (`Ctrl+Q` goes to the shell there, 6.1, so the hint follows the focus as Copy's does); Windows none (`Alt+F4` closes the window) | | **New** command; Windows and Linux only (macOS: app menu). Asks first while an install runs, as today |

**Edit** (Édition; macOS Édition too)

| Item | Hint | Off | Note |
|---|---|---|---|
| Undo | `Mod+Z` | Off with nothing to undo where focus is | The focused editor's undo, else Acta's (6.4). Off while the terminal has focus: `Mod+Z` belongs to Claude Code there |
| Redo | `Mod+Shift+Z` (Windows also `Ctrl+Y`) | Same | |
| — | | | |
| Cut | `Mod+X` | Off unless an editable selection | |
| Copy | `Mod+C` (terminal focused on Windows and Linux: `Ctrl+Shift+C`) | Off unless a selection | Routed to the focused editor, input, terminal or web view; the hint follows the focus so it never shows `Ctrl+C`, the interrupt, in a terminal |
| Paste | `Mod+V` (terminal: `Ctrl+Shift+V`) | Off unless focus takes text | |
| Paste as plain text | `Mod+Shift+V` | Off unless a Markdown editor has focus | |
| Select all | `Mod+A` | Off unless focus takes it | **New** as a command |
| — | | | |
| Rename | `F2` | Off unless the target can be renamed | Target: the focused row, else the open project, epic, topic, contact, transcript or vault entry |
| Move to… | `M` | Off unless the target can move | A topic to an epic, a question, a contact, a knowledge entry, a vault entry |
| Copy as Markdown | | Off unless a timeline entry has focus | Today only in the entry menu |
| — | | | |
| Delete | `Delete` (macOS `Cmd+Backspace`) | Off unless the target can be deleted; off on the Trash page (its own commands, Page menu) | `danger` text, last. Same target rule. Undoable, as today |

Find in page goes in Edit, after Select all, with `Mod+F`, when the file viewer's and the transcript's find are built (PLAN.md follow-ups), not before.

**View** (Affichage; macOS Présentation)

| Item | Hint | Off, or hidden | Note |
|---|---|---|---|
| Projects | | | Check while visible; choosing toggles (4.8.5 rule) |
| Inbox | | | Checked while the active tab shows it or it is a visible view. No hint: `Mod+I` is Go to inbox's key |
| Knowledge | | | Same; `Mod+L` is Go to knowledge base's |
| Terminal | ``Ctrl+` `` | | |
| Chat | `Mod+Shift+H` | Hidden outside Windows | |
| Agent browser | | Hidden outside Windows | |
| Claude Code (no project) | `Ctrl+Alt+J` (macOS `Cmd+Option+J`) | | |
| Claude Code sessions | | | |
| Files | `Mod+Shift+E` | | |
| Commits | `Mod+Shift+G` | | |
| — | | | |
| Left sidebar | `Mod+B` | | Check while shown |
| Bottom panel | `Mod+J` | | |
| Right sidebar | `Mod+Shift+B` | | |
| — | | | |
| Layout › | | | Split right `Mod+\`; Split down; Join groups (off unless split); — ; Move tab to next group; Move tab to previous group (off unless split); — ; Maximize focused area `Mod+Shift+Enter`; Grow focused area; Shrink focused area |
| Undo layout change | | Off with nothing to undo | |
| Reset layout | | | One click from the open View menu (4.8.11 rule 2) |
| — | | | |
| Theme › | | | System, Light, Dark (dot on the current) |
| Zoom › | | | Zoom in `Mod+=`; Zoom out `Mod+-`; Reset zoom `Mod+0`; — ; each step that fits (layout.md 4.9), dot on the applied one; — ; Increase terminal text size `Ctrl+Alt+=` (macOS `Cmd+Shift+=`); Decrease terminal text size |
| — | | | |
| Collapse all sections | `Mod+Shift+[` | Off unless something is unfolded | Disabled, where the palette hides (4.10.3) |
| Expand all sections | `Mod+Shift+]` | Off unless something is folded | |
| Show Markdown source | `Mod+Shift+M` | Off unless a Markdown editor has or last had focus | Check while shown; one menu item for the two palette labels "Show Markdown source" / "Show formatted text", which stay (they read better than "Markdown source: Show") |

Language, text size and the Claude Code options stay in Settings and the palette: they are set once, not toggled while working, and a menu of settings would duplicate the Settings page.

**Go** (Aller)

| Item | Hint | Off | Note |
|---|---|---|---|
| Search… | `Mod+K` | | **New** label for opening the palette ("Search" is the pill's word) |
| Go to topic… | `Mod+P` | | |
| Switch project… | `Mod+O` | | |
| Open document or memory… | `Mod+D` | Off with no active project | In 6.1; **bind `Mod+D`** and add the command (4.10.2) |
| Go to contact… | | | |
| Go to file… | | Off unless the Files view shows a folder | |
| Go to heading… | `Mod+Shift+O` | Off unless a document is open | |
| — | | | |
| Go to inbox | `Mod+I` | Off with no active project | |
| Go to knowledge base | `Mod+L` | Same | |
| Go to questions | | Same | |
| Go to contacts | | | |
| Go to vault | | Hidden until the vault exists | |
| Go to imports | | Hidden until Claude Code has made an import | components-app.md 5, Imports by Claude Code; with its build |
| Go to trash | | | Renamed from "Open trash" |
| — | | | |
| Back | `Alt+←` (macOS `Cmd+[`) | Off at the start of the tab's history | |
| Forward | `Alt+→` (macOS `Cmd+]`) | Off at its end | |
| — | | | |
| Next tab | `Ctrl+Tab` | Off with one tab | **New** command (the key exists) |
| Previous tab | `Ctrl+Shift+Tab` | Same | **New** command |
| — | | | |
| Focus Projects | `Mod+1` | | **New** commands for the existing keys, with the shortcuts page's labels (`shortcuts.focus_*`) |
| Focus the page area | `Mod+2` | | « Aller à la zone des pages »: not "Focus page", which would read as a place of the Go list (4.10.8 rule 4) |
| Focus the terminal | `Mod+3` | | |
| Focus the chat | `Mod+4` | Hidden outside Windows | |
| Focus next area | `F6` | | Moved here from the palette's layout list |
| Focus previous area | `Shift+F6` | | |

"Inbox" in View and "Go to inbox" in Go are one command each, not a duplicate: the first shows or hides a place in the layout, the second navigates (the same split 4.8.3 makes between Inbox as a view and as a page). With the default layout they do the same thing.

**Page** — the commands of the page in the focused group's active tab. Its title is always "Page", in the same place, so `Alt+P` and the pointer always find it; what it acts on is named by its **first line**, a header row (24, padding 0 x 8, the page's glyph 14 in `text.tertiary` then, 8 after it, its level and title in `type.small` `text.tertiary` (4.74 dark, 5.92 light on `bg.overlay`), truncated at 320; not an item, not focusable; a separator under it). The glyph is the one its tab shows (the status glyph of a topic, `layers`, `folder`, the knowledge kind icon, `user`, `trash-2`…). The words: a topic, epic or project by `level.topic`, `level.epic`, `level.project` with `{name}` = id and title ("Topic T-42 Embed the terminal", « Sujet T-42 Embed the terminal »); a document or memory by `kind.document` or `kind.memory`, then its id and title; any other page by its title alone, its glyph naming the kind ("Marie Dupont", "Trash"). The glyph sits in the 16 check slot's place, so the header's text starts where the items' labels do. On Settings, Keyboard shortcuts and the Contacts page, which have nothing of their own, the title is disabled (4.10.4) and opens nothing.

| Page | Items |
|---|---|
| Topic | Set status › (the six, hints `1` to `6`, dot on the current; the parent shows `S`); Set priority › (Critical, High, Medium, Low, None, hints `1` to `5`, a check on the current; `P`); Set due date… `D`; Clear due date (off without one); Set Report to… `R`; Clear Report to; Mark reported / Mark not reported (one item, its label by state; off without a person); — ; Working folders › (Switch active folder…; Set working folder…; Add working folder…; Show working folders; — ; Set commit mode…; Folder settings…; — ; Pull active folder; Fetch active folder; Switch branch of active folder…; New branch… **new** in the registry); — ; Copy id **new** in the registry (today the id line's button) |
| Epic | Set due date…, Clear due date, Set Report to…, Clear Report to, Mark reported; — ; Overview › (Show blocked topics, Show topics with no activity, Show topics done in the last 7 days, Show topics with a decision in the last 7 days, Show topics created in the last 7 days, Show questions past their answer date; — ; Show more / Show less); — ; Working folders ›; — ; Copy id |
| Project | Set due date…, Clear due date; — ; Add link… (off with 30); — ; Overview › (as for an epic, plus Show knowledge to check); — ; Working folders ›; — ; Copy id |
| Document or memory | Edit `E`, Show history, Restore this version (only in history), Save as file…, Change kind to memory / to document; — ; Mark as still true `V`, Mark as no longer true, Make live again, Merge into…, Keep both {a} and {b}, Replace {id} with this (each off unless it applies; the last two hidden without an open pair, they name ids) |
| Knowledge base | Review memories written by Claude Code, Show knowledge to check, Show superseded and retired, Find duplicate memories |
| Inbox | Show open notes, Show filed notes (dot on the current: the page's segmented filter, **new** commands) |
| Questions page | Show questions past their answer date |
| Contact | Set job title…, Set company…, Edit how to address them, Merge contact into… |
| Transcript | Set date… `D`, Add a person… `P`, Copy command `C`, Mark as not processed (off unless processed) |
| Trash | Restore selected `R`, Delete selected permanently… `Delete`, Empty trash… (danger, last) |
| Vault, vault entry | The commands of components-vault.md 5 (Keys and commands) for that page: Lock vault, Import passwords…; on an entry Copy password, Copy username, Copy one-time code, Reveal password, Generate password…, Claude Code access |
| File viewer tab | Show file history; Show source / Show rendered; Fit / Actual size (the viewer's text toggles, **new** commands) |

Rename, Move to… and Delete are not repeated here: their home is Edit, where they act on the focused row else on this page.

**Tools** (Outils)

| Item | Hint | Off, or hidden | Note |
|---|---|---|---|
| Start Claude Code here | ``Ctrl+Shift+` `` | Off on a page that owns nothing or at the limit | layout.md 4.5.1 |
| Restart Claude Code | | Off unless a session of this page is in view | |
| New Claude Code (no project) | | Off at its limit | |
| — | | | |
| New chat here | | Windows only; off on a page that owns nothing or at the limit | In 6.1, **new** in `commands.rs` |
| Open claude.ai in your browser | macOS and Linux `Mod+Shift+H` | | |
| Sign out and clear chat data… | | Windows only | |
| — | | | |
| New browser here | | Windows only; same rule | **New** in `commands.rs` |
| Open developer tools | `F12` (focus in the agent browser) | Off without a live page | Palette: "Agent browser: Open developer tools" |
| Clear browser data… | | Windows only | **New** in the registry |
| — | | | |
| Dictate / Stop dictating | `Mod+Shift+Space` | Off unless a multi-line editor has or last had focus | One item, label by state |
| — | | | |
| Open in VS Code | | Off unless Files or Commits shows a folder and VS Code was found | |
| — | | | |
| Lock vault / Unlock vault | | Hidden until the vault exists ("Create the vault…" before) | |
| — | | | |
| Set up Claude Code | | | Settings at Claude Code; in 6.1, **new** in `commands.rs` |
| Voice settings | | | |

**Help** (Aide)

| Item | Hint | Off, or hidden | Note |
|---|---|---|---|
| Keyboard shortcuts | `Mod+/` | | |
| Release notes | | | **New** command: what "Updated to 0.7.0" opens |
| Restart to update | | Hidden unless an update is ready | `cmd.restart_update` |
| — | | | |
| About Acta | | Windows and Linux (macOS: app menu) | **New**: Settings at About |

Help › Documentation (`cmd.guide`, `F1` on Windows and Linux) opens the Guide (components-app.md 5, Guide), first in the Help menu, above Keyboard shortcuts; it is added with the Guide's build, not before (2026-12-16, backlog specs).

**macOS** uses the system menu bar, built with GPUI 0.3.0's `cx.set_menus` from the same registry; Acta draws no menu titles in its titlebar. It adds the platform's own menus and moves three items:
- **Acta** (the app menu): About Acta; — ; Settings… `Cmd+,`; — ; Services (`MenuItem::os_submenu`); — ; Hide Acta `Cmd+H`, Hide others `Cmd+Option+H`, Show all; — ; Quit Acta `Cmd+Q`. File loses Open settings and Quit, Help loses About.
- **Edit** uses `MenuItem::os_action` with `OsAction::Undo`, `Redo`, `Cut`, `Copy`, `Paste`, `SelectAll`, so they reach the first responder, which the web views need (6.1).
- **Window**, between Tools and Help: Minimize `Cmd+M`, Zoom; — ; the window's name. Bring all to front is left out: Acta has one main window.
- French titles on macOS follow the system: Fichier, Édition, Présentation, Aller, Page, Outils, Fenêtre, Aide.
- macOS shows each item's key equivalent from the keymap by itself, so the hints cannot drift. **Only bindings with no context become native menu shortcuts.** GPUI 0.3.0's `set_menus` picks each item's key with `bindings_for_action(…).find_or_first(…)` against a fixed context (gpui_platform_macos platform.rs:346 to 414) and installs it as a key equivalent, and a `Cmd` key no view handles then falls through to the menu: a context-scoped key would fire its item from anywhere (`Cmd+Backspace`, bound only in the tree and inputs, shell.rs:426, would run Edit › Delete from the Markdown editor; `S`, `D`, `R` would become global). So an item whose keys are all context-scoped (Delete, Rename, Move to…, the Page menu's letters, Copy and Paste in the terminal) is given a menu-only action with no binding: it shows no hint on macOS, its keys keep working where they are bound, and the shortcuts page and the palette still teach them. The registry test checks it: no context-scoped binding on an action that a macOS menu item dispatches. Enabled state comes from `on_validate_app_menu_command`, asking the registry's availability; the checks, the Page menu's items and its header line need a rebuild, done with `set_menus` in `on_will_open_app_menu` and on navigation.

*As built (design review, 2026-12-16), accepted:*
- **A disabled item has no key equivalent on macOS.** GPUI 0.3.0 validates an item through its action, so an item that does not apply is given an action no view handles, and that action has no binding: while it is disabled the system menu shows no hint for it. The key itself still works wherever it applies (it is in the keymap, not only in the menu), the menus are rebuilt when they change, and the shortcuts page and the palette teach every key. Windows and Linux keep the hint on disabled items, in `text.disabled`.
- **Undo and Redo of the macOS Edit menu are Acta's**, not `OsAction::Undo` / `Redo`: they run the focused editor's undo, else Acta's (6.4). Cut, Copy, Paste and Select all are `OsAction`s and reach the first responder. This is right while macOS has no web view (the chat and the agent browser are Windows only); **when a web view comes to macOS**, Undo and Redo must reach the first responder while a web view has focus, else `Cmd+Z` typed in claude.ai would undo the last change in Acta. That is a condition of shipping a web view on macOS.

**Windows and Linux**: GPUI 0.3.0's `set_menus` only stores the menus there (`gpui_platform_windows` platform.rs:971). Acta does not go through it: it draws the titlebar menus from its own model (`menu_bar.rs`: menus, items, submenus, the Page header, marks, enabled state), the same model that `command_keys::gpui_menus` turns into GPUI menus for macOS. One builder still serves the three platforms; the drawn bar reads the model directly because GPUI's `Menu` has no place for the header line, the marks or a disabled item that keeps its hint (accepted at the design review of 2026-12-16; it replaces "from the same `Menu` values it gives macOS"). The model is built when a menu opens (4.10.9); the titles' own state (the Page title disabled) follows the current page on every frame.

#### 4.10.6 Context menus

A context menu is the part of the menu bar that applies to what was right-clicked (or reached with `Shift+F10`, the menu key, or a row's `ellipsis`), with three rules:

1. **Same command, same label, same hint** as in its home menu. The 2026-12-16 pairs that differ are renamed to the menu's label: "Set as active here" becomes "Make folder active", "Change person…" becomes "Set Report to…", "Edit" on a question stays "Edit" in its menu (its object is the row) and is "Edit question" in the palette (rule 3 of 4.10.8).
2. **Order**: open commands first (Open, Open in new tab `Mod+Enter`), then the target's Page-menu commands in their Page-menu order, then Tools commands that apply ("Start Claude Code here" on a project, epic or topic row), then File commands that act on the row ("Hand over topics…" on a project, epic or topic row, which ticks that row), then Edit's (Rename, Move to…, Copy…), then Delete, `danger`, last after a separator (highlighted, `text.primary`: 4.10.5). A separator between two groups. A menu has at most about 12 items; what is in a submenu in the menu bar is a submenu here too.
3. **Row-only commands** (a question, a folder, a file chip, a Files row, a note, an entry) live in their context menu and the palette, not in the menu bar: there are too many kinds of rows to list in seven menus, and their keys work only on the focused row. The shortcuts page lists their keys under "Lists and tree". Each is still a registry entry, so its label and hint are shared.

Changes this brings:

| Menu | Becomes |
|---|---|
| Tree, topic row | Open, Open in new tab; — ; Set status › `S`, Set priority › `P`, Set due date… `D`, Set Report to… `R`; — ; Start Claude Code here; — ; Hand over topics…; — ; Rename `F2`, Move to… `M`; — ; Delete. |
| Tree, project and epic rows | Open, Open in new tab; — ; New topic `Mod+T` (in that project or epic), Set due date… `D`, (epic) Set Report to… `R`; — ; Start Claude Code here; — ; Hand over topics…; — ; Rename `F2` (and Move to… for an epic, if moving epics between projects exists; not today); — ; Delete. |
| Tree, pinned rows (Contacts, Vault, Trash, Settings) | Open, Open in new tab (**new**: today none) |
| Page tab (every page, **new**) | Close tab `Mod+W`, Close other tabs; — ; Split right `Mod+\`, Move tab to next group, Move tab to previous group; then for Inbox and Knowledge the four Move to (as today) |
| Inbox note (**new**, replacing the five unlabelled hover icons as the complete path; the icons stay on hover, each with a tooltip) | Make topic, File…, Unfile (filed only), Edit `E`; — ; Delete (the labels of `inbox.make_topic`, `inbox.file_to` and the hover buttons). Each a new registry entry, row-only |
| Timeline entry | Edit `E`, Copy as Markdown, Change type ›; — ; Delete |
| Every `ellipsis` button | Tooltip "More" (`chat.more`, reused; renamed `common.more` when 10.4.27 moves into 10.4), and the same menu as right click |

Rename's hint is `F2` everywhere; `E` keeps working on rows (6.1), but one hint per command (`F2` works in every context, `E` not in a text field).

#### 4.10.7 Keyboard model and accessibility

**Opening the menu bar** (Windows and Linux):
- `Alt` pressed and released alone, with no key and no click in between, enters **menu bar mode**: the first title (or the menu button) takes the focus ring and access keys are underlined. `AltGr` (reported as `Ctrl+Alt`) never does, so French keyboards typing `@`, `#` or `{` never trigger it.
- `F10` does the same.
- `Alt+letter` opens that menu directly (4.10.4's access keys). No Acta binding uses `Alt` with a letter today (6.1 uses `Alt` with arrows only), so nothing collides.
- In the **terminal**, `Alt+letter` and `F10` go to the shell (readline's `Alt+B`, `Alt+F`; `F10` in Midnight Commander), as 6.1 already passes them; a bare `Alt` tap still enters menu bar mode, since a terminal receives nothing from it. In the **chat and agent browser web views** neither reaches Acta (6.1: everything not kept goes to the page): `F6` out of the web view first, or the pointer. `F10` is not added to the kept keys: claude.ai and arbitrary sites may use it.

**In menu bar mode**: `Left` / `Right` move between titles (wrapping); `Down`, `Enter` or `Space` opens the focused one; a letter opens the menu it is the access key of; `Esc` or `Alt` leaves and gives focus back to exactly where it was (6.2).

**In an open menu**: `Up` / `Down` move (wrapping, skipping separators, the header line and nothing else: disabled items are stops, so the menu can be read whole by keyboard, and `Enter` on one does nothing); `Home` / `End`; `Right` on a submenu item opens it with its first item highlighted, elsewhere moves to the next menu, open; `Left` closes a submenu, elsewhere moves to the previous menu; `Enter` or `Space` runs the item; type-ahead by first letters (5); `Esc` closes one level (submenu, menu, then menu bar mode); `Alt` or `F10` closes everything. A pointer click outside closes without acting. Running an item closes the menus first, then acts **on the target captured when the menu opened** (the element that had focus), so a command never acts on the menu.

**macOS**: the system's keyboard access (`Ctrl+F2`, or Full Keyboard Access) and VoiceOver come with the native menu bar.

**Accessibility.** GPUI 0.3.0 exposes no accessibility tree on Windows and Linux, so the drawn menu bar is not announced by screen readers, exactly like the rest of Acta's UI; when GPUI gains one, the roles are `menubar`, `menuitem` (with `aria-haspopup`), `menu`, `menuitemcheckbox` and `menuitemradio`, disabled as `aria-disabled`. Until then the menu bar is fully keyboard operable, every state shows by tone and focus ring and never by colour alone (checks are glyphs), and every text pair meets AA (4.10.4, 4.10.5). macOS gets the system's accessibility for free, which is one more reason to use the native bar there.

**Motion** (reconciled with 6.3 at the design review of 2026-12-16; the design system audit, decided by the user the same day, made every menu fade by opacity, and this line said no fade): a menu opened from a closed menu bar follows 6.3's menu row, opacity 0 to 1 over 120 ms ease-out, closing over 60 ms, nothing moving or scaling, and it takes keys from its first frame. **Moving to another title with a menu already open, and opening or changing a submenu, swap on the next frame with no fade**: sweeping the pointer or `Left` / `Right` across seven titles would otherwise flicker seven fades, and the panel is already there to explain where the next one comes from. With "reduce motion", nothing fades.

#### 4.10.8 Copy rules for command names

1. **One command, one label key**, used by the menu bar, context menus, the palette (with rule 3), tooltips and the shortcuts page. A screen that needs a different wording for the same command is a defect.
2. **Verb and object, sentence case** (copy.md 7), and a trailing `…` (U+2026) when the command asks for something before acting. Two exceptions, both in menus only: a **toggle** is named by what it shows, with a check ("Terminal", "Left sidebar", "Show Markdown source"); a **choice** is named by its value under its submenu ("Dark" under Theme).
3. **The palette adds what a menu gives for free**, by rule, never by a second hand-written label: a choice becomes "{submenu}: {value}" ("Theme: Dark", "Zoom: 150%", "Set status: Blocked"); an item of a view's own menu becomes "{view}: {item}" ("Terminal: Move to bottom panel", "Projects: Collapse all"); a command that reads alone keeps its label, whatever submenu it sits in ("Split right", never "Layout: Split right"); a toggle becomes "{object}: Show" or "{object}: Hide" by its state, as the views already are ("Terminal: Show", "Left sidebar: Hide"; French "Terminal : afficher" needs no article), which ends "Toggle terminal", "Toggle chat", "Toggle files" and the rest: they name the mechanism, not the result; a context menu item whose object is the row becomes verb plus object ("Edit question", "Delete contact").
4. **Places are "Go to {place}"** in the Go menu and the palette: "Go to trash" replaces "Open trash". Two platform names stay: "Open settings" (macOS "Settings…"), "Keyboard shortcuts".
5. **Delete** means: into the Trash with an undo toast, for records; removed with an undo toast, for things the Trash does not hold (a question, a folder from a level: "Remove"). "Move to trash" is not used: the undo toast and the Trash already say it, and one word for one act is shorter in a menu.
6. **French**: infinitive verbs ("Afficher", "Aller à"), sentence case, `…` without a space, menu titles as in 4.10.4 (Fichier, Édition, Affichage or Présentation on macOS, Aller, Page, Outils, Fenêtre, Aide).

#### 4.10.9 Edge cases

- **A command whose target vanished** while the menu was open (Claude Code deleted the topic): it does nothing and the menu closes; nothing is toasted, the page already shows the record gone (6.5).
- **Remote writes** never rebuild an open menu under the pointer: the availability is read when it opens and when a submenu opens.
- **A disabled item clicked**: nothing, the menu stays open.
- **Two windows**: each titlebar has its own menu bar acting on its window; on macOS the system bar acts on the key window.
- **Zoom** (layout.md 4.9): the titlebar and the menus zoom with the window, as everything does; the breadcrumb threshold of 4.10.4 is in zoomed pixels, so 200% folds the titles into the menu button sooner.
- **Errors**: a command that fails toasts as it does from the palette today; the menu adds no error state of its own.

#### 4.10.10 What changes elsewhere, with the build

All done on 2026-12-16: DESIGN.md (the JetBrains row and the amendment of 4.10.1) with the spec, the rest at the design review of the build, so the docs describe what runs.
- layout.md 4.2 and 4.3: the titlebar's content list as 4.10.4.
- workbench.md 4.8.5: the view toggles reduced to Terminal and Chat, the area toggles to the left one, the Layout menu replaced by View; 4.8.11 rule 1 becomes "every view is listed in the View menu, whose title is always visible, and keeps its key and palette command"; rule 2 "Reset layout is one click away in the open View menu, the palette, Settings and the move toast".
- components.md 5: Context menu (check slot, submenus one level, hint colour on the highlighted row), Command palette (path names the home; hint colour on the selected row), a new **Menu bar** entry pointing here.
- interaction.md 6.1: `Mod+Shift+T`, `Ctrl+Q` (Linux), `Alt`, `F10`, `Alt+letter`; the palette command lists replaced by "every registry entry"; `Mod+D` bound. 6.2: the menu bar is not an `F6` stop (it is reached by `Alt` and `F10`). 6.3: the menu bar's motion (4.10.7).
- components-app.md 5, Keyboard shortcuts page: groups by home menu.
- catalogue.md: 10.4.27.
- screens.md: 8.58 points to the wireframes of 4.10.11.
- checklist.md: "every new command has a registry entry with a home or is row-only; no hand-written hint; no new titlebar icon without 4.10.4's three conditions".

#### 4.10.11 Wireframes (dark)

Schematic: ASCII cannot hold the text at its size, so the drawings are not to scale horizontally; the pixel values are in 4.10.4 and 4.10.5. `[a]` is the app icon, `[|]` the left sidebar toggle (selected), `[<] [>]` back and forward, `[>_]` the Terminal toggle, `[o]` the Chat toggle, `v` a check in the leading slot, `>` a submenu.

**1440 x 900, English, the View menu open from the keyboard** (`Alt`, `Right`, `Right`, `Down`). The menu floats over the tree and the page; its text lines up under "View". The titles are `text.secondary` on `bg.sunken`, "View" is open (`fill.selected`, `text.primary`), the Terminal toggle is selected because the Terminal view is visible (right sidebar, not drawn here).

```
+------------------------------------------------------------------------------------------------------------------------------------------+
| [a] File  Edit [View] Go  Page  Tools  Help  [|]  [<] [>]  Acta / Terminal / Embed the terminal [Search  Ctrl K]  [>_] [o]    -   []   X |
+----------------------+-------------------------------------------------------------------------------------------------------------------+
| v Acta     +------------------------------------------+project                                                                           |
|     [i] Inb| v Projects                               |----------------------------                                                      |
|     [k] Kno|   Inbox                                  |ude Code                                                                          |
|   v Core UI|   Knowledge                              |ows.                                                                              |
|       (v) A| v Terminal                        Ctrl ` | the fix                                                                          |
|       (.) S|   Chat                      Ctrl Shift H |                                                                                  |
|   v Termina|   Agent browser                          |                                                                                  |
|      [(.) E|   Claude Code (no project)    Ctrl Alt J |                                                                                  |
|       (=) S|   Claude Code sessions                   |the project                                                                       |
|       (-) L|   Files                     Ctrl Shift E |e agent                                                                           |
|       > 3 c|   Commits                   Ctrl Shift G |                                                                                  |
| > Atlas    |  --------------------------------------  |                                                                                  |
| > Field not| v Left sidebar                    Ctrl B |                                                                                  |
|            |   Bottom panel                    Ctrl J |rmat                                                                              |
|            | v Right sidebar             Ctrl Shift B |rmats                                                                             |
|            |  --------------------------------------  |                                                                                  |
|            |   Layout                               > |ec                                                                                |
|            |   Undo layout change                     |                                                                                  |
|            |   Reset layout                           |                                                                                  |
|            |  --------------------------------------  |                                                                                  |
|            |   Theme                                > |                                                                                  |
|            |   Zoom                                 > |                                                                                  |
|            |  --------------------------------------  |                                                                                  |
|            |   Collapse all sections     Ctrl Shift [ |                                                                                  |
|            |   Expand all sections       Ctrl Shift ] |                                                                                  |
|            |   Show Markdown source      Ctrl Shift M |                                                                                  |
|            +------------------------------------------+                                                                                  |
|                      |                                                                                                                   |
+----------------------+-------------------------------------------------------------------------------------------------------------------+
```

**1920 x 1080, English, the Page menu open on topic T-42.** Its header line names the target; Rename, Move to… and Delete are in Edit, not here. Set status shows its key `S` before the submenu chevron.

```
+----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [a] File  Edit  View  Go [Page] Tools  Help  [|]  [<] [>]  Acta / Terminal / Embed the terminal                                               [Search  Ctrl K]  [>_] [o]    -   []   X |
+----------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               | +------------------------------------------+                                                                                                                    |
|     [i] Inbox      4 | | [.] Topic T-42 Embed the terminal        |----------------                                                                                                    |
|     [k] Knowledge    | |  --------------------------------------  |                                                                                                                    |
|   v Core UI          | |   Set status                        S  > |                                                                                                                    |
|       (v) App shell  | |   Set due date...                      D |                                                                                                                    |
|       (.) Sidebar t..| |   Clear due date                         |                                                                                                                    |
|   v Terminal         | |   Set Report to...                     R |                                                                                                                    |
|      [(.) Embed th..]| |   Clear Report to                        |                                                                                                                    |
|       (=) Scrollback | |   Mark reported                          |                                                                                                                    |
|       (-) Links      | |  --------------------------------------  |                                                                                                                    |
|       > 3 closed     | |   Working folders                      > |                                                                                                                    |
| > Atlas              | |  --------------------------------------  |                                                                                                                    |
| > Field notes        | |   Copy id                                |                                                                                                                    |
|                      | +------------------------------------------+                                                                                                                    |
|                      |     until March, or must both formats                                                                                                                           |
|                      |     ship together?                                                                                                                                              |
|                      |     Asked Marie - Answer by 12 Dec                                                                                                                              |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
|                      |                                                                                                                                                                 |
+----------------------+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

**Titlebar variants.** 1440 in French (the breadcrumb truncates first; the titles never do). About 960 wide in English: the titles folded into the menu button `[=]` and the search pill as its icon `[s]`. macOS at 1440: traffic lights, no titles (the system bar holds the menus), no Chat (not on macOS yet).

```
+------------------------------------------------------------------------------------------------------------------------------------------+
| [a] Fichier  Édition  Affichage  Aller  Page  Outils  Aide  [|]  [<] [>]  Acta / Term...    [Rechercher  Ctrl K]  [>_] [o]    -   []   X |
+------------------------------------------------------------------------------------------------------------------------------------------+
+----------------------------------------------------------------------------------------------+
| [a] [=]  [|]  [<] [>]  Acta / Terminal / Embed the terminal      [s]  [>_] [o]    -   []   X |
+----------------------------------------------------------------------------------------------+
+------------------------------------------------------------------------------------------------------------------------------------------+
| (o)(o)(o)  [|]  [<] [>]  Acta / Terminal / Embed the terminal                                                      [Search  Cmd K]  [>_] |
+------------------------------------------------------------------------------------------------------------------------------------------+
```

#### 4.10.12 Decisions

Decided by the user on 2026-12-16, each as recommended in the proposal; the two keys were accepted by the lead, the user not objecting.

1. **The Direction is amended**: Acta has a menu bar, as the catalogue of its commands; the action toolbar and gutter icons stay refused (DESIGN.md, Direction).
2. **The fifth menu is a fixed "Page"**, in the same place on every page, its target named on its first line (4.10.5). A title that followed the page ("Topic", "Epic") was refused: it would move Tools and Help and change its access key on every navigation.
3. **Six titlebar controls**: Back, Forward, Search, Left sidebar, Terminal, Chat (Chat on Windows only, so five elsewhere). The bottom and right sidebar toggles leave with the rest (4.10.4).
4. **The menu bar is always visible on Windows and Linux**, folding into one menu button on narrow windows (4.10.4); there is no hidden-until-`Alt` mode and no setting for it.
5. **Two new keys**: `Mod+Shift+T` reopens the closed tab; `Ctrl+Q` quits on Linux (Windows keeps `Alt+F4`).

#### 4.10.13 Commands specified after the menu bar (2026-12-16, built in Electron 2026-12-25)

Built. The commands' ids and words are in `src/renderer/commands/registry.ts`, where they differ from the keys below.

The menu items of 4.10.5 whose command did not exist with the menu bar, and the context menus of 4.10.6 left then, each with the spec it runs and its label key, so each can be built without a design question. A command whose behaviour already exists in a page (an `ellipsis` menu, a button) gets a registry entry that runs that same code path; nothing below changes what it does.

| Command | Home | Label key | What it does, and where it is specified |
|---|---|---|---|
| New document from file… | File | `cmd.kb_from_file` | components-knowledge.md 5, New document from file |
| Copy as Markdown | Edit | `entry.copy_markdown` | Copies the focused timeline entry's body as stored (its Markdown, no header, no author, no date), as the entry menu does, then the short toast "Copied" (`common.copied`, gone after 2 s): the clipboard is not visible, so this is not a toast for something already seen. Off unless a timeline entry has focus |
| Restart to update | Help | `cmd.restart_update` | What the update indicator does when activated (components.md 5, Update indicator): restarts into the downloaded version and restores the window, tabs and sessions. Hidden unless an update is ready |
| New chat here | Tools | `tool.chat_new` | What the Chat view's `plus` does (layout.md 4.5.1, Chats): a new chat instance owned by the active page, shown and focused. Off at 3 chats on the page; Windows only |
| New browser here | Tools | `tool.browser_new` | What the Agent browser view's `plus` does (layout.md 4.5.1, Agent browsers). Off at 3 browsers on the page; Windows only |
| Clear browser data… | Tools | `cmd.clear_browser` | The agent browser's menu item, with its confirmation (components-app.md 5, Agent browser, "Clear browser data..."); Windows only |
| Show open notes, Show filed notes | Page (Inbox) | `cmd.inbox_open`, `cmd.inbox_filed` | Set the inbox's segmented filter (stacked page) to Open or Filed, a dot on the current one. On a fitted inbox both regions show at once, so the two items move the keyboard focus to the Open region or the Filed region instead (unfolding Filed when it is folded, components-records.md 5, Section fold), and carry no dot |
| Show file history | Page (File viewer) | `files.history` | As the viewer strip's `history` button (components-repo.md 5.R.4) |
| Show source / Show rendered | Page (File viewer) | `cmd.viewer_source`, `cmd.viewer_rendered` | One item, labelled by the state, as the strip's segmented control "Rendered" / "Source"; only on a Markdown file |
| Fit image / Image at actual size | Page (File viewer) | `cmd.viewer_fit`, `cmd.viewer_actual` (new, catalogue 10.4.28) | One item, labelled by the state, as `0` and the strip's "Fit" / "Actual size"; only on an image. The palette and the shortcuts page use these labels, which read alone (4.10.8 rule 3); the strip keeps its short words |
| Copy id | Page (topic, epic, project) | `meta.copy_id` | Copies the record's id ("T-42", "E-3", "P-1"; no title), as the meta line's id control does; that control, when it is shown, reads "Copied" for 1.5 s as when it is activated (components-records.md 5, Meta line). From the menu or the palette it also shows the short toast "Copied" (`common.copied`, gone after 2 s), since the id control may be out of view and the clipboard never is in view; a project shows no id on its page, so there the toast is the only feedback |
| New branch… | Page › Working folders | `cmd.new_branch` | Opens the active folder's branch selector already turned into its name field (components-folders.md 5, Pull and branch), anchored under the folder row's branch; off when the active folder is not in git or not found. From the palette with the page's folder row not in view, the page first scrolls (or its Properties region does) to bring the row into view, as a reveal (components-records.md 5, Reveal) |
| Edit | Page (document or memory) | `common.edit` | The reading view's Edit `E` (components-knowledge.md 5): the document editor, or the memory's in-place editor |
| Show history | Page (document or memory) | `kb.show_history` | The reading view's History `H`; on a fitted page, focus moves to the History region and selects its newest row |
| Restore this version | Page (document or memory) | `history.restore` | The history notice's button, on the revision selected; present only while a past revision is shown |
| Change kind to memory / to document | Page (document or memory) | `cmd.kb_to_memory`, `cmd.kb_to_document` | components-knowledge.md 5, Change kind |
| New vault entry | File | (components-vault.md 5) | Built with the vault views, not here |
| Go to imports | Go | `cmd.imports_go` | Opens the Imports page (components-app.md 5, Imports by Claude Code). Hidden until an import exists |
| Undo import {id}… | Page (Imports) | `cmd.import_undo` | Opens the undo confirmation for the row under the cursor, else the active project's newest import; off when that one cannot be undone, and absent from the palette then |
| Fill from this folder with Claude Code | Row-only (Getting started, palette) | `cmd.fill` | Runs `/acta:init` in the project page's session, as File with Claude Code runs triage; only on a project page with a working folder |

Context menus of 4.10.6 built with them, and what each item runs:
- **Page tab** (right click on a tab, `Shift+F10` on a focused tab): Close tab, Close other tabs, Split right, Move tab to next group, Move tab to previous group: the registry's commands, acting on that tab, not on the active one (the target captured at open, 4.10.7); for Inbox and Knowledge the four "Move to" items of workbench.md 4.8.6, as today. Close other tabs is off with one tab; the two Move tab items are off unless the area is split (or, for Split right, off at three groups).
- **Pinned tree rows** (Contacts, Vault, Trash, Settings): Open, Open in new tab `Mod+Enter`. Nothing else: these pages have no Page-menu commands that apply from the tree.
- **Inbox note**: Make topic, File…, Unfile (filed notes only), Edit `E`; separator; Delete. Each runs the hover button of the same name (components-records.md 5, Note card; Filing a note by hand), on that note; `Delete` is `danger`, last, and its toast and undo are the card's.
- **Timeline entry**: Edit `E`, Copy as Markdown, Change type ›; separator; Delete: as the entry's `ellipsis` menu today (components-records.md 5, Timeline entry), now registry entries, the submenu holding the entry types with a `check` on the current one.
- **Tree rows, the missing items**: "New topic" `Mod+T` on a project row (a topic at the project's top level) and an epic row (in that epic), as the row's hover `plus`; "Set Report to…" `R` on epic and topic rows, the Report to popover of components-questions.md 5 anchored to the row; "Start Claude Code here" on project, epic and topic rows, as layout.md 4.5.1 (it opens that row's page first if it is not the active one, since a session belongs to the page it was started from, then starts the session there).
