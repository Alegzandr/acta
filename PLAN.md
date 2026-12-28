# Plan

What is open, one line per item: what is left, never how it was built. What is done, its build notes and what the user settled on the way are in [docs/plan-history.md](docs/plan-history.md), what each version brings in [CHANGELOG.md](CHANGELOG.md). Checks only the user can make (real input, real sign-ins, real apps, other machines) are listed once, in "By hand, with the user".

## Release
- [ ] After the next release, `update-e2e.yml` from 0.8.0: the first real self-update of the Electron app (the workflow takes 0.8.0 or later only)
- [ ] Before a version that needs a newer macOS than 13.5: have the updater check the system first. The feed says nothing of it, and `release.yml` refuses a feed with a field it does not know

## To build or measure
- [ ] Website: films made again when the screens they show change (`site/README.md`)
- [ ] An agent that runs `acta folders`, `acta link` or `acta brief` itself can name another project (folder paths, project titles, a brief): hold these to its project as the MCP tools are (`checkProject`)
- [ ] The snapshot before an import by Claude Code is undone still runs in the main process
- [ ] Speed on a real screen: `npm run perf` from the sources on Windows and macOS (CI measures Linux only), where the 400 ms launch target of interaction.md 6.3 is to be judged (about 520 ms in a container, ADR 0022 says why)
- [ ] Agent browser: the blocked-sites setting, described by the design, was never read (0.7 included)
- [ ] The design parts written for the GPUI app (`docs/design/`, all but `electron.md`): what the app no longer does taken out, the catalogue of strings first, since `src/shared/i18n/` is what the app reads

## With a signed-in Claude Code
- [ ] Dogfooding: `acta setup` on the user's machine, then this repository's sessions log to P-1
- [ ] `mcp_tool` hooks after `/clear`, after compaction and on `SubagentStart`, seen in an interactive session, on macOS and Linux too
- [ ] A headless `claude -p` run that files the inbox (`/acta:triage`)
- [ ] Two headless Haiku runs in the agent browser: a screenshot and a click at 150%, and two sessions on one page
- [ ] `acta kb quality` on P-1 before and after, numbers into ADR 0015, Evidence
- Later, only on evidence: a sentence-embedding model, and the `PostToolUse` "changed in another session" push

## By hand, with the user
What no agent can verify. The short list to run before a release is in the "Acta: hand checks" artifact, this is the whole of it.

### Website
- [ ] GitHub Pages turned on (Settings > Pages > Source: GitHub Actions, then Custom domain: `acta.alegzandr.com`), then the DNS record (`acta`, CNAME, `alegzandr.github.io`, no proxy), then Actions > Site > Run workflow on `main`, then the site seen online and Enforce HTTPS ticked; its address in the repository's description, with topics such as `claude-code`; the sitemap given to Google Search Console

### Window, menus and pages
- [ ] Text on Windows at 100%: Schibsted Grotesk is not too soft, nor squeezed
- [ ] Electron: import on a copy of the real data, then a day of use; Windows and macOS windows seen on a real screen, the Windows caption buttons on the canvas colour included
- [ ] Window in Electron, on Windows and macOS: zoom, its minimum size while zoomed, web views zoomed live, captures at 200%, `-` on AZERTY in the web views, moving to a screen of another scale, minimize and restore; `Alt` alone on Windows; the macOS menu bar (keys act once, copy and paste in a field and the terminal, check marks)
- [ ] Menus in Electron, on Windows and macOS: the open dialog of "New document from file..." (its filters), "Restart to update" on a real update that ends while Acta is open; `Alt` tap, `F10`, `Alt+letter`, arrows and type-ahead, pointer hover between menus and into submenus, a click outside, `Alt`+click and `Alt+Tab`, `AltGr`
- [ ] Record pages in Electron: accents, dead keys and an IME in the description, a note and a question; the native folder picker; a file dropped from the desktop on a note
- [ ] Editor: IME, AZERTY dead keys and `Mod+Shift+digit`, pointer selection and bubble, task boxes by click, HTML paste from browsers, Word, Google Docs, Notion
- [ ] Pointer and keys: tree and layout drag and drop, overflow chevrons, palette and capture modality, fold toggles and bracket keys on AZERTY, due-date picker, Overview clicks, trash multi-selection
- [ ] Working folders dragged with a real pointer, and `Ctrl+PageUp/Down` from inside a web page of the chat and the agent browser
- [ ] A day of use on macOS and on Linux: CI builds, tests, installs and updates the app there, nobody has worked in it
- [ ] Electron, on Windows and macOS: first run on a clean account, an install that goes on after Acta quits, the question before quitting, macOS's own window for Git; key loss and Reset Acta on a copy of the data

