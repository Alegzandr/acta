# Acta design: key screens

Part of the Acta design system, written for the GPUI app (before 2026-12-24). It says what each part does. How it looks and how pages are laid out is in [DESIGN.md](../../DESIGN.md) and [electron.md](electron.md), which win. The index, with the direction and the principles, is [gpui.md](gpui.md). Section numbers are shared across all parts.

## 8. Key screens

Widths are for the default 1440 x 900 window. Since 2026-12-15 pages are fitted to the window as regions (layout.md 4.2.2): 8.1 and 8.37 draw whole windows at 1440 and 1920, the page not scrolling and each region scrolling on its own; wireframes drawn before that on a single centred column (8.6, 8.7, 8.10, 8.14, 8.20 to 8.23, 8.28, 8.50 to 8.55 and others) still give each section's parts, order and spacing, and 4.2.2 decides which region holds the section. Fitted wireframes are drawn at 12 px per character and about 24 px per row, while interface text is about 7 px per character, so real lines hold about 1.7 times what is drawn and regions show more rows than drawn. Every screen exists in both themes; the wireframes show structure, which is the same in both. Sidebars drawn in 8.2, 8.7 and 8.10 are excerpts from inside an expanded project node. `( )` is a status glyph, `[ ]` a control, `·` a separator rendered as 8 of space plus the next item, not a character.

