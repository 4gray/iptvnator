import { libraryCredentialKey } from '@iptvnator/tv/data-access';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
    catalogueArtwork,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/** Artwork stays in the mounted view; never write it to personal records or share it remotely. */
export function useCatalogueArtwork(tv: TvModel, items: Media[]) {
    const { data } = tv;
    const sources = data.sources.filter(
        (s) =>
            s.provider === 'xtream' &&
            s.searchBrowsing === 'server' &&
            s.libraryId
    );
    const targets = items.filter(
        (item) =>
            !item.poster &&
            item.kind !== 'episode' &&
            sources.some((s) => s.id === item.sourceId)
    );
    const key = JSON.stringify([
        [
            data.library?.url,
            libraryCredentialKey(data.library),
            data.library?.instanceId,
        ],
        data.favoritesMode,
        data.favoritesConsent,
        data.historyReadConsent,
        sources.map((s) => [
            s.id,
            s.libraryId,
            s.url,
            s.username,
            s.password,
            s.userAgent,
            s.referrer,
            s.origin,
        ]),
        targets.map((item) => [item.id, item.providerId, item.kind]),
    ]);
    const latest = useRef(key);
    latest.current = key;
    const [state, setState] = useState<{
        key: string;
        posters: Map<string, string>;
    }>();
    useEffect(() => {
        if (!data.library || !targets.length || tv.fullscreen || !tv.ownsView())
            return;
        const abort = new AbortController();
        const { url, token, instanceId, access } = data.library;
        const library = new ServerCatalogueLibrary(
            url,
            token,
            instanceId,
            access
        );
        const owns = () =>
            !abort.signal.aborted && tv.ownsView() && latest.current === key;
        const run = async () => {
            for (const source of sources) {
                if (!owns()) return;
                const batch = targets.filter(
                    (item) => item.sourceId === source.id
                );
                if (!batch.length) continue;
                try {
                    await catalogueArtwork(
                        library,
                        source,
                        batch,
                        abort.signal,
                        (posters) => {
                            if (owns())
                                setState((previous) => ({
                                    key,
                                    posters: new Map([
                                        ...(previous?.key === key
                                            ? previous.posters
                                            : []),
                                        ...posters,
                                    ]),
                                }));
                        }
                    );
                } catch {
                    /* Optional artwork never blocks browsing or changes membership. */
                }
            }
        };
        void run();
        return () => abort.abort();
    }, [key, tv.fullscreen]);
    return (item: Media): Media => {
        const poster =
            state?.key === key && tv.ownsView()
                ? state.posters.get(item.id)
                : undefined;
        return poster && !item.poster ? { ...item, poster } : item;
    };
}
