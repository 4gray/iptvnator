import { libraryFetch } from './native-library-fetch';
import { accessFor } from './cloudflare-access-session';
import type { Source, TvAccessSession } from '@iptvnator/tv/util';
import { librarySource, sameLibrarySource } from './library-sources';
import {
    assertFavoriteState,
    parseFavoriteAddress,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteOperation,
    type FavoriteResult,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { backendUrl } from './backend';
import {
    DEFAULT_PERSONAL_SCOPE,
    parsePersonalScope,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';

export class FavoritesError extends Error {}

/** `/v1/favorites` client; transport errors stay retryable, record writes stay local. */
export class ServerFavorites {
    readonly url: string;
    private readonly scope: PersonalScope;
    constructor(
        url: string,
        private token: string,
        private instanceId: string,
        scope: PersonalScope = DEFAULT_PERSONAL_SCOPE,
        private access?: TvAccessSession
    ) {
        this.url = backendUrl(url);
        this.scope = parsePersonalScope(scope);
    }
    private async request(
        path: string,
        signal: AbortSignal,
        init: RequestInit = {}
    ) {
        if (signal.aborted)
            throw new FavoritesError('Shared favorite request cancelled.');
        if (this.access)
            this.access = await accessFor(
                this.access,
                this.url,
                this.instanceId,
                signal
            );
        const headers =
            init.headers === undefined
                ? new Headers()
                : new Headers(init.headers);
        if (this.access) {
            headers.set('authorization', 'Bearer ' + this.access.accessToken);
            headers.set('x-iptvnator-device-key', this.access.deviceKey);
        } else if (this.token)
            headers.set('authorization', 'Bearer ' + this.token);
        headers.set('x-iptvnator-instance-id', this.instanceId);
        const response = await libraryFetch(
            this.url,
            '/v1' + path,
            this.instanceId,
            {
                ...init,
                signal,
                credentials: 'omit',
                cache: 'no-store',
                redirect: 'error',
                headers,
            }
        );
        if (!response.ok)
            throw new FavoritesError(
                response.status === 401
                    ? 'Server access denied. Check the library access token.'
                    : 'The shared favorites request failed.'
            );
        const result = await response.json();
        if (signal.aborted)
            throw new FavoritesError('Shared favorite request cancelled.');
        return result;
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
        const query = [
            ...(this.scope === DEFAULT_PERSONAL_SCOPE
                ? []
                : [`scope=${encodeURIComponent(this.scope)}`]),
            ...(cursor ? [`cursor=${encodeURIComponent(cursor)}`] : []),
        ].join('&');
        const page = (await this.request(
            `/favorites/sources/${encodeURIComponent(sourceId)}/items${query ? '?' + query : ''}`,
            signal
        )) as FavoriteList;
        if (
            !Array.isArray(page?.entries) ||
            (page.cursor !== undefined && typeof page.cursor !== 'string')
        )
            throw new FavoritesError('Invalid shared favorite list.');
        try {
            for (const entry of page.entries) {
                this.verifyAddress(entry.address, sourceId);
                assertFavoriteState(entry.state);
            }
        } catch {
            throw new FavoritesError('Shared favorite scope mismatch.');
        }
        return page;
    }
    private verifyAddress(value: FavoriteAddress, sourceId?: string) {
        const address = parseFavoriteAddress(value);
        if (
            address.scope !== this.scope ||
            address.instanceId !== this.instanceId ||
            (sourceId !== undefined && address.sourceId !== sourceId)
        )
            throw new FavoritesError('Shared favorite scope mismatch.');
        return address;
    }
    async listAll(sourceId: string, signal: AbortSignal) {
        const entries: FavoriteList['entries'] = [];
        let cursor: string | undefined;
        do {
            const page = await this.list(sourceId, signal, cursor);
            entries.push(...page.entries);
            cursor = page.cursor;
        } while (cursor && !signal.aborted);
        if (signal.aborted)
            throw new FavoritesError('Shared favorite request cancelled.');
        return entries;
    }
    async apply(
        address: FavoriteAddress,
        operation: FavoriteOperation,
        signal: AbortSignal
    ) {
        this.verifyAddress(address);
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
