# Getting started

Acta keeps track of your projects, and gives your coding agent a memory of them. You write notes and make decisions. The agent files the notes, logs what it does and keeps the state of each topic up to date.

## What you need

- Windows 10 or 11, macOS 13.5 or later, or Linux (x86_64).
- A coding agent, with your own subscription to it. One is enough: the first screen asks which one you use. Menus and buttons then carry its name, where this guide says "your agent".

You need no account for Acta itself.

## Install

Acta installs for you only, without administrator rights, and opens when it is done.

On Windows, in PowerShell:

```powershell
irm https://github.com/Alegzandr/acta/releases/latest/download/install.ps1 | iex
```

On macOS and Linux, in a terminal:

```sh
curl -fsSL https://github.com/Alegzandr/acta/releases/latest/download/install.sh | sh
```

Acta's builds are not signed. If you download a file with a browser instead, Windows or macOS may warn you before the first start. The [install page](https://github.com/Alegzandr/acta/blob/main/docs/install.md) says what to do.

## Your first project

A project is a folder you work on with your agent. On the first start, say which agent you use beside "Your agent", then choose "Choose a folder" and pick it. The project takes the folder's name; you can rename it later. Acta changes nothing in your files.

To add another project, use File › New project… or the `+` beside "Projects", then "Choose a folder". A project without a folder only needs a name: type it there. `Mod+O` switches between projects.

A project can also have several folders, and an epic or a topic can have its own. See [Working folders](files-and-commits.md#working-folders).

## Get your agent ready

While something is missing, the first screen shows "Ready for your agent". Settings › Your agent always shows it. It checks four things:

| Row | Needed for |
|---|---|
| Your agent | Everything it does. Required. |
| Signed in | The same. You sign in once, with your own subscription, in Acta's terminal. |
| Git | Commits and branches. Recommended. |
| GitHub CLI | Pull requests and issues on GitHub. Optional. |

Each missing tool has a button to install it. Acta shows the exact command first, and runs nothing without your click.

## Connect Acta to your agent

Use Tools › Set up your agent. Acta shows what will change, and asks you to confirm. Setup adds Acta's plugin to the agent: its tools, its skills and its hooks.

To undo all of it, open Settings › Your agent and choose "Remove from your agent". Your projects stay in Acta.

<!-- only with: claude -->
### What setup changes in Claude Code

In `~/.claude/settings.json`, setup adds:

- three permissions, so that Claude Code can use Acta's tools, the agent browser and the vault's tools without asking each time;
- rules that keep Claude Code's file tools from reading or changing Acta's own data files;
- Acta's status line.

If you already have a status line, it still shows first. Setup also turns off Claude Code's own memory in the open project's folders, so that what it learns is kept in Acta, where you can read it.

You can do the same from a terminal, with `acta setup` and `acta setup --remove`.

<!-- only with: codex gemini -->
### What setup changes in Codex and Gemini

Setup installs Acta's plugin there, and nothing else. Codex asks once whether you trust its hooks: accept them. From a terminal, name the agent: `acta setup --for codex`, and `acta setup --remove --for codex` to undo it. For Gemini, write `gemini` instead.

## First steps

1. Press `Mod+N` and write a note: an idea, a bug, a request. `Mod+Enter` saves it in the inbox.
2. Open the inbox with `Mod+I` and choose "File with your agent". It proposes topics for your notes, and waits for your yes.
3. Open a topic and start your agent on it, with Tools › Start your agent here. It starts in the project's folder and already knows the topic.

As it works, your agent writes its progress and decisions on the topic. When you come back, the topic's page says where things stand.

## Updates

Acta looks for a new version each time it starts, installs it and restarts by itself. If the download is slow, Acta opens at once and the update is installed at a later start. Help › Release notes says what changed.

<!-- only with: claude -->
### Updates of Claude Code

Acta also updates Claude Code each time it starts, in the background. A session that is already open keeps its version until you restart it. If you installed Claude Code with winget or Homebrew, Acta waits until no session is open. To choose the moment yourself, turn off "Update Claude Code when Acta starts" in Settings › Claude Code. Acta also leaves it alone when `DISABLE_AUTOUPDATER` is set in Claude Code's own settings.

When a conversation continues, it moves to the current version of its model: one that ran on an earlier Opus goes on with the latest. To stay on one version, name it in the session with `/model`, such as `/model claude-opus-5-5`. Claude Code then uses it for new conversations too, until you choose another.

## Next

- [Projects, epics and topics](records.md)
- [Notes and the inbox](notes.md)
- [Working with your agent](agent.md)
