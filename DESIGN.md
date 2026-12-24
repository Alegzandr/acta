# Acta design

Calm, dense, readable. UI recedes, data stands out. When unsure: go plainer.

The user's own design system, given on 2026-12-24 as the base of the Electron app, with its tokens adjusted to Acta. Every place where Acta departs from the original is listed in "Adjusted for Acta", with its reason. What each screen does is in [docs/design/](docs/design/gpui.md), its journeys and page layouts in [electron.md](docs/design/electron.md). The code is `src/renderer/design/`.

## Core rules
1. Neutrals everywhere, ONE accent. Accent only on: primary action, active item, key figure.
2. 1px borders or whitespace to separate. No shadows except popovers/modals.
3. Small text, sharp hierarchy: 13px body, 12px muted labels, large bold figures.

## Tokens
No hardcoded color, size, radius or spacing in components.

Values live in `src/renderer/design/tokens.css` and are measured by `node src/renderer/design/check-contrast.ts`.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--accent` | `#1f6f5c` | `#6cc3aa` | The one accent, verdigris |
| `--accent-hover` | `#185c4c` | `#84d1bb` | Primary button under the pointer |
| `--accent-soft` | `#e5f2ee` | `rgb(108 195 170 / 16%)` | Active item, chosen row, accent badge |
| `--on-accent` | `#ffffff` | `#0c1f19` | Text on the accent |
| `--canvas` | `#f7f8fa` | `#0e0f12` | Behind the cards |
| `--surface` | `#ffffff` | `#16181d` | Cards, tree, bars, popovers |
| `--surface-muted` | `#f3f4f6` | `#1d2026` | Table head, row hover, tracks |
| `--border` | `#e6e8ec` | `#272a31` | Every separation |
| `--border-strong` | `#d3d7de` | `#353942` | Inputs, secondary buttons |
| `--text` | `#14161a` | `#eceef1` | Titles, content |
| `--text-muted` | `#5e6470` | `#a0a6b1` | Labels, tree rows, icons |
| `--text-subtle` | `#646b77` | `#878d99` | Meta, help, placeholders |
| `--success` | `#147543` | `#56b985` | Text |
| `--success-soft` | `#e7f6ee` | `rgb(23 128 74 / 18%)` | Badge |
| `--danger` | `#c8322b` | `#ee7d75` | Text, late dates |
| `--danger-soft` | `#fdecea` | `rgb(200 50 43 / 18%)` | Badge |
| `--warning` | `#925700` | `#dca24a` | Text |
| `--warning-soft` | `#fdf3e1` | `rgb(168 100 0 / 20%)` | Badge |
| `--shadow-pop` | `0 8px 24px rgb(20 22 26 / 10%)` | `0 8px 24px rgb(0 0 0 / 50%)` | Popovers and dialogs only |

Radii: `--radius-sm` 6 (badges, rows, compact controls), `--radius` 8 (buttons, inputs, cards), `--radius-lg` 12 (popovers, dialogs). Spacing: `--s1` to `--s7`, 4 8 12 16 24 32 48. Added by Acta: translucent `--fill-hover`, `--fill-selected`, `--fill-pressed` for rows on any surface, and the code, diff and terminal colours.

Accent: one saturated color. Never two. Dark theme: lighten if on-accent contrast < 4.5:1.

## Type
Inter, single family. Numbers: `tabular-nums`.

- Page title: 20/28, 600
- Section/card title: 15/22, 600
- Body, table cells: 13/20, 400
- Reading: notes and timeline 14/22, current state 16/26, documents 15/25, never wider than 38em. The Text size setting moves these only.
- Code, hashes, terminal: JetBrains Mono, 12.5/20
- Label (KPI, field, column head): 12/16, 500, `--text-muted`
- KPI figure: 24/32, 700, `--text` or `--accent`
- Meta, help: 12/16, 400, `--text-subtle`

Max size 20px outside KPI figures. No italics but the ones a person or Claude Code wrote. No uppercase (optional exception: KPI labels, 11px, tracking .04em).

