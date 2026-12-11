import { describe, it, expect, beforeEach } from 'vitest';
import type { App, WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin from '../main.ts';
import { MockApp, MockWorkspaceContainer, MockWorkspaceLeaf, MockWorkspaceParent } from './mocks/obsidian';
import { planDeduplication, type DedupePlan } from '../src/utils/dedupe';

type TestPlugin = NextTabGroupPlugin & {
    dedupeEmptied: (toRemove: WorkspaceLeaf[]) => { groups: number; windows: number };
    dedupePlanSummary: (plan: DedupePlan) => string;
};

describe('dedupe summary: tab groups and windows that close', () => {
    let app: MockApp;
    let plugin: TestPlugin;
    let mainWin: Window;
    let mainC: MockWorkspaceContainer;
    let popC: MockWorkspaceContainer;

    const leaf = (id: string, parent: MockWorkspaceParent, c: MockWorkspaceContainer) =>
        new MockWorkspaceLeaf(`${id}.md`).setId(id).setParent(parent).setContainer(c);
    const asL = (...l: MockWorkspaceLeaf[]) => l as unknown as WorkspaceLeaf[];

    beforeEach(() => {
        app = new MockApp();
        mainWin = {} as Window;
        (app.workspace as unknown as { rootSplit: { win: Window } }).rootSplit = { win: mainWin } as never;
        mainC = new MockWorkspaceContainer('root', mainWin);
        popC = new MockWorkspaceContainer('window', {} as Window);
        plugin = new NextTabGroupPlugin(app as unknown as App, { dir: '' } as never) as unknown as TestPlugin;
    });

    it('counts a group emptied by the removal, but not one that keeps a tab', () => {
        const g1 = new MockWorkspaceParent(mainC);
        const g2 = new MockWorkspaceParent(mainC);
        const a = leaf('a', g1, mainC);
        const b = leaf('b', g1, mainC);
        const c = leaf('c', g2, mainC);
        app.workspace.allLeaves = [a, b, c];
        expect(plugin.dedupeEmptied(asL(b))).toEqual({ groups: 0, windows: 0 });
        expect(plugin.dedupeEmptied(asL(c))).toEqual({ groups: 1, windows: 0 });
    });

    it('counts a pop-out whose every group empties, but never the main window', () => {
        const g1 = new MockWorkspaceParent(mainC);
        const p1 = new MockWorkspaceParent(popC);
        const p2 = new MockWorkspaceParent(popC);
        const a = leaf('a', g1, mainC);
        const x = leaf('x', p1, popC);
        const y = leaf('y', p2, popC);
        app.workspace.allLeaves = [a, x, y];
        // One of two pop-out groups empties: the window stays open.
        expect(plugin.dedupeEmptied(asL(x))).toEqual({ groups: 1, windows: 0 });
        // Both empty: the pop-out closes too.
        expect(plugin.dedupeEmptied(asL(x, y))).toEqual({ groups: 2, windows: 1 });
        // Emptying the main window's only group never counts as closing it.
        expect(plugin.dedupeEmptied(asL(a))).toEqual({ groups: 1, windows: 0 });
    });

    it('reports the exact selected close count and duplicate-note count', () => {
        const g1 = new MockWorkspaceParent(mainC);
        const p1 = new MockWorkspaceParent(popC);
        const a = leaf('a', g1, mainC);
        const dup = new MockWorkspaceLeaf('a.md').setId('d').setParent(p1).setContainer(popC);
        const keepish = leaf('k', g1, mainC);
        app.workspace.allLeaves = [a, dup, keepish];
        app.workspace.setActiveLeaf(a);
        const all = asL(a, dup, keepish);
        const text = plugin.dedupePlanSummary(planDeduplication(all, new Set(all), () => all[0]));
        expect(text).toBe('Will close 1 tab (duplicates of 1 note); 0 pinned tabs kept.');

        const dup2 = new MockWorkspaceLeaf('a.md').setId('e').setParent(g1).setContainer(mainC);
        app.workspace.allLeaves = [a, dup2, keepish];
        const changed = asL(a, dup2, keepish);
        expect(plugin.dedupePlanSummary(planDeduplication(changed, new Set(), () => changed[0]))).toBe(
            'Will close 0 tabs (duplicates of 0 notes); 0 pinned tabs kept.');
    });

    it('matches a multi-window layout: counts every emptied group and window, but not a group that keeps a New tab', () => {
        const mainG1 = new MockWorkspaceParent(mainC);
        const mainG2 = new MockWorkspaceParent(mainC);
        const ulC = new MockWorkspaceContainer('window', {} as Window);
        const urC = new MockWorkspaceContainer('window', {} as Window);
        const lrC = new MockWorkspaceContainer('window', {} as Window);
        const ulG = new MockWorkspaceParent(ulC);
        const urG = new MockWorkspaceParent(urC);
        const lrLeft = new MockWorkspaceParent(lrC);
        const lrRight = new MockWorkspaceParent(lrC);
        const mk = (id: string, file: string | null, g: MockWorkspaceParent, c: MockWorkspaceContainer) =>
            new MockWorkspaceLeaf(file).setId(id).setParent(g).setContainer(c);
        const emacs = mk('emacs', 'emacs.md', mainG1, mainC);
        const wa = mk('wa', 'wa.md', mainG2, mainC);
        // The active group holds the survivors, so every other copy closes.
        const keepNext = mk('keep', 'ntg.md', mainG1, mainC);
        const waKeep = mk('wa-keep', 'wa.md', mainG1, mainC);
        const ulOther = mk('ul-other', 'other.md', ulG, ulC);
        const ulDup = mk('ul-dup', 'ntg.md', ulG, ulC);
        const urDup = mk('ur-dup', 'ntg.md', urG, urC);
        const lrDup = mk('lr-dup', 'ntg.md', lrLeft, lrC);
        const lrNew = mk('lr-new', null, lrLeft, lrC);
        const lrNew2 = mk('lr-new2', null, lrRight, lrC);
        const all = [emacs, wa, keepNext, waKeep, ulOther, ulDup, urDup, lrDup, lrNew, lrNew2];
        app.workspace.allLeaves = all;
        app.workspace.setActiveLeaf(emacs);

        // Emptied: the main window's WA group and the UR pop-out's only group,
        // so the UR pop-out closes. The LR left group keeps its New tab.
        expect(plugin.dedupeEmptied(asL(wa, ulDup, urDup, lrDup))).toEqual({ groups: 2, windows: 1 });

        const leaves = asL(...all);
        const text = plugin.dedupePlanSummary(planDeduplication(leaves, new Set(leaves), (copies) => copies[0]));
        expect(text).toBe('Will close 4 tabs (duplicates of 2 notes); 0 pinned tabs kept.');
    });
});