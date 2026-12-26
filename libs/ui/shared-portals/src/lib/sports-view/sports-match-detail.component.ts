import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    model,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import type {
    SportsBroadcastState,
    SportsGuideChannelOption,
    SportsGuideEvidence,
    SportsGuideShow,
    SportsGuideShowing,
} from '@iptvnator/shared/interfaces';
import type {
    SportsPlaylistChoice,
    SportsProgrammeRequest,
    SportsWatchRequest,
} from './sports-view.component';
import {
    isExactOption,
    isLiveState,
    isSportsMine,
    isSureState,
    NO_SPORTS_FOLLOWS,
    optionsFor,
    SPORTS_CLOCK,
    sportsChannelKey,
    sportsChannels,
    sportsKey,
    sportsPinKey,
    sportsReasonKey,
    sportsSentence,
    sportsSportKey,
    sportsStateWord,
    toggleSportsKey,
    type SportsFollows,
    type SportsMatchRow,
} from './sports-view.model';

/** A pre-game show opens the slot at most this long before the match. */
const STUDIO_LEAD_MS = 45 * 60_000;
/** A slot that starts this much earlier is worth a word. */
const EARLY_MS = 10 * 60_000;

/**
 * One way to watch the focus showing: a channel of the user's bound exactly
 * (`own`), one whose name merely resembles the guide's (`hint`), or a guide
 * channel no playlist carries (`guide`).
 */
export interface SportsChannelLine {
    kind: 'own' | 'hint' | 'guide';
    show: SportsGuideShow;
    option: SportsGuideChannelOption | null;
    name: string;
    /** On now on an exact channel that can be opened. */
    playable: boolean;
    /**
     * An exact channel of the user's, whatever is on it right now: before
     * the match starts it can still be opened to see what it shows.
     */
    openable: boolean;
}

const STATE_RANK: Record<SportsBroadcastState, number> = {
    live: 0,
    likelyLive: 1,
    unknown: 2,
    likelyReplay: 3,
    replay: 4,
};

/**
 * One match as an answer to "where do I watch it": the user's channels that
 * carry the current or next showing, each with the guide's own line, then
 * the other showings in one row each. The reasoning behind a label and the
 * way a channel was bound stay behind the info button.
 */
