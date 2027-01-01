import {
    computed,
    inject,
    InjectionToken,
    linkedSignal,
    type Signal,
} from '@angular/core';
import {
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import { SettingsStore } from '@iptvnator/services';
import { AUDIO_RELAY } from '@iptvnator/services/audio-relay';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { resolveWebPlayerIsLive } from './web-player-playback-state';

/**
 * The address the server can read as one continuous MPEG-TS stream, or null.
 * The server pipes the provider's bytes into FFmpeg, so a playlist (HLS,
 * DASH) cannot be relayed; an Xtream live channel offers the same stream as
 * MPEG-TS beside its playlist. Films need seeking, which the relay lacks.
 */
export function audioRelaySource(
    playback: ResolvedPortalPlayback | null
): string | null {
    if (!playback || playback.drm || !resolveWebPlayerIsLive(playback)) {
        return null;
    }
    const kind = resolvePlaybackUrlSourceKind(
        playback.streamUrl,
        playback.sourceKind
    );
    if (kind === PlaybackSourceKind.MpegTs) return playback.streamUrl;
    return kind === PlaybackSourceKind.Hls
        ? (playback.liveAutoTsUrl ?? null)
        : null;
}

/**
 * The web player's "Turn on sound" stage for the "Sound converted on the
 * server" lab. Once turned on for a live stream, the view plays the server's
 * relay address instead of the provider's: the same picture with stereo AAC
 * sound, as MPEG-TS. The choice lasts for this video only: a new playback
 * session or a new source address returns to the provider's stream.
 *
 * Construct it in an injection context.
 */
export class WebPlayerAudioRelay {
    private readonly relay = inject(AUDIO_RELAY);
    private readonly settings = inject(SettingsStore);
    private readonly source = computed(() => audioRelaySource(this.upstream()));
    private readonly state = linkedSignal({
        source: () => ({ key: this.sessionKey(), source: this.source() }),
        computation: () => ({ url: null as string | null, pending: false }),
    });
    /** The upstream playback, or its relayed form once turned on. */
    readonly playback = computed(() => {
        const playback = this.upstream();
        const url = this.state().url;
        return playback && url
            ? {
                  ...playback,
                  streamUrl: url,
                  sourceKind: PlaybackSourceKind.MpegTs,
                  liveAutoTsUrl: undefined,
              }
            : playback;
    });

    constructor(
        private readonly upstream: Signal<ResolvedPortalPlayback | null>,
        private readonly sessionKey: () => string
    ) {}

    /** Whether the silent-audio notice may offer the relay for this video. */
    async canOffer(): Promise<boolean> {
        const state = this.state();
        if (
            !this.relay ||
            !this.settings.serverAudioLab() ||
            !this.source() ||
            state.url ||
            state.pending
        ) {
            return false;
        }
        return this.relay.isAvailable();
    }

    /** Resolves to false when the server refused; playback is then unchanged. */
    async turnOn(): Promise<boolean> {
        const source = this.source();
        const state = this.state();
        if (!this.relay || !source || state.url || state.pending) return false;
        this.state.set({ url: null, pending: true });
        const own = this.state();
        try {
            const url = await this.relay.open(source);
            // A new video or source since the click owns a fresh state.
            if (this.state() !== own) return true;
            this.state.set({ url, pending: false });
            return true;
        } catch {
            if (this.state() === own) {
                this.state.set({ url: null, pending: false });
            }
            return false;
        }
    }
}

export const WEB_PLAYER_AUDIO_RELAY = new InjectionToken<WebPlayerAudioRelay>(
    'Web player audio relay'
);
