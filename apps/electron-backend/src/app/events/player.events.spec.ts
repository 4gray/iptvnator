jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('fs', () => {
    const actual = jest.requireActual<typeof import('fs')>('fs');
    return { ...actual, existsSync: jest.fn(actual.existsSync) };
});

jest.mock('child_process', () => ({
    spawn: jest.fn(),
}));

jest.mock('../app', () => ({
    __esModule: true,
    default: {
        mainWindow: null,
    },
}));

jest.mock('../services/store.service', () => ({
    MPV_PLAYER_PATH: 'MPV_PLAYER_PATH',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    VLC_PLAYER_PATH: 'VLC_PLAYER_PATH',
    VLC_REUSE_INSTANCE: 'VLC_REUSE_INSTANCE',
    store: {
        get: jest.fn(),
        set: jest.fn(),
    },
}));

jest.mock('../startup/login-shell-path', () => ({
    waitForLoginShellPath: jest.fn(() => Promise.resolve()),
}));

jest.mock('../services/stalker-playback-context.service', () => ({
    getStalkerPlaybackContextHeaders: jest.fn(() => undefined),
}));

import { ipcMain } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import {
    MPV_PLAYER_PATH,
    store,
    VLC_PLAYER_PATH,
    VLC_REUSE_INSTANCE,
} from '../services/store.service';
import {
    buildExternalPlayerSpawnSpec,
    buildPlayerArgsWithCustomArguments,
    buildVlcEnqueueCommands,
    isRunningInFlatpak,
    parseExternalPlayerArguments,
    parseVlcRcPlaybackState,
    parseVlcRcNumericResponse,
    resolveExternalPlayerLaunchContext,
    shouldReuseMpvInstance,
    shouldReuseVlcInstance,
    shouldUseMpvSocketBridge,
} from './player.events';
import { openVlcPlayer } from './vlc-session.service';
import { externalPlayerSessions } from './external-player-runtime';
import { waitForLoginShellPath } from '../startup/login-shell-path';

function createPathExists(existingPaths: string[]) {
    return (candidatePath: string) => existingPaths.includes(candidatePath);
}

function createReadDirectory(entriesByPath: Record<string, string[]>) {
    return (directoryPath: string) => entriesByPath[directoryPath] ?? [];
}

function createMockChildProcess(): ChildProcess {
    return Object.assign(new EventEmitter(), {
        killed: false,
        kill: jest.fn(() => true),
        stderr: null,
        stdout: null,
        unref: jest.fn(),
    }) as unknown as ChildProcess;
}

async function waitForSpawnCallCount(count: number): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt += 1) {
        if ((spawn as unknown as jest.Mock).mock.calls.length >= count) {
            return;
        }

        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }

    throw new Error(`Expected ${count} VLC spawn calls`);
}

function getIpcMainHandler(channel: string): (...args: unknown[]) => unknown {
    const handleMock = ipcMain.handle as unknown as jest.Mock;
    const calls = handleMock.mock.calls as Array<
        [string, (...args: unknown[]) => unknown]
    >;
    const match = calls.find(
        ([registeredChannel]) => registeredChannel === channel
    );

    if (!match) {
        throw new Error(`Missing ipcMain handler for ${channel}`);
    }

    return match[1];
}

it('rejects navigation IPC for an unknown session or launch', () => {
    expect(
        getIpcMainHandler('REQUEST_EXTERNAL_PLAYER_NEXT')(
            {},
            'unknown-session',
            'unknown-launch'
        )
    ).toBe(false);
    expect(
        getIpcMainHandler('REQUEST_EXTERNAL_PLAYER_PREVIOUS')(
            {},
            'unknown-session',
            'unknown-launch'
        )
    ).toBe(false);
    expect(
        getIpcMainHandler('SET_EXTERNAL_PLAYER_NAVIGATION_STATE')(
            {},
            'unknown-session',
            'unknown-launch',
            {
                canPrevious: true,
                canNext: true,
                autoplay: true,
            }
        )
    ).toBe(false);
});

