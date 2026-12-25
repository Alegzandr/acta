# 0022 - Speed: a thread that reads, shared answers, budgets

Status: accepted. Amends 0021 (queries in the main process, `useQuery` that reloads what is shown).
Date: 2026-12-25

## Context
The user asked for the speed of VS Code. On years of made-up data (20 projects, 5,000 topics, 50,000 entries, a document of 600 KB, `tests/perf/seed.ts`) the app was far from it: 1.6 s to launch, 4 s to open a topic, and a main process stuck for seconds while Claude Code wrote.

Three causes, none of them in the drawing:
- 0021 took queries for "under a millisecond". Several counted with a sub-select for each row, and a commit by another process empties SQLite's page cache: each query then decrypts again every page it reads. Its cost is the number of pages it touches.
- Every component that asked something had its own request and its own copy, asked again at every change, one behind the other.
- All of it ran in the main process, which also carries the window, the keys and the terminals.

VS Code's design answers the same problems: a main process that never waits, work in other threads or processes, one model shared by the views, code cached for the next start, marks and budgets measured on the real product.

## Decision

**A thread reads.** `src/main/reader-thread.ts` has a connection of its own and answers the page's queries. It is started first of all, and opens the database once the app has (a first start, an upgrade and a reset are the app's own); what it is asked meanwhile waits there. Commands stay in the main process. If the thread dies, or is not open after half a second, the main process answers itself (`src/main/reader.ts`). Quitting waits for its connection to close, half a second at most. The thread is not given the key: it asks the system for it, as the app does.

**An answer is a text and a tag** (`src/core/answer.ts`). A text crosses threads and processes in one copy. The page sends back the tag of what it holds, and hears nothing more when nothing changed. The type system refuses a query whose value JSON would change, except the few that carry a file's bytes.

Two queries stay in the main process: they keep something in memory for a command that follows (`vault.stateOf` for undo). They are listed in the same file, and a new one of that kind must join them.

**The page holds one answer for each question** (`src/renderer/data.ts`), shared by the components that ask it. One request is under way at most, whatever the pace of the changes. A new answer keeps the parts of the last one that did not change (`share.ts`), so that only what differs is drawn. An answer that nothing shows is kept until the data changes, up to 60, those that can hold a whole file never. A page that opens on it shows it at once and asks again, for what depends on the day or on the disk.

**A change says what it concerns** when it is narrow: marking a page as read asks again for the unread marks only.

**Launch** (rewritten the same day, second pass). What must wait for nothing is started at once, side by side:
- `main.ts` is 13 KB: paths, switches, the thread, the window. The rest (`start.ts`, 1.1 MB: update check, database, IPC) is a file of its own, read while Chromium starts the page's process. The window stays hidden until its page is loaded and it may show, as an update may be about to replace Acta. Maximizing shows it, so that waits too.
- What the page asks waits in its preload until the main process can answer (`src/main/hold-page.ts`): its modules ask as they load, before the database is open. Meanwhile the thread answers what every window shows and what the pages in front ask (`src/shared/opening.ts`), and the answers travel with the first one.
- The first screen's code is one file, its three faces are asked for with it, and a topic draws six entries in its first frame, the others just after.
- The updater window is a build of its own: in one build, the shared file ran each page's code in the other.

Chromium keeps the compiled code of `acta://`. Marks (`acta:tree`, `acta:page`) say when the tree and the page are drawn: at the frame that follows theirs.

**Drawing without a card.** On a Linux with no graphics device (a virtual machine, a remote desktop) Acta draws on the CPU, as on 8 GB machines (`src/main/graphics.ts`). The system would otherwise load a graphics card made of software, LLVM included: 60 to 70 MB for more work.

**Queries.** Counts are one grouped join. A text over 50,000 characters is quoted around its first match by our own code: FTS5 scores every place of it.

**Budgets.** `npm run perf` drives the real app through Chromium's protocol, with real key events, and times from the event to the frame. CI runs it on Linux and fails over a budget, set at about twice what is measured there so that only a real loss fails. The aims stay those of `docs/design/interaction.md` 6.3.

## Alternatives
- A process instead of a thread: about 40 MB more, for the same answers.
- All SQL in the thread, commands too: every command becomes asynchronous for the main process, which needs some at once (quitting, the vault), for writes that take a millisecond or two.
- A state library: `useSyncExternalStore` does it in 200 lines.
- A larger SQLite cache: emptied by each commit of another process, it helps when nothing happens.

- Keeping the main process's compiled code on the disk: about 45 ms, but the packaged app runs code from its own archive only, and this would run some from the user's data folder. Refused.
- Waiting for the first file served before reading `start.ts`: no gain.

