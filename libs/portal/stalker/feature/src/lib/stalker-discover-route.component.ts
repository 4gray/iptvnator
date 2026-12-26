import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    DiscoverViewComponent,
    createDiscoverRouteState,
} from '@iptvnator/ui/shared-portals';
import { portalIdFromRoute } from './stalker-route-portal-id';

/**
 * Discover page inside a Stalker portal. The portal catalog is
 * server-paginated, so "This portal" has no availability matching — every
 * title opens the portal search prefilled. "All portals" (Electron only)
 * matches against the imported Xtream playlists and navigates there.
 */
@Component({
    template: `<app-discover-view
        [facets]="facets()"
        [items]="items()"
        [isLoading]="isLoading()"
        [tmdbEnabled]="tmdbEnabled()"
        [loadFailed]="loadFailed()"
        [isMatching]="isMatchingGlobal()"
        [showAvailabilityFilter]="showAvailabilityFilter()"
        [showScopeToggle]="showScopeToggle"
        [scope]="scope()"
        (scopeChanged)="onScopeChanged($event)"
        (itemClicked)="openItem($event)"
        (backClicked)="goBack()"
        (retryRequested)="retry()"
    />`,
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DiscoverViewComponent],
})
export class StalkerDiscoverRouteComponent {
    private readonly route = inject(ActivatedRoute);

    private readonly state = createDiscoverRouteState({
        portal: 'stalker',
        playlistId: () => portalIdFromRoute(this.route),
    });

    readonly facets = this.state.facets;
    readonly items = this.state.items;
    readonly isLoading = this.state.isLoading;
    readonly tmdbEnabled = this.state.tmdbEnabled;
    readonly loadFailed = this.state.loadFailed;
    readonly retry = this.state.retry;
    readonly isMatchingGlobal = this.state.isMatchingGlobal;
    readonly showAvailabilityFilter = this.state.showAvailabilityFilter;
    readonly showScopeToggle = this.state.showScopeToggle;
    readonly scope = this.state.scope;
    readonly onScopeChanged = this.state.onScopeChanged;
    readonly openItem = this.state.openItem;
    readonly goBack = this.state.goBack;
}
