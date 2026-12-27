# Acta design: the Electron edition

Part of the Acta design system. [DESIGN.md](../../DESIGN.md) holds the look (tokens, type, components); this file holds the journeys and the page layouts, written on 2026-12-24 when the user opened both to improvement. **It wins over the other parts of this folder**; what it does not mention still holds.

The code is `src/renderer/design/`: `tokens.css`, `check-contrast.ts`, `components/` and `screens/` in React, `gallery/` to review them with sample data (never shipped).

## What changed, and why

| Before | Now | Why |
|---|---|---|
| Properties: a block of label and value rows in a column of its own | **Facts**: one line under the title (status, due, report to, folder) | The block took the best corner of the page for four short values. Unset facts are still added from the line on hover, over space that is empty at rest. |
| No place for the addresses of a project | A row of **links** under the facts of a project: a click opens one, its menu does the rest, `+` adds. While there is none, "Link" is among the unset facts. The palette opens them from anywhere, first in its list, by whole starts of words only | They are opened many times a day, and a card would push the topics down. `Enter` in the palette leaves the app: loose letters are not enough. |
| Breadcrumb in the titlebar | Breadcrumb above the title; id and last change at the end of the facts | Each page group says where it is, and the titlebar has room for the command field. |
| Search as a small button at the right | A **command field** in the middle of the titlebar, which opens the palette under it | One place reaches everything, and it looks like it. |
| Capture only by key, menu and palette | "Capture a note" at the top of the tree, always there | Writing notes is the one thing the person writes in Acta: it deserves its permanent place. |
| Starting Claude Code from the menu or the terminal header | The page's one primary button: "Start Claude Code", which becomes "Claude Code is working here" and shows the terminal | It is what a record page is for. The state of the page's session is read where it was started. |
| Current state, description, timeline: three equal regions | State then description in one card, first on the page, the timeline under them | "Where does this stand" is answered before anything is read. |
| Overview lines count ("1 blocked topic") | Counts are figures at the top of the project (Done, Blocked, Overdue, Questions) and filter the table. "Needs attention" names the records themselves, five at most | A count is read at a glance, a name is opened in one click. Overdue counts late topics and late questions, and Questions says how many of its own are late. |
| - | **Messages to send**: a section before the questions of a page, shown only while one waits. A row opens the message over the page, to read and correct; its first button is where it opens, "Outlook on the web" beside it | A message is read before it leaves, and nothing about it shows when there is none. |
| Several projects: one page to open for each | **My week**, pinned first under the tree once a project exists, in Go and in the palette. A plain list in three cards: late, the next 7 days, the other answers awaited. By date, then by priority within a day, each thing once, its project under its title and its date at the end of the row. The arrows go from one card to the next, and a row that leaves gives the keyboard to its neighbour. 100 rows a card, then "Show all" | Whoever follows several clients asks "what do I owe this week" before "which client". It is a list, not a dashboard: no figures, no charts, nothing to set up |
| Section folds: a chevron at the right of the header | The title is the button and its chevron shows on hover, on focus and while folded | A page at rest shows no control for it, and the target is the word one reads. |
| Timeline: every entry headed by author, type and age | A **logbook**: days as headings, the hour at the left, the author's mark, the text. Claude Code's progress has no header; a decision or a discussion has its badge and its author | The ordinary case repeated its header on every entry. What is written is now what differs. |
| Unread shown in the tree and on rows only | Also on each timeline entry written since the last visit, with their number beside "Timeline" | Coming back to a topic starts with what is new. |
| Empty Transcripts region with a `+` | A region exists only while it holds something; adding is in the page's menu | An empty region is a box with nothing in it. |
| A scrollbar at rest in Settings and in tall columns | It shows under the pointer or with the focus. One that goes sideways, or in a request to read through, always shows | Two bars side by side at rest say nothing. |
| Each region scrolls on its own | A record's page scrolls whole. Only a list and its reader scroll apart, and a side taller than the window, which shows no bar of its own | No text cut in the middle at an arbitrary height, one scrollbar. |
| Inbox, knowledge base, questions, contacts, trash, vault: six pages, each arranged in its own way (only the knowledge base had a reader beside its list) | One **list and reader** page: search and filters, the list, and what is chosen read beside it. `J` / `K` move the choice, `Enter` opens it as a page | Learned once, used six times. Going through notes, questions or contacts no longer means opening each and coming back. |
| Filing a note by hand opens the palette as a picker | The destinations are listed beside the note, first one on `Enter`, narrowed by typing | The note stays in sight while its place is chosen, and the next note is one key away. |
| Settings in two or three columns of regions | Section names at the left as an index, one row per setting, its name, hint and control on one line | Settings are looked up, not read: one place to scan instead of three. |
| Settings rows 48 high, 8 over and under, sections 16 apart | Rows 68 or more, 16 over and under, 4 between a name and its hint, sections 24 apart and 24 inside | The user found them cramped (2026-12-25). They are read one by one, not scanned as a table. |
| Overview: "More" unfolds the week and the epics | "Last 7 days" is a section of its own, one row per count, and it folds like any other. Epics are the table's group rows, with their progress | Two sections that fold replace a third way of hiding things. |
| Topic table: columns by width alone | Columns that no row fills are not drawn; Entries is the first to go when room is short (1160), then Current state (1000), Report to (720), Questions (640), Priority (560), Updated (480). Due always stays | The two texts get the room that rows of dashes took. |
| Trash: a list, restored blind | The trash is a list and reader page too: what a deleted record held is read before it is restored | "Which of these two was it" no longer takes a restore and a delete. |
| Imports by Claude Code: rows that unfold one at a time, "Show records" inside | A list and reader page, as the trash: the import read beside the list, its records under "What it wrote" | An import is read before it is undone, and one arrangement serves every list. |
| Imports: a permanent count and "Show imports" in Settings, Go and the palette | The same places, only once an import exists | Nothing to look at before Claude Code has filled a project. |
| Diff: line numbers scroll away sideways | Numbers stay at the left while the code scrolls, and a selection copies the code without numbers or signs | A long line keeps its number, and copied code can be pasted. |
| Seven menus along the title bar | One button beside the sidebar's, which opens them; Alt and their letter still go straight to one | The title bar is quiet, and the menus are for what one looks up. |
| Dialogs name a field by its placeholder | The name stays above the field, and every secret can be shown while it is typed | A placeholder is gone as soon as one types, in the dialogs where a mistake costs most. |
| Texts name Claude Code | They name the one agent that is on, or say "an agent" when there are several (ADR 0023). An agent that is off is nowhere but behind "Other agents", under the agents in Settings | Whoever has one subscription sees one name. |
| Settings, Claude Code: one list of rows | The same for one agent. With several, a heading for each with its rows under it, details folded, then Git | What is missing is read by agent. |
| Terminal `+`: a new session | With several agents, a menu: the default one first, the others, then Codex's review | Another agent takes over on the same page in two clicks. |
| Transcript: properties and meta line over the text | The text at the left, what came out of it and its details at the right; while it is not processed, "Process with Claude Code" takes that place and runs it in the session of its project, epic or topic, whose terminal shows beside it. The command to copy is in the menu | One comes to see what was filed, or to have it filed. |
| Vault request: a bar with a key icon | The same bar on the warning's soft background, its command whole on a surface of its own | It is the one thing that waits on the person: it must be seen without taking the focus. |
| Agent browser: activity under the address, a hand-over among it | One line under the address; when Claude Code hands over, it takes the warning background and holds "Done" | One place to look, whatever the browser says. |
| A hand-over in a browser that is not on screen: nothing says so | "Claude Code is waiting for you" in the status bar, on the warning's colour; a click goes to that browser | Claude Code waits there, so the person must see it from any page. |
| Agent browser: one set of sign-ins | At the right of the address, the extensions (three at most, then a menu) and the profile: its icon alone while there is one, its name once there are several and the view is 460 wide. A popup hangs under the address, a panel is beside the page from 800 wide and under it below, with a line that names and closes it | The profile is seen before one types in the wrong account. |
| Settings: no section for the browser | "Browser": the profiles, then the extensions, each a row with its menu. Adding one is a dialog in two steps, where it is, then what it may do | Set up once, for every profile. |
| Agent browser: a refused address leaves the field | It stays in the field, marked, with the reason | It can be corrected instead of typed again. |
| First run: steps with a command to type (`acta setup`) | One button, then what comes next with its keys. The same steps come back on the empty project as rows that do the thing | Nothing asks for a terminal before Acta has one. |
| First run: "Ready for Claude Code" above "Start with a project", with a primary button of its own | The folder first, then what Claude Code still needs, in one frame with plain buttons | Choosing a folder is what one came for, and a project can start without Claude Code. |
| Without a project, capture and "Go to project" did nothing once another page was open | They choose the first folder, as the button of the empty tree does. "New project…" offers the folder first, a name alone second | No page is a dead end before the first project. |
| A second project was added from the File menu or the palette only | A `+` beside "Projects", before "Collapse all". In the palette, the commands that move a view come after the others | Someone with four clients adds a project often. |
| A capture draft opened again took the project of the page | It keeps the one it was written for, with or without a question. On a contact, or on the one chosen in the list, the project is that of the contact | A note must not go to another client. |
| A note made into a topic opens the topic | The inbox stays, a message names what was made and opens it | Notes are gone through one after the other. |
| Guide: chapter files read on GitHub | A page of the app (`F1`): chapters at the left with the sections of the one being read, the text at the right, the next chapter at its end. Under 960 "Chapters" is a button. Keys are drawn as keys. Nothing names an agent that is off | Help is where the question comes up, and works offline. |
| Export for the client: did not exist (ADR 0024) | A dialog of 1120, the width of a sheet and its list. At the left (300) the period, what goes in as a tree of boxes, and a line saying the file is in clear. At the right the sheet itself, on `--paper` in both themes, drawn by the very HTML and CSS that make the PDF. The format is in the footer, beside the action it changes | One reads what the client will read, rather than guess it from boxes. |
| Getting started: nothing about a meeting | "Process the meeting “{title}”", after the setup, when the project has a transcript: the first one waiting. Ticked once none waits | The list of transcripts is under everything else, and the first meeting is often what fills a project. |
| Working folders reordered by menu only | A row is dragged, as in the tree: a line where it will land, `Esc` gives up. `Alt+Up` and `Alt+Down` do the same. The other rows do not move meanwhile | One gesture for every order the person sets. |
| Viewer tabs gone after a restart | They come back. The paths are in the encrypted database, never in the preferences | One goes on where one stopped. |
| Key loss: four buttons on one line | Import and Try again, then what starting over means, then Start empty and Reset | What loses sight of the data comes after the words that explain it, and French fits. |
| A damaged database: Try again and the log | The same screen as a lost key, led by "Go back to the snapshot" when one can be read, with its date and what going back loses. Damage met while Acta runs is said once in a dialog, which offers to restart and check the whole file | The daily snapshot is the way out, and lists that look empty do not say why. |