## Consequences
- About 12 MB more memory: 175 to 190 MB as on an 8 GB machine, under the 250 of 0021.
- `start.cjs` has its own copy of what it shares with `main.cjs`: state that both need is in a file of its own, as `home.ts` and `log.ts` are.
- A value given by `useQuery` is shared: changing it in place changes it for everyone.
- An answer that says the same no longer draws again: an effect that must run at each change reads `useRevision()`.

## Evidence
Linux container, 4 cores, drawn on the CPU, median unless said:

| | before | after |
|---|---|---|
| Launch, to tree and page | 1,628 ms | 640 ms |
| Open a topic | 3,945 ms | 56 ms |
| Open it again | 559 ms | 56 ms |
| Main process while Claude Code writes 10 times a second (p95) | 4,627 ms | 2 ms |
| Palette, per key | 32 ms | 24 ms |

Second pass, launches of the two builds in turn (12 each, median), as the container's speed varies by 20% from one minute to the next:

| | before | after |
|---|---|---|
| Launch, 5,000 topics | 567 ms | 521 ms |
| Launch, ordinary database | 550 ms | 533 ms |
| Launch, when the update check takes 300 ms (8 each) | 836 ms | 757 ms |
| Memory drawn on the GPU, which this machine imitates | 261 MB | 247 MB |

On GitHub's Linux runner: 491 ms before, 440 ms after (one run each, on two machines); the budget goes from 1,500 to 900 ms.

The 400 ms of `interaction.md` 6.3 are not reached. An empty Electron window takes 200 to 240 ms in the container. The rest is the page: about 50 ms to load its code, 100 to 130 ms for a first drawing with code that has never run, in which nothing stands out, and 20 to 50 ms to paint. Going lower would mean drawing the window before its content, which moves the wait without shortening it.

Memory on the GPU, by process (Linux, no card, 233 MB that day): main 97, page 51, network 12, GPU 71, of which 45 for LLVM and 9 for Mesa's software card. CI measures 132 MB on Windows and 173 on macOS.

## Amendment, 2026-12-25: the finished app
Measured again with every feature in, on the same data and more: 500 contacts, 300 transcripts, 400 vault entries, 1,500 files, 800 topics in the trash, a repository of 30,000 files and 20,000 commits. Every query and command, 24 screens, each of them while an agent writes 10 times a second, and 20 rounds of all of them.

What was slow, and what was done:
- **Emptying a large trash held the main process.** Each row deleted for good looked for what names it by reading whole tables, the database was checked whole before and after, and 25,000 patterns were tried one by one. Schema 16 adds six partial indexes and nothing else, which the list of the trash uses too. The database is checked whole once, before: when nothing was broken, the commit's own count is enough, otherwise the second check stays. The daily purge keeps both checks and gains from the rest. The local values are read once.
- **Contacts:** merging two read every entry twice to find who was told of what. The same schema step has an index of these events.
- **Memory while it is used:** at rest the app held to its limit, but going through twenty screens took the page to 280 MB until V8 cleaned up, some 20 seconds later. On a machine of 8 GB the page's V8 now runs with `--optimize-for-size`. Long work is 10 to 45% slower there (a document of 600 KB opens in 133 ms rather than 94), what answers a key or a click stays within a frame or two.

| | before | after |
|---|---|---|
| Empty the trash, 750 topics and all they hold | 2,896 ms | 895 ms |
| Delete a project for good | 1,095 ms | 440 ms |
| Merge two contacts | 215 ms | 3 ms |
| Memory after twenty screens, as on an 8 GB machine | 434 MB | 242 MB |

No screen took more than 0.2 s to show, no memory was left behind after 20 rounds (16 MB of objects in the page, stable), no change by an agent held the page or the main process, and the views of the repository never did either.

**Backups and imports** ran in the main process: about a second to read 5,000 topics, 5 to preview or merge them. They now run in a thread of their own (`src/main/exchange-thread.ts`), which lives as long as their dialog and takes what it read with it. It asks the system for the database's key, as the reader does.
- The vault stays in the main process. The merge leaves the entries of another vault as it does when the vault is locked: they wait for the key of their backup, and are sealed again just after, in a second transaction. If that one fails they still wait, and nothing is lost.
- SQLite has one writer. While an import may write, what the page asks to write waits for its end (`ExchangeDesk.writing`); what the main process writes by itself waits in SQLite, up to two minutes rather than five seconds. Reading goes on.
- A preview can be given up: the thread ends and nothing is kept. An import that writes cannot, except by quitting: the thread is ended before anything else is written, and what it did is undone whole.

In the app, on that data: the main process answers within 26 ms during a backup of 4.8 s, within 8 ms while a file is opened, previewed and merged.

Left in the main process: a file attached, 25 ms for each MB.

Left for a next schema step: a covering index for the topics' tree.
