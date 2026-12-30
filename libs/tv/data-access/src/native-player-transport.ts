import { Media, Playback, type LivePlaybackVariant } from '@iptvnator/tv/util';
import { tvLog } from './tv-log';
import { NativeLiveStallWatch } from './native-live-stall';
import {
    nativePlayErrorName,
    setNativeSource,
    clearNativeSource,
    LiveFormatSwitch,
} from './native-player-source';

/** Owns native startup, stall detection and advertised live format transitions. */
export abstract class NativePlayerTransport {
    protected abstract formats: LiveFormatSwitch;
    abstract lastPlayback?: { sourceId: string; url: string };
    abstract item?: Media;
    protected abstract generation: number;
    protected abstract confirmed: boolean;
    abstract pause(): void;
    abstract readonly video: HTMLVideoElement;
    protected abstract opened: number;
    protected abstract handlers: Record<string, () => void>;
    protected abstract failure: (message: string) => void;
    protected abstract changed: () => void;
    protected abstract playIntent: number;
    protected abstract activePlayIntent?: number;
    abstract cancelPendingStart(): void;
    protected abstract stall: NativeLiveStallWatch;
    protected abstract vodStart?: {
        timer: ReturnType<typeof setTimeout>;
        release: () => void;
    };

    get liveFormats() {
        return this.formats.choices(this.lastPlayback?.url);
    }

    switchLiveFormat(format: LivePlaybackVariant['format']) {
        if (this.item?.kind !== 'live') return false;
        const variant = this.formats.select(format, this.lastPlayback?.url);
        if (!variant) return false;
        void this.applyLiveFormat(variant);
        return true;
    }

    protected retryLiveFormat() {
        if (this.item?.kind !== 'live') return false;
        const alternative = this.formats.alternative(this.lastPlayback?.url);
        return alternative ? this.switchLiveFormat(alternative.format) : false;
    }

    protected async applyLiveFormat(variant: LivePlaybackVariant) {
        const item = this.item,
            generation = ++this.generation;
        if (!item) return;
        // Same live item; the next confirmed native playing event records it.
        this.confirmed = false;
        this.cancelPendingStart();
        this.video.pause();
        clearNativeSource(this.video);
        this.lastPlayback = { sourceId: item.sourceId, url: variant.url };
        this.opened = Date.now();
        tvLog().info(
            'player',
            `Trying advertised live format (${variant.format})`
        );
        try {
            setNativeSource(this.video, variant.url, this.handlers.error);
            this.video.load();
            await this.requestNativePlay(generation, false);
        } catch {
            if (generation === this.generation)
                this.failure('This live stream format could not be started.');
        } finally {
            if (generation === this.generation) {
                this.formats.finish();
                this.changed();
            }
        }
    }

    protected confirmedPlaying() {
        return this.confirmed && !this.video.paused;
    }

    protected async requestNativePlay(generation: number, resuming: boolean) {
        if (!this.item) return;
        const intent = ++this.playIntent;
        this.activePlayIntent = intent;
        const owns = () =>
            generation === this.generation && intent === this.activePlayIntent;
        this.stall.watch(this.video, this.item.kind === 'live', {
            owns,
            confirmed: () => this.confirmed,
            changed: () => this.changed(),
            stalled: (reason) => {
                tvLog().warn(
                    'player',
                    'Live playback stalled (' + reason + ')'
                );
                if (this.retryLiveFormat()) return;
                this.confirmed = false;
                this.pause();
                this.failure(
                    'Live playback stalled. Select Retry playback or another available format.'
                );
                this.changed();
            },
        });
        this.endVodStart();
        const startup = this.watchVodStart(owns);
        const nativeAttempt = async () => {
            try {
                await this.video.play();
                return undefined;
            } catch (error) {
                return nativePlayErrorName(error);
            }
        };
        const attempt = () =>
            startup
                ? Promise.race([nativeAttempt(), startup])
                : nativeAttempt();
        let reason = await attempt();
        if (!reason || !owns()) return;
        // Older webOS can interrupt the first native play while loading
        // media that subsequently becomes playable. Retry the loaded
        // source once without resetting the resume position or reloading.
        if (reason === 'AbortError') {
            const deadline = Date.now() + 6000;
            do {
                await new Promise<void>((resolve) => setTimeout(resolve, 250));
                if (!owns() || this.confirmedPlaying()) return;
                if (this.video.error) break;
            } while (this.video.readyState < 2 && Date.now() < deadline);
            if (!this.video.error && this.video.readyState >= 2) {
                tvLog().info(
                    'player',
                    'Retrying interrupted native playback after media becomes ready.'
                );
                reason = await attempt();
            }
        }
        if (reason === 'NotSupportedError' && owns() && this.retryLiveFormat())
            return;
        if (reason && owns() && !this.confirmedPlaying()) {
            this.cancelPendingStart();
            tvLog().warn('player', `Playback did not start (${reason})`);
            this.failure(
                resuming
                    ? 'Playback could not resume.'
                    : `Playback did not start (${reason}). Press Play to retry. This stream may need unsupported media headers or codecs.`
            );
        }
    }

    protected endVodStart() {
        const start = this.vodStart;
        this.vodStart = undefined;
        if (start) {
            clearTimeout(start.timer);
            start.release();
        }
    }

    protected watchVodStart(owns: () => boolean) {
        if (this.item?.kind === 'live') return undefined;
        return new Promise<undefined>((resolve) => {
            this.vodStart = {
                release: () => resolve(undefined),
                timer: setTimeout(() => {
                    if (!owns()) return this.endVodStart();
                    this.pause();
                    this.failure(
                        'Video did not start within 25 seconds. Retry playback or check the codec, network and provider media headers.'
                    );
                    this.changed();
                }, 25000),
            };
        });
    }
}
