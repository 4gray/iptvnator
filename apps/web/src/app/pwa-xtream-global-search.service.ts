import { computed, inject, Injectable, signal } from '@angular/core';
import {
    PwaXtreamDataSource,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import { DataService } from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

export type PwaXtreamSearchType = 'live' | 'movie' | 'series';

export interface PwaXtreamGlobalSearchContext {
    term: string;
    types: readonly PwaXtreamSearchType[];
    excludeHidden: boolean;
    sources: readonly PlaylistMeta[];
    lockVersion: number;
}

type PwaXtreamGlobalSearchState = 'idle' | 'loading' | 'done' | 'failed';

export interface PwaXtreamGlobalSearchGroup {
    readonly playlistId: string;
    readonly playlistName: string;
    readonly state: PwaXtreamGlobalSearchState;
    /**
     * Part of the source's catalog is not in this session yet. Searching it
     * means downloading that part whole, so it starts only when asked.
     */
    readonly waiting: boolean;
    readonly items: readonly XtreamContentItem[];
    /** The source has more matches than the cap shown here. */
    readonly more: boolean;
}

/**
 * Matches shown per source and kind, so channels cannot crowd out films;
 * the source's own search lists the rest.
 */
export const PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP = 20;
/** Catalogs are tens of megabytes each: two at a time keeps a phone usable. */
const PWA_XTREAM_GLOBAL_SEARCH_CONCURRENCY = 2;
/**
 * Catalog rows this search may keep in memory for sources nobody opened.
 * A source loaded past the budget is searched once and released again.
 */
export const PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET = 300_000;

/**
 * Cross-source Xtream search for the browser runtime, which has no SQLite
 * index. A source already opened in this session is searched in memory; any
 * other source downloads its catalog first, and only on request. Root scoped
 * so the row budget holds across visits to the search page.
 */
@Injectable({ providedIn: 'root' })
export class PwaXtreamGlobalSearchService {
    private readonly dataSource = inject(PwaXtreamDataSource);
    private readonly dataService = inject(DataService);
    private readonly state = signal<readonly PwaXtreamGlobalSearchGroup[]>([]);
    /** Rows held only because this search loaded them, per source. */
    private readonly ownedRows = new Map<string, number>();
    private generation = 0;
    private abort = new AbortController();
    private context: PwaXtreamGlobalSearchContext | null = null;

    readonly groups = this.state.asReadonly();
    readonly waiting = computed(() =>
        this.state().filter(
            ({ state, waiting }) =>
                waiting && state !== 'loading' && state !== 'failed'
        )
    );

    /** Stops running work; the search page calls it when it closes. */
    clear(): void {
        this.restart(null);
        this.state.set([]);
    }

    async search(context: PwaXtreamGlobalSearchContext): Promise<void> {
        const generation = this.restart(context);
        const loaded = await Promise.all(
            context.sources.map((source) =>
                this.loadedTypes(source._id, context.types)
            )
        );
        if (generation !== this.generation) {
            return;
        }
        this.state.set(
            context.sources.map((source, index) => ({
                playlistId: source._id,
                playlistName: source.title ?? source._id,
                state: loaded[index].length ? 'loading' : 'idle',
                waiting: loaded[index].length < context.types.length,
                items: [],
                more: false,
            }))
        );
        await this.run(
            generation,
            context.sources
                .filter((_, index) => loaded[index].length)
                .map(({ _id }) => _id),
            false
        );
    }

    /** Downloads and searches the sources that are still waiting. */
    async loadWaiting(): Promise<void> {
        const ids = this.waiting().map(({ playlistId }) => playlistId);
        ids.forEach((id) => this.patch(id, { state: 'loading' }));
        await this.run(this.generation, ids, true);
    }

    async retry(playlistId: string): Promise<void> {
        this.patch(playlistId, { state: 'loading' });
        // The person asked for a real attempt: drop the pause the backend
        // keeps for a host that failed to connect.
        const playlist = await this.dataSource
            .getPlaylist(playlistId)
            .catch(() => null);
        await resetHostConnectivityGuard(this.dataService, playlist?.serverUrl);
        await this.run(this.generation, [playlistId], true);
    }

    private restart(context: PwaXtreamGlobalSearchContext | null): number {
        this.abort.abort();
        this.abort = new AbortController();
        this.context = context;
        return ++this.generation;
    }

    private async loadedTypes(
        playlistId: string,
        types: readonly PwaXtreamSearchType[]
    ): Promise<PwaXtreamSearchType[]> {
        const present = await Promise.all(
            types.map((type) => this.dataSource.hasContent(playlistId, type))
        );
        return types.filter((_, index) => present[index]);
    }

    private async run(
        generation: number,
        ids: readonly string[],
        download: boolean
    ) {
        const queue = [...ids];
        const worker = async () => {
            for (
                let id = queue.shift();
                id !== undefined && generation === this.generation;
                id = queue.shift()
            ) {
                await this.searchSource(generation, id, download);
            }
        };
        await Promise.all(
            Array.from({ length: PWA_XTREAM_GLOBAL_SEARCH_CONCURRENCY }, worker)
        );
    }

    private async searchSource(
        generation: number,
        playlistId: string,
        download: boolean
    ): Promise<void> {
        const context = this.context;
        if (!context) {
            return;
        }
        const signal = this.abort.signal;
        try {
            if (download) {
                await this.loadCatalog(playlistId, context.types, signal);
            }
            const types = await this.loadedTypes(playlistId, context.types);
            const items: XtreamContentItem[] = [];
            let more = false;
            for (const type of types) {
                const matches = await this.dataSource.searchContent(
                    playlistId,
                    context.term,
                    [type],
                    context.excludeHidden
                );
                more ||= matches.length > PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP;
                items.push(
                    ...matches.slice(0, PWA_XTREAM_GLOBAL_SEARCH_SOURCE_CAP)
                );
            }
            if (generation !== this.generation) {
                return;
            }
            this.patch(playlistId, {
                state: 'done',
                waiting: types.length < context.types.length,
                items,
                more,
            });
        } catch {
            if (generation === this.generation) {
                this.patch(playlistId, { state: 'failed' });
            }
        } finally {
            this.releaseOverBudget(playlistId);
        }
    }

    private async loadCatalog(
        playlistId: string,
        types: readonly PwaXtreamSearchType[],
        signal: AbortSignal
    ): Promise<void> {
        const loaded = await this.loadedTypes(playlistId, types);
        if (loaded.length === types.length) {
            return;
        }
        const playlist = await this.dataSource.getPlaylist(playlistId);
        if (!playlist) {
            throw new Error('Source has no saved account');
        }
        const credentials = {
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        };
        // A source the person opened keeps its catalogs: releasing it would
        // also drop the parts the search did not download.
        const owned = loaded.length === 0;
        for (const type of types) {
            if (loaded.includes(type)) {
                continue;
            }
            // The whole catalog stays in memory, also the rows a lock or a
            // category selection keeps out of the answer: count the total.
            let held = 0;
            const rows = await this.dataSource.getContent(
                playlistId,
                credentials,
                type,
                undefined,
                (total) => (held = total),
                { signal, includeHidden: true }
            );
            if (owned) {
                this.ownedRows.set(
                    playlistId,
                    (this.ownedRows.get(playlistId) ?? 0) +
                        Math.max(held, rows.length)
                );
            }
        }
    }

    private releaseOverBudget(playlistId: string): void {
        if (!this.ownedRows.has(playlistId)) {
            return;
        }
        let total = 0;
        for (const rows of this.ownedRows.values()) {
            total += rows;
        }
        if (total > PWA_XTREAM_GLOBAL_SEARCH_ROW_BUDGET) {
            this.ownedRows.delete(playlistId);
            this.dataSource.clearSessionCache(playlistId);
        }
    }

    private patch(
        playlistId: string,
        change: Partial<PwaXtreamGlobalSearchGroup>
    ): void {
        this.state.update((groups) =>
            groups.map((group) =>
                group.playlistId === playlistId
                    ? { ...group, ...change }
                    : group
            )
        );
    }
}
