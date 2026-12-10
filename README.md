# Next Tab Group

[![Build](https://github.com/notuntoward/next-tab-group/actions/workflows/build.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/build.yml)
[![CodeQL](https://github.com/notuntoward/next-tab-group/actions/workflows/codeql.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://github.com/notuntoward/next-tab-group/actions/workflows/scorecard.yml/badge.svg)](https://github.com/notuntoward/next-tab-group/actions/workflows/scorecard.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/notuntoward/next-tab-group/badge)](https://securityscorecards.dev/viewer/?uri=github.com/notuntoward/next-tab-group)

This plugin provides commands for efficient tab group navigation, tab/tab-group/window switching, workspace layout manipulation, and tab deduplication in Obsidian, inspired by Emacs window and frame commands; Obsidian tab groups are treated similarly to emacs windows; Obsidian pop out windows similar to other frames in Emacs.

# Commands

## Collect Tabs to Window

**Command ID:** `collect-tabs-to-window`

Gathers tabs into a single tab group. Behavior depends on how many windows are open.

### Single window

With only one window open, gathers **all tabs from all other tab groups** into the currently active tab group, then closes all the now-empty tab groups. This is similar to the Emacs `delete-other-windows` command.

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

- Each window row shows its first two tab titles with a `+N` count for the rest, plus one compact identity tile: **M** is the main window, and pop-outs receive session-stable numbers starting at **2**, shared by all commands. Numbers are not reused when a window closes. A small dot marks the current window or item, as appropriate for the picker. In tab and tab-group pickers it marks the exact active tab or group; in window and collection pickers it marks the window where the command opened. The identity is omitted when window identity is unnecessary.
- Every row has a checkbox. The current-window row starts checked. The summary shows the destination: the main window when included; otherwise the selected single window, or for multiple selected windows, the command's current window when selected and the first selected window otherwise.
- Type in the filter box to narrow rows by tab title or window number.

**Selecting windows**

- **↑ / ↓** move the highlight; **Space** toggles the checkbox on the highlighted row.
- Clicking anywhere on a row toggles its checkbox without closing the modal.
- A footer toolbar offers **Select all** and **Clear selection** (shown only while something is checked), plus **Cancel** and **Collect** buttons. **Tab / Shift+Tab** cycle through the filter box and toolbar buttons.
- The Emacs motion keys shared by all of this plugin's modals work here too: **⌃F** / **⌃B** move the input cursor, **⌃N** / **⌃P** move the selection.

**What gets collected**

Pressing **Enter** or clicking **Collect** collects exactly the checked rows. The highlighted row is only a cursor: an unchecked row is never collected. With no rows checked, the modal stays open and reports that nothing was selected. Collecting a single window behaves like the single-window case above; collecting several windows merges them:

- When collecting multiple selected windows, the destination is the **main window** if it is checked; otherwise it is the window the command was invoked from, as captured when the modal opened (so moving focus while the modal is up cannot redirect your tabs to the wrong window). Selecting just one window uses that window as the destination.
- **Every tab group** of every selected window — including the destination's own other pre-existing groups — merges into one single tab group in the destination.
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

Closes duplicate tabs that point to the same file, leaving at most one tab per note within the chosen scope. Tabs backed by files are the only tabs considered; views and utilities such as the graph, Settings, and Daily Notes calendar are ignored. Scopes, narrowest first:

- **This tab group**
- **This window** (all of its tab groups)
- **Each other window**, individually
- **All windows**

The command only offers what is actually useful right now:

- If there is nothing to deduplicate, it shows a notice and does nothing.
- If only one distinct action is possible (for example a single window with a single group, or duplicates that exist only in one place), it runs immediately without a picker.
- Otherwise it opens a picker like **Collect tabs**: each row shows how many tabs it would close, the narrowest scope is checked by default, Space toggles rows, and Enter or **Deduplicate** acts on everything checked (the union of the scopes).

The dot marks where the command opened: **This tab group** when that row is shown, otherwise the current window. The checkboxes choose the scope. Each row lists the tabs it closes or keeps, one line per tab. Every tab the checked rows close is listed once, under the narrowest row that holds it, whether that row is checked or not: a window row lists its own closing tabs, and **Across all windows** lists only tabs no narrower row holds. The kept copy of a note is listed next to its closes when that row holds it; otherwise each close ends with a small green dot and the kept copy's window name (or "this group", "same group" or "other group" within one window); hover it for the full text. Lines that happen now have a filled action label. An unchecked row then adds, as muted lines with an outlined label, what checking it would add. Within each part, lines follow the tabs' layout order, left to right in a tab group, so a row reads the same whatever else is checked. Each row's count states how many of its own tabs the checked rows close and how many more checking it would close ("4 of 5 tabs to close, 1 more to close if checked"). A tab outside the row's own window or group is named with its window. The row lists, the tab marks and the footer count are computed from the same per-row result, so they always agree. Long titles are shortened with "…" so the window name after them stays visible. Each row's checkbox and window tile line up with its heading. Tabs to close get a soft red fill and red title; the surviving copy gets a small green dot. The keyboard-highlighted unchecked row previews what it would add with a lighter version of the same marks (red title without fill, hollow ring) and a dashed group rim; mouse hover does not change workspace marks. Groups to close get a solid red rim. The picker backdrop stays clear.

For each duplicated file, the surviving tab is chosen in this order:

1. The currently active tab (if it points to that file).
2. The most recently visited tab in the active tab group.
3. The most recently visited tab in the active window.
4. The most recently visited tab in any other window.
5. A deterministic fallback.

After a vault restart or plugin reload, recent-tab information may be unavailable initially. In that case, the plugin chooses a surviving tab deterministically.

The confirmation dialog settings below apply only when the command runs directly without the picker.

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


# Page Color Prop / Supercharged Links Compatibility

The "Switch to…" modals (Switch to tab, Switch to tab group, Switch to window) respect note colors applied by **Page Color Prop** and link styles from **Supercharged Links**. Every file-backed suggestion row exposes the standard data attributes (`data-path`, `data-href`, `data-link-path`, `data-link-data-href`) along with the `suggestion-title` / `data-link-text` markers those plugins target, so your existing color rules and link themes carry through automatically.

No configuration is required — if Page Color Prop or Supercharged Links is enabled, the modal rows match the rest of your vault.

# Settings

The plugin adds a **Settings → Next Tab Group** tab with the following options:

## Deduplicate tabs

- **Confirm before deduplicating in group** — Show a confirmation dialog listing the tabs to be removed when running "Deduplicate tabs" directly on a single tab group. Off by default; enable to prompt before closing tabs in the current group.
- **Confirm before deduplicating in all groups** — Show a confirmation dialog when running "Deduplicate tabs" directly on a window. On by default; disable to run without prompting.
- **Confirm before deduplicating in all windows** — Show a confirmation dialog when running "Deduplicate tabs" directly on all windows. On by default; disable to run without prompting.

Each confirmation dialog lists every tab to be closed, grouped by note with counts per tab group and per window, before anything is removed.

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

# Setting Hotkeys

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

### Key symbols

| Symbol | Meaning |
|:--:|:--|
| **⌘** | Command |
| **⌃** | Control |
| **⌥** | Option |
| **⇧** | Shift |
| **⏎** | Enter |
| **← → ↑ ↓** | Arrow keys |
| **⇥** | Tab |

# Running Tests

The repository hooks delegate attribution checks to the chezmoi-managed hooks
under `~/.config/kilo/hooks`, then retain the existing pre-push test check.
Install the shared hooks from [kilo-dotfiles](https://github.com/notuntoward/kilo-dotfiles)
before committing or pushing; missing policy files fail closed.

```bash
npm test
npm run test:typecheck
```

Tests live in `tests/` and use Vitest with jsdom. They cover single-group, multi-group, and multi-window deduplication scenarios, survivor selection, confirmation modal behavior, and non-file tab handling.

The shared test setup spies on `window.focus()` because jsdom cannot foreground native windows. Calls remain assertable, DOM element focus is unchanged, and other jsdom errors are not suppressed. Native window activation still requires a manual Obsidian smoke test.
