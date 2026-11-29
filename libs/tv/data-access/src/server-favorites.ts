import type { Playlist } from '@iptvnator/shared/interfaces';
import type { Source } from '@iptvnator/tv/util';
import { librarySource, sameLibrarySource } from './library-sources';
import {
    assertFavoriteState,
    FAVORITES_SYNC_CAPABILITY,
    parseFavoriteAddress,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteOperation,
    type FavoriteResult,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { backendUrl } from './backend';

import { FavoritesError } from './favorites-error';
import { favoriteSnapshotWithoutUrls } from './favorites-refs';
export { FavoritesError };

/** `/v1/favorites` client; transport errors stay retryable, record writes stay local. */
export class ServerFavorites {
    readonly url: string;
    private refusalGeneration = 0;
    private verifiedGeneration: number | undefined;
    private refused: boolean;
    constructor(
        url: string,
        private token: string,
        readonly instanceId: string,
        private readonly access?: {
            refused: boolean;
            save: (refused: boolean) => Promise<void>;
        }
    ) {
        this.url = backendUrl(url);
        this.refused = access?.refused ?? false;
    }

    matches(url: string, token: string, instanceId: string) {
        return (
            this.url === backendUrl(url) &&
            this.token === token &&
            this.instanceId === instanceId
        );
    }

    get canQueueOffline() {
        return !this.refused;
    }

    private async refuseAccess() {
        this.refusalGeneration++;
        this.refused = true;
        await this.access?.save(true);
    }

    private async request(
        path: string,
        signal: AbortSignal,
        init: RequestInit = {}
    ) {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel);
        if (signal.aborted) cancel();
        const timer = setTimeout(cancel, 15000);
        try {
            const response = await fetch(`${this.url}/v1${path}`, {
                ...init,
                signal: controller.signal,
                cache: 'no-store',
                redirect: 'error',
                headers: {
                    ...(path !== '/instance' && this.token
                        ? { Authorization: `Bearer ${this.token}` }
                        : {}),
                    ...(path !== '/instance'
                        ? { 'x-iptvnator-instance-id': this.instanceId }
                        : {}),
                    ...init.headers,
                },
            });
            if (!response.ok) {
                const denied =
                    (path === '/instance' && response.status < 500) ||
                    response.status === 401 ||
                    response.status === 403;
                if (denied) await this.refuseAccess();
                const body = await response.json().catch(() => null);
                if (!denied && body?.code === 'instance_changed')
                    await this.refuseAccess();
                throw new FavoritesError(
                    response.status === 401
                        ? 'Server access denied. Check the library access token.'
                        : 'The shared favorites request failed.',
                    typeof body?.code === 'string' ? body.code : undefined,
                    response.status >= 500,
                    denied || body?.code === 'instance_changed'
                );
            }
            return await response.json().catch(async (failure: unknown) => {
                if (
                    controller.signal.aborted ||
                    !(failure instanceof SyntaxError)
                )
                    throw failure;
                if (path === '/instance') await this.refuseAccess();
                throw new FavoritesError('Invalid shared favorites response.');
            });
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
        }
    }

    async verify(signal: AbortSignal) {
        const generation = this.refusalGeneration;
        const info = await this.request('/instance', signal);
        if (
            info?.service !== 'iptvnator' ||
            info.apiVersion !== 1 ||
            info.storage !== 'server' ||
            info.instanceId !== this.instanceId
        ) {
            await this.refuseAccess();
            throw new FavoritesError(
                'The server library has changed. Reconnect to continue.'
            );
        }
        if (
            !Array.isArray(info.capabilities) ||
            !info.capabilities.includes(FAVORITES_SYNC_CAPABILITY)
        ) {
            await this.refuseAccess();
            throw new FavoritesError(
                'Update the server to share favorites.',
                'unsupported_capability'
            );
        }
        if (!signal.aborted && generation === this.refusalGeneration)
            this.verifiedGeneration = generation;
    }

    async context(sourceId: string, signal: AbortSignal) {
        const generation = this.refusalGeneration;
        const context = (await this.request(
            `/favorites/sources/${encodeURIComponent(sourceId)}`,
            signal
        )) as FavoriteSourceContext;
        if (
            context?.sourceId !== sourceId ||
            typeof context.sourceIncarnation !== 'string' ||
            !context.sourceIncarnation ||
            !['m3u', 'xtream', 'stalker'].includes(context.provider)
        )
            throw new FavoritesError('Invalid shared favorite source.');
        if (
            this.refused &&
            !signal.aborted &&
            generation === this.refusalGeneration &&
            generation === this.verifiedGeneration
        ) {
            await this.access?.save(false);
            if (generation === this.refusalGeneration) this.refused = false;
        }
        return context;
    }
    async verifySource(source: Source, signal: AbortSignal) {
        const view =
            source.provider === 'm3u' && !source.m3uItems ? '?view=meta' : '';
        const document = (await this.request(
            `/playlists/${encodeURIComponent(source.libraryId!)}${view}`,
            signal
        )) as Playlist;
        const remote = librarySource(document, this.instanceId);
        const same =
            source.m3uItems && remote.m3uItems
                ? JSON.stringify(source.m3uItems) ===
                  JSON.stringify(remote.m3uItems)
                : sameLibrarySource({ ...source, endpoint: undefined }, remote);
        if (!same || remote.libraryId !== source.libraryId)
            throw new FavoritesError(
                'Refresh the server sources to continue.',
                'source_changed'
            );
    }

    async list(sourceId: string, signal: AbortSignal, cursor?: string) {
        const page = (await this.request(
            `/favorites/sources/${encodeURIComponent(sourceId)}/items${
                cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
            }`,
            signal
        )) as FavoriteList;
        if (
            !Array.isArray(page?.entries) ||
            (page.cursor !== undefined &&
                (typeof page.cursor !== 'string' ||
                    !page.cursor ||
                    page.cursor === cursor))
        )
            throw new FavoritesError('Invalid shared favorite list.');
        for (const entry of page.entries) {
            const address = parseFavoriteAddress(entry.address);
            assertFavoriteState(entry.state);
            if (
                address.instanceId !== this.instanceId ||
                address.sourceId !== sourceId
            )
                throw new FavoritesError('Shared favorite scope mismatch.');
        }
        return page;
    }
    async listAll(sourceId: string, signal: AbortSignal) {
        const entries: FavoriteList['entries'] = [];
        const seen = new Set<string>();
        let cursor: string | undefined;
        do {
            const page = await this.list(sourceId, signal, cursor);
            entries.push(...page.entries);
            cursor = page.cursor;
            if (cursor && seen.has(cursor))
                throw new FavoritesError('Invalid shared favorite cursor.');
            if (cursor) seen.add(cursor);
        } while (cursor);
        return entries;
    }

    async apply(
        address: FavoriteAddress,
        operation: FavoriteOperation,
        signal: AbortSignal
    ) {
        const snapshot =
            operation.snapshot &&
            favoriteSnapshotWithoutUrls(operation.snapshot);
        const result = (await this.request(`/favorites/operations`, signal, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                address,
                operation: { ...operation, snapshot },
            }),
        })) as FavoriteResult;
        assertFavoriteState(result.state);
        if (!['applied', 'conflict'].includes(result.status))
            throw new FavoritesError('Invalid shared favorite receipt.');
        return result;
    }
}
