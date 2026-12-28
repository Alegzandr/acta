# Working for clients

You work for several clients at once, and what belongs to one must not reach another. This chapter goes through a mission, from the first day to the last.

## One project per client

Make a project for each client, with its own folder or none. That is what separates them:

| What | From one project to another |
|---|---|
| Notes, topics, decisions, documents, files, transcripts | Separate. Acta's tools keep your agent in its project. |
| Contacts and vault entries | Separate, unless you set one to "all projects". |
| Working folders | Separate in Acta. But a command you allow your agent to run can open other folders, and ask `acta` about another project. |
| Sign-ins in the agent browser | Shared, unless you make [a profile for each client](browser.md#several-profiles). |
| The chat and the browser's extensions | Shared: the same for all. |

Three habits help:

- Look at the name of the project in the window when you [capture a note](notes.md#capture-a-note).
- Check the [profile](browser.md#several-profiles) beside the address in the agent browser: it does not follow the project.
- Start the agent from a page of the client. Without a project, it knows nothing from Acta.

The folder of a project without one, in `acta-projects`, carries the project's name. If the client's name must not appear on the disk, use a code name.

## Set up a mission

1. Create the project, then add the client's addresses with "Link" under the title: environments, boards, shared files.
2. Put the accesses you receive in the [vault](vault.md), in that project.
3. Add the people as contacts, with the way to address them.
4. Write what you know in notes, and choose "File with your agent".
5. Tell your agent the client's rules, so that it keeps them: "remember that no personal data goes in the documents".

## What to tell your client

Clients often ask where their data goes. This is what you can answer:

- Acta stores everything on your computer, in an encrypted database. There is no Acta server.
- What your agent reads to work goes to its provider, under the terms of **your** subscription. It can read everything in the project, transcripts included.
- The agent keeps a readable copy of its conversations on your computer, and its provider keeps one for a time.
- Passwords in the vault are not shown to the agent.

Turn on your system's disk encryption (BitLocker, FileVault) before you promise anything: it covers what Acta cannot.

So ask the client before your agent works on their documents, and check in your subscription whether your conversations may be used for training. [Privacy](privacy.md#what-leaves-this-computer) says where. Keep what must not leave out of the project: your agent can read all of it.

## Export for the client

A report for a client, without giving them Acta:

1. Open the project, then use File › Export for the client….
2. Choose the whole project or the last 7 days, and Word or PDF.
3. Untick what the client must not read. The sheet beside the list is exactly what the file will say: read it.
4. Save the file, and send it as you like.

It has the status of the topics, the decisions, the open questions and what is left to do. What came out of a meeting, even a private one, can be among the decisions. Unticking a topic also takes away its decisions and its questions. The “Current state” text and the tasks of a topic start unticked, because your agent writes them for itself. Acta remembers your choices for the next time.

The vault, notes, progress, knowledge, transcripts, links and files are never in it, nor are Acta's own numbers, such as `T-12`. The file is not encrypted: anyone who has it can read it.

A report that your agent writes for you is another matter: it can use anything in the project. Read it as closely before you send it.

## Hand over to a colleague

See [Hand over topics](data.md#hand-over-topics): it makes a file with the topics you choose, which your colleague opens in their Acta.

## At the end of a mission

To leave nothing of a client on your computer, go through this list. Give back or export what you owe first: most of it cannot be undone. If you used Acta 0.7 or earlier, delete [its old folder](privacy.md#remove-everything) too: it holds a full copy.

1. **What was set to "all projects".** Look through Go › Go to contacts and Go › Go to vault, and delete what is the client's.
2. **The project.** Delete it: everything in it goes with it. In the trash, use "Delete permanently…" on all of this, and tick "Also delete the snapshots" for the last thing you delete. Acta makes one new snapshot of what stays, then deletes the others: your other projects can no longer go back to an earlier day.
3. **The agent browser.** Delete the client's profile in Settings › Browser, then quit Acta and open it again: its files go at that moment. If you had none, "Clear browser data…" signs you out of everything in the current profile.
4. **The working folder**, and the one in `acta-projects` if Acta made it. Acta never deletes your files.
5. **Your agent's conversations.** The agent keeps them on your computer, and its provider keeps its own copy: see [What is not encrypted](privacy.md#what-is-not-encrypted). The way to delete both is in [Erase your agent's conversations](privacy.md#erase-your-agents-conversations). Delete those of the chat on the provider's site.
6. **Your files.** Make a new backup first, for your other projects, then delete the ones that hold this project. Then the reports, handovers and transcripts you had saved, and the copies your system makes, such as Time Machine.
7. **The accesses themselves.** Ask the client to close your accounts and to change the passwords you knew.

Already deleted the project for good, without the snapshots? Use Settings › Data › "Delete snapshots…".
