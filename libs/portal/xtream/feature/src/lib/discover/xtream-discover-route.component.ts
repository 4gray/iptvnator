import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { DiscoverTitle } from '@iptvnator/shared/tmdb-runtime';
import {
    DiscoverViewComponent,
    createDiscoverRouteState,
} from '@iptvnator/ui/shared-portals';
import {
    buildCatalogTitleIndex,
    lookupCatalogTitle,
} from '../tmdb-similar.util';

/**
 * Discover page inside an Xtream portal: popular TMDB titles for one
 * metadata facet (year, genre or country, from the detail-page chips).
 * Scope "This portal" matches against the loaded catalog; "All portals"
 * (Electron only) matches against every imported Xtream playlist via the
 * DB worker. Matched titles navigate straight to their detail view, the
 * rest open the current portal's search prefilled.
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
export class XtreamDiscoverRouteComponent {
    private readonly xtreamStore = inject(XtreamStore);

    private readonly vodIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.vodStreams())
    );
    private readonly serialIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.serialStreams())
    );

    private readonly state = createDiscoverRouteState({
        portal: 'xtreams',
        playlistId: () => this.xtreamStore.currentPlaylist()?.id ?? null,
        portalMatchFor: (title) => this.portalMatchFor(title),
        /**
         * TMDB usually answers before a cold catalog finishes importing, and
         * the content gate renders this route while that runs. Publishing
         * results against an empty catalog would state that titles the user
         * owns are missing, so availability waits for the catalog too.
         * Keyed on what is in flight rather than on isContentInitialized, so
         * a failed import settles the page instead of spinning forever.
         */
        catalogReady: computed(
            () =>
                !this.xtreamStore.isLoadingContent() &&
                !this.xtreamStore.isLoadingCategories() &&
                !this.xtreamStore.isImporting()
        ),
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

    private portalMatchFor(title: DiscoverTitle) {
        const index =
            title.mediaType === 'movie' ? this.vodIndex() : this.serialIndex();
        // The localized title first, then TMDB's original: the catalog
        // stores whatever the panel named the file
        return (
            lookupCatalogTitle(index, title.title, title.year) ??
            (title.originalTitle
                ? lookupCatalogTitle(index, title.originalTitle, title.year)
                : null)
        );
    }
}
