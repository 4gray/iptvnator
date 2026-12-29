import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    CatalogSortPreferences,
    type CategoryProjections,
    LatestRequest,
    loadHomeCatalogues,
    Media,
    Program,
    ProviderClient,
} from '@iptvnator/tv/util';
import {
    exceedsSizeLimit,
    tvLibraryReadOptimizations,
} from '@iptvnator/tv/data-access';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { Route } from './navigation';
import { SIZE_LIMIT_ADVICE, useCatalog } from './use-catalog';
const EMPTY_HOME: Media[] = [];

async function homeTitles(
    client: ProviderClient,
    signal: AbortSignal,
    selections: CategoryProjections
) {
    const failures: unknown[] = [];
    const lists = await loadHomeCatalogues(client, signal, (kind) =>
        client
            .catalog(kind, '', 0, '', signal, undefined, selections[kind])
            .then((c) => c.items.slice(0, 12))
            .catch((error) => {
                failures.push(error);
                return [];
            })
    );
    if (failures.length === 3)
        throw failures.every(exceedsSizeLimit)
            ? failures[0]
            : new Error('Catalog unavailable');
    return [...lists[0], ...lists[1], ...lists[2]];
}
async function loadHome(
    client: ProviderClient,
    signal: AbortSignal,
    selections: CategoryProjections,
    owns: () => boolean,
    setHome: (value: Media[]) => void
) {
    const items = await homeTitles(client, signal, selections);
    if (!owns()) return;
    setHome(items);
    // Catalog rows often have only posters. Fill the featured title's actual
    // provider backdrop without holding the page, within the same request lane.
    const hero = items.find((item) => item.kind === 'movie');
    if (hero)
        void client
            .details(hero, signal)
            .then((detail) => {
                if (owns())
                    setHome(
                        items.map((item) =>
                            item.id === detail.id
                                ? {
                                      ...item,
                                      ...detail,
                                      poster: detail.poster || item.poster,
                                      backdrop:
                                          detail.backdrop || item.backdrop,
                                  }
                                : item
                        )
                    );
            })
            .catch(() => undefined);
}

// Keep Home across detail/back only while the read optimization is enabled.
// The category generation and readiness fence both optimized and rollback paths.
function useHomeSnapshot(
    sourceId: string,
    ready: number,
    view: Route['view'],
    selectionKey: string,
    selectionReady: boolean
) {
    const [retainHome] = useState(tvLibraryReadOptimizations);
    const key = JSON.stringify([
        sourceId,
        ready,
        retainHome ? null : view,
        selectionKey,
        selectionReady,
    ]);
    const [state, setState] = useState<{ key: string; value: Media[] }>({
        key: '',
        value: [],
    });
    return {
        home: state.key === key ? state.value : EMPTY_HOME,
        setHome: (value: Media[]) => setState({ key, value }),
    };
}

