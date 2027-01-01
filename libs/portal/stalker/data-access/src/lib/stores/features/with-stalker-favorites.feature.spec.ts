import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistsService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerContentType } from '../stalker-store.contracts';
import { withStalkerFavorites } from './with-stalker-favorites.feature';

const SUCCESS_TOAST = expect.objectContaining({
    politeness: 'polite',
    panelClass: expect.arrayContaining(['app-notification--success']),
});

const PLAYLIST = {
    _id: 'portal-1',
    title: 'Demo Stalker',
    count: 0,
    autoRefresh: false,
    importDate: '2026-04-14T00:00:00.000Z',
    portalUrl: 'http://demo.example/stalker_portal/server/load.php',
    macAddress: '00:1A:79:00:00:01',
} as PlaylistMeta;

const TestFavoritesStore = signalStore(
    withState<{
        currentPlaylist: PlaylistMeta | undefined;
        selectedContentType: StalkerContentType;
    }>({
        currentPlaylist: PLAYLIST,
        selectedContentType: 'vod',
    }),
    withMethods((store) => ({
        setCurrentPlaylist(playlist: PlaylistMeta | undefined) {
            patchState(store, { currentPlaylist: playlist });
        },
        setSelectedContentType(type: StalkerContentType) {
            patchState(store, { selectedContentType: type });
        },
    })),
    withStalkerFavorites()
);

