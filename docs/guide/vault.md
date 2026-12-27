# The vault

The vault keeps passwords, keys and other secrets next to the project they belong to. They are encrypted a second time, and only you can open them.

## Create it

Use Tools › Create the vault….

**On Windows**, the vault opens with Windows Hello: your PIN, your face or your fingerprint. If you have no PIN yet, Acta sends you to the Windows settings first.

Acta then shows your **recovery key**: 24 words that open the vault if Windows Hello is reset, or if you change computers. They are shown only once. Print them, or keep them on another device.

**On macOS and Linux**, you choose a master password. Write it down in a safe place.

> [!IMPORTANT]
> Nobody can recover the vault for you. On Windows, its values are lost if you have neither Windows Hello nor the recovery key any more. On macOS and Linux, they are lost if you forget the master password. Titles, usernames and sites stay readable.

## Add an entry

Use File › New vault entry and choose its kind: login, API key, server, database, environment variables, certificate or secret note.

- An entry belongs to one project, or to all projects. A new one goes to the project you are working on.
- "Set…" writes a secret value. "Generate…" makes a strong one for you.
- For environment variables, copy the text of your `.env` file, then choose "Paste .env". Acta reads the clipboard, empties it, and shows the names it found before adding them.

Go › Go to vault lists all entries. A project that has entries also has its own Vault row in the tree.

### From another password manager

Use Tools › Import passwords… and choose the file your password manager exported. Acta reads the CSV files of Bitwarden, 1Password, KeePassXC, Chrome and Firefox, and Bitwarden's unencrypted JSON.

The exported file still holds every password in plain text: move it to the trash when Acta offers it, then empty that trash.

## Use a value

Choose "Copy" next to the value. Acta clears the clipboard after 30 seconds. "Reveal" shows the value for a short time.

Titles, usernames, sites and hosts are not secret values: they stay readable while the vault is locked. Do not put a password in a title.

## Lock

The vault locks by itself:

- after 30 minutes without use;
- when the computer sleeps;
- on Windows, when you lock your session;
- when Acta quits.

Tools › Lock vault locks it at once. Do it when you step away: while the vault is open, a program running under your account could read Acta's memory.

## The recovery key on Windows

- If Windows Hello no longer opens the vault, run "Unlock with recovery key…" from the palette, then set up Windows Hello again.
- "Replace recovery key…" makes a new one. The old key stops opening the vault, but still opens the backups made before.

## Claude Code and the vault

Claude Code does not know an entry exists until you turn on its access, in the entry itself. Access is off for every new entry.

Once it is on, sessions that work where the entry belongs see its title, username, sites and the names of its fields, never a value. They can ask to use it, in the ways you allow:

- sign in to the entry's sites, in the agent browser;
- call an API, only on the hosts you list, or on the entry's sites if you list none;
- run a command that needs the value. You approve each command.

Acta shows the request and waits for your answer. You choose whether it asks each time or once per session, until the vault locks, except for commands: they always ask. The entry's activity keeps every request.

Claude Code is never shown the value: Acta fills the field or makes the call itself. A command you allow does receive it, so read the command before you accept.

## Backups

A [backup](data.md#back-up) contains the vault, still sealed. To open it on another computer, you need the backup's passphrase, then your recovery key or your master password. A handover never contains the vault.