## Layout
- Shell: titlebar 40, tree 256, content, status bar 26. Bars and tree are `--surface` with a `--border` line. Page bg `--canvas`, content in `--surface` cards with `--border`.
- Content: padding 24px, 16px between cards. A page fills its window in one, two or three columns ([electron.md](docs/design/electron.md)), each scrolling on its own.
- Order, fixed: title and facts, KPIs (max 4, project page), then the cards. A table card holds its own filters and "New" in its header.
- One primary action per screen, top right or toolbar end.
- Tree: 16px icon + 13px label, 30px high. Active: `--accent-soft` bg, 600 weight, 3px accent bar at the left edge. "Capture a note" on top, contacts, trash and settings at the bottom.
- Tool windows (terminal, chat, files, commits) are cards too, 8px apart, and the gap is the resize handle.

## Components
- KPI card: muted label, bold figure below, 16px padding. Optional delta badge right of figure. No icon, no colored bg.
- Table: head 12px/500 muted, 36px high. Rows 40px, horizontal `--border` separators only, no zebra. Hover `--surface-muted`, whole row clickable. Text left, numbers right, empty value = muted dash. Status = badge, never raw colored text. Card header: title + count badge left, filters right. A column no row fills is not drawn.
- Button: 36px high (28px inside a bar or a row), `--radius`, 13px/500, optional 16px icon left. Primary: accent bg. Secondary: surface bg + `--border-strong`. Ghost: no bg/border, muted bg on hover. Destructive: danger text; solid danger only in confirm modal.
- Input: 36px high, `--border-strong`, `--radius`, 12px label above. Focus: accent border + `0 0 0 3px var(--accent-soft)`. Search: leading icon, specific placeholder.
- Filters: row of quiet selects (label + chevron) under search. A few fixed views: segmented control. Active filter: removable tag.
- Badge: 20px high, `--radius-sm`, 11px/500, soft bg + same-hue text. Neutral: `--surface-muted` + `--text-muted`.
- Popover/menu: surface, `--radius-lg`, `--shadow-pop`, border. Menu item: 32px, 16px icon, label, its shortcut at the right.
- Charts: accent + two grays (#4B4F58, #B4B8C0). No rainbow, faint or no grid, direct value labels, square-dot legend on top.
- Statuses: Draft, Planned, Dropped neutral, Active accent, Blocked warning, Done success. In the tree, where a word does not fit, the shape of the glyph says it, uncoloured.
- Icons: Lucide only, 1.5px stroke, 14 or 16px, `--text-muted`.

## States
Every screen handles all four:
- Loading: nothing before 400 ms, since data is local. Then one quiet line, never a full-page spinner.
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

## Adjusted for Acta

| In the original | Here | Why |
|---|---|---|
| Accent `#2F54D9` | Verdigris, `#1f6f5c`, lighter in dark | "The only value that changes per app": it is Acta's colour already. |
| `--text-subtle` `#9299A5`, `#6B717C` in dark | `#646b77` and `#878d99` | The original pair measures under 4.5:1, which its own check asks for. |
| State colours, one set | Slightly darker in light, lighter in dark | Same reason: they are text on a soft background of their hue. |
| Sidebar 220, items 36 | Tree of 256, rows of 30 | The tree has three levels and dozens of topics, not eight modules. |
| Max width 1280, padding 32 | Pages fill the window, padding 24 | Decided by the user on 2026-12-15: use the width and the height. Text keeps its own measure. |
| Table rows 48 | 40, the compact form | A project shows its topics without scrolling. |
| Menu item with a description | One line with its shortcut | Acta has a menu bar of some hundred commands. |
| Skeletons while loading | Nothing, then one line after 400 ms | Data is on this computer: a skeleton would only flash. |
| Inter alone | Inter, and one mono for code and the terminal | Code needs aligned columns. |
| Profile and logout in the sidebar | Settings, contacts and trash | Acta has no account. |
