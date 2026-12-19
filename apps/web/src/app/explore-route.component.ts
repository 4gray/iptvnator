import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { buildXtreamNavigationTarget } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import {
    currentExploreAirings,
    ExploreAiring,
    ExploreAirings,
    ExploreAiringsService,
    ExploreAvailability,
    ExploreGraph,
    ExploreGraphService,
    ExploreKnownTitle,
    ExploreLibraryMatch,
    ExploreNode,
    exploreNodeKey,
    ExploreStartPoint,
    exploreStartPoints,
    nextExploreTrail,
    parseExploreNodeKey,
    parseExploreTrail,
} from '@iptvnator/shared/tmdb-runtime';
import {
    EXPLORE_LAB,
    ExploreLabOptions,
    extractYear,
} from '@iptvnator/shared/interfaces';
import {
    ExploreTrailStep,
    ExploreViewComponent,
    ExploreViewState,
} from '@iptvnator/ui/shared-portals';
import {
    ExploreLibraryService,
    resolveExploreStartPoints,
} from './explore-library.service';
import {
    countMissingLabRequirements,
    injectLabRequirements,
} from '@iptvnator/workspace/shell/util';

/** Titles fetched per ring when only available ones are kept. */
const AVAILABLE_ONLY_POOL = 40;
const SEED_COUNT = 18;
const START_POINTS = 12;
// Watched titles to try: some are not on TMDB at all.
const START_CANDIDATES = 24;

/**
 * `/workspace/explore` (Settings → Labs → Explore). Query parameters carry
 * the state so Back, reload and links work: `node` is the centre
 * (`movie:603`), `path` the trail, and `kind`/`title`/`year` hand over a
 * title that has no TMDB id yet (a details page, a watched title).
 */
