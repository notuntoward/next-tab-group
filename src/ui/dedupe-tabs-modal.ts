import { setIcon, type App, type EventRef, type WorkspaceLeaf } from 'obsidian';
import { getLeafFileKey, getSessionWindowIndex, getWindowIdentity } from 'commons/workspace';
import type { HighlightTarget } from 'commons/workspace';
import { applyFilePageColor } from 'commons/color';
import { renderHighlightedText } from 'commons/modal';
import type { WindowInfo } from '../../main';
import { CollectTabsModal, type CollectChoice, type ScopeChoice } from './collect-tabs-modal';
import { appendFileExtensionTag } from '../utils/dom';
import { matchParts, type SearchPart } from '../utils/search';
import { dedupeDisplayStates, isPinned, type DedupePlan } from '../utils/dedupe';

export interface DedupeGroup {
    id: string;
    label: string;
    leaves: WorkspaceLeaf[];
    current: boolean;
}

export interface DedupeWindow {
    info: WindowInfo;
    groups: DedupeGroup[];
}

export function distinguishGroupLabels(groups: DedupeGroup[]): string[] {
    const bases = groups.map((group) => group.label);
    const totals = new Map<string, number>();
    for (const base of bases) totals.set(base, (totals.get(base) ?? 0) + 1);
    const seen = new Map<string, number>();
    return bases.map((base) => {
        if (totals.get(base) === 1) return base;
        const index = (seen.get(base) ?? 0) + 1;
        seen.set(base, index);
        return `${base} (group ${index})`;
    });
}

interface DedupeRow extends ScopeChoice {
    level: 'window' | 'group';
    groups: DedupeGroup[];
    displayGroups: DedupeGroup[];
    windowInfo: WindowInfo;
    disabled: boolean;
    indeterminate: boolean;
    defaultVisible: boolean;
}

export interface DedupeModalOptions {
    windows: DedupeWindow[];
    showCloseBar: boolean;
    plan: (selected: ReadonlySet<WorkspaceLeaf>) => DedupePlan;
    refresh?: () => DedupeWorkspaceSnapshot;
    summary: (plan: DedupePlan) => string;
    targets: (plan: DedupePlan) => HighlightTarget[];
    execute: (leaves: WorkspaceLeaf[]) => void;
    windowRing?: (windows: WindowInfo[]) => WindowInfo[];
}

export type DedupeScope = 'group' | 'window' | 'all';
type DedupeStop = DedupeScope | 'custom';

export interface DedupeWorkspaceSnapshot {
    windows: DedupeWindow[];
    plan: (selected: ReadonlySet<WorkspaceLeaf>) => DedupePlan;
}

const SCOPES: ReadonlyArray<{ scope: DedupeScope; label: string; key: string }> = [
    { scope: 'group', label: 'Current group', key: '1' },
    { scope: 'window', label: 'Current window', key: '2' },
    { scope: 'all', label: 'All windows', key: '3' },
];

function buildDedupeRows(windows: DedupeWindow[], plan: DedupePlan): DedupeRow[] {
    const rows: DedupeRow[] = [];
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    for (const { info, groups } of windows) {
        const id = `window:${getSessionWindowIndex(info)}`;
        const current = groups.some((group) => group.current);
        const defaultGroups = groups.filter((group) =>
            group.current || group.leaves.some((leaf) => plan.states.has(leaf)));
        const tabCount = info.groups.reduce((n, group) => n + group.leaves.length, 0);
        rows.push({
            kind: 'scope', id, level: 'window', groups, windowInfo: info,
            displayGroups: groups.length === 1 ? groups : defaultGroups.length === 1 ? defaultGroups : [],
            label: info.isCurrentWindow ? 'This window' : `Window ${getWindowIdentity(info)}`,
            detail: `${plural(tabCount, 'tab')} · ${plural(info.groups.length, 'group')}`,
            badge: getWindowIdentity(info), winInfo: info, checked: false,
            isCurrentPosition: defaultGroups.length === 1 && current,
            currentPositionLabel: 'current tab group',
            searchTitles: info.groups.flatMap((group) => group.leaves.map((leaf) => leaf.getDisplayText())),
            disabled: false, indeterminate: false, defaultVisible: true,
        });
        if (groups.length > 1) {
            const defaultLabels = distinguishGroupLabels(defaultGroups);
            for (const group of groups) {
                if (defaultGroups.length === 1 && group === defaultGroups[0]) continue;
                rows.push({
                    kind: 'scope', id: group.id, level: 'group', groups: [group], displayGroups: [group],
                    windowInfo: info,
                    label: defaultLabels[defaultGroups.indexOf(group)] ?? group.label,
                    detail: plural(group.leaves.length, 'tab'), badge: '',
                    checked: false, isCurrentPosition: group.current,
                    currentPositionLabel: 'current tab group',
                    searchTitles: group.leaves.map((leaf) => leaf.getDisplayText()),
                    disabled: false, indeterminate: false,
                    defaultVisible: defaultGroups.length > 1 && defaultGroups.includes(group),
                });
            }
        }
    }
    return rows;
}

