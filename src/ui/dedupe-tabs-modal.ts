import { Notice, setIcon, type App, type WorkspaceLeaf } from 'obsidian';
import { getLeafFileKey, getSessionWindowIndex, getWindowIdentity } from 'commons/workspace';
import type { HighlightTarget } from 'commons/workspace';
import { applyFilePageColor } from 'commons/color';
import type { WindowInfo } from '../../main';
import { CollectTabsModal, type CollectChoice, type ScopeChoice } from './collect-tabs-modal';
import { appendFileExtensionTag } from '../utils/dom';
import { matchParts, type SearchPart } from '../utils/search';
import { affectedSurvivors, isPinned, type DedupePlan } from '../utils/dedupe';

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
    const bases = groups.map((group) => group.label.replace(/ · \d+ tabs?$/, ''));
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
    windowInfo: WindowInfo;
    parentId?: string;
    disabled: boolean;
    indeterminate: boolean;
}

export interface DedupeModalOptions {
    windows: DedupeWindow[];
    plan: (selected: ReadonlySet<WorkspaceLeaf>) => DedupePlan;
    summary: (plan: DedupePlan) => string;
    targets: (plan: DedupePlan) => HighlightTarget[];
    execute: (leaves: WorkspaceLeaf[]) => void;
    windowRing?: (windows: WindowInfo[]) => WindowInfo[];
}

export class DedupeTabsModal extends CollectTabsModal {
    private readonly dedupeRows: DedupeRow[];
    private readonly selectedGroups = new Set<DedupeGroup>();
    private readonly expanded = new Map<string, boolean>();
    private preset: 'current' | 'all' | 'custom' = 'current';
    private methodsEl?: HTMLElement;
    private currentPlan: DedupePlan;

    constructor(app: App, private readonly options: DedupeModalOptions) {
        const rows: DedupeRow[] = [];
        const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
        for (const { info, groups } of options.windows) {
            const id = `window:${getSessionWindowIndex(info)}`;
            const current = groups.some((group) => group.current);
            const tabCount = info.groups.reduce((n, group) => n + group.leaves.length, 0);
            rows.push({
                kind: 'scope', id, level: 'window', groups, windowInfo: info,
                label: info.isCurrentWindow ? 'This window' : `Window ${getWindowIdentity(info)}`,
                detail: `${plural(tabCount, 'tab')} · ${plural(info.groups.length, 'group')}`,
                badge: getWindowIdentity(info), winInfo: info, checked: false,
                isCurrentPosition: groups.length === 1 && current,
                currentPositionLabel: 'current tab group',
                searchTitles: info.groups.flatMap((group) => group.leaves.map((leaf) => leaf.getDisplayText())),
                disabled: false, indeterminate: false,
            });
            if (groups.length > 1) {
                const labels = distinguishGroupLabels(groups);
                for (const [index, group] of groups.entries()) rows.push({
                    kind: 'scope', id: group.id, level: 'group', groups: [group],
                    parentId: id, windowInfo: info,
                    // The tab count is a muted detail, not part of the title.
                    label: labels[index],
                    detail: plural(group.leaves.length, 'tab'), badge: '',
                    checked: false, isCurrentPosition: group.current,
                    currentPositionLabel: 'current tab group',
                    searchTitles: group.leaves.map((leaf) => leaf.getDisplayText()),
                    disabled: false, indeterminate: false,
                });
            }
        }
        super(app, null, [], () => options.execute(this.selectedLeaves()), {
            scopeRows: rows,
            actionLabel: 'Deduplicate',
            commandName: 'deduplicate-tabs',
            nothingCheckedNotice: 'Nothing checked to deduplicate.',
            placeholder: 'Filter by tab title or window',
            windowRing: options.windowRing,
            getSummary: () => options.summary(this.currentPlan),
            getTargets: (_chosen, context) => context?.preview ? [] : options.targets(this.currentPlan),
            previewOnHover: false,
            header: {
                kind: 'dedupe', title: 'Deduplicate tabs', icon: 'copy-minus',
                hint: 'Check groups to deduplicate together. CLOSE is red for tabs that will close, light red for possible closes; KEEP marks surviving copies. Pinned tabs always stay open.',
            },
        });
        this.dedupeRows = rows;
        this.currentPlan = options.plan(new Set());
        for (const row of rows) {
            for (const group of row.groups) {
                if (group.current && this.canSelect(group)) this.selectedGroups.add(group);
            }
        }
        // Enter must always do something useful: with nothing to close here, start from All windows.
        if (this.selectedGroups.size === 0) {
            this.preset = 'all';
            for (const group of rows.flatMap((row) => row.groups)) {
                if (this.canSelect(group)) this.selectedGroups.add(group);
            }
        }
        this.updateSelection();
    }

