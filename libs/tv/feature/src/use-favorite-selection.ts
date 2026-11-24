import { useRef } from 'preact/hooks';
import {
    editLocalFavorite,
    favoriteEditKey,
    favoriteItems,
    isFavoriteIn,
    matchingFavorites,
    hasAmbiguousXtreamIdentity,
    scopeFavoriteSelection,
    verifyXtreamFavoriteSelection,
    xtreamMediaFavoriteHints,
    type UserDataRepository,
} from '@iptvnator/tv/data-access';
import {
    favoriteSourceContext,
    type Media,
    type ProviderClient,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import {
    ownsLibrary,
    ownsSource,
    favoriteEditScope,
    favoriteSelectionIncarnation,
} from './favorites-network';

type IntentScope = { start: UserData; source?: Source; shared: boolean };
type FavoriteIntent = IntentScope & {
    item: Media;
    member: boolean;
    client?: ProviderClient;
};
const ownsIntent = (data: UserData, intent: IntentScope) =>
    (!intent.shared || ownsLibrary(data, intent.start)) &&
    (!intent.source || ownsSource(data, intent.source));

export function useFavoriteSelection(
    repo: UserDataRepository,
    provider: { current?: ProviderClient },
    local: Pick<ReturnType<typeof useUserData>, 'favorite' | 'favoriteNotice'>,
    toggle: (
        item: Media,
        start: UserData,
        desired: boolean,
        selection: Media,
        verified: WeakMap<object, string>
    ) => Promise<boolean>
) {
    const queues = useRef(new Map<string, Promise<void>>());
    const pending = useRef(new Map<string, FavoriteIntent[]>());
    const verified = useRef(new WeakMap<object, string>());
    async function apply(intent: FavoriteIntent) {
        const { start, source, shared, member, client } = intent;
        let item = intent.item;
        if (!ownsIntent(repo.data, intent)) return;
        const context = source?.libraryId
            ? favoriteSourceContext(start, source.libraryId)
            : undefined;
        if (
            !member &&
            item.raw.localFavoriteArchive === true &&
            favoriteSelectionIncarnation(item) !== context?.sourceIncarnation
        ) {
            await local.favorite(item, false, start);
            return;
        }
        if (
            source?.provider === 'xtream' &&
            (item.kind === 'movie' || (item.kind === 'series' && member))
        ) {
            const ambiguous = hasAmbiguousXtreamIdentity(item, repo.data);
            const known = matchingFavorites(
                favoriteItems(repo.data),
                item,
                'xtream'
            ).map(xtreamMediaFavoriteHints);
            if (ambiguous || (item.kind === 'movie' && known.length)) {
                item = scopeFavoriteSelection(
                    await verifyXtreamFavoriteSelection(
                        item,
                        known.length
                            ? {
                                  tmdbId: known.find((hint) => hint.tmdbId)
                                      ?.tmdbId,
                                  releaseYear: known.find(
                                      (hint) => hint.releaseYear
                                  )?.releaseYear,
                              }
                            : undefined,
                        client,
                        new AbortController().signal
                    ),
                    repo.data
                );
                if (hasAmbiguousXtreamIdentity(item, repo.data))
                    throw new Error(
                        'Movie identity is ambiguous. Open its details and retry.'
                    );
            }
        }
        if (!ownsIntent(repo.data, intent)) return;
        if (
            !shared ||
            !(await toggle(item, start, member, intent.item, verified.current))
        )
            await local.favorite(item, member, start);
        local.favoriteNotice.clearError('Retry favorite identity');
    }
    return async function edit(item: Media, desired?: boolean) {
        const start = repo.data;
        item = scopeFavoriteSelection(item, start);
        const source = start.sources.find(
            (source) => source.id === item.sourceId
        );
        const scope = {
            start,
            source,
            shared:
                start.favoritesMode === 'shared' &&
                !!start.library &&
                !!source?.libraryId &&
                item.kind !== 'episode',
        };
        const key = favoriteEditKey(item, source?.provider);
        let intent: FavoriteIntent | undefined;
        let job: Promise<void> | undefined;
        let member = desired;
        try {
            let projected = { ...start, favorites: favoriteItems(start) };
            for (const queued of pending.current.get(key) ?? []) {
                const previous = source?.libraryId
                    ? favoriteSourceContext(queued.start, source.libraryId)
                          ?.sourceIncarnation
                    : undefined;
                const captured = favoriteSelectionIncarnation(queued.item);
                if (
                    queued.start.favoritesMode === start.favoritesMode &&
                    queued.start.favoritesConsent === start.favoritesConsent &&
                    ownsIntent(start, queued) &&
                    (!queued.shared ||
                        (source?.libraryId &&
                            previous ===
                                favoriteSourceContext(start, source.libraryId)
                                    ?.sourceIncarnation &&
                            (verified.current.get(queued.item.raw) ===
                                favoriteEditScope(queued.start, previous) ||
                                captured === undefined ||
                                captured === (previous ?? null))))
                )
                    projected = editLocalFavorite(
                        projected,
                        queued.item,
                        queued.member
                    ).data;
            }
            member ??= !isFavoriteIn(projected.favorites, item, start.sources);
            intent = {
                ...scope,
                item,
                member,
                client:
                    start.activeId === item.sourceId
                        ? provider.current
                        : undefined,
            };
            pending.current.set(key, [
                ...(pending.current.get(key) ?? []),
                intent,
            ]);
            const run = () => apply(intent!);
            job = (queues.current.get(key) ?? Promise.resolve()).then(run, run);
            queues.current.set(key, job);
            await job;
        } catch (failure) {
            if (!ownsIntent(repo.data, scope)) return;
            local.favoriteNotice.setError(
                failure instanceof Error
                    ? failure.message
                    : 'Favorite identity could not be confirmed. Check the source and retry.',
                () => {
                    if (
                        repo.data.favoritesMode === start.favoritesMode &&
                        repo.data.favoritesConsent === start.favoritesConsent &&
                        ownsIntent(repo.data, scope)
                    )
                        void edit(item, member);
                },
                'Retry favorite identity'
            );
        } finally {
            if (intent) {
                const remaining = (pending.current.get(key) ?? []).filter(
                    (queued) => queued !== intent
                );
                if (remaining.length) pending.current.set(key, remaining);
                else pending.current.delete(key);
            }
            if (job && queues.current.get(key) === job)
                queues.current.delete(key);
        }
    };
}
