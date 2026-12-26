import {
    createEnvironmentInjector,
    EnvironmentInjector,
    Injector,
    runInInjectionContext,
} from '@angular/core';
import type {
    ElectronBridgeApi,
    Playlist,
    PlaylistRefreshPayload,
} from '@iptvnator/shared/interfaces';

import { PlaylistRefreshService } from './playlist-refresh.service';

describe('PlaylistRefreshService', () => {
    const originalElectron = window.electron;
    const payload: PlaylistRefreshPayload = {
        operationId: 'playlist-refresh-cancelled',
        playlistId: 'playlist-1',
        title: 'Large playlist',
        url: 'http://127.0.0.1/large.m3u',
    };

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: originalElectron,
            writable: true,
        });
    });

    it('creates a renderer-local AbortError from a cancellation result', async () => {
        const unsubscribe = jest.fn();
        const electron = {
            onPlaylistRefreshEvent: jest.fn(() => unsubscribe),
            refreshPlaylist: jest.fn().mockResolvedValue({
                operationId: payload.operationId,
                type: 'playlist-refresh-cancelled',
            }),
        } as unknown as ElectronBridgeApi;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electron,
            writable: true,
        });

        await expect(
            runInInjectionContext(
                createEnvironmentInjector(
                    [],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            ).refreshPlaylist(payload)
        ).rejects.toMatchObject({
            message:
                'Playlist refresh "playlist-refresh-cancelled" was cancelled',
            name: 'AbortError',
        });
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, 'Captured agent'])(
        'retains the request User-Agent even when the worker result omits it (%s)',
        async (userAgent) => {
            Object.defineProperty(window, 'electron', {
                configurable: true,
                writable: true,
                value: {
                    refreshPlaylist: jest.fn().mockResolvedValue({
                        _id: payload.playlistId,
                        playlist: { items: [] },
                    } as unknown as Playlist),
                },
            });
            const result = await runInInjectionContext(
                createEnvironmentInjector(
                    [],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            ).refreshPlaylist({ ...payload, userAgent });
            expect(result).toHaveProperty('userAgent', userAgent);
        }
    );

    describe('with the result handed over as text', () => {
        const refreshed = {
            _id: payload.playlistId,
            title: 'Aurora "One" \\ Спорт 体育 🎬',
            count: 1,
            playlist: {
                items: [
                    {
                        id: 'channel-1',
                        name: 'Éclair',
                        url: 'https://streams.example.test/1.ts',
                    },
                ],
            },
        } as unknown as Playlist;
        const useBridge = (answer: unknown, enabled?: boolean) => {
            const refreshPlaylist = jest.fn().mockResolvedValue(answer);
            Object.defineProperty(window, 'electron', {
                configurable: true,
                writable: true,
                value: {
                    refreshPlaylist,
                    ...(enabled === undefined
                        ? {}
                        : { textPlaylistRefreshEnabled: enabled }),
                },
            });
            return refreshPlaylist;
        };
        const refresh = () =>
            runInInjectionContext(
                createEnvironmentInjector(
                    [],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            ).refreshPlaylist(payload);

        it('gives the same playlist for a text and an object answer', async () => {
            const refreshPlaylist = useBridge(
                { document: JSON.stringify(refreshed) },
                true
            );
            const fromText = await refresh();
            expect(refreshPlaylist.mock.calls).toEqual([
                [{ ...payload, textResult: true }],
            ]);
            // An older worker, or a playlist JSON could not hold.
            useBridge(refreshed, true);
            const fromObject = await refresh();

            expect(fromText).toStrictEqual(fromObject);
            expect(fromText).toStrictEqual({
                ...refreshed,
                userAgent: undefined,
            });
            // The refresh merge reads the key as "downloaded without an agent".
            expect('userAgent' in fromText).toBe(true);
        });

        it.each([undefined, false])(
            'does not ask for text while the bridge does not offer it (%s)',
            async (enabled) => {
                const refreshPlaylist = useBridge(refreshed, enabled);
                await refresh();
                expect(refreshPlaylist.mock.calls).toEqual([[payload]]);
            }
        );

        it('fails without a second download when the text is unusable', async () => {
            const refreshPlaylist = useBridge(
                { document: '{"url":"https://streams.example.test/secret' },
                true
            );
            await expect(refresh()).rejects.toThrow(
                /^The refreshed playlist could not be read$/
            );
            expect(refreshPlaylist).toHaveBeenCalledTimes(1);
        });

        it('keeps a cancelled refresh an AbortError', async () => {
            useBridge(
                {
                    operationId: payload.operationId,
                    type: 'playlist-refresh-cancelled',
                },
                true
            );
            await expect(refresh()).rejects.toMatchObject({
                name: 'AbortError',
            });
        });
    });
});