    public selectedLeaves(): WorkspaceLeaf[] {
        return [...this.selectedGroups].flatMap((group) => group.leaves);
    }

    public getPlan(): DedupePlan {
        return this.currentPlan;
    }

    private updateSelection(): void {
        this.currentPlan = this.options.plan(new Set(this.selectedLeaves()));
        for (const group of this.selectedGroups) {
            if (!this.canSelect(group)) this.selectedGroups.delete(group);
        }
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

    private groupsForPreset(preset: 'current' | 'all'): DedupeGroup[] {
        return this.options.windows.flatMap(({ groups }) => groups)
            .filter((group) => (preset === 'all' || group.current) && this.canSelect(group));
    }

    public setPreset(preset: 'current' | 'all'): void {
        this.preset = preset;
        this.selectedGroups.clear();
        for (const group of this.groupsForPreset(preset)) this.selectedGroups.add(group);
        this.expanded.clear();
        this.refresh();
        this.inputEl.focus();
    }

    override open(): void {
        super.open();
        this.getFocusableControls()[0]?.focus();
    }

    override onOpen(): void {
        super.onOpen();
        this.methodsEl = this.modalEl.createDiv({ cls: 'ntg-dedupe-methods' });
        // Between the title header and the filter box.
        const input = this.modalEl.querySelector('.prompt-input-container');
        (input?.parentElement ?? this.modalEl).insertBefore(this.methodsEl, input);
        this.renderMethods();
        this.scope.register(['Alt'], '1', () => { this.setPreset('current'); return false; });
        this.scope.register(['Alt'], '2', () => { this.setPreset('all'); return false; });
    }

    private renderMethods(): void {
        if (!this.methodsEl) return;
        this.methodsEl.empty();
        for (const [preset, text, shortcut] of [
            ['current', 'Deduplicate this group', 'Alt+1'],
            ['all', 'Deduplicate all windows', 'Alt+2'],
        ] as const) {
            const expectedPlan = this.options.plan(new Set(this.groupsForPreset(preset).flatMap((group) => group.leaves)));
            const count = expectedPlan.toRemove.length;
            const button = this.methodsEl.createEl('button', {
                cls: 'mod-cta ntg-btn',
                text, attr: { type: 'button', title: `${shortcut}: select scope for preview` },
            });
            button.createSpan({ cls: 'ntg-dedupe-method-count', text: ` · Close ${count} tab${count === 1 ? '' : 's'}` });
            button.addEventListener('click', () => {
                this.setPreset(preset);
                this.executeCollection(expectedPlan);
            });
        }
        this.methodsEl.createSpan({
            cls: 'ntg-dedupe-method-label',
            text: this.preset === 'custom' ? 'Custom selection' : '',
            attr: { 'aria-live': 'polite' },
        });
    }

    override getFocusableControls(): HTMLElement[] {
        const controls = super.getFocusableControls();
        const filter = controls.shift();
        return [
            ...Array.from(this.methodsEl?.querySelectorAll<HTMLButtonElement>('button') ?? []),
            ...(filter ? [filter] : []),
            ...Array.from(this.resultContainerEl.querySelectorAll<HTMLButtonElement>('.ntg-dedupe-expand')),
            ...controls,
        ];
    }

    override buildChoices(): DedupeRow[] {
        return [...this.dedupeRows];
    }

    protected override rowSearchParts(choice: CollectChoice): SearchPart[] {
        const row = this.dedupeRows.find((row) => row === choice);
        if (!row) return [];
        const duplicateTitles = new Set([...this.currentPlan.states.keys()].map((leaf) => leaf.getDisplayText()));
        return [
            { text: `Window ${getSessionWindowIndex(row.windowInfo)} ${getWindowIdentity(row.windowInfo)}` },
            ...(row.windowInfo.isMainWindow ? [{ text: 'main' }] : []),
            ...(row.isCurrentPosition || row.windowInfo.isCurrentWindow ? [{ text: 'here' }] : []),
            ...(row.searchTitles ?? []).map((text) => ({ text, show: !duplicateTitles.has(text) })),
        ];
    }

    override getSuggestions(query: string): DedupeRow[] {
        if (!query.trim()) return this.buildChoices();
        const matches = this.dedupeRows.filter((row) => matchParts(query, this.rowSearchParts(row)).length > 0);
        const parents = new Set(matches.map((row) => row.parentId));
        return this.dedupeRows.filter((row) => matches.includes(row) || parents.has(row.id));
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
        this.preset = 'custom';
        this.refresh();
        this.inputEl.focus();
    }

    override checkAll(): void {
        this.setPreset('all');
    }

    override clearSelection(): void {
        this.selectedGroups.clear();
        this.preset = 'custom';
        this.expanded.clear();
        this.refresh();
        this.inputEl.focus();
    }

    override executeCollection(expectedPlan: DedupePlan = this.currentPlan): void {
        const fresh = this.options.plan(new Set(this.selectedLeaves()));
        const previous = new Set(expectedPlan.toRemove);
        if (fresh.toRemove.length !== previous.size || fresh.toRemove.some((leaf) => !previous.has(leaf))) {
            this.refresh();
            new Notice('Tabs changed while the picker was open. Review the updated preview before deduplicating.');
            return;
        }
        super.executeCollection();
    }

    private refresh(): void {
        this.updateSelection();
        const suggestions = this.getSuggestions(this.inputEl.value);
        const elements = this.resultContainerEl.querySelectorAll<HTMLElement>('.suggestion-item');
        elements.forEach((element, index) => {
            const row = suggestions[index];
            if (row) this.renderSuggestion(row, element);
        });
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
        // Multi-group windows list tabs under their group rows, never twice.
        if (row.level === 'window' && row.groups.length > 1) return;
        const leaves = row.groups.flatMap((group) => group.leaves).filter((leaf) => this.currentPlan.states.has(leaf));
        if (leaves.length === 0) return;
        const open = this.inputEl.value.trim().length > 0
            || (this.expanded.get(row.id) ?? (row.checked || row.indeterminate));
        const heading = content.querySelector<HTMLElement>('.ntg-scope-heading')!;
        const tip = `${open ? 'Hide' : 'Show'} ${leaves.length} duplicate tab${leaves.length === 1 ? '' : 's'}`;
        const expand = heading.createEl('button', {
            cls: `ntg-dedupe-expand clickable-icon collapse-icon${open ? '' : ' is-collapsed'}`,
            attr: { type: 'button', 'aria-expanded': String(open), 'aria-label': tip, title: tip },
        });
        setIcon(expand, 'right-triangle');
        if (!open) heading.createSpan({
            cls: 'ntg-dedupe-hidden-count',
            text: `${leaves.length} duplicate tab${leaves.length === 1 ? '' : 's'}`,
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
        el.classList.add('ntg-grid-row-top');
        content.classList.add('ntg-col-content-multiline');
        if (!open) return;
        const list = content.createDiv({ cls: 'ntg-scope-items ntg-dedupe-tabs' });
        list.dataset.pickerIgnoreToggle = '';
        list.addEventListener('click', (event) => event.stopPropagation());
        const markedSurvivors = new Set(affectedSurvivors(this.currentPlan));
        for (const leaf of leaves) {
            const state = this.currentPlan.states.get(leaf)!;
            const line = list.createDiv({
                cls: `ntg-scope-item ntg-scope-item-${state === 'keep' ? 'keep' : 'close'}${state === 'could-close' ? ' ntg-scope-item-pending' : ''}`,
            });
            line.title = leaf.getDisplayText();
            line.dataset.state = state;
            if (state !== 'keep' || markedSurvivors.has(leaf)) {
                line.createSpan({ cls: 'ntg-scope-item-action', text: state === 'keep' ? 'KEEP' : 'CLOSE' });
            }
            if (isPinned(leaf)) {
                const pin = line.createSpan({ cls: 'ntg-dedupe-pin' });
                pin.title = 'Pinned tab: always kept';
                pin.setAttribute('aria-label', pin.title);
                setIcon(pin, 'pin');
            }
            const path = getLeafFileKey(leaf);
            applyFilePageColor(this.app, line.createSpan({ cls: 'ntg-scope-item-title', text: leaf.getDisplayText() }), path);
            appendFileExtensionTag(line, path);
        }
    }
}
