# 0024 - Export for the client

Status: accepted (hand checks pending). Amends 0006, for which a backup was the only export.
Date: 2026-12-25

## Context
A consultant tells a client where a project stands, every week and at its end. Acta holds the answer (topics, decisions, open questions, due dates) beside what the client must never read: the vault, notes on people, rates, what was tried. Copying by hand is what Acta was meant to save, and a copy made in a hurry is how private words leave.

The reader has no Acta. The words are the user's and the agents', written for themselves.

## Decision

**File > Export for the client…**, and the same command in the menu of a project: Word or PDF, for the whole project or the last 7 days.

**What is seen is what leaves.** The project is read once, when the dialog opens. The page makes a document of it (`ClientDoc`: headings, texts, tables, and nothing else), draws it as the sheet the client will get, and sends that object to the main process, which only writes it down. Nothing is read again between the sheet and the file.

**What may be offered** is a list in one place (`src/core/store/client-doc.ts`): the titles, statuses and due dates of topics, their decisions, the open questions, their current state and the tasks left in them. Never the vault, notes, progress, discussions, knowledge, transcripts, the links of the project, files, folders or the trash. A new kind of record is not in the document until someone adds it there.

**Topics are the scope.** Unticking a topic takes away its decisions, its questions, its state, its tasks and its place in the counts. Drafts and dropped topics start unticked. So do states and tasks, always: agents write them for the next session, not for a client.

**What was left out stays out.** What the user unticked is kept for each project (`clientdoc.P-<n>` in `meta`, ids only, on this computer only) and is unticked the next time. A question answered meanwhile, or a topic back from the trash, is still left out. What is new since then is ticked, and on the sheet.

**A text loses what does not show.** HTML comments go, a picture is its words in brackets, the address of a link is written beside it, and a link that is not to the web is its text only.

**No record is named by its number** (`src/renderer/client-doc/refs.ts`, amendment 2026-12-25). `R-1` or `T-12` means nothing to the reader, and tells that there is something behind it. As a source, it goes with its punctuation: alone in brackets, after "see" or its like, or a meeting, an entry or a document at the start or the end of a text. "(kickoff, R-1)" is "(kickoff)". In a sentence, a topic or an epic that is in the document gives its title, another record what it is ("another topic", "the meeting"). A topic left out never gives its title. Only a number that a record of Acta has is touched, and in a sentence only those of topics, epics, questions, meetings, documents and decisions: `A-4` or `C-19` are more often the client's own words, as `N-1` is last year everywhere, and stay. So does the name of the project. Code, links and addresses are not changed. It is done on the finished document, so the sheet and the file agree.

**A week starts with what moved in it**: "Topics this week" has the topics created in it, those whose status, state or due date changed and those with a new entry, "Other topics" those that are only open.

**The file is not encrypted**, since its reader has nothing to open it with. It is the user's explicit choice of place, as a document saved from the knowledge base, and the dialog says so. Acta writes no other copy.

**Word is written by our own code** (`src/main/client-doc/docx.ts`, about 300 lines with its archive): real headings, lists and tables that the user can go on editing. **PDF is Chromium's**, from a page without scripts or network, in a session kept in memory.

## Alternatives
- A library for Word (`docx`, 1 MB and more): most of it is for what this document does not have.
- Turning HTML into Word: opens with warnings, and its styles cannot be edited.
- One page of ready text by an agent: it would choose what leaves, and it costs quota.
- Leaving out what looks private by its words: it would be wrong some day, and trusted until then.

## Consequences
- A decision written for oneself is ticked by default: the user must read the sheet. That is why it takes most of the dialog.
- The document is in the language of the app, its content in the language it was written in.
- The file is made in the main process: under a tenth of a second for a usual project. On 3,000 long decisions Word took 0.7 s and PDF 30 s, with stops of up to 2.7 s. If projects of that size are exported, the work goes to a thread.
- To check by hand: the file in Word itself, on Windows and macOS, and saving over one that Word has open.
