import type { ExternalPlayerSession } from '@iptvnator/shared/interfaces';
import { ExternalPlayerSessionRegistry } from './external-player-session-registry';

const mockSessions = new ExternalPlayerSessionRegistry(() => undefined);
const mockResolveExternalStreamUserAgent = jest.fn();

jest.mock('./external-player-runtime', () => ({
    externalPlayerSessions: mockSessions,
}));
jest.mock('../services/stalker-playback-context.service', () => ({
    getStalkerPlaybackContextHeaders: () => undefined,
}));
jest.mock('../services/mag-user-agent-retry', () => ({
    ...jest.requireActual('../services/mag-user-agent-retry'),
    resolveExternalStreamUserAgent: (...args: unknown[]) =>
        mockResolveExternalStreamUserAgent(...args),
}));

import { launchExternalPlayer } from './external-player-launch';

const QT_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) MAG250';

describe('launchExternalPlayer', () => {
    let playing: ExternalPlayerSession;
    let finishProbe: (userAgent: string) => void;
    const open = jest.fn((request: { title: string }) =>
        Promise.resolve({ title: request.title } as ExternalPlayerSession)
    );

    beforeEach(() => {
        open.mockClear();
        playing = mockSessions.beginSession({
            player: 'mpv',
            title: 'Channel A',
            streamUrl: 'http://portal.example/live/a.ts',
        });
        mockResolveExternalStreamUserAgent.mockImplementation(
            () =>
                new Promise((resolve) => {
                    finishProbe = resolve;
                })
        );
    });

    const launch = (userAgent: string) =>
        launchExternalPlayer(
            'mpv',
            Promise.resolve(),
            {
                url: 'http://portal.example/live/b.ts',
                title: 'Channel B',
                userAgent,
            },
            open
        );

    it('ends a probing launch as closed when Stop hits the shown session', async () => {
        const pending = launch(QT_UA);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await mockSessions.closeSession(playing.id);
        finishProbe('SHORT');

        await expect(pending).resolves.toMatchObject({
            title: 'Channel B',
            status: 'closed',
            closedByRequest: true,
        });
        expect(open).not.toHaveBeenCalled();
    });

    it('still answers with the begun session if it cannot be marked closed', async () => {
        const pending = launch(QT_UA);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await mockSessions.closeSession(playing.id);
        jest.spyOn(mockSessions, 'markClosed').mockReturnValueOnce(null);
        finishProbe('SHORT');

        await expect(pending).resolves.toMatchObject({
            title: 'Channel B',
            status: 'launching',
        });
        expect(open).not.toHaveBeenCalled();
    });

    it('opens the probed request when nothing was stopped', async () => {
        const pending = launch(QT_UA);
        await new Promise((resolve) => setTimeout(resolve, 0));
        finishProbe('SHORT');

        await expect(pending).resolves.toEqual({ title: 'Channel B' });
        expect(open).toHaveBeenCalledWith(
            expect.objectContaining({ userAgent: 'SHORT' })
        );
    });

    it('never holds a request that cannot probe to a Stop', async () => {
        mockResolveExternalStreamUserAgent.mockImplementation(
            async (_url: string, userAgent: string) => userAgent
        );
        const pending = launch('OtherPlayer/1.0');
        await mockSessions.closeSession(playing.id);

        await expect(pending).resolves.toEqual({ title: 'Channel B' });
    });

    it('ignores a Stop that was already under way when the channel was chosen', async () => {
        await mockSessions.closeSession(playing.id);
        const pending = launch(QT_UA);
        await new Promise((resolve) => setTimeout(resolve, 0));
        finishProbe('SHORT');

        await expect(pending).resolves.toEqual({ title: 'Channel B' });
    });
});