## Page layouts

A page is 1280 wide at most, centred, 32 from its edges, 20 under 640. It measures itself with CSS container queries, so a split, a docked tool or zoom each give it the layout of its own size, with no script. Two columns from 960; below, one.

| Page | From 960 | Below |
|---|---|---|
| Topic | state and description in one card, timeline under it; at the right (320) one card: questions, knowledge, transcripts | the same, the right card last |
| Project, epic | figures, topics; at the right (320) one card: needs attention, last 7 days, questions, description, knowledge, transcripts | needs attention in a card of its own, topics, then the rest of the right card |
| Inbox, knowledge, questions, contacts, trash, vault | one card: list (2 parts), a line, reader (3) | the list, or the reader |
| Commits (tool window) | list, details at the right (40%, 300 to 520) from 720; below, the details take the list's place | |
| Transcript | text, what came out of it at the right (320 to 400) | one under the other |
| Settings | index of sections (200), settings | the settings |

Topic, project and epic scroll as one page. The others fill the window from 560 high, and each of their columns scrolls.

Under 960 the reader takes the place of the list, with a button back to it. A contact goes to its own page.

## Editing on the pages

- **Drafts.** A description, an entry, a question, a note and a contact's fields keep what is typed in the encrypted database, 400 ms after the last key and when the editor, the page or the app closes (`src/renderer/draft-book.ts`). Going back to the page opens the editor on it. Two tabs on the same text: the second never writes over the first's draft, and what it held becomes a note of the inbox. So does a draft whose entry, question or note is gone, a wording once the question is closed, and an answer once it is open again. A draft keeps the version it was typed over, so one that comes back days later still says that the text changed since. A question moved takes its draft with it. A title has no draft: it is saved on Enter and when it loses the focus.
- **Undo.** `Ctrl+Z` and `Ctrl+Shift+Z` (`Ctrl+Y`) outside a field undo and redo what the app did, on the project shown, for as long as the app runs (`src/renderer/steps.ts`). Each step says what must still be so: a record changed since, by Claude Code or another window, is left as it is, and a toast says so. A contact made by choosing a person stays after the undo.
- **A text written meanwhile**, by Claude Code or in another tab. Saving keeps the human's. The other goes to a Discussion entry of the topic, or to a note of the inbox for an epic and a project.
- **Inbox.** One note at a time: filing goes to the next one. `File...` offers the answer to its question, a new topic or epic, an entry of a topic, a question.
- **Keys.** `Delete` acts on the row with the focus, or on what a list has chosen, never on the page itself: a page is deleted from its menu or the palette (`keyless` in `src/renderer/commands/use-commands.ts`). `E` and `Delete` act on an entry of the timeline. When a row goes, its neighbour takes the focus, and an editor that closes gives it back to its row or its pencil. Where a list is too narrow for its reader, a key that edits or picks shows the reader first.
- **Knowledge on a record page.** Documents first, then memories. A document opens its page, a memory unfolds under its row, one at a time, its text cut at 12 lines with "Open" for the rest. `E` or its pencil edits it there: title, summary and text, saved with `Mod+Enter`, and the focus goes back to the row. A memory left while it was written says "Unsaved changes" in the place of its summary, and the first of them opens again with the page. On the knowledge page and an entry's own page, the reader stays where one edits. `V`, `M`, `E` and `Delete` act on the row with the focus, and its menu says the rest.
- **Change kind.** One command by its target, "Change kind to memory" or "Change kind to document", in the row's menu, the entry's menu and the palette. The kind under the title is a menu of both. What cannot be is disabled and says why in its tooltip, asked of the data when the menu opens (`kb.kindRefusal`). It can be undone, and shows in the history.
- **Group folds.** The title of a group on the knowledge, questions and contacts pages, and an epic's row in the topic table, is the button that folds it, as a section's is: the link to the owner is in the tree and in the breadcrumb of each entry. `Up` and `Down` stop on it, `Left` folds, `Right` unfolds, `Left` on a row goes to its group. A search shows everything, and the folds come back after it. They last while Acta runs.
- **Row menus.** Each kind of row has one menu, the same by right click, `Shift+F10` and the button with three dots, built from the registry (`src/renderer/commands/menu-item.ts`): the words, icon and key of the command, and the order of menus.md 4.10.6. It acts on the row it was opened on, and `Esc` gives the keyboard back to that row. Edit's Rename, Move to and Delete act on the closest thing that answers them: the question or contact with the focus, then the page.
- **Links.** Only a person sets them, or a backup they import: an agent reads them in the project's brief. A handover leaves them out: they are more than what was ticked, and would replace the colleague's. `http` and `https` only, without a user name or a password (`src/shared/project-links.ts`), checked when typed, stored, imported and opened. The tooltip gives the address, its host never cut, since a name says nothing of where a link goes.
- **Closing.** A menu, a popover or a tooltip gives the keyboard back at once; an inert copy of it fades for 60 ms. One that replaces another does not fade. The pointer may cross other lines to reach a submenu.
- **New document from file.** It opens as a page of its own, not saved, on the level of the active page. The keyboard is in the summary, the one thing a file cannot give. Save puts the document in its place in the tab; Cancel goes back. The text stays in memory only: a restart forgets it.
- **Nothing to show.** A page with nothing in it is a card with one sentence as its title, without a full stop, what to do under it, and at most one button. A search or a filter that finds nothing says so in the list, with "Clear search" beside it. A folder that is gone says so in Files and in Commits, with Try again.
- **In the trash.** A record deleted while it is read stays readable. The notice has Restore, the head loses its buttons and its facts cannot be changed. What went with it (topics, timeline) says to restore it, and Knowledge is not drawn, rather than a count of zero.
- **An entry on its own page** (knowledge, vault, contact) has the way back over its card.
- **No folder yet.** Nothing is asked: the first start of an agent makes the project's base folder (ADR 0008, amendment 2026-12-27). The empty Sessions view and the working folders dialog say where beforehand. "Where should Claude Code start?" is left for a home folder that cannot be written.
- **Working folders.** One dialog, opened from the folder under the title or by "Set working folder...", lists what the page sees by level, with git's state, the branch menu and Pull. A folder that is gone shows "Locate..."; the others that the same move explains are then offered at once. A page chooses how Claude Code commits in a folder it inherits from the folder's menu.

