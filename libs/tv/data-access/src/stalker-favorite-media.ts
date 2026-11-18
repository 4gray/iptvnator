import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    completeStalkerBulkRows,
    stalkerFavoritePageComplete,
    StalkerPagedCatalog,
    hasStalkerLinkFlagEvidence,
    resolveStalkerStaticPlaybackUrl,
} from '@iptvnator/portal/stalker/client';
import { isStalkerRadioItem } from '@iptvnator/shared/interfaces';
import { text, type Kind, type Media } from '@iptvnator/tv/util';
import { stalkerMediaReference } from './favorites-refs';
import { StalkerSessionError, type StalkerRequests } from './stalker-session';

export function stalkerStaticPlaybackUrl(item: Media, cmd: string) {
    const flags =
        isStalkerRadioItem(item.raw) && !hasStalkerLinkFlagEvidence(item.raw)
            ? { ...item.raw, use_http_tmp_link: 0, use_load_balancing: 0 }
            : item.raw;
    return resolveStalkerStaticPlaybackUrl(flags, cmd);
}

export async function hydrateSharedStalker(
    item: Media,
    signal: AbortSignal,
    session: StalkerRequests,
    toMedia: (raw: Record<string, unknown>, kind: Kind) => Media
) {
    if (!item.raw.sharedReference) return item;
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
    let observed: string | undefined;
    let duplicate = false;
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
            if (seen?.has(canonicalKey)) duplicate = true;
            seen?.add(canonicalKey);
            if (
                canonicalKey !== key &&
                (!legacy || favoriteReferenceKey(legacy) !== key)
            )
                continue;
            const identity = JSON.stringify([
                canonicalKey,
                candidate.providerId,
            ]);
            if (observed && observed !== identity)
                throw new Error(
                    'The provider returned ambiguous playback entries.'
                );
            observed = identity;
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
        if (duplicate && match?.key !== key) return;
        if (exact && match?.key !== key) return;
        const media = match?.media;
        const needsCommand = ref.kind !== 'series' || ref.mode === 'embedded';
        if (!media || (needsCommand && !text(media.raw.cmd).trim())) return;
        return {
            ...item,
            ...media,
            title: media.title || item.title,
            raw: {
                ...media.raw,
                favoriteContentType: type,
                sharedFavoriteIncarnation: item.raw.sharedFavoriteIncarnation,
                sharedReference: ref,
            },
        };
    };
    let bulk: Media | undefined;
    if (type === 'itv' || type === 'radio') {
        const response = await session
            .request({ type, action: 'get_all_channels' }, signal)
            .catch((error: unknown) => {
                if (signal.aborted || error instanceof StalkerSessionError)
                    throw error;
                return undefined;
            });
        const channels = completeStalkerBulkRows(response);
        if (collect(channels, new Set())) {
            // Bulk listings may omit entire genres.
            bulk = resolved(true);
        }
        match = undefined;
        duplicate = false;
    }
    const pages = new StalkerPagedCatalog((params, signal) =>
        session.request(params, signal)
    );
    const title = item.title.trim();
    const hint = title === `${ref.kind} ${ref.id}` ? '' : title;
    const globalGenre = '*';
    const savedGenre = item.kind === 'live' ? item.category?.trim() : undefined;
    const genres = [
        ...new Set([
            globalGenre,
            ...(type === 'itv' ? ['0'] : []),
            ...(savedGenre ? [savedGenre] : []),
        ]),
    ];
    // shortcut: alias-only matches need a complete scan within 20 pages; use an exact lookup when providers expose one.
    const searches = hint ? ['', hint] : [''];
    for (const search of searches)
        for (const genre of genres) {
            match = undefined;
            duplicate = false;
            let total: number | undefined;
            let received = 0;
            const seen = new Set<string>();
            for (let page = 0; page < 20; page++) {
                const result = await pages
                    .loadFavoritePage(
                        {
                            type,
                            category: genre === globalGenre ? '*' : genre,
                            genre,
                            search,
                        },
                        page,
                        signal
                    )
                    .catch((failure: unknown) => {
                        if (
                            signal.aborted ||
                            failure instanceof StalkerSessionError ||
                            (!bulk &&
                                search === searches[searches.length - 1] &&
                                genre === genres[genres.length - 1])
                        )
                            throw failure;
                        return undefined;
                    });
                if (!result) break;
                collect(result.data, seen);
                const complete = stalkerFavoritePageComplete(
                    result,
                    received,
                    total
                );
                if (complete === undefined) break;
                if (result.totalKnown) total = result.total;
                received += result.data.length;
                const exact = resolved(true) ?? bulk;
                if (page === 19 && !search && genre === globalGenre && exact)
                    return exact;
                if (complete) {
                    const media = resolved(!!search || genre !== globalGenre);
                    if (media) return media;
                    if (!search && genre === globalGenre && bulk) return bulk;
                    break;
                }
            }
        }
    if (bulk) return bulk;
    throw new Error('Favorite is unavailable from its provider.');
}
