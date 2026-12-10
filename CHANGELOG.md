# Changelog

What changes for people using Acta, by version. The full list of commits is in each
GitHub release.

## 0.7.0 (2026-12-10)

- Acta now runs on the official GPUI 0.3.0 from Zed Industries, from crates.io, instead
  of Longbridge's redistribution (`gpui-kit`, `gpui-pre`). Nothing visible is meant to
  change: same windows, layout, colours, keys and agent-facing CLI and MCP output
  (ADR 0017).
- The pieces of Longbridge's gpui-base and gpui-component that Acta uses (text inputs
  and their editor, the theme, the window border, the Markdown host, scrollbars) are
  vendored in the `acta-ui` crate under their Apache-2.0 licence, with their notices
  shipped in every package (`licenses/acta-ui`).
- The chat panel and the agent browser (Windows) host their web view through Acta's own
  `acta-webview` crate over upstream `wry` 0.53.3, adapted from gpui-webview (Apache-2.0,
  notices in `licenses/acta-webview`).
- Possible impacts: rendering and input now follow GPUI 0.3.0, which is newer than the
  snapshot Acta used; report anything that looks or types differently. The main window
  opens a moment after the app starts (GPUI opens windows asynchronously); after an
  update the updater window stays until the main window is there.
