# Files and commits

Acta shows the files and the git history of your working folders, next to the work they belong to. It only reads them: files are changed by your agent, by git, or by your own editor.

## Working folders

A working folder is where your agent works. A project usually has one. An epic or a topic can have its own, for example a git worktree for one feature.

- Page › Working folders › Add working folder… adds one.
- Page › Working folders › Switch active folder… chooses the one your agent starts in. It can use the others too.
- To change their order, drag a row in Page › Working folders › Show working folders, or use `Alt+Up` and `Alt+Down` on it.
- A page without its own folder uses its epic's, then its project's.
- A project without any gets one when your agent first starts there: `acta-projects` in your home folder, then the project's name. To use another, choose Page › Working folders › Set working folder… before.

A git worktree needs nothing: Acta recognises it by its main repository. To give a worktree to one topic, see [Attach a folder](command-line.md#attach-a-folder).

If a folder has moved, Acta says "Not found on this computer". Choose "Locate…" and show it the new place.

Tools › Open in VS Code opens the active folder in VS Code.

## Pull, fetch and branches

The Working folders menu of the page can also pull and fetch, or switch to another branch. A pull only moves the branch forward: if your branch and the remote one have diverged, Acta changes nothing and says so.

Acta never asks for a git password. If the remote asks for one, sign in with git first.

## Commits by your agent

You decide, for each folder, how far your agent may go. Use Page › Working folders › Set commit mode…:

| Mode | What the agent does |
|---|---|
| Manual | Commits and pushes only when you ask |
| Commit | Commits each finished, tested change |
| Commit and push | Then pushes, never by force. It stops if a push fails. |

Manual is the default. In the folder's settings you can also:

- allow automatic commits on the default branch, which is off at first;
- commit in your name only. Otherwise the commit message carries a `Co-Authored-By` line with the agent's name, which your colleagues see.

In the two automatic modes, Acta checks each git command of the agent before it runs, and refuses:

- a commit on the default branch, such as `main`, unless you allowed it;
- a forced push, or one that deletes a branch;
- `--no-verify`, which would skip your own git hooks.

In Commit and push, it also refuses a push to the default branch, unless you allowed commits there: that allows the push too. In Commit, an ordinary push is not automatic: the agent's own permissions decide.

In Manual, Acta does not check: the agent is told to wait for you, and its own permissions apply.

Each folder has its own mode, a worktree attached to a topic included. The checks also apply to the agent when you run it in your own terminal, in a folder attached to Acta. They do not apply to the commands you type, and only the default branch is watched, not `develop` or a release branch. They are not a protection of your repository: keep the branch rules of your git server.

<!-- only with: codex -->
### With Codex

These checks need Acta's hooks to be approved: type `/hooks` in Codex to see them. The rules are kept in Acta: nothing is written in the folder for Codex.

<!-- only with: claude -->
### Where the rules are written for Claude Code

They are in the folder's `.claude/settings.local.json`, which Acta keeps out of git.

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
