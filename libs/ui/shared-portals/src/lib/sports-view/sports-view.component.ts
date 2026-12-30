import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    Injector,
    input,
    type OnInit,
    output,
    signal,
    untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import {
    sportsAirCounts,
    type SportsAir,
    type SportsAirCounts,
    type SportsViewFilters,
    type SportsGuideChannelOption,
    type SportsGuideMatch,
    type SportsGuideResponse,
    type SportsGuideShow,
    type SportsSelection,
    type SportsViewMemory,
} from '@iptvnator/shared/interfaces';
import { StandbyViewComponent, StateViewComponent } from '@iptvnator/ui/state';
import { SportsMatchDetailComponent } from './sports-match-detail.component';
import {
    restoreListPosition,
    restoreSportsView,
    saveSportsView,
} from './sports-view-memory';
import {
    filterSportsMatches,
    isLiveState,
    NO_SPORTS_FOLLOWS,
    isSureState,
    SPORTS_CLOCK,
    sportsCounts,
    sportsDayKey,
    sportsKey,
    sportsLeagues,
    sportsPlaying,
    sportsReasonKey,
    sportsSections,
    sportsSentence,
    sportsSportKey,
    sportsStateWord,
    type SportsFollows,
    type SportsMatchRow,
    type SportsSection,
    type SportsSectionKind,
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
const FOLDABLE: readonly SportsSectionKind[] = ['past', 'none'];
/** The switch over the list; the keys sit under `SPORTS.AIR`. */
const AIR_TABS = [
    { id: '', key: 'ALL' },
    { id: 'live', key: 'LIVE' },
    { id: 'replay', key: 'REPLAYS' },
] as const;
/** Placeholder rows while a day loads: line widths, in percent. */
const GHOSTS = [
    { name: 62, meta: 44 },
    { name: 78, meta: 52 },
    { name: 55, meta: 38 },
    { name: 70, meta: 58 },
    { name: 48, meta: 40 },
    { name: 66, meta: 34 },
    { name: 74, meta: 50 },
    { name: 58, meta: 46 },
] as const;

/**
 * The Sports lab screen: pick a day, find a match and start it on a channel
 * of yours. What is over or not on the user's channels folds away; why a
 * showing is called live or a replay waits behind the detail's info button.
 * Presentational: the route owns loading, the clock and navigation.
 */
@Component({
    selector: 'app-sports-view',
    imports: [
        NgTemplateOutlet,
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        SportsMatchDetailComponent,
        StandbyViewComponent,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './sports-view.component.html',
    styleUrl: './sports-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SportsViewComponent implements OnInit {
    private readonly translate = inject(TranslateService);
    private readonly injector = inject(Injector);

    readonly state = input.required<SportsViewState>();
    readonly guide = input<SportsGuideResponse | null>(null);
    /**
     * Another day, playlist or selection is loading. The list and the pane
     * turn into placeholders: the previous answer is not what was asked for.
     */
    readonly refreshing = input(false);
    readonly playlists = input<readonly SportsPlaylistChoice[]>([]);
    readonly playlistId = input('');
    /** Days from today: -1, 0 or 1. */
    readonly day = input(0);
    readonly dayMs = input(0);
    readonly selection = input<SportsSelection>('confirmed');
    readonly nowMs = input(0);
    /** Followed teams and leagues and pinned matches; the route stores them. */
    readonly follows = input<SportsFollows>(NO_SPORTS_FOLLOWS);

    /** Team or channel, typed in the workspace header's search box. */
    readonly query = input('');
    /**
     * Filters, selection and list position of the last visit. Read once,
     * then kept up to date, so the owner can hand it to the next visit.
     */
    readonly memory = input<SportsViewMemory | null>(null);

    /** The channel in the mini player's window; see `sportsChannelKey`. */
    readonly playing = input<string | null>(null);

    readonly followsChanged = output<SportsFollows>();
    /** "Reset filters" also empties the search box, which the owner holds. */
    readonly queryCleared = output<void>();
    /** Emitted when the sport, league, broadcast or Mine filter changes. */
    readonly filtersChanged = output<SportsViewFilters>();
    readonly dayChanged = output<number>();
    readonly playlistChanged = output<string>();
    readonly selectionChanged = output<SportsSelection>();
    readonly refresh = output<void>();
    readonly watch = output<SportsWatchRequest>();
    readonly programme = output<SportsProgrammeRequest>();
    readonly settingsRequested = output<void>();

    readonly days = [-1, 0, 1] as const;
    readonly ghosts = GHOSTS;
    readonly sportKey = sportsSportKey;
    readonly key = sportsKey;
    readonly dayKey = sportsDayKey;
    readonly onAir = sportsPlaying;

    readonly sport = signal('');
    /** All, live or replays; empty means all. */
    readonly air = signal<SportsAir | ''>('');
    readonly league = signal('');
    readonly mineOnly = signal(false);
    /** Folded sections the user opened. */
    readonly opened = signal<readonly SportsSectionKind[]>([]);
    /** Guide details in the match pane; kept while matches change. */
    readonly details = signal(false);
    readonly selectedId = signal<string | null>(null);
    /** Narrow screens show the list or the detail, not both. */
    readonly reading = signal(false);

    /** What the body shows: placeholders also while a reload runs. */
    readonly shown = computed<SportsViewState>(() =>
        this.refreshing() && this.state() === 'ready' ? 'loading' : this.state()
    );
    private readonly matches = computed(() => this.guide()?.matches ?? []);
    private filter(air?: SportsAir): SportsGuideMatch[] {
        return filterSportsMatches(
            this.matches(),
            { query: this.query(), air, mineOnly: this.mineOnly() },
            this.playlistId(),
            this.nowMs(),
            this.follows()
        );
    }
    /** Matches that pass everything but the sport. */
    readonly scoped = computed(() => this.filter(this.air() || undefined));
    readonly scopedCount = computed(
        () => this.guide()?.facets?.scopedCount ?? this.scoped().length
    );
    readonly sports = computed(
        () => this.guide()?.facets?.sports ?? sportsCounts(this.scoped())
    );
    private chosen(list: SportsGuideMatch[], league = '') {
        const sport = this.sport();
        return list.filter(
            (match) =>
                (!sport || match.sport === sport) &&
                (!league || match.league?.key === league)
        );
    }
    private readonly ofSport = computed(() => this.chosen(this.scoped()));
    /** Leagues of the chosen sport, as the team dictionary names them. */
    readonly leagues = computed(
        () => this.guide()?.facets?.leagues ?? sportsLeagues(this.ofSport())
    );
    readonly leagueName = computed(
        () =>
            this.leagues().find((item) => item.key === this.league())?.name ??
            ''
    );
    readonly visible = computed(() =>
        this.chosen(this.scoped(), this.league())
    );
    /**
     * Behind each side of the switch, whichever is chosen: what the other
     * filters leave. A part of the day is counted by the worker.
     */
    readonly airCounts = computed<SportsAirCounts>(
        () =>
            this.guide()?.facets?.air ??
            sportsAirCounts(
                this.air()
                    ? this.chosen(this.filter(), this.league())
                    : this.visible(),
                this.playlistId(),
                this.nowMs()
            )
    );
    readonly airTabs = computed(() => {
        const counts = this.airCounts();
        return AIR_TABS.map((tab) => ({
            ...tab,
            count: counts[tab.id || 'all'],
        }));
    });
    /** Matches the guide cannot tell apart: they show only under "All". */
    readonly unclear = computed(() => {
        const { all, live, replay } = this.airCounts();
        return this.air() ? Math.max(0, all - live - replay) : 0;
    });
    readonly following = computed(() => {
        const { teams, leagues, pins } = this.follows();
        return teams.length + leagues.length + pins.length > 0;
    });
    /**
     * Earlier and not-on-your-channels matches fold to one line, unless the
     * user opened them, is searching, or nothing else is left to show.
     */
    readonly sections = computed<SportsListSection[]>(() => {
        const sections = sportsSections(
            this.visible(),
            this.playlistId(),
            this.nowMs(),
            this.follows()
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
        () =>
            !!this.sport() ||
            !!this.league() ||
            !!this.query().trim() ||
            !!this.air() ||
            this.mineOnly()
    );
    /** Matches a single schedule lists, on top of the cross-checked ones. */
    readonly unchecked = computed(() => {
        const data = this.guide();
        return data && data.confirmedCount > 0
            ? Math.max(0, data.allCount - data.confirmedCount)
            : 0;
    });
    readonly dayLabel = computed(() => this.date(this.day()));
    private readonly clock = computed(
        () => new Intl.DateTimeFormat(this.locale(), SPORTS_CLOCK)
    );

    private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
    private readonly restored = signal(false);
    private list(): HTMLElement | null {
        return this.host.nativeElement.querySelector('.sports__list');
    }
    /** The list position, for the next visit. */
    scrolled(event: Event): void {
        const memory = this.memory();
        if (memory) memory.scrollTop = (event.target as HTMLElement).scrollTop;
    }

    ngOnInit(): void {
        const memory = this.memory();
        if (memory) restoreSportsView(memory, this);
        restoreListPosition(
            memory?.scrollTop ?? 0,
            computed(() => this.shown() === 'ready'),
            () => this.list(),
            this.injector
        );
        this.restored.set(true);
    }

    constructor() {
        effect(() => {
            const memory = untracked(this.memory);
            if (this.restored() && memory) saveSportsView(memory, this);
        });
        // A sport that left the data must not keep filtering to nothing.
        // Without an answer yet there is no data to judge by.
        effect(() => {
            const sport = this.sport();
            if (!this.guide()) return;
            if (sport && !this.sports().some((item) => item.sport === sport))
                this.sport.set('');
        });
        effect(() => {
            const league = this.league();
            if (!this.guide()) return;
            if (league && !this.leagues().some((item) => item.key === league))
                this.league.set('');
        });
        // Nothing followed any more: the filter would hide every match.
        effect(() => {
            if (!this.following()) this.mineOnly.set(false);
        });
        effect(() => {
            this.filtersChanged.emit({
                sport: this.sport(),
                league: this.league(),
                air: this.air(),
                mineOnly: this.mineOnly(),
            });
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

    /** The league when known, else the sport while every sport is listed. */
    kind(row: SportsMatchRow): string {
        if (row.match.league) return this.league() ? '' : row.match.league.name;
        return this.sport()
            ? ''
            : this.translate.instant(
                  'SPORTS.SPORT.' + sportsSportKey(row.match.sport)
              );
    }

    /** `Sun, 20 December` for a day button; empty before the first answer. */
    date(offset: number): string {
        if (!this.dayMs()) return '';
        const day = new Date(this.dayMs());
        day.setDate(day.getDate() + offset - this.day());
        return new Intl.DateTimeFormat(this.locale(), {
            weekday: 'short',
            day: 'numeric',
            month: 'long',
        }).format(day);
    }

    open(timing: SportsSectionKind): void {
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
                // Pressing the playing row again is about what it plays.
                option: this.onAir(row, this.playing()) ?? row.playable.option,
                title: row.match.title,
            });
    }

    resetFilters(): void {
        this.sport.set('');
        this.league.set('');
        this.air.set('');
        this.mineOnly.set(false);
        if (this.query()) this.queryCleared.emit();
    }

    private locale(): string {
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
    }
}
