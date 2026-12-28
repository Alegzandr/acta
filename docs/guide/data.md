# Backups, import, handover

Your data is on this computer only. Make a backup from time to time: it is your copy if the computer is lost or broken.

## Which file for what

| You want to | Use |
|---|---|
| Keep a copy, in case the computer breaks | [Back up](#back-up) |
| Change computers | [Move to another computer](#move-to-another-computer) |
| Pass topics to a colleague who has Acta | [Hand over topics](#hand-over-topics) |
| Tell a client where things stand | [Export for the client](clients.md#export-for-the-client) |
| Get back something you deleted, up to 30 days later | [The trash](#the-trash) |
| Put **everything** back as it was on an earlier day | [Snapshots](#snapshots) |

## Back up

1. If you use the vault, unlock it first, with Tools › Unlock vault: the backup's passphrase is then enough to open everything on another computer.
2. Use File › Back up…, and choose everything or only this project.
3. Choose a passphrase of at least 8 characters. A few unrelated words make a good one.
4. Save the file, on another disk or in your cloud storage: a copy on the same computer does not protect you from much. The passphrase is then all that protects it, vault included, so make it long. For a colleague, do not send a backup, which holds everything: [hand over topics](#hand-over-topics).

The file ends in `.acta-backup` and is encrypted with your passphrase. Keep the passphrase somewhere safe: Acta cannot recover it.

**How often?** Acta does not do it for you. Once a week suits most people. You can [do it on a schedule](command-line.md#back-up-on-a-schedule).

| In the backup | Not in it |
|---|---|
| Projects, epics, topics and their timelines | Your settings and layout |
| Notes, questions, contacts, links | Messages to send |
| Knowledge, transcripts, attached files | Your agent's own conversations |
| The vault, still sealed | Sign-ins of the chat and the browser, extensions |
| The trash | Dictation models, snapshots |
| | **Your working folders**, those in `acta-projects` included: copy them yourself |

You can leave attached files out to make it smaller. You do not depend on Acta to read it: any tool for the [age](https://age-encryption.org) format opens the file with your passphrase.

## Import

Use File › Import…, choose the file and type its passphrase. Before anything is written, Acta shows how many records will be created, updated or skipped.

An import adds to what you have. It never deletes anything, and when a record exists on both sides, the most recent version is kept. Acta makes a snapshot just before, in case you want to go back.

Passwords have their own import, [from another password manager](vault.md#from-another-password-manager).

## Move to another computer

It works the same from Windows to a Mac, or to Linux.

On the old computer:

1. Unlock the vault, if you have one.
2. Use File › Back up… and choose everything.
3. Copy the file to the new computer.

On the new one:

1. [Install Acta](getting-started.md#install), get your agent ready and sign in to it.
2. On the first screen, choose "Import a backup…", or use File › Import…. Choose the file and type its passphrase. If you have a vault, Acta asks how it will open here: Windows Hello, or a master password on macOS and Linux. Keep the recovery key you have, unless Acta shows you a new one.
3. Copy your working folders yourself, those in `acta-projects` included, or clone them again. Acta says which ones it did not find: choose "Locate…" and show it each one.
4. Use Tools › Set up your agent, as on the first day.
5. Turn on your agent's access again on the vault entries it uses. An import always turns it off.
6. Set your preferences, the commit modes of your folders, the browser's sign-ins and its extensions again.

Check that everything is there before you erase the old computer. Afterwards, work on one of the two only: Acta does not synchronise them.

## Hand over topics

To pass work to a colleague who uses Acta:

1. Use File › Hand over topics….
2. Tick the topics or the epics they take over.
3. Choose a passphrase and save the file.
4. Send the file, and give the passphrase another way: say it, for example.

Your colleague opens the file with File › Import…. It is a copy: nothing changes on your side.

| In the file | Left out |
|---|---|
| The project's name, description and due date, and the description and current state of the epics around these topics | |
| The topics, with their status, dates, tasks and timeline | The vault |
| Their questions, and the notes filed on them | Working folders and the project's links |
| Their transcripts and attached files | Transcripts on the whole project |
| The knowledge written on them, or that cites them | Your other topics, and the rest of the project's knowledge |
| The contacts they name, with their details | The trash, your name and job title |

An epic taken as a whole also brings its own notes, questions, knowledge and files. Before you send, read the topics with their files and transcripts, the project's description, and what you wrote on these contacts, such as the tone to use: your colleague will see it all. If they need the rules of the project, move those documents or memories to the epic first. To get their changes back, they hand the topics over to you in the same way. If you both edited the same text, the later version replaces the other, so agree on who works on what.

In the import, “Into” puts the topics in the project they came from, or in one your colleague already has. You can hand the same topics over again later: your colleague’s copy is updated where it is, even if they moved it.

## Snapshots

Acta saves a snapshot of its database by itself, once per day of use, and before each import, restore and update of the database. It keeps the last 7 days, then one per week for 4 weeks.

To go back, use File › Restore from snapshot…. Acta first saves the present state, then restarts.

> [!WARNING]
> A snapshot replaces **everything**, in all your projects: what you did since that day is no longer there. If you only lost one thing, look in [the trash](#the-trash) first. One topic alone cannot go back: correct it by hand. To come back from a restore, restore the snapshot Acta made just before it.

Snapshots protect you from a mistake, not from a broken disk: they are on the same computer.

## The trash

Deleted things stay in the trash for 30 days. Then Acta deletes them for good. See them in Trash, at the bottom of the left sidebar: each row shows the days it has left.

- Select a row and choose "Restore", or press `R`. `Space` adds a row to the selection. An epic comes back with its topics.
- "Delete permanently…" and "Empty trash…" cannot be undone.

Some things stay longer: a contact that is still named somewhere, a project that holds something deleted later, or what was due while you did not use Acta for a few days.

Snapshots still hold what was deleted for good, for about five weeks of use. The ones made before an import, a restore or an update stay until later ones of the same kind replace them. To remove a client's data at once, see [At the end of a mission](clients.md#at-the-end-of-a-mission).

## Reset Acta

Settings › Data › "Reset Acta…" erases your data: projects, notes, the vault and the snapshots. It cannot be undone. Back up first: the dialog offers it.

These stay: your settings and layout, Acta's plugin for your agent, and the log. The voice models and the sign-ins of the chat and of the agent browser stay too, unless you tick their boxes. Your own files, your backups and the data of Acta 0.7 are not touched.

## If Acta cannot open its database

The database can only be read with its key. If the key is missing, for example after a system reinstall, Acta says so and does not touch the file. Import a backup to get your work back, or start empty: the old file is kept.
