# Design system audit, 2026-12-16

Scope: every rule of the design system the user wrote for their other projects (appendix A, verbatim), read against Acta's design docs (DESIGN.md, color.md 2, typography.md 3, layout.md 4.1, components.md 5, components-records.md 5, interaction.md 6.3, checklist.md 9) and spot-checked in the code of `main` at 194d102 (`crates/acta-app/src`). The user's question: "est-ce qu'on peut l'exploiter pour delight Acta ?". The user answered the four questions on 2026-12-16, each with the recommendation, and validated the delight list (section 4); the adopted rules are folded into the specs (section 5). The code is unchanged: the build is in PLAN.md.

Constraints the user set the same day, applied as decisions, not reopened:
- Acta keeps its verdigris accent. Rules are adopted, never the palette.
- Where the two systems disagree, Acta's own decisions win: fitted pages of regions with no surfaces (no cards, no KPI cards, no dashboard of cards), the full width (no 1280 max-width), reading-first prose at the 34 em measure and the reading size (not 13 px everywhere), one sans and one mono, the approved menu bar (no descriptions in menu items), and the never-list of DESIGN.md.

Verdicts: **Adopt** (Acta gains; the change is stated with before and after), **Already done** (where), **Contrary** (to a decision, cited), **N/A** (nothing in Acta for it to apply to). A rule with two halves gets one verdict per half.

## 1. Rule by rule

### Core rules

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 1 | Neutrals everywhere, one accent, accent only on primary action, active item, key figure | Already done | color.md 2.1 (`accent` row), principle 2, checklist 9 (three accent elements at rest). Acta has no key figures. |
| 2 | 1px borders or whitespace to separate; no shadows except popovers and modals | Already done | layout.md 4.1 (Borders vs shadows), principle 3. |
| 3 | Small text: 13 body, 12 muted labels, large bold figures | Contrary | User decision 2026-12-16 (reading-first, not 13 everywhere); typography.md 3.2: `type.ui` 14, `type.reading` 15 / 24. |

### Tokens

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 4 | No hardcoded colour in components | Already done | `theme.rs` is the only module with a colour; its tests parse color.md 2.1 and 2.2. A grep of `rgb(0x` / `hsla(` outside `theme.rs` finds none. |
| 5 | No hardcoded radius | Already done | `RADIUS_XS` to `RADIUS_XL` in `theme.rs:31-35` (4, 6, 8, 10, 12). |
| 6 | No hardcoded spacing; every spacing a step of the scale | **Adopt** | layout.md 4.1 already has the scale (2, 4, 8, 12, 16, 24, 32, 48) and checklist 9 already says "every gap is on the spacing scale", but the code does not hold it: of about 920 padding, margin and gap values, 31 are off the scale: `6` as a **gap** in `commits_view.rs:1030,1145`, `files_view.rs:1208`, `file_viewer.rs:1559,1582`, `markdown_view.rs:824`, `record_page/folders.rs:2219,2333,2758`, `voice/settings_view.rs:742`; `22` in `ready.rs:847`, `transcript_page.rs:932,983`; `14` in `transcript_page.rs:993`. After: gaps of 6 become 8 (between an icon and its text, 4.1 "8 between related items") or 4 (inside a control); 22 and 14 become 24 and 16. Rule added to 4.1: a vertical padding that centres a line in a fixed row (6 + 20 + 6 = 32 in a Markdown table cell and in the notice) is derived, not chosen, and stays; the row height is what sits on the grid. No `SPACE_*` constants: the scale is short and the checklist line catches literals in review. |
| 7 | The token set (accent, hover, soft, on-accent; canvas, surface, surface-muted; border, border-strong; text, muted, subtle; semantic colours and their soft fills; three radii; shadow-pop; seven spacing steps) | Already done, in Acta's names | `accent`, `accent.hover`, `accent.pressed`, `accent.subtle`, `text.on-accent`; `bg.sunken` / `base` / `raised` / `overlay`; `fill.hover` / `selected` / `pressed`; `border.subtle` / `default` / `strong`; `text.primary` / `secondary` / `tertiary` / `disabled`; `danger`, `warning`, `success`; `radius.xs` to `xl`; `shadow.overlay`; `space.*`. The palette values are Contrary (user decision 2026-12-16: keep verdigris). The `*-soft` semantic fills are **not added**: they exist only to fill badges, which Acta does not adopt (rule 31), and no token is added without a use. |
| 8 | Dark theme: lighten the accent if on-accent contrast is under 4.5 | Already done | color.md 2.2: `text.on-accent` on `accent` 7.10 dark, 5.67 light. |
| 9 | One saturated accent, never two | Already done | Principle 2; never-list. |