function sameLeaves(left: readonly WorkspaceLeaf[], right: readonly WorkspaceLeaf[]): boolean {
    return left.length === right.length && left.every((leaf, index) => leaf === right[index]);
}

function sameWorkspace(left: DedupeWorkspaceSnapshot, right: DedupeWorkspaceSnapshot): boolean {
    const sameRows = left.windows.length === right.windows.length && left.windows.every((winSnapshot, index) => {
        const next = right.windows[index];
        return winSnapshot.info.window === next.info.window
            && winSnapshot.info.isCurrentWindow === next.info.isCurrentWindow
            && winSnapshot.groups.length === next.groups.length
            && winSnapshot.groups.every((group, groupIndex) => {
                const nextGroup = next.groups[groupIndex];
                return group.id === nextGroup.id && group.label === nextGroup.label
                    && group.current === nextGroup.current && sameLeaves(group.leaves, nextGroup.leaves)
                    && group.leaves.every((leaf, leafIndex) =>
                        leaf.getDisplayText() === nextGroup.leaves[leafIndex].getDisplayText());
            });
    });
    if (!sameRows) return false;
    const leaves = [...new Set(left.windows.flatMap((winSnapshot) =>
        winSnapshot.groups.flatMap((group) => group.leaves)))];
    const before = left.plan(new Set(leaves));
    const after = right.plan(new Set(leaves));
    return before.toRemove.length === after.toRemove.length
        && before.toRemove.every((leaf, index) => leaf === after.toRemove[index])
        && before.pinnedCount === after.pinnedCount
        && before.notesAffected === after.notesAffected
        && before.states.size === after.states.size
        && [...before.states].every(([leaf, state]) => after.states.get(leaf) === state);
}

export class DedupeTabsModal extends CollectTabsModal {
    private dedupeRows: DedupeRow[];
    private readonly selectedGroups = new Set<DedupeGroup>();
    private readonly expanded = new Map<string, boolean>();
    private preset: DedupeScope | 'custom' = 'group';
    private methodsEl?: HTMLElement;
    private customLeaves?: Set<WorkspaceLeaf>;
    private customButton?: HTMLButtonElement;
    private readonly scopeButtons = new Map<DedupeStop, HTMLButtonElement>();
    private activationKey?: string;
    private readonly renderedPlans = new Map<DedupeScope, DedupePlan>();
    private planSelection: DedupeModalOptions['plan'];
    private workspaceSnapshot: DedupeWorkspaceSnapshot;
    private workspaceEvent?: EventRef;
    private workspaceChanged = false;
    private currentPlan: DedupePlan;

