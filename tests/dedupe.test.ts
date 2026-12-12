import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuggestModal, type App, type WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin from '../main.ts';
import { CollectTabsModal } from '../src/ui/collect-tabs-modal';
import { DedupeTabsModal, distinguishGroupLabels, type DedupeGroup } from '../src/ui/dedupe-tabs-modal';
import { planDeduplication } from '../src/utils/dedupe';
import {
    MockApp, MockNotice, MockWorkspaceContainer, MockWorkspaceLeaf, MockWorkspaceParent,
} from './mocks/obsidian';
import { getLeafFileKey, resetSessionWindowIndices } from 'commons/workspace';
import { setLastActive } from './helpers/recency';

type TestPlugin = NextTabGroupPlugin & {
    runDedupeTabs(): Promise<void>;
    pickSurvivor(leaves: WorkspaceLeaf[], active: WorkspaceLeaf | null): WorkspaceLeaf;
    planDedupe(leaves: WorkspaceLeaf[], active: WorkspaceLeaf | null): { toRemove: WorkspaceLeaf[]; survivors: WorkspaceLeaf[] } | null;
};
const asLeaf = (leaf: MockWorkspaceLeaf) => leaf as unknown as WorkspaceLeaf;
const pin = (leaf: MockWorkspaceLeaf) => {
    vi.spyOn(leaf, 'getViewState').mockReturnValue({ ...leaf.getViewState(), pinned: true });
    return leaf;
};

