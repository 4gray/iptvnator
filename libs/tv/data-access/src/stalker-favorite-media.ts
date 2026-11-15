import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import { StalkerPagedCatalog } from '@iptvnator/portal/stalker/client';
import { rows, type Kind, type Media } from '@iptvnator/tv/util';
import { stalkerMediaReference } from './favorites-refs';
import type { StalkerSession } from './stalker-session';
import { unwrap } from './stalker-series';

export async function hydrateSharedStalker(
    item: Media,
    signal: AbortSignal,
    session: StalkerSession,
    toMedia: (raw: Record<string, unknown>, kind: Kind) => Media
) {
    if (!item.raw.sharedReference || item.raw.sharedFavoriteResolved)
        return item;
    const ref = stalkerMediaReference(item);
    if (!ref) return item;
    const key = favoriteReferenceKey(ref);
    const type =
        ref.kind === 'live'
            ? 'itv'
            : ref.kind === 'radio'
              ? 'radio'
              : ref.mode === 'regular'
                ? 'series'
                : 'vod';
    const kind =
        type === 'itv' || type === 'radio'
            ? 'live'
            : type === 'series'
              ? 'series'
              : 'movie';
    let match: { key: string; media: Media } | undefined;
    function collect(data: Record<string, unknown>[], seen?: Set<string>) {
        for (const raw of data) {
            const candidate = toMedia(
                type === 'radio' ? { ...raw, radio: 'true' } : raw,
                kind
            );
            const canonical = stalkerMediaReference(candidate);
            const legacy = stalkerMediaReference(candidate, true);
            if (!canonical) continue;
            const canonicalKey = favoriteReferenceKey(canonical);
            if (seen?.has(canonicalKey)) return false;
            seen?.add(canonicalKey);
            if (
                canonicalKey !== key &&
                (!legacy || favoriteReferenceKey(legacy) !== key)
            )
                continue;
            if (
                match &&
                (match.key !== canonicalKey ||
                    match.media.providerId !== candidate.providerId ||
                    (match.media.raw.cmd &&
                        candidate.raw.cmd &&
                        match.media.raw.cmd !== candidate.raw.cmd))
            )
                throw new Error(
                    'The provider returned ambiguous playback entries.'
                );
            if (!match || candidate.raw.cmd)
                match = { key: canonicalKey, media: candidate };
        }
        return true;
    }
    const resolved = (exact = false) => {
        if (exact && match?.key !== key) return;
        const media = match?.media;
        if (!media || (media.kind !== 'series' && !media.raw.cmd)) return;
        return {
            ...item,
            ...media,
            title: media.title || item.title,
            raw: {
                ...media.raw,
                favoriteContentType: type,
                sharedReference: ref,
                sharedFavoriteResolved: true,
            },
        };
    };
    if (type === 'itv' || type === 'radio') {
        const response = await session
            .request({ type, action: 'get_all_channels' }, signal)
            .catch((error: unknown) => {
                if (signal.aborted) throw error;
                return undefined;
            });
        const channels = rows(unwrap(response));
        const total = (response as { js?: { total_items?: unknown } })?.js
            ?.total_items;
        if (
            channels.length &&
            channels.length === Number(total ?? channels.length) &&
            collect(channels, new Set())
        ) {
            const media = resolved();
            if (media) return media;
        }
        match = undefined;
    }
    const pages = new StalkerPagedCatalog((params, signal) =>
        session.request(params, signal)
    );
    const title = item.title.trim();
    const hint =
        (kind === 'movie' || kind === 'series') &&
        title !== `${ref.kind} ${ref.id}`
            ? title
            : '';
    // shortcut: alias-only matches need a complete scan within 20 pages; use an exact lookup when providers expose one.
    for (const search of hint ? [hint, ''] : ['']) {
        match = undefined;
        let total: number | undefined;
        let received = 0;
        const seen = new Set<string>();
        for (let page = 0; page < 20; page++) {
            const result = await pages
                .load(
                    {
                        type,
                        category: '*',
                        genre: type === 'itv' ? '0' : '*',
                        search,
                    },
                    page,
                    signal
                )
                .catch((failure: unknown) => {
                    if (!search || signal.aborted) throw failure;
                    return undefined;
                });
            if (
                !result ||
                !Number.isSafeInteger(result.total) ||
                (total !== undefined && total !== result.total) ||
                result.data.length !==
                    Math.min(result.pageSize, result.total - received)
            )
                break;
            total = result.total;
            if (!collect(result.data, seen)) break;
            received += result.data.length;
            if (received === total) {
                const media = resolved(!!search);
                if (media) return media;
                break;
            }
        }
    }
    throw new Error('Favorite is unavailable from its provider.');
}
