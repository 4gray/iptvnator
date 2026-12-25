import {
    Media,
    Playback,
    Progress,
    type LivePlaybackVariant,
} from '@iptvnator/tv/util';
import { tvLog } from './tv-log';
import { NativeLiveStallWatch } from './native-live-stall';
import { NativePositionRestore } from './native-position-restore';
import { NativeSourceSession } from './native-source-session';
import { attemptNativePlay, NativeVodStart } from './native-player-attempt';
import { NativeResumeAudio } from './native-media-tracks';
import {
    mediaType,
    nativeStartupFailure,
    LiveFormatSwitch,
    nativeSourcePlaying,
} from './native-player-source';
import {
    savePlaybackCheckpoint,
    type PlayerSaveScope,
} from './player-save-scope';

/** Owns the only native video element. History begins at `playing`, never at intent. */
export class NativePlayer {
    item?: Media;
    lastPlayback?: { sourceId: string; url: string };
    clearDiagnostic() {
        this.lastPlayback = undefined;
    }
    get hasConfirmedPlayback() {
        return this.confirmed && !this.video.paused && !this.video.ended;
    }
    get hasVerifiedPictureMotion() {
        return (
            this.item?.kind === 'live' &&
            this.hasConfirmedPlayback &&
            this.stall.motionObserved
        );
    }
    get canAutoHideControls() {
        return (
            this.hasConfirmedPlayback &&
            (this.item?.kind !== 'live' ||
                !this.stall.hasFrameEvidence ||
                this.stall.motionObserved)
        );
    }
    get restoringPosition() {
        return (
            !!this.positionRestore.pending &&
            !this.positionRestore.pending.failed
        );
    }
    private saveScope?: PlayerSaveScope;
    private confirmed = false;
    private completed = false;
    /** When the current item was opened, until it plays. */
    private opened = 0;
    private revision = 0;
    private timer?: ReturnType<typeof setInterval>;
    private readonly positionRestore: NativePositionRestore;
    private generation = 0;
    private formats = new LiveFormatSwitch();
    private sourceSession: NativeSourceSession;
    private stall = new NativeLiveStallWatch();
    private vodStart = new NativeVodStart();
    private resumeAudio = new NativeResumeAudio();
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
    private retryLiveFormat() {
        if (this.item?.kind !== 'live') return false;
        const alternative = this.formats.alternative(this.lastPlayback?.url);
        return alternative ? this.switchLiveFormat(alternative.format) : false;
    }
    private async applyLiveFormat(variant: LivePlaybackVariant) {
        const item = this.item,
            generation = this.generation;
        if (!item) return;
        // Same live item; the next confirmed native playing event records it.
        this.confirmed = false;
        this.pause();
        this.sourceSession.clear();
        this.lastPlayback = { sourceId: item.sourceId, url: variant.url };
        this.opened = Date.now();
        tvLog().info(
            'player',
            `Trying advertised live format (${variant.format})`
        );
        try {
            const intent = this.playIntent;
            const loaded = this.sourceSession.load(variant.url, true);
            if (
                (typeof loaded === 'boolean' ? loaded : await loaded) &&
                intent === this.playIntent
            )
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

    private playIntent = 0;
    private wantsPlayback = false;
    private handlers: Record<string, () => void>;
    constructor(
        readonly video: HTMLVideoElement,
        private save: (progress: Progress) => Promise<void>,
        private failure: (message: string) => void,
        private changed: () => void,
        private saveFailure: (
            message: string,
            retry: () => Promise<void>,
            progress: Progress
        ) => void = failure,
        private onPlaying: (item: Media) => void = () => undefined
    ) {
        this.positionRestore = new NativePositionRestore(
            video,
            () => !!this.item,
            () => this.confirmed,
            () => {
                this.completed = false;
            },
            () => {
                this.pause();
                this.failure(
                    'Could not restore the saved position. It is preserved. Retry playback or choose a position on the timeline.'
                );
                this.changed();
            },
            () => this.resumeAudio.arm(video)
        );
        this.handlers = {
            playing: () => {
                if (!this.item || !nativeSourcePlaying(this.video)) return;
                this.vodStart.end();
                this.confirmed = true;
                if (this.item.kind !== 'live')
                    this.resumeAudio.remember(this.video);
                if (this.opened) {
                    tvLog().info(
                        'player',
                        `Playing after ${((Date.now() - this.opened) / 1000).toFixed(1)} s`
                    );
                    this.opened = 0;
                }
                this.onPlaying(this.item);
                this.positionRestore.tryRestore(true);
                this.recoverResumeAudio();
                this.persist();
                this.changed();
            },
            loadedmetadata: () => this.positionRestore.tryRestore(),
            durationchange: () => this.positionRestore.tryRestore(),
            canplay: () => this.positionRestore.tryRestore(),
            progress: () => this.positionRestore.tryRestore(),
            seeked: () => {
                this.positionRestore.tryRestore(true);
                this.recoverResumeAudio();
                this.persist();
                this.changed();
            },
            pause: () => {
                this.persist();
                this.changed();
            },
            ended: () => {
                if (this.confirmed && this.item?.kind !== 'live') {
                    this.completed = true;
                    this.positionRestore.cancel();
                }
                this.persist();
                this.changed();
            },
            error: () => {
                // Native teardown can emit a late error while local MSE attaches.
                if (this.sourceSession.pendingMediaAttach) return;
                if (
                    !this.item ||
                    (this.sourceSession.activeHls && !this.wantsPlayback)
                )
                    return;
                const media = this.video.error;
                if (this.recoverMediaError(media)) return;
                if (this.formats.switching && !media) return;
                this.cancelStallWatch();
                this.resumeAudio.cancel();
                tvLog().error(
                    'player',
                    `Playback error${media ? ` ${media.code}` : ''}`
                );
                this.failure(
                    'This stream could not be played. Check codec, network and provider media headers. The API backend does not relay video.'
                );
            },
            timeupdate: () => {
                this.positionRestore.tryRestore(true);
                this.recoverResumeAudio();
                this.changed();
            },
        };
        this.sourceSession = new NativeSourceSession(video, {
            nativeError: this.handlers.error,
            retryAlternative: () => this.retryLiveFormat(),
            failure: (message) => {
                this.cancelPendingStart();
                this.confirmed = false;
                this.failure(message);
            },
            changed: () => this.changed(),
        });
        Object.keys(this.handlers).forEach((name) =>
            video.addEventListener(name, this.handlers[name])
        );
        document.addEventListener('visibilitychange', this.visibility);
        window.addEventListener('pagehide', this.visibility);
        this.timer = setInterval(() => this.persist(), 10000);
    }
    private visibility = () => {
        this.persist();
        if (document.hidden) this.pause();
    };
    async play(
        item: Media,
        playback: Playback,
        resume: number,
        revision = 0,
        scope?: PlayerSaveScope
    ) {
        this.stop();
        this.saveScope = scope;
        const generation = ++this.generation;
        this.item = item;
        this.completed = false;
        this.revision = revision;
        this.lastPlayback = { sourceId: item.sourceId, url: playback.url };
        this.formats.reset(
            item.kind === 'live' ? playback.liveVariants : undefined
        );
        this.opened = Date.now();
        tvLog().info(
            'player',
            `Opening ${item.kind} (${mediaType(playback.url)})`
        );
        if (item.kind !== 'live' && Number.isFinite(resume) && resume > 0)
            this.positionRestore.start(resume);
        this.confirmed = false;
        const intent = this.playIntent;
        const loaded = this.sourceSession.load(
            playback.url,
            item.kind === 'live'
        );
        if (
            (typeof loaded === 'boolean' ? loaded : await loaded) &&
            intent === this.playIntent
        )
            await this.requestNativePlay(generation, false);
        this.changed();
    }

    private recoverMediaError(media: MediaError | null) {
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

    private advertisedHls() {
        return (
            this.item?.kind === 'live' &&
            this.formats
                .choices(this.lastPlayback?.url)
                .some((choice) => choice.selected && choice.format === 'm3u8')
        );
    }
    private retryMediaPipeline() {
        if (
            this.sourceSession.retryHls(
                this.lastPlayback?.url,
                this.advertisedHls(),
                () => {
                    this.confirmed = false;
                    this.pause();
                    const generation = this.generation;
                    const intent = this.playIntent;
                    let started = false;
                    const owns = () =>
                        generation === this.generation &&
                        (started
                            ? this.wantsPlayback
                            : intent === this.playIntent);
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
                this.pause();
                const generation = this.generation,
                    intent = this.playIntent;
                return () => {
                    if (
                        generation === this.generation &&
                        intent === this.playIntent
                    )
                        void this.requestNativePlay(generation, false);
                };
            }
        );
    }
    private async requestNativePlay(generation: number, resuming: boolean) {
        if (!this.item || generation !== this.generation) return;
        const intent = ++this.playIntent;
        this.wantsPlayback = true;
        this.watchLiveStall(generation, intent);
        const owns = () =>
            generation === this.generation && intent === this.playIntent;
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
            this.cancelStallWatch();
            tvLog().warn('player', `Playback did not start (${reason})`);
            this.failure(nativeStartupFailure(reason, resuming));
        }
    }
    private watchVodStart(owns: () => boolean) {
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
    private cancelStallWatch() {
        this.vodStart.end();
        this.stall.cancel();
    }
    private watchLiveStall(generation: number, intent: number) {
        this.cancelStallWatch();
        this.stall.watch(this.video, this.item?.kind === 'live', {
            owns: () =>
                generation === this.generation && intent === this.playIntent,
            confirmed: () => this.confirmed,
            changed: () => this.changed(),
            startupRetry:
                this.sourceSession.canRetryHls(
                    this.lastPlayback?.url,
                    this.advertisedHls()
                ) || this.sourceSession.canRetryTs(this.lastPlayback?.url, true)
                    ? () => this.retryMediaPipeline()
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
                    'Live playback stalled. Press Play to retry or select another available format.'
                );
                this.changed();
            },
        });
    }

    persist() {
        const item = this.item;
        if (
            !item ||
            !this.confirmed ||
            this.positionRestore.pending ||
            this.video.seeking
        )
            return;
        const seconds = Number.isFinite(this.video.currentTime)
            ? this.video.currentTime
            : 0;
        const duration = Number.isFinite(this.video.duration)
            ? this.video.duration
            : 0;
        const progress: Progress = {
            item,
            seconds,
            duration,
            updated: Date.now(),
            revision: this.revision,
            ...(this.completed ? { watched: true } : {}),
        };
        savePlaybackCheckpoint(
            progress,
            this.saveScope,
            (p) => this.save(p),
            (message, retry, p) => this.saveFailure(message, retry, p)
        );
    }
    private recoverResumeAudio() {
        if (
            this.confirmed &&
            this.item?.kind !== 'live' &&
            this.resumeAudio.settle(this.video, !!this.positionRestore.pending)
        )
            tvLog().info(
                'player',
                'Restored the previously selected native audio track after resume.'
            );
    }
    stop() {
        this.persist();
        this.positionRestore.cancel();
        this.item = undefined;
        this.formats.reset();
        this.saveScope = undefined;
        this.confirmed = false;
        this.generation++;
        this.pause();
        this.resumeAudio.reset();
        this.sourceSession.clear();
        this.video.load();
    }
    resume() {
        if (this.item && this.item.kind !== 'live')
            this.resumeAudio.arm(this.video);
        if (this.positionRestore.pending?.failed)
            this.positionRestore.start(this.positionRestore.pending.target);
        void this.requestNativePlay(this.generation, true);
    }
    /** Retire pending native play attempts without stopping the current stream. */
    cancelPendingStart() {
        this.resumeAudio.cancel();
        this.playIntent++;
        this.wantsPlayback = false;
        this.sourceSession.cancelPendingAttach();
        this.cancelStallWatch();
    }
    pause() {
        if (this.item && this.item.kind !== 'live')
            this.resumeAudio.remember(this.video);
        this.cancelPendingStart();
        this.video.pause();
    }
    toggle() {
        if (this.video.paused) this.resume();
        else this.pause();
    }
    seek(delta: number) {
        this.seekTo(this.video.currentTime + delta);
    }
    seekTo(seconds: number) {
        if (
            !this.item ||
            this.item.kind === 'live' ||
            !Number.isFinite(seconds)
        )
            return;
        const target = Math.max(
            0,
            Number.isFinite(this.video.duration) && this.video.duration > 0
                ? Math.min(this.video.duration, seconds)
                : seconds
        );
        if (target > 0) {
            this.positionRestore.start(target);
            this.positionRestore.tryRestore();
        } else {
            try {
                this.video.currentTime = 0;
                this.completed = false;
                this.positionRestore.cancel();
            } catch {
                this.failure(
                    'This stream is not ready to seek. Try again after playback starts.'
                );
            }
        }
        this.changed();
    }
    dispose() {
        this.stop();
        clearInterval(this.timer);
        Object.keys(this.handlers).forEach((name) =>
            this.video.removeEventListener(name, this.handlers[name])
        );
        document.removeEventListener('visibilitychange', this.visibility);
        window.removeEventListener('pagehide', this.visibility);
    }
}
