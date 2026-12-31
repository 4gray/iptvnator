import { APP_MENU_ACTION } from '@iptvnator/shared/interfaces';
import {
    announceUnreadableProxy,
    applyProxyToSession,
} from './proxy-session.service';

const mockReadProxyConfig = jest.fn();
const mockReadProxyConfigError = jest.fn();

jest.mock('electron', () => ({ app: {}, session: {} }));
jest.mock('./proxy-config', () => ({
    readProxyConfig: () => mockReadProxyConfig(),
    readProxyConfigError: () => mockReadProxyConfigError(),
    readProxyMode: () => 'system',
    readResolvedProxy: () => null,
}));

describe('proxy session', () => {
    beforeEach(() => {
        mockReadProxyConfig.mockReturnValue(null);
        mockReadProxyConfigError.mockReturnValue(null);
    });

    async function applied(): Promise<unknown> {
        const setProxy = jest.fn().mockResolvedValue(undefined);
        await applyProxyToSession({ setProxy } as unknown as Electron.Session);
        return setProxy.mock.calls[0][0];
    }

    it('follows the system proxy when nothing is stored', async () => {
        await expect(applied()).resolves.toEqual({ mode: 'system' });
    });

    it('sends remote requests nowhere while proxy.json cannot be read', async () => {
        mockReadProxyConfigError.mockReturnValue('PROXY.INCOMPATIBLE');
        await expect(applied()).resolves.toEqual({
            proxyRules: 'http://127.0.0.1:9',
        });
    });

    it('announces an unreadable proxy.json after a load, and only then', () => {
        let loaded!: () => void;
        const send = jest.fn();
        announceUnreadableProxy({
            isDestroyed: () => false,
            webContents: {
                on: (_event: string, listener: () => void) => {
                    loaded = listener;
                },
                send,
            },
        } as unknown as Electron.BrowserWindow);

        loaded();
        expect(send).not.toHaveBeenCalled();

        mockReadProxyConfigError.mockReturnValue('PROXY.INCOMPATIBLE');
        loaded();
        expect(send).toHaveBeenCalledWith(APP_MENU_ACTION, 'proxy-unreadable');
    });
});
