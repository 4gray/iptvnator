import { NativePlayerTransport } from './native-player-transport';
import { Media, Playback, Progress } from '@iptvnator/tv/util';
import { avplayForLive, startAvplayAt } from './avplay-video';
import { MediaTracks } from './media-tracks';
import { tvLog } from './tv-log';
import { NativeLiveStallWatch } from './native-live-stall';
import { NativePositionRestore } from './native-position-restore';
import { NativeSourceSession } from './native-source-session';
import { NativeVodStart } from './native-player-attempt';
import { NativeResumeAudio } from './native-media-tracks';
import {
    mediaType,
    LiveFormatSwitch,
    nativeSourcePlaying,
} from './native-player-source';
import {
    savePlaybackCheckpoint,
    type PlayerSaveScope,
} from './player-save-scope';

/** Owns the only native video element. History begins at `playing`, never at intent. */
export class NativePlayer extends NativePlayerTransport {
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
    protected confirmed = false;
    private completed = false;
    /** When the current item was opened, until it plays. */
    protected opened = 0;
    private revision = 0;
    private timer?: ReturnType<typeof setInterval>;
    private readonly positionRestore: NativePositionRestore;
    protected generation = 0;
    protected formats = new LiveFormatSwitch();
    protected sourceSession: NativeSourceSession;
    protected stall = new NativeLiveStallWatch();
    protected vodStart = new NativeVodStart();
    private resumeAudio = new NativeResumeAudio();
    private confirmedPlayIntent?: number;

    protected playIntent = 0;
    protected activePlayIntent?: number;
    private handlers: Record<string, () => void>;
    /** Tracks the TV's own media service lists. Empty outside LG webOS. */
    readonly tracks: MediaTracks;
    constructor(
        readonly video: HTMLVideoElement,
        private save: (progress: Progress) => Promise<void>,
        protected failure: (message: string) => void,
        protected changed: () => void,
        private saveFailure: (
            message: string,
            retry: () => Promise<void>,
            progress: Progress
        ) => void = failure,
        private onPlaying: (item: Media) => void = () => undefined
    ) {
        super();
        this.tracks = new MediaTracks(video, () => this.changed());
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
                if (
                    !this.ownsPlayback() ||
                    !this.item ||
                    !nativeSourcePlaying(this.video)
                )
                    return;
                this.vodStart.end();
                this.confirmed = true;
                this.confirmedPlayIntent = this.activePlayIntent;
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
            error: () => this.handleNativeError(),
            timeupdate: () => {
                this.positionRestore.tryRestore(true);
                this.recoverResumeAudio();
                this.changed();
            },
        };
        this.sourceSession = new NativeSourceSession(video, {
            nativeError: () => this.handleNativeError(true),
            leaving: () => this.tracks.retire(),
            ownsPlayback: () => this.ownsPlayback(),
            retryAlternative: () => this.retryLiveFormat(),
            failure: (message) => {
                this.cancelPendingStart();
                this.formats.finish();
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
    private ownsPlayback() {
        return !!this.item && this.activePlayIntent === this.playIntent;
    }
    protected handleNativeError(sourceRejected = false) {
        // Native teardown can emit a late error while local MSE attaches.
        if (this.sourceSession.pendingMediaAttach || !this.ownsPlayback())
            return;
        const media = this.video.error;
        if (this.recoverMediaError(media)) return;
        if (this.formats.switching && !media && !sourceRejected) return;
        this.cancelPendingStart();
        tvLog().error(
            'player',
            `Playback error${media ? ` ${media.code}` : ''}`
        );
        this.failure(
            'This stream could not be played. Check codec, network and provider media headers. The API backend does not relay video.'
        );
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
        this.activePlayIntent = intent;
        avplayForLive(this.video, item.kind === 'live');
        const loaded = this.sourceSession.load(
            playback.url,
            item.kind === 'live'
        );
        if (this.positionRestore.pending) startAvplayAt(this.video, resume);
        if (
            (typeof loaded === 'boolean' ? loaded : await loaded) &&
            intent === this.playIntent &&
            intent === this.activePlayIntent
        )
            await this.requestNativePlay(generation, false);
        this.changed();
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
    rememberAudioChoice() {
        if (this.item && this.item.kind !== 'live')
            this.resumeAudio.remember(this.video, true);
    }
    private recoverResumeAudio() {
        // Checkpoint confirmation survives a pause. Audio recovery must wait
        // for the new playing event, even if a queued timeupdate arrives first.
        if (
            this.ownsPlayback() &&
            this.activePlayIntent !== undefined &&
            this.confirmedPlayIntent === this.activePlayIntent &&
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
        // A running video need not emit a second playing event for MediaPlay.
        if (this.hasConfirmedPlayback) return;
        if (
            this.sourceSession.resumePending(
                () => {
                    void this.requestNativePlay(this.generation, true);
                },
                () => {
                    this.activePlayIntent = this.playIntent;
                }
            )
        )
            return;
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
        this.activePlayIntent = undefined;
        this.formats.finish();
        this.sourceSession.cancelPendingAttach();
        this.cancelStallWatch();
    }
    pause() {
        if (this.item && this.item.kind !== 'live')
            this.resumeAudio.remember(this.video);
        this.cancelPendingStart();
        this.formats.finish();
        this.video.pause();
    }
    toggle() {
        if (this.video.paused) this.resume();
        else this.pause();
    }
    /** Where an accepted seek is heading until the TV confirms it. */
    get pendingSeekTarget(): number | undefined {
        const pending = this.positionRestore.pending;
        return pending && !pending.failed ? pending.target : undefined;
    }
    seek(delta: number) {
        // Quick repeats add up instead of restarting from the old position.
        this.seekTo((this.pendingSeekTarget ?? this.video.currentTime) + delta);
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
        this.tracks.dispose();
        clearInterval(this.timer);
        Object.keys(this.handlers).forEach((name) =>
            this.video.removeEventListener(name, this.handlers[name])
        );
        document.removeEventListener('visibilitychange', this.visibility);
        window.removeEventListener('pagehide', this.visibility);
    }
}
