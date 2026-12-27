# Acta

Local-first desktop app that complements Claude Code, and Codex or Gemini for whoever turns them on (ADR 0023): a project tracker for the human and a structured, scoped memory for the agent. Electron + React + TypeScript, Windows / macOS / Linux. No Rust: the earlier Rust + GPUI app (0.7.0 and before) was rewritten in December 2026 (ADR 0021).

## Where things are
- `src/core/` - everything about the data, no Electron and no DOM: the encrypted store, migrations, keys, import of 0.7 data. `store/store.ts` holds the SQL helpers, each domain is a module of functions that take the `Store` first. `api.ts` lists what the page may call, and is the only door.
  `providers/` is Codex and Gemini, `claude/` Claude Code.
- `src/main/` - the app's process: window, IPC, updates, preferences. `src/preload/` - the bridge, nothing else. `src/cli/` - `acta`, the MCP server and the hooks, on the same core.
- `src/renderer/` - the page. `design/` is the design system (plain CSS, components that take data and callbacks, no IPC): the only place with colours and sizes. `pages/` and `shell.tsx` connect it to the data.
- `src/shared/` - what the processes share: routes, preferences, and the strings (`i18n/en.json`, `fr.json`).
- `tests/` - Vitest. `fixtures/acta-0.7.0` is a made-up database of the Rust app.
- `scripts/` - `build.mjs` (app), `cli.mjs` (`acta` as one executable), `package.mjs` (packages), `memory.mjs` (memory of the running app), `perf.mjs` (its speed).
- `PLAN.md` - open work only, one line per item (what is left, never how it was built). Build notes and items that are done and verified go to `docs/plan-history.md` (read that only to learn how something was built). Checks only the user can make go in its "By hand, with the user" section.
- `DESIGN.md` - the design system (tokens, type, components, never-list), from the user's own file; the behaviour of each screen, journeys and layouts are in `docs/design/` (`electron.md` wins over the others, `gpui.md` indexes the GPUI-era parts), load only the part a task needs. UI code must conform to them.
- `site/` - the website (GitHub Pages): built from `docs/guide`, `text.mjs` and films of the real app. Its `README.md` says how to build it and film.
- `docs/guide/` - the user's guide, shown in the app (`F1`), in English and in `fr/`: what people see changes in both and in `CHANGELOG.md`, in the same branch.
- `docs/decisions/` - ADRs, one file per decision, indexed in its `README.md`. Many are long: read the `Status:` line and the `## Decision` section first. Those before 0021 name Rust crates: what they decide still holds unless 0021 says otherwise, how it was built does not.
- `.claude/agents/` - the team.
- The Rust sources, for reference: `git worktree add --detach ../acta-rust 026e1aa`. Read them for behaviour and test cases; do not translate line by line.

