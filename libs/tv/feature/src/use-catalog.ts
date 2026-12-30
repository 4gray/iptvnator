import { useEffect, useRef, useState } from 'preact/hooks';
import {
    describeError,
    exceedsSizeLimit,
    ProviderUnavailableError,
    tvLog,
} from '@iptvnator/tv/data-access';
import {
    Catalog,
    CatalogSort,
    type CategoryProjection,
    ProviderClient,
    LatestRequest,
} from '@iptvnator/tv/util';
import { Route } from './navigation';
const empty = (): Catalog => ({ items: [], total: 0, page: 0, categories: [] });
const EMPTY_VISIBLE = empty();
const SEARCH_IDLE_MS = 300;
const LOAD_FAILED = 'Could not load titles. Check the connection and retry.';
/** A size limit retrying cannot pass; only a home server's is a setting. */
export const SIZE_LIMIT_ADVICE =
    'This list is too large to load. If you use a home server, increase IPTVNATOR_MAX_PROVIDER_RESPONSE_MB on it and restart it, then retry.';
function catalogueScope(
    source: string,
    route: Route,
    sort: CatalogSort,
    ready: number,
    selection?: CategoryProjection
) {
    return JSON.stringify([
        source,
        route.view,
        route.kind,
        route.category,
        sort,
        ready,
        selection?.scope,
        selection?.fence,
    ]);
}
/** One active query survives detail navigation; a new query cancels its append lane. */
export function useCatalog(
    route: Route,
    provider: { current?: ProviderClient },
    ready: number,
    source: string,
    finishFocus: () => void,
    sort: CatalogSort,
    reportConnection: (message: string, retryable?: boolean) => void = () =>
        undefined,
    selection?: CategoryProjection
) {
    const active = activeCatalogue(route);
    const scope = catalogueScope(source, route, sort, ready, selection);
    const key = JSON.stringify([scope, route.query]);
    const committed = useRef<CommittedCatalogue>();
    const [state, setState] = useState(catalogueState('', false));
    const lane = useRef(new LatestRequest());
    const snapshot = useRef(state);
    snapshot.current = state;
    const request = useRef(false);
    const scheduled = useRef(false);
    const priorRoute = useRef(route);
    /** The first page failed because a gateway refused the list for its size. */
    const refused = useRef(false);
    const inputs = {
        key,
        scope,
        route,
        provider,
        ready,
        active,
        finishFocus,
        sort,
        selection,
        reportConnection,
    };
    const latest = useRef(inputs);
    latest.current = inputs;
    /** Changes when the whole list behind the shown kind was replaced. */
    const listRevision = (current: typeof latest.current) =>
        current.provider.current?.revision?.(current.route.kind) ?? 0;
    async function load(append: boolean) {
        const current = latest.current;
        if (
            !current.active ||
            !current.ready ||
            !current.provider.current ||
            request.current ||
            scheduled.current
        )
            return;
        const previous = snapshot.current;
        // Pages never mix two lists: once the shown list was replaced, for
        // example by Update now on another screen, loading more starts again
        // at the first page of the new one.
        const page =
            append &&
            previous.key === current.key &&
            previous.revision === listRevision(current)
                ? previous.catalog.page + 1
                : 0;
        const job = lane.current.start();
        // A page or failure that lands after the viewer moved on, before the
        // grid's cleanup cancels it, belongs to a grid no longer shown: it
        // must neither move focus nor start a reconnect.
        const owned = () =>
            lane.current.owns(job) &&
            current.key === latest.current.key &&
            latest.current.active;
        request.current = true;
        setState((s) => ({ ...s, busy: true, error: '' }));
        try {
            const pending = current.provider.current.catalog(
                current.route.kind,
                current.route.category,
                page,
                current.route.query,
                job.signal,
                current.sort,
                current.selection
            );
            // Providers adopt a refreshed list as a first page starts, so this
            // is the revision of the rows this page uses; 0 while the list is
            // still downloading.
            const used = listRevision(current);
            const result = await pending;
            if (!owned()) return;
            const shown = listRevision(current);
            if (used && shown !== used) {
                // Replaced while this page loaded: show the new list from its start.
                request.current = false;
                void load(false);
                return;
            }
            const next = mergePage(
                current.key,
                previous.catalog,
                result,
                page,
                used || shown
            );
            snapshot.current = next;
            committed.current = committedPage(current, next.catalog);
            setState(next);
            if (!page) refused.current = false;
            current.reportConnection('');
            if (!page) current.finishFocus();
        } catch (error) {
            if (owned()) {
                tvLog().warn(
                    'catalog',
                    `${current.route.kind} page ${page + 1} did not load: ${describeError(error)}`
                );
                const { tooLarge, message, retryable } =
                    classifyLoadError(error);
                if (!append) {
                    refused.current = tooLarge;
                    current.reportConnection(message, retryable);
                }
                setState((s) => ({ ...s, busy: false, error: message }));
            }
        } finally {
            if (lane.current.owns(job)) request.current = false;
        }
    }
    useEffect(() => {
        lane.current.cancel();
        request.current = false;
        scheduled.current = false;
        const previousRoute = priorRoute.current;
        priorRoute.current = route;
        if (
            blankSearch(route) ||
            (active && committed.current?.scope !== scope)
        )
            committed.current = undefined;
        if (!active || !ready) return;
        if (
            snapshot.current.key === key &&
            snapshot.current.catalog.items.length &&
            snapshot.current.revision ===
                (provider.current?.revision?.(route.kind) ?? 0)
        ) {
            committed.current = committedPage(
                { key, scope },
                snapshot.current.catalog
            );
            setState((s) => ({ ...s, busy: false }));
            finishFocus();
            return;
        }
        const initial = catalogueState(key, true);
        snapshot.current = initial;
        setState(initial);
        return scheduleCatalogueLoad(
            previousRoute,
            route,
            scheduled,
            () => latest.current.key === key && latest.current.active,
            () => void load(false),
            () => {
                lane.current.cancel();
                request.current = false;
            }
        );
    }, [key, active]);
    return {
        ...visibleGrid(state, key, scope, active && !!ready, committed.current),
        loadMore: () =>
            loadCataloguePage(
                latest.current,
                scheduled.current ||
                    snapshot.current.key !== latest.current.key,
                snapshot.current.catalog,
                refused,
                load
            ),
        /**
         * Shows the first page of the newest list in place, keeping the shown
         * titles until it arrives. A grid whose own list was not replaced,
         * such as Series after Update now on Movies, keeps its pages.
         */
        reloadCatalog: () => {
            const current = latest.current;
            if (
                !current.active ||
                scheduled.current ||
                snapshot.current.key !== current.key ||
                snapshot.current.revision === listRevision(current)
            )
                return;
            lane.current.cancel();
            request.current = false;
            void load(false);
        },
    };
}

