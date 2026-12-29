import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
    ipcMain,
    utilityProcess,
    type BrowserWindow,
    type IpcMainInvokeEvent,
    type UtilityProcess,
} from 'electron';
import {
    HOSTED_SERVER_PORT,
    type HostedServerMode,
    type HostedServerStatus,
    type HostedServerWorkerMessage,
} from '@iptvnator/shared/interfaces';
import {
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_LAN_ADDRESS,
    HOSTED_SERVER_MODE,
    HOSTED_SERVER_CONFIGURATIONS,
    HOSTED_SERVER_INSTANCE_ID,
    store,
} from './store.service';

import {
    getHostedServerAccessCode,
    HOSTED_SERVER_LOCAL_URL,
    setHostedServerSession,
} from './hosted-server-session';
import * as files from './hosted-server-files';
import { registerHostedDeviceEvents } from './hosted-device-control';
import { createHostedWorkerClient } from './hosted-worker-client';
import {
    checkHostedPublicRoute,
    isPrivateLanAddress,
    privateLanAddresses,
    validateHostedMode,
    validateHostedTunnelToken,
} from './hosted-mode-config';
import {
    registerHostedCloudflareEvents,
    refreshHostedCloudflareStatus,
    stopHostedCloudflare,
    startHostedCloudflare,
    shutdownHostedCloudflare,
} from './hosted-cloudflare.service';
import { registerHostedServerControl } from './hosted-server-control-events';
import { handleBridgeInvoke } from '../events/bridge-invoke-handler';
import {
    registerHostedCloudflareSetup,
    stopHostedCloudflareSetup,
} from './hosted-cloudflare-setup-events';
const PORT = HOSTED_SERVER_PORT;

let child: UtilityProcess | undefined;
let state: HostedServerStatus = { state: 'stopped' };
let transition = Promise.resolve();
let checkingRoute: Promise<void> | undefined;

function status(): HostedServerStatus {
    const { entry, assets } = files.hostedWorkerPaths();
    if (!existsSync(entry) || !existsSync(join(assets, 'index.html')))
        return { state: 'unavailable' };
    if (files.hostedResetPending())
        return { state: 'error', error: 'reset', autoStart: false };
    const availableAddresses = privateLanAddresses();
    const lanAddress = store.get(HOSTED_SERVER_LAN_ADDRESS, '') || undefined;
    const lanUrl =
        lanAddress && availableAddresses.includes(lanAddress)
            ? state.lanUrl
            : undefined;
    return {
        ...state,
        autoStart: store.get(HOSTED_SERVER_ENABLED, false),
        configuration: store.get(HOSTED_SERVER_MODE),
        savedConfigurations: store.get(HOSTED_SERVER_CONFIGURATIONS),
        availableAddresses,
        lanAddress,
        lanUrl,
        ...(state.mode === 'lan' ? { endpoint: lanUrl } : {}),
    };
}

