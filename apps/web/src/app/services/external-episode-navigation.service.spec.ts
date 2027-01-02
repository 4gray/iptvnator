import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
} from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { invalidateSourceVerification } from '@iptvnator/services/source-sync/connection';
import {
    type ExternalPlayerNavigationEvent,
    type ExternalPlayerSession,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { SettingsStore } from '@iptvnator/workspace/runtime/data-access';
import { of, Subject } from 'rxjs';
import {
    ExternalEpisodeNavigationService,
    exactSeriesOrigin,
} from './external-episode-navigation.service';
import { ExternalPlaybackService } from './external-playback.service';
import { PlayerService } from './player.service';

const origin = {
    returnUrl: '/workspace/xtreams/p1/series/3/40',
    returnState: null,
};
const playback: ResolvedPortalPlayback = {
    streamUrl: 'https://example.invalid/first',
    title: 'First',
    launchId: 'launch-1',
    contentInfo: {
        playlistId: 'p1',
        contentType: 'episode',
        seriesXtreamId: 40,
        contentXtreamId: 11,
        seasonNumber: 1,
        episodeNumber: 1,
    },
};
const next: ResolvedPortalPlayback = {
    ...playback,
    streamUrl: 'https://example.invalid/next',
    launchId: undefined,
    contentInfo: {
        ...playback.contentInfo!,
        contentXtreamId: 12,
        episodeNumber: 2,
    },
};
const session: ExternalPlayerSession = {
    id: 'session-1',
    launchId: 'launch-1',
    player: 'mpv',
    status: 'playing',
    title: 'First',
    streamUrl: playback.streamUrl,
    contentInfo: playback.contentInfo,
    startedAt: '',
    updatedAt: '',
    canClose: true,
    reuseAvailable: true,
};
const event: ExternalPlayerNavigationEvent = {
    sessionId: 'session-1',
    launchId: 'launch-1',
    type: 'next-requested',
    playlistEntryId: 1,
};

describe('ExternalEpisodeNavigationService', () => {
    const old = Object.getOwnPropertyDescriptor(window, 'electron');
    let emit: (event: ExternalPlayerNavigationEvent) => void;
    let service: ExternalEpisodeNavigationService;
    let active: ReturnType<typeof signal<ExternalPlayerSession | null>>;
    let stop: Subject<string>;
    let version: ReturnType<typeof signal<number>>;
    let autoplay: ReturnType<typeof signal<boolean>>;
    let open: jest.Mock;
    let resolveNext: jest.Mock;
    let availability: jest.Mock;
    let sendState: jest.Mock;
    let source: jest.Mock;
    let close: jest.Mock;
    let sendIpc: jest.Mock;

    const settle = async () => {
        for (let i = 0; i < 25; i++) await Promise.resolve();
    };
    beforeEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                setExternalPlayerNavigationState: (...args: unknown[]) =>
                    sendState(...args),
                onExternalPlayerNavigation: (fn: typeof emit) => {
                    emit = fn;
                    return () => undefined;
                },
            },
        });
        active = signal<ExternalPlayerSession | null>(session);
        stop = new Subject<string>();
        version = signal(1);
        autoplay = signal(true);
        open = jest.fn().mockResolvedValue(undefined);
        resolveNext = jest.fn().mockResolvedValue(next);
        availability = jest.fn().mockResolvedValue({
            canPrevious: false,
            canNext: true,
            nextTitle: 'Second',
        });
        sendState = jest.fn().mockResolvedValue(true);
        source = jest.fn(() =>
            of({ _id: 'p1', importDate: 'origin', sourceSyncRevision: 'rev' })
        );
        close = jest.fn(async () =>
            active.set({
                ...active()!,
                status: 'closed',
                closedByRequest: true,
            })
        );
        sendIpc = jest.fn(async (_command, payload) => {
            const updated = {
                ...session,
                launchId: payload.launchId,
                id: sendIpc.mock.calls.length === 1 ? session.id : 'session-2',
                streamUrl: payload.url,
                contentInfo: payload.contentInfo,
            };
            active.set(updated);
            return updated;
        });
        TestBed.configureTestingModule({
            providers: [
                { provide: DataService, useValue: { sendIpcEvent: sendIpc } },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                { provide: Router, useValue: { url: origin.returnUrl } },
                { provide: ParentalLockService, useValue: { version } },
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylistById: source },
                },
                {
                    provide: SettingsStore,
                    useValue: { seriesAutoplay: autoplay },
                },
                {
                    provide: ExternalPlaybackService,
                    useValue: {
                        activeSession: active,
                        stopRequested: stop,
                        setEpisodeNavigationOwner: jest.fn(),
                        setEpisodeNavigationBusy: jest.fn(),
                        setEpisodeNavigationAvailability: jest.fn(),
                        closeSession: close,
                    },
                },
            ],
        });
        service = TestBed.inject(ExternalEpisodeNavigationService);
        service.loadNextEpisode = async () => ({
            next: resolveNext,
            availability,
        });
        service.begin(playback, open, origin);
        service.finish(playback.launchId, session);
    });
    afterEach(() => {
        TestBed.resetTestingModule();
        setActivePersonalScope('shared');
        if (old) Object.defineProperty(window, 'electron', old);
        else Reflect.deleteProperty(window, 'electron');
    });

    it('launches the original and cross-season next through actual PlayerService and retained route context', async () => {
        const player = TestBed.inject(PlayerService);
        const following = {
            ...next,
            contentInfo: {
                ...next.contentInfo!,
                seasonNumber: 2,
                episodeNumber: 1,
            },
        };
        resolveNext.mockResolvedValue(following);
        await player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv',
            origin
        );
        (TestBed.inject(Router) as { url: string }).url = '/workspace/settings';
        emit(event);
        await settle();
        expect(resolveNext).toHaveBeenCalledWith(
            expect.objectContaining(origin),
            expect.anything()
        );
        expect(sendIpc).toHaveBeenCalledTimes(2);
        expect(sendIpc.mock.calls[1][0]).toBe('OPEN_MPV_PLAYER');
        expect(sendIpc.mock.calls[1][1]).toEqual(
            expect.objectContaining({
                url: following.streamUrl,
                contentInfo: following.contentInfo,
            })
        );
        expect(sendIpc.mock.calls[1][1].launchId).not.toBe(playback.launchId);
    });

    it('uses the same resolver once and preserves MPV owner context on manual next despite disabled autoplay', async () => {
        autoplay.set(false);
        emit(event);
        emit(event);
        await settle();
        expect(resolveNext).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
            next,
            expect.objectContaining(origin)
        );
        expect(close).not.toHaveBeenCalled();
    });

    it('coalesces concurrent native EOF/manual Next', async () => {
        emit(event);
        emit({ ...event, type: 'ended' });
        await settle();
        expect(resolveNext).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('accepts Previous using the same scoped resolver even with autoplay off', async () => {
        autoplay.set(false);
        const previous = {
            ...next,
            contentInfo: {
                ...playback.contentInfo!,
                contentXtreamId: 10,
                seasonNumber: 0,
            },
        };
        resolveNext.mockResolvedValue(previous);
        emit({ ...event, type: 'previous-requested' });
        await settle();
        expect(resolveNext).toHaveBeenCalledWith(
            expect.objectContaining(origin),
            expect.anything(),
            -1
        );
        expect(open).toHaveBeenCalledWith(
            previous,
            expect.objectContaining(origin)
        );
    });

    it('refuses a stale Previous after lock or profile changes', async () => {
        version.set(2);
        emit({ ...event, type: 'previous-requested' });
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it('publishes one bounded availability lookup only after exact media loads and updates autoplay without fetching again', async () => {
        TestBed.tick();
        await settle();
        expect(availability).not.toHaveBeenCalled();
        active.set({ ...session, mediaLoaded: true });
        TestBed.tick();
        await settle();
        expect(availability).toHaveBeenCalledTimes(1);
        expect(
            TestBed.inject(ExternalPlaybackService)
                .setEpisodeNavigationAvailability
        ).toHaveBeenCalledWith(
            session.launchId,
            session.id,
            expect.objectContaining({
                canPrevious: false,
                canNext: true,
            })
        );
        expect(sendState).toHaveBeenLastCalledWith(
            session.id,
            session.launchId,
            {
                canPrevious: false,
                canNext: true,
                nextTitle: 'Second',
                autoplay: true,
            }
        );
        autoplay.set(false);
        TestBed.tick();
        await settle();
        expect(availability).toHaveBeenCalledTimes(1);
        expect(sendState).toHaveBeenLastCalledWith(
            session.id,
            session.launchId,
            {
                canPrevious: false,
                canNext: true,
                nextTitle: 'Second',
                autoplay: false,
            }
        );
        expect(resolveNext).not.toHaveBeenCalled();
    });

    it('discards stale metadata after a source owner is replaced', async () => {
        let done!: (value: unknown) => void;
        availability.mockImplementation(
            () =>
                new Promise((resolve) => {
                    done = resolve;
                })
        );
        active.set({ ...session, mediaLoaded: true });
        TestBed.tick();
        await settle();
        expect(availability).toHaveBeenCalledTimes(1);
        active.set({ ...session, id: 'replacement' });
        done({ canPrevious: true, canNext: true, nextTitle: 'Other' });
        await settle();
        expect(sendState).not.toHaveBeenCalled();
    });

    it('cancels countdown and natural EOF without disabling manual next', async () => {
        active.set({ ...session, mediaLoaded: true });
        TestBed.tick();
        await settle();
        emit({ ...event, type: 'cancel-autoplay' });
        emit({ ...event, type: 'autoplay-requested' });
        emit({ ...event, type: 'ended' });
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
        expect(sendState).toHaveBeenLastCalledWith(
            session.id,
            session.launchId,
            expect.objectContaining({ canNext: true, autoplay: false })
        );
        emit(event);
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('coalesces countdown and native EOF, and rejects countdown when autoplay is off', async () => {
        autoplay.set(false);
        emit({ ...event, type: 'autoplay-requested' });
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
        autoplay.set(true);
        emit({ ...event, type: 'autoplay-requested' });
        emit({ ...event, type: 'ended' });
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('ignores EOF when autoplay is disabled', async () => {
        autoplay.set(false);
        emit({ ...event, type: 'ended' });
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
    });

    it('accepts the exact natural EOF even when the process exits while resolving', async () => {
        emit({ ...event, type: 'ended' });
        active.set({ ...session, status: 'closed', canClose: false });
        await settle();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('closes the predecessor before manual Next when user disabled player reuse', async () => {
        active.set({ ...session, reuseAvailable: false });
        emit(event);
        await settle();
        expect(close).toHaveBeenCalledWith(
            expect.objectContaining({ id: session.id })
        );
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('drops wrong session, launch and unowned entry events', async () => {
        emit({ ...event, sessionId: 'other' });
        emit({ ...event, launchId: 'other' });
        emit({ ...event, playlistEntryId: -1 });
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
    });

    it.each(['profile', 'lock', 'stop', 'source', 'replacement'])(
        'cancels an in-flight resolution on %s change',
        async (reason) => {
            let done!: (value: ResolvedPortalPlayback) => void;
            resolveNext.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        done = resolve;
                    })
            );
            emit(event);
            await settle();
            expect(resolveNext).toHaveBeenCalledTimes(1);
            if (reason === 'profile') {
                setActivePersonalScope(
                    'profile:11111111-1111-4111-8111-111111111111'
                );
                setActivePersonalScope('shared');
            } else if (reason === 'lock') version.set(2);
            else if (reason === 'stop') stop.next(session.id);
            else if (reason === 'source') source.mockReturnValue(of(undefined));
            else active.set({ ...session, id: 'replacement' });
            done(next);
            await settle();
            expect(open).not.toHaveBeenCalled();
        }
    );

    it('does not launch cross-series output or a missing/last episode', async () => {
        resolveNext.mockResolvedValue({
            ...next,
            contentInfo: { ...next.contentInfo!, seriesXtreamId: 99 },
        });
        emit(event);
        await settle();
        expect(open).not.toHaveBeenCalled();
        resolveNext.mockResolvedValue(null);
        emit(event);
        await settle();
        expect(open).not.toHaveBeenCalled();
    });

    it('requires the exact source/series origin, rather than arbitrary current route', () => {
        expect(exactSeriesOrigin(origin, playback.contentInfo)).toBe(true);
        expect(
            exactSeriesOrigin(
                { ...origin, returnUrl: '/workspace/xtreams/p2/series/3/40' },
                playback.contentInfo
            )
        ).toBe(false);
        expect(
            exactSeriesOrigin(
                { ...origin, returnUrl: '/workspace/xtreams/p1/series/3/41' },
                playback.contentInfo
            )
        ).toBe(false);
    });

    it('does not retain an owner for an unrelated route or a failed/replaced launch', async () => {
        expect(
            service.begin(playback, open, {
                ...origin,
                returnUrl: '/workspace/global-favorites',
            })
        ).toBe('launch-1');
        emit(event);
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();

        service.begin(playback, open, origin);
        service.finish(playback.launchId, { ...session, status: 'error' });
        emit(event);
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
    });

    it('retains the original player when source verification fails or close is unconfirmed', async () => {
        source.mockImplementation(() => {
            throw new Error('synthetic source failure');
        });
        service.begin(playback, open, origin);
        active.set({ ...session, mediaLoaded: true });
        service.finish(playback.launchId, session);
        emit(event);
        await settle();
        expect(availability).not.toHaveBeenCalled();
        expect(resolveNext).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();

        source.mockImplementation(() =>
            of({ _id: 'p1', importDate: 'origin', sourceSyncRevision: 'rev' })
        );
        active.set({ ...session, reuseAvailable: false });
        close.mockImplementation(async () => undefined);
        service.begin(playback, open, origin);
        service.finish(playback.launchId, active()!);
        emit(event);
        await settle();
        expect(close).toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it('handles a native navigation-state rejection without unhandled promises', async () => {
        sendState.mockRejectedValue(new Error('synthetic unavailable bridge'));
        active.set({ ...session, mediaLoaded: true });
        TestBed.tick();
        await settle();
        expect(sendState).toHaveBeenCalled();
        emit(event);
        await settle();
        expect(open).toHaveBeenCalledWith(next, expect.anything());
    });

    it('retreats from next navigation when source scope changes during teardown', async () => {
        active.set({ ...session, reuseAvailable: false });
        close.mockImplementation(async () => {
            version.set(2);
            active.set({ ...session, status: 'closed', closedByRequest: true });
        });
        emit(event);
        await settle();
        expect(close).toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it('retires the owned launch if the bridge rejects opening external MPV', async () => {
        const player = TestBed.inject(PlayerService);
        sendIpc.mockRejectedValue(new Error('synthetic launch failed'));
        await expect(
            player.openExternalPlayback(
                { ...playback, contentInfo: { ...playback.contentInfo! } },
                'mpv',
                origin
            )
        ).rejects.toThrow('synthetic launch failed');
        emit(event);
        await settle();
        expect(resolveNext).not.toHaveBeenCalled();
    });

    it('rejects a profile-switched episode while the optional native feature loads', async () => {
        const player = TestBed.inject(PlayerService);
        let release!: () => void;
        player.loadExternalEpisodeNavigation = async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return import('./external-episode-navigation.service');
        };
        const pending = player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv',
            origin
        );
        expect(sendIpc).not.toHaveBeenCalled();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        setActivePersonalScope('shared');
        release();
        await expect(pending).rejects.toThrow('The profile has changed');
        expect(sendIpc).not.toHaveBeenCalled();
    });

    it('does not load the episode feature for a movie or launch a superseded waiting episode', async () => {
        const player = TestBed.inject(PlayerService);
        let release!: () => void;
        const loader = jest.fn(async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return import('./external-episode-navigation.service');
        });
        player.loadExternalEpisodeNavigation = loader;
        const movie = {
            ...playback,
            launchId: 'movie-launch',
            contentInfo: {
                ...playback.contentInfo!,
                contentType: 'vod' as const,
            },
        };
        const waiting = player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv',
            origin
        );
        expect(sendIpc).not.toHaveBeenCalled();
        await player.openExternalPlayback(movie, 'mpv', origin);
        expect(loader).toHaveBeenCalledTimes(1);
        release();
        await expect(waiting).resolves.toBeUndefined();
        expect(sendIpc).toHaveBeenCalledTimes(1);
        expect(sendIpc).toHaveBeenCalledWith(
            'OPEN_MPV_PLAYER',
            expect.objectContaining({ launchId: 'movie-launch' })
        );
    });

    it('does not launch an episode if parental policy changed during lazy loading', async () => {
        const player = TestBed.inject(PlayerService);
        let release!: () => void;
        player.loadExternalEpisodeNavigation = async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return import('./external-episode-navigation.service');
        };
        const pending = player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv',
            origin
        );
        version.set(2);
        release();
        await expect(pending).resolves.toBeUndefined();
        expect(sendIpc).not.toHaveBeenCalled();
    });
    it('does not launch an episode after source verification changes during lazy loading', async () => {
        const player = TestBed.inject(PlayerService);
        let release!: () => void;
        player.loadExternalEpisodeNavigation = async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return import('./external-episode-navigation.service');
        };
        const pending = player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv',
            origin
        );
        invalidateSourceVerification();
        release();
        await expect(pending).resolves.toBeUndefined();
        expect(sendIpc).not.toHaveBeenCalled();
    });
    it('retains the original series page when routing changes during lazy loading', async () => {
        const player = TestBed.inject(PlayerService);
        const route = TestBed.inject(Router) as { url: string };
        route.url = origin.returnUrl;
        let release!: () => void;
        player.loadExternalEpisodeNavigation = async () => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return import('./external-episode-navigation.service');
        };
        const pending = player.openExternalPlayback(
            { ...playback, contentInfo: { ...playback.contentInfo! } },
            'mpv'
        );
        route.url = '/workspace/settings';
        release();
        await pending;
        emit(event);
        await settle();
        expect(resolveNext).toHaveBeenCalledWith(
            expect.objectContaining({ returnUrl: origin.returnUrl }),
            expect.anything()
        );
    });
});
