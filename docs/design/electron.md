# Acta design: the Electron edition

Part of the Acta design system. [DESIGN.md](../../DESIGN.md) is the index. Written on 2026-12-24, when the app moved from GPUI to Electron and React and the user opened its look and its journeys to improvement ("perfect the UX/UI, the design, the art direction, everything visual and the user journeys"). **Where this file and another part disagree, this file wins**; everything it does not mention still holds: the workbench direction, one accent, one sans and one mono, fitted pages, no cards, the never-list, who writes what, the copy.

The code is `src/renderer/design/`: `tokens.css` is the token table (it replaces color.md 2.1 and typography.md 3.2 as the source of values), `check-contrast.ts` measures it, `components/` and `screens/` are React, `gallery/` shows them with sample data and is never shipped.

## What changed, and why

| Before | Now | Why |
|---|---|---|
| Areas separated by lines, each with its own tone | A **desk** (`bg.canvas`: titlebar, tree, status bar) with **sheets** on it (`bg.sheet`: page groups, tool windows), 8 apart, radius 10 | The page is the one lit surface, so the eye lands on it. The gutter replaces the pane lines and is an 8px handle instead of 1px. A sheet is a pane, not a card: nothing inside it is boxed again. |
| Warm greys | Greys with a trace of the accent's green, a darker desk and more distance between steps | Chrome and accent belong together, and the page separates from the chrome without a line. |
| `type.ui` 14, title 24 | `type.ui` 13 / 20 for the chrome, title 22 / 28; reading stays 15 / 24; the current state is a new role, `lead`, 17 / 27 | Content is now the largest text of the page after its title, and the chrome recedes. |
| Properties: a block of label and value rows in a column of its own | **Facts**: one line under the title (status, due, report to, folder) | The block took the best corner of the page for four short values. Unset facts are still added from the line on hover, over space that is empty at rest. |
| Breadcrumb in the titlebar | Breadcrumb and id at the top of the page | Each page group says where it is, and the titlebar has room for the command field. |
| Search as a small button at the right | A **command field** in the middle of the titlebar, which opens the palette under it | One place reaches everything, and it looks like it. |
| Capture only by key, menu and palette | "Capture a note" at the top of the tree, always there | Writing notes is the one thing the person writes in Acta: it deserves its permanent place. |
| Starting Claude Code from the menu or the terminal header | The page's one primary button: "Start Claude Code", which becomes "Claude Code is working here" and shows the terminal | It is what a record page is for. The state of the page's session is read where it was started. |
| Current state, description, timeline: three equal regions | State as lead text, description beside it in `text.secondary`, both in view while the timeline scrolls under them | "Where does this stand" is answered before anything is read. |
| Timeline: every entry headed by author, type and age | A **logbook**: days as headings, the hour at the left, the author's mark, the text. Claude Code's progress has no header; decisions, discussion and people are named | The ordinary case repeated its header on every entry. What is written is now what differs. |
| Unread shown in the tree and on rows only | Also on each timeline entry written since the last visit, with their number beside "Timeline" | Coming back to a topic starts with what is new. |
| Overview lines count ("1 blocked topic") | A line about one record names it and opens it ("Terminal scrollback is blocked"); a line about several counts them and filters the table. Still five at most | One click fewer, and often no click at all. |
| Empty Transcripts region with a `+` | A region exists only while it holds something; adding is in the page's menu | An empty region is a box with nothing in it. |
| Each region scrolls on its own | Each **column** scrolls as one, its headers sticking | No text cut in the middle at an arbitrary height, one scrollbar per column. |
| Inbox, knowledge base, questions, contacts, trash, vault: six pages, each arranged in its own way (only the knowledge base had a reader beside its list) | One **list and reader** page: search and filters, the list, and what is chosen read beside it. `J` / `K` move the choice, `Enter` opens it as a page | Learned once, used six times. Going through notes, questions or contacts no longer means opening each and coming back. |
| Filing a note by hand opens the palette as a picker | The destinations are listed beside the note, first one on `Enter`, narrowed by typing | The note stays in sight while its place is chosen, and the next note is one key away. |
| Settings in two or three columns of regions | Section names at the left as an index, one row per setting, its name, hint and control on one line | Settings are looked up, not read: one place to scan instead of three. |
| Overview: "More" unfolds the week and the epics | "Last 7 days" is a section of its own, one row per count, and it folds like any other. Epics are the table's group rows, with their progress | Two sections that fold replace a third way of hiding things. |
| Topic table: columns by width alone | Columns that no row fills are not drawn; Entries is the first to go when room is short (1040), then Current state (820), Report to (640), Questions (520) | The two texts get the room that rows of dashes took. |
| Section folds: a chevron at the right of the header | The title is the button and its chevron hangs in the padding, seen on hover, on focus and while folded | A page at rest shows no control for it, and the target is the word one reads. |
| Trash: a list, restored blind | The trash is a list and reader page too: what a deleted record held is read before it is restored | "Which of these two was it" no longer takes a restore and a delete. |
| Commits: a 128 author column, the hash in `type.code` | Author 104, date 80, hash 56 in `code-small`; a bigger subject in the details | The subject is what is read. |
| Diff: line numbers scroll away sideways | Numbers stay at the left while the code scrolls, and a selection copies the code without numbers or signs | A long line keeps its number, and copied code can be pasted. |
| First run: steps with a command to type (`acta setup`) | One button, then what comes next with its keys. The same steps come back on the empty project as rows that do the thing | Nothing asks for a terminal before Acta has one. |

## Page layouts

A page measures itself with CSS container queries, so a split, a docked tool or zoom each give it the layout of its own size, with no script. Fitted from 960 by 560, three columns from 1400; below, one scrolling column.

| Page | Two columns | Three columns |
|---|---|---|
| Topic | state and description, timeline under them; questions, knowledge, transcripts at the right (320 to 400) | state, description, questions; timeline; knowledge, transcripts |
| Project, epic | needs attention, questions, description, knowledge at the left; topics | needs attention, questions; topics; description, knowledge |
| Inbox, knowledge, questions, contacts, trash, vault | list (5 parts), reader (7) | list (480 at most), reader with its outline |
| Commits (tool window) | list, details at the right (40%, 300 to 520) from 720; below, the details take the list's place | the same |
| Settings | index of sections (200), settings | the same |

Under 960 the reader is not drawn: opening a row goes to the record's page.

## Constraints of the app

- Hardware acceleration is off on small machines: no `backdrop-filter`, no blur but the overlays' one shadow, no permanent animation.
- Rows have fixed heights (tokens `--height-*`) so the app can virtualise around them.
- No UI library and no CSS-in-JS: plain CSS files, class names in `a-`, state in `data-` and `aria-` attributes.
- Components take data and callbacks. Their few own labels come from `StringsProvider`, by catalogue key (10.4); keys not in the catalogue yet are in `NEW_STRINGS`.
