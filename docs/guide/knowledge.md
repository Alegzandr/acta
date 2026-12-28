# Knowledge

The knowledge base is what you and your agent should not have to learn twice. The agent reads it at work, and writes most of it. You check it and correct it.

## Documents and memories

- A **document** is a text to read again: a specification, an architecture, the result of a study.
- A **memory** is one fact, in a few lines: a convention, a pitfall, a preference.

To have something remembered, tell your agent: "remember that the staging server restarts at midnight". Or write it in a note, and file the note with it.

To add a document you already have, use File › New document from file…. It takes a `.md` or `.txt` file: check the text, say in one line what it is, and save. For a Word or a PDF file, put it in the project's folder and ask your agent to make a document of it.

## Levels

Each document or memory belongs to a project, an epic or a topic. It applies to everything below it: a memory of the project is known in all its topics, and a memory of a topic stays there.

If something is filed too narrowly, move it up with "Move to…" in its menu.

## Read and search

- Knowledge, under the project in the left sidebar, or `Mod+L`, opens the project's knowledge base. Filter it by level, kind or author, or search in the text.
- `Mod+D` opens a document or a memory by its title.
- Page › Save as file… saves a copy. That file is not encrypted.

## Edit

Open a document and choose "Edit". `Mod+Enter` saves, and `Esc` leaves the editor. `Mod+Shift+M` switches between formatted text and the Markdown source.

If your agent changed another section while you were writing, both changes are kept.

## History

Every change keeps the version before it. "History", at the top of the entry, lists the versions, with who wrote each one and what changed. You can bring an old one back.

## What needs checking

A memory can become false. Acta marks the ones to check, and says why:

- a file it relies on has changed or is gone;
- its branch was merged or no longer exists;
- its topic is done;
- nobody has checked it for 90 days;
- it may contradict another memory, or repeat it.

On the knowledge page, Page › Review memories written by your agent lists what it wrote. Open any memory, flagged or not. These actions are on its page:

| Action | When |
|---|---|
| Mark as still true | You checked it, and it holds. Key: `V`. |
| Edit | It is almost right. |
| Mark as no longer true | It no longer holds, or never did. Your agent stops using it. |
| Merge into… | Another memory says the same thing. |

A memory that is no longer true is kept, out of the way. "Make live again" brings it back.

A session already open may still have the old fact in its conversation: tell it, or open a new conversation with the `+` of the terminal. Restarting the page's first session keeps its conversation.

Your agent follows the same marks: it treats a memory to check as a lead, not as a fact.