describe('player.events Flatpak launch helpers', () => {
    it('detects Flatpak only on Linux when /.flatpak-info exists', () => {
        expect(
            isRunningInFlatpak(createPathExists(['/.flatpak-info']), 'linux')
        ).toBe(true);
        expect(
            isRunningInFlatpak(createPathExists(['/.flatpak-info']), 'darwin')
        ).toBe(false);
        expect(isRunningInFlatpak(createPathExists([]), 'linux')).toBe(false);
    });

    it('keeps direct Linux player launching outside Flatpak', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'mpv',
            undefined,
            {
                platform: 'linux',
                isFlatpak: false,
                pathExists: createPathExists(['/usr/local/bin/mpv']),
            }
        );
        const spawnSpec = buildExternalPlayerSpawnSpec(launchContext, [
            '--ytdl=no',
            'https://example.com/stream.m3u8',
        ]);

        expect(launchContext).toEqual({
            mode: 'direct',
            playerPath: '/usr/local/bin/mpv',
            command: '/usr/local/bin/mpv',
            argsPrefix: [],
        });
        expect(spawnSpec).toEqual({
            mode: 'direct',
            playerPath: '/usr/local/bin/mpv',
            command: '/usr/local/bin/mpv',
            args: ['--ytdl=no', 'https://example.com/stream.m3u8'],
        });
    });

    it('builds Flatpak host launches with bare player names by default', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'vlc',
            undefined,
            {
                platform: 'linux',
                isFlatpak: true,
                pathExists: createPathExists(['/usr/bin/vlc']),
            }
        );
        const spawnSpec = buildExternalPlayerSpawnSpec(launchContext, [
            '--extraintf=rc',
            'https://example.com/stream.m3u8',
        ]);

        expect(launchContext).toEqual({
            mode: 'flatpak-host',
            playerPath: 'vlc',
            command: 'flatpak-spawn',
            argsPrefix: ['--host', '--watch-bus', 'vlc'],
        });
        expect(spawnSpec.args).toEqual([
            '--host',
            '--watch-bus',
            'vlc',
            '--extraintf=rc',
            'https://example.com/stream.m3u8',
        ]);
    });

    it('passes custom host player paths through Flatpak launching unchanged', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'mpv',
            '/opt/mpv/bin/mpv',
            {
                platform: 'linux',
                isFlatpak: true,
            }
        );

        expect(launchContext).toEqual({
            mode: 'flatpak-host',
            playerPath: '/opt/mpv/bin/mpv',
            command: 'flatpak-spawn',
            argsPrefix: ['--host', '--watch-bus', '/opt/mpv/bin/mpv'],
        });
    });

    it('resolves custom macOS MPV app bundles to their executable', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'mpv',
            '/Applications/mpv copy.app',
            {
                platform: 'darwin',
                isFlatpak: false,
            }
        );

        expect(launchContext).toEqual({
            mode: 'direct',
            playerPath: '/Applications/mpv copy.app/Contents/MacOS/mpv',
            command: '/Applications/mpv copy.app/Contents/MacOS/mpv',
            argsPrefix: [],
        });
    });

    it('resolves custom macOS VLC app bundles to their executable', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'vlc',
            '/Applications/VLC.app/',
            {
                platform: 'darwin',
                isFlatpak: false,
            }
        );

        expect(launchContext).toEqual({
            mode: 'direct',
            playerPath: '/Applications/VLC.app/Contents/MacOS/VLC',
            command: '/Applications/VLC.app/Contents/MacOS/VLC',
            argsPrefix: [],
        });
    });

    it('resolves versioned Homebrew Cask VLC app installs on macOS', () => {
        const caskVlcPath =
            '/opt/homebrew/Caskroom/vlc/3.0.21/VLC.app/Contents/MacOS/VLC';
        const launchContext = resolveExternalPlayerLaunchContext(
            'vlc',
            undefined,
            {
                platform: 'darwin',
                isFlatpak: false,
                pathExists: createPathExists([caskVlcPath]),
                readDirectory: createReadDirectory({
                    '/opt/homebrew/Caskroom/vlc': ['3.0.21'],
                }),
            }
        );

        expect(launchContext).toEqual({
            mode: 'direct',
            playerPath: caskVlcPath,
            command: caskVlcPath,
            argsPrefix: [],
        });
    });

    it('keeps custom macOS executable player paths unchanged', () => {
        const launchContext = resolveExternalPlayerLaunchContext(
            'mpv',
            '/Applications/mpv.app/Contents/MacOS/mpv',
            {
                platform: 'darwin',
                isFlatpak: false,
            }
        );

        expect(launchContext).toEqual({
            mode: 'direct',
            playerPath: '/Applications/mpv.app/Contents/MacOS/mpv',
            command: '/Applications/mpv.app/Contents/MacOS/mpv',
            argsPrefix: [],
        });
    });

    it('parses custom player arguments as one argument per non-empty line', () => {
        expect(
            parseExternalPlayerArguments(
                '  --screen=1\n\n--geometry=1280x720\r\n  --hwdec=auto-safe  '
            )
        ).toEqual(['--screen=1', '--geometry=1280x720', '--hwdec=auto-safe']);
    });

    it('treats missing custom player arguments as no arguments', () => {
        expect(parseExternalPlayerArguments(undefined)).toEqual([]);
        expect(parseExternalPlayerArguments('   \n  ')).toEqual([]);
    });

    it('adds custom player arguments before IPTVnator runtime arguments', () => {
        expect(
            buildPlayerArgsWithCustomArguments(
                '--screen=1\n--geometry=1280x720',
                [
                    '--ytdl=no',
                    '--force-media-title=News',
                    'https://example.com/stream.m3u8',
                ]
            )
        ).toEqual([
            '--screen=1',
            '--geometry=1280x720',
            '--ytdl=no',
            '--force-media-title=News',
            'https://example.com/stream.m3u8',
        ]);
    });

    it('disables MPV reuse and socket bridging only in Flatpak', () => {
        expect(shouldReuseMpvInstance(true, true)).toBe(false);
        expect(shouldUseMpvSocketBridge(true)).toBe(false);

        expect(shouldReuseMpvInstance(true, false)).toBe(true);
        expect(shouldReuseMpvInstance(false, false)).toBe(false);
        expect(shouldUseMpvSocketBridge(false)).toBe(true);
    });

    it('disables VLC reuse only in Flatpak', () => {
        expect(shouldReuseVlcInstance(true, true)).toBe(false);
        expect(shouldReuseVlcInstance(true, false)).toBe(true);
        expect(shouldReuseVlcInstance(false, false)).toBe(false);
    });

    it('parses numeric VLC RC responses that include the prompt prefix', () => {
        expect(
            parseVlcRcNumericResponse(`VLC media player 3.0.20 Vetinari
Command Line Interface initialized. Type \`help' for help.
> 20
> `)
        ).toBe('20');

        expect(
            parseVlcRcNumericResponse(`VLC media player 3.0.20 Vetinari
Command Line Interface initialized. Type \`help' for help.
> 9281
> `)
        ).toBe('9281');
    });

    it('returns an empty string for non-numeric VLC RC responses', () => {
        expect(
            parseVlcRcNumericResponse(`VLC media player 3.0.20 Vetinari
Command Line Interface initialized. Type \`help' for help.
> ( state playing )
> `)
        ).toBe('');
    });

    it('parses VLC RC playback states from status output', () => {
        expect(
            parseVlcRcPlaybackState(`VLC media player 3.0.20 Vetinari
Command Line Interface initialized. Type \`help' for help.
> ( audio volume: 196 )
( state playing )
> `)
        ).toBe('playing');

        expect(
            parseVlcRcPlaybackState(`VLC media player 3.0.20 Vetinari
Command Line Interface initialized. Type \`help' for help.
> ( state stopped )
> `)
        ).toBe('stopped');
    });
});

