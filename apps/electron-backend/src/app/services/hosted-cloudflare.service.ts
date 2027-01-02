import { spawn, type ChildProcess } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
    app,
    ipcMain,
    safeStorage,
    type BrowserWindow,
    type IpcMainInvokeEvent,
} from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    HOSTED_CLOUDFLARE_CONTROL,
    type HostedCloudflareStatus,
} from '@iptvnator/shared/interfaces';
import { handleBridgeInvoke } from '../events/bridge-invoke-handler';

const credential = () =>
    join(getIptvnatorDataRoot(), 'hosted-server', 'cloudflare-token.enc');
const executable = () =>
    join(
        process.resourcesPath,
        'cloudflared',
        process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
    );
let child: ChildProcess | undefined;
let phase: HostedCloudflareStatus['state'] = 'stopped';
let metricsPort: number | undefined;
let edgeReady: boolean | null = null;

/** The managed child may emit console or JSON records. Never probe other addresses. */
function announcedMetricsPort(line: string): number | undefined {
    let message = line.trim();
    if (message.startsWith('{')) {
        try {
            const record = JSON.parse(message) as { message?: unknown };
            if (typeof record.message !== 'string') return undefined;
            message = record.message;
        } catch {
            return undefined;
        }
    }
    const match =
        /(?:^|\s)Starting metrics server on 127\.0\.0\.1:(\d{1,5})\/metrics\s*$/.exec(
            message
        );
    const port = match ? Number(match[1]) : 0;
    return port > 0 && port <= 65535 ? port : undefined;
}

/** Parse complete records before trimming the unfinished tail. */
function observeMetrics(processChild: ChildProcess): void {
    let tail = '';
    let discard = false;
    processChild.stderr?.on('data', (chunk: Buffer | string) => {
        if (child !== processChild || metricsPort !== undefined) return;
        const lines = chunk.toString().split('\n');
        const last = lines.pop() ?? '';
        for (const line of lines) {
            if (!discard && tail.length + line.length <= 4096) {
                metricsPort = announcedMetricsPort(tail + line);
                if (metricsPort !== undefined) return;
            }
            tail = '';
            discard = false;
        }
        if (discard || tail.length + last.length > 4096) {
            tail = '';
            discard = true;
        } else {
            tail += last;
        }
    });
}
export async function refreshHostedCloudflareStatus(): Promise<HostedCloudflareStatus> {
    const current = child;
    const port = metricsPort;
    if (!current || phase !== 'running' || port === undefined) {
        edgeReady = null;
        return getHostedCloudflareStatus();
    }
    let ready = false;
    try {
        const response = await fetch(`http://127.0.0.1:${port}/ready`, {
            redirect: 'error',
            signal: AbortSignal.timeout(1000),
        });
        ready = response.status === 200;
        void response.body?.cancel().catch(() => undefined);
    } catch {
        /* A process can be running without an active edge connection. */
    }
    if (child === current && phase === 'running' && metricsPort === port)
        edgeReady = ready;
    return getHostedCloudflareStatus();
}

function secureStorageAvailable(): boolean {
    return (
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' ||
            safeStorage.getSelectedStorageBackend() !== 'basic_text')
    );
}
/**
 * What the status reports. Reading it must not reach for the OS keychain:
 * on macOS `isEncryptionAvailable()` fetches the app's Safe Storage key and
 * can raise a system prompt when Settings merely opens. Protected storage
 * can only be missing on Linux, so only Linux asks; saving or reading a
 * token still checks for real.
 */
function statusSecureStorage(): boolean {
    return process.platform !== 'linux' || secureStorageAvailable();
}
function getHostedCloudflareStatus(): HostedCloudflareStatus {
    return {
        state:
            !app.isPackaged || !existsSync(executable())
                ? 'unavailable'
                : phase,
        savedToken: existsSync(credential()),
        secureStorage: statusSecureStorage(),
        ready: phase === 'running' ? edgeReady : false,
    };
}
function saveToken(token: string): void {
    if (!secureStorageAvailable())
        throw new Error('Secure credential storage is unavailable');
    if (!/^[A-Za-z0-9_+/=-]{16,8192}$/.test(token))
        throw new Error('Invalid tunnel token');
    mkdirSync(join(getIptvnatorDataRoot(), 'hosted-server'), {
        recursive: true,
        mode: 0o700,
    });
    writeFileSync(credential(), safeStorage.encryptString(token), {
        mode: 0o600,
    });
}
function readToken(): string {
    if (!secureStorageAvailable())
        throw new Error('Secure credential storage is unavailable');
    try {
        return safeStorage.decryptString(readFileSync(credential()));
    } catch {
        throw new Error('Saved tunnel token is unavailable');
    }
}
export function stopHostedCloudflare(): void {
    if (child) {
        phase = 'stopping';
        child.kill();
    } else {
        phase = 'stopped';
    }
}
export function forgetHostedCloudflareCredential(): void {
    if (child) throw new Error('Stop the connector first');
    rmSync(credential(), { force: true });
}

