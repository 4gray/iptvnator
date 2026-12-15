import {
    applyM3uFavoriteMutation,
    type M3uFavoriteMutation,
} from '@iptvnator/shared/interfaces';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { ProfileStateUnavailableError } from '@iptvnator/services/profiles/active-scope';
import { Injector, runInInjectionContext } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import { Router } from '@angular/router';
import { Actions } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import type { Channel } from '@iptvnator/shared/interfaces';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { FavoritesActions } from './actions';
import { PlaylistEffects } from './effects';
import {
    selectActivePlaylistId,
    selectFavorites,
    selectFavoritesReady,
} from './selectors';

describe('PlaylistEffects persistFavorites$', () => {
    let activePlaylist: BehaviorSubject<string>;
    let optimistic: BehaviorSubject<string[]>;
    let ready: BehaviorSubject<boolean>;
    let dispatch: jest.Mock;
    let getProjectedPlaylist: jest.Mock;
    let actions$: Subject<unknown>;
    let mutateM3uFavorites: jest.Mock;
    let storedFavorites: string[];
    let notifications: { success: jest.Mock; error: jest.Mock };
    let favoriteMembership: FavoriteChannelMembershipEvents;

    function setup(afterToggle: string[]) {
        actions$ = new Subject();
        activePlaylist = new BehaviorSubject('p1');
        optimistic = new BehaviorSubject(afterToggle);
        ready = new BehaviorSubject(true);
        dispatch = jest.fn((action) => {
            if (action.type === FavoritesActions.hydrateFavorites.type)
                optimistic.next(action.channelIds);
        });
        getProjectedPlaylist = jest.fn(() => of({ _id: 'p1', favorites: [] }));
        notifications = { success: jest.fn(), error: jest.fn() };
        favoriteMembership = new FavoriteChannelMembershipEvents();
        mutateM3uFavorites = jest.fn(
            (_id: string, mutation: M3uFavoriteMutation) => {
                storedFavorites = applyM3uFavoriteMutation(
                    storedFavorites,
                    mutation
                ) as string[];
                return of({ _id: 'p1', favorites: storedFavorites });
            }
        );
        const injector = Injector.create({
            parent: { get: () => ({}) } as unknown as Injector,
            providers: [
                { provide: Actions, useValue: new Actions(actions$) },
                {
                    provide: Store,
                    useValue: {
                        dispatch,
                        select: (selector: unknown) =>
                            selector === selectActivePlaylistId
                                ? activePlaylist
                                : selector === selectFavoritesReady
                                  ? ready
                                  : selector === selectFavorites
                                    ? optimistic
                                    : of(undefined),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        mutateM3uFavorites,
                        getProjectedPlaylist,
                    },
                },
                { provide: EpgService, useValue: { fetchEpg: jest.fn() } },
                { provide: Router, useValue: {} },
                { provide: NotificationService, useValue: notifications },
                {
                    provide: FavoriteChannelMembershipEvents,
                    useValue: favoriteMembership,
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: () => ({ epgUrl: [] }) },
                },
            ],
        });
        const effects = runInInjectionContext(
            injector,
            () => new PlaylistEffects()
        );
        effects.persistFavorites$.subscribe();
    }

    afterEach(() => setActivePersonalScope('shared'));

    it('does not persist a toggle until incoming membership has hydrated', async () => {
        storedFavorites = [];
        setup([channel.url]);
        ready.next(false);
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mutateM3uFavorites).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
        ready.next(true);
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mutateM3uFavorites).toHaveBeenCalledTimes(1);
    });

    it.each(['toggle', 'reorder'])(
        'reconciles a refused %s and keeps the effect listening',
        async (mode) => {
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            storedFavorites = [];
            setup([channel.url]);
            mutateM3uFavorites.mockReturnValueOnce(
                throwError(() => new ProfileStateUnavailableError())
            );
            const action =
                mode === 'toggle'
                    ? FavoritesActions.updateFavorites({ channel })
                    : FavoritesActions.setFavorites({
                          channelIds: [channel.url],
                      });
            actions$.next(action);
            await new Promise((done) => setTimeout(done, 0));
            expect(dispatch).toHaveBeenCalledWith(
                FavoritesActions.hydrateFavorites({
                    playlistId: 'p1',
                    channelIds: [],
                })
            );
            expect(notifications.error).toHaveBeenCalledWith(
                'FAVORITES_SYNC.ERROR'
            );
            expect(notifications.success).not.toHaveBeenCalled();
            actions$.next(action);
            await new Promise((done) => setTimeout(done, 0));
            expect(mutateM3uFavorites).toHaveBeenCalledTimes(2);
        }
    );

    it.each(['before lazy load', 'during persistence'])(
        'does not reconcile a refused favorite in another profile, %s',
        async (stage) => {
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            storedFavorites = [];
            setup([channel.url]);
            const write = new Subject<void>();
            mutateM3uFavorites.mockReturnValueOnce(write);
            actions$.next(FavoritesActions.updateFavorites({ channel }));
            if (stage === 'during persistence')
                await new Promise((done) => setTimeout(done, 0));
            setActivePersonalScope('shared');
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            write.error(new ProfileStateUnavailableError());
            await new Promise((done) => setTimeout(done, 0));
            expect(dispatch).not.toHaveBeenCalled();
            expect(notifications.error).not.toHaveBeenCalled();
            expect(notifications.success).not.toHaveBeenCalled();
            if (stage === 'before lazy load')
                expect(mutateM3uFavorites).not.toHaveBeenCalled();
        }
    );

    it('keeps a newer optimistic heart while an older durable write completes, including its undo', async () => {
        storedFavorites = [];
        setup([]);
        const first = new Subject<{ _id: string; favorites: string[] }>();
        const second = new Subject<{ _id: string; favorites: string[] }>();
        const third = new Subject<{ _id: string; favorites: string[] }>();
        mutateM3uFavorites
            .mockReturnValueOnce(first)
            .mockReturnValueOnce(second)
            .mockReturnValueOnce(third);
        const other = {
            ...channel,
            id: 'synthetic-second',
            url: 'https://streams.example.test/second',
        };
        const toggle = (item: Channel) => {
            const current = optimistic.value;
            optimistic.next(
                current.includes(item.url)
                    ? current.filter((url) => url !== item.url)
                    : [...current, item.url]
            );
            actions$.next(FavoritesActions.updateFavorites({ channel: item }));
        };
        toggle(channel);
        await new Promise((resolve) => setTimeout(resolve, 0));
        toggle(other);
        await new Promise((resolve) => setTimeout(resolve, 0));
        first.next({ _id: 'p1', favorites: [channel.url] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(optimistic.value).toEqual([channel.url, other.url]);
        expect(dispatch).not.toHaveBeenCalled();
        toggle(other);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const undo = mutateM3uFavorites.mock.calls[2][1];
        expect(
            applyM3uFavoriteMutation([channel.url, other.url], undo)
        ).toEqual([channel.url]);
        second.next({ _id: 'p1', favorites: [channel.url, other.url] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(optimistic.value).toEqual([channel.url]);
        third.next({ _id: 'p1', favorites: [channel.url] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(optimistic.value).toEqual([channel.url]);
    });

    it('reconciles independent playlists even when the newer source finishes first', async () => {
        storedFavorites = [];
        setup([channel.url]);
        const first = new Subject<{ _id: string; favorites: string[] }>();
        const second = new Subject<{ _id: string; favorites: string[] }>();
        mutateM3uFavorites
            .mockReturnValueOnce(first)
            .mockReturnValueOnce(second);
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        activePlaylist.next('p2');
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        second.next({ _id: 'p2', favorites: [channel.url] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        first.next({ _id: 'p1', favorites: [channel.url] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(
            dispatch.mock.calls.map(([action]) => action.playlistId)
        ).toEqual(['p2', 'p1']);
    });

    it('republishes a newer successful edit after an older failed edit recovery read', async () => {
        storedFavorites = [];
        setup([channel.url]);
        const recovery = new Subject<{ _id: string; favorites: string[] }>();
        getProjectedPlaylist.mockReturnValueOnce(recovery);
        mutateM3uFavorites.mockReturnValueOnce(
            throwError(() => new Error('offline'))
        );
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((done) => setTimeout(done, 0));
        const newer = new Subject<{ _id: string; favorites: string[] }>();
        mutateM3uFavorites.mockReturnValueOnce(newer);
        actions$.next(
            FavoritesActions.setFavorites({
                channelIds: ['https://streams.example/newer'],
            })
        );
        await new Promise((done) => setTimeout(done, 0));
        recovery.next({ _id: 'p1', favorites: [] });
        recovery.complete();
        await new Promise((done) => setTimeout(done, 0));
        newer.next({ _id: 'p1', favorites: ['https://streams.example/newer'] });
        newer.complete();
        await new Promise((done) => setTimeout(done, 0));
        expect(dispatch).toHaveBeenLastCalledWith(
            FavoritesActions.hydrateFavorites({
                playlistId: 'p1',
                channelIds: ['https://streams.example/newer'],
            })
        );
    });

    it('skips missing-playlist recovery and keeps accepting favorite edits for another source', async () => {
        storedFavorites = [];
        setup([channel.url]);
        mutateM3uFavorites.mockReturnValueOnce(
            throwError(() => new Error('source deleted'))
        );
        getProjectedPlaylist.mockReturnValueOnce(of(undefined));
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((done) => setTimeout(done, 0));
        expect(dispatch).not.toHaveBeenCalled();
        activePlaylist.next('p2');
        mutateM3uFavorites.mockReturnValueOnce(
            of({ _id: 'p2', favorites: [channel.url] })
        );
        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((done) => setTimeout(done, 0));
        expect(mutateM3uFavorites).toHaveBeenCalledTimes(2);
        expect(dispatch).toHaveBeenLastCalledWith(
            FavoritesActions.hydrateFavorites({
                playlistId: 'p2',
                channelIds: [channel.url],
            })
        );
    });

    const channel = {
        id: 'legacy-channel-a',
        url: 'https://streams.example/live-a',
    } as Channel;

    it("adds the toggled channel to the stored favorites, keeping others'", async () => {
        // This device's state did not know about the other favorite yet.
        storedFavorites = ['https://streams.example/live-b'];
        setup([channel.url]);

        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((done) => setTimeout(done, 0));

        expect(mutateM3uFavorites).toHaveBeenCalledWith('p1', {
            kind: 'add',
            url: channel.url,
            channelId: channel.id,
        });
        expect(storedFavorites).toEqual([
            'https://streams.example/live-b',
            channel.url,
        ]);
        expect(notifications.success).toHaveBeenCalledWith(
            'CHANNELS.FAVORITES_UPDATED'
        );
    });

    it('removes both stored aliases for the toggled channel and publishes its durable removal', async () => {
        const other = 'https://streams.example/live-b';
        storedFavorites = [channel.id, channel.url, other];
        setup([]);
        const removed = jest.fn();
        favoriteMembership.changed$.subscribe(removed);

        actions$.next(FavoritesActions.updateFavorites({ channel }));
        await new Promise((done) => setTimeout(done, 0));

        expect(storedFavorites).toEqual([other]);
        expect(removed).toHaveBeenCalledWith({
            sourceType: 'm3u',
            playlistId: 'p1',
            streamUrl: channel.url,
        });
    });

    it('applies a reorder to the stored favorites', async () => {
        // Another device added 'http://new' and removed 'http://gone'.
        storedFavorites = ['http://a', 'http://b', 'http://new'];
        setup([]);

        actions$.next(
            FavoritesActions.setFavorites({
                channelIds: ['http://b', 'http://gone', 'http://a'],
            })
        );

        await new Promise((done) => setTimeout(done, 0));
        expect(storedFavorites).toEqual(['http://b', 'http://a', 'http://new']);
    });
});
