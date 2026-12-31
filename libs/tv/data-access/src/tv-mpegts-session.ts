import type mpegts from 'mpegts.js';
import { mediaType } from './native-player-source';
import { tvLog } from './tv-log';

type EngineModule = typeof mpegts;
type EngineLoader = () => Promise<EngineModule>;

let enginePromise: Promise<EngineModule> | undefined;

const errorTypes = ['NetworkError', 'MediaError', 'OtherError'];
const errorDetails = [
    'Exception',
    'HttpStatusCodeInvalid',
    'ConnectingTimeout',
    'UnrecoverableEarlyEof',
    'MediaMSEError',
    'FormatError',
    'FormatUnsupported',
    'CodecUnsupported',
];

/** Only fixed engine categories and an actual HTTP-status detail reach the log.
 * The library's info.msg may contain a URL; never serialize it. */
export function mpegTsErrorDiagnostic(
    type: unknown,
    detail: unknown,
    info: unknown
) {
    const safeType =
        typeof type === 'string' && errorTypes.includes(type)
            ? type
            : 'Unknown';
    const safeDetail =
        typeof detail === 'string' && errorDetails.includes(detail)
            ? detail
            : 'Unknown';
    const code =
        safeType === 'NetworkError' &&
        safeDetail === 'HttpStatusCodeInvalid' &&
        info &&
        typeof info === 'object'
            ? (info as { code?: unknown }).code
            : undefined;
    const status =
        typeof code === 'number' &&
        Number.isInteger(code) &&
        code >= 100 &&
        code <= 599
            ? `, HTTP ${code}`
            : '';
    return `MPEG-TS engine error (${safeType}/${safeDetail}${status})`;
}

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
            typeof MediaSource.isTypeSupported === 'function',
        private readonly report = (message: string) =>
            tvLog().warn('player', message)
    ) {}
    private async liveEngine(owns: () => boolean) {
        if (!this.available()) return;
        try {
            const library = await this.loader();
            if (owns() && library.getFeatureList().mseLivePlayback)
                return library;
        } catch {
            // Script loading and live stream capability checks may both fail.
        }
    }
    async canStart(owns: () => boolean) {
        return !!(await this.liveEngine(owns));
    }
    async start(
        video: HTMLVideoElement,
        url: string,
        error: () => void,
        owns: () => boolean = () => true
    ): Promise<'started' | 'native' | 'retired' | 'failed'> {
        this.stop();
        const epoch = this.epoch;
        if (mediaType(url) !== 'ts') return 'native';
        const current = () => epoch === this.epoch && owns();
        const library = await this.liveEngine(current);
        if (!current()) return 'retired';
        if (!library) return 'native';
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
            let reported = false;
            engine.on(
                library.Events.ERROR,
                (type: unknown, detail: unknown, info: unknown) => {
                    if (
                        epoch !== this.epoch ||
                        this.engine !== engine ||
                        !owns()
                    )
                        return;
                    if (!reported) {
                        reported = true;
                        this.report(mpegTsErrorDiagnostic(type, detail, info));
                    }
                    error();
                }
            );
            engine.attachMediaElement(video);
            engine.load();
            return epoch === this.epoch && owns() ? 'started' : 'retired';
        } catch {
            if (epoch !== this.epoch || !owns()) return 'retired';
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
