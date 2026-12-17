import { ipcMain } from 'electron';
import type {
    ProxyConfig,
    ProxyConfigState,
    ProxyTestResult,
} from '@iptvnator/shared/interfaces';
import {
    PROXY_GET,
    PROXY_SET,
    PROXY_TEST,
} from '@iptvnator/shared/interfaces';
import {
    proxyPasswordIsSet,
    readProxyConfig,
    resolveProxyConfig,
    writeProxyConfig,
} from '../services/proxy-config';
import { applyProxyToSession } from '../services/proxy-session.service';
import { requestWithValidatedRedirects } from '../util/validated-axios';

/** Neutral, stable host for the reachability probe (RFC 2606 example domain). */
const PROXY_TEST_URL = 'https://example.com';
const PROXY_TEST_TIMEOUT_MS = 10000;

export default class ProxyEvents {
    static bootstrapProxyEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

function currentState(): ProxyConfigState {
    return { config: readProxyConfig(), passwordSet: proxyPasswordIsSet() };
}

ipcMain.handle(PROXY_GET, (): ProxyConfigState => currentState());

ipcMain.handle(
    PROXY_SET,
    async (_event, config: ProxyConfig): Promise<ProxyConfigState> => {
        writeProxyConfig(config);
        await applyProxyToSession();
        return currentState();
    }
);

ipcMain.handle(
    PROXY_TEST,
    async (_event, config: ProxyConfig): Promise<ProxyTestResult> => {
        try {
            const response = await requestWithValidatedRedirects(
                PROXY_TEST_URL,
                {
                    method: 'HEAD',
                    manualProxy: resolveProxyConfig(config) ?? undefined,
                    timeout: PROXY_TEST_TIMEOUT_MS,
                    validateStatus: () => true,
                }
            );
            return { ok: true, status: response.status };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        }
    }
);
