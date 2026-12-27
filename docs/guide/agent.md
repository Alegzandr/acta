# Working with your agent

Acta runs your coding agent in its own terminal and gives it what it needs to know about your work. In return, the agent keeps Acta up to date. For the installation, see [Get your agent ready](getting-started.md#get-your-agent-ready).

Menus and buttons carry the name of the agent you use. This guide says "your agent" in its place. If you use several, they speak of agents in general.

## Start a session

Open a project, an epic or a topic, then use Tools › Start your agent here. It starts in the page's working folder, and receives a short briefing: the topic, its state, its last decisions, its open questions and the knowledge that applies.

A session belongs to the page you started it from. Go to another page, and the terminal shows that page's sessions. The first ones keep running. A page can have up to four sessions.

- ``Ctrl+` `` or `Mod+Shift+J` shows the terminal. Press it again to hide it.
- `Ctrl+PageDown` and `Ctrl+PageUp` move between the sessions of the page.
- Tools › Restart your agent starts the session again.

When Acta starts again, the sessions that were running continue their conversation. To start fresh each time instead, turn off "Continue the last conversation of each page" in Settings › Your agent.

### In your own terminal

After setup, your agent also knows Acta in any other terminal, as long as it starts in a folder that is attached to a project, an epic or a topic. To attach the git repository you are in, or the current folder outside git:

```sh
acta link
```

With no project yet, this creates one named after the folder. If you have several, Acta lists them and asks you to name one: `acta link --project P-1`.

### Without a project

Tools › New session of your agent (no project) starts a session in your home folder, without Acta's context. Use it for work that belongs to no project.

## What your agent reads

It gets the briefing of the page it was started on, and can look up the rest: topics, timelines, documents, questions, contacts and attached files. It works on one topic at a time, so it reads little unless the task needs more.

It also sees your name and job title, from Settings › Profile.

## What your agent writes

- Entries in the timeline: progress, decisions and discussions.
- The current state and the status of a topic.
- Topics, epics and questions.
- Memories and documents in the [knowledge base](knowledge.md).

All of it carries the agent's name, and you can edit, undo or delete it. Some things are yours only: emptying the trash, backups, importing, and commit rules.

If a page is open when your agent writes to it, the new text appears in place. Nothing scrolls away under you.

## Commands for the session

Type these in the session. This is how Claude Code writes them:

| Command | What it does |
|---|---|
| `/acta:init` | Fills Acta from this folder and your notes, after your yes. An unlinked folder gets its project |
| `/acta:triage` | Files the notes of the inbox, after your yes |
| `/acta:transcript` | Turns a [meeting transcript](transcripts-and-voice.md) into decisions, questions and topics |
| `/acta:message` | Writes an e-mail or a Teams message, which you read in Acta and [open in Outlook or Teams](people.md#write-to-someone) |
| `/acta:wrap` | Logs what was done, updates the state, and tells you what was written |

You can also just ask, in your own words: "log this decision", "add a question for Marie", "remember that we use tabs here".

## Fill a project in one go

On an empty project with a working folder, choose “Fill from this folder”, or run `init` from the commands above. Your agent reads the folder, and the notes or exports you point it to, then shows an outline: epics, topics, questions, contacts and knowledge. Nothing is written until you say yes. In a folder that has no project yet, it creates one and links the folder.

Run it again later and it updates what it wrote. What you changed in Acta stays as you had it.

Go › Go to imports lists every import and what it wrote. “Undo import…” sends its records to the trash and puts back the values it had changed. Only the newest import of a project can be undone, and the trash restores it as a whole.

## Follow your sessions

View › Your agent's sessions lists every session that runs in a linked folder, in Acta or elsewhere. Each one is working, waiting for you, or idle. From there you can open its page. For a session in Acta, you can also show its terminal or end it.

On Windows, Acta can also flash in the taskbar when a session waits for you. The setting is in Settings › Your agent.

## Plan usage

The status bar can show how much of your plan is used, over 5 hours and over 7 days. The numbers come from your agent, after the first answer of a session. With Claude Code, this needs a Pro, Max or Ultra plan.

## The chat

`Mod+Shift+H` opens your agent's chat, such as claude.ai, in a panel beside your work. You sign in with your own account. Acta never reads the page.

Sign in by email if you can: signing in with Google or Apple may be refused there. To sign out, use Tools › Sign out and clear chat data….

## The agent browser

Your agent can open web pages in Acta: your local site, or a site you signed into there. Show it with View › Agent browser.

- You see each action as it happens, and you can click and type in the page yourself.
- **Stop your agent** stops it at once. It must then ask you before it continues.
- When it needs you, for a sign-in for example, it asks. Do it in the page, then choose "Done".
- It never opens a chat, such as claude.ai.

This browser has its own sign-ins, separate from the chat's and from your usual browser. "Clear browser data…", in the view's menu, removes them.

### Several profiles

A profile has its own sign-ins: two accounts on the same site, an administrator access, a test environment. Create as many as you like with the button at the right of the address, and name them as you like. Changing the profile opens the page again with the sign-ins of the other one.

The rest is common to all profiles, those you create later included: extensions, their settings, the chat and your agent. Nothing is set up twice.

### Chrome extensions

Add an extension in Settings › Browser, with the address of its page in the Chrome Web Store. Level up for Dynamics 365 is suggested. Acta says what the extension will be able to read before it installs it. Only you can install one.

It shows at the right of the address, in every profile. To turn it off in one of them, open its menu in the settings. New versions install by themselves, unless they ask for more: Acta then waits for your approval.

Some extensions use parts of Chrome that Acta does not have. The dialog names them.

<!-- only with: codex gemini -->
## Claude Code, Codex and Gemini

Acta works with three agents, each on your own subscription:

| Agent | Subscription | Program |
|---|---|---|
| Claude Code | Claude | Claude Code |
| Codex | ChatGPT | Codex CLI |
| Gemini | Google account | Antigravity CLI |

One is enough. Choose it on the first start, or later in Settings › Your agent › Other agents. Acta does not show those you have not chosen. To change, add the other one, then choose “Turn off” beside the first.

A few things differ:

- **Commands.** In Codex, type `$acta:triage` instead of `/acta:triage`, and so on for the others. With Gemini, ask in your own words: “use the triage skill of the acta plugin”.
- **Hooks.** Codex asks once whether you trust Acta's hooks. Without them, Acta cannot brief it at the start or see when it waits for you. Gemini does not tell Acta that it asks for a permission: its session then shows as working.
- **Plan usage.** Acta shows it for Claude Code and Codex. Gemini does not tell it.
- **The chat.** The Claude and ChatGPT chats open in the panel. The Gemini chat opens in your browser, because Google does not allow signing in inside another app.

With several agents on:

- “Starts by default” chooses the one that the buttons start. The `+` of the terminal starts any of them.
- They share everything in Acta. Start another one on the same topic, and it is briefed with what the first one wrote.
- With Codex on, the same `+` offers “Review uncommitted changes with Codex”: a second look at what another agent did.

To stop using one, choose “Turn off” beside its name. Its sessions close and Acta's plugin is removed from it. What it wrote stays.
