import { signal } from '@angular/core';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { startStalkerCatalogVodPlayback } from './stalker-catalog-vod-playback';

afterEach(() => setActivePersonalScope('shared'));

it.each([false, true])(
    'retires a pending catalog Resume across a profile switch, inline=%s',
    async (inline) => {
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        let resolve!: (value: {
            streamUrl: string;
            title: string;
            startTime: number;
        }) => void;
        const host = {
            playbackRequestId: 0,
            pendingStart: {
                begin: jest.fn().mockReturnValue(1),
                settle: jest.fn(),
            },
            playbackOwnerKey: () => 'source:7',
            playbackSessionKey: () => 'source:7',
            inlinePlayback: signal(null),
            closeInlinePlayer: jest.fn(),
        };
        const deps = {
            resolvePlayback: () =>
                new Promise<{
                    streamUrl: string;
                    title: string;
                    startTime: number;
                }>((done) => (resolve = done)),
            portalPlayer: {
                isEmbeddedPlayer: () => inline,
                openResolvedPlayback: jest.fn(),
            },
            resetPositionWriter: jest.fn(),
            logger: { error: jest.fn() },
            translate: { instant: jest.fn() },
            notifications: { error: jest.fn() },
        };
        const pending = startStalkerCatalogVodPlayback(host, deps);
        setActivePersonalScope('shared');
        resolve({
            streamUrl: 'https://media.example.test/movie',
            title: 'Synthetic movie',
            startTime: 120,
        });
        await pending;
        expect(deps.resetPositionWriter).not.toHaveBeenCalled();
        expect(host.inlinePlayback()).toBeNull();
        expect(deps.portalPlayer.openResolvedPlayback).not.toHaveBeenCalled();
        expect(deps.notifications.error).not.toHaveBeenCalled();
        expect(host.pendingStart.settle).toHaveBeenCalledWith(1);
    }
);
