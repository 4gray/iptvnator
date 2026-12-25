import {
    Media,
    Playback,
    Progress,
    type LivePlaybackVariant,
} from '@iptvnator/tv/util';
import { tvLog } from './tv-log';
import { NativeLiveStall } from './native-live-stall';
import {
    mediaType,
    nativePlayErrorName,
    setNativeSource,
    clearNativeSource,
    LiveFormatSwitch,
    nativeSourcePlaying,
    restoreTarget,
    nativeSeekable,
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
        return !!this.restore && !this.restore.failed;
    }
    private saveScope?: PlayerSaveScope;
    private confirmed = false;
    private completed = false;
    /** When the current item was opened, until it plays. */
    private opened = 0;
    private revision = 0;
    private timer?: ReturnType<typeof setInterval>;
    private restore?: {
        target: number;
        deadline: number;
        lastAttempt: number;
        attempted: boolean;
        failed: boolean;
    };
    private restoreTimer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private formats = new LiveFormatSwitch();
    private stall = new NativeLiveStall();
    private stallTimer?: ReturnType<typeof setInterval>;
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

    private playIntent = 0;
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
        this.handlers = {
            playing: () => {
                if (!this.item || !nativeSourcePlaying(this.video)) return;
                this.confirmed = true;
                if (this.opened) {
                    tvLog().info(
                        'player',
                        `Playing after ${((Date.now() - this.opened) / 1000).toFixed(1)} s`
                    );
                    this.opened = 0;
                }
                this.onPlaying(this.item);
                this.tryRestore(true);
                this.persist();
                this.changed();
            },
            loadedmetadata: () => this.tryRestore(),
            durationchange: () => this.tryRestore(),
            canplay: () => this.tryRestore(),
            progress: () => this.tryRestore(),
            seeked: () => {
                this.tryRestore(true);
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
                    this.cancelRestore();
                }
                this.persist();
                this.changed();
            },
            error: () => {
                if (!this.item) return;
                const media = this.video.error;
                if (
                    ((!media && !this.confirmed) ||
                        media?.code === 3 ||
                        media?.code === 4) &&
                    this.retryLiveFormat()
                )
                    return;
                if (this.formats.switching && !media) return;
                this.cancelStallWatch();
                tvLog().error(
                    'player',
                    `Playback error${media ? ` ${media.code}` : ''}`
                );
                this.failure(
                    'This stream could not be played. Check codec, network and provider media headers. The API backend does not relay video.'
                );
            },
            timeupdate: () => {
                this.tryRestore(true);
                this.changed();
            },
        };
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
            this.startRestore(resume);
        this.confirmed = false;
        setNativeSource(this.video, playback.url, this.handlers.error);
        this.video.load();
        await this.requestNativePlay(generation, false);
        this.changed();
    }

    private async requestNativePlay(generation: number, resuming: boolean) {
        if (!this.item) return;
        const intent = ++this.playIntent;
        this.watchLiveStall(generation, intent);
        const owns = () =>
            generation === this.generation && intent === this.playIntent;
        const attempt = async () => {
            try {
                await this.video.play();
                return undefined;
            } catch (error) {
                return nativePlayErrorName(error);
            }
        };
        let reason = await attempt();
        if (!reason || !owns()) return;
        // Older webOS can interrupt the first native play while loading
        // media that subsequently becomes playable. Retry the loaded
        // source once without resetting the resume position or reloading.
        if (reason === 'AbortError') {
            const deadline = Date.now() + 6000;
            do {
                await new Promise<void>((resolve) => setTimeout(resolve, 250));
                if (!owns() || (this.confirmed && !this.video.paused)) return;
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
        if (reason && owns() && !(this.confirmed && !this.video.paused)) {
            this.cancelStallWatch();
            tvLog().warn('player', `Playback did not start (${reason})`);
            this.failure(
                resuming
                    ? 'Playback could not resume.'
                    : `Playback did not start (${reason}). Press Play to retry. This stream may need unsupported media headers or codecs.`
            );
        }
    }
    private cancelStallWatch() {
        clearInterval(this.stallTimer);
        this.stallTimer = undefined;
    }
    private watchLiveStall(generation: number, intent: number) {
        this.cancelStallWatch();
        if (this.item?.kind !== 'live') return;
        this.stall.reset(Date.now(), this.video);
        this.stallTimer = setInterval(() => {
            if (generation !== this.generation || intent !== this.playIntent)
                return;
            if (document.hidden) {
                this.stall.reset(Date.now(), this.video);
                return;
            }
            const observed = this.stall.motionObserved;
            const evidence = this.stall.hasFrameEvidence;
            const stalled = this.stall.sample(
                Date.now(),
                this.video,
                this.confirmed
            );
            if (
                observed !== this.stall.motionObserved ||
                evidence !== this.stall.hasFrameEvidence
            )
                this.changed();
            if (!stalled) return;
            this.cancelStallWatch();
            tvLog().warn('player', 'Live playback stalled (' + stalled + ')');
            if (this.retryLiveFormat()) return;
            this.confirmed = false;
            this.pause();
            this.failure(
                'Live playback stalled. Press Play to retry or select another available format.'
            );
            this.changed();
        }, 1000);
    }

    persist() {
        const item = this.item;
        if (!item || !this.confirmed || this.restore || this.video.seeking)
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
    stop() {
        this.persist();
        this.cancelRestore();
        this.item = undefined;
        this.formats.reset();
        this.saveScope = undefined;
        this.confirmed = false;
        this.generation++;
        this.pause();
        clearNativeSource(this.video);
        this.video.load();
    }
    resume() {
        if (this.restore?.failed) this.startRestore(this.restore.target);
        void this.requestNativePlay(this.generation, true);
    }
    /** Retire pending native play attempts without stopping the current stream. */
    cancelPendingStart() {
        this.playIntent++;
        this.cancelStallWatch();
    }
    pause() {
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
            this.startRestore(target);
            this.tryRestore();
        } else {
            try {
                this.video.currentTime = 0;
                this.completed = false;
                this.cancelRestore();
            } catch {
                this.failure(
                    'This stream is not ready to seek. Try again after playback starts.'
                );
            }
        }
        this.changed();
    }
    private cancelRestore() {
        clearInterval(this.restoreTimer);
        this.restoreTimer = undefined;
        this.restore = undefined;
    }
    private startRestore(target: number) {
        this.cancelRestore();
        this.restore = {
            target,
            deadline: Date.now() + 30000,
            lastAttempt: -Infinity,
            attempted: false,
            failed: false,
        };
        this.restoreTimer = setInterval(() => this.tryRestore(), 250);
    }
    private tryRestore(confirm = false) {
        const pending = this.restore;
        const v = this.video;
        if (!pending || pending.failed || !this.item) return;
        // A setter may be accepted before the native pipeline actually seeks.
        // Keep the old saved progress until a media event confirms the result.
        const target = restoreTarget(v, pending.target);
        if (
            confirm &&
            pending.attempted &&
            !v.seeking &&
            v.readyState >= 2 &&
            Math.abs(v.currentTime - target) <= Math.min(2, target / 4)
        ) {
            this.completed = false;
            this.cancelRestore();
            return;
        }
        if (Date.now() >= pending.deadline) {
            pending.failed = true;
            clearInterval(this.restoreTimer);
            this.pause();
            this.failure(
                'Could not restore the saved position. It is preserved. Retry playback or choose a position on the timeline.'
            );
            this.changed();
            return;
        }
        // webOS may report metadata long before it accepts a VOD seek.
        if (
            !this.confirmed ||
            v.readyState < 2 ||
            v.seeking ||
            Date.now() - pending.lastAttempt < 750
        )
            return;
        if (!nativeSeekable(v, target)) return;
        pending.lastAttempt = Date.now();
        try {
            v.currentTime = target;
            pending.attempted = true;
        } catch {
            // Readiness events and the bounded timer retry rejected early seeks.
        }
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