export function useContent(
    route: Route,
    provider: { current?: ProviderClient },
    ready: number,
    selected: Media | undefined,
    setSelected: (m: Media) => void,
    epgEnabled: boolean,
    setError: (message: string, retryable?: boolean) => void,
    pendingFocus: { current: string },
    sourceId: string,
    pendingScroll: { current?: number },
    sorts: CatalogSortPreferences,
    selections: CategoryProjections = {},
    selectionKey = '',
    selectionReady = true
) {
    const { home, setHome } = useHomeSnapshot(
        sourceId,
        ready,
        route.view,
        selectionKey,
        selectionReady
    );
    const [episodes, setEpisodes] = useState<Media[]>([]);
    const [busy, setBusy] = useState(false);
    const browse = useRef(new LatestRequest());
    const finishFocus = () => {
        if (!pendingFocus.current) return;
        restoreFocus(
            pendingFocus.current,
            route.view === 'favorites'
                ? `favorites:${route.kind}`
                : 'first-content',
            pendingScroll.current
        );
        pendingFocus.current = '';
        pendingScroll.current = undefined;
    };
    // Reconnecting cannot make lists fit under a size limit.
    const report = (error: unknown) =>
        exceedsSizeLimit(error)
            ? setError(SIZE_LIMIT_ADVICE, false)
            : setError(
                  'The request failed. Check your source and backend, then retry.'
              );
    useLayoutEffect(() => {
        const client = provider.current;
        const lane = browse.current;
        const job = lane.start();
        setEpisodes([]);
        if (
            !ready ||
            !client ||
            !['home', 'detail'].includes(route.view) ||
            (route.view === 'home' && !selectionReady) ||
            (route.view === 'detail' && route.item?.sourceId !== sourceId)
        ) {
            setBusy(false);
            if (route.view === 'favorites' || route.view === 'history')
                finishFocus();
            return;
        }
        setBusy(true);
        const load = async () => {
            if (route.view === 'home') {
                await loadHome(
                    client,
                    job.signal,
                    selections,
                    () => lane.owns(job),
                    setHome
                );
            } else if (route.view === 'detail' && route.item) {
                const detail = await client.details(route.item, job.signal);
                if (lane.owns(job)) setSelected(detail);
                if (detail.kind === 'series') {
                    const items = await client.episodes(detail, job.signal);
                    if (lane.owns(job)) setEpisodes(items);
                }
            }
        };
        const timer = setTimeout(
            () => {
                void load()
                    .then(() => {
                        if (lane.owns(job)) setError('');
                    })
                    .catch((error: unknown) => {
                        if (lane.owns(job)) report(error);
                    })
                    .finally(() => {
                        if (lane.owns(job)) {
                            setBusy(false);
                            // Person controls are supplied by optional metadata after provider details.
                            if (
                                route.view !== 'detail' ||
                                !pendingFocus.current.startsWith('person:')
                            )
                                finishFocus();
                        }
                    });
            },
            route.query ? 180 : 0
        );
        return () => {
            clearTimeout(timer);
            lane.cancel();
        };
    }, [
        route.view,
        route.kind,
        route.category,
        route.page,
        route.query,
        route.item?.id,
        ready,
        sourceId,
        selectionKey,
        selectionReady,
    ]);
    const { epg, epgError } = useProgrammeGuide(
        selected,
        provider,
        ready,
        epgEnabled
    );
    const catalog = useCatalog(
        route,
        provider,
        selectionReady ? ready : 0,
        sourceId,
        finishFocus,
        route.kind === 'movie' || route.kind === 'series'
            ? sorts[route.kind]
            : 'provider',
        setError,
        selections[route.kind]
    );
    return {
        ...catalog,
        finishFocus,
        cancelBrowse: () => browse.current.cancel(),
        home,
        episodes,
        epg,
        epgError,
        busy: busy || catalog.catalogBusy,
    };
}

function useProgrammeGuide(
    selected: Media | undefined,
    provider: { current?: ProviderClient },
    ready: number,
    epgEnabled: boolean
) {
    const [guideState, setGuideState] = useState<{
        id?: string;
        programs: Program[];
    }>({ programs: [] });
    const epg = guideState.id === selected?.id ? guideState.programs : [];
    const setEpg = (programs: Program[]) =>
        setGuideState({ id: selected?.id, programs });
    const [epgError, setEpgError] = useState('');
    const guide = useRef(new LatestRequest());
    useEffect(() => {
        const lane = guide.current;
        const job = lane.start();
        setEpg([]);
        setEpgError('');
        if (!epgEnabled || selected?.kind !== 'live' || !provider.current)
            return;
        const client = provider.current;
        const timer = setTimeout(() => {
            void client
                .epg(selected, job.signal)
                .then((programs) => {
                    if (lane.owns(job)) setEpg(programs);
                })
                .catch(() => {
                    if (lane.owns(job))
                        setEpgError(
                            'Programme information is unavailable. Playback remains available.'
                        );
                });
        }, 180);
        return () => {
            clearTimeout(timer);
            lane.cancel();
        };
    }, [selected?.id, epgEnabled, ready]);
    return { epg, epgError };
}
