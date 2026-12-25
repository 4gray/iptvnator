import type mpegts from 'mpegts.js';
import { mediaType } from './native-player-source';

type EngineModule = typeof mpegts;
type EngineLoader = () => Promise<EngineModule>;

let enginePromise: Promise<EngineModule> | undefined;

/** Packaged file:// TV apps load a classic local script, not a remote URL or
 * module request. No initial catalogue startup needs this decoder. */
function browserLoader(): Promise<EngineModule> {
    if (enginePromise) return enginePromise;
    enginePromise = new Promise<EngineModule>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './engines/mpegts.js';
        let settled = false;
        const timer = setTimeout(() => fail(), 5000);
        const finish = () => {
            if (settled) return false;
            settled = true;
            clearTimeout(timer);
            script.remove();
            return true;
        };
        const fail = () => {
            if (!finish()) return;
            enginePromise = undefined;
            reject(new Error('Local MPEG-TS decoder unavailable'));
        };
        script.onerror = fail;
        script.onload = () => {
            const engine = (window as Window & { mpegts?: EngineModule })
                .mpegts;
            if (!engine || typeof engine.createPlayer !== 'function') fail();
            else if (finish()) resolve(engine);
        };
        document.head.appendChild(script);
    });
    return enginePromise;
}
/** Raw live TS is not an HLS playlist. Transmux only the exact resolved URL,
 *  within the browser's normal CORS/HTTPS rules; never relay or invent variants. */
export class TvMpegTsSession {
    private engine?: mpegts.Player;
    private epoch = 0;
    constructor(
        private readonly loader: EngineLoader = browserLoader,
        private readonly available = () =>
            typeof MediaSource !== 'undefined' &&
            typeof MediaSource.isTypeSupported === 'function'
    ) {}
    async start(
        video: HTMLVideoElement,
        url: string,
        error: () => void
    ): Promise<'started' | 'native' | 'retired' | 'failed'> {
        this.stop();
        const epoch = this.epoch;
        if (mediaType(url) !== 'ts' || !this.available()) return 'native';
        let library: EngineModule;
        try {
            library = await this.loader();
            if (epoch !== this.epoch) return 'retired';
            if (!library.getFeatureList().mseLivePlayback) return 'native';
        } catch {
            return epoch === this.epoch ? 'native' : 'retired';
        }
        try {
            // The library may log URLs; TV diagnostics must never print them.
            library.LoggingControl.enableAll = false;
            const engine = library.createPlayer(
                {
                    type: 'mpegts',
                    isLive: true,
                    url,
                    cors: true,
                    withCredentials: false,
                },
                {
                    enableWorker: false,
                    enableStashBuffer: false,
                    autoCleanupSourceBuffer: true,
                    autoCleanupMaxBackwardDuration: 30,
                    autoCleanupMinBackwardDuration: 10,
                }
            );
            this.engine = engine;
            engine.on(library.Events.ERROR, () => {
                if (epoch === this.epoch && this.engine === engine) error();
            });
            engine.attachMediaElement(video);
            engine.load();
            return epoch === this.epoch ? 'started' : 'retired';
        } catch {
            if (epoch !== this.epoch) return 'retired';
            this.stop();
            return 'failed';
        }
    }
    cancelPendingAttach() {
        if (!this.engine) this.epoch++;
    }
    stop() {
        this.epoch++;
        const engine = this.engine;
        this.engine = undefined;
        if (!engine) return;
        // Some legacy implementations throw while detaching a rejected MSE
        // pipeline. Continue disposal of each remaining resource.
        for (const dispose of [
            () => engine.pause(),
            () => engine.unload(),
            () => engine.detachMediaElement(),
            () => engine.destroy(),
        ]) {
            try {
                dispose();
            } catch {
                // Do not retain an old engine or report provider-controlled text.
            }
        }
    }
}
