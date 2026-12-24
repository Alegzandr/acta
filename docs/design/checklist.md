# Acta design: review checklist

Part of the Acta design system. [DESIGN.md](../../DESIGN.md) is the index: direction, principles and the never-list. Section numbers are shared across all parts. Load this part to review a screen or before calling UI work done.

## 9. Review checklist

Run against every screen, in dark and in light, in English and in French. One failed line blocks the change.

**Tokens and type**
- [ ] Every colour is a token from 2.1; no literal hex, no ad hoc alpha, no opacity on text to fake a text level.
- [ ] `accent` appears only on: focus, selection marker, the single primary action, links, Active, unread, cursor. Count accent elements at rest: three or fewer (in a list, the Active glyphs count as one element and the unread dots as one, since each is one signal repeated).
- [ ] Every text style is a role from 3.2; only weights 400 and 600; no uppercase; nothing under 12px.
- [ ] Digits that align or update use `tnum`; numeric and date columns are right-aligned, text columns left; an empty cell in a shown column of a record table is the muted `–` (5, Empty table cell).
- [ ] Running prose (current state, description, timeline bodies, notes, answers, question text, transcript words, document bodies, Markdown list items and quotes) wraps at the measure of 3.3, 34 em of its own size (510 `type.reading`, 544 `type.document`, 476 `type.ui` at Default), or its region, whichever is narrower, never wider; it is left-aligned. Rows, tables and lists of records have no measure.
- [ ] One text edge (3.3): in a column of prose every text starts at the same x; the decision box and a stacked current-state panel hang their padding outside it; a fitted current state has no panel. Text-to-text gaps follow the vertical rhythm of 3.3 (short surfaces: 4 items, 8 header or heading to text, 12 paragraphs, 24 above headings; documents: 6 items, 8 under h3 and 12 under h1 and h2, 16 paragraphs, 24 above h3 and 32 above h1 and h2; 32 between entries and stacked sections; 12 between two decision boxes) and never grow by a box's padding: measure them on a capture.
- [ ] Text/surface pairs used are in 2.2 and pass; `text.tertiary` is not on a selected overlay row; no coloured text on `accent.subtle`.

**Layout**
- [ ] Every gap, padding and margin is on the spacing scale of 4.1 (2, 4, 8, 12, 16, 24, 32, 48), except a padding derived to centre a line in a fixed row; control heights are 24, 28, 32 or 44; radii are 4, 6, 8, 10 or 12, except the focus halo's, derived as its field's plus 3 (9, 13).
- [ ] No shadow on anything that does not float; every floating layer has outline plus shadow.
- [ ] No box inside a box; no divider where spacing already separates.
- [ ] Works at 880 x 560 with the terminal open, and at 200% scale; no horizontal scroll outside code blocks.
- [ ] Titlebar follows 4.3 on the platform under review; window controls are where the platform puts them.
- [ ] Workbench: a page's location (project, epic) appears only in the titlebar breadcrumb; no tab bar with a single tab in a single group; every side area and the bottom panel has its 28 header per group, with view tabs when it holds two views or more; the status bar holds only project, Claude Code status, the vault status (once the vault exists), plan usage, files being edited (while a copy is open in another app), zoom, update and version, and gives way in the order of layout.md 4.9 at 760 effective.
- [ ] Layout (4.8): every area respects its size range and every view its minimum, in every area it can be moved to; the page area keeps 420 (400 per group); narrow windows give way in the order of 4.8.10 and nothing of it is saved; a page that is not Inbox or Knowledge never leaves the page area.

- [ ] Hover and focus never move anything: every revealed control (chips, `ellipsis`, `plus`, `x`, chevrons) sits in space reserved or empty at rest; move the pointer slowly over the properties block, the folders row, every row and header, and nothing below shifts.
- [ ] Menus set their items in `type.menu` (13 / 18) on rows of 28; the palette keeps `type.ui` on rows of 32.

