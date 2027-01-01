import {
    Injector,
    runInInjectionContext,
    EnvironmentInjector,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { Router } from '@angular/router';
import { PlaylistsService } from '@iptvnator/services';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { of, Subject } from 'rxjs';
import { initializeSourceSync } from './source-sync-runtime';
import { setActivePersonalScope } from '@iptvnator/services/profiles';

afterEach(() => setActivePersonalScope('shared'));

it.each(['current', 'switched', 'returned'])(
    'publishes a remotely refreshed M3U projection only for its owner: %s',
    async (mode) => {
        localStorage.clear();
        const changes = new Subject<void>();
        const dispatch = jest.fn();
        const projected = {
            _id: 'source',
            title: 'Synthetic source',
            count: 0,
            importDate: '2026-01-01',
            lastUsage: '2026-01-01',
            autoRefresh: false,
            playlist: { items: [] },
            recentlyViewed: [{ id: 'profile-channel' }],
        };
        const playlists = {
            getPlaylistById: jest.fn(() =>
                of({
                    ...projected,
                    recentlyViewed: [{ id: 'default-channel' }],
                })
            ),
            getProjectedPlaylist: jest.fn(() => of(projected)),
        };
        const injector = Injector.create({
            providers: [
                { provide: Store, useValue: { dispatch } },
                {
                    provide: Router,
                    useValue: { url: '/workspace/playlists/source' },
                },
                { provide: PlaylistsService, useValue: playlists },
                { provide: EnvironmentInjector, useValue: {} },
                {
                    provide: SourceSyncService,
                    useValue: {
                        changes,
                        initialize: async () => undefined,
                        sourceIds: () => new Set(['source']),
                    },
                },
            ],
        });
        await runInInjectionContext(injector, initializeSourceSync);
        changes.next();
        if (mode !== 'current')
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
        if (mode === 'returned') setActivePersonalScope('shared');
        await Promise.resolve();
        const hydrated = dispatch.mock.calls.filter(
            ([action]) =>
                action.type === PlaylistActions.hydrateSharedPlaylist.type
        );
        expect(hydrated).toEqual(
            mode === 'current'
                ? [
                      [
                          PlaylistActions.hydrateSharedPlaylist({
                              playlistId: 'source',
                              playlist: projected,
                          }),
                      ],
                  ]
                : []
        );
        changes.complete();
        injector.destroy();
    }
);
