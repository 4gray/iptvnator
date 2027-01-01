import { computed, inject, signal, type Signal } from '@angular/core';
import { Router } from '@angular/router';
import {
    CatalogTitleMatchService,
    groupTitleMatchesByKey,
    pickTitleMatch,
} from '@iptvnator/services/catalog-title-match';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    createLatestRequestGuard,
    titleMatchNavigation,
} from '@iptvnator/portal/shared/util';
import {
    keepChosenSourcesChecked,
    SourceChoiceService,
} from '@iptvnator/portal/shared/data-access';
import type { TitleResultsScope } from './title-results.component';

/** The fields a TMDB title needs to be matched against a catalog */
export interface ScopedTitle {
    mediaType: 'movie' | 'tv';
    title: string;
    year: number | null;
}

/** A title annotated with where it is available */
export type ScopedTitleItem<T extends ScopedTitle> = T & {
    available: boolean;
    /** Playlist name shown in the badge (All-portals scope) */
    availableIn?: string;
};

/** Where a title already sits in the current portal's own catalog */
export interface PortalTitleMatch {
    categoryId: number | string;
    id: number | string;
}

export interface TitleScopeStateDeps<T extends ScopedTitle> {
    /** Route segment of the portal, such as `xtreams` or `stalker` */
    portal: 'xtreams' | 'stalker';
    /** The current portal's playlist id, or null while unknown */
    playlistId: () => string | null;
    /** The TMDB titles the page lists */
    titles: Signal<readonly T[]>;
    /** What the titles belong to; a late match for an older subject is dropped */
    subject: Signal<unknown>;
    /** Names sent to the catalog match for one title, best first */
    namesOf: (title: T) => string[];
    /**
     * Matches a title against the current portal's catalog. Leave it out
     * when the catalog is server-paginated: "This portal" then has no
     * availability and every title opens the portal search.
     */
    portalMatchFor?: (title: T) => PortalTitleMatch | null;
}

/**
 * Every name goes to the worker so its FTS can hit any one of them.
 * Rank by rank (every first name, then every second one, ...): the
 * match service caps a call, and the cap must cut alternate names
 * of the last titles, never a title's own name.
 */
function namesByRank(nameLists: readonly (readonly string[])[]): string[] {
    const names: string[] = [];
    const depth = Math.max(0, ...nameLists.map((list) => list.length));
    for (let rank = 0; rank < depth; rank++) {
        for (const list of nameLists) {
            if (rank < list.length) names.push(list[rank]);
        }
    }
    return names;
}

/**
 * The "This portal" / "All portals" scope shared by the Discover and Actor
 * routes: availability per title, the Electron-only match against every
 * imported catalog, and where a click navigates (the open source first,
 * then the ones that answer, see `SourceChoiceService`). In "All portals"
 * a title without a local hit opens the global search, which also asks
 * every Stalker portal live. Call it in an
 * injection context.
 */
