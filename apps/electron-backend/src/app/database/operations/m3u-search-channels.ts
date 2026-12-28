import type { compileSearchCategoryPolicy } from './search-category-selection';
import {
    Channel,
    channelHiddenTest,
    GLOBAL_SEARCH_CONTENT_TYPES,
    GLOBAL_SEARCH_RESULT_SOURCES,
    isChannelVisibilityState,
    M3uGlobalSearchResult,
    m3uChannelIdentity,
} from '@iptvnator/shared/interfaces';
import { scoreSearchTextMatch } from './content-search.util';
import type { M3uPlaylistSearchRow } from './m3u-global-search';

/**
 * Channels of an M3U document as global search reads, scores and returns
 * them. Shared by the document scan (`content.operations.ts`) and the
 * channel index (`m3u-search-index.operations.ts`), so both produce the
 * same results.
 */
export interface ScoredM3uGlobalSearchResult {
    result: M3uGlobalSearchResult;
    score: number;
}

interface ParsedM3uPlaylistItems {
    items?: unknown;
}

/** The fields of an M3U document that hide channels. */
export interface M3uHiddenFields {
    hiddenGroupTitles?: unknown;
    channelVisibility?: unknown;
}

interface ParsedM3uPlaylistPayload extends M3uHiddenFields {
    playlist?: ParsedM3uPlaylistItems;
    items?: unknown;
}

function normalizeSearchText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }

    return value
        .map((item) => normalizeSearchText(item))
        .filter((item) => item.length > 0);
}

export function m3uVisibilityTests(fields: M3uHiddenFields | null | undefined) {
    const groups = new Set(asStringArray(fields?.hiddenGroupTitles));
    const state = fields?.channelVisibility;
    const hiddenByIdentity = isChannelVisibilityState(state)
        ? channelHiddenTest(state)
        : null;
    return {
        groupHidden: (channel: Channel) => groups.has(channel.group.title),
        channelHidden: (channel: Channel) =>
            hiddenByIdentity?.(m3uChannelIdentity(channel)) ?? false,
    };
}

function m3uChannelHiddenTest(
    fields: M3uHiddenFields | null | undefined
): (channel: Channel) => boolean {
    const visibility = m3uVisibilityTests(fields);
    return (channel) =>
        visibility.groupHidden(channel) || visibility.channelHidden(channel);
}

export function parseM3uPlaylistPayload(
    payload: string | null
): ParsedM3uPlaylistPayload | null {
    if (!payload) {
        return null;
    }

    try {
        const parsed = JSON.parse(payload) as unknown;
        return parsed && typeof parsed === 'object'
            ? (parsed as ParsedM3uPlaylistPayload)
            : null;
    } catch {
        return null;
    }
}

/** Historical search presentation trims group names; retain raw exact category
 * identity separately for synchronized selection, including a genuine ''. */
export interface IndexedM3uChannel extends Channel {
    // null is retained in older exact-group index rows for missing groups.
    readonly categoryGroupId: string | null;
}

function normalizeM3uChannel(value: unknown): IndexedM3uChannel | null {
    if (!value || typeof value !== 'object') {
        return null;
    }

    const source = value as Partial<Channel>;
    const url = normalizeSearchText(source.url);
    const name = normalizeSearchText(source.name);
    if (!url || !name) {
        return null;
    }

    return {
        id: normalizeSearchText(source.id) || url,
        url,
        name,
        group: {
            title: normalizeSearchText(source.group?.title),
        },
        categoryGroupId:
            typeof source.group?.title === 'string' ? source.group.title : '',
        tvg: {
            id: normalizeSearchText(source.tvg?.id),
            name: normalizeSearchText(source.tvg?.name),
            url: normalizeSearchText(source.tvg?.url),
            logo: normalizeSearchText(source.tvg?.logo),
            rec: normalizeSearchText(source.tvg?.rec),
        },
        epgParams: source.epgParams,
        timeshift: source.timeshift,
        catchup: source.catchup,
        http: {
            referrer: normalizeSearchText(source.http?.referrer),
            'user-agent': normalizeSearchText(source.http?.['user-agent']),
            origin: normalizeSearchText(source.http?.origin),
        },
        radio: normalizeSearchText(source.radio),
    };
}

export function getM3uPayloadChannels(
    payload: ParsedM3uPlaylistPayload
): IndexedM3uChannel[] {
    const items = Array.isArray(payload.playlist?.items)
        ? payload.playlist?.items
        : Array.isArray(payload.items)
          ? payload.items
          : [];

    return items
        .map((item) => normalizeM3uChannel(item))
        .filter((item): item is IndexedM3uChannel => item !== null);
}

function scoreM3uChannel(channel: Channel, searchTerm: string): number | null {
    const scores = [
        scoreSearchTextMatch(channel.name, searchTerm),
        scoreSearchTextMatch(channel.tvg.name, searchTerm),
        scoreSearchTextMatch(channel.group.title, searchTerm),
    ].filter((score): score is number => score !== null);

    return scores.length > 0 ? Math.min(...scores) : null;
}

export function toM3uGlobalSearchResult(
    row: Pick<M3uPlaylistSearchRow, 'id' | 'name'>,
    indexed: Channel | IndexedM3uChannel,
    exactGroup = false
): M3uGlobalSearchResult {
    const { categoryGroupId, ...legacy } = indexed as IndexedM3uChannel;
    const channel: Channel =
        exactGroup && typeof categoryGroupId === 'string'
            ? { ...legacy, group: { title: categoryGroupId } }
            : legacy;
    return {
        source_type: GLOBAL_SEARCH_RESULT_SOURCES.M3u,
        content_type: GLOBAL_SEARCH_CONTENT_TYPES.Live,
        playlist_id: row.id,
        playlist_name: row.name,
        channel_id: channel.id,
        stream_url: channel.url,
        group_title: channel.group.title,
        radio: channel.radio,
        poster_url: channel.tvg.logo || null,
        channel,
        id: `${row.id}::${channel.id || channel.url}`,
        category_id: 'm3u',
        title: channel.name || channel.tvg.name || channel.url,
        rating: null,
        added: null,
        xtream_id: -1,
        type: GLOBAL_SEARCH_CONTENT_TYPES.Live,
    };
}

export function buildScoredM3uGlobalSearchResults(
    rows: readonly M3uPlaylistSearchRow[],
    searchTerm: string,
    excludeHidden = false,
    maxResults: number,
    selection?: ReturnType<typeof compileSearchCategoryPolicy>
): ScoredM3uGlobalSearchResult[] {
    const results: ScoredM3uGlobalSearchResult[] = [];

    for (const row of rows) {
        const payload = parseM3uPlaylistPayload(row.payload);
        if (!payload) {
            continue;
        }

        const fields = parseM3uPlaylistPayload(row.documentMeta ?? null);
        const visibility = m3uVisibilityTests(fields ?? payload);
        for (const channel of getM3uPayloadChannels(payload)) {
            if (
                (excludeHidden && visibility.channelHidden(channel)) ||
                (selection
                    ? !selection(
                          row.id,
                          'm3u',
                          'live',
                          channel.categoryGroupId === null
                              ? ''
                              : channel.categoryGroupId,
                          visibility.groupHidden(channel)
                      )
                    : excludeHidden && visibility.groupHidden(channel))
            ) {
                continue;
            }

            const score = scoreM3uChannel(channel, searchTerm);
            if (score === null) {
                continue;
            }

            results.push({
                result: toM3uGlobalSearchResult(
                    row,
                    channel,
                    Boolean(selection)
                ),
                score,
            });

            if (results.length >= maxResults) {
                return results;
            }
        }
    }

    return results;
}
