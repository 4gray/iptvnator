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
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    buildM3uChannelNavigationTarget,
    buildXtreamNavigationTarget,
} from '@iptvnator/portal/shared/util';
import {
    SportsGuideService,
    sportsDayWindow,
    type SportsGuideResult,
} from '@iptvnator/services';
import {
    epgOffsetMs,
    playlistDisplayLabel,
    type SportsGuideResponse,
    type SportsSelection,
} from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import {
    SportsViewComponent,
    type SportsPlaylistChoice,
    type SportsProgrammeRequest,
    type SportsViewState,
    type SportsWatchRequest,
} from '@iptvnator/ui/shared-portals';

const CLOCK_TICK_MS = 30_000;
const MINUTE_MS = 60_000;
/** A pause in typing before a cut day is searched in the worker. */
const SEARCH_DELAY_MS = 250;
/** A reload faster than this never shows its placeholders. */
const BUSY_DELAY_MS = 150;

/**
 * `/workspace/sports` (Settings → Labs → Sports). Owns the request: the
 * chosen day, playlist and selection, the EPG offset and the lock state all
 * reload it, and a late answer to an older request is dropped.
 */
@Component({
    selector: 'app-sports-route',
    imports: [SportsViewComponent],
    template: `
        <app-sports-view
            [state]="state()"
            [guide]="guide()"
            [refreshing]="refreshing()"
            [playlists]="playlists()"
            [playlistId]="playlistId()"
            [day]="day()"
            [dayMs]="window().fromMs"
            [selection]="selection()"
            [nowMs]="nowMs()"
            [follows]="sports.follows()"
            [query]="query()"
            (queryCleared)="clearQuery()"
            (filtersChanged)="setFilters($event)"
            (followsChanged)="sports.setFollows($event)"
            (dayChanged)="day.set($event)"
            (playlistChanged)="playlistId.set($event)"
            (selectionChanged)="selection.set($event)"
            (refresh)="reload(true)"
            (watch)="watch($event)"
            (programme)="showProgramme($event)"
            (settingsRequested)="openEpgSettings()"
        />
    `,
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SportsRouteComponent {
    protected readonly sports = inject(SportsGuideService);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly programmeDialog = inject(EpgProgrammeDialogService);
    private readonly allPlaylists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    /** The workspace header's search box writes its term to `q`. */
    readonly query = toSignal(
        inject(ActivatedRoute).queryParamMap.pipe(
            map((params) => params.get('q') ?? '')
        ),
        { initialValue: '' }
    );
    readonly day = signal(0);
    readonly playlistId = signal('');
    readonly selection = signal<SportsSelection>('confirmed');
    readonly state = signal<SportsViewState>('loading');
    readonly guide = signal<SportsGuideResponse | null>(null);
    readonly refreshing = signal(false);
    /** Ticks so "on now" and Watch follow the clock without a rescan. */
    readonly nowMs = signal(Date.now());
    private readonly viewFilters = signal({
        sport: '',
        league: '',
        liveOnly: false,
        mineOnly: false,
    });
    /**
     * Everything the worker filters by. "Live only" follows the clock, so
     * its answer is asked again each minute.
     */
    private readonly filterKey = computed(() => {
        const filters = this.viewFilters();
        return JSON.stringify([
            filters,
            this.query().trim(),
            filters.mineOnly ? this.sports.follows() : null,
            filters.liveOnly ? Math.floor(this.nowMs() / MINUTE_MS) : 0,
        ]);
    });
    private readonly serverFilterVersion = signal(0);
    /** The last request carried filters, so its answer is only a part. */
    private serverFiltered = false;
    /** The filters of the last request, and its search term. */
    private sentFilterKey = '';
    private sentSearch = '';
    private filterTimer?: ReturnType<typeof setTimeout>;

    /** The day follows the clock across midnight. */
    private readonly today = computed(() =>
        new Date(this.nowMs()).toDateString()
    );
    readonly window = computed(() => {
        this.today();
        return sportsDayWindow(untracked(this.nowMs), this.day());
    });
    /** Playlists with a saved channel list; Stalker portals have none. */
    private readonly bindable = computed(() =>
        (this.allPlaylists() ?? []).filter((playlist) => !playlist.macAddress)
    );
    readonly playlists = computed<SportsPlaylistChoice[]>(() => {
        const withChannels = new Set(
            (this.guide()?.playlists ?? [])
                .filter((list) => list.channels > 0)
                .map((list) => list.id)
        );
        const fallback = this.translate.instant('SPORTS.PLAYLIST');
        return this.bindable()
            .filter((playlist) => withChannels.has(playlist._id))
            .map((playlist) => ({
                id: playlist._id,
                name: playlistDisplayLabel(
                    playlist.title || playlist.filename,
                    fallback
                ),
            }));
    });
    private readonly m3uIds = computed(() =>
        this.bindable()
            .filter((playlist) => !playlist.serverUrl)
            .map((playlist) => playlist._id)
    );
    /** Team and league names follow the app language. */
    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map(({ lang }) => lang)),
        {
            initialValue:
                this.translate.currentLang || this.translate.defaultLang,
        }
    );
    private readonly forced = signal(0);
    private request = 0;

    constructor() {
        const timer = setInterval(
            () => this.nowMs.set(Date.now()),
            CLOCK_TICK_MS
        );
        inject(DestroyRef).onDestroy(() => {
            clearInterval(timer);
            clearTimeout(this.busyTimer);
            clearTimeout(this.filterTimer);
            // Drop whatever is still on its way.
            this.request++;
        });

        // The screen filters an answer itself. Only a part of the day, cut
        // by the cap or already narrowed by the worker, is asked for again.
        effect(() => {
            this.filterKey();
            untracked(() => this.syncFilters());
        });

        effect(() => {
            const filters = untracked(this.viewFilters);
            const search = untracked(this.query).trim();
            const hasFilter =
                !!filters.sport ||
                !!filters.league ||
                !!search ||
                filters.liveOnly ||
                filters.mineOnly;
            const query = {
                ...this.window(),
                playlistId: this.playlistId(),
                selection: this.selection(),
                m3uPlaylistIds: this.m3uIds(),
                locale: this.language(),
                ...(filters.sport ? { sport: filters.sport } : {}),
                ...(filters.league ? { league: filters.league } : {}),
                ...(search ? { query: search } : {}),
                ...(filters.liveOnly ? { liveOnly: true } : {}),
                ...(filters.mineOnly
                    ? {
                          mineOnly: true,
                          follows: untracked(this.sports.follows),
                      }
                    : {}),
            };
            // Each of these changes what the worker may answer.
            this.sports.offsetMinutes();
            this.sports.lockVersion();
            this.sports.epgEnabled();
            this.sports.labEnabled();
            this.serverFilterVersion();
            this.forced();
            clearTimeout(this.filterTimer);
            this.serverFiltered = hasFilter;
            this.sentFilterKey = untracked(this.filterKey);
            this.sentSearch = search;
            untracked(() => void this.run(query, this.takeRefresh()));
        });
    }

    /**
     * Asks again when the filters moved on from the ones the worker got,
     * also while that request was still on its way. Typing waits a moment.
     */
    private syncFilters(): void {
        clearTimeout(this.filterTimer);
        if (!this.guide()?.truncated && !this.serverFiltered) return;
        if (this.filterKey() === this.sentFilterKey) return;
        const ask = () => this.serverFilterVersion.update((count) => count + 1);
        if (this.query().trim() === this.sentSearch) ask();
        else this.filterTimer = setTimeout(ask, SEARCH_DELAY_MS);
    }

    setFilters(filters: {
        sport: string;
        league: string;
        liveOnly: boolean;
        mineOnly: boolean;
    }): void {
        this.viewFilters.set(filters);
    }

    reload(refresh = false): void {
        this.pendingRefresh = refresh;
        this.forced.update((count) => count + 1);
    }

    watch({ option, title }: SportsWatchRequest): void {
        const type = this.guide()?.playlists.find(
            (list) => list.id === option.playlistId
        )?.type;
        const target =
            type === 'xtream'
                ? buildXtreamNavigationTarget({
                      playlistId: option.playlistId,
                      type: 'live',
                      itemId: option.itemId,
                      title: option.name || title,
                  })
                : type === 'm3u'
                  ? buildM3uChannelNavigationTarget(
                        option.playlistId,
                        option.itemId ?? ''
                    )
                  : null;
        if (target)
            void this.router.navigate(target.link, { state: target.state });
    }

    /**
     * The guide's own entry in the shared programme dialog. The dialog adds
     * the EPG time correction itself, so it gets the provider's clock back.
     */
    showProgramme({ show, channel, option }: SportsProgrammeRequest): void {
        const offsetMs = epgOffsetMs(this.sports.offsetMinutes());
        const title = show.title;
        this.programmeDialog
            .open({
                start: new Date(show.startMs - offsetMs).toISOString(),
                stop: new Date(show.stopMs - offsetMs).toISOString(),
                channel: show.channel,
                title,
                desc: show.description ?? null,
                category: null,
                channelName: channel || show.channel,
                primaryAction: option ? 'live' : null,
            })
            .subscribe((action) => {
                if (action === 'live' && option) this.watch({ option, title });
            });
    }

    /** Dropping `q` empties the header's search box as well. */
    clearQuery(): void {
        void this.router.navigate([], {
            queryParams: { q: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    }

    openEpgSettings(): void {
        void this.router.navigate(['/workspace/settings', 'epg']);
    }

    private pendingRefresh = false;
    private busyTimer?: ReturnType<typeof setTimeout>;

    private takeRefresh(): boolean {
        const refresh = this.pendingRefresh;
        this.pendingRefresh = false;
        return refresh;
    }

    private async run(
        query: Parameters<SportsGuideService['load']>[0],
        refresh: boolean
    ): Promise<void> {
        const request = ++this.request;
        // An answer the worker still has cached comes back at once: only a
        // reload that takes longer swaps the screen for placeholders.
        clearTimeout(this.busyTimer);
        if (this.guide())
            this.busyTimer = setTimeout(
                () => this.refreshing.set(true),
                BUSY_DELAY_MS
            );
        else this.state.set('loading');
        const result = await this.sports.load({ ...query, refresh });
        if (request !== this.request) return;
        clearTimeout(this.busyTimer);
        this.refreshing.set(false);
        this.apply(result);
    }

    private apply(result: SportsGuideResult): void {
        // The lock changed mid-request: the effect is already asking again.
        if (result.status === 'stale') return;
        if (result.status === 'ok') {
            this.guide.set(result.guide);
            this.state.set('ready');
            this.syncFilters();
            // A playlist that lost its channels cannot stay selected.
            const chosen = this.playlistId();
            if (
                chosen &&
                !result.guide.playlists.some(
                    (list) => list.id === chosen && list.channels > 0
                )
            )
                this.playlistId.set('');
            return;
        }
        this.guide.set(null);
        this.state.set(
            result.status === 'off'
                ? 'off'
                : result.status === 'unavailable'
                  ? 'unavailable'
                  : 'error'
        );
    }
}
