import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    mpegTsCreatePlayer,
    mpegTsInstances,
    mpegTsIsSupported,
    readHtmlPlayerInternals,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

const ARCHIVE: ArchiveSeekSource = {
    durationSeconds: 600,
    stepSeconds: 60,
    urls: Array.from(
        { length: 10 },
        (_, minute) => `https://example.test/archive/${minute}.ts`
    ),
};

describe('HtmlVideoPlayerComponent catch-up archive', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
        mpegTsIsSupported.mockReturnValue(true);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
    });

    function play(isLive: boolean) {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { isLive }
        );
        rendered.fixture.componentRef.setInput('archiveSeek', ARCHIVE);
        rendered.fixture.detectChanges();
        rendered.component.playChannel({
            ...TEST_CHANNEL,
            url: ARCHIVE.urls[0],
            epgParams: undefined,
        });
        return rendered;
    }

    it('seeks a finished MPEG-TS archive across the programme by reopening it', () => {
        const { component, adapter } = play(false);
        const updates: PlayerTimeUpdate[] = [];
        component.timeUpdate.subscribe((value) => updates.push(value));

        expect(adapter.state().durationSeconds).toBe(600);
        adapter.commands.seekTo(5 * 60);

        expect(mpegTsCreatePlayer).toHaveBeenLastCalledWith(
            expect.objectContaining({ url: ARCHIVE.urls[5] })
        );
        expect(mpegTsInstances[0].destroy).toHaveBeenCalled();
        expect(readHtmlPlayerInternals(component).mpegtsPlayer).toBe(
            mpegTsInstances[1]
        );
        // jsdom's element is paused, so the reopened stream stays paused.
        expect(component.videoPlayer.nativeElement.autoplay).toBe(false);

        component.videoPlayer.nativeElement.dispatchEvent(
            new Event('timeupdate')
        );
        expect(updates.at(-1)).toEqual(
            expect.objectContaining({ currentTime: 300, duration: 600 })
        );
    });

    it('offers no archive timeline for live MPEG-TS', () => {
        const { adapter } = play(true);

        adapter.commands.seekTo(5 * 60);

        expect(mpegTsCreatePlayer).toHaveBeenCalledTimes(1);
    });
});
