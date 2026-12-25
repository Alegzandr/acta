# Projects, epics and topics

Acta has three levels. A **project** is a folder you work on. A **topic** is one piece of work with a beginning and an end: a feature, a bug, a study. An **epic** groups the topics of a larger area. Epics are optional: a topic can sit directly in its project.

Each epic and topic has a short id, such as `E-2` or `T-42`. You and Claude Code can use it to name the record.

## The tree

The left sidebar shows your projects, with their epics and topics. Each project also has its Inbox and its Knowledge.

- Click a row to open it. `Mod+Enter` opens it in a new tab.
- `Up` and `Down` move, `Left` and `Right` fold and unfold. `Space` shows the page and keeps the keyboard in the tree.
- Type the first letters of a title to jump to it. A few letters are shortcuts instead: `S`, `P`, `M`, `D`, `E`, `J` and `K`.
- Drag a row to reorder it, or drop a topic on an epic to move it there. `Alt+Up` and `Alt+Down` do the same from the keyboard.
- Right-click a row, or press `Shift+F10`, for its menu.

Done and dropped topics are folded away under a line such as "12 closed".

A small dot on a row means that Claude Code changed something there since you last looked.

## Create, rename, delete

- New topic: `Mod+T`. It goes in the current epic.
- New epic and new project: the File menu.
- Rename: `F2`.
- Delete: `Delete` in the tree, or Edit › Delete.

There is no confirmation, because you can take it back: `Mod+Z` undoes the last action, and deleted things stay in the trash for 30 days, then are deleted for good. See [The trash](data.md#the-trash).

## Status

| Status | Meaning |
|---|---|
| Draft | Written down, not yet thought through |
| Planned | Ready to start |
| Active | Being worked on |
| Blocked | Cannot move until something changes |
| Done | Finished |
| Dropped | Will not be done |

Press `S` on a topic, then `1` to `6`. Claude Code also changes the status when the work changes.

## Priority

When some topics matter more than others, give them a priority: **Critical**, **High**, **Medium** or **Low**. It can also say how serious a finding is. Press `P` on a topic, then `1` to `4`, or `5` for none.

The topic shows it under its title, in the project's table and in My week. Click "Priority" at the top of the table to put the most pressing topics first. Claude Code sees it too, and sets it when you ask.

## A topic's page

- **Current state** says what is true now and what comes next, in a few lines. Claude Code rewrites it as it works. This is the first thing to read when you come back.
- **Description** says what the topic is about.
- **Questions** are what you are waiting to hear from someone. See [Questions and contacts](people.md).
- **Knowledge** lists the documents and memories that apply here. See [Knowledge](knowledge.md).
- **Timeline** is what happened: progress, decisions and discussions, newest first. Show only the decisions to see what was settled, and why.

You can correct anything Claude Code wrote: edit the state or an entry, change an entry's type, or delete it. To add something of your own, write a note and file it on the topic. See [Notes and the inbox](notes.md).

## Links

A project page keeps the addresses you go to all day, such as the environments of a client, its boards or its files. They are under the title: one click opens the link in your browser.

- Add one: "Link" under the title, the `+` after the links, or Page › Add link…. Without a name, a link takes the name of its site.
- Hover a link to read its address. Right-click it, or press `Shift+F10`, to copy the address, edit it, move it or delete it. `F2` and `Delete` work too.
- From any page, `Mod+K` and the first letters of its name open it. Add the first letters of the project when several have the same name.

Only web addresses (`http` and `https`) are accepted, without a password in them: keep passwords in the [vault](vault.md). Claude Code can read the links of a project, not change them. They are in the backups of the project, not in what you hand over to a colleague.

## Due dates

A project, an epic or a topic can have a due date. Press `D`, or use Page › Set due date…. You can type the date:

- `fri`, `tomorrow`, `next week`
- `in 3d`
- `15/12` or `2026-12-15`

Close and overdue dates show in the tree and in the project's table.

## My week

"My week", at the bottom of the sidebar, puts all your projects in one list:

- what is late;
- what is due in the next 7 days;
- the other answers you are waiting for.

Projects, epics and topics are there by their due date, questions by the date you expect an answer. Click a row to open it, or a question to edit it. Right-click for the rest: change the status or the date, mark a question answered.

## Report to

When you must tell someone about a topic or an epic, set the person with Page › Set Report to…, or press `R`. Once the work is done, the page reminds you that it is not reported yet. Use Page › Mark reported when it is.

## The Overview

The page of a project or an epic opens with its Overview. It shows only what needs you:

- blocked and overdue topics;
- active topics with no activity for 7 days;
- questions past their answer date;
- notes that have been in the inbox for a week;
- what was done, decided and created in the last 7 days.

Each line is a link that filters the table of topics below. When there is nothing to do, it says "Nothing needs attention."

## Find something

`Mod+K` searches everything: topics, epics, documents, and the text of notes and entries. `Mod+P` searches topics only.
