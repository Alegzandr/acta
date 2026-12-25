# Notes and the inbox

A note is anything you want to get out of your head: an idea, a bug, something a client said. You write notes; Claude Code turns them into topics, entries and answers. You never have to decide where a thought belongs before writing it.

## Capture a note

Press `Mod+N` anywhere in Acta. Write, then `Mod+Enter` to save. The note goes to the inbox of the current project, and you are back where you were.

`Esc` closes the window and keeps your draft for next time.

From a terminal, `Mod+N` belongs to the shell on Windows and Linux. Press `Mod+Shift+K` and choose "Capture a note".

## What a note can hold

- **Formatted text.** Type Markdown, or use the shortcuts: `Mod+B` for bold, `Mod+I` for italic, `Mod+Shift+8` for a list. The right-click menu has the others.
- **The `/` menu.** Type `/` at the start of a line or after a space, then choose a heading, a list, a quote, a code block, a table or a divider.
- **Tasks.** Click the box of a task to tick it, without opening the editor. `Mod+Z` undoes it.
- **Files.** Paste them, drop them, or press `Mod+Shift+A`. A screenshot on the clipboard pastes as an image. A file can weigh up to 25 MB, and a note holds up to 20 files.
- **Your voice.** Press `Mod+Shift+Space` to dictate. See [Dictation](transcripts-and-voice.md#dictation).
- **A person to report to.** Press `Tab` after the text. The topic made from the note keeps the person.

## The inbox

`Mod+I` opens the project's inbox. Notes to file are under "Open", and the others under "Filed".

### File with Claude Code

Choose "File with Claude Code". Claude Code reads the open notes, groups the ones about the same thing, and shows its plan in the terminal. For each group it proposes one of these:

- a new topic, or a new epic;
- an entry on a topic that exists;
- the answer to a question;
- nothing, for a duplicate.

Answer in the terminal: say yes, or say what to change. Nothing is written before you agree.

### File by hand

Each note has two actions:

- **Make topic** creates a topic from the note, in one click. The first line becomes the title. You stay in the inbox: choose Open in the message to go to the topic.
- **File…** lets you choose where it goes: a new topic or epic, an entry on a topic, or a question.

### Change your mind

A filed note links to where it went, and says who filed it. You can put it back in the inbox at any time. `Mod+Z` also works.

## Work with attached files

Click a file to view it. Its menu can also save it, or open it in another app.

While a file is open in another app, Acta keeps a decrypted copy of it on your disk. Your changes are saved back into Acta each time you save. The copy is deleted when you choose Done in Acta, or when you quit Acta. On Windows, it is also deleted once Acta sees that the other app has closed the file. If Acta stops unexpectedly, the copy is dealt with at the next start.

Each save from another app keeps what the file was before. To see it again, use Open an earlier version in the file's menu. It opens as a copy you can only read.

A copy that could not be saved back is kept, so that you lose nothing. The status bar shows it. Acta does not open files that would run as programs.

Claude Code can read the files of a note or an entry. It cannot add, move or remove them.
