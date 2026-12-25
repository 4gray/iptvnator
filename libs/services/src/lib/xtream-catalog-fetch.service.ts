import { inject, Injectable } from '@angular/core';
import {
    normalizeXtreamServerUrl,
    type PlaylistMeta,
    type XtreamCategory,
    type XtreamContentType,
    XTREAM_REQUEST,
} from '@iptvnator/shared/interfaces';
import { DataService } from './data.service';

const actions = {
    live: ['get_live_categories', 'get_live_streams'],
    movie: ['get_vod_categories', 'get_vod_streams'],
    series: ['get_series_categories', 'get_series'],
} as const;

export interface FetchedXtreamCatalog {
    type: XtreamContentType;
    categories: XtreamCategory[];
    content: Record<string, unknown>[];
}

/** A refresh of catalogs that are already saved. */
export interface XtreamSavedCatalogRefresh {
    isSaved(type: XtreamContentType): Promise<boolean>;
    /** Whether every downloaded catalog equals the one that is saved. */
    isUnchanged?(catalogs: FetchedXtreamCatalog[]): Promise<boolean>;
}

/**
 * A saved catalog exists, and the source now returns none for that type.
 * Callers outside this library tell it by `name`: the class is not part of a
 * public entry point.
 */
export class XtreamCatalogEmptiedError extends Error {
    constructor(readonly type: XtreamContentType) {
        super('The source returned an empty catalog.');
        this.name = 'XtreamCatalogEmptiedError';
    }
}

/** Every downloaded catalog equals the saved one: nothing to replace. */
class XtreamCatalogUnchangedError extends Error {
    constructor() {
        super('The source returned the catalog that is already saved.');
        this.name = 'XtreamCatalogUnchangedError';
    }
}

/**
 * Kill switch: `off` asks for the categories of a section first and for its
 * content afterwards, as before. Registered, remove by 0.29.
 */
const PARALLEL_KILL_SWITCH = 'iptvnator.xtreamParallelCatalogFetch';

function fetchesSectionInParallel(): boolean {
    try {
        return localStorage.getItem(PARALLEL_KILL_SWITCH) !== 'off';
    } catch {
        return true;
    }
}

@Injectable({ providedIn: 'root' })
export class XtreamCatalogFetchService {
    private readonly data = inject(DataService);

    categories(playlist: PlaylistMeta, type: XtreamContentType) {
        return this.request<XtreamCategory>(playlist, actions[type][0]);
    }

    content(playlist: PlaylistMeta, type: XtreamContentType) {
        return this.request<Record<string, unknown>>(
            playlist,
            actions[type][1]
        );
    }

    /**
     * Fetches every type before the caller replaces anything. `saved`
     * turns an empty answer for a saved type into a failure: panels answer
     * an expired or blocked account with an empty list.
     */
    async all(
        playlist: PlaylistMeta,
        types: XtreamContentType[],
        publish: (
            type: XtreamContentType,
            phase: 'loading-categories' | 'loading-content'
        ) => void,
        saved?: XtreamSavedCatalogRefresh
    ): Promise<FetchedXtreamCatalog[]> {
        const catalogs: FetchedXtreamCatalog[] = [];
        const parallel = fetchesSectionInParallel();
        for (const type of types) {
            publish(type, 'loading-categories');
            // Two requests of one section at a time; sections stay in turn,
            // because panels limit the connections of an account.
            const listing = this.categories(playlist, type);
            const pending = parallel ? this.content(playlist, type) : null;
            // A failed listing waits for its sibling: the caller frees the
            // source afterwards, and a retry must not add to open requests.
            const categories = await listing.catch(async (error) => {
                await pending?.catch(() => undefined);
                throw error;
            });
            publish(type, 'loading-content');
            const content = await (pending ?? this.content(playlist, type));
            if (!content.length && (await saved?.isSaved(type)))
                throw new XtreamCatalogEmptiedError(type);
            catalogs.push({ type, categories, content });
        }
        if (await saved?.isUnchanged?.(catalogs))
            throw new XtreamCatalogUnchangedError();
        return catalogs;
    }

    private async request<T>(
        playlist: PlaylistMeta,
        action: string
    ): Promise<T[]> {
        const response = await this.data.sendIpcEvent<{
            type?: string;
            payload?: unknown;
        }>(XTREAM_REQUEST, {
            url: normalizeXtreamServerUrl(playlist.serverUrl ?? ''),
            ...(playlist.userAgent?.trim()
                ? { userAgent: playlist.userAgent.trim() }
                : {}),
            params: {
                username: playlist.username?.trim(),
                password: playlist.password?.trim(),
                action,
            },
        });
        if (response?.type === 'ERROR' || !Array.isArray(response?.payload)) {
            throw new Error('The source did not return a valid catalog.');
        }
        return response.payload as T[];
    }
}
