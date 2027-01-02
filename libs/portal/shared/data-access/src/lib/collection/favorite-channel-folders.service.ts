import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    Injector,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    RuntimeCapabilitiesService,
    USER_DATA_STORAGE,
    withIndexedDbExclusiveAccess,
} from '@iptvnator/services';
import {
    FavoriteChannelMembershipEvents,
    type ChangedFavoriteChannel,
} from '@iptvnator/services/favorites-events';
import { activePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { sourceProfileName } from '@iptvnator/services/source-sync/connection';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { createRandomId } from '@iptvnator/shared/interfaces';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';

import {
    channelKey,
    type Digest,
    EMPTY,
    type FavoriteChannelFolder,
    FavoriteFolderNameError,
    type FolderChannel,
    type FolderDocument,
    parseDocument,
    STORAGE_KEY,
    validateName,
    channelReference,
} from './favorite-channel-folders.document';
import { isChangedFavoriteTitle } from './favorite-vod-lists.document';
export { FavoriteFolderNameError, type FavoriteChannelFolder };

@Injectable({ providedIn: 'root' })
export class FavoriteChannelFoldersService {
    private readonly storage = inject(USER_DATA_STORAGE);
    private readonly injector = inject(Injector);
    private readonly native = inject(RuntimeCapabilitiesService)
        .supportsAppStateStorage
        ? window.electron
        : undefined;
    private readonly profile = sourceProfileName();
    /**
     * The Default profile keeps its historic key. Another profile has its own
     * document, empty until it files something: the household's folders and
     * assignments are never shown to it and never written by it.
     */
    private currentKey(): string {
        const scope = activePersonalScope();
        return scope === DEFAULT_PERSONAL_SCOPE
            ? STORAGE_KEY
            : `${STORAGE_KEY}:${scope}`;
    }

    /** The key under the source profile's namespace, as the app state and the locks see it. */
    private qualified(key: string): string {
        return this.profile === 'iptvnator' ? key : `${this.profile}:${key}`;
    }
    private readonly document = signal<FolderDocument>(EMPTY);
    private queue = Promise.resolve<unknown>(undefined);
    private initialLoad?: Promise<void>;
    private digest?: Digest;

    readonly folders = computed(() => this.document().folders);

    constructor() {
        const destroyRef = inject(DestroyRef);
        inject(FavoriteChannelMembershipEvents)
            .changed$.pipe(takeUntilDestroyed(destroyRef))
            .subscribe((item) => {
                if (!isChangedFavoriteTitle(item)) this.forgetAssignment(item);
            });

        const onStorage = (event: StorageEvent) => {
            if (
                !this.native &&
                (event.key === this.qualified(this.currentKey()) ||
                    event.key === null)
            ) {
                void this.refresh();
            }
        };
        // The device moved to another profile: drop this one's folders now.
        const onSwitched = () => {
            this.document.set(EMPTY);
            this.initialLoad = undefined;
            void this.refresh();
        };
        window.addEventListener('storage', onStorage);
        window.addEventListener('iptvnator-profile-switched', onSwitched);
        destroyRef.onDestroy(() => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(
                'iptvnator-profile-switched',
                onSwitched
            );
        });
    }

    private refresh(): Promise<void> {
        return this.enqueue(async () => {
            const key = this.currentKey();
            const document = await this.read(key);
            if (key === this.currentKey()) this.document.set(document);
        }).catch(() => undefined);
    }

    load(): Promise<void> {
        return (this.initialLoad ??= this.enqueue(async () => {
            const key = this.currentKey();
            const document = await this.read(key);
            if (key === this.currentKey()) this.document.set(document);
        }).catch((error) => {
            this.initialLoad = undefined;
            throw error;
        }));
    }

    /**
     * Resolves once no folder write is queued or running. A profile switch
     * waits for it, so a move never sees the scope change mid-write.
     */
    async settle(): Promise<void> {
        for (let queued = this.queue; ; queued = this.queue) {
            await queued;
            if (queued === this.queue) return;
        }
    }

    canFile(item: FolderChannel): boolean {
        return channelReference(item) !== null;
    }

    folderOf(item: FolderChannel): string | null {
        const { folders, assignments } = this.document();
        if (!folders.length || !this.digest) return null;
        const key = channelKey(item, this.digest);
        const folder = key ? assignments[key] : null;
        return folder && folders.some(({ id }) => id === folder)
            ? folder
            : null;
    }

    hasAssignments(id: string): boolean {
        return Object.values(this.document().assignments).includes(id);
    }

    create(name: string): Promise<string> {
        return this.mutate(async (key) => {
            const current = await this.read(key);
            const id = createRandomId();
            const folder = { id, name: validateName(current.folders, name) };
            await this.commit(key, {
                ...current,
                folders: [...current.folders, folder],
            });
            return id;
        });
    }

    rename(id: string, name: string): Promise<void> {
        return this.mutate(async (key) => {
            const current = await this.read(key);
            this.requireFolder(current, id);
            const nextName = validateName(current.folders, name, id);
            await this.commit(key, {
                ...current,
                folders: current.folders.map((folder) =>
                    folder.id === id ? { id, name: nextName } : folder
                ),
            });
        });
    }

    remove(id: string): Promise<void> {
        return this.mutate(async (key) => {
            const current = await this.read(key);
            this.requireFolder(current, id);
            const assignments = { ...current.assignments };
            for (const [key, folder] of Object.entries(assignments)) {
                if (folder === id) delete assignments[key];
            }
            await this.commit(key, {
                ...current,
                folders: current.folders.filter((folder) => folder.id !== id),
                assignments,
            });
        });
    }

    move(
        items: readonly UnifiedCollectionItem[],
        destination: string | null | { name: string },
        options?: { add?: boolean }
    ): Promise<void> {
        return this.mutate(async (key) => {
            const digest = await this.prepareDigest();
            const keys = items.map((item) => channelKey(item, digest));
            if (!keys.length || keys.some((key) => key === null)) {
                throw new Error('Missing favorite channel identity');
            }

            // Membership goes through the active profile's favorites, while the
            // document stays bound to `key`: stop if they no longer agree.
            const fence = () => {
                if (key !== this.currentKey())
                    throw new Error('The profile changed during the move');
            };
            fence();
            const favorites = this.injector.get(UnifiedFavoritesDataService);
            const members = await this.membershipKeys(favorites, items, digest);
            fence();
            const missing = items
                .map((item, index) => ({ item, key: keys[index] }))
                .filter(
                    (
                        entry
                    ): entry is { item: typeof entry.item; key: string } =>
                        entry.key !== null && !members.has(entry.key)
                );
            if (missing.length > 0 && !options?.add) {
                throw new Error('A channel is no longer in favorites');
            }

            const current = await this.read(key);
            const folders = [...current.folders];
            let id: string | null;
            if (destination && typeof destination === 'object') {
                id = createRandomId();
                folders.push({
                    id,
                    name: validateName(folders, destination.name),
                });
            } else {
                id = destination;
                if (id) this.requireFolder(current, id);
            }
            const file = (
                document: FolderDocument,
                filed: readonly (string | null)[]
            ): FolderDocument => {
                const assignments = { ...document.assignments };
                for (const key of filed) {
                    if (key === null) continue;
                    if (id) assignments[key] = id;
                    else delete assignments[key];
                }
                return { version: 1, folders, assignments };
            };

            // Each added favorite is filed before the next one is added, so
            // a failure halfway leaves no favorite outside its folder.
            let stored = current;
            for (const { item, key: added } of missing) {
                // Check storage before adding membership. A pending marker
                // never makes the proposed folder or assignment visible.
                await this.write(key, { ...stored, pendingAdd: added });
                try {
                    fence();
                    await favorites.addFavorite(item);
                } catch (error) {
                    await this.write(key, stored).catch(() => undefined);
                    throw error;
                }
                stored = file(stored, [added]);
                await this.commit(key, stored);
            }
            if (keys.length > missing.length) {
                await this.commit(key, file(stored, keys));
            }
        });
    }

    unfile(items: readonly FolderChannel[]): Promise<void> {
        return this.mutate(async (key) => {
            const current = await this.read(key);
            if (!current.pendingAdd && !Object.keys(current.assignments).length)
                return;
            const digest = await this.prepareDigest();
            const assignments = { ...current.assignments };
            let pendingAdd = current.pendingAdd;
            let changed = false;
            for (const item of items) {
                const key = channelKey(item, digest);
                if (!key) continue;
                if (key === pendingAdd) pendingAdd = undefined;
                if (assignments[key] !== undefined) {
                    delete assignments[key];
                    changed = true;
                }
            }
            if (changed || pendingAdd !== current.pendingAdd) {
                await this.commit(key, { ...current, assignments, pendingAdd });
            }
        });
    }

    /**
     * A refresh gave household M3U favorites new addresses. Their folder
     * keys hold a digest of the address, so the household document follows,
     * whichever profile is active; a channel already filed under its new
     * address keeps that folder.
     */
    moveM3uChannels(
        playlistId: string,
        moves: readonly { from: string; to: string }[]
    ): Promise<void> {
        return this.mutate(async (key) => {
            const current = await this.read(key);
            if (!current.pendingAdd && !Object.keys(current.assignments).length)
                return;
            const digest = await this.prepareDigest();
            const keyOf = (streamUrl: string) =>
                channelKey(
                    { sourceType: 'm3u', playlistId, streamUrl },
                    digest
                );
            const assignments = { ...current.assignments };
            let pendingAdd = current.pendingAdd;
            let changed = false;
            for (const move of moves) {
                const from = keyOf(move.from);
                const to = keyOf(move.to);
                if (!from || !to || from === to) continue;
                if (pendingAdd === from) {
                    pendingAdd = to;
                    changed = true;
                }
                const folder = assignments[from];
                if (folder === undefined) continue;
                delete assignments[from];
                assignments[to] ??= folder;
                changed = true;
            }
            if (changed)
                await this.commit(key, { ...current, assignments, pendingAdd });
        }, STORAGE_KEY);
    }

    private async membershipKeys(
        favorites: UnifiedFavoritesDataService,
        items: readonly UnifiedCollectionItem[],
        digest: Digest
    ): Promise<Set<string>> {
        const sources = new Map(
            items.map(({ sourceType, playlistId }) => [
                JSON.stringify([sourceType, playlistId]),
                { sourceType, playlistId },
            ])
        );
        const loaded = await Promise.all(
            Array.from(sources.values(), ({ playlistId, sourceType }) =>
                favorites.getPlaylistFavoritesForMembership(
                    playlistId,
                    sourceType
                )
            )
        );
        const keys = new Set<string>();
        for (const rows of loaded) {
            for (const item of rows) {
                const key = channelKey(item, digest);
                if (key) keys.add(key);
            }
        }
        return keys;
    }

    private forgetAssignment(item: ChangedFavoriteChannel): void {
        void this.unfile([item]).catch(() => undefined);
    }

    private requireFolder(document: FolderDocument, id: string): void {
        if (!document.folders.some((folder) => folder.id === id))
            throw new Error('Favorite folder no longer exists');
    }

    private mutate<T>(
        action: (key: string) => Promise<T>,
        // One scope for the whole write, even if the device switches meanwhile.
        key = this.currentKey()
    ): Promise<T> {
        return this.enqueue(() => {
            const lockName = this.qualified(key);
            const run = () => action(key);
            const locks = navigator.locks;
            if (locks) return locks.request(lockName, run);
            if (this.native) return run();
            return withIndexedDbExclusiveAccess(
                `iptvnator-favorite-folders:${lockName}`,
                run
            );
        });
    }

    private enqueue<T>(action: () => Promise<T>): Promise<T> {
        const operation = this.queue.then(action);
        this.queue = operation.catch(() => undefined);
        return operation;
    }

    private async read(key: string): Promise<FolderDocument> {
        const raw = this.native
            ? await this.native.dbGetAppState(this.qualified(key))
            : this.storage.getItem(key);
        const document = parseDocument(raw);
        if (document.folders.length) await this.prepareDigest();
        return document;
    }

    private async prepareDigest(): Promise<Digest> {
        return (this.digest ??= (await import('@noble/hashes/sha2.js')).sha256);
    }

    private async write(key: string, document: FolderDocument): Promise<void> {
        const serialized = JSON.stringify(document);
        if (this.native) {
            const result = await this.native.dbSetAppState(
                this.qualified(key),
                serialized
            );
            if (!result.success)
                throw new Error('Favorite folders could not be saved');
        } else {
            this.storage.setItem(key, serialized);
        }
    }

    private async commit(key: string, document: FolderDocument): Promise<void> {
        await this.write(key, document);
        if (key === this.currentKey()) this.document.set(document);
    }
}
