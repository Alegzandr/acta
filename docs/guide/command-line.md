# The command line

`acta` does in a terminal, or in a script, some of what the app does. You never need it to use Acta.

It comes with the app. On Windows it is ready in any new terminal. On macOS and Linux, Acta puts it in `~/.local/bin` the first time it starts: add this folder to your `PATH` if your shell does not find it. `acta --help` lists every command, and `acta link --help` explains one.

## Attach a folder

After [setup](getting-started.md#connect-acta-to-your-agent), your agent knows Acta in any terminal, as long as it starts in a folder that is attached to a project. To attach the git repository you are in, or the current folder outside git:

```sh
acta link
```

With no project yet, this creates one named after the folder. With one project, it uses that one. With several, it lists them with their numbers, for you to name one:

```sh
acta link --project P-1
```

To detach the folder, use `acta link --remove`.

Type `acta link` in your own terminal, not through your agent: it cannot choose one of your projects for a new folder. When it runs `acta`, it only sees the project of its session. Started in a folder that is not attached, it has none, and `acta` then answers for the folder the command runs in.

### Git worktrees

A worktree of an attached repository is recognised by itself. To give it to one topic or one epic, so that the agent starts there with that briefing, run this in the worktree:

```sh
acta link --topic T-42
acta link --epic E-3
```

## Set up your agent

This does the same as Tools › Set up your agent, and takes it back:

```sh
acta setup
acta setup --remove
```

<!-- only with: codex gemini -->
### For Codex or Gemini

Name the agent. Without a name, the command is for Claude Code.

```sh
acta setup --for codex
acta setup --for gemini
acta setup --remove --for codex
```

## Add a document

In the project's folder, this adds a text to its [knowledge base](knowledge.md):

```sh
acta kb import architecture.md
```

## Back up and import

`acta export` makes a [backup](data.md#back-up), the same as File › Back up….

```sh
acta export my-work.acta-backup
acta export client.acta-backup --project P-1 --no-files
acta import my-work.acta-backup --dry-run
```

The passphrase is asked for, and never shown. `--no-files` leaves attached files out. `--dry-run` says what an import would change, without writing.

### Back up on a schedule

Acta does not make backup files by itself, but your system can. `--passphrase-stdin` reads the passphrase from the first line of the input, so that it never shows in the command. On macOS and Linux, put this in a script, `acta-backup.sh`. Replace the first command with the one your password manager gives to print a password:

```sh
#!/bin/sh
mkdir -p "$HOME/backups"
your-password-tool read acta-backup |
  "$HOME/.local/bin/acta" export "$HOME/backups/acta-$(date +%F).acta-backup" --passphrase-stdin
```

Then have cron, launchd, a systemd timer or, with a script of its own, the Windows Task Scheduler run it. Acta can be open or closed.

- Run it once by hand, then check the file with `acta import … --dry-run`. A failure ends with an exit code other than 0.
- On Linux, the key of the database is in the system's password store, which is open only while you are signed in: choose a time when you are.
- Each file needs a new name: `acta export` refuses to replace one. Delete the old ones yourself.
- The vault is locked in a script: on another computer, its entries also need your recovery key or your master password.

## Snapshots

```sh
acta snapshot list
acta snapshot restore latest
```

See [Snapshots](data.md#snapshots) before you restore one: it replaces everything.
