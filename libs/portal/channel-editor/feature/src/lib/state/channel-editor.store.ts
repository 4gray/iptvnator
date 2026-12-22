import { computed, inject, Injectable, signal } from '@angular/core';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    acceptNewCategory,
    addVisibilityRule,
    channelHiddenTest,
    createRandomId,
    emptyChannelVisibility,
    hideNewCategories,
    isUnseenCategoryHidden,
    keepOnlySelected,
    removeVisibilityRule,
    setCategoryOnlySelected,
    setChannelsHidden,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import type {
    EditorCatalog,
    EditorChannel,
} from '../catalog/channel-editor-catalog.model';
import { EditQueue, type AppliedChange } from './channel-edit-queue';

const UNDO_LIMIT = 100;

type Edit = (state: ChannelVisibilityState) => ChannelVisibilityState;

/**
 * What the source hides, edited in place. Every change shows at once and is
 * saved in the background; a failed save returns to what is stored.
 */
@Injectable()
export class ChannelEditorStore {
    private readonly notifications = inject(NotificationService);
    private readonly service = inject(ChannelVisibilityService);
    private readonly queue = new EditQueue();
    private readonly changes = signal<readonly AppliedChange[]>([]);
    private stored = emptyChannelVisibility();
    private storedCategories: ReadonlySet<string> = new Set();

    readonly catalog = signal<EditorCatalog | null>(null);
    readonly visibility = signal(this.stored);
    private readonly hiddenCategories = signal(this.storedCategories);

    readonly lastChange = computed(() => this.changes().slice(-1)[0] ?? null);
    readonly rules = computed(() => this.visibility().rules);
    readonly hidesNewCategories = computed(
        () => this.visibility().knownCategories !== undefined
    );
    readonly isHidden = computed(
        () => channelHiddenTest(this.visibility()) ?? (() => false)
    );

    open(catalog: EditorCatalog): void {
        this.stored = catalog.visibility;
        this.storedCategories = new Set(
            catalog.categories
                .filter((category) => category.hidden)
                .map((category) => category.key)
        );
        this.catalog.set(catalog);
        this.visibility.set(this.stored);
        this.hiddenCategories.set(this.storedCategories);
        this.changes.set([]);
    }

    isCategoryHidden(key: string): boolean {
        return (
            this.hiddenCategories().has(key) ||
            isUnseenCategoryHidden(this.visibility(), key)
        );
    }

    isOnlySelected(key: string): boolean {
        return this.visibility().onlySelected.includes(key);
    }

    setHidden(channels: readonly EditorChannel[], hidden: boolean): void {
        const isHidden = this.isHidden();
        const changed = channels.filter(
            (channel) => isHidden(channel) !== hidden
        );
        if (changed.length === 0) return;
        const at = Date.now();
        this.apply(
            (state) => setChannelsHidden(state, changed, hidden, at),
            changed.length === 1
                ? {
                      labelKey: hidden
                          ? 'CHANNEL_VISIBILITY.CHANNEL_HIDDEN'
                          : 'CHANNEL_VISIBILITY.CHANNEL_SHOWN',
                      params: { name: changed[0].name },
                  }
                : {
                      labelKey: hidden
                          ? 'CHANNEL_VISIBILITY.CHANNELS_HIDDEN'
                          : 'CHANNEL_VISIBILITY.CHANNELS_SHOWN',
                      params: { count: changed.length },
                  }
        );
    }

    keepOnly(selected: readonly EditorChannel[]): void {
        const keys = new Set(selected.map((channel) => channel.key));
        const channels = this.catalog()?.channels ?? [];
        const at = Date.now();
        this.apply((state) => keepOnlySelected(state, channels, keys, at), {
            labelKey: 'CHANNEL_VISIBILITY.CHANNELS_KEPT',
            params: { count: keys.size },
        });
    }

    setOnlySelected(category: string, onlySelected: boolean): void {
        const channels = (this.catalog()?.channels ?? []).filter(
            (channel) => channel.category === category
        );
        const at = Date.now();
        this.apply(
            (state) =>
                setCategoryOnlySelected(
                    state,
                    category,
                    channels,
                    onlySelected,
                    at
                ),
            {
                labelKey: onlySelected
                    ? 'CHANNEL_VISIBILITY.NEW_CHANNELS_WAIT'
                    : 'CHANNEL_VISIBILITY.NEW_CHANNELS_SHOWN',
            }
        );
    }

