import {
    computed,
    effect,
    linkedSignal,
    untracked,
    type Signal,
} from '@angular/core';
import type { InlinePlaybackPlayer } from '@iptvnator/playback/util';
import {
    type ResolvedPortalPlayback,
    type VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    resolveRenderableWebPlayer,
    toVideoPlayer,
} from './web-player-recovery-policy';

export class WebPlayerSavedEngine {
    // Managed MPV/VLC selections leave the last renderable web engine selected.
    private readonly preference = linkedSignal({
        source: () => this.options.preference(),
        computation: resolveRenderableWebPlayer,
    });
    readonly requested = this.preference.asReadonly();
    private readonly applied = linkedSignal({
        source: () => ({
            session: this.options.sessionKey(),
            playback: this.options.playback(),
        }),
        computation: () => untracked(this.requested),
    });
    private readonly needsFreshLink = computed(() => {
        const playback = this.options.playback();
        return playback !== null && this.options.needsFreshLink(playback);
    });

    readonly selected = computed(() => {
        const temporary = this.options.temporary();
        if (temporary) return toVideoPlayer(temporary);
        return this.needsFreshLink() ? this.applied() : this.requested();
    });

    constructor(
        private readonly options: {
            preference: () => VideoPlayer;
            temporary: Signal<InlinePlaybackPlayer | null>;
            playback: Signal<ResolvedPortalPlayback | null>;
            sessionKey: Signal<string>;
            needsFreshLink: (playback: ResolvedPortalPlayback) => boolean;
            readyToResolve: () => boolean;
            renew: () => void;
        }
    ) {
        effect(() => {
            if (
                !this.needsFreshLink() ||
                this.options.temporary() ||
                this.applied() === this.requested() ||
                !this.options.readyToResolve()
            )
                return;
            // Do not retry on a pending or failed request state. The user can retry the link.
            untracked(options.renew);
        });
    }

    readonly applyRequested = (player: VideoPlayer): void => {
        this.applied.set(player);
    };
}