export function shutdownHostedCloudflare(): Promise<void> {
    const processChild = child;
    if (!processChild) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const deadline = setTimeout(() => {
            processChild.off('close', closed);
            reject(new Error('Cloudflare connector did not stop'));
        }, 6000);
        const closed = () => {
            clearTimeout(deadline);
            resolve();
        };
        processChild.once('close', closed);
        stopHostedCloudflare();
    });
}
function connectorEnvironment(secret: string): NodeJS.ProcessEnv {
    const env = Object.fromEntries(
        Object.entries(process.env).filter(
            ([key]) => !/^(TUNNEL_|CLOUDFLARED_|NO_AUTOUPDATE$)/i.test(key)
        )
    );
    return { ...env, TUNNEL_TOKEN: secret };
}
export function startHostedCloudflare(
    token?: string
): Promise<HostedCloudflareStatus> {
    if (child) throw new Error('Connector is already running or stopping');
    if (getHostedCloudflareStatus().state === 'unavailable')
        throw new Error('Bundled connector is unavailable');
    if (token !== undefined) saveToken(token);
    const secret = token ?? readToken();
    const config = join(
        getIptvnatorDataRoot(),
        'hosted-server',
        'cloudflare-config.yml'
    );
    // Avoid loading unrelated settings or logging destinations from the user's home directory.
    writeFileSync(config, '{}\n', { mode: 0o600 });
    phase = 'starting';
    metricsPort = undefined;
    edgeReady = null;
    return new Promise((resolve) => {
        let processChild: ChildProcess;
        try {
            processChild = spawn(
                executable(),
                [
                    'tunnel',
                    '--config',
                    config,
                    '--no-autoupdate',
                    '--metrics',
                    '127.0.0.1:0',
                    '--loglevel',
                    'info',
                    'run',
                ],
                {
                    env: connectorEnvironment(secret),
                    stdio: ['ignore', 'ignore', 'pipe'],
                    windowsHide: true,
                }
            );
        } catch {
            phase = 'error';
            resolve(getHostedCloudflareStatus());
            return;
        }
        child = processChild;
        observeMetrics(processChild);
        processChild.once('spawn', () => {
            if (child === processChild && phase === 'starting')
                phase = 'running';
            resolve(getHostedCloudflareStatus());
        });
        processChild.once('error', () => {
            if (child === processChild) {
                child = undefined;
                phase = 'error';
            }
            resolve(getHostedCloudflareStatus());
        });
        processChild.once('exit', () => {
            if (child === processChild) {
                child = undefined;
                phase = phase === 'stopping' ? 'stopped' : 'error';
            }
        });
    });
}
export function registerHostedCloudflareEvents(
    getWindow: () => BrowserWindow | null,
    ingressActive: () => boolean,
    enqueue: <T>(operation: () => T | Promise<T>) => Promise<T>
): void {
    handleBridgeInvoke(
        ipcMain,
        'hostedCloudflareControl',
        (event: IpcMainInvokeEvent, command: unknown) => {
            if (
                event.sender !== getWindow()?.webContents ||
                event.senderFrame !== event.sender.mainFrame
            )
                throw new Error('Invalid connector request');
            return enqueue(() => {
                if (command === 'status')
                    return refreshHostedCloudflareStatus();
                if (command === 'stop') {
                    stopHostedCloudflare();
                    return getHostedCloudflareStatus();
                }
                if (command === 'forget') {
                    forgetHostedCloudflareCredential();
                    return getHostedCloudflareStatus();
                }
                if (
                    command &&
                    typeof command === 'object' &&
                    'start' in command &&
                    command.start === true
                ) {
                    if (!ingressActive())
                        throw new Error('Hosted HTTPS ingress is unavailable');
                    const token =
                        'token' in command ? command.token : undefined;
                    if (token !== undefined && typeof token !== 'string')
                        throw new Error('Invalid tunnel token');
                    return startHostedCloudflare(
                        typeof token === 'string' ? token : undefined
                    );
                }
                throw new Error('Invalid connector command');
            });
        }
    );
}
