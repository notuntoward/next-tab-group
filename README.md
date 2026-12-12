# Next Tab Group

[![Build](https://github.com/notuntoward/next-tab-group/actions/workflows/build.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/build.yml)
[![CodeQL](https://github.com/notuntoward/next-tab-group/actions/workflows/codeql.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://github.com/notuntoward/next-tab-group/actions/workflows/scorecard.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/scorecard.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/notuntoward/next-tab-group/badge)](https://securityscorecards.dev/viewer/?uri=github.com/notuntoward/next-tab-group)

Efficient tab group navigation, tab/tab-group/window switching, workspace layout manipulation, and tab deduplication.  If you've got a screen full of window and windows full of tabs, then you'll like this

Inspired by [Emacs](https://www.gnu.org/software/emacs/emacs.html), the original programmable power tool.

# Commands

## Collect Tabs to Window

**Command ID:** `collect-tabs-to-window`

Gathers tabs into a single tab group. Behavior depends on how many windows are open.

### Single window

With only one window open, gathers **all tabs from all other tab groups** into the tab group that already holds the most tabs (the active group wins a tie), so as few tabs as possible move. It then closes all the now-empty tab groups. This is similar to the Emacs `delete-other-windows` command.

**Before**:
```
┌─────────┬─────────────┬───────────┐
│ A.md    │ X.md        │ W.md      │
│ B.md    │ Y.md        │           │
└─────────┴─────────────┴───────────┘
```

**After**:
```
┌─────────────────────────────────────┐
│ A.md  B.md  X.md  Y.md  W.md        │
└─────────────────────────────────────┘
```

All files remain open; the layout is simplified into a single focused group. Your cursor stays on the tab you started with. Use this when you're done comparing notes across panes and want to consolidate everything into one group.

### Multiple windows

With two or more windows open (main window plus pop-outs), the command opens a **window-selection modal** instead of collecting immediately.

The modal lists one row per window, plus an **All windows** row:

- Each window row shows its first two tab titles with a `+N` count for the rest, plus one compact identity tile: **M** is the main window, and open pop-outs are numbered from **2**, consistently across commands. Numbers close gaps when a window disappears, so remaining windows may be renumbered; an open picker keeps its original numbers. A small dot marks the current window or item, as appropriate for the picker. In tab and tab-group pickers it marks the exact active tab or group; in window and collection pickers it marks the window where the command opened. The identity is omitted when window identity is unnecessary.
- Every row has a checkbox. The current-window row starts checked. The summary shows the destination: the main window when included; otherwise the selected single window, or for multiple selected windows, the command's current window when selected and the first selected window otherwise.
- Type in the filter box to narrow rows by tab title or window number.

**Selecting windows**

- **↑ / ↓** move the highlight; **Space** toggles the checkbox on the highlighted row.
- Clicking anywhere on a row toggles its checkbox without closing the modal.
- A footer toolbar offers **Select all** and **Clear selection** (shown only while something is checked), plus **Cancel** and **Collect** buttons. **Tab / Shift+Tab** move focus without changing the selection; **Enter** activates the focused button. From the filter, **Enter** collects only the checked windows.
- The Emacs motion keys shared by all of this plugin's modals work here too: **⌃F** / **⌃B** move the input cursor, **⌃N** / **⌃P** move the selection.

**What gets collected**

Pressing **Enter** or clicking **Collect** collects exactly the checked rows. The highlighted row is only a cursor: an unchecked row is never collected. With no rows checked, the modal stays open and reports that nothing was selected. Collecting a single window behaves like the single-window case above; collecting several windows merges them:

- When collecting multiple selected windows, the destination is the **main window** if it is checked; otherwise it is the window the command was invoked from, as captured when the modal opened (so moving focus while the modal is up cannot redirect your tabs to the wrong window). Selecting just one window uses that window as the destination.
- **Every tab group** of every selected window — including the destination's own other pre-existing groups — merges into one single tab group in the destination: the destination window's group with the most tabs, so the fewest tabs move.
- Each other selected pop-out window is closed after its tabs are migrated. The main window is never closed, and a pop-out with a dialog open in it (e.g. Settings) is left open rather than force-closed.

The **All windows** row is a shortcut for selecting everything, which always merges into the main window. Use multi-window collect when you've spread related notes across pop-outs and want to fold them back into one window and one group.

## Rotate Tab Groups

**Command IDs:** `rotate-tab-groups` and `rotate-tab-groups-counterclockwise`

Performs a recursive **90° Clockwise Rotation** of the entire workspace layout. This behavior is *inspired by* Emacs’s `rotate-frame-clockwise` (from the `transpose-frame` package).
Use **Rotate tab groups counterclockwise** for the opposite direction.

**Side-by-side panes become stacked** (with the right pane moving to the bottom).
```text
    Before (Side-by-Side)             After (Stacked)
┌─────────────┬─────────────┐      ┌─────────────┐
│             │             │      │      B      │
│      A      │      B      │  ->  ├─────────────┤
│             │             │      │      A      │
└─────────────┴─────────────┘      └─────────────┘
```

<div style="display: flex; justify-content: center; gap: 1rem;">
  <figure style="margin: 0; text-align: center;">
    <img src="images/Greenlandic_Ocean.png" width="100%" />
    <figcaption>Greenlandic Ocean</figcaption>
  </figure>
</div>

<br>



**More complex screen before:**
```text
┌─────────────┬─────────────┐
│             │      B      │
│      A      │             │
│             ├─────────────┤
│             │      C      │
└─────────────┴─────────────┘
```

**More complex screen After:**
```text
┌─────────────┬─────────────┐
│      B      │      C      │
│             │             │
├─────────────┴─────────────┤
│                           │
│             A             │
│                           │
└───────────────────────────┘
```

Use this when you need to reorient your workspace layout for better screen utilization, such as switching from side-by-side panes to stacked panes.

## Deduplicate Tabs

**Command ID:** `dedupe-tabs`

Closes duplicate tabs that point to the same file. Only file-backed tabs are considered; utility views such as the graph and Settings are ignored. **Pinned tabs never close**, including pinned copies outside the checked groups. All pinned copies survive; otherwise one representative survives among the selected copies.

- A compact scope bar offers **Current group**, **Current window** and **All windows**, each with the number of tabs it would close. The picker opens on the narrowest scope that closes at least one tab. A scope with the same closing result as a narrower scope stays in the Tab order and is marked **= same**. Scopes that close nothing remain selectable; the summary explains why and **Deduplicate (0)** is disabled.
- **Tab** moves through the scopes from narrowest to widest, then to the filter; **Shift+Tab** moves in reverse. The focused scope is selected, and the list, summary and workspace highlights preview its effect. If a scope is focused, **Enter** deduplicates it. Mouse clicks and **Space** only preview; the counted bottom **Deduplicate** button runs the selection. **Alt+1**, **Alt+2** and **Alt+3** select the three scopes from anywhere.
- Manually checking groups creates a fourth **Custom** stop when the checked leaves match none of the three scopes. It stays for the rest of the modal session and remembers that selection while another scope is previewed. Returning to **Custom** restores its checks; if manual checks match a scope, that scope is selected without erasing the saved Custom choice.
- Window checkboxes select their displayed groups. Individual groups can then be unchecked; a mixed window shows a partially checked box. **Enter** in the filter or on a highlighted row deduplicates the checked groups, not the cursor row. **Tab / Shift+Tab** move focus; **Enter** on a bottom button activates that button, including disclosure buttons and Cancel. **Left / Right** move between windows when enabled.
- Workspace changes while the picker is open refresh its rows, checks and preview immediately; the summary notes that it was updated. The **Deduplicate** button includes the current close count.

The list is based on duplicates across **all** windows and does not change when checkboxes change. Every window remains visible, including windows with nothing deletable. Groups containing duplicates and the current group appear beneath their window. The current window comes first, other windows follow their session numbers, and groups follow spatial ring order with the current group first. A dot marks the current group. A lone displayed group's heading is omitted; its window checkbox stands in for it, with tab indentation aligned to the other windows' tab columns.

Each duplicate tab appears once under its actual group: solid red **CLOSE** means it will close, green **KEEP** identifies copies preserving files whose duplicates will close, and light red **DUPE** without an outline means an otherwise untouched duplicate. Pinned rows have a pin symbol. Unchecked groups start collapsed, but affected **KEEP** copies always remain visible. The **N duplicate tabs** label counts hidden entries, not tabs to close. **Show duplicate tabs** reveals their contents without selecting them. Search adds matching tabs in their groups, including otherwise hidden groups, and underlines matched text; it never removes or relocates the groups and files already shown. Matching unique files are labeled **ONLY** in gray without an outline; non-file views are labeled **NON-FILE**. Search covers recognizable tab titles, window identities and HERE/MAIN, not derived counts, and does not change the checked selection.

Workspace marks mirror the pills: red-filled tab headers and solid group rims for closes, lighter red titles and dashed rims for untouched duplicates, and green-tinted tab headers with green titles for **KEEP** copies when another copy closes. Pills, search results and workspace marks update immediately when the checked selection changes. Hover and keyboard navigation do not change the checked action. The scope buttons show their own close counts; the footer reports the checked selection's tabs to close, affected notes and all kept duplicate tabs, including excluded tabs. The picker backdrop stays clear.

Under **Deduplicate tabs** in the plugin settings, **Show red bar beside CLOSE rows** is on by default. Turning it off hides only the bar in the picker; badges and workspace highlights are unchanged.

Workspace layout changes refresh the preview immediately. If a changed deletion target is first detected when you confirm (for example, because a pin changed without a layout event), that confirmation only refreshes the preview; review it and confirm again.

With no duplicates, the command shows a notice. It runs directly only when every duplicate is confined to the current group and **Always show deduplicate picker** is off. Duplicates elsewhere always open the picker, even when only one deletion action is possible.

For each duplicated file, the surviving tab is chosen in this order:

1. Every pinned copy, even outside the selection.
2. The currently active tab (if selected and it points to that file).
3. The most recently visited selected tab in the active tab group.
4. The most recently visited selected tab in the active window.
5. The most recently visited selected tab in any other window.
6. A deterministic fallback.

After a vault restart or plugin reload, recent-tab information may be unavailable initially. In that case, the plugin chooses a surviving tab deterministically.

The former current-group confirmation preference migrates to **Always show deduplicate picker**. The wider-scope confirmation preferences are no longer needed: those cases always show the picker.

## Switch to Tab

**Command ID:** `switch-to-tab`

Opens a fuzzy-completion prompt listing **every editor tab across all windows**, newest contexts first. Pick a tab to focus it — the plugin also brings its native window (main or pop-out) to the foreground. Rows show only the tab title (plus the window tile when several windows are open); the target tab group is outlined in the workspace instead of being labeled in the row. Press Enter without typing to jump straight to the most recently used tab that isn't already active. Use this when you need to jump to a tab in any window or pop-out, especially when you can't remember which pane it's in.

This replaces the `switch-to-any-tab` command ID; reassign any hotkey bound to the old command.

By default results are clustered by window and then tab group (freshest first). Disable **Settings → Next Tab Group → Group results by tab group and window** to list every tab in a single pure recency order instead.

All fuzzy-completion modals in this plugin support Emacs-style motion keys: **⌃N** / **⌃P** move the selection ↓ / ↑. With no search text, **← / →** and **⌃B / ⌃F** can also move spatially to the adjacent tab, tab group, or window (wrapping at the ends); once you type, they move the input cursor instead. This behavior is controlled by **Left/Right keys move to adjacent tabs** and is on by default.

## Toggle previous tab

**Command ID:** `toggle-previous-tab`

Immediately switches to the most recently visited other editor tab, including in another window. Run it again to return to the tab you just left, without opening a picker.

## Switch to Tab Group

**Command ID:** `switch-to-tab-group`

Opens a fuzzy-completion prompt listing **every tab group across all windows**. Pick a group to focus its most recently active tab (or the tab you last had open there). Rows show a tab count, and a dot marks the active group. You can still filter by location, such as "group below" or "right group". Press Enter without typing to jump straight to the next-most-recent group.

Like "Switch to tab", the listing respects the **Group results by tab group and window** setting. With exactly two tab groups, the command skips the prompt and switches straight to the other group, focusing its window if it is a pop-out. While the prompt is open, the tab group Enter will switch to is outlined in the workspace (controlled by the **Highlight the tab you will switch to** setting).

Use this when you know which group you want to focus but don't want to click through panes manually.

## Switch to Window

**Command ID:** `switch-to-window`

Opens a fuzzy-completion prompt listing **every Obsidian window** (the main window and each pop-out), ordered by recency of its most recently used tab. Pick a window to focus it and activate its most recent tab. This is the fastest way to move between the main window and pop-out windows.


# Settings

The plugin adds a **Settings → Next Tab Group** tab with the following options:

## Commands and Hotkeys

Go to **Settings → Hotkeys** in Obsidian, search for each command, and assign one of the suggested shortcuts below or choose shortcuts that do not conflict with Obsidian or your operating system.

| Command | Windows | macOS | Command ID |
|:--|:--|:--|:--|
| **Collect tabs to window** | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>C</kbd> | `collect-tabs-to-window` |
| **Rotate tab groups** | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>→</kbd> | <kbd>⌘</kbd> + <kbd>⌥</kbd> + <kbd>→</kbd> | `rotate-tab-groups` |
| **Rotate tab groups counterclockwise** | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>←</kbd> | <kbd>⌘</kbd> + <kbd>⌥</kbd> + <kbd>←</kbd> | `rotate-tab-groups-counterclockwise` |
| **Deduplicate tabs** | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> | <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>D</kbd> | `dedupe-tabs` |
| **Switch to tab** | <kbd>Ctrl</kbd> + <kbd>K</kbd> | <kbd>⌘</kbd> + <kbd>K</kbd> | `switch-to-tab` |
| **Toggle previous tab** | <kbd>Ctrl</kbd> + <kbd>`</kbd> | <kbd>⌘</kbd> + <kbd>`</kbd> | `toggle-previous-tab` |
| **Switch to tab group** | <kbd>Ctrl</kbd> + <kbd>G</kbd> | <kbd>⌘</kbd> + <kbd>G</kbd> | `switch-to-tab-group` |
| **Switch to window** | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>W</kbd> | <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>W</kbd> | `switch-to-window` |

**Key symbols:** **⌘** Command &nbsp; **⌃** Control &nbsp; **⌥** Option &nbsp; **⇧** Shift &nbsp; **⏎** Enter &nbsp; **← → ↑ ↓** Arrow keys &nbsp; **⇥** Tab

## Deduplicate tabs

- **Always show deduplicate picker** — Preview even when every duplicate is in the current group. Off by default; duplicates outside that group always open the picker. Pinned tabs never close.

The picker previews tab outcomes before anything is removed.

## Switch tabs

- **Group results by tab group and window** — When on (default), the "Switch to tab" and "Switch to tab group" modals cluster results by window and then tab group, with the freshest contexts first. When off, every result is listed in a single pure recency order, newest at the top.
- **Left/Right keys move to adjacent tabs** — When on (default), ←/→ and ⌃B/⌃F move spatially between neighboring tabs, tab groups, or windows while the switch picker search box is empty. Once text is entered, they move the input cursor instead. ↑/↓ always move through the list.

## Tab highlighting

- **Highlight the tab you will switch to** — While a Switch-to-tab modal is open, outlines the tab header that Enter will switch to. On by default.
- **Also outline the tab group you will switch to** — In Switch to tab, outlines the tab group of the target tab (only with more than one tab group). On by default.
- **Also outline the window you will switch to** — In Switch to tab and Switch to tab group, outlines the target window in green (only with more than one window). On by default.
- **Highlight the windows Collect tabs will gather** — In the Collect tabs picker, outlines each window whose checked tabs will be collected. On by default.
- **Highlight the tab groups Collect tabs will gather** — In the Collect tabs picker, outlines each tab group inside those windows. On by default.
- **Highlight the tabs Deduplicate tabs will close** — Marks duplicate tab headers with a soft red fill and red title. On by default.
- **Highlight the tab Deduplicate tabs will keep** — Marks the surviving tab for each duplicated note in green. On by default.
- **Highlight the tab groups Deduplicate tabs will clean** — Adds a solid red rim with a soft inner edge glow to groups that contain tabs to close. Keyboard previews of unchecked scopes get a dashed rim without the glow. On by default.

- **Color the active tab** — Highlight the active tab with a custom background color in both light and dark mode. Off by default.
- **Active tab color (light mode)** — Background color for the active tab when Obsidian is in light mode.
- **Active tab color (dark mode)** — Background color for the active tab when Obsidian is in dark mode.

The color is applied as a CSS custom property on every open window's `<body>`, so it automatically follows pop-out windows and updates instantly when you change the setting.

# Page Color Prop / Supercharged Links Compatibility

The "Switch to…" modals (Switch to tab, Switch to tab group, Switch to window) respect note colors applied by **Page Color Prop** and link styles from **Supercharged Links**. Every file-backed suggestion row exposes the standard data attributes (`data-path`, `data-href`, `data-link-path`, `data-link-data-href`) along with the `suggestion-title` / `data-link-text` markers those plugins target, so your existing color rules and link themes carry through automatically.

No configuration is required — if Page Color Prop or Supercharged Links is enabled, the modal rows match the rest of your vault.
