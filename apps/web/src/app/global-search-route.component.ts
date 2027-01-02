import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    buildStalkerDetailNavigationTarget,
    buildStalkerStateItem,
    buildXtreamNavigationTarget,
    queryParamSignal,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    GLOBAL_SEARCH_MIN_LENGTH,
    isStalkerAccountPlaylist,
    isXtreamAccountPlaylist,
} from '@iptvnator/shared/interfaces';
import {
    PwaXtreamGlobalSearchService,
    type PwaXtreamSearchType,
} from './pwa-xtream-global-search.service';
import { StalkerGlobalSearchService } from './stalker-global-search.service';
import type {
    StalkerGlobalSearchContext,
    StalkerGlobalSearchItem,
} from './stalker-global-search.types';
import {
    type AdditionalGlobalSearchResult,
    SearchResultsComponent,
} from './xtream-search-results.lazy';

@Component({
    selector: 'app-global-search-results',
    imports: [
        MatButtonModule,
        RouterLink,
        SearchResultsComponent,
        TranslatePipe,
    ],
    providers: [XtreamStore, StalkerGlobalSearchService],
    templateUrl: './global-search-route.component.html',
    styleUrl: './global-search-route.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlobalSearchRouteComponent {
    private readonly preview = inject(StalkerGlobalSearchService);
    private readonly router = inject(Router);
    private readonly filters = inject(XtreamStore).searchFilters;
    private readonly parentalLock = inject(ParentalLockService);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly stalkerSources = computed(() =>
        this.playlists().filter(isStalkerAccountPlaylist)
    );
    /** The browser has no SQLite index: Xtream sources are searched here. */
    private readonly xtream = inject(RuntimeCapabilitiesService)
        .supportsXtreamSqliteDataSource
        ? null
        : inject(PwaXtreamGlobalSearchService);
    private readonly xtreamSources = computed(() =>
        this.xtream ? this.playlists().filter(isXtreamAccountPlaylist) : []
    );
    readonly term = queryParamSignal(inject(ActivatedRoute), 'q', (term) =>
        (term ?? '').trim()
    );
    private readonly results = viewChild(SearchResultsComponent);
    private readonly context = computed<StalkerGlobalSearchContext>(() => ({
        term: this.term(),
        movies: this.filters().movie,
        excludeHidden: this.results()?.excludeHidden() ?? false,
        series: this.filters().series,
        sources: this.stalkerSources(),
        lockVersion: this.parentalLock.version(),
    }));
    readonly groups = this.preview.groups;
    readonly xtreamGroups = computed(() => this.xtream?.groups() ?? []);
    readonly waitingXtreamSources = computed(
        () => this.xtream?.waiting().length ?? 0
    );
    /** A source's own search starts at three characters, this page at two. */
    readonly canOpenSourceSearch = computed(() => this.term().length >= 3);
    readonly failedXtreamSources = computed(() =>
        this.xtreamGroups().filter(({ state }) => state === 'failed')
    );
    readonly searchingPlaylists = computed(
        () =>
            this.groups().some(({ loading }) => loading) ||
            this.xtreamGroups().some(({ state }) => state === 'loading')
    );
    readonly failedPlaylists = computed(() =>
        this.groups().filter(({ hasError }) => hasError)
    );
    readonly additionalResults = computed<AdditionalGlobalSearchResult[]>(
        () => {
            const results: AdditionalGlobalSearchResult[] = [];
            for (const { playlistId, playlistName, items } of this.groups()) {
                for (const result of items) {
                    const { item } = result;
                    results.push({
                        id: `stalker:${result.key}`,
                        playlist_id: playlistId,
                        playlist_name: playlistName,
                        title: item.o_name || item.name || item.title || '',
                        poster_url: item.screenshot_uri,
                        type: result.displayType,
                        open: () => this.openStalkerItem(result),
                    });
                }
            }
            for (const group of this.xtreamGroups()) {
                for (const item of group.items) {
                    const type = item.type as PwaXtreamSearchType;
                    results.push({
                        id: `xtream:${group.playlistId}:${type}:${item.xtream_id}`,
                        playlist_id: group.playlistId,
                        playlist_name: group.playlistName,
                        title: item.title,
                        poster_url: item.poster_url,
                        type,
                        open: () => {
                            const target = buildXtreamNavigationTarget({
                                playlistId: group.playlistId,
                                type,
                                categoryId: item.category_id,
                                itemId: item.xtream_id,
                                title: item.title,
                                imageUrl: item.poster_url,
                            });
                            void this.router.navigate(target.link, {
                                state: target.state,
                            });
                        },
                    });
                }
            }
            return results;
        }
    );

    constructor() {
        const xtream = this.xtream;
        if (xtream) {
            inject(DestroyRef).onDestroy(() => xtream.clear());
            effect(() => {
                const term = this.term();
                const filters = this.filters();
                const sources = this.xtreamSources();
                const excludeHidden = this.results()?.excludeHidden() ?? false;
                const lockVersion = this.parentalLock.version();
                const types = (['live', 'movie', 'series'] as const).filter(
                    (type) => filters[type]
                );
                untracked(() => {
                    if (
                        term.length < GLOBAL_SEARCH_MIN_LENGTH ||
                        !types.length ||
                        !sources.length
                    ) {
                        xtream.clear();
                        return;
                    }
                    void xtream.search({
                        term,
                        types,
                        excludeHidden,
                        sources,
                        lockVersion,
                    });
                });
            });
        }
        effect(() => {
            const { term, movies, series, sources } = this.context();
            if (
                term.length >= GLOBAL_SEARCH_MIN_LENGTH &&
                (movies || series) &&
                sources.length
            ) {
                untracked(() => this.preview.search(this.context));
            }
        });
    }

    loadWaitingXtreamSources(): void {
        void this.xtream?.loadWaiting();
    }

    retryXtream(playlistId: string): void {
        void this.xtream?.retry(playlistId);
    }

    retryStalker(playlistId: string): void {
        this.preview.retry(playlistId, this.context);
    }

    openStalkerItem(result: StalkerGlobalSearchItem): void {
        if (!this.preview.canOpen(result)) {
            return;
        }
        const { item, id, origin, playlistId } = result;
        const type = origin === 'vod' ? 'movie' : 'series';
        const target = buildStalkerDetailNavigationTarget({
            playlistId,
            type,
            categoryId: item.category_id,
            item: buildStalkerStateItem(
                { ...item, id, is_series: item.is_series ?? undefined },
                {
                    id,
                    title: item.o_name || item.name || item.title || '',
                    type,
                }
            ),
            returnTo: this.router.url,
        });
        void this.router.navigate(target.link, { state: target.state });
    }
}
