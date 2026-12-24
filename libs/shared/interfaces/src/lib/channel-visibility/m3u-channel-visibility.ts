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

/** Finds the channel an entry was made for after its key changed. */
class ChannelRematch {
    private readonly keys = new Map<string, string | null>();

    constructor(channels: readonly ChannelIdentity[]) {
        for (const channel of channels) {
            this.index(`name\n${nameInCategory(channel)}`, channel.key);
            if (channel.tvgId) this.index(`tvg\n${channel.tvgId}`, channel.key);
        }
    }

    find(entry: ChannelVisibilityEntry): string | null {
        return (
            this.keys.get(`name\n${nameInCategory(entry)}`) ??
            (entry.tvgId
                ? (this.keys.get(`tvg\n${entry.tvgId}`) ?? null)
                : null)
        );
    }

    /** A hint two channels share identifies neither. */
    private index(hint: string, key: string): void {
        const known = this.keys.get(hint);
        if (known === undefined) this.keys.set(hint, key);
        else if (known !== key) this.keys.set(hint, null);
    }
}

function carryEntries(
    entries: ChannelVisibilityState['entries'],
    after: readonly ChannelIdentity[],
    now: number
): ChannelVisibilityState['entries'] {
    if (Object.keys(entries).length === 0) return entries;
    const current = new Set(after.map((channel) => channel.key));
    const rematch = new ChannelRematch(after);
    const next: ChannelVisibilityState['entries'] = {};
    for (const [key, entry] of Object.entries(entries)) {
        const { goneAt, ...decision } = entry;
        const match = current.has(key) ? key : rematch.find(entry);
        if (match) {
            // A decision made for the address itself wins over a moved one.
            if (match === key || !(match in entries)) next[match] = decision;
        } else if (now - (goneAt ?? now) < GONE_CHANNEL_MS) {
            next[key] = { ...decision, goneAt: goneAt ?? now };
        }
    }
    return next;
}

function collectAdded(
    previous: Record<string, number>,
    before: readonly ChannelIdentity[],
    after: readonly ChannelIdentity[],
    now: number
): Record<string, number> {
    const keys = new Set(before.map((channel) => channel.key));
    const names = new Set(before.map(nameInCategory));
    const current = new Set(after.map((channel) => channel.key));
    const added: Record<string, number> = {};
    for (const [key, at] of Object.entries(previous))
        if (current.has(key) && now - at < NEW_CHANNEL_MS) added[key] = at;
    const fresh = after.filter(
        (channel) =>
            // A rotated token changes the address of a known channel.
            !keys.has(channel.key) && !names.has(nameInCategory(channel))
    );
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
    const next = after.map(m3uChannelIdentity);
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
