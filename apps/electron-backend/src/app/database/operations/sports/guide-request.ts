import {
    SPORTS_GUIDE_MAX_SPAN_MS,
    type ElectronBridgeSportsGuideRequest,
    type SportsFollows,
} from '@iptvnator/shared/interfaces';

const MAX_LOCKED_PLAYLISTS = 500;
const MAX_LOCKED_GROUPS = 2000;
const MAX_FOLLOWS = 200;
const MAX_TEXT = 300;
const MAX_SPORT = 64;
const MAX_LEAGUE = 200;
const MAX_OFFSET_MS = 48 * 60 * 60 * 1000;

function lockedGroups(value: unknown): Record<string, string[]> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const result: Record<string, string[]> = {};
    for (const [id, titles] of Object.entries(value).slice(
        0,
        MAX_LOCKED_PLAYLISTS
    )) {
        if (!Array.isArray(titles) || id.length > MAX_TEXT) continue;
        const list = titles
            .filter(
                (title): title is string =>
                    typeof title === 'string' && title.length <= MAX_TEXT
            )
            .slice(0, MAX_LOCKED_GROUPS);
        if (list.length) result[id] = list;
    }
    return Object.keys(result).length ? result : undefined;
}

/** An app language tag such as `ru` or `pt-BR`; anything else is dropped. */
function localeOf(value: unknown): { locale?: string } {
    return typeof value === 'string' &&
        /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(value)
        ? { locale: value }
        : {};
}

function boundedText(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed && trimmed.length <= max ? trimmed : undefined;
}

function boundedKeys(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter(
            (item): item is string =>
                typeof item === 'string' &&
                item.length > 0 &&
                item.length <= MAX_TEXT
        )
        .slice(0, MAX_FOLLOWS);
}

function followsOf(value: unknown): SportsFollows | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const raw = value as Partial<Record<keyof SportsFollows, unknown>>;
    return {
        teams: boundedKeys(raw.teams),
        leagues: boundedKeys(raw.leagues),
        pins: boundedKeys(raw.pins),
    };
}

function offsetOf(value: unknown): number | undefined {
    const offset = Number(value);
    return Number.isFinite(offset) &&
        offset !== 0 &&
        Math.abs(offset) <= MAX_OFFSET_MS
        ? offset
        : undefined;
}

/** The screen's filters, bounded; an invalid one is left out. */
function filtersOf(
    value: Partial<ElectronBridgeSportsGuideRequest> | null | undefined
): Partial<ElectronBridgeSportsGuideRequest> {
    const sport = boundedText(value?.sport, MAX_SPORT);
    const league = boundedText(value?.league, MAX_LEAGUE);
    const query = boundedText(value?.query, MAX_TEXT);
    const mineOnly = value?.mineOnly === true;
    const follows = mineOnly ? followsOf(value?.follows) : undefined;
    const displayOffsetMs = offsetOf(value?.displayOffsetMs);
    return {
        ...(sport ? { sport } : {}),
        ...(league ? { league } : {}),
        ...(query ? { query } : {}),
        ...(value?.air === 'live' || value?.air === 'replay'
            ? { air: value.air }
            : {}),
        ...(mineOnly ? { mineOnly: true } : {}),
        ...(follows ? { follows } : {}),
        ...(displayOffsetMs !== undefined ? { displayOffsetMs } : {}),
    };
}

/**
 * A sanitised request, or null when nothing can be asked. Runs in the main
 * process: the worker only ever sees bounded, typed values.
 */
export function normalizeSportsGuideRequest(
    request: unknown
): ElectronBridgeSportsGuideRequest | null {
    const value = request as Partial<ElectronBridgeSportsGuideRequest> | null;
    const fromMs = Number(value?.fromMs);
    const toMs = Number(value?.toMs);
    const nowMs = Number(value?.nowMs);
    if (
        ![fromMs, toMs, nowMs].every(Number.isFinite) ||
        toMs <= fromMs ||
        toMs - fromMs > SPORTS_GUIDE_MAX_SPAN_MS ||
        Math.abs(fromMs) > 8.64e15 - SPORTS_GUIDE_MAX_SPAN_MS * 10
    )
        return null;
    const playlistId =
        typeof value?.playlistId === 'string' &&
        value.playlistId.length <= MAX_TEXT
            ? value.playlistId
            : '';
    const locked = lockedGroups(value?.lockedM3uGroups);
    return {
        fromMs,
        toMs,
        nowMs,
        ...(playlistId ? { playlistId } : {}),
        selection: value?.selection === 'all' ? 'all' : 'confirmed',
        remainingOnly: value?.remainingOnly === true,
        ...(locked ? { lockedM3uGroups: locked } : {}),
        withholdCatalog: value?.withholdCatalog === true,
        refresh: value?.refresh === true,
        ...localeOf(value?.locale),
        ...filtersOf(value),
    };
}
