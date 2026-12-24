# Plan

Each milestone ends with a working, tested, released build. Status: `todo`, `doing`, `done`.

**Electron rewrite (ADR 0021).** The app is being rewritten in Electron, React and TypeScript, up to parity with the Rust `main` at 026e1aa. Items below that name Rust files describe what is left of the behaviour, not where to build it. After parity they are resumed in TypeScript, first those with a stopped Rust branch.

Only what is open lives here, one line per item: what is left, never how it was built. Build notes, measurements and done items go to [docs/plan-history.md](docs/plan-history.md) (its "Snapshot of PLAN.md, 2026-12-12" holds the detail of every item below under the same heading). Checks only the user can make (real input, real sign-ins, real apps, other machines) are listed once, in "By hand, with the user", not under each item.

| # | Milestone | Release | Status |
|---|-----------|---------|--------|
| M0 | Research, spikes, ADRs, DESIGN.md | - | done |
| M1 | Pipeline: window that installs silently and updates itself; design foundations; app icon | v0.1.x | done |
| M2 | Data model and core UI | v0.3.0 | done |
| M3 | MCP server, CLI, Claude Code setup; Acta tracks itself | v0.3.0 | done (P-1 linked to this repository; `acta setup` still to run on the lead's machine, see M3) |
| M4 | Integrated terminal running Claude Code | v0.3.0 | doing (docked; live Claude Code session to verify) |
| M5 | Claude chat panel beside the work (Windows and macOS; link on Linux; ADR 0009) | v0.3.x | done on Windows (user checks pending: keyboard in the page, a real sign-in) |
| M6 | Notes inbox and notes-to-topics flow | v0.3.x | done |
| M8 | VS Code-style docking layout; agent browser for Claude Code (ADR 0010) | v0.4.0 | done |
| M7 | Polish | v0.4.0 | doing (hands-on QA of drag and drop, agent browser Stop/Done, live Claude Code in the terminal) |

## Electron rewrite
- [ ] The part not merged yet: dictation
- [ ] Backups, imports and handovers: the core is there (`src/core/exchange/`), left are the dialogs and their calls in the main process. The snapshot before an import and the merge itself run in the main process: about 1 s for 100 MB of files, to move to a thread as the daily maintenance is, or to show as progress
- [ ] Agent surface: the vault server in the plugin's `.mcp.json` (`SERVERS` in `src/core/claude/plugin.ts`), with its part
- [ ] Key-loss screen: start empty, import a backup, try again (the page only says what is wrong)
- [ ] Install, 0.7.0 to Electron and self-update on Windows and macOS (`release.yml`, dry run); Linux passes
- [ ] Weekly checks (`weekly.yml`) to complete: dictation models (with dictation); PSScriptAnalyzer on `install.ps1`
- [ ] README screenshots of the new app
- [ ] Parity check against 026e1aa, then `npm run memory` with a terminal and a long page open

## Release
- [ ] 0.8.0 is the first Electron release: after parity and the user's review of the pull request, CI green on macOS too

## M2 - Data model and core UI
- [ ] Working folders: drag reorder (components-folders.md 5, Folder list row, Drag to reorder); the narrow two-line form is superseded by the list row, two lines at every width
- [ ] Knowledge base: memory edit in place (components-knowledge.md 5, Editing a memory) and Change kind (components-knowledge.md 5, Change kind; catalogue 10.4.28)
- [ ] Trash: the purge's rules for an undone import (data.md 11, request 30, tests 6, 7 and 10), with the first fill

## M3 - MCP, CLI, Claude Code setup
- [ ] `mcp_tool` hooks after `/clear`, after compaction and on `SubagentStart` seen in an interactive session; macOS and Linux runs (not possible from a cloud session: Claude Code is not signed in there)
- [ ] First fill in bulk (user, 2026-12-16): ADR 0020 proposed, user points decided (`/acta:init`, outline, `fill` with dry run and parts, keys for re-runs, Undo import in the app); app side specified (components-app.md 5, Imports by Claude Code; catalogue 10.4.28; data.md request 29); left: the build, core and agent first, then the app
- [ ] Dogfooding: `acta setup` was never run on the lead's machine (marketplace, plugin, allow rule and status line absent on 2026-12-12), so sessions outside Acta's terminal have no Acta tools; the user runs it, then this repository's sessions log to P-1

## M4 - Terminal

## M6 - Notes
- [ ] Headless `claude -p` triage run: a temporary `CLAUDE_CONFIG_DIR` has no login and copying credentials was refused; needs the lead's call

## M7 - Polish
- [ ] Performance pass (budgets of interaction.md 6.3), empty and error states (the audit's four-states build below), onboarding (components-app.md 5, Onboarding)
- [ ] Documentation: the Guide is written (`docs/guide/`, `docs/guide/fr/`); left: show it in the app with Help › Documentation (gpui-engineer; components-app.md 5, Guide), and update its chapters as the queue lands
- [ ] Not done from earlier passes: "Or start in another folder:" on the not-found pane (components-folders.md 5, Terminal launch); folder drag to reorder (with M2 below); the neighbouring rows' 100 ms shift during drags (interaction.md 6.3)

## Attachments: Open with (ADR 0012)
- [ ] "Open an earlier version" (components-attachments.md 5, Earlier versions); the status item's give-way (layout.md 4.6 and 4.9, settled); deny rules for sessions started outside Acta

## Memory quality (ADR 0015)
- [ ] `acta kb quality` on P-1 before and after, numbers into ADR 0015 Evidence, then the ADR to accepted (lead)
- Later, only on evidence: a sentence-embedding model; the `PostToolUse` "changed in another session" push

## Files and commits
- [ ] Electron: the last file viewed comes back after a restart; working folders dragged to reorder (the menu moves them)
- [ ] Follow-ups, all specified in components-repo.md 5 (drag selection written 2026-12-16): Find in the viewer, the viewer's back and forward, image before and after in diffs, Mention in Claude Code, the details pane's resize handle, "Show changed files only", the strip's menu and "Reveal in Files", drag selection of text, "Show files of folder...", the palette's own file search, opening in the next group, the narrow strip

## Zoom and section folds
- [ ] Group folds on the knowledge base, Questions and Contacts pages and the topic table's epic groups (components-records.md 5, Group folds; spec line fixed)
- [ ] Agent browser at 150%: one headless Haiku run that screenshots and clicks a link (integration-engineer; needs Windows and a signed-in Claude Code)
- [ ] Left from the build: the window minimum while zoomed, moving the window on growth, live zoom of web views on macOS and Linux, AZERTY `-` in the web views, captures at 200%

## Tools belong to their page
- [ ] Chats and browsers: the headless Haiku run with two sessions on one page (needs Windows and a signed-in Claude Code); `Ctrl+PageUp/Down` from inside a web page; the sign-out dialog's `chat.clear_all_body`

## Markdown rendering and the editor
- [ ] Electron: dictation and the palette's commands (`lastEditor`) in the editors of the pages, the inbox and capture; a timeline entry written by hand has no place on the page
- [ ] Renderer follow-ups (all in components-editor.md 5; code block focus written 2026-12-16): attachment images `![alt](A-n)`, `#slug` scrolling, tooltips of blocked links, checkbox style, table dividers, heading anchors, copy as Markdown, code block focus
- [ ] Editor follow-ups: the slash menu (components.md 5 and components-editor.md 5, Slash menu, what each item writes); long rendered tables laid out by rows in view (14 to 25 ms a frame at 64 KB)
- [ ] Agent side: one skill line on `![alt](A-n)`, HTML as text except `<br>`, task toggles as edits (tools/list size unchanged)

## Meeting transcripts (ADR 0016)
- [ ] UI follow-ups: find in page, text selection, the dialog's fields as a draft (components-transcripts.md 5, Follow-ups)

## Fitted page layout
- [ ] Regions by keyboard and memory (layout.md 4.2.2, Build order 4 and 5, never built): `F6` stopping at each region, each region's scroll and focus in `pages` (4.7), a region anchored on its first visible item when a write adds rows above it, the head's "New: Transcripts" slot
- [ ] Component geometry by region width (layout.md 4.2.2, Build order 9)
- [ ] A control that takes the keyboard outside the view scrolls into it, in a region or a stacked page (layout.md 4.2.2, Regions; Settings first)

## Menus and commands
- [ ] Context menus of 4.10.6 still to build: page tab, pinned tree rows, inbox note, timeline entry, and the tree rows' New topic, Set Report to... and Start Claude Code here (menus.md 4.10.13)
- [ ] Key handlers still outside the keymap (row keys, Attach, Dictate, terminal copy and paste): their hints come from the documented table in `command_keys.rs` until they become bindings
- [ ] Menu items whose command does not exist yet, each with its spec in menus.md 4.10.13; in no menu until then: "New document from file..."
- [ ] Not verified with real input: `Alt` tap, `AltGr`, `F10`, `Alt+letter`, arrows and type-ahead, a click outside, `Alt`+click and `Alt+Tab` (the logic is unit-tested on `MenuBarState`), pointer hover between titles and into submenus; macOS at runtime (tests only)

## Design system audit (2026-12-16)
- [ ] Four-states, left from the error fixes: the Knowledge base empty state's action "New document from file..." once `cmd.kb_from_file` is built (components-knowledge.md 5, not built yet)
- [ ] Polish, left: the vault's page and dialogs (field focus halo with `ui::typing_ring`, pressed rows, empty-cell dash), with the vault work
- [ ] Context menus, dropdowns and tooltips close at once: their 60 ms fade out (interaction.md 6.3) needs each to outlive the state it is drawn from, as `fade::Leaving` does for the palette, dialogs and toasts
- [ ] Inline code, left from the reading pass: in a heading it takes the heading size minus 3; a path chip wider than its line breaks instead of running past it (components-editor.md 5)

## Vault (ADR 0018)
- [ ] Stage 1 views, left: `Esc` on an untouched new entry removing it; undo of vault edits; palette entry commands (Go to vault entry..., Copy and Reveal by kind, Move vault entry to..., Change kind...); a group header's "New entry here"; Import .env file...; Print...; the access region and activity (with stage 2)
- [ ] Stage 2: agent side merged (`fill_credential`, `vault_list`, `acta mcp vault`, setup deny rules); left: the app's broker (policy, approval bar, audit, decrypt), and before wiring it: one-time-code masks expire a few minutes after the fill outside the 64 slots, the fill check reads the length from the accessibility tree instead of a page script, a self-submitting code form is not reported as `unconfirmed`, a clear message for an old WebView2 runtime
- [ ] Stage 3: `vault_http`
- [ ] Certificate or file: choose a file, Save as..., the certificate's subject, issuer and expiry read and watched
- [ ] Stage 4: `vault_run`, import from other managers

## Maintenance
- [ ] An Acta started by the `browser` tool from a session of Acta's terminal takes the proxy Acta gave that terminal for the user's own (`start_app`, acta-cli/browser.rs): mark the names Acta added and remove those only
- [ ] Test: a second import "Into" of a newer vault entry that was moved since keeps its level and its value opens

## By hand, with the user
- [ ] Record pages in Electron: accents, dead keys and an IME in the description, a note and a question; the native folder picker; a file dropped from the desktop on a note
- [ ] Window in Electron, on Windows and macOS: zoom, moving to a screen of another scale, minimize and restore; `Alt` alone on Windows; the macOS menu bar (keys act once, copy and paste in a field and the terminal, check marks)
- [ ] Electron: import on a copy of the real data, then a day of use; Windows and macOS windows seen on a real screen
What no agent can verify (real keyboard and pointer, real sign-ins, real apps, other machines). The minimal list to run before a release lives in the "Acta: hand checks" artifact; this is the full backlog.
- [ ] Embedded terminal, Electron app: a signed-in Claude Code with hooks, presence ("waiting for you", tree and status bar), `/clear` then restart, `--resume` after quitting Acta, `Shift+Enter`, `Ctrl+-`, pasting text and an image, mouse wheel and selection, links with `Ctrl`+click, an IME and dead keys, `AltGr` characters on AZERTY, on Windows (`claude.exe` and the npm `claude.cmd`) and macOS (Option and Cmd keys)
- [ ] Agent surface, Electron app, with a signed-in Claude Code: `acta setup` then a new session outside Acta (briefing, tools, allow rule, status line); the briefing again after `/clear`, after compaction and in a subagent; `git push` refused in a folder set to commits only, and asked for in manual mode; "Restart in" after the mode changes; the plan's limits in the status bar
- [ ] Chat panel, Electron app, on Windows and macOS: a real sign-in by e-mail (then Google and Apple), still there after a restart; typing, IME, copy and paste (`Cmd+C`, `Cmd+V` on macOS); Acta's keys while the page has the focus; a dialog, a menu and the palette over it; Sign out and clear; memory with a real conversation (`npm run memory` measures without it)
- [ ] Agent browser, Electron app, with a signed-in Claude Code: open a local site, a hand-over for a real sign-in then Done, Stop and Resume, DevTools (`F12`), a browser in a page that is not shown; Acta closed, then started by the tools from an installed package
- [ ] Agent browser: the blocked-sites setting, described by the design, was never read (0.7 included)
- [ ] Electron, on Windows and macOS: first run on a clean account, an install that goes on after Acta quits, the question before quitting, macOS's own window for Git; key loss and Reset Acta on a copy of the data
- [ ] Settings in Electron: Set up Claude Code and Remove in your own Claude Code; behind a company proxy, "Test connection", an update, and Claude Code in the terminal with a proxy password from the vault
- [ ] Pointer and keys: tree and layout drag and drop, overflow chevrons, palette and capture modality, fold toggles and bracket keys on AZERTY, due-date picker, Overview clicks, trash multi-selection
- [ ] Editor: IME, AZERTY dead keys and `Mod+Shift+digit`, pointer selection and bubble, task boxes by click, HTML paste from browsers, Word, Google Docs, Notion
- [ ] Attachments: real clipboard paste, drop from the file manager, Open with on a PDF and a `.docx` (save, Done, Keep editing, Word letting go)
- [ ] Attachments, Electron app: a file opened in Word, Excel or a PDF reader comes back when saved and the status bar item goes when the app lets go (Windows and macOS), quitting Acta while it is open; a file saved from Acta carries the mark of a downloaded file
- [ ] Vault on Windows: "Make a recovery key..." with Windows Hello confirmed, cancelled and not set up; the vault locks within a second of `Win+L`, not at a UAC prompt, and stays unlocked over RDP; Back up while locked, "Unlock..." in the dialog; that backup imported on a second computer with its passphrase alone
- [ ] Data dialogs in the running app: Back up and Import with a passphrase, Hand over topics (pointer, Space and arrows, a real save and an import on a second computer, "Into" another project), Reset Acta, key-loss recovery screen, live refresh from a second process, a renamed working folder followed
- [ ] Updater: ready and failed states of the indicator, `Update.exe --silent` on a real update
- [ ] Dictation: French and English with Small, blocked microphone, focus loss, Large turbo on the GPU, 5 s phrase timing
- [ ] Ready for Claude Code: real installs (Git, GitHub CLI, Claude Code) on a clean account; Linux `sudo`; macOS `xcode-select`
- [ ] Transcripts: real Teams, Zoom and Meet exports
- [ ] Vault: Windows Hello creation, unlock and re-enrolment, Copy clearing the real clipboard after 30 s (and not when something else was copied since), Paste .env from the real clipboard, a real sign-in through `fill_credential`, the approval bar while typing elsewhere
- [ ] Vault in Electron, on Windows: a vault enrolled by 0.7.0 unlocks with Windows Hello and no re-enrolment; the prompt comes in front of Acta; a copied password is not in the clipboard history (`Win+V`) nor on another device; the vault locks at `Win+L`, at sleep, and the clipboard is emptied when Acta quits
- [ ] Corporate network: a real proxy with a PAC file and TLS inspection; an NTLM proxy gives the stated message
- [ ] Windows, an ordinary home network: with "Automatically detect settings" on (the default), an update is still found within the launch's 2 s budget; if not, cap the detection at launch
- [ ] Other systems: macOS and Linux runs of the app (only CI builds them)

## Settled with the user
- 2026-11-21: working in Acta must mean the fewest logins possible and Claude Code having, as directly as possible, everything it needs: Acta embeds what Claude Code uses (terminal, browser, chat) in the most practical way; it targets Claude Code on a subscription, not the API. Sessions persist so each login happens once.
- 2026-11-20: design direction is inspired by Obsidian, Notion and JetBrains IDEs: a workbench (tree, document-like pages, tool windows for the terminal and the chat panel, search everywhere). A "Project Ledger" direction (parchment, serif, engravings) was briefed and withdrawn by the user the same day; do not revive it. Kept from that brief as functional requirements: Light / Dark / System setting, UI in English (default) and French from a central string table. DESIGN.md is being revised on `product-designer/workbench`.
- 2026-11-20: no spending at all. No code-signing certificate, no Apple Developer membership, no paid runners or services. Builds are unsigned; only free tooling.

- 2026-11-21: v0.3.0 released (M2 store + UI, M3 MCP/CLI/setup, docked terminal). Self-update through the API-free source proven on Windows, macOS and Linux (update-e2e run 44870763799, 0.1.4 -> 0.3.0). Items the M2 UI simplified (memory editing in place, pane resize handles, folder drag reorder, persistent palette recents, revision line counts) move to M7.
- 2026-11-21: v0.4.0 released (workbench layout, agent browser, visual polish, QA fixes). Self-update 0.3.0 -> 0.4.0 proven on Windows, macOS and Linux (update-e2e run 44919159521).
- 2026-11-21: v0.4.1 released (agent browser crash fix, Claude Code integration both ways with plan usage meters, QA2 fixes, M7 leftovers). Self-update 0.4.0 -> 0.4.1 proven on the three OSes (update-e2e run 44944996674).
- 2026-11-22: v0.5.0 released (folder sets with git actions and commit modes, pre-git guard, due dates and Overview, sidebar clarity, polish pass, questions/contacts store and agent, Ready for Claude Code detection). Self-update 0.4.1 -> 0.5.0 run 45001783823.
- 2026-12-16: Claude Code never prepares a handover file; at most, later, a command that opens the Hand over dialog with topics ticked, the human typing the passphrase (components-app.md 5).
- 2026-12-16: v0.7.0 released (official GPUI 0.3.0, fitted page grid, vault groundwork, hand topics over to a colleague, polish pass); tagged by the user's call without the hand check of the dry-run build. Self-update 0.6.0 -> 0.7.0 proven on Windows, macOS and Linux (update-e2e run 49783027901).
- 2026-11-21: topics, epics and projects can carry an optional due date (one calendar day, no time, no recurrence); specified in the design docs, data model request 16.
- 2026-11-21: project metrics are an Overview of exceptions, not a dashboard: at most five attention lines (the fifth, late answers, added with questions) shown only when non-zero, everything else one click away behind "More" or in the filtered lists, no charts, `warning` the only colour; specified in the design docs, data model request 17.
- 2026-11-21: questions to people outside the work, answered later, on projects, epics and topics, with an optional person asked and an answer date; and an optional "report to" person on notes, topics and epics (not projects). A person is free text with suggestions, not a contacts system. Specified in the design docs, data model requests 18 and 19.
- 2026-11-21: files can be pasted, dropped or picked into notes (any kind, 25 MB each), stored encrypted inside the database and carried when the note is filed; ADR 0012, data model request 20.
- 2026-11-22: text fields that hold long text offer dictation with a button, powered by a local Whisper model downloaded from Hugging Face when the hardware allows, a more classic recogniser otherwise. The on-device-only rule (no cloud fallback) is ADR 0014's proposal, to confirm with the user.
- 2026-11-22: zoom for the whole window (90% to 200%) and collapsible page sections for screen sharing; no "Presenting" mode.
- 2026-11-22: the human types prose only in notes; every other field is configuration or a correction of what Claude Code wrote.
- 2026-11-22: a Claude Code session, a chat and an agent browser belong to the page they were started from and are shown only there, several per page, one shared sign-in per web profile; plus "Claude Code (no project)" in the home folder. Replaces one session per project.
- 2026-11-22: the trash can delete a selection, or everything, permanently after a confirmation (amends ADR 0006).
- 2026-11-22: people are contacts: a contact list with optional job title, company and how to address them; a person is always a contact, never free text; a contact lives at one level (all projects, project, epic) and is seen there and below; Claude Code may create a contact (name only) when the user names someone new, and reads the user's name and job title from Settings > Profile. Supersedes the free-text person of 2026-11-21.
