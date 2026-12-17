import { computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
    ActorFilmographyCredit,
    ActorProfile,
    TmdbEnrichmentService,
    mapPersonFilmography,
    mapPersonProfile,
} from '@iptvnator/shared/tmdb-runtime';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { workspacePortalCommands } from '@iptvnator/portal/shared/util';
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
}

/**
 * The Actor route of a portal: TMDB person and full filmography, with the
 * shared portal / all-portals scope. Call it in an injection context; the
 * route component only binds the template.
 */
export function createActorRouteState(deps: ActorRouteStateDeps) {
    const route = inject(ActivatedRoute);
    const backNavigation = inject(WorkspaceBackNavigationService);
    const tmdbEnrichment = inject(TmdbEnrichmentService);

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
        namesOf: (credit) => [credit.title],
        portalMatchFor: deps.portalMatchFor,
    });

    const loadPerson = async (id: number): Promise<void> => {
        isLoading.set(true);
        titleScope.resetMatches();
        const person = await tmdbEnrichment.getPersonDetails(id);
        if (id !== personId()) {
            return;
        }
        profile.set(person ? mapPersonProfile(person) : null);
        filmography.set(person ? mapPersonFilmography(person) : []);
        isLoading.set(false);
        titleScope.titlesLoaded();
    };

    effect(() => {
        const id = personId();
        if (Number.isInteger(id) && id > 0) {
            void loadPerson(id);
        }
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