    addRule(pattern: string): void {
        const rule = { id: createRandomId(), pattern: pattern.trim() };
        this.apply((state) => addVisibilityRule(state, rule), {
            labelKey: 'CHANNEL_VISIBILITY.RULE_ADDED',
            params: { pattern: rule.pattern },
        });
    }

    removeRule(id: string): void {
        const rule = this.rules().find((item) => item.id === id);
        if (!rule) return;
        this.apply((state) => removeVisibilityRule(state, id), {
            labelKey: 'CHANNEL_VISIBILITY.RULE_REMOVED',
            params: { pattern: rule.pattern },
        });
    }

    setHidesNewCategories(hide: boolean): void {
        const keys = this.catalog()?.allCategoryKeys ?? [];
        this.apply((state) => hideNewCategories(state, hide ? keys : null), {
            labelKey: hide
                ? 'CHANNEL_VISIBILITY.NEW_CATEGORIES_HIDDEN'
                : 'CHANNEL_VISIBILITY.NEW_CATEGORIES_SHOWN',
        });
    }

    setCategoriesHidden(keys: readonly string[], hidden: boolean): void {
        const before = this.hiddenCategories();
        const changed = keys.filter(
            (key) => this.isCategoryHidden(key) !== hidden
        );
        if (changed.length === 0) return;
        const label = {
            labelKey: hidden
                ? 'CHANNEL_VISIBILITY.CATEGORIES_HIDDEN'
                : 'CHANNEL_VISIBILITY.CATEGORIES_SHOWN',
            params: { count: changed.length },
        };
        const toggled = changed.filter((key) => before.has(key) !== hidden);
        this.saveCategories(toggled, hidden);
        const accept: Edit = (state) =>
            changed.reduce(acceptNewCategory, state);
        const previous = this.visibility();
        const accepts = !hidden && accept(previous) !== previous;
        if (accepts) this.save(accept);
        this.remember(label, () => {
            this.saveCategories(toggled, !hidden);
            if (accepts) this.save(restore(previous));
        });
    }

    undo(): void {
        const last = this.lastChange();
        if (!last) return;
        this.changes.update((changes) => changes.slice(0, -1));
        last.undo();
    }

    /** Resolves when everything changed so far is stored or was rejected. */
    settled(): Promise<unknown> {
        return this.queue.settled();
    }

    private apply(edit: Edit, label: Omit<AppliedChange, 'undo'>): void {
        const previous = this.visibility();
        this.save(edit);
        this.remember(label, () => this.save(restore(previous)));
    }

    private remember(
        label: Omit<AppliedChange, 'undo'>,
        undo: () => void
    ): void {
        this.changes.update((changes) => [
            ...changes.slice(1 - UNDO_LIMIT),
            { ...label, undo },
        ]);
    }

    private save(edit: Edit): void {
        const catalog = this.catalog();
        if (!catalog) return;
        this.visibility.update(edit);
        this.queue.run(
            async () => {
                const saved = await this.service.update(catalog.sourceId, edit);
                if (this.catalog() === catalog) this.stored = saved;
            },
            () => this.returnToStored(catalog)
        );
    }

    private saveCategories(keys: readonly string[], hidden: boolean): void {
        const catalog = this.catalog();
        if (!catalog || keys.length === 0) return;
        const next = (current: ReadonlySet<string>) => {
            const set = new Set(current);
            for (const key of keys) {
                if (hidden) set.add(key);
                else set.delete(key);
            }
            return set;
        };
        this.hiddenCategories.update(next);
        this.queue.run(
            async () => {
                await catalog.setCategoriesHidden(keys, hidden);
                if (this.catalog() === catalog)
                    this.storedCategories = next(this.storedCategories);
            },
            () => this.returnToStored(catalog)
        );
    }

    private returnToStored(catalog: EditorCatalog): void {
        if (this.catalog() === catalog) {
            this.visibility.set(this.stored);
            this.hiddenCategories.set(this.storedCategories);
            this.changes.set([]);
        }
        this.notifications.error('CHANNEL_VISIBILITY.SAVE_FAILED');
    }
}

/** A refresh in between may have recorded new channels: those stay. */
function restore(previous: ChannelVisibilityState): Edit {
    return ({ added }) => ({ ...previous, ...(added ? { added } : {}) });
}
