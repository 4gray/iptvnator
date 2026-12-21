import { computed, inject, Injectable, signal } from '@angular/core';
import { compileChannelPattern } from '@iptvnator/shared/interfaces';
import type {
    EditorCategory,
    EditorChannel,
} from '../catalog/channel-editor-catalog.model';
import { cleanChannelName, type QuickSelection } from './channel-name-traits';
import { ChannelEditorStore } from './channel-editor.store';

export type EditorFilter = 'all' | 'visible' | 'hidden' | 'new';
export type EditorLayout = 'board' | 'list';
type Step = 'up' | 'down' | 'left' | 'right';

export interface EditorColumn {
    readonly category: EditorCategory;
    readonly hidden: boolean;
    readonly total: number;
    readonly visible: number;
    /** The channels the search and the filter leave, in provider order. */
    readonly rows: readonly EditorChannel[];
}

/** What the editor shows and what is picked in it. Nothing here is saved. */
@Injectable()
export class ChannelEditorView {
    private readonly store = inject(ChannelEditorStore);

    readonly query = signal('');
    readonly filter = signal<EditorFilter>('all');
    readonly layout = signal<EditorLayout>('board');
    readonly cleanNames = signal(false);
    readonly showsHiddenCategories = signal(false);
    readonly selection = signal<ReadonlySet<string>>(new Set());
    /** The channel the keyboard and the details panel are on. */
    readonly active = signal<EditorChannel | null>(null);
    private anchor: EditorChannel | null = null;

    /** Null without a usable search, so a half-typed `re:` hides nothing. */
    readonly matcher = computed(() => compileChannelPattern(this.query()));
    readonly isNarrowed = computed(
        () => this.matcher() !== null || this.filter() !== 'all'
    );

    private readonly byCategory = computed(() => {
        const groups = new Map<string, EditorChannel[]>();
        for (const channel of this.store.catalog()?.channels ?? []) {
            const group = groups.get(channel.category);
            if (group) group.push(channel);
            else groups.set(channel.category, [channel]);
        }
        return groups;
    });
    private readonly searched = computed(() => {
        const matches = this.matcher();
        if (!matches) return this.byCategory();
        return new Map(
            [...this.byCategory()].map(([key, channels]) => [
                key,
                channels.filter((channel) => matches(channel.name)),
            ])
        );
    });

    /** Every category in provider order, hidden ones included. */
    readonly columns = computed<readonly EditorColumn[]>(() => {
        const isHidden = this.store.isHidden();
        const filter = this.filter();
        const keep = (channel: EditorChannel) =>
            filter === 'all' ||
            (filter === 'new'
                ? channel.isNew
                : isHidden(channel) === (filter === 'hidden'));
        return (this.store.catalog()?.categories ?? []).map((category) => {
            const channels = this.byCategory().get(category.key) ?? [];
            const rows = this.searched().get(category.key) ?? [];
            return {
                category,
                hidden: this.store.isCategoryHidden(category.key),
                total: channels.length,
                visible: channels.filter((channel) => !isHidden(channel))
                    .length,
                rows: filter === 'all' ? rows : rows.filter(keep),
            };
        });
    });
    /** The channels on screen, column after column. */
    readonly shown = computed(() =>
        this.visibleColumns((column) => column.rows)
    );
    /** The channels of the visible categories: what the counts are about. */
    private readonly pool = computed(() =>
        this.visibleColumns(
            ({ category }) => this.byCategory().get(category.key) ?? []
        )
    );
    readonly counts = computed(() => {
        const isHidden = this.store.isHidden();
        const pool = this.pool();
        const hidden = pool.filter(isHidden).length;
        return {
            all: pool.length,
            visible: pool.length - hidden,
            hidden,
            new: pool.filter((channel) => channel.isNew).length,
            hiddenCategories: this.columns().filter((column) => column.hidden)
                .length,
        };
    });
    readonly selected = computed(() => {
        const keys = this.selection();
        return keys.size === 0
            ? []
            : (this.store.catalog()?.channels ?? []).filter((channel) =>
                  keys.has(channel.key)
              );
    });

