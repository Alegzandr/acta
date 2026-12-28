# Acta design

Calm, dense, readable. UI recedes, data stands out. When unsure: go plainer.

The user's own design system, given on 2026-12-24 as the base of the Electron app. Every place where Acta departs from the original is listed in "Adjusted for Acta", with its reason. What each screen does is in [docs/design/](docs/design/gpui.md), its journeys and page layouts in [electron.md](docs/design/electron.md). The code is `src/renderer/design/`.

## Core rules
1. Neutrals everywhere, ONE accent. Accent only on: primary action, active item, key figure.
2. 1px borders or whitespace to separate. No shadows except popovers/modals.
3. Small text, sharp hierarchy: 14px body, 12.5px muted labels, large bold figures.

## Tokens
No hardcoded color, size, radius or spacing in components.

Values live in `src/renderer/design/tokens.css` and are measured by `node src/renderer/design/check-contrast.ts`.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--accent` | `#1a1a1e` | `#eee7d6` | The one accent: ink in light, the ivory of the planet of the icon in dark |
| `--accent-text` | `#1a1a1e` | `#eee7d6` | The accent as text, a thin line or the focus ring |
| `--accent-hover` | `#38383e` | `#fbf6ea` | Primary button under the pointer |
| `--accent-soft` | `#e9e9ec` | `rgb(238 231 214 / 13%)` | Active item, chosen row, accent badge |
| `--on-accent` | `#ffffff` | `#1a1a1e` | Text on the accent |
| `--canvas` | `#f1f1f3` | `#18181b` | Behind the cards |
| `--surface` | `#ffffff` | `#212125` | Cards, bars, popovers |
| `--surface-muted` | `#f5f5f7` | `#2a2a2f` | Table head, row hover, tracks |
| `--border` | `#e2e2e6` | `#2e2e33` | Every separation |
| `--border-strong` | `#cdcdd3` | `#424249` | Inputs, secondary buttons |
| `--text` | `#1a1a1e` | `#f1f1f3` | Titles, content |
| `--text-muted` | `#56575f` | `#abacb3` | Labels, tree rows, icons |
| `--text-subtle` | `#62636b` | `#96979f` | Meta, help, placeholders |
| `--success` | `#147543` | `#56b985` | Text |
| `--success-soft` | `#e7f6ee` | `rgb(23 128 74 / 18%)` | Badge |
| `--danger` | `#c8322b` | `#ee7d75` | Text, late dates |
| `--danger-soft` | `#fdecea` | `rgb(200 50 43 / 18%)` | Badge |
| `--warning` | `#b04510` | `#f0935f` | Text |
| `--warning-soft` | `#fdeee6` | `rgb(190 80 20 / 20%)` | Badge |
| `--shadow-pop` | `0 8px 24px rgb(26 26 30 / 10%)` | `0 8px 24px rgb(0 0 0 / 50%)` | Popovers and dialogs only |

The left sidebar takes the dark values in both themes, over a surface of its own: `#0f0f11` in dark, `#1a1a1e` in light.

Radii: `--radius-sm` 6 (badges, rows, compact controls), `--radius` 8 (buttons, inputs, cards), `--radius-lg` 12 (popovers, dialogs). Spacing: `--s1` to `--s7`, 4 8 12 16 24 32 48. Added by Acta: `--room` 20 (inside a card and between two), translucent `--fill-hover`, `--fill-selected`, `--fill-pressed` for rows on any surface, `--paper` white (what will be printed, in both themes), and the code, diff and terminal colours.

Accent: one saturated color. Never two. Dark theme: lighten if on-accent contrast < 4.5:1.

## Type
Schibsted Grotesk, single family (`fonts.css` says why it has no hints). Numbers: `tabular-nums`.

