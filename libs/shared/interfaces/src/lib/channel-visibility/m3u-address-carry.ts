import type { Channel } from '../channel.interface';
import {
    isM3uRecentlyViewedItem,
    type PlaylistRecentlyViewedItem,
} from '../playlist-recently-viewed.interface';
import { m3uChannelIdentity } from './m3u-channel-visibility';

type M3uChannel = Pick<Channel, 'url' | 'name'> & {
    group?: { title?: string };
    tvg?: { id?: string };
};

interface ChannelHint {
    name: string;
    category: string;
    tvgId?: string;
}

type AddressRow = ChannelHint & { url: string };

const nameInCategory = (channel: ChannelHint) =>
    `${channel.category}\n${channel.name}`;

/** `null` marks a value that several different entries share. */
function indexUnique<T>(
    rows: readonly T[],
    key: (row: T) => string | undefined,
    same: (a: T, b: T) => boolean
): Map<string, T | null> {
    const index = new Map<string, T | null>();
    for (const row of rows) {
        const value = key(row);
        if (!value) continue;
        const known = index.get(value);
        if (known === undefined) index.set(value, row);
        else if (known && !same(known, row)) index.set(value, null);
    }
    return index;
}

/**
 * Favorites and history of an M3U source name a channel by its address. A
 * provider that rotates a token in the address would orphan them on every
 * refresh, so an address that is gone follows its channel the way a hide
 * decision does: by name and group, then by guide id, and only when exactly
 * one refreshed address answers. Anything else keeps the old address, which
 * matches again if the provider brings it back.
 */
export function m3uAddressCarrier(
    before: readonly M3uChannel[],
    after: readonly M3uChannel[]
): (url: string, hint?: ChannelHint) => string {
    const sameAddress = (a: AddressRow, b: AddressRow) => a.url === b.url;
    const rows: AddressRow[] = after.map((channel) => ({
        ...m3uChannelIdentity(channel),
        url: (channel.url ?? '').trim(),
    }));
    const live = new Set(rows.map((row) => row.url));
    const byName = indexUnique<AddressRow>(rows, nameInCategory, sameAddress);
    const byGuide = indexUnique<AddressRow>(
        rows,
        (row) => row.tvgId,
        sameAddress
    );
    const known = indexUnique<AddressRow>(
        before.map((channel) => ({
            ...m3uChannelIdentity(channel),
            url: (channel.url ?? '').trim(),
        })),
        (row) => row.url,
        (a, b) => nameInCategory(a) === nameInCategory(b)
    );
    return (url, hint) => {
        const address = url.trim();
        if (!address || live.has(address)) return url;
        const channel = known.get(address) ?? hint;
        if (!channel) return url;
        const match: AddressRow | null | undefined =
            byName.get(nameInCategory(channel)) ??
            (channel.tvgId ? byGuide.get(channel.tvgId) : undefined);
        return match?.url || url;
    };
}

/** The first entry of an address wins; the order is kept. */
export function carryM3uFavorites<T>(
    favorites: T[] | undefined,
    carry: (url: string) => string
): T[] | undefined {
    if (!favorites) return favorites;
    const seen = new Set<string>();
    const next: T[] = [];
    let changed = false;
    for (const favorite of favorites) {
        if (typeof favorite !== 'string') {
            next.push(favorite);
            continue;
        }
        const moved = carry(favorite);
        changed ||= moved !== favorite;
        if (seen.has(moved)) continue;
        seen.add(moved);
        next.push(moved as T);
    }
    return changed ? next : favorites;
}

export function carryM3uHistory(
    history: PlaylistRecentlyViewedItem[] | undefined,
    carry: (url: string, hint?: ChannelHint) => string
): PlaylistRecentlyViewedItem[] | undefined {
    if (!history) return history;
    const seen = new Set<string>();
    const next: PlaylistRecentlyViewedItem[] = [];
    let changed = false;
    for (const item of history) {
        if (!isM3uRecentlyViewedItem(item)) {
            next.push(item);
            continue;
        }
        const tvgId = item.tvg_id?.trim();
        const url = carry(item.url, {
            name: (item.title ?? '').trim(),
            category: (item.group_title ?? '').trim(),
            ...(tvgId ? { tvgId } : {}),
        });
        if (url === item.url) {
            if (!seen.has(url)) next.push(item);
            seen.add(url);
            continue;
        }
        changed = true;
        if (seen.has(url)) continue;
        seen.add(url);
        next.push({ ...item, url, id: item.id === item.url ? url : item.id });
    }
    return changed ? next : history;
}
