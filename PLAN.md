# Plan

Each milestone ends with a working, tested, released build. Status: `todo`, `doing`, `done`.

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

## Release
- [ ] In progress, moved to a cloud session on 2026-12-24 (CLAUDE.md, Cloud sessions): finish `gpui-engineer/fitted-pages` (done: topic and epic, lazy lists and vault, inbox, knowledge base; the document page is started and unfinished, see its last commit; not reviewed), have it reviewed, merge it
- [ ] Order after it: trash purge and refused restores said (block 0.8.0: the Guide already promises them); reading pass and polish; menus and commands; first fill in bulk; vault; corporate networks; handover; the smaller follow-ups; then 0.8.0, only with CI green on macOS too (its jobs were waiting for GitHub runners in December)
- [ ] Next release (0.8.0): once the queue below is built and merged, release without waiting for another go from the user (user, 2026-12-16); it includes the menu bar build already on main

## M2 - Data model and core UI
- [ ] Working folders: drag reorder (components-folders.md 5, Folder list row, Drag to reorder); the narrow two-line form is superseded by the list row, two lines at every width
- [ ] Knowledge base: memory edit in place (components-knowledge.md 5, Editing a memory) and Change kind (components-knowledge.md 5, Change kind; catalogue 10.4.28)
- [ ] Trash page, after the fitted pages: a container that holds live records cannot be deleted permanently and says why, the dialog counts what was deleted separately (components-app.md 5, When things leave the trash; catalogue 10.4.28). The core is built, undone imports included
- [ ] Bug: a restore refused because the parent is in the trash is silently dropped, and its row leaves the list (`restore_many`, workspace.rs; `restore_selected`, trash_page.rs); say it, with the store's `restore_many` and `TrashItem::above` (components-app.md 5, Trash page, Restore; catalogue 10.4.28)

## M3 - MCP, CLI, Claude Code setup
- [ ] `mcp_tool` hooks after `/clear`, after compaction and on `SubagentStart` seen in an interactive session; macOS and Linux runs
- [ ] `--json` output of the CLI agent commands (ADR 0005, section 4)
- [ ] Flaky on Linux CI: `presence_follows_the_session_over_stdio` (crates/acta-cli/tests/stdio.rs:877) saw no registration within 10 s once (run 49802923490, c2459a8); find whether the heartbeat can miss its first registration rather than raising the deadline (integration-engineer)
- [ ] First fill in bulk (user, 2026-12-16): ADR 0020 proposed, user points decided (`/acta:init`, outline, `fill` with dry run and parts, keys for re-runs, Undo import in the app); app side specified (components-app.md 5, Imports by Claude Code; catalogue 10.4.28; data.md request 29); left: the app side
- [ ] First fill in bulk, before 0.8.0, what the app must say (core results it drops today; new strings): a permanent delete refused in part (`PurgeReport::skipped`: holds live records, holds records deleted separately, still named, no longer in the trash), an import restored without its folder link or settings (`RestoredImport::unlinked`, `settings_left`), and a refused restore, with the row or import to act on first (`RestoredMany::refused`; `TrashItem::blocked` before the click). In `trash_page.rs` and `Workspace::restore_many`, with the trash page's work
- [ ] Dogfooding: `acta setup` was never run on the lead's machine (marketplace, plugin, allow rule and status line absent on 2026-12-12), so sessions outside Acta's terminal have no Acta tools; the user runs it, then this repository's sessions log to P-1

## M4 - Terminal
- [ ] Follow-up: per-row shaping cache keyed by row content, skipping rows `Term::damage()` leaves untouched (ADR 0002)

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
- [ ] Follow-ups, all specified in components-repo.md 5 (drag selection written 2026-12-16): Find in the viewer, the viewer's back and forward, image before and after in diffs, Mention in Claude Code, the details pane's resize handle, "Show changed files only", the strip's menu and "Reveal in Files", drag selection of text, "Show files of folder...", the palette's own file search, opening in the next group, the narrow strip

## Zoom and section folds
- [ ] Group folds on the knowledge base, Questions and Contacts pages and the topic table's epic groups (components-records.md 5, Group folds; spec line fixed)
- [ ] Agent browser at 150%: one headless Haiku run that screenshots and clicks a link (integration-engineer)
- [ ] Left from the build: the window minimum while zoomed, moving the window on growth, live zoom of web views on macOS and Linux, AZERTY `-` in the web views, captures at 200%

