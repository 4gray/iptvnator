import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of, Subject } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import { StalkerCollectionMetadataService } from '@iptvnator/portal/stalker/data-access';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import type {
    M3uFavoriteChannel,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import {
    DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY,
    M3U_FAVORITE_REFRESH_DELAY_MS,
} from './dashboard-m3u-favorite-loads';
import { DashboardSeriesEpisodesService } from './dashboard-series-episodes.service';

const source: PlaylistMeta = {
    _id: 'synthetic-source',
    title: 'Synthetic source',
    count: 1,
    autoRefresh: false,
    importDate: '2026-01-01',
    favorites: ['https://media.example.test/live'],
};
const saved: M3uFavoriteChannel[] = [
    {
        favoriteId: 'https://media.example.test/live',
        favoriteIndex: 0,
        channel: {
            id: 'synthetic-channel',
            name: 'Synthetic channel',
            url: 'https://media.example.test/live',
            group: { title: '' },
            tvg: { id: '', name: '', url: '', logo: '', rec: '' },
            http: { referrer: '', 'user-agent': '', origin: '' },
            radio: 'false',
        },
    },
];

/** Past the refresh delay of a list that is already shown. */
async function settle() {
    await jest.advanceTimersByTimeAsync(M3U_FAVORITE_REFRESH_DELAY_MS + 1);
}

describe('Dashboard M3U persistence acknowledgements', () => {
    let service: DashboardDataService;
    let membership: FavoriteChannelMembershipEvents;
    let playlists: ReturnType<typeof signal<PlaylistMeta[]>>;
    let resolved: jest.Mock;

    afterEach(() => jest.useRealTimers());

    beforeEach(() => {
        jest.useFakeTimers();
        playlists = signal([source]);
        resolved = jest.fn(() => of([]));
        TestBed.configureTestingModule({
            providers: [
                DashboardDataService,
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectAllPlaylistsMeta
                                ? playlists
                                : signal(true),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getM3uFavoriteChannels: resolved },
                },
                {
                    provide: DatabaseService,
                    useValue: { getAllGlobalFavorites: async () => [] },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsPortalActivityStorage: true },
                },
                { provide: UnifiedRecentDataService, useValue: {} },
                {
                    provide: StalkerCollectionMetadataService,
                    useValue: { project: (playlist: PlaylistMeta) => playlist },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: {} },
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: {} },
                {
                    provide: DashboardSeriesEpisodesService,
                    useValue: {
                        episodes: signal(new Map()),
                        request: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        onLangChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
            ],
        });
        service = TestBed.inject(DashboardDataService);
        membership = TestBed.inject(FavoriteChannelMembershipEvents);
    });

    function acknowledge() {
        membership.notify({
            sourceType: 'm3u',
            playlistId: source._id,
            streamUrl: saved[0].channel.url,
        });
    }

    it('replaces an optimistic empty cache after the favorite write commits', async () => {
        await service.reloadGlobalFavorites();
        expect(service.globalFavoriteItems()).toEqual([]);
        resolved.mockReturnValue(of(saved));

        acknowledge();
        await settle();

        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );
        expect(resolved).toHaveBeenCalledTimes(2);
    });

    it('ignores a pre-acknowledgement read that returns after the committed favorite', async () => {
        await service.reloadGlobalFavorites();
        playlists.set([{ ...source, updateDate: Date.UTC(2026, 0, 2) }]);
        const stale = new Subject<M3uFavoriteChannel[]>();
        resolved.mockReturnValueOnce(stale).mockReturnValue(of(saved));
        const oldRead = service.reloadGlobalFavorites();
        // The refresh has waited out its delay and its read is in flight.
        await settle();
        acknowledge();
        await settle();
        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );

        stale.next([]);
        stale.complete();
        await oldRead;
        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );
        await service.reloadGlobalFavorites();
        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );
        expect(resolved).toHaveBeenCalledTimes(3);
    });

    it('reads once for an optimistic change, its acknowledgement and the events that follow', async () => {
        await service.reloadGlobalFavorites();
        resolved.mockClear();
        resolved.mockReturnValue(of(saved));

        // Optimistic store update (a new fingerprint, so its refresh is
        // waiting), then the write acknowledgement and the window event,
        // all before the refresh delay has passed.
        playlists.set([
            {
                ...source,
                favorites: [
                    ...(source.favorites ?? []),
                    'https://media.example.test/second',
                ],
            },
        ]);
        const optimistic = service.reloadGlobalFavorites();
        acknowledge();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(resolved).not.toHaveBeenCalled();
        await settle();
        await optimistic;

        expect(resolved).toHaveBeenCalledTimes(1);
        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );
    });

    it('reads on every request again with the kill switch', async () => {
        localStorage.setItem(
            DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY,
            'off'
        );
        try {
            await service.reloadGlobalFavorites();
            resolved.mockClear();
            resolved.mockReturnValue(of(saved));

            acknowledge();
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            for (let i = 0; i < 40; i++) await Promise.resolve();

            expect(resolved.mock.calls.length).toBeGreaterThan(1);
        } finally {
            localStorage.removeItem(
                DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY
            );
        }
    });

    it('keeps other sources cached when one source acknowledges a write', async () => {
        const other = { ...source, _id: 'synthetic-other' };
        playlists.set([source, other]);
        resolved.mockImplementation((id: string) =>
            of(id === source._id ? [] : saved)
        );
        await service.reloadGlobalFavorites();
        resolved.mockReturnValue(of(saved));

        acknowledge();
        await settle();

        expect(resolved.mock.calls.map(([id]) => id)).toEqual([
            source._id,
            other._id,
            source._id,
        ]);
        expect(service.globalFavoriteItems()).toHaveLength(2);
    });

    it('does not start dashboard reads before the dashboard is activated', async () => {
        resolved.mockReturnValue(of(saved));
        acknowledge();
        await settle();
        expect(resolved).not.toHaveBeenCalled();

        await service.reloadGlobalFavorites();
        expect(service.globalFavoriteItems().map((item) => item.title)).toEqual(
            ['Synthetic channel']
        );
    });
});
