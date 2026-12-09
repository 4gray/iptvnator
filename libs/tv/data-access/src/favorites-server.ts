import type { Source } from '@iptvnator/tv/util';
import { librarySource, sameLibrarySource } from './library-sources';
import {
    assertFavoriteState,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteOperation,
    type FavoriteResult,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { backendUrl } from './backend';

export class FavoritesError extends Error {}

/** `/v1/favorites` client; transport errors stay retryable, record writes stay local. */
export class ServerFavorites {
    readonly url: string;
    constructor(
        url: string,
        private token: string,
        private instanceId: string
    ) {
        this.url = backendUrl(url);
    }
    private async request(
        path: string,
        signal: AbortSignal,
        init: RequestInit = {}
    ) {
        const response = await fetch(`${this.url}/v1${path}`, {
            ...init,
            signal,
            cache: 'no-store',
            redirect: 'error',
            headers: {
                ...(this.token
                    ? { Authorization: `Bearer ${this.token}` }
                    : {}),
                'x-iptvnator-instance-id': this.instanceId,
                ...init.headers,
            },
        });
        if (!response.ok)
            throw new FavoritesError(
                response.status === 401
                    ? 'Server access denied. Check the library access token.'
                    : 'The shared favorites request failed.'
            );
        return response.json();
    }
    async context(sourceId: string, signal: AbortSignal, source?: Source) {
        const context = (await this.request(
            `/favorites/sources/${encodeURIComponent(sourceId)}`,
            signal
        )) as FavoriteSourceContext;
        if (
            context.sourceId !== sourceId ||
            !context.sourceIncarnation ||
            !['m3u', 'xtream', 'stalker'].includes(context.provider)
        )
            throw new FavoritesError('Invalid shared favorite source.');
        if (source) {
            const document = await this.request(
                `/playlists/${encodeURIComponent(sourceId)}`,
                signal
            );
            const remote = librarySource(document, this.instanceId);
            const sameSource =
                sameLibrarySource(source, remote) ||
                sameLibrarySource({ ...source, endpoint: undefined }, remote) ||
                (source.provider === 'm3u' &&
                    remote.provider === 'm3u' &&
                    !source.url &&
                    !remote.url);
            if (!sameSource)
                throw new FavoritesError(
                    'The source has changed. Refresh the server library first.'
                );
        }
        return context;
    }
    async list(sourceId: string, signal: AbortSignal, cursor?: string) {
        const page = (await this.request(
            `/favorites/sources/${encodeURIComponent(sourceId)}/items${
                cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
            }`,
            signal
        )) as FavoriteList;
        if (!Array.isArray(page.entries))
            throw new FavoritesError('Invalid shared favorite list.');
        return page;
    }
    async listAll(sourceId: string, signal: AbortSignal) {
        const entries: FavoriteList['entries'] = [];
        let cursor: string | undefined;
        do {
            const page = await this.list(sourceId, signal, cursor);
            entries.push(...page.entries);
            cursor = page.cursor;
        } while (cursor && !signal.aborted);
        return entries;
    }
    async apply(
        address: FavoriteAddress,
        operation: FavoriteOperation,
        signal: AbortSignal
    ) {
        const result = (await this.request(`/favorites/operations`, signal, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, operation }),
        })) as FavoriteResult;
        assertFavoriteState(result.state);
        if (!['applied', 'conflict'].includes(result.status))
            throw new FavoritesError('Invalid shared favorite receipt.');
        return result;
    }
}
