# Backups, import, handover and reset

Your data is on this computer only. Make a backup from time to time: it is your copy if the computer is lost or broken.

## Back up

1. Use File › Back up….
2. Choose everything, or only this project.
3. Choose a passphrase of at least 8 characters. A few unrelated words make a good one.
4. Choose where to save the file.

The file ends in `.acta-backup` and is encrypted with your passphrase. Keep the passphrase somewhere safe: Acta cannot recover it.

The backup holds your projects, notes, knowledge, questions, contacts, transcripts, vault and trash. You can leave attached files out to make it smaller.

You do not depend on Acta to read it: any tool for the [age](https://age-encryption.org) format opens the file with your passphrase.

## Import

Use File › Import…, choose the file and type its passphrase. Before anything is written, Acta shows how many records will be created, updated or skipped.

An import adds to what you have. It never deletes anything, and when a record exists on both sides, the most recent version is kept.

Working folders are often in another place on another computer. Use "Locate…" on the ones that were not found.

## Hand over topics

To pass work to a colleague who uses Acta:

1. Use File › Hand over topics….
2. Tick the topics or the epics they take over.
3. Choose a passphrase and save the file.
4. Send the file, and give the passphrase another way: say it, for example.

Your colleague opens the file with File › Import…. It is a copy: nothing changes on your side. The vault, the working folders, the links of the project, the transcripts on the whole project and the trash are left out.

Before anything is written, the import shows what it will do. “Into” puts the topics in the project they came from, or in one your colleague already has. “Show what changes” lists each topic and epic, and what it gains.

You can hand the same topics over again later: your colleague’s copy is updated where it is, even if they moved it.

## Export for the client

To tell a client where a project stands, without giving them Acta:

1. Open the project, then use File › Export for the client….
2. Choose the whole project or the last 7 days, and Word or PDF.
3. Untick what the client must not read. The sheet beside the list is exactly what the file will say: read it.
4. Save the file, and send it as you like.

It has the state of the topics, the decisions, the open questions and what is left to do. Unticking a topic also takes away its decisions and its questions. The current state and the tasks of a topic start unticked, because Claude Code writes them for itself. Acta remembers what you left out for the next time. For the last 7 days, the topics that moved come first and the other open ones after them.

The numbers Acta gives your records, such as `T-12` or `R-1`, are taken out of the texts: a topic that is in the document is named by its title instead.

The vault, notes, progress, knowledge, transcripts, links and files are never in it. The file is not encrypted: anyone who has it can read it.

## Snapshots

Acta saves a snapshot of its database by itself, once per day of use, and before each import, restore and update of the database. It keeps the last 7 days, then one per week for 4 weeks.

To go back, use File › Restore from snapshot…. Acta first saves the present state, then restarts. So you can come back from that too.

Snapshots protect you from a mistake, not from a broken disk: they are on the same computer.

## The trash

Deleted things stay in the trash for 30 days. Then Acta deletes them for good. Use Go › Go to trash to see them: each row shows the days it has left.

Some things stay longer: a contact that is still named somewhere, a project that holds something deleted later, or what was due while you did not use Acta for a few days.

- `R` restores what is selected. `Space` adds a row to the selection.
- "Delete permanently…" and "Empty trash…" cannot be undone.

Snapshots taken before still hold what was deleted for good, until newer ones replace them. That takes about five weeks of use for the daily and weekly ones. A snapshot taken before an import, a restore or an update stays until later ones of the same kind replace it.

### At the end of a mission

To leave nothing of a client in Acta, delete the project, then in the trash use "Delete permanently…" and tick "Also delete the snapshots". Acta first makes a new snapshot of everything that stays, checks it, then deletes the others. Your other projects keep that one, but none of them can go back to an earlier day any more.

Already deleted the project for good? Use Settings › Data › "Delete snapshots…".

Acta cannot reach the backups you saved as files, nor what you sent to someone: delete those yourself.

## Reset Acta

Settings › Data › "Reset Acta…" erases everything: projects, notes, the vault and the snapshots. It cannot be undone.

These stay: your settings and layout, Acta's plugin for Claude Code, and the log. The voice models and the sign-ins of the chat and of the agent browser stay too, unless you tick their boxes. Your own files and your backups are not touched.

Back up first: the dialog offers it.

## From the command line

```sh
acta export my-work.acta-backup
acta import my-work.acta-backup --dry-run
acta snapshot list
```

The passphrase is asked for, and never shown. `--dry-run` says what an import would change, without writing.

## If Acta cannot open its database

The database can only be read with its key. If the key is missing, for example after a system reinstall, Acta says so and does not touch the file. Import a backup to get your work back, or start empty: the old file is kept.
