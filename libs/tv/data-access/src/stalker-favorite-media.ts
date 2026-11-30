import {
    favoriteReferenceKey,
    hasStalkerRadioTypeConflict,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { isStalkerRadioItem } from '@iptvnator/shared/interfaces';
import {
    completeStalkerBulkRows,
    stalkerBulkRows,
    stalkerFavoritePageComplete,
    StalkerPagedCatalog,
    hasStalkerLinkFlagEvidence,
    resolveStalkerStaticPlaybackUrl,
} from '@iptvnator/portal/stalker/client';
import { text, type Kind, type Media } from '@iptvnator/tv/util';
import { stalkerMediaReference } from './favorites-refs';
import {
    StalkerSessionError,
    StalkerUnsupportedMethodError,
    type StalkerRequests,
} from './stalker-session';
import { ProviderRequestError } from './transport';

export function stalkerStaticPlaybackUrl(item: Media, cmd: string) {
    const flags =
        item.raw.origin === 'radio' && !hasStalkerLinkFlagEvidence(item.raw)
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
    const type =
        ref.kind === 'live'
            ? 'itv'
            : ref.kind === 'radio'
              ? 'radio'
              : ref.mode === 'regular'
                ? 'series'
                : 'vod';
    const match = await findSharedStalker(
        item,
        ref,
        type,
        signal,
        session,
        toMedia
    );
    if (match) return match;
    if (ref.kind === 'radio') {
        const itvRadio = await findSharedStalker(
            item,
            ref,
            'itv',
            signal,
            session,
            toMedia
        );
        if (itvRadio) return itvRadio;
    }
    throw new Error('Favorite is unavailable from its provider.');
}

async function findSharedStalker(
    item: Media,
    ref: Extract<FavoriteReference, { provider: 'stalker' }>,
    type: 'itv' | 'radio' | 'series' | 'vod',
    signal: AbortSignal,
    session: StalkerRequests,
    toMedia: (raw: Record<string, unknown>, kind: Kind) => Media
) {
    const key = favoriteReferenceKey(ref);
    const itvRadio = type === 'itv' && ref.kind === 'radio';
    const kind =
        type === 'itv' || type === 'radio'
            ? 'live'
            : type === 'series'
              ? 'series'
              : 'movie';
    let match: { key: string; media: Media } | undefined;
    let observed: { key: string; media: Media } | undefined;
    let duplicate = false;
    const candidates = new WeakMap<Record<string, unknown>, Media>();
    function candidateFor(raw: Record<string, unknown>) {
        const cached = candidates.get(raw);
        if (cached) return cached;
        const candidate = toMedia(
            type === 'radio' ? { ...raw, radio: 'true' } : raw,
            kind
        );
        candidates.set(raw, candidate);
        return candidate;
    }
    const referenceFor = (row: Record<string, unknown>) =>
        stalkerMediaReference(candidateFor(row));
    function collect(
        data: Record<string, unknown>[],
        seen?: Set<string>,
        eligible = true
    ) {
        for (const raw of data) {
            if (
                (ref.kind === 'radio' && hasStalkerRadioTypeConflict(raw)) ||
                (itvRadio && !isStalkerRadioItem(raw))
            )
                continue;
            const candidate = candidateFor(raw);
            const canonical = stalkerMediaReference(candidate);
            const legacy = itvRadio
                ? undefined
                : stalkerMediaReference(candidate, true);
            if (!canonical) continue;
            const canonicalKey = favoriteReferenceKey(canonical);
            if (seen?.has(canonicalKey)) duplicate = true;
            seen?.add(canonicalKey);
            if (
                canonicalKey !== key &&
                (!legacy || favoriteReferenceKey(legacy) !== key)
            )
                continue;
            const command = text(candidate.raw.cmd).trim();
            const previousCommand = text(observed?.media.raw.cmd).trim();
            if (
                observed &&
                (observed.key !== canonicalKey ||
                    observed.media.providerId !== candidate.providerId ||
                    (previousCommand && command && previousCommand !== command))
            )
                throw new Error(
                    'The provider returned ambiguous playback entries.'
                );
            if (!observed || command)
                observed = { key: canonicalKey, media: candidate };
            if (eligible && (!match || command))
                match = { key: canonicalKey, media: candidate };
        }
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
                origin: type,
                favoriteContentType: ref.kind === 'radio' ? 'radio' : type,
                localFavoriteArchive: item.raw.localFavoriteArchive,
                sharedFavoriteEditIncarnation:
                    item.raw.sharedFavoriteEditIncarnation,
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
        collect(stalkerBulkRows(response), new Set());
        if (completeStalkerBulkRows(response, referenceFor).length) {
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
    let boundedExact: Media | undefined;
    for (const search of searches)
        for (const genre of genres) {
            match = undefined;
            duplicate = false;
            let total: number | undefined;
            let received = 0;
            let incomplete = false;
            const seen = new Set<string>();
            const seenRows = new Set<string>();
            let page = 0;
            for (; page < 20; page++) {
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
                            !signal.aborted &&
                            type === 'radio' &&
                            (failure instanceof StalkerUnsupportedMethodError ||
                                (failure instanceof ProviderRequestError &&
                                    failure.upstream &&
                                    failure.status === 501))
                        )
                            return 'unsupported' as const;
                        if (
                            signal.aborted ||
                            failure instanceof StalkerSessionError ||
                            (!bulk &&
                                !boundedExact &&
                                search === searches[searches.length - 1] &&
                                genre === genres[genres.length - 1])
                        )
                            throw failure;
                        return undefined;
                    });
                if (result === 'unsupported') return bulk ?? boundedExact;
                if (!result) break;
                const observed = seenRows.size;
                const complete = stalkerFavoritePageComplete(
                    result,
                    received,
                    total,
                    seenRows,
                    incomplete && result.data.length
                        ? page * result.pageSize
                        : received,
                    referenceFor
                );
                collect(result.data, seen, complete !== undefined);
                if (complete === undefined) {
                    incomplete = true;
                    // Only a well-formed short page advances its advertised range.
                    if (
                        result.totalKnown &&
                        (total === undefined || total === result.total) &&
                        result.data.length > 0 &&
                        result.data.length < result.pageSize &&
                        seenRows.size > observed
                    ) {
                        total = result.total;
                        received += result.pageSize;
                    }
                    if (!search && genre === globalGenre) continue;
                    break;
                }
                if (result.totalKnown) total = result.total;
                received += result.data.length;
                if (page === 19 && !search && genre === globalGenre) {
                    const exact = resolved(true) ?? bulk;
                    if (exact) return exact;
                }
                if (complete) {
                    const media = resolved(
                        incomplete || !!search || genre !== globalGenre
                    );
                    if (media) return media;
                    if (!search && genre === globalGenre && bulk) return bulk;
                    break;
                }
            }
            if (page === 20 && !search && genre === globalGenre)
                boundedExact = resolved(true);
        }
    return bulk ?? boundedExact;
}