describe('player.events external player path settings', () => {
    beforeEach(() => {
        (store.set as unknown as jest.Mock).mockClear();
    });

    it('stores cleared VLC player paths as an empty string', () => {
        getIpcMainHandler('SET_VLC_PLAYER_PATH')({}, '   ');

        expect(store.set).toHaveBeenCalledWith(VLC_PLAYER_PATH, '');
    });

    it('trims custom MPV player paths before storing them', () => {
        getIpcMainHandler('SET_MPV_PLAYER_PATH')(
            {},
            '  /Applications/mpv.app/Contents/MacOS/mpv  '
        );

        expect(store.set).toHaveBeenCalledWith(
            MPV_PLAYER_PATH,
            '/Applications/mpv.app/Contents/MacOS/mpv'
        );
    });

    it('persists the VLC reuse-instance preference', () => {
        getIpcMainHandler('SET_VLC_REUSE_INSTANCE')({}, true);

        expect(store.set).toHaveBeenCalledWith(VLC_REUSE_INSTANCE, true);
    });
});

describe('openVlcPlayer', () => {
    beforeEach(() => {
        (spawn as unknown as jest.Mock).mockReset();
        (store.get as unknown as jest.Mock).mockImplementation(
            (_key: string, fallback?: unknown) => fallback
        );
    });

    it('rejects when VLC process spawning emits an error', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        try {
            const proc = createMockChildProcess();
            (spawn as unknown as jest.Mock).mockReturnValue(proc);

            const openPromise = openVlcPlayer({
                title: 'Broken VLC',
                url: 'https://example.com/live.m3u8',
            });
            proc.emit('error', new Error('spawn vlc ENOENT'));

            await expect(openPromise).rejects.toThrow(
                'Failed to start VLC player: spawn vlc ENOENT'
            );
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });

    it('rejects when VLC RC retry spawning also emits an error', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        try {
            const firstProc = createMockChildProcess();
            const retryProc = createMockChildProcess();
            (spawn as unknown as jest.Mock)
                .mockReturnValueOnce(firstProc)
                .mockReturnValueOnce(retryProc);
            (store.get as unknown as jest.Mock).mockImplementation(
                (key: string, fallback?: unknown) =>
                    key === VLC_REUSE_INSTANCE ? true : fallback
            );

            const openPromise = openVlcPlayer({
                title: 'Broken reusable VLC',
                url: 'https://example.com/live.m3u8',
            });

            await waitForSpawnCallCount(1);
            firstProc.emit('error', new Error('spawn vlc ENOENT'));
            await waitForSpawnCallCount(2);
            retryProc.emit('error', new Error('spawn vlc ENOENT'));

            await expect(openPromise).rejects.toThrow(
                'Failed to start VLC player: spawn vlc ENOENT'
            );
            expect(spawn).toHaveBeenCalledTimes(2);
            expect((spawn as unknown as jest.Mock).mock.calls[0][1]).toContain(
                '--extraintf=rc'
            );
            expect(
                (spawn as unknown as jest.Mock).mock.calls[1][1]
            ).not.toContain('--extraintf=rc');
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });
});

