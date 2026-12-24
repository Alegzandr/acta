# 0021 - Acta in Electron, React and TypeScript

Status: accepted (user, 2026-12-24)
Date: 2026-12-24

Supersedes 0001 (UI stack) and 0017 (official GPUI). Amends 0003 (storage), 0004 (packaging and updates), 0009, 0010 and 0014 where they name a Rust library.

## Context
The user decided to rewrite the Rust + GPUI app, with no Rust left: same features, freedom to improve the look and the journeys, the encrypted database kept and existing data imported without touching the original, light on an 8 GB machine (250 MB without Claude Code), silent install and automatic updates kept, unsigned macOS included, no budget.

## Decision

**One package, four builds.** Electron 45, React 19, TypeScript 7, Vite for the page, esbuild for the rest, Vitest, Biome. No UI library, no state library: `useQuery` reloads what is shown when the data changes, here or in another process.

**Core.** `src/core` has no Electron and no DOM. The app, the CLI and the MCP server open the same `Store`. A domain is a module of functions that take the store first; one command is one `BEGIN IMMEDIATE` transaction. SQL is synchronous, in the main process: queries take under a millisecond, and a thread or a process for them would cost memory for nothing. The one exception is the daily maintenance, which copies the whole database: a thread opens its own connection, does it and ends.

**Same database format, new place.** SQLCipher 4 pages through `better-sqlite3-multiple-ciphers`, the same 14 migrations, the same exports. The database lives in a directory of its own (`%LOCALAPPDATA%\ActaStore`, `~/Library/Application Support/Acta/store`, `$XDG_DATA_HOME/acta/store`) with a key of its own. At the first start with no database, the files of the Rust app are copied, the copy is opened, migrated and written under the new key, then renamed into place. The original is only ever read: whoever goes back to 0.7.0 finds it as they left it.
- The library is pinned at 13.0.3: 13.1.1 and 13.2.0 (sqlite3mc 2.7) damage encrypted files that use `auto_vacuum`.
- On Linux the key goes to the Secret Service or to a key file, never to the kernel keyring that the keychain library falls back to: it is emptied at logout.
- On macOS nothing Acta runs uses the Keychain, Chromium included: cookie encryption is off there, since its key would make the system ask for the password after each unsigned update. Cookies are then kept as the web view of 0.7.0 kept them (ADR 0009).

**Backups keep their format** (0006): an age file, the same JSON, versions 5 to 8 read, 8 written, checked with a backup made by 0.7.0. ChaCha20-Poly1305 comes from `@noble/ciphers`, since Electron's crypto has none. An import does what the Rust one did, with five differences: a file whose content changed on the other computer takes the new content (the one here stays as a version), a contact merged there leaves the lists here too, a merge undone on either computer is undone on the other and is not made again by an older file, a contact the file names and does not hold leaves the one here instead of refusing the file, and a folder that a file moves forgets the identity of the earlier place.

**The page is untrusted by construction.** Sandbox, context isolation, `acta://app` with a strict CSP, no navigation, no permission. Its one door is `src/core/api.ts`; calls from any other frame are refused.

**Memory.** Hardware acceleration is off by default on Windows and Linux machines with less than 9 GB (on macOS turning it off did not save memory): the GPU process costs about 75 MB, and the design avoids what needs it. Lists are virtualised, heavy parts load when first shown.

**CLI and MCP server.** `acta` is Node's official binary with our bundle inside (single executable application) and the native modules beside it. Running Electron as Node would tie every Claude Code session to the app's directory, which an update replaces (0004). It costs about 150 MB on disk and 36 MB in the download, and about 13 MB of memory a session.

**Updates.** Velopack stays, with the same package id, channels and install scripts, so an installed 0.7.0 updates itself to the Electron version. It replaces unsigned apps on macOS, which Electron's own updater does not. Feed and package are fetched by Chromium's network stack, which knows the system's proxy and certificates (0019), and checked by SHA-256 before Velopack sees them.

## Alternatives
- Tauri: Rust, which the user excludes, and three different web views.
- Electron's `safeStorage` for the key: the CLI could not read it.
- `node:sqlite`: no encryption.
- electron-builder and electron-updater: no unsigned updates on macOS, and installed versions could not follow.

## Consequences
- A package is two to three times larger than the Rust one (figures in docs/releasing.md).
- `acta` starts in about 60 ms instead of 5: hooks stay one process each.
- What a machine keeps from the Rust app (its old database) is never deleted by Acta.

## Evidence
Linux, 2026-12-24, private memory of all processes on a page with data: 136 MB without the GPU process, 210 MB with it. Imports tested against databases made by the 0.7.0 release: key file and Secret Service on Linux, Credential Manager on Windows (CI).