/** Delay edits, including erasing the last character, without delaying initial browse. */
function scheduleCatalogueLoad(
    previousRoute: Route,
    route: Route,
    scheduled: { current: boolean },
    owns: () => boolean,
    load: () => void,
    cancel: () => void
) {
    const editing =
        previousRoute.view === route.view &&
        previousRoute.kind === route.kind &&
        previousRoute.category === route.category &&
        previousRoute.query !== route.query;
    scheduled.current = true;
    const timer = setTimeout(
        () => {
            if (!owns()) return;
            scheduled.current = false;
            load();
        },
        editing || route.query ? SEARCH_IDLE_MS : 0
    );
    return () => {
        clearTimeout(timer);
        scheduled.current = false;
        cancel();
    };
}

/** Only Retry loading clears a size refusal; never bypass an idle search timer. */
function loadCataloguePage(
    current: {
        active: boolean;
        route: Route;
        provider: { current?: ProviderClient };
    },
    scheduled: boolean,
    catalog: Catalog,
    refused: { current: boolean },
    load: (append: boolean) => Promise<void>
) {
    if (!current.active || scheduled) return;
    const append = catalog.items.length > 0;
    if (!append && refused.current) {
        refused.current = false;
        current.provider.current?.forgetRefusal?.(current.route.kind);
    }
    void load(append);
}

function blankSearch(route: Route) {
    return route.view === 'search' && !route.query.trim();
}

function activeCatalogue(route: Route) {
    return (
        !blankSearch(route) &&
        ['movies', 'series', 'search', 'live'].includes(route.view)
    );
}

function catalogueState(key: string, busy: boolean) {
    return { key, catalog: empty(), busy, error: '', more: false, revision: 0 };
}
function committedPage(
    identity: { key: string; scope: string },
    catalog: Catalog
): CommittedCatalogue {
    return { key: identity.key, scope: identity.scope, catalog };
}

interface CommittedCatalogue {
    key: string;
    scope: string;
    catalog: Catalog;
}

function visibleGrid(
    state: {
        key: string;
        catalog: Catalog;
        busy: boolean;
        error: string;
        more: boolean;
    },
    key: string,
    scope: string,
    active: boolean,
    committed?: CommittedCatalogue
) {
    const exact = active && state.key === key;
    // Keep only the last committed page(s) in the same view/source/category/
    // profile selection/sort/connection generation. A query edit is not a new scope.
    const shown = active && committed?.scope === scope ? committed : undefined;
    // Clearing an edit can restore the old key before its new page arrives.
    const retaining = !!shown && (!exact || shown.catalog !== state.catalog);
    return {
        catalog: shown?.catalog ?? (exact ? state.catalog : EMPTY_VISIBLE),
        catalogBusy: active && (!exact || state.busy),
        catalogError: exact ? state.error : '',
        hasMore: exact && !retaining && state.more,
        catalogRetaining: retaining,
        catalogKey: shown?.key ?? key,
    };
}

function mergePage(
    key: string,
    previous: Catalog,
    result: Catalog,
    page: number,
    revision: number
) {
    const items = page ? [...previous.items] : [];
    const seen = new Set(items.map((x) => x.id));
    result.items.forEach((item) => {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            items.push(item);
        }
    });
    const progressed = page === 0 || items.length > previous.items.length;
    const next = {
        key,
        catalog: { ...result, items },
        busy: false,
        error: '',
        more:
            progressed &&
            result.items.length > 0 &&
            (page + 1) * (result.pageSize || 60) < result.total,
        // The list these rows came from; appends never change it.
        revision,
    };
    return next;
}

function classifyLoadError(error: unknown) {
    // Reconnecting cannot make a list fit under a size limit.
    const tooLarge = exceedsSizeLimit(error);
    const message = tooLarge
        ? SIZE_LIMIT_ADVICE
        : error instanceof ProviderUnavailableError
          ? error.message
          : LOAD_FAILED;
    return {
        tooLarge,
        message,
        retryable:
            !tooLarge &&
            (!(error instanceof ProviderUnavailableError) || error.retryable),
    };
}
