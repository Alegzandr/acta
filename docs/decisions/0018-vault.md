# 0018 - Vault: a password manager Claude Code can use without reading

Status: accepted (design, lead decision 2026-12-15; backups carry the vault, user request the same day; Windows Hello instead of a master password on Windows, amendment the same day); to build in stages (section 12); hand checks pending (unlock prompts, real sign-ins)
Date: 2026-12-15

## Context
The user asked on 2026-12-15 for a secure password manager inside Acta that lets them give Claude Code access to credentials without Claude Code ever having to read the passwords.

Forces:
- CLAUDE.md: no plaintext user data or key material on disk, in logs or in process arguments. The database is SQLCipher with a raw 256-bit key in the OS keychain (ADR 0003), which every process of the user can read silently: the app, `acta mcp`, hooks, and therefore any shell command Claude Code runs. On macOS the key is a file.
- Claude Code runs as the same OS user, with a shell. Whatever the user's account can decrypt without the user's presence, Claude Code can decrypt by writing a program, whatever Acta's tools refuse. A second key that needs the user present is the only thing that makes "cannot read" true at rest. Same-user isolation is not a boundary on desktop systems while the vault is open (a same-user process can read another's memory); that limit is stated, not hidden.
- ADR 0010: the agent browser is driven over an authenticated per-user pipe carrying fixed operations, never CDP or scripts (no `eval`, no cookies, no storage); password, one-time code and card fields are refused to the agent and sign-in is the human's, through `handoff`.
- ADR 0005: agent output is compact and budgeted; tools found by tool search; the plugin is zero-step for the user.
- Settled 2026-11-21: fewest logins, and Claude Code gets what it needs as directly as possible. Settled 2026-11-20: zero budget, unsigned builds.
- Unsigned macOS apps cannot use keychain items gated by Touch ID (that needs an entitlement, hence signing). Windows Hello's `KeyCredentialManager` works for unsigned desktop apps: a per-user TPM-backed key signs a fixed challenge after a PIN, face or fingerprint check; an RSA PKCS#1 v1.5 signature is deterministic, so it can derive a wrapping key (the scheme KeePassXC uses).
- Dependencies already in the tree: `age` 0.13 (scrypt passphrase recipients, audited), `chacha20poly1305` (through `age`), `ureq` 3.6, `getrandom`.

## Decision

### 1. Model
A new record kind, **vault entry**, short id `V-n`, at one level like contacts (all projects, a project, an epic: seen there and below). Fields:
- Public to Acta (inside SQLCipher only, readable while the vault is locked): title, kind (login, API token, note, SSH key later), username, sites (origins or hosts, one or more), the Claude Code access policy (section 5), timestamps, soft delete (ADR 0006 trash).
- Sealed (section 2): password, TOTP seed (`otpauth://` URI), secret note, custom fields marked secret. Custom fields not marked secret are public.

