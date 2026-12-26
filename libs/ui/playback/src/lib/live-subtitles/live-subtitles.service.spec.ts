import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { DEFAULT_LABS_SETTINGS } from '@iptvnator/shared/interfaces';
import {
    LiveSubtitlesService,
    liveSubtitlesSupported,
} from './live-subtitles.service';
import { FakeEngineSocket, FakeVideo } from './live-subtitles.spec-helpers';

describe('LiveSubtitlesService', () => {
    class FakeSourceBuffer {
        appendBuffer(): void {
            // Nothing is played here.
        }
    }
    class FakeMediaSource {
        addSourceBuffer(): FakeSourceBuffer {
            return new FakeSourceBuffer();
        }
    }
    const originalAdd = FakeMediaSource.prototype.addSourceBuffer;

    function setup(labOn: boolean, options = {}) {
        const labs = signal({
            ...DEFAULT_LABS_SETTINGS,
            liveSubtitles: labOn,
            liveSubtitlesOptions: {
                ...DEFAULT_LABS_SETTINGS.liveSubtitlesOptions,
                ...options,
            },
        });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        labs,
                        resolvedLabs: labs,
                        language: signal('de'),
                    },
                },
            ],
        });
        const service = TestBed.inject(LiveSubtitlesService);
        TestBed.tick();
        return { service, labs };
    }

    function stubBrowser() {
        vi.stubGlobal('MediaSource', FakeMediaSource);
        vi.stubGlobal('SourceBuffer', FakeSourceBuffer);
        vi.stubGlobal('AudioDecoder', class {});
        vi.stubGlobal('WebSocket', FakeEngineSocket.asWebSocket());
    }

    beforeEach(() => {
        FakeEngineSocket.instances = [];
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        vi.unstubAllGlobals();
        FakeMediaSource.prototype.addSourceBuffer = originalAdd;
    });

    it('needs Media Source, WebCodecs audio and WebSocket', () => {
        expect(
            liveSubtitlesSupported({
                MediaSource: class {},
                AudioDecoder: class {},
                WebSocket: class {},
            } as unknown as typeof globalThis)
        ).toBe(true);
        expect(
            liveSubtitlesSupported({
                MediaSource: class {},
                WebSocket: class {},
            } as unknown as typeof globalThis)
        ).toBe(false);
    });

    it('wraps nothing while the lab is off', () => {
        stubBrowser();
        const { service } = setup(false);
        expect(service.available()).toBe(false);
        expect(FakeMediaSource.prototype.addSourceBuffer).toBe(originalAdd);
    });

    it('listens to Media Source appends while the lab is on, and stops with it', () => {
        stubBrowser();
        const { service, labs } = setup(true);
        expect(service.available()).toBe(true);
        expect(FakeMediaSource.prototype.addSourceBuffer).not.toBe(originalAdd);

        labs.update((value) => ({ ...value, liveSubtitles: false }));
        TestBed.tick();
        expect(service.available()).toBe(false);
        expect(FakeMediaSource.prototype.addSourceBuffer).toBe(originalAdd);
    });

    it('is not offered where the browser lacks the parts', () => {
        vi.stubGlobal('AudioDecoder', undefined);
        expect(setup(true).service.available()).toBe(false);
    });

    it('starts a session with the saved options and the interface language', () => {
        stubBrowser();
        const { service } = setup(true, {
            engineUrl: 'ws://127.0.0.1:9911',
            sourceLanguage: 'tr',
        });
        const run = service.start(
            new FakeVideo().asVideo(),
            () => false,
            () => undefined
        );
        FakeEngineSocket.last.open();
        expect(FakeEngineSocket.last.url).toBe('ws://127.0.0.1:9911');
        expect(
            JSON.parse(FakeEngineSocket.last.sent[0] as string)
        ).toMatchObject({ sourceLanguage: 'tr', targetLanguage: 'de' });
        expect(
            JSON.parse(FakeEngineSocket.last.sent[0] as string)
        ).not.toHaveProperty('voice');
        run.stop();
        expect(FakeEngineSocket.last.closed).toBe(true);
    });

    it('asks the engine for the voice-over when the option is on', () => {
        stubBrowser();
        const { service } = setup(true, { voiceOver: true });
        const run = service.start(
            new FakeVideo().asVideo(),
            () => false,
            () => undefined
        );
        FakeEngineSocket.last.open();
        expect(
            JSON.parse(FakeEngineSocket.last.sent[0] as string)
        ).toMatchObject({ voice: true });
        run.stop();
    });

    it('remembers once, and only for a while, that a reload was for the subtitles', () => {
        vi.useFakeTimers();
        try {
            const { service } = setup(false);
            expect(service.takeKept()).toBe(false);

            service.keepAcrossReload();
            expect(service.takeKept()).toBe(true);
            expect(service.takeKept()).toBe(false);

            service.keepAcrossReload();
            vi.advanceTimersByTime(20_001);
            expect(service.takeKept()).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('names every status it can show', () => {
        const { service } = setup(false);
        expect(service.trackLabel()).toBe('LIVE_SUBTITLES.TRACK');
        expect(service.describe({ kind: 'running' })).toBeNull();
        expect(service.describe({ kind: 'connecting' })).toBe(
            'LIVE_SUBTITLES.CONNECTING'
        );
        expect(service.describe({ kind: 'waiting' })).toBe(
            'LIVE_SUBTITLES.CONNECTING'
        );
        expect(service.describe({ kind: 'holding', seconds: 3 })).toBe(
            'LIVE_SUBTITLES.HOLDING'
        );
        expect(service.describe({ kind: 'listening' })).toBe(
            'LIVE_SUBTITLES.LISTENING'
        );
        expect(service.describe({ kind: 'listening', late: true })).toBe(
            'LIVE_SUBTITLES.LISTENING_LATE'
        );
        expect(
            service.describe({ kind: 'problem', problem: 'engine-unreachable' })
        ).toBe('LIVE_SUBTITLES.PROBLEM_ENGINE_UNREACHABLE');
        expect(
            service.describe({ kind: 'problem', problem: 'unsupported-source' })
        ).toBe('LIVE_SUBTITLES.PROBLEM_UNSUPPORTED_SOURCE');
    });
});
