import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { EpgProgram, readProviderRating } from '@iptvnator/shared/interfaces';
import { getProgramTimeMs } from '@iptvnator/ui/epg';
import {
    type CatalogCardLanguage,
    PortalWatchState,
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import {
    APP_ICONS,
    ProgressCapsuleComponent,
    WatchedBadgeComponent,
} from '@iptvnator/ui/components';
import { CatalogCardLanguagesComponent } from '../catalog-card-languages/catalog-card-languages.component';
import { CoverTitlesService } from '../../cover-titles/cover-titles.service';
import { StateViewComponent } from '@iptvnator/ui/state';
import { resolveGridYear } from './grid-card-year';
import { createGridWindow } from './grid-window.controller';

interface GridListItem {
    id?: number | string;
    is_series?: number | string | boolean;
    xtream_id?: number | string;
    series_id?: number | string;
    stream_id?: number | string;
    category_id?: number | string;
    poster_url?: string;
    cover?: string;
    stream_icon?: string;
    title?: string;
    o_name?: string;
    name?: string;
    rating?: string | number;
    rating_imdb?: string | number;
    progress?: number;
    epgProgram?: EpgProgram;
    epgProgress?: number;
    watchState?: PortalWatchState;
    versionCount?: number;
    versionFormats?: readonly string[];
    /** Languages of the copies behind the card (Labs). */
    languages?: readonly CatalogCardLanguage[];
    tv_archive?: number | string | null;
    tv_archive_duration?: number | string | null;
    /** One line under the title, e.g. a new title's category and day. */
    caption?: string;
    [key: string]: unknown;
}

/**
 * Card rating badge text. Provider stand-ins (`"N/A"`, `"-"`) and an unrated
 * zero read as no rating — see `readProviderRating` — so the badge is hidden
 * and {@link resolveGridRating} can reach the generic `rating` behind them.
 */
export function formatGridRating(value: unknown): string | undefined {
    const text = readProviderRating(value);
    if (text === undefined) {
        return undefined;
    }

    const numericRating = Number.parseFloat(text);
    return Number.isFinite(numericRating) ? numericRating.toFixed(1) : text;
}

export function resolveGridRating(
    item: Pick<GridListItem, 'rating' | 'rating_imdb'>
): string | undefined {
    return formatGridRating(item.rating_imdb) ?? formatGridRating(item.rating);
}

const BLANK_ARTWORK_URL_PATTERN =
    /(^|\/)blank-icon\.(?:png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i;

function normalizeArtworkUrl(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();

    if (!trimmed || BLANK_ARTWORK_URL_PATTERN.test(trimmed)) {
        return undefined;
    }

    return trimmed;
}

@Component({
    selector: 'app-grid-list',
    templateUrl: './grid-list.component.html',
    styleUrl: './grid-list.component.scss',
    imports: [
        CatalogCardLanguagesComponent,
        DatePipe,
        TranslatePipe,
        StateViewComponent,
        MatButtonModule,
        MatCardModule,
        MatIcon,
        MatProgressSpinnerModule,
        MatTooltip,
        ProgressCapsuleComponent,
        WatchedBadgeComponent,
    ],
    host: {
        '[class.grid-list--posters-only]': 'postersOnly()',
        '[class.grid-list--windowed]': 'gridWindow.enabled',
        '[class.grid-list--logos]': "variant() === 'logo'",
        '[attr.aria-busy]': 'isLoading()',
    },
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GridListComponent {
    protected readonly appIcons = APP_ICONS;
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    private readonly failedArtworkUrls = signal<ReadonlySet<string>>(new Set());
    private readonly settingsStore = inject(SettingsStore);
    private readonly coverTitles = inject(CoverTitlesService);

    readonly refinementActive = input(false);
    readonly sourceHasMore = input(false);
    readonly loadMorePaused = input(false);
    readonly continueLoading = output<void>();
    readonly clearRefinement = output<void>();
    readonly items = input<GridListItem[]>([]);
    readonly isLoading = input<boolean>(false);
    readonly showEpg = input(false);
    readonly epgLoading = input(false);
    readonly activateOnDoubleClick = input(false);
    /** True while an infinite-scroll append is in flight (tail spinner). */
    readonly isAppending = input<boolean>(false);
    /** True when the latest append failed; renders the retry tail. */
    readonly appendError = input<boolean>(false);
    readonly searchTerm = input<string>('');
    readonly itemClicked = output<GridListItem>();
    readonly retryLoadMore = output<void>();
    /** TV shell only: renders the rows around the viewport, see grid-window.ts. */
    protected readonly gridWindow = createGridWindow(
        this.items,
        this.isLoading
    );

    readonly variant = input<'poster' | 'logo'>('poster');
    readonly type = input<'vod' | 'series' | 'live' | string>('');
    programDisplayMs(value: string, timestamp?: number | null): number {
        return getProgramTimeMs(
            value,
            timestamp,
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
    }
    protected readonly resolveRating = resolveGridRating;
    protected readonly resolveYear = resolveGridYear;
    protected readonly ratingLabelKey = (item: GridListItem): string =>
        formatGridRating(item.rating_imdb)
            ? 'XTREAM.IMDB_RATING'
            : 'XTREAM.RATING';
    protected readonly resolvePoster = (
        item: GridListItem
    ): string | undefined =>
        normalizeArtworkUrl(item.poster_url) ??
        normalizeArtworkUrl(item.cover) ??
        normalizeArtworkUrl(item.stream_icon);
    protected readonly hasActiveSearch = computed(
        () => (this.searchTerm() ?? '').trim().length > 0
    );
    /** Prefix stripping applies to channel grids only, never VOD/series. */
    private readonly isLiveGrid = computed(() =>
        ['live', 'itv', 'radio'].includes(this.type())
    );
    /**
     * Posters-only wall (`Settings.showCoverTitles === false`) applies to
     * VOD/series covers only: channel logos are too often missing or
     * generic to identify a channel without its name. A grid filtered by
     * an in-section search keeps its titles too — those results are
     * identified by the name the user just typed.
     */
    protected readonly postersOnly = computed(
        () =>
            this.coverTitles.postersOnly() &&
            !this.isLiveGrid() &&
            this.variant() !== 'logo' &&
            !this.hasActiveSearch()
    );
    protected readonly catchupDays = getXtreamCatchupDays;
    /** Catch-up badge is live-grid only; VOD/series rows never carry it. */
    protected showCatchupBadge(item: GridListItem): boolean {
        return this.isLiveGrid() && isXtreamCatchupAvailable(item);
    }
    protected catchupLabelKey(item: GridListItem): string {
        return getXtreamCatchupDays(item) > 0
            ? 'CHANNELS.CATCHUP_AVAILABLE_DAYS'
            : 'CHANNELS.CATCHUP_AVAILABLE';
    }
    protected readonly channelTitle = (item: GridListItem): string => {
        const raw = item.title ?? item.o_name ?? item.name ?? '';
        const stripped = applyChannelNameStrip(
            raw,
            this.isLiveGrid() && this.settingsStore.stripCountryPrefix?.()
        );
        // Empty: the template shows the translated "Untitled" label.
        return stripped;
    };

    readonly skeletonRows = computed(() =>
        Array.from({ length: 12 }, (_, index) => index)
    );

    restoreScrollPosition(top: number): void {
        this.host.scrollTo({ top });
        this.gridWindow.synchronize();
    }

    protected hasArtworkFailed(poster: string): boolean {
        return this.failedArtworkUrls().has(poster);
    }

    protected shouldRenderArtworkPlaceholder(
        poster: string | undefined
    ): boolean {
        return (
            this.usesArtworkPlaceholder() &&
            (!poster || this.hasArtworkFailed(poster))
        );
    }

    protected getPlaceholderIcon(): string {
        switch (this.type()) {
            case 'live':
                return 'live_tv';
            case 'series':
                return 'tv';
            default:
                return 'movie';
        }
    }

    protected onItemClick(item: GridListItem, event: MouseEvent): void {
        if (!this.activateOnDoubleClick() || event.detail === 0)
            this.itemClicked.emit(item);
    }

    protected onItemDoubleClick(item: GridListItem): void {
        if (this.activateOnDoubleClick()) this.itemClicked.emit(item);
    }

    /** Space activates like a click but must not scroll the grid. */
    protected onSpaceKey(event: Event, item: GridListItem): void {
        event.preventDefault();
        this.itemClicked.emit(item);
    }

    /**
     * A failed poster is remembered per URL so the template re-renders the
     * fallback branch (placeholder or default poster) — and the posters-only
     * overlay can pin the title, since a default poster identifies nothing.
     */
    protected onImageError(event: Event, poster: string): void {
        this.failedArtworkUrls.update((failedUrls) => {
            const nextFailedUrls = new Set(failedUrls);
            nextFailedUrls.add(poster);

            return nextFailedUrls;
        });
        (event.target as HTMLImageElement | null)?.style.setProperty(
            'display',
            'none'
        );
    }

    private usesArtworkPlaceholder(): boolean {
        return this.variant() === 'logo' || this.type() === 'live';
    }
}
