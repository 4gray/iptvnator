import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access/workspace-back';
import {
    EXPLORE_FILTER_ALL,
    filterExploreLinks,
    type ExploreAiring,
    type ExploreAirings,
    type ExploreAvailability,
    type ExploreFilter,
    type ExploreGraph,
    type ExploreLibraryMatch,
    type ExploreNode,
    type ExploreStartPoint,
} from '@iptvnator/shared/tmdb-runtime';
import { StandbyViewComponent, StateViewComponent } from '@iptvnator/ui/state';
import { ExploreMapComponent } from './explore-map.component';
import { ExplorePanelComponent } from './explore-panel.component';
import { ExploreSearchComponent } from './explore-search.component';
import { ExploreStartComponent } from './explore-start.component';

export type ExploreViewState =
    'start' | 'loading' | 'ready' | 'not-found' | 'error' | 'tmdb-off';

export interface ExploreTrailStep {
    key: string;
    title: string;
}

/**
 * Explore (Settings → Labs): the bar (the trail of where the user has
 * been, search), then the start screen or the one-hop map with its
 * panel. Pure view: the route owns loading, availability and routing; the
 * filter is view state and stays while the user moves through the map.
 */
@Component({
    selector: 'app-explore-view',
    imports: [
        ExploreMapComponent,
        ExplorePanelComponent,
        ExploreSearchComponent,
        ExploreStartComponent,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        StandbyViewComponent,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './explore-view.component.html',
    styleUrl: './explore-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreViewComponent {
    readonly state = input.required<ExploreViewState>();
    readonly graph = input<ExploreGraph | null>(null);
    readonly availability = input<ExploreAvailability>(new Map());
    readonly trail = input<readonly ExploreTrailStep[]>([]);
    readonly seeds = input<readonly ExploreNode[]>([]);
    /** Watched titles offered as starting points. */
    readonly startPoints = input<readonly ExploreStartPoint[]>([]);
    /** Availability can be shown (some way to match the library exists). */
    readonly canMatchLibrary = input(false);
    readonly isMatching = input(false);
    /** "On air" airings by node key (desktop with an XMLTV schedule). */
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);
    readonly searchResults = input<readonly ExploreNode[]>([]);
    readonly searching = input(false);
    /** Lab requirements still to set up, for the start screen's notice. */
    readonly setupMissing = input(0);

    readonly nodeSelected = output<ExploreNode>();
    readonly startPointSelected = output<ExploreStartPoint>();
    readonly matchOpened = output<ExploreLibraryMatch>();
    readonly trailSelected = output<string>();
    /** Back to the start screen. */
    readonly homeSelected = output<void>();
    readonly searchChanged = output<string>();
    readonly settingsRequested = output<'tmdb' | 'explore'>();
    readonly retry = output<void>();
    readonly watch = output<ExploreAiring>();
    /** Leave Explore (the workspace's own Back). */
    readonly backClicked = output<void>();

    readonly filter = signal<ExploreFilter>(EXPLORE_FILTER_ALL);

    /** The graph as filtered: what the map draws and the panel lists. */
    readonly visibleGraph = computed<ExploreGraph | null>(() => {
        const graph = this.graph();
        if (!graph) return null;
        const keep = (links: ExploreGraph['links']) =>
            filterExploreLinks(
                links,
                this.filter(),
                this.availability(),
                this.airings()
            );
        return {
            ...graph,
            links: keep(graph.links),
            ...(graph.filmography
                ? { filmography: keep(graph.filmography) }
                : {}),
        };
    });

    /** Links the filter hides from the map. */
    readonly hiddenCount = computed(
        () =>
            (this.graph()?.links.length ?? 0) -
            (this.visibleGraph()?.links.length ?? 0)
    );

    constructor() {
        // The workspace header's Back is Explore's Back: no arrow of its own.
        registerWorkspaceBack({ run: () => this.stepBack() });
    }

    /** One step back along the trail, then the start screen, then out. */
    stepBack(): void {
        const trail = this.trail();
        if (trail.length > 1) {
            this.trailSelected.emit(trail[trail.length - 2].key);
        } else if (trail.length > 0) {
            // Only a map has a start screen to return to; an empty, failed or
            // TMDB-off start screen leaves Explore.
            this.homeSelected.emit();
        } else {
            this.backClicked.emit();
        }
    }
}
