import type { Channel } from '../channel.interface';
import {
    emptyChannelVisibility,
    type ChannelIdentity,
    type ChannelVisibilityEntry,
    type ChannelVisibilityState,
} from './channel-visibility.model';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a channel a refresh added counts as new. */
export const NEW_CHANNEL_MS = 7 * DAY_MS;
/** How long a decision waits for a channel the provider removed. */
const GONE_CHANNEL_MS = 90 * DAY_MS;
/** A source that replaced its whole list has no "new" channels to review. */
const MAX_ADDED = 2000;

type M3uChannel = Pick<Channel, 'url' | 'name'> & {
    group?: { title?: string };
    tvg?: { id?: string };
};

/**
 * M3U channels have no id. The address alone is not enough either: separator
 * rows such as "### NEWS ###" usually share one placeholder address.
 */
export function m3uChannelIdentity(channel: M3uChannel): ChannelIdentity {
    const name = (channel.name ?? '').trim();
    const tvgId = channel.tvg?.id?.trim();
    return {
        key: `${(channel.url ?? '').trim()}\n${name}`,
        name,
        category: (channel.group?.title ?? '').trim(),
        ...(tvgId ? { tvgId } : {}),
    };
}

const nameInCategory = (channel: { name?: string; category?: string }) =>
    `${channel.category ?? ''}\n${channel.name ?? ''}`;

interface ChannelMatch extends ChannelIdentity {
    duplicates?: ChannelIdentity[];
}

/** A hint may identify several rows of one key, never two distinct keys. */
function uniqueChannels(
    channels: readonly ChannelIdentity[],
    hint: (channel: ChannelIdentity) => string | undefined
) {
    const index = new Map<string, ChannelMatch | null>();
    for (const channel of channels) {
        const value = hint(channel);
        if (!value) continue;
        const known = index.get(value);
        if (known === undefined) index.set(value, channel);
        else if (known?.key !== channel.key) index.set(value, null);
        else if (known.duplicates) known.duplicates.push(channel);
        else index.set(value, { ...known, duplicates: [known, channel] });
    }
    return index;
}

/** Choose only among rows that matched the same key, name/group or guide id. */
function preferredRow(match: ChannelMatch, entry: ChannelVisibilityEntry) {
    const rows = match.duplicates;
    if (!rows) return match;
    const sameGroup = (row: ChannelIdentity) => row.category === entry.category;
    const sameGuide = (row: ChannelIdentity) => row.tvgId === entry.tvgId;
    return (
        rows.find((row) => sameGroup(row) && sameGuide(row)) ??
        rows.find(sameGroup) ??
        rows.find(sameGuide) ??
        match
    );
}

interface RefreshedChannels {
    rows: readonly ChannelIdentity[];
    byKey: ReadonlyMap<string, ChannelMatch | null>;
    byName: ReadonlyMap<string, ChannelMatch | null>;
}

function expired(entry: ChannelVisibilityEntry, now: number): boolean {
    return entry.goneAt !== undefined && now - entry.goneAt >= GONE_CHANNEL_MS;
}

function carryEntries(
    entries: ChannelVisibilityState['entries'],
    after: RefreshedChannels,
    now: number
): ChannelVisibilityState['entries'] {
    if (Object.keys(entries).length === 0) return entries;
    const byId = uniqueChannels(after.rows, (channel) => channel.tvgId);
    const next: ChannelVisibilityState['entries'] = {};
    for (const [key, entry] of Object.entries(entries)) {
        if (expired(entry, now)) continue;
        const match =
            after.byKey.get(key) ??
            after.byName.get(nameInCategory(entry)) ??
            (entry.tvgId ? byId.get(entry.tvgId) : undefined);
        if (!match) {
            next[key] = { ...entry, goneAt: entry.goneAt ?? now };
            continue;
        }
        // A live decision for the address itself wins over a moved one.
        const direct = entries[match.key];
        if (match.key !== key && direct && !expired(direct, now)) continue;
        // The next refresh must follow the latest name, group and guide id.
        const { name, category, tvgId } = preferredRow(match, entry);
        next[match.key] = {
            hidden: entry.hidden,
            at: entry.at,
            name,
            category,
            ...(tvgId ? { tvgId } : {}),
        };
    }
    return next;
}

function collectAdded(
    previous: Record<string, number>,
    before: readonly ChannelIdentity[],
    after: RefreshedChannels,
    now: number
): Record<string, number> {
    const keys = new Set(before.map((channel) => channel.key));
    const names = uniqueChannels(before, nameInCategory);
    const added: Record<string, number> = {};
    const fresh: ChannelIdentity[] = [];
    for (const channel of after.rows) {
        let at = previous[channel.key];
        if (!keys.has(channel.key)) {
            const name = nameInCategory(channel);
            const old = names.get(name);
            if (old === undefined) fresh.push(channel);
            // Carry the original date only across an unambiguous URL rotation.
            else if (
                old &&
                !after.byKey.has(old.key) &&
                after.byName.get(name)?.key === channel.key
            )
                at = previous[old.key];
        }
        if (at !== undefined && now - at < NEW_CHANNEL_MS)
            added[channel.key] = at;
    }
    if (before.length > 0 && fresh.length <= MAX_ADDED)
        for (const channel of fresh) added[channel.key] = now;
    return added;
}

/** Carries the decisions of an M3U source over a refresh of its channels. */
export function refreshM3uChannelVisibility(
    state: ChannelVisibilityState | undefined,
    before: readonly M3uChannel[],
    after: readonly M3uChannel[],
    now: number
): ChannelVisibilityState | undefined {
    const rows = after.map(m3uChannelIdentity);
    const next: RefreshedChannels = {
        rows,
        byKey: uniqueChannels(rows, (channel) => channel.key),
        byName: uniqueChannels(rows, nameInCategory),
    };
    const added = collectAdded(
        state?.added ?? {},
        before.map(m3uChannelIdentity),
        next,
        now
    );
    if (!state && Object.keys(added).length === 0) return undefined;
    const { added: _previous, ...current } = state ?? emptyChannelVisibility();
    return {
        ...current,
        entries: carryEntries(current.entries, next, now),
        ...(Object.keys(added).length > 0 ? { added } : {}),
    };
}
