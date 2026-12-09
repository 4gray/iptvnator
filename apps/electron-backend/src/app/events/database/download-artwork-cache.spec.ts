import { mkdtempSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    DownloadArtworkStore,
    downloadArtworkKey,
    downloadArtworkLocalUrl,
} from '../../services/download-artwork-store';
import {
    DOWNLOAD_ARTWORK_RETRY_MS,
    DOWNLOAD_ARTWORK_STALE_MS,
    DownloadArtworkCache,
} from './download-artwork-cache';
import type { DownloadArtworkRow } from './download-artwork-references';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const poster = 'https://images.example.test/poster.jpg';
const backdrop = 'https://images.example.test/backdrop.jpg';

function movie(status = 'completed'): DownloadArtworkRow {
    return {
        metadataSnapshot: {
            backdropUrl: backdrop,
            language: 'en',
            mediaKind: 'movie',
            posterUrl: poster,
            title: 'Synthetic Movie',
            version: 1,
        },
        status,
        url: 'https://media.example.test/movie.mp4',
    };
}

describe('DownloadArtworkCache', () => {
    let directory: string;
    let rows: DownloadArtworkRow[];
    let now: number;
    let fetch: jest.Mock;
    let onChanged: jest.Mock;
    let cache: DownloadArtworkCache;
    let store: DownloadArtworkStore;

    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        directory = mkdtempSync(join(tmpdir(), 'artwork-cache-'));
        rows = [movie()];
        now = 1_000;
        fetch = jest.fn(async () => ({ bytes: JPEG, extension: 'jpg' }));
        onChanged = jest.fn();
        store = new DownloadArtworkStore(() => directory);
        cache = new DownloadArtworkCache({
            fetch,
            loadRows: async () => rows,
            now: () => now,
            onChanged,
            store,
        });
    });

    afterEach(() => {
        rmSync(directory, { force: true, recursive: true });
        jest.restoreAllMocks();
    });

    it('caches artwork of completed rows and reports local URLs', async () => {
        await cache.schedule();

        expect(fetch).toHaveBeenCalledTimes(2);
        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(await cache.localArtworkFor(rows[0])).toEqual({
            [backdrop]: downloadArtworkLocalUrl(downloadArtworkKey(backdrop)),
            [poster]: downloadArtworkLocalUrl(downloadArtworkKey(poster)),
        });
    });

    it('refetches a cached file that was deleted while the app runs', async () => {
        await cache.schedule();
        const posterFile = readdirSync(directory).find((name) =>
            name.startsWith(downloadArtworkKey(poster))
        );
        unlinkSync(join(directory, posterFile ?? ''));
        fetch.mockClear();
        onChanged.mockClear();

        await cache.schedule();

        expect(fetch).toHaveBeenCalledWith(poster, rows[0].url);
        expect(onChanged).toHaveBeenCalledTimes(1);
        expect(readdirSync(directory)).toHaveLength(2);
    });

    it('does not cache artwork for unfinished downloads', async () => {
        rows = [movie('downloading')];
        await cache.schedule();
        expect(fetch).not.toHaveBeenCalled();
        expect(onChanged).not.toHaveBeenCalled();
    });

    it('removes files once no completed row references them', async () => {
        await cache.schedule();
        expect(readdirSync(directory)).toHaveLength(2);

        rows = [];
        await cache.schedule();

        expect(readdirSync(directory)).toEqual([]);
        expect(onChanged).toHaveBeenCalledTimes(2);
        expect(await cache.localArtworkFor(movie())).toBeUndefined();
    });

    it('keeps a shared poster while another series member references it', async () => {
        rows = [
            movie(),
            { ...movie(), url: 'https://media.example.test/2.mp4' },
        ];
        await cache.schedule();
        rows = [rows[1]];
        await cache.schedule();
        expect(store.has(downloadArtworkKey(poster))).toBe(true);
    });

    it('falls back to the remote URL and backs off after a failed fetch', async () => {
        fetch.mockRejectedValue(new Error('offline'));
        await cache.schedule();
        expect(await cache.localArtworkFor(rows[0])).toBeUndefined();
        expect(onChanged).not.toHaveBeenCalled();

        await cache.schedule();
        expect(fetch).toHaveBeenCalledTimes(2);

        now += DOWNLOAD_ARTWORK_RETRY_MS;
        fetch.mockResolvedValue({ bytes: JPEG, extension: 'jpg' });
        await cache.schedule();
        expect(fetch).toHaveBeenCalledTimes(4);
        expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it('stops caching once the cache budget is spent', async () => {
        cache = new DownloadArtworkCache({
            fetch,
            loadRows: async () => rows,
            maxCacheBytes: JPEG.byteLength,
            now: () => now,
            onChanged,
            store,
        });
        await cache.schedule();
        expect(store.keys()).toHaveLength(1);
    });

    it('coalesces overlapping triggers into one trailing pass', async () => {
        const first = cache.schedule();
        const second = cache.schedule();
        const third = cache.schedule();
        await Promise.all([first, second, third]);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('re-arms a stale reconcile from list reads only after the interval', async () => {
        await cache.schedule();
        fetch.mockClear();
        const fresh = movie();
        const freshSnapshot = fresh.metadataSnapshot;
        if (!freshSnapshot) throw new Error('fixture snapshot missing');
        rows = [
            {
                ...fresh,
                metadataSnapshot: {
                    ...freshSnapshot,
                    posterUrl: 'https://images.example.test/new.jpg',
                },
            },
        ];

        cache.scheduleIfStale();
        await Promise.resolve();
        expect(fetch).not.toHaveBeenCalled();

        now += DOWNLOAD_ARTWORK_STALE_MS;
        cache.scheduleIfStale();
        await cache.schedule();
        expect(fetch).toHaveBeenCalledWith(
            'https://images.example.test/new.jpg',
            fresh.url
        );
    });
});