export function createTitleScopeState<T extends ScopedTitle>(
    deps: TitleScopeStateDeps<T>
) {
    const router = inject(Router);
    const titleMatch = inject(CatalogTitleMatchService);

    const scope = signal<TitleResultsScope>('portal');
    const isMatchingGlobal = signal(false);
    const globalMatches = signal<CatalogTitleMatch[] | null>(null);
    const matchRequest = createLatestRequestGuard();
    // Filtered on read: a relock hides matches cached while unlocked.
    const globalIndex = computed(() =>
        groupTitleMatchesByKey(titleMatch.visibleMatches(globalMatches() ?? []))
    );

    // Every title stays on the page, so a copy in a source that does not
    // answer is still offered when it is the only one.
    const sourceChoice = inject(SourceChoiceService);
    const rankOf = (match: CatalogTitleMatch) =>
        sourceChoice.rankOf({
            currentPlaylistId: deps.playlistId(),
            allowUnreachable: true,
        })(match);
    const globalMatchFor = (title: T): CatalogTitleMatch | null =>
        pickTitleMatch(
            {
                type: title.mediaType === 'movie' ? 'movie' : 'series',
                titles: deps.namesOf(title),
                year: title.year,
            },
            globalIndex(),
            rankOf
        );
    const portalMatchFor = (title: T) => deps.portalMatchFor?.(title) ?? null;

    keepChosenSourcesChecked({
        chosen: () =>
            scope() === 'global'
                ? deps
                      .titles()
                      .map(globalMatchFor)
                      .filter((match) => match !== null)
                : [],
        candidates: () => (scope() === 'global' ? (globalMatches() ?? []) : []),
    });

    const items = computed<ScopedTitleItem<T>[]>(() => {
        if (scope() === 'global') {
            return deps.titles().map((title) => {
                const match = globalMatchFor(title);
                return {
                    ...title,
                    available: match !== null,
                    ...(match ? { availableIn: match.playlistName } : {}),
                };
            });
        }
        return deps.titles().map((title) => ({
            ...title,
            available: portalMatchFor(title) !== null,
        }));
    });

    const loadGlobalMatches = async (): Promise<void> => {
        const requestedSubject = deps.subject();
        const names = namesByRank(
            deps.titles().map((title) => deps.namesOf(title))
        );
        const matchToken = matchRequest.start();
        isMatchingGlobal.set(true);
        try {
            const matches = await titleMatch.matchTitles(names, {
                includeStalker: true,
            });
            if (
                matchRequest.isLatest(matchToken) &&
                deps.subject() === requestedSubject
            ) {
                globalMatches.set(matches);
            }
        } finally {
            // Only the newest request may clear the indicator. Keying this
            // on the subject instead strands the spinner when the user
            // leaves the scope and no replacement request ever runs.
            if (matchRequest.isLatest(matchToken)) {
                isMatchingGlobal.set(false);
            }
        }
    };

    const openPortalSearch = (title: string): void => {
        const playlistId = deps.playlistId();
        if (!playlistId) {
            return;
        }
        void router.navigate(
            ['/workspace', deps.portal, playlistId, 'search'],
            {
                queryParams: { q: title },
            }
        );
    };

    // "All portals" matches only the local Xtream catalog; Stalker portals
    // are server-paginated and never land in it. The global search route
    // queries them live, so a title without a local hit goes there rather
    // than to the current portal alone.
    const openGlobalSearch = (title: string): void => {
        void router.navigate(['/workspace/search'], {
            queryParams: { q: title },
        });
    };

    return {
        items,
        scope: scope.asReadonly(),
        isMatchingGlobal: isMatchingGlobal.asReadonly(),
        showScopeToggle: titleMatch.isAvailable,
        /** The availability filter needs a source of availability */
        showAvailabilityFilter: computed(
            () => scope() === 'global' || deps.portalMatchFor !== undefined
        ),

        /** Forget matches of the previous titles; call before loading new ones. */
        resetMatches(): void {
            globalMatches.set(null);
        },

        /** Match freshly loaded titles when "All portals" is already shown. */
        titlesLoaded(): void {
            if (scope() === 'global') {
                void loadGlobalMatches();
            }
        },

        onScopeChanged(next: TitleResultsScope): void {
            scope.set(next);
            if (next === 'global' && globalMatches() === null) {
                void loadGlobalMatches();
            }
        },

        openItem(item: T): void {
            const match = scope() === 'global' ? globalMatchFor(item) : null;
            if (match) {
                // Back on a Stalker card returns here, as it does for Xtream
                const target = titleMatchNavigation(match, router.url);
                void router.navigate(target.link, { state: target.state });
                return;
            }
            const portalMatch =
                scope() === 'portal' ? portalMatchFor(item) : null;
            const playlistId = deps.playlistId();
            if (portalMatch && playlistId) {
                void router.navigate([
                    '/workspace',
                    deps.portal,
                    playlistId,
                    item.mediaType === 'movie' ? 'vod' : 'series',
                    portalMatch.categoryId,
                    portalMatch.id,
                ]);
                return;
            }
            if (scope() === 'global') {
                openGlobalSearch(item.title);
                return;
            }
            openPortalSearch(item.title);
        },
    };
}
