# Decisions

Architecture decision records. One file per decision, named `NNNN-title.md`. Most are long: read the
`Status:` line and `## Decision` first, then any dated `Amendment`/`Addendum` sections at the end, which
can change it. The full status is the `Status:` line of each file; this index shortens it.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-ui-stack.md) | UI stack | superseded by 0021 |
| [0002](0002-terminal.md) | Terminal embedding | accepted, except point 4 (bundled ConPTY deferred); built with xterm.js and node-pty since 0021; amended 2026-12-27: a resumed conversation takes the current model |
| [0003](0003-storage.md) | Encrypted storage and key management | accepted on all three systems |
| [0004](0004-packaging-and-updates.md) | Packaging, silent install and auto-update | accepted, proven on Windows, macOS (Apple silicon) and Linux; packages amended by 0021 |
| [0005](0005-claude-code-integration.md) | Claude Code integration | accepted; built in TypeScript since 2026-12-24 |
| [0006](0006-import-export-and-backups.md) | Import, export and backups | accepted, amended by 0024 |
| [0007](0007-knowledge-base.md) | Knowledge base: documents and agent memory | accepted |
| [0008](0008-working-folders.md) | Working folders | accepted, amended by 0011 and on 2026-12-27 |
| [0009](0009-claude-chat-panel.md) | Claude chat panel (embedded claude.ai) | accepted with conditions; hosted by Electron since 2026-12-24 |
| [0010](0010-agent-browser.md) | Agent browser (browser tools for Claude Code inside Acta) | accepted; hosted by Electron since 2026-12-24 |
| [0011](0011-folder-sets-and-commit-modes.md) | Folder sets, the active folder and commit modes | accepted (design) |
| [0012](0012-attachments.md) | Attachments on notes, entries and descriptions | accepted ("open in another app" as edit and save back, amendment 2026-11-25) |
| [0013](0013-claude-code-prerequisites.md) | Ready for Claude Code: detecting and installing what it needs | accepted, amended 2026-12-27: Claude Code is updated when Acta starts (hand checks pending) |
| [0014](0014-voice-dictation.md) | Dictation: local Whisper, on-device only | accepted (hand checks pending) |
| [0015](0015-memory-quality.md) | Memory quality | accepted |
| [0016](0016-meeting-transcripts.md) | Meeting transcripts | accepted |
| [0017](0017-official-gpui.md) | Official GPUI, Longbridge's redistribution dropped | superseded by 0021 |
| [0018](0018-vault.md) | Vault: a password manager Claude Code can use without reading | accepted (design); built in stages |
| [0019](0019-corporate-networks.md) | Corporate networks: proxies and TLS inspection | accepted; built |
| [0020](0020-first-fill-in-bulk.md) | First fill in bulk (`/acta:init`, the `fill` tool, undo import) | accepted; built |
| [0021](0021-electron-rewrite.md) | Acta in Electron, React and TypeScript | accepted; where queries run and how the page holds data amended by 0022 |
| [0022](0022-speed.md) | Speed: a thread that reads, shared answers, budgets | accepted |
| [0023](0023-several-agents.md) | Claude, Codex and Gemini | accepted (hand checks pending) |
| [0024](0024-client-export.md) | Export for the client (Word, PDF) | accepted (hand checks pending) |
| [0025](0025-messages.md) | Messages for Outlook and Teams | accepted (hand checks pending) |
| [0026](0026-browser-profiles-extensions.md) | Browser profiles and Chrome extensions | accepted (hand checks pending) |

Template:

```markdown
# NNNN - Title

Status: proposed | accepted | superseded by NNNN
Date: YYYY-MM-DD

## Context
What forces the decision. Facts, with sources and versions.

## Decision
What we do.

## Alternatives
What we rejected and why, one line each.

## Consequences
What this costs us, what to watch, when to revisit.

## Changelog
Optional. One dated line per later change; the change itself is folded into Decision and Consequences,
which always state the current truth.

## Evidence
Spike location and what it actually proved (and on which OS).
```