### 8.1 Main window, topic page

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal / Embed the terminal                                      [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Embed the terminal bound to the project                                                         |
|     [i] Inbox      4 |--------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                                              |                                   |
|     (o) Naming       |  Current state         2 h ago, Claude Code                  |  Status     [(.) Active v]        |
|   v Core UI          |  Rendering and input work on Windows. Resize                 |  Due        15 Dec 2026           |
|       (v) App shell  |  still drops the last row; the fix is in progress.           |             In 24 days            |
|       (.) Sidebar t..|                                                              |  Report to  Marie                 |
|       ( ) Palette   *|                                                              |  Epic       Terminal              |
|   v Terminal         |--------------------------------------------------------------|  Folders    > [f] embed-t.. +1    |
|      [(.) Embed th..]|  Description                                                 |  T-42 · Updated 2 h ago           |
|       (=) Scrollback |  Run Claude Code inside Acta, in the project                 |                                   |
|       (-) Links      |  directory, so the tracker and the agent share one           +-----------------------------------|
|       > 3 closed     |  window.                                                     |  Questions  2                     |
|   > Notes            |                                                              |  (?) Can we keep the v1     (A)   |
| > Atlas              |--------------------------------------------------------------|      export format until March,   |
| > Field notes        |  Timeline         [All|Progress|Decisions|Discussion]        |      or must both ship together?  |
|                      |  [>] Claude Code  Progress  2 h ago                          |      Asked Marie                  |
|                      |      Resize now reflows the grid; the last row is still      |      Overdue by 3 days            |
|                      |      cut when the panel is under 12 rows.                    |  (?) Which Windows versions *[>]  |
|                      |                                                              |      must the installer support?  |
|                      |  +-----------------------------------------------+           |  > 2 closed                       |
|                      |  | (A) Alexandre  Decision  Tue 14:05            |           |                                   |
|                      |  |     One session per project. Navigating never |           +-----------------------------------|
|                      |  |     restarts it; Restart here does.           |           |  Transcripts  1            [+]    |
|                      |  +-----------------------------------------------+           |  [d] Weekly sync        12 Dec    |
|                      |  (.) Alexandre set status to Active  Tue 13:58               |                                   |
|                      |                                                              +-----------------------------------|
|                      |  [>] Claude Code  Progress  Mon 16:20                        |  Knowledge  3                     |
|                      |      ConPTY spike merged; the minimum is Windows 10          |  [d] Resize protocol   2 h ago    |
|                      |      1809.                                                   |      How the grid reflows; r..    |
|                      |                                                              |  [m] ConPTY minimum        Mon    |
|                      |  [>] Claude Code  Discussion  Mon 11:02                      |      Needs Windows 10 1809 o..    |
|----------------------|      Alacritty's grid keeps scrollback in a ring;            |  1 more from project Acta         |
|  [t] Trash           |    ... scrolls on its own                                    |                                   |
|  [s] Settings        |                                                              |                                   |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

Annotations: fitted in two columns (layout.md 4.2.2): page area 1180 x about 840. Head: the title, 20 above and 16 below, a 1px `border.subtle` line under it across the page. Column A (754): Current state (fitted, at most 40% of the height), Description (fitted, at most 25%), Timeline (flexible, the rest). Column B (425): Properties (fitted, never capped), Questions (at most 40%), Transcripts (at most 25%), Knowledge (flexible). Regions meet edge to edge, separated by 1px `border.subtle` lines; no region has a surface, an outline or a radius. Prose wraps at the measure (510 at the default size, typography.md 3.3), so the current state and the timeline bodies leave the rest of column A's width empty inside the region; the current state has no panel on a fitted page, and the decision entry's box hangs its padding and border (17) into the region's padding so its text keeps the timeline's edge (components-records.md 5). Scrolling: the page does not scroll. Each region scrolls on its own under its fixed header row (Timeline here, "... scrolls on its own" marks where its content continues); the "new entries" button belongs to the Timeline region (6.5). Keyboard: reading order is column A top to bottom, then column B: current state, description, timeline, properties, questions, transcripts, knowledge; `F6` stops at each region before the sidebar. Each region's scroll position comes back with the tab (`topic.timeline`, `topic.questions`, ...). One tab is open, so there is no tab bar. The tree follows 4.2.1: it lists every project; "Acta" is expanded because the open page belongs to it, "Atlas" and "Field notes" are folded. `[i]` is `inbox`, `[k]` is `library`, `[t]` `trash-2`, `[s]` `settings`, `[p]` `folder`; in the titlebar `[=]` is the sidebar toggle, `[o]` the chat toggle, `[>_]` the terminal toggle. Tree glyphs: `(o)` Draft, `( )` Planned, `(.)` Active, `(=)` Blocked, `(v)` Done, `(-)` Dropped. The page's location is in the titlebar breadcrumb and nowhere else; its title heads the page. `> [f]` is the folded working-folders row (5, 8.11), here as the value of the Folders property. The timeline has no composer (components-records.md 5, Who writes the timeline): entries come from Claude Code, and the human edits or deletes them from each entry's menu. In the status bar, `(v)` is the `circle-check` glyph of the ready state.

### 8.2 Notes inbox

```
+----------------------+-------------------------------------------------------------------------+
|  [Inbox          4]  |                               32                                        |
|                      |        Inbox                                         <- type.title      |
|  (o) Naming          |    8   4 notes · Acta                                <- type.small      |
|  v Core UI           |    24                                                                   |
|    ...               |        +--------------------------------------------------------+       |
|                      |        | Note for Acta                                          | 72    |
|                      |        |                              Ctrl Enter to save  [Add] |       |
|                      |        +--------------------------------------------------------+       |
|                      |    24                                                                   |
|                      |        [Open|Filed]                      [File with Claude Code]        |
|                      |    12                                                                   |
|                      |        +--------------------------------------------------------+       |
|                      |        | Terminal should remember its width per project, not    |       |
|                      |        | globally.                                              |       |
|                      |        | 10 min ago                              [->] [e] [x]   |       |
|                      |        +--------------------------------------------------------+       |
|                      |    8                                                                    |
|                      |        +--------------------------------------------------------+       |
|                      |        | Idea: weekly digest of decisions across all topics.    |       |
|                      |        | Yesterday 18:42                                        |       |
|                      |        +--------------------------------------------------------+       |
+----------------------+-------------------------------------------------------------------------+
```

Annotations: the capture editor is focused when the inbox opens. Newest note first. Card actions appear on hover or focus only (shown on the first card): Make topic `T`, Edit `Enter`, Delete `Delete`. "File with Claude Code" is the single secondary button: it shows the terminal and runs the filing command (`/acta:triage`) in the project's session. The command is typed into that session only when Claude Code sits idle at an empty prompt (nothing printed for 1.5 s, no "esc to interrupt", no question ("Do you want") and no numbered choice anywhere on screen, the cursor on an empty `>` line); with no live session, one starts on the project's folders with the command as its first prompt; with Claude Code mid-task (or anything that does not read as idle), nothing is typed and the restart confirmation of 6.4 asks before a new session starts on the command; resulting topics arrive as Draft with unread dots, and their notes move to Filed with links. With the Open filter empty the button is disabled. `J` / `K` move between cards.

### 8.3 Command palette

```
                    |<------------------------- 640 ------------------------->|
            96 from +---------------------------------------------------------+
            window  | (s)  term                                               | 44  input, type.reading
            top     +---------------------------------------------------------+
                    | Topics                                                  | 28  group label
                    |[(.) Embed the terminal        Acta / Terminal          ]| 32  selected: fill.selected
                    | (=) Terminal scrollback       Acta / Terminal           | 32
                    | (v) Terminal spike            Acta / Research           | 32
                    | Commands                                                | 28
                    |  >_ Toggle terminal                            Ctrl `   | 32
                    |  >_ Terminal: Move to bottom panel                      | 32
                    +---------------------------------------------------------+
                    | Enter open   Ctrl Enter open in new tab       Esc close | 28  footer, type.small
                    +---------------------------------------------------------+
                      bg.overlay, border.default, radius.xl, shadow.overlay, no scrim
```

Annotations: empty query shows "Recent" (the last 5 topics) then the 5 most relevant commands for the current page. Group order is fixed (Topics, Epics, Knowledge, Commands, Projects) so results do not jump between keystrokes, except that a title equal to the query leads with its group (components.md 5); within a group, ranking is match quality then recency. `Up` / `Down` wrap; `Tab` narrows to the group of the selected row (adds the scope chip); `Backspace` on an empty input removes the chip.

### 8.4 Terminal tool window beside a topic

```
+------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal / Embed the terminal          [Search  Ctrl K] [o] [>_ on] - [] X | 36
+----------------------+-------------------------------------+-----------------------------------+
| v Acta               |  32                                 | Terminal on Em.. [g]em..v [r] [-] |
|   v Terminal         |  Embed the terminal bound to        |-----------------------------------|
|      [(.) Embed th..]|  the project                        |  > claude                         |
|                      |  Status   [(.) Active v]            |                                   |
|                      |  Epic     Terminal                  |  * Fixing the resize path in      |
|                      |  Folders > [g] embed-terminal v  +2 |    crates/terminal/src/grid.rs    |
|                      |            [b] embed · 3 changed    |                                   |
|                      |  Id       T-42                      |                                   |
|                      |  Updated  just now by Claude Code   |  * acta log "Resize fixed"        |
|                      |  +-------------------------------+  |                                   |
|                      |  | Current state                 |  |  > _                              |
|                      |  | Resize is fixed on Windows.   |  |                                   |
|                      |  +-------------------------------+  |                                   |
|                      |  ^ remote-change highlight, once    |                                   |
+----------------------+-------------------------------------+-----------------------------------+
| [p] Acta   (v) Claude Code: ready                                                   Acta 0.4.1 | 24
+------------------------------------------------------------------------------------------------+
  260                    532 page (min 420): stacked,       648 right dock = 80 cols, bg.sunken
                         content width 468 (4.2.2)            header 28, then the grid, padding 12
```

Annotations: the terminal is a tool window in the right dock (4.5). Its header names what the session is on ("on topic Embed the terminal", truncated here), then the folder switcher with the folder the session runs in (`[g]` is `git-branch`, the automatic icon of a worktree), and holds Restart here `[r]` and hide `[-]`; the titlebar toggle shows `fill.selected` while it is visible. The divider is a resize handle. With the dock open the page group is 532 wide, so the page is stacked (`P` under 960, layout.md 4.2.2): one column, 468 inside its padding, so under the 520 threshold the folder row takes its two-line form, the git state (`[b]` `git-branch` 12, branch, changed count) moving under the switcher (8.11). The session starts in the active folder of the page it was opened from, with the other folders it sees passed along (8.11 shows what the tool window says when there is no folder or the folder is gone); when the session ends, the grid shows one line, "Session ended. Enter to restart.", in `text.tertiary`, and restarting uses the folders of the page open at that moment. The current-state update written by Claude Code appears in the page with the highlight while focus stays in the terminal.

### 8.5 First run

```
+------------------------------------------------------------------------------------------------+
| Acta                                                                              - [] X       | 36
+------------------------------------------------------------------------------------------------+
|                                        (no sidebar until a project exists)                     |
|                                                                                                |
|                96  Start with a project                              <- type.title             |
|                12  A project is a folder you work on with Claude Code. Acta keeps its          |
|                    topics, decisions and notes next to the work.     <- type.reading, 480 max  |
|                24  [Choose a folder  Ctrl O]                         <- primary, 28            |
|                32  Then                                              <- type.label             |
|                 8  1  Connect Claude Code        acta setup          <- type.ui + type.code    |
|                 4  2  Capture a first note       Ctrl N                                        |
|                 4  3  Open the terminal          Ctrl `                                        |
|                                                                                                |
+------------------------------------------------------------------------------------------------+
  column 560 centred (the page grid's exception, 4.2.2); left-aligned inside it; no logo, no illustration
```

Annotations: the three steps are plain text rows in `text.secondary` (not a checklist to tick, not a wizard); once the project exists they come back as actions in the project page's Getting started section, which goes once the project has a topic (components-app.md 5, Onboarding). Since 2026-12-16 the rows read "Set up Claude Code" (no hint), "Capture a first note" `Ctrl N` and "Start Claude Code" ``Ctrl Shift ` ``. Choosing a folder creates the project named after the folder, attaches the folder to the project as its working folder (active by default), and opens its inbox with the capture editor focused. Other empty states follow the same pattern at the top of their column: empty project ("No topics yet. Capture notes and let Claude Code file them, or start one yourself." [New topic]), empty epic, empty timeline, no search results.

### 8.6 Topic page, knowledge section expanded

```
        Knowledge  3                                                           [+]     28  type.label + count
     4  [d] Resize protocol    How the grid reflows; read before touching it   [>]  2 h ago   32
        [m] ConPTY minimum     Needs Windows 10 1809 or later                  [>]  Mon       32  expanded:
               ConPTY is missing before Windows 10 1809. Acta refuses to start the      <- type.reading,
               terminal there and says why; do not add a winpty fallback.                  inset 32
               Written by Claude Code Mon 16:20 · edited by Alexandre 10 min ago
               [Edit] [History] [Move] [Delete]                                         <- ghost
        [m] One session        One terminal per project by decision            (A)  Tue       32
     8  From epic Terminal                                         <- type.small, tertiary
        [d] Terminal research  What alacritty_terminal gives us and what not   (A)  12 Nov    32
        [m] Shell detection  * Use COMSPEC on Windows, SHELL elsewhere         [>]  11 Nov    32
     8  From project Acta
        [d] Architecture       Crates, data flow, where things live            (A)  9 Nov     32
        [m] Sample data        Sample and test data uses the name Alexandre    [>]  3 Nov     32
    32
        Timeline               [All|Progress|Decisions|Discussion]
        |icon|<- title, max 40% ->|<- summary, fills, truncates ->|<- mark ->|<- time 72 ->|
```

Annotations: `[d]` is the `file-text` icon, `[m]` the `pin` icon; `[>]` last written by Claude Code, `(A)` by Alexandre; `*` is the unread dot. Own entries first, then nearest level. On epic and project pages the same section sits under the description and ends with the roll-up row ("31 more in the topics of this epic") instead of, or after, inherited groups; a project has nothing to inherit.

### 8.7 Document reading view

```
+----------------------+-------------------------------------------------------------------------+
|  Inbox            4  |                               32                                        |
|  v Terminal          |    32   (the breadcrumb is in the titlebar)                             |
|   [(.) Embed the..]  |        Resize protocol                           <- type.title 24/30    |
|    (=) Scrollback    |     8  How the grid reflows; read before touching it  <- reading, secondary |
|                      |    12  Kind      Document                        <- properties block    |
|                      |        Level     Topic Embed the terminal                               |
|                      |        Id        K-7                                                    |
|                      |        Updated   2 h ago by Claude Code                                 |
|                      |    12  [Edit] [History] [...]                    <- ghost               |
|                      |    24  ----------------------------------------------------------       |
|                      |    24                                                                   |
|                      |        Goals                                     <- h2, type.subtitle   |
|                      |     8  The grid must reflow on every resize without losing the          |
|                      |        scrollback position. Three cases matter:  <- type.document 16/26 |
|                      |    16                                                                   |
|                      |          -  Width shrinks: soft-wrapped lines rewrap.                   |
|                      |          -  Height shrinks: rows move into scrollback.                  |
|                      |    32                                                                   |
|                      |        Sequence                                                         |
|                      |     8  +--------------------------------------------------------+       |
|                      |        | resize(cols, rows) -> pty.resize -> grid.reflow        | code  |
|                      |        +--------------------------------------------------------+       |
|                      |    16  Step        Owner      Budget                                    |
|                      |        ---------------------------------------- <- border.subtle rows   |
|                      |        Measure     view       1 ms                                      |
|                      |        Reflow      grid       4 ms                                      |
+----------------------+-------------------------------------------------------------------------+
  260                           drawn on the old single column, as the stacked form: fitted, the Contents, the body
                                and the properties with history are regions side by side (4.2.2)
```

Annotations: the tree keeps the owning topic selected. Edit turns this same page into the editor (title, summary and body become editable in place; a 44 Save bar appears at the bottom of the pane). History replaces everything under the rule with the revision list and the selected version. `Alt+Left` returns to the topic at its previous scroll position.

### 8.8 Import preview

```
            +------------------------------------------------------------+
            | Import "acta-2026-11-20.acta-backup"                        |  type.heading
            | Exported 20 Nov 2026 · format 1 · 4 projects                |  type.small
         16 |                                                            |
            |                    Created     Updated     Skipped         |  type.small, tertiary
            | Projects                 1           0           3         |  rows 28, tnum,
            | Epics                    2           1           9         |  zeros in tertiary
            | Topics                   7           2          22         |
            | Entries                 31           0         148         |
            | Notes                    4           0           8         |
            | Documents                2           1           6         |
            | Memories                 9           2          31         |
         16 |                                                            |
            | Nothing here will be deleted. Skipped records are the same |  type.ui, secondary
            | as, or older than, what Acta already has.                  |
            | Show what changes                                          |  ghost
         24 |                                        [Cancel]  [Import]  |
            +------------------------------------------------------------+
              520, bg.overlay, radius.xl, padding 24, over scrim; focus starts on Cancel
```

### 8.9 Key-loss recovery

```
+------------------------------------------------------------------------------------------------+
| Acta                                                                              - [] X       |
+------------------------------------------------------------------------------------------------+
|                96  Acta cannot open its database                     <- type.title             |
|                12  The database is on this computer and intact, but its key is missing         |
|                    from Windows Credential Manager. This usually follows a system              |
|                    reinstall, a new user profile or a move to another machine.                 |
|                12  Acta has not changed the file:                    <- type.reading           |
|                 4  C:\Users\Alexandre\AppData\Roaming\Acta\acta.db   <- type.code, selectable  |
|                24  [Import a backup...]  [Try again]                <- primary, secondary     |
|                24  Without the key or an export, the content cannot be read. You can           |
|                    start empty; the file is kept as acta.unreadable-2026-11-20-091200.db       |
|                 8  Start empty                                       <- ghost                  |
+------------------------------------------------------------------------------------------------+
  column 560 centred, left-aligned; no sidebar, no icon, no red; keychain name per platform
```

Annotations: the keychain is named as the platform names it (Windows Credential Manager, macOS Keychain, the Secret Service keyring; the `keychain.*` strings, whose French values carry their article). "Import an export..." leads to the normal import preview, where every row is Created. The sentence about what cannot be done is stated once, plainly, and is not softened.

### 8.10 Knowledge base (project)

```
+----------------------+-------------------------------------------------------------------------+
|  Inbox            4  |                               32                                        |
| [Knowledge        ]  |        Knowledge                                 <- type.title          |
|                      |     8  Acta · 12 documents, 43 memories          <- type.small          |
|  (o) Naming          |    24  +--------------------------------------------------------+       |
|  v Core UI           |        | (s) Search knowledge                                   | 28    |
|    ...               |        +--------------------------------------------------------+       |
|  v Terminal          |    12  [Level: All v] [Kind: Memories v] [Author: Claude Code v]  Clear  |
|    ...               |    24                                                                   |
|                      |        Project Acta                                          14         |
|                      |        [m] Sample data       Sample and test data uses th..  [>] 3 Nov  |
|                      |        [m] Commit style      Imperative subject, no trailers [>] 2 Nov  |
|                      |    16  Epic Terminal                                          6         |
|                      |        [m] Shell detection * Use COMSPEC on Windows, SHEL..  [>] 11 Nov |
|                      |    16  Topic Embed the terminal                               2         |
|                      |        [m] ConPTY minimum    Needs Windows 10 1809 or later  [>] Mon    |
|                      |               ConPTY is missing before Windows 10 1809. Acta refuses    |
|                      |               to start the terminal there and says why.                 |
|                      |               Written by Claude Code Mon 16:20                          |
|                      |               [Edit] [History] [Move] [Delete]                          |
+----------------------+-------------------------------------------------------------------------+
  260; Knowledge row selected     stacked form (under 960);    groups widest level first; rows as in 8.6;
                                 fitted, the list and the reader are two regions (8.37)
```

Annotations: the view with two filters set (kind and author). Set filters take the chip look, `fill.selected` with their own `x` (components.md 5, Filter dropdown; 2026-12-16). Group names link to the project, epic or topic. A memory unfolds in place, so the human can read, correct, move or delete what the agent recorded without leaving the list; a document row opens 8.7.

### 8.11 Working folders

The folder row at rest. It is the value of the Folders property, so the label "Folders" stands to its left (not drawn here). The cases:

```
        > [g] embed-terminal v  [b] topic/embed · 3 changed  +2              28  own active folder: no label

        > [r] Acta v  [b] main  +1  from project Acta                        28  inherited active folder: label, a link

        > [x] Acta v  from project Acta  Not found on this computer  [Locate...]   active folder missing

        > [g] embed-terminal v  [b] topic/embed  +2  [x] 1 not found         28  additional missing: launch not blocked

          [f] No working folder yet. Made at the first start.            [Set working folder...]
        |chev|<- switcher: icon, name, v ->|12|<- git ->|12|count|12|<- origin ->|12|<- state ->|
```

The same rows when the column is under 520 (the normal case with the terminal docked: 468). The switcher and the count stay on the first line; the rest moves to a second line aligned with the switcher's icon, and the row is 52:

```
        > [g] embed-terminal v  +2                                   52
              [b] topic/embed · 3 changed

        > [x] Acta v                                                 52
              from project Acta  Not found on this computer  [Locate...]
        |<------------------------ 468 ------------------------>|
```

The switcher open (on the folder row or in the terminal header; the same menu):

```
        > [g] embed-terminal v
          +--------------------------------------------+
          | This topic                                 |  group labels: type.small, tertiary
          | [g]  embed-terminal                 Active |  32 per item
          | [k]  Design notes                          |
          | From epic Terminal                         |
          | [p]  alacritty fork                        |
          | From project Acta                          |
          | [r]  Acta                                  |
          | [d]  acta-docs                   Not found |  text.disabled, cannot be chosen
          |--------------------------------------------|
          | Edit folders...                            |
          | Add folder...                              |
          +--------------------------------------------+
            dropdown menu (5): min 200, max 320; type-ahead by name
```

Unfolded on a topic worked in its own git worktree, with a folder of its own for notes, inheriting its epic's crate folder and its project's checkout and docs:

```
        v [g] embed-terminal v   Working folders  5                          28  header
         8  This topic                                         <- type.small, tertiary
            (o) [g] embed-terminal  [b] topic/embed · 3 changed  [c] Active  52  circle-dot, accent; name text.primary
                    ~\dev\acta-wt\embed-terminal                                 path: type.code, tertiary
            ( ) [k] Design notes                                             52  circle on hover/focus only
                    ~\notes\acta\terminal
         8  From epic Terminal
                [p] alacritty fork  [b] acta-patches                         52  another repository: passed
                    ~\dev\alacritty-fork
         8  From project Acta
                [r] Acta  [b] main                                           52
                    ~\dev\acta
                    (i) Another checkout of the same repository as embed-terminal.
                        Not passed to Claude Code here.
                [x] acta-docs   Not found on this computer  [Locate...]      52
                    D:\work\acta-docs
            [+ Add folder...]                                                28  ghost
         8  Claude Code starts in the active folder and may also read and edit the others.
    24
        +--------------------------------------------------------+
        | Current state                                          |
```

Folder settings, unfolded in place under an own folder (here a git worktree in Commit and push mode):

```
            (o) [g] embed-terminal  [b] topic/embed · 3 changed  [c] Active
                    ~\dev\acta-wt\embed-terminal
        12
                    Name   [embed-terminal                ]                  text input 240, placeholder = last segment
         8
                    Icon   [A][f][r][g][<>][b][k][s][w][m][d][t][a]          13 toggles 28, "A" = Automatic, selected
         8
                    Commits by Claude Code                                   type.label, secondary
                    [ Manual | Commit | Commit and push ]                    segmented control, "Commit and push" selected
                    After each commit, Claude Code also pushes to the branch's upstream.
                    Never forced; it stops and tells you if a push is rejected or needs a sign-in.
         8
                    [v] Commit in my name, without Co-Authored-By Claude     checkbox
                    [ ] Also on main                                         checkbox, off
                    Commits use your git identity: Alexandre.                type.small, tertiary
         8
                    Acta writes these rules to .claude/settings.local.json in this folder,
                    kept out of git.                                         type.small, tertiary
```

Unfolded on a topic with nothing of its own:

```
        v [r] Acta v   Working folders  2
         8  This topic
                No folders of its own.                                       type.small, tertiary
         8  From project Acta
            (o) [r] Acta  [b] main                                [c] Active
                    ~\dev\acta
            ( ) [d] acta-docs
                    ~\dev\acta-docs
            [+ Add folder...]
         8  Claude Code starts in the active folder and may also read and edit the others.
```

The terminal pane when there is nothing to start in, and when the active folder is gone:

```
+-----------------------------------+      +-----------------------------------+
| 12                                |      | 12                                |
|  Where should Claude Code start?  |      |  The working folder was not found |  type.heading
|  8                                |      |  8                                |
|  Embed the terminal has no        |      |  Claude Code was not started.     |  type.reading,
|  working folder, and neither has  |      |  This is the active folder of     |  text.secondary
|  its epic or its project.         |      |  topic Embed the terminal, and it |
| 16                                |      |  is not on this computer:         |
|  [v] Save as the working folder   |      |  8                                |
|      of project Acta              |      |  C:\Users\Alexandre\dev\acta      |  type.code,
|  4   If not saved, it is used     |      |                                   |  selectable
|      until Acta quits.            |      | 24                                |
| 24                                |      |  [Locate folder...]  [Try again]  |  primary, secondary
|  [Choose a folder...]             |      | 16                                |
|                                   |      |  Or start in another folder:      |  type.small, secondary
|                                   |      |  [d] acta-docs v                  |  the switcher
+-----------------------------------+      +-----------------------------------+
  terminal surface (bg.sunken dark, bg.raised light), padding 12, text max 480, focus on the primary button
```

Annotations: icons are the folders' own: `[g]` `git-branch` (automatic, a worktree), `[r]` `folder-git-2` (automatic, a repository), `[f]` `folder-open`, `[k]` `book-open`, `[p]` `package`, `[d]` `folder-open` (a plain folder); `[x]` is `folder-x` in `warning`, `[b]` `git-branch` 12 of the git state, `[c]` `git-commit-horizontal` 12 (automatic commits), `(i)` `info` 14, `(o)` `circle-dot` (active), `( )` `circle` (hover or focus only), `[v]` a checked checkbox, `v` after a name the switcher's `chevron-down`. In the first two blocks the rows are alternatives, not a list. The folded row always shows the active folder by name, so "where will Claude Code start" is answered without unfolding, and the switcher changes it without unfolding. Inherited rows are never edited from below (no settings form, no drag); their menu leads to the level that owns them, and "Set as active here" is the one thing a page decides about them. The terminal messages are the empty-state pattern on the terminal's surface, not dialogs.

### 8.12 Settings

```
+----------------------+-------------------------------------------------------------------------+
| v Acta               |                               32                                        |
|     [i] Inbox      4 |        Settings                                  <- type.title          |
|     ...              |    32                                                                   |
|                      |        Appearance                                <- type.subtitle 20/28 |
|                      |    8   Theme                              [System|Light|Dark]           |
|                      |        System follows your computer's setting.   <- type.small, tertiary|
|                      |        Language                                     [English v]         |
|                      |        Changes Acta's own text. What you and Claude Code write          |
|                      |        is never translated.                                             |
|                      |        Terminal text size                              [- 13 +]         |
|                      |    32                                                                   |
|                      |        Claude Code                                                      |
|                      |    8   (v) Claude Code found                               Done         |
|                      |        (v) Plugin files written                            Done         |
|                      |        (v) Plugin installed                                Done         |
|                      |        (o) Permission rules added                       Missing         |
|                      |        [Set up Claude Code]  Remove from Claude Code                    |
|                      |    32                                                                   |
|                      |        Data                                                             |
|                      |    8   Export                                       [Export...]         |
|                      |        Last export: 12 days ago                                         |
|                      |        Import                                       [Import...]         |
|----------------------|        Snapshots                    [Restore from snapshot...]          |
|  [t] Trash           |        11 snapshots kept; the newest is from today, 09:12               |
| [[s] Settings]       |        ...                                                              |
+----------------------+-------------------------------------------------------------------------+
```

Annotations: Settings is a page in the active tab; its sidebar row is selected. Sections in `type.subtitle`, setting rows of at least 44 with the description under the label and the control at the right. The fourth check is missing, so "Set up Claude Code" is the primary button. Since ADR 0013 the "Ready for Claude Code" block of 8.26 heads the section, and its Claude Code row replaces "Claude Code found". The Working folders, Chat and About sections follow below the fold. Nothing here has a Save button.

### 8.13 Chat panel states

```
+-------------------------------------+   +-------------------------------------+
| Chat  claude.ai      [^] [r] [.] [-] |   | Chat  claude.ai      [^] [r] [.] [-] |  header 28
+-------------------------------------+   +-------------------------------------+
| 16                                  |   | 16                                  |
|  Chat with Claude beside your work  |   |  The chat panel needs WebView2      |  type.heading
|  8                                  |   |  8                                  |
|  This panel shows claude.ai, the    |   |  Microsoft's WebView2 runtime is    |  type.reading,
|  website, in your system's web      |   |  not installed on this computer,    |  text.secondary
|  view. You sign in with your own    |   |  so Acta cannot show claude.ai      |
|  account, and Acta does not read    |   |  here. Everything else in Acta      |
|  or change anything on the page.    |   |  works.                             |
|  8                                  |   | 24                                  |
|  Once started, the web view uses    |   |  [Open claude.ai in your browser]   |  primary
|  about 400 MB of memory, also       |   |  Get WebView2   Try again           |  ghost
|  while the panel is hidden.         |   |                                     |
| 24                                  |   +-------------------------------------+
|  [Open claude.ai here]              |   | The chat is hidden while this is    |  under an overlay:
|  Open in your browser               |   | open.                               |  bg.sunken, one line
+-------------------------------------+   +-------------------------------------+
  bg.sunken, padding 16, text max 480; live state: the web view fills everything under the header
```

Annotations: left, the panel before the web view exists; right, Windows without the WebView2 runtime, and under it the placeholder shown while an overlay is open. `[^]` Open in browser, `[r]` Reload, `[.]` the menu, `[-]` hide; their tooltips open upward. On Linux none of this exists: the command opens the browser.

### 8.14 Epic page with its topic table

```
        Terminal                                                  <- type.title
    12  Progress   3 of 7 topics done  [=====-------]             <- properties block
        Due        18 Dec 2026  In 27 days                        <- the epic's own date
        Folders    > [f] ~\dev\acta  +1  from project Acta
        Id         E-3
        Updated    2 h ago by Claude Code
    24  Description
        Everything that runs Claude Code inside Acta.
    32  Knowledge  2                                          [+]
        ...
    32  [Open|Overdue|Next 7 days|All|Closed]  4 topics            [+]   28  toolbar
     8       Title                        Due Entries   Updated   28  header, type.small
        ------------------------------------------------------------    border.subtle
        (.)  Embed the terminal b..  ! 18 Nov      14   2 h ago   32  ! clock-alert, warning
        (=)  Terminal scrollback  *     Today       6   Mon       32  * unread dot
        ( )  Links in terminal ou..       Tue       0   12 Nov    32  due soon: text.secondary
        (o)  Session restore                        1   9 Nov     32  no date: empty cell
        |24 |<- title, fills ->|  |<- 88 ->|<- 56 ->|<- 72 ->|
```

Annotations: the epic's progress is computed (topics Done over topics not Dropped). The drawing is made on Saturday 21 Nov 2026. The Due column and the Overdue and Next 7 days segments are there because topics of this epic have dates; with none, the toolbar reads Open / All / Closed and the column is absent (components-records.md 5). The first topic is open and was due 18 Nov, so it is overdue: icon in `warning`, text in `text.secondary` (2026-12-16), tooltip "Overdue by 3 days, due 18 Nov 2026". The table shows open topics by default, in the tree's order; a project page shows the same table grouped by epic. Under 520 of column width the Entries column goes.

### 8.15 Tab bar

```
+----------------------+-------------------------------------------------------------------------+
|                      | [(.) Embed the terminal.. x]  [d] Resize protocol     (=) Scrollback  * | 32
|                      +-----------------------------+-------------------------------------------+
|                      |                               32                                        |
|                      |        Embed the terminal bound to the project                          |
+----------------------+-------------------------------------------------------------------------+
  tab bar only with 2+ tabs; bg.sunken; active tab bg.base, joined to the page, close button shown;
  tabs 120 to 220 wide: icon 14, title, then close on hover or the unread dot (*)
```

### 8.16 Updater window

```
            +--------------------------------------------------+
            | 24                                               |
            |  [A] Acta                         <- mark 24, type.ui-strong
            | 16                                               |
            |  Downloading update...            <- type.ui     |
            | 12                                               |
            |  [==================--------------------------]  |  4 high
            |                                             42%  |  type.small, tnum
            +--------------------------------------------------+
              360 x 132, bg.base, border.default, no caption buttons; same in both themes
```

Annotations: shown only when the main window is not ready 300 ms after launch; closed in the frame the main window opens. "Checking for updates..." has no bar; "Restarting..." has a full one. There is no button.

### 8.17 Workbench with the right sidebar shown (4.8)

```
+------------------------------------------------------------------------------------------------------+
| [<] [>]  Acta / Terminal / Embed the terminal  [Search Ctrl K]  [t][i][l][>_][c]  [L][B][R] [#] - [] X | 36
+----------------------+-------------------------------------+-----------------------------------------+
| Projects     [.] [-] | Embed the terminal bound to the     | [Terminal] Chat   on topic E.. [r][.][-]| 28 headers
|----------------------|  project                            |-----------------------------------------|
| v Acta               |  Status   [(.) Active v]            |  > claude                               |
|    Inbox          4  |  Epic     Terminal                  |                                         |
|    Knowledge         |  ...                                |                                         |
|  v Terminal          |                                     |                                         |
|    [(.) Embed th..]  |                                     |                                         |
|----------------------|                                     |                                         |
|  [t] Trash           |                                     |                                         |
|  [s] Settings        |                                     |                                         |
+----------------------+-------------------------------------+-----------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                           Acta 0.4.1 | 24
+------------------------------------------------------------------------------------------------------+
  260                    page area, min 420                    648 right sidebar
  view toggles: [t] Projects  [i] Inbox  [l] Knowledge  [>_] Terminal  [c] Chat (Windows)
  area toggles: [L] left  [B] bottom  [R] right, then [#] the Layout menu; [L] and [R] fill.selected
```

*The titlebar drawn here is the one before the menu bar (2026-12-16): it now reads app icon, File to Help, the left sidebar toggle, back, forward, the breadcrumb, Search, Terminal and Chat (layout.md 4.3; 8.58). The areas below are unchanged.*

Annotations: the default layout once the terminal has been shown. Both sidebars carry an area header: "Projects" alone on the left, two view tabs on the right (Terminal active in `fill.selected`, Chat in `text.tertiary`), then the active view's context and buttons, `[.]` the view menu, `[-]` hide the area. In the titlebar the Projects and Terminal toggles are selected; Inbox, Knowledge and Chat are not, and stay visible: they are the way back. Hidden areas and views cost nothing but their 28 toggle.

### 8.18 Dragging the Chat to the bottom of the page area

```
+----------------------+-------------------------------------+-----------------------------------------+
| Projects     [.] [-] | Embed the terminal bound to the     | [Terminal] (Chat) on topic E..[r][.][-] |
|----------------------|  project                            |-----------------------------------------|
| v Acta               |  ...                                |  > claude                               |
|  ...                 |                                     |                                         |
|                      |                                     |                                         |
|                      |  +- - - - - - - - - - - - - - - -+  |                                         |
|                      |  |                               |  |                                         |
|                      |  |  bottom panel, 320, as it     |  |                                         |
|                      |  |  will be after the drop       |  |                                         |
|                      |  |              +--------------+ |  |                                         |
|                      |  |              | [c] Chat     | |  |                                         |
|                      |  +- - - - - - - +--------------+-+  |                                         |
|                      |~~~~~~~~ 24 strip of the hidden bottom panel ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|
+----------------------+-------------------------------------+-----------------------------------------+
  (Chat) source tab at 60%; [c] Chat the drag chip, bg.overlay, 12 right and below the pointer;
  dashed box = the drop preview: 2px accent outline, fill.hover, radius.md, inset 4
```

Annotations: the pointer is on the 24 strip along the bottom of the page area, which stands for the hidden bottom panel; the preview shows the panel at its remembered 320, exactly where the chat will land. Had the chat been the visible tab of the right sidebar, its web view would be hidden for the whole drag, its place showing "Hidden while you rearrange the layout." Releasing shows the bottom panel with the chat, focuses it, and toasts "View moved to the bottom panel: Chat", Undo, Reset layout. `Esc`, or a release over the titlebar, puts the tab back at full opacity and changes nothing.

### 8.19 Page area split in two, terminal in the bottom panel, Inbox as a view

```
+-----------------------+------------------------------+-------------------------------+
|Projects [Inbox] [.][-]| [(.) Embed the t.. x] (=) S..| [d] Resize protocol         x |  28 / 32
|-----------------------|------------------------------+-------------------------------|
| Acta                  |    32                        |    32                         |
| [Note for Acta      ] |    Embed the terminal        |    Resize protocol            |
|                 [Add] |    bound to the project      |    How the grid tells the     |
| +-------------------+ |    ...                       |    shell its size...          |
| | Terminal should   | |                              |                               |
| | remember its..    | |                              |                               |
| +-------------------+ +------------------------------+-------------------------------+
|                       | Terminal  on topic Embed the terminal              [r][.][-] | 28
|                       |--------------------------------------------------------------|
|                       |  > claude                                                    |
+-----------------------+--------------------------------------------------------------+
  300 left sidebar:       two page groups, row direction, 50 / 50; each with its tab bar;
  Projects and Inbox      the focused group (left) drives the breadcrumb; bottom panel
  as view tabs            under the page area only, 240
```

Annotations: the Inbox was dragged from its page tab into the left sidebar's header, so it became the Inbox view and follows the active project ("Acta" is its context). It drops its page title; its capture editor and cards take the full 276 of width. The second page group was made by dragging "Resize protocol" to the right edge of the page area. Each group is at least 400 wide; a narrower window folds the split (4.8.10) and lists "Group 2" in the tab bar's menu. The right sidebar is hidden; its toggle in the titlebar still shows, as do the Terminal and Chat toggles.

### 8.20 Project page with its Overview

At rest, something needs attention (Saturday 21 Nov 2026):

```
        Acta                                                       <- type.title
    12  Progress   14 of 31 topics done  [====--------]            <- properties block
        Due        None
        Folders    > [f] ~\dev\acta
        Updated    2 h ago by Claude Code
    24  Overview                                       [More v]    28  header, type.label
     4  (=)  2 blocked topics                                      32  circle-pause, warning
        (!)  1 overdue topic                                       32  clock-alert, warning
        (.)  3 active topics with no activity for 7 days           32  circle-dot, text.secondary
        [i]  6 notes in the inbox, the oldest for 12 days          32  inbox, text.secondary
    32  Description
        ...
```

At rest, nothing needs attention:

```
    24  Overview  Nothing needs attention.                [More v]    28  the whole section
    32  Description
```

"More" expanded:

```
    24  Overview  Nothing needs attention.                [Less ^]
    16  Last 7 days                                                16  type.small, text.tertiary
     4  [4 topics done] · [2 decisions] · [3 new topics]           28  inline ghost links
    16  Epics
     4  No epic           [==========--]   5 of 6                  28
        Terminal          [====--------]   3 of 7   ! 18 Nov       28  overdue epic date: glyph warning, date text.secondary
        Core UI           [=-----------]   1 of 9      Tue         28
        2 complete epics                                           28  text.tertiary, not a control
    16  Knowledge
     4  5 memories not updated for 90 days                         28
        |<- name, fills ->|<- 120 ->|12|<- 56 ->|<- 88 ->|
```

Epic page, the mini version collapsed (the default) and expanded:

```
        Terminal                                                   <- type.title
    12  Progress   3 of 7 topics done  [====--------]
        ...
    24  > Needs attention  2                                       28  collapsed
    32  Description

    24  v Needs attention  2                                       28  expanded
     4  (=)  1 blocked topic                                       32
        (!)  1 overdue topic                                       32
```

Annotations: no figure is drawn at zero and no line exists for a normal state; a fresh inbox (newest note 2 days old) shows nothing here, because the tree's Inbox count already says it. The Overview spends no accent: colour is `warning` on the two glyphs that mean a real problem, nothing else. Every line, link and epic row opens the list behind its number (components-records.md 5); the topic table then shows a filter chip in place of its segmented control, for example `[Blocked x]  2 topics`. An epic with nothing to report has no section at all.

### 8.21 Topic page with questions and Report to

The sections only, in their stacked order (their regions on a fitted page are in 8.37); the drawing is made on Saturday 21 Nov 2026.

```
        Embed the terminal bound to the project                     <- type.title
    12  Status     [(.) Active v]
        Due        15 Dec 2026  In 24 days
        Report to  Marie                                            <- link: contact page
        Epic       Terminal
        Folders    > [f] ~\dev\acta-wt\embed-terminal  +1
        Id         T-42
        Updated    2 h ago by Claude Code
    24  +--------------------------------------------------------+
        | Current state ...                                      |
        +--------------------------------------------------------+
    24  Description
        Run Claude Code inside Acta, in the project directory, ...
    32  Questions  2                                          [+]   28 header, count = open
     4  (?) Can we keep the v1 export format until March,     (A)   text wraps, never cut
            or must both formats ship together?
            Asked Marie · Answer by 18 Nov 2026  Overdue by 3 days  <- last run text.secondary after clock-alert in warning
     4  (?) Which Windows versions must the installer       * [>]   Claude Code asked it;
            support?                                                unread dot
            Asked Legal team
        > 3 closed                                                  ghost row, folded
    32  Knowledge  3                                          [+]
        ...
    32  Timeline ...
```

Answering the first question (`A`):

```
        (?) Can we keep the v1 export format until March,     (A)
            or must both formats ship together?
            Asked Marie · Answer by 18 Nov 2026  Overdue by 3 days
         8  +----------------------------------------------------+
            | Yes, until 31 March. After that only v2.           |   answer editor, focused
            +----------------------------------------------------+
         8  [x] Also log it as a decision       [Cancel] [Save answer]
```

The "3 closed" row unfolded, and the composer open (`Q`), with the contact picker (8.29). Superseded on 2026-11-22: the composer is gone (components-records.md 5, Who writes what); the same fields are the editor of an existing question (`E`):

```
        v 3 closed
        (v) Can the export file leave the EU?                 (A)
            Inside the EEA only; ask again for anything else.        <- answer, type.reading
            Asked Legal team · Answer recorded 19 Nov 2026 by Alexandre · Logged as a decision
        (-) Do we need a second signing key?                  [>]
            Dropped 17 Nov 2026 by Claude Code
        ...
        (?) [What do you need to know?                          ]   composer, last open row
         8  Asked [Ma|                     ]   Answer by [None]
                  +-------------------------+
                  | Marie            2 open |   suggestions, 4 below, floating
                  | Marius           1 open |   "Ma" matched in weight 600
                  +-------------------------+
```

Annotations: `(?)` is `circle-question-mark` (open, `text.secondary`), `(v)` `circle-check` and `(-)` `circle-slash` (closed, `text.tertiary`); `(A)` and `[>]` are the author marks of the timeline, at the right, for who created the question. The overdue phrase is the Due row's ("Overdue by 3 days" in `text.secondary` after `clock-alert` in `warning`), so lateness reads in words. Report to is set and the topic is open, so no run follows the name; once the topic is Done it reads "Marie  Not reported yet". The decision checkbox is there because the question belongs to a topic; on an epic or a project page it is absent. On epic and project pages the section ends with the roll-up row ("4 more open in the topics of this epic, 1 overdue"). 8.1 predates this section; the order drawn here is the one of layout.md 4.2.

### 8.22 Questions page (project)

```
        Questions                                                   <- type.title
     8  Acta · 7 open, 12 closed                                    <- type.small tertiary
    24  [Open|Overdue|Closed|All]                                   28, Overdue only while one is late
    16  Project Acta                                          1     28 group header, link
        (?) Do we keep a free tier on the website?            (A)
            Asked Alexandre's accountant · Answer by 4 Dec 2026  In 13 days
        Epic Terminal                                         2
        (?) Is ConPTY acceptable as the minimum on Windows?   [>]
        (?) Who reviews the terminal colours for contrast?    (A)
            Asked Design review group
        Topic Embed the terminal                              2
        (?) Can we keep the v1 export format until March,     (A)
            or must both formats ship together?
            Asked Marie · Answer by 18 Nov 2026  Overdue by 3 days
        (?) Which Windows versions must the installer       * [>]
            support?
            Asked Legal team
        ...
```

Annotations: groups are owners, widest first, as on the knowledge base page; rows are the question rows of 8.21, and `Enter` opens the owner's page with the question focused. With Overdue selected the list is ungrouped, earliest answer date first, each meta line starting "in Topic Embed the terminal". Scoped to an epic (from its roll-up row) the scope line reads "Epic Terminal · 3 open, 5 closed" followed by the ghost link "Whole project".

### 8.23 Contact page (was the person page)

The sections in their stacked order (fitted, they are regions: properties and How to address them in one column, Questions asked and To report in the next, layout.md 4.2.2); Marie is a contact of Project Acta, created by Claude Code from triage, with details the human added.

```
        Marie                                                 [...]  <- type.title, as written
    12  Job title  Head of legal
        Company    Acme
        Level      Project Acta                                      <- link; M moves
        C-3 · Added 21 Nov 2026 by Claude Code · Updated 2 h ago      <- meta line
     8  2 questions to ask, 3 things to report                       <- type.small tertiary
    24  [i] Another contact is also named Marie, in All projects.
            Merge into it...  Keep both                              <- notice, only for a same key
    32  How to address them                                          28 section header
        Vouvoiement. Madame Dubois in writing, Marie in person.      <- type.reading, as typed
        Short messages, no attachments.
    32  Questions asked
        (?) Can we keep the v1 export format until March,     (A)
            or must both formats ship together?
            in Topic Embed the terminal · Answer by 18 Nov 2026  Overdue by 3 days
        > 1 closed
    32  To report
        (v) Encrypted backups                      Not reported yet
        [l] Terminal                                   3 of 7 done
        [n] Ask about the review room for Thursday             Tue
        > 2 reported
```

Annotations: the properties rows exist because they are set; with nothing set the block shows Level and the meta line only, and hovering or focusing it reveals the chips "Job title", "Company", "How to address them". The notice appears only because a contact with the same key is visible from this one (here a global "Marie"); "Keep both" removes it for good. Sections, rows and keys below are the old person page's (`Space` marks reported, `Enter` opens). The tab is restored after a restart: its key is the contact's id.

### 8.24 Quick capture with Report to, and the note card

```
    +--------------------------------------------------------------+
    | Note for Acta                                        [Acta]  |   640, bg.overlay, radius.xl
    | Ask about the review room for Thursday                       |
    |                                                              |
    | Report to  [Marie                ]        Ctrl Enter to save |   28, Tab from the editor
    +--------------------------------------------------------------+

        +--------------------------------------------------------+
        | Ask about the review room for Thursday                 |   note card in the inbox
        | 10 min ago · Report to Marie                [->][e][x] |   meta: name is a link
        +--------------------------------------------------------+
```

Annotations: the field starts empty on every capture and is optional; `Mod+Enter` saves from the editor or the field. Made into a topic, the note gives "Marie" to the topic's Report to. In the inbox toolbar, "Report to: anyone" appears next to Open / Filed while a listed note names a person.

### 8.25 Note with files, and the viewer

A note card in the inbox, with two images and two other files; one chip is focused:

```
        +--------------------------------------------------------+
        | Whiteboard from the review, and the vendor's quote.    |   body, type.reading
     8  | +------+ +------+                                      |   tiles 64 x 64, 8 apart
        | |######| |######|                                      |   thumbnails, cover crop
        | +------+ +------+                                      |
     8  | [f] Quote-Q4-va…dor.pdf 2.1 MB  [f] notes.md 4 KB      |   chips 28, border.default
        |  ^ focus ring on the first chip                        |
     8  | 10 min ago · Report to Marie              [->][e][x]   |   meta row
        +--------------------------------------------------------+
```

Quick capture after pasting a screenshot (`Mod+V`) and dropping a PDF, while a third file is still being stored:

```
    +--------------------------------------------------------------+
    | Note for Acta                                        [Acta]  |
    | Error on the export screen, and the log Marie sent.          |
    | +------+                                                     |
    | |######|  [f] export-log.txt 812 KB  [f] trace.zip Adding… 40%|
    | +------+                                                     |
    | (i) Files over 10 MB are kept in the database and in each of |   type.small tertiary, once
    |     its snapshots.                                           |
    | Report to  [Marie            ]   [@]     Ctrl Enter to save  |   [@] paperclip, Ctrl Shift A
    +--------------------------------------------------------------+
```

The viewer, on the second of two images of the note:

```
  +------------------------------------------------------------------------------------------+
  |  IMG_2041.jpg   3.4 MB · 3024 x 4032                 2 of 2  [<] [>]   [Save as...]  [x] |  44, border.default under
  |------------------------------------------------------------------------------------------|
  |                                                                                          |
  |                               +----------------------+                                   |
  |                               |                      |                                   |   image fitted, bg.sunken
  |                               |                      |                                   |   around it; 0 toggles
  |                               |                      |                                   |   fit / actual size
  |                               +----------------------+                                   |
  |                                                                                          |
  +------------------------------------------------------------------------------------------+
    inset 32 from the window, bg.overlay, radius.xl, shadow.overlay, over the scrim
```

Annotations: `[f]` is `file-text`, `[@]` `paperclip`, `(i)` `info`. Images come before other files; names are cut in the middle so the extension stays. The quick capture's third file shows "Adding… 40%" because it has taken over 400 ms; the note can be saved meanwhile. A file over 25 MB would instead leave the line "trace.zip is 48 MB; the limit is 25 MB per file." in `danger` with `triangle-alert`. PDFs offer Save as (and, once ADR 0012 accepts it, Open in another app); the viewer is for images and text-like files only. Made into a topic, the note's files go to the topic's description; the filed card then lists them in `text.secondary` under "Moved to T-51".

### 8.26 Ready for Claude Code (Settings, Windows)

```
|        Claude Code                                               <- type.subtitle             |
|    8   Ready for Claude Code                                     <- type.label                |
|        What Claude Code uses on this computer. Nothing is installed without your click.       |
|                                                         <- small, tertiary                    |
|    8   (v) Claude Code                                      2.1.330                           | 44
|            Runs in Acta's terminal and does the work. Required.                               |
|        (o) Signed in to Claude                        Not signed in       [Sign in...]        | 44 primary
|            Claude Code needs your Claude subscription. You sign in once, in Acta's terminal.  |
|        (o) Git                                        Not installed       [Install...]        | 44 ghost
|            Commits and branches, and Git Bash, the shell Claude Code prefers on Windows.      |
|            Recommended.                                                                       |
|        (!) GitHub CLI                                 Install failed   Retry  Show log        | 44
|            Lets Claude Code open pull requests and read issues on GitHub. Optional.           |
|            The installer stopped with code 1.                         <- small, secondary     |
|            +--------------------------------------------------------------------------+      |
|            | Found GitHub CLI [GitHub.cli] Version 2.105.0                            |      | type.code
|            | Downloading https://github.com/cli/cli/releases/download/v2.105.0/...    |      | max 200
|            | ...                                                                      |      |
|            +--------------------------------------------------------------------------+      |
|            Copy log   Hide log                                                                |
|        Check again                                                                            |
|    16  (v) Plugin files written                                     Done                      |
|        ...                                                                                    |
|        [Set up Claude Code]  Remove from Claude Code                 <- secondary while a     |
|                                                                         required row waits    |
```

```
+------------------------------------------------+
|  Install Git?                                  |  type.heading
|                                                |
|  Acta runs Windows Package Manager (winget),   |  type.reading
|  which downloads Git for Windows from its      |
|  publisher and checks it against the hash in   |
|  winget's catalogue.                           |
|  For you only. Windows may still ask for       |
|  permission.                                   |
|  Updates come from winget, not from Acta.      |
|                                                |
|  Command                                       |  type.label
|  +------------------------------------------+  |
|  | winget install --id Git.Git -e --source  |  |  type.code, wraps
|  | winget --scope user                      |  |
|  | --accept-package-agreements              |  |
|  | --accept-source-agreements               |  |
|  | --disable-interactivity                  |  |
|  +------------------------------------------+  |
|  Copy command                                  |  ghost
|                                                |
|                       [Cancel]   [Install]     |  Cancel focused
+------------------------------------------------+
  width 440
```

Annotations: `(v)` is `check` in `success`, `(o)` `circle-dashed` in `text.tertiary`, `(!)` `triangle-alert` (`danger` when failed, `warning` when outdated). Signed in is the first required row not ready, so its button is the primary and "Set up Claude Code" is secondary until it is. The GitHub CLI row shows because an attached folder has a `github.com` remote. On first run (8.5) the same block, without GitHub CLI and without "Check again", sits above "Start with a project" while a required or recommended row is not ready; once all are ready it is gone. On Linux, "Install..." on Git ends in "Open in terminal": the command (`sudo apt-get install git`) starts in a new session of Acta's terminal and the row reads "Finish in the terminal" with "Show terminal".

### 8.27 Dictation (components-voice.md 5)

The inbox capture editor while listening, then writing (the timeline has no composer, components-records.md 5):

```
|    +--------------------------------------------------------------------------------+      |
|    | Talked to Alexandre about the export format. He wants the passphrase option    |      | type.reading
|    | before 1.0, so we keep format 2 open until then.|                              |      | | = caret (anchor)
|    |                                                                                |      |
|    |                                 (p) [#]  ====----  Listening  0:12   [Save]     | 28   | footer
|    +--------------------------------------------------------------------------------+      |
       (p) paperclip, ghost 24; [#] square on fill.selected (stop), ghost 24;
       ====---- the level bar 32 x 4; "Listening" small secondary; 0:12 small tertiary tnum;
       the hint "Ctrl+Enter to save" yields its place here because the footer is full

|    |                                 (p) (m)  Writing text...             [Save]     | 28   | after the stop
|    +--------------------------------------------------------------------------------+      |
|    (!) Acta is not allowed to use the microphone.   Open privacy settings                  | an error, 4 below
```

First use (the dialog of 5, 440), recommendation on a CPU-tier Windows laptop:

```
+------------------------------------------------+
|  Dictate with your voice                       |  type.heading
|                                                |
|  Acta turns what you say into text on this     |  type.ui, secondary
|  computer. Your voice never leaves it and is   |
|  never saved.                                  |
|                                                |
|  Whisper Small                                 |  type.ui-strong
|  190 MB download · works on this computer's    |  small, secondary
|  processor                                     |
|  Free on this disk: 112 GB.                    |  small, tertiary
|                                                |
|  Other models are in Settings > Voice.         |  small, tertiary; link
|                                                |
|                  [Cancel]   [Download 190 MB]  |  Cancel focused
+------------------------------------------------+

+------------------------------------------------+
|  Dictate with your voice                       |
|  Downloading Whisper Small...                  |  type.ui
|  ==================--------------------------  |  bar, never eased
|  120 of 190 MB                                 |  small, tertiary, tnum
|                                                |
|               [Cancel download]   [Hide]       |
+------------------------------------------------+
```

Settings > Voice:

```
|        Voice                                                     <- type.subtitle             |
|    8   Dictation                               [Whisper, on this computer v]                  |
|        Dictation in notes, descriptions and documents. Your voice never leaves this           |
|        computer.                                                                              |
|        Model                                                                                  |
|        Recommended for this computer: Small. Larger models are more accurate and slower.      |
|          Tiny          31 MB · for older computers; rough in French           Download        | 44
|          Base          60 MB · fast; fair accuracy                            Download        | 44
|          Small  Recommended   190 MB · good for English and French      (v) In use  ...     | 44
|          Large turbo   574 MB · most accurate; best with a graphics card  ==--- 45%  Cancel  | 44
|        Models are kept in C:\Users\Alexandre\AppData\Local\ActaData\models.                    |
|        Free on this disk: 112 GB.  Downloaded models: 190 MB.  Show in Explorer               |
|        Language                                [English or French, detected v]                |
|        Pick one if dictation mistakes one language for the other.                             |
|        Microphone                              [System default v]   ====------                |
|        Shortcut                                                    [Ctrl][Shift][Space]       |
|        Press once to start and again to stop, or hold it while you speak.                     |
```

Annotations: no accent and no red anywhere in dictation; the stop square, the pressed fill and the word "Listening" carry the state in greyscale. "Use the graphics card" is absent here (a Windows build without the Vulkan step, ADR 0014, 5); on Apple Silicon it sits under the model list and the recommendation is Large turbo with `voice.settings.model_hint_gpu`. On macOS the Dictation dropdown also offers "macOS recogniser, on this computer" when it works on the device.

### 8.28 Contacts page

```
+----------------------+-------------------------------------------------------------------------+
| v Acta               |                               32                                        |
|     [i] Inbox      4 |        Contacts                                    <- type.title        |
|     ...              |     8  9 contacts                                  <- small, tertiary   |
|                      |    24  [Search contacts              ]  [This project|All] [New contact]|
|                      |    16  All projects                                          2          |
|                      |        Alexandre's accountant                                1 open     |
|                      |        Marie  Head of legal · City hall                                 |
|                      |        Project Acta                                          5          |
|                      |        Legal team                                            1 open     |
|                      |        Marie  Head of legal · Acme                           3 open     |
|                      |        Paul                                                     *       |
|                      |        ...                                                              |
|                      |        Epic Terminal                                         2          |
|                      |        Design review group                                   1 open     |
|                      |        Sami  Windows packaging                                          |
|----------------------|                                                                         |
| [u] Contacts         |                                                                         |
| [t] Trash            |                                                                         |
| [s] Settings         |                                                                         |
+----------------------+-------------------------------------------------------------------------+
```

Annotations: "This project" lists what the active project sees: all projects, the project, its epics. Rows are 32: name `type.ui` `text.primary`, details `type.small` `text.tertiary` (truncated first), the open count at the right, absent at 0. Paul was created by Claude Code and not yet shown here: the unread dot. Group headers are links to the level's page; a `plus` on hover adds a contact in that group. `M` on a row moves it (the palette lists levels; a narrower level where it is named outside reads "Used outside" and refuses with the list of places). `[u]` is `users`, the pinned row that exists only once a contact does.

### 8.29 Contact picker (Asked, in the question editor of a topic in epic Terminal)

Typing "mar":

```
        (?) [Who signs the export policy?                       ]
         8  Asked [mar|                     ]   Answer by [None]
                  +--------------------------------------------+
                  | Project Acta                               |   24 group header
                  |[Marie          Head of legal · Acme       ]|   highlighted: Enter takes it
                  | Marius         Accounting                  |
                  | All projects                               |
                  | Marie          Head of legal · City hall   |
                  |                                            |   4 of space
                  | +  New contact "mar"       in Project Acta |   Up from the first row
                  +--------------------------------------------+
```

Typing "Paul", who is not a contact:

```
         8  Asked [Paul|                    ]   Answer by [None]
                  +--------------------------------------------+
                  |[+  New contact "Paul"      in Project Acta]|   the only row, highlighted
                  +--------------------------------------------+

         8  Asked [Paul  new              ]   Answer by [None]   after Enter: created on save
```

Annotations: no Epic Terminal group because no contact of that epic matches. The details turn `text.secondary` on the highlighted row (`text.tertiary` is not allowed on `fill.selected`). The field never keeps "mar" as text: `Esc` or leaving with the pointer restores the previous value. "Paul" becomes a contact of Project Acta, name only, when the question is saved, in the same `Mod+Z` step.

### 8.30 Settings > Profile

```
        Settings                                                    <- type.title
    32  Profile                                                     <- type.subtitle
     4  Claude Code sees your name and job title.                   <- small, tertiary
     8  Name                                     [Alexandre          ]   240
        Shown on what you write.
        Job title                                [Product designer   ]
    32  Appearance
        ...
```

Annotations: the Name placeholder is the system user name; until a name is typed Acta keeps using it for authors and sends no `User:` line to Claude Code. Values apply on `Enter` or when the input loses focus; `Esc` restores. Both are stored in the encrypted database.

### 8.31 Knowledge base with "To check" (ADR 0015)

Opened from the Overview's "5 memories to check" (Kind: Memories set by it). Ungrouped, first reason first, then oldest check first.

```
+----------------------+-------------------------------------------------------------------------+
|  Inbox            4  |                               32                                        |
| [Knowledge        ]  |        Knowledge                                 <- type.title          |
|                      |     8  Acta · 5 memories                         <- counts the list     |
|                      |    24  +--------------------------------------------------------+       |
|                      |        | (s) Search knowledge                                   | 28    |
|                      |        +--------------------------------------------------------+       |
|                      |    12  [Level: All v] [Kind: Memories v] [Author: All v]               |
|                      |        [To check  x]  Clear                     <- chip 24, fill.selected|
|                      |    24                                                                   |
|                      |        [m] Tests in parallel  cargo test runs all tests conc..  F  Tue  |
|                      |        [m] Credential entry   Credential Manager entry name  ..  F  2 Nov |
|                      |        [m] Store path         Data lives under %APPDATA%\Acta    F  12 Jul |
|                      |        [m] Schema at V6 *     On this branch the schema is V6   F  1 Jul |
|                      |        [m] Sample data        Sample and test data uses Alex..  F  3 Jun |
+----------------------+-------------------------------------------------------------------------+
  260                     column 560; F = flag 14 text.secondary in the 16 signal slot, then time 72
```

Tooltip of the first row's mark (one reason per line, most telling first):

```
                                         +------------------------------+
                                         | May contradict K-21          |
                                         | Not checked for 140 days     |
                                         +------------------------------+
```

Annotations: the chip replaced "Not updated for 90 days". Row 4 shows `*`, the unread dot, in the slot instead of the mark: Claude Code changed it a moment ago, and the mark comes back once the row is seen. `V` on a row marks it as still true: its mark goes and the row stays where it is, so `V`, `J`, `V`, `J` walks the list. Without the chip, the same rows sit in their groups with the same mark, and a healthy list shows no mark at all. Without any filter, the last row of the list is the ghost "4 superseded or retired" (`type.small` `text.tertiary`), which sets the chip "Superseded and retired".

### 8.32 Memory page with provenance, sources and a duplicate notice

```
+----------------------+-------------------------------------------------------------------------+
|  v Terminal          |    32                                                                   |
|   [(.) Embed the..]  |        Shell detection                           <- type.title          |
|                      |     8  Use COMSPEC on Windows, SHELL elsewhere   <- reading, secondary  |
|                      |    12  Kind      Memory                                                 |
|                      |        Level     Topic Embed the terminal                               |
|                      |        Sources   T-12   Embed the terminal                    <- link   |
|                      |                  Commit 9e92ba4                              <- copies  |
|                      |                  crates/acta-app/src/terminal/shell.rs  changed since checked |
|                      |     4  K-11 · Updated 10 min ago by Alexandre    <- meta line           |
|                      |     4  Written by Claude Code 19 Nov 2026 · On branch feature/terminal  |
|                      |     4  [bot] Claude Code is working with this memory on T-51            |
|                      |    16  +--------------------------------------------------------+       |
|                      |        | (i) Possible duplicate of K-4.   [Merge into K-4] [Keep both] | |
|                      |        +--------------------------------------------------------+       |
|                      |    12  [Edit] [History] [...]                    <- ghost               |
|                      |    24  ----------------------------------------------------------       |
|                      |    24  COMSPEC names cmd.exe on every Windows install; read it before  |
|                      |        falling back to powershell.exe.           <- type.reading         |
+----------------------+-------------------------------------------------------------------------+
```

Annotations: rows of the properties block are 28 each, the file path in `type.code` 12 and middle-truncated; "changed since checked" is `type.small` `text.secondary`, no icon. The provenance line has no "From topic" segment because T-12 owns the memory (the Level row says it). The presence line exists only while another session touched the memory in the last 10 minutes. One notice only: this memory also has File changed, but the duplicate is the first that applies; the file reason is still in the row's tooltip and beside the path. On K-4's page the same pair reads "Possible duplicate of K-11." with "Merge K-11 into this". Merge opens K-4 in the editor with both bodies joined, toast "Merged into K-4. Undo".

Other notices in the same place, one at a time:

```
        | (!) May contradict K-9.                         [This replaces it] [Keep both] |   triangle-alert, warning
        | (i) Not checked for 140 days                                [Mark as still true] |
        |     Its topic is done                                                           |   reasons, one per line
        | (i) Superseded by Tests run serially on 20 Nov 2026.          [Make live again] |   the title is a link
        | (i) Retired by Claude Code on 20 Nov 2026.                    [Make live again] |
        |     The store moved to schema 7; this no longer applies.                        |   reason, text.secondary
```

### 8.33 History with the new change kinds

```
        Claude Code   Marked as still true                                     Today 09:12
        Alexandre     Merged K-14 into this                       +3            Yesterday
     >  Claude Code   Edited                                      +2 -1         Tue 14:05
        Claude Code   Created                                     +4            19 Nov
```

Annotations: rows as in History (32, author mark first, not drawn here). "Marked as still true" has no line counts. Hovering "Claude Code" on the third row shows "A Claude Code session on T-51" and "Branch feature/terminal". On a superseded memory the newest row reads "Superseded by K-21", on a retired one "Retired: {reason}", and after Make live again, "Made live again".

### 8.34 Topic page at 150%, sections folded for a call

A 1536 x 790 laptop window at 150%: effective 1024 x 527. The tree is hidden (`Mod+B`), the right sidebar too; Collapse all sections (`Mod+Shift+[`), then Questions unfolded.

```
+----------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal / Embed the terminal        [s] [..toggles..] - [] X | 36 effective
+----------------------------------------------------------------------------------+
|                                   32                                             |
|            Embed the terminal                           <- type.title           |
|            Status    [(.) Active v]                                              |
|            Due       15 Dec 2026  In 24 days                                     |
|            Epic      Terminal                                                    |
|            T-42 · Updated 2 h ago by Claude Code                                 |
|            +------------------------------------------------------+              |
|            | Current state                                        |  never folds |
|            | Rendering and input work on Windows. Resize still    |              |
|            | drops the last row; fix is in progress.              |              |
|            +------------------------------------------------------+              |
|            Description v                         <- folded: chevron-down always  |
|                                   32                                             |
|            Questions  2 ^                        <- unfolded, hovered: chevron-up |
|            ( ) Which ConPTY build does the client run?                           |
|                Asked Marie · Answer by 4 Dec 2026  In 12 days                    |
|                                   32                                             |
|            Knowledge  3 v                        <- folded, count kept           |
|                                   32                                             |
|            Timeline  42 entries * v              <- folded; * Claude Code wrote  |
|                                                                                  |
+----------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                          Zoom 150%  Acta 0.5.0 | 24
+----------------------------------------------------------------------------------+
```

Annotations: widths in effective px; on screen everything is 1.5 times larger. The folded headers keep the 32 between sections, so the page still reads as the same page. `v` after a label is `chevron-down` 14 (`text.tertiary`), `^` is `chevron-up`, shown only on hover or focus of an unfolded header; `*` is the unread dot, 8 before the chevron. The timeline's filter is hidden while it is folded. "Zoom 150%" is the status bar item of 4.9; activating it returns to 100%.

### 8.35 Settings > Appearance with Zoom

```
        Appearance                                               <- type.subtitle
        Theme                                       [System|Light|Dark]
        Language                                          [English v]
        What you and Claude Code write is never translated.
        Zoom                                                [- 150% +]
        Everything in the window.
        Text size                                  [Small|Default|Large]
        Timelines, notes and documents.
        Layout                                          [Reset layout]
        Terminal text size                                    [- 13 +]
```

Annotations: the Reading width row was removed on 2026-12-15 (typography.md 3.3). The Zoom stepper's minus is disabled at 90%, its plus at the largest step the window can take (4.9); French "Zoom", "Tout le contenu de la fenêtre.", value "150 %".

### 8.36 Tools follow the page (layout.md 4.5.1)

Topic T-42 with two sessions, then the same window after opening topic T-51, which has none.

```
 page area (topic T-42)                      | Terminal  Chat  Agent browser                [+][.][-] | 28 area header
                                             | Topic T-42 Embed the terminal · in embed-terminal [f v] | context: owner first
                                             |--------------------------------------------------------|
                                             | [b Claude 1 x] [b Claude 2]                             | 28 instance strip (2+)
                                             |--------------------------------------------------------|
                                             | > claude                                                |
                                             |   ...                                                   |

 page area (topic T-51)                      | Terminal  Chat  Agent browser                [+][.][-] |
                                             | Topic T-51 Scrollback                                   |
                                             |--------------------------------------------------------|
                                             |   No Claude Code on this topic                          | type.heading
                                             |   Starts in embed-terminal with what this topic knows.  |
                                             |   [Start Claude Code here]                              | primary, focused
```

Annotations: `b` is `bot` 14 in the session's state colour. T-42's sessions keep running after the switch; T-42's tree row keeps its `bot` glyph, and the status bar still counts them. "Show terminal" in the Sessions view or on T-42's page line opens T-42 and shows them. The Chat and Agent browser tabs behave the same way. Claude Code (no project) is its own view (`terminal` icon, bottom panel by default), the same on every page: header "Claude Code (no project)", context "In your home folder, without Acta's context".

### 8.37 Fitted pages at 1440 and 1920 (layout.md 4.2.2)

Decided by the user on 2026-12-15. Whole windows, the left sidebar shown (260), nothing docked, one tab: at 1440 x 900 the page area is 1180 x about 840 and pages are fitted in two columns; at 1920 x 1080, 1660 x about 1020, in three. In every drawing the page itself does not scroll: each region scrolls on its own under its header row, and "... scrolls on its own" marks a region whose content goes on. Data is the questions sample (`ACTA_DEV_SEED=questions`), drawn on Tuesday 15 Dec 2026. Captured before the change for comparison (debug build of 0.7.0, PrintWindow, 2026-12-15), the same pages put a 520 column in the middle with about 320 empty on each side at 1440 and 560 at 1920, the topic table of a project started below the fold, and the epic's table had already dropped its Report to column. The topic at 1440 is 8.1.

**Topic at 1920** (three columns: A 614, B 614, C 432)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal / Embed the terminal                                                                              [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Embed the terminal bound to the project                                                                                                 |
|     [i] Inbox      4 |------------------------------------------------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                                   |                                                 |                                    |
|     (o) Naming       |  Current state       2 h ago, Claude Code         |  Timeline   [All|Progress|Decisions|Discuss.]   |  Status     [(.) Active v]         |
|   v Core UI          |  Rendering and input work on Windows.             |  [>] Claude Code  Progress  2 h ago             |  Due        15 Dec 2026            |
|       (v) App shell  |  Resize still drops the last row; the fix         |      Resize now reflows the grid; the last      |             In 24 days             |
|       (.) Sidebar t..|  is in progress.                                  |      row is still cut when the panel is         |  Report to  Marie                  |
|       ( ) Palette   *|                                                   |      under 12 rows.                             |  Epic       Terminal               |
|   v Terminal         |---------------------------------------------------|                                                 |  Folders    > [f] embed-term.. +1  |
|      [(.) Embed th..]|  Description                                      |  +-----------------------------------------+    |  T-42 · Updated 2 h ago            |
|       (=) Scrollback |  Run Claude Code inside Acta, in the project      |  | (A) Alexandre  Decision  Tue 14:05      |    |                                    |
|       (-) Links      |  directory, so the tracker and the agent          |  |     One session per project. Navigating |    |                                    |
|       > 3 closed     |  share one window.                                |  |     never restarts it; Restart here     |    +------------------------------------|
|   > Notes            |                                                   |  |     does.                               |    |  Transcripts  1               [+]  |
| > Atlas              |---------------------------------------------------|  +-----------------------------------------+    |  [d] Weekly sync           12 Dec  |
| > Field notes        |  Questions  2                                     |  (.) Alexandre set status to Active  Tue        |      To process                    |
|                      |  (?) Can we keep the v1 export format  (A)        |                                                 |                                    |
|                      |      until March, or must both formats            |  [>] Claude Code  Progress  Mon 16:20           +------------------------------------|
|                      |      ship together?                               |      ConPTY spike merged; the minimum is        |  Knowledge  3                      |
|                      |      Asked Marie · Answer by 12 Dec               |      Windows 10 1809.                           |  [d] Resize protocol      2 h ago  |
|                      |      Overdue by 3 days                            |                                                 |      How the grid reflows; rea..   |
|                      |  (?) Which Windows versions must the * [>]        |  [>] Claude Code  Discussion  Mon 11:02         |  [m] ConPTY minimum           Mon  |
|                      |      installer support?                           |      Alacritty's grid keeps scrollback in a     |      Needs Windows 10 1809 or l..  |
|                      |      Asked Legal team                             |      ring; resizing must rewrap it.             |  [m] One session              Tue  |
|                      |  > 2 closed                                       |                                                 |      One terminal per project      |
|                      |                                                   |  [>] Claude Code  Progress  Sun 18:40           |  1 more from project Acta          |
|                      |                                                   |      Terminal opens in the project folder.      |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |  [>] Claude Code  Progress  Sat 10:12           |                                    |
|                      |                                                   |      First PTY spawned on Windows.              |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |  [>] Claude Code  Progress  Fri 09:30           |                                    |
|                      |                                                   |      alacritty_terminal pinned to 0.25.         |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |  (o) Claude Code created this topic  Fri 09:02  |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |                                                 |                                    |
|                      |                                                   |                                                 |                                    |
|----------------------|                                                   |                                                 |                                    |
|  [t] Trash           |                                                   |    ... scrolls on its own                       |                                    |
|  [s] Settings        |                                                   |                                                 |                                    |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

Column A holds what the topic is (current state, description) and what it waits on (questions, flexible); B is the timeline alone, the full height; C the properties and what the topic draws on (transcripts, knowledge, flexible). Reading order: A, B, C.

**Epic at 1440** (two columns: A 401, B 779)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal                                                           [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Terminal                                                                                        |
|     [i] Inbox      4 |--------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                 |                                                                |
|     (o) Naming       |  Progress   1 of 4 done         |  Questions  2                                                  |
|   v Core UI          |             [===-----------]    |  (?) Who reviews the terminal colours  (A)                     |
|       (v) App shell  |  Due        18 Dec 2026         |      for contrast?                                             |
|       (.) Sidebar t..|             In 3 days           |      Asked Design review group                                 |
|       ( ) Palette   *|  Report to  Legal team          |  (?) Is ConPTY acceptable as the    * [>]                      |
|  [v Terminal       ] |  Folders    > [f] ~\dev\acta+1  |      minimum on Windows?                                       |
|       (.) Embed th.. |  E-2 · Updated 2 h ago          |      Asked Sami · Overdue by 1 day                             |
|       (=) Scrollback |                                 |  3 more open in the topics of this                             |
|       (-) Links      |---------------------------------|  epic, 1 overdue                                               |
|       > 3 closed     |  Needs attention  2             |                                                                |
|   > Notes            |  (=)  1 blocked topic           +----------------------------------------------------------------|
| > Atlas              |  (!)  1 overdue topic           |  Topics  [Open|Overdue|Next 7 days|All|Closed]  8 topics  [+]  |
| > Field notes        |                                 |      Title               Due Quest. Report to  Entr. Updated   |
|                      |---------------------------------|  ------------------------------------------------------------  |
|                      |  Description                    |  (o) Naming                                        2   9 Nov   |
|                      |  Everything that runs Claude    |  (.) Sidebar tree        Fri                       8 1 h ago   |
|                      |  Code inside Acta.              |  ( ) Command pale..               1                0     Mon   |
|                      |                                 |  (.) Embed the te.. ! 18 Nov      3 Marie         14 2 h ago   |
|                      |---------------------------------|  (=) Terminal scr..    Today                       6     Mon   |
|                      |  Transcripts  1         [+]     |  ( ) Links in ter..      Tue      1                0  12 Nov   |
|                      |  [d] Weekly sync    12 Dec      |  (.) Encrypted ba..               2 Legal team    21     Thu   |
|                      |                                 |  ( ) Snapshot pru..                                0   3 Dec   |
|                      |---------------------------------|                                                                |
|                      |  Knowledge  0                   |                                                                |
|                      |  No documents or memories       |                                                                |
|                      |  yet.                           |                                                                |
|                      |  1 more from project Acta       |                                                                |
|                      |  2 more in the topics of        |                                                                |
|                      |  this epic                      |                                                                |
|----------------------|                                 |                                                                |
|  [t] Trash           |                                 |                                                                |
|  [s] Settings        |                                 |                                                                |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

Column A: properties, Needs attention (at most 30%), description (at most 25%), transcripts (at most 20%), knowledge (flexible). Column B: questions (at most 35%), then the topic table, flexible: the largest region, its toolbar and column header fixed at its top while its rows scroll. The table is 731 wide: every column but Current state (shown from 1000), Report to kept (dropped under 640).

**Epic at 1920** (three columns: A 432, then B and C 614 each in two rows)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Terminal                                                                                                   [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Terminal                                                                                                                                |
|     [i] Inbox      4 |------------------------------------------------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                    |                                                  |                                                  |
|     (o) Naming       |  Progress   1 of 4 done            |  Questions  2                                    |  Transcripts  1                    [+]           |
|   v Core UI          |             [===-----------]       |  (?) Who reviews the terminal colours  (A)       |  [d] Weekly sync   12 Dec  Processed             |
|       (v) App shell  |  Due        18 Dec 2026            |      for contrast?                               |                                                  |
|       (.) Sidebar t..|             In 3 days              |      Asked Design review group                   +--------------------------------------------------|
|       ( ) Palette   *|  Report to  Legal team             |  (?) Is ConPTY acceptable as the    * [>]        |  Knowledge  0                                    |
|  [v Terminal       ] |  Folders    > [f] ~\dev\acta+1     |      minimum on Windows?                         |  No documents or memories yet.                   |
|       (.) Embed th.. |  E-2 · Updated 2 h ago             |      Asked Sami · Overdue by 1 day               |  1 more from project Acta                        |
|       (=) Scrollback |                                    |  3 more open in the topics of this               |  2 more in the topics of this epic               |
|       (-) Links      |------------------------------------|  epic, 1 overdue                                 |                                                  |
|       > 3 closed     |  Needs attention  2                |                                                  |                                                  |
|   > Notes            |  (=)  1 blocked topic              |                                                  |                                                  |
| > Atlas              |  (!)  1 overdue topic              +-----------------------------------------------------------------------------------------------------|
| > Field notes        |                                    |  Topics  [Open|Overdue|Next 7 days|All|Closed]  8 topics                                       [+]  |
|                      |------------------------------------|      Title                           Current state             Due Quest. Report to  Entr. Updated  |
|                      |  Description                       |  -------------------------------------------------------------------------------------------------  |
|                      |  Everything that runs Claude       |  (o) Naming                          Two candidates lef..                                2   9 Nov  |
|                      |  Code inside Acta.                 |  (.) Sidebar tree                    Sticky project row..      Fri                       8 1 h ago  |
|                      |                                    |  ( ) Command palette                                                    1                0     Mon  |
|                      |                                    |  (.) Embed the terminal bound to t.. Rendering and inpu.. ! 18 Nov      3 Marie         14 2 h ago  |
|                      |                                    |  (=) Terminal scrollback *           Blocked on the gri..    Today                       6     Mon  |
|                      |                                    |  ( ) Links in terminal output                                  Tue      1                0  12 Nov  |
|                      |                                    |  (.) Encrypted backups               Format 5 written; ..               2 Legal team    21     Thu  |
|                      |                                    |  ( ) Snapshot pruning                                                                    0   3 Dec  |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|----------------------|                                    |                                                                                                     |
|  [t] Trash           |                                    |                                                                                                     |
|  [s] Settings        |                                    |                                                                                                     |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

Above, beside each other: questions (B) and transcripts with knowledge (C), the row as tall as its taller region and at most 38% of the height. Below, across B and C: the topic table, 1180 wide, every column shown, Current state included. Reading order: A top to bottom, then questions, transcripts, knowledge, topics.

**Project at 1440** (two columns: A 401, B 779)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta                                                                      [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
|[v Acta              ]|  Acta                                                                                            |
|     [i] Inbox      4 |--------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                 |                                                                |
|     (o) Naming       |  Progress   5 of 13 done        |  Questions  1                                                  |
|   v Core UI          |             [=====---------]    |  (?) Do we keep a free tier on the website?  (A)               |
|       (v) App shell  |  Folders    > [f] ~\dev\acta    |      Asked Alexandre's accountant                              |
|       (.) Sidebar t..|  Updated 2 h ago by Alexandre   |      Answer by 28 Dec 2026  In 13 days                         |
|       ( ) Palette   *|                                 |  5 more open in this project's epics and                       |
|   v Terminal         |                                 |  topics, 2 overdue                                             |
|       (.) Embed th.. |---------------------------------|                                                                |
|       (=) Scrollback |  Overview           [More v]    +----------------------------------------------------------------|
|       (-) Links      |  (=)  1 blocked topic           |  Topics  [Open|Overdue|Next 7 days|All|Closed]  8 topics  [+]  |
|       > 3 closed     |  (!)  1 overdue topic           |      Title               Due Quest. Report to  Entr. Updated   |
|   > Notes            |  (?)  2 questions past their    |  ------------------------------------------------------------  |
| > Atlas              |       answer date               |  No epic                                          0 of 1 done  |
| > Field notes        |  (.)  3 active topics idle      |  (o) Naming                                        2   9 Nov   |
|                      |       for 7 days                |  Core UI                                          1 of 3 done  |
|                      |                                 |  (.) Sidebar tree        Fri                       8 1 h ago   |
|                      |---------------------------------|  ( ) Command pale..               1                0     Mon   |
|                      |  Description                    |  Terminal                                         1 of 4 done  |
|                      |  A project tracker for          |  (.) Embed the te.. ! 18 Nov      3 Marie         14 2 h ago   |
|                      |  Alexandre and a structured     |  (=) Terminal scr..    Today                       6     Mon   |
|                      |  memory for Claude Code.        |  ( ) Links in ter..      Tue      1                0  12 Nov   |
|                      |                                 |  Storage                                          2 of 5 done  |
|                      |---------------------------------|  (.) Encrypted ba..               2 Legal team    21     Thu   |
|                      |  Knowledge  4                   |  ( ) Snapshot pru..                                0   3 Dec   |
|                      |  [m] Sample data       Mon      |                                                                |
|                      |      Sample and test data..     |                                                                |
|                      |  [m] Commit style      Mon      |                                                                |
|                      |      Imperative subject, n..    |                                                                |
|                      |  2 more in this project's       |                                                                |
|                      |  epics and topics               |                                                                |
|----------------------|                                 |                                                                |
|  [t] Trash           |                                 |                                                                |
|  [s] Settings        |                                 |                                                                |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

As the epic, with Overview in place of Needs attention (at most 40%, its More list scrolling inside it). The topic table keeps its epic groups and their progress.

**Project at 1920** (three columns: A 432, then B and C 614 each in two rows)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta                                                                                                              [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
|[v Acta              ]|  Acta                                                                                                                                    |
|     [i] Inbox      4 |------------------------------------------------------------------------------------------------------------------------------------------|
|     [k] Knowledge    |                                    |                                                  |                                                  |
|     (o) Naming       |  Progress   5 of 13 done           |  Questions  1                                    |  Knowledge  4                                    |
|   v Core UI          |             [=====---------]       |  (?) Do we keep a free tier on the        (A)    |  [m] Sample data    Sample and test data u..     |
|       (v) App shell  |  Folders    > [f] ~\dev\acta       |      website?                                    |  [m] Commit style   Imperative subject, no..     |
|       (.) Sidebar t..|  Updated 2 h ago by Alexandre      |      Asked Alexandre's accountant                |  [d] Architecture   Crates, data flow, whe..     |
|       ( ) Palette   *|                                    |      Answer by 28 Dec 2026  In 13 days           |  2 more in this project's epics and topics       |
|   v Terminal         |                                    |  5 more open in this project's epics and         |                                                  |
|       (.) Embed th.. |------------------------------------|  topics, 2 overdue                               |                                                  |
|       (=) Scrollback |  Overview              [More v]    |                                                  |                                                  |
|       (-) Links      |  (=)  1 blocked topic              |                                                  |                                                  |
|       > 3 closed     |  (!)  1 overdue topic              |                                                  |                                                  |
|   > Notes            |  (?)  2 questions past their       |                                                  |                                                  |
| > Atlas              |       answer date                  +-----------------------------------------------------------------------------------------------------|
| > Field notes        |  (.)  3 active topics idle for     |  Topics  [Open|Overdue|Next 7 days|All|Closed]  8 topics                                       [+]  |
|                      |       7 days                       |      Title                           Current state             Due Quest. Report to  Entr. Updated  |
|                      |                                    |  -------------------------------------------------------------------------------------------------  |
|                      |------------------------------------|  No epic                                                                               0 of 1 done  |
|                      |  Description                       |  (o) Naming                          Two candidates lef..                                2   9 Nov  |
|                      |  A project tracker for Alexandre   |  Core UI                                                                               1 of 3 done  |
|                      |  and a structured memory for       |  (.) Sidebar tree                    Sticky project row..      Fri                       8 1 h ago  |
|                      |  Claude Code.                      |  ( ) Command palette                                                    1                0     Mon  |
|                      |                                    |  Terminal                                                                              1 of 4 done  |
|                      |                                    |  (.) Embed the terminal bound to t.. Rendering and inpu.. ! 18 Nov      3 Marie         14 2 h ago  |
|                      |                                    |  (=) Terminal scrollback *           Blocked on the gri..    Today                       6     Mon  |
|                      |                                    |  ( ) Links in terminal output                                  Tue      1                0  12 Nov  |
|                      |                                    |  Storage                                                                               2 of 5 done  |
|                      |                                    |  (.) Encrypted backups               Format 5 written; ..               2 Legal team    21     Thu  |
|                      |                                    |  ( ) Snapshot pruning                                                                    0   3 Dec  |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|                      |                                    |                                                                                                     |
|----------------------|                                    |                                                                                                     |
|  [t] Trash           |                                    |                                                                                                     |
|  [s] Settings        |                                    |                                                                                                     |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

The view the user asked for: the whole project in one screen. Properties, Overview and description at the left; questions and knowledge side by side above; the topic table, the main content, across the rest and the full remaining height, with Current state beside each title. Nothing is below the fold; a long table scrolls inside its region.

**Inbox at 1440** (two columns: A 560, B 620)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Inbox                                                              [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Inbox                                                                                           |
|    [[i] Inbox      4]|  Acta · 3 open, 12 filed                                                                         |
|     [k] Knowledge    |--------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                               |                                                  |
|   v Core UI          |  +-----------------------------------------+  |  Filed  12                                       |
|       (v) App shell  |  | Note for Acta                           |  |  Check the ConPTY minimum before the release     |
|       (.) Sidebar t..|  |                                         |  |  Filed as T-42 Embed the terminal · 2 h ago      |
|       ( ) Palette   *|  | Report to [anyone v]             [Add]  |  |                                                  |
|   v Terminal         |  +-----------------------------------------+  |  Colour review for the terminal palette          |
|       (.) Embed th.. |                                               |  Question for E-2 Terminal · Mon                 |
|       (=) Scrollback |-----------------------------------------------|                                                  |
|       (-) Links      |  Open  3             [File with Claude Code]  |  Remember: sample data uses Alexandre            |
|       > 3 closed     |  +-----------------------------------------+  |  Memory in project Acta · Mon                    |
|   > Notes            |  | Terminal should remember its width per  |  |                                                  |
| > Atlas              |  | project, not globally.                  |  |  Rename the Notes epic?                          |
| > Field notes        |  | 10 min ago                              |  |  Dismissed · Sun                                 |
|                      |  +-----------------------------------------+  |                                                  |
|                      |  +-----------------------------------------+  |  Scrollback should survive a restart             |
|                      |  | Idea: weekly digest of decisions across |  |  Filed as T-46 Terminal scrollback · Sat         |
|                      |  | all topics.                             |  |                                                  |
|                      |  | Yesterday 18:42                         |  |                                                  |
|                      |  +-----------------------------------------+  |                                                  |
|                      |  +-----------------------------------------+  |                                                  |
|                      |  | Ask Marie whether the v1 export can     |  |                                                  |
|                      |  | stay until March.                       |  |                                                  |
|                      |  | Report to Marie · Mon 09:10             |  |                                                  |
|                      |  +-----------------------------------------+  |                                                  |
|                      |                                               |                                                  |
|                      |                                               |                                                  |
|                      |                                               |                                                  |
|                      |                                               |                                                  |
|                      |                                               |                                                  |
|----------------------|                                               |                                                  |
|  [t] Trash           |                                               |                                                  |
|  [s] Settings        |                                               |                                                  |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

Column A: the capture editor (fitted) and Open (flexible). Column B: Filed (flexible), its rows in two lines because the region is under 720 (components-records.md 5, Note card). The fitted inbox has no Open / Filed control: both are shown. The scope line sits in the head under the title.

**Inbox at 1920** (two columns: A 720, B 940)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Inbox                                                                                                      [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Inbox                                                                                                                                   |
|    [[i] Inbox      4]|  Acta · 3 open, 12 filed                                                                                                                 |
|     [k] Knowledge    |------------------------------------------------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                                            |                                                                             |
|   v Core UI          |  +------------------------------------------------------+  |  Filed  12                                                                  |
|       (v) App shell  |  | Note for Acta                                        |  |  Check the ConPTY minimum before release   Filed as T-42      2 h ago       |
|       (.) Sidebar t..|  |                                                      |  |  Colour review for the terminal palette    Question on E-2        Mon       |
|       ( ) Palette   *|  | Report to [anyone v]                          [Add]  |  |  Remember: sample data uses Alexandre      Memory in Acta         Mon       |
|   v Terminal         |  +------------------------------------------------------+  |  Rename the Notes epic?                    Dismissed              Sun       |
|       (.) Embed th.. |                                                            |  Scrollback should survive a restart       Filed as T-46          Sat       |
|       (=) Scrollback |------------------------------------------------------------|  Session restore after a crash             New topic T-51         Fri       |
|       (-) Links      |  Open  3                          [File with Claude Code]  |                                                                             |
|       > 3 closed     |  +------------------------------------------------------+  |                                                                             |
|   > Notes            |  | Terminal should remember its width per project, not  |  |                                                                             |
| > Atlas              |  | globally.                                            |  |                                                                             |
| > Field notes        |  | 10 min ago                                           |  |                                                                             |
|                      |  +------------------------------------------------------+  |                                                                             |
|                      |  +------------------------------------------------------+  |                                                                             |
|                      |  | Idea: weekly digest of decisions across all topics.  |  |                                                                             |
|                      |  | Yesterday 18:42                                      |  |                                                                             |
|                      |  +------------------------------------------------------+  |                                                                             |
|                      |  +------------------------------------------------------+  |                                                                             |
|                      |  | Ask Marie whether the v1 export can stay until       |  |                                                                             |
|                      |  | March.                                               |  |                                                                             |
|                      |  | Report to Marie · Mon 09:10                          |  |                                                                             |
|                      |  +------------------------------------------------------+  |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|                      |                                                            |                                                                             |
|----------------------|                                                            |                                                                             |
|  [t] Trash           |                                                            |                                                                             |
|  [s] Settings        |                                                            |                                                                             |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

The inbox has no third kind of content, so it keeps two columns, wider; Filed rows put their note, outcome and time in columns.

**Knowledge base at 1440** (two columns: list 649, reader 531)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Knowledge                                                          [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Knowledge                                                                                       |
|     [i] Inbox      4 |  Acta · 12 documents, 43 memories                                                                |
|    [[k] Knowledge    |--------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                                     |                                            |
|   v Core UI          |  [(s) Search knowledge                           ]  |  Sample data                               |
|       (v) App shell  |  [Level: All v] [Kind: All v] [Author: All v]       |  Sample and test data uses the name        |
|       (.) Sidebar t..|                                                     |  Alexandre                                 |
|       ( ) Palette   *|  Project Acta                                   14  |                                            |
|   v Terminal         |  [[m] Sample data      Sample and test ..   3 Nov]  |  Every sample, fixture and screenshot      |
|       (.) Embed th.. |   [m] Commit style     Imperative subje..   2 Nov   |  names one person, Alexandre. Never a      |
|       (=) Scrollback |   [d] Architecture     Crates, data flo..   9 Nov   |  real colleague, never a celebrity,        |
|       (-) Links      |  Epic Terminal                                   6  |  never a placeholder like John Doe.        |
|       > 3 closed     |   [m] Shell detection  Use COMSPEC on W..  11 Nov   |                                            |
|   > Notes            |   [d] Terminal research What alacritty..  12 Nov   |  Kind      Memory                          |
| > Atlas              |  Topic Embed the terminal                        2  |  Level     Project Acta                    |
| > Field notes        |   [d] Resize protocol  How the grid ref.. 2 h ago   |  Written by Claude Code 3 Nov · edited by  |
|                      |   [m] ConPTY minimum   Needs Windows 10..     Mon   |  Alexandre 10 min ago                      |
|                      |                                                     |  [Edit] [History] [Move] [Delete]          |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|                      |                                                     |                                            |
|----------------------|                                                     |                                            |
|  [t] Trash           |                                                     |                                            |
|  [s] Settings        |                                                     |                                            |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

The list (search and filters fixed at its top, then the level groups; rows on one line, the region being over 520) and the reader, each flexible, each scrolling. The focused row is drawn in brackets; the reader shows it. Switching row clears the reader's transient state first (4.2.2, Readers).

**Knowledge base at 1920** (two columns: list 940, reader 720)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Knowledge                                                                                                  [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Knowledge                                                                                                                               |
|     [i] Inbox      4 |  Acta · 12 documents, 43 memories                                                                                                        |
|    [[k] Knowledge    |------------------------------------------------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                                                             |                                                            |
|   v Core UI          |  [(s) Search knowledge                                                   ]  |  Sample data                                               |
|       (v) App shell  |  [Level: All v] [Kind: All v] [Author: All v]                               |  Sample and test data uses the name                        |
|       (.) Sidebar t..|                                                                             |  Alexandre                                                 |
|       ( ) Palette   *|  Project Acta                                                           14  |                                                            |
|   v Terminal         |  [[m] Sample data      Sample and test data uses the name Alexan    3 Nov]  |  Every sample, fixture and screenshot                      |
|       (.) Embed th.. |   [m] Commit style     Imperative subject, no trailers              2 Nov   |  names one person, Alexandre. Never a                      |
|       (=) Scrollback |   [d] Architecture     Crates, data flow, where things live         9 Nov   |  real colleague, never a celebrity,                        |
|       (-) Links      |  Epic Terminal                                                           6  |  never a placeholder like John Doe.                        |
|       > 3 closed     |   [m] Shell detection  Use COMSPEC on Windows, SHELL elsewhere     11 Nov   |                                                            |
|   > Notes            |   [d] Terminal research What alacritty_terminal gives us and wha   12 Nov   |  Kind      Memory                                          |
| > Atlas              |  Topic Embed the terminal                                                2  |  Level     Project Acta                                    |
| > Field notes        |   [d] Resize protocol  How the grid reflows; read before touchin  2 h ago   |  Written by Claude Code 3 Nov · edited by                  |
|                      |   [m] ConPTY minimum   Needs Windows 10 1809 or later                 Mon   |  Alexandre 10 min ago                                      |
|                      |                                                                             |  [Edit] [History] [Move] [Delete]                          |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|                      |                                                                             |                                                            |
|----------------------|                                                                             |                                                            |
|  [t] Trash           |                                                                             |                                                            |
|  [s] Settings        |                                                                             |                                                            |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

The same two columns; the list grows, its rows on one line as at 1440 (the region is over 520).

**Contacts at 1440** (two columns: list 401, reader 779)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Contacts                                                           [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Contacts                                                                                        |
|     [i] Inbox      4 |  14 contacts                                                                                     |
|     [k] Knowledge    |--------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                 |                                                                |
|   v Core UI          |  [(s) Search contacts       ]   |  Marie Dubois                                                  |
|       (v) App shell  |  [This project|All]  [New..]    |  Job title  Head of legal                                      |
|       (.) Sidebar t..|                                 |  Company    Acme                                               |
|       ( ) Palette   *|  All projects                2  |  Level      Project Acta                                       |
|   v Terminal         |   Alexandre's accountant        |  C-3 · Added 21 Nov 2026 by Claude Code                        |
|       (.) Embed th.. |  [Marie Dubois      3 open]     |                                                                |
|       (=) Scrollback |  Project Acta                4  |  How to address them                                           |
|       (-) Links      |   Design review group  1 open   |  Vous, first name. Short mails; she                            |
|       > 3 closed     |   Legal team           2 open   |  prefers a call for anything legal.                            |
|   > Notes            |   le service RH        1 open   |                                                                |
| > Atlas              |   Sami                 1 open   |  Questions asked  2                                            |
| > Field notes        |                                 |  (?) Can we keep the v1 export format until                    |
|                      |                                 |      March, or must both formats ship                          |
|                      |                                 |      together?  T-42 · Overdue by 3 days                       |
|                      |                                 |  (?) Does the backup leave the EU?  P-1                        |
|                      |                                 |      Answer by 20 Dec  In 5 days                               |
|                      |                                 |                                                                |
|                      |                                 |  To report  1                                                  |
|                      |                                 |  (v) Embed the terminal bound to the project                   |
|                      |                                 |      Done 14 Dec · Not reported yet  [Mark reported]           |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|                      |                                 |                                                                |
|----------------------|                                 |                                                                |
|  [t] Trash           |                                 |                                                                |
|  [s] Settings        |                                 |                                                                |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                            Acta 0.7.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

The reader is one region showing the focused contact's sections in their stacked order, scrolling on its own.

**Contacts at 1920** (three columns: list 398, B 432, C 830)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Contacts                                                                                                   [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Contacts                                                                                                                                |
|     [i] Inbox      4 |  14 contacts                                                                                                                             |
|     [k] Knowledge    |------------------------------------------------------------------------------------------------------------------------------------------|
|     (o) Naming       |                                 |                                    |                                                                   |
|   v Core UI          |  [(s) Search contacts       ]   |  Marie Dubois                      |  Questions asked  2                                               |
|       (v) App shell  |  [This project|All]  [New..]    |  Job title  Head of legal          |  (?) Can we keep the v1 export format until                       |
|       (.) Sidebar t..|                                 |  Company    Acme                   |      March, or must both formats ship                             |
|       ( ) Palette   *|  All projects                2  |  Level      Project Acta           |      together?  T-42 · Overdue by 3 days                          |
|   v Terminal         |   Alexandre's accountant        |  C-3 · Added 21 Nov 2026           |  (?) Does the backup leave the EU?  P-1                           |
|       (.) Embed th.. |  [Marie Dubois      3 open]     |                                    |      Answer by 20 Dec  In 5 days                                  |
|       (=) Scrollback |  Project Acta                4  +------------------------------------|                                                                   |
|       (-) Links      |   Design review group  1 open   |  How to address them               |                                                                   |
|       > 3 closed     |   Legal team           2 open   |  Vous, first name. Short mails;    |                                                                   |
|   > Notes            |   le service RH        1 open   |  she prefers a call for            |                                                                   |
| > Atlas              |   Sami                 1 open   |  anything legal.                   |                                                                   |
| > Field notes        |                                 |                                    +-------------------------------------------------------------------|
|                      |                                 |                                    |  To report  1                                                     |
|                      |                                 |                                    |  (v) Embed the terminal bound to the project                      |
|                      |                                 |                                    |      Done 14 Dec · Not reported yet  [Mark reported]              |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|                      |                                 |                                    |                                                                   |
|----------------------|                                 |                                    |                                                                   |
|  [t] Trash           |                                 |                                    |                                                                   |
|  [s] Settings        |                                 |                                    |                                                                   |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready                                                                                                                    Acta 0.7.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

B: the focused contact's properties and How to address them (flexible); C: Questions asked (at most 55%) and To report (flexible). `Enter` on a row opens the contact page itself.

**The same pages without room.** With the terminal docked in a 1440 window (`P` 532), in either half of a split 1920 window (830), or in a window under 600 of page height, every page above is stacked: one column in the order of 4.2, scrolling as a whole, prose at the measure, as the single-column wireframes of 8.6, 8.7 and 8.10 show.

### 8.50 Vault page at 1440 and 1920, and without room (components-vault.md 5; layout.md 4.2.2)

Drawn as 8.37 is: whole windows, the left sidebar shown (260), nothing docked, one tab, the vault unlocked, data of a project with entries at the project, at an epic and inherited from all projects, on Tuesday 15 Dec 2026. The page does not scroll: the table region and the reader each scroll on their own. `[k]` in the tree is `key-round` (the project's Vault row, present because the project holds entries, selected; the pinned one opens all projects); `[li]`, `[k]`, `[f]` in the table are the kind glyphs `log-in`, `key`, `file-lock`; `[lo]` is `lock`.

**At 1440** (two columns: table 708, reader 472)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Vault                                                              [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  Vault                                                                                           |
|     [i] Inbox      4 |  Project Acta · 5 entries                                                                        |
|     [l] Knowledge    |--------------------------------------------------------------------------------------------------|
|    [[k] Vault       ]|                                                           |                                      |
|     (o) Naming       |  [(s) Search the vault ] [lo Lock vault] [+ New entry]    |  [li] GitHub              Open [...] |
|   v Core UI          |  Claude Code can use the entries you share with it.       |  Kind      [li] Login                |
|       (v) App shell  |  It never reads their values. Details                     |  Username  alexandre                 |
|       (.) Sidebar t..|                                                           |  Sites     github.com                |
|   v Terminal         |  Project Acta                                          3  |            *.github.com              |
|       (.) Embed th.. |       Title                        Claude Code Last used  |  Level     Project Acta              |
|   > Notes            |  -------------------------------------------------------  |  V-12 · Added 12 Dec 2026 · Last     |
| > Atlas              | [[li] GitHub  alexandre · github..          On       2 h] |  used 2 h ago by Claude Code         |
| > Field notes        |  [k]  GitHub token  api.github.com          On     today  |                                      |
|                      |  [k]  npm token  registry.npmj..   Clears in 28 s         |  Secrets                             |
|                      |  Epic Terminal                                         1  |  Password    12 s [Hide] [Copy] [.]  |
|                      |  [f]  Signing notes                        Off    12 Nov  |  k7#Qm2v!Lr9x_Tz4pW8e                |
|                      |  All projects                                          1  |  One-time code  [Reveal] [Copy] [.]  |
|                      |  [li] Mail  alexandre@example.com          Off     3 Dec  |  ••••••••••••                        |
|                      |                                                           |  Security answer [Reveal] [Copy] [.] |
|                      |                                                           |  ••••••••••••                        |
|                      |                                                           |                                      |
|                      |                                                           |                                      |
|                      |                                                           |                                      |
|                      |                                                           |                                      |
|----------------------|                                                           |                                      |
|  [k] Vault           |                                                           |                                      |
|  [u] Contacts        |                                                           |                                      |
|  [t] Trash           |                                                           |                                      |
|  [s] Settings        |                                                           |                                      |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready   [lo] Vault unlocked                                                      Acta 0.8.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

The table is 660 wide, under 760, so Username and Hosts are folded into the title cell ("alexandre · github.com", `type.small` `text.tertiary`, truncated first). The selected row (in brackets) is the one the reader shows; the reader is under 560, so its secret rows take the narrow form, the value on its own line. GitHub's password is revealed: "12 s" in the countdown slot, the value in `type.code` under the row's first line, the row grown downward inside the reader. The npm token was copied from its row with `Mod+C`: "Clears in 28 s" takes the place of its Claude Code and Last used cells, at the row's height. The help line scrolls with the table; "Details" unfolds under it. No primary button on the page.

**At 1920** (two columns: table 1100, reader 560)

```
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Vault                                                                                                      [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| v Acta               |  Vault                                                                                                                                   |
|     [i] Inbox      4 |  Project Acta · 5 entries                                                                                                                |
|     [l] Knowledge    |------------------------------------------------------------------------------------------------------------------------------------------|
|    [[k] Vault       ]|                                                                                           |                                              |
|     (o) Naming       |  [(s) Search the vault                                ]   [lo Lock vault]  [+ New entry]  |  [f] Release signing key        Open [...]   |
|   v Core UI          |  Claude Code can use the entries you share with it. It never reads their values. Details  |  Kind      [f] Secret note                   |
|       (v) App shell  |                                                                                           |  Level     Project Acta                      |
|       (.) Sidebar t..|  Project Acta                                                                          3  |  V-17 · Added 2 Dec 2026 · Last used Mon     |
|   v Terminal         |       Title                Username             Hosts              Claude Code Last used  |                                              |
|       (.) Embed th.. |  ---------------------------------------------------------------------------------------  |  Secrets                                     |
|   > Notes            |  [li] GitHub               alexandre            github.com +1               On       2 h  |  Note              12 s [Hide] [Copy] [...]  |
| > Atlas              |  [k]  GitHub token                              api.github.com              On     today  |  -----BEGIN OPENSSH PRIVATE KEY-----         |
| > Field notes        | [[f]  Release signing key                                                  Off       Mon] |  b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9u    |
|                      |  Epic Terminal                                                                         1  |  ZQAAAAAAAAABAAAAMwAAAAtzc2gtZWQyNTUxOQAA    |
|                      |  [f]  Signing notes                                                        Off    12 Nov  |  ACB0aGlzIGlzIG5vdCBhIHJlYWwga2V5IGF0IGFs    |
|                      |  All projects                                                                          1  |  bC4AAAAJYWxleGFuZHJlAAAACmFjdGEtcmVsZWFz    |
|                      |  [li] Mail                 alexandre@example..  mail.example.com   Clears in 28 s         |  ZQECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwd    |
|                      |                                                                                           |  HR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6    |
|                      |                                                                                           |  ...                     (wraps anywhere)    |
|                      |                                                                                           |  -----END OPENSSH PRIVATE KEY-----           |
|                      |                                                                                           |  Key password   [Reveal] [Copy] [...]        |
|                      |                                                                                           |  ••••••••••••                                |
|                      |                                                                                           |                                              |
|                      |                                                                                           |    ... the region scrolls on its own         |
|                      |                                                                                           |                                              |
|                      |                                                                                           |                                              |
|                      |                                                                                           |                                              |
|                      |                                                                                           |                                              |
|----------------------|                                                                                           |                                              |
|  [k] Vault           |                                                                                           |                                              |
|  [u] Contacts        |                                                                                           |                                              |
|  [t] Trash           |                                                                                           |                                              |
|  [s] Settings        |                                                                                           |                                              |
+----------------------+------------------------------------------------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready   [lo] Vault unlocked                                                                                              Acta 0.8.0 |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------+
```

The table is 1052 wide: Username (160) and Hosts (160) are columns, and the empty Username cells are blank rather than dropped because some rows have one. The reader shows a secret note holding a private key, revealed: `type.code`, its line breaks kept, each line wrapping anywhere at the reader's width; the reader's content scrolls and no region changes size. Selecting another row masks the key first, in the same frame, then draws the other entry at the reader's top (4.2.2, Readers). Mail's password was copied from the row menu.

**Without room** (the page group 532 wide: a 1440 window with the terminal docked at the right; stacked)

```
+-----------------------------------------------+
|                                               |
|  Vault                                        |
|  Project Acta · 5 entries                     |
|                                               |
|  [(s) Search the vault] [Lock vault] [+ New]  |
|  Claude Code can use the entries you share    |
|  with it. It never reads their values.        |
|  Details                                      |
|                                               |
|  Project Acta                              3  |
|  [li] GitHub  alexandre · git..   On     2 h  |
|  [k]  GitHub token  api.github..  On   today  |
|  [k]  npm token  regist..     Clears in 28 s  |
|  Epic Terminal                             1  |
|  [f]  Signing notes              Off  12 Nov  |
|  All projects                              1  |
|  [li] Mail  alexandre@example..  Off   3 Dec  |
|                                               |
|    ... the whole page scrolls                 |
+-----------------------------------------------+
```

One scrolling column with 32 of side padding, the table alone, no reader; `Enter` opens the entry page. Locked, the scope line reads "Project Acta · 5 entries · Locked" and the toolbar's "Lock vault" becomes "Unlock..." at the same width; nothing else moves.

### 8.51 Entry page at 1440 (a login, unlocked, password revealed)

```
+-------------------------------------------------------------------------------------------------------------------------+
| [=] [<] [>]  Acta / Vault / GitHub                                                     [Search  Ctrl K] [o] [>_] - [] X |
+----------------------+--------------------------------------------------------------------------------------------------+
| v Acta               |  GitHub                                                                                          |
|     [i] Inbox      4 |--------------------------------------------------------------------------------------------------|
|     [l] Knowledge    |                                                           |                                      |
|    [[k] Vault       ]|  Kind            [li] Login                               |  Claude Code access                  |
|     (o) Naming       |  Username        alexandre                                |  Access                   [Off|On]   |
|   v Core UI          |  Sites           github.com                               |  Sessions working on Project Acta    |
|       (v) App shell  |                  *.github.com                             |  or below can ask to use it. Claude  |
|       (.) Sidebar t..|  Level           Project Acta                             |  Code never receives the value.      |
|   v Terminal         |  V-12 · Added 12 Dec 2026 · Last used 2 h ago by          |  Allowed uses                        |
|       (.) Embed th.. |  Claude Code                                              |  [x] Sign in on its sites in Acta's  |
|   > Notes            |-----------------------------------------------------------+      browser                         |
| > Atlas              |                                                           |  [ ] Send HTTPS requests to its      |
| > Field notes        |  Secrets                                                  |      hosts                           |
|                      |  Password                       12 s  [Hide] [Copy] [...] |  Ask  [Each time|Once per session]   |
|                      |  ghp_2fK9xQm7Lr4Tz8pWe1Vb6Nc3Hs0Ja5Ud                     |  Claude 1 on T-42 Embed the term..:  |
|                      |  One-time code   ••••••••••••       [Reveal] [Copy] [...] |  sign in, for this session   Revoke  |
|                      |  Security answer ••••••••••••       [Reveal] [Copy] [...] +--------------------------------------|
|                      |                                                           |                                      |
|                      |                                                           |  Activity                         12 |
|                      |                                                           |  [ok] Sign in to github.com          |
|                      |                                                           |       Allowed for the session ·      |
|                      |                                                           |       Claude 1 on T-42 · today 14:05 |
|                      |                                                           |  [x]  Sign in to github.com          |
|                      |                                                           |       Denied · Claude 2 on T-51 ·    |
|----------------------|                                                           |       yesterday 17:40                |
|  [k] Vault           |                                                           |  [cl] Sign in to github.com          |
|  [u] Contacts        |                                                           |       Timed out · Claude 1 on T-42 · |
|  [t] Trash           |                                                           |       yesterday 09:12                |
|  [s] Settings        |                                                           |                                      |
+----------------------+--------------------------------------------------------------------------------------------------+
| [p] Acta   (v) Claude Code: ready   [lo] Vault unlocked                                                      Acta 0.8.0 |
+-------------------------------------------------------------------------------------------------------------------------+
```

Two columns (A 708, B 472; layout.md 4.2.2, row "Vault entry"): A holds Properties (fitted, no header row) and Secrets (flexible); B holds Claude Code access (fitted, at most 45%) and Activity (flexible, scrolling on its own). A is 660 inside its padding, so its secret rows take the wide form: label, value, then the countdown slot and the actions at the right. Revealed, the password row takes the revealed form: the first line keeps the label, "12 s", Hide, Copy and the field menu; the value goes under it across the row's width and the row grows downward. After Copy, the slot reads "Clears in 28 s" instead of the seconds. Locked, the Secrets header shows `[lo] Locked`, "Unlock..." and, on Windows, "Unlock with recovery key..." in its slot at the right, each value reads `[lo] Locked` at the bullets' height, the actions' place stays empty, and nothing moves. Turning access Off is the person's act on the access region: it shrinks at once and Activity takes the height. Before stage 2 the page has only Properties (A, 472) and Secrets (B, 708). At 1920 the same two columns are 1020 and 640: an entry has too little for three.

### 8.52 Unlocking

**(W) Windows Hello failed, and the recovery-key form** (dialogs of 440 over the scrim; in the common case there is no Acta dialog at all: the act calls Windows Hello, whose own prompt is the whole interaction)

```
+--------------------------------------------------+      +--------------------------------------------------+
|  Unlock the vault                                |      |  Unlock with your recovery key                   |
|  Claude Code on T-42 is waiting to sign in to    |      |  Windows Hello was reset on this computer, so    |
|  github.com with GitHub (V-12).                  |      |  it no longer opens the vault. Type your         |
|                                                  |      |  recovery key to unlock it; then set up          |
|  Windows Hello did not unlock the vault.         |      |  Windows Hello again.                            |
|                                                  |      |                                                  |
|  Use the recovery key...   [Cancel] [Try again]  |      |  +--------------------------------------------+  |
+--------------------------------------------------+      |  | cobalt unpaved gladly sprinkler ember      |  |
                                                          |  | tundra oxidize hubcap lilac velvet quarry  |  |
                                                          |  | nectar dimple pebble jaunt fondue ripple   |  |
                                                          |  | wobbly kettle aflame sputter icing mammal_ |  |
                                                          |  +--------------------------------------------+  |
                                                          |  23 of 24 words          Open the saved file...  |
                                                          |                                                  |
                                                          |                              [Cancel]  [Unlock]  |
                                                          +--------------------------------------------------+
```

The failed form appears only when Windows Hello answers with an error; a cancel leaves everything as it was, silently. The recovery-key form takes the 24 words typed, pasted, or read from the saved file with "Open the saved file..."; "Unlock" is enabled at 24 known words. It is reached when Windows Hello no longer opens the vault (here, reset), when it is not set up for the vault, by "Use the recovery key...", and by the palette's "Unlock with recovery key...".

**(W) The set-up step after a recovery-key unlock, and (M/L) the master password dialog**

```
+--------------------------------------------------+      +--------------------------------------------------+
|  Set up Windows Hello again                      |      |  Unlock the vault                                |
|  So that your PIN, face or fingerprint unlocks   |      |                                                  |
|  the vault on this computer.                     |      |  [Master password                      ][eye]    |
|                                                  |      |  ! Wrong master password.                        |
|                 [Later]  [Set up Windows Hello]  |      |                                                  |
+--------------------------------------------------+      |                              [Cancel]  [Unlock]  |
                                                          +--------------------------------------------------+
```

"Set up Windows Hello" shows the system's prompt and writes the new Windows Hello wrap; "Later" leaves the vault unlocked and the next unlock is the recovery-key form again. On macOS and Linux, "Unlocking..." appears under the input after 400 ms of the second the derivation takes; a vault that came from Windows adds a ghost "Use the recovery key..." at the left of the buttons.

**The backup step** (every system, after a successful unlock while entries from another vault's backup wait)

```
+--------------------------------------------------+
|  Entries from a backup                           |
|  Imported 14 Dec 2026                            |
|  12 entries from a backup need that backup's     |
|  passphrase.                                     |
|                                                  |
|  [That backup's passphrase             ][eye]    |
|  Use that vault's recovery key instead           |
|                                                  |
|  Delete them...                [Skip]  [Unlock]  |
+--------------------------------------------------+
```

This backup was made while its vault was unlocked, so its passphrase opens its entries; "Use that vault's recovery key instead" switches the input to the recovery-key input (a backup made on macOS or Linux offers "Use that vault's master password instead"). Without a passphrase wrap, the step asks directly for the recovery key or the master password. "Skip" leaves the vault unlocked and the step returns at the next unlock; "Delete them..." asks first ("Delete 12 entries from a backup?", Cancel focused, "Delete entries").

### 8.53 Creating the vault

**(W) Windows: the PIN-first state, step 1, and step 2 with the recovery key** (dialogs of 440)

```
+--------------------------------------------------+      +--------------------------------------------------+
|  Set up a Windows Hello PIN first                |      |  Create the vault                                |
|  The vault unlocks with Windows Hello: a PIN,    |      |  Windows Hello unlocks the vault: your PIN,      |
|  your face or your fingerprint. Add a PIN in     |      |  face or fingerprint, as when you sign in to     |
|  Windows' sign-in options, then come back:       |      |  Windows. Acta also gives you a recovery key,    |
|  this dialog goes on by itself.                  |      |  for when Windows Hello is reset or you move     |
|                                                  |      |  to another computer.                            |
|                [Cancel]  [Open sign-in options]  |      |                                                  |
+--------------------------------------------------+      |                            [Cancel]  [Continue]  |
                                                          +--------------------------------------------------+

+--------------------------------------------------+
|  Your recovery key                               |
|  If Windows Hello is reset or you move to        |
|  another computer, these 24 words open the       |
|  vault. Acta shows them only now and does not    |
|  keep them. Without them and without Windows     |
|  Hello, the values in the vault are lost for     |
|  good; titles, usernames and sites stay          |
|  readable.                                       |
|                                                  |
|  +--------------------------------------------+  |
|  |  1  cobalt     2  unpaved    3  gladly     |  |
|  |  4  sprinkler  5  ember      6  tundra     |  |
|  |  7  oxidize    8  hubcap     9  lilac      |  |
|  | 10  velvet    11  quarry    12  nectar     |  |
|  | 13  dimple    14  pebble    15  jaunt      |  |
|  | 16  fondue    17  ripple    18  wobbly     |  |
|  | 19  kettle    20  aflame    21  sputter    |  |
|  | 22  icing     23  mammal    24  zesty      |  |
|  +--------------------------------------------+  |
|  Keep it off this computer: anything running as  |
|  you, Claude Code included, can read files here. |
|  Saved as Acta vault recovery key.txt            |
|                                                  |
|  [Print...] [Save as file...]                    |
|                     [Cancel]  [I have kept it]   |
+--------------------------------------------------+
```

The first dialog appears only on a computer without Windows Hello; it turns into step 1 by itself when Acta's window becomes active again and Windows says Windows Hello is set up. The words sit on `bg.sunken` (`radius.md`, padding 12), numbered in reading order, `type.code`; they cannot be selected or copied, and a screen reader reads each number and word. "Print..." is focused when the step opens (the system print dialog; Acta spools nothing to a file); after printing or saving, focus moves to "I have kept it"; "Saved as Acta vault recovery key.txt" appears once the file is written, and focus moves to "I have kept it", which shows Windows Hello's prompt and then creates the vault. This step is the only place Acta ever says the vault cannot be recovered on Windows.

**(M/L) macOS and Linux: the master password, two steps**

```
+--------------------------------------------------+      +--------------------------------------------------+
|  Create the vault                                |      |  Write it down                                   |
|  Choose a master password. It seals every        |      |  If you forget your master password, the         |
|  password and token you keep here.               |      |  values in the vault are lost for good. Acta     |
|                                                  |      |  cannot recover them, and nobody else can.       |
|  [Master password                      ][eye]    |      |  Titles, usernames and sites stay readable.      |
|  [Repeat the master password           ][eye]    |      |                                                  |
|  Fair: a few more words make it strong           |      |  [ ] I have written down my master password      |
|                                                  |      |      or stored it somewhere safe                 |
|                            [Cancel]  [Continue]  |      |                          [Back]  [Create vault]  |
+--------------------------------------------------+      +--------------------------------------------------+
```

"Continue" is enabled from 12 characters and an exact repeat; the strength line is a hint, never a rule. "Create vault" is enabled once the box is checked. The second step is the only place Acta ever says the vault cannot be recovered on macOS and Linux. On every system, after creation the vault is unlocked and the all-projects Vault page opens on "The vault is empty".

### 8.54 Approval bar docked under the topic page at 1440 (waiting, locked, timed out, a command)

```
+--------------------------------------------------------------+-----------------------------------+
|  [>] Claude Code  Progress  Mon 16:20                        |  [m] ConPTY minimum          Mon  |
|      ConPTY spike merged; the minimum is Windows 10          |      Needs Windows 10 1809 or l.. |
|      1809.                                                   |  [m] One session              Tue |
|  [>] Claude Code  Discussion  Mon 11:02                      |      One terminal per project     |
|      Alacritty's grid keeps scrollback in a ring;            |  1 more from project Acta         |
|      ... the Timeline region scrolls on its own              |                                   |
+--------------------------------------------------------------+-----------------------------------+
| [k] Claude Code on T-42 wants      1 more waiting  1:42  [Allow] [Allow for this session] [Deny] |
|     to sign in to github.com with GitHub (V-12).                                                 |
|     In Browser for Claude 1 · this sign-in: username, password, one-time code, for 2 minutes     |
+--------------------------------------------------------------------------------------------------+

+--------------------------------------------------------------------------------------------------+
| [k] Claude Code on T-42 wants      1 more waiting  1:12                      [Unlock...]  [Deny] |
|     to sign in to github.com with GitHub (V-12).                                                 |
|     Unlock the vault to answer.                                                                  |
+--------------------------------------------------------------------------------------------------+

+--------------------------------------------------------------------------------------------------+
| [cl] Claude Code on T-42 stopped     1 more waiting                                    [Dismiss] |
|      waiting to sign in to github.com. It was told no.                                           |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+

+--------------------------------------------------------------------------------------------------+
| [k] Claude Code on T-42 wants                        1:55                        [Allow]  [Deny] |
|     to run this command with npm token (V-15):                                                   |
|     +--------------------------------------------------------------------------------------+     |
|     | npm publish --access public --registry https://registry.npmjs.org                    |     |
|     +--------------------------------------------------------------------------------------+     |
|     In F:\dev\acta · the value as NPM_TOKEN                                                      |
|     This command receives the value.                                                             |
+--------------------------------------------------------------------------------------------------+
```

The bar is docked at the bottom of the page group showing the session's page (here topic T-42, fitted in two columns, A 755 and B 425) under the rules of layout.md 4.2.2 (Bars): showing it took its height from the bottom only, so every region kept its top and its scroll position and the band it covers scrolls into view. `[k]` is `key-round` 16 in `warning`, `[cl]` is `clock` in `text.tertiary`; `bg.raised`, 1px `border.subtle` above, padding 8 x 16. The bar's height was computed when the request appeared, as the tallest of its waiting, locked and timed-out forms, so the three forms of the sign-in request above have one height and turning from one to another moves nothing; the next request taking its place, or the bar going, is a layout act. "1 more waiting" sits in a slot always laid out, so a request arriving while the bar is shown changes no wrap. For 600 ms after a bar appears, replaces another or leaves its locked form, Allow and Allow for this session are drawn disabled and ignore clicks, keys and the palette. One Allow covers the whole sign-in the detail line names; each fill is its own activity line, the later ones "Allowed by an earlier answer". "Allow for this session" is absent for an entry set to Each time and always for a command; the command block is `type.code` on `bg.sunken`, whole, wrapping, up to 8 lines then scrolling inside; a bar is at most 40% of the group's height. While T-42 is in a background tab, the tab shows `key-round` in `warning`; its tree row shows the session's `bot` in `warning` (waiting for you); the status bar reads "[k] Vault: Claude Code is asking"; on Windows the taskbar button carries the overlay badge. "Unlock..." in the locked form calls Windows Hello on Windows and opens the master password dialog on macOS and Linux.

### 8.55 Settings > Vault, and the vault lines of the backup dialogs

**The Vault section of Settings at 1440** (the second of two columns, 589 wide; (W) at the left, (M/L) at the right)

```
+-------------------------------------------------+    +-------------------------------------------------+
|                                                 |    |                                                 |
|  Vault                                          |    |  Vault                                          |
|  Lock after                     [30 minutes v]  |    |  Lock after                     [30 minutes v]  |
|  Without use. It also locks when you lock       |    |  Without use. It also locks when you lock       |
|  your computer or it sleeps.                    |    |  your computer or it sleeps.                    |
|  Windows Hello                                  |    |  Master password   [Change master password...]  |
|  Your PIN, face or fingerprint unlocks the      |    |  Changed 15 Dec 2026                            |
|  vault.                                         |    |  Import from another               [Import...]  |
|  Recovery key        [Replace recovery key...]  |    |  password manager                               |
|  Made 15 Dec 2026. Opens the vault if           |    |  Bitwarden, 1Password, KeePassXC, Chrome or     |
|  Windows Hello is reset or on another           |    |  Firefox export files.                          |
|  computer.                                      |    +-------------------------------------------------+
|  Import from another               [Import...]  |
|  password manager                               |
|  Bitwarden, 1Password, KeePassXC, Chrome or     |
|  Firefox export files.                          |
+-------------------------------------------------+
```

Before the vault exists the region is one row, "Vault", with "Create the vault...". On Windows, a vault made on macOS or Linux shows "No recovery key yet" with "Make a recovery key..." in the Recovery key row until it has one; while the vault is locked the row adds a ghost "Unlock with recovery key...". While Windows Hello is not set up for the vault, the Windows Hello row reads "Not set up: the vault asks for your recovery key." with a secondary "Set up Windows Hello". "Import from another password manager" is from stage 4.

**Back up dialog**, under the scope control, for the vault's state when the dialog draws:

```
 Unlocked:             The vault is included, still sealed. This backup's passphrase opens it.
 Locked, (W):          The vault is included, still sealed: only your recovery key opens it.
                       Unlock the vault so that this backup's passphrase opens it too. Unlock...
 Locked, (M/L):        The vault is included, still sealed: only your master password opens it.
                       Unlock the vault so that this backup's passphrase opens it too.
```

"Unlock..." (Windows only) calls Windows Hello from the dialog, and the lines become the unlocked one; a Windows Hello failure adds the line "Windows Hello did not unlock the vault." under them and opens nothing; on macOS and Linux no dialog opens over this one.

**Import preview**, under the table, one line for the case that applies:

```
 No vault here, passphrase wrap, (W):    The vault comes with this backup, opened by its passphrase.
                                         You set up Windows Hello for it next.
 No vault here, made while locked:       The vault comes with this backup, locked: its recovery key opens it.
 The same vault:                         Vault entries merge with yours and open as the rest of your vault does.
 Another vault, this one unlocked:       12 vault entries come from another vault. Acta re-seals them into
                                         yours with this backup's passphrase.
 Another vault, this one locked:         12 vault entries come from another vault. Unlock the vault after
                                         the import to re-seal them into yours with this backup's passphrase.
 Another vault, made while locked:       12 vault entries come from another vault. They stay locked until
                                         you give that vault's recovery key or master password.
```

The macOS and Linux forms of the first case ("Its master password is the one in use when the backup was made." or "You choose a master password for it next.") and of a locked backup made there ("the master password in use when the backup was made opens it") are in components-vault.md 5, Backups and the vault. **Change master password** (macOS and Linux only) keeps its note: "Backups made before today still open with your previous master password."

### 8.56 Certificate entry at 1440 (a PKCS#12 bundle, expiring, vault unlocked, stage 4)

Drawn as the page group only (the window around it is 8.51's): `P` 1180, A 708, B 472 (layout.md 4.2.2, row "Vault entry").

```
+--------------------------------------------------------------------------------------------------------------------+
|  Client Acme API client certificate                                                                                |
|--------------------------------------------------------------------------------------------------------------------|
|                                                          |                                                         |
|  Kind          [fb] Certificate or file                  |  Claude Code access                                     |
|  Type          PKCS#12 bundle                            |  Access                                      [Off|On]   |
|  Subject       CN=api-client.acme.fr, O=Client Acme SA   |  Sessions working on Project Client Acme or below can   |
|  Issuer        CN=Acme Issuing CA 2, O=Client Acme SA    |  ask to use it. Claude Code never receives the value.   |
|  Serial        4F:1A:09:C2:77:E0:3B:5D                   |  Allowed uses                                           |
|  Fingerprint   9C:2E:41:...:D7:08:6A               [cp]  |  [x] Send HTTPS requests to its hosts with this         |
|  Valid from    3 Jan 2026                                |      certificate                                        |
|  Valid until   3 Jan 2027  (!) in 19 days                |      Hosts: api.acme.fr                     Change...   |
|  Hosts         api.acme.fr                               |  [ ] Run a command with it                              |
|  Level         Project Client Acme                       |      The command receives the value. Acta asks you      |
|  V-31 · Added 3 Jan 2026 · Last used 2 d ago by          |      every time, showing the exact command.             |
|  Claude Code                                             |  Names for Claude Code: V-31.file (base64),             |
|----------------------------------------------------------+  V-31.password                                          |
|                                                          |  Ask                       [Each time|Once per session] |
|  Secrets                                           [+]   +---------------------------------------------------------|
|  File       •••••••••••• · client-acme.p12 · 4.2 KB [...]|  Activity                                            3  |
|  Password   ••••••••••••       [Reveal] [Copy] [...]     |  [ok] POST api.acme.fr/v2/orders                        |
|                                                          |       Allowed for the session · Claude 1 on T-8 ·       |
|                                                          |       2 d ago                                           |
+--------------------------------------------------------------------------------------------------------------------+
```

Annotations: `[fb]` is `file-badge`; `(!)` is `clock-alert` 14 in `warning`, "in 19 days" in `type.small` `text.secondary`: the Valid until is within 30 days (components-vault.md 5, Certificate expiry). Serial and Fingerprint are in mono at 12 / 16, the fingerprint truncated in the middle with a hover `copy`; Type to Valid until are read from the bundle once its password was given, and are not editable. The meta line wraps inside its column. The File row is a binary bundle: no Reveal, no Copy, only the field menu (Replace file..., Save as..., Clear value); "Save as..." writes it where the person chooses and then shows, under the row, "Saved as client-acme.p12. Keep it off this computer: ...". Given to a command it goes base64-encoded, as its name for Claude Code says. The Secrets header's `[+]` offers Note and "Custom field...". On the Vault page the entry's row reads "Client Acme API client certificate  (!) Expires 3 Jan" in its title cell, and the project's Overview gains "1 certificate expires within 30 days" with `file-badge` in `warning` (8.20, at most five lines). If the bundle's password is cancelled, nothing of the file is kept. Right after picking, the Secrets region shows the notice "client-acme.p12 is still on this computer, readable by anything running as you." with "Move it to the trash" and "Keep it", above the rows, until one is chosen.

### 8.57 Environment variables entry at 1440, and the .env preview

The entry, unlocked, stage 4, Run a command allowed (page group only, as 8.56):

```
+--------------------------------------------------------------------------------------------------------------------+
|  Shop .env                                                                                                         |
|--------------------------------------------------------------------------------------------------------------------|
|                                                          |                                                         |
|  Kind          [vr] Environment variables                |  Claude Code access                                     |
|  Level         Project Client Acme                       |  Access                                      [Off|On]   |
|  V-33 · Added today                                      |  Sessions working on Project Client Acme or below can   |
|----------------------------------------------------------+  ask to use it. Claude Code never receives the value.   |
|                                                          |  Allowed uses                                           |
|  Variables    [Paste .env] [Import .env file...]    [+]  |  [x] Run a command with it                              |
|  API_URL            ••••••••••••   [Reveal] [Copy] [...] |      The command receives every variable of this        |
|  DATABASE_URL       ••••••••••••   [Reveal] [Copy] [...] |      entry. Acta asks you every time, showing the       |
|  STRIPE_KEY         ••••••••••••   [Reveal] [Copy] [...] |      exact command.                                     |
|  STRIPE_WEBHO…      ••••••••••••   [Reveal] [Copy] [...] |  Names for Claude Code: V-33.API_URL,                   |
|  SENTRY_DSN         ••••••••••••   [Reveal] [Copy] [...] |  V-33.DATABASE_URL, V-33.STRIPE_KEY, +2                 |
|                                                          +---------------------------------------------------------|
|                                                          |  Activity                                               |
|                                                          |  Claude Code has not asked to use this entry.           |
+--------------------------------------------------------------------------------------------------------------------+
```

`[vr]` is `variable`. Names are the row labels, in `type.code`; the label column takes the longest name but is capped at 40% of the region (here, narrowed for the drawing), and a longer name truncates at its end with the full name in its tooltip. The kind's hint is the Run checkbox's description, in place of the general one, and keeps its caveat. Only Run is checked, so there is no Ask row. The entry has no main secret: `Mod+C` on its table row does nothing and its menus have no "Copy password".

The preview after "Paste .env" or "Import .env file..." (dialog of 520):

```
+--------------------------------------------------------------+
|  5 variables read                                            |
|                                                              |
|  API_URL                                     28 characters   |
|  DATABASE_URL    61 characters · replaces the current value  |
|  STRIPE_KEY                                 107 characters   |
|  STRIPE_WEBHOOK_SECRET                       38 characters   |
|  SENTRY_DSN                                          empty   |
|                                                              |
|  2 lines are not variables and are skipped: lines 4 and 9.   |
|                                                              |
|                                 [Cancel]  [Add variables]    |
+--------------------------------------------------------------+
```

No value is ever drawn, only its length, so a value cut short by a stray `#` or quote shows before it is kept (components-vault.md 5, Environment variables, for the parsing rules). The clipboard is read by the app and emptied afterwards if it still holds the text. After an import from a file the body turns into "Added 5 variables." and "The file still holds every value in plain text." with "Keep the file" and "Move it to the trash" (focused), as the password import's result (components-vault.md 5, Importing from another password manager, Result).

### 8.58 Menu bar (menus.md 4.10)

The wireframes are in menus.md 4.10.11, with the spec they draw: 1440 x 900 in English with the View menu open from the keyboard, 1920 x 1080 with the Page menu open on a topic (its header line naming the target), and the titlebar variants (French at 1440, the menu button on a narrow window, macOS with no titles). Pixel values are in 4.10.4 and 4.10.5, keys in 4.10.7.

Built on 2026-12-16; the design review compared captures of the build in dark and light, English and French, at 1440 and 980 wide, with the View menu, the Theme submenu, the Page menu, menu bar mode and the folded menu open. What differs from the wireframes, by design: 12 (not 8) between Help and the left sidebar toggle and between Search and Terminal (4.10.4); the leading check slot on every item of the bar's menus, so labels start 24 right of the title's text (4.10.5).
