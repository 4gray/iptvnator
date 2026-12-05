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

it('hydrates a remotely refreshed M3U source with the scoped history projection', async () => {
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
            of({ ...projected, recentlyViewed: [{ id: 'default-channel' }] })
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
    await Promise.resolve();
    expect(dispatch).toHaveBeenCalledWith(
        PlaylistActions.hydrateSharedPlaylist({
            playlistId: 'source',
            playlist: projected,
        })
    );
    changes.complete();
    injector.destroy();
});
