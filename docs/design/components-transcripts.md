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

### People

A transcript names its people as contacts. They count as a use of the contact (merge moves them, a level change that would hide one is refused like the other uses: catalogue `contact.use_participant`), and the contact page lists the transcripts under a "In transcripts" group.