### Claude Code, chat and browser
- [ ] Embedded terminal, Electron app: a signed-in Claude Code with hooks, presence ("waiting for you", tree and status bar), `/clear` then restart, `--resume` after quitting Acta, `Shift+Enter`, `Ctrl+-`, pasting text and an image, mouse wheel and selection, links with `Ctrl`+click, an IME and dead keys, `AltGr` characters on AZERTY, on Windows (`claude.exe` and the npm `claude.cmd`) and macOS (Option and Cmd keys)
- [ ] Agent surface, Electron app, with a signed-in Claude Code: `acta setup` then a new session outside Acta (briefing, tools, allow rule, status line); the briefing again after `/clear`, after compaction and in a subagent; `git push` refused in a folder set to commits only, and asked for in manual mode; "Restart in" after the mode changes; the plan's limits in the status bar
- [ ] First fill in bulk (ADR 0020), with a signed-in Claude Code: "Fill from this folder" on an empty project, `/acta:init` in a folder with no project, a second run over changed records, the notice, Undo import and Restore; the page and the dialog on Windows and macOS
- [ ] Chat panel, Electron app, on Windows and macOS: a real sign-in by e-mail (then Google and Apple), still there after a restart; typing, IME, copy and paste (`Cmd+C`, `Cmd+V` on macOS); Acta's keys while the page has the focus; a dialog, a menu and the palette over it; Sign out and clear; memory with a real conversation (`npm run memory` measures without it)
- [ ] Agent browser, Electron app, with a signed-in Claude Code: open a local site, a hand-over for a real sign-in then Done, Stop and Resume, DevTools (`F12`), a browser in a page that is not shown; Acta closed, then started by the tools from an installed package
- [ ] Browser profiles and extensions (ADR 0026), on Windows and macOS: Level up added from the Chrome Web Store, its commands on a real Dynamics 365 form (logical names, god mode, impersonation), its popup and panel on a screen of another scale; two accounts of one tenant in two profiles (Microsoft sign-in, MFA, passkey), still there after a restart; an update from the store
- [ ] Claude Code updated when Acta starts (ADR 0013, amendment 2026-12-27), on Windows and macOS: its own installer with a session open, then winget and Homebrew once the last session ended
- [ ] A resumed conversation takes the current model (ADR 0002, amendment 2026-12-27), signed in: one saved on Opus 5.5 goes on with 5.6, one held with `/model claude-opus-5-5` stays
- [ ] Codex and Gemini (ADR 0023), signed in, on Windows and macOS: install and sign-in from Settings, `acta setup --for codex` and `--for gemini`, Codex's question about the hooks, briefing, presence, a commit allowed and one refused, resume after a restart, Codex's review, the ChatGPT chat's sign-in, Codex's usage in the status bar
- [ ] Ready for Claude Code: real installs (Git, GitHub CLI, Claude Code) on a clean account; Linux `sudo`; macOS `xcode-select`
- [ ] Settings in Electron: Set up Claude Code and Remove in your own Claude Code; behind a company proxy, "Test connection", an update, and Claude Code in the terminal with a proxy password from the vault

### Files, transcripts, messages and dictation
- [ ] Attachments: real clipboard paste, drop from the file manager, Open with on a PDF and a `.docx` (save, Done, Keep editing, Word letting go)
- [ ] Attachments, Electron app: a file opened in Word, Excel or a PDF reader comes back when saved and the status bar item goes when the app lets go (Windows and macOS), quitting Acta while it is open; a file saved from Acta carries the mark of a downloaded file
- [ ] Attachments, Electron app: an earlier version opened in Word or a PDF reader is read-only and carries the mark of a downloaded file (Windows and macOS)
- [ ] Transcripts: real Teams, Zoom and Meet exports; "Process with Claude Code" with a signed-in Claude Code, on a transcript of a whole project and on one of a topic
- [ ] Messages (ADR 0025): `/acta:message` in a signed-in Claude Code, then "Open in" with classic Outlook, new Outlook, Outlook for Mac, Outlook on the web and Teams, signed in and not: people, subject, accents, new lines, a text too long for the address, a chat that exists already, several people
- [ ] Export for the client (ADR 0024), on Windows and macOS: the file opened in Word itself (headings, lists, tables, links), saving over one that Word has open, the PDF in a reader
- [ ] Dictation in Electron, with a real microphone on Windows and macOS: French and English with Small, push to talk, blocked microphone, the system's permission prompt on macOS, focus loss, Large turbo on the GPU, 5 s phrase timing

### Data, updates and network
- [ ] Data dialogs in the running app: Back up and Import with a passphrase, Hand over topics (pointer, Space and arrows, a real save and an import on a second computer, "Into" another project), Reset Acta, key-loss recovery screen, live refresh from a second process, a renamed working folder followed
- [ ] A damaged database on Windows, on a copy: "Go back to the snapshot" puts it in place, and is refused while an agent session is open
- [ ] Updater: ready and failed states of the indicator, `Update.exe --silent` on a real update
- [ ] Corporate network: a real proxy with a PAC file and TLS inspection; an NTLM proxy gives the stated message
- [ ] Windows, an ordinary home network: with "Automatically detect settings" on (the default), an update is still found within the launch's 2 s budget; if not, cap the detection at launch

### Vault
- [ ] Vault on Windows: "Make a recovery key..." with Windows Hello confirmed, cancelled and not set up; the vault locks within a second of `Win+L`, not at a UAC prompt, and stays unlocked over RDP; Back up while locked, "Unlock..." in the dialog; that backup imported on a second computer with its passphrase alone
- [ ] Vault: Windows Hello creation, unlock and re-enrolment, Copy clearing the real clipboard after 30 s (and not when something else was copied since), Paste .env from the real clipboard, a real sign-in through `fill_credential` (tried on Linux on a made-up site), the approval bar while typing elsewhere, the mark on the taskbar button while an agent waits
- [ ] Vault in Electron, on Windows: a vault enrolled by 0.7.0 unlocks with Windows Hello and no re-enrolment; the prompt comes in front of Acta; a copied password is not in the clipboard history (`Win+V`) nor on another device; the vault locks at `Win+L`, at sleep, and the clipboard is emptied when Acta quits
- [ ] Vault in Electron, on Windows and macOS: "Print..." of a recovery key shows the system's dialog and prints one page with the 24 words, and leaves no job file behind; a certificate dropped from the desktop on its entry; "Move it to the trash" of a file just taken in
- [ ] Vault for the agents, with a real service: a sign-in, a `vault_http` call to an API you use, one behind a company proxy, a `vault_run` on Windows (`cmd.exe`) and on macOS, and its end when Claude Code is stopped
- [ ] Vault: an export of your own password manager, then "Move it to the trash"
