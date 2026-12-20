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
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import type {
    SportsGuideChannelOption,
    SportsGuideMatch,
    SportsGuideResponse,
    SportsGuideShow,
    SportsSelection,
} from '@iptvnator/shared/interfaces';
import { StateViewComponent } from '@iptvnator/ui/state';
import { SportsMatchDetailComponent } from './sports-match-detail.component';
import {
    filterSportsMatches,
    isLiveState,
    isSureState,
    SPORTS_CLOCK,
    sportsCounts,
    sportsDayKey,
    sportsKey,
    sportsReasonKey,
    sportsSections,
    sportsSentence,
    sportsSportKey,
    sportsStateWord,
    type SportsMatchRow,
    type SportsSection,
    type SportsTiming,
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

/** One programme row of the guide, to read in the programme dialog. */
export interface SportsProgrammeRequest {
    show: SportsGuideShow;
    /** The channel the row stands for: the user's, else the guide's. */
    channel: string;
    /** Set when the row can start that channel right now. */
    option: SportsGuideChannelOption | null;
}

/** A section of the list; a folded one shows only its heading and count. */
export interface SportsListSection extends SportsSection {
    folded: boolean;
}

/** Sections that step aside until asked for: they are not what is on. */
const FOLDABLE: readonly SportsTiming[] = ['past', 'none'];
const DAYS = [-1, 0, 1] as const;

/**
 * The Sports lab screen: pick a day, find a match and start it on a channel
 * of yours. What is over or not on the user's channels folds away; why a
 * showing is called live or a replay waits behind the detail's info button.
 * Presentational: the route owns loading, the clock and navigation.
 */
@Component({
    selector: 'app-sports-view',
    imports: [
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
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
    readonly nowMs = input(0);

    readonly dayChanged = output<number>();
    readonly playlistChanged = output<string>();
    readonly selectionChanged = output<SportsSelection>();
    readonly refresh = output<void>();
    readonly watch = output<SportsWatchRequest>();
    readonly programme = output<SportsProgrammeRequest>();
    readonly settingsRequested = output<void>();

    readonly days = DAYS;
    readonly sportKey = sportsSportKey;
    readonly key = sportsKey;
    readonly dayKey = sportsDayKey;

    readonly sport = signal('');
    readonly query = signal('');
    readonly liveOnly = signal(false);
    /** Folded sections the user opened. */
    readonly opened = signal<readonly SportsTiming[]>([]);
    /** Guide details in the match pane; kept while matches change. */
    readonly details = signal(false);
    readonly selectedId = signal<string | null>(null);
    /** Narrow screens show the list or the detail, not both. */
    readonly reading = signal(false);

    private readonly matches = computed(() => this.guide()?.matches ?? []);
    /** Matches that pass everything but the sport. */
    readonly scoped = computed(() =>
        filterSportsMatches(
            this.matches(),
            { query: this.query(), liveOnly: this.liveOnly() },
            this.playlistId(),
            this.nowMs()
        )
    );
    readonly sports = computed(() => sportsCounts(this.scoped()));
    readonly visible = computed(() => {
        const sport = this.sport();
        return sport
            ? this.scoped().filter((match) => match.sport === sport)
            : this.scoped();
    });
    /**
     * Earlier and not-on-your-channels matches fold to one line, unless the
     * user opened them, is searching, or nothing else is left to show.
     */
    readonly sections = computed<SportsListSection[]>(() => {
        const sections = sportsSections(
            this.visible(),
            this.playlistId(),
            this.nowMs()
        );
        const searching = !!this.query().trim();
        const opened = this.opened();
        const lead = sections[0]?.timing;
        return sections.map((section) => ({
            ...section,
            folded:
                FOLDABLE.includes(section.timing) &&
                section.timing !== lead &&
                !searching &&
                !opened.includes(section.timing),
        }));
    });
    readonly selected = computed<SportsMatchRow | null>(() => {
        const rows = ([] as SportsMatchRow[]).concat(
            ...this.sections()
                .filter((section) => !section.folded)
                .map((section) => section.rows)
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
        () => !!this.sport() || !!this.query().trim() || this.liveOnly()
    );
    /** Matches a single schedule lists, on top of the cross-checked ones. */
    readonly unchecked = computed(() => {
        const data = this.guide();
        return data && data.confirmedCount > 0
            ? Math.max(0, data.allCount - data.confirmedCount)
            : 0;
    });
    readonly dayLabel = computed(() =>
        new Intl.DateTimeFormat(this.locale(), {
            weekday: 'short',
            day: 'numeric',
            month: 'long',
        }).format(this.dayMs())
    );
    private readonly clock = computed(
        () => new Intl.DateTimeFormat(this.locale(), SPORTS_CLOCK)
    );

    constructor() {
        // A sport that left the data must not keep filtering to nothing.
        effect(() => {
            const sport = this.sport();
            if (sport && !this.sports().some((item) => item.sport === sport))
                this.sport.set('');
        });
    }

    /** `LIVE`, `REPLAY` or `UNKNOWN` under `SPORTS.WORD`. */
    word(row: SportsMatchRow): string {
        return sportsStateWord(row.focus.state).toUpperCase();
    }

    /** Red is for a live showing that is on right now, nothing else. */
    isLiveNow(row: SportsMatchRow): boolean {
        return row.timing === 'now' && isLiveState(row.focus.state);
    }

    isSure(row: SportsMatchRow): boolean {
        return isSureState(row.focus.state);
    }

    /** Why the label is a judgement; empty when the guide says it outright. */
    why(row: SportsMatchRow): string {
        const state = row.focus.state;
        if (isSureState(state)) return '';
        const evidence =
            row.focus.shows.find((show) => show.evidence?.state === state)
                ?.evidence ?? row.match.evidence;
        const label = this.translate.instant(
            'SPORTS.STATE.' + sportsKey(state)
        );
        return evidence
            ? sportsSentence(
                  label,
                  this.translate.instant(
                      'SPORTS.REASON.' + sportsReasonKey(evidence)
                  )
              )
            : label;
    }

    /** `Arena One +2`: the first channel and how many more carry it. */
    where(row: SportsMatchRow): string {
        const [first, ...rest] = row.channels;
        return rest.length ? `${first} +${rest.length}` : (first ?? '');
    }

    open(timing: SportsTiming): void {
        this.opened.update((list) => [...list, timing]);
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
        this.liveOnly.set(false);
    }

    private locale(): string {
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
    }
}
