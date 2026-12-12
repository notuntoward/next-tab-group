import type { WorkspaceLeaf } from 'obsidian';
import { getLeafFileKey, isLeafDetached } from 'commons/workspace';

export type DuplicateState = 'close' | 'could-close' | 'keep';

export interface DedupePlan {
    toRemove: WorkspaceLeaf[];
    survivors: WorkspaceLeaf[];
    states: Map<WorkspaceLeaf, DuplicateState>;
    notesAffected: number;
    pinnedCount: number;
}

export function isPinned(leaf: WorkspaceLeaf): boolean {
    return leaf.getViewState().pinned === true;
}

export function affectedSurvivors(plan: Pick<DedupePlan, 'toRemove' | 'survivors'>): WorkspaceLeaf[] {
    const affected = new Set(plan.toRemove.map(getLeafFileKey));
    return plan.survivors.filter((leaf) => affected.has(getLeafFileKey(leaf)));
}

export function dedupeDisplayStates(plan: DedupePlan): Map<WorkspaceLeaf, DuplicateState> {
    const markedSurvivors = new Set(affectedSurvivors(plan));
    return new Map([...plan.states].map(([leaf, state]) =>
        [leaf, state === 'keep' && !markedSurvivors.has(leaf) ? 'could-close' : state]));
}

/** Unselected pins still protect their note; other unselected tabs never close. */
export function planDeduplication(
    universe: WorkspaceLeaf[],
    selected: ReadonlySet<WorkspaceLeaf>,
    pickSurvivor: (leaves: WorkspaceLeaf[]) => WorkspaceLeaf,
): DedupePlan {
    const clusters = new Map<string, WorkspaceLeaf[]>();
    for (const leaf of universe) {
        if (isLeafDetached(leaf)) continue;
        const key = getLeafFileKey(leaf);
        if (!key) continue;
        const cluster = clusters.get(key) ?? [];
        cluster.push(leaf);
        clusters.set(key, cluster);
    }
    const plan: DedupePlan = {
        toRemove: [], survivors: [], states: new Map(), notesAffected: 0, pinnedCount: 0,
    };
    for (const leaves of clusters.values()) {
        if (leaves.length < 2) continue;
        const pins = leaves.filter(isPinned);
        const included = leaves.filter((leaf) => selected.has(leaf));
        const kept = new Set(pins.length > 0 ? pins : [pickSurvivor(included.length > 0 ? included : leaves)]);
        let closes = false;
        for (const leaf of leaves) {
            if (kept.has(leaf)) {
                plan.survivors.push(leaf);
                plan.states.set(leaf, 'keep');
                if (isPinned(leaf)) plan.pinnedCount++;
            } else if (selected.has(leaf)) {
                plan.toRemove.push(leaf);
                plan.states.set(leaf, 'close');
                closes = true;
            } else {
                plan.states.set(leaf, 'could-close');
            }
        }
        if (closes) plan.notesAffected++;
    }
    return plan;
}
