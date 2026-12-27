# The `.acta-backup` format

ADR 0006 (amended 2026-11-22) makes this format a public contract: a backup written by any Acta can be opened without Acta, and imported by any later Acta. It is the only export that holds everything: a document for a client (ADR 0024) is a second one, in clear, of what the person ticks. The code is `src/core/exchange/`: `backup.ts` (the container), `format.ts`, `export.ts` and `import.ts` (the payload). This build writes payload version 10 when a transcript is on a project (ADR 0016: its `epic` and its `topic` are both absent), else 9 when Codex or Gemini wrote something in it (ADR 0023), 8 otherwise, and reads 5 to 10.

## Container

A standard age v1 file (https://age-encryption.org/v1, C2SP), binary (not armored), with exactly one scrypt recipient stanza:

- The file starts with age's magic and version line, `age-encryption.org/v1`, then the stanza `-> scrypt <salt> <log N>`, the header MAC, a 16-byte nonce and the payload.
- The passphrase (UTF-8, as typed, at least 8 characters) goes through scrypt with N = 2^18, r = 8, p = 1 to unwrap the random 128-bit file key. Acta refuses a file asking for more than N = 2^20 before running scrypt.
- The payload is ChaCha20-Poly1305 in 64 KiB chunks (STREAM), each authenticated, the last one marked: a truncated or altered file fails as a whole.

Any age implementation opens it with the passphrase: `age -d -o backup.json acta-2026-11-22.acta-backup` (or `rage -d`). The result is the payload below. Keep that file private: it is plaintext.

## Payload

One UTF-8 JSON object, pretty-printed, ending with a newline.

| Field | Type | Meaning |
|---|---|---|
| `format` | `"acta"` | Identifies the file. |
| `version` | integer | `8`, `9` or `10`, as said above (`5` to `7` still import). An Acta refuses a payload whose version is above the one it writes. Versions 1 to 4 were plaintext `.acta.json` files (Acta 0.3 to 0.6); no Acta imports them. |
| `exported_at` | integer | Unix milliseconds, UTC. |
| `project` | string or null | UUID of the exported project, or null for a whole-database export. |
| `projects`, `epics`, `topics`, `entries`, `notes`, `knowledge`, `folders` | arrays | The records, each array sorted by `uuid`. |

Every record carries:

| Field | Type | Meaning |
|---|---|---|
| `uuid` | string | UUIDv7. The identity used by import; never changes. |
| `created_at`, `updated_at` | integer | Unix milliseconds, UTC. |
| `updated_by` | `"human"` or `"claude"` | Who made the last write. |
| `deleted_at` | integer or null | Set when the record is in the trash. Trashed records are exported. |
| `deleted_by` | `"human"`, `"claude"` or null | |

Records refer to each other by UUID. Short ids (`T-42`) are per-installation: no record carries its own. Where a text names a record by its short id, `names` says which one it is.

- **projects**: `title`, `description`, `position`.
- **epics**: `project`, `title`, `description`, `state` (current state), `position`.
- **topics**: `project`, `epic` (null for a topic outside any epic), `title`, `description`, `status` (`draft`, `planned`, `active`, `blocked`, `done`, `dropped`), `state`, `state_updated_at`, `state_updated_by`, `position`.
- **entries** (timeline): `topic`, `seq` (number in the topic; null for system events), `kind` (`progress`, `decision`, `discussion`, `system`), `author`, `text`, and for system events `event` (`created`, `status`, `moved`, `state`, `restored`), `old_value`, `new_value`. For `status` the values are status words; for `moved` they are epic UUIDs (null for "no epic"); for `state` `old_value` is the replaced state; `edited` (an entry changed in place) has its previous kind and text as JSON in `old_value` (`{"kind":"progress","text":"..."}`) and the entry's number in `new_value`.
- **notes**: `project`, `text`, `author`, `filed_topic` (UUID of the topic it was turned into or filed under, or null while in the inbox), `filed_at`, and, when set, `filed_epic` and `filed_by`.
- **knowledge**: `project`, `epic`, `topic` (at most one of the last two is set; neither means the project's own), `kind` (`document`, `memory`), `title`, `summary`, `body` (Markdown), `rev` (current revision number), `created_by`, `revisions`: every revision, oldest first, each with `uuid`, `rev`, `title`, `summary`, `body`, `author`, `change` (`created`, `created_from_file`, `edited`, `replaced_section`, `appended_section`, `moved`, `restored`), `section` (the heading concerned, or `rev N` for a restore), `created_at`.
- **folders**: `project`, `epic`, `topic` (as for knowledge), `path` (absolute, canonical on the machine it came from), `position`, `local` (always true: a path means something only on its machine).

Also:
- **projects**, **epics**, **topics**: `active_folder` (UUID of the active folder) and `due_on` (`YYYY-MM-DD`), each absent when unset. Epics and topics no longer carry `include_inherited_folders`.
- **topics**: `priority` (`critical`, `high`, `medium`, `low`), null for none. A file without it, from an Acta that had none, leaves the one already here.
- **projects**: `web_links`, the links of its page in their order, each `name` (60 characters at most) and `url` (`http` or `https`, 2,000 characters at most, never with a user name or a password), 30 at most. Absent or null leaves the links already here as they are. An import by Claude Code never sets them.
- **folders**: `name`, `icon`, `commit_mode` (`manual`, `commit`, `push`), `commit_as_user` (optional), `commit_on_default`. Commit settings are exported but never imported: a folder new here, or given a new path, is `manual`; a known folder keeps its local settings.
- **entries**: the event `priority`, with the old and new level (null for none), and the event `due`, with old and new due days (null for none).
- **questions**: the common fields, `project`, `epic`, `topic` (the owner is the topic, else the epic, else the project), `text`, `asked_to` (contact UUID), `expected_on` (`YYYY-MM-DD`), `status` (`open`, `answered`, `dropped`), `answer`, `resolved_at`, `resolved_by`, `decision_entry` (UUID of the Decision entry logged with the answer), `position`, `created_by`.
- **contacts**: the common fields, `project`, `epic` (both null for a contact of all projects), `name`, `job_title`, `company`, `email` (absent when unset: the one already here stays), `address_note`, `created_by`, `merged_into` (the contact it was merged into, optional).
- **profile**: `name` and `job_title` of the user, in a whole-database export only.
- **epics**, **topics**: `report_to` (contact UUID), `reported_at`, `reported_by`, each absent when unset. **notes**: `report_to`.
- **entries**: the events `report` (old and new are contact UUIDs) and `reported` (the contact's UUID in `new_value` when marked reported, in `old_value` when unmarked).
- **blobs**: one per distinct file content, sorted by `hash`: `hash` (SHA-256 of the content, lowercase hex), `size` (bytes), `media_type`, and `content` (standard base64), absent when the export was made without files.
- **attachments**: the common fields, `project`, exactly one of `note`, `entry`, `topic` (its description) or `epic` (its description), `blob` (the hash), `name`, `size`, `position`, `moved_from_note` (the note a filing moved it from, optional), `created_by`.
- **notes**: `filed_entry`, the entry a note was filed as (optional).
- **knowledge**: `verified_at`, `verified_by`, `state` (`live`, `superseded`, `retired`), `superseded_by` (entry UUID), `context_branch`, `context_folder` (folder UUID), `created_topic` (topic UUID), and `links`, its sources: each with `uuid`, `kind`, `target_uuid` (a record) or `target_text` (a commit or a path), `folder` (a path's folder UUID), `blob`, `created_at`, `created_by`. Each revision has `branch`, the branch of the session that wrote it.
- **kb_pairs**: duplicate and conflict pairs the checker found: `a`, `b` (entry UUIDs), `kind`, `state`, `score`, `created_at`, `created_by`, `resolved_at`, `resolved_by`.

- **names**: what the short ids written in the texts mean on the installation that made the file, sorted by `name`: `name` (`T-42`, or `T-42#14` for an entry) and `uuid`, of a record that may not be in the file. Absent before 0.8.0. A reader that ignores it leaves the texts as they are, so it does not raise the version.

Claude Code session ids and the quality log are local and never exported. A contact reference is always a UUID.

Version 7 adds **vault** (ADR 0018, 9), present when the database has a vault; version 8 adds to it the recovery key record and the kinds and sealed fields marked below, so that an Acta reading only 7 refuses such a file as made by a newer Acta rather than misreading it:
- `uuid` (the vault's, which also names its key), `created_at`.
- `keys`: the key records, sorted by `uuid`: `uuid`, `key_id` (the uuid of the vault whose key it wraps), `kind` (`password`: this vault's master password; `recovery` (version 8): this vault's recovery key, the Windows vault's; `foreign`: another vault's, imported from a backup and not re-sealed yet; `backup`: this vault's key wrapped under this file's own passphrase, N = 2^18, present only when the vault was unlocked when the backup was made), `wrap` (standard base64 of an age v1 file with one scrypt recipient, N = 2^19, whose payload is the 32-byte vault key: `age -d` with that master password gives it back; a `recovery` wrap is the same with N = 2^15 and, as passphrase, the recovery key's 24 words (EFF large list, lower case) joined by single spaces), `created_at`, `imported_at` (foreign only). Windows Hello's wrap is never exported.
- `entries`: every vault entry, trashed ones included, sorted by `uuid`, with the common fields and `project`, `epic` (both null for all projects), `title`, `kind` (`login`, `api_token`, `secret_note`; version 8 adds `server`, `database`, `env` (environment variables) and `certificate` (certificate or file); a template's public rows such as `host`, `port`, `protocol`, `engine`, `database` are custom fields of those names), `username`, `sites` (origins such as `https://github.com`, `https://*.example.com`), `access` (`on`, `sign_in`, `http`, `run`, `http_hosts` (absent: the sites), `ask` (`each_time`, `session`)), `last_used_at`, `last_used_by`, `created_by`; `fields` (custom fields: `uuid`, `name`, `secret`, `value` (public fields only), `position`); `secrets` (sealed fields: `field` (`password`, `totp`, `note`; version 8 adds `private_key`, `passphrase` and `file`; or `field:<uuid>` of a secret custom field; an environment variable is a secret custom field named after it), `key_id`, `sealed`); `activity` (`uuid`, `at`, `actor`, `action`, `outcome`, `session`, `page` (a record uuid), `instance`, `target`; never a value).
- A sealed field is standard base64 of `version (1) || nonce (24) || ciphertext || tag (16)`: XChaCha20-Poly1305 under the vault key, with associated data `entry uuid || field || version`. A one-time code's plaintext is an `otpauth://totp/` link. Writing a backup never decrypts one: a password in a backup is behind the backup passphrase, then the vault's recovery key or master password; in a backup made while the vault was unlocked, the backup passphrase alone opens both (the `backup` key record).

## Handover files

A handover to a colleague (ADR 0006, amendment 2026-12-16) is the same file: payload version 8, or 9 when Codex or Gemini wrote something in it (7 before the vault's screens), the same container and passphrase, read by the same import. Its payload is one project's restricted to ticked topics and whole epics, with no marker: `project` names the project; `projects` holds it and `epics` the epics of the selected topics and any epic ticked whole, an empty one included; `topics` the selection; `entries`, `notes`, `questions`, `knowledge` (and its `kb_pairs`), `transcripts`, `attachments` and `blobs` what belongs to those topics (and to whole epics); `contacts` those the carried records name. It has no `vault` key, no `folders` rows, no `active_folder`, no `web_links`, no knowledge `context_folder`, `context_branch`, revision `branch` or file source, no `profile` and no trashed record (except a contact still named). A reference to a record left out is removed from the copy, a transcript's `outputs` included. An epic carried only as an ancestor brings its record (title, description) but not its own questions, knowledge, notes, transcripts or files.

## Import

A merge keyed on UUID, in one transaction, after an automatic `import` snapshot. Unknown records are created. A known record is updated only when the file's `updated_at` is newer; otherwise it is skipped, and so are the sources (`links`) of a knowledge entry that is newer here. A source is only ever added. A folder whose owner already has another one at the same path is skipped too. Nothing is deleted: a newer version may bring a trashed record back, never trash a live one. A record the file creates or updates and leaves live under a trashed project, epic, topic, note or entry brings that one back too, at every depth, alone: what was deleted with it stays in the trash. It is stamped as written by the import, so importing the file again changes nothing. A revision whose UUID is known is skipped; one whose number is already taken in that entry's local history is kept under the next free number. After the merge an entry's `rev` points at the newest revision holding its current title, summary and body; if none does, that version is saved as a new revision first. An imported timeline entry whose `seq` is already taken in its topic gets the next free number (its UUID is unchanged). A folder whose path could name another computer (`\\server\share`, `//server`, a device path) is left out and reported. A backup whose payload is larger than 512 MiB is refused: by its file size before the passphrase is asked, and while it is decrypted in any case. A wrong passphrase, a damaged or a truncated file is refused before anything is imported. Importing the same file twice changes nothing. A dry run reports what would be created, updated and skipped, per kind, and how many trashed records would come back because the file adds to them, and keeps nothing.

The vault merges as its entries do, by `uuid`, a written entry taking the file's custom and sealed fields as they are. Into a database with no vault, the file's vault is adopted with its master password record or its recovery key record, whichever it has (never Windows Hello's: it is enrolled again on that computer after an unlock with the recovery key). Into the same vault (same `uuid`), its own key records are not added, so a master password changed since never unlocks it again. Into another vault, each wrap the file holds of that vault's key is added as `foreign` (unless the same wrap is already there, so backups made either side of a master password change both open) and its entries wait, sealed, until the app re-seals them with that backup's passphrase (its `backup` record), or that vault's recovery key or master password; the app, given the `backup` record, adopts the vault unlocked or re-seals in the import itself; a `backup` record is never stored as this vault's own; a value that does not open stays sealed under the foreign key, which goes once no value names it. Entry and field `uuid`s must be 36 characters of hex digits and hyphens, or the import is refused. An import by Claude Code leaves the vault section out.

A backup leaves the encrypted store encrypted with a passphrase the user chooses, written only on an explicit user action, to a path the user chooses.
