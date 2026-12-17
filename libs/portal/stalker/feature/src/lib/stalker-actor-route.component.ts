import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    ActorViewComponent,
    createActorRouteState,
} from '@iptvnator/ui/shared-portals';
import { portalIdFromRoute } from './stalker-route-portal-id';

/**
 * Actor page inside a Stalker portal. The portal catalog is
 * server-paginated, so "This portal" has no availability matching — every
 * title opens the portal search prefilled. "All portals" (Electron only)
 * matches against the imported Xtream playlists and navigates there.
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
export class StalkerActorRouteComponent {
    private readonly route = inject(ActivatedRoute);

    private readonly state = createActorRouteState({
        portal: 'stalker',
        playlistId: () => portalIdFromRoute(this.route),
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