@Component({
    selector: 'app-sports-match-detail',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatTooltipModule,
        NgTemplateOutlet,
        TranslatePipe,
    ],
    templateUrl: './sports-match-detail.component.html',
    styleUrl: './sports-match-detail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SportsMatchDetailComponent {
    private readonly translate = inject(TranslateService);

    readonly row = input.required<SportsMatchRow>();
    readonly playlistId = input('');
    readonly playlists = input<readonly SportsPlaylistChoice[]>([]);
    readonly nowMs = input(0);
    /** Start of the chosen day; other days are named next to a time. */
    readonly dayMs = input(0);
    /** Guide details: reasons, bindings and other spellings. */
    readonly details = model(false);
    readonly follows = input<SportsFollows>(NO_SPORTS_FOLLOWS);
    /** The channel in the mini player's window; see `sportsChannelKey`. */
    readonly playing = input<string | null>(null);

    readonly followsChanged = output<SportsFollows>();
    readonly watch = output<SportsWatchRequest>();
    readonly programme = output<SportsProgrammeRequest>();
    readonly closed = output<void>();

    readonly sportKey = sportsSportKey;
    readonly key = sportsKey;
    readonly reasonKey = sportsReasonKey;
    readonly isSure = isSureState;

    readonly match = computed(() => this.row().match);
    private readonly names = computed(
        () => new Map(this.playlists().map((item) => [item.id, item.name]))
    );
    /** Several playlists at once: say which one a channel comes from. */
    readonly namesPlaylist = computed(
        () => !this.playlistId() && this.playlists().length > 1
    );
    private readonly formats = computed(() => {
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
        return {
            time: new Intl.DateTimeFormat(locale, SPORTS_CLOCK),
            day: new Intl.DateTimeFormat(locale, {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
            }),
        };
    });

    /** The focus showing as channel lines, the best one to start first. */
    readonly lines = computed<SportsChannelLine[]>(() => {
        const now = this.nowMs();
        const own: SportsChannelLine[] = [];
        const hints: SportsChannelLine[] = [];
        const guide: SportsChannelLine[] = [];
        for (const show of this.row().focus.shows) {
            const options = optionsFor(show, this.playlistId());
            const onNow = show.startMs <= now && now < show.stopMs;
            for (const option of options) {
                const exact = isExactOption(option);
                (exact ? own : hints).push({
                    kind: exact ? 'own' : 'hint',
                    show,
                    option,
                    name: option.name,
                    playable: exact && onNow && !!option.itemId,
                    openable: exact && !!option.itemId,
                });
            }
            if (!options.length)
                guide.push({
                    kind: 'guide',
                    show,
                    option: null,
                    name: show.channel,
                    playable: false,
                    openable: false,
                });
        }
        own.sort(
            (a, b) =>
                Number(b.playable) - Number(a.playable) ||
                STATE_RANK[a.show.evidence?.state ?? 'unknown'] -
                    STATE_RANK[b.show.evidence?.state ?? 'unknown']
        );
        // Guide-only channels are rows only when nothing else is: next to
        // the user's own channels one line names them.
        return own.length || hints.length ? [...own, ...hints] : guide;
    });
    /** Guide channels of the focus showing that no playlist carries. */
    readonly elsewhere = computed(() => {
        if (this.lines().every((line) => line.kind === 'guide')) return [];
        return this.row().focus.shows.filter(
            (show) => !optionsFor(show, this.playlistId()).length
        );
    });
    /** The show the header speaks about: the one the first line starts. */
    private readonly lead = computed(
        () => this.lines()[0]?.show ?? this.row().focus.shows[0]
    );
    readonly onNow = computed(() => {
        const lead = this.lead();
        return (
            !!lead && lead.startMs <= this.nowMs() && this.nowMs() < lead.stopMs
        );
    });
    readonly ended = computed(() => {
        const lead = this.lead();
        return !!lead && lead.stopMs <= this.nowMs();
    });
    /** `NOW`, `LATER` or `PAST` under `SPORTS.HEADING`. */
    readonly heading = computed(() =>
        this.onNow() ? 'NOW' : this.ended() ? 'PAST' : 'LATER'
    );
    readonly progress = computed(() => {
        const lead = this.lead();
        if (!lead || lead.stopMs <= lead.startMs) return 0;
        const share =
            (this.nowMs() - lead.startMs) / (lead.stopMs - lead.startMs);
        return Math.round(Math.min(1, Math.max(0, share)) * 100);
    });
    /**
     * The start the header names. A channel that opens with its studio lists
     * the first showing earlier than the kick-off most schedules agree on.
     */
    readonly startMs = computed(() => {
        const lead = this.lead()?.startMs ?? 0;
        const kickoff = this.match().startMs;
        return this.row().focus === this.match().showings[0] &&
            kickoff > lead &&
            kickoff - lead <= STUDIO_LEAD_MS
            ? kickoff
            : lead;
    });
    readonly when = computed(() => {
        const lead = this.lead();
        return lead
            ? `${this.stamp(this.startMs())} – ${this.time(lead.stopMs)}`
            : '';
    });
    readonly pinned = computed(() =>
        this.follows().pins.includes(sportsPinKey(this.match()))
    );
    readonly mine = computed(() => isSportsMine(this.match(), this.follows()));
    readonly startTime = computed(() => this.time(this.lead()?.startMs ?? 0));
    readonly stopTime = computed(() => this.time(this.lead()?.stopMs ?? 0));
    readonly focusLive = computed(() => isLiveState(this.row().focus.state));
    readonly others = computed(() =>
        this.match().showings.filter((showing) => showing !== this.row().focus)
    );
    readonly othersAhead = computed(() =>
        this.others().some((showing) => !showing.ended)
    );

    time(ms: number): string {
        return this.formats().time.format(ms);
    }

    /** Time, with the day in front when it is not the chosen day. */
    stamp(
        ms: number,
        referenceMs = this.dayMs() || this.match().startMs
    ): string {
        const { day, time } = this.formats();
        const date = day.format(ms);
        return date === day.format(referenceMs)
            ? time.format(ms)
            : `${date} ${time.format(ms)}`;
    }

    /** `LIVE`, `REPLAY` or `UNKNOWN` under `SPORTS.WORD`. */
    word(state: SportsBroadcastState): string {
        return sportsStateWord(state).toUpperCase();
    }

    /** Why a label is a judgement; empty when the guide says it outright. */
    why(evidence: SportsGuideEvidence | undefined): string {
        if (!evidence || isSureState(evidence.state)) return '';
        return sportsSentence(
            this.translate.instant('SPORTS.STATE.' + sportsKey(evidence.state)),
            this.translate.instant('SPORTS.REASON.' + sportsReasonKey(evidence))
        );
    }

    showingWhy(showing: SportsGuideShowing): string {
        if (isSureState(showing.state)) return '';
        return (
            this.why(
                showing.shows.find(
                    (show) => show.evidence?.state === showing.state
                )?.evidence
            ) ||
            this.translate.instant('SPORTS.STATE.' + sportsKey(showing.state))
        );
    }

    channels(showing: SportsGuideShowing): string {
        return sportsChannels(showing, this.playlistId()).join(', ');
    }

    /** The showing is on a channel of the user's, not only in the guide. */
    isMine(showing: SportsGuideShowing): boolean {
        return showing.shows.some((show) =>
            optionsFor(show, this.playlistId()).some(isExactOption)
        );
    }

    playlistName(option: SportsGuideChannelOption | null): string {
        return option ? (this.names().get(option.playlistId) ?? '') : '';
    }

    isPlaying(line: SportsChannelLine): boolean {
        return (
            line.openable &&
            !!line.option &&
            sportsChannelKey(line.option) === this.playing()
        );
    }

    icon(line: SportsChannelLine): string {
        if (this.isPlaying(line)) return 'equalizer';
        if (line.playable) return 'play_arrow';
        return line.kind === 'own'
            ? 'schedule'
            : line.kind === 'hint'
              ? 'help_outline'
              : 'tv';
    }

    /** The earlier show a verdict leans on: when it aired and where. */
    reference(evidence: SportsGuideEvidence): string {
        const when =
            evidence.atMs === undefined ? '' : this.stamp(evidence.atMs);
        return [when, evidence.channel ?? ''].filter(Boolean).join(' · ');
    }

    /** The slot opens well before the match: most likely a pre-game show. */
    early(show: SportsGuideShow): boolean {
        const lead = this.startMs() - show.startMs;
        return lead >= EARLY_MS && lead <= STUDIO_LEAD_MS;
    }

    followsTeam(key: string): boolean {
        return this.follows().teams.includes(key);
    }

    followsLeague(key: string): boolean {
        return this.follows().leagues.includes(key);
    }

    toggleTeam(key: string): void {
        const follows = this.follows();
        this.followsChanged.emit({
            ...follows,
            teams: toggleSportsKey(follows.teams, key),
        });
    }

    toggleLeague(key: string): void {
        const follows = this.follows();
        this.followsChanged.emit({
            ...follows,
            leagues: toggleSportsKey(follows.leagues, key),
        });
    }

    togglePin(): void {
        const follows = this.follows();
        this.followsChanged.emit({
            ...follows,
            pins: toggleSportsKey(follows.pins, sportsPinKey(this.match())),
        });
    }

    play(option: SportsGuideChannelOption | null): void {
        if (option) this.watch.emit({ option, title: this.match().title });
    }

    read(line: SportsChannelLine): void {
        this.programme.emit({
            show: line.show,
            channel: line.name,
            option: line.playable ? line.option : null,
        });
    }
}
