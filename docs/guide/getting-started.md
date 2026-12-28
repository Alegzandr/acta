# Getting started

Acta keeps track of your projects, and gives your AI agent a memory of them. You write notes and make decisions. The agent files the notes, logs what it does and keeps each topic up to date.

## Acta in one minute

A client calls: the export is broken, and Marie must say whether the data may leave Europe.

1. You write that in a note, in one line.
2. Your agent files it: a topic for the bug, a question for Marie. It asks you before it writes.
3. You start the agent on the topic. It already knows the context, and logs what it finds and what you decide.
4. A week later, the topic's page says where things stand, and Marie's late answer is at the top of the project.

Six words are enough to read the rest of this guide:

| Word | What it is |
|---|---|
| Project | A client, a product or a study. It usually has a folder on your computer, but can do without. |
| Topic | One piece of work with a beginning and an end. |
| Epic | A group of topics, for a larger area. Optional. |
| Note | Whatever you jot down. It waits in the project's inbox until it is filed. |
| Entry | One line in a topic's timeline: progress, a decision or a discussion. |
| Question | What you are waiting to hear, from whom, and by when. |

## What you need

- Windows 10 or 11, macOS 13.5 or later, or Linux (x86_64).
- A coding agent, with your own subscription to it. One is enough: the first screen asks which one you use.

A **coding agent** is an AI assistant that works on your computer: it reads the files of a folder, writes others and runs commands, and asks you first. It was made for developers, but it files notes, reads meetings and writes documents just as well. The chat of the same brand, in your browser, is not enough: it cannot reach Acta. Acta installs the agent for you.

Acta itself needs no account and is free.

Menus and buttons carry the name of the agent you use. This guide says "your agent" in its place.

<!-- only with: codex gemini -->
### Which agent, with which subscription

| Agent | You sign in with | Program Acta installs |
|---|---|---|
| Claude Code | A paid Claude plan: Pro, Max, Ultra, Team or Enterprise. The free one is not enough | Claude Code |
| Codex | Your ChatGPT account. A paid plan allows more: see [what each one includes](https://learn.chatgpt.com/docs/pricing.md) | Codex CLI |
| Gemini | Your Google account. A free personal one is enough | Antigravity CLI, Google's program for working with Gemini on a computer |

They do the same work in Acta. For the few differences, see [Claude Code, Codex and Gemini](agent.md#claude-code-codex-and-gemini).

## Install

Acta installs for you only, without administrator rights, and opens when it is done.

**On Windows**, open the Start menu, type `powershell` and press `Enter`. Paste this line and press `Enter`:

```powershell
irm https://github.com/Alegzandr/acta/releases/latest/download/install.ps1 | iex
```

**On macOS**, press `Cmd+Space`, type `terminal` and press `Enter`. On Linux, open a terminal. Paste this line and press `Enter`:

```sh
curl -fsSL https://github.com/Alegzandr/acta/releases/latest/download/install.sh | sh
```

Prefer to download a file, or did a warning appear? The [install page](https://acta.alegzandr.com/install/) has both.

## Your first project

On the first start, say which agent you use beside "Your agent". Then:

- **You work in a folder**: choose "Choose a folder" and pick it. The project takes its name, and you can rename it later. Acta changes nothing in your files.
- **You have no folder**, for a study or a client's questions: choose "Without a folder…" and type a name. If your agent needs a folder later, Acta makes one in `acta-projects`, in your home folder (on Windows, `C:\Users\your name`).

To add another project, use File › New project… or the `+` beside "Projects". If you work for several clients, make [one project for each](clients.md).

## Get your agent ready

While something is missing, the first screen shows "Ready for your agent". Settings › Your agent always shows it. It checks four things:

| Row | Needed for |
|---|---|
| Your agent | Everything it does. Required. |
| Signed in | The same. The button opens the agent in Acta's terminal, and your browser for the sign-in. Once is enough. |
| Git | Keeping the history of code. Recommended for developers. |
| GitHub CLI | Pull requests and issues on GitHub. Optional. |

Each missing tool has a button to install it, or to open its download page. Acta shows the exact command first, and runs nothing without your click.

## Connect Acta to your agent

Use Tools › Set up your agent. Acta shows what will change and asks you to confirm. From then on the agent can read and write in Acta. If the agent asks once whether you trust Acta's hooks, say yes: they are what tells it about your topic when it starts, and what checks its commits.

You can take it all back with "Remove from your agent", in Settings › Your agent. Your projects stay. The detail of what changes is in [What setup changes](agent.md#what-setup-changes).

## First steps

1. Choose "Capture a note" at the top of the left sidebar, or press `Mod+N`. Write an idea, a bug or a request, and choose "Add". The note goes to the inbox.
2. Open the project's Inbox in the left sidebar and choose "File with your agent". It proposes topics for your notes, in the terminal that opens. Say yes, or say what to change.
3. Open a topic and choose "Start your agent", at the top of its page. It already knows the topic, so tell it what you want in plain words. For example:

> Read the topic, then ask me what you need to know before you start.

> Compare the three suppliers in this folder and write the result in a Word file, `suppliers.docx`.

As it works, your agent writes its progress and decisions on the topic. When you come back, the topic's page says where things stand. The files it makes are in the project's folder: Page › Working folders shows where.

Your data is on this computer only: once you have started, [make a backup](data.md#back-up) from time to time.

## Updates

Acta looks for a new version each time it starts, installs it and restarts by itself. If the download is slow, Acta opens at once and the update is installed at a later start. Help › Release notes says what changed.

## Next

- [Projects, epics and topics](records.md): what each page shows
- [Notes and the inbox](notes.md): write now, sort later
- [Working with your agent](agent.md): sessions, commands, what it reads and writes
- [Problems and questions](help.md): when something is not where you expect it
