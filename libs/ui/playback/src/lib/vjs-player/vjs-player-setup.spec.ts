import {
    createVjsPlayerOptions,
    VJS_SHARED_CONTROLS_LEAN_KILL_SWITCH_KEY,
    exitOwnedVjsFullscreen,
    hasVjsMpegTsModeChanged,
    hasVjsPlaybackInputChanged,
    initializeVjsQualitySelector,
    shouldChangeVjsSource,
} from './vjs-player-setup';
import type { VideoJsPlayer } from './vjs-player.types';

describe('Video.js player setup', () => {
    it('preserves legacy options when shared controls are disabled', () => {
        const options = {
            sources: [{ src: 'https://example.test/movie.mp4' }],
            userActions: { hotkeys: true },
            spatialNavigation: { enabled: true },
        };

        expect(createVjsPlayerOptions(options, false, false)).toEqual({
            ...options,
            autoplay: true,
            controls: true,
        });
    });

    it('keeps Video.js controls enabled on the raw MPEG-TS legacy path', () => {
        // player.reset() replaces the tech <video>, so the control bar must
        // come from the constructor option — a template binding on the
        // original element cannot survive the swap.
        expect(
            createVjsPlayerOptions(
                { sources: [{ src: 'https://example.test/live.ts' }] },
                true,
                false
            )
        ).toEqual(
            expect.objectContaining({
                sources: [],
                autoplay: false,
                controls: true,
            })
        );
    });

    it('removes duplicate Video.js interaction ownership for shared controls', () => {
        expect(
            createVjsPlayerOptions(
                {
                    sources: [{ src: 'https://example.test/live.ts' }],
                    userActions: { custom: true, hotkeys: true },
                    spatialNavigation: { custom: true, enabled: true },
                },
                true,
                true
            )
        ).toEqual(
            expect.objectContaining({
                sources: [],
                autoplay: false,
                controls: false,
                userActions: {
                    custom: true,
                    click: false,
                    doubleClick: false,
                    hotkeys: false,
                },
                spatialNavigation: {
                    custom: true,
                    enabled: false,
                },
            })
        );
    });

    describe('Video.js own controls under shared controls', () => {
        afterEach(() => localStorage.clear());

        it('omits the hidden control bar and live tracker', () => {
            expect(createVjsPlayerOptions({}, false, true)).toEqual(
                expect.objectContaining({
                    controlBar: false,
                    liveTracker: false,
                })
            );
            expect(createVjsPlayerOptions({}, false, false)).not.toHaveProperty(
                'controlBar'
            );
        });

        it('keeps them when the kill switch is off', () => {
            localStorage.setItem(
                VJS_SHARED_CONTROLS_LEAN_KILL_SWITCH_KEY,
                'off'
            );
            const options = createVjsPlayerOptions({}, false, true);
            expect(options).not.toHaveProperty('controlBar');
            expect(options).not.toHaveProperty('liveTracker');
        });

        it('skips the control-bar quality button', () => {
            const qualitySelectorHls = vi.fn();
            const player = { qualitySelectorHls } as unknown as VideoJsPlayer;

            initializeVjsQualitySelector(player, true);
            expect(qualitySelectorHls).not.toHaveBeenCalled();

            localStorage.setItem(
                VJS_SHARED_CONTROLS_LEAN_KILL_SWITCH_KEY,
                'off'
            );
            initializeVjsQualitySelector(player, true);
            expect(qualitySelectorHls).toHaveBeenCalledTimes(1);
        });
    });

    it('detects source identity and explicit reload changes', () => {
        const source = {
            src: 'https://example.test/movie.mp4',
            type: 'video/mp4',
        };

        expect(
            hasVjsPlaybackInputChanged(
                { reloadToken: 1 },
                { reloadToken: 1 },
                source,
                { ...source }
            )
        ).toBe(false);
        expect(
            hasVjsPlaybackInputChanged(
                { reloadToken: 1 },
                { reloadToken: 2 },
                source,
                source
            )
        ).toBe(true);
        expect(
            hasVjsPlaybackInputChanged({}, {}, source, {
                ...source,
                type: 'application/octet-stream',
            })
        ).toBe(true);
    });

    it('detects only semantic live-mode changes for raw MPEG-TS', () => {
        expect(
            hasVjsMpegTsModeChanged(
                { isLive: undefined },
                { isLive: true },
                true
            )
        ).toBe(false);
        expect(
            hasVjsMpegTsModeChanged({ isLive: true }, { isLive: false }, true)
        ).toBe(true);
        expect(
            hasVjsMpegTsModeChanged({ isLive: true }, { isLive: false }, false)
        ).toBe(false);
    });

    it('changes source when only the learned source type changes', () => {
        expect(
            shouldChangeVjsSource(
                {
                    isLive: true,
                    sources: [
                        { src: 'https://example.test/1', type: 'video/mp2t' },
                    ],
                },
                {
                    isLive: true,
                    sources: [
                        {
                            src: 'https://example.test/1',
                            type: 'application/x-mpegURL',
                        },
                    ],
                },
                () => false
            )
        ).toBe(true);
    });

    it('combines source identity and raw MPEG-TS live-mode changes', () => {
        const isMpegTsSource = vi.fn(() => true);

        expect(
            shouldChangeVjsSource(
                {
                    isLive: true,
                    sources: [{ src: 'https://example.test/live.ts' }],
                },
                {
                    isLive: false,
                    sources: [{ src: 'https://example.test/live.ts' }],
                },
                isMpegTsSource
            )
        ).toBe(true);
        expect(isMpegTsSource).toHaveBeenCalledWith({
            src: 'https://example.test/live.ts',
        });
    });

    it('contains a failure from the optional quality selector', () => {
        const qualitySelectorHls = vi.fn(() => {
            throw new Error('quality failed');
        });
        const warn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        initializeVjsQualitySelector({
            qualitySelectorHls,
        } as unknown as VideoJsPlayer);

        expect(qualitySelectorHls).toHaveBeenCalledWith({
            displayCurrentQuality: true,
        });
        expect(warn).toHaveBeenCalledWith(
            '[VideoPlayer]',
            'qualitySelectorHls plugin failed to initialize:',
            expect.objectContaining({ message: 'quality failed' })
        );
        warn.mockRestore();
    });

    it('exits fullscreen only when the shared Video.js shell owns it', () => {
        const fullscreenElementDescriptor = Object.getOwnPropertyDescriptor(
            document,
            'fullscreenElement'
        );
        const exitFullscreenDescriptor = Object.getOwnPropertyDescriptor(
            document,
            'exitFullscreen'
        );
        const surface = document.createElement('div');
        let fullscreenElement: Element | null = document.createElement('div');
        const exitFullscreen = vi.fn().mockResolvedValue(undefined);
        const reportError = vi.fn();

        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreenElement,
        });
        Object.defineProperty(document, 'exitFullscreen', {
            configurable: true,
            value: exitFullscreen,
        });

        try {
            exitOwnedVjsFullscreen(true, surface, reportError);
            expect(exitFullscreen).not.toHaveBeenCalled();

            fullscreenElement = surface;
            exitOwnedVjsFullscreen(false, surface, reportError);
            expect(exitFullscreen).not.toHaveBeenCalled();

            exitOwnedVjsFullscreen(true, surface, reportError);
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(reportError).not.toHaveBeenCalled();
        } finally {
            restoreDocumentProperty(
                'fullscreenElement',
                fullscreenElementDescriptor
            );
            restoreDocumentProperty('exitFullscreen', exitFullscreenDescriptor);
        }
    });
});

function restoreDocumentProperty(
    property: 'exitFullscreen' | 'fullscreenElement',
    descriptor: PropertyDescriptor | undefined
): void {
    if (descriptor) {
        Object.defineProperty(document, property, descriptor);
        return;
    }

    delete (document as unknown as Record<string, unknown>)[property];
}