describe('external player launch handlers', () => {
    it('keeps PATH-dependent availability unknown after the shell wait times out', async () => {
        (waitForLoginShellPath as jest.Mock).mockResolvedValue(false);
        await expect(
            getIpcMainHandler('GET_EXTERNAL_PLAYER_AVAILABILITY')(
                {},
                { mpv: 'missing-mpv-on-path', vlc: 'missing-vlc-on-path' }
            )
        ).resolves.toEqual({ mpv: null, vlc: null });
        (waitForLoginShellPath as jest.Mock).mockResolvedValue(true);
    });
    it('waits for shell PATH before reporting bare-name availability', async () => {
        let settle: () => void = () => undefined;
        const wait = new Promise<void>((resolve) => {
            settle = resolve;
        });
        (waitForLoginShellPath as jest.Mock).mockReturnValue(wait);
        let complete = false;
        const probe = Promise.resolve(
            getIpcMainHandler('GET_EXTERNAL_PLAYER_AVAILABILITY')(
                {},
                { mpv: 'missing-mpv-on-path', vlc: 'missing-vlc-on-path' }
            )
        ).then((result) => {
            complete = true;
            return result;
        });
        await Promise.resolve();
        expect(complete).toBe(false);
        settle();
        await expect(probe).resolves.toEqual({ mpv: false, vlc: false });
        (waitForLoginShellPath as jest.Mock).mockResolvedValue(undefined);
    });
    const pathKeys: Record<string, string> = {
        OPEN_MPV_PLAYER: MPV_PLAYER_PATH,
        OPEN_VLC_PLAYER: VLC_PLAYER_PATH,
    };

    function configurePlayerPath(channel: string, playerPath: string): void {
        (store.get as unknown as jest.Mock).mockImplementation(
            (key: string, fallback?: unknown) =>
                key === pathKeys[channel] ? playerPath : fallback
        );
    }

    async function launchUntilSpawn(
        channel: string,
        wait: Promise<void>,
        afterLaunch: () => Promise<void>
    ): Promise<void> {
        (waitForLoginShellPath as jest.Mock).mockReturnValueOnce(wait);
        const proc = createMockChildProcess();
        const retry = createMockChildProcess();
        (spawn as jest.Mock)
            .mockReturnValueOnce(proc)
            .mockReturnValueOnce(retry);
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        try {
            const launch = Promise.resolve(
                getIpcMainHandler(channel)(
                    {},
                    'https://example.com/live.m3u8',
                    'Live',
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    'synthetic-launch',
                    'synthetic-request'
                )
            ).catch(() => undefined);
            await afterLaunch();
            const sessionId = externalPlayerSessions.getActiveSessionId();
            expect(
                externalPlayerSessions.getSession(sessionId ?? '')
            ).toMatchObject({
                launchId: 'synthetic-launch',
                requestId: 'synthetic-request',
            });
            proc.emit('error', new Error('spawn ENOENT'));
            const args: string[] = (spawn as jest.Mock).mock.calls[0][1];
            if (args.some((arg) => arg.startsWith('--rc-unix='))) {
                await waitForSpawnCallCount(2);
                retry.emit('error', new Error('spawn ENOENT'));
            }
            await launch;
        } finally {
            consoleErrorSpy.mockRestore();
        }
    }

    beforeEach(() => {
        (spawn as unknown as jest.Mock).mockReset();
        (waitForLoginShellPath as jest.Mock).mockClear();
    });

    it.each(['OPEN_MPV_PLAYER', 'OPEN_VLC_PLAYER'])(
        '%s spawns a bare player name only after the login shell PATH lookup settled',
        async (channel) => {
            configurePlayerPath(channel, 'player-on-shell-path');
            let settle: () => void = () => undefined;
            const wait = new Promise<void>((resolve) => {
                settle = resolve;
            });
            await launchUntilSpawn(channel, wait, async () => {
                await new Promise<void>((resolve) => setImmediate(resolve));
                expect(spawn).not.toHaveBeenCalled();
                settle();
                await waitForSpawnCallCount(1);
            });
        }
    );

    it.each(['OPEN_MPV_PLAYER', 'OPEN_VLC_PLAYER'])(
        '%s does not wait for a Flatpak host launch of a bare name',
        async (channel) => {
            const originalPlatform = process.platform;
            const existsSync = fs.existsSync as unknown as jest.Mock;
            existsSync.mockImplementation(
                (candidate: unknown) => String(candidate) === '/.flatpak-info'
            );
            Object.defineProperty(process, 'platform', { value: 'linux' });
            configurePlayerPath(channel, 'player-on-host-path');
            try {
                await launchUntilSpawn(
                    channel,
                    new Promise<void>(() => undefined),
                    async () => {
                        await waitForSpawnCallCount(1);
                        expect(waitForLoginShellPath).not.toHaveBeenCalled();
                        expect(
                            (spawn as unknown as jest.Mock).mock.calls[0][0]
                        ).toBe('flatpak-spawn');
                        if (channel === 'OPEN_VLC_PLAYER')
                            expect(
                                (spawn as jest.Mock).mock.calls[0][1]
                            ).not.toEqual(
                                expect.arrayContaining([
                                    expect.stringMatching(/^--rc-/),
                                ])
                            );
                    }
                );
            } finally {
                existsSync.mockImplementation(
                    jest.requireActual<typeof import('fs')>('fs').existsSync
                );
                Object.defineProperty(process, 'platform', {
                    value: originalPlatform,
                });
            }
        }
    );

    it.each(['OPEN_MPV_PLAYER', 'OPEN_VLC_PLAYER'])(
        '%s starts a configured executable path without waiting',
        async (channel) => {
            configurePlayerPath(channel, '/opt/players/bin/player');
            await launchUntilSpawn(
                channel,
                new Promise<void>(() => undefined),
                async () => {
                    await waitForSpawnCallCount(1);
                    expect(waitForLoginShellPath).not.toHaveBeenCalled();
                }
            );
        }
    );
});

