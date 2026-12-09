import { describe, it, expect, beforeEach } from 'vitest';
import type { App, WorkspaceLeaf } from 'obsidian';
import NextTabGroupPlugin from '../main.ts';
import {
    MockApp,
    MockWorkspaceContainer,
    MockWorkspaceLeaf,
    MockWorkspaceParent,
} from './mocks/obsidian';
import { setLastActive } from './helpers/recency';

type TestPlugin = NextTabGroupPlugin & {
    getTabSearchText: (tab: TabInfo) => string;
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

interface TabInfo {
    leaf: WorkspaceLeaf;
    group: TabGroupInfo;
    lastActive: number;
}

function createPlugin(app: MockApp): TestPlugin {
    return new NextTabGroupPlugin(app as unknown as App, { dir: '' } as never) as unknown as TestPlugin;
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

describe('getTabSearchText still includes the group label', () => {
    let app: MockApp;
    let plugin: TestPlugin;

    beforeEach(() => {
        app = new MockApp();
        plugin = createPlugin(app);
        setLastActive(plugin, 'a', 100);
        setLastActive(plugin, 'b', 200);
    });

    it('contains both the tab title and the full group label', () => {
        const container = new MockWorkspaceContainer('root', {} as Window);
        const leaves = [
            new MockWorkspaceLeaf('A.md').setId('a'),
            new MockWorkspaceLeaf('B.md').setId('b'),
        ];
        const group = makeGroup(container, { leaves, isCurrentGroup: true, relativeLabel: null });
        const tab: TabInfo = { leaf: leaves[0] as unknown as WorkspaceLeaf, group, lastActive: 0 };

        const text = plugin.getTabSearchText(tab);
        expect(text).toContain('A.md');
        expect(text).toContain(group.label);
        expect(text).toContain('Representative');
    });
});
