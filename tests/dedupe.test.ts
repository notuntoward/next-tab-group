import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App, WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin from '../main.ts';
import { CollectTabsModal } from '../src/ui/collect-tabs-modal';
import {
    MockApp,
    MockModal,
    MockNotice,
    MockPlugin,
    MockPluginSettingTab,
    MockSetting,
    MockWorkspaceContainer,
    MockWorkspaceLeaf,
    MockWorkspaceParent,
    FuzzySuggestModal,
} from './mocks/obsidian';

// Public-facing type for the plugin under test so private methods can be exercised.
type TestPlugin = NextTabGroupPlugin & {
    dedupeInGroup: () => Promise<void>;
    dedupeInAllGroups: () => Promise<void>;
    dedupeInAllWindows: () => Promise<void>;
    runDedupeTabs: () => Promise<void>;
    getActiveLeafInFocusedWindow: () => WorkspaceLeaf | null;
    planDedupe: (leaves: WorkspaceLeaf[], activeLeaf: WorkspaceLeaf | null) => { toRemove: WorkspaceLeaf[]; notesAffected: number } | null;
    getLeafFileKey: (leaf: WorkspaceLeaf) => string | null;
    pickSurvivor: (leaves: WorkspaceLeaf[], activeLeaf: WorkspaceLeaf | null) => WorkspaceLeaf;
};

function createPlugin(app: MockApp): TestPlugin {
    return new NextTabGroupPlugin(app as unknown as App, { dir: '' } as never) as unknown as TestPlugin;
}

function leaf(
    id: string,
    file: string | null,
    parent: MockWorkspaceParent,
    container: MockWorkspaceContainer | null = null
): MockWorkspaceLeaf {
    const l = new MockWorkspaceLeaf(file).setId(id).setParent(parent);
    if (container) l.setContainer(container);
    return l;
}

function asLeaf(leaf: MockWorkspaceLeaf): WorkspaceLeaf {
    return leaf as unknown as WorkspaceLeaf;
}

