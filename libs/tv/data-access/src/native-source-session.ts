import {
    clearNativeSource,
    mediaType,
    setNativeSource,
} from './native-player-source';
import { TvMpegTsSession } from './tv-mpegts-session';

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
    private active = false;
    private pending?: { url: string; allowNative: boolean };

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly events: SourceEvents,
        private readonly ts = new TvMpegTsSession()
    ) {}

    clear() {
        this.active = false;
        this.pending = undefined;
        this.revision++;
        this.triedTs = false;
        this.ts.stop();
        clearNativeSource(this.video);
    }

    activate() {
        this.active = true;
    }

    cancelPendingAttach() {
        this.active = false;
        this.ts.cancelPendingAttach();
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
        setNativeSource(this.video, url, this.events.nativeError);
        this.video.load();
        return true;
    }
    retryTs(url: string | undefined, live: boolean, prepare: () => () => void) {
        if (!url || this.triedTs || !this.canUseTs(url, live)) return false;
        const revision = ++this.revision;
        const play = prepare();
        this.activate();
        clearNativeSource(this.video);
        this.attachAndPlay(url, revision, false, play);
        return true;
    }

    /** A repeated Play joins the current attach. Only an explicit resume
     * after cancellation may start a fresh attach for this same source. */
    resumePending(play: () => void) {
        if (!this.pending) return false;
        if (!this.active) {
            const { url, allowNative } = this.pending;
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
            if (!this.active || revision !== this.revision) return;
            if (ready) play();
            this.events.changed();
        });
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
        const result = await this.ts.start(this.video, url, () => {
            if (!this.active || revision !== this.revision) return;
            if (this.events.retryAlternative()) return;
            this.ts.stop();
            this.events.failure(
                'MPEG-TS playback failed: codec or media access is unsupported.'
            );
        });
        if (!this.active || revision !== this.revision || result === 'retired')
            return false;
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
