# Changelog

What changes for people using Acta, by version. The full list of commits is in each
GitHub release.

## Unreleased

- An extension removed from the browser leaves no settings behind on a slow computer either: put
  back before Acta had restarted, it could find those of before.

## 0.8.2 (2026-12-28)

- Acta answers the pointer at once, as the system does: no more fades on hover, menus, dialogs
  or tooltips. Tooltips follow from one button to the next without waiting, and rows no longer
  light up under a menu opened by a right click. In the left sidebar, a title no longer
  shrinks under the pointer, and everything you press shows it.
- Menus light their lines as the system's do: nothing stays lit when the pointer is on a greyed
  line, on a separator or out of the menu, nor when a menu opens with a click.
- An agent started from Acta, or in a linked folder, stays in its project when it runs the `acta`
  command itself, as it already did with Acta's tools: it no longer gets the title, the folders
  or the briefing of another project by naming it or by going to its folder. It no longer links
  a folder to a project you already have either: do that in Acta, or with `acta link` in your
  own terminal, not with `!` in Claude Code. Your own commands see all your projects, as before.
- In the vault, a title, a host or a site being typed is kept when you change tab with the
  keyboard or quit Acta. It was lost.
- The guide speaks of your agent, whichever it is: Claude Code, Codex or Gemini. It names one
  only for what is its own.
- The guide is rewritten to be learned from and to find one answer in: the words of Acta in one
  minute, the mouse before the keys, and new chapters on working for clients, the chat and the
  browser, the command line, and problems and questions. It now says how to move to another
  computer, what each kind of file holds, and what goes to your agent's provider. Its chapters
  are in groups, in the app as on the website.
- On Windows and Linux, the menus (File, Edit, View and the others) show in full in the title
  bar whenever there is room. They go behind the Menu button only in a narrow window.
- A lighter title bar: the left sidebar's button is beside the sidebar, Back and Forward are
  beside the search field, and the menus that open are shorter, with plainer lines.

## 0.8.1 (2026-12-27)

- Claude Code is no longer the only way in: the first screen asks which agent you use, Claude
  Code, Codex or Gemini, and Acta then only speaks of that one. Turning Claude Code off on a
  computer that does not have it no longer ends with an error.
- Acta updates Claude Code when it starts, in the background, so that a new session has the
  newest version and its models. Open sessions are left alone. To turn it off: Settings ›
  Claude Code, "Update Claude Code when Acta starts".
- A conversation that continues moves to the current version of its model, such as from
  Opus 5.5 to 5.6, with nothing to type. A version you chose yourself stays.
- The text is easier to read: another font, larger, with more room between the lines. On
  Windows its letters are no longer squeezed, nor edged with colour.
- New colours: neutral greys in both themes, no longer bluish, and a dark left sidebar that
  stands out from the page, in the light theme too.
- The tab of a view, such as Terminal, Chat or the agent browser, has a cross that hides it,
  and even space around its name. The browser's own tabs show from the first one, each with
  its cross.

## 0.8.0 (2026-12-27)

- Acta is a new program: rewritten in Electron, with the look redone. The update arrives
  as usual. At its first start it copies your data into a new encrypted database with a
  key of its own; the earlier files stay as they were, readable by 0.7.0.
- A project keeps its links under its title: the environments of a client, its boards, its
  files. One click opens them, and so do the first letters of their name in the search.
- Code is coloured in the files and the changes you read. A file that a decision, a note or
  a document names, such as `src/webhook.ts:42`, opens with one click, at that line.
- Claude Code writes your e-mails and Teams messages: ask it, or choose "Write a message"
  on a page or a question. You read the text in Acta, correct it, and one button opens it
  as a draft in Outlook or Teams. Acta never sends. A contact now has an e-mail address.
- "New document from file…", in the File menu, makes a document of the knowledge base from
  a Markdown or text file: check the text, say in one line what it is, save.
- A topic can have a priority, from Critical to Low, which can also say how serious a
  finding is. Press `P`, sort the table by it, and My week puts the most pressing first.
- Every row has a complete menu by right click: topics and epics, notes, timeline
  entries, questions, contacts, documents, the trash and the tabs. Each command keeps the
  same words and the same key everywhere.
- The Guide is in the app: press `F1`, or Help › Documentation.
- Claude Code no longer asks where to start in a project without a folder: Acta makes one,
  in `acta-projects` in your home folder, and every topic of the project uses it. You can
  still give a project, an epic or a topic a folder of your choice. The first window also
  starts a project from a name alone.
- Working folders are reordered by dragging them, and the file you were viewing comes
  back when Acta starts again.
