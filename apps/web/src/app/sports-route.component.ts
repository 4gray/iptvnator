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
import { debounceTime, distinctUntilChanged, map } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    buildM3uChannelNavigationTarget,
    buildXtreamNavigationTarget,
} from '@iptvnator/portal/shared/util';
import {
    SportsGuideService,
    SportsVisitMemory,
    sportsDayWindow,
    type SportsGuideResult,
} from '@iptvnator/services/sports';
import {
    epgOffsetMs,
    playlistDisplayLabel,
    type SportsGuideResponse,
    type SportsViewFilters,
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
import {
    MiniPlayerPreviewService,
    previewChannelKey,
} from '@iptvnator/ui/playback/mini-player-preview';

const CLOCK_TICK_MS = 30_000;
const MINUTE_MS = 60_000;
/** A reload faster than this never shows its placeholders. */
const BUSY_DELAY_MS = 150;
const SEARCH_DEBOUNCE_MS = 250;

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
            [memory]="viewMemory"
            [playing]="preview.playing()"
            (queryCleared)="clearQuery()"
            (filtersChanged)="setFilters($event)"
            (followsChanged)="sports.setFollows($event)"
            (dayChanged)="day.set($event)"
            (playlistChanged)="playlistId.set($event)"
            (selectionChanged)="selection.set($event)"
            (refresh)="reload(true)"
            (watch)="toggle($event)"
            (programme)="showProgramme($event)"
            (settingsRequested)="openEpgSettings()"
        />
    `,
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SportsRouteComponent {
    protected readonly sports = inject(SportsGuideService);
    protected readonly preview = inject(MiniPlayerPreviewService);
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
    private readonly memory = inject(SportsVisitMemory);
    /** The last visit of the same calendar day, if any. */
    private readonly visit = this.memory.visitOn(new Date().toDateString());
    protected readonly viewMemory = this.memory.view();
    readonly day = signal(this.visit?.day ?? 0);
    readonly playlistId = signal(this.visit?.playlistId ?? '');
    readonly selection = signal<SportsSelection>(
        this.visit?.selection ?? 'confirmed'
    );
    readonly state = signal<SportsViewState>('loading');
    readonly guide = signal<SportsGuideResponse | null>(null);
    readonly refreshing = signal(false);
    /** Ticks so "on now" and Watch follow the clock without a rescan. */
    readonly nowMs = signal(Date.now());
    private readonly viewFilters = signal<SportsViewFilters>({
        sport: '',
        league: '',
        air: '',
        mineOnly: false,
    });
    /** The search as the worker gets it: typing does not ask per key. */
    private readonly workerQuery = toSignal(
        inject(ActivatedRoute).queryParamMap.pipe(
            map((params) => (params.get('q') ?? '').trim()),
            debounceTime(SEARCH_DEBOUNCE_MS),
            distinctUntilChanged()
        ),
        { initialValue: '' }
    );
    /** A capped or worker-filtered day: filters keep going to the worker. */
    private readonly overCap = computed(() => !!this.guide()?.facets);
    /**
     * Live and replay follow the clock, and so do their counts: a partial
     * answer is asked again each minute, from the scan the worker still holds.
     */
    private readonly liveMinute = computed(() => {
        const minute = Math.floor(this.nowMs() / MINUTE_MS);
        const capped = this.overCap();
        // Counts minutes that pass on a partial answer only, so that
        // getting such an answer, or leaving it, asks nothing by itself.
        if (capped && this.cappedMinute && minute !== this.cappedMinute) {
            this.cappedTicks += 1;
        }
        this.cappedMinute = capped ? minute : 0;
        return this.cappedTicks;
    });
    private cappedMinute = 0;
    private cappedTicks = 0;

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
            // Drop whatever is still on its way.
            this.request++;
        });

        effect(() => {
            const query = {
                ...this.window(),
                playlistId: this.playlistId(),
                selection: this.selection(),
                m3uPlaylistIds: this.m3uIds(),
                locale: this.language(),
                ...this.workerFilters(),
            };
            // Each of these changes what the worker may answer.
            this.sports.offsetMinutes();
            this.sports.lockVersion();
            this.sports.epgEnabled();
            this.sports.labEnabled();
            this.liveMinute();
            this.forced();
            untracked(() => void this.run(query, this.takeRefresh()));
        });
        effect(() =>
            this.memory.saveVisit(this.today(), {
                day: this.day(),
                playlistId: this.playlistId(),
                selection: this.selection(),
            })
        );
    }

    /**
     * Filters the worker applies before its cap. A day under the cap is
     * filtered on screen and never asks again; one over it asks per change,
     * including once when its first answer arrives with a filter already set.
     */
    private readonly workerFilters = computed(
        () => {
            if (!this.overCap()) return {};
            const { sport, league, air, mineOnly } = this.viewFilters();
            const query = this.workerQuery();
            return {
                ...(sport ? { sport } : {}),
                ...(league ? { league } : {}),
                ...(query ? { query } : {}),
                ...(air ? { air } : {}),
                ...(mineOnly
                    ? { mineOnly: true, follows: this.sports.follows() }
                    : {}),
            };
        },
        { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) }
    );

    setFilters(filters: SportsViewFilters): void {
        this.viewFilters.set(filters);
    }

    reload(refresh = false): void {
        this.pendingRefresh = refresh;
        this.forced.update((count) => count + 1);
    }

    /** Play on a channel, or on the one already playing to stop it. */
    toggle(request: SportsWatchRequest): void {
        if (previewChannelKey(request.option) === this.preview.playing())
            this.preview.stop();
        else void this.watch(request);
    }

    /**
     * Tries the channel out in the mini player's window, so the list stays
     * for the next one; where the window cannot play it, opens its page.
     */
    async watch({ option, title }: SportsWatchRequest): Promise<void> {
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
        if (!target) return;
        const url = this.router.createUrlTree(target.link);
        const shown = await this.preview.open(
            {
                playlistId: option.playlistId,
                itemId: option.itemId ?? '',
                name: option.name || title,
            },
            {
                url: this.router.serializeUrl(url),
                state: target.state,
                resume: false,
            }
        );
        if (!shown)
            await this.router.navigate(target.link, { state: target.state });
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
                if (action !== 'live' || !option) return;
                if (previewChannelKey(option) !== this.preview.playing())
                    void this.watch({ option, title });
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
        const key = JSON.stringify(query);
        const filtered = Object.keys(this.workerFilters()).length > 0;
        // What the last visit showed for the same question stays on screen
        // while the worker is asked again.
        const known = refresh ? null : this.memory.recall(key);
        // An answer the worker still has cached comes back at once: only a
        // reload that takes longer swaps the screen for placeholders.
        clearTimeout(this.busyTimer);
        if (known) {
            this.guide.set(known);
            this.state.set('ready');
            // The question before this one may have left placeholders.
            this.refreshing.set(false);
        } else if (this.guide())
            this.busyTimer = setTimeout(
                () => this.refreshing.set(true),
                BUSY_DELAY_MS
            );
        else this.state.set('loading');
        const result = await this.sports.load({ ...query, refresh });
        if (request !== this.request) return;
        clearTimeout(this.busyTimer);
        this.refreshing.set(false);
        if (result.status === 'ok')
            this.memory.remember(key, result.guide, filtered);
        this.apply(result);
    }

    private apply(result: SportsGuideResult): void {
        // The lock changed mid-request: the effect is already asking again.
        if (result.status === 'stale') return;
        if (result.status === 'ok') {
            this.guide.set(result.guide);
            this.state.set('ready');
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
