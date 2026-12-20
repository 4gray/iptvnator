import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import type {
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideResponse,
    SportsSelection,
} from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { SportsMatchDetailComponent } from './sports-match-detail.component';
import {
    filterSportsMatches,
    sportsCounts,
    sportsDayKey,
    sportsKey,
    sportsSections,
    sportsSportKey,
    type SportsCategoryFilter,
    type SportsMatchRow,
} from './sports-view.model';

/**
 * `off`: the guide is switched off. `unavailable`: no programme database on
 * this runtime. The lab switch itself is the route guard's business.
 */
export type SportsViewState =
    'loading' | 'ready' | 'off' | 'unavailable' | 'error';

export interface SportsPlaylistChoice {
    id: string;
    name: string;
}

export interface SportsWatchRequest {
    option: SportsGuideChannelOption;
    title: string;
}

const CATEGORIES: readonly SportsCategoryFilter[] = [
    'all',
    'live',
    'replay',
    'unknown',
];
const DAYS = [-1, 0, 1] as const;

/**
 * The Sports lab screen: pick a day, a sport and a team, see every showing
 * of a match and start the one that is on now on a channel of yours.
 * Presentational: the route owns loading, the clock and navigation.
 */
@Component({
    selector: 'app-sports-view',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        SportsMatchDetailComponent,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './sports-view.component.html',
    styleUrl: './sports-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SportsViewComponent {
    private readonly translate = inject(TranslateService);

    readonly state = input.required<SportsViewState>();
    readonly guide = input<SportsGuideResponse | null>(null);
    /** A reload is running while the previous answer stays on screen. */
    readonly refreshing = input(false);
    readonly playlists = input<readonly SportsPlaylistChoice[]>([]);
    readonly playlistId = input('');
    /** Days from today: -1, 0 or 1. */
    readonly day = input(0);
    readonly dayMs = input(0);
    readonly selection = input<SportsSelection>('confirmed');
    readonly remainingOnly = input(false);
    readonly nowMs = input(0);

    readonly dayChanged = output<number>();
    readonly playlistChanged = output<string>();
    readonly selectionChanged = output<SportsSelection>();
    readonly remainingChanged = output<boolean>();
    readonly refresh = output<void>();
    readonly watch = output<SportsWatchRequest>();
    readonly settingsRequested = output<void>();

    readonly categories = CATEGORIES;
    readonly days = DAYS;
    readonly sportKey = sportsSportKey;
    readonly key = sportsKey;
    readonly dayKey = sportsDayKey;

    readonly sport = signal('');
    readonly query = signal('');
    readonly category = signal<SportsCategoryFilter>('all');
    readonly mineOnly = signal(false);
    readonly selectedId = signal<string | null>(null);
    /** Narrow screens show the list or the detail, not both. */
    readonly reading = signal(false);

    private readonly matches = computed(() => this.guide()?.matches ?? []);
    /** Matches that pass everything but the sport chip. */
    private readonly scoped = computed(() =>
        filterSportsMatches(this.matches(), {
            query: this.query(),
            category: this.category(),
            mineOnly: this.mineOnly(),
        })
    );
    readonly sports = computed(() => sportsCounts(this.scoped()));
    readonly visible = computed(() => {
        const sport = this.sport();
        return sport
            ? this.scoped().filter((match) => match.sport === sport)
            : this.scoped();
    });
    readonly sections = computed(() =>
        sportsSections(this.visible(), this.playlistId(), this.nowMs())
    );
    readonly selected = computed<SportsMatchRow | null>(() => {
        const rows = ([] as SportsMatchRow[]).concat(
            ...this.sections().map((section) => section.rows)
        );
        return (
            rows.find((row) => row.match.id === this.selectedId()) ??
            rows[0] ??
            null
        );
    });
    readonly hasPlaylists = computed(() =>
        (this.guide()?.playlists ?? []).some((list) => list.channels > 0)
    );
    readonly filtered = computed(
        () =>
            !!this.sport() ||
            !!this.query().trim() ||
            this.category() !== 'all' ||
            this.mineOnly()
    );
    readonly dayLabel = computed(() =>
        new Intl.DateTimeFormat(this.locale(), {
            weekday: 'short',
            day: 'numeric',
            month: 'long',
        }).format(this.dayMs())
    );
    private readonly clock = computed(
        () =>
            new Intl.DateTimeFormat(this.locale(), {
                hour: '2-digit',
                minute: '2-digit',
            })
    );

    constructor() {
        // A sport that left the data must not keep filtering to nothing.
        effect(() => {
            const sport = this.sport();
            if (sport && !this.sports().some((item) => item.sport === sport))
                this.sport.set('');
        });
    }

    countOf(category: SportsCategoryFilter): number {
        const totals = this.guide()?.totals;
        if (!totals) return 0;
        return category === 'all'
            ? totals.live + totals.replay + totals.unknown + totals.unmatched
            : totals[category];
    }

    time(ms: number): string {
        return this.clock().format(ms);
    }

    select(match: SportsGuideMatch): void {
        this.selectedId.set(match.id);
        this.reading.set(true);
    }

    play(row: SportsMatchRow): void {
        if (row.playable)
            this.watch.emit({
                option: row.playable.option,
                title: row.match.title,
            });
    }

    resetFilters(): void {
        this.sport.set('');
        this.query.set('');
        this.category.set('all');
        this.mineOnly.set(false);
    }

    private locale(): string {
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
    }
}
