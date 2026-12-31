jest.mock('./external-player-runtime', () => ({
    externalPlayerSessions: { getSession: jest.fn() },
}));
jest.mock('./mpv-ipc-command', () => ({ sendMpvCommand: jest.fn() }));

import { externalPlayerSessions } from './external-player-runtime';
import { sendMpvCommand } from './mpv-ipc-command';
import { reuseFileOptions } from './mpv-reuse-start';
import type { MpvReuseOptions } from './mpv-reuse-types';

const getSession = jest.mocked(externalPlayerSessions.getSession);
const command = jest.mocked(sendMpvCommand);
function episode(id: number, playlistId = 'source') {
    return {
        player: 'mpv',
        launchId: `launch-${id}`,
        mediaLoaded: true,
        contentInfo: {
            contentType: 'episode',
            contentXtreamId: id,
            playlistId,
        },
    } as ReturnType<typeof getSession>;
}
const options = {
    previousProcessSessionId: 'old',
    session: episode(2),
    httpOptions: {},
    title: 'Synthetic next',
    startTime: 15,
} as MpvReuseOptions;
const guard = () => true;

describe('reused managed MPV held EOF', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        getSession.mockReturnValue(episode(1));
    });
    it('releases automatic EOF pause only within a committed episode replacement', async () => {
        command.mockResolvedValue({ data: true } as Awaited<
            ReturnType<typeof sendMpvCommand>
        >);
        expect(await reuseFileOptions(options, 'pipe', guard)).toEqual({
            start: '15',
            'force-media-title': 'Synthetic next',
            pause: 'no',
        });
        expect(command).toHaveBeenCalledWith(
            'pipe',
            'get_property',
            ['eof-reached'],
            {
                shouldDispatch: guard,
            }
        );
    });
    it('preserves ordinary pause and fails closed when EOF is unknown', async () => {
        command.mockResolvedValue({ data: false } as Awaited<
            ReturnType<typeof sendMpvCommand>
        >);
        expect(
            (await reuseFileOptions(options, 'pipe', guard)).pause
        ).toBeUndefined();
        command.mockRejectedValue(new Error('unsupported property'));
        expect(
            (await reuseFileOptions(options, 'pipe', guard)).pause
        ).toBeUndefined();
    });
    it('does not query or alter unrelated input or a different source', async () => {
        getSession.mockReturnValue(episode(1, 'different'));
        expect(
            (await reuseFileOptions(options, 'pipe', guard)).pause
        ).toBeUndefined();
        getSession.mockReturnValue(null);
        expect(
            (await reuseFileOptions(options, 'pipe', guard)).pause
        ).toBeUndefined();
        expect(command).not.toHaveBeenCalled();
    });
});
