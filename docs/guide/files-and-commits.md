# Files and commits

Acta shows the files and the git history of your working folders, next to the work they belong to. It only reads them: files are changed by Claude Code, by git, or by your own editor.

## Working folders

A working folder is where Claude Code works. A project usually has one. An epic or a topic can have its own, for example a git worktree for one feature.

- Page › Working folders › Add working folder… adds one.
- Page › Working folders › Switch active folder… chooses the one Claude Code starts in. It can use the others too.
- To change their order, drag a row in Page › Working folders › Show working folders, or use `Alt+Up` and `Alt+Down` on it.
- A page without its own folder uses its epic's, then its project's.
- A project without any gets one when Claude Code first starts there: `acta-projects` in your home folder, then the project's name. To use another, choose Page › Working folders › Set working folder… before, or add one after.

If a folder has moved, Acta says "Not found on this computer". Choose "Locate…" and show it the new place.

Tools › Open in VS Code opens the active folder in VS Code.

## Pull, fetch and branches

The Working folders menu of the page can also pull and fetch, or switch to another branch. A pull only moves the branch forward: if your branch and the remote one have diverged, Acta changes nothing and says so.

Acta never asks for a git password. If the remote asks for one, sign in with git first.

## Commits by Claude Code

You decide, for each folder, how far Claude Code may go. Use Page › Working folders › Set commit mode…:

| Mode | What Claude Code does |
|---|---|
| Manual | Commits only when you ask |
| Commit | Commits each finished, tested change |
| Commit and push | Then pushes, never by force. It stops if a push fails. |

Manual is the default. In the folder's settings you can also:

- allow automatic commits on the default branch, which is off at first;
- commit in your name only, without the "Co-Authored-By" line.

These rules are written in the folder's `.claude/settings.local.json`, which Acta keeps out of git.

## The Files view

`Mod+Shift+E` shows the files of the page's folder. Files changed since the last commit are marked.

- Click a file to read it in a tab. Markdown and images are shown as such.
- `Mod+F` filters by name.
- Files ignored by git are hidden. The view's menu can show them.
- Right-click a file to open it in its own app, copy its path, or see its history.

In the reader, code is coloured, and so is what changed in a file. `Mod+G` goes to a line.

When a decision, a note or a document names a file of the folder, such as `src/webhook.ts` or `src/webhook.ts:42`, its name is a link: one click opens the file, at that line. A name that is not in the folder stays plain.

## The Commits view

`Mod+Shift+G` shows the history, with its branches. Select a commit to see its message and its files, and choose a file to see what changed.

- The first row, "Uncommitted changes", shows the work in progress.
- Filter by branch, or by message, author or hash.
- `Mod+C` copies the hash of the selected commit.
