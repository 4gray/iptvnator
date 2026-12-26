import {
    computed,
    EnvironmentInjector,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { Router } from '@angular/router';
import type {
    PreviewChannel,
    PreviewStream,
} from './mini-player-channel.service';
import { pagePath, type MiniPlayerReturnTarget } from './mini-player-return';
import { MiniPlayerService } from './mini-player.service';

export type { PreviewChannel };

export function previewChannelKey(channel: {
    playlistId: string;
    itemId?: string;
}): string {
    return JSON.stringify([channel.playlistId, channel.itemId ?? '']);
}

/**
 * Tries channels out in the mini player's window while their list stays on
 * screen (Sports). Works without the Mini player lab, which is about what
 * happens when a playing page is left.
 *
 * Contract: docs/architecture/mini-player.md, "Started from a list".
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerPreviewService {
    private readonly miniPlayer = inject(MiniPlayerService);
    private readonly router = inject(Router);
    private readonly injector = inject(EnvironmentInjector);

    /** Loaded on the first request; a field so specs can substitute it. */
    loadChannels: () => Promise<{
        resolve(channel: PreviewChannel): Promise<PreviewStream | null>;
    }> = async () =>
        this.injector.get(
            (await import('./mini-player-channel.service'))
                .MiniPlayerChannelService
        );

    private readonly opening = signal<string | null>(null);
    /** Key of the channel in the window, or on its way there. */
    readonly playing = computed(
        () =>
            this.opening() ??
            this.miniPlayer.session()?.preview?.channel ??
            null
    );

    /**
     * Plays the channel in the window. False when the window cannot play
     * it, so the caller should open `target`, the channel's page. A request
     * that a later one or a page overtook is not a failure.
     */
    async open(
        channel: PreviewChannel,
        target: MiniPlayerReturnTarget
    ): Promise<boolean> {
        const key = previewChannelKey(channel);
        const returnUrl = this.router.url;
        const ticket = this.miniPlayer.reserve();
        this.opening.set(key);
        this.ticket = ticket;
        // Nobody waits for the channel once its list was left.
        const wanted = () =>
            this.is(ticket) &&
            pagePath(this.router.url) === pagePath(returnUrl);
        try {
            // External MPV and VLC have a window of their own, native-view
            // Embedded MPV cannot float.
            if (!(await this.miniPlayer.canFloat())) return !wanted();
            const stream = await (
                await this.loadChannels()
            )
                .resolve(channel)
                .catch(() => null);
            if (!wanted()) return true;
            if (!stream) return false;
            this.miniPlayer.show(ticket, {
                playback: stream.playback,
                player: stream.player,
                isLive: true,
                position: 0,
                returnUrl,
                returnState: null,
                preview: { channel: key, target },
            });
            return true;
        } finally {
            if (this.is(ticket)) this.opening.set(null);
        }
    }

    stop(): void {
        this.miniPlayer.reserve();
        this.ticket = 0;
        this.opening.set(null);
        this.miniPlayer.close();
    }

    private ticket = 0;
    private is(ticket: number): boolean {
        return this.ticket === ticket;
    }
}