describe('buildVlcEnqueueCommands', () => {
    it('clears the playlist and adds the URL with no extra options', () => {
        expect(
            buildVlcEnqueueCommands({ url: 'http://stream.example/a.m3u8' })
        ).toEqual(['clear', 'add http://stream.example/a.m3u8 :start-time=0']);
    });

    it('attaches per-input HTTP options inline with the add command', () => {
        const commands = buildVlcEnqueueCommands({
            url: 'http://stream.example/a.m3u8',
            title: 'Channel One',
            userAgent: 'Custom/1.0',
            referer: 'https://referer.example',
            headers: { 'X-Token': 'abc' },
        });

        expect(commands[0]).toBe('clear');
        expect(commands[1]).toBe(
            'add http://stream.example/a.m3u8 :start-time=0 :http-user-agent=Custom/1.0 :http-referrer=https://referer.example :http-header=X-Token: abc :meta-title=Channel One'
        );
    });

    it('falls back to origin when referer is absent', () => {
        const commands = buildVlcEnqueueCommands({
            url: 'http://stream.example/a.m3u8',
            origin: 'https://origin.example',
        });

        expect(commands[1]).toContain(':http-referrer=https://origin.example');
    });

    it('appends a seek command when startTime is provided', () => {
        const commands = buildVlcEnqueueCommands({
            url: 'http://stream.example/a.m3u8',
            startTime: 42.7,
        });

        expect(commands).toEqual([
            'clear',
            'add http://stream.example/a.m3u8 :start-time=42',
            'seek 42',
        ]);
    });

    it('skips empty header values', () => {
        const commands = buildVlcEnqueueCommands({
            url: 'http://stream.example/a.m3u8',
            headers: { 'X-Empty': '   ', 'X-Real': 'value' },
        });

        expect(commands[1]).toContain(':http-header=X-Real: value');
        expect(commands[1]).not.toContain('X-Empty');
    });
});
