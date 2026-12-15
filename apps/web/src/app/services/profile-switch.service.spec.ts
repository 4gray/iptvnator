import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { of } from 'rxjs';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { createInlinePlaybackPositionWriter } from '@iptvnator/portal/shared/util';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import { PlaylistsService } from '@iptvnator/services';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    activePersonalScope,
    setActivePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { ActivitySyncRuntime } from './activity-sync-runtime';
import { FavoritesSyncRuntime } from './favorites-sync-runtime';
import { HistorySyncRuntime } from './history-sync-runtime';
import { ProfileSwitchService } from './profile-switch.service';
import { ProfilesRuntime } from './profiles-runtime';

const KIDS: PersonalScope = 'profile:11111111-1111-4111-8111-111111111111';

function setup(initialScope: PersonalScope = 'shared') {
    setActivePersonalScope(initialScope);
    const log: string[] = [];
    const note = (name: string) => () => {
        log.push(`${name}@${activePersonalScope()}`);
        return Promise.resolve();
    };
    const activity = {
        refresh: jest.fn(note('activity.refresh')),
        client: {
            flush: jest.fn(note('activity.flush')),
            stopDelivery: jest.fn(note('activity.stop')),
        },
    };
    const favorites = {
        refresh: jest.fn(note('favorites.refresh')),
        project: jest.fn(async (p: unknown) => p),
        client: { flush: jest.fn(note('favorites.flush')) },
    };
    const history = {
        refresh: jest.fn(note('history.refresh')),
        client: {
            contexts: new Map([
                ['a', {}],
                ['b', {}],
            ]),
            flush: jest.fn((id: string) => note(`history.flush.${id}`)()),
        },
    };
    const dispatch = jest.fn();
    const folders = { settle: jest.fn(note('folders.settle')) };
    const scope = signal<PersonalScope>(initialScope);
    TestBed.configureTestingModule({
        providers: [
            {
                provide: ProfilesRuntime,
                useValue: { scope, useMover: jest.fn() },
            },
            { provide: ActivitySyncRuntime, useValue: activity },
            { provide: FavoritesSyncRuntime, useValue: favorites },
            { provide: HistorySyncRuntime, useValue: history },
            { provide: FavoriteChannelFoldersService, useValue: folders },
            { provide: PlaylistsService, useValue: {} },
            { provide: Router, useValue: { url: '/workspace' } },
            { provide: Store, useValue: { dispatch } },
        ],
    });
    const events: string[] = [];
    for (const name of [
        'iptvnator-profile-switched',
        'iptvnator-history-changed',
        'iptvnator-favorites-changed',
    ])
        window.addEventListener(name, () =>
            events.push(`${name}@${activePersonalScope()}`)
        );
    const stop = observeActivityChanges(() =>
        events.push(`activity-changed@${activePersonalScope()}`)
    );
    return {
        service: TestBed.inject(ProfileSwitchService),
        log,
        events,
        dispatch,
        scope,
        activity,
        folders,
        stop,
    };
}

afterEach(() => setActivePersonalScope('shared'));

