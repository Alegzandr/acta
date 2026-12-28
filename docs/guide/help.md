# Problems and questions

Something is not where you expect it, or does not work. Find your question here: each answer says what to do now, and links to the rest.

## I cannot find something

### I wrote a note and it is gone

It is in the inbox of another project, most likely: a note goes to the project you were in. Press `Mod+K` and type a word of it: this searches the text of every note, in all projects. If the note was filed, look under "Filed" in the Inbox: it links to where it went. If you closed the window without saving, open "Capture a note" again: your draft is still there.

### A topic or a project has disappeared

Look in this order:

1. Under the line "closed" of its project, in the left sidebar: done and dropped topics are folded away there.
2. In the Trash, at the bottom of the left sidebar. Deleted things stay there for 30 days: select them and choose "Restore".
3. With `Mod+K`, by a word of its title. It may have moved to another epic.

### Everything has disappeared

If it is only the layout, use View › Reset layout. If a project is really empty, look in the trash. If that does not help, a [snapshot](data.md#snapshots) brings back an earlier day.

### I deleted something by mistake

`Mod+Z`, at once. Later, use [the trash](data.md#the-trash).

## I want to correct something

### My agent wrote something wrong

Right-click the entry to edit it, change its type or delete it. Then tell the agent too, so that it does not repeat it: "this is wrong, the deadline is in March". If it learned something false, see [What needs checking](knowledge.md#what-needs-checking).

### A meeting was processed badly

Delete what is wrong from the transcript's page, then [process it again](transcripts-and-voice.md#process-it-again).

### Notes were filed in the wrong place

Under "Filed" in the Inbox, put the note back, then file it again. To move a whole topic, drag it to another epic in the left sidebar.

## My agent

### It does not start, or does not answer

1. Read the terminal: its own message is there.
2. Open Settings › Your agent. Every required row must be ticked: installed and signed in.
3. In Settings › Network, choose "Test connection". Behind a company network, see [Networks and proxies](network.md).
4. Use Tools › Restart your agent.

If it says that you have reached a limit, that is your subscription's: wait for the time it gives.

### It does not know my project

It must start from a page of the project: choose "Start your agent" at the top of it. In your own terminal, the folder must be [attached](command-line.md#attach-a-folder). If it still says nothing of Acta, run Tools › Set up your agent again.

### Can I use Acta without an agent?

Acta is made to work with one. Without it, notes, topics, questions, dates and reports still work: you file your notes [by hand](notes.md#file-by-hand).

## Acta

### Acta does not update

It updates when it starts, so quit it and open it again. Your version is in Settings › About. If it stays behind, download the latest from the [install page](https://acta.alegzandr.com/install/): your data stays. On a company network, see [When something fails](network.md#when-something-fails).

### Can my team share a project?

Not live: each Acta is on one computer, with no server between them. You can [hand topics over](data.md#hand-over-topics), again and again if needed, or [export a report](clients.md#export-for-the-client).

### Can I use it on two computers?

Not at the same time. You can [move](data.md#move-to-another-computer) from one to the other, but nothing synchronises them.

### Was my message sent?

Not by Acta, which only opens a draft. Look in the "Sent" folder of your mail app, or in Teams. See [Write to someone](people.md#write-to-someone).

### I forgot a password

- **The passphrase of a backup**: nobody can recover it. Make a new backup.
- **The master password of the vault, or Windows Hello**: see [the vault](vault.md#create-it).

### Report a problem

Write it in the [issues on GitHub](https://github.com/Alegzandr/acta/issues), with your version and your system. They are public: leave out names and content.
