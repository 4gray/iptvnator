import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    ActorViewComponent,
    createActorRouteState,
} from '@iptvnator/ui/shared-portals';
import {
    buildCatalogTitleIndex,
    lookupCatalogTitle,
} from '../tmdb-similar.util';

/**
 * Actor page inside an Xtream portal: TMDB person + full filmography.
 * Scope "This portal" matches against the loaded catalog; "All portals"
 * (Electron only) matches against every imported Xtream playlist via the
 * DB worker. Matched titles navigate straight to their detail view, the
 * rest open the current portal's search prefilled.
 */
@Component({
    template: `<app-actor-view
        [profile]="profile()"
        [items]="items()"
        [isLoading]="isLoading()"
        [isMatching]="isMatchingGlobal()"
        [showAvailabilityFilter]="showAvailabilityFilter()"
        [showScopeToggle]="showScopeToggle"
        [scope]="scope()"
        (scopeChanged)="onScopeChanged($event)"
        (itemClicked)="openItem($event)"
        (backClicked)="goBack()"
    />`,
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ActorViewComponent],
})
export class XtreamActorRouteComponent {
    private readonly xtreamStore = inject(XtreamStore);

    private readonly vodIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.vodStreams())
    );
    private readonly serialIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.serialStreams())
    );

    private readonly state = createActorRouteState({
        portal: 'xtreams',
        playlistId: () => this.xtreamStore.currentPlaylist()?.id ?? null,
        portalMatchFor: (credit) =>
            lookupCatalogTitle(
                credit.mediaType === 'movie'
                    ? this.vodIndex()
                    : this.serialIndex(),
                credit.title,
                credit.year
            ),
    });

    readonly profile = this.state.profile;
    readonly items = this.state.items;
    readonly isLoading = this.state.isLoading;
    readonly isMatchingGlobal = this.state.isMatchingGlobal;
    readonly showAvailabilityFilter = this.state.showAvailabilityFilter;
    readonly showScopeToggle = this.state.showScopeToggle;
    readonly scope = this.state.scope;
    readonly onScopeChanged = this.state.onScopeChanged;
    readonly openItem = this.state.openItem;
    readonly goBack = this.state.goBack;
}