## The vault's entries

What components-vault.md says holds, drawn with the parts of this page:

- **One set of actions.** The row's menu (right click), the reader's menu and the palette offer the same, by the same names: copy by kind, copy username and one-time code, rename, move, kind, delete. While the vault is locked the first reads "Unlock and copy password". The keys act on the chosen row: `Mod+C` with the focus on it and no text selected.
- **A certificate** reads as rows under its kind. Its end shows as a badge: warning within 30 days ("in 12 days", "Expires 6 Jan" in the list), danger once past. The project's Needs attention counts them; one alone is named and opens.
- **A file** is chosen, or dropped anywhere on the reader. Its row holds its name and size; Replace, Save as and Remove are in its menu. While the copy on the disk lets one in, a notice above the secrets offers the trash or to keep it. After a `.env` import the dialog itself asks.
- **A private key** is pasted from the clipboard or chosen, never typed: a masked field of 40 lines helps nobody. One locked by a passphrase asks for it next.
- **A note** opens on its text, in the open, to be corrected. The other secrets are typed anew.
- **A new entry** opens with its title selected. `Esc` before anything is typed removes it. The `+` of a level makes one there.
- **Undo** covers every change to an entry, its secrets included, and asks for no unlock.

## Constraints of the app

- Hardware acceleration is off on small machines: no `backdrop-filter`, no blur but the overlays' one shadow, no permanent animation.
- Rows have fixed heights (tokens `--height-*`) so the app can virtualise around them.
- No UI library and no CSS-in-JS: plain CSS files, class names in `a-`, state in `data-` and `aria-` attributes.
- Components take data and callbacks. Their few own labels come from `StringsProvider`, by catalogue key (10.4); keys not in the catalogue yet are in `NEW_STRINGS`.
