import { computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
    ActorFilmographyCredit,
    ActorProfile,
    TmdbEnrichmentService,
    TmdbRuntimeService,
    filmographyCreditNames,
    filmographyTitleLanguages,
    mapPersonFilmography,
    mapPersonProfile,
    withTranslatedTitles,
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

export interface ActorRouteStateDeps {
    /** Route segment of the portal, such as `xtreams` or `stalker` */
    portal: 'xtreams' | 'stalker';
    /** The current portal's playlist id, or null while unknown */
    playlistId: () => string | null;
    /** See `TitleScopeStateDeps.portalMatchFor`. */
    portalMatchFor?: (
        credit: ActorFilmographyCredit
    ) => PortalTitleMatch | null;
    /**
     * Titles of the current portal's catalog, sampled to pick the extra
     * languages the filmography is fetched in. Leave it out when the
     * catalog is not loaded on the page.
     */
    catalogTitles?: () => readonly string[];
}

/**
 * The Actor route of a portal: TMDB person and full filmography, with the
 * shared portal / all-portals scope. Call it in an injection context; the
 * route component only binds the template.
 */
export function createActorRouteState(deps: ActorRouteStateDeps) {
    const route = inject(ActivatedRoute);
    const router = inject(Router);
    const backNavigation = inject(WorkspaceBackNavigationService);
    const tmdbEnrichment = inject(TmdbEnrichmentService);
    const tmdbRuntime = inject(TmdbRuntimeService);

    const routeParams = toSignal(route.params, {
        initialValue: route.snapshot.params,
    });
    const personId = computed(() => Number(routeParams()['personId']));

    const profile = signal<ActorProfile | null>(null);
    const filmography = signal<ActorFilmographyCredit[]>([]);
    const isLoading = signal(true);

    const titleScope = createTitleScopeState<ActorFilmographyCredit>({
        portal: deps.portal,
        playlistId: deps.playlistId,
        titles: filmography,
        // Guard against actor→actor navigation: a slow match for the
        // previous person must not overwrite the current one's results
        subject: personId,
        // A provider names files in its own language: the app-language
        // title, the original and the extra-language titles all count
        namesOf: filmographyCreditNames,
        portalMatchFor: deps.portalMatchFor,
    });

    // Extra TMDB languages for the catalog's titles. A catalog that loads
    // after the page re-runs the load only when the languages change.
    const extraLanguages = computed(
        () =>
            filmographyTitleLanguages(
                tmdbRuntime.language(),
                deps.catalogTitles?.() ?? []
            ),
        { equal: (a, b) => a.join() === b.join() }
    );
    const loadRequest = createLatestRequestGuard();
    let loadedId: number | null = null;

    const loadPerson = async (
        id: number,
        languages: readonly string[]
    ): Promise<void> => {
        const token = loadRequest.start();
        // Same person, new languages: keep the list on screen meanwhile
        if (id !== loadedId) isLoading.set(true);
        titleScope.resetMatches();
        // In parallel, each cached per language: the extra languages cost
        // one more TMDB request per person the first time only
        const [person, ...translations] = await Promise.all([
            tmdbEnrichment.getPersonDetails(id),
            ...languages.map((language) =>
                tmdbEnrichment.getPersonDetails(id, language)
            ),
        ]);
        // Only the newest load may write: an older one for the same person
        // lacks the languages a later catalog asked for
        if (!loadRequest.isLatest(token) || id !== personId()) {
            return;
        }
        loadedId = id;
        profile.set(person ? mapPersonProfile(person) : null);
        filmography.set(
            person
                ? withTranslatedTitles(
                      mapPersonFilmography(person),
                      translations
                  )
                : []
        );
        isLoading.set(false);
        titleScope.titlesLoaded();
    };

    effect(() => {
        const id = personId();
        if (!Number.isInteger(id) || id <= 0) {
            loadRequest.start();
            loadedId = null;
            profile.set(null);
            filmography.set([]);
            titleScope.resetMatches();
            isLoading.set(false);
            const parent = workspacePortalCommands(route, deps.portal);
            if (parent) {
                untracked(
                    () => void router.navigate(parent, { replaceUrl: true })
                );
            }
            return;
        }
        // The app language picks the main request: a change reloads too
        tmdbRuntime.language();
        const languages = extraLanguages();
        untracked(() => void loadPerson(id, languages));
    });

    return {
        ...titleScope,
        profile: profile.asReadonly(),
        isLoading: isLoading.asReadonly(),

        /** History Back; the portal's default section when it opened the session. */
        goBack(): void {
            backNavigation.back(() =>
                workspacePortalCommands(route, deps.portal)
            );
        },
    };
}
