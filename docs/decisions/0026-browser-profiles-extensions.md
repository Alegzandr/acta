# 0026 - Browser profiles and Chrome extensions

Status: accepted (user, 2026-12-25); trials with a real Dynamics 365 pending (PLAN.md, "By hand, with the user")
Date: 2026-12-25

Amends 0010 (agent browser), whose tools and rules hold.

## Context
Dynamics 365 consultants work with several accounts on the same sites. With one browser profile for each they lose their extensions, claude.ai and Claude in Chrome in all but one. The user asked for free profiles ("libres, y'a toutes sortes de cas", not one per client), for what is common to be common without setting it up again, and for Chrome extensions, Level up for Dynamics 365/Power Apps above all.

## Decision

**1. A profile is a name and its sign-ins, nothing else.** No link to a project, no suggested structure. The first one always exists and keeps the folder that the browser had. A browser has one profile, changed from the button beside its address, and a new browser starts in the one used last. Up to 20.

**2. All the rest is shared by itself.** Extensions, their settings (`chrome.storage`, up to 2 MB each) and their menus are the same in every profile, a new one included. An extension that keeps more than that has settings of its own in each profile, from then on. What an extension keeps under the address of a site stays in its profile: Level up 3.6 notes there whom it works as, and the request rules that do it are of one profile too. The one exception to set is an extension turned off in a profile. The chat has its own sign-in whatever the browser's profile, and Claude Code drives a browser of any profile: with several, the list of its browsers names them. The links of a project are offered in every browser that has no page yet.

**3. The user alone installs.** By the address of the extension in the Chrome Web Store or from a `.crx` or `.zip`, after a dialog that says what it may read. Every call that installs, updates or removes needs a key or a click just before. No agent tool, no web page and no import reaches any of it.

**4. A package is checked before anything is written.** The CRX3 signature of its author, whose key is its id, then an archive whose names cannot lead elsewhere. Manifest V3 only, as in Chrome.

**5. Updates come by themselves**, looked for at most once a day after a browser opens, from the store's own address, with only the ids and versions of what is installed. One that asks for more waits for the user. A new version runs once the browsers of the profile were closed. From a file, there are none. Each install has a folder of its own, the same version again included: what runs keeps its files.

**6. Acta gives extensions the parts of `chrome` that Electron lacks** (`src/preload/extension-apis.ts`, `src/main/web/extensions/runtime.ts`): tabs, windows, the button with its popup and badge, side panel, context menus, commands of `runtime`, `prompt`. What is still missing is named in the dialog. Written here: `electron-chrome-extensions` is GPL-3 or paid.

**7. An extension reaches the pages of its profile's browsers, never Acta.** The chat is another session, Acta's pages and the vault are not web pages. Each call is answered for the extension it comes from, about its own profile. Its popup and panel are out of reach of the agents' tools. An extension reads the pages where it runs, sign-in pages and what is typed there included, a password filled from the vault too: the dialog says so.

**8. The sites that the browser never opens stay closed.** An Electron `webRequest` listener on a session turns off `declarativeNetRequest` in it, with which Level up works as another user. While a profile runs extensions, the last gate is therefore a small extension of Acta's own (`extensions/gate.ts`) whose block rules win over any other's. If it does not start, the listener stays: such rules then do not work, and nothing opens that should not.

## What it costs
Nothing without an extension. With Level up on a page: 20 to 30 MB, 45 with its popup open. Workers end by themselves when idle. Extensions run only while their profile has a browser open.

## Limits
- Extensions need Chromium's sandbox: none on a Linux that does not give it (there `linux-launcher.sh` starts Acta without). Settings say so. Profiles work.
- Electron does not grant a page at a click (`activeTab`) nor ask later for more sites: Acta's copy has them from the start, and the dialog says so before.
- Claude in Chrome itself cannot run here: it needs `debugger`, native messaging and tab groups. Acta's own tools do that work, in every profile.
- claude.ai stays refused in the browser (ADR 0010). It is in the chat panel.
- Extension settings are written in clear by Chromium in the profile's folder, as cookies are. What Acta shares is in the encrypted database, as are the names of the profiles. A folder is named by an opaque id.
- In a new profile, what is set in an extension in its first three seconds gives way to what the others have: until then nothing tells the choice of a user from the defaults that it writes.
- Removed, an extension empties what it kept in the profiles opened since the start. In the others its files go at once, and whatever is left goes at the next start.
- A backup holds neither profiles nor extensions.

## Evidence
Level up 4.1.3, built from its public source, in the real app on a made-up Dynamics page (Linux): popup, side panel "Connected", search of a user, impersonation "Active" and its header on the requests. `npm run test:web` drives the same classes with a made-up extension: content script, popup, messages, scripting, header, blocked sites, menu, panel, settings shared both ways, off in one profile. Level up 3.6.4, the version that the Chrome Web Store gives today, installed from the store itself in the real app: search for updates, popup, results page, impersonation in one profile and not in the other. Not tried: a real Dynamics 365, Windows and macOS on a screen.
