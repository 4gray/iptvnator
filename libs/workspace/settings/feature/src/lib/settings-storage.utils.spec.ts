import type { DownloadItem } from '@iptvnator/services/downloads';
import type { RecordingItem } from '@iptvnator/services/recordings';
import type { StoragePart, StorageUsage } from '@iptvnator/shared/interfaces';
import {
    buildChannelFramesPart,
    buildDownloadsPart,
    buildStorageReclaim,
    buildStorageView,
    formatStorageBytes,
    storageSourceLabel,
} from './settings-storage.utils';

const part = (
    kind: StoragePart['kind'],
    bytes: number,
    extra: Partial<StoragePart> = {}
): StoragePart => ({ kind, bytes, estimated: false, items: [], ...extra });

describe('settings storage utils', () => {
    it.each([
        [0, '0 B'],
        [512, '512 B'],
        [1536, '1.5 KB'],
        [5 * 1024 ** 2, '5 MB'],
        [1.26 * 1024 ** 3, '1.3 GB'],
        [3 * 1024 ** 4, '3 TB'],
        [Number.NaN, '0 B'],
    ])('formats %s bytes as %s', (bytes, expected) => {
        expect(formatStorageBytes(bytes)).toBe(expected);
    });

    it.each([
        [
            'https://epg.example.test/xmltv.php?username=synthetic&password=secret',
            'epg.example.test/xmltv.php',
        ],
        ['http://user:pass@epg.example.test:8080/', 'epg.example.test:8080'],
        ['/synthetic/guides/guide.xml.gz', 'guide.xml.gz'],
        ['C:\\synthetic\\guide.xml', 'guide.xml'],
    ])('shows %s without credentials', (source, expected) => {
        expect(storageSourceLabel(source)).toBe(expected);
    });

    it('counts only files that are still on disk', () => {
        const downloads = [
            {
                id: 1,
                title: 'Synthetic Movie',
                status: 'completed',
                filePath: '/synthetic/movie.mp4',
                fileAvailability: 'available',
                totalBytes: 2000,
                bytesDownloaded: 2000,
            },
            {
                id: 2,
                title: 'Synthetic Paused',
                status: 'paused',
                filePath: '/synthetic/paused.mp4',
                totalBytes: 9000,
                bytesDownloaded: 300,
            },
            {
                id: 3,
                title: 'Synthetic Missing',
                status: 'completed',
                filePath: '/synthetic/missing.mp4',
                fileAvailability: 'missing',
                totalBytes: 5000,
            },
            { id: 4, title: 'Synthetic Queued', status: 'queued' },
        ] as DownloadItem[];
        const recordings = [
            {
                id: 7,
                channelName: 'Synthetic Channel',
                programTitle: 'Synthetic Show',
                fileSizeBytes: 4000,
                fileAvailability: 'available',
            },
            {
                id: 8,
                channelName: 'Synthetic Gone',
                fileSizeBytes: 4000,
                fileAvailability: 'missing',
            },
        ] as RecordingItem[];

        expect(buildDownloadsPart(downloads, recordings)).toEqual({
            kind: 'downloads',
            bytes: 6300,
            estimated: false,
            items: [
                {
                    id: 'recording:7',
                    label: 'Synthetic Channel · Synthetic Show',
                    bytes: 4000,
                },
                { id: 'download:1', label: 'Synthetic Movie', bytes: 2000 },
                { id: 'download:2', label: 'Synthetic Paused', bytes: 300 },
            ],
        });
    });

    it('adds the channel frames the renderer stores as their own part', () => {
        const view = buildStorageView(
            {
                measuredAt: 0,
                databaseBytes: 100,
                dataDirectory: '/synthetic/data',
                freeDiskBytes: null,
                parts: [part('m3u', 100)],
            },
            part('downloads', 0),
            buildChannelFramesPart({ count: 3, bytes: 300 })
        );
        expect(view.totalBytes).toBe(400);
        expect(
            view.rows.find((row) => row.kind === 'channel-frames')
        ).toMatchObject({
            bytes: 300,
            action: 'clear-channel-frames',
            labelKey: 'SETTINGS.STORAGE.PART_CHANNEL_FRAMES',
        });
    });

    it('builds every row in a fixed order with its share of the total', () => {
        const usage: StorageUsage = {
            measuredAt: 0,
            databaseBytes: 700,
            dataDirectory: '/synthetic/data',
            freeDiskBytes: null,
            parts: [
                part('db-free', 100),
                part('epg', 300, {
                    items: [
                        {
                            id: 'https://epg.example.test/a.xml?token=secret',
                            label: 'https://epg.example.test/a.xml?token=secret',
                            bytes: 300,
                        },
                    ],
                }),
                part('xtream', 300, { estimated: true }),
            ],
        };

        const view = buildStorageView(usage, part('downloads', 300));

        expect(view.totalBytes).toBe(1000);
        expect(view.rows.map((row) => row.kind)).toEqual([
            'xtream',
            'm3u',
            'stalker',
            'epg',
            'tmdb',
            'personal',
            'downloads',
            'image-cache',
            'channel-frames',
            'db-free',
        ]);
        expect(view.rows[0]).toMatchObject({
            percent: 30,
            estimated: true,
            action: null,
            labelKey: 'SETTINGS.STORAGE.PART_XTREAM',
        });
        // The id keeps the full URL for the clean-up; the label hides the token.
        expect(view.rows[3].items).toEqual([
            {
                id: 'https://epg.example.test/a.xml?token=secret',
                label: 'epg.example.test/a.xml',
                bytes: 300,
            },
        ]);
        expect(view.rows[1]).toMatchObject({ bytes: 0, percent: 0 });
        expect(view.rows[9]).toMatchObject({
            action: 'compact',
            actionLabelKey: 'SETTINGS.STORAGE.COMPACT',
        });
    });

    it('offers only rebuildable parts above the threshold, largest first', () => {
        const MB = 1024 * 1024;
        const usage: StorageUsage = {
            measuredAt: 1,
            databaseBytes: 0,
            dataDirectory: '/synthetic/data',
            freeDiskBytes: null,
            parts: [
                part('xtream', 900 * MB),
                part('epg', 400 * MB),
                part('tmdb', 20 * MB),
                part('image-cache', 15 * MB),
                part('db-free', 120 * MB),
            ],
        };
        const reclaim = buildStorageReclaim(
            buildStorageView(usage, part('downloads', 5000 * MB)),
            { ids: [], bytes: 0 }
        );

        // Catalogs, guides and unwatched downloads are never offered.
        expect(reclaim.entries.map((entry) => entry.kind)).toEqual([
            'db-free',
            'tmdb',
        ]);
        expect(reclaim.totalBytes).toBe(140 * MB);

        const withWatched = buildStorageReclaim(
            buildStorageView(usage, part('downloads', 5000 * MB)),
            { ids: [1, 2], bytes: 3000 * MB }
        );
        expect(withWatched.entries[0]).toEqual({
            kind: 'downloads',
            labelKey: 'SETTINGS.STORAGE.WATCHED_DOWNLOADS',
            bytes: 3000 * MB,
            count: 2,
            row: null,
        });
        expect(withWatched.totalBytes).toBe(3140 * MB);
    });
});