describe('ProfileSwitchService', () => {
    it.each(['idle', 'rescoping'])(
        'publishes cached Default views before an outgoing %s sync finishes',
        async (stage) => {
            const t = setup(stage === 'idle' ? KIDS : 'shared');
            TestBed.tick();
            let release!: () => void;
            const network = new Promise<void>((done) => (release = done));
            let first = Promise.resolve();
            if (stage === 'rescoping') {
                t.activity.refresh
                    .mockImplementationOnce(() => Promise.resolve())
                    .mockImplementationOnce(() => network);
                first = t.service.apply(KIDS);
                await new Promise((done) => setTimeout(done, 0));
                expect(activePersonalScope()).toBe(KIDS);
            } else t.activity.refresh.mockImplementationOnce(() => network);
            const incoming = t.service.apply('shared');
            try {
                expect(activePersonalScope()).toBe('shared');
                await Promise.resolve();
                expect(t.dispatch).toHaveBeenCalledWith(
                    PlaylistActions.loadSharedPlaylists()
                );
                expect(t.events).toEqual(
                    expect.arrayContaining([
                        'iptvnator-history-changed@shared',
                        'iptvnator-favorites-changed@shared',
                        'activity-changed@shared',
                    ])
                );
            } finally {
                release();
                await Promise.all([first, incoming]);
                t.stop();
            }
        }
    );

    it('retires old inline progress before synchronous store subscribers tear down the player', async () => {
        const { service, dispatch, stop } = setup();
        const save = jest.fn();
        const writer = createInlinePlaybackPositionWriter({
            playback: signal({
                streamUrl: 'https://media.example.test/movie',
                title: 'Synthetic movie',
                contentInfo: {
                    playlistId: 'source',
                    contentXtreamId: 7,
                    contentType: 'vod' as const,
                },
            }),
            save,
        });
        writer.handleTimeUpdate({ currentTime: 10, duration: 100 });
        writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
        dispatch.mockImplementation((action) => {
            if (action.type === PlaylistActions.personalScopeChanged.type)
                writer.reset();
        });
        await service.apply(KIDS);
        expect(save).toHaveBeenCalledTimes(1);
        stop();
    });

    it('moves an already-published Default fallback before an idle switch drains', async () => {
        const { service, scope, activity, events, dispatch, stop } =
            setup(KIDS);
        TestBed.tick();
        let release!: () => void;
        const slow = new Promise<void>((resolve) => (release = resolve));
        activity.refresh.mockImplementationOnce(() => slow);
        scope.set('shared');
        TestBed.tick();
        expect(activePersonalScope()).toBe('shared');
        expect(events[0]).toBe('iptvnator-profile-switched@shared');
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.personalScopeChanged()
        );
        release();
        await service.apply('shared');
        stop();
    });

    it('still drains before a manual Default choice is published', async () => {
        const { service, activity, stop } = setup(KIDS);
        TestBed.tick();
        let release!: () => void;
        activity.client.flush.mockImplementationOnce(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const moved = jest.fn();
        const pending = service.apply('shared', moved);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(activePersonalScope()).toBe(KIDS);
        expect(moved).not.toHaveBeenCalled();
        release();
        await pending;
        expect(activePersonalScope()).toBe('shared');
        expect(moved).toHaveBeenCalledTimes(1);
        stop();
    });

    it('does nothing when the scope is already active', async () => {
        const { service, log, dispatch, stop } = setup();
        await service.apply('shared');
        expect(log).toEqual([]);
        expect(dispatch).not.toHaveBeenCalled();
        stop();
    });

    it('drains the old scope, rescopes, re-lists every domain and announces the change', async () => {
        const { service, log, events, dispatch, stop } = setup();
        await service.apply(KIDS);
        const drained = [
            'activity.flush@shared',
            'activity.stop@shared',
            'favorites.flush@shared',
            'history.flush.a@shared',
            'history.flush.b@shared',
            'folders.settle@shared',
        ];
        // Everything owed under the old scope is sent before the scope moves.
        expect(log.slice(0, 3)).toEqual(
            expect.arrayContaining([
                'activity.refresh@shared',
                'favorites.refresh@shared',
                'history.refresh@shared',
            ])
        );
        expect(log.slice(3, 3 + drained.length)).toEqual(drained);
        const after = log.slice(3 + drained.length);
        expect(after).toEqual(
            expect.arrayContaining([
                `activity.refresh@${KIDS}`,
                `favorites.refresh@${KIDS}`,
                `history.refresh@${KIDS}`,
            ])
        );
        expect(events[0]).toBe(`iptvnator-profile-switched@${KIDS}`);
        expect(events).toEqual(
            expect.arrayContaining([
                `iptvnator-history-changed@${KIDS}`,
                `iptvnator-favorites-changed@${KIDS}`,
                `activity-changed@${KIDS}`,
            ])
        );
        // Shared playlists reload so the open playlist is projected again.
        expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
            PlaylistActions.personalScopeChanged(),
            PlaylistActions.loadSharedPlaylists(), // incoming local projections
            PlaylistActions.loadSharedPlaylists(), // refreshed remote projections
        ]);
        stop();
    });

    it('hydrates an open playlist with the new profile’s history and favorites', async () => {
        const { service, dispatch, stop } = setup();
        const raw = {
            _id: 'source',
            playlist: { items: [] },
            favorites: [],
            recentlyViewed: [{ id: 'household' }],
        };
        const projected = {
            ...raw,
            recentlyViewed: [{ id: 'selected-profile' }],
        };
        Object.assign(TestBed.inject(Router), {
            url: '/workspace/playlists/source',
        });
        Object.assign(TestBed.inject(PlaylistsService), {
            getPlaylistById: () => of(raw),
            getProjectedPlaylist: () => of(projected),
        });
        await service.apply(KIDS);
        expect(dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                playlistId: raw._id,
                playlist: projected,
            })
        );
        stop();
    });

    it('leaves a profile at once when start-up falls back to Default during its re-listing', async () => {
        const { service, activity, stop } = setup();
        TestBed.tick();
        let release!: () => void;
        const slow = new Promise<void>((resolve) => (release = resolve));
        // The first refresh (draining) is quick; the one for the new scope hangs.
        activity.refresh
            .mockImplementationOnce(() => Promise.resolve())
            .mockImplementationOnce(() => slow);
        const first = service.apply(KIDS);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(activePersonalScope()).toBe(KIDS);
        const second = service.apply('shared');
        // Not queued behind the network: the scope has already moved.
        expect(activePersonalScope()).toBe('shared');
        release();
        await Promise.all([first, second]);
        expect(activePersonalScope()).toBe('shared');
        stop();
    });

    it('keeps writing to the old scope until the drain is done, and calls `moved` once the scope is the new one', async () => {
        const { service, activity, log, stop } = setup();
        TestBed.tick();
        let release!: () => void;
        activity.client.flush.mockImplementationOnce(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const seen: string[] = [];
        const done = service.apply(KIDS, () => {
            seen.push(`moved@${activePersonalScope()}`);
            // The re-listing has not started: the shown profile follows first.
            seen.push(`relisted:${log.some((e) => e.endsWith(`@${KIDS}`))}`);
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        // The gap: a write now still reaches the old profile.
        expect(activePersonalScope()).toBe('shared');
        expect(seen).toEqual([]);
        release();
        await done;
        expect(seen).toEqual([`moved@${KIDS}`, 'relisted:false']);
        stop();
    });

    it('moves the scope only once a folder move still adding its favorite is done', async () => {
        const { service, folders, stop } = setup();
        TestBed.tick();
        let release!: () => void;
        folders.settle.mockImplementationOnce(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const done = service.apply(KIDS);
        while (!release) await new Promise((r) => setTimeout(r));
        // The favorite it adds still reaches the profile its folder is in.
        expect(activePersonalScope()).toBe('shared');
        release();
        await done;
        expect(activePersonalScope()).toBe(KIDS);
        stop();
    });

    it('keeps the first picker choice while the initial effect observes the old scope', async () => {
        const { service, activity, stop } = setup();
        let release!: () => void;
        activity.client.flush.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const moved = jest.fn();
        const choice = service.apply(KIDS, moved);
        while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        release();
        await choice;
        expect(activePersonalScope()).toBe(KIDS);
        expect(moved).toHaveBeenCalledTimes(1);
        stop();
    });

    it('does not call `moved` when a newer switch took over before the scope moved', async () => {
        const { service, activity, stop } = setup();
        TestBed.tick();
        let release!: () => void;
        activity.client.flush.mockImplementationOnce(
            () => new Promise<void>((resolve) => (release = resolve))
        );
        const moved = jest.fn();
        const first = service.apply(KIDS, moved);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const second = service.apply('shared');
        release();
        await Promise.all([first, second]);
        expect(moved).not.toHaveBeenCalled();
        expect(activePersonalScope()).toBe('shared');
        stop();
    });

    it('follows the active profile and runs one switch at a time', async () => {
        const { service, log, scope, stop } = setup();
        const first = service.apply(KIDS);
        const second = service.apply('shared');
        await Promise.all([first, second]);
        expect(activePersonalScope()).toBe('shared');
        const flushes = log.filter((entry) =>
            entry.startsWith('activity.flush')
        );
        // The first switch gave way: it never reached the kids scope.
        expect(flushes).toEqual(['activity.flush@shared']);
        scope.set(KIDS);
        TestBed.tick();
        await service.apply(KIDS);
        expect(activePersonalScope()).toBe(KIDS);
        stop();
    });

    it.each(['refused', 'throws'])(
        'keeps pending owners valid when the destination %s before publication',
        async (mode) => {
            const { service, stop } = setup();
            const requireOwner = capturePersonalScopeGuard();
            const moved = () => {
                if (mode === 'throws')
                    throw new Error('destination unavailable');
                return false;
            };
            await service.apply(KIDS, moved).catch(() => undefined);
            expect(activePersonalScope()).toBe('shared');
            expect(requireOwner).not.toThrow();
            stop();
        }
    );

    it('stays on the old scope and tells no reader when the destination is refused', async () => {
        const { service, events, log, stop } = setup();
        await service.apply(KIDS, () => false);
        expect(activePersonalScope()).toBe('shared');
        expect(events.some((e) => e.endsWith(`@${KIDS}`))).toBe(false);
        expect(log.some((e) => e.endsWith(`@${KIDS}`))).toBe(false);
        stop();
    });
});