@Component({
    selector: 'app-explore-route',
    imports: [ExploreViewComponent],
    templateUrl: './explore-route.component.html',
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreRouteComponent {
    private readonly explore = inject(ExploreGraphService);
    private readonly library = inject(ExploreLibraryService);
    private readonly onAir = inject(ExploreAiringsService);
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly settings = inject(SettingsStore);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    /** Every map step pushes an entry; leaving returns to before this one. */
    private readonly entryIndex = this.backNavigation.currentIndex();

    private readonly params = toSignal(this.route.queryParamMap, {
        initialValue: this.route.snapshot.queryParamMap,
    });
    private readonly centreKey = computed(() =>
        parseExploreNodeKey(this.params().get('node'))
    );
    private readonly trailKeys = computed(() => {
        const keys = parseExploreTrail(this.params().get('path'));
        const centre = this.centreKey();
        if (!centre) return keys;
        const key = exploreNodeKey(centre.kind, centre.tmdbId);
        return keys[keys.length - 1] === key
            ? keys
            : nextExploreTrail(keys, key);
    });
    private readonly options = computed(
        () => this.settings.resolvedLabs().exploreOptions
    );
    /** Titles of nodes seen this session, for the trail labels. */
    private readonly labels = signal(new Map<string, string>());
    private readonly reloads = signal(0);
    private request = 0;
    private searchRequest = 0;

    /** Watched and favorite titles of every source type. */
    private readonly known = signal<readonly ExploreKnownTitle[]>([]);
    private knownGeneration = '';
    private readonly requirements = injectLabRequirements(EXPLORE_LAB);

    readonly state = signal<ExploreViewState>('loading');
    readonly graph = signal<ExploreGraph | null>(null);
    readonly availability = signal<ExploreAvailability>(new Map());
    readonly isMatching = signal(false);
    readonly seeds = signal<ExploreNode[]>([]);
    readonly airings = signal<ExploreAirings>(new Map());
    readonly searchResults = signal<readonly ExploreNode[]>([]);
    readonly searching = signal(false);
    /** Ticks each minute so "now" and "until" labels stay true. */
    readonly nowMs = signal(Date.now());
    /** Ended airings drop as the minute clock moves, Watch with them. */
    readonly currentAirings = computed(() =>
        currentExploreAirings(this.airings(), this.nowMs())
    );

    /** Start point key → TMDB id, or null when TMDB does not know it. */
    private readonly startIds = signal<ReadonlyMap<string, number | null>>(
        new Map()
    );
    private readonly startCandidates = computed(() =>
        exploreStartPoints(this.known(), START_CANDIDATES)
    );
    /** Only watched titles TMDB knows; each appears once it resolves. */
    readonly startPoints = computed(() => {
        const ids = this.startIds();
        return this.startCandidates()
            .filter((point) => !!ids.get(point.key))
            .slice(0, START_POINTS);
    });
    /** The Xtream catalog matcher, or at least history to match against. */
    readonly canMatchLibrary = computed(
        () => this.explore.canMatchLibrary || this.known().length > 0
    );
    readonly setupMissing = computed(() =>
        countMissingLabRequirements(this.requirements())
    );
    readonly trail = computed<ExploreTrailStep[]>(() =>
        this.trailKeys().map((key) => ({
            key,
            title: this.labels().get(key) ?? '…',
        }))
    );

    constructor() {
        const timer = setInterval(() => this.nowMs.set(Date.now()), 60_000);
        inject(DestroyRef).onDestroy(() => clearInterval(timer));
        effect(() => {
            const centre = this.centreKey();
            const params = this.params();
            const options = this.options();
            this.reloads();
            // A relock or profile switch changes what may show: start over.
            const generation = this.library.generation();
            untracked(() => {
                if (generation !== this.knownGeneration) {
                    this.known.set([]);
                    this.availability.set(new Map());
                    this.airings.set(new Map());
                }
                this.knownGeneration = generation;
            });
            untracked(() => void this.run(centre, params, options));
        });
        effect(() => {
            const candidates = this.startCandidates();
            untracked(
                () =>
                    void resolveExploreStartPoints(
                        candidates,
                        this.startIds,
                        START_POINTS,
                        (point) =>
                            this.explore.resolve(
                                point.kind,
                                point.title,
                                point.year
                            )
                    )
            );
        });
    }

    select(node: ExploreNode): void {
        this.remember([node]);
        this.selectKey(node.key);
    }

    selectKey(key: string): void {
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: {
                node: key,
                path: nextExploreTrail(this.trailKeys(), key).join(','),
            },
        });
    }

    /** A watched title: the matcher turns its name into a TMDB id. */
    selectStartPoint(point: ExploreStartPoint): void {
        const id = this.startIds().get(point.key);
        if (id) return this.selectKey(exploreNodeKey(point.kind, id));
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: {
                kind: point.kind,
                title: point.title,
                ...(point.year ? { year: String(point.year) } : {}),
            },
        });
    }

    goHome(): void {
        void this.router.navigate([], { relativeTo: this.route });
    }

    async search(query: string): Promise<void> {
        const request = ++this.searchRequest;
        if (!query) {
            this.searchResults.set([]);
            this.searching.set(false);
            return;
        }
        this.searching.set(true);
        const results = await this.explore.search(query).catch(() => []);
        if (request !== this.searchRequest) return;
        this.searchResults.set(results);
        this.searching.set(false);
    }

    /** Opens the title's own page in the source that has it. */
    open(match: ExploreLibraryMatch): void {
        if (match.catalog) {
            void this.router.navigate([
                '/workspace/xtreams',
                match.catalog.playlistId,
                match.catalog.type === 'movie' ? 'vod' : 'series',
                match.catalog.categoryId,
                match.catalog.xtreamId,
            ]);
            return;
        }
        const target = match.knownUid
            ? this.library.target(match.knownUid)
            : null;
        if (target)
            void this.router.navigate(target.link, { state: target.state });
    }

    /** Plays the airing's channel through the Xtream live handoff. */
    watch(airing: ExploreAiring): void {
        const stream = airing.stream;
        if (!stream) return;
        const target = buildXtreamNavigationTarget({
            playlistId: stream.playlistId,
            type: 'live',
            itemId: stream.xtreamId,
            title: stream.title,
            imageUrl: stream.logo,
        });
        void this.router.navigate(target.link, { state: target.state });
    }

    openSettings(section: 'tmdb' | 'explore'): void {
        void this.router.navigate(['/workspace/settings', section]);
    }

    reload(): void {
        this.reloads.update((count) => count + 1);
    }

    goBack(): void {
        this.backNavigation.backBefore(
            this.entryIndex,
            () => '/workspace/sources'
        );
    }

    private async run(
        centre: ReturnType<typeof parseExploreNodeKey>,
        params: ParamMap,
        options: ExploreLabOptions
    ): Promise<void> {
        const request = ++this.request;
        const current = () => request === this.request;
        const knownTitles = this.library.current();
        void knownTitles.then((known) => current() && this.known.set(known));
        if (!this.explore.tmdbEnabled) {
            this.state.set('tmdb-off');
            return;
        }
        this.state.set('loading');
        try {
            if (!centre) {
                const kind = params.get('kind');
                const title = params.get('title')?.trim();
                if ((kind === 'movie' || kind === 'tv') && title) {
                    const year = extractYear(params.get('year') ?? '');
                    const id = await this.explore.resolve(kind, title, year);
                    if (!current()) return;
                    if (id) {
                        this.selectReplacing(exploreNodeKey(kind, id));
                    } else {
                        this.state.set('not-found');
                    }
                    return;
                }
                await this.loadSeeds(current);
                return;
            }
            await this.loadGraph(
                centre.kind,
                centre.tmdbId,
                options,
                current,
                knownTitles
            );
        } catch {
            if (current()) this.state.set('error');
        }
    }

    private async loadGraph(
        kind: ExploreNode['kind'],
        tmdbId: number,
        options: ExploreLabOptions,
        current: () => boolean,
        knownTitles: Promise<ExploreKnownTitle[]>
    ): Promise<void> {
        // History matches count too, so the filter also works in the browser.
        const known = await knownTitles;
        if (!current()) return;
        const filter =
            options.availableOnly &&
            (this.explore.canMatchLibrary || known.length > 0);
        const graph = await this.explore.load(
            kind,
            tmdbId,
            filter ? AVAILABLE_ONLY_POOL : options.maxLinks
        );
        if (!current()) return;
        if (!graph) {
            this.state.set('not-found');
            return;
        }
        const ring = [graph.centre, ...graph.links.map((link) => link.node)];
        // A person's filmography beyond the ring is matched in a second pass.
        const rest = (graph.filmography ?? [])
            .map((link) => link.node)
            .filter((node) => !ring.some((item) => item.key === node.key));
        this.remember(ring);
        this.availability.set(new Map());
        this.loadAirings([...ring, ...rest], current);
        this.graph.set(
            filter
                ? { ...graph, links: graph.links.slice(0, options.maxLinks) }
                : graph
        );
        this.state.set('ready');
        if (!this.explore.canMatchLibrary && known.length === 0) return;
        this.isMatching.set(true);
        try {
            const onRing = await this.explore.availability(ring, known);
            if (!current()) return;
            this.availability.set(onRing);
            if (filter) {
                this.graph.set({
                    ...graph,
                    links: graph.links
                        .filter(
                            (link) =>
                                link.node.kind === 'person' ||
                                onRing.has(link.node.key)
                        )
                        .slice(0, options.maxLinks),
                });
            }
            if (rest.length === 0) return;
            const beyond = await this.explore.availability(rest, known);
            if (current())
                this.availability.set(new Map([...onRing, ...beyond]));
        } finally {
            if (current()) this.isMatching.set(false);
        }
    }

    private async loadSeeds(current: () => boolean): Promise<void> {
        const trending = await this.tmdb.getTrendingWeek(SEED_COUNT);
        if (!current()) return;
        const seeds = trending.map<ExploreNode>((entry) => ({
            key: exploreNodeKey(entry.mediaType, entry.tmdbId),
            kind: entry.mediaType,
            tmdbId: entry.tmdbId,
            title: entry.title,
            year: entry.year,
            imageUrl: entry.posterUrl,
        }));
        this.remember(seeds);
        this.seeds.set(seeds);
        this.loadAirings(seeds, current);
        this.graph.set(null);
        this.state.set('start');
    }

    /** Best effort and never blocking: the map shows before the schedule. */
    private loadAirings(
        nodes: readonly ExploreNode[],
        current: () => boolean
    ): void {
        this.airings.set(new Map());
        if (!this.onAir.isAvailable) return;
        this.nowMs.set(Date.now());
        this.onAir
            .find(nodes, this.nowMs())
            .then((airings) => current() && this.airings.set(airings))
            .catch(() => undefined);
    }

    private selectReplacing(key: string): void {
        void this.router.navigate([], {
            relativeTo: this.route,
            replaceUrl: true,
            queryParams: { node: key, path: key },
        });
    }

    private remember(nodes: readonly ExploreNode[]): void {
        const next = new Map(this.labels());
        for (const node of nodes)
            if (node.title) next.set(node.key, node.title);
        this.labels.set(next);
    }
}
