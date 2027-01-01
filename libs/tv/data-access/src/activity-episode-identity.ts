import { activityAddressKey } from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
    withSeriesContext,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import type { ProviderGateway } from './gateway';
import type { ActivityEntry } from './server-activity';
import { XtreamProvider } from './xtream';

export type ResolvedActivityEpisodes = Map<
    string,
    { item: Media; checkedAt: number }
>;
export const ACTIVITY_EPISODE_LOOKUP_LIMIT = 40;
const REUSE_MS = 5 * 60_000;

export function currentEpisodeMappings(
    entries: ActivityEntry[],
    old?: ResolvedActivityEpisodes
): ResolvedActivityEpisodes {
    const now = Date.now();
    const current: ResolvedActivityEpisodes = new Map();
    for (const entry of entries) {
        const key = activityAddressKey(entry.address);
        const cached = old?.get(key);
        if (cached && now - cached.checkedAt < REUSE_MS)
            current.set(key, cached);
    }
    return current;
}

export function knownActivityMedia(data: UserData) {
    const known = new Map<string, Media>();
    for (const item of [
        ...data.favorites,
        ...data.history.map((p) => p.item),
        ...Object.values(data.positions).map((p) => p.item),
    ]) {
        known.set(item.id, item);
        if (item.parentSeries)
            known.set(item.parentSeries.id, item.parentSeries);
    }
    return { media: known, episodes: indexEpisodes(known.values()) };
}

function episodeKey(sourceId: string, parentId: string, providerId: string) {
    return JSON.stringify([sourceId, parentId, providerId]);
}

function indexEpisodes(candidates: Iterable<Media>) {
    const index = new Map<string, Media[]>();
    for (const item of candidates) {
        if (item.kind !== 'episode' || !item.parentId) continue;
        const key = episodeKey(item.sourceId, item.parentId, item.providerId);
        const matches = index.get(key) ?? [];
        matches.push(item);
        index.set(key, matches);
    }
    return index;
}

function episodeMatches(
    source: Source,
    entry: ActivityEntry,
    index: Map<string, Media[]>
) {
    const content = entry.address.content;
    if (content.provider !== 'xtream' || content.kind !== 'episode') return [];
    return (
        index.get(
            episodeKey(
                source.id,
                identity(source, 'series', content.seriesId),
                content.id
            )
        ) ?? []
    );
}

export function knownActivityEpisode(
    source: Source,
    entry: ActivityEntry,
    known: ReturnType<typeof knownActivityMedia>
) {
    const matches = episodeMatches(source, entry, known.episodes);
    return matches.length === 1
        ? withSeriesContext(
              matches[0],
              known.media.get(matches[0].parentId ?? '')
          )
        : undefined;
}

function recency(entry: ActivityEntry) {
    const played = Date.parse(entry.state.positionMetadata?.playedAt ?? '');
    const updated = Date.parse(entry.state.updatedAt ?? '');
    return Number.isFinite(played)
        ? played
        : Number.isFinite(updated)
          ? updated
          : 0;
}

async function providerEpisodes(
    provider: XtreamProvider,
    source: Source,
    seriesId: string,
    known: Map<string, Media>,
    signal: AbortSignal
) {
    const id = identity(source, 'series', seriesId);
    const parent: Media = {
        id,
        sourceId: source.id,
        providerId: seriesId,
        kind: 'series',
        title: known.get(id)?.title || 'Series',
        raw: {},
    };
    const detail = await provider.details(parent, signal);
    const info = (detail.raw.details as { info?: { name?: unknown } })?.info;
    if (typeof info?.name === 'string' && info.name.trim())
        detail.title = info.name;
    return provider.episodes(detail, signal);
}

/**
 * Resolve unknown remote episode IDs only through their exact provider parent.
 * A refresh shares its budget across sources and never lists whole catalogs.
 * Previous mappings are supplied only by the same verified, consent-owned view.
 */
export async function resolveActivityEpisodes(
    source: Source,
    entries: ActivityEntry[],
    data: UserData,
    gateway: ProviderGateway,
    signal: AbortSignal,
    owns: () => boolean,
    budget: { remaining: number },
    previous?: ResolvedActivityEpisodes,
    onProgress?: (value: ResolvedActivityEpisodes) => void
) {
    const resolved = currentEpisodeMappings(entries, previous);
    const known = knownActivityMedia(data);
    const groups = new Map<string, ActivityEntry[]>();
    const check = () => {
        if (signal.aborted || !owns())
            throw new Error('Activity read cancelled.');
    };
    check();
    for (const entry of [...entries].sort((a, b) => recency(b) - recency(a))) {
        const content = entry.address.content;
        if (content.provider !== 'xtream' || content.kind !== 'episode')
            continue;
        if (knownActivityEpisode(source, entry, known)) continue;
        const key = activityAddressKey(entry.address);
        if (resolved.has(key)) continue;
        const group = groups.get(content.seriesId) ?? [];
        group.push(entry);
        groups.set(content.seriesId, group);
    }
    let failed = groups.size > budget.remaining;
    const selected = Array.from(groups).slice(0, budget.remaining);
    budget.remaining -= selected.length;
    if (!selected.length) return { resolved, failed };
    const provider = new XtreamProvider(source, gateway);
    let next = 0;
    async function worker() {
        while (next < selected.length) {
            check();
            const [seriesId, group] = selected[next++];
            try {
                const episodes = await providerEpisodes(
                    provider,
                    source,
                    seriesId,
                    known.media,
                    signal
                );
                check();
                const index = indexEpisodes(episodes);
                const before = resolved.size;
                for (const entry of group) {
                    const matches = episodeMatches(source, entry, index);
                    if (matches.length !== 1) {
                        failed = true;
                        continue;
                    }
                    // Keep only display/identity, never a potentially stale provider stream.
                    const item = { ...matches[0], raw: {} };
                    resolved.set(activityAddressKey(entry.address), {
                        item,
                        checkedAt: Date.now(),
                    });
                }
                check();
                if (resolved.size > before) onProgress?.(new Map(resolved));
            } catch {
                check();
                failed = true;
            }
        }
    }
    try {
        await Promise.all([worker(), worker()]);
        check();
        return { resolved, failed };
    } finally {
        provider.dispose();
    }
}
