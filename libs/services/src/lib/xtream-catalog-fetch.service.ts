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
        for (const type of types) {
            publish(type, 'loading-categories');
            const categories = await this.categories(playlist, type);
            publish(type, 'loading-content');
            const content = await this.content(playlist, type);
            if (!content.length && (await saved?.isSaved(type)))
                throw new XtreamCatalogEmptiedError(type);
            catalogs.push({ type, categories, content });
        }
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