    constructor(app: App, private readonly options: DedupeModalOptions) {
        const initialPlan = options.plan(new Set());
        const rows = buildDedupeRows(options.windows, initialPlan);
        super(app, null, [], () => options.execute(this.selectedLeaves()), {
            scopeRows: rows,
            actionLabel: 'Deduplicate',
            commandName: 'deduplicate-tabs',
            nothingCheckedNotice: 'Nothing checked to deduplicate.',
            placeholder: 'Search tab titles or windows',
            windowRing: options.windowRing,
            getSummary: () => this.summaryText(),
            getTargets: (_chosen, context) => context?.preview ? [] : options.targets(this.currentPlan),
            previewOnHover: false,
            header: {
                kind: 'dedupe', title: 'Deduplicate tabs', icon: 'copy-minus',
                hint: 'Pick a scope, or check groups to deduplicate together. Solid red CLOSE tabs will close; green KEEP tabs preserve those files. Unoutlined DUPE tabs stay open. Pinned tabs always stay open.',
            },
        });
        this.dedupeRows = rows;
        this.planSelection = options.plan;
        this.workspaceSnapshot = { windows: options.windows, plan: options.plan };
        this.currentPlan = initialPlan;
        // Enter must do something useful: start on the narrowest scope that closes a tab.
        const initial = SCOPES.find(({ scope }) => this.scopePlan(scope).toRemove.length > 0)?.scope ?? 'all';
        this.preset = initial;
        for (const group of this.groupsForPreset(initial)) this.selectedGroups.add(group);
        this.updateSelection();
        this.setInstructions([
            { command: 'tab', purpose: 'next scope' },
            { command: 'shift+tab', purpose: 'previous scope' },
            { command: '↑↓', purpose: 'navigate' },
            ...(options.windowRing ? [{ command: '←→', purpose: 'neighbor window' }] : []),
            { command: 'space', purpose: 'toggle row' },
            { command: '↵', purpose: 'deduplicate' },
            { command: 'esc', purpose: 'cancel' },
        ]);
    }

    public selectedLeaves(): WorkspaceLeaf[] {
        return [...this.selectedGroups].flatMap((group) => group.leaves);
    }

    public getPlan(): DedupePlan {
        return this.currentPlan;
    }

    private summaryText(): string {
        const parts = [this.options.summary(this.currentPlan)];
        if (this.currentPlan.toRemove.length === 0) {
            parts.push('No tabs will close in this selection; choose another scope or group.');
        }
        if (this.workspaceChanged) parts.push('Tabs changed. Preview updated.');
        return parts.join(' · ');
    }

    private updateSelection(): void {
        this.currentPlan = this.planSelection(new Set());
        for (const group of this.selectedGroups) {
            if (!this.canSelect(group)) this.selectedGroups.delete(group);
        }
        this.currentPlan = this.planSelection(new Set(this.selectedLeaves()));
        for (const row of this.dedupeRows) {
            const selectable = row.groups.filter((group) => this.canSelect(group));
            const count = selectable.filter((group) => this.selectedGroups.has(group)).length;
            row.checked = selectable.length > 0 && count === selectable.length;
            row.indeterminate = count > 0 && !row.checked;
            row.disabled = selectable.length === 0;
        }
    }

    private canSelect(group: DedupeGroup): boolean {
        return group.leaves.some((leaf) => this.currentPlan.states.has(leaf) && !isPinned(leaf));
    }

    private groupsForPreset(preset: DedupeScope): DedupeGroup[] {
        const hasCurrent = ({ groups }: DedupeWindow) => groups.some((group) => group.current);
        const snapshotWindows = this.workspaceSnapshot.windows;
        const anchored = snapshotWindows.some(hasCurrent);
        const windows = preset === 'window'
            ? this.workspaceSnapshot.windows.filter((w) => anchored ? hasCurrent(w) : w.info.isCurrentWindow)
            : snapshotWindows;
        return windows.flatMap(({ groups }) => groups)
            .filter((group) => (preset !== 'group' || group.current) && this.canSelect(group));
    }

    private scopePlan(scope: DedupeScope): DedupePlan {
        return this.planSelection(new Set(this.groupsForPreset(scope).flatMap((group) => group.leaves)));
    }

    private scopeStops(): DedupeStop[] {
        return [...SCOPES.map(({ scope }) => scope), ...(this.customLeaves ? ['custom' as const] : [])];
    }

