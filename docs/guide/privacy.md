# Privacy

What you write in Acta stays on your computer. There is no Acta account, no Acta server and no usage tracking.

## What is on this computer

All your records are in one encrypted database: projects, notes, attached files, knowledge, contacts, transcripts. The snapshots are encrypted in the same way.

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\ActaData` |
| macOS | `~/Library/Application Support/Acta/data` |
| Linux | `~/.local/share/acta/data` |

The key of the database is in Windows Credential Manager, or in the Secret Service on Linux. On macOS it is a private file next to the data.

This protects your data if someone copies the files. It does not protect it from a program that runs under your own account. For passwords and keys, use the [vault](vault.md), which has its own lock.

## What is not encrypted

- Your settings, the layout, the list of open tabs and the usage percentages of your Claude plan. They hold no title and no text.
- The cookies of the chat and of the agent browser, which Windows' web view manages.
- An attached file, while you have it open in another app. The copy is deleted afterwards.
- Files you save yourself, with "Save as file…" for example.
- The log. It holds technical messages, not your text.

Your working folders are yours. Acta writes only one file there, `.claude/settings.local.json`, for the memory setting and the commit rules, and tells git to leave it out.

## What leaves this computer

**What Claude Code reads goes to Anthropic.** When Claude Code works with Acta, the briefing and the records it looks up become part of its conversation, like the files it reads. This includes your name and job title, and the contacts named in the work. Your Claude plan's terms apply.

To keep something away from Claude Code, do not write it in a project it works on. Values in the vault are never given to it.

The other connections are in [Networks and proxies](network.md#what-acta-connects-to). None of them carries your records. Looking for an update sends nothing that identifies you or your installation.

## Your voice

Dictation runs on your computer. The sound is never sent, and never saved.

## Websites and links

Acta does not load images from the web in your texts, so opening a note contacts nobody. A link opens in your browser, only when you click it.

## Remove everything

1. In Settings › Claude Code, choose "Remove from Claude Code".
2. In Settings › Data, choose "Reset Acta…". Tick the boxes to remove the sign-ins and the voice models too.
3. Uninstall Acta. On Windows, use the system's list of installed apps. For macOS and Linux, see the [install page](https://github.com/Alegzandr/acta/blob/main/docs/install.md#uninstall).

Uninstalling alone keeps your data, so that you can install Acta again and find it.
