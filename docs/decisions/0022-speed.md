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

**A thread reads.** `src/main/reader-thread.ts` has a connection of its own and answers the page's queries. It starts 1.5 s after the window, so as not to slow the launch. Commands stay in the main process. Until the thread is there, and if it dies, the main process answers itself (`src/main/reader.ts`). Quitting waits for its connection to close, half a second at most. The thread is not given the key: it asks the system for it, as the app does.

**An answer is a text and a tag** (`src/core/answer.ts`). A text crosses threads and processes in one copy. The page sends back the tag of what it holds, and hears nothing more when nothing changed. The type system refuses a query whose value JSON would change, except the few that carry a file's bytes.

Two queries stay in the main process: they keep something in memory for a command that follows (`vault.stateOf` for undo). They are listed in the same file, and a new one of that kind must join them.

**The page holds one answer for each question** (`src/renderer/data.ts`), shared by the components that ask it. One request is under way at most, whatever the pace of the changes. A new answer keeps the parts of the last one that did not change (`share.ts`), so that only what differs is drawn. An answer that nothing shows is kept until the data changes, up to 60, those that can hold a whole file never. A page that opens on it shows it at once and asks again, for what depends on the day or on the disk.

**A change says what it concerns** when it is narrow: marking a page as read asks again for the unread marks only.

**Launch.** The queries of every launch travel with the first message. Chromium keeps the compiled code of `acta://`. Marks (`acta:tree`, `acta:page`) say when the tree and the page are drawn.

**Queries.** Counts are one grouped join. The trash finds its entries by two indexes. A text over 50,000 characters is quoted around its first match by our own code: FTS5 scores every place of it.

**Budgets.** `npm run perf` drives the real app through Chromium's protocol, with real key events, and times from the event to the frame. CI runs it on Linux and fails over a budget, set at about twice what is measured there so that only a real loss fails. The aims stay those of `docs/design/interaction.md` 6.3.

## Alternatives
- A process instead of a thread: about 40 MB more, for the same answers.
- All SQL in the thread, commands too: every command becomes asynchronous for the main process, which needs some at once (quitting, the vault), for writes that take a millisecond or two.
- A state library: `useSyncExternalStore` does it in 200 lines.
- A larger SQLite cache: emptied by each commit of another process, it helps when nothing happens.

## Consequences
- About 12 MB more memory: 185 MB as on an 8 GB machine, under the 250 of 0021.
- A value given by `useQuery` is shared: changing it in place changes it for everyone.
- An answer that says the same no longer draws again: an effect that must run at each change reads `useRevision()`.
- Left for a next schema step: an index of the trashed entries and a covering one for the topics' tree.

## Evidence
Linux container, 4 cores, drawn on the CPU, median unless said:

| | before | after |
|---|---|---|
| Launch, to tree and page | 1,628 ms | 640 ms |
| Open a topic | 3,945 ms | 56 ms |
| Open it again | 559 ms | 56 ms |
| Main process while Claude Code writes 10 times a second (p95) | 4,627 ms | 2 ms |
| Palette, per key | 32 ms | 24 ms |
