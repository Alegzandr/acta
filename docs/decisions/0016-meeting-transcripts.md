# 0016 - Meeting transcripts

Status: accepted (2026-11-25, user's choices; to be specified by the product-designer before it is built).

## Context
The user: "I'd like a second way to feed topics and epics, in addition to notes: meeting transcripts." Asked where they come from, the user chose pasted text and imported files (not recording inside Acta). Asked what happens next, the user chose that Claude Code makes use of them, as it does with notes.

## Decision
1. **A transcript is a record on a topic or an epic** (not on a project, like Report to): title, meeting date, participants (contacts, ADR on contacts), source (pasted, or the imported file's name), and the text. Stored encrypted like notes; searchable (V8 search covers it); in the trash like the rest; exported in backups.
2. **Input, two ways, both by the human only:**
   - Paste: "Add a transcript" opens a box to paste the text; Acta normalises it (speaker lines, timestamps kept as plain prefixes).
   - Import: drag or choose a file. Text formats are parsed in Rust: WebVTT (`.vtt`, Teams/Zoom/Meet), SubRip (`.srt`), `.txt`, `.md`, `.docx` (text only). Speaker names and times are kept; cue numbering and styling are dropped. The original file is not kept (only the text).
   - Audio or video files are out of scope for now (no recording, no transcription of media); the user did not ask for them.
3. **Claude Code uses them like notes.** A new transcript shows as "not processed" on its page. The user asks Claude Code (or a slash command `/acta:transcript`) to process it: Claude Code reads it through MCP (paged, in the data fence) and files, in the transcript's topic or epic or the right topics below it: decisions (entries), questions asked to people (questions with contacts and due dates), actions (topics or next steps), updates to the current state, and durable memories. Each result names its source (`refs` with the transcript's id), and the transcript is marked processed with the list of what came out of it. The human reviews; nothing is deleted from the transcript.
4. **Who writes what.** Only the human adds a transcript (it is typed content in the sense of the "notes only" rule: pasted or imported, never edited by Claude Code). Claude Code reads it and writes elsewhere; it never creates, edits or deletes transcripts. MCP gets read-only `transcript` access (list and paged read) and a `processed` mark.
5. **Context economy.** Transcripts are long: MCP returns a summary line first (date, participants, length, processed or not) and pages of the text on request; never the whole text in one answer.

## Consequences
- Schema V9: a `transcript` table (encrypted DB) and FTS coverage.
- New design specs: the "Add a transcript" dialog, the transcript page (text with speaker column, processed state and its outputs), the topic and epic sections listing transcripts, catalogue rows.
- Parsers for VTT, SRT and DOCX text with tests on real-shaped samples (Teams, Zoom, Meet exports) using the name "Alexandre".
- A using-acta skill section on processing a transcript; tools/list budget stays under 7,000.

## Addendum 2026-12-01: as built (store, parsers, agent side, CLI)
Branch `integration-engineer/transcripts`. Precisions to the decision:
- **Ids** are `R-n` (`R` was free: `P E T TE N K F Q C A` are taken). kb `refs` accept `R-n` (a `transcript` source kind); `kb_links` is rebuilt in schema 9 to widen its kind check (same columns and rows).
- **Schema 9**: `transcripts` (owner a topic or an epic, never a project; title, `met_on`, `source` = the imported file's name or empty when pasted, the normalised `text` and its `lines`, `processed_at` / `processed_by`, `outputs` as a JSON list of `{kind, uuid}` so it survives export and import), `transcript_people` (contacts, ordered), `transcripts_fts` (title, text). Migration snapshot as usual; `min_compatible_version` stays 7 (a schema 8 build opens it, ignores transcripts, and fails to read a memory whose source is one).
- **Participants are contact uses**: a merge moves them (and its undo gives them back), a topic move lifts a contact it no longer sees, a level change that would hide one is refused, a purge keeps a contact a transcript still names. The use's field is `participant`.
- **Trash, purge, search, backups**: a transcript follows its topic, epic or project to the trash and back; a purge removes its people rows. Global search covers title and text. The backup payload is version 6 (`transcripts`, participants by contact UUID); version 5 payloads still import; the passphrase format is unchanged.
- **Parsers** (`acta_core::transcript`, pure): WebVTT (Teams `<v Speaker>` voices, Zoom and Meet `Speaker:` cues; header, `NOTE`, `STYLE` blocks, cue settings and inline tags dropped), SubRip, plain text and Markdown (the `Name  0:03`, `[Name] 14:02:11`, `00:05:00` and `Name: text` shapes of Teams, Otter, Zoom and Meet exports; bold names and list markers), and `.docx` (`word/document.xml` only, read with a small zip reader and `miniz_oxide`, already in the tree). UTF-8, UTF-16 with a BOM, else Latin-1. Output lines `[hh:mm:ss] Speaker: text`, a speaker's consecutive cues merged up to 2,000 characters. Caps, refused rather than cut: a file of 10 MB, a text of 5 MB, 20,000 lines, 1,000,000 characters.
- **Agent side**: one tool, `transcript(id?, lines?, processed?)` (418 characters; tools/list measured at 6,911, under the 7,000 ceiling): the list (not processed first, 12 at most, a summary line each inside the fence: date, state, lines and tokens, title, people), a paged read by numbered lines (6,000 characters a page, a line over 1,500 shown cut so paging always moves on), and the processed mark naming `T-12#14`, `T-n`, `E-n`, `Q-n`, `C-n` or `K-n` of the same project (or `""` for nothing). The briefing of a topic or an epic names those not processed. Claude Code never adds, edits or deletes: the store refuses it as author, and the CLI refuses first.
- **CLI**: `acta transcript list | read | processed` (as the tool) and `add | edit | delete` (the user's only; the title comes from stdin with `--title`, never from an argument).
- **Plugin**: a `transcript` skill invoked as `/acta:transcript [R-n]` (plugin skills are the slash commands; the plugin has no `commands/` folder) and a four-line "Meeting transcripts" section in using-acta.
