import { PROXY_GET, PROXY_TEST } from '@iptvnator/shared/interfaces';
import type { ProxyConfig, ResolvedProxy } from '@iptvnator/shared/interfaces';

type IpcHandler = (event: unknown, config: ProxyConfig) => Promise<unknown>;

// Captured handlers and collaborators. jest.mock factories run when the module
// under test is required (in beforeAll), by which point these `mock`-prefixed
// bindings are initialised; the prefix is what lets the factories reference them.
const mockHandlers = new Map<string, IpcHandler>();
const mockRequest = jest.fn();
const mockResolveProxyConfig = jest.fn();
const mockReadProxyConfigError = jest.fn<string | null, []>(() => null);

jest.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, handler: IpcHandler) =>
            mockHandlers.set(channel, handler),
    },
}));

jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: (...args: unknown[]) => mockRequest(...args),
}));

jest.mock('../services/proxy-config', () => ({
    proxyPasswordIsSet: () => false,
    readProxyConfig: () => ({ mode: 'off' }),
    readProxyConfigError: () => mockReadProxyConfigError(),
    resolveProxyConfig: (...args: unknown[]) => mockResolveProxyConfig(...args),
    writeProxyConfig: () => undefined,
}));

jest.mock('../services/proxy-session.service', () => ({
    applyProxyToSession: () => Promise.resolve(),
}));

beforeAll(() => {
    // Importing registers the PROXY_* handlers on the mocked ipcMain.
    require('./proxy.events');
});

describe('PROXY_TEST probe routing (issue #153, point 6 — P2-B)', () => {
    beforeEach(() => {
        mockRequest.mockReset();
        mockRequest.mockResolvedValue({ status: 200 });
        mockResolveProxyConfig.mockReset();
    });

    function invokeWith(config: ProxyConfig): Promise<unknown> {
        const handler = mockHandlers.get(PROXY_TEST);
        if (!handler) {
            throw new Error('PROXY_TEST handler was not registered');
        }
        return handler(undefined, config);
    }

    function lastCall(): unknown[] {
        expect(mockRequest).toHaveBeenCalledTimes(1);
        return mockRequest.mock.calls[0];
    }

    function overrideProxyOf(call: unknown[]): unknown {
        return (call[1] as { overrideProxy?: unknown }).overrideProxy;
    }

    function policyOf(call: unknown[]): unknown {
        return call[2];
    }

    it('routes the System-mode probe through the environment proxy (unpinned)', async () => {
        await invokeWith({ mode: 'system' } as ProxyConfig);

        const call = lastCall();
        expect(overrideProxyOf(call)).toBe('system');
        // Unpinning is the whole point: a pinned probe sets `proxy: false` and
        // tests a direct hop instead of the System env-proxy route.
        expect(policyOf(call)).toEqual({ resolveThroughProxy: true });
    });

    it('keeps the Off-mode probe pinned-direct with the default policy', async () => {
        await invokeWith({ mode: 'off' } as ProxyConfig);

        const call = lastCall();
        expect(overrideProxyOf(call)).toBe('off');
        expect(policyOf(call)).toEqual({});
    });

    it('routes the Manual-mode probe through its resolved proxy, not the env proxy', async () => {
        const resolved: ResolvedProxy = {
            url: 'http://127.0.0.1:8080',
            bypass: [],
        };
        mockResolveProxyConfig.mockReturnValue(resolved);

        await invokeWith({
            mode: 'manual',
            url: 'http://127.0.0.1:8080',
        } as ProxyConfig);

        const call = lastCall();
        expect(overrideProxyOf(call)).toBe(resolved);
        expect(policyOf(call)).toEqual({});
    });
});

describe('PROXY_GET state (issue #153, point 2 — corrupt-file surfacing)', () => {
    function getState(): Promise<unknown> {
        const handler = mockHandlers.get(PROXY_GET);
        if (!handler) {
            throw new Error('PROXY_GET handler was not registered');
        }
        return Promise.resolve(handler(undefined, {} as ProxyConfig));
    }

    beforeEach(() => {
        mockReadProxyConfigError.mockReset();
        mockReadProxyConfigError.mockReturnValue(null);
    });

    it('surfaces a null error when the stored file is valid', async () => {
        expect(await getState()).toMatchObject({ error: null });
    });

    it('surfaces the read error so the Proxy section can show it', async () => {
        mockReadProxyConfigError.mockReturnValue('PROXY.INCOMPATIBLE');
        expect(await getState()).toMatchObject({ error: 'PROXY.INCOMPATIBLE' });
    });
});
