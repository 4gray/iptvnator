import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import {
    RuntimeCapabilitiesService,
    USER_DATA_STORAGE,
    withIndexedDbExclusiveAccess,
} from '@iptvnator/services';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import { activePersonalScope } from '@iptvnator/services/profiles';
import { sourceProfileName } from '@iptvnator/services/source-sync/connection';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { createRandomId } from '@iptvnator/shared/interfaces';
import { validateName } from './favorite-channel-folders.document';
import {
    changedTitleKey,
    isChangedFavoriteTitle,
    EMPTY_VOD_LISTS,
    type FavoriteVodList,
    parseVodListDocument,
    setMembership,
    VOD_LISTS_STORAGE_KEY,
    type VodListDocument,
    type VodListItem,
    vodListKey,
} from './favorite-vod-lists.document';
export type { FavoriteVodList, VodListItem };

/**
 * Named lists of favorite movies and series, one document per profile, kept
 * where channel folders are kept. A list is a label over favorites: removing
 * a title from favorites forgets its memberships.
 */
@Injectable({ providedIn: 'root' })
export class FavoriteVodListsService {
    private readonly storage = inject(USER_DATA_STORAGE);
    private readonly native = inject(RuntimeCapabilitiesService)
        .supportsAppStateStorage
        ? window.electron
        : undefined;
    private readonly profile = sourceProfileName();
    private readonly document = signal<VodListDocument>(EMPTY_VOD_LISTS);
    private queue = Promise.resolve<unknown>(undefined);
    private initialLoad?: Promise<void>;

    readonly lists = computed(() => this.document().lists);

