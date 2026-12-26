import { computed, effect, inject, signal, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
    DiscoverTitle,
    TmdbEnrichmentService,
} from '@iptvnator/shared/tmdb-runtime';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access/workspace-back';
import {
    createLatestRequestGuard,
    workspacePortalCommands,
} from '@iptvnator/portal/shared/util';
import {
    createTitleScopeState,
    type PortalTitleMatch,
} from '../title-results/title-scope.state';
import {
    discoverCatalogSection,
    discoverFacetKey,
    hasDiscoverFacet,
    parseDiscoverParams,
} from './discover-params';

export interface DiscoverRouteStateDeps {
    /** Route segment of the portal, such as `xtreams` or `stalker` */
    portal: 'xtreams' | 'stalker';
    /** The current portal's playlist id, or null while unknown */
    playlistId: () => string | null;
    /** See `TitleScopeStateDeps.portalMatchFor`. */
    portalMatchFor?: (title: DiscoverTitle) => PortalTitleMatch | null;
    /**
     * False while the portal catalog still loads. Results wait for it, so
     * the page never states that an owned title is missing.
     */
    catalogReady?: Signal<boolean>;
}

/**
 * The Discover route of a portal: popular TMDB titles for one metadata
 * facet (year, genre or country, from the detail-page chips), with the
 * shared portal / all-portals scope. Call it in an injection context; the
 * route component only binds the template.
 */
export function createDiscoverRouteState(deps: DiscoverRouteStateDeps) {
    const route = inject(ActivatedRoute);
    const backNavigation = inject(WorkspaceBackNavigationService);
    const tmdbEnrichment = inject(TmdbEnrichmentService);

    const queryParams = toSignal(route.queryParams, {
        initialValue: route.snapshot.queryParams,
    });
    const facets = computed(() => parseDiscoverParams(queryParams()));
    // Facets change via query params on the SAME route instance, so every
    // async result is validated against this key, not the instance
    const facetKey = computed(() => discoverFacetKey(facets()));

    const results = signal<DiscoverTitle[]>([]);
    const isLoadingResults = signal(true);
    const loadFailed = signal(false);
    const tmdbEnabled = computed(() => tmdbEnrichment.isEnabled());
    const catalogReady = deps.catalogReady ?? signal(true);
    const discoverRequest = createLatestRequestGuard();

    const titleScope = createTitleScopeState<DiscoverTitle>({
        portal: deps.portal,
        playlistId: deps.playlistId,
        titles: results,
        subject: facetKey,
        // The localized title first, then TMDB's original: the catalog
        // stores whatever the panel named the file
        namesOf: (title) =>
            title.originalTitle
                ? [title.title, title.originalTitle]
                : [title.title],
        portalMatchFor: deps.portalMatchFor,
    });

    const loadDiscover = async (): Promise<void> => {
        const current = facets();
        // A facet change to B and back to A leaves two in-flight requests
        // with the SAME key, so recency — not the key — decides who may
        // commit: otherwise the older one's failure blanks valid results
        const token = discoverRequest.start();
        isLoadingResults.set(true);
        loadFailed.set(false);
        titleScope.resetMatches();
        if (!hasDiscoverFacet(current)) {
            results.set([]);
            isLoadingResults.set(false);
            return;
        }
        const titles = await tmdbEnrichment.discoverTitles(current.type, {
            year: current.year,
            genreId: current.genreId,
            countryCode: current.countryCode,
        });
        if (!discoverRequest.isLatest(token)) {
            return;
        }
        results.set(titles ?? []);
        // `null` with TMDB on is a failed request; with TMDB off it is the
        // gate, which the page reports on its own.
        loadFailed.set(titles === null && tmdbEnrichment.isEnabled());
        isLoadingResults.set(false);
        titleScope.titlesLoaded();
    };

    effect(() => {
        facetKey();
        // Turning TMDB on in the settings loads the page on return.
        tmdbEnabled();
        void loadDiscover();
    });

    return {
        ...titleScope,
        facets,
        isLoading: computed(() => isLoadingResults() || !catalogReady()),
        tmdbEnabled,
        loadFailed: loadFailed.asReadonly(),
        retry: (): void => void loadDiscover(),

        /**
         * History Back; the catalog section this page lists when it opened
         * the session.
         */
        goBack(): void {
            backNavigation.back(() =>
                workspacePortalCommands(
                    route,
                    deps.portal,
                    discoverCatalogSection(facets())
                )
            );
        },
    };
}
