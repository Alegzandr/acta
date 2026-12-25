# 0006 - Import, export and backups

Status: accepted. Amended by 0024: a document for a client is a second export, in clear.
Date: 2026-11-20

## Context
The user requires that nothing can ever be lost. Acta's data lives in one encrypted database whose key is in the OS keychain. That design has three loss scenarios the database alone does not cover:

1. The keychain entry is lost (OS reinstall, new machine, profile reset): the database is intact but unreadable.
2. The database is damaged (failed migration after an auto-update, disk error, a bug).
3. The user or the agent deletes or overwrites something by mistake.

An export that only the same installation can read protects against none of the first.

## Decision
Three mechanisms, each answering one scenario.

**1. Export and import in an open format (answers 1, and lock-in).**
- One file, `.acta.json`: versioned, documented, human-readable JSON containing everything - projects, epics, topics, timeline entries, notes, ordering, statuses, authorship, timestamps, and stable UUIDs for every record.
- Scope: everything, or a single project.
- Plaintext by default, because the point is that the file is readable without Acta and without the keychain. The UI says so at export time. Optional passphrase encryption is offered for users who store the file somewhere shared.
- Import is a merge keyed on UUID: unknown records are created, known records are updated only if the imported version is newer, nothing is ever deleted by an import. Importing the same file twice changes nothing. Import runs in one transaction and reports what it created, updated and skipped before the user confirms.
- An older format version is always importable by a newer Acta. A newer file is refused by an older Acta with a clear message.
- Available from the command palette and from the CLI (`acta export`, `acta import`). Not exposed as MCP tools: an agent has no reason to dump or bulk-load the database, and a dump is the opposite of context economy.

**2. Automatic snapshots (answers 2).**
- A consistent copy of the encrypted database is taken before every schema migration, before every import, before every snapshot restore, and once per day of use, with rolling retention (7 daily, 4 weekly, plus the last one of each other kind).
- Snapshots stay encrypted with the same key and live next to the database. Restoring one is a command-palette action and a CLI command.
- If a migration fails, the app restores the pre-migration snapshot by itself and reports it.

**3. Soft delete (answers 3).**
- Deleting a project, epic, topic, entry or note marks it deleted. It can be restored from a trash view for 30 days, then it is purged. Exports include trashed records, flagged.
- There is no "empty trash" or "delete now" in v1: no key press destroys data. Known limit: something sensitive pasted by mistake stays in the encrypted database and its snapshots until retention expires. Revisit if users ask for immediate erasure.
- Amended by the user on 2026-11-22: the trash page offers "Delete permanently..." on a selection and "Empty trash...", each behind a confirmation that names the count, purging the records and their unreferenced blobs at once (components-app.md 5, Trash page; data.md 11, request 25). Snapshots taken before keep them until rotation, and the dialog says so. Ctrl+Z still never destroys anything.

**Key-loss recovery.** If the database exists but its key does not, the app does not create a fresh database over it. It keeps the unreadable file aside, says exactly what happened, and offers to import an export. The first export is suggested once real data exists; the app then shows the age of the last export in settings, without nagging.

## Alternatives
- Export as a copy of the encrypted database only: useless when the key is lost, which is the worst case.
- Storing a recovery key in a file: moves the secret to disk and defeats the keychain.
- Markdown export as the canonical format: pleasant to read but not lossless. May be added later as a one-way export.
- Cloud sync or backup: contradicts local-first and the zero budget.

## Consequences
- Every record needs a stable UUID and an `updated_at` from the first schema. Short ids shown to agents (`T-42`) are per-installation aliases and are not the identity used by import.
- The export format is a public contract. It gets a version number, a schema document in `docs/`, and a test for each past version.
- Invariant enforced in CI: export, import into an empty database, export again - both files are identical.
- A plaintext export is the one place user data leaves the encrypted store. It happens only on an explicit user action, to a path the user chooses.

## Evidence
None yet. The snapshot mechanism depends on the engine chosen in ADR 0003 and is proven there.

## Amendment (2026-11-22): restore snapshots
Retention keeps the 3 newest `restore` snapshots plus the oldest of the latest run of them (restores with no import or manual snapshot between; daily snapshots, and a migration taken when a restored older schema is reopened, do not break a run). That oldest one is the live state before the user started restoring, so restores in a row can no longer rotate it away. At most 4 restore snapshots are kept.

## Amendment (2026-11-22): backups are encrypted, plaintext export is gone
Decided by the user: a backup must be as simple as choosing a passphrase, and Acta had no users before, so nothing written in the old format needs reading. This supersedes the plaintext `.acta.json` export of Decision 1, its "not encrypted" warning and the "optional passphrase" sentence.