    constructor() {
        const onStorage = (event: StorageEvent) => {
            if (
                !this.native &&
                (event.key === this.qualified(this.currentKey()) ||
                    event.key === null)
            ) {
                void this.refresh();
            }
        };
        const onSwitched = () => {
            this.document.set(EMPTY_VOD_LISTS);
            this.initialLoad = undefined;
            void this.refresh();
        };
        window.addEventListener('storage', onStorage);
        window.addEventListener('iptvnator-profile-switched', onSwitched);
        const destroyRef = inject(DestroyRef);
        // A title added or removed outside the Favorites page leaves its lists.
        inject(FavoriteChannelMembershipEvents)
            .changed$.pipe(takeUntilDestroyed(destroyRef))
            .subscribe((change) => {
                if (!isChangedFavoriteTitle(change)) return;
                void this.forgetKeys([changedTitleKey(change)]).catch(
                    () => undefined
                );
            });
        destroyRef.onDestroy(() => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(
                'iptvnator-profile-switched',
                onSwitched
            );
        });
    }

    load(): Promise<void> {
        return (this.initialLoad ??= this.refreshNow().catch((error) => {
            this.initialLoad = undefined;
            throw error;
        }));
    }

    canList(item: VodListItem): boolean {
        return vodListKey(item) !== null;
    }

    /** Ids of the existing lists that hold the item, in list order. */
    listsOf(item: VodListItem): string[] {
        const key = vodListKey(item);
        const ids = key ? this.document().memberships[key] : undefined;
        if (!ids?.length) return [];
        return this.lists()
            .map(({ id }) => id)
            .filter((id) => ids.includes(id));
    }

    countIn(id: string): number {
        return Object.values(this.document().memberships).filter((ids) =>
            ids.includes(id)
        ).length;
    }

    create(name: string, items: readonly VodListItem[] = []): Promise<string> {
        return this.mutate((current) => {
            const id = createRandomId();
            const list = { id, name: validateName(current.lists, name) };
            return [
                {
                    ...current,
                    lists: [...current.lists, list],
                    memberships: setMembership(
                        current.memberships,
                        this.keysOf(items),
                        id,
                        true
                    ),
                },
                id,
            ];
        });
    }

    rename(id: string, name: string): Promise<void> {
        return this.mutate((current) => {
            requireList(current, id);
            const nextName = validateName(current.lists, name, id);
            return [
                {
                    ...current,
                    lists: current.lists.map((list) =>
                        list.id === id ? { id, name: nextName } : list
                    ),
                },
                undefined,
            ];
        });
    }

    remove(id: string): Promise<void> {
        return this.mutate((current) => {
            requireList(current, id);
            return [
                {
                    ...current,
                    lists: current.lists.filter((list) => list.id !== id),
                    memberships: setMembership(
                        current.memberships,
                        Object.keys(current.memberships),
                        id,
                        false
                    ),
                },
                undefined,
            ];
        });
    }

    /** Puts every item in the list, or takes every item out of it. */
    setMember(
        items: readonly VodListItem[],
        id: string,
        member: boolean
    ): Promise<void> {
        return this.mutate((current) => {
            requireList(current, id);
            const keys = this.keysOf(items);
            if (!keys.length) throw new Error('Missing favorite identity');
            return [
                {
                    ...current,
                    memberships: setMembership(
                        current.memberships,
                        keys,
                        id,
                        member
                    ),
                },
                undefined,
            ];
        });
    }

    /** Called after titles leave favorites: they leave every list too. */
    forget(items: readonly VodListItem[]): Promise<void> {
        return this.forgetKeys(this.keysOf(items));
    }

    private forgetKeys(keys: readonly string[]): Promise<void> {
        if (!keys.length) return Promise.resolve();
        return this.mutate((current) => {
            if (!keys.some((key) => key in current.memberships))
                return [null, undefined];
            const memberships = { ...current.memberships };
            for (const key of keys) delete memberships[key];
            return [{ ...current, memberships }, undefined];
        });
    }

    private keysOf(items: readonly VodListItem[]): string[] {
        return items
            .map((item) => vodListKey(item))
            .filter((key): key is string => key !== null);
    }

    /** The Default profile keeps the plain key; others get their own. */
    private currentKey(): string {
        const scope = activePersonalScope();
        return scope === DEFAULT_PERSONAL_SCOPE
            ? VOD_LISTS_STORAGE_KEY
            : `${VOD_LISTS_STORAGE_KEY}:${scope}`;
    }

    private qualified(key: string): string {
        return this.profile === 'iptvnator' ? key : `${this.profile}:${key}`;
    }

    private refresh(): Promise<void> {
        return this.refreshNow().catch(() => undefined);
    }

    private refreshNow(): Promise<void> {
        return this.enqueue(async () => {
            const key = this.currentKey();
            const document = await this.read(key);
            if (key === this.currentKey()) this.document.set(document);
        });
    }

    /**
     * One read-modify-write under the profile's lock. A `null` document
     * means nothing changed and nothing is written.
     */
    private mutate<T>(
        change: (current: VodListDocument) => [VodListDocument | null, T]
    ): Promise<T> {
        // One scope for the whole write, even if the device switches meanwhile.
        const key = this.currentKey();
        return this.enqueue(() => {
            const run = async () => {
                const [next, result] = change(await this.read(key));
                if (next) {
                    await this.write(key, next);
                    if (key === this.currentKey()) this.document.set(next);
                }
                return result;
            };
            const lockName = this.qualified(key);
            const locks = navigator.locks;
            if (locks) return locks.request(lockName, run);
            if (this.native) return run();
            return withIndexedDbExclusiveAccess(
                `iptvnator-favorite-lists:${lockName}`,
                run
            );
        });
    }

    private enqueue<T>(action: () => Promise<T>): Promise<T> {
        const operation = this.queue.then(action);
        this.queue = operation.catch(() => undefined);
        return operation;
    }

    private async read(key: string): Promise<VodListDocument> {
        const raw = this.native
            ? await this.native.dbGetAppState(this.qualified(key))
            : this.storage.getItem(key);
        return parseVodListDocument(raw);
    }

    private async write(key: string, document: VodListDocument): Promise<void> {
        const serialized = JSON.stringify(document);
        if (this.native) {
            const result = await this.native.dbSetAppState(
                this.qualified(key),
                serialized
            );
            if (!result.success)
                throw new Error('Favorite lists could not be saved');
        } else {
            this.storage.setItem(key, serialized);
        }
    }
}

function requireList(document: VodListDocument, id: string): void {
    if (!document.lists.some((list) => list.id === id))
        throw new Error('Favorite list no longer exists');
}
