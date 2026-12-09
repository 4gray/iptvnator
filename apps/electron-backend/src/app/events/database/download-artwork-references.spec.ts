import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import { downloadArtworkKey } from '../../services/download-artwork-store';
import {
    collectDownloadArtworkUrls,
    collectReferencedDownloadArtwork,
    DOWNLOAD_ARTWORK_MAX_PROFILES,
} from './download-artwork-references';

const base = 'https://images.example.test';
const snapshot: DownloadMetadataSnapshot = {
    backdropUrl: `${base}/backdrop.jpg`,
    cast: Array.from({ length: 10 }, (_, index) => ({
        name: `Actor ${index}`,
        profileUrl: `${base}/profile-${index}.jpg`,
    })),
    episode: {
        episodeNumber: 1,
        seasonNumber: 1,
        stillUrl: `${base}/still.jpg`,
    },
    language: 'en',
    mediaKind: 'series',
    posterUrl: `${base}/poster.jpg`,
    title: 'Synthetic Series',
    version: 1,
};

describe('download artwork references', () => {
    it('orders poster, backdrop, row poster, still, then capped profiles', () => {
        const urls = collectDownloadArtworkUrls({
            metadataSnapshot: snapshot,
            posterUrl: `${base}/row-cover.png`,
            status: 'completed',
            url: 'https://media.example.test/episode.mp4',
        });

        expect(urls.slice(0, 4)).toEqual([
            `${base}/poster.jpg`,
            `${base}/backdrop.jpg`,
            `${base}/row-cover.png`,
            `${base}/still.jpg`,
        ]);
        expect(urls).toHaveLength(4 + DOWNLOAD_ARTWORK_MAX_PROFILES);
    });

    it('skips unsafe or credential-bearing legacy poster URLs', () => {
        expect(
            collectDownloadArtworkUrls({
                posterUrl:
                    'https://provider.example.test/poster.jpg?username=u',
                status: 'completed',
                url: 'https://media.example.test/movie.mp4',
            })
        ).toEqual([]);
        expect(
            collectDownloadArtworkUrls({
                posterUrl: 'file:///etc/passwd',
                status: 'completed',
                url: 'https://media.example.test/movie.mp4',
            })
        ).toEqual([]);
    });

    it('pins artwork only for completed rows and deduplicates shared posters', () => {
        const rows = [
            {
                metadataSnapshot: snapshot,
                status: 'completed',
                url: 'https://media.example.test/1.mp4',
            },
            {
                metadataSnapshot: {
                    ...snapshot,
                    cast: [],
                    episode: {
                        episodeNumber: 2,
                        seasonNumber: 1,
                        stillUrl: `${base}/still-2.jpg`,
                    },
                },
                status: 'completed',
                url: 'https://media.example.test/2.mp4',
            },
            {
                metadataSnapshot: {
                    ...snapshot,
                    posterUrl: `${base}/queued.jpg`,
                },
                status: 'queued',
                url: 'https://media.example.test/3.mp4',
            },
        ];

        const referenced = collectReferencedDownloadArtwork(rows);

        expect(referenced.has(downloadArtworkKey(`${base}/poster.jpg`))).toBe(
            true
        );
        expect(referenced.has(downloadArtworkKey(`${base}/still-2.jpg`))).toBe(
            true
        );
        expect(referenced.has(downloadArtworkKey(`${base}/queued.jpg`))).toBe(
            false
        );
        expect(referenced.size).toBe(4 + DOWNLOAD_ARTWORK_MAX_PROFILES);
    });
});
