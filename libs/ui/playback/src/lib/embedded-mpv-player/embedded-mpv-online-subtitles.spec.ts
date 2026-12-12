import type {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOnlineSubtitles } from './embedded-mpv-online-subtitles';

const SUBTITLE = {
    id: '11',
    movieName: 'Big Buck Bunny',
    movieYear: 2008,
    kind: 'movie',
    releaseName: 'big_buck_bunny',
    language: 'eng',
    fps: 24,
    downloads: 1,
    format: 'srt',
    hearingImpaired: false,
};

describe('EmbeddedMpvOnlineSubtitles', () => {
    let session: Partial<EmbeddedMpvSession> | null;
    let playback: Partial<ResolvedPortalPlayback> | null;
    let finishDownload: (value: { filePath: string }) => void;
    let addSubtitleFile: jest.Mock;
    let source: EmbeddedMpvOnlineSubtitles;
    const originalElectron = window.electron;

    beforeEach(() => {
        session = { id: 'session-1' };
        playback = { streamUrl: 'http://localhost:3211/movie/1.mp4' };
        addSubtitleFile = jest.fn().mockResolvedValue(true);
        (window as unknown as { electron: unknown }).electron = {
            searchOnlineSubtitles: jest.fn(),
            downloadOnlineSubtitle: jest.fn(
                () =>
                    new Promise((resolve) => {
                        finishDownload = resolve;
                    })
            ),
        };
        source = EmbeddedMpvOnlineSubtitles.create({
            playback: () => playback as ResolvedPortalPlayback | null,
            session: () => session as EmbeddedMpvSession | null,
            appLanguage: () => 'en',
            addSubtitleFile,
        }) as EmbeddedMpvOnlineSubtitles;
    });

    afterEach(() => {
        (window as unknown as { electron: unknown }).electron =
            originalElectron;
    });

    it('adds the downloaded file to the video it was chosen for', async () => {
        const loading = source.load(SUBTITLE);
        finishDownload({ filePath: 'C:/tmp/a.eng.srt' });

        await expect(loading).resolves.toBe(true);
        expect(addSubtitleFile).toHaveBeenCalledWith('C:/tmp/a.eng.srt');
    });

    it('drops the download when another video started meanwhile', async () => {
        const loading = source.load(SUBTITLE);
        playback = { streamUrl: 'http://localhost:3211/movie/2.mp4' };
        finishDownload({ filePath: 'C:/tmp/a.eng.srt' });

        await expect(loading).resolves.toBe(false);
        expect(addSubtitleFile).not.toHaveBeenCalled();
    });

    it('drops the download when the session was replaced', async () => {
        const loading = source.load(SUBTITLE);
        session = { id: 'session-2' };
        finishDownload({ filePath: 'C:/tmp/a.eng.srt' });

        await expect(loading).resolves.toBe(false);
        expect(addSubtitleFile).not.toHaveBeenCalled();
    });
});
