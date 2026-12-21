import {
    SPORTS_GUIDE_MAX_SPAN_MS,
    type ElectronBridgeSportsGuideRequest,
} from '@iptvnator/shared/interfaces';

const MAX_LOCKED_PLAYLISTS = 500;
const MAX_LOCKED_GROUPS = 2000;
const MAX_TEXT = 300;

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
    };
}