- When an update is ready, "Restart to update" in the Help menu applies it at once.
- On a Mac, Acta now needs macOS 13.5 or later.
- The download grows from about 60 MB to about 180 MB. On a computer with 8 GB of memory,
  Acta draws without the graphics card to use less of it.
- Topic and epic pages are laid out as project pages are: the current state, the
  description and the timeline on the left, the questions, transcripts and knowledge
  beside them. They stayed one narrow column before.
- The knowledge base shows the list and, beside it, the entry of the focused row to read
  or edit; `Enter` opens it as a page.
- A document or memory page shows its contents, its properties and its history beside its
  text: a heading in Contents scrolls the text to it, a version in History shows in the
  text's place.
- A memory unfolds on the page of its topic, epic or project, and `E` edits it there. A
  document can become a memory, and a memory a document, from its menu.
- The groups of the knowledge base, Questions and Contacts, and the epics in a project's
  topics, fold and unfold with a click on their title.
- Contacts shows the list and, beside it, who the focused contact is and what is open with
  them, with the meeting transcripts they took part in.
- A meeting transcript shows its words on the left and its date, people and what Claude
  Code made of it on the right.
- A meeting transcript can be added to a whole project, when the meeting was about more
  than one topic. "Process with Claude Code", on its page, starts the work in a session
  there: no command to copy any more.
- In a meeting transcript, `Mod+F` finds a word or a name, and what you select is copied with
  the time and the speaker of each line.
- A file you save from another app beside the one Acta opened for it is no longer deleted when
  you are done: Acta keeps it and says so.
- "Add a transcript" keeps the title, the date and the people you typed if Acta closes before
  you add it.
- A file changed in another app keeps what it was: its menu has "Open an earlier version".
- A page opened from the search, or a topic just made, has the keyboard at once: `S`, `P` and
  `D` act on it. The place a new topic goes to is said where you type its title.
- The status bar gives way in order when the window is narrow, and always keeps the files
  open in another app.
- Questions, the trash and the inbox show the list and, beside it, what you selected: the
  whole question, what a deleted page held, or a note with the places it can go to.
- Settings lists its sections at the left, and the keyboard shortcuts stand in columns, so
  most of them are in view at once.
- A long vault list stays fast to scroll, and the vault says when it could not be read
  instead of looking empty.
- The text shown before Claude Code is set up says exactly which permission rules setup
  writes: three that allow Acta, its browser and its vault, and the ones that keep
  Claude Code out of Acta's data files.
- The trash now does what it says: after 30 days, deleted things are removed for good.
  It happens once a day, right after the daily snapshot. After an update, a restored
  snapshot or a few days away, you always have at least a week to look first. A project,
  epic or topic waits for what it holds, and each row shows the days it really has left.
- The trash says why something cannot be restored yet ("Restore E-5 Kitchen first") and
  keeps it in the list. Before, it left the list in silence without coming back. What
  still holds things in use can be restored but not deleted for good, and the
  confirmation counts what had been deleted separately.
- Claude Code can fill a project in one go: type `/acta:init`, or choose "Fill from this
  folder" on an empty project. It proposes an outline of epics, topics, questions,
  contacts and knowledge from the folder, your notes or an export, and writes nothing
  before your yes. A folder with no project gets one. Run again, it updates what it
  wrote and leaves what you changed.
- "Imports by Claude Code" lists each import with what it wrote, and undoes the newest
  one: its records go to the trash, and the values it changed go back to what they were.
- An undone import is one row in the trash. Restore brings all of it back, its folder link included; Delete permanently
  removes all of it. When something must be restored, undone or selected first, the
  trash says what.
- Importing a backup that adds to something in the trash brings that project, epic or
  topic back, and the preview says how many.
- Importing a colleague's handover, or a backup of one project: "Into" puts it in its own
  project or in another one you have, and "Show what changes" lists each topic and epic
  with what it gains. What you already have is updated where you put it, never moved.
- An import no longer empties what belongs to your computer when the file does not have
  it: the active folder, a memory's folder and successor, a contact's epic.
- Hand over topics: the list shows each topic's status and fits small windows, a line
  says what a whole epic brings, and a topic created while the dialog is open is not
  taken along.
- Company networks: updates and dictation models now go through your system's proxy,
  a PAC file included (Windows and macOS), and accept the certificates your system
  accepts, so they work where a company inspects traffic. Claude Code in Acta's
  terminal gets the same proxy and certificates. Settings › Network says which proxy
  applies, lets you set one or none, and has "Test connection", which says what fails
  and why. A proxy password is kept in the vault. A model download that fails on the
  network says why.
