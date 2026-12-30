import type Hls from 'hls.js';
import type { HlsConfig } from 'hls.js';
import { mediaType } from './native-player-source';
import { tvLog } from './tv-log';

type EngineModule = typeof Hls;
type StartResult = 'started' | 'native' | 'retired' | 'failed';
type EngineLoader = () => Promise<EngineModule>;
let enginePromise: Promise<EngineModule> | undefined;

const errorTypes = [
    'networkError',
    'mediaError',
    'muxError',
    'keySystemError',
    'otherError',
];
const errorDetails = [
    'manifestLoadError',
    'manifestLoadTimeOut',
    'manifestParsingError',
    'manifestIncompatibleCodecsError',
    'levelLoadError',
    'levelLoadTimeOut',
    'levelParsingError',
    'fragLoadError',
    'fragLoadTimeOut',
    'fragParsingError',
    'bufferAddCodecError',
    'bufferAppendError',
    'bufferAppendingError',
    'bufferStalledError',
    'keyLoadError',
    'keyLoadTimeOut',
];

/** Only bounded engine categories and validated HTTP statuses; never URLs. */
export function hlsErrorDiagnostic(data: unknown) {
    const error = data as {
        type?: unknown;
        details?: unknown;
        response?: { code?: unknown };
    } | null;
    const type =
        typeof error?.type === 'string' && errorTypes.includes(error.type)
            ? error.type
            : 'Unknown';
    const detail =
        typeof error?.details === 'string' &&
        errorDetails.includes(error.details)
            ? error.details
            : 'Unknown';
    const code = error?.response?.code;
    const status =
        type === 'networkError' &&
        typeof code === 'number' &&
        Number.isInteger(code) &&
        code >= 100 &&
        code <= 599
            ? `, HTTP ${code}`
            : '';
    return `HLS engine error (${type}/${detail}${status})`;
}

function browserLoader(): Promise<EngineModule> {
    if (enginePromise) return enginePromise;
    enginePromise = new Promise<EngineModule>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './engines/hls.js';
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
            reject(new Error('Local HLS decoder unavailable'));
        };
        script.onerror = fail;
        script.onload = () => {
            const engine = (window as Window & { Hls?: EngineModule }).Hls;
            if (!engine || typeof engine.isSupported !== 'function') fail();
            else if (finish()) resolve(engine);
        };
        document.head.appendChild(script);
    });
    return enginePromise;
}

const loadPolicy = () => ({
    default: {
        maxTimeToFirstByteMs: 5000,
        maxLoadTimeMs: 8000,
        timeoutRetry: null,
        errorRetry: null,
    },
});
const config = (): Partial<HlsConfig> => ({
    debug: false,
    enableWorker: false,
    progressive: false,
    lowLatencyMode: false,
    backBufferLength: 10,
    maxBufferLength: 15,
    maxMaxBufferLength: 20,
    maxBufferSize: 8_000_000,
    enableSoftwareAES: false,
    emeEnabled: false,
    enableInterstitialPlayback: false,
    manifestLoadPolicy: loadPolicy(),
    playlistLoadPolicy: loadPolicy(),
    fragLoadPolicy: loadPolicy(),
    keyLoadPolicy: loadPolicy(),
    xhrSetup: (xhr) => {
        xhr.withCredentials = false;
    },
});

/** Local HLS.js light: same exact advertised playlist, native browser CORS,
 * no credentials or relay. Only a native playback failure or stall is eligible.
 * The light decoder omits alternate audio/subtitles, HEVC/AC3 TS and DRM. */
export class TvHlsSession {
    private engine?: Hls;
    private epoch = 0;
    private ready = false;
    private pending?: (result: StartResult) => void;
    get active() {
        return !!this.engine;
    }

    constructor(
        private readonly loader: EngineLoader = browserLoader,
        private readonly available = () =>
            typeof MediaSource !== 'undefined' &&
            typeof MediaSource.isTypeSupported === 'function',
        private readonly report = (message: string) =>
            tvLog().warn('player', message)
    ) {}

    private async supportedEngine(owns: () => boolean) {
        if (!this.available()) return;
        try {
            const library = await this.loader();
            if (owns() && library.isSupported()) return library;
        } catch {
            // Either script loading or the device capability check can fail.
        }
    }

    async canStart(owns: () => boolean) {
        return !!(await this.supportedEngine(owns));
    }

    async start(
        video: HTMLVideoElement,
        url: string,
        error: () => void,
        ownsPlayback: () => boolean = () => true
    ): Promise<StartResult> {
        if (!ownsPlayback()) return 'retired';
        this.stop();
        const epoch = this.epoch;
        if (mediaType(url) !== 'm3u8') return 'native';
        const current = () => epoch === this.epoch && ownsPlayback();
        const library = await this.supportedEngine(current);
        if (!current()) return 'retired';
        if (!library) return 'native';
        return new Promise((resolve) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (result: StartResult) => {
                if (this.pending !== finish) return;
                this.pending = undefined;
                clearTimeout(timer);
                resolve(result);
            };
            this.pending = finish;
            try {
                const engine = new library(config());
                this.engine = engine;
                const owns = () =>
                    epoch === this.epoch &&
                    this.engine === engine &&
                    ownsPlayback();
                let failed = false;
                const fail = (message: string) => {
                    if (
                        epoch !== this.epoch ||
                        this.engine !== engine ||
                        failed
                    )
                        return;
                    if (!owns()) {
                        if (!this.ready) this.stop();
                        return;
                    }
                    failed = true;
                    this.report(message);
                    if (this.ready) error();
                    else {
                        finish('failed');
                        this.stop();
                    }
                };
                engine.on(library.Events.ERROR, (_, data) => {
                    if (data.fatal) fail(hlsErrorDiagnostic(data));
                });
                engine.on(library.Events.MANIFEST_PARSED, () => {
                    if (!owns() || failed) {
                        if (
                            epoch === this.epoch &&
                            this.engine === engine &&
                            !ownsPlayback()
                        )
                            this.stop();
                        return;
                    }
                    this.ready = true;
                    finish('started');
                });
                timer = setTimeout(
                    () => fail('Local HLS manifest startup timed out'),
                    10000
                );
                engine.attachMedia(video);
                engine.loadSource(url);
            } catch {
                if (epoch !== this.epoch) return finish('retired');
                finish('failed');
                this.stop();
            }
        });
    }

    cancelPendingAttach() {
        if (!this.ready) this.stop();
    }

    stop() {
        this.epoch++;
        this.ready = false;
        this.pending?.('retired');
        const engine = this.engine;
        this.engine = undefined;
        if (!engine) return;
        for (const dispose of [
            () => engine.stopLoad(),
            () => engine.detachMedia(),
            () => engine.destroy(),
        ]) {
            try {
                dispose();
            } catch {
                /* continue retiring the old pipeline */
            }
        }
    }
}
