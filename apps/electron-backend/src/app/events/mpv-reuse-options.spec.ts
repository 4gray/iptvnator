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
    MPV_PLAYER_ARGUMENTS,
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

type MpvCommandArgument = string | number | Record<string, string> | string[];

function commandsWritten(written: string[]): MpvCommandArgument[][] {
    return written.map((chunk) => JSON.parse(chunk.trim()).command);
}

const stream = {
    title: 'Headered stream',
    url: 'https://example.test/playlist.m3u',
    userAgent: 'Stream Agent/1.0',
    referer: 'https://stream.example/',
    headers: { 'X-Stream': 'yes, indeed' },
};
const plain = {
    title: 'Plain stream',
    url: 'https://example.test/plain.m3u8',
};
const headerOptions = {
    'options/user-agent': 'Saved Agent/1.0',
    'options/referrer': 'https://saved.example/',
    'options/http-header-fields': ['X-Default: one, two', 'X-Mode: saved'],
};
const savedArguments = [
    '--user-agent=Saved Agent/1.0',
    '--referrer=https://saved.example/',
    '--http-header-fields=X-Default: one\\, two,X-Mode: saved',
];

function mockReusableMpv(): void {
    spawnMock.mockReturnValueOnce(createMockChildProcess());
    (store.get as jest.Mock).mockImplementation(
        (key, fallback) =>
            ({
                [MPV_PLAYER_PATH]: '/usr/bin/mpv',
                [MPV_REUSE_INSTANCE]: true,
                [MPV_PLAYER_ARGUMENTS]: savedArguments.join('\n'),
            })[key] ?? fallback
    );
}

function captureMpvCommands(
    written: string[],
    rejectCommand?: 'get_property' | 'loadfile'
): void {
    mockMpvSockets({
        written,
        reply: ([command]) =>
            command === rejectCommand ? 'error running command' : 'success',
        dataForCommand: ([command, property]) => {
            if (command !== 'get_property') return undefined;
            if (property === 'idle-active') return true;
            return headerOptions[property as keyof typeof headerOptions];
        },
    });
}

const streamPropertyUpdates = [
    ['get_property', 'options/user-agent'],
    ['set_property', 'options/user-agent', stream.userAgent],
    ['get_property', 'options/referrer'],
    ['set_property', 'options/referrer', stream.referer],
    ['get_property', 'options/http-header-fields'],
    ['set_property', 'options/http-header-fields', 'X-Stream: yes\\, indeed'],
];

describe('reused MPV HTTP options', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        shutdownMpvSession();
    });

    afterEach(() => {
        shutdownMpvSession();
    });

    it('restores saved HTTP arguments after the overridden stream stops', async () => {
        mockReusableMpv();
        const written: string[] = [];
        captureMpvCommands(written);

        expect((await openMpvPlayer(plain)).status).toBe('opened');
        expect(spawnMock.mock.calls[0][1].slice(0, 3)).toEqual(savedArguments);

        expect((await openMpvPlayer(stream)).status).toBe('opened');
        expect((await openMpvPlayer(plain)).status).toBe('opened');

        expect(spawnMock).toHaveBeenCalledTimes(1);
        expect(commandsWritten(written)).toEqual([
            ['stop'],
            ['get_property', 'idle-active'],
            ...streamPropertyUpdates,
            [
                'loadfile',
                stream.url,
                'replace',
                -1,
                {
                    'user-agent': stream.userAgent,
                    referrer: stream.referer,
                    'http-header-fields': 'X-Stream: yes\\, indeed',
                    start: '0',
                    'force-media-title': stream.title,
                },
            ],
            ['stop'],
            ['get_property', 'idle-active'],
            ...Object.entries(headerOptions).map(([name, value]) => [
                'set_property',
                name,
                value,
            ]),
            [
                'loadfile',
                plain.url,
                'replace',
                -1,
                {
                    start: '0',
                    'force-media-title': plain.title,
                },
            ],
        ]);
    });

    it.each([undefined, 'synthetic-guide-launch'])(
        "keeps the first playlist tune's HTTP settings global (launch ID: %s)",
        async (launchId) => {
            mockReusableMpv();
            const written: string[] = [];
            captureMpvCommands(written);
            const session = await openMpvPlayer({ ...stream, launchId });

            expect(session.status).toBe('opened');
            expect(spawnMock.mock.calls[0][1]).not.toContain(stream.url);
            expect(spawnMock.mock.calls[0][1]).not.toContain(
                '--user-agent=Stream Agent/1.0'
            );
            expect(commandsWritten(written).slice(0, 7)).toEqual([
                ...streamPropertyUpdates,
                ['loadfile', stream.url, 'replace'],
            ]);
        }
    );

    it.each(['get_property', 'loadfile'] as const)(
        'replaces a positional fallback after the first %s is rejected',
        async (rejectCommand) => {
            mockReusableMpv();
            spawnMock.mockReturnValueOnce(createMockChildProcess());
            spawnMock.mockReturnValueOnce(createMockChildProcess());
            captureMpvCommands([], rejectCommand);

            expect((await openMpvPlayer(stream)).status).toBe('opened');
            expect(spawnMock.mock.calls[1][1]).toEqual(
                expect.arrayContaining([
                    '--user-agent=Stream Agent/1.0',
                    stream.url,
                ])
            );

            expect((await openMpvPlayer(plain)).status).toBe('opened');
            expect(spawnMock).toHaveBeenCalledTimes(3);
            expect(spawnMock.mock.calls[2][1].slice(0, 3)).toEqual(
                savedArguments
            );
            expect(spawnMock.mock.calls[2][1]).not.toContain(
                '--user-agent=Stream Agent/1.0'
            );
        }
    );

    it.each(['Synthetic News, HD', '[HD] Synthetic News'])(
        'passes a title with punctuation as an unambiguous value: %s',
        async (title) => {
            mockReusableMpv();
            await openMpvPlayer(plain);
            const written: string[] = [];
            captureMpvCommands(written);

            const session = await openMpvPlayer({
                title,
                url: 'https://example.test/punctuation.m3u8',
            });

            expect(session.status).toBe('opened');
            const loadfile = commandsWritten(written).find(
                (command) => command[0] === 'loadfile'
            );
            expect(loadfile?.[4]).toEqual({
                start: '0',
                'force-media-title': title,
            });
        }
    );
});
