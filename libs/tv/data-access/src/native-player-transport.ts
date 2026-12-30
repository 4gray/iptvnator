import { Media, type LivePlaybackVariant } from '@iptvnator/tv/util';
import { tvLog } from './tv-log';
import { NativeLiveStallWatch } from './native-live-stall';
import { NativeSourceSession } from './native-source-session';
import { attemptNativePlay, NativeVodStart } from './native-player-attempt';
import { nativeStartupFailure, LiveFormatSwitch } from './native-player-source';

/** Owns native startup, stall detection and advertised live format transitions. */
export abstract class NativePlayerTransport {
    protected abstract formats: LiveFormatSwitch;
    abstract lastPlayback?: { sourceId: string; url: string };
    abstract item?: Media;
    protected abstract generation: number;
    protected abstract confirmed: boolean;
    abstract pause(): void;
    abstract cancelPendingStart(): void;
    protected abstract sourceSession: NativeSourceSession;
    protected abstract opened: number;
    protected abstract playIntent: number;
    protected abstract activePlayIntent?: number;
    protected abstract failure: (message: string) => void;
    protected abstract changed: () => void;
    abstract readonly video: HTMLVideoElement;
    protected abstract vodStart: NativeVodStart;
    protected abstract stall: NativeLiveStallWatch;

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
        const item = this.item;
        if (!item) return;
        const generation = ++this.generation;
        // Same live item; the next confirmed native playing event records it.
        this.confirmed = false;
        this.cancelPendingStart();
        this.video.pause();
        this.formats.switching = true;
        this.sourceSession.clear();
        this.lastPlayback = { sourceId: item.sourceId, url: variant.url };
        this.opened = Date.now();
        tvLog().info(
            'player',
            `Trying advertised live format (${variant.format})`
        );
        const intent = this.playIntent;
        this.activePlayIntent = intent;
        try {
            const loaded = this.sourceSession.load(variant.url, true);
            if (
                (typeof loaded === 'boolean' ? loaded : await loaded) &&
                intent === this.playIntent &&
                intent === this.activePlayIntent
            )
                await this.requestNativePlay(generation, false);
        } catch {
            if (
                generation === this.generation &&
                intent === this.activePlayIntent
            ) {
                this.cancelPendingStart();
                this.failure('This live stream format could not be started.');
            }
        } finally {
            if (generation === this.generation) {
                this.formats.finish();
                this.changed();
            }
        }
    }

    protected recoverMediaError(media: MediaError | null) {
        const notStarted = !media && !this.confirmed;
        const decodeError = media?.code === 3 || media?.code === 4;
        if (
            (notStarted || decodeError || media?.code === 2) &&
            this.retryMediaPipeline()
        )
            return true;
        return (
            (notStarted ||
                decodeError ||
                (this.sourceSession.activeHls && media?.code === 2)) &&
            this.retryLiveFormat()
        );
    }

    protected advertisedHls() {
        return (
            this.item?.kind === 'live' &&
            this.formats
                .choices(this.lastPlayback?.url)
                .some((choice) => choice.selected && choice.format === 'm3u8')
        );
    }

    protected retryMediaPipeline() {
        if (
            this.sourceSession.retryHls(
                this.lastPlayback?.url,
                this.advertisedHls(),
                () => {
                    this.confirmed = false;
                    this.pause();
                    const generation = this.generation;
                    const intent = this.playIntent;
                    this.activePlayIntent = intent;
                    let started = false;
                    const owns = () =>
                        generation === this.generation &&
                        this.activePlayIntent === this.playIntent &&
                        (started || intent === this.playIntent);
                    return {
                        owns,
                        play: () => {
                            if (!owns()) return;
                            started = true;
                            void this.requestNativePlay(generation, false);
                        },
                    };
                }
            )
        )
            return true;
        return this.sourceSession.retryTs(
            this.lastPlayback?.url,
            this.item?.kind === 'live',
            () => {
                this.confirmed = false;
                this.cancelPendingStart();
                this.video.pause();
                this.activePlayIntent = this.playIntent;
                const generation = this.generation,
                    intent = this.playIntent;
                return () => {
                    if (
                        generation === this.generation &&
                        intent === this.playIntent &&
                        intent === this.activePlayIntent
                    )
                        void this.requestNativePlay(generation, false);
                };
            }
        );
    }

    protected async requestNativePlay(generation: number, resuming: boolean) {
        if (!this.item || generation !== this.generation) return;
        const intent = ++this.playIntent;
        this.activePlayIntent = intent;
        this.sourceSession.activate();
        this.watchLiveStall(generation, intent);
        const owns = () =>
            generation === this.generation &&
            intent === this.playIntent &&
            intent === this.activePlayIntent;
        const reason = await attemptNativePlay(
            this.video,
            owns,
            () => this.confirmed,
            this.watchVodStart(owns)
        );
        if (
            owns() &&
            !(this.confirmed && !this.video.paused) &&
            (reason === 'NotSupportedError' ||
                reason === 'NetworkError' ||
                reason === 'AbortError') &&
            this.retryMediaPipeline()
        )
            return;
        if (
            (reason === 'NotSupportedError' ||
                (reason &&
                    reason !== 'NotAllowedError' &&
                    this.sourceSession.activeHls)) &&
            owns() &&
            this.retryLiveFormat()
        )
            return;
        if (reason && owns() && !(this.confirmed && !this.video.paused)) {
            this.cancelPendingStart();
            this.formats.finish();
            tvLog().warn('player', `Playback did not start (${reason})`);
            this.failure(nativeStartupFailure(reason, resuming));
        }
    }

    protected watchVodStart(owns: () => boolean) {
        if (this.item?.kind === 'live') return undefined;
        return this.vodStart.watch(owns, () => {
            // Retire a hung native promise without inventing a source URL.
            this.pause();
            this.failure(
                'Video did not start within 25 seconds. Retry playback or check the codec, network and provider media headers.'
            );
            this.changed();
        });
    }

    protected cancelStallWatch() {
        this.vodStart.end();
        this.stall.cancel();
    }

    protected watchLiveStall(generation: number, intent: number) {
        this.cancelStallWatch();
        const owns = () =>
            generation === this.generation &&
            intent === this.playIntent &&
            intent === this.activePlayIntent;
        const earlyHls = this.sourceSession.canRetryHls(
            this.lastPlayback?.url,
            this.advertisedHls()
        );
        this.stall.watch(this.video, this.item?.kind === 'live', {
            owns,
            confirmed: () => this.confirmed,
            changed: () => this.changed(),
            startupRetry:
                earlyHls ||
                this.sourceSession.canRetryTs(this.lastPlayback?.url, true)
                    ? async (stillEmpty) => {
                          // Keep native TS startup alive during decoder discovery.
                          if (
                              (earlyHls ||
                                  (await this.sourceSession.supportsEarlyRetry())) &&
                              owns() &&
                              !document.hidden &&
                              !this.confirmed &&
                              stillEmpty()
                          )
                              this.retryMediaPipeline();
                      }
                    : undefined,
            stalled: (stalled) => {
                this.cancelStallWatch();
                tvLog().warn(
                    'player',
                    'Live playback stalled (' + stalled + ')'
                );
                if (this.retryMediaPipeline() || this.retryLiveFormat()) return;
                this.confirmed = false;
                this.pause();
                this.failure(
                    'Live playback stalled. Select Retry playback or another available format.'
                );
                this.changed();
            },
        });
    }
}
