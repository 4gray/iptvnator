import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    CatalogSortPreferences,
    type CategoryProjections,
    LatestRequest,
    loadHomeCatalogues,
    Media,
    ProviderClient,
    type Kind,
} from '@iptvnator/tv/util';
import {
    exceedsSizeLimit,
    isTransientLibraryError,
    ProviderRequestError,
    tvLibraryReadOptimizations,
} from '@iptvnator/tv/data-access';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { Route } from './navigation';
import { SIZE_LIMIT_ADVICE, useCatalog } from './use-catalog';
import { useProgrammeGuide } from './use-programme-guide';
import {
    movieDescriptionOptimizationEnabled,
    useMovieDescription,
} from './use-movie-description';
const EMPTY_HOME: Media[] = [];

// The viewer may have moved down to an old result while a search was pending.
function restoreReplacedResultFocus() {
    const focused = document.activeElement;
    if (!focused?.closest('.virtual-collection, .channels')) return;
    const input = document.querySelector<HTMLInputElement>(
        '.tv-search-field input[aria-busy="true"]'
    );
    if (!input) return;
    requestAnimationFrame(() => {
        if (
            !focused.isConnected &&
            document.activeElement === document.body &&
            input.isConnected &&
            !input.closest('[hidden]')
        )
            input.focus({ preventScroll: true });
    });
}

function finishCatalogueFocus(pending: string, finish: () => void) {
    if (!pending) restoreReplacedResultFocus();
    finish();
}

function transientHomeFailure(error: unknown) {
    if (isTransientLibraryError(error)) return true;
    // The gateway also uses 502 for a complete but malformed JSON response.
    return (
        error instanceof ProviderRequestError &&
        !error.tokenRejected &&
        !error.missingTarget &&
        !exceedsSizeLimit(error) &&
        error.code !== 'INVALID_REPLY' &&
        [502, 503, 504].includes(error.status)
    );
}

async function homeTitles(
    client: ProviderClient,
    signal: AbortSignal,
    selections: CategoryProjections,
    publish: (kind: Kind, items: Media[]) => void
) {
    const failures: unknown[] = [];
    const lists = await loadHomeCatalogues(client, signal, (kind) =>
        client
            .catalog(kind, '', 0, '', signal, undefined, selections[kind])
            .then((c) => {
                const items = c.items.slice(0, 12);
                publish(kind, items);
                return items;
            })
            .catch((error) => {
                failures.push(error);
                if (!transientHomeFailure(error)) publish(kind, []);
                return [];
            })
    );
    if (failures.length === 3)
        throw failures.every(exceedsSizeLimit)
            ? failures[0]
            : new Error('Catalog unavailable');
    return [...lists[0], ...lists[1], ...lists[2]];
}
/** The home backdrop is optional and cannot block the rail or movie detail. */
async function enrichHomeHero(
    client: ProviderClient,
    items: Media[],
    signal: AbortSignal,
    owns: () => boolean,
    setHome: (update: (items: Media[]) => Media[]) => void
) {
    const hero = items.find((item) => item.kind === 'movie');
    if (!hero) return;
    try {
        const detail = await client.details(hero, signal);
        if (
            owns() &&
            detail.id === hero.id &&
            detail.sourceId === hero.sourceId &&
            detail.providerId === hero.providerId &&
            detail.kind === hero.kind
        )
            setHome((current) =>
                current.map((item) =>
                    item.id === detail.id
                        ? {
                              ...item,
                              ...detail,
                              poster: detail.poster || item.poster,
                              backdrop: detail.backdrop || item.backdrop,
                          }
                        : item
                )
            );
    } catch {
        /* Optional home enhancement. */
    }
}

// Retain Home across detail/back only while the original library read
// optimization is enabled; both paths require the current profile/category key.
function useHomeSnapshot(
    sourceId: string,
    ready: number,
    view: Route['view'],
    selectionKey: string,
    selectionReady: boolean,
    owner?: AbortSignal
) {
    const [retainHome] = useState(tvLibraryReadOptimizations);
    const key = JSON.stringify([
        sourceId,
        ready,
        retainHome ? null : view,
        selectionKey,
        selectionReady,
    ]);
    const [state, setState] = useState<{
        key: string;
        value: Media[];
        owner?: AbortSignal;
    }>({ key: '', value: [] });
    return {
        key,
        retainHome,
        home:
            state.key === key &&
            state.owner === owner &&
            !owner?.aborted &&
            selectionReady
                ? state.value
                : EMPTY_HOME,
        setHome: (update: (items: Media[]) => Media[]) =>
            setState((previous) => ({
                key,
                owner,
                value: update(
                    previous.key === key && previous.owner === owner
                        ? previous.value
                        : EMPTY_HOME
                ),
            })),
    };
}

