import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule, type MatMenuPanel } from '@angular/material/menu';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
    streamQualityLabel,
} from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { episodeTimeLabel, formatEpisodeAirDate } from './episode-meta.util';
import { SeasonDownloadPresenter } from './season-download-presenter';
import { resolveEpisodeInfo } from './season-watch-toggle.util';

export type EpisodeItemLayout = 'list' | 'grid';

/**
 * One episode of the selected season, as a list row or a grid card.
 *
 * The whole item is one stretched button: a click or Enter plays (resuming
 * from the saved position), Tab lands on it and reveals the actions through
 * `:focus-within`. The actions — mark watched, download, "…" — sit in a
 * reserved slot above that button, so showing them never moves the text.
 * Watched episodes carry a check on the thumbnail and muted text, started
 * ones a progress bar and the time left; there is no bar on a watched one.
 * A season without any stills or plots renders `bare` rows: no thumbnail,
 * no description, the check or a 72px bar inline after the meta.
 *
 * Hosts other than the season container (the offline download detail)
 * reuse it: they hide the watch actions, project
 * facts after the meta (`[episodeItemMeta]`) and actions before "…"
 * (`[episodeItemActions]`), and may hand over their own "…" menu, declared
 * inside the item (`[episodeItemMenu]`) so list rows stay adjacent. Without
 * a provided `SeasonDownloadPresenter` the download action is absent.
 */
@Component({
    selector: 'app-episode-item',
    templateUrl: './episode-item.component.html',
    styleUrl: './episode-item.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatIcon,
        MatMenuModule,
        MatProgressSpinner,
        MatTooltip,
        TranslatePipe,
    ],
    host: {
        class: 'episode-item',
        '[class.episode-list-item]': "layout() === 'list'",
        '[class.episode-card]': "layout() === 'grid'",
        '[class.episode-item--bare]': 'bare()',
        '[class.episode-item--watched]': 'watched()',
        '[class.episode-item--in-progress]': 'inProgress()',
        '[class.episode-item--current]': 'current()',
        '[class.episode-item--launching]': 'launching()',
        '[class.episode-item--playing]': 'playing()',
        '[attr.data-episode-id]': 'episode().id',
    },
})
export class EpisodeItemComponent {
    private readonly translate = inject(TranslateService);
    readonly downloadPresenter = inject(SeasonDownloadPresenter, {
        optional: true,
    });

    readonly episode = input.required<XtreamSerieEpisode>();
    readonly layout = input<EpisodeItemLayout>('list');
    readonly position = input<PlaybackPositionData | undefined>(undefined);
    /** Distinct per-episode still available; otherwise a dimmed fallback. */
    readonly showStill = input(true);
    readonly launching = input(false);
    /** Playing inline or in an external player session. */
    readonly playing = input(false);
    /** The "now playing / continue" row of the season. */
    readonly current = input(false);
    /**
     * The season has neither stills nor plots: a 44px row without a
     * thumbnail or description, the watched check or progress inline.
     */
    readonly bare = input(false);
    /** Mark watched / unwatched; off where no watch progress is kept. */
    readonly showWatchedToggle = input(true);
    /** The "Episode info" menu entry. */
    readonly showInfoAction = input(true);
    /** Shown instead of `episode_num`, e.g. for an unknown number. */
    readonly numberLabel = input<string | null>(null);
    /** Replaces the built-in "…" menu (play from start, info). */
    readonly moreMenu = input<MatMenuPanel | null>(null);

    readonly played = output<void>();
    readonly restartRequested = output<void>();
    readonly watchedToggled = output<Event>();
    readonly infoRequested = output<Event>();

    readonly info = computed(() => resolveEpisodeInfo(this.episode()));
    readonly watched = computed(() => isPortalPlaybackWatched(this.position()));
    readonly inProgress = computed(() =>
        isPortalPlaybackInProgress(this.position())
    );
    /** Bar only for a started, unfinished episode. */
    readonly progressPercent = computed(() =>
        this.watched() ? 0 : getPortalPlaybackProgressPercent(this.position())
    );
    readonly timeLabel = computed(() =>
        episodeTimeLabel(this.info(), this.position())
    );

    /** "4K · HEVC", only when the provider states the picture size. */
    readonly qualityLabel = computed(() =>
        streamQualityLabel(this.info()?.video)
    );

    readonly displayNumber = computed(
        () => this.numberLabel() ?? String(this.episode().episode_num)
    );

    private readonly failedStill = signal<string | null>(null);
    readonly stillUrl = computed(() => {
        const url = this.info()?.movie_image;
        return url && url !== this.failedStill() ? url : null;
    });

    /** Read on every check: follows a language switch with the pipes. */
    airDate(): string {
        return formatEpisodeAirDate(
            this.info()?.releasedate,
            this.translate.currentLang || this.translate.defaultLang
        );
    }

    onStillError(url: string): void {
        this.failedStill.set(url);
    }

    play(event: MouseEvent): void {
        if (this.launching()) return;
        // A pointer click must not leave Space reactivating the episode.
        // Keyboard and remote activations have a zero click count.
        if (
            event.detail > 0 &&
            event.currentTarget instanceof HTMLButtonElement
        ) {
            event.currentTarget.blur();
        }
        this.played.emit();
    }
}
