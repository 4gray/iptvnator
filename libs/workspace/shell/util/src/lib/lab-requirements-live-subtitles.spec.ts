import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import {
    DEFAULT_LABS_SETTINGS,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { LAB_REQUIREMENT_CHECKS } from './lab-requirements';

type Globals = Record<string, unknown>;
const scope = globalThis as unknown as Globals;
const BROWSER_PARTS = ['MediaSource', 'AudioDecoder', 'WebSocket'] as const;

/** A WebSocket whose engine answers, or not, as the spec says. */
class ProbeSocket {
    static answer: 'hello' | 'refuse' = 'refuse';
    static urls: string[] = [];
    private readonly handlers = new Map<string, (event: unknown) => void>();

    constructor(url: string) {
        ProbeSocket.urls.push(url);
        setTimeout(() => {
            if (ProbeSocket.answer === 'hello') {
                this.handlers.get('message')?.({
                    data: '{"type":"hello","protocol":1,"engine":"Stand-in"}',
                });
            } else {
                this.handlers.get('error')?.({});
            }
        }, 1);
    }

    addEventListener(type: string, handler: (event: unknown) => void): void {
        this.handlers.set(type, handler);
    }

    close(): void {
        // Nothing to release.
    }
}

function read(id: string, player?: string) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            {
                provide: SettingsStore,
                useValue: {
                    player: signal(player),
                    resolvedLabs: signal({
                        ...DEFAULT_LABS_SETTINGS,
                        liveSubtitlesOptions: {
                            ...DEFAULT_LABS_SETTINGS.liveSubtitlesOptions,
                            engineUrl: 'ws://127.0.0.1:9911',
                        },
                    }),
                },
            },
        ],
    });
    return TestBed.runInInjectionContext(() => LAB_REQUIREMENT_CHECKS[id]());
}

describe('requirements of the Live subtitles lab', () => {
    const saved: Globals = {};

    beforeEach(() => {
        for (const part of BROWSER_PARTS) {
            saved[part] = scope[part];
        }
        ProbeSocket.urls = [];
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        for (const part of BROWSER_PARTS) {
            scope[part] = saved[part];
        }
        jest.useRealTimers();
    });

    it('needs Media Source, WebCodecs audio and WebSocket', () => {
        for (const part of BROWSER_PARTS) {
            scope[part] = class {};
        }
        expect(read('live-subtitles-runtime')()).toBe('ok');
        scope['AudioDecoder'] = undefined;
        expect(read('live-subtitles-runtime')()).toBe('unavailable');
    });

    it('is ready with a web player and missing where the sound cannot be read', () => {
        expect(read('live-subtitles-player')()).toBe('ok');
        for (const player of [
            VideoPlayer.VideoJs,
            VideoPlayer.Html5Player,
            VideoPlayer.ArtPlayer,
        ]) {
            expect(read('live-subtitles-player', player)()).toBe('ok');
        }
        for (const player of [
            VideoPlayer.EmbeddedMpv,
            VideoPlayer.MPV,
            VideoPlayer.VLC,
        ]) {
            expect(read('live-subtitles-player', player)()).toBe('missing');
        }
    });

    it('is ready with Embedded MPV once its engine reads sound ahead', async () => {
        const before = window.electron;
        const support = { capabilities: { audioAhead: true } };
        window.electron = {
            getEmbeddedMpvSupport: () => Promise.resolve(support),
        } as unknown as typeof window.electron;
        try {
            const mpv = read('live-subtitles-player', VideoPlayer.EmbeddedMpv);
            const external = read('live-subtitles-player', VideoPlayer.MPV);
            await Promise.resolve();
            await Promise.resolve();
            expect(mpv()).toBe('ok');
            expect(external()).toBe('missing');
        } finally {
            window.electron = before;
        }
    });

    it('asks the saved address for an engine and keeps asking', async () => {
        jest.useFakeTimers();
        scope['WebSocket'] = ProbeSocket;
        ProbeSocket.answer = 'refuse';
        const status = read('live-subtitles-engine');
        expect(status()).toBe('missing');
        await jest.advanceTimersByTimeAsync(10);
        expect(status()).toBe('missing');
        expect(ProbeSocket.urls).toEqual(['ws://127.0.0.1:9911']);

        // The engine is started while the list is on screen.
        ProbeSocket.answer = 'hello';
        await jest.advanceTimersByTimeAsync(5100);
        expect(status()).toBe('ok');

        ProbeSocket.answer = 'refuse';
        await jest.advanceTimersByTimeAsync(5100);
        expect(status()).toBe('missing');

        // Leaving the page ends the polling.
        const asked = ProbeSocket.urls.length;
        TestBed.resetTestingModule();
        await jest.advanceTimersByTimeAsync(11000);
        expect(ProbeSocket.urls).toHaveLength(asked);
    });
});
