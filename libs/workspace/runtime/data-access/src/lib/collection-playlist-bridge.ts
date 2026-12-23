import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
    requirePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';

interface CollectionRuntime<Args extends unknown[]> {
    project<T extends Playlist>(playlist: T): Promise<T>;
    mutate(playlist: Playlist, ...args: Args): Promise<Playlist | null>;
}

/** Both personal collections use the household row only under Default. */
export function collectionPlaylistBridge<Args extends unknown[]>(
    field: 'favorites' | 'recentlyViewed',
    used: () => boolean,
    load: () => Promise<CollectionRuntime<Args>>
) {
    return {
        active: () => activePersonalScope() !== 'shared' || used(),
        project: async <T extends Playlist>(playlist: T): Promise<T> => {
            if (used()) {
                const guard = capturePersonalScopeGuard();
                const runtime = await load();
                guard();
                const result = await runtime.project(playlist);
                guard();
                return result;
            }
            return playlist && activePersonalScope() !== 'shared'
                ? { ...playlist, [field]: [] }
                : playlist;
        },
        mutate: async (playlist: Playlist, ...args: Args) => {
            if (!used()) return null;
            const scope = activePersonalScope();
            const runtime = await load();
            requirePersonalScope(scope);
            return runtime.mutate(playlist, ...args);
        },
    };
}

export async function invokeCollection(
    collection: 'favorites' | 'history',
    source: unknown,
    load: () => Promise<{
        invoke(
            raw: IXtreamDataSource,
            method: string,
            args: unknown[]
        ): Promise<unknown>;
    }>,
    raw: IXtreamDataSource,
    method: string,
    args: unknown[]
) {
    const currentInstance = () => sourceConnection()?.instanceId;
    const guardRead =
        method.startsWith('get') ||
        method.startsWith('supportsPortable') ||
        method === 'isFavorite'
            ? capturePersonalScopeGuard()
            : undefined;
    const current =
        typeof source === 'string'
            ? captureHistoryOwner(
                  currentInstance(),
                  source,
                  currentInstance,
                  collection
              )
            : undefined;
    const runtime = await load();
    guardRead?.();
    if (current && !current())
        throw new Error('Collection action ownership changed.');
    const result = await runtime.invoke(raw, method, args);
    guardRead?.();
    return result;
}