- **One format, `.acta-backup`**: the export document (now called the payload, still versioned, still JSON, still a merge keyed on UUID on import) encrypted with a passphrase. There is no plaintext export and no plaintext import, in the app or the CLI. The payload starts at version 5; versions 1 to 4 only ever existed as plaintext files and are refused with a clear message, and the import code for them is removed.
- **Container: age v1** (https://age-encryption.org/v1, crate `age` 0.11, MIT/Apache-2.0; 0.11 rather than 0.12 because 0.12 brings P-256 code under RUSTSEC-2026-0387, which backups never use) with its scrypt recipient: scrypt N=2^18, r=8, p=1 (256 MiB, about a second) wraps a random file key; the payload is ChaCha20-Poly1305 in authenticated 64 KiB chunks with a marked last chunk (STREAM), so a truncated or altered file is refused before anything is imported. The file starts with age's own magic and version line. A file that asks for more than N=2^20 is refused before any work (no memory exhaustion by a hostile file). Chosen over our own argon2id + XChaCha20-Poly1305 format because it is a published, reviewed specification with independent implementations: `age -d` or `rage -d` opens a backup without Acta, which keeps Decision 1's promise that the data is readable without Acta and without the keychain. Cost: a few dozen crates (RustCrypto and age's localisation stack), all under licences about.toml accepts; scrypt is optimised in debug builds too.
- **Streaming and bounds**: the JSON is encrypted as it is produced and decrypted into the parser as it is read: the whole text is never held, only the records it parses (tested with a counting allocator). The decrypted payload is capped at 512 MiB while it is read (`MAX_IMPORT_BYTES`), and the file size is checked before the passphrase is asked.
- **The passphrase**: at least 8 characters, no other rule; a strength hint (weak, fair, strong) is shown, never enforced. Asked twice for a backup, once for an import. Never stored, logged or passed as an argument: the app reads masked fields and drops them once read; the CLI reads the terminal without echo and refuses without a terminal unless `--passphrase-stdin` is given. A wrong passphrase says so and changes nothing; a damaged or truncated file says so and changes nothing.
- **Claude Code** still never exports, imports or resets: the CLI refuses `acta export` and `acta import` under Claude Code, and nothing is exposed over MCP.
- **Reset Acta** (Settings, Data; requested by the user the same day): a confirmation that says it cannot be undone, counts what is erased (projects, topics, notes, documents, memories, files, contacts, trash included), offers "Back up first...", has "Also sign out of the chat and browser" (off) and, when models are downloaded, "Also delete the voice models" (off), and enables its button only once the word "reset" ("réinitialiser") is typed. It takes Acta's entries out of every folder's Claude Code settings through the ledger (as `acta setup --remove`); when a folder cannot be reached it asks first ("Reset anyway", or Cancel, which puts the reachable folders back). It then stores a random token in the database, writes it with two flags in `reset-requested`, clears the record ids from `preferences.json` (folds, open Overview sections, page tabs naming a record; the chat's state too when signing out) and restarts. At the next start, before the database is opened and under the init lock every opening process takes, nothing is erased unless the database holds the token (a request file written by anyone else is dropped), no Claude Code session is live in presence, and an exclusive-lock probe shows no other connection (in WAL every open connection holds a shared lock, on every system); a database still in use keeps the request for the next start and a toast says so. Then the database, presence, usage, snapshots, the hooks' link index, kept unreadable databases, the key store marker and the key are deleted; if a database appears after the key is deleted, the key and marker are put back. Theme, language, sizes, zoom, the plugin directory and the log stay. On the key-loss screen, where no store can hold a token, the same dialog erases in the app's own process before anything opens the database (folder settings cannot be read there and stay). There is no CLI or MCP path. Code: `acta-core/src/reset.rs`.

## Amendment (2026-12-01): versions of attachments are local history
A save of an attachment in another app (ADR 0012, amendment 2026-11-25) keeps the content it replaces as a version. Versions are local history, like the knowledge base's revisions of an agent session: they are in the database, so in its snapshots, but never in an export (the `.acta.json` format is unchanged, and an import brings none). The daily maintenance keeps the last 10 versions of each file and every one of the last 30 days, and purges the rest with their blobs.

## Amendment (2026-12-12): age 0.13
The container is unchanged (age v1, scrypt recipient, STREAM payload); the crate moves from 0.11 to 0.13. 0.13 takes crypto-bigint 0.7.12, past the RUSTSEC-2026-0387 fix (0.7.6), and curve25519-dalek 5, which retires the RUSTSEC-2026-0620 ignore. It always compiles its post-quantum and tagged recipients, and with them the hpke / ml-kem / NIST-curve stack (p256, p384, p521, x-wing, sha3...), which backups never use; the `legacy` features stay off. A backup written by Acta 0.7.0 with age 0.11.5 is checked in (`crates/acta-core/tests/data`) and must keep opening: `tests/backup_fixture.rs`.

## Amendment (2026-12-16): handing topics over to a colleague
Requested by the user for 0.7.0: tick topics and export them for a colleague, who imports them to take the work over. Decided:

- **Same format, a smaller payload.** A handover is an `.acta-backup` like any other: the same payload version (7), the same age container, the same passphrase rules (at least 8 characters, asked twice, never stored). The payload is the project's export restricted to a selection, with no marker and no new field: any Acta that imports backups imports it with the existing Import, a merge by UUID, so a second handover of the same topics updates the colleague's copy and duplicates nothing (`Store::export_handover`, `crates/acta-core/src/store/handover.rs`).
- **The selection**: topics of one project, and whole epics (an epic whose every topic is ticked, or an empty epic ticked for its own records). The dialog shows the project's epics and topics as a tree of checkboxes; an epic's box ticks its topics and shows when only some are. Since an epic whose every topic is ticked goes whole, with its own records, the count line under the tree says so ("3 topics selected, with Kitchen as a whole: its own notes, questions, knowledge and files too"); with only empty epics ticked it counts epics. A handover too large to import with its files asks to untick topics: there is no "without files" option.
- **What goes**: the selected topics; their ancestors (the project and their epics, as records, so the tree is whole on import); their timeline entries; notes filed into them; their questions; knowledge owned by them, or written at the project's or a carried epic's level from one of them (its creating topic) or citing one of them or their entries; their transcripts; the attached files of all these (with their content; an epic carried only as an ancestor brings its record, not its own files); and the contacts these records name (Report to, asked to, participants), followed through merges, whatever their own level, since an import refuses a reference to a missing contact. A whole epic also brings its own questions, knowledge, transcripts, notes filed into it and files.
- **What never goes**, whatever the selection: the vault (no `vault` key at all), working folders (no `folders` rows, no active-folder pointer, no knowledge context folder or branch, no revision branch, no file source, which names a path), the trash (no trashed record, except a contact a carried record still names), the profile, the project's own records (its questions, knowledge, inbox notes and transcripts) unless tied to the selection as above, and everything of unselected topics. A reference to a record left out is dropped from the copy (a question's decision entry, a note's question, a memory's successor or a source, a transcript's outputs), never followed.
- **The passphrase travels apart**: the dialog says to give it separately from the file (say it, or send it another way). The default file name is `acta-handover-<project>-<date>.acta-backup`; the user chooses where it goes, as for a backup.
- Not built then, built on 2026-12-24 (amendment "importing into a chosen project"): choosing where the import places the topics (a different project on the colleague's side), and a summary of what a re-import changed beyond the existing preview counts; both stayed in PLAN.md. Specified on 2026-12-16 (components-app.md 5, Import: Into, Local pointers are kept, Show what changes): an import into another project creates the file's epics and topics there and skips the file's project; an import never moves a record that already exists here, and never empties a local pointer the file does not carry (with "Into" only; an everything backup moves records as before). Decided by the user on 2026-12-16: Claude Code never prepares a handover file; at most, later, a command that opens the dialog with topics ticked, the human typing the passphrase and saving (components-app.md 5).

## Amendment (2026-12-24): the trash purges after 30 days
Decision 3 says a deleted record is purged after 30 days. Until 0.7.0 only attachments were (`purge_attachments`); every other record stayed until deleted by hand. Decided by the lead for 0.8.0: every kind is purged, as the trash page says. The rules, and the tests they need, are in data.md 11, request 30, and only there. What matters for this ADR:

- **A date per record, not a cutoff**: a local table gives each trashed record the date the app shows, so nothing goes that the user was not shown a date for. The update to 0.8.0, a backup import that brings old deletes and a restored snapshot all leave time to look (30 days or 7), without a rule for each.
- **After the snapshot**: the purge follows the daily snapshot and does not run without it, so that snapshot still holds what was just purged, until it rotates (Decision 2).
- **Nothing is taken from under a live record**, and a container waits for what it holds.
- **An import restores the trashed parents of what it leaves live** (Decision 1's merge): a live topic under a trashed epic would otherwise be out of reach and hold the epic in the trash forever.

## Amendment (2026-12-24): importing into a chosen project
Built as specified on 2026-12-16 (components-app.md 5, Import). No change to the format or the schema.

- **"Into" is for a file of one project** (`project` set and one project in it): a handover, or a backup of one project. A backup of everything has none, even when it holds a single project, and still moves records to where the file puts them. So do `acta import` and a key-loss recovery (`Store::import`).
- **Placement** (`store/import_into.rs`): what is already here keeps its project, epic, topic and position and is updated in place; what is new follows its topic or epic, else goes to the chosen project, after what that project already holds. The file's own project is then not written. This covers every kind the file carries, folders and vault entries of a one-project backup included. A note not yet filed here takes the filing the file gives it, and its files follow.
- **Local pointers** (every import): the active folder, a knowledge entry's context folder (with its branch), successor and creating topic, and a contact's epic are replaced only by a value that resolves here. One exception: an entry the file says is no longer superseded loses its successor.
- **What changes** (`store/import_changes.rs`): computed inside the dry run by comparing the records before and after the merge, so the list is what the import writes.
- **The topics shown are the topics that go**: `Handover::topics` is exact. A whole epic brings its own records, never a topic the dialog did not show.

## Amendment (2026-12-24): a reset that could not be done is given up
A database still in use at the start after "Reset Acta" is tried for five seconds, then the request is deleted: the toast says that Acta could not reset and to reset again, so a later start must not erase what was written since. Reset Acta and "Restore from snapshot..." are refused while an install runs, before anything is written, as quitting then asks and may be cancelled.

## Amendment (2026-12-25): the numbers in texts follow their records

A text names records by their numbers: "unblocks T-2". A number belongs to one installation, so after an import into an Acta that had other records, `T-2` named another topic, or none.

- **In the file**, `names` gives the UUID of each record that a text names, `T-3#14` included. A handover does so for a record that was not ticked too: the number is in the text already, a UUID says nothing more than when the record was made, and without it a text handed back would lose the right number it had. Records still carry no number of their own.
- **The import** writes the number each of them has here in the texts it writes: titles, descriptions, current states, entries, notes, questions and answers, knowledge and its revisions. What is skipped is not touched, and `updated_at` does not move, so both sides still hold the same version.
- **What stays as written**: transcripts, which are what was said, code (unless it is a number alone), addresses, countdowns (`T-3 days`), the project's own numbers ("requirement R-1") and the kinds that look like a client's words (`A-4`, `F-16`, `V-2`, `P-1`). The rules are those of the client's document (`src/shared/record-names.ts`).
- **No new version**: a file without `names` imports as before, and an Acta that does not know it leaves the texts alone.
- **Accepted**: the number of a record that is not on the other side keeps the sender's. If the colleague has another record of that number, one that the sender has too, and hands the text back, it is read as that one.

## Amendment (2026-12-25): the snapshots can go with what is deleted for good
Asked by the user: at the end of a mission, nothing of a client may stay. Snapshots kept it for about five weeks, and one taken before an import until the next import.

- **Where**: a box, not ticked, in the dialog of "Delete permanently..." and "Empty trash..."; and Settings, Data, "Delete snapshots...", for what was deleted before. The app only, on the user's own press: no CLI command, no MCP tool.
- **All of them, then one**: a snapshot is a copy of the whole database, so it cannot lose one client and keep the others as they were. Acta deletes for good what was chosen, takes one new snapshot (`daily`, so it rotates like the others and counts as the day's), reads it whole, and only then deletes every other one, copies cut short included. If the new one cannot be made or read, all the others stay and the user is told: the other clients' data is never without a snapshot. What they lose is the way back to an earlier day, and the dialog says so, with the oldest date.
- **Rejected**: taking the client out of each snapshot. Each would have to be opened, brought to today's schema and purged, records that were elsewhere at the time would be missed, and a mistake would damage the only copies.
- **What the new snapshot holds**: nothing of what went. The search indexes are merged first, as they keep the words of deleted rows, and the contents of files deleted for good go at once, where one added within the hour used to wait. One that an open editor still holds waits as before.
- **What it does not reach**: backups saved as files, the data of Acta 0.7 in its own folder and an unreadable database kept aside (the dialog names all three), and traces in the free space of the disk or inside the pages of the database, which only the database's key could read.
- **After a restore**: the "before restore" snapshots go too, and they are how the trash knows that it was restored (data.md 11, request 30). The seven days of notice then depend on the gap since the last maintenance alone.
