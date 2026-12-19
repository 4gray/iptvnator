import {
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { FavoritesSyncClient } from './favorites-sync-client';

/** A confirmed deletion covers every source, incarnation and consent generation. */
export async function dropMissingFavoriteScope(
    client: FavoritesSyncClient,
    scope: PersonalScope
): Promise<void> {
    const addresses = new Map<string, FavoriteAddress>();
    for (const { address } of await client.store.pending())
        if (
            address.instanceId === client.options.instanceId &&
            address.scope === scope
        )
            addresses.set(favoriteAddressKey(address), address);
    for (const address of addresses.values())
        await client.store.mutate(address, (current) => {
            if (!current) throw new Error('Favorite outbox disappeared');
            return { ...current, pending: [], state: current.base };
        });
}