- A page that cannot be read now says so, with Try again and Show the log, instead
  of showing an empty list, a blank page or a "deleted" notice. A failed status, due
  date or transcript change offers Try again, and so do folders, commits and files
  that could not be read. What is quick to read shows no loading state, and the palette
  says when a search failed.
- The vault (French « Accès »): keep logins, API keys, servers, databases, `.env`
  variables, certificates and secret notes, sealed until you unlock them. On Windows it
  opens with Windows Hello and a recovery key you keep; on macOS and Linux with a master
  password. It locks itself after 30 minutes without use, when the session locks and
  when Acta quits. Reveal shows a value for 15 seconds; Copy clears the clipboard after
  30 seconds. Find it under Go › Go to vault and in the sidebar.
- Certificates and key files in the vault: choose or drop a PEM, DER or PKCS#12 file, a VPN
  profile or a kubeconfig. Acta reads who a certificate is for and until when, seals its
  key, and offers to move the file left on the disk to the trash. A certificate that ends
  within 30 days says so in the list and on its project's page. "Save as…" gives the file
  back. A `.env` file can be imported, and a private key pasted or chosen.
- Vault entries can be renamed, moved, changed of kind, copied and deleted from a right
  click on their row, by keys or from the palette, which also opens any of them by name.
  `Ctrl+Z` undoes a change to an entry, a password included. `Esc` on a new entry whose
  title was not typed removes it.
- Your recovery key can be printed, on Windows and macOS.
- Files and Commits: find in a file or a diff, copy a part of it or mention it to Claude
  Code, see an image before and after, show only the changed files, and go back and
  forward through what you read.
- A menu bar: File, Edit, View, Go, Page, Tools and Help hold every command with its
  key. On Windows and Linux it opens from one button of the titlebar (press `Alt` or `F10`
  to reach it by keyboard, `Alt+F` and the other underlined letters to open a menu); on macOS it
  is the system menu bar.
- The titlebar keeps the few controls used all day. The other view and area toggles and the
  Layout menu are in the View menu.
- New keys: `Ctrl+Shift+T` (`Cmd+Shift+T`) reopens the last closed tab, `Ctrl+D`
  (`Cmd+D`) opens a document or memory, `Ctrl+Q` quits on Linux.
- macOS: the Edit menu now carries cut, copy, paste and select all, so they work in the
  chat and agent browser pages too.
- The Keyboard shortcuts page is grouped by menu. Palette toggles read "Terminal: Show"
  or "Terminal: Hide". Back, Forward and every "More" button have tooltips, and key
  hints on a highlighted menu row are easier to read.
- Vault: a value revealed in one tab group stays hidden in another showing the same
  entry, and Reveal there shows it there instead of hiding it; a one-time code that
  cannot be read again hides instead of staying at 0 s; a `.env` holding only names
  the entry keeps for itself (such as `PASSWORD`) offers nothing to add; Reset Acta
  also removes the vault's Windows Hello key.
- A backup made while the vault is unlocked opens it with the backup's own passphrase, so
  a new computer needs only the file and that passphrase. "Back up" and the import preview
  say which key opens the vault; entries from another vault's backup are sealed again under
  yours, right away or at the next unlock, which asks for that backup's passphrase,
  recovery key or master password, or deletes them.
- A vault from another system is set up for this computer when you unlock it: Windows Hello
  with a recovery key on Windows, a master password on macOS and Linux. If Windows Hello
  does not confirm, nothing is saved and you can try again.
- Vault: a `.env` of more than 20 variables is kept whole (up to 200), and on Windows the
  vault no longer locks again every second where the system refuses to say whether the
  session is locked.
- A document's summary counter reads "/ 120", the limit Claude Code writes under; over
  it the counter takes the warning colour and Save waits until the summary is short
  enough.
- `acta brief`, `entries`, `log`, `kb`, `kb read`, `kb write`, `kb verify`, `kb retire`
  and `sessions` take `--json` for scripts, as `find` and `update` do; `create` takes
  `--json-output`, which gives the ids it created.
- A Claude Code session started in Acta stays listed on the page it was started from,
  even when Claude Code turns to another topic, and a new session shows at once instead
  of now and then only after 30 seconds.
- Texts are easier to read: lines are shorter, inline code stands on a chip you can see,
  a quote has a rule beside it, every alert has its icon, and headings, lists and
  timeline entries keep even distances. In a document, a wide code block or table uses
  the width the page has.
- A transcript shows its times in their short form, and what Claude Code made of it as
  rows you can walk with the arrow keys.
- Menus, dialogs, tooltips and messages fade in, and the palette, dialogs and messages
  fade out, unless your system asks for reduced motion.
