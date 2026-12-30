import type { Channel, Playlist } from '@iptvnator/shared/interfaces';
import {
    favoriteReferenceKey,
    m3uFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';

type IndexedChannel = Partial<Channel> & Pick<Channel, 'url'>;

/** Position of the last channel with each URL; the build hashes every URL. */
async function hashPositions(
    urls: readonly string[]
): Promise<ReadonlyMap<string, number>> {
    const positions = new Map<string, number>();
    for (const [position, url] of urls.entries())
        if (url)
            positions.set(
                favoriteReferenceKey(await m3uFavoriteReference(url)),
                position
            );
    return positions;
}

function sameUrls(
    urls: readonly string[],
    channels: readonly Partial<Channel>[]
): boolean {
    if (urls.length !== channels.length) return false;
    for (let i = 0; i < urls.length; i++)
        if (urls[i] !== (channels[i].url ?? '')) return false;
    return true;
}

/**
 * One URL-hash index per source, reused only for the exact URL sequence it was
 * built from. Revisions and dates cannot decide that: the rows of one source
 * carry different metadata depending on how they were read.
 */
export class M3uChannelUrlIndex {
    private readonly indexes = new Map<
        string,
        {
            urls: readonly string[];
            positions: Promise<ReadonlyMap<string, number>>;
        }
    >();

    /** Finds channels of this very row by their portable reference key. */
    async lookup(
        source: Playlist
    ): Promise<(key: string) => IndexedChannel | undefined> {
        const channels = (source.playlist?.items ??
            source.items ??
            []) as IndexedChannel[];
        const positions = await this.positions(source._id, channels);
        return (key) => {
            const position = positions.get(key);
            return position === undefined ? undefined : channels[position];
        };
    }

    private positions(
        sourceId: string,
        channels: readonly Partial<Channel>[]
    ): Promise<ReadonlyMap<string, number>> {
        const cached = this.indexes.get(sourceId);
        if (cached && sameUrls(cached.urls, channels)) return cached.positions;
        const urls = channels.map((channel) => channel.url ?? '');
        const positions = hashPositions(urls);
        this.indexes.set(sourceId, { urls, positions });
        positions.catch(() => {
            if (this.indexes.get(sourceId)?.positions === positions)
                this.indexes.delete(sourceId);
        });
        return positions;
    }
}
