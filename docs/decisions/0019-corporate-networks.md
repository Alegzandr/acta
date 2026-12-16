# 0019 - Corporate networks: proxies and TLS inspection

Status: accepted (lead decision 2026-12-15); not built
Date: 2026-12-15

## Context
The user, working for an IT services company (ESN), asked whether Acta copes with corporate networks: an HTTP proxy (often set by a PAC file, sometimes with NTLM or Kerberos authentication) and TLS inspection by a corporate root certificate (Zscaler, Netskope, Palo Alto, Fortinet). What Acta does today (2026-12-15, read from the code):

| Traffic | Client | Proxy | Corporate root CA |
|---|---|---|---|
| Chat panel, agent browser (ADR 0009, 0010) | WebView2 | system settings, PAC and integrated auth, by Chromium | Windows store: yes |
| Updates (ADR 0004), Whisper model downloads (ADR 0014), and later `vault_http` (ADR 0018) | `ureq` 3.6 with rustls | only the `HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY` variables (`Proxy::try_from_env`); no system proxy, no PAC, no NTLM or Kerberos | no: `webpki-roots` (Mozilla's list), so an inspecting proxy fails every handshake |
| Claude Code in Acta's terminal (ADR 0002) | Node | `HTTPS_PROXY` if the environment has it | only with `NODE_EXTRA_CA_CERTS` (or Claude Code's own settings) |
| Prerequisite installs (ADR 0013: winget, installers) | their own | system settings | Windows store |

So behind a proxy that the environment does not name, or behind TLS inspection, updates, model downloads and Claude Code in the terminal fail, while the web views work. ADR 0014's sentence "the system proxy as the updater does" is wrong: the updater reads only the variables.

## Decision
1. **Trust the system's certificates.** `ureq` gets the `platform-verifier` feature (rustls-platform-verifier: Windows store, macOS keychain, Linux system bundle) in place of `webpki-roots`. A corporate root CA installed by IT is then trusted, like in every browser. Nothing to configure.
2. **Use the system proxy.** One `net` module in `acta-core` builds every `ureq` agent (updater, downloads, `vault_http`), so no call site configures its own. Proxy resolution, in order: Acta's setting if set; else `HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`; else the system's (Windows: WinHTTP `WinHttpGetIEProxyConfigForCurrentUser`, including a PAC file or auto-detection evaluated with `WinHttpGetProxyForUrl`; macOS: `SCDynamicStoreCopyProxies`; Linux: the variables only, and GNOME's settings when present). Bypass lists apply.
3. **Proxy authentication.** Basic and the URL's credentials: supported, the password kept in the vault (ADR 0018) when set in Acta, never in `preferences.json` or arguments. NTLM and Kerberos: not in v1 (no maintained pure-Rust client); the error says "Your proxy asks for Windows sign-in, which Acta cannot do yet; ask IT for a proxy that allows it, or set one in Settings > Network". Revisit with evidence.
4. **Claude Code in the terminal.** The terminal's environment gets the resolved proxy as `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` (when the person's environment has none), and `NODE_EXTRA_CA_CERTS` pointing to a PEM of the system's extra roots that Acta exports once per start into its data directory (public certificates only: not user data, so no plaintext exception). `acta setup` adds nothing: the variables travel with the session. *Note (2026-12-16, lead, with the design of Settings > Network):* the terminal's `HTTPS_PROXY` never carries a user name or password; the proxy password lives only in a vault Login entry "Proxy" (All projects, Claude Code access off) used by Acta's own requests. Behind a proxy that requires a password, Claude Code in the terminal works only where the proxy lets it through without one, and otherwise fails with its own connection error (components-app.md 5, Settings > Network). Sessions started outside Acta are the person's own configuration, and Settings > Network shows the two lines to add.
5. **Settings > Network.** "Proxy": System (default), None, or Manual (address, bypass list, optional username and a password sealed in the vault). "Test connection" checks the update feed, Hugging Face and `api.anthropic.com` and says which one fails and why (proxy refused, sign-in required, certificate not trusted, timeout), in one line each. Nothing more.

## Alternatives
- Ship our own CA bundle with an "add certificate" field: IT already installs the root in the system store; asking the person to find a PEM is worse. Rejected.
- `reqwest` with `native-tls` (SChannel), which brings NTLM through the OS: a second HTTP stack beside velopack's `ureq`, OpenSSL on Linux again. Rejected for now; it is the path if NTLM proves common among users.
- A local forwarding proxy: a port any process can use. Rejected.

## Consequences
- One more dependency (rustls-platform-verifier, maintained by the rustls team); TLS verification then follows the OS, revocation included on Windows and macOS.
- PAC evaluation on Windows goes through WinHTTP, so it is as good as Windows'.
- Hand checks: a real corporate proxy with a PAC file and with TLS inspection (Windows); a proxy asking for NTLM gives the stated message.
- ADR 0014's proxy sentence is corrected by this ADR.

## Evidence
None yet. `ureq` 3.6.0: `Config::default` uses `Proxy::try_from_env()` (src/config.rs), which reads `ALL_PROXY`, `HTTPS_PROXY` and `NO_PROXY` (src/proxy.rs); the `rustls` feature uses `webpki-roots`; `platform-verifier` is an available feature of the same crate.
