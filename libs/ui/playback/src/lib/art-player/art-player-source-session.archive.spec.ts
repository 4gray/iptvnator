import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';
import {
    createMpegTsPlayer,
    createSession,
    initArtPlayerSourceSessionModule,
    mpegTsInstances,
    resetArtPlayerSourceFixtures,
} from './art-player-source-session.spec-fixtures';

const ARCHIVE: ArchiveSeekSource = {
    durationSeconds: 600,
    stepSeconds: 60,
    urls: Array.from(
        { length: 10 },
        (_, minute) => `https://example.test/archive/${minute}.ts`
    ),
};

describe('ArtPlayerSourceSession catch-up archive', () => {
    beforeAll(async () => {
        await initArtPlayerSourceSessionModule();
    });

    beforeEach(() => {
        resetArtPlayerSourceFixtures();
    });

    it('seeks a finished MPEG-TS archive across the programme by reopening it', () => {
        const { session, player, video, adapter } = createSession({
            sharedControls: true,
            isLive: false,
            archiveSeek: ARCHIVE,
        });
        session.attach(player);
        session.customType['ts']?.call(player, video, ARCHIVE.urls[0], player);

        expect(session.timeline()?.duration()).toBe(600);
        expect(session.resolveDuration(Number.NaN)).toBe(600);
        expect(adapter.state().durationSeconds).toBe(600);

        adapter.commands.seekTo(5 * 60);

        expect(createMpegTsPlayer).toHaveBeenLastCalledWith(
            expect.objectContaining({ url: ARCHIVE.urls[5] })
        );
        expect(mpegTsInstances[0].destroy).toHaveBeenCalled();
        // jsdom's element is paused, so the reopened stream stays paused.
        expect(mpegTsInstances[1].play).not.toHaveBeenCalled();
        expect(video.autoplay).toBe(false);
        expect(session.timeline()?.position()).toBe(300);

        const seekElement = jest.fn();
        session.resumeAt(300, seekElement);
        expect(createMpegTsPlayer).toHaveBeenCalledTimes(2);
        expect(seekElement).not.toHaveBeenCalled();

        session.destroy();
        expect(session.timeline()).toBeNull();
    });

    it('keeps live and legacy MPEG-TS without an archive timeline', () => {
        const live = createSession({
            sharedControls: true,
            isLive: true,
            archiveSeek: ARCHIVE,
        });
        live.session.attach(live.player);
        live.session.customType['ts']?.call(
            live.player,
            live.video,
            ARCHIVE.urls[0],
            live.player
        );
        expect(live.session.timeline()).toBeNull();

        const legacy = createSession({
            sharedControls: false,
            isLive: false,
            archiveSeek: ARCHIVE,
        });
        legacy.session.attach(legacy.player);
        legacy.session.customType['ts']?.call(
            legacy.player,
            legacy.video,
            ARCHIVE.urls[0],
            legacy.player
        );
        expect(legacy.session.timeline()).toBeNull();
        const seekElement = jest.fn();
        legacy.session.resumeAt(42, seekElement);
        expect(seekElement).toHaveBeenCalledWith(42);
    });
});
