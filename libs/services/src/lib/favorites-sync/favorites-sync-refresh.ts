import {
    assertFavoriteState,
    favoriteAddressKey,
    parseFavoriteAddress,
    type FavoriteAddress,
    type FavoriteList,
    type FavoriteLocalRecord,
    type FavoriteState,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    DEFAULT_PERSONAL_SCOPE,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import { mirroredFavoriteRecord } from './favorites-client-state';
import type { FavoriteClientContext } from './favorites-client-context';
import type { FavoritesSyncClient } from './favorites-sync-client';
import { FavoriteSupersededError } from './favorites-sync-errors';

/** Only a non-Default scope travels on the wire; the Default's requests stay byte-identical. */
const scopeRequest = (scope: PersonalScope): { scope?: PersonalScope } =>
    scope === DEFAULT_PERSONAL_SCOPE ? {} : { scope };

const sameRecord = (
    next: FavoriteLocalRecord,
    current: FavoriteLocalRecord | null
): boolean => JSON.stringify(next) === JSON.stringify(current);

const alreadyMirrored = (
    local: FavoriteLocalRecord,
    server: FavoriteState
): boolean => sameRecord(mirroredFavoriteRecord(local, server), local);

const localRecords = async (client: FavoritesSyncClient, sourceId: string) =>
    new Map(
        (await client.entries(sourceId)).map(
            (row) => [favoriteAddressKey(row.address), row.record] as const
        )
    );

/** The local address of a listed entry; anything outside this scope and source is refused. */
function listedAddress(
    client: FavoritesSyncClient,
    source: FavoriteClientContext,
    entry: FavoriteList['entries'][number]
): FavoriteAddress {
    const remote = parseFavoriteAddress(entry.address);
    assertFavoriteState(entry.state);
    if (
        remote.instanceId !== client.options.instanceId ||
        remote.scope !== client.scope ||
        remote.sourceId !== source.sourceId ||
        source.unverified ||
        remote.sourceIncarnation !==
            (source.serverIncarnation ?? source.sourceIncarnation) ||
        remote.content.provider !== source.provider
    )
        throw new Error('Favorite scope mismatch');
    return { ...remote, sourceIncarnation: source.sourceIncarnation };
}

/** Pull one source's entries for this client's scope into the local store. */
export async function refreshFavorites(
    client: FavoritesSyncClient,
    sourceId: string,
    deliver: boolean
): Promise<void> {
    const generation = client.generation();
    const source = await client.context(sourceId, generation);
    let cursor: string | undefined;
    const seen = new Set<string>();
    // A poll that returns what this renderer already saw stays silent.
    // Compared per client, not against the store: another window sharing
    // it may have mirrored the change first.
    const polled: unknown[] = [source];
    let changed = false;
    // One read of the source's rows; an idle poll writes and re-reads nothing.
    let known: Map<string, FavoriteLocalRecord> | undefined;
    const assertOwned = () => {
        client.current(generation);
        if (
            client.contexts.get(sourceId)?.sourceIncarnation !==
            source.sourceIncarnation
        )
            throw new FavoriteSupersededError();
    };
    do {
        const page = (await client.request(
            {
                operation: 'favorites-list',
                id: sourceId,
                cursor,
                ...scopeRequest(client.scope),
            },
            generation
        )) as FavoriteList;
        if (!Array.isArray(page.entries))
            throw new Error('Invalid favorite list');
        polled.push(page.entries);
        for (const entry of page.entries) {
            const address = listedAddress(client, source, entry);
            known ??= await localRecords(client, sourceId);
            // Also fences the entries skipped below, not only the written ones.
            assertOwned();
            const key = favoriteAddressKey(address);
            const local = known.get(key);
            // Compares whole records: an edit made while opted out keeps the
            // server revision, so revisions alone would miss it.
            if (local && alreadyMirrored(local, entry.state)) continue;
            const written = await client.store.mutate(address, (current) => {
                assertOwned();
                const next = mirroredFavoriteRecord(current, entry.state);
                if (!sameRecord(next, current)) changed = true;
                return next;
            });
            known.set(key, written);
        }
        cursor = page.cursor;
        if (cursor && (typeof cursor !== 'string' || seen.has(cursor)))
            throw new Error('Invalid favorite cursor');
        if (cursor) seen.add(cursor);
    } while (cursor);
    const fingerprint = JSON.stringify(polled);
    if (client.observed.get(sourceId) !== fingerprint) changed = true;
    client.observed.set(sourceId, fingerprint);
    if (deliver) await client.flush();
    if (changed) client.options.changed();
}