    private applyScope(preset: DedupeScope): void {
        this.preset = preset;
        this.workspaceChanged = false;
        this.selectedGroups.clear();
        for (const group of this.groupsForPreset(preset)) this.selectedGroups.add(group);
        this.expanded.clear();
        this.refresh();
    }

    private applyCustomSelection(): void {
        if (!this.customLeaves) return;
        this.preset = 'custom';
        this.workspaceChanged = false;
        this.selectedGroups.clear();
        const selected = this.customLeaves;
        for (const group of this.dedupeRows.flatMap((row) => row.groups)) {
            if (group.leaves.every((leaf) => selected.has(leaf)) && this.canSelect(group)) {
                this.selectedGroups.add(group);
            }
        }
        this.expanded.clear();
        this.refresh();
    }

    private manualSelectionMatchesScope(): DedupeScope | undefined {
        const selected = new Set(this.selectedLeaves());
        return SCOPES.find(({ scope }) => {
            const scoped = new Set(this.groupsForPreset(scope).flatMap((group) => group.leaves));
            return selected.size === scoped.size && [...selected].every((leaf) => scoped.has(leaf));
        })?.scope;
    }

    private refreshWorkspace(): boolean {
        if (!this.options.refresh) return false;
        const next = this.options.refresh();
        if (sameWorkspace(this.workspaceSnapshot, next)) return false;
        const previousPreset = this.preset;
        this.workspaceSnapshot = next;
        this.planSelection = next.plan;
        this.currentPlan = next.plan(new Set());
        this.dedupeRows = buildDedupeRows(next.windows, next.plan(new Set()));
        if (this.customLeaves) {
            const currentLeaves = new Set(this.dedupeRows.flatMap((row) => row.groups.flatMap((group) => group.leaves)));
            this.customLeaves = new Set([...this.customLeaves].filter((leaf) => currentLeaves.has(leaf)));
        }
        if (previousPreset === 'custom') {
            this.applyCustomSelection();
        } else {
            this.applyScope(previousPreset);
        }
        this.workspaceChanged = true;
        this.renderMethods();
        this.updateToolbarState();
        return true;
    }

    public setPreset(preset: DedupeScope): void {
        this.applyScope(preset);
        this.inputEl.focus();
    }

    public getPreset(): DedupeScope | 'custom' {
        return this.preset;
    }

    override open(): void {
        super.open();
        const initialStop = this.preset === 'custom' ? 'custom' : this.preset;
        this.scopeButtons.get(initialStop)?.focus();
    }

    override onOpen(): void {
        super.onOpen();
        this.methodsEl = this.modalEl.createDiv({ cls: 'ntg-dedupe-methods' });
        // Between the title header and the filter box.
        const input = this.modalEl.querySelector('.prompt-input-container');
        (input?.parentElement ?? this.modalEl).insertBefore(this.methodsEl, input);
        this.scopeButtons.clear();
        this.workspaceEvent = this.app.workspace.on('layout-change', () => this.refreshWorkspace());
        const track = this.methodsEl.createDiv({ cls: 'ntg-dedupe-scopes' });
        track.setAttribute('role', 'radiogroup');
        track.setAttribute('aria-label', 'Deduplicate scope');
        for (const { scope, label, key } of SCOPES) {
            this.createScopeButton(track, scope, label, key);
            this.scope.register(['Alt'], key, () => { this.setPreset(scope); return false; });
        }
        this.customButton = this.createScopeButton(track, 'custom', 'Custom');
        this.customButton.hidden = !this.customLeaves;
        this.renderMethods();
    }

    override onClose(): void {
        if (this.workspaceEvent) {
            this.app.workspace.offref(this.workspaceEvent);
            this.workspaceEvent = undefined;
        }
        super.onClose();
    }

