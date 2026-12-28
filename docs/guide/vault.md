# The vault

The vault keeps passwords, keys and other secrets next to the project they belong to. They are encrypted a second time, and only you can open them.

## Create it

Use Tools › Create the vault….

**On Windows**, the vault opens with Windows Hello: your PIN, your face or your fingerprint. If you have no PIN yet, Acta sends you to the Windows settings first.

Acta then shows your **recovery key**: 24 words that open the vault if Windows Hello is reset, or on another computer, with a [backup](#backups). They are shown only once. Print them, or keep them on another device.

**On macOS and Linux**, you choose a master password. Write it down in a safe place.

> [!IMPORTANT]
> Nobody can recover the vault for you. On Windows, its values are lost if you have neither Windows Hello nor the recovery key any more. On macOS and Linux, they are lost if you forget the master password. A [backup](#backups) made while the vault was open still has the values. Titles, usernames and sites stay readable.

## Add an entry

Use File › New vault entry and choose its kind: login, API key, server, database, environment variables, certificate or secret note.

- An entry belongs to one project, or to all projects. A new one goes to the project you are working on.
- "Set…" writes a secret value. "Generate…" makes a strong one for you.
- For environment variables, copy the text of your `.env` file, then choose "Paste .env". Acta reads the clipboard, empties it, and shows the names it found before adding them.

Go › Go to vault lists all entries. A project that has entries also has its own Vault row in the tree.

### From another password manager

Use Tools › Import passwords… and choose the file your password manager exported. Acta reads the CSV files of Bitwarden, 1Password, KeePassXC, Chrome and Firefox, and Bitwarden's unencrypted JSON. One-time codes and custom fields come too, attached files do not. Before it adds anything, Acta says how many entries it found and where they go: "All projects", unless you choose one under "Into". For several clients, import one file for each, into its project.

Your agent has no access to them until you give it. Keep the other manager until you have checked. The exported file still holds every password in plain text, so do not save it in a synchronised folder: move it to the trash when Acta offers it, then empty that trash.

## Use a value

Choose "Copy" next to the value. Acta clears the clipboard after 30 seconds. On macOS and Linux, a clipboard history app may still keep the value. "Reveal" shows the value for a short time.

Titles, usernames, sites and hosts are not secret values: they stay readable while the vault is locked. Do not put a password in a title.

## Lock

The vault locks by itself:

- after 30 minutes without use, which you can change in Settings › Vault;
- when the computer sleeps;
- on Windows and macOS, when you lock your session, but not on Linux;
- when Acta quits.

Tools › Lock vault locks it at once. Do it when you step away: while the vault is open, a program running under your account could read Acta's memory.

## The recovery key on Windows

- If Windows Hello no longer opens the vault, type "Unlock with recovery key…" in the search field of the title bar, then set up Windows Hello again.
- "Replace recovery key…" makes a new one. The old key stops opening the vault, but still opens the backups made before.

## Your agent and the vault

Your agent does not know an entry exists until you turn on "Access" in the entry itself. It is off for every new entry.

Then tick what the agent may ask for, under "Allowed uses":

| Use | What Acta does | When it asks you |
|---|---|---|
| Sign in on its sites | Fills the fields, in the agent browser | Each time, or once per session |
| Send HTTPS requests | Makes the call itself, only to the hosts you list, or to the entry's sites | Each time, or once per session |
| Run a command with it | Gives the value to the command | **Every time**, showing the exact command |

The entry does not follow a browser profile: check which one is open before you say yes. "Once per session" lasts until the vault locks. The entry's activity keeps every request.

Your agent sees the title, the username, the sites and the names of the fields, never a value. A command you allow does receive the value: read it before you accept, and refuse a script you do not know. If the command prints the value, Acta hides it in what the agent reads. That is a safety net, not a guarantee: a command can still transform the value, write it to a file or send it elsewhere.

## Backups

A [backup](data.md#back-up) contains the vault, still sealed. What opens it on another computer depends on when you made it:

- **vault unlocked**: the backup's passphrase is enough;
- **vault locked**: you also need your recovery key or your master password.

A handover never contains the vault.
