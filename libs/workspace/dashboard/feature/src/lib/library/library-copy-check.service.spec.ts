import { TestBed } from '@angular/core/testing';
import {
    SecondStreamVodService,
    VodSourceResolverService,
} from '@iptvnator/portal/shared/data-access';
import { StreamProbeService } from '@iptvnator/services/stream-probe';
import type { LibraryCopy } from '@iptvnator/shared/interfaces';
import { LibraryCatalogService } from '@iptvnator/workspace/dashboard/data-access';
import {
    LibraryCopyCheckService,
    type LibraryCopyCheck,
} from './library-copy-check.service';

const copy = (over: Partial<LibraryCopy> = {}): LibraryCopy => ({
    playlistId: 'one',
    playlistName: 'Source one',
    xtreamId: 11,
    categoryId: 4,
    rawTitle: 'Synthetic Signal',
    language: null,
    subtitles: null,
    quality: null,
    ...over,
});
const stalkerCopy = copy({
    playlistId: 'portal',
    xtreamId: 0,
    stalker: { section: 'vod', providerId: '7', categoryId: '3' },
});
const ok = () => ({
    status: 'ok',
    httpStatus: 200,
    probedAt: new Date().toISOString(),
});

describe('LibraryCopyCheckService', () => {
    const movies = { resolve: jest.fn() };
    const titles = {
        resolveMovie: jest.fn(),
        episodes: jest.fn(),
        resolveEpisode: jest.fn(),
    };
    const probes = { probe: jest.fn() };
    const catalog = { stalkerItem: jest.fn() };
    let service: LibraryCopyCheckService;
    let signal: AbortSignal;

    const run = async (
        kind: 'movie' | 'series',
        copies: LibraryCopy[]
    ): Promise<LibraryCopyCheck[]> => {
        const results = new Map<LibraryCopy, LibraryCopyCheck>();
        await service.checkAll(kind, copies, signal, (item, result) =>
            results.set(item, result)
        );
        return copies.map((item) => results.get(item) as LibraryCopyCheck);
    };

    beforeEach(() => {
        jest.resetAllMocks();
        signal = new AbortController().signal;
        movies.resolve.mockImplementation(async (candidate) => ({
            playback: { streamUrl: `http://x.example/${candidate.contentId}` },
            candidate: { quality: { value: '2160p', provenance: 'api' } },
        }));
        probes.probe.mockImplementation(async () => ok());
        TestBed.configureTestingModule({
            providers: [
                { provide: VodSourceResolverService, useValue: movies },
                { provide: SecondStreamVodService, useValue: titles },
                { provide: StreamProbeService, useValue: probes },
                { provide: LibraryCatalogService, useValue: catalog },
            ],
        });
        service = TestBed.inject(LibraryCopyCheckService);
    });

    it('reports the state and the stated quality, and remembers them', async () => {
        const item = copy();
        expect(service.known('movie', item)).toBeNull();

        const [result] = await run('movie', [item]);

        expect(result.probe.status).toBe('ok');
        expect(result.quality).toBe('4K');
        expect(service.known('movie', item)).toEqual(result);
        // A series with the same number is another title.
        expect(service.known('series', item)).toBeNull();
    });

    it('does not call a copy dead when it could not be asked', async () => {
        movies.resolve
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error('offline'));

        const results = await run('movie', [copy(), copy({ xtreamId: 12 })]);

        expect(results.map((result) => result.probe.status)).toEqual([
            'unknown',
            'unknown',
        ]);
        expect(probes.probe).not.toHaveBeenCalled();
        expect(service.known('movie', copy())).toBeNull();
    });

    it('asks one source for one copy at a time', async () => {
        let running = 0;
        let most = 0;
        probes.probe.mockImplementation(async () => {
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve));
            running--;
            return ok();
        });

        await run('movie', [copy(), copy({ xtreamId: 12 })]);
        expect(most).toBe(1);

        await run('movie', [copy(), copy({ playlistId: 'two' })]);
        expect(most).toBe(2);
    });

    it('stops when the dialog closes', async () => {
        const closed = new AbortController();
        signal = closed.signal;
        probes.probe.mockImplementation(async () => {
            closed.abort();
            return ok();
        });

        const results = await run('movie', [copy(), copy({ xtreamId: 12 })]);

        expect(results).toEqual([undefined, undefined]);
        expect(probes.probe).toHaveBeenCalledTimes(1);
    });

    it('checks a Stalker movie from its saved row', async () => {
        catalog.stalkerItem.mockResolvedValue({ cmd: '/media/7.mpg' });
        titles.resolveMovie.mockResolvedValue({
            playback: {
                streamUrl: 'http://portal.example/7',
                headers: { 'User-Agent': 'Box', Cookie: 'synthetic' },
            },
        });
        probes.probe.mockResolvedValueOnce({ status: 'fail', httpStatus: 403 });

        const [refused] = await run('movie', [stalkerCopy]);
        const [reached] = await run('movie', [stalkerCopy]);

        expect(titles.resolveMovie.mock.calls[0][0]).toMatchObject({
            sourceType: 'stalker',
            stalkerId: '7',
            categoryId: '3',
            stalkerItem: { cmd: '/media/7.mpg', favoriteContentType: 'vod' },
        });
        expect(probes.probe.mock.calls[0][2].userAgent).toBe('Box');
        // Refused without the cookie playback would send: nothing is known.
        expect(refused.probe.status).toBe('unknown');
        expect(reached.probe.status).toBe('ok');
    });

    it('judges a series by its first episode, not by a special', async () => {
        const special = { season: 0, episode: { id: '1', info: [] } };
        const first = {
            season: 1,
            episode: {
                id: '2',
                info: { video: { width: 1920, height: 1080 } },
            },
        };
        titles.episodes.mockResolvedValue([special, first]);
        titles.resolveEpisode.mockResolvedValue({
            playback: { streamUrl: 'http://x.example/2' },
        });

        const [result] = await run('series', [copy()]);

        expect(titles.resolveEpisode.mock.calls[0][1]).toBe(first);
        expect(result).toMatchObject({
            probe: { status: 'ok' },
            quality: '1080p',
        });
    });

    it('cannot tell for a series without episodes', async () => {
        titles.episodes.mockResolvedValue([]);
        const [result] = await run('series', [copy()]);
        expect(result.probe.status).toBe('unknown');
    });
});