### 2. Two layers of encryption
- The vault key `VK`: 256 random bits, made when the vault is created.
- Each sealed field: XChaCha20-Poly1305 under `VK`, 24-byte random nonce, associated data `entry uuid || field name || format version`, stored as a blob column. A field cannot be moved to another entry or field undetected.
- `VK` is never stored in the clear and never derivable from the keychain. It is wrapped by:
  - **the master password** (always; every OS): an `age` file with a scrypt recipient (work factor chosen so unwrap takes about 1 s on the lead's machine, at least 2^18), in the `vault_keys` table;
  - **Windows Hello** (optional, Windows): `KeyCredentialManager` key `Acta vault` signs the fixed challenge `"acta vault hello v1" || vault uuid`; `HKDF-SHA256(signature)` gives a key that wraps `VK` with XChaCha20-Poly1305. Changing the PIN does not change the TPM key; resetting Hello does, and the master password then unlocks and re-enrols.
- Master password: at least 12 characters, strength shown, never stored, never in logs. Forgotten master password and lost Hello key mean the sealed fields are lost; the public fields remain. Said once at creation, with a "write it down" step, never repeated.

### 3. Locked and unlocked
- The vault is locked when Acta starts. Unlocking happens in the app only (Windows Hello, or the master password), never from the CLI or MCP. Unlocked, `VK` lives in the app process only, in a zeroised, non-swappable buffer where the OS allows it; sealed values are decrypted at the moment of use and zeroised after.
- Auto-lock: after 30 minutes without vault use (setting: 5 min to 8 h, or "when Acta quits"), when the session locks, on sleep, and on "Lock vault" (palette, vault page, status item).
- The human sees a value with "Reveal" (a click shows it for 15 s, one value at a time, hidden again on window deactivation, leaving the page or lock) or copies it ("Copy", the clipboard cleared after 30 s if it still holds the value, and excluded from clipboard history and cloud clipboard on Windows). The human types new values; a generator (length, character sets, passphrase) is offered.
- Locked: lists, search and the access settings work; sealed fields show "Locked".

### 4. What Claude Code can do: use, never read
No tool, pipe operation, CLI command or hook ever returns a sealed value to Claude Code. Every use is performed **by the app**, which holds `VK`:

| Use | Tool | What the app does | Strength |
|---|---|---|---|
| Sign in on a site | `fill_credential` (browser server) | Fills the username, password or current TOTP code into a field of Acta's agent browser, only if the page's origin matches one of the entry's sites. | Sealed: the value goes only to the site. |
| Call an API | `vault_http` (vault server) | Makes the HTTPS request itself, with `{{V-12.password}}` placeholders in headers, query or body, only to the entry's hosts; returns status, a few headers and the body (budgeted, fenced, every sealed value and its base64, hex and URL encodings replaced by `[V-12.password]`). | Sealed: the value goes only to the hosts the human listed. |
| Run a program with a secret | `vault_run` (vault server) | Spawns the command itself, the value in an environment variable of the child only; streams output back masked as above; the human approves the exact command line every time (no "always"). | Brokered, not sealed: the program the agent chose receives the value; the human's approval of the command is the guard. |
| Know what exists | `vault_list` (vault server) | Titles, ids, kinds, usernames, sites and allowed uses of the entries shared with Claude Code at the session's level. | Public fields only. |

- Git and SSH (credential helper, agent) are **not** offered: `git credential fill` prints whatever a helper returns, and a repository's config can add helpers or hooks that receive the password. Revisit as an app-run `git push` with a scrubbed config after dogfooding.
- No `reveal`, `copy`, `export` or `get` operation exists on the pipe, in the CLI or in MCP, for anyone. The guarantee is structural: the pipe's operations are the table above.

### 5. Access policy and approval
Per entry, set by the human only (UI; no tool edits it):
- **Claude Code access**: Off (default) or On. On lists the allowed uses (sign in, HTTP, run) and, for HTTP, the hosts (default: the entry's sites).
- **Ask**: "Each time" or "Once per session" (default) for sign-in and HTTP; "Each time", always, for `vault_run`.
- An entry with access Off is invisible to every tool: `vault_list` omits it, other calls answer "not found".

Approval: the call waits (2 min max) while the app shows a request **without taking focus** (a dock badge, the status item, a bar on the session's page): "Claude Code on T-42 wants to sign in to github.com with GitHub (V-12)." Allow / Deny, and "Allow for this session" where the policy permits. If the vault is locked, the same bar asks to unlock first. Timeout or Deny returns one line to the agent. For sign-in, one "Each time" approval covers one sign-in: the fills of one entry by one session into one document within 2 minutes; the bar names every field it covers, and each fill is its own audit line ("Allowed by an earlier answer" after the first). A bar that appears or replaces another ignores its Allow buttons for 600 ms, so a double-click never approves a request nobody read; the palette can allow only the request whose bar is on screen. Allowed for the session means: this Claude Code session id, this entry, this use, until the session ends or the vault locks.

Audit: every request (allowed, denied, timed out) is a line in the entry's activity, in the encrypted database: when, which session and page, which use, which site or command. Never a value.

### 6. Browser fill (amends ADR 0010, section 5)
- New browser operation `fill_credential(ref, entry, field: username|password|totp)`. The app checks the policy, the approval, that the page's top-level origin and the frame's origin match one of the entry's sites (exact scheme and host; a site written `*.example.com` admits subdomains), and fills with CDP `DOM.focus` plus `Input.insertText` like `type`. The `type` refusal of secret fields stays: the only way to put a secret in a page is `fill_credential`.
- After a fill, the app remembers the node and the value for the document's life. Every later `snapshot`, `read`, `console` and `network` reply of that document has the value and its encodings masked. `screenshot` is refused while a filled field exists in the document and is not `type=password` (a "show password" toggle); otherwise screenshots are allowed (Chromium masks password fields).
- A sign-in that needs anything else (CAPTCHA, a passkey, a push to a phone) is still `handoff`.

### 7. IPC
The app's pipe of ADR 0010 (same DACL, same mutual HMAC handshake) carries the vault operations too, as fixed requests. Its key is derived from the database key, so anything that can read Acta's data can connect, Claude Code's shell included: this is acceptable because no operation returns a sealed value; the pipe's security is that of its operation set. `acta mcp vault` (a third server of the plugin, its own allow string, instructions under 400 chars, `vault_list` `alwaysLoad`) only maps MCP calls to pipe requests. If the app is not running, the server starts it like `acta mcp browser` does; the vault is then locked, so the first call asks for an unlock.

### 8. Protecting the data at rest against the agent
- Sealed fields need `VK`, which needs the human (password or Hello). Claude Code reading the database through the keychain key gets public fields and ciphertext.
- `acta setup` adds deny rules for reading and editing Acta's data directory (`Read`, `Edit` on the data dir path) to the user's Claude Code settings: defence in depth against accidental reads, not a boundary.
- While unlocked, a same-user process could read the app's memory. Not defended; stated in the vault's help line and here.

### 9. Backups, export, import
**The `.acta-backup` file carries the vault** (requested by the user, 2026-12-15): a backup is not complete without it, and there is no "without the vault" option.
- **What goes in.** The payload (ADR 0006, amendment 2026-11-22) gets a `vault` section, and the payload version goes up by one: the vault's uuid, its key records (the scrypt-wrapped `VK`, never the Windows Hello wrap, which is bound to the device), and every entry, live or in the trash, with its public fields, policy and activity in clear inside the payload, and its sealed fields **still sealed under `VK`**, as stored. Writing a backup therefore never needs the vault unlocked and never decrypts a sealed field. Two layers protect a password in the file: the backup passphrase (age, scrypt), then the master password. Someone who opens the file with `age -d` sees titles, usernames and sites, never a password.
- **Key ids.** Every sealed field names the key it is sealed under (`key_id`, the uuid of the vault whose `VK` sealed it; every wrap of that key, password, recovery or Hello, shares it). This is what lets a backup from another vault be imported without unlocking anything at import time.
- **Import into an Acta with no vault.** The backup's key record becomes the vault's: it unlocks with the master password that was in force when the backup was made. The import dialog says so in one line.
- **Import into an Acta whose vault is the same** (same vault uuid, e.g. restoring one's own backup): entries merge on uuid as everything else does; the vault's own key records from the backup are **not** added (foreign key records that imported entries still need are) (the fields are under the same `VK`, and an older wrap would let a master password that was changed, perhaps because it leaked, unlock the live vault again). The local master password unlocks the result.
- **Import into an Acta with another vault.** The backup's key record is added as a *foreign* key and the entries are imported sealed under it. At the next unlock, the app says "12 entries from a backup need that backup's master password", asks it once, re-seals those fields under the local `VK` in one transaction and deletes the foreign key record. Until then those entries show "Locked: from a backup" and are invisible to Claude Code. "Skip" keeps them waiting; "Delete them" is offered with a confirmation.
- **Changing the master password** rewraps `VK` only (sealed fields do not change). Backups written earlier still open with the old master password, and the dialog says so: "Backups made before today still open with your previous master password."
- The CLI's `acta import` (outside Claude Code only, ADR 0006) follows the same rules: it never needs or asks for the master password, since re-sealing happens in the app at unlock.
- Snapshots (whole encrypted database copies) carry the vault as stored, like everything else.
- A fixture backup with a vault, written by the first build that has one, is opened by the tests of every later build (like the 0.7.0 backup fixture).
- **Import from other managers**: CSV of Bitwarden, 1Password, KeePassXC, Chrome and Firefox, and Bitwarden's unencrypted JSON. Only with the vault unlocked; the file is read by the app, never by the CLI; Acta then offers to delete the source file (sending it to the system trash).
- **Export**: no plaintext export in v1 (a plaintext file is what the vault exists to avoid). The backup is the way out.

### 10. Where it shows
A "Vault" page per project in the tree (entries of its epics shown as groups, since epics only hold topics in the tree) and a pinned "Vault" row for entries of all projects, its entries in a table (title, username, sites, Claude Code access, last used). An entry page: fields, access policy, activity. Status item: lock state and pending requests. Palette: "Lock vault", "Unlock vault", "New vault entry". The design of these is owned by the product designer (`docs/design/components-vault.md`).

### 11. Agent surface and budgets
Server `vault`, 3 tools: `vault_list` (`level?`, `query?`; 400 tok), `vault_http` (`entry`, `method`, `url`, `headers?`, `body?` max 64 KB, `max?`; 1,500 tok), `vault_run` (`entry`, `env` (name -> `V-12.password`), `command`, `cwd`; 1,500 tok, output tail first). Browser server: `fill_credential` (60 tok). Fence of ADR 0005 on every value that came from outside. Refusals in one line with what to do next ("ask the user to give Claude Code access to V-12 in Acta").

### 12. Stages
1. Storage, crypto, master password, lock and unlock, entry pages, generator, copy and reveal, the vault in backups and imports with re-sealing at unlock, the backup fixture (no agent access).
2. Agent browser `fill_credential` and `vault_list`, approval bar, audit.
3. `vault_http`.
4. `vault_run`, Windows Hello unlock, import.
macOS and Linux get stages 1 to 3 with the master password; `fill_credential` follows the agent browser to those systems.

## Alternatives
- Keychain-only `VK` (no master password, no Hello): zero friction, but Claude Code's shell could decrypt everything; it would fail the request's "secure". Rejected.
- Handing the value to `acta` CLI over the pipe for env injection or a git helper: the agent can call the same client and print it. Rejected; the app spawns instead.
- A git credential helper: leaks by `git credential fill`. Deferred (section 4).
- Integrating an external manager (Bitwarden CLI, 1Password CLI): accounts, sometimes paid, and their CLIs print secrets to any caller. Rejected.
- Separate SQLCipher database for the vault with a password-derived key: hides titles too, but the list would be unusable while locked and backups would need two files. Rejected for field-level sealing.
- A local HTTPS proxy that injects credentials: a TCP port any process can use, TLS interception. Rejected for `vault_http`.

## Consequences
- One new prompt per Acta start when the agent needs a credential (Hello is a PIN or a glance). This is the price of "cannot read"; it is the one login the vault adds.
- Lost master password plus lost Hello means lost secrets. No recovery path by design.
- `vault_run` is honest about being weaker; it asks every time.
- New crate code for crypto: kept small (XChaCha20-Poly1305 and HKDF from RustCrypto, `age` for the password wrap), with known-answer tests and a fixture vault, like the backup fixture.
- The reviewer checks, at each stage: no path returns a sealed value; no value in logs, panics, `Debug` output or arguments; zeroisation; masking coverage.
- Revisit: passkeys, git push run by the app, SSH agent, sharing an entry for one session only, macOS Touch ID if signing ever becomes free.

## Evidence
Stage 1 must prove: unwrap time of the scrypt wrap on the lead's machine; Hello signature determinism across reboots (stage 4, a hand check); a backup fixture with a vault that a later build opens.

- **Work factor (2026-12-15, stage 1a).** Unwrap of the `age` scrypt wrap of `VK` (r = 8, p = 1), median of 5 on the lead's machine (AMD Ryzen 7 9850X3D, 32 GB, Windows 11; scrypt and salsa20 at opt-level 3 as in every build; cargo at below-normal priority with the machine in use): 2^18 0.48 s, **2^19 0.95 s**, 2^20 1.91 s. Chosen: N = 2^19 (512 MiB of memory while it runs), the one closest to the 1 s target above the 2^18 floor. An unwrap refuses a record asking more than 2^20 before scrypt runs. Measured by `vault::crypto::tests::unwrap_timing` (ignored; run by hand).
- **Backup fixture (2026-12-15, stage 1a).** `crates/acta-core/tests/data/alexandre-vault-v7.acta-backup` (payload version 7, production work factors), opened by `crates/acta-core/tests/vault_fixture.rs`: adopted into an Acta with no vault and unlocked, imported into an Acta with another vault and re-sealed, including an entry that was itself waiting for a third vault's master password.

## Amendment (2026-12-15): no master password on Windows; Windows Hello unlocks, a recovery key rescues
The user asked why a master password is needed, when Apple's Passwords app only asks for the device's own authentication. The answer is that the requirement is the human's *presence*, not a password: an open OS session is not enough (Claude Code runs in it and can read anything the session can read silently), but a check the OS makes of the person (Touch ID, the login password typed again, Windows Hello) is. Apple's app relies on a keychain item gated by user presence, which needs a signed app; on Windows, Windows Hello gives the same thing to an unsigned app. So, superseding sections 2, 3, 9 and 12 where they differ:

- **Windows: Windows Hello is the unlock, from stage 1.** PIN, face or fingerprint, the same prompt Windows shows elsewhere. No master password is chosen or typed day to day. A machine without Hello set up is asked to set up a Windows Hello PIN (a Windows setting, free, offered from the creation dialog); until then the vault cannot be created there.
- **A recovery key replaces the master password.** Generated by Acta at creation (256 bits, shown once as 24 words from the EFF list plus a checksum, with "Save as file..." and "I have kept it"), never chosen by the person, never stored. It wraps `VK` exactly as the master password did (age scrypt; since it is high-entropy, the work factor drops to 2^15 and unlocks are instant). It is needed only when Hello is lost (Hello reset, new PC, TPM cleared) and to re-seal entries from another vault's backup. Lost recovery key plus lost Hello means lost secrets, as before.
- **Backups open with the backup passphrase alone.** The `.acta-backup` payload carries `VK` wrapped by the recovery key **and** wrapped under the backup's own passphrase (a second age scrypt wrap, written by the app at backup time, which needs the vault unlocked for that line only; a backup made while locked carries the recovery-key wrap only and its dialog says "Unlock the vault to include it in a way your backup passphrase opens"). Restoring one's backup on a new PC therefore needs only the passphrase one chose for the backup, then a Hello enrolment. Sealed fields stay under `VK` in the file as before. Importing a backup of another vault re-seals with that backup's passphrase when its wrap is there, else its recovery key.
- **macOS and Linux keep a master password** (no free presence-gated key store for unsigned apps there). If signing ever becomes free, Touch ID replaces it the same way.
- What does not change: unlock only in the app, never from the CLI or MCP; auto-lock; every agent use performed by the app; approvals.
- Stage 1a's master-password code becomes the recovery key on Windows and stays the master password on macOS and Linux; the Hello wrap moves from stage 4 to stage 1b. The design spec's creation and unlock dialogs are redone with the full-width rework.
- Settled with the design rework (2026-12-15): the 24 words carry the checksum inside them (EFF list, 24 x 12.9 bits); the backup-passphrase wrap applies on all three systems; "Replace recovery key" (Windows, with the vault unlocked) makes a new key and drops the old wrap, so a lost key is fixable while Hello works. The recovery key is shown once with "Print..." and "Save as file...", under the line "Keep it off this computer: anything running as you, Claude Code included, can read files here." A saved file is the human's explicit act, like Save as for attachments, not a new plaintext exception; but a recovery key left on the machine lets a same-user process unwrap `VK`, which the line says.
- Across systems (2026-12-15, design review): each system accepts every wrap a vault may carry. Windows shows the master password dialog for a vault made on macOS or Linux that has no recovery wrap, then makes a recovery key (step 2 of creation) with the Hello enrolment; macOS and Linux accept the recovery key of a Windows vault. Settings says "No recovery key yet" with "Make a recovery key..." until one exists.

## Amendment (2026-12-15): every kind of credential, not only logins
The user asked that the vault hold API keys and other credentials, not only website logins. The storage already seals any named field; what changes is the set of kinds, each a template of named fields over the same model (public fields plus sealed fields, any number of custom fields, public or secret), so adding a kind never needs a migration (the kind is stored as text; an unknown kind, from a newer build, shows its fields under its stored name).

Revised the same day (user: "what an IT services company (ESN) meets, and not too complicated"): seven kinds, each covering a family, plus custom fields on any kind for the rest. One client is one project, so each client's credentials live on its project's Vault page and Claude Code, working on that client's topics, sees only them.

| Kind | Covers | Public fields | Sealed fields | What Claude Code can do with it |
|---|---|---|---|---|
| Login | websites, client portals, SaaS admin consoles, mailboxes | username, sites | password, one-time code seed | sign in (`fill_credential`), HTTP, run |
| API key | API tokens, cloud keys and OAuth clients (AWS access key, Azure service principal, GCP key, registry tokens) | key id or client id (optional), tenant or region (optional), hosts | secret (a JSON key file pasted whole is one secret) | HTTP (`{{V-n.secret}}`), run (the agent names the variables in its call, e.g. `AWS_SECRET_ACCESS_KEY` from `V-n.secret`, and the approval bar shows the mapping; the public id can be mapped too) |
| Server | SSH and RDP access to client machines, jump hosts | host, port, protocol (SSH, RDP, other), username, SSH public key | password, SSH private key, its passphrase | run (values as variables); SSH signing waits for an agent run by the app (section 4) |
| Database | PostgreSQL, MySQL, SQL Server, Oracle, MongoDB | engine, host, port, database, username | password | run, with `DATABASE_URL` built by the app from the fields (a URL for PostgreSQL, MySQL and MongoDB; the engine's own connection string for SQL Server and Oracle) plus `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` |
| Environment variables | a project's `.env` set | variable names | each variable's value | run: every variable at once |
| Certificate or file | TLS client and server certificates (PEM, DER, PKCS#12), VPN profiles (`.ovpn`, WireGuard `.conf`), kubeconfig, licence files | file name, type; for a certificate: subject, issuer, serial, SHA-256 fingerprint, validity, hosts | the file (or the private key and the PKCS#12 bundle) and its password | HTTP with a certificate as TLS client identity (mutual TLS); run (the content as a variable) |
| Secret note | licence keys, Wi-Fi, 2FA recovery codes, anything else | | note | none: it cannot be shared, and `vault_list` never lists it |

- Any sealed field is addressed as `V-n.<field>` in `vault_http` placeholders and `vault_run` env mappings (`V-n.secret`, `V-n.DB_PASSWORD`); `vault_list` gives each shared entry's field names, never values.
- Pasting a `.env` file's text into a new Environment variables entry, or importing a `.env` file, makes one variable per line, sealed; Acta offers to delete the source file afterwards, as for password-manager imports. A PEM or OpenSSH private key can be pasted or picked from a file (read by the app, never by the CLI).
- Certificates and files: a file is picked or dropped (any type; PEM, CRT, CER, DER, KEY, PFX and P12 are recognised as certificates) and read by the app, which splits the public certificate and chain from the private key; a PKCS#12 bundle is kept whole, sealed, with its password, and its certificate is read for the public fields once the password is given. Expiry is watched: an entry whose certificate ends within 30 days shows it in its row and page, and one line "2 certificates expire this month" joins the Overview's attention lines (only when non-zero). The app never writes a key or bundle to disk; for a program that needs a file, `vault_run` stays the only path and the value goes in a variable.
- Sealed values are capped at 64 KiB, 256 KiB for a file.
- Stage placement: the kinds and their editors ship with stage 1b (the vault views); their agent uses follow stages 3 (HTTP) and 4 (run).
- Settled with the kinds spec (2026-12-15): stage 1a stored an API key as kind `api_token` with its value under the field name `password`; since a field's name is in its associated data, 1b does not re-seal but reads through a fixed alias map (`api_token` is API key, its `password` is addressed and shown as `secret`). Expiry watch means within 30 days or already expired; the Overview keeps at most five attention lines (the inbox line gives way when all six apply). The human may "Save as..." a stored file (a VPN profile, a kubeconfig) through the system dialog, an explicit act like Save as for attachments (ADR 0012, 7), under the same "keep it off this computer" line when it holds a key; Claude Code never can.
