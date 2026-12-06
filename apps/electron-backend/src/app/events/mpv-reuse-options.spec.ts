jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('child_process', () => ({
    spawn: jest.fn(),
}));

jest.mock('net', () => ({
    createConnection: jest.fn(),
    createServer: jest.fn(),
}));

jest.mock('../app', () => ({
    __esModule: true,
    default: {
        mainWindow: null,
    },
}));

jest.mock('../services/store.service', () => ({
    MPV_PLAYER_ARGUMENTS: 'MPV_PLAYER_ARGUMENTS',
    MPV_PLAYER_PATH: 'MPV_PLAYER_PATH',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    store: {
        get: jest.fn(),
        set: jest.fn(),
    },
}));

import {
    MPV_PLAYER_PATH,
    MPV_REUSE_INSTANCE,
    store,
} from '../services/store.service';
import {
    createMockChildProcess,
    mockMpvSockets,
    spawnMock,
} from './mpv-session.test-helpers';
import { openMpvPlayer, shutdownMpvSession } from './mpv-session.service';

type MpvCommandArgument = string | number | Record<string, string>;

interface WrittenMpvRequest {
    command: MpvCommandArgument[];
    request_id: number;
}

function writtenRequests(written: string[]): WrittenMpvRequest[] {
    return written.map(
        (chunk) => JSON.parse(chunk.trim()) as WrittenMpvRequest
    );
}

async function launchHeaderedReusableInstance(): Promise<void> {
    const proc = createMockChildProcess();
    spawnMock.mockReturnValueOnce(proc);
    (store.get as jest.Mock).mockImplementation((key, fallback) =>
        key === MPV_PLAYER_PATH
            ? '/usr/bin/mpv'
            : key === MPV_REUSE_INSTANCE
              ? true
              : fallback
    );
    await openMpvPlayer({
        title: 'Headered stream',
        url: 'https://example.test/headered.m3u8',
        userAgent: 'FirstAgent/1.0',
        referer: 'https://first.example/',
        headers: { 'X-First': 'yes' },
    });
}

describe('reused MPV per-file options', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        shutdownMpvSession();
    });

    afterEach(() => {
        shutdownMpvSession();
    });

    it('resets HTTP options for a reused stream without its own values', async () => {
        await launchHeaderedReusableInstance();
        const written: string[] = [];
        mockMpvSockets({ written });

        const session = await openMpvPlayer({
            title: 'Plain stream',
            url: 'https://example.test/plain.m3u8',
        });

        expect(session.status).toBe('opened');
        const commands = writtenRequests(written).map(
            (request) => request.command
        );
        expect(commands).toEqual([
            [
                'loadfile',
                'https://example.test/plain.m3u8',
                'replace',
                -1,
                {
                    'user-agent': 'MPlayer',
                    referrer: '',
                    'http-header-fields': '',
                    start: '0',
                    'force-media-title': 'Plain stream',
                },
            ],
        ]);
    });

    it('uses a comma-safe object for a reused stream with its own HTTP values', async () => {
        await launchHeaderedReusableInstance();
        const written: string[] = [];
        mockMpvSockets({ written });

        const session = await openMpvPlayer({
            title: 'Plain stream',
            url: 'https://example.test/custom.m3u8',
            userAgent: 'SecondAgent/1.0',
            referer: 'https://second.example/',
            headers: { 'X-Second': 'yes, indeed' },
        });

        expect(session.status).toBe('opened');
        expect(writtenRequests(written)[0]?.command).toEqual([
            'loadfile',
            'https://example.test/custom.m3u8',
            'replace',
            -1,
            {
                'user-agent': 'SecondAgent/1.0',
                referrer: 'https://second.example/',
                'http-header-fields': 'X-Second: yes\\, indeed',
                start: '0',
                'force-media-title': 'Plain stream',
            },
        ]);
    });

    it.each(['Synthetic News, HD', '[HD] Synthetic News'])(
        'passes a title with punctuation as an unambiguous value: %s',
        async (title) => {
            await launchHeaderedReusableInstance();
            const written: string[] = [];
            mockMpvSockets({ written });

            const session = await openMpvPlayer({
                title,
                url: 'https://example.test/punctuation.m3u8',
            });

            expect(session.status).toBe('opened');
            const loadfile = writtenRequests(written).find(
                (request) => request.command[0] === 'loadfile'
            )?.command;
            expect(loadfile?.[4]).toEqual(
                expect.objectContaining({
                    'force-media-title': title,
                })
            );
        }
    );
});
