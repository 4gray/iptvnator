import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import type {
    SportsGuideChannelOption,
    SportsGuideEvidence,
    SportsGuideShow,
} from '@iptvnator/shared/interfaces';
import type {
    SportsPlaylistChoice,
    SportsWatchRequest,
} from './sports-view.component';
import {
    isExactOption,
    optionsFor,
    sportsKey,
    sportsReasonKey,
    sportsSportKey,
    type SportsMatchRow,
} from './sports-view.model';

/**
 * One match: every showing in time order, the raw guide title of each
 * channel, how the user's channels are bound to it and why each showing is
 * called live, a replay or unclear.
 */
@Component({
    selector: 'app-sports-match-detail',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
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

    readonly watch = output<SportsWatchRequest>();
    readonly closed = output<void>();

    readonly sportKey = sportsSportKey;
    readonly key = sportsKey;
    readonly reasonKey = sportsReasonKey;
    readonly isExact = isExactOption;

    readonly match = computed(() => this.row().match);
    private readonly names = computed(
        () => new Map(this.playlists().map((item) => [item.id, item.name]))
    );
    private readonly formats = computed(() => {
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang || 'en'
        );
        return {
            time: new Intl.DateTimeFormat(locale, {
                hour: '2-digit',
                minute: '2-digit',
            }),
            day: new Intl.DateTimeFormat(locale, {
                day: 'numeric',
                month: 'short',
            }),
        };
    });

    time(ms: number): string {
        return this.formats().time.format(ms);
    }

    /** Day and time; the day only when it differs from the reference. */
    stamp(ms: number, referenceMs = this.match().startMs): string {
        const { day, time } = this.formats();
        const date = day.format(ms);
        return date === day.format(referenceMs)
            ? time.format(ms)
            : `${date} ${time.format(ms)}`;
    }

    options(show: SportsGuideShow): SportsGuideChannelOption[] {
        return optionsFor(show, this.playlistId());
    }

    playlistName(option: SportsGuideChannelOption): string {
        return this.names().get(option.playlistId) ?? '';
    }

    isOnNow(show: SportsGuideShow): boolean {
        return show.startMs <= this.nowMs() && this.nowMs() < show.stopMs;
    }

    canPlay(show: SportsGuideShow, option: SportsGuideChannelOption): boolean {
        return this.isOnNow(show) && isExactOption(option) && !!option.itemId;
    }

    /** The earlier show a verdict leans on: when it aired and where. */
    reference(evidence: SportsGuideEvidence): string {
        const when =
            evidence.atMs === undefined ? '' : this.stamp(evidence.atMs);
        return [when, evidence.channel ?? ''].filter(Boolean).join(' · ');
    }

    play(option: SportsGuideChannelOption): void {
        this.watch.emit({ option, title: this.match().title });
    }
}
