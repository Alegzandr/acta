# Working with your agent

Acta runs your agent in its own terminal and tells it what it needs to know about your work. In return, the agent keeps Acta up to date. To install it, see [Get your agent ready](getting-started.md#get-your-agent-ready).

## Start a session

Open a project, an epic or a topic, then choose "Start your agent" at the top of its page. The terminal opens, and the agent receives a short **briefing**: the topic, its state, its last decisions, its open questions and the knowledge that applies. Type what you want, in your own words.

A session belongs to the page you started it from. Go to another page, and the terminal shows that page's sessions. The first ones keep running. A page can have up to four.

- View › Terminal, or ``Ctrl+` ``, shows and hides the terminal.
- `Ctrl+PageDown` and `Ctrl+PageUp` move between the sessions of the page.
- Tools › Restart your agent starts the session again. The page's first session goes on with its conversation, the others start a new one.
- While a session is open, the `+` of the terminal opens another, with a new conversation.

When Acta starts again, the sessions that were running continue their conversation. To start fresh each time instead, turn off "Continue the last conversation of each page" in Settings › Your agent.

For work that belongs to no project, use Tools › New session of your agent (no project). To use your agent in your own terminal, see [Attach a folder](command-line.md#attach-a-folder).

## Ask

Most of the time, just say it:

- "log this decision: we keep the old address until March"
- "add a question for Marie: who signs the contract?"
- "remember that we use tabs here"
- "what is still blocked in this project?"

## Commands for the session

These do a longer job in one go. This is how Claude Code writes them:

| Command | What it does |
|---|---|
| `/acta:init` | Fills Acta from this folder and your notes, after your yes. An unlinked folder gets its project |
| `/acta:triage` | Files the notes of the inbox, after your yes |
| `/acta:transcript` | Turns a [meeting transcript](transcripts-and-voice.md) into decisions, questions and topics |
| `/acta:message` | Writes an e-mail or a Teams message, which you read in Acta and [open in Outlook or Teams](people.md#write-to-someone) |
| `/acta:wrap` | Logs what was done, updates the state, and tells you what was written |

<!-- only with: codex gemini -->
### In Codex and Gemini

| Agent | How to run them |
|---|---|
| Codex | Type `$` instead of `/`: `$acta:triage`, `$acta:wrap`, and so on. |
| Gemini | Ask in words: "use the triage skill of the acta plugin". The names are the same: init, triage, transcript, message, wrap. |

## What your agent reads

It gets the briefing of the page it was started on, and can look up the rest **of the same project**: topics, timelines, documents, questions and attached files. Acta's tools give it nothing from your other projects, except the contacts and the vault entries you set to "all projects".

It also sees your name and job title, from Settings › Profile. What it reads goes to its provider: see [What leaves this computer](privacy.md#what-leaves-this-computer).

## What your agent writes

- Entries in the timeline: progress, decisions and discussions.
- The current state and the status of a topic.
- Topics, epics and questions.
- Memories and documents in the [knowledge base](knowledge.md).

All of it carries the agent's name, and you can edit, undo or delete it. Filing notes and filling a project wait for your yes. The rest is written as the work goes, so that you do not have to approve each line.

Some things are yours only: emptying the trash, backups, importing, and commit rules.

## Fill a project in one go

On an empty project with a working folder, choose “Fill from this folder”. Your agent reads the folder, and the notes or exports you point it to, then shows an outline: epics, topics, questions, contacts and knowledge. Nothing is written until you say yes.

Run it again later, with `init` from the commands above, and it updates what it wrote. What you changed in Acta stays as you had it.

Go › Go to imports lists what was written this way. “Undo import…” sends it to the trash and puts back the values it had changed. Only the newest one of a project can be undone.

## Follow your sessions

View › Your agent's sessions lists every session that runs in a linked folder, in Acta or elsewhere. Each one is working, waiting for you, or idle. From there you can open its page, show its terminal or end it.

On Windows, Acta can also flash in the taskbar when a session waits for you. The setting is in Settings › Your agent.

## Plan usage

The status bar can show how much of your plan is used, over 5 hours and over 7 days. The numbers come from your agent, after the first answer of a session. With Claude Code, this needs a Pro, Max or Ultra plan.

## What setup changes

<!-- only with: claude -->
### What setup changes in Claude Code

Setup adds Acta's plugin: its tools, its skills and its hooks. In `~/.claude/settings.json`, it also adds:

- three permissions, so that Claude Code can use Acta's tools, the agent browser and the vault's tools without asking each time;
- rules that keep Claude Code's file tools from reading or changing Acta's own data files;
- Acta's status line. If you already have one, it still shows first.

Setup also turns off Claude Code's own memory in the open project's folders, so that what it learns is kept in Acta, where you can read it.

<!-- only with: codex gemini -->
### What setup changes in Codex and Gemini

Setup installs Acta's plugin with the agent's own command, and nothing else: it does not edit your settings files. The plugin's files are in [Acta's data folder](privacy.md#what-is-on-this-computer).

Codex asks once whether you trust Acta's hooks: accept them. Hooks are what lets Acta brief it at the start, see when it waits for you, and check its [commits](files-and-commits.md#commits-by-your-agent): without them, none of this works, and a folder set to commit by itself is not checked. If you refused, type `/hooks` in Codex and approve those of Acta.

### Take it back

Choose "Remove from your agent" in Settings › Your agent. Your projects stay in Acta. The same can be done [from a terminal](command-line.md#set-up-your-agent).

<!-- only with: claude -->
## Updates of Claude Code

Acta also updates Claude Code each time it starts, in the background. An open session keeps its version until you restart it. If you installed Claude Code with winget or Homebrew, Acta waits until no session is open. To choose the moment yourself, turn off "Update Claude Code when Acta starts" in Settings › Claude Code. Acta also leaves it alone when `DISABLE_AUTOUPDATER` is set in Claude Code's own settings.

When a conversation continues, it moves to the current version of its model: one that ran on an earlier Opus goes on with the latest. To stay on one version, name it in the session with `/model`, such as `/model claude-opus-5-5`. Claude Code then uses it for new conversations too, until you choose another.

<!-- only with: codex gemini -->
## Claude Code, Codex and Gemini

One agent is enough. Choose it on the first start, or later in Settings › Your agent › Other agents. Acta does not show those you have not chosen. To change, add the other one, then choose “Turn off” beside the first: its sessions close, Acta's plugin is removed from it, and what it wrote stays.

What differs from one to the other:

| | Claude Code | Codex | Gemini |
|---|---|---|---|
| Commands | `/acta:triage` | `$acta:triage` | In words |
| Acta sees when it waits for you | Yes | Yes, once its hooks are approved | No, it shows as working |
| Plan usage in the status bar | Yes | Yes | No |
| Chat | In Acta | In Acta | In your own browser |
| [Commit rules](files-and-commits.md#commits-by-your-agent) | Yes | Yes, once its hooks are approved | Yes |

With several agents on:

- “Starts by default” chooses the one that the buttons start. The `+` of the terminal starts any of them.
- They share everything in Acta. Start another one on the same topic, and it is briefed with what the first one wrote.

### Have changes reviewed by Codex

With Codex on, alone or not, Tools › Review uncommitted changes with Codex has it read what is not committed yet in the page's folder. It says what it found in the terminal, and changes nothing.
