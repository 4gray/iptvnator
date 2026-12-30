import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    computed,
    effect,
    inject,
    viewChildren,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { SettingsStore } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import {
    ContentCardComponent,
    ContentRailShellComponent,
    LiveChannelCardComponent,
} from '@iptvnator/portal/shared/ui';
import { StandbyViewComponent } from '@iptvnator/ui/state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { ContentType } from '@iptvnator/portal/xtream/data-access';
import { XtreamCatalogSortOverride } from '../xtream-catalog-sort-override';
import {
    RecentlyAddedLiveEpg,
    recentlyAddedStreamId,
} from './recently-added-live-epg';
import {
    catalogUpdatedLabel,
    isFreshlyAdded,
    RECENTLY_ADDED_COUNT_WINDOW_DAYS,
    recentlyAddedDayLabel,
    recentlyAddedTimestamp,
    RecentlyAddedItem,
    selectRecentlyAdded,
    seriesChangeKind,
} from './recently-added.utils';

// Placeholder slots per skeleton rail: enough to suggest a horizontal scroll.
const SKELETON_CARDS_PER_RAIL = [1, 2, 3, 4, 5, 6] as const;
type RailSection = 'vod' | 'series' | 'live';

@Component({
    selector: 'app-recently-added',
    templateUrl: './recently-added.component.html',
    styleUrls: ['./recently-added.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [RecentlyAddedLiveEpg],
    imports: [
        ContentCardComponent,
        ContentRailShellComponent,
        LiveChannelCardComponent,
        RouterLink,
        StandbyViewComponent,
        TranslatePipe,
    ],
})
export class RecentlyAddedComponent {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly getVisibleContentByType =
        this.xtreamStore.getVisibleContentByType();
    private readonly router = inject(Router);
    private readonly activatedRoute = inject(ActivatedRoute);
    private readonly translate = inject(TranslateService);
    private readonly settingsStore = inject(SettingsStore);
    // Re-compute translated labels when the active language changes.
    private readonly languageTick = injectTranslationTick();
    readonly liveEpg = inject(RecentlyAddedLiveEpg);
    private readonly sortOverride = inject(XtreamCatalogSortOverride);

    private readonly nowMs = Date.now();

    readonly live = computed(() => this.select('live'));
    readonly vod = computed(() => this.select('vod'));
    readonly series = computed(() => this.select('series', true));

    readonly skeletonSlots = SKELETON_CARDS_PER_RAIL;

    readonly totalItems = computed(
        () =>
            this.vod().items.length +
            this.series().items.length +
            this.live().items.length
    );

    readonly isBusy = computed(
        () =>
            this.xtreamStore.isLoadingContent() ||
            this.xtreamStore.isLoadingCategories() ||
            this.xtreamStore.isImporting()
    );

    /**
     * Skeleton rails while the store is still fetching and nothing has
     * resolved yet. Once one section has data the skeletons go, so a partial
     * load is not hidden behind them.
     */
    readonly isLoading = computed(
        () => this.totalItems() === 0 && this.isBusy()
    );

    readonly isEmpty = computed(
        () => this.totalItems() === 0 && !this.isBusy()
    );

    // "Browse all" reuses the active playlist id: the store owns it, so the
    // link stays right even if the playlist changes before the rails load.
    private readonly playlistId = computed(
        () => this.xtreamStore.currentPlaylist()?.id ?? null
    );

    readonly vodSeeAllLink = computed(() => this.sectionLink('vod'));
    readonly seriesSeeAllLink = computed(() => this.sectionLink('series'));
    readonly liveSeeAllLink = computed(() => this.sectionLink('live'));

    private readonly locale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    /** "Last 30 days · Catalog updated today at 20:15" under the title. */
    readonly subtitle = computed(() => {
        this.languageTick();
        const parts = [
            this.translate.instant('PORTALS.RECENTLY_ADDED_PAGE.SUBTITLE', {
                days: RECENTLY_ADDED_COUNT_WINDOW_DAYS,
            }),
        ];
        const playlist = this.xtreamStore.currentPlaylist();
        // A source that was never refreshed has only its import date.
        const updated = catalogUpdatedLabel(
            playlist?.updateDate || Date.parse(playlist?.importDate ?? ''),
            Date.now(),
            this.locale()
        );
        if (updated) {
            parts.push(this.translate.instant(updated.key, updated.params));
        }
        return parts.join(' · ');
    });

    private readonly liveCategoryNames = computed(() => {
        const names = new Map<string, string>();
        for (const category of this.xtreamStore.liveCategories()) {
            if ('category_name' in category) {
                names.set(String(category.category_id), category.category_name);
            } else {
                names.set(String(category.xtream_id), category.name);
            }
        }
        return names;
    });

    private readonly channelCards =
        viewChildren<ElementRef<HTMLElement>>('channelCard');

    constructor() {
        this.observeVisibleChannels();
    }

    /** "Today", or "New episodes · yesterday" for a series. */
    cardLabel(item: RecentlyAddedItem, section: RailSection): string {
        const isSeries = section === 'series';
        const day = recentlyAddedDayLabel(
            recentlyAddedTimestamp(item, isSeries, this.nowMs),
            this.nowMs,
            this.locale(),
            !isSeries
        );
        if (!isSeries || !day) return day;
        this.languageTick();
        const key =
            seriesChangeKind(item, this.nowMs) === 'new-episodes'
                ? 'PORTALS.RECENTLY_ADDED_PAGE.NEW_EPISODES'
                : 'PORTALS.RECENTLY_ADDED_PAGE.NEW_SERIES';
        return this.translate.instant(key, { when: day });
    }

    /** Beside the channel name: when it arrived, while that is news. */
    channelNote(item: RecentlyAddedItem): string {
        const addedAt = recentlyAddedTimestamp(item, false, this.nowMs);
        return isFreshlyAdded(addedAt, this.nowMs)
            ? recentlyAddedDayLabel(addedAt, this.nowMs, this.locale())
            : '';
    }

    channelName(item: RecentlyAddedItem): string {
        return applyChannelNameStrip(
            item.title || item.name || '',
            !!this.settingsStore.stripCountryPrefix?.()
        );
    }

    categoryName(item: RecentlyAddedItem): string | null {
        return this.liveCategoryNames().get(String(item.category_id)) ?? null;
    }

    channelLink(item: RecentlyAddedItem): unknown[] {
        return ['..', 'live', item.category_id];
    }

    channelState(item: RecentlyAddedItem): Record<string, unknown> {
        const id = recentlyAddedStreamId(item);
        return id
            ? {
                  openXtreamLiveItemId: id,
                  openXtreamLiveTitle: item.title || item.name || '',
                  openXtreamLivePoster:
                      item.poster_url || item.stream_icon || '',
              }
            : {};
    }

    openItem(item: RecentlyAddedItem, type: 'vod' | 'series'): void {
        this.selectType(type);
        this.router.navigate(
            ['..', type, item.category_id, this.itemId(item, type)],
            { relativeTo: this.activatedRoute }
        );
    }

    selectType(type: ContentType): void {
        this.xtreamStore.setSelectedContentType(type);
    }

    /** "Browse all" opens the catalog newest first, without saving it. */
    browseNewest(): void {
        this.sortOverride.request('date-desc');
    }

    private select(section: RailSection, isSeries = false) {
        return selectRecentlyAdded(
            this.getVisibleContentByType(section) as RecentlyAddedItem[],
            isSeries,
            this.nowMs
        );
    }

    private sectionLink(section: RailSection): string[] | null {
        const id = this.playlistId();
        return id ? ['/workspace', 'xtreams', id, section] : null;
    }

    private itemId(item: RecentlyAddedItem, type: ContentType) {
        return (
            item.xtream_id ||
            item.id ||
            (type === 'series' ? item.series_id : item.stream_id)
        );
    }

    /** Ask the guide only for the channel cards that are on screen. */
    private observeVisibleChannels(): void {
        if (typeof IntersectionObserver === 'undefined') {
            effect(() => this.liveEpg.setVisible(this.live().items));
            return;
        }
        const onScreen = new Set<number>();
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                const id = Number(
                    (entry.target as HTMLElement).dataset['streamId']
                );
                if (entry.isIntersecting) onScreen.add(id);
                else onScreen.delete(id);
            }
            this.liveEpg.setVisible(
                this.live().items.filter((item) =>
                    onScreen.has(recentlyAddedStreamId(item) ?? -1)
                )
            );
        });
        effect(() => {
            observer.disconnect();
            onScreen.clear();
            for (const card of this.channelCards()) {
                observer.observe(card.nativeElement);
            }
        });
        inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
}
