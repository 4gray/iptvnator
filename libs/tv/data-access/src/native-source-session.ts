import {
    clearNativeSource,
    mediaType,
    setNativeSource,
} from './native-player-source';
import { TvMpegTsSession } from './tv-mpegts-session';
import { TvHlsSession } from './tv-hls-session';
import { tvLog } from './tv-log';

interface SourceEvents {
    nativeError: () => void;
    ownsPlayback: () => boolean;
    retryAlternative: () => boolean;
    failure: (message: string) => void;
    changed: () => void;
}

/** Own one source pipeline, including any delayed optional decoder attach.
 * The player remains responsible only for playback intent and checkpointing. */
export class NativeSourceSession {
    private revision = 0;
    private triedTs = false;
    private active = false;
    private attachingTs = false;
    private triedHls = false;
    private attachingHls = false;
    private readonly hls = new TvHlsSession();
    get pendingMediaAttach() {
        return this.attachingTs || this.attachingHls;
    }
    get activeHls() {
        return this.hls.active;
    }
    private pending?: { url: string; allowNative: boolean };

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly events: SourceEvents,
        private readonly ts = new TvMpegTsSession()
    ) {}

    clear() {
        this.active = false;
        this.pending = undefined;
        this.attachingTs = false;
        this.revision++;
        this.triedTs = false;
        this.triedHls = false;
        this.attachingHls = true;
        this.hls.stop();
        this.attachingHls = false;
        this.ts.stop();
        clearNativeSource(this.video);
    }

    activate() {
        this.active = true;
    }

    cancelPendingAttach() {
        this.active = false;
        this.attachingTs = false;
        this.ts.cancelPendingAttach();
        if (this.attachingHls) {
            this.revision++;
            this.hls.stop();
            this.attachingHls = false;
        } else this.hls.cancelPendingAttach();
    }

    load(url: string, live: boolean): boolean | Promise<boolean> {
        this.activate();
        const revision = ++this.revision;
        this.pending = undefined;
        if (this.canUseTs(url, live) && !this.video.canPlayType('video/mp2t')) {
            return this.startTs(url, revision, true);
        }
        return this.loadNative(url);
    }
    private loadNative(url: string) {
        const revision = this.revision;
        setNativeSource(this.video, url, () => {
            if (this.owns(revision)) this.events.nativeError();
        });
        this.video.load();
        return true;
    }
    retryTs(url: string | undefined, live: boolean, prepare: () => () => void) {
        if (!url || !this.canRetryTs(url, live)) return false;
        tvLog().info(
            'player',
            'Retrying the exact raw MPEG-TS source using local MSE'
        );
        const revision = ++this.revision;
        const play = prepare();
        this.activate();
        this.attachingTs = true;
        clearNativeSource(this.video);
        // Retire the native media download before opening the same URL via MSE.
        this.video.load();
        this.attachAndPlay(url, revision, false, play);
        return true;
    }

    /** A repeated Play joins the current attach. Only an explicit resume
     * after cancellation may start a fresh attach for this same source. */
    resumePending(play: () => void, prepareOwnership: () => void) {
        if (!this.pending) return false;
        if (!this.active) {
            const { url, allowNative } = this.pending;
            prepareOwnership();
            this.activate();
            this.attachAndPlay(url, ++this.revision, allowNative, play);
        }
        return true;
    }

    private attachAndPlay(
        url: string,
        revision: number,
        allowNative: boolean,
        play: () => void
    ) {
        void this.startTs(url, revision, allowNative).then((ready) => {
            if (!this.owns(revision)) return;
            if (ready) play();
            this.events.changed();
        });
    }

    canRetryHls(url: string | undefined, advertised: boolean) {
        return (
            !!url &&
            advertised &&
            !this.triedHls &&
            mediaType(url) === 'm3u8' &&
            typeof MediaSource !== 'undefined'
        );
    }

    retryHls(
        url: string | undefined,
        advertised: boolean,
        prepare: () => { play: () => void; owns: () => boolean }
    ) {
        if (!url || !this.canRetryHls(url, advertised)) return false;
        this.triedHls = true;
        tvLog().info(
            'player',
            'Retrying the exact advertised HLS source using local MSE'
        );
        const revision = ++this.revision;
        const intent = prepare();
        this.attachingHls = true;
        clearNativeSource(this.video);
        this.video.load();
        const failed = () => {
            if (revision !== this.revision) return;
            this.attachingHls = true;
            this.hls.stop();
            this.attachingHls = false;
            if (!intent.owns()) return;
            if (!this.events.retryAlternative())
                this.events.failure(
                    'HLS fallback failed: codec or media access is unsupported.'
                );
            this.events.changed();
        };
        void this.hls
            .start(
                this.video,
                url,
                failed,
                () => revision === this.revision && intent.owns()
            )
            .then((result) => {
                if (revision !== this.revision) return;
                this.attachingHls = false;
                if (result === 'retired' || !intent.owns()) return;
                if (result === 'started') intent.play();
                else failed();
                this.events.changed();
            });
        return true;
    }
    canRetryTs(url: string | undefined, live: boolean) {
        return !!url && !this.triedTs && this.canUseTs(url, live);
    }

    supportsEarlyRetry() {
        const revision = this.revision;
        return this.ts.canStart(() => this.owns(revision));
    }

    private owns(revision: number) {
        return (
            this.active &&
            revision === this.revision &&
            this.events.ownsPlayback()
        );
    }

    private canUseTs(url: string, live: boolean) {
        return (
            live &&
            mediaType(url) === 'ts' &&
            typeof MediaSource !== 'undefined'
        );
    }

    private async startTs(url: string, revision: number, allowNative: boolean) {
        this.pending = { url, allowNative };
        this.triedTs = true;
        this.attachingTs = true;
        const owns = () => this.owns(revision);
        const result = await this.ts.start(
            this.video,
            url,
            () => {
                if (!owns()) return;
                if (this.events.retryAlternative()) return;
                this.ts.stop();
                this.events.failure(
                    'MPEG-TS playback failed: codec or media access is unsupported.'
                );
            },
            owns
        );
        if (revision === this.revision) this.attachingTs = false;
        if (!owns() || result === 'retired') return false;
        this.pending = undefined;
        if (result === 'native') {
            if (allowNative) return this.loadNative(url);
            if (!this.events.retryAlternative())
                this.events.failure(
                    'MPEG-TS playback is not supported by this device.'
                );
        }
        if (result === 'failed')
            this.events.failure('The MPEG-TS media pipeline could not start.');
        return result === 'started';
    }
}
