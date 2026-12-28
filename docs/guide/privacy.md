# Privacy

Acta keeps what you write on your computer. Only [what your agent reads](#what-leaves-this-computer) goes to its provider. There is no Acta account, no Acta server and no usage tracking.

## What is on this computer

All your records are in one encrypted database: projects, notes, attached files, knowledge, contacts, transcripts. The snapshots are encrypted in the same way. For the methods, see [Which encryption](#which-encryption).

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\ActaStore` |
| macOS | `~/Library/Application Support/Acta/store` |
| Linux | `~/.local/share/acta/store` |

Where the key of the database is depends on the system:

- **Windows**: in Windows Credential Manager.
- **Linux**: in the Secret Service, the system's password store. If there was none when Acta created its database, the key is in the file `acta.key`, in the data folder.
- **macOS**: always in the file `acta.key`, in the data folder.

When the key is not in the data folder, someone who copies that folder cannot read your data. When `acta.key` is in it, they can: do not share a copy of the folder.

On every system, turn on the encryption of your disk: some things below are not encrypted by Acta.

In no case does this protect your data from a program that runs under your own account. That includes your agent. Acta's tools and the `acta` command keep it in its project, which stops a mistake, or a text that misleads it. But a command you allow it to run has all your rights: it can open any file you can, and one written to get around Acta's limits would. Read what it asks. For passwords and keys, use the [vault](vault.md), which has its own lock.

## What is not encrypted

- Your settings, the layout, the list of open tabs and the usage percentages of your plan. They hold no title and no text.
- `linked-folders`: fingerprints of your working folders, so that a session of your agent knows at once whether Acta knows its folder. The paths themselves are not in it.
- The cookies and site data of the chat and of the agent browser, in the data folder, as any browser keeps them. What an extension keeps is there too.
- An attached file, while you have it open in another app. See [when the copy is deleted](notes.md#work-with-attached-files).
- Files you save yourself, with "Save as file…" for example.
- The folders Acta makes in `acta-projects`, in your home folder, for projects that have none. Each has the name of its project, and holds what your agent writes there. To keep a name off the disk, choose a folder yourself first.
- The log. It holds technical messages, not your text.
- Your agent's own conversations. The agent, not Acta, stores them on your computer, and they include what it read from Acta. Claude Code keeps them in plain text in `~/.claude/projects/`, for 30 days by default: the setting `cleanupPeriodDays` changes that. See [its documentation](https://code.claude.com/docs/en/data-usage).

Your working folders are yours. Acta writes only one file there, `.claude/settings.local.json`, for Claude Code's memory setting and the commit rules, and tells git to leave it out.

## What leaves this computer

**What your agent reads goes to its provider**, such as Anthropic for Claude Code. When it works with Acta, the briefing and the records it looks up become part of its conversation, like the files it reads. This includes your name and job title, and the contacts named in the work. The terms of your plan with that provider apply.

What your agent does not read stays here. Acta's tools give it nothing from your other projects, except the contacts and vault entries you set to "all projects". In the project it works on, it can look up everything, transcripts included. To keep something away from it, do not write it in a project it works on. It does not see the values in the vault, but a command you allow can [receive one](vault.md#your-agent-and-the-vault). It reads the title, username and sites of the entries whose access you turned on.

The other connections are in [Networks and proxies](network.md#what-acta-connects-to). None of them carries your records, except what you push with git, the messages you open in Outlook or Teams, and what your agent types in a page or [sends with a vault entry](vault.md#your-agent-and-the-vault), once you allow it. Looking for an update sends no identifier of you or of your installation. GitHub sees your IP address, as any website you visit does.

### Is it used to train models?

That depends on your subscription, not on Acta. Look for the setting in your account:

- **Claude Code**: with Free, Pro, Max and Ultra, you choose in [Claude's privacy settings](https://claude.ai/settings/data-privacy-controls). Team and Enterprise conversations are not used for training. See [its documentation](https://code.claude.com/docs/en/data-usage).

<!-- only with: codex gemini -->
### With Codex or Gemini

- **Codex**: in ChatGPT, Settings, then Data controls. Look there before you give it a client's documents, above all with a personal account.
- **Gemini**: the settings of Antigravity, the program Acta runs. Look there first too, above all with a free account. See [its questions and answers](https://www.antigravity.google/docs/faq).

### Erase your agent's conversations

- **Claude Code**: delete the folders of the client in `~/.claude/projects/` (on Windows, `%USERPROFILE%\.claude\projects`). Each has the path of its working folder as its name. For Anthropic's copy, search the settings of claude.ai for "Delete sessions stored by Anthropic".

<!-- only with: codex gemini -->
### Erase those of Codex or Gemini

Delete the files:

- **Codex**: in `~/.codex/sessions`, one folder per day, not encrypted. The folder a conversation worked in is written at its start, so a search in the files finds a client's. For OpenAI's copy: ChatGPT, Settings, Data controls.
- **Gemini**: in `~/.gemini/antigravity-cli/conversations`. For Google's copy, see [the questions and answers of Antigravity](https://www.antigravity.google/docs/faq).

## Which encryption

| What | How |
|---|---|
| The database and the snapshots | SQLCipher (AES-256), with a random 256-bit key |
| Backups and handovers | The [age](https://age-encryption.org) format: ChaCha20-Poly1305, with a key made from your passphrase by scrypt |
| The values of the vault | XChaCha20-Poly1305, on top of the database |
| The master password | scrypt, which makes each guess slow and heavy |

The code is [public](https://github.com/Alegzandr/acta), with the [decisions](https://github.com/Alegzandr/acta/tree/main/docs/decisions) behind it. It has not been audited by an outside firm.

## Your voice

Dictation runs on your computer. The sound is never sent, and never saved.

## Websites and links

Acta does not load images from the web in your texts, so opening a note contacts nobody. A link opens in your browser, only when you click it.

## Remove everything

1. In Settings › Your agent, choose "Remove from your agent".
2. In Settings › Data, choose "Reset Acta…". Tick the boxes to remove the sign-ins and the voice models too. Your settings and the log stay.
3. Uninstall Acta. On Windows, use the system's list of installed apps. For macOS and Linux, see the [install page](https://github.com/Alegzandr/acta/blob/main/docs/install.md#uninstall).
4. Delete the data folder, listed at the top of this page. If you used Acta 0.7 or earlier, also delete its own folder, which Acta never touches: `%LOCALAPPDATA%\ActaData`, `~/Library/Application Support/Acta/data` or `~/.local/share/acta/data`. On macOS, also delete the log folder `~/Library/Logs/Acta`; on Linux, `~/.local/state/acta`. On Windows, the log is in the data folder.

Your backups, the files you saved yourself, the folders in `acta-projects` and your agent's conversations are not in these folders. Neither are the copies your system makes, such as Time Machine or File History. Delete them yourself if you want to.

Uninstalling alone keeps your data, so that you can install Acta again and find it.
