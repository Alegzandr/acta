# 0023 - Claude, Codex and Gemini

Status: accepted (user, 2026-12-25); trials with signed-in accounts pending (PLAN.md, "By hand, with the user")
Date: 2026-12-25

Amends 0005 (integration), 0009 (chat panel), 0010 (agent browser), 0011 (commit guard), 0013 (prerequisites) and 0020 (first fill), which describe Claude Code alone: what they say holds for it unchanged.

## Context
The user asked for Acta to work with the command lines of the three providers, with several subscriptions at once, each used for what it is good at. Someone who has only one must not see the others.

What the programs do, tried with the real ones against made-up servers (Codex CLI 0.180.0, Antigravity CLI 1.6.4):

| | Codex | Gemini |
|---|---|---|
| Program | `codex` | `agy`, the Antigravity CLI: Google moved its subscribers there from Gemini CLI on 2026-06-18 |
| Plugin | Claude Code's marketplace and plugin format. Copied when installed | `plugin.json`, `mcp_config.json`, `hooks.json`, `skills/`. Copied when installed |
| Servers | Get only the variables named in `env_vars`, in the session's folder | All variables, in the plugin's folder |
| Session id | In `_meta` of each call | In `_meta` of each call, and in every hook |
| Hooks | Trusted once by the user, by their hash. May call a server's tool. Cannot make Codex ask | Commands only. No start hook when a conversation is resumed |
| New conversation | Its id cannot be chosen | Its id cannot be chosen |

## Decision

**1. One list, in the user's order.** `src/shared/providers.ts` names the three. The preference `providers` holds those that are on, the first one starting by default. Without it, Claude alone: an existing install changes in nothing, but for two sites its agent browser no longer opens (point 8). The last one cannot be turned off.

**2. What is off is nowhere.** No menu, command, setting, text, network test, tab or chat names it. The one trace is a neutral row, "Other agents", under the agents in Settings. Texts take the agent's name: with one agent on they name it, with several they say "an agent" (keys ending in `.several`). Turning one off closes its sessions and chats and takes Acta's plugin out of it. Its program, its sign-in and its conversations stay.

**3. One server, one memory.** The author of a record is the provider itself (`isAgent(author)`), so no schema changes. A backup that holds one of the two new authors has format version 9, any other stays at 8 for an older Acta to read. All three get the same tools, briefing, skills and vault rules. Claude Code's replies and plugin files stay as they were, to the byte: they are tuned. The others' skills are made from the same text by a short list of replacements (`src/core/providers/plugin.ts`), and a text that is no longer there fails a test.

**4. Their own commands install the plugin.** `acta setup --for codex|gemini` (and `--check`, `--remove`) writes no file of theirs. Since both copy it, Acta installs it again after an update. Nothing in the hooks changes with the version, so Codex does not ask for trust again. Acta never bypasses that trust.

**5. Commits.** The guard of 0011 refuses in all three. Codex cannot be told to ask, so there Acta only refuses, or allows what the page's commit mode allows. That allowance is narrow: plain `git add`, `git commit` and `git push`, nothing a shell could read in another way. On Windows, where the shell may be cmd.exe or PowerShell, a word is bare or whole between double quotes, and anything else is asked.

**6. Sessions.** Codex runs with `--no-daemon` and Gemini with `--no-server`: their shared server would hold another session's variables. The conversation of a page is learnt from presence, one for each agent. What a closed terminal ran is ended at once.

**7. The strengths of each.** Any agent starts on the same page from the terminal's `+` and takes over with the same state, decisions and knowledge. With Codex on, its reviewer (`codex review --uncommitted`) reads what another agent has not committed yet.

**8. Chats and accounts.** Claude and ChatGPT open in the panel, each on its own site. Gemini opens in the user's browser: Google refuses sign-in inside another app. The agent browser never opens the providers' chats and sign-in pages (`chatgpt.com`, `auth.openai.com`, `gemini.google.com`), as it never opened claude.ai. Acta reads no token of any of them.

**9. Usage.** Claude's as before. Codex's from its own documented server, asked after a session has worked. Gemini's is not shown: the answer of a signed-in account could not be seen.

## Amendment 2026-12-27: any one of the three
The user: at least one of the three is needed, not Claude in particular. A new install still begins with Claude Code, and the first run asks "Your agent" with the three names, one click for one of them. It is the second exception to point 2: whoever has to choose must see the choice. It is asked before there is a project, while one agent is on and Acta is not set up in it. After that, Settings changes it. None at all stays impossible (point 1). `acta setup --remove`, and turning Claude Code off, succeed where its program is not installed, as they did for the two others.

## Amendment 2026-12-27: the guide
The user: a guide that says Claude Code frightens who uses Codex or Gemini. It now says "your agent", and names Claude Code only for what is its own. Its text is one for everybody and is also the website's, so for who has Codex or Gemini alone it still names Claude Code there: the third exception to point 2. With Claude Code alone it names no other.

## Alternatives
- Gemini CLI: it no longer takes a Google subscription.
- One neutral wording for everyone: whoever has one agent would read "the agent" everywhere, and Claude Code's tuned texts would change.
- The API of each provider: billed apart from the subscriptions.
- Several accounts at one provider: possible through `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, which Acta follows. Not built, nobody asked for it.

## Consequences
- A change of a skill's wording may need its replacements changed: the test says so.
- Three programs move at their own pace. What Acta relies on in each is in the table above, to be tried again when one breaks.