    private createScopeButton(track: HTMLElement, stop: DedupeStop, label: string, key?: string): HTMLButtonElement {
        const button = track.ownerDocument.createElement('button');
        button.type = 'button';
        button.className = `ntg-dedupe-scope${stop === 'custom' ? ' ntg-dedupe-scope-custom' : ''}`;
        button.dataset.scope = stop;
        button.setAttribute('role', 'radio');
        const enter = button.createSpan({ cls: 'ntg-dedupe-scope-enter', attr: { 'aria-hidden': 'true' } });
        setIcon(enter, 'corner-down-left');
        button.createSpan({ cls: 'ntg-dedupe-scope-label', text: label });
        button.createSpan({ cls: 'ntg-dedupe-method-count' });
        if (stop !== 'custom') button.createSpan({ cls: 'ntg-dedupe-scope-same' });
        if (key) button.title = `Alt+${key}`;
        button.addEventListener('keydown', (evt) => { this.activationKey = evt.key; });
        button.addEventListener('click', (evt) => {
            const activationKey = this.activationKey;
            this.activationKey = undefined;
            if (evt.detail === 0 && activationKey === 'Enter' && this.preset === stop) {
                const plan = stop === 'custom'
                    ? this.currentPlan
                    : this.renderedPlans.get(stop) ?? this.scopePlan(stop);
                if (plan.toRemove.length > 0) this.executeCollection(plan);
                return;
            }
            if (stop === 'custom') this.applyCustomSelection();
            else this.applyScope(stop);
            button.focus();
        });
        track.append(button);
        this.scopeButtons.set(stop, button);
        return button;
    }

    private renderMethods(): void {
        if (!this.methodsEl) return;
        const previousScopes: Array<{ scope: DedupeScope; label: string; plan: DedupePlan }> = [];
        for (const { scope, label } of SCOPES) {
            const button = this.scopeButtons.get(scope);
            if (!button) continue;
            const plan = this.scopePlan(scope);
            this.renderedPlans.set(scope, plan);
            const count = plan.toRemove.length;
            const selected = this.preset === scope;
            const sameAs = previousScopes.find((previous) => {
                const previousLeaves = new Set(previous.plan.toRemove);
                return previousLeaves.size === count && plan.toRemove.every((leaf) => previousLeaves.has(leaf));
            });
            button.setAttribute('aria-checked', String(selected));
            button.classList.toggle('is-selected', selected);
            button.classList.toggle('is-empty', count === 0);
            button.classList.toggle('is-actionable', selected && count > 0);
            button.querySelector('.ntg-dedupe-method-count')!.textContent = String(count);
            button.querySelector('.ntg-dedupe-scope-same')!.textContent = sameAs ? '= same' : '';
            button.title = `Alt+${SCOPES.find((entry) => entry.scope === scope)!.key}${sameAs ? `. Same closing tabs as ${sameAs.label}.` : ''}`;
            button.setAttribute('aria-label', `${label}: close ${count} tab${count === 1 ? '' : 's'}${sameAs ? `, same result as ${sameAs.label}` : ''}`);
            previousScopes.push({ scope, label, plan });
        }
        const custom = this.customButton;
        if (custom) {
            custom.hidden = !this.customLeaves;
            if (this.customLeaves) {
                const plan = this.planSelection(new Set(this.customLeaves));
                const count = plan.toRemove.length;
                custom.setAttribute('aria-checked', String(this.preset === 'custom'));
                custom.classList.toggle('is-selected', this.preset === 'custom');
                custom.classList.toggle('is-empty', count === 0);
                custom.classList.toggle('is-actionable', this.preset === 'custom' && count > 0);
                custom.querySelector('.ntg-dedupe-method-count')!.textContent = String(count);
                custom.setAttribute('aria-label', `Custom selection: close ${count} tab${count === 1 ? '' : 's'}`);
            }
        }
        if (this.collectBtn) {
            const count = this.currentPlan.toRemove.length;
            this.collectBtn.disabled = count === 0;
            this.collectBtn.textContent = `Deduplicate (${count})`;
        }
    }

    private focusedScope(): DedupeStop | undefined {
        const active = this.modalEl.ownerDocument.activeElement;
        return this.scopeStops().find((scope) => this.scopeButtons.get(scope) === active);
    }

