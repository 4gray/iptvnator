import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { Actions } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { EpgService } from '@iptvnator/epg/data-access';
import {
    EpgSourceSettingsService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import type { PlaylistMetaUpdate } from '@iptvnator/shared/interfaces';
import { EMPTY, of, Subject } from 'rxjs';
import { PlaylistActions } from './actions';
import { PlaylistEffects } from './effects';
import * as playlistEpgService from './playlist-epg-service';

describe('PlaylistEffects updatePlaylistMeta$', () => {
    const playlist = {
        _id: 'stalker-1',
        title: 'Portal',
        count: 0,
        importDate: '',
        portalUrl: 'https://portal.example.com/server/load.php',
    } as PlaylistMetaUpdate;

    let actions$: Subject<unknown>;
    let updatePlaylistMeta: jest.Mock;
    let fetchEpg: jest.Mock;
    let sourceRevision: number;
    let effects: PlaylistEffects;

    beforeEach(() => {
        actions$ = new Subject();
        updatePlaylistMeta = jest.fn(() => of(undefined));
        fetchEpg = jest.fn();
        sourceRevision = 0;
        const permissiveParent = {
            get: () => ({}),
        } as unknown as Injector;
        const injector = Injector.create({
            parent: permissiveParent,
            providers: [
                { provide: Actions, useValue: new Actions(actions$) },
                { provide: Store, useValue: { select: () => EMPTY } },
                {
                    provide: PlaylistsService,
                    useValue: { updatePlaylistMeta },
                },
                { provide: EpgService, useValue: { fetchEpg } },
                {
                    provide: EpgSourceSettingsService,
                    useValue: {
                        revision: () => sourceRevision,
                        retainCurrentSources: (
                            urls: string[],
                            revision: number
                        ) => (revision === sourceRevision ? urls : []),
                    },
                },
                { provide: Router, useValue: {} },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: () => ({ epgUrl: [] }) },
                },
            ],
        });

        effects = runInInjectionContext(injector, () => new PlaylistEffects());
        effects.updatePlaylistMeta$.subscribe();
    });

    it('skips persistence when an awaited owner already saved the update', () => {
        actions$.next(
            PlaylistActions.updatePlaylistMeta({
                playlist,
                persist: false,
            })
        );

        expect(updatePlaylistMeta).not.toHaveBeenCalled();
    });

    it('persists ordinary metadata updates', () => {
        actions$.next(PlaylistActions.updatePlaylistMeta({ playlist }));

        expect(updatePlaylistMeta).toHaveBeenCalledWith(playlist);
    });

    it('fetches already-persisted M3U EPG changes without repeating persistence or duplicate fetches', async () => {
        const guide = 'https://guide.example.test/saved.xml';
        const saved = {
            ...playlist,
            _id: 'm3u',
            portalUrl: undefined,
            epgUrls: [guide],
            manualEpgUrls: [guide],
        };
        actions$.next(
            PlaylistActions.updatePlaylistMeta({
                playlist: saved,
                persist: false,
            })
        );
        expect(updatePlaylistMeta).not.toHaveBeenCalled();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchEpg).toHaveBeenCalledWith([guide]);
        actions$.next(
            PlaylistActions.updatePlaylistMeta({
                playlist: saved,
                persist: false,
            })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchEpg).toHaveBeenCalledTimes(1);
    });

    it('drops a retired guide while loading the EPG service', async () => {
        actions$.next(
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    ...playlist,
                    portalUrl: undefined,
                    epgUrls: ['https://guide.example.test/retired.xml'],
                },
                persist: false,
            })
        );
        sourceRevision++;

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchEpg).not.toHaveBeenCalled();
    });

    it('can retry the same guide after the EPG service fails to load', async () => {
        const load = jest
            .spyOn(playlistEpgService, 'getPlaylistEpgService')
            .mockImplementationOnce(() => {
                throw new Error('Synthetic load error');
            });
        const log = jest.spyOn(console, 'error').mockReturnValue(undefined);
        try {
            const guide = 'https://guide.example.test/retry.xml';
            const action = PlaylistActions.updatePlaylistMeta({
                playlist: {
                    ...playlist,
                    portalUrl: undefined,
                    epgUrls: [guide],
                },
                persist: false,
            });

            actions$.next(action);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(fetchEpg).not.toHaveBeenCalled();

            actions$.next(action);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(fetchEpg).toHaveBeenCalledWith([guide]);
        } finally {
            load.mockRestore();
            log.mockRestore();
        }
    });

    it('does not cancel an older write when an awaited owner publishes saved metadata', async () => {
        const write = new Subject<undefined>();
        updatePlaylistMeta.mockReturnValue(write);
        const first = {
            ...playlist,
            _id: 'first-m3u',
            portalUrl: undefined,
            epgUrls: ['https://guide.example.test/first.xml'],
        };
        const saved = {
            ...first,
            _id: 'saved-m3u',
            epgUrls: ['https://guide.example.test/saved.xml'],
        };
        actions$.next(PlaylistActions.updatePlaylistMeta({ playlist: first }));
        actions$.next(
            PlaylistActions.updatePlaylistMeta({
                playlist: saved,
                persist: false,
            })
        );
        write.next(undefined);
        write.complete();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(updatePlaylistMeta).toHaveBeenCalledTimes(1);
        expect(fetchEpg).toHaveBeenCalledWith(first.epgUrls);
        expect(fetchEpg).toHaveBeenCalledWith(saved.epgUrls);
    });
});
