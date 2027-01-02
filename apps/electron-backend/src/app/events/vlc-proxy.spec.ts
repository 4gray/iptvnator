jest.mock('../services/proxy-bridge.service', () => ({
    getPlayerProxyUrl: jest.fn(),
}));

import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import type { ExternalPlayerLaunchContext } from './external-player-launch-context';
import { buildVlcSpawnSpec } from './vlc-proxy';

const PROXY = 'http://127.0.0.1:43210';
const STREAM = 'https://example.com/live.ts';
const direct: ExternalPlayerLaunchContext = {
    mode: 'direct',
    playerPath: 'vlc',
    command: 'vlc',
    argsPrefix: [],
};
const flatpak: ExternalPlayerLaunchContext = {
    mode: 'flatpak-host',
    playerPath: 'vlc',
    command: 'flatpak-spawn',
    argsPrefix: ['--host', '--watch-bus', 'vlc'],
};

describe('buildVlcSpawnSpec', () => {
    const route = getPlayerProxyUrl as jest.Mock;
    beforeEach(() => route.mockReturnValue(PROXY));

    it('passes the proxy through the environment on Linux', () => {
        const spec = buildVlcSpawnSpec(direct, '', [STREAM], 'linux');
        expect(spec.args).toEqual([STREAM]);
        expect(spec.env).toMatchObject({
            PATH: process.env['PATH'],
            http_proxy: PROXY,
            https_proxy: PROXY,
        });
    });

    it('hands the variables to flatpak-spawn, which drops its own', () => {
        const spec = buildVlcSpawnSpec(flatpak, '', [STREAM], 'linux');
        expect(spec.args).toEqual([
            `--env=http_proxy=${PROXY}`,
            `--env=https_proxy=${PROXY}`,
            '--host',
            '--watch-bus',
            'vlc',
            STREAM,
        ]);
    });

    it('passes a full URL to --http-proxy on Windows', () => {
        const spec = buildVlcSpawnSpec(direct, '--loop', [STREAM], 'win32');
        expect(spec.args).toEqual(['--loop', `--http-proxy=${PROXY}`, STREAM]);
        expect(spec.env).toBeUndefined();
    });

    it('leaves the launch alone on macOS, where VLC takes no proxy', () => {
        const spec = buildVlcSpawnSpec(direct, '', [STREAM], 'darwin');
        expect(spec.args).toEqual([STREAM]);
        expect(spec.env).toBeUndefined();
    });

    it.each(['linux', 'win32'] as const)(
        'adds nothing on %s without a proxy',
        (platform) => {
            route.mockReturnValue(null);
            const spec = buildVlcSpawnSpec(direct, '', [STREAM], platform);
            expect(spec.args).toEqual([STREAM]);
            expect(spec.env).toBeUndefined();
        }
    );
});