- Text fields show a clearer focus, rows answer while you press them, and an overdue date
  stands on a badge.
- The Knowledge base's filters are menus that say what they show, with one Clear for all.
- The status bar opens Settings at Claude Code, and the release notes after an update.
- An edit left unsaved in another tab comes back when you open the same editor again.
- Acta says so when an update could not be applied or your preferences could not be saved.
- The vault's password generator lets you choose the length and the characters, or a few
  words, and shows the password and its strength before you use it.
- Vault entries take fields of your own, public or secret, and the optional ones of their
  kind: a one-time code, a note, a key id, an SSH public key.
- Settings has a Vault section: when the vault locks by itself, and how to change its
  master password or its recovery key.
- What you asked of a locked vault (reveal, copy, set a password) is done as soon as you
  unlock it.
- Acta starts in French on a system in French, the first time. Before, it always started
  in English.
- "New project…" offers to choose the folder of the project, or takes a name alone. While
  there is no project, "Capture a note", `Mod+N`, `Mod+O` and the empty tree all lead to
  choosing the first folder, whatever page is open.
- On a narrow page, or with a tool docked beside it, what needs attention in a project comes
  before its topics.
- "Overdue" at the top of a project counts late questions as well as late topics.
- A topic made from a note no longer takes you out of the inbox: a message names it and
  opens it.
- Dates less than six months old keep their day after New Year ("18 Dec", not "Dec 2026").
- A new vault entry made from the vault's own page goes to the project you are working on,
  not to all projects.
- "Export for the client…", in the File menu and in the menu of a project, writes a Word or
  PDF document that anyone can read: the state of the topics, decisions, open questions and
  what is left to do, for the whole project or the last 7 days. You see the sheet and choose
  what goes in; the vault, notes and files never do. The numbers of your records, such as
  `T-12`, are taken out, and the last 7 days start with the topics that moved.
- "Add a transcript" proposes the day of the meeting written at the top of the text or in
  the name of the file, instead of today.
- While a project has no topic, "Getting started" has the meeting to process.
- Each result of the search quotes its own text: several results of a kind all quoted the
  first one. Commands and topics that only have the letters typed scattered in their
  words are no longer proposed.
- An answer you noted is read on its question while it waits in the inbox, and the note
  says which question it answers.
- After an import, a `T-2` written in a text still names the same topic, whatever number
  it has here.
- An import lists the questions, contacts, transcripts and files it brings, and a whole
  project imported after a handover of it brings its links.
- The terminal's button hides it again, and its sidebar with it, as its key does.
- With several clients: a note left open stays for the project it was written for,
  wherever you open it again, and a note started from a contact is for the project of that
  contact. Before, both could go to another client.
- A "+" beside "Projects" adds a project, and "project" typed in the search finds "New
  project…" before the commands that move the view.
- "Restore" on a page deleted with its project says what to restore first, instead of "Could
  not save".

## 0.7.0 (2026-12-16)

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
- Pages use the width of the window: a page is laid out as regions on a grid that fits
  the window, and each region scrolls on its own. Narrow windows stack the regions in
  one column. The project page is the first to follow it, and its Overview takes at
  most 35% of the width, in three columns.
- The Reading width setting is gone: the grid now decides widths from the window.
- Groundwork for the vault (ADR 0018), the password manager Claude Code will use
  without reading the secrets: storage, sealing and backups are in place, and backup
  files now use payload version 7. Backups from 0.6.0 (versions 5 and 6) still import;
  a backup written by this version cannot be imported by 0.6.0. On the agent side, `acta mcp vault` and the agent browser's
  `fill_credential` are present, and `acta setup` adds deny rules on Acta's data
  files. The vault screens and the app's approval step are not there yet, so nothing
  can be stored or filled for now.
- Hand topics over to a colleague: "Hand over topics..." (in the palette and in the
  Projects tree's menu) lets you tick epics and topics of a project and save them as a
  backup file sealed with a passphrase. Give the passphrase separately from the file; your
  colleague opens it with Import, and a later handover of the same topics updates
  their copy. The file carries the topics, their timeline, notes, questions, the
  knowledge written for them, their files and the contacts they name; never the
  vault, your working folders or the trash.
- Polish: a topic whose timeline holds only status or Report to events no longer says
  "No entries yet"; the Questions and Report to columns of the topic table no longer
  touch; decision entries are no wider than their text; the Settings > Claude Code rows
  line up on the right; "Co-Authored-By" no longer wraps; the inbox and trash meta lines
  separate their items with " · ".
- Dependencies: `age` 0.13, and `ureq` 3.6, which moves TLS from `ring` to `aws-lc-rs`.