describe('withStalkerFavorites', () => {
    let store: InstanceType<typeof TestFavoritesStore>;
    let playlistService: {
        addPortalFavorite: jest.Mock;
        removeFromPortalFavorites: jest.Mock;
    };
    let snackBar: { open: jest.Mock };
    let ngrxStore: { dispatch: jest.Mock };

    beforeEach(() => {
        playlistService = {
            addPortalFavorite: jest.fn(() =>
                of({ favorites: [{ id: '42', title: 'Movie Title' }] })
            ),
            removeFromPortalFavorites: jest.fn(() => of({ favorites: [] })),
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        ngrxStore = { dispatch: jest.fn() };

        TestBed.configureTestingModule({
            providers: [
                TestFavoritesStore,
                { provide: PlaylistsService, useValue: playlistService },
                { provide: LazySnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
                { provide: Store, useValue: ngrxStore },
            ],
        });

        store = TestBed.inject(TestFavoritesStore);
    });

    describe('addToFavorites', () => {
        it('keeps a valid id when the provider sends a blank stream_id', () => {
            // `??` would keep the blank value and leave the stored row with
            // no provider identity at all.
            store.addToFavorites({
                stream_id: '',
                id: 'channel-7',
                name: 'Blank stream id',
                category_id: '17',
            });

            expect(playlistService.addPortalFavorite).toHaveBeenCalledWith(
                'portal-1',
                expect.objectContaining({ id: 'channel-7' })
            );
        });

        it('persists the favorite with a normalized payload and syncs playlist meta', () => {
            const onDone = jest.fn();

            store.addToFavorites(
                {
                    stream_id: 42,
                    id: 'ignored-id',
                    name: 'Movie Title',
                    category_id: '17',
                },
                onDone
            );

            expect(playlistService.addPortalFavorite).toHaveBeenCalledWith(
                'portal-1',
                expect.objectContaining({
                    id: 42,
                    name: 'Movie Title',
                    category_id: '17',
                    added_at: expect.any(Number),
                })
            );
            expect(ngrxStore.dispatch).toHaveBeenCalledWith(
                PlaylistActions.updatePlaylistMeta({
                    persist: false,
                    playlist: {
                        _id: 'portal-1',
                        favorites: [{ id: '42', title: 'Movie Title' }],
                    } as PlaylistMeta,
                })
            );
            expect(snackBar.open).toHaveBeenCalledWith(
                'PORTALS.ADDED_TO_FAVORITES',
                undefined,
                SUCCESS_TOAST
            );
            expect(onDone).toHaveBeenCalled();
        });

        it('falls back to the selected content type when the category id is blank', () => {
            store.setSelectedContentType('itv');

            store.addToFavorites({ id: '9', category_id: '  ' });

            expect(playlistService.addPortalFavorite).toHaveBeenCalledWith(
                'portal-1',
                expect.objectContaining({
                    id: '9',
                    category_id: 'itv',
                })
            );
        });

        it('keeps an inline series marker in the VOD catalog', () => {
            store.addToFavorites({
                id: '88',
                title: 'Inline Series',
                category_id: '17',
                series: true,
            });

            expect(playlistService.addPortalFavorite).toHaveBeenCalledWith(
                'portal-1',
                expect.objectContaining({
                    id: '88',
                    favoriteContentType: 'vod',
                    series: true,
                })
            );
        });

        it('falls back to the item id when no stream id is present', () => {
            store.addToFavorites({ id: '77', name: 'Channel' });

            expect(playlistService.addPortalFavorite).toHaveBeenCalledWith(
                'portal-1',
                expect.objectContaining({ id: '77' })
            );
        });

        it('does nothing when no portal playlist is active', () => {
            const onDone = jest.fn();
            store.setCurrentPlaylist(undefined);

            store.addToFavorites({ id: '9' }, onDone);

            expect(playlistService.addPortalFavorite).not.toHaveBeenCalled();
            expect(ngrxStore.dispatch).not.toHaveBeenCalled();
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(onDone).not.toHaveBeenCalled();
        });
    });

    describe('removeFromFavorites', () => {
        it('publishes the radio reference after the write is acknowledged', () => {
            store.setSelectedContentType('radio');
            const write = new Subject<{ favorites: never[] }>();
            playlistService.removeFromPortalFavorites.mockReturnValue(write);
            const removed = jest.fn();
            const subscription = TestBed.inject(
                FavoriteChannelMembershipEvents
            ).changed$.subscribe(removed);

            try {
                store.removeFromFavorites('42', undefined, { id: '42' });
                expect(removed).not.toHaveBeenCalled();
                write.next({ favorites: [] });
                write.complete();
                expect(removed).toHaveBeenCalledWith({
                    sourceType: 'stalker',
                    playlistId: PLAYLIST._id,
                    stalkerId: '42',
                    radio: 'true',
                });
            } finally {
                subscription.unsubscribe();
            }
        });

        it('carries the selected kind when a removal context has a numeric category', () => {
            store.removeFromFavorites('42', undefined, {
                id: '42',
                category_id: '17',
                title: 'Synthetic movie',
            });
            expect(
                playlistService.removeFromPortalFavorites
            ).toHaveBeenCalledWith(
                'portal-1',
                '42',
                expect.objectContaining({
                    favoriteContentType: 'vod',
                    category_id: '17',
                })
            );
            store.setSelectedContentType('series');
            store.removeFromFavorites('42', undefined, {
                id: '42',
                category_id: '17',
            });
            expect(
                playlistService.removeFromPortalFavorites
            ).toHaveBeenLastCalledWith(
                'portal-1',
                '42',
                expect.objectContaining({ favoriteContentType: 'series' })
            );
        });

        it('removes the favorite and syncs the emptied playlist meta', () => {
            const onDone = jest.fn();

            store.removeFromFavorites('42', onDone);

            expect(
                playlistService.removeFromPortalFavorites
            ).toHaveBeenCalledWith('portal-1', '42', undefined);
            expect(ngrxStore.dispatch).toHaveBeenCalledWith(
                PlaylistActions.updatePlaylistMeta({
                    persist: false,
                    playlist: {
                        _id: 'portal-1',
                        favorites: [],
                    } as Partial<PlaylistMeta> as PlaylistMeta,
                })
            );
            expect(snackBar.open).toHaveBeenCalledWith(
                'PORTALS.REMOVED_FROM_FAVORITES',
                undefined,
                SUCCESS_TOAST
            );
            expect(onDone).toHaveBeenCalled();
        });

        it('does nothing when no portal playlist is active', () => {
            const onDone = jest.fn();
            store.setCurrentPlaylist(undefined);

            store.removeFromFavorites('42', onDone);

            expect(
                playlistService.removeFromPortalFavorites
            ).not.toHaveBeenCalled();
            expect(ngrxStore.dispatch).not.toHaveBeenCalled();
            expect(onDone).not.toHaveBeenCalled();
        });
    });
});