describe('deduplication commands', () => {
    let app: MockApp;
    let plugin: TestPlugin;
    let rootContainer: MockWorkspaceContainer;
    let windowContainer: MockWorkspaceContainer;

    beforeEach(async () => {
        app = new MockApp();
        // Distinct Window objects so the focused-window filter can tell the
        // main and pop-out windows apart.
        rootContainer = new MockWorkspaceContainer('root', {} as Window);
        windowContainer = new MockWorkspaceContainer('window', {} as Window);
        plugin = createPlugin(app);
        await plugin.onload();
    });

    describe('dedupeInGroup', () => {
        it('removes duplicate tabs in the active tab group, keeping the active one', async () => {
            const group = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', group, rootContainer);
            const dup1 = leaf('b', 'Note-A.md', group, rootContainer);
            const dup2 = leaf('c', 'Note-A.md', group, rootContainer);
            const other = leaf('d', 'Note-B.md', group, rootContainer);

            app.workspace.rootLeaves = [keep, dup1, dup2, other];
            app.workspace.allLeaves = [keep, dup1, dup2, other];
            app.workspace.setActiveLeaf(keep);

            await plugin.dedupeInGroup();

            expect(keep.detached).toBe(false);
            expect(dup1.detached).toBe(true);
            expect(dup2.detached).toBe(true);
            expect(other.detached).toBe(false);
        });
    });

    describe('dedupeInAllGroups', () => {
        it('removes duplicates across groups in the same window, keeping active tab', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(rootContainer);

            const active = leaf('a', 'Note-A.md', group1, rootContainer);
            const dup1 = leaf('b', 'Note-A.md', group2, rootContainer);
            const dup2 = leaf('c', 'Note-A.md', group2, rootContainer);
            const other = leaf('d', 'Note-B.md', group2, rootContainer);

            app.workspace.rootLeaves = [active, dup1, dup2, other];
            app.workspace.allLeaves = [active, dup1, dup2, other];
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(active.detached).toBe(false);
            expect(dup1.detached).toBe(true);
            expect(dup2.detached).toBe(true);
            expect(other.detached).toBe(false);
        });

        it('removes duplicates across groups within the focused pop-out window, not just the main window', async () => {
            const groupMain = new MockWorkspaceParent(rootContainer);
            const groupWin = new MockWorkspaceParent(windowContainer);

            const mainDup = leaf('a', 'Note-A.md', groupMain, rootContainer);
            const winActive = leaf('b', 'Note-A.md', groupWin, windowContainer);
            const winDup = leaf('c', 'Note-A.md', groupWin, windowContainer);
            const other = leaf('d', 'Note-B.md', groupWin, windowContainer);

            // Simulate the focused window being a pop-out: its leaves live in
            // the floating section, so iterateRootLeaves would skip them.
            app.workspace.rootLeaves = [mainDup];
            app.workspace.allLeaves = [mainDup, winActive, winDup, other];
            app.workspace.setActiveLeaf(winActive);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(winActive.detached).toBe(false);
            expect(winDup.detached).toBe(true);
            expect(other.detached).toBe(false);
            // The main-window duplicate must NOT be touched: it is in a
            // different window than the focused one.
            expect(mainDup.detached).toBe(false);
        });

        it('only dedupes within the main window when the active leaf is there, even with duplicates in a pop-out', async () => {
            const groupMain = new MockWorkspaceParent(rootContainer);
            const groupWin = new MockWorkspaceParent(windowContainer);

            const mainActive = leaf('a', 'Note-A.md', groupMain, rootContainer);
            const mainDup = leaf('b', 'Note-A.md', groupMain, rootContainer);
            const popoutDup = leaf('c', 'Note-A.md', groupWin, windowContainer);

            app.workspace.rootLeaves = [mainActive, mainDup];
            app.workspace.allLeaves = [mainActive, mainDup, popoutDup];
            app.workspace.setActiveLeaf(mainActive);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(mainActive.detached).toBe(false);
            expect(mainDup.detached).toBe(true);
            // Pop-out duplicate must NOT be touched: different window.
            expect(popoutDup.detached).toBe(false);
        });

        it('falls back to the main window only when there is no active leaf', async () => {
            const groupMain = new MockWorkspaceParent(rootContainer);
            const groupWin = new MockWorkspaceParent(windowContainer);

            const mainKeep = leaf('a', 'Note-A.md', groupMain, rootContainer);
            const mainDup = leaf('b', 'Note-A.md', groupMain, rootContainer);
            const popoutKeep = leaf('c', 'Note-A.md', groupWin, windowContainer);
            const popoutDup = leaf('d', 'Note-A.md', groupWin, windowContainer);

            app.workspace.rootLeaves = [mainKeep, mainDup];
            app.workspace.allLeaves = [mainKeep, mainDup, popoutKeep, popoutDup];
            (app.workspace as unknown as { rootSplit: unknown }).rootSplit = rootContainer;
            // No active leaf AND no leaf in the focused jsdom window, so
            // getActiveLeafInFocusedWindow falls back to activeLeaf === null
            // and dedupeInAllGroups falls back to the main window's tabs.
            app.workspace.activeLeaf = null;
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            // Main window: one duplicate removed (stable tie-break by id).
            expect(mainKeep.detached).toBe(true);
            expect(mainDup.detached).toBe(false);
            // Pop-out duplicates must NOT be touched when there's no active
            // leaf to indicate the user wants them deduped.
            expect(popoutDup.detached).toBe(false);
            expect(popoutKeep.detached).toBe(false);
        });

        it('keeps a leaf in the active tab group over one in a different group when neither is active', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(rootContainer);

            const active = leaf('a', 'Note-B.md', group1, rootContainer);
            const inActiveGroup = leaf('b', 'Note-A.md', group1, rootContainer);
            const inOtherGroup = leaf('c', 'Note-A.md', group2, rootContainer);

            app.workspace.rootLeaves = [active, inActiveGroup, inOtherGroup];
            app.workspace.allLeaves = [active, inActiveGroup, inOtherGroup];
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(active.detached).toBe(false);
            expect(inActiveGroup.detached).toBe(false);
            expect(inOtherGroup.detached).toBe(true);
        });
    });

    describe('dedupeInAllWindows', () => {
        it('removes duplicates across windows, keeping the active tab', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(windowContainer);

            const active = leaf('a', 'Note-A.md', group1, rootContainer);
            const dup1 = leaf('b', 'Note-A.md', group2, windowContainer);
            const dup2 = leaf('c', 'Note-A.md', group2, windowContainer);
            const other = leaf('d', 'Note-B.md', group2, windowContainer);

            app.workspace.rootLeaves = [active];
            app.workspace.allLeaves = [active, dup1, dup2, other];
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllWindows = false;

            await plugin.dedupeInAllWindows();

            expect(active.detached).toBe(false);
            expect(dup1.detached).toBe(true);
            expect(dup2.detached).toBe(true);
            expect(other.detached).toBe(false);
        });

        it('prefers a leaf in the active window over one in another window when neither is active', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(windowContainer);

            const active = leaf('a', 'Note-B.md', group1, rootContainer);
            const inActiveWindow = leaf('b', 'Note-A.md', group1, rootContainer);
            const inOtherWindow = leaf('c', 'Note-A.md', group2, windowContainer);

            app.workspace.rootLeaves = [active, inActiveWindow];
            app.workspace.allLeaves = [active, inActiveWindow, inOtherWindow];
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllWindows = false;

            await plugin.dedupeInAllWindows();

            expect(active.detached).toBe(false);
            expect(inActiveWindow.detached).toBe(false);
            expect(inOtherWindow.detached).toBe(true);
        });
    });

    describe('survivor selection', () => {
        it('prefers the active tab even when another leaf is more recent', async () => {
            const group = new MockWorkspaceParent(rootContainer);
            const active = leaf('a', 'Note-A.md', group, rootContainer);
            const recent = leaf('b', 'Note-A.md', group, rootContainer);

            app.workspace.rootLeaves = [active, recent];
            app.workspace.allLeaves = [active, recent];
            app.workspace.setActiveLeaf(active);

            app.workspace.emit('active-leaf-change', recent);
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(active.detached).toBe(false);
            expect(recent.detached).toBe(true);
        });

        it('prefers the most recently visited leaf in the active window when no active priority applies', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(rootContainer);

            const active = leaf('a', 'Note-B.md', group1, rootContainer);
            const older = leaf('b', 'Note-A.md', group2, rootContainer);
            const newer = leaf('c', 'Note-A.md', group2, rootContainer);

            app.workspace.rootLeaves = [active, older, newer];
            app.workspace.allLeaves = [active, older, newer];
            app.workspace.setActiveLeaf(active);

            app.workspace.emit('active-leaf-change', older);
            await new Promise((r) => setTimeout(r, 5));
            app.workspace.emit('active-leaf-change', newer);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(active.detached).toBe(false);
            expect(older.detached).toBe(true);
            expect(newer.detached).toBe(false);
        });
    });

    describe('non-file leaves', () => {
        it('ignores leaves with no file', async () => {
            const group = new MockWorkspaceParent(rootContainer);
            const graph = leaf('a', null, group, rootContainer);
            graph.setViewState('graph');
            const md = leaf('b', 'Note-A.md', group, rootContainer);
            const dup = leaf('c', 'Note-A.md', group, rootContainer);

            app.workspace.rootLeaves = [graph, md, dup];
            app.workspace.allLeaves = [graph, md, dup];
            app.workspace.setActiveLeaf(md);
            plugin.settings.confirmDedupeAllGroups = false;

            await plugin.dedupeInAllGroups();

            expect(graph.detached).toBe(false);
            expect(md.detached).toBe(false);
            expect(dup.detached).toBe(true);
        });
    });

    describe('runDedupeTabs (unified command)', () => {
        // Capture the picker instead of opening it so tests can drive it.
        let modals: CollectTabsModal[];
        let originalOpen: typeof CollectTabsModal.prototype.open;

        beforeEach(() => {
            modals = [];
            originalOpen = CollectTabsModal.prototype.open;
            CollectTabsModal.prototype.open = function (this: CollectTabsModal) {
                modals.push(this);
            };
        });

        afterEach(() => {
            CollectTabsModal.prototype.open = originalOpen;
        });

        function setup(leaves: MockWorkspaceLeaf[], active: MockWorkspaceLeaf, root: MockWorkspaceLeaf[] = leaves) {
            app.workspace.rootLeaves = root;
            app.workspace.allLeaves = leaves;
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeGroup = false;
            plugin.settings.confirmDedupeAllGroups = false;
            plugin.settings.confirmDedupeAllWindows = false;
        }

        it('does nothing and shows no picker when there are no duplicates', async () => {
            const group = new MockWorkspaceParent(rootContainer);
            const a = leaf('a', 'Note-A.md', group, rootContainer);
            const b = leaf('b', 'Note-B.md', group, rootContainer);
            setup([a, b], a);

            await plugin.runDedupeTabs();

            expect(modals).toHaveLength(0);
            expect(a.detached).toBe(false);
            expect(b.detached).toBe(false);
        });

        it('runs directly without a picker when one window has a single group', async () => {
            const group = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', group, rootContainer);
            const dup = leaf('b', 'Note-A.md', group, rootContainer);
            setup([keep, dup], keep);

            await plugin.runDedupeTabs();

            expect(modals).toHaveLength(0);
            expect(keep.detached).toBe(false);
            expect(dup.detached).toBe(true);
        });

        it('runs directly when only cross-group duplicates exist (group scope has nothing to do)', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', g1, rootContainer);
            const dup = leaf('b', 'Note-A.md', g2, rootContainer);
            setup([keep, dup], keep);

            await plugin.runDedupeTabs();

            expect(modals).toHaveLength(0);
            expect(dup.detached).toBe(true);
        });

        it('runs directly when the only duplicates are inside another window', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(windowContainer);
            const active = leaf('a', 'Note-A.md', g1, rootContainer);
            const dup1 = leaf('b', 'Note-B.md', g2, windowContainer);
            const dup2 = leaf('c', 'Note-B.md', g2, windowContainer);
            setup([active, dup1, dup2], active, [active]);

            await plugin.runDedupeTabs();

            expect(modals).toHaveLength(0);
            expect([dup1.detached, dup2.detached].filter(Boolean)).toHaveLength(1);
            expect(active.detached).toBe(false);
        });

        it('offers a picker when group-only and wider actions differ, and defaults to the narrowest', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', g1, rootContainer);
            const groupDup = leaf('b', 'Note-A.md', g1, rootContainer);
            const x1 = leaf('c', 'Note-X.md', g1, rootContainer);
            const x2 = leaf('d', 'Note-X.md', g2, rootContainer);
            setup([keep, groupDup, x1, x2], keep);

            await plugin.runDedupeTabs();
            expect(modals).toHaveLength(1);

            const rows = modals[0].getSuggestions('');
            expect(rows.map((r) => (r.kind === 'scope' ? r.id : r.kind))).toEqual(['group', 'window']);
            expect(rows.map((r) => r.checked)).toEqual([true, false]);

            modals[0].executeCollection();
            await new Promise((r) => setTimeout(r, 0));

            expect(groupDup.detached).toBe(true);
            expect(x1.detached).toBe(false);
            expect(x2.detached).toBe(false);
        });

        it.each([false, true])('marks the active group independently of the checked scope (duplicates inside: %s)', async (duplicatesInside) => {
            const current = new MockWorkspaceParent(rootContainer);
            const right = new MockWorkspaceParent(rootContainer);
            const below = new MockWorkspaceParent(rootContainer);
            const active = leaf('a', 'Note-A.md', current, rootContainer);
            const keepB = leaf('b', 'Note-B.md', current, rootContainer);
            const rightDup = leaf('c', 'Note-A.md', right, rootContainer);
            const belowDup = leaf('d', 'Note-B.md', below, rootContainer);
            const groupDup = leaf('e', 'Note-A.md', current, rootContainer);
            const leaves = [active, keepB, rightDup, belowDup, ...(duplicatesInside ? [groupDup] : [])];
            setup(leaves, active);
            plugin.settings.confirmDedupeAllGroups = true;

            await plugin.runDedupeTabs();
            const modal = modals[0];
            const rows = modal.getSuggestions('').filter((r) => r.kind === 'scope');
            expect(rows.filter((r) => r.checked).map((r) => r.id)).toEqual([duplicatesInside ? 'group' : 'window']);

            const renderDots = () => rows.flatMap((row) => {
                const el = document.createElement('div');
                modal.renderSuggestion(row, el);
                return Array.from(el.querySelectorAll('.ntg-badge-current'), (dot) => ({
                    id: row.id,
                    title: dot.getAttribute('title'),
                    label: dot.getAttribute('aria-label'),
                }));
            });
            expect(renderDots()).toEqual([{
                id: 'group',
                title: 'current tab group',
                label: 'current tab group',
            }]);
            modal.checkAll();
            expect(renderDots().map((dot) => dot.id)).toEqual(['group']);
            modal.executeCollection();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(active.detached).toBe(false);
            expect(keepB.detached).toBe(false);
            expect(rightDup.detached).toBe(true);
            expect(belowDup.detached).toBe(true);
            if (duplicatesInside) expect(groupDup.detached).toBe(true);
        });

        it('links each dedupe list entry to its exact tab and preserves the checked preview', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', g1, rootContainer);
            const groupDup = leaf('b', 'Note-A.md', g1, rootContainer);
            const x1 = leaf('c', 'Note-X.md', g1, rootContainer);
            const x2 = leaf('d', 'Note-X.md', g2, rootContainer);
            const [g1El, g2El] = [g1, g2].map((group) => {
                const el = document.createElement('div');
                el.className = 'workspace-tabs';
                (group as unknown as { containerEl: HTMLElement }).containerEl = el;
                document.body.appendChild(el);
                return el;
            });
            const headers = [keep, groupDup, x1, x2].map((l, i) => {
                const el = document.createElement('div');
                (i === 3 ? g2El : g1El).appendChild(el);
                (l as unknown as { tabHeaderEl: HTMLElement }).tabHeaderEl = el;
                return el;
            });
            setup([keep, groupDup, x1, x2], keep);

            await plugin.runDedupeTabs();
            const modal = modals[0];
            modal.syncTargetHighlight();

            // Default selection: this tab group only -> just groupDup.
            expect(headers[1].classList.contains('ntg-dedupe-close')).toBe(true);
            expect(headers[0].classList.contains('ntg-dedupe-close')).toBe(false);
            expect(headers[0].classList.contains('ntg-dedupe-keep')).toBe(true);
            expect(g1El.classList.contains('ntg-dedupe-close-group')).toBe(true);

            const [groupRow, windowRow] = modal.getSuggestions('');
            const rowEl = document.createElement('div');
            const alternativeEl = document.createElement('div');
            document.body.appendChild(rowEl);
            document.body.appendChild(alternativeEl);
            modal.renderSuggestion(groupRow, rowEl);
            modal.renderSuggestion(windowRow, alternativeEl);
            const closingEntry = rowEl.querySelector('.ntg-scope-item-close')!;
            const keepingEntry = rowEl.querySelector('.ntg-scope-item-keep')!;
            expect(closingEntry.textContent).toMatch(/^Close\s+Note-A/);
            expect(keepingEntry.textContent).toMatch(/^Keep\s+Note-A/);
            // Checkbox/badge anchor to the heading; only the title can be ellipsized.
            expect(rowEl.classList.contains('ntg-grid-row-top')).toBe(true);
            expect(rowEl.querySelector('.ntg-scope-heading .ntg-desc-primary')).not.toBeNull();
            const suffixEl = document.createElement('div');
            const synthetic = {
                ...groupRow,
                items: [{ kind: 'close', text: 'Long title', suffix: '(window 2)', path: null, leaf: groupDup }],
            } as typeof groupRow;
            // A plain modal renders a row's own items (no live outcome callback).
            new CollectTabsModal(app as never, null, [], () => {}, { scopeRows: [synthetic] }).renderSuggestion(synthetic, suffixEl);
            const suffixEntry = suffixEl.querySelector<HTMLElement>('.ntg-scope-item-close')!;
            expect(suffixEntry.querySelector('.ntg-scope-item-title')?.textContent).toBe('Long title');
            expect(suffixEntry.querySelector('.ntg-scope-item-suffix')?.textContent).toBe('(window 2)');
            expect(suffixEntry.title).toBe('Long title (window 2)');
            alternativeEl.dispatchEvent(new MouseEvent('mouseenter'));
            expect(headers[3].classList.contains('ntg-dedupe-close-preview')).toBe(false);
            expect(modal.getHighlightedItem()).toBe(groupRow);
            expect(modal.getCheckedRows()).toEqual([groupRow]);

            modal.setHighlightedIndex(1);
            expect(headers[3].classList.contains('ntg-dedupe-close-preview')).toBe(true);
            expect(g2El.classList.contains('ntg-dedupe-close-group-preview')).toBe(true);
            expect(g2El.classList.contains('ntg-dedupe-close-group')).toBe(false);
            expect(headers[2].classList.contains('ntg-dedupe-keep-preview')).toBe(true);
            expect(headers[0].classList.contains('ntg-dedupe-keep-preview')).toBe(false);
            expect(windowRow.checked).toBe(false);

            modal.updateSuggestions();
            modal.checkAll();
            expect(headers.filter((h) => h.classList.contains('ntg-dedupe-close'))).toHaveLength(2);
            expect(g2El.classList.contains('ntg-dedupe-close-group-preview')).toBe(false);
            // Marks and lists share one outcome: the tabs marked for closing and
            // keeping are exactly the ones the checked rows list.
            const listed = (kind: string) => [...modal.resultContainerEl.querySelectorAll(`.ntg-scope-item-${kind}`)]
                .map((e) => (e as HTMLElement).title).sort();
            const marked = (cls: string) => [keep, groupDup, x1, x2]
                .filter((l, i) => headers[i].classList.contains(cls))
                .map((l) => l.getDisplayText());
            expect(new Set(listed('close'))).toEqual(new Set(marked('ntg-dedupe-close')));
            expect(new Set(listed('keep'))).toEqual(new Set(marked('ntg-dedupe-keep')));

            plugin.settings.highlightDedupeTabs = false;
            modal.syncTargetHighlight();
            expect(headers.some((h) => h.classList.contains('ntg-dedupe-close'))).toBe(false);

            modal.clearSelection();
            modal.onClose();
            expect(g1El.classList.contains('ntg-dedupe-close-group')).toBe(false);
            rowEl.remove();
            alternativeEl.remove();
        });
        it('lists every window as a row, lists closing tabs under rows, and previews cross-window duplicates when windows are checked', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(windowContainer);
            const active = leaf('a', 'Note-A.md', g1, rootContainer);
            const b1 = leaf('b', 'Note-B.md', g1, rootContainer);
            const b2 = leaf('c', 'Note-B.md', g1, rootContainer);
            const crossDup = leaf('d', 'Note-A.md', g2, windowContainer);
            setup([active, b1, b2, crossDup], active, [active, b1, b2]);

            await plugin.runDedupeTabs();
            expect(modals).toHaveLength(1);
            const rows = modals[0].getSuggestions('').filter((r) => r.kind === 'scope');
            const byId = (id: string) => rows.find((r) => r.id === id || r.id.startsWith(id))!;

            expect(rows.map((r) => r.label)).toEqual(
                expect.arrayContaining(['Across all windows']),
            );
            // The number badge and HERE/MAIN pill name a window, so window rows
            // describe their contents and never repeat "Window N" / "This window".
            for (const r of rows.filter((x) => x.id === 'window' || x.id.startsWith('window:'))) {
                expect(r.label).toMatch(/^\d+ tabs? in \d+ tab groups?$/);
            }
            const currentWindowEl = document.createElement('div');
            modals[0].renderSuggestion(byId('window'), currentWindowEl);
            const identity = currentWindowEl.querySelector('.ntg-window-badge')?.textContent ?? '';
            if (byId('window').winInfo?.isMainWindow) {
                expect(identity).toBe('M');
            } else {
                expect(identity).toMatch(/^\d+$/);
            }
            expect(currentWindowEl.querySelector('.ntg-window-badge')?.classList.contains('ntg-badge-current')).toBe(true);
            expect(currentWindowEl.querySelector('.ntg-badge-current')?.getAttribute('title')).toContain('current window');
            expect(rows.filter((r) => r.isCurrentPosition).map((r) => r.id)).toEqual(['window']);
            const other = rows.find((r) => r.id.startsWith('window:'))!;
            // Unchecked rows list only what checking them would add to the checked window.
            expect(other.detail).toBe('1 to close if checked');
            // one closing tab + one kept tab per row; "all" adds only the cross-window copy.
            expect(byId('window').items!.filter((i) => i.kind === 'close')).toHaveLength(1);
            expect(byId('window').items!.filter((i) => i.kind === 'keep')).toHaveLength(1);
            expect(byId('all').items!.filter((i) => i.kind === 'close')).toHaveLength(1);

            // Checking both windows (not "all") still dedupes across them.
            modals[0].updateSuggestions();
            modals[0].clearSelection();
            for (const r of rows) {
                if (r.id === 'window' || r.id.startsWith('window:')) modals[0].toggleRow(r);
            }
            // The checked rows split the merged action: the cross-window copy is
            // listed under the other window with a pointer to its kept copy in
            // the current window, which is not repeated here.
            const otherEl = modals[0].resultContainerEl.querySelectorAll('.suggestion-item')[rows.indexOf(other)];
            expect(otherEl.querySelector('.ntg-desc-count')?.textContent).toBe('1 of 1 tab to close');
            expect([...otherEl.querySelectorAll('.ntg-scope-item-close .ntg-scope-item-title')].map((e) => e.textContent))
                .toEqual([crossDup.getDisplayText()]);
            expect(otherEl.querySelectorAll('.ntg-scope-item-keep')).toHaveLength(0);
            expect(otherEl.querySelector('.ntg-scope-item-close .ntg-scope-item-kept')?.textContent).toBe(identity);
            expect(otherEl.classList.contains('ntg-grid-row-top')).toBe(true);
            // Unchecking it returns the row to what checking it would add.
            modals[0].toggleRow(other);
            expect(otherEl.querySelector('.ntg-desc-count')?.textContent).toBe('1 to close if checked');
            expect([...otherEl.querySelectorAll('.ntg-scope-item-close .ntg-scope-item-title')].map((e) => e.textContent))
                .toEqual([crossDup.getDisplayText()]);
            modals[0].toggleRow(other);
            modals[0].executeCollection();
            await new Promise((r) => setTimeout(r, 0));
            expect(crossDup.detached).toBe(true);
            expect(active.detached).toBe(false);
            expect([b1.detached, b2.detached].filter(Boolean)).toHaveLength(1);
        });
        it('lists, marks and closes the same tabs, each once, for every check state across windows', async () => {
            // The reported layout: three groups in the main window, one in a pop-out.
            const here = new MockWorkspaceParent(rootContainer);
            const right = new MockWorkspaceParent(rootContainer);
            const below = new MockWorkspaceParent(rootContainer);
            const popout = new MockWorkspaceParent(windowContainer);
            const groups = [here, right, below, popout];
            const astraHere = leaf('a1', 'Astraveo.md', here, rootContainer);
            const copHere1 = leaf('c1', 'GitHub Copilot.md', here, rootContainer);
            const copHere2 = leaf('c2', 'GitHub Copilot.md', here, rootContainer);
            const spaceRight = leaf('s1', 'spacekeys.md', right, rootContainer);
            const aiBelow = leaf('i1', 'AI advice.md', below, rootContainer);
            // A cross-group copy makes "this window" differ from "this tab group".
            const spaceBelow = leaf('s3', 'spacekeys.md', below, rootContainer);
            const astraPop = leaf('a2', 'Astraveo.md', popout, windowContainer);
            const copPop = leaf('c3', 'GitHub Copilot.md', popout, windowContainer);
            const spacePop = leaf('s2', 'spacekeys.md', popout, windowContainer);
            const aiPop = leaf('i2', 'AI advice.md', popout, windowContainer);
            const main = [astraHere, copHere1, copHere2, spaceRight, aiBelow, spaceBelow];
            const all = [...main, astraPop, copPop, spacePop, aiPop];
            const groupEl = new Map(groups.map((g) => {
                const el = document.createElement('div');
                el.className = 'workspace-tabs';
                (g as unknown as { containerEl: HTMLElement }).containerEl = el;
                document.body.appendChild(el);
                return [g, el] as const;
            }));
            const header = new Map(all.map((l) => {
                const el = document.createElement('div');
                groupEl.get(l.parent as unknown as MockWorkspaceParent)!.appendChild(el);
                (l as unknown as { tabHeaderEl: HTMLElement }).tabHeaderEl = el;
                return [l, el] as const;
            }));
            const marked = (cls: string) => new Set(all.filter((l) => header.get(l)!.classList.contains(cls)));
            const rimmed = (cls: string) => new Set(groups.filter((g) => groupEl.get(g)!.classList.contains(cls)));
            const parentsOf = (leaves: Iterable<MockWorkspaceLeaf>) => new Set([...leaves].map((l) => l.parent as unknown as MockWorkspaceParent));
            setup(all, copHere2, main);
            const stripOrder = plugin.spatialLeafOrder((plugin as unknown as {
                buildNavigationModel: (a: null) => Parameters<typeof plugin.spatialLeafOrder>[0];
            }).buildNavigationModel(null));
            const popPositions = [astraPop, copPop, spacePop, aiPop].map((l) => stripOrder.get(asLeaf(l))!);
            expect(popPositions).toEqual([...popPositions].sort((a, b) => a - b));

            // Probe the rows once to learn how many there are.
            await plugin.runDedupeTabs();
            const rowCount = modals[0].getSuggestions('').length;
            expect(modals[0].getSuggestions('').map((r) => (r.kind === 'scope' ? r.id.split(':')[0] : r.kind)))
                .toEqual(['group', 'all', 'window', 'window']);
            modals[0].onClose();

            let statesWithCloses = 0;
            let previewsChecked = 0;
            let executions = 0;
            for (let mask = 0; mask < 1 << rowCount; mask++) {
                modals.length = 0;
                await plugin.runDedupeTabs();
                const modal = modals[0];
                const rows = modal.getSuggestions('').filter((r) => r.kind === 'scope');
                modal.updateSuggestions();
                modal.clearSelection();
                rows.forEach((r, i) => { if (mask & (1 << i)) modal.toggleRow(r); });
                const state = rows.map((r) => `${r.id}:${r.checked ? 'on' : 'off'}`).join(' ');
                const describe = (modal as unknown as {
                    describeScopeRow: (row: typeof rows[number], checked: unknown[]) => { items: ScopeItemLike[] };
                }).describeScopeRow;
                type ScopeItemLike = {
                    kind: 'close' | 'keep'; text: string; suffix?: string; leaf: MockWorkspaceLeaf;
                    keptBy?: MockWorkspaceLeaf; keptIn?: string; keptInTitle?: string; pending?: boolean;
                };
                const itemsOf = (r: typeof rows[number]) => describe(r, modal.getCheckedRows()).items;
                const rowEls = modal.resultContainerEl.querySelectorAll('.suggestion-item');
                const fileOf = (l: MockWorkspaceLeaf) => l.view?.file?.path;
                // Which tabs a row's scope covers.
                const inScope = (r: typeof rows[number], l: MockWorkspaceLeaf) => r.id === 'all'
                    || (r.id === 'group' ? l.parent === (here as unknown)
                        : plugin.getWindowForLeaf(asLeaf(l)) === r.winInfo?.window);

                // Rows from narrowest to widest; ties keep row order.
                const narrowest = [...rows].sort((a, b) => all.filter((l) => inScope(a, l)).length - all.filter((l) => inScope(b, l)).length);
                const checkedCloses: MockWorkspaceLeaf[] = [];
                const checkedKeeps: MockWorkspaceLeaf[] = [];
                const checkedPointers: MockWorkspaceLeaf[] = [];
                const committedRow = new Map<MockWorkspaceLeaf, string>();
                rows.forEach((r, i) => {
                    const items = itemsOf(r);
                    // What the user reads is exactly the row's items, in order.
                    const lineEls = [...rowEls[i].querySelectorAll<HTMLElement>('.ntg-scope-item-close, .ntg-scope-item-keep')];
                    const shown = lineEls.map((e) => [
                        e.classList.contains('ntg-scope-item-close') ? 'close' : 'keep',
                        e.classList.contains('ntg-scope-item-pending') ? 'pending' : 'now',
                        e.title,
                        e.querySelector('.ntg-scope-item-kept')?.textContent ?? '',
                    ].join(' '));
                    expect(shown, state).toEqual(items.slice(0, 6).map((it) => {
                        const name = it.suffix ? `${it.text} ${it.suffix}` : it.text;
                        const title = (it.keptInTitle ? `${name} · kept copy in ${it.keptInTitle}` : name)
                            + (it.pending ? ' · if this row is checked' : '');
                        return [it.kind, it.pending ? 'pending' : 'now', title, it.keptIn ?? ''].join(' ');
                    }));
                    // Only an unchecked row has lines that wait on its checkbox; they follow the lines that happen now.
                    if (r.checked) expect(items.filter((it) => it.pending), state).toEqual([]);
                    // Order never depends on other rows: now, then pending; each in spatial order.
                    const spatial = plugin.spatialLeafOrder((plugin as unknown as {
                        buildNavigationModel: (a: null) => Parameters<typeof plugin.spatialLeafOrder>[0];
                    }).buildNavigationModel(null));
                    const rank = (it: ScopeItemLike) => [Number(Boolean(it.pending)), spatial.get(asLeaf(it.leaf)) ?? Infinity];
                    const ranks = items.map(rank);
                    const byRank = [...ranks].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
                    expect(ranks, state).toEqual(byRank);
                    // No row repeats a tab, and no two lines in a row read the same.
                    expect(new Set(items.map((it) => it.leaf)).size, state).toBe(items.length);
                    expect(new Set(shown).size, state).toBe(shown.length);
                    // A kept copy is only listed beside a close of the same note that happens at the same time.
                    for (const keep of items.filter((it) => it.kind === 'keep')) {
                        expect(items.some((it) => it.kind === 'close' && Boolean(it.pending) === Boolean(keep.pending)
                            && fileOf(it.leaf) === fileOf(keep.leaf)), state).toBe(true);
                    }
                    // Every close shows its kept copy exactly once: listed in the row, or pointed to.
                    for (const close of items.filter((it) => it.kind === 'close')) {
                        const listed = items.some((it) => it.kind === 'keep' && fileOf(it.leaf) === fileOf(close.leaf)
                            && (close.pending || !it.pending));
                        expect(`${listed}/${Boolean(close.keptBy)}/${Boolean(close.keptIn)}`, `${state} ${r.id} ${close.text}`)
                            .toMatch(/^(true\/false\/false|false\/true\/true)$/);
                        if (close.keptBy) {
                            expect(fileOf(close.keptBy), state).toBe(fileOf(close.leaf));
                            expect(close.keptBy, state).not.toBe(close.leaf);
                        }
                    }
                    for (const it of items.filter((x) => !x.pending)) {
                        // A line that happens now is listed once across all rows, under a row that holds it.
                        expect(committedRow.get(it.leaf), `${state} ${r.id} repeats ${it.text}`).toBeUndefined();
                        committedRow.set(it.leaf, r.id);
                        expect(inScope(r, it.leaf), `${state} ${r.id} holds ${it.text}`).toBe(true);
                        if (it.kind === 'close') {
                            // A closing tab is listed under the narrowest row holding it, checked or not.
                            expect(r.id, `${state} ${it.text} narrowest`).toBe(narrowest.find((x) => inScope(x, it.leaf))!.id);
                            checkedCloses.push(it.leaf);
                        } else checkedKeeps.push(it.leaf);
                        if (it.keptBy) checkedPointers.push(it.keptBy);
                    }
                });
                if (checkedCloses.length > 0) statesWithCloses++;
                expect(checkedCloses.filter((l) => checkedKeeps.includes(l)), state).toEqual([]);
                // A line that waits on a checkbox never repeats one that happens now,
                // except to close a tab kept now (checking would change the survivor).
                // Unchecked rows are alternatives, so their pending lines may overlap.
                rows.forEach((r) => {
                    for (const it of itemsOf(r).filter((x) => x.pending)) {
                        expect(checkedCloses.includes(it.leaf), `${state} ${r.id} re-closes ${it.text}`).toBe(false);
                        if (it.kind === 'keep') expect(checkedKeeps.includes(it.leaf), `${state} ${r.id} re-keeps ${it.text}`).toBe(false);
                    }
                });
                // Every window's tabs and groups carry exactly the listed marks:
                // listed keeps plus the copies the closes point to.
                const keepMarks = new Set([...checkedKeeps, ...checkedPointers]);
                expect(checkedCloses.filter((l) => keepMarks.has(l)), state).toEqual([]);
                expect(marked('ntg-dedupe-close'), state).toEqual(new Set(checkedCloses));
                expect(marked('ntg-dedupe-keep'), state).toEqual(keepMarks);
                expect(rimmed('ntg-dedupe-close-group'), state).toEqual(parentsOf(checkedCloses));
                // Every row's count states how many of its own tabs carry the close
                // mark, and how many more its pending lines would close.
                rows.forEach((r, i) => {
                    const own = all.filter((l) => inScope(r, l));
                    const closing = own.filter((l) => checkedCloses.includes(l)).length;
                    const count = rowEls[i].querySelector('.ntg-desc-count')?.textContent ?? '';
                    const stated = /^(\d+) of (\d+) tabs? to close/.exec(count);
                    if (closing > 0) expect([stated?.[1], stated?.[2]], `${state} ${r.id} count "${count}"`).toEqual([`${closing}`, `${own.length}`]);
                    else expect(stated, `${state} ${r.id} count "${count}"`).toBeNull();
                    const added = itemsOf(r).filter((it) => it.pending && it.kind === 'close').length;
                    expect(/(\d+)(?: more)? to close if checked/.exec(count)?.[1] ?? '0', `${state} ${r.id} count "${count}"`).toBe(`${added}`);
                });

                // The keyboard-selected unchecked row previews exactly its pending
                // lines, except tabs and groups that already carry a solid mark.
                rows.forEach((r, i) => {
                    if (r.checked) return;
                    const pending = itemsOf(r).filter((it) => it.pending);
                    modal.setHighlightedIndex(i);
                    previewsChecked++;
                    const solid = new Set([...checkedCloses, ...keepMarks]);
                    const pendingCloses = pending.filter((it) => it.kind === 'close').map((it) => it.leaf);
                    const keepsShown = [
                        ...pending.filter((it) => it.kind === 'keep').map((it) => it.leaf),
                        ...pending.flatMap((it) => (it.keptBy ? [it.keptBy] : [])),
                    ];
                    const fresh = (leaves: MockWorkspaceLeaf[]) => new Set(leaves.filter((l) => !solid.has(l)));
                    expect(marked('ntg-dedupe-close-preview'), `${state} preview ${r.id}`).toEqual(fresh(pendingCloses));
                    expect(marked('ntg-dedupe-keep-preview'), `${state} preview ${r.id}`).toEqual(fresh(keepsShown));
                    const solidRims = parentsOf(checkedCloses);
                    const previewRims = [...parentsOf(pendingCloses)].filter((g) => !solidRims.has(g));
                    expect(rimmed('ntg-dedupe-close-group-preview'), `${state} preview ${r.id}`).toEqual(new Set(previewRims));
                    // Checking the row closes exactly its pending lines, on top of what was already closing.
                    modal.toggleRow(r);
                    expect(marked('ntg-dedupe-close'), `${state} check ${r.id}`).toEqual(new Set([...checkedCloses, ...pendingCloses]));
                    for (const l of keepsShown) {
                        expect(header.get(l)!.classList.contains('ntg-dedupe-keep'), `${state} check ${r.id} keeps ${l.view?.file?.path}`).toBe(true);
                    }
                    modal.toggleRow(r);
                    expect(marked('ntg-dedupe-close'), `${state} uncheck ${r.id}`).toEqual(new Set(checkedCloses));
                });

                // Enter closes exactly the listed tabs.
                const run = vi.spyOn(plugin as unknown as { runDedupe: (...a: unknown[]) => Promise<void> }, 'runDedupe')
                    .mockResolvedValue(undefined);
                modal.executeCollection();
                await new Promise((resolve) => setTimeout(resolve, 0));
                if (checkedCloses.length > 0) {
                    executions++;
                    const leaves = run.mock.calls[0]?.[0] as WorkspaceLeaf[] | undefined;
                    const plan = leaves ? (plugin as unknown as {
                        planDedupe: (l: WorkspaceLeaf[], a: WorkspaceLeaf) => { toRemove: WorkspaceLeaf[] } | null;
                    }).planDedupe(leaves, asLeaf(copHere2)) : null;
                    expect(new Set(plan?.toRemove ?? []), state).toEqual(new Set(checkedCloses));
                }
                run.mockRestore();
                modal.onClose();
            }

            expect(rowCount).toBe(4);
            expect(statesWithCloses).toBeGreaterThan(1 << (rowCount - 1));
            expect(previewsChecked).toBeGreaterThan(0);
            expect(executions).toBe(statesWithCloses);

            // The reported case: with this group and the pop-out checked, the
            // pop-out row lists only its own tabs; each close points to the
            // main-window copy that is kept, which carries the keep mark.
            modals.length = 0;
            await plugin.runDedupeTabs();
            const modal = modals[0];
            const rows = modal.getSuggestions('').filter((r) => r.kind === 'scope');
            modal.updateSuggestions();
            modal.clearSelection();
            for (const r of rows) if (r.id === 'group' || r.id.startsWith('window:')) modal.toggleRow(r);
            const popRow = modal.resultContainerEl.querySelectorAll('.suggestion-item')[rows.findIndex((r) => r.id.startsWith('window:'))];
            expect(popRow.querySelectorAll('.ntg-scope-item-keep').length).toBe(0);
            const pointers = [...popRow.querySelectorAll<HTMLElement>('.ntg-scope-item-close')]
                .map((e) => [e.querySelector('.ntg-scope-item-title')?.textContent, e.querySelector('.ntg-scope-item-kept')?.textContent]);
            const mainId = pointers[0]?.[1];
            expect(mainId).toBeTruthy();
            expect(pointers).toEqual([['Astraveo.md', mainId], ['GitHub Copilot.md', mainId]]);
            expect(header.get(astraHere)!.classList.contains('ntg-dedupe-keep')).toBe(true);
            expect(header.get(copHere2)!.classList.contains('ntg-dedupe-keep')).toBe(true);
            expect(header.get(copHere1)!.classList.contains('ntg-dedupe-close')).toBe(true);
            modal.onClose();
            for (const el of groupEl.values()) el.remove();
        });
        it('shows the previewing picker, not a plain confirmation, when only one action exists but confirmation is on', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(windowContainer);
            const active = leaf('a', 'Note-A.md', g1, rootContainer);
            const other = leaf('b', 'Note-B.md', g1, rootContainer);
            // The only duplicate spans two windows, so only "Across all windows" closes anything.
            const crossDup = leaf('d', 'Note-A.md', g2, windowContainer);
            const keepB = leaf('e', 'Note-C.md', g2, windowContainer);
            setup([active, other, crossDup, keepB], active, [active, other]);
            plugin.settings.confirmDedupeAllWindows = true;

            await plugin.runDedupeTabs();
            expect(modals).toHaveLength(1);
            const rows = modals[0].getSuggestions('').filter((r) => r.kind === 'scope');
            // The close is listed under the narrowest row holding it, the pop-out's
            // own row, while "Across all windows" keeps only the count.
            const closes = rows.flatMap((r) => (r.items ?? []).filter((i) => i.kind === 'close' && !i.pending).map((i) => [r.id.split(':')[0], i.leaf]));
            expect(closes).toEqual([['window', crossDup]]);
            expect(rows.find((r) => r.id === 'all')!.detail).toMatch(/^1 of 4 tabs to close/);
        });
        it('Left/Right walk the window rows in space, and group/all rows enter at the current window', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(windowContainer);
            const active = leaf('a', 'Note-A.md', g1, rootContainer);
            const b1 = leaf('b', 'Note-B.md', g1, rootContainer);
            const b2 = leaf('c', 'Note-B.md', g1, rootContainer);
            const crossDup = leaf('d', 'Note-A.md', g2, windowContainer);
            setup([active, b1, b2, crossDup], active, [active, b1, b2]);

            await plugin.runDedupeTabs();
            const modal = modals[0];
            const rows = modal.getSuggestions('');
            const winRows = rows.filter((r) => r.kind === 'scope' && r.winInfo);
            expect(winRows.length).toBeGreaterThanOrEqual(2);
            const here = winRows.find((r) => r.kind === 'scope' && r.winInfo!.isCurrentWindow)!;
            const there = winRows.find((r) => r !== here)!;
            expect(modal.windowNeighbor(here, 1)).toBe(there);
            expect(modal.windowNeighbor(there, 1)).toBe(here);
            expect(modal.windowNeighbor(rows.find((r) => r.kind === 'scope' && r.id === 'all')!, 1)).toBe(here);
            // The ring (which enables the Left/Right keys on open) is supplied by default.
            expect((modal as any).windowRing).toBeTypeOf('function');
        });
        it('the filter finds rows by note name, window number and here/main, never by count text', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(windowContainer);
            const active = leaf('a', 'Note-A.md', g1, rootContainer);
            const b1 = leaf('b', 'Note-B.md', g1, rootContainer);
            const b2 = leaf('c', 'Note-B.md', g1, rootContainer);
            const crossDup = leaf('d', 'Note-A.md', g2, windowContainer);
            const onlyThere = leaf('e', 'Zebra.md', g2, windowContainer);
            setup([active, b1, b2, crossDup, onlyThere], active, [active, b1, b2]);

            await plugin.runDedupeTabs();
            const modal = modals[0];
            const ids = (q: string) => modal.getSuggestions(q).map((r) => (r.kind === 'scope' ? r.id : r.kind));

            // A note that lives only in the other window is found, and only that window row (and the all-windows scope).
            expect(ids('zebra')).toContain('all');
            expect(ids('zebra').filter((id) => id.startsWith('window:'))).toHaveLength(1);
            expect(ids('zebra')).not.toContain('window');
            // Count text such as "2 tabs in 1 tab group" is not searchable.
            expect(ids('tab groups')).not.toContain('window');
            expect(ids('tab groups').filter((id) => id.startsWith('window:'))).toHaveLength(0);
            // here / main find the current window's row.
            expect(ids('here')).toContain('window');
            // Words in any order.
            expect(ids('b note')).toContain('window');
        });
        it('does nothing but explain when no row is checked, even with a row highlighted', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', g1, rootContainer);
            const dup = leaf('b', 'Note-A.md', g1, rootContainer);
            const x1 = leaf('c', 'Note-X.md', g1, rootContainer);
            const x2 = leaf('d', 'Note-X.md', new MockWorkspaceParent(rootContainer), rootContainer);
            setup([keep, dup, x1, x2], keep);

            await plugin.runDedupeTabs();
            const modal = modals[0];
            modal.clearSelection();
            modal.setHighlightedIndex(0);
            MockNotice.notices = [];
            modal.executeCollection();
            await new Promise((r) => setTimeout(r, 0));

            expect(MockNotice.notices.map((n) => n.message)).toEqual(['Nothing checked to deduplicate.']);
            expect([keep, dup, x1, x2].some((l) => l.detached)).toBe(false);
        });        it('deduplicates the union of all checked scopes', async () => {
            const g1 = new MockWorkspaceParent(rootContainer);
            const g2 = new MockWorkspaceParent(rootContainer);
            const keep = leaf('a', 'Note-A.md', g1, rootContainer);
            const groupDup = leaf('b', 'Note-A.md', g1, rootContainer);
            const x1 = leaf('c', 'Note-X.md', g1, rootContainer);
            const x2 = leaf('d', 'Note-X.md', g2, rootContainer);
            setup([keep, groupDup, x1, x2], keep);

            await plugin.runDedupeTabs();
            modals[0].checkAll();
            modals[0].executeCollection();
            await new Promise((r) => setTimeout(r, 0));

            expect(groupDup.detached).toBe(true);
            expect([x1.detached, x2.detached].filter(Boolean)).toHaveLength(1);
        });
    });
    describe('confirmation modal', () => {
        it('cancelling the modal leaves all tabs intact', async () => {
            const group1 = new MockWorkspaceParent(rootContainer);
            const group2 = new MockWorkspaceParent(rootContainer);
            const active = leaf('a', 'Note-A.md', group1, rootContainer);
            const dup = leaf('b', 'Note-A.md', group2, rootContainer);

            app.workspace.rootLeaves = [active, dup];
            app.workspace.allLeaves = [active, dup];
            app.workspace.setActiveLeaf(active);
            plugin.settings.confirmDedupeAllGroups = true;

            let captured: MockModal | undefined;
            const originalOpen = MockModal.prototype.open;
            MockModal.prototype.open = function (this: MockModal) {
                captured = this;
                return originalOpen.call(this);
            };

            const promise = plugin.dedupeInAllGroups();
            await new Promise((r) => setTimeout(r, 0));
            expect(captured?.modalEl.classList.contains('commons-modal-compact')).toBe(true);
            captured?.cancel();
            await promise;

            MockModal.prototype.open = originalOpen;

            expect(active.detached).toBe(false);
            expect(dup.detached).toBe(false);
        });
    });
});

// Direct access to private helpers.
describe('pickSurvivor', () => {
    it('chooses the active leaf when it is in the set', () => {
        const plugin = createPlugin(new MockApp());
        const container = new MockWorkspaceContainer('root');
        const group = new MockWorkspaceParent(container);
        const active = new MockWorkspaceLeaf('Note-A.md').setId('a').setParent(group).setContainer(container);
        const dup = new MockWorkspaceLeaf('Note-A.md').setId('b').setParent(group).setContainer(container);

        expect(plugin.pickSurvivor([asLeaf(active), asLeaf(dup)], asLeaf(active))).toBe(asLeaf(active));
    });
});

describe('getLeafFileKey', () => {
    it('returns the file path from a FileView-like leaf', () => {
        const plugin = createPlugin(new MockApp());
        const leaf = new MockWorkspaceLeaf('Note-A.md').setId('a');
        expect(plugin.getLeafFileKey(asLeaf(leaf))).toBe('Note-A.md');
    });

    it('returns null for leaves with no file', () => {
        const plugin = createPlugin(new MockApp());
        const leaf = new MockWorkspaceLeaf(null).setId('a');
        leaf.setViewState('graph');
        expect(plugin.getLeafFileKey(asLeaf(leaf))).toBe(null);
    });
});
