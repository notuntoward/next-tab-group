import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import type { App, WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin, { type FuzzyMatch } from '../main.ts';
import {
    MockApp,
    MockTFile,
    MockWorkspaceContainer,
    MockWorkspaceLeaf,
    MockWorkspaceParent,
} from './mocks/obsidian';

type TestPlugin = NextTabGroupPlugin & {
    getTabSearchText: (tab: TabInfo) => string;
    renderTabSuggestion: (tab: TabInfo, el: HTMLElement, showWindow: boolean, match?: FuzzyMatch<TabInfo>) => void;
    renderTabGroupSuggestion: (group: TabGroupInfo, el: HTMLElement, showTabCount: boolean, showWindow: boolean, match?: FuzzyMatch<TabGroupInfo>) => void;
    groupSearch: (group: TabGroupInfo) => { text: string };
    renderWindowSuggestion: (item: WindowInfo, el: HTMLElement, match?: FuzzyMatch<WindowInfo>) => void;
    windowSearch: (item: WindowInfo) => { text: string };
};

interface TabGroupInfo {
    group: MockWorkspaceParent;
    leaves: WorkspaceLeaf[];
    representative: WorkspaceLeaf;
    lastActive: number;
    label: string;
    relativeLabel: string | null;
    isCurrentGroup: boolean;
    window: Window | undefined;
}

interface WindowInfo {
    window: Window | undefined;
    groups: TabGroupInfo[];
    representative: WorkspaceLeaf;
    lastActive: number;
    label: string;
    isCurrentWindow: boolean;
}

interface TabInfo {
    leaf: WorkspaceLeaf;
    group: TabGroupInfo;
    lastActive: number;
}

function createPlugin(app: MockApp): TestPlugin {
    return new NextTabGroupPlugin(app as unknown as App, { dir: '' } as never) as unknown as TestPlugin;
}

// Obsidian augments HTMLElement with empty()/addClass()/createDiv()/setText().
// jsdom lacks them, so build a thin wrapper that delegates to real DOM.
type AugmentedEl = HTMLElement & {
    empty(): void;
    addClass(cls: string): void;
    setText(text: string): void;
    createDiv(opts: { cls: string }): AugmentedEl;
    createSpan(opts?: { cls?: string; text?: string }): AugmentedEl;
};

function augment(el: HTMLElement): AugmentedEl {
    const a = el as AugmentedEl;
    a.empty = function (this: HTMLElement) {
        while (this.firstChild) this.removeChild(this.firstChild);
    };
    a.addClass = function (this: HTMLElement, cls: string) {
        this.classList.add(cls);
    };
    a.setText = function (this: HTMLElement, text: string) {
        this.textContent = text;
    };
    a.createDiv = function (this: HTMLElement, opts: { cls: string }) {
        const child = document.createElement('div');
        for (const cls of opts.cls.split(' ')) {
            if (cls) child.classList.add(cls);
        }
        this.appendChild(child);
        return augment(child);
    };
    a.createSpan = function (this: HTMLElement, opts?: { cls?: string; text?: string }) {
        const child = document.createElement('span');
        if (opts?.text) child.textContent = opts.text;
        if (opts?.cls) {
            for (const cls of opts.cls.split(' ')) {
                if (cls) child.classList.add(cls);
            }
        }
        this.appendChild(child);
        return augment(child);
    };
    return a;
}

function rowEl(): AugmentedEl {
    return augment(document.createElement('div'));
}

function makeGroup(
    container: MockWorkspaceContainer,
    opts: {
        leaves: MockWorkspaceLeaf[];
        isCurrentGroup: boolean;
        relativeLabel: string | null;
        representative?: MockWorkspaceLeaf;
    },
): TabGroupInfo {
    const group = new MockWorkspaceParent(container);
    for (const leaf of opts.leaves) leaf.setParent(group);
    return {
        group,
        leaves: opts.leaves,
        representative: opts.representative ?? opts.leaves[0],
        lastActive: 0,
        label: `${opts.isCurrentGroup ? 'Current group — ' : ''}Representative · ${opts.leaves.length} tabs`,
        relativeLabel: opts.relativeLabel,
        isCurrentGroup: opts.isCurrentGroup,
        window: container.win,
    };
}

describe('switch picker title weights', () => {
    it.each(['tab', 'tab-group', 'window'])('uses normal titles and bold matches in the %s picker', (kind) => {
        const plugin = createPlugin(new MockApp());
        const container = new MockWorkspaceContainer('root', window);
        const rep = new MockWorkspaceLeaf('Alpha.md').setId('rep').setContainer(container);
        const other = new MockWorkspaceLeaf('Zebra.md').setId('other').setContainer(container);
        const group = makeGroup(container, { leaves: [rep, other], isCurrentGroup: true, relativeLabel: null });
        const tab: TabInfo = { leaf: rep as unknown as WorkspaceLeaf, group, lastActive: 0 };
        const item: WindowInfo = {
            window, groups: [group], representative: tab.leaf, lastActive: 0,
            label: 'Main window', isCurrentWindow: true,
        };
        const row = rowEl();
        row.classList.add('suggestion-item');
        const modal = document.createElement('div');
        modal.classList.add(`ntg-picker-${kind}`);
        modal.append(row);
        const style = document.createElement('style');
        style.textContent = '.suggestion-item { font-weight: 600; } .suggestion-highlight { font-weight: 900; }\n'
            + fs.readFileSync(path.resolve(__dirname, '../styles.css'), 'utf8');
        document.head.append(style);
        document.body.append(modal);

        try {
            if (kind === 'tab') {
                plugin.renderTabSuggestion(tab, row, false, { item: tab, match: { score: 1, matches: [[0, 5]] } });
            } else if (kind === 'tab-group') {
                const start = plugin.groupSearch(group).text.indexOf('Zebra');
                plugin.renderTabGroupSuggestion(group, row, false, false, { item: group, match: { score: 1, matches: [[0, 5], [start, start + 5]] } });
            } else {
                const search = plugin.windowSearch(item).text;
                const first = search.indexOf('Alpha');
                const second = search.indexOf('Zebra');
                plugin.renderWindowSuggestion(item, row, { item, match: { score: 1, matches: [[first, first + 5], [second, second + 5]] } });
            }
            const title = row.querySelector<HTMLElement>('.ntg-nav-primary')!;
            const match = title.querySelector<HTMLElement>('.suggestion-highlight')!;
            expect(title.textContent).toBe('Alpha.md');
            expect(match.textContent).toBe('Alpha');
            expect(getComputedStyle(title).fontWeight).toBe('400');
            expect(getComputedStyle(match).fontWeight).toBe('700');
            if (kind !== 'tab') {
                const extra = row.querySelector<HTMLElement>('.ntg-scope-item-match')!;
                expect(extra.textContent).toBe('Zebra.md');
                expect(getComputedStyle(extra).fontWeight).toBe('400');
                expect(getComputedStyle(extra.querySelector<HTMLElement>('.suggestion-highlight')!).fontWeight).toBe('700');
            }
        } finally {
            modal.remove();
            style.remove();
        }
    });
});

describe('tab group row metadata', () => {
    let app: MockApp;
    let plugin: TestPlugin;
    let container: MockWorkspaceContainer;

    beforeEach(() => {
        app = new MockApp();
        container = new MockWorkspaceContainer('root', window);
        plugin = createPlugin(app);
    });

    it('preserves metadata and exposes the full title when a switch row is constrained', () => {
        const title = 'A very long representative title that needs to be truncated.html';
        const rep = new MockWorkspaceLeaf(title).setId('rep');
        const group = makeGroup(container, { leaves: [rep], isCurrentGroup: false, relativeLabel: null });
        const row = rowEl();
        row.classList.add('suggestion-item');
        const style = document.createElement('style');
        style.textContent = fs.readFileSync(path.resolve(__dirname, '../styles.css'), 'utf8');
        document.head.append(style);
        document.body.append(row);

        try {
            plugin.renderTabGroupSuggestion(group, row, true, false);
            const primary = row.querySelector<HTMLElement>('.ntg-nav-primary')!;
            const secondary = row.querySelector<HTMLElement>('.ntg-nav-secondary')!;
            expect(getComputedStyle(secondary).flexShrink).toBe('0');
            expect(primary.title).toBe(title);
            expect(getComputedStyle(primary).minWidth).toBe('0px');
            expect(getComputedStyle(primary).textOverflow).toBe('ellipsis');
            expect(secondary.textContent).toBe('1 tab');
            expect(row.querySelector('.ntg-file-ext')?.textContent).toBe('HTML');
        } finally {
            row.remove();
            style.remove();
        }
    });

    it('shows the tab count without a location label for the current group', () => {
        const leaves = [
            new MockWorkspaceLeaf('A.md').setId('a'),
            new MockWorkspaceLeaf('B.md').setId('b'),
            new MockWorkspaceLeaf('C.md').setId('c'),
        ];
        const group = makeGroup(container, { leaves, isCurrentGroup: true, relativeLabel: null });

        const el = rowEl();
        plugin.renderTabGroupSuggestion(group, el, true, false);

        const primary = el.querySelector('.ntg-nav-primary')!.textContent;
        const secondary = el.querySelector('.ntg-nav-secondary')!.textContent;
        expect(primary).toBe('A.md');
        expect(secondary).toBe('3 tabs');
        expect(el.querySelector('.ntg-window-badge')?.textContent).toBe('');
        expect(el.querySelector('.ntg-window-badge')?.classList.contains('ntg-badge-current')).toBe(true);
    });

    it('shows the tab count without a location label for a non-current group', () => {
        const leaves = [new MockWorkspaceLeaf('Only.md').setId('only')];
        const group = makeGroup(container, { leaves, isCurrentGroup: false, relativeLabel: 'Right group' });

        const el = rowEl();
        plugin.renderTabGroupSuggestion(group, el, true, false);

        const secondary = el.querySelector('.ntg-nav-secondary')!.textContent;
        expect(secondary).toBe('1 tab');
        expect(el.querySelector('.ntg-window-badge')?.classList.contains('ntg-badge-current')).toBe(false);
    });

    it('maps fuzzy highlights from the search text onto the representative title only', () => {
        const rep = new MockWorkspaceLeaf('Burton15libsNeuroticConsrvsHappy.md').setId('rep');
        const group = makeGroup(container, {
            leaves: [rep],
            isCurrentGroup: false,
            relativeLabel: 'Left group',
        });

        const el = rowEl();
        // Row search text is the titles first, then the location.
        const searchText = plugin.groupSearch(group).text;
        const match: FuzzyMatch<TabGroupInfo> = {
            item: group as unknown as TabGroupInfo,
            match: {
                score: 1,
                matches: [[searchText.indexOf('Bur'), searchText.indexOf('Bur') + 3]],
            },
        };

        plugin.renderTabGroupSuggestion(group, el, true, false, match);

        const highlight = el.querySelector('.ntg-nav-primary .suggestion-highlight');
        expect(highlight).not.toBeNull();
        expect(highlight!.textContent).toBe('Bur');
    });

    it('searches every tab title in the group and lists a matching tab that the row does not show', () => {
        const rep = new MockWorkspaceLeaf('Alpha.md').setId('rep');
        const other = new MockWorkspaceLeaf('Zebra stripes.md').setId('other');
        const group = makeGroup(container, {
            leaves: [rep, other],
            isCurrentGroup: false,
            relativeLabel: 'Left group',
        });
        const search = plugin.groupSearch(group);
        expect(search.text).toBe('Alpha.md · Zebra stripes.md · Left group');

        const start = search.text.indexOf('Zebra');
        const match: FuzzyMatch<TabGroupInfo> = {
            item: group as unknown as TabGroupInfo,
            match: { score: 1, matches: [[start, start + 5]] },
        };
        const el = rowEl();
        plugin.renderTabGroupSuggestion(group, el, true, false, match);

        expect(el.querySelector('.ntg-nav-primary .suggestion-highlight')).toBeNull();
        const listed = el.querySelector('.ntg-scope-item-match');
        expect(listed?.textContent).toBe('Zebra stripes.md');
        expect(listed?.querySelector('.suggestion-highlight')?.textContent).toBe('Zebra');
    });

    it('does not highlight a match that falls outside the representative title', () => {
        const rep = new MockWorkspaceLeaf('Burton15libsNeuroticConsrvsHappy.md').setId('rep');
        const group = makeGroup(container, {
            leaves: [rep],
            isCurrentGroup: false,
            relativeLabel: 'Left group',
        });

        const el = rowEl();
        const match: FuzzyMatch<TabGroupInfo> = {
            item: group as unknown as TabGroupInfo,
            match: {
                score: 1,
                matches: [[plugin.groupSearch(group).text.indexOf('Left'), plugin.groupSearch(group).text.indexOf('Left') + 4]],
            },
        };

        plugin.renderTabGroupSuggestion(group, el, true, false, match);

        const highlight = el.querySelector('.ntg-nav-primary .suggestion-highlight');
        expect(highlight).toBeNull();
    });
});

describe('file extension tag on row titles', () => {
    it('shows the extension after the title of a non-Markdown tab only', () => {
        const plugin = createPlugin(new MockApp());
        const container = new MockWorkspaceContainer('root', window);
        const render = (path: string) => {
            const group = makeGroup(container, {
                leaves: [new MockWorkspaceLeaf(path).setId(path)],
                isCurrentGroup: false,
                relativeLabel: 'Left group',
            });
            const el = rowEl();
            plugin.renderTabGroupSuggestion(group, el, true, false);
            const tag = el.querySelector('.ntg-col-content .ntg-file-ext');
            // Last in the row so its auto margin pins it to the right edge.
            if (tag) expect(tag.nextElementSibling).toBeNull();
            return tag?.textContent ?? null;
        };

        expect(render('Captures/Luther Burbank.html')).toBe('HTML');
        expect(render('Note.md')).toBeNull();
    });
});

describe('page color on row titles', () => {
    it('colors the title of a note that Page Color Prop colors, and leaves others uncolored', () => {
        const app = new MockApp();
        const files = new Map(['ai.md', 'plain.md'].map((p) => [p, new MockTFile(p)]));
        Object.assign(app.vault, { getAbstractFileByPath: (p: string) => files.get(p) ?? null });
        Object.assign(app, {
            plugins: {
                getPlugin: (id: string) => id === 'page-color-prop'
                    ? { getFileColor: (f: MockTFile) => (f.path === 'ai.md' ? '#0e9afd' : null) }
                    : null,
            },
        });
        const plugin = createPlugin(app);
        const container = new MockWorkspaceContainer('root', window);
        const render = (path: string) => {
            const group = makeGroup(container, {
                leaves: [new MockWorkspaceLeaf(path).setId(path)],
                isCurrentGroup: false,
                relativeLabel: 'Left group',
            });
            const el = rowEl();
            plugin.renderTabGroupSuggestion(group, el, true, false);
            return el.querySelector<HTMLElement>('.ntg-nav-primary')!;
        };

        const colored = render('ai.md');
        expect(colored.style.color).toBe('rgb(14, 154, 253)');
        expect(colored.style.getPropertyValue('--page-color')).toBe('#0e9afd');
        expect(render('plain.md').style.color).toBe('');
    });
});

describe('window row metadata', () => {
    let app: MockApp;
    let plugin: TestPlugin;
    let container: MockWorkspaceContainer;

    beforeEach(() => {
        app = new MockApp();
        container = new MockWorkspaceContainer('root', window);
        plugin = createPlugin(app);
    });

    it('renders the main window with most-recent tab and group count', () => {
        const rep = new MockWorkspaceLeaf('Note-02.md').setId('rep');
        const group = makeGroup(container, { leaves: [rep], isCurrentGroup: true, relativeLabel: null });
        const item: WindowInfo = {
            window: window,
            groups: [group, group],
            representative: rep as unknown as WorkspaceLeaf,
            lastActive: 0,
            label: 'Main window',
            isCurrentWindow: true,
            isMainWindow: true,
        };

        const el = rowEl();
        plugin.renderWindowSuggestion(item, el);

        const primary = el.querySelector('.ntg-nav-primary')!.textContent;
        const secondary = el.querySelector('.ntg-nav-secondary')!.textContent;
        expect(primary).toBe('Note-02.md');
        expect(secondary).toBe('2 groups');
        expect(el.querySelector('.ntg-window-badge')?.textContent).toBe('M');
        expect(el.querySelector('.ntg-window-badge')?.classList.contains('ntg-badge-current')).toBe(true);
    });

    it('marks the current window with one compact identity tile', () => {
        const rep = new MockWorkspaceLeaf('Other.md').setId('rep');
        const group = makeGroup(container, { leaves: [rep], isCurrentGroup: false, relativeLabel: 'Left group' });
        const item: WindowInfo = {
            window: {} as Window,
            groups: [group],
            representative: rep as unknown as WorkspaceLeaf,
            lastActive: 0,
            label: 'Pop-out',
            isCurrentWindow: true,
        };

        const el = rowEl();
        plugin.renderWindowSuggestion(item, el);

        const badge = el.querySelector('.ntg-window-badge')!;
        expect(badge.textContent).toMatch(/^\d+$/);
        expect(badge.classList.contains('ntg-badge-current')).toBe(true);
        expect(el.querySelector('.ntg-col-status')).toBeNull();
    });

    it('renders a pop-out with most-recent tab and group count', () => {
        const rep = new MockWorkspaceLeaf('Other.md').setId('rep');
        const group = makeGroup(container, { leaves: [rep], isCurrentGroup: false, relativeLabel: 'Left group' });
        const item: WindowInfo = {
            window: {} as Window,
            groups: [group],
            representative: rep as unknown as WorkspaceLeaf,
            lastActive: 0,
            label: 'Pop-out',
            isCurrentWindow: false,
        };

        const el = rowEl();
        plugin.renderWindowSuggestion(item, el);

        const primary = el.querySelector('.ntg-nav-primary')!.textContent;
        const secondary = el.querySelector('.ntg-nav-secondary')!.textContent;
        expect(primary).toBe('Other.md');
        expect(secondary).toBe('1 group');
    });
});

describe('search text remains richer than display text', () => {
    let app: MockApp;
    let plugin: TestPlugin;
    let container: MockWorkspaceContainer;

    beforeEach(() => {
        app = new MockApp();
        container = new MockWorkspaceContainer('root', window);
        plugin = createPlugin(app);
    });

    it('tab search text includes the full group label', () => {
        const a = new MockWorkspaceLeaf('A.md').setId('a');
        const b = new MockWorkspaceLeaf('B.md').setId('b');
        const group = makeGroup(container, { leaves: [a, b], isCurrentGroup: true, relativeLabel: null });
        const tab: TabInfo = { leaf: a as unknown as WorkspaceLeaf, group, lastActive: 0 };

        const text = plugin.getTabSearchText(tab);
        expect(text).toContain('A.md');
        expect(text).toContain(group.label);
        expect(text).toContain('Representative');
    });
});
