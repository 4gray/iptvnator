import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import {
    isExploreAiringLive,
    type ExploreAiring,
    type ExploreAirings,
    type ExploreAvailability,
    type ExploreGraph,
    type ExploreLink,
    type ExploreNode,
    type ExploreRelation,
} from '@iptvnator/services';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { ExploreMapComponent } from './explore-map.component';
import { ExploreOnAirComponent } from './explore-on-air.component';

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

    readonly nodeSelected = output<ExploreNode>();
    readonly matchOpened = output<CatalogTitleMatch>();
    readonly trailSelected = output<string>();
    readonly settingsRequested = output<'tmdb' | 'explore'>();
    readonly retry = output<void>();
    readonly watch = output<ExploreAiring>();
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

    readonly groups = computed<ExploreLinkGroup[]>(() => {
        const links = this.graph()?.links ?? [];
        return RELATION_ORDER.map((relation) => ({
            relation,
            links: links.filter((link) => link.relation === relation),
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

    /** Seed card badge: on now, soon, or nothing. */
    seedOnAir(node: ExploreNode): string | null {
        const next = this.airings().get(node.key)?.[0];
        if (!next) return null;
        return isExploreAiringLive(next, this.nowMs())
            ? 'EXPLORE.ON_AIR.BADGE_LIVE'
            : 'EXPLORE.ON_AIR.BADGE_SOON';
    }

    matchFor(node: ExploreNode): CatalogTitleMatch | null {
        return this.availability().get(node.key) ?? null;
    }
}
