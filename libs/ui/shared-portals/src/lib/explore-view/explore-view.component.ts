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
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import {
    countExploreFilters,
    filterExploreLinks,
    offeredExploreFilters,
    type ExploreAiring,
    type ExploreAirings,
    type ExploreAvailability,
    type ExploreFilter,
    type ExploreGraph,
    type ExploreLink,
    type ExploreNode,
    type ExploreRelation,
    type ExploreStartItem,
} from '@iptvnator/services';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { ExploreMapComponent } from './explore-map.component';
import { ExploreOnAirComponent } from './explore-on-air.component';
import { ExploreSearchComponent } from './explore-search.component';
import { ExploreStartComponent } from './explore-start.component';

export type ExploreViewState =
    'start' | 'loading' | 'ready' | 'not-found' | 'error' | 'tmdb-off';

export interface ExploreTrailStep {
    key: string;
    title: string;
}

interface ExploreLinkGroup {
    relation: ExploreRelation;
    links: ExploreLink[];
}

/** Panel order: people before titles, the way the ring balances them. */
const RELATION_ORDER: readonly ExploreRelation[] = [
    'cast',
    'director',
    'creator',
    'acted-in',
    'directed',
    'similar',
];

/**
 * Explore (Settings → Labs): the trail of where the user has been, the
 * one-hop map and a panel with the centre and its links grouped by
 * relation. Pure view: the route owns loading, availability and routing.
 */
@Component({
    selector: 'app-explore-view',
    imports: [
        ExploreMapComponent,
        ExploreOnAirComponent,
        ExploreSearchComponent,
        ExploreStartComponent,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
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
    /** Availability can be shown (desktop catalog matcher present) */
    readonly canMatchLibrary = input(false);
    readonly isMatching = input(false);
    /** "On air" airings by node key (desktop with an XMLTV schedule). */
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);
    /** Recently watched titles offered on the start screen. */
    readonly history = input<readonly ExploreStartItem[]>([]);
    readonly searchResults = input<readonly ExploreNode[]>([]);
    readonly searching = input(false);

    readonly nodeSelected = output<ExploreNode>();
    readonly matchOpened = output<CatalogTitleMatch>();
    readonly trailSelected = output<string>();
    readonly settingsRequested = output<'tmdb' | 'explore'>();
    readonly retry = output<void>();
    readonly watch = output<ExploreAiring>();
    readonly searchChanged = output<string>();
    readonly historySelected = output<ExploreStartItem>();
    /** Back to the start screen. */
    readonly homeClicked = output<void>();

    /** The chip the user picked; `activeFilter` is what actually applies. */
    private readonly pickedFilter = signal<ExploreFilter>('all');
    private readonly onAirKeys = computed(() => new Set(this.airings().keys()));
    readonly filterCounts = computed(() =>
        countExploreFilters(
            this.graph()?.links ?? [],
            this.availability(),
            this.onAirKeys()
        )
    );
    readonly filters = computed(() =>
        offeredExploreFilters(this.filterCounts())
    );
    /** A filter that stopped narrowing (new centre) falls back to "all". */
    readonly activeFilter = computed<ExploreFilter>(() =>
        this.filters().includes(this.pickedFilter())
            ? this.pickedFilter()
            : 'all'
    );
    readonly shownGraph = computed<ExploreGraph | null>(() => {
        const graph = this.graph();
        if (!graph) return null;
        return {
            ...graph,
            links: filterExploreLinks(
                graph.links,
                this.activeFilter(),
                this.availability(),
                this.onAirKeys()
            ),
        };
    });
    readonly backClicked = output<void>();

    readonly centreMatch = computed(() => {
        const graph = this.graph();
        return graph
            ? (this.availability().get(graph.centre.key) ?? null)
            : null;
    });

    /** For a person: how many of the titles on the map the user has. */
    readonly availableCount = computed(
        () =>
            (this.graph()?.links ?? []).filter((link) =>
                this.availability().has(link.node.key)
            ).length
    );

    /** Panel groups: within each, titles the sources have come first. */
    readonly groups = computed<ExploreLinkGroup[]>(() => {
        const links = this.shownGraph()?.links ?? [];
        const available = this.availability();
        return RELATION_ORDER.map((relation) => ({
            relation,
            links: links
                .filter((link) => link.relation === relation)
                .sort(
                    (a, b) =>
                        Number(available.has(b.node.key)) -
                        Number(available.has(a.node.key))
                ),
        })).filter((group) => group.links.length > 0);
    });

    constructor() {
        registerWorkspaceBack({ run: () => this.backClicked.emit() });
    }

    relationKey(relation: ExploreRelation): string {
        return `EXPLORE.RELATION.${relation.toUpperCase().replace('-', '_')}`;
    }

    kindKey(node: ExploreNode): string {
        return `EXPLORE.KIND.${node.kind.toUpperCase()}`;
    }

    setFilter(filter: ExploreFilter): void {
        this.pickedFilter.set(filter);
    }

    filterKey(filter: ExploreFilter): string {
        return `EXPLORE.FILTER.${filter.toUpperCase().replace('-', '_')}`;
    }

    matchFor(node: ExploreNode): CatalogTitleMatch | null {
        return this.availability().get(node.key) ?? null;
    }
}