**Page grid** (layout.md 4.2.2; the user's decisions of 2026-12-15)
- [ ] Capture the page at 1440 x 900 and 1920 x 1080 with the sidebar shown, at 1440 with the terminal docked, and at 150%: it is fitted or stacked as the table of 4.2.2 says for its group's size, each region is in the column and row its arrangement gives it, and column widths match the formulas within 1 px.
- [ ] Fitted: the page itself never scrolls; every region scrolls on its own, its header row staying at its top; the main content (the topic table, the timeline, the list of a list page) has the largest region; no empty margin anywhere, and nothing below the fold that the page could have shown.
- [ ] Regions are places, not cards: no surface step, outline, radius, shadow or background on a region; regions meet edge to edge, separated only by 1px `border.subtle`; no region inside a region; no region drawn for a section that has nothing to show, and no filler, figure or tile made for the grid.
- [ ] Running prose wraps at the measure inside its region; tables and lists use the region's full width (the topic table shows Current state once its region is 1000 wide).
- [ ] Keyboard: `F6` / `Shift+F6` stop at each region in reading order (columns left to right, each top to bottom); `Tab` follows the same order; focus returns to a region's last focused element; each region's scroll and focus come back with the tab and after a restart.
- [ ] Nothing moves the reader: a remote write in any region (a timeline entry, a new question, a memory) adds content without resizing a region or moving another, and anchors the region being read; a revealed value, a countdown line, a lock or an unlock, an unfolded row resize nothing; a bar shown or hidden at the bottom of the group takes height from the bottom only.
- [ ] The head of a fitted page is one line in every state (hover, focus, rename overlay); a remote page notice (deleted, edit conflict, newer version) arrives as a bar at the bottom, never in the head; a section created remotely shows only the head's "New: <section>" mark until it is activated.
- [ ] Region heights come from the measure pass of 4.2.2 (caps bind only on overflow, flexible region at least 160, else stacked) and change only at a layout act; Collapse all folds every region and each folded region's height goes to its column's flexible region.
- [ ] Little content: a record with only a title and properties is its head and one or two large regions; an empty list is one region with its empty state; notices and help lines sit inside a region, never in one of their own.
- [ ] Stacked (under 960 of width or 600 of height: a docked terminal at 1440, a split at 1920, a short window): one scrolling column in the order of 4.2, prose at the measure, nothing cut, nothing scrolling sideways.

**States**
- [ ] Each interactive element has default, hover, pressed, keyboard focus and disabled, as specified in 5; table and list rows show `fill.pressed` under the pointer; a set filter has the chip look with its own `x`.
- [ ] The four states of 5 (Page states), each seen on screen: **loading** (old content kept; "Opening..." or the view's loading line after 400 ms, never before; no spinner, no skeleton), **empty** (heading, one sentence, the one action, top-left of its region, or the list's one muted line where its spec says so; never drawn before the load answers or after a failure), **error** (what failed, the next step, "Try again" when the failure can pass; never silent, never shown as "empty" or "deleted"), **success** (the change on the next frame; a toast only to undo a removal or report a failure). Run the error state by making the load fail.
- [ ] Long content: a 200-character title, a 500-entry timeline, 0 and 1,000 topics.
- [ ] A status or due-date word is never coloured: the colour sits on its glyph, the words are `text.primary`, `text.secondary` or `text.tertiary`.
- [ ] Both themes: every colour comes from a token with a dark and a light value; the screen was looked at in both; switching theme moves nothing.
- [ ] Status is identifiable with the screen in greyscale.
- [ ] Human and Claude Code entries are distinguishable in greyscale and without reading the name.

**Keyboard and focus**
- [ ] Every new command has a registry entry (`commands.rs`) with a home menu, or is row-only; no hand-written hint (hints are read from the keymap, `command_keys.rs`); no new titlebar icon without the three conditions of menus.md 4.10.4.
- [ ] Every action on the screen is reachable without a pointer and is in the palette with its shortcut shown.
- [ ] Focus is visible at every step, moves in reading order, and returns to its origin when an overlay closes.
- [ ] `Esc` goes one level out and never navigates; no shortcut steals a shell key while the terminal is focused.

**Layout and recovery** (4.8.11, run after moving each view to each area and back)
- [ ] Every view is listed in the View menu (its title always visible; inside the menu button on a narrow window) with a `check` while visible, whether it is visible, hidden, in a hidden area or in a folded group, and choosing it brings the view back to its last place and its area's remembered size; its key and "{view}: Show" do the same. Only Terminal, Chat (Windows) and the left sidebar keep a titlebar toggle (menus.md 4.10.4).
- [ ] Reset layout is one click from the open View menu, the move toast and Settings, is in the palette, and is undoable; it keeps tabs, sessions and the chat's sign-in.
- [ ] Every layout change (move, hide, show, resize, split, join, tab move, reset) is one step of `Mod+Z` and of "Undo layout change"; moves and hides from a view menu toast with Undo and Reset layout.
- [ ] During a drag the preview shows the exact landing bounds before release; a drop lands exactly there; `Esc`, a drop outside every zone or on the view's own place changes nothing and toasts nothing.
- [ ] No view can be lost: hiding an area keeps its views' toggles; an area left empty hides; a preferences file naming a view twice or an unknown place loads with every view placed once.
- [ ] Web views (chat, agent browser) are hidden with their placeholder line for the whole of a drag, return at their new bounds without reloading, and never cover a resize handle or a drop zone.
- [ ] Keyboard: every move has a palette command and a view-menu item; `F6` / `Shift+F6` visit every shown area and group in order; every toggle key works from the page, and the kept keys of 6.1 from the terminal and the chat.

**Tree** (4.2.1, run with 0 projects, an empty epic, and a project of 140 topics at 260 and at 200 wide)
- [ ] Order under a project: Inbox, Knowledge, 4 of space, topics in no epic, epics; "N closed" last in each group; 8 of space after an expanded project only; stored order, never sorted by status.
- [ ] Weight marks structure only: projects and epics 600, every other row 400 in every state, the selected row included; no row has an icon, colour or badge the table of 5 (Tree row) does not give it.
- [ ] Where am I: the open page's row is selected and in view after every way of opening a page (pointer away from the tree); its project and epic rows are `text.primary`, every other project and epic row `text.secondary`.
- [ ] Colour in the tree is only: Active glyph and unread dot (`accent`), Blocked glyph (`warning`), the drop line and target; closed topics are `text.tertiary` glyph and title; nothing tertiary on a selected row.
- [ ] One trailing item per row at most; only the unread dot rolls up into folded rows, and folding never hides one; only Inbox shows a count, and only above 0; the `plus` appears on hover of project and epic rows without moving their title.
- [ ] Long tree: the sticky project row names the project of the rows under it; truncated titles have the title tooltip; Collapse all is in the view menu and the palette; scrolling, folding and remote changes hold the next frame with 10,000 topics.
- [ ] Drag: every move by drag has its key (`Alt+Up` / `Alt+Down`, `M`); the insertion line or target shows exactly where the row lands; `Esc` cancels; a drop is one `Mod+Z` step, with no toast.
- [ ] Empty: no project shows "No projects yet." and "New project..."; an expanded empty epic shows the "New topic" ghost row; nothing else is added for emptiness.

**Due dates** (run with no date anywhere, then with topics overdue, due today, due in 2 and in 30 days, and a closed topic with a past date, at 23:59 and after midnight)
- [ ] Nothing about dates shows until a record has one: no Due row while unset (its add chip appears only on hover or keyboard focus of the properties block); the Due column and the Overdue and Next 7 days segments appear only while a listed topic has a date.
- [ ] Overdue reads in greyscale everywhere: words on the page ("Overdue by 3 days"), `clock-alert` plus `warning` in the table, the `clock-alert` shape in the tree. A closed topic, or a complete epic or project, is never overdue anywhere, agent output included.
- [ ] Tree: only overdue and due today are drawn, neutral (`text.secondary`, `text.tertiary`), in the trailing slot, after the hover `plus` and the unread dot; never rolled up into a folded row; no date text and no colour.
- [ ] Picker: reachable by `D`, `Enter` on the row and "Set due date..."; every action works from the keyboard; the preview line shows the exact day before `Enter`; `Esc` and a click outside change nothing; English and French words parse in both languages; day-month order only.
- [ ] Setting, changing and clearing is one `Mod+Z` step, writes a system event, and shows no toast. Past midnight, relative forms and marks update without moving a row; day counts are calendar days across a daylight-saving change.
- [ ] Agent side: `brief`, `find` and the session briefing stay within their budgets with every record dated; `update` takes only `YYYY-MM-DD` or `""`.

**Overview** (components-records.md 5, screens.md 8.20; run with a calm project, then one with blocked, overdue, idle topics and a 12-day-old inbox, in both themes and languages)
- [ ] At rest the project page shows at most five attention lines, each only above zero; nothing applies: the header row and "Nothing needs attention." only; no zero, no chart, no tile, no card.
- [ ] Colour is `warning` on the Blocked and Overdue glyphs only; no accent at rest; every line reads in greyscale by glyph and words.
- [ ] "More" is collapsed by default and holds only Last 7 days, Epics and the memory line, each absent when it has nothing to say; the epic page's section is absent with nothing to report and collapsed by default otherwise.
- [ ] Every number opens the list it counts, and the list's count equals it (the one exception: "memories to check", whose list may add memories flagged by git after it opens); the chip clears with its `x`, `Backspace` or `Esc`; every line has its palette command.
- [ ] A remote write that adds or removes a line moves neither focus nor viewport; values change at local midnight without moving anything else.
- [ ] Agent side: the `Attention:` line appears only when something needs attention, is one line within 160 chars (120 on an epic), and `brief` stays within its budget with every topic blocked, overdue or idle.

**Questions, Report to and contacts** (run with no contact anywhere, then with a topic holding open, overdue, answered and dropped questions, an epic and a project with roll-ups, two contacts named Marie at nested levels and two in different projects, a contact in the trash still named, and a done topic not reported)
- [ ] Empty: the section is its header and one line; nothing about questions or contacts shows in the tree, the status bar or the tabs, and the sidebar's Contacts row exists only once a contact does; the Questions and Report to columns and the inbox's Report to filter exist only while something uses them.
- [ ] A question's state reads in greyscale (glyph shape), its lateness in words ("Overdue by 3 days"); a closed question shows no date and is never overdue, agent output included.
- [ ] Question text wraps and is never truncated; open questions keep their stored order on the page and never move under the reader; the contact page and Overdue order by lateness.
- [ ] Every action works from the keyboard: `A` marks answered (quick capture opens with "Answer to Q-12"), `E` edits, `D` dates, `M` moves, `R` sets Report to, `Space` marks reported on the contact page, `M` moves a contact, `F2` renames it; all are in the palette; each change is one `Mod+Z` step (an answer and its decision entry together), with a toast only for delete.
- [ ] Who writes what: no way to add a question, a memory or a document by typing (no `Q`, no `plus`, no "New question", "New document" or "New memory"); an answer is a note ("Answer to Q-12"); only an answer that has text has an editor; the Decision entry Claude Code writes holds only the question and the answer.
- [ ] A person is always a contact: no input anywhere stores a typed name; the picker's value is a contact or nothing, and leaving it with unconfirmed text restores the previous value; "New contact" creates with the name only, in the same `Mod+Z` step as the write that uses it.
- [ ] Levels: the picker offers only contacts visible from the record (its epic, its project, all projects), grouped nearest first; moving a contact down is refused with the places that name it outside; moving a record never clears a contact, it lifts it with a toast and Undo; deleting a project or an epic takes its contacts to the trash and back.
- [ ] Contacts: details (job title, company, how to address them) show only when set, added from chips; two contacts with one key at overlapping levels show the duplicate notice, in different projects never; merge keeps every reference and is one step with Undo; a deleted contact still named shows as plain text with "In the trash" and is not purged while named.
- [ ] The contact's name is shown as written, never translated, in French always after a colon; the contact page and Contacts page are restored after a restart (record id, fixed key), and `preferences.json` holds no name, title or note.
- [ ] Profile: the name set in Settings names every human write, the system user name only until one is set; the profile is in the database, never in `preferences.json`.
- [ ] Report to: on topics and epics only, its row shown only when set; "Not reported yet" only on closed work; a note's person carries to the topic or epic made from it; reported is never inferred.
- [ ] Agent side: `brief`, `find` and the session briefing stay within budgets with 50 overdue questions per topic and 80-char names; question, answer, contact name, details and address note and the user's name and title are inside the data fence; the `User:` line appears only with a name set in Settings; an unknown or ambiguous name is refused with near matches or ids, never created; the agent sees only contacts in scope; projects refuse `report_to`.

**Attachments** (run with a note holding 20 files: images, a PDF, a text file, a 24 MB archive; a filed note; at 880 x 560)
- [ ] No composer on the timeline: only Claude Code adds entries; every entry can be edited, retyped and deleted with undo.
- [ ] One idea per line: no description wraps past one line at 560 in English (a settings region is at least 479 wide at 960 of page width and 499 at 1500, so 431 and 451 inside its padding, less the control: a description there may take two lines, never three); explanations of how something works live in tooltips or behind "Details".
- [ ] Paste, drop and the `paperclip` button each add files in quick capture, the inbox capture, a note, a timeline entry being edited and a description; text on the clipboard always pastes as text; `Mod+Shift+A` exists only in those editors.
- [ ] Every file action works from the keyboard (strip stop, `Left` / `Right`, `Enter`, `Mod+S`, `Delete`, `Shift+F10`); adding and removing are one `Mod+Z` step each, with a toast only for remove.
- [ ] Nothing decrypted touches the disk except Save as, chosen by the person, and, only once ADR 0012, 8, is accepted, the Open copy under `<data dir>/open`, deleted at quit and at the next start.
- [ ] Refusals name the file, its size and the limit; nothing over 400 ms spins; the UI never waits on a file being stored.
- [ ] Open in another app: a saved-back file lists "Open an earlier version" with its kept versions; a version opens read-only, never saves back, and its name says it is a version.
- [ ] Viewer: images fit and never upscale; GIFs do not animate; text shows at most 1 MB with the notice; `Esc` returns focus to the file; web views are hidden under it.
- [ ] Agent side: names and sizes only in `find`, `brief` and `entries`; `attachment` returns fenced text within 6,000 chars, one image within the pixel cap, or one line for a binary.

**Dictation** (components-voice.md 5; run with no model, while downloading, listening, writing, with the microphone blocked, at 880 x 560 in the inbox capture and quick capture)
- [ ] The microphone is in each multi-line editor and nowhere else; the footer does not move when it changes state; with Dictation off it is absent.
- [ ] Every state reads in greyscale (icon shape and words); no red and no accent for listening; the level bar follows the sound and nothing else moves.
- [ ] Text appears only at the anchor, phrase by phrase, never rewritten after it appears; a take is one undo step; `Esc` stops without cancelling the editor.
- [ ] Nothing downloads without a click that names the size; free space is shown first; a model is used only after its hash matched.
- [ ] No audio, and no dictated text outside the editor, reaches a file, a log, the clipboard or a process argument (ADR 0014, 7).

**Zoom and section folds** (layout.md 4.9, components-records.md 5; run at 90%, 100%, 150% and 200% on a 1920 x 1080 and a 1366 x 768 screen, with the terminal and the chat shown, in both languages)
- [ ] Everything scales together: type, icons, borders, the terminal grid, the chat and the agent browser; 1px lines stay crisp; no text is a scaled bitmap; the column, the sidebars and the panel keep their proportions.
- [ ] The layout at each zoom is the layout of the effective size (4.8.10), down to 760 x 480: the right sidebar becomes an overlay only below 820 effective; nothing scrolls horizontally that 4.2 does not allow.
- [ ] A window that cannot hold a step never takes it; a window made smaller by the system drops to what fits and comes back when it has room; "Zoom 150%" is in the status bar whenever the zoom is not 100% and resets it.
- [ ] `Mod+=` / `Mod+-` / `Mod+0` work from the page, the tree, the chat and the agent browser; in the terminal on Windows and Linux `Ctrl+-` still reaches Claude Code.
- [ ] An unfolded page looks exactly as before; a folded section is one header line with its chevron and count; nothing moves when a chevron appears; Claude Code writing inside a folded section shows the dot on its header.
- [ ] Collapse all and Expand all keep the reader's place; a fold follows the page kind across records and survives a restart; `preferences.json` holds only fixed fold keys and the zoom percent.
- [ ] Group folds (components-records.md 5): the knowledge base, Questions and Contacts groups and the topic table's epic groups fold by their chevron, `Enter`, `Space`, `Left` and `Right`; the group's name stays a link; a search shows matches inside folded groups; folds last while the app runs and never reach `preferences.json`.

**Tools and pages** (layout.md 4.5.1; run with sessions on a topic, its epic and its project, a chat on each, and Claude Code (no project) running)
- [ ] The Terminal, Chat and Agent browser views show only the current page's instances; navigating never stops, restarts or moves one; every header names its owner first.
- [ ] Every owning page offers "Start Claude Code here" in one key; a page that owns nothing says so and offers Claude Code (no project).
- [ ] A session on another page is visible only as signals (tree glyph, status bar, Sessions view, page line) and "Show terminal" opens its own page.
- [ ] Claude Code (no project) is in the home folder, has no Acta argument, uses the `terminal` icon and its own view, and is never listed as a page's session.

**Markdown and the editor** (components-editor.md 5; run with the conformance corpus open as a document and as an entry, in both themes, at 100% and 150%, in the editor and in reading)
- [ ] Every element of the corpus renders as the element table says; nothing is dropped or half-rendered, unknown syntax shows as typed, nested numbered lists keep their numbers.
- [ ] No image loads from anywhere but an attachment (watch the network: none); raw HTML shows as text, `<br>` excepted; only `http`, `https`, `mailto` and `#anchor` links act, a middle click does nothing, a deceptive link asks first.
- [ ] A wide code block and a wide table scroll inside their block with the scrollbar shown; the page never scrolls sideways. In a document one wider than the measure first breaks out to its region's width.
- [ ] Reading (2026-12-16 review): every inline code chip of a size has one height, centred on its line, its fill visible on the page and on a panel; nothing is added to the spaces typed around it. A quote shows its 2px rule; every alert shows its glyph and word. A heading that opens a text sits 16 under its section header; document h1 is smaller than the page title. A nested list's first item steps by the item gap like the others.
- [ ] Open then save with no change writes nothing; an edit leaves every byte outside it identical (compare the stored text); a task toggle changes one byte and is one undo step.
- [ ] Moving the caret between blocks never moves the line with the caret on screen; the active block shows its syntax in `text.tertiary` and nothing else changes style.
- [ ] Every editor key of the table works on AZERTY too; the palette lists the formatting commands only while an editor has focus.
- [ ] Slash menu: every item writes exactly the Markdown of components-editor.md 5 (Slash menu, what each item writes), one undo step that brings the typed `/query` back; ` /src/main.rs` and ` /usr` stay text; in reading, a code block's Copy button is a `Tab` stop.

**Behaviour**
- [ ] Feedback on the next frame; nothing in the "never animates" list animates; budgets in 6.3 hold with 10,000 topics.
- [ ] Overlays (palette, capture, menu, tooltip, dialog, due date picker, toast) fade in over 120 ms and out over 60 ms, by opacity only; nothing moves or scales.
- [ ] Boxed text inputs and editors show the 2px ring and the flat 3px `accent.subtle` halo while they hold the caret, by pointer as by keyboard; the palette, quick capture, the document editor and everything else have no halo.
- [ ] Writes are optimistic; failure restores state and keeps the user's text.
- [ ] Every destructive action is undoable, or is one of the confirmed cases in 6.4. No path deletes for good except the trash's confirmed "Delete permanently..." and "Empty trash..." and the typed confirmation of "Reset Acta?", none overwrites a document without a revision, or writes plaintext to disk without the warning.
- [ ] Trash: a restore that cannot happen (a parent still in the trash) is disabled with its reason, or said in a toast when it fails after the click; a row never leaves the list unless its record came back or was deleted for good. After 30 days a thing goes at the daily maintenance, after the snapshot; what was past its days at the update, a backup import or a snapshot restore gets 30 fresh ones; nothing goes before its own days are over.
- [ ] Data-safety screens (back up, import, trash, snapshots, reset, key loss) state facts and the next step: no red fills, no alarm words, no blame, exact counts and dates.
- [ ] Memory quality (components-knowledge.md 5; run with a healthy project, then with memories old, in conflict, duplicated, on a merged branch, with a changed and a deleted source file, superseded and retired): a healthy list shows no mark, notice, chip or ghost row; a flagged row shows one `flag` in the signal slot (the unread dot wins), its reasons in the tooltip, never a colour or a count; an entry shows at most one notice; `V` marks as still true from row, unfolded memory and page, and no row leaves the list under the reader; superseded and retired entries are reachable only through the list's last row or the palette, and Make live again brings them back; merge names its direction and is one `Mod+Z` step with Undo; every state change is one undo step; no reason or label names a session id, a score or a blob.
- [ ] Knowledge: kind icon, summary and author mark visible wherever an entry is listed; inherited and rolled-up entries labelled with their level; every memory written by Claude Code can be read, edited, moved and deleted by the human from the list; document body uses `type.document`, short surfaces use `type.reading`.
- [ ] Knowledge: Change kind keeps id, history and owner and records one revision; it is off, with its reason, for a long document, a branch memory and a memory in an open pair; New document from file makes nothing until Save.
- [ ] Settings > Network: the Proxy description says what applies now; Test connection gives one line per place with a glyph and words; no password is ever shown in the lines for other terminals or written outside the vault; the terminal's `HTTPS_PROXY` never holds a user name or password; address, bypass and username are in the database, not `preferences.json`; an error never shows `user:password@`; a deleted or changed "Proxy" vault entry brings back "Set password...".
- [ ] Onboarding: first run's three rows, then Getting started on the project page until its first topic; no tour, no coach mark, no row that moves when done.
- [ ] Import: "Into" appears only for a one-project file; with it, a record that exists here keeps its place (an everything backup still moves records as before), and a new topic whose epic exists here goes to that epic's project and is counted there; local pointers are kept; "Show what changes" lists what the import will write and nothing else.
- [ ] Working folders: the row shows the active folder by name and icon, its git branch and changes when known, and, when it is inherited, where it comes from; the switcher changes the active folder from the row and from the terminal header in one step, and a running session is never restarted by it (the header offers "Restart in ..."); the list shows own and inherited folders in separate groups, inherited ones edited only at their level; the active folder is marked by shape and the word "Active", not colour alone; another checkout of the same repository is labelled as not passed; paths are `type.code`, middle-truncated, with native separators; a folder that was not found is marked by icon and words (not colour alone), offers Locate, and blocks nothing; removing a folder never touches the disk beyond the settings Acta wrote, and is undoable; the terminal never starts anywhere but the active folder.
- [ ] Commit modes: offered only for a folder in a git repository; Manual is the default; each mode is described in words under the control; "Commit in my name" and "Also on main" appear only with an automatic mode; the form names the git identity commits will use and says where Acta writes its rules, or why it does not; nothing in the UI sets git identity or pushes by itself.
- [ ] A write from another process during reading, scrolling and editing moves neither focus nor viewport, and never overwrites a field in edit.

**Imports by Claude Code** (components-app.md 5; ADR 0020; run with an import that created and linked a project, a second one that updated fields, one of them changed by hand since, a third in two parts, an undone one, records added by hand under imported ones, and a folder since linked to another project; in both languages, fitted and stacked)
- [ ] An import landing while a page of the project is open moves nothing, highlights nothing and lights no dot on a record; the project's tree row carries one dot, folded or not, cleared by its project page or the Imports page; a later ordinary write by Claude Code lights its record's dot as usual.
- [ ] The import notice is a bar at the bottom of the project page, at most one per view and one per project, and leaves only by its own controls or a completed undo.
- [ ] The Imports page, its menu item, its command and its Settings row are absent before the first import; the tree never has a row for it; the empty state shows only once the load has answered.
- [ ] Only a project's newest import has an enabled Undo import; every other state says why in words on the row, not in a tooltip.
- [ ] The undo confirmation names every consequence that applies and no other, its numbers equal what happens, "Keep import" has the focus (never « Annuler » beside « Annuler l'import »), and a write made while it is open updates the numbers and undoes nothing.
- [ ] Undoing and restoring failures leave the data as it was and say so; an unreachable folder is said in the toast; `Mod+Z` never undoes or restores an import.
- [ ] The trash shows one row per undone import; a restore that would be refused is disabled with its reason before the click; an import and the one it adds to, selected together, both come back; records deleted before the undo keep their own row and days left, are not in the import's count, and are neither restored nor purged with it; one whose parent went with the import says "Restore I-3 first" with Restore disabled, and both come back in order when both are selected.
- [ ] Restoring an import shows a toast only when the folder or values did not come back.
- [ ] A record says where it came from in one place only (a topic by its event, any other by its meta line), without `accent`; a source key shows only when the source gave one, and only a GitHub key is a link.
- [ ] "Fill from this folder with Claude Code" writes nothing by itself: it runs `/acta:init` in the terminal and the person agrees there.

**Vault** (components-vault.md 5; run locked and unlocked, with no vault, an empty vault, a project with entries at the project and an epic, an entry from another vault's backup, and a request waiting from a session on a page in a background tab; capture the Vault page and an entry page at 1440 and 1920 and stacked; on Windows and on macOS or Linux where the platform marks differ)
- [ ] No surface ever draws a sealed value except a Reveal the person asked for (15 s, one at a time in the window, masked on Hide, page change, a reader switching entries, window deactivation and lock); the mask is always 12 bullets whatever the length.
- [ ] Fitted: the Vault page is the table region and the reader (two columns at every fitted width, Username and Hosts unfolded from 760 of table width); the entry page is Properties and Secrets beside Claude Code access and Activity (Properties beside Secrets before stage 2); stacked under the breakpoints, with no reader.
- [ ] Nothing transient resizes a region or moves another: a revealed value (a long token, a PEM key) grows its row downward inside its region; "12 s" and "Clears in N s" fill a slot that is always laid out (or the table row's Claude Code and Last used cells); an auto-lock and an unlock keep every row's height, the Secrets header's slot saying "Locked"; switching the reader's entry masks the revealed value and closes sealed editors in the same frame, before the new entry is drawn.
- [ ] Copy shows "Clears in N s" and the clipboard is emptied at 30 s only if it still holds the value; locking and quitting clear it too; the copy is excluded from clipboard history.
- [ ] A sealed editor keeps no draft anywhere (navigate away, lock, quit: the text is gone), and its undo restores ciphertext, never text.
- [ ] Locked: lists, search, titles, usernames, sites and access settings work; every action that needs a value opens the unlock dialog and completes after it.
- [ ] The approval bar never takes focus and never moves the page: docked at the bottom of the session page's group, it takes its height from the bottom only, every region keeping its top and scroll; its height is the tallest of the request's forms, so waiting, locked and timed out have one height and "1 more waiting" fills a reserved slot; the status item, the tab glyph, the session's presence and the badge are the only other signals; "Allow for this session" is absent for Each time and for Run a command; the command of a run request is shown whole.
- [ ] The never-list holds: no shield, padlock illustration or key art, no red or green fill on the bar, no countdown ring, no Hello or brand logo, no modal for a reversible vault action (move, delete, access changes are undo steps).
- [ ] Unlocking per platform: (W) an unlock calls Windows Hello with no Acta dialog, a cancel does nothing, a failure shows the failed form, a reset or missing Windows Hello shows the recovery-key form and then the set-up step; a master password appears on Windows only for a vault made on macOS or Linux with no recovery key yet, and its unlock goes on to the recovery key's step with the Windows Hello enrolment, Settings saying "No recovery key yet" until then; while locked, "Unlock with recovery key..." is in the Secrets header and in Settings. (M/L) the master password dialog, Change master password and its backups note; a Windows vault opens with its recovery key.
- [ ] Creation on Windows: no Windows Hello means the "Set up a Windows Hello PIN first" state and no vault; the recovery key's 24 words are shown once, cannot be selected or copied but are read by a screen reader, and are wiped on close; the hint says to keep it off this computer; "Print..." (focused) goes to the system print dialog with nothing spooled by Acta, and "Save as file..." writes only where the person chose; "I have kept it" shows Windows Hello's prompt and creates nothing if it is cancelled.
- [ ] Backups: the back up dialog's vault line matches the vault's state (unlocked: the backup's passphrase opens it; locked: only the recovery key or master password does, and how to include it otherwise); the import preview shows the one line for its case, and an import of another vault re-seals with the backup's passphrase when its wrap is there.
- [ ] A bar that appears, replaces another or leaves its locked form ignores Allow and Allow for this session for 600 ms (drawn disabled): double-click Allow on one request while a second waits, and the second is not approved.
- [ ] The palette lists Allow vault request (and Allow for this session) only while the current page's bar is visible and shows that button; elsewhere only Show and Deny.
- [ ] A sign-in bar names every field one answer covers ("this sign-in: username, password, one-time code, for 2 minutes"), and each fill has its own activity line.
- [ ] `Mod+C` copies a secret only from a focused table row or secret row with no text selected; never from the palette's input. Every copy of a secret shows "Clears in N s" where it was copied, or the "Copied. The clipboard clears in 30 s." toast when no such line is visible.
- [ ] Controls of a stage not built are absent, not disabled (stage list of components-vault.md 5).
- [ ] Kinds (components-vault.md 5, Kinds): the Kind menu is a flat list of the seven, each with its own glyph (`log-in`, `key`, `server`, `database`, `variable`, `file-badge`, `file-lock`); each kind lists its essential rows ("Not set" with "Set...") and nothing else, optional ones coming from add chips or the Secrets `plus`; no "Other" kind; New entry asks the kind first.
- [ ] Names for Claude Code show in two places only, each label's tooltip and the access region's line while access is On; a stage 1a API key shows "Secret" and `V-n.secret`; a custom field's name is ASCII, unique per entry without case, and never a built-in name (its own message).
- [ ] `.env` paste and import never draw a value (the preview lists names and each value's length, skipped lines by number) and follow the parsing rules (unquoted values end at a whitespace-preceded `#` and are trimmed, double quotes interpret escapes, single quotes are literal); the clipboard is emptied after a paste, and after Paste key, if it still holds the text; an import from a file offers "Move it to the trash" focused.
- [ ] Certificate or file: the file is read by the app; a PKCS#12 asks its password before anything is kept; subject, issuer, serial, fingerprint and validity are read-only; a binary file has no Reveal or Copy and goes to a command base64-encoded, as the bar says; "Save as..." is the person's act only, with the keep-off-this-computer line for a key or bundle; a file holding a key shows the "still on this computer" notice.
- [ ] Expiry: within 30 days (30 days away or fewer) or past, a certificate shows `clock-alert` in `warning` with words in `text.secondary` on its Valid until row and its table row, locked or not; the project's Overview shows one `file-badge` line, and never more than five attention lines in all.
- [ ] Changing kind loses nothing and asks nothing: values under a shared name keep their row, the rest stay as extra rows; uses the new kind lacks are unchecked; one `Mod+Z` restores it all but session allowances.
- [ ] Claude Code access offers only the kind's uses (Login: sign in, HTTPS, run; API key: HTTPS, run; Server, Database, Environment variables: run, their hint replacing the run hint and keeping its caveat; Certificate or file: HTTPS with a certificate and its key, run; Secret note: the one line, no switch). A run bar shows the mapping ("NPM_TOKEN ← secret") and "receives these values" when there are several.

**Copy**
- [ ] Sentence case, the vocabulary of section 7, no exclamation marks, no emoji, "Claude Code" by name.
- [ ] Errors state what failed and the next step; empty states state the purpose and the one action.
- [ ] Sample data uses "Alexandre".
- [ ] Every string comes from the catalogue (10.4) by key, in both languages; no sentence is assembled from fragments; counts use the plural forms.
- [ ] In French nothing is clipped, overlapped or abbreviated by hand: labels size to their text, and what truncates is listed in 10.3. Dates, times and numbers follow 10.2.
- [ ] Nothing the user or Claude Code wrote is translated or reformatted.
- [ ] Every value on screen comes from the model as mapped in 11; nothing is a placeholder.
- [ ] Chat panel: Acta draws nothing over the web view and never reads or changes the page; under an overlay the placeholder shows; every failure ends in a way to open claude.ai in the browser.

**Last look**
- [ ] Remove one element. If the screen still works, it stays removed.
- [ ] Would this screen be mistaken for a template, or for Obsidian, Notion or a JetBrains IDE? If yes, the answer is in type and spacing, not in adding decoration.
