<p align="center">
  <img src="assets/icons/acta.png" width="96" height="96" alt="Acta app icon">
</p>

<h1 align="center">Acta</h1>

<p align="center">
  <strong>Your personal workbench for getting things done with Claude Code, Codex or Gemini.</strong><br>
  Know where every project stands, pick any of them back up in seconds,<br>
  and let your agent keep the notes for you.
</p>

<p align="center">
  <a href="https://acta.alegzandr.com/"><strong>Website, with films of the app</strong></a> ·
  <a href="https://github.com/Alegzandr/acta/releases/latest">Download</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/guide/README.md">Guide</a> ·
  <a href="docs/install.md">Install details</a> ·
  <a href="LICENSE">MIT licence</a>
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/screenshot-light.png">
  <img src="docs/images/screenshot-dark.png" alt="Acta showing a topic page: the project tree on the left; on the page, the status, the priority and the due date, then the current state, the description and the timeline of decisions and progress, with the open questions and the knowledge beside them">
</picture>

## Why

When you run several projects at once, the work is rarely the hard part. What costs
you is everything around it: "where was I?", "what did we decide, and why?", "what was I
waiting for?". Coming back after a meeting, a weekend or a month takes half an hour of
digging. Coding agents make it worse: each session starts from zero, so you explain it
all again.

Acta keeps that context for you, and your agent does the bookkeeping.

- **See where you are in seconds.** Each piece of work is a topic with its status, a
  short "where we are" and a timeline of what was done and decided. A project's
  Overview shows only what needs you: blocked, overdue, idle, waiting for an answer.
- **Pick up where you left off.** Open a topic and the last state, the decisions and the
  next step are there, whoever wrote them.
- **No admin work.** As your agent works, it logs its progress and decisions in the
  right topic and keeps its "where we are" up to date. You read, correct or delete.
- **Capture without losing focus.** An idea or a request goes into the inbox in one
  shortcut (`Ctrl+N`), or by voice; your agent turns the pile into topics when you
  ask.
- **Get more out of your agent.** Each session starts briefed on the topic it works on,
  only that one, in a few lines. You stop re-explaining, and it stops redoing what
  was already settled.

What the agent receives at the start of a session (an example):

```
Acta briefing (project tracker and memory; see the acta:using-acta skill).
T-1 Resume interrupted downloads · active · high priority · due 12-31 (4d) · report to Marie
State (12-27, claude): Range requests and retries work and are tested. Next: show the time left.
Questions 1 open:
Q-1 Marie · by tomorrow · Which file sizes must we support on 32-bit devices?
#5 12-27 progress claude  Added 14 tests on interruptions. Next: the time left.
#3 12-23 decision human  Wait 1, 2, 4, then 8 seconds between tries.
```

## Get started

You need Windows 10 or 11, macOS 13.5 or later, or Linux (x86_64), and one of these
three: a Claude subscription for Claude Code, a ChatGPT subscription for Codex, or a Google
account for Gemini. The first screen asks which one you use; you can add the others later in
Settings. Acta installs what is missing (the agent itself, Git), but only after you confirm.

**1. Install.** Per user, no administrator rights; Acta opens when it is done.

Windows 10 or 11, in PowerShell:

```powershell
irm https://github.com/Alegzandr/acta/releases/latest/download/install.ps1 | iex
```

macOS (Apple silicon or Intel) and Linux (glibc 2.35 or later):

```sh
curl -fsSL https://github.com/Alegzandr/acta/releases/latest/download/install.sh | sh
```

**2. Start a project.** Choose the folder you work in, or only type a name: Acta then makes a
folder when your agent first needs one.

**3. Set up your agent.** Click **Set up** with its name, in Settings under the same name.
This adds Acta to the agent, for you only, and the button beside it undoes it. In a terminal,
it is `acta setup` for Claude Code, and `acta setup --for codex` or `--for gemini` for the others.

**4. Work as usual.** Start your agent in Acta's terminal (`` Ctrl+` ``) or in your own
terminal, in that folder. Ask it to work on something, and Acta fills itself in as it goes.
“Fill from this folder” makes a project out of what is already there.

The [guide](docs/guide/README.md) explains each part, in English and in
[French](docs/guide/fr/README.md). It is also in the app (press `F1`) and, with short films
of most parts, on [the website](https://acta.alegzandr.com/guide/).

Acta updates itself when it starts. Builds are not signed (the project has no budget
for certificates); the commands above avoid most warnings, and the
[install guide](docs/install.md) covers browser downloads, checksums and uninstalling.

## Also in Acta

- **My week.** What is late and what is due in the next 7 days, across all your projects,
  the most pressing first.
- **One window for the work.** The tracker, a terminal running your agent in the right
  folder, and your files and commits with coloured code, side by side.
- **Knowledge base.** Documents and memories worth keeping, on each project, epic or topic,
  that you and your agent both read. Acta marks the ones that may no longer be true.
- **Questions and contacts.** What you asked of whom, and who you report to, so nothing
  waits unnoticed.
- **Meetings.** Add a transcript, and your agent files its decisions, questions and actions.
- **E-mails and Teams messages.** Your agent writes them, you read them, and they open as
  drafts in Outlook or Teams. Acta never sends.
- **Export for the client.** Where a project stands, in Word or PDF, with what you choose.
- **A browser for your agent.** Several profiles, each with its own sign-ins, and Chrome
  extensions such as Level up for Dynamics 365.
- **A vault.** Passwords and keys that your agent can use without seeing them, except in a
  command you approve.
- **Your rules for commits.** Per folder: your agent leaves commits to you, commits,
  or commits and pushes.
- **Dictation.** Speak your notes, with a Whisper model that runs on your computer.
- **Keyboard first.** One command palette (`Ctrl+K`) reaches everything.

On macOS, `Cmd` replaces `Ctrl`, except for the terminal's `` Ctrl+` ``.

## Your data stays yours

Your projects, notes and files are in one encrypted database on your computer. The key is in Windows Credential
Manager or the Linux Secret Service; on macOS it is a private file beside the data,
because unsigned builds would otherwise ask for your password after every update
([why](docs/decisions/0003-storage.md)). No account, no Acta server, no telemetry.
What your agent reads goes to its provider, such as Anthropic for Claude Code, as with any session: the
[privacy chapter](docs/guide/privacy.md) says exactly what is where.
Back up at any time to one file locked with a passphrase you choose; it opens with
Acta, or with any [age](https://age-encryption.org) tool.

## Status

Alpha, with rough edges. [CHANGELOG.md](CHANGELOG.md) says what each version brings, and
[PLAN.md](PLAN.md) what is still open. Report problems in
[issues](https://github.com/Alegzandr/acta/issues).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md); building from source is in
[docs/building.md](docs/building.md). Security problems are reported privately, as
[SECURITY.md](SECURITY.md) explains. Design choices live in [DESIGN.md](DESIGN.md) and
[docs/decisions/](docs/decisions/).

## Licence

[MIT](LICENSE). Third-party components keep their own licences; their texts ship in
every package.
