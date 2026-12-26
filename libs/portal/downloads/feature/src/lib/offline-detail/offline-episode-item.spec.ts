import type { DownloadItem } from '@iptvnator/services/downloads';
import type { DownloadOfflineEpisode } from './download-offline-detail.viewmodel';
import {
    offlineEpisodeItems,
    offlineEpisodesAreBare,
    toOfflineEpisodeItem,
} from './offline-episode-item';

const item = { id: 7, title: 'Northwind - S01E02' } as DownloadItem;

const row = (
    overrides: Partial<DownloadOfflineEpisode> = {}
): DownloadOfflineEpisode =>
    ({
        item,
        seasonNumber: 1,
        seasonNumberState: 'known',
        episodeNumber: 2,
        episodeNumberState: 'known',
        ...overrides,
    }) as DownloadOfflineEpisode;

describe('toOfflineEpisodeItem', () => {
    it('maps the stored title, plot and still onto the portal episode shape', () => {
        const mapped = toOfflineEpisodeItem(
            row({
                episodeMetadata: {
                    seasonNumber: 1,
                    episodeNumber: 2,
                    title: ' The Signal ',
                    plot: 'A beacon answers.',
                    stillUrl: 'https://images.example.test/s1e2.jpg',
                },
                stillUrl: 'https://images.example.test/s1e2.jpg',
            })
        );

        expect(mapped.episode).toMatchObject({
            id: '7',
            episode_num: 2,
            season: 1,
            title: 'The Signal',
            info: {
                plot: 'A beacon answers.',
                movie_image: 'https://images.example.test/s1e2.jpg',
            },
        });
        expect(mapped.label).toBe('S01E02 The Signal');
        expect(mapped.numberLabel).toBe('2');
        expect(mapped.hasStill).toBe(true);
        expect(mapped.hasPlot).toBe(true);
    });

    it('falls back to the download title and marks an unknown number', () => {
        const mapped = toOfflineEpisodeItem(
            row({
                episodeNumber: null,
                episodeNumberState: 'unknown',
                seasonNumber: null,
                seasonNumberState: 'unknown',
                episodeMetadata: {
                    seasonNumber: 0,
                    episodeNumber: 0,
                    stillUrl: '  ',
                },
                stillUrl: '  ',
            } as Partial<DownloadOfflineEpisode>)
        );

        expect(mapped.episode.title).toBe('Northwind - S01E02');
        expect(mapped.episode.info).toEqual({});
        expect(mapped.label).toBe('S??E?? Northwind - S01E02');
        expect(mapped.numberLabel).toBe('?');
        expect(mapped.hasStill).toBe(false);
    });

    it('shows the cached still rather than the stored remote URL', () => {
        const cached = `iptvnator-artwork://image/${'a'.repeat(64)}`;
        const mapped = toOfflineEpisodeItem(
            row({
                episodeMetadata: {
                    seasonNumber: 1,
                    episodeNumber: 2,
                    stillUrl: 'https://images.example.test/s1e2.jpg',
                },
                stillUrl: cached,
            })
        );

        expect(mapped.episode).toMatchObject({
            info: { movie_image: cached },
        });
        expect(mapped.hasStill).toBe(true);
    });
});

describe('offlineEpisodesAreBare', () => {
    it('is bare only when no episode has a still or a plot', () => {
        const plain = toOfflineEpisodeItem(row());
        const withPlot = toOfflineEpisodeItem(
            row({
                episodeMetadata: {
                    seasonNumber: 1,
                    episodeNumber: 2,
                    plot: 'A beacon answers.',
                },
            })
        );

        expect(offlineEpisodesAreBare([plain])).toBe(true);
        expect(offlineEpisodesAreBare([plain, withPlot])).toBe(false);
        expect(offlineEpisodeItems(undefined)).toEqual([]);
    });
});