- Page title: 24/30, 600, tracking -.01em
- Section/card title: 16/24, 600, tracking -.01em
- Body, table cells, navigation, buttons: 14/20, 400
- What people and Claude Code write (state, timeline, notes, documents): 15/24, never wider than 46em. The Text size setting moves it, 14 to 17px, and nothing else.
- Code: JetBrains Mono, 13.5/22. Hashes: 12.5/18. The terminal: 13, its own setting moves it
- Label (KPI, field, column head): 12.5/18, 500, `--text-muted`
- KPI figure: 28/34, 600, `--text` or `--accent`
- Badge: 12/16, 500
- Meta, help, dates in a list or a table: 12.5/18, 400, `--text-subtle`

What is read is a step larger than what is used: that and the titles are what the eye goes to. Max size 24px outside KPI figures. No italics but the ones a person or Claude Code wrote. No uppercase (optional exception: KPI labels, 11px, tracking .04em).

## Layout
- Shell: sidebar 264px from top to bottom + content. Page bg `--canvas`, title bar and status line included; content in `--surface` cards with `--border`. The status line is there only while it has something to say.
- Content: padding 32px, max-width 1280px and centred, 20px between cards, 24px between sections ([electron.md](docs/design/electron.md)).
- Page order, fixed: title, facts, KPIs (max 4), then the table, whose card header is its toolbar. What is around it is one card at the right, 320px, its sections separated by a line.
- One primary action per screen, top right or toolbar end.
- Sidebar: dark in both themes, right border, logo top, contacts, vault, trash and settings bottom. Item: 18px icon + 14px label, 36px high. Active: `--accent-soft` bg, 600 weight, 3px accent bar left.
- Title bar: the sidebar's button, then the app's menus by name, behind one button only when they do not all fit (macOS draws its own). Back, forward and the command field in the middle of what is left, the terminal at the right. What is shown has its icon in `--text`, without a fill.
- Tool windows (terminal, chat, files, commits) are cards too, 8px apart, and the gap is the resize handle.