## Tools belong to their page
- [ ] Presence: focus fixed at start, instance number in `presence.db`, Sessions view lines (test: a session started on T-42 keeps T-42 while the window shows T-51)
- [ ] Chats and browsers: the headless Haiku run with two sessions on one page; `Ctrl+PageUp/Down` from inside a web page; the sign-out dialog's `chat.clear_all_body`

## Markdown rendering and the editor
- [ ] Renderer follow-ups (all in components-editor.md 5; code block focus written 2026-12-16): attachment images `![alt](A-n)`, `#slug` scrolling, tooltips of blocked links, checkbox style, table dividers, heading anchors, copy as Markdown, code block focus
- [ ] Editor follow-ups: the slash menu (components.md 5 and components-editor.md 5, Slash menu, what each item writes); long rendered tables laid out by rows in view (14 to 25 ms a frame at 64 KB)
- [ ] Agent side: one skill line on `![alt](A-n)`, HTML as text except `<br>`, task toggles as edits (tools/list size unchanged)

## Meeting transcripts (ADR 0016)
- [ ] UI follow-ups: find in page, text selection, the dialog's fields as a draft (components-transcripts.md 5, Follow-ups) and the contact page's "In transcripts" (components-contacts.md 5)

## Fitted page layout
- [ ] Fitted regions for the remaining pages, one build each in the order of layout.md 4.2.2 (Build order, where the build stands): inbox, knowledge base, document, contacts, transcript, questions and trash, settings and shortcuts
- [ ] Lazy region bodies: the 24 bottom padding sits outside the list's scroll (`ui/fitted.rs` `Body::Lazy`), against layout.md 4.2.2; move it inside before the vault list uses `Shape::lazy`; test the timeline empty predicate itself (`record_page.rs`)
- [ ] Reading pass: spec merged (docs/design/reviews/2026-12-16-reading.md, measure 34 em and quote rule decided by the user 2026-12-16); build its eight steps after 0.7.0
- [ ] README screenshots (`docs/images/screenshot-dark.png`, `-light.png`): recapture on the topic page once it is fitted, both themes, questions sample

## Menus and commands
- [ ] Context menus of 4.10.6 still to build: page tab, pinned tree rows, inbox note, timeline entry, and the tree rows' New topic, Set Report to... and Start Claude Code here (menus.md 4.10.13)
- [ ] Key handlers still outside the keymap (row keys, Attach, Dictate, terminal copy and paste): their hints come from the documented table in `command_keys.rs` until they become bindings
- [ ] Menu items whose command does not exist yet, each with its spec in menus.md 4.10.13
- [ ] Menu fades of 4.10.7, with the polish build
- [ ] Not verified with real input: `Alt` tap, `AltGr`, `F10`, `Alt+letter`, arrows and type-ahead, a click outside, `Alt`+click and `Alt+Tab` (the logic is unit-tested on `MenuBarState`), pointer hover between titles and into submenus; macOS at runtime (tests only)

## Design system audit (2026-12-16)
- [ ] Four-states, left from the error fixes: the updater window's `update.failed` before it opens the app; the terminal dock's loading line after 400 ms; a preferences save failure (`preferences.rs`) toasts instead of a log line; the Knowledge base empty state's action "New document from file..." once `cmd.kb_from_file` is built (components-knowledge.md 5, not built yet)
- [ ] Polish build after the menu bar build (gpui-engineer): overlay fades by opacity, text field focus halo, empty-cell dash, filter dropdowns, overdue and waiting words in `text.secondary`, pressed rows, off-scale gaps (review, section 2)

## Vault (ADR 0018)
- [ ] Stage 1 views, left: the generator popover (options, length) instead of the default value; custom fields (add, rename, remove, public or sealed); Settings > Vault (auto-lock time, Replace recovery key, Change master password); a command that needs the unlock completing after it; `Esc` on an untouched new entry removing it; undo of vault edits; palette entry commands (Go to vault entry..., Copy and Reveal by kind, Move vault entry to..., Change kind...); a group header's "New entry here"; Import .env file...; Print...; the access region and activity (with stage 2); the list on `Shape::lazy` for long vaults
- [ ] Stage 2: agent side merged (`fill_credential`, `vault_list`, `acta mcp vault`, setup deny rules); left: the app's broker (policy, approval bar, audit, decrypt), and before wiring it: one-time-code masks expire a few minutes after the fill outside the 64 slots, the fill check reads the length from the accessibility tree instead of a page script, a self-submitting code form is not reported as `unconfirmed`, a clear message for an old WebView2 runtime
- [ ] Stage 3: `vault_http`
- [ ] Certificate or file: choose a file, Save as..., the certificate's subject, issuer and expiry read and watched
- [ ] Stage 1b, left: the backup-passphrase wrap of the vault key (the core has none yet)
- [ ] "Make a recovery key..." enrols Windows Hello in a separate step after the words, and a cancelled Hello prompt there closes silently; components-vault.md line 327 wants the enrolment with the creation flow and its failed form
- [ ] `session_locked` treats a persistent `OpenInputDesktop` failure as a locked session: over RDP or in some VMs the vault may lock again every second; tell a locked desktop from a denied call
- [ ] Stage 4: `vault_run`, import from other managers