async function loadBrowse(
    route: Route,
    client: ProviderClient,
    signal: AbortSignal,
    selections: CategoryProjections,
    owns: () => boolean,
    progressive: boolean,
    setHome: (update: (items: Media[]) => Media[]) => void,
    setSelected: (item: Media) => void,
    setEpisodes: (items: Media[]) => void
) {
    if (route.view === 'home') {
        const items = await homeTitles(
            client,
            signal,
            selections,
            (kind, section) => {
                if (progressive && owns())
                    setHome((old) =>
                        old.filter((item) => item.kind !== kind).concat(section)
                    );
            }
        );
        if (owns()) {
            if (!progressive) setHome(() => items);
            void enrichHomeHero(client, items, signal, owns, setHome);
        }
    } else if (route.view === 'detail' && route.item) {
        const detail = await client.details(route.item, signal);
        if (!owns()) return;
        if (
            detail.id !== route.item.id ||
            detail.sourceId !== route.item.sourceId ||
            detail.providerId !== route.item.providerId ||
            detail.kind !== route.item.kind
        )
            throw Error('Mismatched provider detail');
        setSelected(detail);
        if (detail.kind === 'series' && owns()) {
            const items = await client.episodes(detail, signal);
            if (owns()) setEpisodes(items);
        }
    }
}

function restoreBrowseFocus(
    route: Route,
    pendingFocus: { current: string },
    pendingScroll: { current?: number }
) {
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
}
// Detail owns credit focus until optional metadata has supplied its buttons.
function waitForCredits(route: Route, target: string) {
    return route.view === 'detail' && target.startsWith('person:');
}

function finishWithoutBrowse(route: Route, target: string) {
    return (
        route.view === 'favorites' ||
        route.view === 'history' ||
        (route.view === 'detail' &&
            route.item?.kind === 'movie' &&
            !waitForCredits(route, target))
    );
}

function reportBrowseError(
    error: unknown,
    setError: (message: string, retryable?: boolean) => void
) {
    if (exceedsSizeLimit(error)) setError(SIZE_LIMIT_ADVICE, false);
    else
        setError(
            'The request failed. Check your source and backend, then retry.'
        );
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
    selectionReady = true,
    owner?: AbortSignal
) {
    const { home, setHome, key, retainHome } = useHomeSnapshot(
        sourceId,
        ready,
        route.view,
        selectionKey,
        selectionReady,
        owner
    );
    const latest = useRef({ key, owner, client: provider.current });
    latest.current = { key, owner, client: provider.current };
    const [episodes, setEpisodes] = useState<Media[]>([]);
    const [busy, setBusy] = useState(false);
    const [optimizeDescriptions] = useState(
        movieDescriptionOptimizationEnabled
    );
    const browse = useRef(new LatestRequest());
    const finishFocus = () =>
        restoreBrowseFocus(route, pendingFocus, pendingScroll);
    const report = (error: unknown) => reportBrowseError(error, setError);
    useLayoutEffect(() => {
        const client = provider.current;
        const lane = browse.current;
        const job = lane.start();
        const owns = () =>
            lane.owns(job) &&
            !owner?.aborted &&
            provider.current === client &&
            latest.current.key === key &&
            latest.current.owner === owner &&
            latest.current.client === client;
        const cancel = () => lane.cancel();
        setEpisodes([]);
        if (
            !ready ||
            owner?.aborted ||
            !client ||
            !['home', 'detail'].includes(route.view) ||
            (route.view === 'home' && !selectionReady) ||
            (route.view === 'detail' &&
                (route.item?.sourceId !== sourceId ||
                    (optimizeDescriptions && route.item.kind === 'movie')))
        ) {
            setBusy(false);
            if (finishWithoutBrowse(route, pendingFocus.current)) finishFocus();
            return;
        }
        setBusy(true);
        owner?.addEventListener('abort', cancel);
        const timer = setTimeout(
            () => {
                if (!owns()) return;
                void loadBrowse(
                    route,
                    client,
                    job.signal,
                    selections,
                    owns,
                    retainHome,
                    setHome,
                    setSelected,
                    setEpisodes
                )
                    .then(() => {
                        if (owns()) setError('');
                    })
                    .catch((error: unknown) => {
                        if (owns()) report(error);
                    })
                    .finally(() => {
                        if (owns()) {
                            setBusy(false);
                            if (!waitForCredits(route, pendingFocus.current))
                                finishFocus();
                        }
                    });
            },
            route.query ? 180 : 0
        );
        return () => {
            clearTimeout(timer);
            owner?.removeEventListener('abort', cancel);
            cancel();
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
        owner,
    ]);
    const movie = useMovieDescription(
        route,
        provider,
        optimizeDescriptions ? ready : 0,
        sourceId,
        setSelected,
        owner
    );
    const guide = useProgrammeGuide(selected, provider, ready, epgEnabled);
    const catalog = useCatalog(
        route,
        provider,
        selectionReady ? ready : 0,
        sourceId,
        () => finishCatalogueFocus(pendingFocus.current, finishFocus),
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
        ...guide,
        ...movie,
        optimizeDescriptions,
        busy: busy || catalog.catalogBusy,
    };
}
