# Acta design: meeting transcripts

Part of the Acta design system. [DESIGN.md](../../DESIGN.md) is the index: direction, principles and the never-list; the review checklist is [checklist.md](checklist.md). Section numbers are shared across all parts.

## 5. Components (continued): meeting transcripts

Added 2026-12-01 for [ADR 0016](../decisions/0016-meeting-transcripts.md): a second way to feed topics and epics, besides notes. The store, the parsers, Claude Code's side and the CLI are built (branch `integration-engineer/transcripts`); this part is the brief for the UI branch. Copy in catalogue 10.4.23. In the interface the word is **transcript** / **transcription**; never "VTT", "cue", "parse", "normalise" or "MCP".

**Who writes what.** A transcript is typed content in the sense of principle 8: the human pastes or imports it, and can change its title, date and people, never its text (there is no editor on it). Claude Code reads it and files what came out elsewhere. The human deletes it to the trash like any record.

**Core API the UI calls** (`acta_core`): `transcript::parse_file(name, bytes)` and `parse_pasted(text)` give the text, its line count and the speaker names found; `Store::add_transcript`, `edit_transcript`, `delete(Record::Transcript)`, `transcripts_of(owner)` (an epic's own), `transcripts_under(owner)` (an epic's and its topics'), `transcript_text`, `clear_transcript_processed` (Mark as not processed, and the undo of a mark). Ids are `R-n`. Parsing runs off the UI thread.

### "Add a transcript" dialog

Opened from a topic's or an epic's Transcripts section (`plus` "Add a transcript"), the page's `...` menu and the palette ("Add a transcript", on a topic or epic page only). Modal, 520 wide, title "Add a transcript".
- **Two ways in, one dialog.** A large drop zone, 160 high, `bg.sunken`, 1px dashed `border.default`, `radius.md`, with the line "Paste the transcript here, or drop a file" and the button "Choose a file..." under it. `Mod+V` anywhere in the dialog pastes. Dropping or choosing a file reads it (.vtt, .srt, .txt, .md, .docx; the open dialog filters on these). Dropping a file anywhere on a topic or epic page opens this dialog with it.
- **Once read**, the zone becomes a preview: the first 8 lines in `type.code` `text.secondary`, then "412 lines" (`type.small` `text.tertiary`, `tnum`), and a ghost "Replace" button. A file shows its name above the preview.
- **Fields under it**: Title (prefilled with the file name without its extension, or "Meeting {date}" for pasted text); Date (the date picker of components-records.md 5, today by default); People (the contact picker of components-contacts.md 5, several; the speakers found are offered first as "In the transcript: Alexandre Martin, Marie Dubois", each matched to a contact by name; a speaker with no contact is shown greyed with "Not a contact yet", never created silently).
- **Buttons**: "Add" (primary, disabled until there is text and a title) and "Cancel". `Mod+Enter` adds.
- **Refusals**, one line under the zone with `triangle-alert` 14 in `danger`, the text kept for a retry: unsupported type, too large, too many lines, no text, unreadable Word document (catalogue rows; a small Word file whose text is too large once unpacked has its own row). Audio and video files get the unsupported line.
- **After adding**: the dialog closes and the transcript page opens in the same tab group. Undo (`Mod+Z`) removes it.

### Transcript page

A page of its own (a tab like a knowledge entry), breadcrumb `Project / Epic / Topic / Weekly sync`.
- **Header**: the title (`type.title`, click to rename), then a meta line: the date, the people as contact chips, "412 lines", the source ("From Weekly sync.vtt" or "Pasted"), "Added {when} by you".
- **Processed state**, a row under the header: not processed shows "Not processed yet" with `circle` 14 in `text.tertiary` and the hint "Ask Claude Code to process it: /acta:transcript R-3" with a copy button. Processed shows "Processed {when} by Claude Code" with `check` 14 in `success`, then the outputs as a list of record links (an entry as "T-12#14 Decision: ship on the 15th", a question, a topic, a memory), each opening its page; a record since deleted shows "Deleted" in `text.tertiary`. `...` menu: "Mark as not processed", "Delete transcript".
- **Text**: one row per line, a speaker column and the words. Time `type.code` `text.tertiary` 64 wide (hidden when the transcript has none), speaker `type.ui-strong` 160 wide, truncated with a tooltip, shown only when it changes from the row above; then the words in `type.body`, wrapping. Search in page (`Mod+F`) as in the file viewer. Read-only; selection and copy allowed. Long transcripts render lazily (20,000 lines at most).

### Transcripts section on topic and epic pages

A section after Questions, folding like the others (components-records.md 5, section fold), titled "Transcripts" with the count. Absent when there is none, except for the `plus` in the section bar menu.
- **Row**, 32 high: `file-text` 16, the title, then right-aligned the date (`{date}`) and the state chip: "To process" (`accent.subtle` fill) or "Processed" (no fill, `text.tertiary`). An epic lists its own first, then its topics' with the topic's title in `text.tertiary` after the row title.
- The tree shows no row per transcript; a topic with a transcript to process shows nothing extra (the briefing already tells Claude Code).
- Search everywhere lists transcripts under "In content", opening the transcript page; the trash lists "Transcript" rows with their title.

### As built (branch `gpui-engineer/transcripts-ui`, 2026-12-01)

Where the UI differs from the brief above, and why; the brief stands otherwise.
- **Page header.** The day and the people are a properties block under the title ("Date", "People", label column as on record pages) rather than inside the meta line, because both are edited there: the day opens the date picker (`D` on the page), the people are chips (`fill.hover`, `radius.sm`, 24 high, `type.small`) that open the contact, each with an `x` that takes them off, and a ghost `plus` 24 that opens the contact picker under them. The meta line keeps "412 lines · From Weekly sync.vtt · Added {when} by you". A person added with the picker's "New contact" is created then (one undo step with the change), as the picker does everywhere. The page's actions are in the palette with their keys: Rename transcript (`F2`, `E`), Set meeting date... (`D`), Add a person... (`P`), Copy command (`C`, while not processed), Mark as not processed, Delete transcript (`Delete`); `Up` / `Down` / `Page Up` / `Page Down` / `Home` / `End` scroll the text. A participant since put in the trash stays named until taken off; only a newly added one must be live.
- **Text.** `type.body` is not in the type scale (typography.md 3): the words are in `type.reading`. The text rows sit in the lead track, as wide as the measure plus the time and speaker columns (224), so the words keep the measure; from 900 of content width the properties, the meta line and the processed state with its outputs stand in the rail beside the text, pinned while the text scrolls (layout.md 4.2.2, the page grid of 2026-12-15, replacing the column of the Reading width). A row whose speaker shows gets 8 above it. Search in page (`Mod+F`) and selection with copy are not built yet (follow-up): GPUI has no selection on plain text, and the file viewer's own is not shared.
- **Section.** On topic and epic pages the section bar ("Transcripts" and its `plus`) is drawn even when there is none, with no rows: the brief's "absent ... except for the plus" read as the bar staying so the `plus` is reachable. The count shows only when there is at least one.
- **Entry points.** The record pages have no `...` page menu, so "Add a transcript" is the section's `plus`, the palette (topic or epic page), and a file dropped on a topic or epic page outside an editor (an editor's own drop zone still attaches). The open dialog cannot filter file types (GPUI's `PathPromptOptions` has no filter); a file of another type gets the unsupported line.
- **Dialog.** The speakers found are named after "In the transcript:" with commas: a matched speaker already among People in `text.secondary`, a matched one taken off as a chip that adds them back, an unmatched one in `text.disabled` with "· Not a contact yet" (never created). Speakers are matched to contacts by the store's person key (case, accents and spacing folded), and offered again once the contacts have loaded if the text came first; a new text takes back the people the last one offered. The picker's "New contact" chosen by the human is created when Add writes, in the same undo step. `Mod+V` pastes anywhere in the dialog outside its two text fields. A file that cannot be opened or read (gone, a folder, locked) gets its own line, `transcript.err_read`. The copy button's tooltip is "Copy command" (`ready.copy_command`); the people `plus`'s is "Add a person" (`transcript.add_person`).
- **Speaker column.** A `Name: ` prefix that does not read as a name (Teams' "(Guest)", an e-mail address, a user name in lower case) is still a speaker when it opens at least two lines (`acta_core::transcript::split_lines`).
- **Mark as not processed** is one undo step: the store puts the mark back as it was (`restore_transcript_processed`, the human's only).
- **Trash rows** of a transcript read "Transcript · {project}" in the place column; other kinds have no kind word.

### People

A transcript names its people as contacts. They count as a use of the contact (merge moves them, a level change that would hide one is refused like the other uses: catalogue `contact.use_participant`), and the contact page lists the transcripts under a "In transcripts" group.