### Type

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 10 | Inter, single family | Contrary | typography.md 3.1: the platform sans (Segoe UI Variable, SF Pro, Inter on Linux) plus JetBrains Mono NL; one sans and one mono (user decision). |
| 11 | Numbers in `tabular-nums` | Already done | typography.md 3.1 (`tnum` wherever digits align or tick), checklist 9; `type_scale::tabular()` on every numeric cell of the topic table (`record_page.rs:3825,3930,3941`), commits, contacts, attachments. |
| 12 | Page title 20 / 28 600; max size 20 outside figures | Contrary | typography.md 3.2: `type.title` 24 / 30, the largest size, chosen so a fitted page's head carries the page. |
| 13 | Section title 15 / 22 600 | Contrary | typography.md 3.2 "Why page sections are 14" (clarity review 2026-11-22): `type.ui-strong` 14 / 20 in `text.secondary`. |
| 14 | Body and table cells 13 / 20 | Contrary | User decision 2026-12-16; `type.ui` 14 / 20, `type.reading` 15 / 24. |
| 15 | Labels 12 / 16 500 muted | Already done at 12; Contrary on 500 | `type.small` / `type.label` 12 / 16. Weight 500 does not exist: two weights, 400 and 600 (3.1, never-list). |
| 16 | KPI figure 24 / 32 700 | N/A | No KPIs (Overview decision 2026-11-21, components-records.md 5); no 700 in the UI. |
| 17 | Meta and help 12 / 16 400 subtle | Already done | `type.small` in `text.tertiary`. |
| 18 | No italics | Already done | typography.md 3.2: italics for Markdown emphasis only. |
| 19 | No uppercase | Already done | Never-list (all-caps labels); sentence case in both languages. |

### Layout

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 20 | Shell: sidebar 220 plus content; canvas background, content in surface cards | Contrary | Direction amendment 2026-12-15: regions with no surface; the tree is 260 (layout.md 4.2). |
| 21 | Content padding 32, max-width 1280, 16 between cards, 24 between sections | Contrary on max-width and cards; Already done on 32 and 24 | Full width (user decision); stacked pages pad 32 at the sides and set sections 24 to 32 apart (4.2.2). |
| 22 | List page order: title, KPIs (max 4), toolbar, table | Already done without KPIs | List pages are head, toolbar (search, filters, the one action at its end), list (4.2.2; components-records.md 5, Topic table). KPIs Contrary (no figures made for the grid, 4.2.2). |
| 23 | One primary action per screen, top right or at the toolbar's end | Already done | components.md 5, Button (Primary: "at most one per view or dialog"); "New topic" at the toolbar's right end. |
| 24 | Sidebar item 18 icon and 13 label, 36 high; active item `accent-soft` with 600 and a 3px accent bar | Contrary | layout.md 4.2.1 and components.md 5 (Tree row): rows of 28, weight marks structure never state, the selected row is the neutral `fill.selected`; the accent budget of checklist 9. |
| 25 | More than 8 modules: top navigation | N/A | One tree, a palette and a menu bar (4.10). |

