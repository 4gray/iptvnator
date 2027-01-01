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
    hideSeparatorChannels,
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
import { OptimisticValue } from './optimistic-value';

const UNDO_LIMIT = 100;

type Edit = (state: ChannelVisibilityState) => ChannelVisibilityState;

/**
 * What the source hides, edited in place. Every change shows at once and is
 * saved in the background; a failed save takes that change back.
 */
@Injectable()
export class ChannelEditorStore {
    private readonly notifications = inject(NotificationService);
    private readonly service = inject(ChannelVisibilityService);
    private readonly queue = new EditQueue();
    private readonly changes = signal<readonly AppliedChange[]>([]);
    private readonly state = new OptimisticValue(emptyChannelVisibility());
    private readonly categories = new OptimisticValue<ReadonlySet<string>>(
        new Set()
    );

    readonly catalog = signal<EditorCatalog | null>(null);
    readonly categoriesManagedRemotely = computed(
        () => !!this.catalog()?.categoriesManagedRemotely
    );
    readonly visibility = this.state.value;
    private readonly hiddenCategories = this.categories.value;

    readonly lastChange = computed(() => this.changes().slice(-1)[0] ?? null);
    readonly rules = computed(() => this.visibility().rules);
    readonly hidesNewCategories = computed(
        () => this.visibility().knownCategories !== undefined
    );
    readonly hidesSeparators = computed(
        () => this.visibility().separators !== 'shown'
    );
    readonly isHidden = computed(
        () => channelHiddenTest(this.visibility()) ?? (() => false)
    );

    open(catalog: EditorCatalog): void {
        this.catalog.set(catalog);
        this.state.reset(catalog.visibility);
        this.categories.reset(
            new Set(
                catalog.categories
                    .filter((category) => category.hidden)
                    .map((category) => category.key)
            )
        );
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

    setHidesSeparators(hide: boolean): void {
        this.apply((state) => hideSeparatorChannels(state, hide), {
            labelKey: hide
                ? 'CHANNEL_VISIBILITY.SEPARATORS_HIDDEN'
                : 'CHANNEL_VISIBILITY.SEPARATORS_SHOWN',
        });
    }

    setCategoriesHidden(keys: readonly string[], hidden: boolean): void {
        // A linked catalogue contains only enabled groups. The only remaining
        // Show action accepts a new group held back by a local channel rule.
        if (hidden && this.categoriesManagedRemotely()) return;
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
        const undoAccept = accepts ? this.saveUndoable(accept) : null;
        this.remember(label, () => {
            this.saveCategories(toggled, !hidden);
            undoAccept?.();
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
        this.remember(label, this.saveUndoable(edit));
    }

    /**
     * Saves an edit and returns its Undo. The edit notes the state it changes
     * each time it runs: once an earlier save fails, that is a state without
     * the rejected change, also for an Undo that is queued already.
     */
    private saveUndoable(edit: Edit): () => void {
        let previous = this.visibility();
        this.save((state) => {
            previous = state;
            return edit(state);
        });
        return () => this.save((state) => restore(previous, state));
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
        this.state.apply(edit);
        this.queue.run(
            async () => {
                const saved = await this.service.update(catalog.sourceId, edit);
                if (this.catalog() === catalog) this.state.commit(edit, saved);
            },
            () => this.takeBack(catalog, () => this.state.revert(edit))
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
        this.categories.apply(next);
        this.queue.run(
            async () => {
                await catalog.setCategoriesHidden(keys, hidden);
                if (this.catalog() === catalog) this.categories.commit(next);
            },
            () => this.takeBack(catalog, () => this.categories.revert(next))
        );
    }

    private takeBack(catalog: EditorCatalog, revert: () => void): void {
        if (this.catalog() === catalog) {
            revert();
            // Each Undo restores a state that may include the failed change.
            this.changes.set([]);
        }
        this.notifications.error('CHANNEL_VISIBILITY.SAVE_FAILED');
    }
}

/** A refresh in between may have recorded new channels: those stay. */
function restore(
    previous: ChannelVisibilityState,
    { added }: ChannelVisibilityState
): ChannelVisibilityState {
    return { ...previous, ...(added ? { added } : {}) };
}
