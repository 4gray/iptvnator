import { signal } from '@angular/core';
import { of } from 'rxjs';
import type { Channel, Playlist } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import { M3uFavoriteLoadCoalescer } from './dashboard-m3u-favorite-loads';

const household = {
    id: 'synthetic-household',
    name: 'Synthetic Default channel',
    url: 'https://media.example.test/default',
} as Channel;
const personal = {
    id: 'synthetic-personal',
    name: 'Synthetic profile channel',
    url: 'https://media.example.test/personal',
} as Channel;
const source = {
    _id: 'synthetic-source',
    title: 'Synthetic source',
    favorites: [personal.url],
    importDate: '2026-01-01',
    playlist: { items: [household, personal] },
} as Playlist;

function setup(projected: string[] | null, resolved = true) {
    const raw = jest.fn(() =>
        of(
            resolved
                ? [
                      {
                          favoriteId: household.url,
                          favoriteIndex: 0,
                          channel: household,
                      },
                  ]
                : []
        )
    );
    const read = jest.fn(() => of({ ...source, favorites: [household.url] }));
    const project = jest.fn(async () => ({
        ...source,
        favorites: projected ?? [household.url],
    }));
    const service: DashboardDataService = Object.assign(
        Object.create(DashboardDataService.prototype),
        {
            profileEpoch: signal(0),
            m3uFavoritesCache: new Map(),
            m3uFavoriteRevisions: new Map(),
            m3uFavoriteLoads: new M3uFavoriteLoadCoalescer(),
            playlistsService: {
                getM3uFavoriteChannels: raw,
                getPlaylistById: read,
            },
            favoriteSync: { active: () => projected !== null, project },
        }
    );
    return {
        load: () => service['loadM3uPlaylistFavorites'](source),
        raw,
        read,
        project,
    };
}

it.each([true, false])(
    'uses the scoped M3U projection instead of Default SQLite membership, raw populated=%s',
    async (populated) => {
        const f = setup([personal.url], populated);
        expect((await f.load()).map((item) => item.title)).toEqual([
            personal.name,
        ]);
        expect(f.raw).not.toHaveBeenCalled();
        expect(f.project).toHaveBeenCalledTimes(1);
    }
);

it('keeps an empty personal M3U projection empty even when Default has favorites', async () => {
    const f = setup([]);
    expect(await f.load()).toEqual([]);
    expect(f.raw).not.toHaveBeenCalled();
});

it('preserves the SQLite shortcut when raw Default membership is authoritative', async () => {
    const f = setup(null);
    expect((await f.load()).map((item) => item.title)).toEqual([
        household.name,
    ]);
    expect(f.raw).toHaveBeenCalledWith(source._id);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.project).not.toHaveBeenCalled();
});
