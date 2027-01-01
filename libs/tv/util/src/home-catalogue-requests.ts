import { type Kind, type ProviderClient } from './index';

/** The server permits two concurrent cold index builds. Direct providers keep
 * their original parallel Home behaviour. Cancellation never starts a third
 * request after leaving Home. */
export async function loadHomeCatalogues<T>(
    client: Pick<ProviderClient, 'serverBrowsing'>,
    signal: AbortSignal,
    load: (kind: Kind) => Promise<T>
): Promise<T[]> {
    const kinds: Kind[] = ['movie', 'series', 'live'];
    if (!client.serverBrowsing) return Promise.all(kinds.map(load));
    const first = await Promise.all(kinds.slice(0, 2).map(load));
    if (signal.aborted) throw new Error('Home catalogue cancelled.');
    return [...first, await load(kinds[2])];
}