    private entryScope(): DedupeStop {
        return this.customLeaves ? 'custom' : 'all';
    }

    private applyStop(stop: DedupeStop): void {
        if (stop === 'custom') this.applyCustomSelection();
        else this.applyScope(stop);
    }

    override handleTabNavigation(evt: KeyboardEvent): boolean {
        if (evt.key !== 'Tab') return false;
        const stops = this.scopeStops();
        const focused = this.focusedScope();
        const at = focused ? stops.indexOf(focused) : -1;
        if (at >= 0) {
            const next = stops[at + (evt.shiftKey ? -1 : 1)];
            if (!next && !evt.shiftKey) {
                evt.preventDefault();
                this.inputEl.focus();
                return true;
            }
            if (!next) return super.handleTabNavigation(evt);
            evt.preventDefault();
            this.applyStop(next);
            this.scopeButtons.get(next)?.focus();
            return true;
        }
        const handled = super.handleTabNavigation(evt);
        const enteredScope = this.focusedScope();
        if (handled && enteredScope) {
            this.applyStop(enteredScope);
            this.scopeButtons.get(enteredScope)?.focus();
        }
        return handled;
    }

    override getFocusableControls(): HTMLElement[] {
        const controls = super.getFocusableControls();
        const filter = controls.shift();
        const entry = this.entryScope();
        const segment = entry ? this.scopeButtons.get(entry) : undefined;
        return [
            ...(segment ? [segment] : []),
            ...(filter ? [filter] : []),
            ...Array.from(this.resultContainerEl.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand')),
            ...controls,
        ];
    }

    override buildChoices(): DedupeRow[] {
        return this.dedupeRows.filter((row) => row.defaultVisible);
    }

    private windowSearchParts(row: DedupeRow): SearchPart[] {
        return [
            { text: `Window ${getSessionWindowIndex(row.windowInfo)} ${getWindowIdentity(row.windowInfo)}` },
            ...(row.windowInfo.isMainWindow ? [{ text: 'main' }] : []),
            ...(row.isCurrentPosition || row.windowInfo.isCurrentWindow ? [{ text: 'here' }] : []),
        ];
    }

    protected override rowSearchParts(choice: CollectChoice): SearchPart[] {
        const row = this.dedupeRows.find((candidate) => candidate === choice);
        if (!row) return [];
        return [...this.windowSearchParts(row), ...(row.searchTitles ?? []).map((text) => ({ text }))];
    }

    private matchingLeaves(row: DedupeRow, query: string): Map<WorkspaceLeaf, number[][]> {
        const parts = new Map<SearchPart, WorkspaceLeaf>();
        for (const group of row.windowInfo.groups) {
            for (const leaf of group.leaves) parts.set({ text: leaf.getDisplayText() }, leaf);
        }
        const hits = matchParts(query, [...this.windowSearchParts(row), ...parts.keys()]);
        const leaves = new Set(row.displayGroups.flatMap((group) => group.leaves));
        const matches = new Map<WorkspaceLeaf, number[][]>();
        for (const hit of hits) {
            const leaf = parts.get(hit.part);
            if (leaf && leaves.has(leaf)) matches.set(leaf, hit.matches);
        }
        return matches;
    }

    override getSuggestions(query: string): DedupeRow[] {
        if (!query.trim()) return this.buildChoices();
        return this.dedupeRows.filter((row) => row.defaultVisible || this.matchingLeaves(row, query).size > 0);
    }

    override hasAnyChecked(): boolean {
        return this.selectedGroups.size > 0;
    }

    override getCheckedRows(): DedupeRow[] {
        return this.dedupeRows.filter((row) => row.checked || row.indeterminate);
    }

    override toggleRow(choice: CollectChoice): void {
        const row = this.dedupeRows.find((row) => row === choice);
        if (!row || row.disabled) return;
        const check = !row.checked;
        for (const group of row.groups) {
            if (check && this.canSelect(group)) this.selectedGroups.add(group);
            else this.selectedGroups.delete(group);
        }
        const index = this.getSuggestions(this.inputEl.value).indexOf(row);
        if (index >= 0) this.highlightedIndex = index;
        const matchingScope = this.manualSelectionMatchesScope();
        if (matchingScope) {
            this.preset = matchingScope;
        } else {
            this.preset = 'custom';
            this.customLeaves = new Set(this.selectedLeaves());
        }
        this.workspaceChanged = false;
        this.refresh();
        this.inputEl.focus();
    }

    override checkAll(): void {
        this.setPreset('all');
    }

    override clearSelection(): void {
        this.selectedGroups.clear();
        const matchingScope = this.manualSelectionMatchesScope();
        if (matchingScope) {
            this.preset = matchingScope;
        } else {
            this.preset = 'custom';
            this.customLeaves = new Set();
        }
        this.workspaceChanged = false;
        this.expanded.clear();
        this.refresh();
        this.inputEl.focus();
    }

    override executeCollection(expectedPlan: DedupePlan = this.currentPlan): void {
        if (this.refreshWorkspace()) return;
        const fresh = this.planSelection(new Set(this.selectedLeaves()));
        const previous = new Set(expectedPlan.toRemove);
        if (fresh.toRemove.length !== previous.size || fresh.toRemove.some((leaf) => !previous.has(leaf))) {
            this.workspaceChanged = true;
            this.refresh();
            return;
        }
        if (!this.hasAnyChecked()) {
            super.executeCollection();
            return;
        }
        if (fresh.toRemove.length === 0) return;
        super.executeCollection();
    }

    private refresh(): void {
        this.updateSelection();
        const suggestions = this.getSuggestions(this.inputEl.value);
        const elements = this.resultContainerEl.querySelectorAll<HTMLElement>('.suggestion-item');
        if (elements.length !== suggestions.length) {
            this.resultContainerEl.empty();
            for (const row of suggestions) {
                this.renderSuggestion(row, this.resultContainerEl.createDiv({ cls: 'suggestion-item' }));
            }
            this.setHighlightedIndex(Math.min(this.highlightedIndex, Math.max(0, suggestions.length - 1)));
        } else {
            elements.forEach((element, index) => this.renderSuggestion(suggestions[index], element));
        }
        this.renderMethods();
        this.updateToolbarState();
        this.updateHighlightVisuals();
    }

    override renderSuggestion(choice: CollectChoice, host: HTMLElement): void {
        const row = this.dedupeRows.find((row) => row === choice);
        if (!row) return;
        host.empty();
        const el = host.createDiv();
        super.renderSuggestion(row, el);
        el.classList.toggle('ntg-dedupe-group-row', row.level === 'group');
        el.classList.toggle('ntg-dedupe-current-group', row.level === 'group' && row.isCurrentPosition === true);
        el.classList.toggle('ntg-dedupe-disabled', row.disabled);
        el.classList.toggle('ntg-dedupe-unselected', !row.checked && !row.indeterminate);
        const checkbox = el.querySelector<HTMLInputElement>('input[type=checkbox]');
        if (checkbox) {
            checkbox.disabled = row.disabled;
            checkbox.tabIndex = -1;
            checkbox.indeterminate = row.indeterminate;
            checkbox.setAttribute('aria-label', row.label);
        }
        const content = el.querySelector<HTMLElement>('.ntg-col-content');
        if (!content) return;
        const query = this.inputEl.value.trim();
        const matches = this.matchingLeaves(row, query);
        const leaves = row.displayGroups.flatMap((group) => group.leaves);
        const displayStates = dedupeDisplayStates(this.currentPlan);
        const duplicates = leaves.filter((leaf) => this.currentPlan.states.has(leaf));
        const open = this.expanded.get(row.id) ?? (row.checked || row.indeterminate);
        const visible = leaves.filter((leaf) => matches.has(leaf) || displayStates.get(leaf) === 'keep'
            || (open && this.currentPlan.states.has(leaf)));
        if (duplicates.length === 0 && visible.length === 0) return;
        const heading = content.querySelector<HTMLElement>('.ntg-scope-heading')!;
        if (duplicates.length > 0) {
            const tip = `${open ? 'Hide' : 'Show'} ${duplicates.length} duplicate tab${duplicates.length === 1 ? '' : 's'}`;
            const expand = heading.createEl('button', {
                cls: `ntg-dedupe-expand clickable-icon collapse-icon${open ? '' : ' is-collapsed'}`,
                attr: { type: 'button', 'aria-expanded': String(open), 'aria-label': tip, title: tip },
            });
            setIcon(expand, 'right-triangle');
            const hidden = duplicates.filter((leaf) => !visible.includes(leaf)).length;
            if (!open && hidden > 0) heading.createSpan({
                cls: 'ntg-dedupe-hidden-count',
                text: `${hidden} duplicate tab${hidden === 1 ? '' : 's'}`,
                attr: { title: tip },
            });
            expand.addEventListener('click', (event) => {
                event.stopPropagation();
                this.expanded.set(row.id, !open);
                this.refresh();
                this.resultContainerEl.querySelectorAll<HTMLElement>('.suggestion-item')[
                    this.getSuggestions(this.inputEl.value).indexOf(row)
                ]?.querySelector<HTMLButtonElement>('.ntg-dedupe-expand')?.focus();
            });
        }
        if (visible.length === 0) return;
        el.classList.add('ntg-grid-row-top');
        content.classList.add('ntg-col-content-multiline');
        const list = content.createDiv({ cls: 'ntg-scope-items ntg-dedupe-tabs' });
        list.dataset.pickerIgnoreToggle = '';
        list.addEventListener('click', (event) => event.stopPropagation());
        for (const leaf of visible) {
            const state = this.currentPlan.states.get(leaf);
            const displayState = displayStates.get(leaf);
            const hit = matches.get(leaf);
            const line = list.createDiv({
                cls: `ntg-scope-item ntg-scope-item-${displayState === 'keep' ? 'keep' : state ? 'close' : 'neutral'}${displayState === 'could-close' ? ' ntg-dedupe-stays ntg-scope-item-pending' : ''}${hit ? ' ntg-dedupe-search-hit' : ''}`,
            });
            line.classList.toggle('ntg-dedupe-close-bar', this.options.showCloseBar && displayState === 'close');
            line.title = leaf.getDisplayText();
            if (state) line.dataset.state = state;
            if (state) {
                const description = displayState === 'keep' ? 'Kept copy; preserves a file whose duplicate tabs will close'
                    : state === 'close' ? 'Duplicate tab; will close'
                        : 'Duplicate tab; will stay open in the current selection';
                const label = displayState === 'keep' ? 'KEEP' : displayState === 'close' ? 'CLOSE' : 'DUPE';
                const pill = line.createSpan({ cls: 'ntg-scope-item-action', text: label });
                pill.title = description;
                pill.setAttribute('role', 'img');
                pill.setAttribute('aria-label', description);
            } else if (hit) {
                const path = getLeafFileKey(leaf);
                const label = path ? 'ONLY' : 'NON-FILE';
                const description = path ? 'Unique file; no duplicate tab' : 'Non-file view; not deduplicated';
                const pill = line.createSpan({
                    cls: `ntg-scope-item-action ntg-dedupe-neutral-action${path ? ' ntg-dedupe-only-action' : ''}`, text: label,
                });
                pill.title = description;
                pill.setAttribute('role', 'img');
                pill.setAttribute('aria-label', description);
            }
            if (isPinned(leaf)) {
                const pin = line.createSpan({ cls: 'ntg-dedupe-pin' });
                pin.title = 'Pinned tab: always kept';
                pin.setAttribute('aria-label', pin.title);
                setIcon(pin, 'pin');
            }
            const path = getLeafFileKey(leaf);
            const title = line.createSpan({ cls: 'ntg-scope-item-title' });
            applyFilePageColor(this.app, title, path);
            renderHighlightedText(title, leaf.getDisplayText(), hit ?? []);
            appendFileExtensionTag(line, path);
        }
    }
}
