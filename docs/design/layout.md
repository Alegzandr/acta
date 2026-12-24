# Acta design: spacing, sizing and the app shell

Part of the Acta design system. [DESIGN.md](../../DESIGN.md) is the index: direction, principles and the never-list; the review checklist is [checklist.md](checklist.md). Section numbers are shared across all parts.

## 4. Spacing, sizing and layout

### 4.1 Scales

- **Spacing** (`space.*`): 2, 4, 8, 12, 16, 24, 32, 48. Nothing else. 4 inside a control, 8 between related items, 12/16 inside containers, 24 between sections, 32 of page padding in the stacked layout, 24 inside a region of a fitted page (4.2.2). Every gap, padding and margin in the code is one of these values (decided by the user on 2026-12-16, from the design system audit): the one other kind of value is a padding **derived** to centre a line in a fixed row, (row height minus line height) / 2, such as 6 + 20 + 6 in a Markdown table cell of 32 or a notice's first line of 28; the row height is what sits on the scale. A gap of 6 between an icon and its text is 8 (related items) or 4 (inside a control); an indent of 14 or 22 is 16 or 24.
- **Control heights**: 28 default (buttons, inputs, segmented control, tree rows); 24 compact (icon buttons inside rows, titlebar controls on macOS); 32 for palette rows, 28 for menu rows (5, Context menu); 44 for the palette input. Minimum pointer target is 24 x 24.
- **Density**: one density. Tree row 28, menu row 28, palette row 32, timeline entries separated by 32 (space, never a divider), note cards by 8.
- **Radii** (softened 2026-11-21 at the user's request): `radius.xs` 4 (kbd, inline code, checkbox, Claude Code mark, progress bars); `radius.sm` 6 (buttons, inputs, segmented controls, chips, tree and list rows, menu and palette rows); `radius.md` 8 (tooltips, code blocks); `radius.lg` 10 (panels, note cards, editors, notices, the decision entry box, menus, toasts); `radius.xl` 12 (palette, dialogs, quick capture, updater window). A row inside a padded container takes the container's radius minus the padding (a menu's 10 minus its 4), so the corners stay concentric. Hover and selection fills are inset pills, never full-bleed: tree rows sit 8 inside the sidebar, menu rows 4 inside the menu, and list rows in a page region hang 8 into its padding so their text stays on the region's edge. Docked panes (titlebar, sidebar, tool windows, status bar) stay square: they share edges with the window and with each other. Circles only for the human author mark, unread dot, scrollbar thumb and the nodes of the commit graph (components-repo.md 5.R.6).
- **Borders vs shadows**: panes are separated by a 1px `border.subtle` line and a surface step, never a shadow. Containers on `bg.base` use `bg.raised` plus a 1px `border.subtle` outline. Only floating layers (palette, menu, dialog, tooltip, toast) get `shadow.overlay`, always together with a 1px `border.default` outline, because a shadow alone disappears on a dark surface.
- **Icons**: **Lucide** (ISC license; a subset derived from Feather is MIT), embedded as SVG, only the icons listed in the design docs. Rendered at 16 (default) or 14 (status glyphs in the tree, entry type icons), exported with `stroke-width="1.5"` on the 24 grid so strokes land at 1px at 16. Colour is `text.secondary` at rest and `text.primary` on hover or selection, unless a token above says otherwise. Icons are never filled, never inside coloured circles, and an icon-only button always has a tooltip with its shortcut.

### 4.2 App shell

```
+------------------------------------------------------------------------------------------+
| Titlebar 36: menus, left sidebar, back, forward, breadcrumb ... search, terminal, chat   |
+---------------+------------------------------------+-------------------------------------+
| Left sidebar  | Tab bar 32 (only with 2+ tabs)     | Right sidebar (hidden by default)   |
| header 28     +------------------------------------+ header 28: Terminal | Chat          |
| Projects      | Page area, bg.base                 | the active view                     |
| bg.sunken     | flexible, min 420                  | 648 = 80 columns                    |
| 260           | page grid, 4.2.2: head + regions   | (view min to 60% window)            |
|               +------------------------------------+                                     |
|               | Bottom panel (hidden), header 28   |                                     |
|               | 320 (view min to 70% of the body)  |                                     |
+---------------+------------------------------------+-------------------------------------+
| Status bar 24: project, Claude Code                                   update, version    |
+------------------------------------------------------------------------------------------+
```

Five regions, each with one job: the tree finds, the page reads and writes, tool windows run things beside it, the titlebar says where you are, the status bar says what Acta is connected to. This is the **default** arrangement. The four areas (left sidebar, page area, right sidebar, bottom panel) and the views in them can be shown, hidden, resized and moved, and nothing moved is ever hard to put back: the model, the drag and drop, persistence and recovery are in 4.8 ([workbench.md](workbench.md)), which wins where this section and it disagree.

- **Sidebar: one tree, every project.** Top-level rows are projects, each collapsible. Under an expanded project: its Inbox and Knowledge rows (and its Vault row while it or one of its epics holds a vault entry, components-vault.md 5), then the topics that belong to no epic, then the epics with their topics; closed topics fold under one "3 closed" row per group. Opening a page reveals its row. Pinned at the bottom, outside the scroll, above a 1px `border.subtle` line: the Vault row (`key-round`; only once the vault exists, components-vault.md 5), the Contacts row (`users`; only once a contact exists, components-contacts.md 5), the Trash row (`trash-2`) and the Settings row (`settings`). The tree is the Projects view (4.8.3); in the left sidebar it sits under the area header "Projects" (4.8.4), which is how it is moved. Width 260, resizable from 200 to 60% of the window, hidden with `Mod+B`. Structure, geometry, signals, long trees and empty states are in 4.2.1; the row is in 5 (Tree row).
- **Page area: one page per tab.** A page is a topic, an epic, a project, an inbox, a knowledge base, a document or memory, a questions page, the contacts page, a contact page, the trash, settings or the shortcuts list. Every record page has the same skeleton: title, properties block, then its sections. Section order in a topic is fixed: title, properties (status, due and report to when set, epic, folders, then the meta line with id and updated), current state, description, questions, transcripts (components-transcripts.md 5), knowledge, timeline; the timeline is last because it is the only unbounded section. An epic page: title, properties (progress, due and report to when set, folders, the meta line), the collapsed "Needs attention" section when something applies, description, questions, transcripts, knowledge, topic table. A project page: title, properties (progress, due when set, folders, the meta line), Overview, description, questions, knowledge, topic table grouped by epic. The Overview (components-records.md 5) says what needs the human and nothing else; it is never in the tree, the status bar or a view of its own. Questions sit between description and knowledge on all three (components-questions.md 5). Where each section is drawn is the page grid's (4.2.2, decided 2026-12-15, replacing the single centred column at the Reading width): a page with room is fitted to its group, its sections as regions in columns and rows that scroll on their own; a page without room is stacked in this order, with 32 of side padding and 32 above the title. Sections of a stacked page are 32 apart, each opened by a 28 header row with its `type.ui-strong` `text.secondary` label vertically centred (typography.md 3.2); space separates them, never a line.
- **Tabs** (4.4), **tool windows** (4.5) and the **status bar** (4.6) are specified below.
- **Window**: default 1440 x 900, minimum **880 x 560**. The layout of 4.8 (areas, sizes, where each view is, page groups), open tabs and the tree's expansion are remembered per window in the preferences file (4.7).
- **Narrow behaviour**: areas give way in a fixed order (4.8.10): the left sidebar first, then the page area's split, never a view's minimum. If left sidebar + 420 + right sidebar no longer fit, the left sidebar auto-hides (it returns when space returns; `Mod+B` still shows it as an overlay on top of the page, at its width, with `shadow.overlay`, dismissed by `Esc` or by opening something). At 880 with the right sidebar open the split is page 420 / right sidebar 460. Nothing ever scrolls horizontally except code blocks, wide tables and an overfull tab bar.

### 4.2.1 The tree (Projects view)

Decided on 2026-11-21 at the user's request: the tree must be clear at a glance, without noise. A glance answers four questions, and each has one answer, never two:

| Question | What answers it | What does not, by decision |
|---|---|---|
| Where am I? | The open page's row: `fill.selected`, title `text.primary`. The project and epic rows on its path: title `text.primary`, while every other project and epic row is `text.secondary`. Opening a page reveals its row (below). | An accent bar, a bold title, an icon. |
| What is being worked on? | The Active glyph, `circle-dot` in `accent`. | Sorting Active first; a "Now" section. |
| What needs me? | The Blocked glyph, `circle-pause` in `warning` (leading); the unread dot (trailing); the due mark, overdue or due today (trailing, neutral, below); the Inbox count. | Badges on epics or projects; Blocked or due marks rolled up into folded parents; a "due soon" mark; colour on a due mark; a mark for open questions or for Report to (components-questions.md 5: they wait on someone else, and live on the page, the topic table and the briefing). |
| How is it organised? | Three row kinds, three treatments: project (depth 0, `type.ui-strong`, no icon), epic (depth 1, `type.ui-strong`, chevron), topic (`type.ui`, status glyph); a project's places (Inbox, Knowledge) above its work, set off by space; space between projects. | Guide lines, section headers, coloured icons. |

How the references do it, and what Acta takes: **VS Code's explorer** reveals the active file (expands its folders, scrolls to it), sticks the parent folder at the top while scrolling (sticky scroll), and needs indent guides because folders nest without limit and every level looks the same. **Obsidian** draws guides for the same reason and marks the active file with a fill and brighter text, nothing else. **Notion** marks the current page with a fill and darker text, reveals controls (`+`, `...`) on hover only, and writes "No pages inside" under an empty page instead of leaving a lone open chevron. **Linear** keeps colour for status and a dot for unread, shows counts only where something waits (Inbox), and lets the user order things by hand. Acta takes the reveal, the sticky parent, the fill-and-text selection, the hover-only control, the empty-container line, the single unread dot and the manual order. It leaves the guides: the tree has three levels at most and every level change is also a change of row kind (chevron and weight, or glyph), so the eye never has to count indentation.

**Order inside an expanded project**, top to bottom:

1. **Inbox** (`inbox`), with the count of open notes when it is above 0 ("99+" above 99). The count is the one number in the tree: notes waiting to be filed are work waiting.
2. **Knowledge** (`library`), no count; the unread dot when Claude Code created or changed an entry since it was last shown. A total of 55 entries asks nothing of the reader, so it is not shown (the knowledge page states it).
   **Vault** (`key-round`), only while the project or one of its epics holds a live vault entry (components-vault.md 5, 2026-12-15); no count, no dot, nothing in its trailing slot: Claude Code never writes to the vault. It belongs to the project's places, so it sits with them, before the 4 of space.
3. 4 of space.
4. **Topics in no epic**, open ones in stored order, then their "N closed" row.
5. **Epics** in stored order, each followed, when expanded, by its open topics in stored order, then its "N closed" row, or by the "New topic" ghost row when it has no topic at all.

Then 8 of space after the project's last visible row when another project follows. Folded projects stack with no space between them, so a list of folded projects reads as one list.

Topics in no epic come first because (a) the project page's topic table already puts "No epic" first (components-records.md 5), so both views of a project agree; (b) after them every step down the tree changes row kind (topic, then epic with chevron and weight), and every step back up is a project row with space above it, so there is never a depth-2 row followed by a depth-1 row of the same kind, which is the ambiguity guide lines exist to resolve; (c) they are usually the newest, still unfiled work and sit next to the inbox most of them come from.

**Status in the tree.** Colour is spent only on the two open states that say something to the reader: Active (`accent`, "here") and Blocked (`warning`, "needs you"). Draft is `text.tertiary`, Planned `text.secondary`, and closed topics (Done, Dropped) draw glyph and title in `text.tertiary`: in a list, a finished topic asks nothing, so it does not get the green of its Status property (2.3). Status still reads in greyscale: the glyph shapes differ (dashes, empty, dot, bars, check, slash). Topics keep their **stored order**, which the human sets (drag, `Alt+Up` / `Alt+Down`) and Claude Code sees; the tree never sorts by status, because a status written by Claude Code would then move rows under the reader (6.5, rule 5) and a hand-made order would mean nothing. Closed topics fold under the "N closed" row at the end of their group, folded by default, the fold remembered per group (4.7).

**Signals: one trailing slot, one signal at most.** Every row has a leading slot (what the row is, or its state) and a trailing slot (what is new for you, or how much waits). Nothing else is drawn in a row.

| Row | Leading (16 slot) | Trailing at rest | Trailing on hover |
|---|---|---|---|
| Project | `chevron-right` / `chevron-down` | Session mark; else the unread dot when folded and anything inside it is unread, or, folded or not, while an import by Claude Code into it has not been seen (components-app.md 5, Imports by Claude Code); else its own due mark | Ghost `plus`, "New topic" (in no epic) |
| Epic | Chevron | Session mark; else the unread dot when folded and one of its topics is unread; else its own due mark | Ghost `plus`, "New topic" (in this epic) |
| Inbox | `inbox` | Count of open notes, when above 0 | Unchanged |
| Knowledge | `library` | Unread dot | Unchanged |
| Topic | Status glyph 14 | Session mark; else the unread dot; else its due mark | Unchanged |
| "N closed" | Chevron 14 | Unread dot when folded and a closed topic in it is unread | Unchanged |
| "New topic" (ghost) | `plus` 14 | Nothing | Nothing |

Only unread rolls up into a folded parent, because it is transient and folding must never hide it; Active and Blocked are lasting states, and rolling them up would mark a folded epic for weeks until the reader stops seeing the mark. Epics and projects carry no counts and no progress in the tree: progress is on their pages (components-records.md 5). The unread dot means one thing everywhere: Claude Code (or any other process) wrote it since this installation last showed it (6.5, data.md 11 request 1); its tooltip says so.

**Due marks** (2026-11-21, with due dates; components-records.md 5). A row whose record is open and has a due date before today shows **overdue**, `clock-alert` 14 in `text.secondary`; one due today shows **due today**, `clock` 14 in `text.tertiary`. Nothing else about dates is drawn in the tree: no "due soon", no date text, no colour. The two marks differ by shape (the alert notch), then by tone, so they read in greyscale; colour in the tree stays with Active, Blocked and unread, as this section decided. They follow the row states of 5 (Tree row): `text.primary` on hover, and on a selected row the due-today mark becomes `text.secondary` (2.2). Measured on `bg.sunken`, dark / light (glyphs need 3.0): overdue 8.02 / 6.82, due today 6.18 / 5.33, either on a selected row 6.41 / 5.81. Tooltip, on the 16 hit box: the sentence form of 10.2.1 ("Overdue by 3 days, due 18 Nov 2026", "Due today").

**One signal, in this order.** The trailing slot shows the first that applies: on hover of a project or epic row, the `plus`; then the Claude Code session mark; then the unread dot; then overdue; then due today. Unread wins because it is transient and folding or a date must never hide it; opening the row clears it, and the due mark then shows. Blocked never competes: it is the leading glyph, so a blocked, overdue topic shows both, in two different slots, which is the one case where a row says two things, both lasting and both "needs you". The session mark (decided 2026-11-21, with session presence, data.md 11 request 2) is `bot` 14 in the colour of the session's state, on the row of the record a live Claude Code session focuses, never on its ancestors (components-app.md 5, Claude Code sessions); it ranks first after the `plus` because a record being worked on keeps changing, so its unread dot would say less. It is not rolled up into folded rows either. Due marks never roll up into a folded parent: like Active and Blocked they last for days, and an epic marked for a week stops being seen. An epic or a project shows a due mark only for its own date (components-records.md 5).

**Where am I: reveal.** Opening a page by any route (tree, palette, link, back and forward, switching tabs or groups) reveals its row: its project and its epic expand (and stay expanded, as if the user had unfolded them), revealing a closed topic also unfolds its "N closed" row, and the tree scrolls by the least amount that shows the row whole below the sticky row (below). One exception keeps the reader's place: while the pointer is over the tree, the tree expands but does not scroll, and the rows on screen keep their position (anchored as in 6.5, rule 2). A document or memory selects the row of its owner (components-knowledge.md 5). `Mod+1` focuses the tree and puts the keyboard cursor on the open page's row, revealing it the same way. If the user folds the open page's epic or project afterwards, the folded row keeps its `text.primary` title, so the path stays visible.

**Geometry** (x from the view's left edge; the view is `bg.sunken`):

| Part | Value |
|---|---|
| Tree viewport padding | 8 on every side |
| Row | height 28, a pill from x 8 to the right edge minus 8, `radius.sm`, padding 0 x 8 |
| Indent | 16 per depth: project 0, Inbox, Knowledge, epic and topic in no epic 1, topic in an epic 2. "N closed" and "New topic" take the depth of the topics of their group |
| Leading slot | 16 x 16 at x = 16 + 16 x depth (16, 32, 48); a 14 glyph is centred in it |
| Title | starts 8 after the leading slot: x = 40, 56, 72; fills, truncates at the end |
| Trailing slot | right-aligned at the row's content edge (view width minus 16), 8 after the title. Project and epic rows always reserve 24 (so the `plus` appears without moving the title); Inbox reserves the count's width; topic, Knowledge and "N closed" rows reserve 16 only while the dot or a due mark shows |
| Due mark | `clock-alert` or `clock` 14, centred in a 16 x 16 box at the right of the trailing slot, where the dot would be |
| Unread dot | 6, `accent`, centred in a 16 x 16 box at the right of the trailing slot |
| `plus` | compact ghost icon button 24, its centre on the dot's centre line (it overhangs the row padding by 4) |
| Space | 4 below the Knowledge row (the Vault row when present); 8 below the last visible row of an expanded project when another project follows |

Title space at the two widths that matter (projects and epics with their reserved 24; topics without / with a dot): at **260**, project 172, epic 156, topic in no epic 188 / 164, topic in an epic 172 / 148; at **200**, project 112, epic 96, topic in no epic 128 / 104, topic in an epic 112 / 88. At 200 a topic title in an epic shows about 14 characters; the tooltip gives the rest. Nothing hides or changes layout at narrow widths: the counts, the dots and the hover `plus` keep their place, because each is what the row is for.

**Long trees** (100 topics in a project, 10,000 in all; the budgets of 6.3 hold):
- Rows are virtualised: only the rows in the viewport, plus one screen above and below, are laid out (GPUI `list` with per-item heights, because of the 4 and 8 spaces). Building the row list is a pure function of the model and the folds (`tree::rows`), done once per model change, not per frame.
- **Sticky project row.** While the tree is scrolled so that an expanded project's row is above the viewport and any of its rows are still in it, a copy of that project row is drawn at the top of the viewport (5, Tree row). The next project's row pushes it up as it arrives. One row at most, so it never costs more than 28; epics do not stick. It answers "which project is this?" anywhere in a long tree, which the breadcrumb cannot (it names the open page, not the scrolled place).
- Titles truncate at the end with an ellipsis; a truncated title shows its full text in a tooltip (5, Tooltip, the title exception). Ids are never shown in the tree.
- **Collapse all**: the Projects view menu's first item, above the view menu items and a separator (as the chat's own items are, 4.8.4), and the palette command "Projects: Collapse all". It folds every project and every epic; the "N closed" folds are kept. The open page's project unfolds again the next time a page of it is opened.
- **No filter field.** Type-ahead (6.1) jumps to a visible title; the palette (`Mod+K`, scope chip Topics) finds any topic, folded or not, and opening it reveals it. A filter box at the top of the tree would be a second search for navigation, which 5 (Command palette) rules out, and would cost a permanent 36 of height for something the palette already does with one key. VS Code's explorer hides its find-in-tree behind a key for the same reason.

**Empty states.**
- **No project** (only reachable after deleting the last one; first run has no sidebar, 8.5): at the top of the tree, padding 8 then 8 inside, "No projects yet." in `type.ui` `text.secondary`, then 8 below it a secondary button "New project..." (`cmd.new_project`). Trash and Settings stay pinned.
- **A project with no topic and no epic**: its Inbox and Knowledge rows only. It does not look broken, so nothing is added; the project row's hover `plus` and the project page's empty state (8.5) offer the action.
- **An expanded epic with no topic**: one ghost row, `plus` 14 and "New topic", at the topics' depth. An open chevron with nothing under it reads as a fold that failed (Notion writes "No pages inside" for the same reason); the ghost row says it is empty and offers the one action.
- **First run, once the project exists**: the tree shows one expanded project, "Inbox" (no count), "Knowledge", nothing else, the project row in `text.primary` (it is the active project), and the Inbox row selected (choosing the folder opens the inbox, 8.5).
- No loading state: the tree is drawn from the model already in memory, on the window's first frame after the database opens.

**Wireframes.** Characters are 8 wide; `[ ... ]` marks the selected row (its fill spans the whole pill, x 8 to the width minus 8), `*` the unread dot, `[+]` the hover `plus`.

Default, 260 wide:

```
+--------------------------------+
| Projects                [.][-] |  28  area header (4.8.4)
|--------------------------------|
| v Acta                         |  project, on path: 600, text.primary
|     [i] Inbox                4 |  depth 1, count text.tertiary
|     [k] Knowledge            * |  no count; unread dot
|                                |  4
|     (o) Naming                 |  no epic: Draft glyph text.tertiary
|     ( ) Release checklist    ! |  Planned glyph text.secondary; ! overdue mark
|     > 1 closed                 |  ghost row, type.small text.tertiary
|   v Terminal                   |  epic on path: 600, text.primary
|     [(.) Embed the terminal  ] |  selected: fill.selected, text.primary
|       (=) Scrollback           |  Blocked: glyph in warning
|       ( ) Links in output    * |  unread: Claude Code wrote it
|       > 2 closed               |
|   > Core UI                  * |  folded epic, 600 text.secondary; dot
|   v Notes                      |
|       + New topic              |  empty epic: ghost row
|                                |  8
| > Atlas                    [+] |  other project, hovered: plus
| > Field notes                * |  folded project with unread inside
|                                |
|--------------------------------|  border.subtle
|  [t] Trash                     |  pinned
|  [s] Settings                  |
+--------------------------------+
  x: rows 8..252; leading 16 / 32 / 48; titles 40 / 56 / 72; trailing ends at 244
```

Long tree, scrolled into the middle of a project with 140 topics:

```
+--------------------------------+
| Projects                [.][-] |
|--------------------------------|
| v Acta                         |  sticky copy of the project row, bg.sunken
|--------------------------------|  border.subtle, only while stuck
|       ( ) Palette ranking      |  rows of epic "Core UI" pass under it
|       (o) Recent files in th.. |  truncated: full title in the tooltip
|       ( ) Shortcut cheat sh..  |
|       > 14 closed              |
|   v Storage                    |
|       (.) Encrypted backups    |
|       (=) Snapshot restore   * |
|       ( ) Export to Markdo..   |
|       > 31 closed              |
|   > Sync                       |
|   > Website                    |
|                                |  8
| v Atlas                        |  next project: pushes the sticky row up
|     [i] Inbox                  |
|     [k] Knowledge              |       scrollbar: overlay, 4 wide (5)
|--------------------------------|
|  [t] Trash                     |
|  [s] Settings                  |
+--------------------------------+
```

Narrow, 200 wide (the minimum):

```
+-------------------------+
| Projects         [.][-] |
|-------------------------|
| v Acta                  |
|     [i] Inbox         4 |
|     [k] Knowledge     * |
|                         |
|     (o) Naming          |
|   v Terminal            |
|     [(.) Embed the t.. ]|  depth 2: 112 of title (88 with a dot)
|       (=) Scrollback    |
|       ( ) Links in o.. *|
|       > 2 closed        |
|   > Core UI           * |
|                         |
| > Atlas                 |
|-------------------------|
|  [t] Trash              |
|  [s] Settings           |
+-------------------------+
```

No project (after the last one was deleted):

```
+--------------------------------+
| Projects                [.][-] |
|--------------------------------|
|  No projects yet.              |  type.ui text.secondary, at x 16
|  [New project...]              |  secondary button, 8 below
|                                |
|--------------------------------|
|  [t] Trash                     |
|  [s] Settings                  |
+--------------------------------+
```

Glyphs as in 8.1: `(o)` Draft, `( )` Planned, `(.)` Active, `(=)` Blocked, `(v)` Done, `(-)` Dropped; `v` and `>` are chevrons; `[i]` `inbox`, `[k]` `library`; `!` the overdue mark, `clock-alert`.

### 4.2.2 The page grid: fitted regions

Decided by the user on 2026-12-15 (DESIGN, Direction, amendment "pages use their width and their height"), replacing the single centred content column. Shown a project page at 1920 with a 520 column in the middle and its topic table below the fold, the user wrote: "exactly what I don't want: all this space, and having to scroll everything, when we could have smarter arrangements", and sketched the page cut into a grid of regions filling the page area. A page that has room is therefore **fitted** to its page group: its sections are **regions** arranged in columns and rows that fill the group's width and height, the page itself does not scroll, and each region scrolls on its own when its content is longer than its place. A page without room is **stacked**: one scrolling column, as before. Widths and heights are effective px (4.9) of the page group the page is in, so a split (4.8.8), a docked view and the zoom all give each page the layout of its own size.

**When a page is fitted.** Let `P` be the page group's width and `H` its height under its tab bar (when it has one).

| Layout | Condition | Columns |
|---|---|---|
| Stacked | `P` under 960, or `H` under 600 | One scrolling column (below) |
| Fitted, two columns | `P` 960 to 1399 and `H` 600 or more | 2 |
| Fitted, three columns | `P` 1400 or more and `H` 600 or more | 3 (each page's table says how it uses them; a page with too little for three keeps two) |

Common cases: the default 1440 x 900 window (`P` 1180, `H` 840: 900 less the titlebar and the status bar) is fitted in two columns; 1920 x 1080 (`P` 1660) in three; 2560 (`P` 2300) in three, wider; 1440 with the terminal docked at the right (`P` 532) and two groups side by side in a 1920 window (830 each) are stacked; a 1920 window with the terminal docked (`P` 1012) is fitted in two; the terminal in the bottom panel of a 900-high window leaves `H` about 500, so the page is stacked. At 150% zoom a 1920 x 1080 window is 1280 x 720 effective: fitted in two.

**Anatomy of a fitted page.**
- **Head** (full width, does not scroll): 20 above, the title in `type.title`, always one line: a longer title truncates at the end and its full text is in the title tooltip; renaming opens the title editor as an overlay of the same height, so the head never changes height (finding of the 2026-12-15 review: a head that grew on focus moved every region); 16 below; padding 24 at the sides; a list page adds its scope line under the title (4, `type.small` `text.tertiary`). Then a 1px `border.subtle` line across the group.
- **Regions** fill the rest, edge to edge, separated by 1px `border.subtle` lines: the same line the workbench draws between its areas (4.1, Borders), here between the parts of one page. No surface step, no outline of its own, no radius, no shadow, no background: a region is a place on the page, not a card (DESIGN, Direction, amendment). Inside a region: padding 16 top, 24 at the sides, 24 at the bottom between its last content (or, folded, its header row) and the line under it (user feedback 2026-12-16: with 0 the last row of a region touched the line, so regions breathed above and not below); the bottom padding belongs to the scrolled content, so the content still scrolls to the edge and only its end keeps the 24, and it counts in the region's measured height; its **header row** (28: the section's label in `type.ui-strong` `text.secondary`, its count, its actions at the right, the fold toggle of components-records.md 5) stays at the top while the region's content scrolls under it; 8 under the header the content starts. In a region without a header row (a record's Properties, a reader, a column of Settings) the 16 above belongs to the scrolled content too, so content scrolls up to the line above it. A region whose content is longer than its place shows the scrollbar of 5 at its right edge and scrolls alone (wheel, `Page Up` / `Page Down` with focus inside, keyboard focus moving into view).
- **Column widths** are given per page as fractions of `P` with limits; a column holding prose never makes its text wider than the measure: text wraps at the measure, left-aligned, and the rest of the region's width stays inside the region (typography.md 3.3). Tables and lists use the full width of their region.
- **Region heights** in a column: each column has one **flexible** region, which takes all the height its other regions leave; when a column's flexible region is absent (its section does not exist), its last region is flexible. The others are **fitted to content**. Heights are computed by this algorithm, in a measure pass at each layout act (below), with `R` the column's region height (`H` less the head, less a docked bar):
  1. Measure each region's content height at the column's width, header row included.
  2. If they all fit in `R`, each fitted region takes its content height and the flexible region takes the rest. Nothing is capped (found on the 2026-12-15 mockups: a 40% cap that always applied cut the topic's questions while the knowledge region below them stood half empty).
  3. If they do not fit, each capped region (`≤ n%` in the arrangement table) is cut to `n%` of `R` and scrolls; uncapped regions (Properties) keep their content height; the flexible region takes the rest.
  4. If the flexible region is still under 160, the capped regions shrink in turn, last first, towards their header plus 3 rows of their content, until it reaches 160.
  5. If that still fails, or a prose region cannot keep its header plus 3 lines, the page is stacked.
- **Heights are explicit.** The result is stored per page (in memory, with the page) as one height per region and is what the page draws with; it is not left to a flex layout that would reflow as content arrives. It is recomputed only at a layout act (Layout is set by acts, below).
- **Prose regions** (current state, description, a document body) are never shorter than their header plus 3 lines of their text; if a page's fitted regions cannot all keep that and leave the flexible region 160 in every column, the page is stacked.

**Arrangement of each page, fitted.** Columns left to right; in each, regions top to bottom; `flex` is the flexible region, `≤ n%` the most of the column's height a region fitted to its content takes.

| Page | Two columns (`P` 960 to 1399) | Three columns (`P` 1400 and up) |
|---|---|---|
| Topic | A, `P` - B: Current state ≤ 40%, Description ≤ 25%, Timeline flex. B, clamp(36% of `P`, 360, 480): Properties (fitted, never capped), Questions ≤ 40%, Transcripts ≤ 25%, Knowledge flex. | A, (`P` - C) / 2: Current state ≤ 45%, Description ≤ 30%, Questions flex. B, (`P` - C) / 2: Timeline flex. C, clamp(26% of `P`, 360, 520): Properties, Transcripts ≤ 30%, Knowledge flex. |
| Epic | A, clamp(34% of `P`, 360, 440): Properties, Needs attention ≤ 30%, Description ≤ 25%, Transcripts ≤ 20%, Knowledge flex. B, the rest: Questions ≤ 35%, Topics flex. | A, clamp(26% of `P`, 380, 480): Properties, Needs attention ≤ 35%, Description flex. B and C, the rest, in two rows: above, Questions (B, half) beside Transcripts ≤ 40% and Knowledge flex (C, half), the row as tall as its taller region and at most 38% of `H`; below, Topics flex, across B and C. |
| Project | As the epic, with Overview in place of Needs attention (≤ 40%, its "More" scrolling inside it) and no Transcripts. | As the epic, with Overview in place of Needs attention and no Transcripts: above, Questions beside Knowledge; below, Topics across both. |
| Contact | A, clamp(40% of `P`, 360, 520): Properties, How to address them ≤ 40%, In transcripts flex. B, the rest: Questions asked ≤ 55%, To report flex. | A, clamp(28% of `P`, 360, 480): Properties, How to address them ≤ 40%, In transcripts flex. B and C, halves of the rest: Questions asked flex; To report flex. |
| Inbox | A, clamp(45% of `P`, 560, 720): the capture editor (fitted, with the toolbar under it), Open flex. B, the rest: Filed flex. | The same two columns, wider: the inbox has no third kind of content. |
| Knowledge base | A, the rest: the list (search input and filters fixed at its top, then the groups, flex). B, clamp(45% of `P`, 480, 720): the reader, flex. | The same two columns; the list grows. |
| Contacts | A, clamp(34% of `P`, 320, 440): the list (search, This project / All, New contact fixed at its top). B, the rest: the reader, one region showing the focused contact's sections in their stacked order. | A, clamp(24% of `P`, 320, 440): the list. B, clamp(26% of `P`, 360, 440): the focused contact's Properties, How to address them ≤ 40%, In transcripts flex. C, the rest: its Questions asked ≤ 55%, To report flex. |
| Document or memory | A, the rest: Body flex. B, clamp(32% of `P`, 320, 440): Properties and the actions row (fitted), Contents ≤ 40%, History flex (the latest revisions; selecting one shows it in the body's place, as History does). | A, clamp(16% of `P`, 220, 300): Contents flex. B, the rest: Body flex. C, clamp(24% of `P`, 340, 440): Properties and actions, History flex. |
| Transcript | A, the rest: the text (time 64, speaker 160, words at the measure) flex. B, clamp(34% of `P`, 360, 480): Properties (Date, People, the meta line), the processed state and its outputs flex. | The same two columns. |
| Vault (components-vault.md 5) | A, the rest: the entry table (its toolbar fixed at its top, the help line scrolling with the rows), flex. B, clamp(40% of `P`, 420, 560): the reader, the selected entry's properties and secrets, flex. | The same two columns; the table grows and, from 760 of table width, unfolds its Username and Hosts columns. |
| Vault entry (the same) | A, the rest: Properties (fitted, never capped), Secrets flex. B, clamp(40% of `P`, 400, 640): Claude Code access (fitted, at most 45%), Activity flex (it grows without bound and scrolls on its own). Before the vault's stage 2 (no access, no activity): A, clamp(40% of `P`, 400, 640): Properties flex; B, the rest: Secrets flex. | The same two columns: an entry has too little for three. |
| Questions, Trash, Imports (components-app.md 5, Imports by Claude Code, its own columns) | One region under the head and its toolbar: the list, flex, its rows putting their fields in columns (Questions: state glyph 24, the text filling and wrapping at the measure, Asked 200, Answer by and its lateness phrase 240, the author mark 24; Trash: kind icon 16, title filling, place 280, by 160, days left 120 right-aligned `tnum`). | The same. |
| Settings | Two columns of equal width, (`P` - 1) / 2 each; **each column is one region, flex, holding its sections one under the other and scrolling as one** (Settings, below): Profile, Appearance, Voice, Chat, About; Claude Code, Vault, Working folders, Network, Data. | From `P` 1500, three of equal width, (`P` - 2) / 3 each, the same rule: Profile, Appearance, About; Claude Code, Vault, Working folders; Voice, Chat, Network, Data. |
| Keyboard shortcuts | One region: the groups flow in columns of 320 to 400, as many as fit (at most 4), in order, never split, breaks chosen so the tallest column is as short as possible. | The same. |

**Settings: a column scrolls as one** (decided 2026-12-24). A region per section cut five sections of the first column at 1440 x 900 to about three rows each, five small scroll areas in which the wanted row was usually hidden, and Network would have made it worse. A person opens Settings to find one row, so nothing is hidden inside a section: every section always has its content height, and the column is what scrolls. On a fitted Settings page:
- **Regions.** One per column, the column's only region, `R` high; no caps, no split, no floors, so Settings is stacked only under the 960 x 600 of the table above. The page's head stays; the two or three columns scroll independently. Region keys: `settings.first`, `settings.second`, `settings.third` (4.7).
- **A section** in its column: 16 above, its heading (`type.subtitle` `text.primary`, 28), 8, its rows, 24 below. Between two sections a 1px `border.subtle` line across the whole column, edge to edge (the 24 of side padding does not shorten it), exactly as between two regions; none above the first section, none below the last. The heading scrolls with its section: nothing is sticky under the head. The first 16 and the last 24 belong to the scrolled content, so a row or a line scrolls right up to the head's line. A section with nothing to show (Working folders with none missing) is absent with its line. A column shorter than `R` leaves the rest empty below its last section and does not scroll.
- **Scrollbar.** The Scrollbar of 5 at the column's right edge, but shown at rest while the column overflows (thumb `border.strong` at 50%), not only while scrolling: a column can be cut exactly between two sections, and nothing else would say that there are more. It takes no layout space; absent when the column fits.
- **Changes.** Content that grows or shrinks (Details, the manual proxy's fields, the voice engine's rows, a dropdown's choice) moves only what is below it in its column, never the other columns, and is not a layout act. A change the person did not make on this page (a check's answer, a folder no longer found) keeps the first visible item in place, as in any region (Agent writes never move the reader).
- **Keyboard.** `Tab`, `Up` and `Down` go through the sections of a column top to bottom, then to the next column; the focused control is scrolled into view in its column, 24 from the edge. `F6` / `Shift+F6` stop once per column. Sections do not fold (components-records.md 5), so there is no fold toggle and Collapse all does nothing here.
- **Opening Settings at a section** ("Settings at Claude Code", the status bar's items, "Voice settings", "Vault settings", "Settings > Network" links) scrolls that section's column so its heading stands 16 under the head's line, its own top line just out of view, in the frame the page is laid out, with no animation; near the end of a column it scrolls to the end, and a column that fits does not move. The other columns keep their place. Stacked, it scrolls the page so the heading stands 24 under the top.
- **Zoom** changes nothing in the rule: 1920 x 1080 at 150% is two columns, 1440 x 900 at 150% (960 x 600 less the sidebar and the bars) is stacked.
- **Stacked** (the general rule below), one order: Profile, Appearance, Claude Code, Vault, Voice, Working folders, Network, Data, Chat, About; 32 apart, no lines between sections.

Fitted pages hold the headers "Contents" (`doc.contents`) and "Filed" (`inbox.filter.filed`) as region labels; every other label is its section's.

**Little content: fewer, larger regions, never filler.** An empty list is one region holding its empty state; an item with only a title and one field is its head and one region. A region exists only while its section does (an unset description, a topic with no transcript, a calm epic's Needs attention draw no region; components-records.md 5). Sections that are always present and say so when empty keep their region with their empty line: Questions (components-questions.md 5) and Knowledge (components-knowledge.md 5) take their content height, which is small, and the flexible region takes the rest. Its height goes to the flexible region of its column; a column left with no region goes, and its width is shared by the columns beside it in proportion to their widths. The three-column arrangement needs a section for each column; if one is empty, the page takes its two-column arrangement. No region is ever drawn to fill space, and no figure, chart or placeholder is invented for it: every region shows a section of the model (11). A flexible region shorter than its content needs leaves the rest of its place empty below its last row, which is the honest space at the end of a list, not a margin.

**Stacked layout** (`P` under 960 or `H` under 600). One column, padding 32 at the sides (16 in a group under 452, 4.8.8), 32 above the title, 48 under the last section, the sections in the order of 4.2 at the full width, 32 apart, each with its 28 header row; running prose wraps at the measure; a box holding prose (the current-state panel, a note card, a decision entry) is as wide as its prose plus its padding, and the current-state panel and the decision box hang that padding and their border into the 32 of side padding, so their text keeps the page's text edge (typography.md 3.3, One text edge, which also sets the one vertical rhythm of every page). The whole page scrolls; nothing is sticky but the timeline's "new entries" button (6.5). Lists keep their narrow forms (knowledge rows in two lines under 520, the knowledge base without a reader, memories unfolding in place, the inbox's Open / Filed control). Views in side areas (Inbox and Knowledge as views, 4.8.3) are always stacked.

**Keyboard and focus.**
- **Order.** The reading order of a page is its regions, column by column, left to right, each column top to bottom (in a two-row arrangement, the row above before the row below, left to right): it is the order `Tab` follows and the order of the accessible tree. In the stacked layout it is the order of 4.2.
- **Moving between regions.** `F6` / `Shift+F6` (6.2) stop at each region of a fitted page, in reading order, before leaving for the next area, as they stop at each page group; focus lands on the region's last focused element, else its first. Inside a region, `Up` / `Down` and the region's own keys work as in its section; at a region's last stop `Down` goes on to the next region's first, so the old walk through a page still reaches everything. The direct keys (`S`, `D`, `R`, `M`) act from anywhere on the page, as before. The focused region is marked by the focus ring on its element, nothing on the region itself.
- **Scroll memory.** Each region keeps its scroll position per tab and its last focused element, under its fixed region key in `pages` (4.7, which gives the JSON shape and the list of keys; never a record id); both come back with the tab, after a restart too. A stacked page keeps one position, as before; changing between stacked and fitted keeps the focused element in view and nothing else.
- **Folds** (components-records.md 5, Section fold): folding a region leaves its header row; its height goes to its column's flexible region; if that region is folded too, to the last unfolded region above it. "Collapse all sections" (`Mod+Shift+[`, interaction.md 6.1) and Expand all are unchanged: on a fitted page each folded region gives its height by the same rule.

**Agent writes never move the reader** (principle 6, 6.5), per region. A region's content anchors on its first visible item, as a page did: an entry, a memory or a row added above it is added out of view, and the "new entries" button of 6.5 belongs to the Timeline region. A remote change never resizes a region: heights are computed when the page opens and when the human acts (a resize, a fold, a zoom step, a split, a tab change); a fitted-to-content region whose content grows remotely keeps its height and scrolls inside it, and takes its new height at the next of those acts. A region that appears or goes because of a remote write (a first transcript, a deleted one) waits for the same. Until then an appearing section is announced in the head: the head keeps a reserved slot at the end of the title line, always laid out, which shows the unread dot (4.4, its existing style, no new accent use) followed by "New: Transcripts" (`page.new_section`, `type.small` `text.secondary`, a ghost control, not an accent link). Activating it (click, or `Enter` with focus on it) is a layout act: the section gets its region and focus moves to it. Several waiting sections show the first in reading order; the others appear with it. Nothing a write does changes another region's size or position under the reader.

**Layout is set by acts, never by transient content.** Region heights and the columns are computed only when the page opens and when the human acts on the layout (a resize, a fold, a zoom step, a split, a docked view, a tab change, a bar shown or hidden). Content that changes in place never resizes a region or moves another: a revealed value of several KB (a PEM key, a JWT) wraps and scrolls inside its region; a "Clears in 12 s" line that replaces cells takes their place at their height; a lock or an unlock switching rows between a value, bullets and "Locked" keeps every row's height; a memory unfolding, an editor opening on existing text, a "Show all" all grow the content of their region, which scrolls. A fitted-to-content region takes its new height only at the next act. **Changes to a region's own rows** are the one kind of content change that is an act: when the person adds or removes rows of a region with that region's own controls (a site or a field added to a vault entry's properties, its Claude Code access turned on, which shows its rows), it is a layout act of the page in the group where it was made, and so is its undo (`Mod+Z` in that group); focus stays on the control that was used, the region takes its new height in the frame and its column's flexible region gives or takes the difference. The same change made elsewhere (from the palette while the page is shown in another group, by another process, by Claude Code) only updates the region's content, which scrolls, until the next act. Unfolding a row, Show all and opening an editor are not rows added and stay content.

**Bars docked at the bottom of a page group** (the document editor's Save bar, the vault's approval bar, components-vault.md 5): drawn across the group's full width under the regions, a 1px `border.subtle` line above them, at the height their own spec gives. A change of state of one item keeps the bar's height (a request that goes from waiting to locked or timed out). Replacing one item with another (the next waiting request), or content that changes the bar's height, is a layout act under the same rule as showing or hiding it. Showing, hiding or resizing one is a layout act that takes or gives back height **at the bottom only**: every region keeps its top and its scroll position, so the line being read and everything above the bar's band stay where they are; what was in the band is now under the bar and scrolls into view. A bar never takes height from the head. In the stacked layout the bar sits at the bottom of the group and the page's scroll area ends above it.

**Readers** (a list with a reader: the knowledge base, contacts, the vault): when the focused item changes, the reader first clears the previous item's transient state (a revealed value is hidden again, an inline confirmation closes, a "Copied" label goes; drafts follow 6.4 and are kept), then draws the new item at its top, in the same frame. The list's scroll and focus do not move.

**Notices and help lines** (a duplicate notice, "Locked: from a backup", a help line with "Details") never take a region of their own. A notice about the whole page that a **remote change** causes (the record deleted while open, an edit conflict, a newer version written elsewhere; components.md 5, Notice) is drawn as a bar docked at the bottom of the group, under the Bars rule above: it takes height from the bottom only, and the head never grows from a remote write. A page notice caused by the human's own act (an import that found duplicates, a restore) may sit in the head under the title, since the act is itself a layout act. A notice about one section sits at the top of that section's region, under its header row.

**Dialogs, the palette, menus, tooltips, toasts and the viewer are not page regions**: they float over the page as 5 specifies and nothing here changes them.

**Layout changes** (a resize, a docked view shown or hidden, a split, a zoom step, a Text size change) recompute the arrangement in the frame, with no animation, keeping keyboard focus and each region's anchor. Nothing about the arrangement is saved; region heights are not resizable by hand in this version (the fitted rule is the layout; a resize handle on every line would make the page a second workbench).

**Build order** (for the engineer; PLAN.md, Fitted page layout):
1. Remove Reading width: `ui::ReadingWidth` and `column_max`, its commands (`commands.rs`), its preference field and tests (`preferences.rs`, the field ignored on read), the Appearance row, and the keys listed in catalogue.md 10.4.25, with their 10.4 rows.
2. The layout decision (fitted or stacked, columns) from the group's effective `P` and `H`; the stacked page as today, without the Reading width.
3. The region container: head, dividers, header row outside the scroll, one scroll area per region, and the measure pass with explicit, stored heights (Region heights).
4. Per-region anchoring and the per-region `pages` state (4.7), and the head's "New" slot.
5. Region order: `F6` / `Shift+F6` stops, `Tab`, `Down` across regions, the accessible tree.
6. The arrangements, page by page: topic, project, epic, then the remaining pages in the order of the paragraph below (inbox, knowledge base, document, contacts, transcript, questions and trash, settings and shortcuts); folds per region.

*Where the build stands, 2026-12-24:* steps 1 to 3 are done, with the reading order of `Up` / `Down` and `Tab` from step 5; the topic, epic and project pages (`record_page.rs` and `record_page/arrangement.rs` on `ui/fitted.rs`), the two vault pages, the inbox, the knowledge base with its reader (step 7) the document page with its Save bar (step 8), and the contacts with their reader, the contact page (with its In transcripts section), the transcript, the questions, the trash, Settings and the keyboard shortcuts are fitted, so every page is, and lazy lists carry their bottom padding inside their scroll. An earlier version of this paragraph said that steps 4 and 5 and the topic and epic pages were done: only the project page was. Step 4 (per-region anchoring and `pages` state, the head's "New" slot) and the `F6` stops of step 5 are still to build, then step 9 across all. Settings still draws a region per section, to be changed to one per column (Settings, above); it draws the sections that exist: Network takes its place when it is built. The Guide (components-app.md 5) reuses the document page when it is built.
7. Readers (knowledge base, contacts), clearing transient state.
8. Docked bars and remote page notices (Bars, Notices), starting with the document editor's Save bar.
9. The component geometry that follows the region width (the topic table's columns, knowledge rows, the decision box).

**Exceptions, and why.** First run (8.5) and key-loss recovery (8.9) keep a single column of 560, centred, 96 above the heading: each is one statement and one action. Dialogs, the palette, menus, the viewer and the updater window have their own sizes (5).

**Where a part of 5 gives a rule by "column width"**, it means the width of the region it is drawn in (the knowledge row's two-line form under 520, the question editor's 400, the Overview's epic rows under 520, the folder row under 360, the topic table's columns by table width).

### 4.3 Titlebar (client-side, 36 high, `bg.sunken`, bottom border `border.subtle`)

The menu bar and the rule for what earns a titlebar control are in 4.10 ([menus.md](menus.md), 4.10.4), which wins where the two disagree.

Content, left to right after the platform inset (rewritten on 2026-12-16 with the menu bar build; six controls, five outside Windows):
1. On Windows and Linux the **app icon**, 16, vertically centred, 8 before the next control (the hand-rendered `hicolor` bitmap of the scale: 16 at 1x, 24 at 1.5x, 32 at 2x, never a downscaled large one; part of the drag region, no hover state, at 60% opacity when the window is inactive; macOS shows none, its traffic lights sit there).
2. On Windows and Linux the **menu bar**: File, Edit, View, Go, Page, Tools, Help, titles adjacent, or the one menu button they fold into on a narrow window (4.10.4). macOS uses the system menu bar and draws nothing here.
3. 12, the **left sidebar toggle** (`panel-left`; selected while the left sidebar is shown; tooltip "Left sidebar" with `Mod+B`; right click opens the Layout menu, 4.8.5). On macOS it follows the traffic lights' inset.
4. 4, **Back** and **Forward** (`arrow-left`, `arrow-right`, gap 4; disabled at the ends of the active tab's history; tooltips "Back" and "Forward" with their keys).
5. 12, the **breadcrumb** of the active page, then the drag region.
6. The **Search** button showing the palette shortcut (icon only, `search`, under 1040 of window width).
7. 12, the **Terminal** toggle (`square-terminal`) and, on Windows, the **Chat** toggle (`message-circle`), gap 4 (4.8.5).
8. 8, the window controls.

Every control is a 28 x 28 ghost icon button (24 on macOS, 4.1). A toggle whose view or area is visible shows `fill.selected` and its icon in `text.primary`. Every other view and area (Projects, Inbox, Knowledge, the agent browser, Claude Code (no project), Claude Code sessions, Files, Commits, the bottom panel and the right sidebar) is shown and hidden from the View menu, its key and the palette: the View menu's title is always visible, so it is the way back (4.8.11). The whole bar is a drag region except the controls and the menu titles; double-click follows the platform (zoom on macOS, maximize elsewhere).

**Breadcrumb**: `type.small`, parts separated by " / " in `text.tertiary`: "Acta / Terminal / Embed the terminal". Every part but the last is a link (`text.tertiary`, `text.primary` and underlined on hover and focus) to that project or epic page; the last part is the page itself, in `text.secondary`, not a link. A page's location (its project and epic) appears here and only here, so pages carry no breadcrumb of their own; the page's title is on the page. When it does not fit, the last part truncates at its end; under 240 of available width the middle parts collapse into one "…" part that opens a menu of them.

| Platform | Window controls | Rules |
|---|---|---|
| macOS | Native traffic lights, left, inset 12 from the left edge, vertically centred | Content starts at x = 76. In full screen the lights disappear and content starts at x = 12. Never redraw the lights. |
| Windows | Minimize, maximize/restore, close on the right, each 46 x 36, drawn by the app with 10px 1px-stroke glyphs | Hover `fill.hover`, pressed `fill.pressed`; close hover `caption.close.hover` with a white glyph. Hit-test regions must report as native caption buttons so Snap Layouts appears on maximize hover. 1px `border.subtle` window outline when not maximized. |
| Linux | Client-side controls on the right in the same style as Windows, 36 x 36 each | Honour the desktop's button layout and side when the platform reports it. When the compositor provides server-side decorations (tiling window managers), keep the system titlebar and render this bar as a plain 36 toolbar without controls. |

When the window is inactive, titlebar text and icons drop to `text.tertiary` (the menu titles too, 6.18 dark, 5.33 light on `bg.sunken`) and the app icon to 60% opacity. Nothing else changes. First run, key loss and open failed show only the app icon (Windows and Linux), "Acta" and the window controls: no menu bar, no toggles (4.10.4).

### 4.4 Tabs

Tabs earn their place only when a second page is open, so that is when they appear. With one page there is no tab bar and nothing to manage; navigating (tree, palette, links, back and forward) replaces the page in the active tab, and each tab keeps its own history.

- **Opening a tab**: `Mod+Enter` on any row or palette result, `Mod`+click, middle click, or "Open in new tab" in a row menu. A page that is already open in a tab is focused there instead of being opened twice.
- **Tab bar**: 32 high, `bg.sunken`, bottom border `border.subtle`, across its page group only (not over the side areas). Shown when two or more tabs exist.
- **Tab** (height 32, padding 0 x 12, gap 8, min width 120, max 220): page icon 14 in `text.secondary` (the status glyph for a topic, `layers` for an epic, `folder` for a project, `file-text` or `pin` for knowledge, `inbox`, `library`, `trash-2`, `settings`, `users` for the contacts page, `user` for a contact page, `key-round` for a Vault page, the kind glyph (`log-in`, `key`, `server`, `database`, `variable`, `file-badge`, `file-lock`) for a vault entry page, components-vault.md 5, Kinds; a tab whose page has a vault request waiting shows `key-round` 14 in `warning` in its trailing slot instead of the unread dot), title in `type.ui` `text.secondary`, truncated; trailing slot 16: a ghost `x` on hover and on the active tab, or the 6 `accent` unread dot when another process changed the page while the tab was in the background. Active: fill `bg.base`, so the tab joins its page, no bottom border under it, title `text.primary`. No accent line: tone and text weight carry the state. Hover: `fill.hover`. Keyboard focus ring inset. Dragging reorders, as tree rows do.
- **Overflow**: tabs shrink to 120, then the bar scrolls horizontally and a ghost `chevron-down` at its right end opens a menu of all tabs.
- **Keys**: `Mod+W` closes the active tab (the last remaining tab cannot be closed; the key then does nothing), `Ctrl+Tab` / `Ctrl+Shift+Tab` go to the next and previous tab on every platform. Palette: "Close tab", "Close other tabs", "Reopen closed tab".
- Tabs belong to the window, not to a project: two tabs may show pages of different projects. They are restored at launch.
- **Groups** (4.8.8): the page area can be split into up to three groups, each with its own tab bar, by dragging a tab to an edge or with "Split right" (`Mod+\`). Everything above holds per group. Views moved into the page area are tabs too (view tabs, 4.8.8).

### 4.5 Tool windows

A tool window is a view (4.8.3) that runs beside the page and keeps running when hidden: the **terminal** and the **chat** (ADR 0009), with the tree described above. By default both are tabs of the right sidebar (648 wide, 400 to 60% of the window); like every view they can be moved to any area, share an area as tabs, or sit in two groups to be seen together (4.8).

- **Toggle**: the shortcut shows and focuses the view where it was last; pressed while it has focus, it hides it and returns focus to the page (4.8.5). `Mod+Shift+Enter` maximizes the focused area or group over the body and back.
- **Header**: the area header of 4.8.4 (28 high): the view's name or the view tabs, a context text in `type.small` `text.tertiary`, the view's own buttons, the view menu and `minus`, which hides the area. The header is what a view is dragged by.
- **Terminal header** (the switcher and the narrow priorities below stand; the cross-page mismatch and "Restart here" are replaced by 4.5.1, where a session is shown only on its own page): the context names what the session is on, which is the page it was started from: "on topic Embed the terminal" (the name is a link), then the **folder switcher** (5, Working folders) naming the folder the session runs in. Button: Restart here (`rotate-cw`). Sessions belong to the page they were started from and the view shows the current page's own (4.5.1, which replaced "one session per project" on 2026-11-22). Navigation and folder switches never restart or move a session.
  - *Switching from the header.* The header switcher lists the folders of the session's page (not of the active page) and sets that page's active folder, exactly as the switcher on the page does. The session keeps running where it is; the switcher shows the newly chosen folder followed by "(running in embed-terminal)" in `type.small` `text.tertiary`, so the header never claims a folder the session is not in, and the mismatch below appears.
  - *Mismatch.* When the session was started from another topic, epic or project page than the active one, or its page's active folder is no longer the one it runs in, or the commit mode of the folder it runs in changed since it started (ADR 0011: its instruction is out of date), the context text turns `text.primary` and a ghost text button appears next to it: "Restart in acta-docs" when only the session page's active folder changed, "Restart here" otherwise. Nothing else marks the mismatch.
  - "Restart terminal here" (the "Restart here" button, the icon button, and the palette) ends the session and starts it with the active page's active folder, other folders and focus; "Restart in ..." does the same for the session's own page. With a process running both are a confirmed case of 6.4 ("Restart the terminal? Claude Code is still running in it.", Cancel, Restart). A restart is never automatic.
- **Chat header and states**: see Chat panel in 5.
- Dividers between areas, and between groups, are resize handles (5, 4.8.6).

### 4.5.1 Tools belong to the page they were started from

Decided by the user on 2026-11-22, replacing "one session per project" (4.5 above, components-app.md 5): "Where we are when we start it determines that it starts in the right folder with what it must know. When we move to other topics, that Claude Code is not shown there, only from the place it was launched. That is what must be clearly visualised and understood." And: "the same for claude.ai, the browsers, everything of that kind." One rule for every tool, so one thing to learn:

**A Claude Code session, a chat and an agent browser each belong to one page, the page it was started from. The Terminal, Chat and Agent browser views show the current page's own and nothing else.** Everything else keeps running, out of sight, and is reached by going back to its page.

*Which page owns.* Only a project, an epic or a topic owns tools (they are what has folders and a briefing). Pages that belong to one stand for it: the inbox, the knowledge base and the questions page for their scope (the project, or the epic or topic they are scoped to), a document or memory for its owner. Settings, Trash, Keyboard shortcuts, the Contacts page and a contact page own nothing.

*The current page* is the active tab of the focused page group (4.8.8), or of the last focused one while the focus is in a side area or the bottom panel. When it changes, on the next frame each of the three views shows that page's instances, or its empty state. Nothing is stopped, restarted or moved by navigation: a session's process, a chat's page and a browser's page keep running where they are. Two page groups showing two topics side by side: the views follow the group with the focus.

*Several per page.* A page can have several of each, numbered in the order they were opened, the lowest free number reused: "Claude 1", "Claude 2" (`tool.claude_n`); "Chat 1"; "Browser 1". With one instance the view looks as it does today; from two, an **instance strip** (28, `bg.sunken`, bottom border `border.subtle`, padding 0 x 8, gap 4) under the area header lists them as compact tabs (24, padding 0 x 8, `radius.sm`, `type.small`; the session's `bot` 14 in its state colour before a Claude name; active `fill.selected` `text.primary`, others `text.secondary`, hover `fill.hover`; a 16 trailing slot reserved on every tab for the `x` shown on hover and on the active one, components.md 5). `Ctrl+PageDown` / `Ctrl+PageUp` move between instances while the view has focus (passed through nowhere else). Limits, because each is a process or a web view: 4 Claude Code sessions per page, 3 chats and 3 browsers per page; at the limit the "New" commands are disabled with the tooltip "4 is the most on one page." (`tool.limit`).

*Ownership is always named.* Every view's header context begins with the owner: "Topic T-42 Embed the terminal" (`tool.owner`, the level word of `level.*`, the id, the title truncated first), then what is specific to the tool (below). It is the one place the view says whose it is, so it is never dropped: under the narrow priorities of 4.5 the title truncates to "T-42" before anything else in the header gives way.

**Claude Code sessions (the Terminal view).**
- *Starting* is one obvious act from any owning page: the terminal toggle (``Ctrl+` ``, `Mod+Shift+J`) shows the view; on a page with no session its empty state has the primary button "Start Claude Code here" (`tool.claude_start`), focused, so `Enter` starts it. Also: ``Ctrl+Shift+` `` (start a session on the current page, showing the view; on every platform, the backtick matched by position, 6.1), the view header's `plus` (tooltip "New Claude Code session here", `tool.claude_new`), the palette ("Start Claude Code here"), and the page line's "Show terminal" (below). A session starts in the page's **active folder** with its other folders, its focus and briefing, and Acta's plugin (components-app.md 5, Starting Claude Code); the first session of a page resumes the page's last conversation when "Continue the last conversation of each page" is on, every further one starts a new conversation.
- *Empty state* (an owning page with no session): heading "No Claude Code on this topic" (`tool.claude_none`, with the level word), sentence "Starts in embed-terminal with what this topic knows." (`tool.claude_none_body`, the active folder's name, its path the tooltip), the primary button. With no folder up the chain, the "Where should Claude Code start?" state of components-folders.md 5, unchanged. On a page that owns nothing: "Claude Code belongs to a project, an epic or a topic. Open one to start it or see its sessions." (`tool.no_owner`) and a ghost button "Claude Code (no project)" that shows that view (below).
- *Header*: the owner, then "in embed-terminal" (the folder the session runs in, its path the tooltip), then the folder switcher of 4.5, then, while it waits, `bot` 14 in `warning` and "waiting for you" in `text.secondary` (the colour on the glyph, never on the words; components-app.md 5). Buttons: `plus`, Restart (`rotate-cw`), `ellipsis` (Restart, End session, then the view menu).
- *Restart* replaces "Restart here" and "Restart in ...": a session can only be on its own page now, so the only mismatch left is the folder. When the page's active folder, or the commit mode of the folder the session runs in, changed since it started, the context turns `text.primary` and the ghost text button "Restart in acta-docs" appears (`tool.restart_in`; the page's active folder's name); otherwise Restart restarts in the same folder. With a process running both are the confirmed case of 6.4, unchanged. "Restart terminal here" in the palette becomes "Restart Claude Code" (the session in view).
- *Out of sight.* A session on another page shows where it always did: the `bot` glyph on its page's tree row, the status bar's Claude Code item, the Sessions view and the page line. "Show terminal" there **opens the owning page** in the active tab and shows its session; the view never shows a session of another page.
- *Ending*: the instance's `x`, End session, or `exit` in the shell. Closing the last session of a page shows the page's empty state.

**Chats (the Chat view).** Page-bound like sessions, which keeps one thing to learn: a conversation started about a topic is found again on that topic. Every chat uses **one shared claude.ai profile** (`<data dir>/webview`, ADR 0009), so signing in once signs in every chat on every page (the fewest logins, Settled 2026-11-21). A new chat opens claude.ai's new-conversation page; each chat remembers the address it was last on, as an encrypted value of its page (data.md 11, request 27), so coming back to the page, even after a restart, brings it back where it was. Header: the owner, then "claude.ai". Empty state on an owning page: the Not started state of components-app.md 5 with "Open claude.ai here" creating Chat 1 of this page. "Sign out and clear chat data..." clears the shared profile: every chat of every page goes back to Not started (the confirmation says "every chat").

**Agent browsers (the Agent browser view).** Page-bound, on **one shared profile** (`<data dir>/agent-browser`, ADR 0010), so a site signed into once is signed in for every page. A browser is opened by the human ("New browser here", the view's `plus`) or by a Claude Code session of the page on its first `browser` call. **Each session drives its own browser by default**: the one it opened, named after it in the strip ("Browser for Claude 2", `tool.browser_for`). A browser the human opened is "Browser 1" and any session of the same page may drive it by number (the existing tools' optional `browser` argument; their replies' first line lists the page's browsers, "browsers: 2 (yours), 1"; data.md 11, request 27). A session never reaches a browser of another page. One controlling connection per browser (ADR 0010, 3, per instance). Header: the owner, then "driven by Claude 2" (`tool.driven_by`) or nothing. Stop, Resume, the handoff and the activity line are per browser.

**Resources.** Off-screen instances keep running, with two limits so a day of pages does not fill the memory: a web view (chat or browser) that has been off screen and unused for 10 minutes is closed and its address kept, and when its page comes back it reopens there ("Opening claude.ai..." or "Starting the browser..." after 400 ms, as on first open); at most 6 web views are open at once, beyond which the one off screen for the longest closes first (a browser with a call in flight or a handoff waiting is never closed). An agent browser off screen is parked, as before, so the agent's screenshots keep working while its page is elsewhere. Claude Code sessions are never closed by Acta: they are the person's work; their count per page is the only limit.

**Claude Code (no project)** (the user's request of 2026-11-22: "a basic Claude Code with nothing by default, in my home folder, for when I want it to work without context"). A separate **view**, not a page's tool, because it belongs to no page: key `free_claude`, name "Claude Code (no project)" (`tool.free`; « Claude Code (sans projet) »), icon `terminal` (the prompt without the frame, never the page terminal's `square-terminal`), default place the bottom panel, hidden; View › Claude Code (no project) (its titlebar toggle left with the menu bar, menus.md 4.10.4; while hidden its busy dot is on the Terminal toggle, components-app.md 5); key `Ctrl+Alt+J` (`Cmd+Option+J` on macOS; the AltGr rule of 6.1 applies); palette "Claude Code (no project): Show" and "New Claude Code (no project)". Why a view of its own and not the terminal's empty state or a page: it must look the same from every page, which is exactly what a page-bound view does not do, and it must never be mistaken for a page's session, which a shared view and icon would invite.
- *What it is*: `claude` started in the **home folder**, with no `--add-dir`, no focus, no briefing and **no `--plugin-dir`**: Acta passes nothing, so it is plain Claude Code. (If the person installed Acta's plugin in Claude Code globally, its hooks find no attached folder at the home folder and stay silent, as for any session outside Acta's folders, ADR 0005; to verify, PLAN.md.) No presence row, so it is not in the Sessions view, the tree or the status bar's count; it has no agent browser (the `browser` tools come with Acta's plugin).
- *Header*: name "Claude Code (no project)", context "In your home folder, without Acta's context" (`tool.free_context`, the home path as the tooltip). Several are allowed, up to 4, in the instance strip as "Claude 1", "Claude 2"; `plus` "New Claude Code (no project)".
- *Empty state*: heading "Claude Code without a project" (`tool.free_title`), sentence "For work that needs no project: it starts in your home folder and knows nothing about Acta." (`tool.free_body`), primary button "Start" (`tool.free_start`).
- Conversations are not resumed: each start is a new conversation (`claude` with no arguments). Closing, restarting and quitting with a process running follow 6.4, as every terminal.

*Migration from one session per project.* Nothing is migrated at runtime: sessions do not survive a restart today. After the update, the first time the Terminal view is shown a page with no session shows its empty state; a page's "last conversation" (already stored per page) is what its first session resumes, so work picked up on a topic continues there. The project session that used to follow every topic simply is the project page's session now. The `preferences.json` layout keeps its view keys; `free_claude` is new, placed by the defaults (4.8.12: an unknown key on an older Acta is dropped, a missing one placed at its default).

### 4.6 Status bar

24 high, `bg.sunken`, top border `border.subtle`, full window width, `type.small`, `text.tertiary`. Items are ghost controls as tall as the bar with padding 0 x 8 (hover `fill.hover` and `text.secondary`, keyboard focus ring inset). It answers two questions that had no home, is Claude Code wired to this work and which Acta is this, and it takes the update indicator out of the titlebar. It never shows messages, counts, a clock or progress; those would make it a second place to look.

- **Left**: the active project (`folder` 14 and its name; activating it is "Switch project", `Mod+O`), then the **Claude Code status**, then the **vault status** once the vault exists (locked, unlocked, or a Claude Code request waiting; components-vault.md 5, Status item), then the **plan usage** meters (components-app.md 5, Plan usage).
- **The active project** is the project of the active page. Pages that belong to no project (Settings, Trash, Keyboard shortcuts) keep the project of the last page in this window that had one. It decides what the status bar names, where quick capture files a note and what `Mod+L` and `Mod+T` act on. On first run, with no project at all, there is none: the project item is absent, the Claude Code status reports setup only, and whatever needs a project shows its empty state (the first-run page, 8.5).
- **Right**: the files being edited while a copy is open in another app (components-attachments.md 5), the zoom item while the zoom is not 100% (4.9), the update indicator (5), then the version ("Acta 0.4.1", `tnum`; opens Settings at About).
- **Claude Code status**: a glyph 14 and words, never colour alone. It reports what `acta setup --check` (ADR 0005) reports, checked at launch, after setup, and when the window regains focus, plus one fact about the active project.

| State | Glyph | Text | Activating it |
|---|---|---|---|
| Setup incomplete | `circle-dashed` in `text.tertiary` | "Claude Code: not set up" | Opens Settings at Claude Code |
| The `claude` command was not found | `circle-slash` in `text.tertiary` | "Claude Code: not found" | Opens Settings at Claude Code |
| Set up, but the active project has no working folder, so sessions started outside Acta cannot find it | `circle` in `text.secondary` | "Claude Code: no folder for this project" | "Set working folder..." |
| Set up and the project has a folder | `circle-check` in `text.secondary` | "Claude Code: ready" | Opens Settings at Claude Code |

The tooltip of the ready state gives the last write: "Last wrote 2 min ago in Embed the terminal". While Claude Code sessions run, the item names only the most urgent state ("Claude Code: 1 waiting for you"; with none waiting "Claude Code: 2 working"; else "Claude Code: 1 idle"), `bot` in that state's colour; the tooltip lists every state with its count, one per line. Activating it shows the Sessions view (components-app.md 5, Claude Code sessions). Clarity review 2026-11-22: the full list made the status bar a sentence; the bar answers "does something need me", the view answers the rest.

### 4.7 Preferences file

Theme, language, the layout of 4.8.12 (areas, sizes, where each view is, page groups), the open tabs (each a typed reference: a record id, or a fixed page key such as `inbox` or `knowledge` with its project id, `trash`, `settings`, `shortcuts`, `contacts`, `imports`; never a title), the tree's expansion state (folded projects and epics, unfolded "N closed" groups), the Overview's unfolded "More" and "Needs attention" (record ids), the terminal font size, the reading text size (3.2), the zoom (`zoom`, an integer percent, 4.9), the folded page sections (`folds`, a list of fixed keys such as `topic.timeline`, never a record id; components-records.md 5, Section fold), each open tab's scroll position and focused element (`pages`, keyed by route key, numbers and fixed focus keys only; on a fitted page per region, below) and the pages whose Claude Code session was running at quit (`sessions`, record ids; interaction.md 6.6, Resume), the Claude Code settings (new conversation every time, flash when waiting, hide the usage meters), the version that last ran (for "Updated to 0.4.1") and the one-time flags (claude.ai opened in the panel, sign-in help dismissed, chat data clearing still pending; an export suggestion shown, once that suggestion exists) live in `preferences.json` in Acta's data directory, not in the encrypted database: they must be readable before the database opens, so that first run and the key-loss screen come up in the user's theme and language. The file holds no user content and no key material: drafts of unsaved editors are user content and live in the encrypted database, never here; if it is missing or unreadable, Acta starts with the defaults (System theme, English) and says nothing. A `reading_width` value written by an earlier version (the Reading width setting, removed on 2026-12-15, 4.2.2) is read and ignored, and is gone after the next write; the file is never rejected for it. Questions and people (components-questions.md 5) add three things and no content: the fold of each page's "N closed" questions (a record id, kept with the tree's "N closed" groups as `questions:<id>`), the "Also log it as a decision" checkbox (a boolean, stored only when unchecked), and the questions page as a fixed page key `questions` with its scope's record id. Contacts (components-contacts.md 5) add only the fixed key `contacts` and contact ids as tab references; a contact's name, details and the profile live in the encrypted database, never here. The Markdown editor adds one boolean, `editor_source` (Source view, components-editor.md 5). Dictation (components-voice.md 5) adds four settings and no content: the engine, the chosen model's id, the language and the graphics-card checkbox. The chosen microphone is a device id that can carry a person's name ("Alexandre's headset"), so it lives in the database's local values instead, with the model's recorded size and modification time (ADR 0014, 4).

**Per-region page state** (4.2.2, Scroll memory). On a fitted page, `pages` holds one entry per region under `regions`, beside the page's own stacked `scroll` and `focus`, for example `{"T-4": {"scroll": 0, "focus": "entry:12", "regions": {"topic.timeline": {"scroll": 320, "focus": "entry:12"}, "topic.questions": {"scroll": 0}}}}`. An older reader ignores `regions` (unknown fields are skipped). Region keys are `<page kind>.<section>` from this fixed list, and nothing else is accepted: they are validated against the list, separately from route keys (`resume::is_reference` rejects `.` and must not be reused for them).
- Topic: `topic.state`, `topic.description`, `topic.timeline`, `topic.properties`, `topic.questions`, `topic.transcripts`, `topic.knowledge`.
- Epic: `epic.properties`, `epic.attention`, `epic.description`, `epic.questions`, `epic.transcripts`, `epic.knowledge`, `epic.topics`.
- Project: `project.properties`, `project.overview`, `project.description`, `project.questions`, `project.knowledge`, `project.topics`.
- Contact: `contact.properties`, `contact.address`, `contact.asked`, `contact.report`, `contact.transcripts`.
- Inbox: `inbox.capture`, `inbox.open`, `inbox.filed`.
- Knowledge base: `knowledge.list`, `knowledge.reader`. Contacts: `contacts.list`, `contacts.reader`.
- Document or memory: `document.contents`, `document.body`, `document.properties`, `document.history`. Transcript: `transcript.text`, `transcript.properties`.
- Questions: `questions.list`. Trash: `trash.list`. Keyboard shortcuts: `shortcuts.groups`.
- Settings: `settings.first`, `settings.second`, `settings.third`, its columns, left to right (4.2.2, Settings).
- Vault page: `vault.list`, `vault.reader`. Vault entry: `vault_entry.properties`, `vault_entry.secrets`, `vault_entry.access`, `vault_entry.activity` (components-vault.md 5, Page state). Nothing transient of the vault (a revealed value, a countdown, an editor) is ever kept.

### 4.9 Zoom

Requested by the user on 2026-11-22: the whole interface must grow and shrink with one key, for screen sharing above all, and a shared screen must be able to show only what the call is about (section folds, components-records.md 5, Section fold).

**What zoom is.** One factor that scales everything Acta draws, as if the display's scale factor were multiplied by it: type, spacing, control heights, icons, borders, radii, the terminal grid, the chat and agent browser web views, overlays, toasts, the updater window. Nothing is laid out differently at a given zoom than in a window of the same *effective size* at 100%: the **effective size** of the window is its size in logical px divided by the zoom, and every rule of 4.2, 4.8.10 and 10.3 reads effective px. Sizes stored in `preferences.json` (area sizes, shares) are effective px too, so a sidebar keeps its proportion to its content when the zoom changes. Colour and contrast do not change (2.2 holds at every zoom).

| | Value |
|---|---|
| Steps | **90%, 100%, 110%, 125%, 150%, 175%, 200%**. The browser ladder, not 10% steps: screen sharing wants 150% in three presses, not five. |
| Default | 100% |
| Floor | 90%. Zoom out exists to win back room on a small screen, and one step does it; at 90% the smallest role (`type.small`, 12) renders at 10.8, and any lower step would break the 12 floor of 3.2 by more than a pixel. |
| Ceiling | 200%, and never more than fits (below). |
| Stored | `zoom` in `preferences.json` (4.7): an integer percent, one per installation (every window, the updater included). A value that is not a step is read as the nearest step; missing or unreadable is 100. |

**Applied zoom and chosen zoom.** A zoomed window needs at least **760 x 480 effective** (the titlebar's toggles and window controls fit at 760; a body of 420 still holds a page of 200 and a bottom panel of 160, 4.8.10). So while the zoom is above 100%, the window's minimum size is max(880, 760 x zoom) by max(560, 480 x zoom) logical px. Zooming in on a window smaller than that grows the window to it, keeping its top-left corner and moving it up or left only as far as needed to stay inside its monitor's work area. A step whose minimum the work area cannot hold is skipped: `Mod+=` at the largest step that fits does nothing. When the window is made smaller by something other than the user's own drag (moved to a smaller monitor, snapped by the system, restored by the OS at a smaller size), the **applied** zoom drops to the largest step that fits and the **chosen** zoom stays stored; the applied zoom returns to the chosen one as soon as the window has room. As in 4.8.10, what the window allows is never saved. Examples, maximised: 1920 x 1040 logical takes 200%; 1536 x 790 (a 1920 x 1080 laptop at 125%, taskbar out) takes 150%; a window snapped to half height on a 1080p screen stays at 100%.

**Rendering.** Text is shaped at the zoomed size, never a scaled bitmap, so hinting and whole-pixel baselines hold (3.1). Lucide icons are rasterised at their zoomed size from the SVG. 1px borders, rules, the 2px focus ring and the scrollbar snap to whole device pixels and are never under one device pixel. Image thumbnails scale from their stored 256 px source (components-attachments.md 5), sharp up to 200%. A zoom change is one frame, no intermediate state, within the 50 ms budget of a theme switch (6.3), never animated; the scroll position of every list and page is kept by anchoring on its first visible item (6.5, rule 2).

**What it multiplies.** Text size (3.2) keeps its meaning in effective px and multiplies with the zoom, and the page grid (4.2.2) reads the effective size, so a zoom step can change a page's layout (at 150% a 1920 x 1080 window lays its pages out as a 1280 x 720 one, fitted in two columns): at 150% with Text size Large, timeline bodies render at 27. The terminal's own text size (11 to 18, 3.2) multiplies too: its cell is the terminal size times the zoom, so zooming reflows the grid like a resize (the session keeps running; fewer columns fit). The terminal size keys stay separate (`Ctrl+Alt+=` / `Ctrl+Alt+-`, `Cmd+Shift+=` / `Cmd+Shift+-`): one sizes the terminal alone, the other everything. The chat and the agent browser get the zoom as their web view's zoom factor (WebView2 `ZoomFactor`), so a page in them grows with the window; their own zoom is turned off (`IsZoomControlEnabled` and `IsPinchZoomEnabled` false) so that `Ctrl+wheel` or a pinch inside them cannot give one view a zoom of its own. The agent browser's page then lays out at a narrower CSS width, exactly as when its view is resized; Claude Code's screenshots and clicks are in the page's own coordinates and must keep matching (a test, PLAN.md).

**Keys** (6.1). Zoom in: `Mod+=`, also `Mod++` (`Ctrl+Shift+=` on Windows and Linux; on macOS `Cmd+Shift+=` stays the terminal's text size, so there zoom in is `Cmd+=`, and `Cmd++` only on layouts that type `+` without Shift) and `Mod+Numpad+`. Zoom out: `Mod+-` and `Mod+Numpad-`. Reset to 100%: `Mod+0` and `Mod+Numpad0`. `=`, `+` and `-` match the character the layout types; `0` matches the physical key, as every digit shortcut does (6.1, Keyboard layouts). No wheel or pinch zoom: a pinch or a `Ctrl+wheel` meant for something else would change the whole window by accident, and the keys and the palette are enough for a deliberate act. In the terminal on Windows and Linux, `Ctrl+-` goes through to Claude Code (its undo, 6.1), so there zoom out is the palette or `Ctrl+0`; `Ctrl+=`, `Ctrl+Shift+=` and `Ctrl+0` are kept by Acta (none is a shell or Claude Code key). The chat and agent browser web views keep all of them for Acta.

**Palette** (6.1): "Zoom in", "Zoom out", "Reset zoom", each with its key, and "Zoom: 150%" for each step (`cmd.zoom`, the pattern of "Text size: Large"). At the floor "Zoom out" is not listed, at the largest step that fits "Zoom in" is not, at 100% "Reset zoom" is not.

**Indicator: the status bar, not a toast.** The change is seen on the whole window, so a toast would say what is already visible (DESIGN 1, never-list). What is not visible, days later, is that the window is *not* at 100%; so while the applied zoom is not 100% the status bar carries one item at the right, before the update indicator: "Zoom 150%" (`zoom.status`, `type.small` `text.tertiary` `tnum`, a ghost control like the other items: at rest 6.18 / 5.33 on `bg.sunken`, hover `text.secondary` on `fill.hover` 6.96 / 6.14). Activating it resets to 100%; tooltip "Reset to 100%" with `Mod+0` (`zoom.status.tip`). When the applied zoom is below the chosen one, the item shows the applied value and the tooltip adds the line "You chose 175%. 150% is the most this window can show." (`zoom.limited`). At 100% the item is absent. When the status bar's items no longer fit (an effective width near 760), they give way in this order: the version, then the plan usage meters, then the Claude Code item's words (its glyph stays, the words move into its tooltip), then the files-being-edited item's words (its `pencil` and number stay; components-attachments.md 5); the active project's name truncates last; the zoom item and the files-being-edited item never go, since each is a way back (to 100%, to unsaved work).

**Settings > Appearance** (components-app.md 5): a row "Zoom" (`settings.zoom`), description "Everything in the window." (`settings.zoom.hint`: it is what tells it apart from Text size, "Timelines, notes and documents."), control the stepper of the Terminal text size row, "[- 150% +]", minus disabled at 90%, plus disabled at the largest step that fits. Placed after Language and before Text size: the general before the particular.

**Screen sharing** (the user's use). Showing only what the call is about is ordinary Acta, not a mode: `Mod+=` to zoom; `Mod+Shift+[` to collapse the open page's sections, then open only the one being discussed (components-records.md 5, Section fold); `Mod+B` hides the tree, which names every project, or "Projects: Collapse all" folds it; `Mod+Shift+B` hides the terminal and the chat; Settings > Claude Code, "Show plan usage in the status bar", hides the meters. All of it is remembered, so a person who shares often finds the window as they left it.

*Considered and refused: a "Presenting" mode* (one switch hiding the usage meters, sessions, unread dots, the tree, contact notes). (a) What is private changes with each call: the tree that must hide from a client is what a teammate came to see, so a fixed list gets the call wrong either way. (b) A mode that hides things silently is a second state to forget: whoever ends the call without turning it off finds meters and dots gone days later with nothing saying why, the failure the zoom indicator exists to prevent. (c) Each thing it would hide already has its own visible, remembered control (above), and unread dots are not private: they say that Claude Code wrote, never what. Revisit only if the user, having used folds and zoom, still asks for one switch.
