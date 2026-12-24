import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    EMBEDDED_MPV_SUPPORT_RECHECK_MS,
    EmbeddedMpvSupport,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { SettingsEmbeddedMpvFacade } from './settings-embedded-mpv.facade';

const SUPPORTED: EmbeddedMpvSupport = { supported: true, platform: 'linux' };
/** A slow login shell: mpv was looked up before its PATH arrived. */
const INCONCLUSIVE: EmbeddedMpvSupport = {
    supported: false,
    platform: 'linux',
    reason: 'mpv executable missing',
    inconclusive: true,
};

describe('SettingsEmbeddedMpvFacade', () => {
    const originalElectron = window.electron;
    let getEmbeddedMpvSupport: Mock;
    let facade: SettingsEmbeddedMpvFacade;
    let savedPlayer: VideoPlayer;

    beforeEach(() => {
        vi.useFakeTimers();
        savedPlayer = VideoPlayer.EmbeddedMpv;
        getEmbeddedMpvSupport = vi.fn();
        window.electron = {
            platform: 'linux',
            getEmbeddedMpvSupport,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                SettingsEmbeddedMpvFacade,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: () => ({ player: savedPlayer }) },
                },
            ],
        });
        facade = TestBed.inject(SettingsEmbeddedMpvFacade);
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = originalElectron;
        vi.useRealTimers();
    });

    it('offers Embedded MPV once an inconclusive answer turns into supported', async () => {
        getEmbeddedMpvSupport
            .mockResolvedValueOnce(INCONCLUSIVE)
            .mockResolvedValue(SUPPORTED);

        await facade.load();
        expect(facade.supported()).toBe(false);

        // The page stays open; nobody calls load() again.
        await vi.advanceTimersByTimeAsync(EMBEDDED_MPV_SUPPORT_RECHECK_MS);
        expect(facade.supported()).toBe(true);

        await vi.advanceTimersByTimeAsync(
            EMBEDDED_MPV_SUPPORT_RECHECK_MS * 3
        );
        expect(getEmbeddedMpvSupport).toHaveBeenCalledTimes(2);
    });

    it('stops asking once the settings page is closed', async () => {
        getEmbeddedMpvSupport.mockResolvedValue(INCONCLUSIVE);
        await facade.load();

        TestBed.resetTestingModule();
        await vi.advanceTimersByTimeAsync(
            EMBEDDED_MPV_SUPPORT_RECHECK_MS * 3
        );

        expect(getEmbeddedMpvSupport).toHaveBeenCalledTimes(1);
    });

    it.each<[string, VideoPlayer, boolean, string, boolean | undefined]>([
        ['native-view runs', VideoPlayer.EmbeddedMpv, true, 'native', true],
        ['frame-copy runs', VideoPlayer.EmbeddedMpv, true, 'frame-copy', false],
        [
            'frame-copy is unavailable',
            VideoPlayer.EmbeddedMpv,
            false,
            'native',
            undefined,
        ],
        [
            'another player is saved',
            VideoPlayer.VideoJs,
            true,
            'native',
            undefined,
        ],
    ])(
        'running compatibility mode: %s',
        async (_description, player, frameCopyAvailable, engine, expected) => {
            savedPlayer = player;
            getEmbeddedMpvSupport.mockResolvedValue({
                ...SUPPORTED,
                engine,
                frameCopyAvailable,
            });
            await facade.load();

            expect(facade.runningNativeView()).toBe(expected);
        }
    );

    it('lets the player be picked where only frame-copy can run it', async () => {
        // Native Wayland: unsupported until the app starts with frame-copy,
        // which it only does once the player is saved.
        getEmbeddedMpvSupport.mockResolvedValue({
            supported: false,
            platform: 'linux',
            reason: 'requires X11',
            frameCopyAvailable: true,
        });
        await facade.load();

        expect(facade.supported()).toBe(false);
        expect(facade.selectable()).toBe(true);
        expect(facade.runningNativeView()).toBe(true);
    });

    it('reports a failed probe as unsupported', async () => {
        getEmbeddedMpvSupport.mockRejectedValue(new Error('addon load failed'));

        await facade.load();

        expect(facade.support()).toEqual({
            supported: false,
            platform: 'linux',
            reason: 'addon load failed',
        });
    });
});
