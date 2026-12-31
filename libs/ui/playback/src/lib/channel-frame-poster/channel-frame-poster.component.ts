import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    input,
    signal,
} from '@angular/core';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { injectChannelFrame } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { channelFrameTarget } from '../channel-frame-capture/channel-frame-capture';
import { findPlayingSource } from '../channel-frame-capture/channel-frame-grab';

const POLL_MS = 250;
/** A stream that has not started by then gets the player's own error UI. */
const MAX_WAIT_MS = 30_000;

/** The picture plays, or an engine shows its own error (Embedded MPV). */
const settled = (host: HTMLElement): boolean =>
    !!findPlayingSource(host) || !!host.querySelector('[role="alert"]');

/**
 * The kept frame of a live channel (Labs: channel frames), dimmed under a
 * spinner while the channel starts, in place of a black player. Leaves as
 * soon as `host` shows a playing picture (a web engine's `<video>` or
 * Embedded MPV's frame canvas) or an engine's error panel.
 */
@Component({
    selector: 'app-channel-frame-poster',
    templateUrl: './channel-frame-poster.component.html',
    styleUrl: './channel-frame-poster.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatProgressSpinner, TranslatePipe],
})
export class ChannelFramePosterComponent {
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly host = input.required<HTMLElement>();

    private readonly frameOf = injectChannelFrame();
    private readonly target = computed(() =>
        channelFrameTarget(this.playback())
    );
    private readonly waiting = signal(false);

    readonly title = computed(() => this.target()?.title ?? '');
    readonly frame = computed(() => {
        const target = this.target();
        return target && this.waiting()
            ? this.frameOf(target.playlistId, target.title)
            : null;
    });

    constructor() {
        effect((onCleanup) => {
            const key = this.target()?.key;
            const host = this.host();
            if (!key || settled(host)) {
                this.waiting.set(false);
                return;
            }
            this.waiting.set(true);
            const startedAt = Date.now();
            const timer = setInterval(() => {
                if (settled(host) || Date.now() - startedAt > MAX_WAIT_MS) {
                    this.waiting.set(false);
                    clearInterval(timer);
                }
            }, POLL_MS);
            onCleanup(() => clearInterval(timer));
        });
    }
}