### Components

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 26 | KPI card | Contrary | Never-list and Direction: no dashboard made of cards; the Overview is attention lines (components-records.md 5). |
| 27 | Table head 12 / 500 muted, 36 high | Already done at 12 muted; Contrary on 36 | Header row 28, `type.small` `text.tertiary` (components-records.md 5); one density (4.1). |
| 28 | Rows 48 (40 compact), horizontal separators only, no zebra | Contrary on height and lines; Already done on zebra | Rows 32 and no line between rows (components-records.md 5; checklist 9 "no divider where spacing already separates"). |
| 29 | Hover `surface-muted`, whole row clickable | Already done; **Adopt** the pressed state | `record_page.rs:3894-3900`: hover `fill.hover`, a click anywhere opens the topic. The row has no pressed fill, which components.md 5 lists for every row. After: `fill.pressed` while the pointer is down, on the topic table, the Overview lines, the Questions, Contacts, Trash and Vault rows. |
| 30 | Text left, numbers right | Already done | Due, Questions, Entries, Updated right-aligned with `tnum` (components-records.md 5; `record_page.rs:3814,3929,3940`). Added to the checklist as its own check (section 5). |
| 31 | Empty value: a muted dash | **Adopt** | Before: "No date: an empty cell" (Due), "Empty when the topic has none (no placeholder)" (Current state), an empty Report to and a blank Questions cell. A column with holes reads as a layout fault at 1920, where a row is 1180 wide. After: a cell whose column is shown and whose row has no value shows `–` (U+2013) in `type.small` `text.tertiary` (`text.secondary` on a selected row, 2.2), aligned as the column's values (right for Due, Questions, Entries; left for Report to and Current state), no tooltip, not a control. Measured: `text.tertiary` on `bg.base` 5.78 dark, 5.67 light; on `fill.hover` over it 4.97 / 5.09; `text.secondary` on `fill.selected` over it 5.93 / 6.17. Applies to the topic table, the Questions page, the Contacts page, the Trash and the Vault table; not to the properties block, where an unset property is not drawn (components-records.md 5). Question 2. |
| 32 | Status as a badge: soft background, same-hue text, never raw coloured text | Badge: Contrary. Never coloured text: **Adopt** | The badge: color.md 2.3 (status is a glyph shape plus a word; it reads in greyscale; in lists colour is left to Active and Blocked), components-knowledge.md 5 and components-records.md 5 ("no colour, no badges"), principle 3 (a pill per row is a box inside a row). The half that holds: the Due cell draws its words in `warning` when overdue (components-records.md 5, Due column; `record_page.rs:3817-3826`), and the Overview's epic rows reuse it. The vault, specified later, already does it right: "`clock-alert` in `warning` with words in `text.secondary`" (checklist 9, Vault). After: the glyph keeps `warning`, the words are `text.secondary`, everywhere a date is overdue. Measured: `text.secondary` on `bg.base` 7.50 / 7.26, `fill.hover` 6.45 / 6.52, `fill.selected` 5.93 / 6.17. Question 4. |
| 33 | Card header: title and count badge left, search right | Already done, count as text | A region's header row: label in `type.ui-strong`, count in `type.small` `text.tertiary`; search and filters in the toolbar. A count badge is Contrary (counts are text; the never-list's badge rule is about the tree's and the taskbar's counts). |
| 34 | Button 36, `radius` 8, 13 / 500, optional 16 icon left | Contrary on size and weight; Already done on the icon | components.md 5: 28 high, `radius.sm` 6, `type.ui` 14, icon 16 with gap 8 (one density, 4.1). |
| 35 | Primary accent fill; secondary surface and `border-strong`; ghost with a muted fill on hover; destructive as danger text, solid only in a confirmation | Already done | components.md 5, Button, row for row. |
| 36 | Input 36, `border-strong`, radius, 12 label above | Already done on the border; Contrary on 36; N/A on the label | 28 high, 1px `border.strong` (components.md 5). Acta labels a field beside it (properties block, Settings rows). |
| 37 | Input focus: accent border and a 3px `accent-soft` halo | **Adopt** | Before (components.md 5, Text input): the 1px `border.strong` becomes a 2px `focus.ring` band inside, the same ring as a focused button, so a field taking keystrokes does not read differently from a focused button. After, for **text inputs and multi-line editors only** (the things that take typing: search fields, the properties' inputs, dialogs, Settings, the composer, the editors): the 2px `focus.ring` band inside as today, plus a flat 3px band of `accent.subtle` just outside the edge, same radius plus 3, no blur, no offset. It shows for keyboard and pointer focus alike while the field holds the caret (unlike the ring of other controls), takes no layout space, and is drawn only where the field sits at least 4 inside any clipping parent (every field in a region does: regions pad 24). Measured: the halo over `bg.base` is `#2E3935` dark, `#DAE4E0` light, 1.35 / 1.25 against the page (decoration: the ring carries the boundary); the ring against the halo 5.05 / 4.55. No new token. Question 1, because in GPUI it is a shadow with a spread. As merged: boxed fields only, not the palette's input, quick capture or the document editor, which have no box; the halo's radius (field + 3) is the one derived radius. |
| 38 | Search: leading icon, specific placeholder | Already done | Knowledge: `search` 16, "Search knowledge" (components-knowledge.md 5); palette input. |
| 39 | Filters: a row of quiet selects (label and chevron) under search; periods as a segmented control; an active filter as a removable tag | Segmented: Already done. Removable tag: Already done for the Overview's filters. Quiet selects and a tag for every set filter: **Adopt** | Segmented control for Open / All / Closed and Overdue / Next 7 days (components.md 5). The filter chip with its `x` (components-records.md 5, Filter chip). Before: the knowledge page's "Level: All", "Kind: All", "Author: All" and the inbox's "Report to: anyone" are compact **secondary** dropdowns (an outline each), a set one shows its value in 600, and one ghost "Clear" clears all (components-knowledge.md 5, components-questions.md 5). Three outlines at rest are the loudest thing in the toolbar. After: at rest a compact **ghost** dropdown, label in `type.ui` `text.secondary` then `chevron-down` 14; once set it becomes the filter chip's look (`fill.selected`, `text.primary`, "Kind: Memories") with its own `x` (tooltip "Clear filter", `filter.clear`) that resets that filter alone; "Clear" stays when two or more are set. One look for every active filter in Acta. |
| 40 | Badge 20, `radius-sm`, 11 / 500; neutral badge muted | Contrary | Rule 32; 11 px is under Acta's 12 minimum (3.2). |
| 41 | Popover and menu: surface, `radius-lg`, `shadow-pop`, border | Already done | components.md 5, Context menu: `bg.overlay`, `radius.lg`, `shadow.overlay`, 1px `border.default`. |
| 42 | Menu item: icon in a muted square, 13 / 500 title, 12 muted description | Contrary | The user's constraint of 2026-12-16 (preamble): the approved menu bar, no descriptions in menu items; layout.md 4.1, Icons (never filled, never inside coloured circles); `type.menu` 13 / 18 at 400. |
| 43 | Charts: accent and two greys, direct labels | N/A | No charts (Overview decision 2026-11-21: "weekly charts, sparklines, burn-down and velocity" left out). |
| 44 | Icons: Lucide only, 1.5 stroke, 16 or 18, muted | Already done | layout.md 4.1, Icons: Lucide, 1.5 stroke, 16 and 14, `text.secondary` at rest. |

### States

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 45 | Every screen handles all four states | **Adopt** as a per-screen check | checklist 9 has "Empty, loading (over 400 ms only), error and long-content states exist", but no screen has ever been audited against it, and the code has gaps (section 3). After: the four-states table of section 3 is kept in this review and each screen's row is closed by the polish build; the checklist line names the four states with Acta's meaning of each (section 5). |
| 46 | Loading: content-shaped skeletons, no full-page spinner | Skeletons: Contrary. No spinner: Already done. The 400 ms line: **Adopt** (build it) | interaction.md 6.3: opening is "50 ms, no intermediate state", "the old content stays in place until the new content is ready"; never-list: skeleton shimmer, a spinner before 400 ms. A skeleton is an intermediate state, and on a local database it would flash. But 6.3's one loading signal, "Opening..." (`common.opening`) after 400 ms, is in the catalogue and **used nowhere in the code** (only its test, `i18n/mod.rs:478`). After: every place that can exceed its budget (section 3) shows that line after 400 ms. |
| 47 | Empty: one sentence on what to do and the primary action | Already done in the spec | components.md 5, Empty state: heading, one sentence, the one action with its kbd hint, top-left of its region. Code gaps in section 3. |
| 48 | Error: plain language, no technical code, a retry button | Already done in the spec; **Adopt** the retry where it is missing | copy.md 7 and checklist 9 ("Errors state what failed and the next step"). After: a failure that can pass (a read, a network call, a process) offers "Try again" (`common.try_again`) next to its message; a failure that cannot (a file too large) states the next step instead. Gaps in section 3. |
| 49 | Success: a toast bottom right, 4 s | Contrary | Never-list: "toasts for things the user can already see changed"; components.md 5, Toast: bottom-left (the chat's web view on the right would cover it), 6 s, for undo and failures only. Acta's success state is the change itself, visible on the next frame (writes are optimistic, 6.4), plus "Undo" where the write removed something. |
| 50 | Transitions 120 to 150 ms ease-out, colour and opacity only | Overlays: **Adopt**. Hover and selection: Contrary | Principle 5 and interaction.md 6.3 "Never animates": hover, selection, focus, navigation, theme. 6.3 already lists the overlays that animate (palette, capture, menu, tooltip, dialog, due date picker: 100 ms opacity plus a 4px rise; toasts 140 ms plus 8px), but **none of it is built**: no element in `crates/acta-app/src` uses `with_animation`, so every overlay pops in on one frame. After (6.3 table): in, opacity 0 to 1, 120 ms ease-out; out, opacity 1 to 0, 60 ms linear; toasts the same; no translate (the user's rule: colour and opacity only; Question 3). The remote-change highlight and drag reorder rows stay as specified. Reduce motion makes all of it instant, as today. Typing into an overlay that is fading in works from its first frame. |

### Content

| # | Rule | Verdict | Where |
|---|---|---|---|
| 51 | Short domain labels; a button is a verb; a page title is the noun of what it shows | Already done | copy.md 7 (voice, vocabulary). |
| 52 | Numbers, currency and dates in the UI locale | Already done | copy.md 10.2 and 10.2.1. |
| 53 | Realistic demo data, never lorem ipsum | Already done | "Alexandre" in all sample data (checklist 9, Copy; `dev_seed.rs`). |

### Never

| # | Rule | Verdict | Where |
|---|---|---|---|
| 54 | Gradients, glassmorphism, glow, card shadows | Already done | Never-list (gradients, glow, blur); layout.md 4.1 (shadows only on floating layers). |
| 55 | A second accent, or accent as decoration | Already done | Principle 2. |
| 56 | Cards inside cards | Already done | Principle 3 ("Boxes inside boxes are a defect"); 4.2.2 (no region inside a region). |
| 57 | Radius over 12; mixing pill and square buttons | Already done | layout.md 4.1 (12 the largest); never-list (pill-shaped buttons). |
| 58 | Centred text in tables or forms | Already done | Never-list (centred body text); tables left and right aligned. |
| 59 | Coloured icons | Contrary | color.md 2.3: status glyphs and the warning, danger and success glyphs carry their token colour; that is how Active and Blocked stand out in a list. |
| 60 | Illustrations, emoji | Already done | Never-list. |
| 61 | Hero sections, oversized titles, marketing subtitles | Already done | Direction; the first run is an empty state, not a hero (screens.md 8.5). |
| 62 | Any value outside tokens | As rules 4 to 6 | Colours and radii hold; spacing is Adopt (rule 6). |

### Pre-ship check

| # | Rule | Verdict | Where, and what changes |
|---|---|---|---|
| 63 | One primary action per screen | Already done | checklist 9, Tokens and type ("the single primary action"). |
| 64 | Accent only where allowed | Already done | checklist 9 (accent line, three at rest). |
| 65 | All spacing multiples of 4 | **Adopt** | checklist 9 line extended (section 5); the off-scale values of rule 6. |
| 66 | Numeric columns right-aligned, `tabular-nums` | **Adopt** the right-alignment half | checklist 9 has `tnum` only; section 5 adds right alignment and the empty-cell dash. |
| 67 | Four states implemented | **Adopt** | Rule 45; checklist line sharpened (section 5). |
| 68 | Text contrast at least 4.5:1, visible keyboard focus | Already done | color.md 2.2; checklist 9 (pairs in 2.2, focus visible at every step). |
| 69 | Readable at 1280; tables scroll horizontally below | Already done, differently; horizontal scroll Contrary | checklist 9 requires 880 x 560 and "no horizontal scroll outside code blocks"; the topic table drops columns by width instead (components-records.md 5). |

**Count** (rows 1 to 69, a split row counted once: Adopt if one half is adopted, else its first verdict): **Adopt 14** (6, 29, 31, 32, 37, 39, 45, 46, 48, 50, 62 through 6, 65, 66, 67), **Already done 37**, **Contrary 15**, **N/A 3**. Ten more rows have a Contrary half beside their main verdict (7 palette, 15 weight 500, 22 KPIs, 27 row height, 32 badge, 33 count badge, 36 height 36, 46 skeletons, 50 hover transitions, 69 horizontal scroll).

## 2. The delight list

Ranked by visible impact per effort. Each line names what changes and the screens it touches; the details are in the rule cited.

| Rank | Change | Screens | Rule | Effort |
|---|---|---|---|---|
| 1 | Overlays fade in over 120 ms instead of popping: palette, menus, tooltips, dialogs, due date picker, quick capture, toasts. Built once as a wrapper. | Every screen | 50 | S |
| 2 | Text fields show where typing goes: focus ring plus a flat 3px `accent.subtle` halo, held while the field has the caret. | Search fields, properties, dialogs, Settings, composer and editors, vault forms | 37 | S |
| 3 | "Opening..." after 400 ms wherever a screen can wait, instead of a blank body; the lines that show at once (Commits, file viewer, agent browser) wait 400 ms too. | Record pages, Knowledge, Questions, contact, transcript, terminal, palette search, Commits, file viewer, agent browser | 46 | S |
| 4 | Every failure says what failed and offers "Try again" where it can pass: a page that cannot load says so instead of staying blank, silent or showing "empty" or "deleted"; the `error.save` toast gets its Try again button. | Topic, epic, project, Inbox, Knowledge, Questions, Contacts, contact, Trash, transcript, Files, Commits, file viewer, updater, every write | 48 | M |
| 5 | Empty means empty: the Knowledge base gets its empty state (heading, sentence, one action), and the Inbox stops showing "empty" before it has loaded. | Knowledge base, Inbox | 47 | S |
| 6 | Empty table cells show a muted dash, so wide tables read as complete rows. | Topic table (epic, project), Questions, Contacts, Trash, Vault | 31 | S |
| 7 | Quiet filters: ghost dropdowns with a chevron at rest; a set filter becomes a chip with its own `x`. One look for every active filter. | Knowledge base, Inbox (Report to) | 39 | M |
| 8 | Overdue words in `text.secondary` beside a `warning` glyph, as the vault does: the colour stays on the shape. | Topic table, Overview epic rows | 32 | S |
| 9 | Rows give a pressed tone under the pointer, as buttons do. | Topic table, Overview, Questions, Contacts, Trash, Vault | 29 | S |
| 10 | Off-grid gaps (6, 14, 22) brought onto the scale. | Commits, Files, file viewer, Markdown lists, folders, Settings > Voice, transcript page, Ready for Claude Code | 6 | S |
| 11 | The pre-ship check merged into checklist.md, so the above stays true. | Reviews | 63-69 | S |

## 3. Four states, screen by screen

Read from the code of `main` at 194d102 (paths under `crates/acta-app/src`), not from captures. Acta's meaning of each state is the one proposed for the checklist in section 5: **loading** is the old content kept and "Opening..." after 400 ms; **empty** is a heading, a sentence and the one action (a section of a page uses its one muted line, typography.md 3.2); **error** says what failed and the next step, with "Try again" when the failure can pass; **success** is the change on the next frame, plus "Undo" when something was removed. "Gap" marks what is missing or wrong.

Patterns that hold for every screen:
- **Loading.** No screen ever shows "Opening..." (`common.opening` is used only by its test, `i18n/mod.rs:478`). Pages load with `cx.spawn` and draw a blank body or their head until the data arrives; a reload keeps the old content. No spinner or skeleton anywhere (correct).
- **Write failures** end in the error toast `error.save` ("Could not save the change. Try again."), which stays until dismissed but has **no Try again button** (`workspace.rs:1453-1456`); the toast's `RetrySave` action exists only for attachments (`shell.rs:6978-6990`).
- **Success** is right everywhere: edits show the change only (`workspace.rs:1565-1600`), deletes give an Undo toast (`workspace.rs:1786-1791`), toasts sit bottom-left for 6 s (`shell.rs:97`, `6918-6921`).
- **Database open failure** has the one complete error state: title, body, path, Try again, Show log (`shell.rs:6747-6818`). No page has a "could not load" state of its own.

| Screen | Loading | Empty | Error | Success |
|---|---|---|---|---|
| Topic page | Blank body until loaded (`record_page.rs:5118`). Gap: no line after 400 ms | Section lines (`state.empty`, `timeline.empty`, `kb.empty`, `questions.empty`): as specified | Gap: a failed load is a log line only (`record_page.rs:446-449`); deleted while open: notice with Restore (as specified) | Change, Undo on delete |
| Epic page | As topic | Topic table: heading, sentence, New topic (`record_page.rs:4573-4612`) | As topic | As topic |
| Project page (Overview, table) | As topic | As epic; Overview "Nothing needs attention." | As topic | As topic |
| Inbox | Gap: the empty line and a "0" count show before the load ends (`inbox_page.rs:1596-1608`) | `inbox.empty`, `inbox.filed_empty`: one muted line, no action | Gap: a failed load is dropped silently (`inbox_page.rs:592`) | Change, Undo |
| Knowledge base | Head and filters only | Gap: an unfiltered empty list draws nothing (only the chip lines and `kb.no_results`, `kb_page.rs:1129-1166`) | Gap: silent (`kb_page.rs:566`) | Undo on merge |
| Knowledge document | Blank until loaded (`kb_page.rs:2705`) | n/a | Gap: a failed load is silent (`kb_page.rs:1505`); save conflict notice as specified | Change, toasts as specified |
| Questions page | Title only | Muted lines per filter (`questions_page.rs:854-869`) | Gap: silent (`questions_page.rs:247`) | Change |
| Contacts page | Head and toolbar | `contacts.empty` | Gap: a failed load sets `loaded` and shows "No contacts yet" (`contacts_page.rs:410`): the wrong state | Undo on delete |
| Contact page | Blank | `person.empty` | Gap: a failed load leaves the page blank (`contact_page.rs:440-445`) | Change |
| Trash | Head and toolbar | `trash.empty` | Gap: a failed load shows "Trash is empty." (`trash_page.rs:280-287`): the wrong state; purge failure toast present | Undo on restore |
| Settings | Profile and Data absent until loaded | n/a | Claude Code check has Try again; gap: other loads silent, a preferences save failure is a log line (`preferences.rs:600`) | Change |
| Shortcuts | Static | n/a | n/a | n/a |
| Transcript page | Head blank until loaded | n/a | Gap: any load error shows the "deleted" notice (`transcript_page.rs:295, 659-678`): the wrong message | Change |
| Files view | `files.loading` after 400 ms per folder (as specified); search shows it at once | `files.empty_folder`, `files.no_folder` | `files.read_failed` with an icon; gap: no Try again beside it (`files_view.rs:714-722`) | n/a |
| Commits view | Gap: `commits.loading` at once, not after 400 ms (`commits_view.rs:1454`) | `commits.empty`, `commits.no_match` with Clear filters | Gap: `commits.failed` with no Try again; a failed "load more" stops silently and `commits.more_failed` is unused (`commits_view.rs:366, 1443-1453`) | n/a |
| File viewer | Gap: `files.loading` at once (`file_viewer.rs:1707, 1725`) | Reason and "Open with default app" (as specified) | `viewer.read_failed`, `viewer.image_failed`; gap: no Try again | n/a |
| Terminal dock | Blank while starting; nothing before 400 ms (as specified), gap: nothing after either (`terminal_dock.rs:1969`) | n/a | Not found and missing folder, each with Try again (complete) | "Session ended" line |
| Chat panel | `chat.starting` after 400 ms (as specified) | Heading, body, Start (complete) | Failure with Try again (complete) | n/a |
| Agent browser | Gap: `browser.starting` at once (`browser_panel.rs:1341`) | Heading and body | Failures with Try again (complete) | n/a |
| Command palette | Gap: no signal while the knowledge search runs | `palette.none`, `palette.no_choice` | Gap: a search error is swallowed (`palette.rs:243`) | n/a |
| First run | Static | Heading, body, Choose folder (complete) | n/a | n/a |
| Ready for Claude Code | "Installing... m:ss" after 400 ms (as specified) | n/a | Failed with Retry, Show log and the reason (complete) | Row turns to its check |
| Handover dialog | Rows ready before it opens | `handover.empty` with Close | `error.save` toast (no retry, as above) | Done toast |
| Back up and Import | Button disabled while opening | n/a | Inline under the field; refusal notice (complete) | Done toast |
| Updater window | Checking, Downloading, Restarting with progress | n/a | Gap: failures are log lines; `update.failed` is unused in this window (`update.rs:340, 469, 473`) | Restart |
| Vault | Not built: the spec (components-vault.md 5) covers the four states; check it when the views land | | | |

**Gaps in short**: loading, no screen says "Opening..." after 400 ms, and three say their loading line at once (Commits, file viewer, agent browser); empty, the unfiltered Knowledge base list draws nothing, and the Inbox shows its empty line before it has loaded; error, ten screens fail silently or with a log line (topic, epic, project, Inbox, Knowledge base and document, Questions, Settings, palette, updater), three show the **wrong state** on failure (Contacts and Trash show "empty", the transcript shows "deleted"), the contact page goes blank, and no write failure or Files, Commits or viewer failure offers Try again. Success has no gap.

## 4. Questions for the user, decided 2026-12-16

All four answered by the user on 2026-12-16 with the recommendation; the delight list of section 2 is validated as it stands.

1. **Focus halo on text fields** (rule 37). In GPUI the halo is a shadow with a 3px spread and no blur; the never-list refuses "glow or coloured shadows". A flat band is not a glow, but it is coloured. *Recommendation: yes*, for text inputs and editors only, with the never-list reworded (as merged in DESIGN.md): "glow (a blurred coloured light) or coloured shadows, the one exception being the flat 3px `accent.subtle` focus halo of a boxed text input or editor (no blur, no offset".
2. **A muted dash in empty table cells** (rule 31), or blank cells as today. *Recommendation: the dash*, in record tables only (topic table, Questions, Contacts, Trash, Vault), never in the properties block.
3. **Overlay motion: opacity only** (rule 50), dropping 6.3's 4px rise of the palette and dialogs and 8px of toasts, 120 ms in and 60 ms out. *Recommendation: opacity only*: it is the user's own rule, and it is what reads as calm.
4. **Statuses stay glyph plus word, not soft badges** (rule 32). A badge on every row is a box inside a row, and Acta's status already reads in greyscale by its shape. *Recommendation: keep glyphs*; adopt only "never coloured words" (the overdue date).

## 5. Folded into the specs, 2026-12-16

Where each adopted rule now lives (the spec describes the target; the code follows in the polish build):
- DESIGN.md never-list: glow reworded, the flat focus halo named as the one exception; "a status or due-date word set in colour" added.
- color.md 2.1 (`accent.subtle` used for the halo) and 2.2 (two rows: halo against the page, ring against the halo).
- components.md 5: Text input (the focus halo), Filter dropdown (new), Empty table cell (new), Toast (`error.save` carries Try again), Page states (new: the four states, the load-error layout, and the target per screen from section 3).
- components-records.md 5: topic table rows pressed; Due column and Due row words in `text.secondary` beside a `warning` glyph; the dash for no date and no current state. components-questions.md 5: the Questions and Report to columns' dash, the roll-up's and the meta line's overdue words, the inbox filter as a filter dropdown. components-knowledge.md 5: the filter row as filter dropdowns. components-app.md 5 and layout.md 4.5.1: "waiting for you" and the Sessions view's state word in `text.secondary` after `bot` in `warning`; the plan usage meters keep `warning` above 80 % (a figure, not a status word), said there. components-records.md 5 also aligns the due date picker's preview and the Overview's epic dates, and states that a set filter dropdown is not one of the Overview's one-at-a-time chips. screens.md 8.6, 8.14, 8.20 and 8.21 annotations to match.
- interaction.md 6.3: overlays and toasts by opacity only, 120 ms in and 60 ms out; the loading line appears after 400 ms (was "may").
- layout.md 4.1: every spacing value on the scale, the derived centring padding as the one other kind.
- checklist.md 9: the lines below, merged.

**Left to the four-states build** (PLAN.md), not to this branch, because the menu build (`gpui-engineer/menus`) is changing catalogue.md:
- catalogue.md 10.4 and `catalogue.rs`, three new keys for Page states, added by that build (English / French): `page.load_failed` "Could not open this page" / "Impossible d'ouvrir cette page"; `page.load_failed_body` "Acta could not read it from its database. Try again; if it keeps failing, Show log says why." / "Acta n'a pas pu la lire dans sa base de données. Réessayez ; si l'échec persiste, Afficher le journal en donne la raison."; `palette.search_failed` "Search failed. Try again." / "La recherche a échoué. Réessayez."
- No rule touches layout.md 4.3, workbench.md 4.8.5 or 4.8.11, interaction.md 6.1 or menus.md.

The checklist lines as merged into checklist.md 9, copied from it (section of the checklist, then the line):
- Tokens and type: Digits that align or update use `tnum`; numeric and date columns are right-aligned, text columns left; an empty cell in a shown column of a record table is the muted `–` (5, Empty table cell).
- Layout: Every gap, padding and margin is on the spacing scale of 4.1 (2, 4, 8, 12, 16, 24, 32, 48), except a padding derived to centre a line in a fixed row; control heights are 24, 28, 32 or 44; radii are 4, 6, 8, 10 or 12, except the focus halo's, derived as its field's plus 3 (9, 13).
- States: Each interactive element has default, hover, pressed, keyboard focus and disabled, as specified in 5; table and list rows show `fill.pressed` under the pointer; a set filter has the chip look with its own `x`.
- States: The four states of 5 (Page states), each seen on screen: **loading** (old content kept; "Opening..." or the view's loading line after 400 ms, never before; no spinner, no skeleton), **empty** (heading, one sentence, the one action, top-left of its region, or the list's one muted line where its spec says so; never drawn before the load answers or after a failure), **error** (what failed, the next step, "Try again" when the failure can pass; never silent, never shown as "empty" or "deleted"), **success** (the change on the next frame; a toast only to undo a removal or report a failure). Run the error state by making the load fail.
- States: Long content: a 200-character title, a 500-entry timeline, 0 and 1,000 topics.
- States: A status or due-date word is never coloured: the colour sits on its glyph, the words are `text.primary`, `text.secondary` or `text.tertiary`.
- Behaviour: Overlays (palette, capture, menu, tooltip, dialog, due date picker, toast) fade in over 120 ms and out over 60 ms, by opacity only; nothing moves or scales.
- Behaviour: Boxed text inputs and editors show the 2px ring and the flat 3px `accent.subtle` halo while they hold the caret, by pointer as by keyboard; the palette, quick capture, the document editor and everything else have no halo.

## 6. What this audit could not verify

- No build and no capture: the verdicts on the code come from reading `main` at 194d102, not from the running app. The four-states table in particular reads what each screen renders; a screen can show a state through a path the survey did not find.
- The vault's views are not built, so their row in section 3 is the spec only.
- Whether GPUI 0.3.0's `with_animation` composes with Acta's overlay layers (the palette and menus are drawn by the shell) is for the gpui-engineer to confirm before the build.

## Appendix A. The user's design system (verbatim)

Kept as the user wrote it, inside a fence so its headings do not join this document's outline.

````markdown
# DESIGN.md

Calm, dense, readable. UI recedes, data stands out. When unsure: go plainer.

## Core rules
1. Neutrals everywhere, ONE accent. Accent only on: primary action, active item, key figure.
2. 1px borders or whitespace to separate. No shadows except popovers/modals.
3. Small text, sharp hierarchy: 13px body, 12px muted labels, large bold figures.

## Tokens
No hardcoded color, size, radius or spacing in components.

```css
:root {
  --accent: #2F54D9;            /* only value that changes per app */
  --accent-hover: #2545B8;
  --accent-soft: #EEF2FE;
  --on-accent: #FFF;

  --canvas: #F7F8FA;            /* page bg */
  --surface: #FFF;              /* cards, sidebar, tables */
  --surface-muted: #F3F4F6;     /* table head, row hover */
  --border: #E6E8EC;
  --border-strong: #D3D7DE;     /* inputs */
  --text: #14161A;
  --text-muted: #5E6470;
  --text-subtle: #9299A5;

  --success: #17804A; --success-soft: #E7F6EE;
  --danger: #C8322B;  --danger-soft: #FDECEA;
  --warning: #A86400; --warning-soft: #FDF3E1;

  --radius-sm: 6px;             /* badges, tags */
  --radius: 8px;                /* buttons, inputs, cards */
  --radius-lg: 12px;            /* popovers, modals */
  --shadow-pop: 0 8px 24px rgba(20,22,26,.10);

  --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px; --s7: 48px;
}

[data-theme="dark"] {
  --canvas: #0E0F12;
  --surface: #16181D;
  --surface-muted: #1D2026;
  --border: #272A31;
  --border-strong: #353942;
  --text: #ECEEF1;
  --text-muted: #A0A6B1;
  --text-subtle: #6B717C;
  --accent-soft: color-mix(in srgb, var(--accent) 18%, transparent);
  --success-soft: rgba(23,128,74,.18);
  --danger-soft: rgba(200,50,43,.18);
  --warning-soft: rgba(168,100,0,.20);
  --shadow-pop: 0 8px 24px rgba(0,0,0,.5);
}
```

Accent: one saturated color. Never two. Dark theme: lighten if on-accent contrast < 4.5:1.

## Type
Inter, single family. Numbers: `tabular-nums`.

- Page title: 20/28, 600
- Section/card title: 15/22, 600
- Body, table cells: 13/20, 400
- Label (KPI, field, column head): 12/16, 500, `--text-muted`
- KPI figure: 24/32, 700, `--text` or `--accent`
- Meta, help: 12/16, 400, `--text-subtle`

Max size 20px outside KPI figures. No italics. No uppercase (optional exception: KPI labels, 11px, tracking .04em).

## Layout
- Shell: sidebar 220px + content. Page bg `--canvas`; content in `--surface` cards with `--border`.
- Content: padding 32px, max-width 1280px, 16px between cards, 24px between sections.
- List page order, fixed: title, KPIs (max 4), toolbar (search, filters, primary action), table.
- One primary action per screen, top right or toolbar end.
- Sidebar: `--surface`, right border, logo top, profile + logout bottom. Item: 18px icon + 13px label, 36px high. Active: `--accent-soft` bg, 600 weight, 3px accent bar left.
- More than 8 top-level modules: replace sidebar with top nav (icon above label, accent underline on active).

## Components
- KPI card: muted label, bold figure below, 16px padding. Optional delta badge right of figure. No icon, no colored bg.
- Table: head 12px/500 muted, 36px high. Rows 48px (40px compact), horizontal `--border` separators only, no zebra. Hover `--surface-muted`, whole row clickable. Text left, numbers right, empty value = muted dash. Status = badge, never raw colored text. Card header: title + count badge left, search right.
- Button: 36px high, `--radius`, 13px/500, optional 16px icon left. Primary: accent bg. Secondary: surface bg + `--border-strong`. Ghost: no bg/border, muted bg on hover. Destructive: danger text; solid danger only in confirm modal.
- Input: 36px high, `--border-strong`, `--radius`, 12px label above. Focus: accent border + `0 0 0 3px var(--accent-soft)`. Search: leading icon, specific placeholder.
- Filters: row of quiet selects (label + chevron) under search. Periods: segmented control. Active filter: removable tag.
- Badge: 20px high, `--radius-sm`, 11px/500, soft bg + same-hue text. Neutral: `--surface-muted` + `--text-muted`.
- Popover/menu: surface, `--radius-lg`, `--shadow-pop`, border. Menu item: icon in muted square, 13px/500 title, 12px muted description.
- Charts: accent + two grays (#4B4F58, #B4B8C0). No rainbow, faint or no grid, direct value labels, square-dot legend on top.
- Icons: Lucide only, 1.5px stroke, 16 or 18px, `--text-muted`.

## States
Every screen handles all four:
- Loading: content-shaped skeletons, no full-page spinner.
- Empty: one sentence on what to do + primary action.
- Error: plain language, no technical code, retry button.
- Success: toast bottom right, 4s.

Transitions: 120-150ms ease-out, color and opacity only.

## Content
- Short domain labels. Button = verb. Page title = noun of what is shown.
- Format numbers, currency and dates in the UI locale.
- Realistic demo data, never lorem ipsum.

## Never
- Gradients, glassmorphism, glow, card shadows.
- Second accent, or accent as decoration.
- Cards inside cards.
- Radius > 12px; mixing pill and square buttons.
- Centered text in tables or forms.
- Colored icons, illustrations, emoji.
- Hero sections, oversized titles, marketing subtitles.
- Any value outside tokens.

## Pre-ship check
- One primary action per screen.
- Accent only where allowed.
- All spacing multiples of 4px.
- Numeric columns right-aligned, `tabular-nums`.
- Four states implemented.
- Text contrast >= 4.5:1, visible keyboard focus.
- Readable at 1280px; table scrolls horizontally below.
````