describe('deduplication commands and picker', () => {
    it('numbers only duplicate group labels in their display order', () => {
        const groups = [
            { id: 'a', label: 'Current group · showing Same note', leaves: [], current: true },
            { id: 'b', label: 'Right group · showing Same note', leaves: [], current: false },
            { id: 'c', label: 'Right group · showing Same note', leaves: [], current: false },
            { id: 'd', label: 'Left group · showing Other note · 2 tabs', leaves: [], current: false },
        ] satisfies DedupeGroup[];
        expect(distinguishGroupLabels(groups)).toEqual([
            'Current group · showing Same note',
            'Right group · showing Same note (group 1)',
            'Right group · showing Same note (group 2)',
            'Left group · showing Other note · 2 tabs',
        ]);
    });

    let app: MockApp;
    let plugin: TestPlugin;
    let root: MockWorkspaceContainer;
    let pop: MockWorkspaceContainer;
    let modal: DedupeTabsModal | undefined;

    beforeEach(() => {
        resetSessionWindowIndices();
        app = new MockApp();
        root = new MockWorkspaceContainer('root', globalThis.window);
        pop = new MockWorkspaceContainer('window', {} as Window);
        plugin = new NextTabGroupPlugin(app as unknown as App, { dir: '' } as never) as unknown as TestPlugin;
        vi.spyOn(CollectTabsModal.prototype, 'open').mockImplementation(function (this: CollectTabsModal) {
            modal = this as DedupeTabsModal;
        });
        modal = undefined;
        MockNotice.notices = [];
    });

    afterEach(() => {
        modal?.onClose();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    const leaf = (id: string, file: string | null, group: MockWorkspaceParent, container: MockWorkspaceContainer) =>
        new MockWorkspaceLeaf(file).setId(id).setParent(group).setContainer(container);

    function setup(leaves: MockWorkspaceLeaf[], active: MockWorkspaceLeaf) {
        app.workspace.allLeaves = leaves;
        app.workspace.rootLeaves = leaves.filter((l) => plugin.getWindowForLeaf(asLeaf(l)) === root.win);
        app.workspace.setActiveLeaf(active);
    }

    function layout() {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const there = new MockWorkspaceParent(pop);
        const keep = leaf('a', 'Note-A.md', here, root);
        const duplicate = leaf('b', 'Note-A.md', here, root);
        const cross = leaf('c', 'Note-A.md', other, root);
        const remote = leaf('d', 'Note-A.md', there, pop);
        const unique = leaf('u', 'Zebra.md', there, pop);
        const graph = leaf('g', null, here, root);
        setup([keep, duplicate, cross, remote, unique, graph], keep);
        return { keep, duplicate, cross, remote, unique, graph, here, other, there };
    }

    function render() {
        const picker = modal!;
        picker.resultContainerEl.replaceChildren();
        for (const row of picker.getSuggestions(picker.inputEl.value)) {
            picker.renderSuggestion(row, picker.resultContainerEl.createDiv({ cls: 'suggestion-item' }));
        }
        return picker.resultContainerEl;
    }

    it.each([undefined, false])('only marks CLOSE rows, and honors a saved red bar preference of %s', async (saved) => {
        vi.spyOn(plugin, 'loadData').mockResolvedValue(saved === undefined ? {} : { showDedupeCloseBar: saved });
        await plugin.onload();
        try {
            const { duplicate } = layout();
            const header = document.createElement('div');
            Object.assign(duplicate, { tabHeaderEl: header });
            document.body.append(header);
            await plugin.runDedupeTabs();
            modal!.inputEl.value = 'Note-A';
            const results = render();
            modal!.syncTargetHighlight();

            const pills = [...results.querySelectorAll('.ntg-scope-item-action')];
            expect(pills.map((pill) => pill.textContent)).toEqual(['KEEP', 'CLOSE', 'DUPE', 'DUPE']);
            expect(pills.filter((pill) => pill.closest('.ntg-dedupe-close-bar')).map((pill) => pill.textContent))
                .toEqual(saved === false ? [] : ['CLOSE']);
            expect(header.classList.contains('ntg-dedupe-close')).toBe(true);
        } finally {
            plugin.onunload();
        }
    });

    it('runs directly only when every duplicate is in the current group', async () => {
        const group = new MockWorkspaceParent(root);
        const keep = leaf('a', 'A.md', group, root);
        const duplicate = leaf('b', 'A.md', group, root);
        const graph = leaf('g', null, group, root);
        setup([keep, duplicate, graph], keep);
        await plugin.runDedupeTabs();
        expect(modal).toBeUndefined();
        expect(duplicate.detached).toBe(true);
        expect(keep.detached).toBe(false);
        expect(graph.detached).toBe(false);
        expect(MockNotice.notices.at(-1)?.message).toContain('Closed 1 duplicate tab');
    });

    it('does not silently deduplicate another group but starts from All windows when here has nothing to close', async () => {
        const active = leaf('a', 'A.md', new MockWorkspaceParent(root), root);
        const group = new MockWorkspaceParent(pop);
        const first = leaf('b', 'B.md', group, pop);
        const second = leaf('c', 'B.md', group, pop);
        setup([active, first, second], active);
        await plugin.runDedupeTabs();
        expect(modal).toBeInstanceOf(DedupeTabsModal);
        expect([first, second].some((l) => l.detached)).toBe(false);
        expect(modal!.getPlan().toRemove).toHaveLength(1);
        modal!.executeCollection();
        expect([first, second].filter((l) => l.detached)).toHaveLength(1);
    });

    it('always shows the picker when requested and reports no duplicates explicitly', async () => {
        const group = new MockWorkspaceParent(root);
        const keep = leaf('a', 'A.md', group, root);
        const duplicate = leaf('b', 'A.md', group, root);
        setup([keep, duplicate], keep);
        plugin.settings.alwaysShowDedupePicker = true;
        await plugin.runDedupeTabs();
        expect(modal).toBeDefined();
        expect(duplicate.detached).toBe(false);
        setup([keep], keep);
        await plugin.runDedupeTabs();
        expect(MockNotice.notices.at(-1)?.message).toBe('No duplicate tabs to close.');
    });

    it('checks just the current group and supports unchecking a group after checking its window', async () => {
        const { duplicate, cross } = layout();
        await plugin.runDedupeTabs();
        const rows = modal!.getSuggestions('');
        expect(rows.map((row) => row.level)).toEqual(['window', 'group', 'group', 'window']);
        expect(rows.filter((row) => row.checked).map((row) => row.isCurrentPosition)).toEqual([true]);
        expect(rows[0].indeterminate).toBe(true);
        expect(modal!.getPlan().toRemove).toEqual([asLeaf(duplicate)]);
        modal!.toggleRow(rows[0]);
        expect(rows[0].checked).toBe(true);
        expect(modal!.getPlan().toRemove).toContain(asLeaf(cross));
        modal!.toggleRow(rows[2]);
        expect(rows[0].indeterminate).toBe(true);
        expect(rows[2].checked).toBe(false);
        expect(modal!.getPlan().toRemove).not.toContain(asLeaf(cross));
        modal!.executeCollection();
        expect(duplicate.detached).toBe(true);
        expect(cross.detached).toBe(false);
    });

    it('keeps the universe fixed, lists each duplicate once, and expands unchecked groups on demand', async () => {
        const { unique, graph } = layout();
        await plugin.runDedupeTabs();
        const rows = modal!.getSuggestions('');
        const results = render();
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(2);
        const buttons = [...results.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand')];
        buttons.filter((button) => button.getAttribute('aria-expanded') === 'false').forEach((button) => button.click());
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(4);
        expect(results.querySelectorAll('[data-state=close]')).toHaveLength(1);
        expect(results.querySelectorAll('[data-state=could-close]')).toHaveLength(2);
        expect(results.querySelectorAll('[data-state=keep]')).toHaveLength(1);
        expect(results.querySelectorAll('.ntg-scope-item input')).toHaveLength(0);
        expect(results.textContent).not.toContain(unique.getDisplayText());
        expect(results.querySelectorAll('.ntg-scope-item-title')).not.toContain(graph.getDisplayText());
        modal!.setPreset('all');
        expect(modal!.getSuggestions('')).toEqual(rows);
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(4);
    });

    it('marks modal survivors KEEP only for notes with an actual close, including after changing scope', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const isolated = leaf('a', 'A.md', here, root);
        const elsewhere = leaf('b', 'A.md', other, root);
        const kept = leaf('c', 'B.md', here, root);
        const closed = leaf('d', 'B.md', here, root);
        const header = document.createElement('div');
        Object.assign(isolated, { tabHeaderEl: header });
        document.body.append(header);
        setup([isolated, elsewhere, kept, closed], isolated);
        await plugin.runDedupeTabs();
        const results = render();
        const rowFor = (title: string) => [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')]
            .find((row) => row.title === title)!;
        modal!.syncTargetHighlight();
        expect(rowFor(isolated.getDisplayText()).querySelector('.ntg-scope-item-action')?.textContent).toBe('DUPE');
        expect(rowFor(isolated.getDisplayText()).classList.contains('ntg-dedupe-stays')).toBe(true);
        expect(header.classList.contains('ntg-dedupe-keep')).toBe(false);
        expect([...results.querySelectorAll<HTMLElement>('[data-state=keep]')]
            .find((row) => row.title === kept.getDisplayText())?.querySelector('.ntg-scope-item-action')?.textContent).toBe('KEEP');
        expect(results.querySelectorAll('[data-state=close] .ntg-scope-item-action')).toHaveLength(1);
        modal!.setPreset('all');
        expect(rowFor(isolated.getDisplayText()).querySelector('.ntg-scope-item-action')?.textContent).toBe('KEEP');
        expect(header.classList.contains('ntg-dedupe-keep')).toBe(true);
    });

    it('shows each immediate action count independently of the checked selection', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const current = leaf('a', 'A.md', here, root);
        const duplicate = leaf('b', 'A.md', other, root);
        setup([current, duplicate], current);
        await plugin.runDedupeTabs();
        modal!.onOpen();
        const counts = () => [...modal!.modalEl.querySelectorAll('.ntg-dedupe-method-count')]
            .filter((el) => el.closest('[data-scope]')?.getAttribute('data-scope') !== 'custom')
            .map((el) => el.textContent);
        // Nothing closes in this group, so the picker starts on the narrowest scope that does.
        expect(modal!.getPreset()).toBe('window');
        expect(counts()).toEqual(['0', '1', '1']);
        expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent).toContain('Will close 1 tab');
        const empty = modal!.modalEl.querySelector('[data-scope=group]')!;
        expect(empty.classList.contains('is-empty')).toBe(true);
        expect(empty.getAttribute('aria-label')).toBe('Current group: close 0 tabs');
        const actionable = () => [...modal!.modalEl.querySelectorAll('[data-scope].is-actionable')]
            .map((el) => el.getAttribute('data-scope'));
        expect(actionable()).toEqual(['window']);
        modal!.setPreset('group');
        expect(actionable()).toEqual([]);
        const results = render();
        expect(results.querySelector('.ntg-scope-item-action')?.textContent).toBe('DUPE');
        expect(counts()).toEqual(['0', '1', '1']);
        expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent).toContain('Will close 0 tabs');
    });

    it('puts scope actions under the title and uses an icon-only disclosure and muted counts', async () => {
        layout();
        await plugin.runDedupeTabs();
        modal!.onOpen();
        const children = [...modal!.modalEl.querySelectorAll('.ntg-picker-header, .ntg-dedupe-methods, .prompt-input-container')]
            .map((el) => el.className.split(' ')[0]);
        expect(children.indexOf('ntg-dedupe-methods')).toBeGreaterThan(children.indexOf('ntg-picker-header'));
        if (children.includes('prompt-input-container')) {
            expect(children.indexOf('ntg-dedupe-methods')).toBeLessThan(children.indexOf('prompt-input-container'));
        }
        const results = render();
        const toggle = results.querySelector<HTMLButtonElement>('.ntg-dedupe-expand')!;
        expect(toggle.textContent).toBe('');
        expect(toggle.getAttribute('aria-label')).toMatch(/duplicate tab/);
        const hiddenCounts = () => [...results.querySelectorAll('.ntg-dedupe-hidden-count')]
            .map((count) => count.textContent);
        expect(hiddenCounts()).toEqual(['1 duplicate tab', '1 duplicate tab']);
        toggle.click();
        expect(hiddenCounts()).toEqual(['1 duplicate tab', '1 duplicate tab', '1 duplicate tab']);
        expect(results.querySelectorAll('.ntg-scope-item-keep .ntg-scope-item-action')).toHaveLength(1);
        results.querySelector<HTMLButtonElement>('.ntg-dedupe-expand')!.click();
        expect(hiddenCounts()).toEqual(['1 duplicate tab', '1 duplicate tab']);
        for (const heading of results.querySelectorAll('.ntg-scope-heading .ntg-desc-primary')) {
            expect(heading.textContent).not.toMatch(/\d+ tabs? in|· \d+ tabs?$/);
        }
        const unselected = () => [...results.querySelectorAll('.ntg-grid-row')]
            .map((row) => row.classList.contains('ntg-dedupe-unselected'));
        expect(unselected()).toEqual([false, false, true, true]);
        modal!.setPreset('all');
        expect(unselected()).toEqual([false, false, false, false]);
    });

    it('one click still toggles once after repeated re-renders; tab and disclosure clicks do not toggle checks', async () => {
        layout();
        await plugin.runDedupeTabs();
        document.body.append(modal!.modalEl);
        const results = render();
        for (let i = 0; i < 3; i++) modal!.setPreset('group');
        const row = modal!.getSuggestions('')[1];
        const outer = results.querySelectorAll<HTMLElement>('.suggestion-item')[1];
        outer.querySelector<HTMLElement>('.ntg-scope-item')!.click();
        expect(row.checked).toBe(true);
        outer.querySelector<HTMLButtonElement>('.ntg-dedupe-expand')!.click();
        expect(row.checked).toBe(true);
        outer.querySelector<HTMLElement>('.ntg-scope-heading')!.click();
        expect(row.checked).toBe(false);
        expect(modal!.getHighlightedItem()).toBe(row);
        expect(document.activeElement).toBe(modal!.inputEl);
    });

    it('never closes pinned copies and prefers every pin over the active tab', () => {
        const here = new MockWorkspaceParent(root);
        const there = new MockWorkspaceParent(pop);
        const active = leaf('a', 'A.md', here, root);
        const firstPin = pin(leaf('b', 'A.md', there, pop));
        const secondPin = pin(leaf('c', 'A.md', here, root));
        const plan = plugin.planDedupe([active, firstPin, secondPin].map(asLeaf), asLeaf(active))!;
        expect(plan.toRemove).toEqual([asLeaf(active)]);
        expect(new Set(plan.survivors)).toEqual(new Set([firstPin, secondPin].map(asLeaf)));
    });

    it('keeps the active pop-out first, regardless of pinned survivor location, and shows every window', async () => {
        const { keep, remote } = layout();
        pin(keep);
        const unusedWindow = new MockWorkspaceContainer('window', {} as Window);
        const unique = leaf('unused', 'Unique.md', new MockWorkspaceParent(unusedWindow), unusedWindow);
        app.workspace.allLeaves.push(unique);
        app.workspace.setActiveLeaf(remote);
        vi.stubGlobal('activeWindow', pop.win);
        await plugin.runDedupeTabs();
        const windows = modal!.getSuggestions('').filter((row) => row.level === 'window');
        expect(windows).toHaveLength(3);
        expect(windows[0].windowInfo.window).toBe(pop.win);
        expect(windows[0].isCurrentPosition).toBe(true);
        expect(windows[2].disabled).toBe(true);
    });

    it('preserves excluded pins, shows pin symbols and includes all kept pins in the footer', async () => {
        const active = leaf('a', 'A.md', new MockWorkspaceParent(root), root);
        const pins = new MockWorkspaceParent(pop);
        const p1 = pin(leaf('b', 'A.md', pins, pop));
        const p2 = pin(leaf('c', 'A.md', pins, pop));
        setup([active, p1, p2], active);
        await plugin.runDedupeTabs();
        expect(modal!.getPlan().toRemove).toEqual([asLeaf(active)]);
        expect(modal!.getPlan().pinnedCount).toBe(2);
        const results = render();
        const pinRow = modal!.getSuggestions('')[1];
        expect(pinRow.disabled).toBe(true);
        results.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand')[1].click();
        expect(results.querySelectorAll('.ntg-dedupe-pin')).toHaveLength(2);
        expect(results.querySelectorAll('[data-state=keep]')).toHaveLength(2);
        modal!.onOpen();
        expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent).toContain('2 pinned tabs kept');
        modal!.executeCollection();
        expect(active.detached).toBe(true);
        expect(p1.detached || p2.detached).toBe(false);
    });

    it('all-pinned duplicates remain visible but have no deletion action', async () => {
        const a = pin(leaf('a', 'A.md', new MockWorkspaceParent(root), root));
        const b = pin(leaf('b', 'A.md', new MockWorkspaceParent(pop), pop));
        setup([a, b], a);
        await plugin.runDedupeTabs();
        expect(modal!.getPlan().pinnedCount).toBe(2);
        expect(modal!.getPlan().toRemove).toEqual([]);
        modal!.inputEl.value = 'A';
        const results = render();
        expect(results.querySelectorAll('.ntg-dedupe-pin')).toHaveLength(2);
        expect([...results.querySelectorAll('.ntg-scope-item-action')].map((el) => el.textContent))
            .toEqual(['DUPE', 'DUPE']);
        modal!.checkAll();
        expect(modal!.hasAnyChecked()).toBe(false);
        modal!.executeCollection();
        expect(a.detached || b.detached).toBe(false);
        expect(MockNotice.notices.at(-1)?.message).toBe('Nothing checked to deduplicate.');
    });

    it('rechecks pins and attachment before execution', async () => {
        const { keep, duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        document.body.append(modal!.modalEl);
        modal!.onOpen();
        modal!.checkAll();
        pin(duplicate);
        remote.detach();
        modal!.executeCollection();
        expect(duplicate.detached).toBe(false);
        expect(keep.detached || cross.detached).toBe(false);
        expect(summary(modal!)).toContain('Tabs changed. Preview updated');
        modal!.executeCollection();
        expect(cross.detached).toBe(true);
    });

    it('reports a detach failure and leaves the remaining tabs open', async () => {
        const { duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        modal!.checkAll();
        vi.spyOn(duplicate, 'detach').mockImplementation(() => { throw new Error('test detach failure'); });
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        modal!.executeCollection();
        expect(cross.detached || remote.detached).toBe(false);
        expect(error).toHaveBeenCalledWith(
            'Next Tab Group: deduplication could not close a tab', expect.any(Error));
        expect(MockNotice.notices.at(-1)?.message).toContain('Deduplication stopped');
    });

    it('marks exactly the displayed outcomes, independently of hover and cursor, and clears marks on close', async () => {
        const { keep, duplicate, cross, remote, here, other, there } = layout();
        const groups = [here, other, there].map((group) => {
            const el = document.createElement('div');
            Object.assign(group, { containerEl: el });
            document.body.append(el);
            return el;
        });
        const headers = [keep, duplicate, cross, remote].map((l) => {
            const el = document.createElement('div');
            Object.assign(l, { tabHeaderEl: el });
            document.body.append(el);
            return el;
        });
        await plugin.runDedupeTabs();
        modal!.syncTargetHighlight();
        expect(headers.map((el) => el.className)).toEqual([
            'ntg-dedupe-keep', 'ntg-dedupe-close', 'ntg-dedupe-close-preview', 'ntg-dedupe-close-preview',
        ]);
        modal!.setHighlightedIndex(3);
        modal!.setHoveredRow(modal!.getSuggestions('')[2]);
        expect(modal!.getPlan().toRemove).toEqual([asLeaf(duplicate)]);
        modal!.checkAll();
        expect(headers.slice(1).every((el) => el.classList.contains('ntg-dedupe-close'))).toBe(true);
        expect(groups.every((el) => el.classList.contains('ntg-dedupe-close-group'))).toBe(true);
        modal!.onClose();
        expect([...headers, ...groups].every((el) => el.className === '')).toBe(true);
    });

    it('searches recognizable titles and identities additively, but never derived counts', async () => {
        layout();
        await plugin.runDedupeTabs();
        const baseline = modal!.getSuggestions('');
        for (const query of ['zebra', 'here', 'tab groups', 'a note']) {
            expect(modal!.getSuggestions(query)).toEqual(baseline);
        }
        modal!.inputEl.value = 'tab groups';
        expect(render().querySelectorAll('.ntg-dedupe-search-hit')).toHaveLength(0);
        modal!.inputEl.value = 'a note';
        expect(render().querySelectorAll('.ntg-dedupe-search-hit[data-state]')).toHaveLength(4);
        modal!.inputEl.value = '';
        const windows = modal!.getSuggestions('').filter((row) => row.level === 'window');
        expect(modal!.windowNeighbor(windows[0], 1)).toBe(windows[1]);
        modal!.clearSelection();
        modal!.setHighlightedIndex(0);
        modal!.executeCollection();
        expect(MockNotice.notices.at(-1)?.message).toBe('Nothing checked to deduplicate.');
    });

    it('search reveals collapsed duplicates without repeating their matching titles', async () => {
        layout();
        await plugin.runDedupeTabs();
        modal!.inputEl.value = 'note-a';
        const results = render();
        expect(results.querySelectorAll('.ntg-scope-item-title')).toHaveLength(4);
        expect(results.querySelectorAll('.ntg-scope-item-match')).toHaveLength(0);
    });

    it('preserves baseline groups and files while search adds matches', async () => {
        layout();
        await plugin.runDedupeTabs();
        let results = render();
        results.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand')[1].click();
        const baselineRows = modal!.getSuggestions('').map((row) => row.id);
        const baselineFiles = [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')].map((row) => row.title);
        const before = modal!.getPlan().toRemove.slice();
        for (const query of ['zebra', 'no matching title']) {
            modal!.inputEl.value = query;
            results = render();
            expect(modal!.getSuggestions(query).map((row) => row.id)).toEqual(baselineRows);
            expect([...results.querySelectorAll<HTMLElement>('.ntg-scope-item')].map((row) => row.title))
                .toEqual(expect.arrayContaining(baselineFiles));
            expect(results.querySelectorAll('.ntg-dedupe-search-hit')).toHaveLength(query === 'zebra' ? 1 : 0);
            expect(modal!.getPlan().toRemove).toEqual(before);
        }
        modal!.inputEl.value = '';
        results = render();
        expect([...results.querySelectorAll<HTMLElement>('.ntg-scope-item')].map((row) => row.title)).toEqual(baselineFiles);
    });

    it('preserves inline baseline files when search adds a previously hidden group', async () => {
        const here = new MockWorkspaceParent(root);
        const hidden = new MockWorkspaceParent(root);
        const current = leaf('a', 'Alpha.md', here, root);
        const copy = leaf('b', 'Alpha.md', here, root);
        const match = leaf('c', 'Needle.md', hidden, root);
        setup([current, copy, match], current);
        plugin.settings.alwaysShowDedupePicker = true;
        await plugin.runDedupeTabs();
        const baseline = modal!.getSuggestions('');
        expect(baseline.map((row) => row.level)).toEqual(['window']);
        modal!.inputEl.value = 'needle';
        const results = render();
        const windowRow = results.querySelector('.suggestion-item')!;
        expect([...windowRow.querySelectorAll<HTMLElement>('.ntg-scope-item')].map((row) => row.title))
            .toEqual([current.getDisplayText(), copy.getDisplayText()]);
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(3);
        expect(modal!.getSuggestions('needle')[0]).toBe(baseline[0]);
        expect(modal!.getSuggestions('needle')[1].groups[0].leaves).toContain(asLeaf(match));
        modal!.inputEl.value = '';
        expect(modal!.getSuggestions('')).toEqual(baseline);
    });

    it.each([false, true])('keeps modal pills and workspace tab marks in agreement for every scope (pinned survivor: %s)', async (pinned) => {
        const { keep, duplicate, cross, remote, unique } = layout();
        vi.spyOn(unique, 'getDisplayText').mockReturnValue('Note-A unique');
        if (pinned) pin(remote);
        const tabs = [keep, duplicate, cross, remote, unique];
        const headers = tabs.map((tab) => {
            const el = document.createElement('div');
            Object.assign(tab, { tabHeaderEl: el });
            document.body.append(el);
            return el;
        });
        await plugin.runDedupeTabs();
        modal!.onOpen();
        const scopeRows = modal!.getSuggestions('').filter((row) => row.level === 'group' || row.windowInfo.window === pop.win);
        expect(scopeRows).toHaveLength(3);
        for (let mask = 0; mask < 8; mask++) {
            modal!.clearSelection();
            scopeRows.forEach((row, i) => { if (mask & (1 << i)) modal!.toggleRow(row); });
            let plan = modal!.getPlan();
            let results = render();
            // A closing file's kept copies must be shown even in a collapsed, unchecked group.
            const kept = plan.survivors.filter((tab) =>
                plan.toRemove.some((closing) => getLeafFileKey(closing) === getLeafFileKey(tab)));
            expect(results.querySelectorAll('.ntg-scope-item-keep .ntg-scope-item-action')).toHaveLength(kept.length);
            for (const button of results.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand[aria-expanded=false]')) button.click();
            modal!.syncTargetHighlight();
            const assertAgreement = () => {
                plan = modal!.getPlan();
                const kept = plan.survivors.filter((tab) =>
                    plan.toRemove.some((closing) => getLeafFileKey(closing) === getLeafFileKey(tab)));
                const rows = [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')];
                expect(rows).toHaveLength(modal!.inputEl.value ? 5 : 4);
                expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent)
                    .toContain(`Will close ${plan.toRemove.length} tab`);
                for (const [i, tab] of tabs.entries()) {
                    const row = rows[i];
                    const closes = plan.toRemove.includes(asLeaf(tab));
                    const keeps = kept.includes(asLeaf(tab));
                    const duplicate = plan.states.has(asLeaf(tab));
                    const expected = closes ? 'ntg-dedupe-close' : keeps ? 'ntg-dedupe-keep'
                        : duplicate ? 'ntg-dedupe-close-preview' : '';
                    expect(headers[i].className, `scope ${mask}: ${tab.id} workspace mark`).toBe(expected);
                    if (!duplicate) {
                        expect(row?.querySelector('.ntg-scope-item-action')?.textContent)
                            .toBe(modal!.inputEl.value ? 'ONLY' : undefined);
                        continue;
                    }
                    expect(row.dataset.state).toBe(plan.states.get(asLeaf(tab)));
                    const pill = row.querySelector<HTMLElement>('.ntg-scope-item-action')!;
                    expect(pill.textContent, `scope ${mask}: ${tab.id} pill`).toBe(keeps ? 'KEEP' : closes ? 'CLOSE' : 'DUPE');
                    expect(row.classList.contains('ntg-scope-item-keep')).toBe(keeps);
                    expect(row.classList.contains('ntg-dedupe-stays')).toBe(!closes && !keeps);
                }
            };
            assertAgreement();
            modal!.inputEl.value = 'note-a';
            results = render();
            assertAgreement();
            // Click the rendered choices and inspect their live output without a test-side re-render.
            for (const scope of scopeRows.filter((row) => !row.disabled)) {
                const index = modal!.getSuggestions(modal!.inputEl.value).indexOf(scope);
                results.querySelectorAll<HTMLElement>('.ntg-grid-row')[index].click();
                assertAgreement();
            }
            modal!.setPreset('all');
            assertAgreement();
            modal!.setPreset('group');
            assertAgreement();
            modal!.clearSelection();
            assertAgreement();
            const beforeHover = modal!.getPlan().toRemove.slice();
            modal!.setHighlightedIndex(0);
            modal!.setHoveredRow(scopeRows[1]);
            assertAgreement();
            expect(modal!.getPlan().toRemove).toEqual(beforeHover);
            modal!.inputEl.value = '';
        }
    });

    it('shows unique search matches in their own previously hidden group', async () => {
        const { keep } = layout();
        const hidden = new MockWorkspaceParent(root);
        const found = leaf('needle', 'Needle.md', hidden, root);
        const other = leaf('other', 'Other.md', hidden, root);
        app.workspace.allLeaves.push(found, other);
        app.workspace.rootLeaves.push(found, other);
        app.workspace.setActiveLeaf(keep);
        await plugin.runDedupeTabs();
        const initial = modal!.getSuggestions('').map((row) => row.id);
        const before = modal!.getPlan().toRemove.slice();
        modal!.inputEl.value = 'needle';
        const rows = modal!.getSuggestions('needle');
        expect(rows.some((row) => row.level === 'group' && row.groups[0].leaves.includes(asLeaf(found)))).toBe(true);
        const results = render();
        const hit = [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')]
            .find((el) => el.title === found.getDisplayText())!;
        expect(hit.querySelector('.ntg-scope-item-action')?.textContent).toBe('ONLY');
        expect(hit.querySelector('.suggestion-highlight')?.textContent).toBe('Needle');
        expect([...results.querySelectorAll<HTMLElement>('.ntg-scope-item')]
            .some((el) => el.title === other.getDisplayText())).toBe(false);
        expect(results.querySelector('.ntg-match-items')).toBeNull();
        expect(modal!.getPlan().toRemove).toEqual(before);
        modal!.inputEl.value = '';
        expect(modal!.getSuggestions('').map((row) => row.id)).toEqual(initial);
    });

    it('marks each matching duplicate title while preserving its existing action', async () => {
        layout();
        await plugin.runDedupeTabs();
        modal!.inputEl.value = 'note-a';
        const results = render();
        const hits = [...results.querySelectorAll<HTMLElement>('.ntg-dedupe-search-hit')];
        expect(hits).toHaveLength(4);
        expect(hits.every((el) => el.querySelector('.suggestion-highlight'))).toBe(true);
        expect(hits.map((el) => el.querySelector('.ntg-scope-item-action')?.textContent))
            .toEqual(['KEEP', 'CLOSE', 'DUPE', 'DUPE']);
        expect(hits.filter((el) => el.dataset.state === 'close')).toHaveLength(1);
        expect(hits.filter((el) => el.classList.contains('ntg-dedupe-stays'))).toHaveLength(2);
    });

    it('labels actual closes and surviving duplicates by the checked outcome', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const current = leaf('a', 'Morris.md', here, root);
        const duplicate = leaf('b', 'Morris.md', other, root);
        const unique = leaf('c', 'Morris unique.md', other, root);
        setup([current, duplicate, unique], current);
        await plugin.runDedupeTabs();
        modal!.setPreset('group');
        modal!.inputEl.value = 'morris';
        const results = render();
        expect(modal!.getPlan().toRemove).toHaveLength(0);
        for (const state of ['keep', 'could-close']) {
            const row = results.querySelector<HTMLElement>(`[data-state="${state}"]`)!;
            const pill = row.querySelector<HTMLElement>('.ntg-scope-item-action')!;
            expect(pill.textContent).toBe('DUPE');
            expect(row.classList.contains('ntg-dedupe-stays')).toBe(true);
            expect(pill.getAttribute('role')).toBe('img');
            expect(pill.getAttribute('aria-label')).toContain('will stay open');
        }
        const uniqueRow = [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')]
            .find((row) => row.title === unique.getDisplayText())!;
        expect(uniqueRow.querySelector('.ntg-scope-item-action')?.textContent).toBe('ONLY');
        modal!.setPreset('all');
        const closing = results.querySelector<HTMLElement>('[data-state=close]')!;
        expect(closing.querySelector('.ntg-scope-item-action')?.textContent).toBe('CLOSE');
        expect(closing.classList.contains('ntg-dedupe-stays')).toBe(false);
        expect(closing.querySelector('.ntg-scope-item-action')?.getAttribute('aria-label')).toContain('will close');
        expect(results.querySelector('[data-state=keep] .ntg-scope-item-action')?.textContent).toBe('KEEP');
        expect(results.querySelector('[data-state=keep]')?.classList.contains('ntg-scope-item-keep')).toBe(true);
        expect(results.querySelector('[data-state=keep]')?.classList.contains('ntg-dedupe-stays')).toBe(false);
        expect(modal!.getPlan().toRemove).toEqual([asLeaf(duplicate)]);
    });

    it('reveals only matching tabs in a collapsed group until its disclosure is opened', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const active = leaf('a', 'Alpha.md', here, root);
        const beta = leaf('b', 'Beta.md', here, root);
        const alphaOther = leaf('c', 'Alpha.md', other, root);
        const betaOther = leaf('d', 'Beta.md', other, root);
        const needle = leaf('e', 'Needle.md', other, root);
        setup([active, beta, alphaOther, betaOther, needle], active);
        await plugin.runDedupeTabs();
        modal!.setPreset('group');
        const before = modal!.selectedLeaves();
        modal!.inputEl.value = 'needle';
        const results = render();
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(3);
        expect(results.querySelector('.ntg-dedupe-hidden-count')?.textContent).toBe('2 duplicate tabs');
        results.querySelector<HTMLButtonElement>('.ntg-dedupe-expand[aria-expanded=false]')!.click();
        expect(results.querySelectorAll('.ntg-scope-item')).toHaveLength(5);
        expect(results.querySelectorAll('.ntg-dedupe-search-hit')).toHaveLength(1);
        expect(modal!.selectedLeaves()).toEqual(before);
    });

    it('labels matching non-file views without treating them as unique files', async () => {
        const { graph } = layout();
        await plugin.runDedupeTabs();
        modal!.inputEl.value = 'untitled';
        const results = render();
        const hit = [...results.querySelectorAll<HTMLElement>('.ntg-scope-item')]
            .find((el) => el.title === graph.getDisplayText());
        expect(hit?.querySelector('.ntg-scope-item-action')?.textContent).toBe('NON-FILE');
        expect(hit?.querySelector('.suggestion-highlight')?.textContent).toBe('Untitled');
    });

    it('distinguishes identical display titles belonging to different files', async () => {
        const here = new MockWorkspaceParent(root);
        const hidden = new MockWorkspaceParent(root);
        const first = leaf('a', 'one.md', here, root);
        const second = leaf('b', 'one.md', here, root);
        const unique = leaf('c', 'two.md', hidden, root);
        for (const tab of [first, second, unique]) vi.spyOn(tab, 'getDisplayText').mockReturnValue('Shared title');
        setup([first, second, unique], first);
        plugin.settings.alwaysShowDedupePicker = true;
        await plugin.runDedupeTabs();
        const initial = modal!.getSuggestions('');
        expect(initial.map((row) => row.level)).toEqual(['window']);
        expect(initial[0].isCurrentPosition).toBe(true);
        modal!.inputEl.value = 'shared';
        const results = render();
        const pills = [...results.querySelectorAll('.ntg-scope-item-action')].map((el) => el.textContent);
        expect(pills.sort()).toEqual(['CLOSE', 'KEEP', 'ONLY']);
        expect(results.querySelectorAll('.ntg-dedupe-search-hit')).toHaveLength(3);
        modal!.inputEl.value = '';
        expect(modal!.getSuggestions('')).toEqual(initial);
    });

    it('shows all-pinned duplicates in the current group rather than taking the direct-run shortcut', async () => {
        const group = new MockWorkspaceParent(root);
        const a = pin(leaf('a', 'A.md', group, root));
        const b = pin(leaf('b', 'A.md', group, root));
        setup([a, b], a);
        await plugin.runDedupeTabs();
        expect(modal).toBeDefined();
        expect(modal!.getPlan().pinnedCount).toBe(2);
        expect(modal!.getPlan().toRemove).toEqual([]);
    });

    function scopeButton(picker: DedupeTabsModal, scope: string): HTMLButtonElement {
        return picker.modalEl.querySelector<HTMLButtonElement>(`[data-scope=${scope}]`)!;
    }

    // jsdom does not synthesize the native click that Enter/Space give a focused button.
    function press(button: HTMLButtonElement, key: 'Enter' | ' ') {
        button.focus();
        button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        button.click();
    }

    function tab(shiftKey = false) {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Tab', shiftKey, bubbles: true, cancelable: true,
        }));
    }

    function summary(picker: DedupeTabsModal) {
        return picker.modalEl.querySelector('.ntg-picker-summary')?.textContent ?? '';
    }

    it('opens on the narrowest closing scope; Tab widens and Shift+Tab narrows with a live preview', async () => {
        const { keep, duplicate, cross, remote } = layout();
        vi.mocked(CollectTabsModal.prototype.open).mockRestore();
        const realOpen = CollectTabsModal.prototype.open;
        vi.spyOn(CollectTabsModal.prototype, 'open').mockImplementation(function (this: CollectTabsModal) {
            modal = this as DedupeTabsModal;
            realOpen.call(this);
        });
        const baseOpen = SuggestModal.prototype.open;
        // Model the host assigning focus before the picker's open() finishes.
        vi.spyOn(SuggestModal.prototype, 'open').mockImplementation(function (this: SuggestModal<unknown>) {
            baseOpen.call(this);
            this.inputEl.focus();
        });
        await plugin.runDedupeTabs();
        const opened = modal!;
        const [group, win, all] = (['group', 'window', 'all'] as const).map((scope) => scopeButton(opened, scope));
        const expectScope = (button: HTMLButtonElement, scope: string, closes: number) => {
            expect(document.activeElement).toBe(button);
            expect(opened.getPreset()).toBe(scope);
            expect(opened.getPlan().toRemove).toHaveLength(closes);
            expect(summary(opened)).toContain(`Will close ${closes} tab`);
            expect([group, win, all].map((b) => b.getAttribute('aria-checked')))
                .toEqual([group, win, all].map((b) => String(b === button)));
        };
        expect(group.parentElement?.getAttribute('role')).toBe('radiogroup');
        expectScope(group, 'group', 1);
        tab();
        expectScope(win, 'window', 2);
        tab();
        expectScope(all, 'all', 3);
        tab();
        expect(document.activeElement).toBe(opened.inputEl);
        expect(opened.getPreset()).toBe('all');
        tab(true);
        expectScope(all, 'all', 3);
        tab(true);
        expectScope(win, 'window', 2);
        tab(true);
        expectScope(group, 'group', 1);
        expect([keep, duplicate, cross, remote].some((leaf) => leaf.detached)).toBe(false);
        const enter = opened.scope.registrations.find((entry) => entry.key === 'Enter');
        expect(enter?.func(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })), 'focused segment gets native Enter').toBe(true);
        press(group, 'Enter');
        expect(duplicate.detached).toBe(true);
        expect(cross.detached || remote.detached || keep.detached).toBe(false);
    });

    it('keeps equivalent scopes in Tab order and explains a zero-close selection', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const current = leaf('a', 'A.md', here, root);
        const duplicate = leaf('b', 'A.md', other, root);
        setup([current, duplicate], current);
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();

        const group = scopeButton(picker, 'group');
        const window = scopeButton(picker, 'window');
        const all = scopeButton(picker, 'all');
        expect(picker.getPreset()).toBe('window');
        window.focus();
        tab();
        expect(document.activeElement).toBe(all);
        expect(all.textContent).toContain('= same');
        tab();
        expect(document.activeElement).toBe(picker.inputEl);

        group.click();
        expect(picker.getPlan().toRemove).toHaveLength(0);
        expect(picker.collectBtn?.disabled).toBe(true);
        expect(summary(picker)).toContain('No tabs will close in this selection');
        picker.executeCollection();
        expect(MockNotice.notices).toHaveLength(0);
        expect(current.detached || duplicate.detached).toBe(false);
    });

    it('creates a persistent Custom stop for hand-checked selections and restores it', async () => {
        const { duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.clearSelection();
        const selectedGroup = (leaf: MockWorkspaceLeaf, level: 'group' | 'window') =>
            picker.getSuggestions('').find((row) => row.level === level
                && row.groups.some((group) => group.leaves.includes(asLeaf(leaf))));
        const currentGroup = selectedGroup(duplicate, 'group');
        const remoteWindow = selectedGroup(remote, 'window');
        expect(currentGroup).toBeDefined();
        expect(remoteWindow).toBeDefined();
        picker.toggleRow(currentGroup!);
        picker.toggleRow(remoteWindow!);
        const custom = picker.modalEl.querySelector<HTMLButtonElement>('[data-scope=custom]');
        expect(custom).toBeDefined();
        expect(custom?.getAttribute('aria-checked')).toBe('true');
        const checkedBefore = picker.selectedLeaves();
        const closingBefore = picker.getPlan().toRemove.slice();
        expect(closingBefore.length).toBeGreaterThan(0);

        picker.setPreset('all');
        expect(custom?.hidden).toBe(false);
        expect(picker.selectedLeaves()).not.toEqual(checkedBefore);
        picker.inputEl.focus();
        tab(true);
        expect(document.activeElement).toBe(custom);
        expect(picker.getPreset()).toBe('custom');
        expect(picker.selectedLeaves()).toEqual(checkedBefore);

        picker.setPreset('all');
        const otherGroup = selectedGroup(cross, 'group');
        const remoteWindowAfter = selectedGroup(remote, 'window');
        picker.toggleRow(otherGroup!);
        picker.toggleRow(remoteWindowAfter!);
        expect(picker.getPreset()).toBe('group');
        expect(scopeButton(picker, 'group').getAttribute('aria-checked')).toBe('true');
        expect(custom?.getAttribute('aria-checked')).toBe('false');
        expect(picker.selectedLeaves()).not.toEqual(checkedBefore);

        picker.setPreset('all');
        picker.inputEl.focus();
        tab(true);
        expect(document.activeElement).toBe(custom);
        expect(picker.getPreset()).toBe('custom');
        expect(picker.selectedLeaves()).toEqual(checkedBefore);
        press(custom!, 'Enter');
        expect([duplicate, cross, remote].filter((tab) => tab.detached).map(asLeaf)).toEqual(closingBefore);
    });

    it('refreshes the selected preview after workspace layout changes', async () => {
        layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.setPreset('all');
        render();
        const previousRows = picker.resultContainerEl.querySelectorAll('.suggestion-item').length;
        const previousPlan = picker.getPlan().toRemove.slice();
        const added = leaf('new', 'Note-A.md', new MockWorkspaceParent(root), root);
        app.workspace.allLeaves.push(added);
        app.workspace.rootLeaves.push(added);
        app.workspace.onLayoutChange();

        expect(picker.getPlan().toRemove).not.toEqual(previousPlan);
        expect(picker.getPlan().toRemove).toContain(asLeaf(added));
        expect(picker.resultContainerEl.querySelectorAll('.suggestion-item')).toHaveLength(previousRows + 1);
        expect(picker.resultContainerEl.textContent).toContain('Note-A.md');
        expect(summary(picker)).toContain('Tabs changed. Preview updated');
        expect(picker.collectBtn?.textContent).toContain('Deduplicate (');
    });

    it('keeps redundant scopes reachable and lets the zero-close scope remain inspectable', async () => {
        const here = new MockWorkspaceParent(root);
        const other = new MockWorkspaceParent(root);
        const current = leaf('a', 'A.md', here, root);
        const duplicate = leaf('b', 'A.md', other, root);
        setup([current, duplicate], current);
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        expect(picker.getPreset()).toBe('window');
        scopeButton(picker, 'window').focus();
        tab();
        expect(document.activeElement).toBe(scopeButton(picker, 'all'));
        expect(scopeButton(picker, 'all').textContent).toContain('= same');
        tab();
        expect(document.activeElement).toBe(picker.inputEl);
        tab(true);
        expect(document.activeElement).toBe(scopeButton(picker, 'all'));
        tab(true);
        expect(document.activeElement).toBe(scopeButton(picker, 'window'));
        tab(true);
        expect(document.activeElement).toBe(scopeButton(picker, 'group'));
        expect(picker.getPreset()).toBe('group');
        expect(summary(picker)).toContain('Will close 0 tabs');
        expect(summary(picker)).toContain('No tabs will close in this selection');
        expect(picker.collectBtn?.disabled).toBe(true);
        press(scopeButton(picker, 'group'), 'Enter');
        expect(current.detached || duplicate.detached).toBe(false);
        // The skipped scope stays clickable.
        scopeButton(picker, 'all').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        expect(picker.getPreset()).toBe('all');
    });

    it('restores Custom from the filter and changes the selection only when another stop is selected', async () => {
        const { keep, duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.clearSelection();
        const selectedGroup = (leaf: MockWorkspaceLeaf) => picker.getSuggestions('').find((row) =>
            row.level === 'group' && row.groups.some((group) => group.leaves.includes(asLeaf(leaf))));
        const currentGroup = selectedGroup(duplicate);
        const remoteGroup = picker.getSuggestions('').find((row) => row.level === 'window'
            && row.groups.some((group) => group.leaves.includes(asLeaf(remote))));
        expect(currentGroup).toBeDefined();
        expect(remoteGroup).toBeDefined();
        picker.toggleRow(currentGroup!);
        picker.toggleRow(remoteGroup!);
        const custom = picker.getPlan().toRemove.slice();
        expect(picker.getPreset()).toBe('custom');
        expect(scopeButton(picker, 'custom').getAttribute('aria-checked')).toBe('true');
        picker.inputEl.focus();
        tab(true);
        expect(document.activeElement, 'Shift+Tab enters at Custom').toBe(scopeButton(picker, 'custom'));
        expect(picker.getPreset()).toBe('custom');
        expect(picker.getPlan().toRemove).toEqual(custom);
        expect(custom.length).toBeGreaterThan(0);
        expect(custom.length).toBeLessThan(3);
        press(scopeButton(picker, 'custom'), 'Enter');
        expect([keep, duplicate, cross, remote].filter((tab) => tab.detached).map(asLeaf),
            'Enter closes exactly the custom selection').toEqual(custom);
    });

    it('previews a scope on mouse click or Space and closes tabs only on Enter', async () => {
        const { duplicate, cross } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        const all = scopeButton(picker, 'all');
        all.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        expect(picker.getPreset()).toBe('all');
        all.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        press(all, ' ');
        expect(duplicate.detached || cross.detached).toBe(false);
        expect(picker.collectBtn?.textContent).toContain('Deduplicate (');
        picker.collectBtn?.click();
        expect(duplicate.detached && cross.detached).toBe(true);
    });

    it('leaves Enter to a Tab-focused segment instead of running the picker action', async () => {
        const { duplicate } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.inputEl.focus();
        tab(true);
        expect(document.activeElement).toBe(scopeButton(picker, 'all'));
        const pressEnter = () => {
            const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            const binding = picker.scope.registrations.find((entry) => entry.key === 'Enter');
            if (binding) return binding.func(event);
            // Model Obsidian's fallback: SuggestModal consumes Enter in its scope.
            picker.selectSuggestion(picker.getSuggestions('')[0], event);
            return false;
        };
        expect(pressEnter(), 'focused segment should receive native Enter').toBe(true);
        expect(duplicate.detached).toBe(false);

        picker.inputEl.focus();
        expect(pressEnter()).toBe(false);
        expect(duplicate.detached).toBe(true);
    });

    it('refreshes a stale scope without closing tabs until confirmed again', async () => {
        const { keep, duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.setPreset('all');
        remote.detach();
        press(scopeButton(picker, 'all'), 'Enter');
        expect([keep, duplicate, cross].every((tab) => !tab.detached)).toBe(true);
        expect(summary(picker)).toContain('Tabs changed. Preview updated');
        press(scopeButton(picker, 'all'), 'Enter');
        expect(duplicate.detached && cross.detached).toBe(true);
        expect(keep.detached).toBe(false);
    });

    it('uses the owner document in a pop-out and keeps Space, scopes and Tab navigation usable', async () => {
        layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        const doc = document.implementation.createHTMLDocument('pop-out');
        doc.body.append(picker.modalEl);
        Object.defineProperty(picker.containerEl, 'ownerDocument', { value: doc });
        let focused: HTMLElement = picker.inputEl;
        Object.defineProperty(doc, 'activeElement', { configurable: true, get: () => focused });
        vi.stubGlobal('activeDocument', doc);
        vi.stubGlobal('activeWindow', doc.defaultView);
        try {
            render();
            picker.onOpen();
            picker.clearSelection();
            picker.setHighlightedIndex(1);
            picker.modalEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
            expect(picker.getSuggestions('')[1].checked).toBe(true);
            const controls = picker.getFocusableControls();
            expect(controls[0].getAttribute('aria-label')).toBe('Custom selection: close 0 tabs');
            expect(scopeButton(picker, 'all').getAttribute('aria-label')).toBe('All windows: close 3 tabs');
            expect(controls.every((el) => el.ownerDocument === doc)).toBe(true);
            focused = controls[0];
            const enter = picker.scope.registrations.find((r) => r.key === 'Enter');
            expect(enter!.func(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
            const all = picker.scope.registrations.find((r) => r.key === '3');
            all!.func(new KeyboardEvent('keydown', { key: '3', altKey: true }));
            expect(picker.getPlan().toRemove).toHaveLength(3);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('preserves scope boundaries for the direct group, focused-window and all-window helpers', async () => {
        const { keep, duplicate, cross, remote, graph } = layout();
        await plugin.dedupeInGroup();
        expect(duplicate.detached).toBe(true);
        expect(cross.detached || remote.detached || graph.detached).toBe(false);
        await plugin.dedupeInAllGroups();
        expect(cross.detached).toBe(true);
        expect(remote.detached).toBe(false);
        await plugin.dedupeInAllWindows();
        expect(remote.detached).toBe(true);
        expect(keep.detached).toBe(false);
    });

    it('preserves active, group, window and recency survivor priorities without pins', () => {
        const { keep, duplicate, cross, remote } = layout();
        const all = [keep, duplicate, cross, remote].map(asLeaf);
        setLastActive(plugin, remote.id, 100);
        expect(plugin.pickSurvivor(all, asLeaf(keep))).toBe(asLeaf(keep));
        expect(plugin.pickSurvivor(all.slice(1), asLeaf(keep))).toBe(asLeaf(duplicate));
        expect(plugin.pickSurvivor(all.slice(2), asLeaf(keep))).toBe(asLeaf(cross));
        expect(plugin.pickSurvivor(all, null)).toBe(asLeaf(remote));
    });

    it('keeps selection boundaries and one unpinned representative for every group subset', () => {
        const { keep, duplicate, cross, remote } = layout();
        const leaves = [keep, duplicate, cross, remote].map(asLeaf);
        const groups = [leaves.slice(0, 2), leaves.slice(2, 3), leaves.slice(3)];
        for (let mask = 0; mask < 8; mask++) {
            const selected = new Set(groups.flatMap((group, i) => mask & (1 << i) ? group : []));
            const plan = planDeduplication(leaves, selected, (copies) => plugin.pickSurvivor(copies, asLeaf(keep)));
            expect(plan.toRemove.every((leaf) => selected.has(leaf))).toBe(true);
            expect(plan.toRemove).toHaveLength(Math.max(0, selected.size - 1));
            expect(plan.survivors).toHaveLength(1);
            expect(plan.states.size).toBe(4);
        }
    });
});
