import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuggestModal, type App, type WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin from '../main.ts';
import { CollectTabsModal } from '../src/ui/collect-tabs-modal';
import { DedupeTabsModal, distinguishGroupLabels, type DedupeGroup } from '../src/ui/dedupe-tabs-modal';
import { planDeduplication } from '../src/utils/dedupe';
import {
    MockApp, MockNotice, MockWorkspaceContainer, MockWorkspaceLeaf, MockWorkspaceParent,
} from './mocks/obsidian';
import { resetSessionWindowIndices } from 'commons/workspace';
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
            { id: 'a', label: 'Current group — Same note · 1 tab', leaves: [], current: true },
            { id: 'b', label: 'Right group — Same note · 1 tab', leaves: [], current: false },
            { id: 'c', label: 'Right group — Same note · 1 tab', leaves: [], current: false },
            { id: 'd', label: 'Left group — Other note · 2 tabs', leaves: [], current: false },
        ] satisfies DedupeGroup[];
        expect(distinguishGroupLabels(groups)).toEqual([
            'Current group — Same note',
            'Right group — Same note (group 1)',
            'Right group — Same note (group 2)',
            'Left group — Other note',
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
        for (const row of picker.getSuggestions('')) {
            picker.renderSuggestion(row, picker.resultContainerEl.createDiv({ cls: 'suggestion-item' }));
        }
        return picker.resultContainerEl;
    }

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

    it('marks survivors only for notes with an actual close, including after changing scope', async () => {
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
        expect(rowFor(isolated.getDisplayText()).querySelector('.ntg-scope-item-action')).toBeNull();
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
            .map((el) => el.textContent);
        expect(counts()).toEqual([' · Close 0 tabs', ' · Close 1 tab']);
        expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent).toContain('Will close 0 tabs');
        const results = render();
        expect(results.querySelector('.ntg-scope-item-action')).toBeNull();
        modal!.setPreset('all');
        expect(counts()).toEqual([' · Close 0 tabs', ' · Close 1 tab']);
        expect(modal!.modalEl.querySelector('.ntg-picker-summary')?.textContent).toContain('Will close 1 tab');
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
        expect(hiddenCounts()).toEqual(['2 duplicate tabs', '1 duplicate tab', '1 duplicate tab']);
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
        for (let i = 0; i < 3; i++) modal!.setPreset('current');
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
        expect(results.querySelectorAll('.ntg-scope-item-action')).toHaveLength(0);
        modal!.checkAll();
        expect(modal!.hasAnyChecked()).toBe(false);
        modal!.executeCollection();
        expect(a.detached || b.detached).toBe(false);
        expect(MockNotice.notices.at(-1)?.message).toBe('Nothing checked to deduplicate.');
    });

    it('rechecks pins and attachment before execution', async () => {
        const { keep, duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        modal!.checkAll();
        pin(duplicate);
        remote.detach();
        modal!.executeCollection();
        expect(duplicate.detached).toBe(false);
        expect(keep.detached || cross.detached).toBe(false);
        expect(MockNotice.notices.at(-1)?.message).toContain('Review the updated preview');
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

    it('searches all tab titles, window identities and HERE, but never derived counts', async () => {
        layout();
        await plugin.runDedupeTabs();
        expect(modal!.getSuggestions('zebra').map((row) => row.level)).toEqual(['window']);
        expect(modal!.getSuggestions('here').every((row) => row.windowInfo.isCurrentWindow)).toBe(true);
        expect(modal!.getSuggestions('tab groups')).toEqual([]);
        expect(modal!.getSuggestions('a note').length).toBeGreaterThan(0);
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

    it('starts on the group action and tabs through the all-windows action to the filter', async () => {
        const { duplicate } = layout();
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
        const [groupAction, allAction] = opened.getFocusableControls();
        expect(document.activeElement, 'initial focus should be the group action').toBe(groupAction);
        const tab = (shiftKey = false) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Tab', shiftKey, bubbles: true, cancelable: true,
        }));
        tab();
        expect(document.activeElement).toBe(allAction);
        tab();
        expect(document.activeElement).toBe(opened.inputEl);
        tab(true);
        expect(document.activeElement).toBe(allAction);
        tab(true);
        expect(document.activeElement).toBe(groupAction);
        expect(duplicate.detached).toBe(false);
        const enter = opened.scope.registrations.find((entry) => entry.key === 'Enter');
        expect(enter?.func(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))).toBe(true);
        groupAction.click();
        expect(duplicate.detached).toBe(true);
    });

    it('leaves Enter to a Tab-focused button instead of running the picker action', async () => {
        const { duplicate } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.inputEl.focus();
        picker.inputEl.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Tab', shiftKey: true, bubbles: true, cancelable: true,
        }));
        const preset = picker.getFocusableControls()[1];
        expect(document.activeElement).toBe(preset);
        const pressEnter = () => {
            const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            const binding = picker.scope.registrations.find((entry) => entry.key === 'Enter');
            if (binding) return binding.func(event);
            // Model Obsidian's fallback: SuggestModal consumes Enter in its scope.
            picker.selectSuggestion(picker.getSuggestions('')[0], event);
            return false;
        };
        expect(pressEnter(), 'focused preset should receive native Enter').toBe(true);
        expect(duplicate.detached).toBe(false);

        picker.inputEl.focus();
        expect(pressEnter()).toBe(false);
        expect(duplicate.detached).toBe(true);
    });

    it.each(['current', 'all'] as const)('executes the %s scope action instead of the custom selection', async (scope) => {
        const { keep, duplicate, cross, remote } = layout();
        pin(keep);
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        picker.clearSelection();
        picker.toggleRow(picker.getSuggestions('')[2]);
        const action = picker.getFocusableControls()[scope === 'current' ? 0 : 1];
        action.focus();
        expect([keep, duplicate, cross, remote].every((tab) => !tab.detached)).toBe(true);
        // jsdom does not synthesize native button clicks from Enter/Space.
        action.click();
        expect(duplicate.detached, 'scope action should close duplicates immediately').toBe(true);
        expect(cross.detached).toBe(scope === 'all');
        expect(keep.detached).toBe(false);
        expect(remote.detached).toBe(scope === 'all');
    });

    it('refreshes a stale scope action without closing tabs until confirmed again', async () => {
        const { keep, duplicate, cross, remote } = layout();
        await plugin.runDedupeTabs();
        const picker = modal!;
        document.body.append(picker.modalEl);
        picker.onOpen();
        remote.detach();
        picker.getFocusableControls()[1].click();
        expect([keep, duplicate, cross].every((tab) => !tab.detached)).toBe(true);
        expect(MockNotice.notices.at(-1)?.message ?? '').toContain('Review the updated preview');
        picker.getFocusableControls()[1].click();
        expect(duplicate.detached && cross.detached).toBe(true);
        expect(keep.detached).toBe(false);
    });

    it('uses the owner document in a pop-out and keeps Space, presets and Tab navigation usable', async () => {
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
            expect(controls[0].textContent).toBe('Deduplicate this group · Close 1 tab');
            expect(controls[1].textContent).toBe('Deduplicate all windows · Close 3 tabs');
            expect(controls.every((el) => el.ownerDocument === doc)).toBe(true);
            focused = controls[1];
            const enter = picker.scope.registrations.find((r) => r.key === 'Enter');
            expect(enter!.func(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
            const all = picker.scope.registrations.find((r) => r.key === '2');
            all!.func(new KeyboardEvent('keydown', { key: '2', altKey: true }));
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
