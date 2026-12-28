# Projects, epics and topics

A **project** is what you work on: a client, a product, a study. A **topic** is one piece of work with a beginning and an end. An **epic** groups the topics of a larger area. Epics are optional: a topic can sit directly in its project.

Each epic and topic has a short id, such as `E-2` or `T-42`. You and your agent can use it to name the record.

## A topic's page

- **Current state** says what is true now and what comes next, in a few lines. Your agent rewrites it as it works. This is the first thing to read when you come back.
- **Description** says what the topic is about.
- **Questions** are what you are waiting to hear from someone. See [Questions and contacts](people.md).
- **Knowledge** lists the documents and memories that apply here. See [Knowledge](knowledge.md).
- **Timeline** is what happened, newest first. Each line is an **entry**: progress, a decision or a discussion. Show only the decisions to see what was settled, and why.

You can correct anything your agent wrote. Right-click an entry to edit it, change its type or delete it. Click the pencil of the current state or the description to rewrite them. To add something of your own, write a note and [file it on the topic](notes.md#file-by-hand).

## Create, rename, delete

- New topic: File › New topic, or `Mod+T`. It goes in the current epic.
- New epic and new project: the File menu.
- Rename: `F2`.
- Delete: Edit › Delete, or `Delete` in the left sidebar.

There is no confirmation, because you can take it back: `Mod+Z` undoes the last action, and deleted things stay 30 days in [the trash](data.md#the-trash).

## Status

| Status | Meaning |
|---|---|
| Draft | Written down, not yet thought through |
| Planned | Ready to start |
| Active | Being worked on |
| Blocked | Cannot move until something changes |
| Done | Finished |
| Dropped | Will not be done |

Click the status under the title of a topic, or press `S`, then `1` to `6`. Your agent also changes the status when the work changes.

## Priority

When some topics matter more than others, give them a priority: **Critical**, **High**, **Medium** or **Low**. It can also say how serious a finding is. Use Page › Set priority and choose one, or press `P`, then `1` to `4`, or `5` for none.

Click "Priority" at the top of a project's table to put the most pressing topics first. Your agent sees the priority too, and sets it when you ask.

## Due dates

Use Page › Set due date…, or press `D`, on a project, an epic or a topic. It is a deadline: choose the day in the calendar, or type it:

- `fri`, `tomorrow`, `next week`
- `in 3d`
- `15/12` or `2026-12-15`

Close and overdue dates show in the left sidebar and in the project's table.

## My week

"My week", at the bottom of the left sidebar, puts all your projects in one list: what is late, unanswered questions included, what is due in the next 7 days, and the other answers you are waiting for.

Click a row to open it, or a question to edit it. Right-click for the rest: change the status or the date, mark a question answered.

## The Overview

The page of a project or an epic opens with its Overview. It shows only what needs you:

- blocked and overdue topics;
- active topics with no activity for 7 days;
- questions past their answer date;
- notes that have been in the inbox for a week;
- what was done, decided and created in the last 7 days.

Back after a few weeks? Read what is blocked and late here, then the current state of each active topic. Each line of the Overview is a link that filters the table of topics below. When there is nothing to do, it says "Nothing needs attention."

## Find something

`Mod+K`, or the search field in the title bar, searches everything: topics, epics, documents, and the text of notes and entries. `Mod+P` searches topics only.

## The tree

The left sidebar shows your projects as a tree, with their epics and topics. Each project also has its Inbox and its Knowledge.

- Click a row to open it. Right-click it, or press `Shift+F10`, for its menu.
- Drag a row to reorder it, or drop a topic on an epic to move it there.
- Done and dropped topics are folded away under a line such as "12 closed".
- A small dot on a row means that your agent changed something there since you last looked.

From the keyboard:

- `Up` and `Down` move, `Left` and `Right` fold and unfold, `Alt+Up` and `Alt+Down` reorder.
- `Space` shows the page and keeps the keyboard in the tree. `Mod+Enter` opens it in a new tab.
- Type the first letters of a title to jump to it. A few letters are shortcuts instead: `S`, `P`, `M`, `D`, `E`, `J` and `K`.

## Links

A project page keeps the addresses you go to all day, such as a client's environments, boards or files. They are under the title: one click opens the link in your browser.

- Add one with "Link" under the title, the `+` after the links, or Page › Add link…. Without a name, a link takes the name of its site.
- Hover a link to read its address. Right-click it to copy the address, edit it, move it or delete it.
- From any page, `Mod+K` and the first letters of its name open it.

Only web addresses are accepted, without a password in them: keep passwords in the [vault](vault.md). Your agent can read the links of a project, not change them.

## Report to

When you must tell someone about a topic or an epic, set the person with Page › Set Report to…, or press `R`. Once the work is done, the page reminds you that it is not reported yet. Use Page › Mark reported when it is.
