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

/**
 * Kill switch: `off` takes every section in turn again, two requests at a
 * time. Registered, remove by 0.29.
 */
const SECTIONS_KILL_SWITCH = 'iptvnator.xtreamParallelSectionFetch';

/** IDs of sources whose panel refused two sections at a time. */
const IN_TURN_SOURCES = 'iptvnator.xtreamSectionsInTurn';

function inTurnSources(): string[] {
    try {
        const ids = JSON.parse(localStorage.getItem(IN_TURN_SOURCES) ?? '[]');
        return Array.isArray(ids) ? ids : [];
    } catch {
        return [];
    }
}

function fetchesSectionsTogether(playlistId: string): boolean {
    try {
        return (
            localStorage.getItem(SECTIONS_KILL_SWITCH) !== 'off' &&
            !inTurnSources().includes(playlistId)
        );
    } catch {
        return false;
    }
}

function rememberInTurnSource(playlistId: string): void {
    try {
        localStorage.setItem(
            IN_TURN_SOURCES,
            JSON.stringify([...inTurnSources(), playlistId].slice(-200))
        );
    } catch {
        // Without storage the next refresh asks together once more.
    }
}

type PublishFetchPhase = (
    type: XtreamContentType,
    phase: 'loading-categories' | 'loading-content'
) => void;

@Injectable({ providedIn: 'root' })
export class XtreamCatalogFetchService {
    private readonly data = inject(DataService);

    /** `quiet` keeps a failure that is retried away from the user. */
    categories(playlist: PlaylistMeta, type: XtreamContentType, quiet = false) {
        return this.request<XtreamCategory>(playlist, actions[type][0], quiet);
    }

    content(playlist: PlaylistMeta, type: XtreamContentType, quiet = false) {
        return this.request<Record<string, unknown>>(
            playlist,
            actions[type][1],
            quiet
        );
    }

    /**
     * Fetches every type before the caller replaces anything. `saved`
     * turns an empty answer for a saved type into a failure: panels answer
     * an expired or blocked account with an empty list.
     *
     * Movies and series, the two long lists, are asked for together and
     * live after them: four requests at most, because panels limit the
     * connections of an account. A panel that fails them together and
     * answers them in turn is asked in turn from then on.
     */
    async all(
        playlist: PlaylistMeta,
        types: XtreamContentType[],
        publish: PublishFetchPhase,
        saved?: XtreamSavedCatalogRefresh
    ): Promise<FetchedXtreamCatalog[]> {
        const parallel = fetchesSectionInParallel();
        const section = (type: XtreamContentType, quiet = false) =>
            this.section(playlist, type, publish, parallel, saved, quiet);
        const fetched = new Map<XtreamContentType, FetchedXtreamCatalog>();
        const together =
            parallel && fetchesSectionsTogether(playlist._id)
                ? types.filter((type) => type !== 'live')
                : [];
        let refused = false;
        if (together.length > 1) {
            // Every request settles before a retry adds new ones.
            const failures: unknown[] = [];
            const results = await Promise.all(
                together.map((type) =>
                    section(type, true).catch((error: unknown) => {
                        failures.push(error);
                        return null;
                    })
                )
            );
            const aborted = failures.find(
                (error) => (error as Error | null)?.name === 'AbortError'
            );
            if (aborted) throw aborted;
            refused = failures.length > 0;
            if (!refused)
                for (const result of results)
                    if (result) fetched.set(result.type, result);
        }
        for (const type of types)
            if (!fetched.has(type)) fetched.set(type, await section(type));
        // Only a panel that answers in turn what it failed together.
        if (refused) rememberInTurnSource(playlist._id);
        const catalogs = types.map(
            (type) => fetched.get(type) as FetchedXtreamCatalog
        );
        if (await saved?.isUnchanged?.(catalogs))
            throw new XtreamCatalogUnchangedError();
        return catalogs;
    }

    private async section(
        playlist: PlaylistMeta,
        type: XtreamContentType,
        publish: PublishFetchPhase,
        parallel: boolean,
        saved: XtreamSavedCatalogRefresh | undefined,
        quiet: boolean
    ): Promise<FetchedXtreamCatalog> {
        publish(type, 'loading-categories');
        // Both requests of a section at a time.
        const listing = this.categories(playlist, type, quiet);
        const pending = parallel ? this.content(playlist, type, quiet) : null;
        // A failed listing waits for its sibling: the caller frees the
        // source afterwards, and a retry must not add to open requests.
        const categories = await listing.catch(async (error) => {
            await pending?.catch(() => undefined);
            throw error;
        });
        publish(type, 'loading-content');
        const content = await (pending ?? this.content(playlist, type, quiet));
        if (!content.length && (await saved?.isSaved(type)))
            throw new XtreamCatalogEmptiedError(type);
        return { type, categories, content };
    }

    private async request<T>(
        playlist: PlaylistMeta,
        action: string,
        quiet: boolean
    ): Promise<T[]> {
        const response = await this.data.sendIpcEvent<{
            type?: string;
            payload?: unknown;
        }>(XTREAM_REQUEST, {
            url: normalizeXtreamServerUrl(playlist.serverUrl ?? ''),
            ...(quiet ? { suppressErrorLog: true } : {}),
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
