import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access/workspace-back';
import {
    TitleResultItem,
    TitleResultsComponent,
    TitleResultsScope,
} from '../title-results/title-results.component';
import { StandbyViewComponent, StateViewComponent } from '@iptvnator/ui/state';
import { DiscoverRouteParams } from './discover-params';

/**
 * Discover page shell: facet header ("Movies · Drama · 1990") over the
 * shared title-results grid. Same surface as the actor page minus the
 * person profile.
 */
@Component({
    selector: 'app-discover-view',
    imports: [
        MatProgressSpinnerModule,
        StandbyViewComponent,
        StateViewComponent,
        TranslatePipe,
        TitleResultsComponent,
    ],
    templateUrl: './discover-view.component.html',
    styleUrls: ['./discover-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiscoverViewComponent<T extends TitleResultItem> {
    readonly facets = input.required<DiscoverRouteParams>();
    readonly items = input<T[]>([]);
    readonly isLoading = input(false);
    /** False while TMDB metadata is off: the page explains instead of loading */
    readonly tmdbEnabled = input(true);
    /** The TMDB request failed (TMDB is on) */
    readonly loadFailed = input(false);
    /** Cross-playlist matching in flight (All-portals scope) */
    readonly isMatching = input(false);
    /** Shows the all/in-library filter (portals with a local catalog) */
    readonly showAvailabilityFilter = input(false);
    /** Shows the this-portal/all-portals scope switch (Electron only) */
    readonly showScopeToggle = input(false);
    readonly scope = input<TitleResultsScope>('portal');

    readonly itemClicked = output<T>();
    /** The workspace header's Back on this page. */
    readonly backClicked = output<void>();
    readonly scopeChanged = output<TitleResultsScope>();
    readonly retryRequested = output<void>();

    readonly mediaTypeLabelKey = computed(() =>
        this.facets().type === 'tv'
            ? 'XTREAM.DISCOVER_SERIES'
            : 'XTREAM.DISCOVER_MOVIES'
    );

    /** Facet labels rendered as header chips, filter-value order */
    readonly facetLabels = computed<string[]>(() => {
        const facets = this.facets();
        return [
            facets.genreLabel,
            facets.year !== null ? String(facets.year) : null,
            facets.countryLabel ?? facets.countryCode,
        ].filter((label): label is string => label !== null);
    });

    private readonly router = inject(Router);

    openTmdbSettings(): void {
        void this.router.navigate(['/workspace/settings', 'tmdb']);
    }

    constructor() {
        registerWorkspaceBack({ run: () => this.backClicked.emit() });
    }
}
