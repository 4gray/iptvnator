import type { DownloadItem } from '@iptvnator/services/downloads';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { findWatchedDownloads } from './settings-storage-watched';

const MB = 1024 * 1024;

const download = (
    id: number,
    extra: Partial<DownloadItem> = {}
): DownloadItem => ({
    id,
    playlistId: 'synthetic-a',
    xtreamId: id * 10,
    contentType: 'vod',
    title: `Synthetic ${id}`,
    url: 'http://example.test/movie.mp4',
    filePath: `/synthetic/${id}.mp4`,
    status: 'completed',
    totalBytes: id * MB,
    ...extra,
});

const position = (
    contentXtreamId: number,
    extra: Partial<PlaybackPositionData> = {}
): PlaybackPositionData => ({
    contentXtreamId,
    contentType: 'vod',
    positionSeconds: 95,
    durationSeconds: 100,
    ...extra,
});

describe('findWatchedDownloads', () => {
    it('keeps finished files watched to the end in the same source', () => {
        const downloads = [
            download(1),
            download(2),
            download(3, { status: 'downloading' }),
            download(4, { fileAvailability: 'missing' }),
            download(5, { contentType: 'catchup' }),
            download(6, { playlistId: 'synthetic-b' }),
            download(7, { contentType: 'episode' }),
        ];
        const positions = new Map([
            [
                'synthetic-a',
                [
                    position(10),
                    position(20, { positionSeconds: 30 }),
                    position(30),
                    position(40),
                    position(50),
                    position(60),
                    // Same id, but a movie: the episode stays.
                    position(70),
                ],
            ],
        ]);

        expect(findWatchedDownloads(downloads, positions)).toEqual({
            ids: [1],
            bytes: 1 * MB,
        });
    });

    it('counts a title marked as watched without a duration', () => {
        expect(
            findWatchedDownloads(
                [download(2, { contentType: 'episode' })],
                new Map([
                    [
                        'synthetic-a',
                        [
                            position(20, {
                                contentType: 'episode',
                                durationSeconds: undefined,
                                watched: true,
                            }),
                        ],
                    ],
                ])
            )
        ).toEqual({ ids: [2], bytes: 2 * MB });
    });
});
