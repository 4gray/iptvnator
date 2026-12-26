import type { AndroidLibraryControls } from '@iptvnator/services/android-shell-controls';
import {
    inspectAndroidServer,
    selectAndroidServer,
} from './android-server-inspection';

describe('public server discovery in older handheld shells', () => {
    const originalFetch = globalThis.fetch;
    const apiUrl = 'https://library.example/api';
    const controls = {
        libraryConnection: () => ({
            origin: '',
            savedOrigin: '',
            canScanQr: true,
        }),
        scanLibraryQr: vi.fn(),
        disconnectLibrary: vi.fn(),
        pairLibrary: vi.fn(),
        connectLibrary: vi.fn(),
    } satisfies AndroidLibraryControls;
    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it.each([
        ['none', [], 'sources'],
        ['token', [], 'token'],
        ['token', ['browser-pairing-v1'], 'pair'],
        ['token', ['cloudflare-device-v1'], 'access'],
    ] as const)(
        'classifies public metadata with %s and %j as %s',
        async (auth, capabilities, expected) => {
            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    instanceId: 'fixture',
                    auth,
                    capabilities: ['sources-v1', ...capabilities],
                }),
            });
            expect(await inspectAndroidServer(controls, apiUrl)).toBe(expected);
            expect(globalThis.fetch).toHaveBeenCalledWith(
                apiUrl + '/v1/instance',
                expect.objectContaining({
                    credentials: 'omit',
                    redirect: 'error',
                    referrerPolicy: 'no-referrer',
                })
            );
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        }
    );

    it.each(['sources', 'token'] as const)(
        'opens the native NAS client for %s without sending a browser request',
        async (kind) => {
            const api = 'https://library.example.test/prefix/api';
            const native = {
                ...controls,
                inspectServer: vi.fn().mockResolvedValue(kind),
                connectNasLibrary: vi.fn(),
            };
            globalThis.fetch = vi.fn();
            const result = await selectAndroidServer(
                native,
                api,
                '',
                () => true
            );
            expect(result).toBe('native');
            expect(native.connectNasLibrary).toHaveBeenCalledWith(
                api,
                kind === 'token'
            );
            expect(globalThis.fetch).not.toHaveBeenCalled();
        }
    );

    it.each([
        [
            apiUrl,
            'Bearer resource_metadata="https://auth.example/resource"',
            'access',
        ],
        [apiUrl, 'Bearer resource_metadata="invalid"', 'unknown'],
        [apiUrl, 'Basic realm="sources"', 'unknown'],
        [
            'http://library.example/api',
            'Bearer resource_metadata="https://auth.example/resource"',
            'unknown',
        ],
    ])(
        'recognizes a secure Access challenge for %s (%s)',
        async (api, challenge, expected) => {
            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 401,
                headers: new Headers({ 'WWW-Authenticate': challenge }),
            });
            expect(await inspectAndroidServer(controls, api)).toBe(expected);
        }
    );
});