async function start(
    lanAddress: string,
    configuration?: HostedServerMode,
    connectorToken?: string
): Promise<void> {
    if (child || status().state === 'unavailable') return;
    state = { state: 'starting' };
    const lanHost = privateLanAddresses().includes(lanAddress)
        ? lanAddress
        : '';
    const listener =
        configuration?.mode === 'lan'
            ? { ...configuration, address: lanHost }
            : configuration;
    let failure: HostedServerStatus['error'] = 'startup';
    try {
        const { entry, assets } = files.hostedWorkerPaths();
        const code = files.hostedAccessCode();
        const process = utilityProcess.fork(entry, [], {
            env: {
                ...globalThis.process.env,
                IPTVNATOR_STORAGE: 'server',
                IPTVNATOR_DATA_DIR: files.hostedDataDir(),
                // The E2E data root would take precedence over the hosted directory.
                IPTVNATOR_E2E_DATA_DIR: '',
                IPTVNATOR_SOURCE_PROFILE: '',
                IPTVNATOR_ACCESS_TOKEN: code,
                IPTVNATOR_HOSTED_ASSETS: assets,
                IPTVNATOR_HOSTED_LAN: lanHost,
                IPTVNATOR_HOSTED_MODE: listener ? JSON.stringify(listener) : '',
                ...(configuration?.mode === 'cloudflare'
                    ? {
                          IPTVNATOR_CLOUDFLARE_ACCESS_ORIGIN:
                              configuration.origin,
                          IPTVNATOR_CLOUDFLARE_ACCESS_TEAM: configuration.team,
                          IPTVNATOR_CLOUDFLARE_ACCESS_AUDIENCE:
                              configuration.audience,
                      }
                    : {}),
                PORT: String(PORT),
            },
            stdio: 'ignore',
            serviceName: 'IPTVnator Hosted Server',
        });
        child = process;
        const instanceId = await new Promise<string>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error()), 20000);
            process.once('message', (message: HostedServerWorkerMessage) => {
                clearTimeout(timeout);
                if ('ready' in message) resolve(message.instanceId);
                else if ('error' in message) {
                    failure = message.error;
                    reject(new Error());
                }
            });
            process.once('exit', () => {
                clearTimeout(timeout);
                if (child !== process) return;
                child = undefined;
                setHostedServerSession();
                stopHostedCloudflare();
                if (state.state !== 'stopping')
                    state = { state: 'error', error: failure };
                reject(new Error());
            });
        });
        if (configuration?.mode === 'cloudflare' && configuration.managed) {
            failure = 'connector';
            const connector = await startHostedCloudflare(connectorToken);
            if (child !== process || connector.state !== 'running')
                throw new Error();
            failure = 'startup';
        }
        if (!configuration || configuration.mode === 'lan')
            store.set(HOSTED_SERVER_LAN_ADDRESS, lanAddress);
        if (configuration) {
            const previous = store.get(HOSTED_SERVER_MODE);
            store.set(HOSTED_SERVER_CONFIGURATIONS, {
                ...store.get(HOSTED_SERVER_CONFIGURATIONS),
                ...(previous ? { [previous.mode]: previous } : {}),
                [configuration.mode]: configuration,
            });
            store.set(HOSTED_SERVER_MODE, configuration);
        }
        if (configuration) store.set(HOSTED_SERVER_INSTANCE_ID, instanceId);
        store.set(HOSTED_SERVER_ENABLED, true);
        setHostedServerSession({
            instanceId,
            code,
            ...(configuration
                ? { request: createHostedWorkerClient(process) }
                : {}),
        });
        const lanUrl = lanHost ? `http://${lanHost}:${PORT}` : undefined;
        const endpoint =
            configuration && 'origin' in configuration
                ? configuration.origin
                : lanUrl;
        state = {
            state: 'running',
            localUrl: HOSTED_SERVER_LOCAL_URL,
            lanUrl,
            ...(configuration
                ? {
                      endpoint,
                      mode: configuration.mode,
                      httpsOrigin:
                          'origin' in configuration
                              ? configuration.origin
                              : undefined,
                      publicRoute:
                          configuration.mode === 'cloudflare'
                              ? 'unchecked'
                              : undefined,
                  }
                : {}),
        };
        verifyPublicRoute();
    } catch {
        if (configuration?.mode === 'cloudflare')
            await shutdownHostedCloudflare().catch(() => undefined);
        const failedProcess = child;
        if (failedProcess) {
            await new Promise<void>((resolve) => {
                const timeout = setTimeout(() => {
                    resolve();
                }, 6000);
                failedProcess.once('exit', () => {
                    clearTimeout(timeout);
                    resolve();
                });
                failedProcess.kill();
            });
        }
        state = { state: 'error', error: failure };
    }
}

function verifyPublicRoute(): Promise<void> | undefined {
    if (checkingRoute) return checkingRoute;
    if (
        state.state !== 'running' ||
        state.mode !== 'cloudflare' ||
        !state.endpoint
    )
        return;
    const worker = child;
    const endpoint = state.endpoint;
    checkingRoute = checkHostedPublicRoute(endpoint)
        .then((publicRoute) => {
            if (
                worker === child &&
                state.state === 'running' &&
                state.endpoint === endpoint
            )
                state = { ...state, publicRoute };
        })
        .finally(() => {
            checkingRoute = undefined;
        });
    return checkingRoute;
}

async function shutdownWorker(): Promise<void> {
    const connector = shutdownHostedCloudflare();
    void connector.catch(() => undefined);
    const process = child;
    if (process) {
        state = { state: 'stopping' };
        try {
            await new Promise<void>((resolve, reject) => {
                const onExit = () => {
                    clearTimeout(forceStop);
                    clearTimeout(deadline);
                    resolve();
                };
                const forceStop = setTimeout(() => process.kill(), 6000);
                const deadline = setTimeout(() => {
                    process.off('exit', onExit);
                    reject(new Error('Hosted worker did not stop'));
                }, 8000);
                process.once('exit', onExit);
                try {
                    process.postMessage('stop');
                } catch {
                    process.kill();
                }
            });
        } catch (error) {
            setHostedServerSession();
            state = { state: 'error', error: 'startup' };
            throw error;
        }
    }
    state = { state: 'stopped' };
    await connector;
}

function enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = transition.then(operation);
    transition = result.then(
        () => undefined,
        () => undefined
    );
    return result;
}

function run(operation: () => Promise<void>): Promise<HostedServerStatus> {
    return enqueue(operation).then(status);
}

export function restoreHostedServer(): Promise<HostedServerStatus> {
    return run(async () => {
        const address = store.get(HOSTED_SERVER_LAN_ADDRESS, '');
        const saved = store.get(HOSTED_SERVER_MODE);
        if (saved?.mode === 'proxy') {
            store.set(HOSTED_SERVER_ENABLED, false);
            return;
        }
        const configuration = saved ?? {
            mode: 'lan' as const,
            address: isPrivateLanAddress(address) ? address : '',
            access: 'paired' as const,
        };
        try {
            // A saved LAN preference can outlive its interface; start binds only an assigned address.
            const addresses =
                configuration.mode === 'lan' &&
                isPrivateLanAddress(configuration.address)
                    ? [configuration.address]
                    : privateLanAddresses();
            const mode = validateHostedMode(configuration, addresses);
            await start(mode.mode === 'lan' ? mode.address : '', mode);
        } catch {
            state = { state: 'error', error: 'startup' };
        }
    });
}

export async function stopHostedServerForRestart(): Promise<HostedServerStatus> {
    // A confirmed local start may itself be waiting on the hosted queue.
    await stopHostedCloudflareSetup();
    return run(shutdownWorker);
}

export function stopHostedServerOnQuit(): Promise<void> | undefined {
    stopHostedCloudflare();
    child?.kill();
    return stopHostedCloudflareSetup();
}

export function registerHostedServerEvents(
    getWindow: () => BrowserWindow | null
): void {
    registerHostedCloudflareEvents(
        getWindow,
        () => {
            if (
                state.state !== 'running' ||
                !state.httpsOrigin ||
                state.httpsError
            )
                return false;
            if (!state.mode) return true; // legacy HTTPS ingress
            const config = store.get(HOSTED_SERVER_MODE);
            return (
                state.mode === 'cloudflare' &&
                config?.mode === 'cloudflare' &&
                config.managed
            );
        },
        enqueue
    );
    const checkSender = (event: IpcMainInvokeEvent) => {
        if (
            event.sender !== getWindow()?.webContents ||
            event.senderFrame !== event.sender.mainFrame
        )
            throw new Error('Invalid hosted server request');
    };
    const stopped = () =>
        !child &&
        !files.hostedResetPending() &&
        (state.state === 'stopped' || state.state === 'error');
    const setup = registerHostedCloudflareSetup(
        checkSender,
        stopped,
        (configuration, token) =>
            run(async () => {
                if (setup.isResetting())
                    throw new Error('Hosted setup reset in progress');
                if (!stopped()) throw new Error('Stop hosting first');
                const mode = validateHostedMode(
                    configuration,
                    privateLanAddresses()
                );
                await start(
                    '',
                    mode,
                    validateHostedTunnelToken({ connectorToken: token }, mode)
                );
            })
    );
    registerHostedDeviceEvents(checkSender, status, enqueue, async () => {
        const connector = await refreshHostedCloudflareStatus();
        return connector.state === 'running' && connector.ready === true;
    });
    registerHostedServerControl(checkSender, {
        state: () => state,
        setState: (value) => {
            state = value;
        },
        worker: () => child,
        status,
        verifyPublicRoute,
        availableAddresses: privateLanAddresses,
        savedAddress: () => store.get(HOSTED_SERVER_LAN_ADDRESS, ''),
        stop: shutdownWorker,
        start,
        run,
        resetSetup: setup.reset,
        isResetting: setup.isResetting,
    });
    handleBridgeInvoke(ipcMain, 'hostedServerAccessCode', (event) => {
        checkSender(event);
        if (state.state !== 'running' || state.mode)
            throw new Error('Server access code is unavailable');
        return getHostedServerAccessCode();
    });
}