## Corporate networks (ADR 0019)
- [ ] System certificates for `ureq` (platform-verifier), one `net` module with system proxy and PAC, proxy into the terminal's environment with `NODE_EXTRA_CA_CERTS`, Settings > Network with Test connection (components-app.md 5, Settings > Network; catalogue 10.4.28)

## Handover to a colleague
- [ ] Whole-epic count line as two lines, the count with the epic and `handover.whole.note` (components-app.md 5, Hand over topics dialog; catalogue 10.4.28)
- [ ] Import "Into" a chosen project and the per-record "Show what changes" list (components-app.md 5, Import; catalogue 10.4.28)
- [ ] After 0.7.0: an import keeps the receiver's local pointers when the file has none (components-app.md 5, Import, Local pointers are kept; `exchange.rs` merge)
- [ ] After 0.7.0: the dialog's tree rows (status glyph, checkbox aligned with the body text), its height in small windows, and only the topics it showed go (components-app.md 5, Hand over topics dialog: Rows, Height, What the dialog showed is what goes)

## Maintenance
- [ ] Split the largest app files when next touched (`shell.rs` 7,800 lines, `record_page.rs` 4,900, `agent/tools.rs` 4,000): agents pay for them in context
- [ ] `acta-ui` (148,000 vendored lines, ADR 0017): check upstream gpui-component and gpui-base fixes at each GPUI bump

## By hand, with the user
What no agent can verify (real keyboard and pointer, real sign-ins, real apps, other machines). The minimal list to run before a release lives in the "Acta: hand checks" artifact; this is the full backlog.
- [ ] v0.7.0 build: chat panel and agent browser placement, clipping, focus handback, a real page; typing and IME
- [ ] Embedded terminal: rendering, input, resize, scrollback, copy and paste, links; live Claude Code there: hooks, presence, plan usage, `--resume` after relaunch, Mention in Claude Code (bracketed paste, a path with a space), `Ctrl+-`
- [ ] Chat panel: a real sign-in, keyboard handoff while the page has focus
- [ ] Agent browser: Stop/Resume/Done, a real sign-in, the blocked-sites setting, DevTools window
- [ ] Pointer and keys: tree and layout drag and drop, overflow chevrons, palette and capture modality, fold toggles and bracket keys on AZERTY, due-date picker, Overview clicks, trash multi-selection
- [ ] Editor: IME, AZERTY dead keys and `Mod+Shift+digit`, pointer selection and bubble, task boxes by click, HTML paste from browsers, Word, Google Docs, Notion
- [ ] Attachments: real clipboard paste, drop from the file manager, Open with on a PDF and a `.docx` (save, Done, Keep editing, Word letting go)
- [ ] Data dialogs in the running app: Back up and Import with a passphrase, Hand over topics (pointer, Space and arrows, a real save and an import on a second computer), Reset Acta, key-loss recovery screen, live refresh from a second process, a renamed working folder followed
- [ ] Updater: ready and failed states of the indicator, `Update.exe --silent` on a real update
- [ ] Dictation: French and English with Small, blocked microphone, focus loss, Large turbo on the GPU, 5 s phrase timing
- [ ] Ready for Claude Code: real installs (Git, GitHub CLI, Claude Code) on a clean account; Linux `sudo`; macOS `xcode-select`
- [ ] Transcripts: real Teams, Zoom and Meet exports
- [ ] Vault: Windows Hello creation, unlock and re-enrolment, Copy clearing the real clipboard after 30 s (and not when something else was copied since), Paste .env from the real clipboard, a real sign-in through `fill_credential`, the approval bar while typing elsewhere
- [ ] Corporate network: a real proxy with a PAC file and TLS inspection; an NTLM proxy gives the stated message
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
