import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { createDashboardAddedArtwork } from './dashboard-added-artwork';
import { DashboardDataService } from './dashboard-data.service';

const movie: PortalAddedItem = {
    id: 7,
    title: 'Synthetic Movie',
    type: 'movie',
    source: 'xtream',
    playlist_id: 'catalog',
    category_id: 2,
    xtream_id: 42,
    added_at: '2026-08-01',
};
const cover = 'https://images.example.test/cover.jpg';
const wide = 'https://images.example.test/wide.jpg';

function setup() {
    const api = { getVodInfo: jest.fn(), getSeriesInfo: jest.fn() };
    const playlist = {
        _id: movie.playlist_id,
        serverUrl: 'https://portal.example.test',
        username: 'synthetic',
        password: 'synthetic',
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamApiService, useValue: api },
            {
                provide: DashboardDataService,
                useValue: { playlists: () => [playlist] },
            },
        ],
    });
    const artwork = TestBed.runInInjectionContext(createDashboardAddedArtwork);
    return { api, artwork };
}

describe('Recently added hero artwork', () => {
    it('shares an in-flight movie request across reloads but not replacements', async () => {
        const { api, artwork } = setup();
        api.getVodInfo.mockResolvedValue({
            info: { movie_image: cover, backdrop_path: wide },
        });
        const reload = { ...movie };
        await Promise.all([artwork.request(movie), artwork.request(reload)]);
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(artwork.get(reload)).toEqual({
            backdrops: [wide],
            posters: [cover],
        });
        expect(artwork.get({ ...movie, id: 8 })).toBeUndefined();
    });

    it('keeps usable series artwork and drops placeholder URLs', async () => {
        const { api, artwork } = setup();
        const series = { ...movie, type: 'series' as const };
        api.getSeriesInfo.mockResolvedValue({
            info: { backdrop_path: [null, 'N/A', wide], cover },
        });
        await artwork.request(series);
        expect(artwork.get(series)).toEqual({
            backdrops: [wide],
            posters: [cover],
        });
        expect(api.getVodInfo).not.toHaveBeenCalled();
    });

    it('skips unavailable sources and does not retry failed requests on rotation', async () => {
        const { api, artwork } = setup();
        api.getVodInfo.mockRejectedValue(new Error('offline'));
        await artwork.request({ ...movie, playlist_id: 'removed' });
        await artwork.request({ ...movie, xtream_id: 0 });
        expect(api.getVodInfo).not.toHaveBeenCalled();
        await artwork.request(movie);
        await artwork.request({ ...movie });
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(artwork.get(movie)).toBeUndefined();
    });

    it('aborts on leaving the dashboard and ignores late responses', async () => {
        const { api, artwork } = setup();
        api.getVodInfo.mockResolvedValue({ info: { cover_big: cover } });
        const pending = artwork.request(movie);
        TestBed.resetTestingModule();
        await pending;
        expect(api.getVodInfo.mock.calls[0][2].signal.aborted).toBe(true);
        expect(artwork.get(movie)).toBeUndefined();
    });
});
