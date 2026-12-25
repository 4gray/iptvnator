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
    retryAlternative: () => boolean;
    failure: (message: string) => void;
    changed: () => void;
}

/** Own one source pipeline, including any delayed optional decoder attach.
 * The player remains responsible only for playback intent and checkpointing. */
export class NativeSourceSession {
    private revision = 0;
    private triedTs = false;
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
    private readonly ts = new TvMpegTsSession();

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly events: SourceEvents
    ) {}

    clear() {
        this.revision++;
        this.triedTs = false;
        this.triedHls = false;
        this.attachingHls = true;
        this.hls.stop();
        this.attachingHls = false;
        this.attachingTs = false;
        this.ts.stop();
        clearNativeSource(this.video);
    }

    cancelPendingAttach() {
        this.ts.cancelPendingAttach();
        if (this.attachingHls) {
            this.revision++;
            this.hls.stop();
            this.attachingHls = false;
        } else this.hls.cancelPendingAttach();
    }

    load(url: string, live: boolean): boolean | Promise<boolean> {
        const revision = ++this.revision;
        if (this.canUseTs(url, live) && !this.video.canPlayType('video/mp2t')) {
            this.triedTs = true;
            return this.startTs(url, revision).then((result) => {
                if (result !== 'native') return result === 'started';
                if (revision !== this.revision) return false;
                return this.loadNative(url);
            });
        }
        return this.loadNative(url);
    }
    private loadNative(url: string) {
        setNativeSource(this.video, url, this.events.nativeError);
        this.video.load();
        return true;
    }
    retryTs(url: string | undefined, live: boolean, prepare: () => () => void) {
        if (!url || !this.canRetryTs(url, live)) return false;
        tvLog().info(
            'player',
            'Retrying the exact raw MPEG-TS source using local MSE'
        );
        this.triedTs = true;
        const revision = ++this.revision;
        const play = prepare();
        this.attachingTs = true;
        clearNativeSource(this.video);
        // Retire the native media download before opening the same URL via MSE.
        this.video.load();
        void this.startTs(url, revision).then((result) => {
            if (revision !== this.revision || result === 'retired') return;
            if (result === 'started') play();
            else if (result === 'native' && !this.events.retryAlternative())
                this.events.failure(
                    'MPEG-TS playback is not supported by this device.'
                );
            this.events.changed();
        });
        return true;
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
        void this.hls.start(this.video, url, failed).then((result) => {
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

    private canUseTs(url: string, live: boolean) {
        return (
            live &&
            mediaType(url) === 'ts' &&
            typeof MediaSource !== 'undefined'
        );
    }

    private async startTs(url: string, revision: number) {
        this.attachingTs = true;
        const result = await this.ts.start(this.video, url, () => {
            if (revision !== this.revision) return;
            if (this.events.retryAlternative()) return;
            this.ts.stop();
            this.events.failure(
                'MPEG-TS playback failed: codec or media access is unsupported.'
            );
        });
        if (revision === this.revision) this.attachingTs = false;
        if (revision !== this.revision || result === 'retired')
            return 'retired';
        if (result === 'failed')
            this.events.failure('The MPEG-TS media pipeline could not start.');
        return result;
    }
}