    /** What an action on the active channel covers: with it, its selection. */
    readonly targets = computed<readonly EditorChannel[]>(() => {
        const active = this.active();
        if (!active) return this.selected();
        return this.selection().has(active.key) ? this.selected() : [active];
    });

    displayName(name: string): string {
        return this.cleanNames() ? cleanChannelName(name) : name;
    }

    countOf(quick: QuickSelection): number {
        return this.pool().filter(quick.matches).length;
    }

    select(quick: QuickSelection): void {
        this.clearNarrowing();
        this.selectChannels(this.pool().filter(quick.matches));
    }

    selectShown(): void {
        this.selectChannels(this.shown());
    }

    clearSelection(): void {
        this.selection.set(new Set());
        this.anchor = null;
    }

    invertSelection(): void {
        const keys = this.selection();
        this.selectChannels(
            this.shown().filter((channel) => !keys.has(channel.key))
        );
    }

    clearNarrowing(): void {
        this.query.set('');
        this.filter.set('all');
    }

    search(query: string): void {
        this.query.set(query);
        this.clearSelection();
    }

    /** A click on a row, with the modifiers every list understands. */
    pick(channel: EditorChannel, how: 'only' | 'toggle' | 'range'): void {
        if (how === 'range' && this.anchor) this.extendTo(channel);
        else if (how === 'toggle') this.toggle(channel);
        else this.selection.set(new Set([channel.key]));
        if (how !== 'range') this.anchor = channel;
        this.active.set(channel);
    }

    toggle(channel: EditorChannel): void {
        this.selection.update((current) => {
            const next = new Set(current);
            if (!next.delete(channel.key)) next.add(channel.key);
            return next;
        });
        this.anchor = channel;
        this.active.set(channel);
    }

    /** Moves the keyboard position; `extend` selects along the way. */
    move(step: Step, extend: boolean): void {
        const from = this.active();
        const to = this.neighbour(from, step);
        if (!to) return;
        if (extend && from) {
            this.selection.update(
                (current) => new Set([...current, from.key, to.key])
            );
        }
        this.active.set(to);
    }

    private visibleColumns(
        channelsOf: (column: EditorColumn) => readonly EditorChannel[]
    ): EditorChannel[] {
        const channels: EditorChannel[] = [];
        for (const column of this.columns()) {
            if (column.hidden) continue;
            for (const channel of channelsOf(column)) channels.push(channel);
        }
        return channels;
    }

    private neighbour(
        from: EditorChannel | null,
        step: Step
    ): EditorChannel | null {
        const columns = this.columns().filter(
            (column) => !column.hidden && column.rows.length > 0
        );
        const index = columns.findIndex(
            (column) => column.category.key === from?.category
        );
        const row = from && index >= 0 ? columns[index].rows.indexOf(from) : -1;
        // Nothing active yet, or a filter took the active channel away.
        if (row < 0) return columns[Math.max(index, 0)]?.rows[0] ?? null;
        const isList = this.layout() === 'list';
        if (step === 'up' || step === 'down') {
            const delta = step === 'down' ? 1 : -1;
            const next = columns[index].rows[row + delta];
            if (next || !isList) return next ?? null;
            // In the list the categories follow each other.
            const rows = columns[index + delta]?.rows ?? [];
            return rows[delta > 0 ? 0 : rows.length - 1] ?? null;
        }
        const column = columns[index + (step === 'right' ? 1 : -1)];
        return column?.rows[Math.min(row, column.rows.length - 1)] ?? null;
    }

    private extendTo(channel: EditorChannel): void {
        const shown = this.shown();
        const ends = [
            shown.indexOf(this.anchor ?? channel),
            shown.indexOf(channel),
        ];
        const [from, to] = [Math.min(...ends), Math.max(...ends)];
        if (from < 0) return this.toggle(channel);
        this.selection.set(
            new Set(shown.slice(from, to + 1).map(({ key }) => key))
        );
    }

    private selectChannels(channels: readonly EditorChannel[]): void {
        this.selection.set(new Set(channels.map((channel) => channel.key)));
        this.anchor = null;
        if (channels.length > 0) this.active.set(channels[0]);
    }
}
