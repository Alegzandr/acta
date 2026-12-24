# 0019 - Corporate networks: proxies and TLS inspection

Status: accepted (lead decision 2026-12-15); built 2026-12-24, not tried behind a real corporate proxy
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
2. **Use the system proxy.** One `net` module in `acta-core` builds every `ureq` agent (updater, downloads, `vault_http`), so no call site configures its own. Proxy resolution, in order: Acta's setting if set; else `HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`; else the system's (Windows: WinHTTP `WinHttpGetIEProxyConfigForCurrentUser`, including a PAC file or auto-detection evaluated with `WinHttpGetProxyForUrl`; macOS: CFNetwork, see Built; Linux: the variables only, and GNOME's settings when present). Bypass lists apply.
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

## Built (2026-12-24)
`crates/acta-core/src/net/` (feature `net`, not in the CLI) and `crates/acta-app/src/{network,settings_network}.rs`. What the decision left open, or what changed:
- **macOS** asks CFNetwork (`CFNetworkCopySystemProxySettings`, `CFNetworkCopyProxiesForURL`) rather than SystemConfiguration: the same settings, with the matching of the exceptions and the evaluation of a PAC file by the system (`CFNetworkCopyProxiesForAutoConfigurationScript`). Acta downloads the PAC file itself, directly, and keeps it a minute.
- **The first answer of a PAC file is used**, as is the first proxy of a list: a second one for when the first is down is not tried.
- **Linux** reads GNOME's manual proxy with `gsettings`. A PAC file set there is not evaluated (no script engine to do it with, and none is worth adding): Acta connects directly.
- **Windows' automatic detection** finds nothing on most networks: that answer is kept 5 minutes, not asked at each request. **A PAC file out of reach** (a company's laptop at home) is waited for 3 s a step, then remembered as failed for a minute (Windows and macOS), and Acta connects directly meanwhile.
- **`HTTP_PROXY` is not used for Acta's requests** (they are all HTTPS), and `localhost` never goes through a proxy.
- **Redirects** are followed by hand, each address with its own proxy, for the update feed and packages too: Velopack's own HTTP client is no longer used.
- **An update is looked for before the app opens the database.** A proxy set in Acta is then read from the encrypted database on a connection of its own, and only if an empty file, `proxy-set` in the data directory, says there is one: a person who set nothing gets no earlier key store access than before. The file says that a proxy is set, never which. The password is not there yet, the vault being locked: behind a proxy that wants one, the update waits, and a user name whose password is in the vault is not sent alone either (it would go with an empty password, a failed sign-in at each start).
- **Why a request failed** is asked with one more connection, after a 407 (which sign-ins the proxy takes, the password not sent again) or a refused certificate (who issued it, read by a verifier that accepts nothing). A PEM of the certificates the system has beyond Mozilla's list is at `<data dir>/certs/system-roots.pem`.
- **A SOCKS proxy** serves Acta's requests but is not given to Claude Code, which takes none.

## Evidence
Tests against local servers (`net/check.rs`, `net/certs.rs`): a proxy that refuses, that asks for Basic, that takes only NTLM or Negotiate, that opens the traffic with a made-up company's certificate; and, by hand on 2026-12-24, the update feed, a package and "Test connection" behind a real proxy that inspects TLS with its own root (the cloud session's), on Linux. PAC evaluation is tested on macOS by CI with a script; on Windows only that the system answers. Before the build: `ureq` 3.6.0: `Config::default` uses `Proxy::try_from_env()` (src/config.rs), which reads `ALL_PROXY`, `HTTPS_PROXY` and `NO_PROXY` (src/proxy.rs); the `rustls` feature uses `webpki-roots`; `platform-verifier` is an available feature of the same crate.
