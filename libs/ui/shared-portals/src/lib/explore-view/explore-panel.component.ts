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
import {
    EXPLORE_FILTER_ALL,
    isExploreAiringLive,
    isExploreFilterActive,
    type ExploreAiring,
    type ExploreAirings,
    type ExploreAvailability,
    type ExploreFilter,
    type ExploreGraph,
    type ExploreKindFilter,
    type ExploreLibraryMatch,
    type ExploreLink,
    type ExploreNode,
    type ExploreRelation,
    type ExploreScopeFilter,
} from '@iptvnator/shared/tmdb-runtime';
import { StateViewComponent } from '@iptvnator/ui/state';
import { ExploreOnAirComponent } from './explore-on-air.component';

interface ExploreLinkGroup {
    /** Heading translation key */
    heading: string;
    testId: string;
    links: readonly ExploreLink[];
    /** Rows show their role next to the year (a person's filmography). */
    dated: boolean;
}

interface FilterChip<Value> {
    value: Value;
    labelKey: string;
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

export function exploreRelationKey(relation: ExploreRelation): string {
    return `EXPLORE.RELATION.${relation.toUpperCase().replace('-', '_')}`;
}

/**
 * Explore's side panel: the centre with its Play action, when it airs,
 * the filters, and the links as lists. A title lists its links by
 * relation; a person lists the whole filmography, what the user has first.
 */
@Component({
    selector: 'app-explore-panel',
    imports: [
        ExploreOnAirComponent,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './explore-panel.component.html',
    styleUrl: './explore-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExplorePanelComponent {
    /** The graph with the filter applied to links and filmography. */
    readonly graph = input.required<ExploreGraph>();
    readonly availability = input<ExploreAvailability>(new Map());
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);
    /** Availability can be shown (some way to match the library exists). */
    readonly canMatchLibrary = input(false);
    readonly isMatching = input(false);
    readonly filter = input<ExploreFilter>(EXPLORE_FILTER_ALL);

    readonly nodeSelected = output<ExploreNode>();
    readonly matchOpened = output<ExploreLibraryMatch>();
    readonly watch = output<ExploreAiring>();
    readonly filterChanged = output<ExploreFilter>();

    readonly isPerson = computed(() => this.graph().centre.kind === 'person');
    readonly centreMatch = computed(
        () => this.availability().get(this.graph().centre.key) ?? null
    );
    readonly filterActive = computed(() =>
        isExploreFilterActive(this.filter())
    );

    /** A person's titles: the filmography when loaded, else the ring. */
    private readonly titles = computed(
        () => this.graph().filmography ?? this.graph().links
    );
    readonly availableCount = computed(
        () =>
            this.titles().filter((link) =>
                this.availability().has(link.node.key)
            ).length
    );

    readonly scopeChips = computed<FilterChip<ExploreScopeFilter>[]>(() => {
        const scope = this.filter().scope;
        const chips: FilterChip<ExploreScopeFilter>[] = [
            { value: 'all', labelKey: 'XTREAM.ACTOR_FILTER_ALL' },
        ];
        if (this.canMatchLibrary() || scope === 'library')
            chips.push({
                value: 'library',
                labelKey: 'EXPLORE.FILTER.LIBRARY',
            });
        if (this.airings().size > 0 || scope === 'on-air')
            chips.push({ value: 'on-air', labelKey: 'EXPLORE.FILTER.ON_AIR' });
        return chips;
    });

    readonly kindChips = computed<FilterChip<ExploreKindFilter>[]>(() => [
        { value: 'movie', labelKey: 'PORTALS.MOVIES' },
        { value: 'tv', labelKey: 'PORTALS.SERIES' },
        // A person's links are all titles.
        ...(this.isPerson()
            ? []
            : [
                  {
                      value: 'person' as const,
                      labelKey: 'EXPLORE.FILTER.PEOPLE',
                  },
              ]),
    ]);

    readonly groups = computed<ExploreLinkGroup[]>(() => {
        if (!this.isPerson()) {
            const links = this.graph().links;
            return RELATION_ORDER.map((relation) => ({
                heading: exploreRelationKey(relation),
                testId: `explore-group-${relation}`,
                links: links.filter((link) => link.relation === relation),
                dated: false,
            })).filter((group) => group.links.length > 0);
        }
        const titles = this.titles();
        if (!this.canMatchLibrary()) {
            return [
                {
                    heading: 'EXPLORE.FILMOGRAPHY.TITLE',
                    testId: 'explore-group-filmography',
                    links: titles,
                    dated: true,
                },
            ].filter((group) => group.links.length > 0);
        }
        const has = (link: ExploreLink) =>
            this.availability().has(link.node.key);
        return [
            {
                heading: 'EXPLORE.FILMOGRAPHY.IN_LIBRARY',
                testId: 'explore-group-library',
                links: titles.filter(has),
                dated: true,
            },
            {
                heading: 'EXPLORE.NOT_IN_SOURCES',
                testId: 'explore-group-other',
                links: titles.filter((link) => !has(link)),
                dated: true,
            },
        ].filter((group) => group.links.length > 0);
    });

    kindKey(node: ExploreNode): string {
        return `EXPLORE.KIND.${node.kind.toUpperCase()}`;
    }

    relationKey(relation: ExploreRelation): string {
        return exploreRelationKey(relation);
    }

    matchFor(node: ExploreNode): ExploreLibraryMatch | null {
        return this.availability().get(node.key) ?? null;
    }

    /** `live`, `soon` or null: the row's on-air badge. */
    onAir(node: ExploreNode): 'live' | 'soon' | null {
        const next = this.airings().get(node.key)?.[0];
        if (!next) return null;
        return isExploreAiringLive(next, this.nowMs()) ? 'live' : 'soon';
    }

    setScope(scope: ExploreScopeFilter): void {
        this.filterChanged.emit({ ...this.filter(), scope });
    }

    /** A kind chip toggles: pressing the active one clears it. */
    toggleKind(kind: ExploreKindFilter): void {
        this.filterChanged.emit({
            ...this.filter(),
            kind: this.filter().kind === kind ? 'all' : kind,
        });
    }

    resetFilter(): void {
        this.filterChanged.emit(EXPLORE_FILTER_ALL);
    }
}
