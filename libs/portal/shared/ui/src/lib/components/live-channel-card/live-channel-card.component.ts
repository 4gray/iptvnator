import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * A live TV channel as a compact card: logo, channel name and what is on
 * air, over the LIVE chip, the programme's progress and its time range.
 *
 * Presentational only. The host owns activation (a link or a button around
 * the card) and the guide lookup; the card shows what it is handed. Used by
 * the dashboard's channel rails and the Xtream "Recently added" page, so a
 * channel looks the same wherever a rail lists it.
 */
@Component({
    selector: 'app-live-channel-card',
    templateUrl: './live-channel-card.component.html',
    styleUrl: './live-channel-card.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIcon, TranslatePipe],
})
export class LiveChannelCardComponent {
    readonly name = input.required<string>();
    readonly logoUrl = input<string | null | undefined>(null);
    /** Material icon drawn when there is no logo or it failed to load. */
    readonly fallbackIcon = input('live_tv');
    /** What is on air now; wins over `subtitle`. */
    readonly nowTitle = input<string | null | undefined>(null);
    /** The guide answer is on its way: a placeholder holds the line. */
    readonly nowPending = input(false);
    /** Second line when no programme is known, e.g. the category. */
    readonly subtitle = input<string | null | undefined>(null);
    /** 0–100 through the current programme; `null` draws an idle bar. */
    readonly progress = input<number | null | undefined>(null);
    /** Localised "18:45 – 19:05". */
    readonly timeRange = input<string | null | undefined>(null);
    /** Hide the LIVE / progress row, e.g. when the guide is switched off. */
    readonly showProgress = input(true);
    /** Short note beside the name, e.g. "New · today". */
    readonly note = input<string | null | undefined>(null);
    /**
     * A frame of the channel, e.g. kept while it was watched: fills the
     * card's right side and fades into the surface under the text.
     */
    readonly backdropUrl = input<string | null | undefined>(null);

    readonly logoError = output<string>();

    private readonly failedLogo = signal<string | null>(null);

    readonly showLogo = computed(() => {
        const url = this.logoUrl();
        return !!url && this.failedLogo() !== url;
    });

    onLogoError(): void {
        const url = this.logoUrl();
        if (!url) return;
        this.failedLogo.set(url);
        this.logoError.emit(url);
    }
}