## Components
- KPI card: muted label, bold figure below, 20px padding. Optional delta badge right of figure. No icon, no colored bg.
- Table: head 12.5px/500 muted, 36px high. Rows 48px (40px for a group's head), horizontal `--border` separators only, no zebra. Hover `--surface-muted`, whole row clickable. Text left, numbers right, empty value = muted dash. Status = badge, never raw colored text. Card header: title + count badge left, filters right. A column no row fills is not drawn.
- Button: 36px high, `--radius`, 14px/500, optional 16px icon left. Primary: accent bg. Secondary: surface bg + `--border-strong`. Ghost: no bg/border, muted bg on hover. Destructive: danger text; solid danger only in confirm modal. An icon alone in a bar, a card header or a row: 28px.
- Input: 36px high, `--border-strong`, `--radius`, 12.5px label above. Focus: accent border + `0 0 0 3px var(--accent-soft)`. Search: leading icon, specific placeholder.
- Filters: row of quiet selects (label + chevron) under search. A few fixed views: segmented control. Active filter: removable tag.
- Badge: 20px high, `--radius-sm`, 12px/500, soft bg + same-hue text. Neutral: `--surface-muted` + `--text-muted`.
- Popover/menu: surface, `--radius-lg`, `--shadow-pop`, border. Menu item: icon in a 24px muted square, 14px/500 title, 12.5px muted description when the title is not enough, its shortcut at the right. A menu of values has a check and no icons.
- Charts: accent + two grays (#4B4F58, #B4B8C0). No rainbow, faint or no grid, direct value labels, square-dot legend on top.
- Unread: a dot in `--text`, never the accent.
- Statuses: Draft, Planned, Dropped neutral, Active accent, Blocked warning, Done success. In the tree, where a word does not fit, the shape of the glyph says it, uncoloured.
- Priorities: Critical danger, High warning, Medium and Low neutral, and all neutral once the topic is closed. A topic without one shows nothing.
- Icons: Lucide only, 1.5px stroke, 16px, 18px in the sidebar, `--text-muted`.

## States
Every screen handles all four:
- Loading: content-shaped skeletons, no full-page spinner. They show after 200 ms: data is local, and most answers come before.
- Empty: one sentence on what to do + primary action.
- Error: plain language, no technical code, retry button.
- Success: toast bottom right, 4s.

Motion: what answers the person is there on the next frame, whole. No transition and no fade on hover, press, focus, selection, a page, a menu, a tooltip or a dialog, in or out. Only what comes by itself may fade in, by colour or opacity: a toast and a late skeleton (120ms), the highlight of what an agent has just written. `tests/motion.test.ts` holds the list.

Pointer: as the system does it.
- Hover: a background, at once, and gone at once. Nothing in the row moves: its buttons are drawn over its end.
- Press: what has a background under the pointer darkens while it is held (`--fill-pressed`).
- The hand cursor is for links in a text. Buttons, rows and tabs keep the arrow.
- Under a menu opened by a right click, nothing else answers the pointer, and a press outside only closes it.
- A menu lights the line under the pointer and no other: none on a greyed line, a separator or outside, and none as it opens, unless by a key. The line whose submenu is open stays lit.
- What is greyed does not answer the pointer.
- A tooltip waits 500ms, then no more from one button to the next.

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
- Readable at 1280px.

## Adjusted for Acta

Kept to what the original leaves open, what its own checks ask for and what Acta has that it does not speak of. Anything else follows it to the letter: the user said on 2026-12-25 that the first version, which departed on sizes and layout, did not feel like this file.

| In the original | Here | Why |
|---|---|---|
| Accent `#2F54D9` | Ink in light, the ivory of the icon's planet in dark | "The only value that changes per app". The user asked on 2026-12-25 for the logo's colour. The verdigris of its moon and the gold of its ring were tried first, and the user did not want them. A link in running text is underlined, as colour alone no longer tells it. |
| `--warning` amber | Orange | The user finds gold ugly, and amber is close to it. |
| `--text-subtle` `#9299A5`, `#6B717C` in dark | `#62636b` and `#96979f` | The original pair measures under 4.5:1, which its own check asks for. |
| Menu item: icon in a muted square, 500 | In the menu bar's menus: 28px rows, plain icons, 400. Every other menu follows the original | They hold up to twenty commands: with 36px rows and a square each, one filled the height of the window. The user found the app heavy (2026-12-28). |
| State colours, one set | Slightly darker in light, lighter in dark | Same reason: they are text on a soft background of their hue. |
| 13px body, 12px labels, 20px page title | 14px, 12.5px and 24px, 15px for what is read, smoothed in shades of grey | The user found the text squeezed on 2026-12-27 and gave Discord as the example of what reads well: large, open, no coloured edges. At 15px for everything nothing led the eye, so they chose this scale among three. |
| Inter alone | Schibsted Grotesk, and one mono for code and the terminal | The user found Inter too round, and chose this one among ten tried live on their own screen (2026-12-27). Code needs aligned columns. |
| Greys tinted blue | Neutral greys in both themes | The user found the dark theme too blue (2026-12-27). |
| Sidebar on `--surface` | Dark in both themes, darker than the page | Chosen by the user among four palettes of each theme (2026-12-27). |
| Profile and logout at the bottom of the sidebar | Contacts, vault, trash and settings | Acta has no account. |
| Table scrolls horizontally below 1280 | Its least useful columns go first | The page stands beside a terminal: the title and the due date stay in sight without scrolling sideways. |
| 16px between cards and inside them | 20px (`--room`) | The user asked on 2026-12-25 for a little more air. The page keeps its 32px edges. |
| Not said | A scrollbar's thumb shows under the pointer or while its list has the focus. One that goes sideways, or that a request must be read through, always shows | A page and its list side by side each drew a bar at rest. |
| Transitions of 120-150ms | None on what the person does | The user found on 2026-12-28 that they make a fast app feel heavy: a colour took a tenth of a second to follow the pointer. |
| Not said | Rows of a tree nest by 12px, a split page keeps its list and its reader on one card | Acta has projects, epics and topics, and lists that are read in place. |