## Conventions
- Everything in English: code, docs, commits.
- Commits: imperative subject, no co-author trailers, no generated-by lines.
- Sample and test data uses the name "Alexandre".
- Before any commit: `npm run check` (types, Biome, tests). `npm run fix` formats. `npm run test:web` checks the chat's and the agent browser's views in a real Electron (Linux: under `xvfb-run`). `npm start` runs the app, `npm run dev` rebuilds on change.
- Run the app with `ACTA_DEV_KEY_FILE=1` and an `XDG_DATA_HOME` (Windows: `LOCALAPPDATA`, macOS: `HOME`) of its own, never on real data. Look at screens with Playwright's `_electron` under Xvfb.
- Native modules are loaded through `src/core/native.ts` only, and laid out for packaging by `scripts/native.mjs`. A new dependency needs a reason: what it saves, what it adds in memory and in package size.
- Memory is a feature: 250 MB private for the whole app on an 8 GB machine (`npm run memory`). Long lists are virtualised, heavy parts load with `import()` when first shown, nothing polls or animates at rest.
- Speed is a feature (ADR 0022): `npm run perf` drives the real app on years of made-up data, `-- --check` fails over a budget, as CI does. Nothing slow in the main process; a query is one JSON-able value (`core/answer.ts`), read in a thread; no sub-select for each row of a list, join a grouped count. In the page, `useQuery` shares one answer: never change it in place, and an effect that must run again at each change reads `useRevision()`.
- `better-sqlite3-multiple-ciphers` stays at its pinned version: later ones damage encrypted databases (see `src/core/copy.ts`). A key never goes to the Linux kernel keyring, which forgets it (see `src/core/keys.ts`).
- The page is sandboxed under a strict CSP: no inline script, no remote code, no Node. IPC arguments are checked where they arrive.
- Branch workflow: each agent works on its own branch and commits there. Agents never touch `main`.
- Several sub-agents may work in parallel when it helps (user, 2026-12-15), as long as quality does not drop: independent work only, every branch still reviewed by someone who did not write it.
- The lead orchestrates: assigns work, has every branch reviewed by the `reviewer` agent (who did not write it), merges into `main`, pushes, and verifies the result (local checks, then CI).
- Agent-facing output (MCP, CLI, hooks) is compact by design: summaries first, pagination, no dumps.
- An agent that is off shows nowhere. A text that names one takes `{agent}` and has a `.several` variant; what an agent reads for Claude Code never changes for the sake of the others.
- No plaintext user data or key material on disk, in logs or in process arguments.
- Zero budget: the user pays for nothing. No code signing, no paid services or runners. Builds are unsigned by decision.
- Headless Claude Code runs (`claude -p`) are allowed for testing the integration: they draw on the user's subscription quota, not money. Use Haiku unless the test needs more, keep runs few, and state the count in your report. Never set or use an API key.
- Nothing that cannot be undone without asking the user.
- The lead's machine is in use while agents work. Never send synthetic keyboard or mouse input, never bring a test window to the foreground or take focus. Test windows are driven by window messages or the app's own test hooks, and captured with PrintWindow. What needs real input is left unverified and reported.
- Housekeeping: close every Acta (or other) window you start as soon as you are done (WM_CLOSE, verify the process exited). Delete your worktree when your branch is merged.
- `preferences.json` (theme, language, pane sizes, open tabs and tree expansion) may live outside the encrypted database: it holds settings and opaque record ids or fixed page keys only, never titles, paths, drafts or any content.
- `<data dir>/open` holds decrypted working copies of attachments opened in another app (ADR 0012, amendment 2026-11-25): synced back encrypted and deleted when the app lets go, when Acta quits and at the next start. It is the third accepted exception to the plaintext rule.
- The web view profiles of the chat panel (ADR 0009, `<data dir>/webview`) and of the agent browser (ADR 0010, `<data dir>/agent-browser`) are the accepted exceptions to the plaintext rule: their cookies are managed by Chromium, in Acta's data directory. So are the browser's other profiles and what its extensions keep there (ADR 0026, `<data dir>/agent-browser/profiles`, by opaque id).
- Only the user installs, updates or removes a browser extension: never an agent, a page or an import. An Electron `webRequest` listener on a browser session turns off the extensions' own request rules (see `src/main/web/extensions/gate.ts`).

## Cloud sessions
Since 2026-12-24 the queue is worked from Claude Code on the web (Linux), to leave the user's machine free. There:
- Set up with `npm ci`; `npm run build` then `xvfb-run -a npx electron --no-sandbox .` shows the app.
- Windows and macOS code is compiled and tested by CI only: push the branch (CI runs on every branch) and merge once it is green. What needs a real Windows or macOS screen, Windows Hello or a web view goes to PLAN.md, "By hand, with the user".
- The lead merges and pushes as usual; if pushing `main` or a tag is refused there, use a pull request, and ask the user for the tag. Delete merged branches: only `main` stays on the remote.
- Reply to the user in French. Decide without asking, except for what cannot be undone, costs money, or only they can do.
