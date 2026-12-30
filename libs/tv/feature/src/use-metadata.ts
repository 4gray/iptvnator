import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { TvMetadata, tmdbTitleQuery } from '@iptvnator/tv/data-access';
import { Media, UserData } from '@iptvnator/tv/util';

/** Provider data renders immediately; metadata can only patch its own selection. */
export function useMetadata(
    item: Media | undefined,
    settings: UserData['tmdb'],
    owner?: AbortSignal,
    connectionGeneration?: number,
    reuseTitleQuery = true
) {
    const client = useMemo(
        () => new TvMetadata(settings),
        [
            settings.enabled,
            settings.apiKey,
            settings.language,
            owner,
            connectionGeneration,
        ]
    );
    const [attempt, setAttempt] = useState(0);
    const key = !reuseTitleQuery
        ? item
        : item
          ? JSON.stringify([
                item.sourceId,
                item.kind,
                item.id,
                item.providerId,
                tmdbTitleQuery(item),
            ])
          : '';
    const latest = useRef({ item, key, client, owner });
    latest.current = { item, key, client, owner };
    const [result, setResult] = useState<{
        key: typeof key;
        original: Media;
        client: TvMetadata;
        item: Media;
        failed: boolean;
    }>();
    useEffect(() => {
        const abort = new AbortController();
        const original = latest.current.item;
        const cancel = () => abort.abort();
        owner?.addEventListener('abort', cancel);
        if (owner?.aborted) cancel();
        const owns = () =>
            !abort.signal.aborted &&
            !owner?.aborted &&
            latest.current.key === key &&
            latest.current.client === client &&
            latest.current.owner === owner;
        if (original && !abort.signal.aborted)
            void client
                .enrich(original, abort.signal)
                .then((value) => {
                    if (owns()) setResult({ key, original, client, ...value });
                })
                .catch(() => {
                    if (owns())
                        setResult({
                            key,
                            original,
                            client,
                            item: original,
                            failed: true,
                        });
                });
        return () => {
            owner?.removeEventListener('abort', cancel);
            cancel();
        };
    }, [key, client, attempt, owner]);
    const current =
        result?.key === key && result?.client === client && !owner?.aborted
            ? result
            : undefined;
    const display = useMemo(
        () =>
            item && current
                ? mergeTitleMetadata(item, current.original, current.item)
                : item,
        [item, current]
    );
    return {
        item: display,
        failed: current?.failed ?? false,
        loading: !!item && !current,
        retry: () => setAttempt((n) => n + 1),
        client,
    };
}

/** Apply only enriched fields; a later provider result retains its raw/playback information. */
function mergeTitleMetadata(
    item: Media,
    original: Media,
    enriched: Media
): Media {
    if (!enriched.metadata) return item;
    return {
        ...item,
        poster:
            enriched.poster !== original.poster ? enriched.poster : item.poster,
        backdrop:
            enriched.backdrop !== original.backdrop
                ? enriched.backdrop
                : item.backdrop,
        description:
            enriched.description !== original.description
                ? enriched.description
                : item.description,
        metadata: enriched.metadata,
    };
}
