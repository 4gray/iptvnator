import type { Source } from '@iptvnator/tv/util';
import {
    ProviderGateway,
    ProviderRequestError,
    ProviderRoute,
    ProviderUnavailableError,
} from './gateway';
import { lunaSubscribe, type LunaReply } from './luna';
import { ProviderTransport } from './transport';
import { tvLog } from './tv-log';

/** A provider service on this device that serves the backend provider routes over loopback. */
export interface DeviceService {
    readonly url: string;
    readonly token: string;
}

/** Finds the platform's built-in provider service; one per platform shell. */
export interface DeviceServiceLocator {
    /** Resolves the running service, starting it when needed. */
    locate(signal: AbortSignal): Promise<DeviceService>;
    /**
     * Forgets a service that stopped answering; the next locate starts it
     * again. With the failed service named, a replacement that another
     * request already started is kept.
     */
    invalidate(failed?: DeviceService): void;
}

/** Used where no webOS system object reports the running app's ID. */
declare const __TV_BUILD_INFO__: { appId: string };
const DEFAULT_WEBOS_APP_ID =
    typeof __TV_BUILD_INFO__ === 'undefined'
        ? 'com.iptvnator.tv.prototype'
        : __TV_BUILD_INFO__.appId;

/**
 * The packaged service's `start` method. `apps/tv-webos-service` registers as
 * the app ID plus `.service`, so the URI follows the running app's ID and a
 * renamed test package reaches its own service.
 */
export function webOsDeviceServiceUri(): string {
    const scope = (typeof window === 'undefined' ? {} : window) as {
        webOSSystem?: { identifier?: string };
        PalmSystem?: { identifier?: string };
    };
    const identifier =
        scope.webOSSystem?.identifier || scope.PalmSystem?.identifier || '';
    // PalmSystem.identifier may append a process ID after the app ID.
    const appId = identifier.split(' ')[0] || DEFAULT_WEBOS_APP_ID;
    return `luna://${appId}.service/start`;
}

export const DEVICE_SERVICE_UNAVAILABLE =
    'IPTVnator’s service on this TV did not start. Retry, restart the app, or add a home server in Settings.';
const START_TIMEOUT_MS = 15_000;

function deviceService(reply?: LunaReply): DeviceService | undefined {
    const port = reply?.port;
    const token = reply?.token;
    return reply?.returnValue === true &&
        reply.protocol === 1 &&
        typeof port === 'number' &&
        Number.isInteger(port) &&
        port > 0 &&
        port < 65536 &&
        typeof token === 'string' &&
        token
        ? { url: `http://127.0.0.1:${port}`, token }
        : undefined;
}

/**
 * The webOS JS service packaged with the app. Its open subscription keeps the
 * service running while the app lives; a failed reply means it stopped.
 */
export class WebOsDeviceService implements DeviceServiceLocator {
    private current?: Promise<DeviceService>;
    private located?: DeviceService;
    private close?: () => void;
    locate(signal: AbortSignal): Promise<DeviceService> {
        let current = this.current;
        if (!current) {
            const started = (current = this.current = this.start());
            // Registered first, so it runs before any caller receives the service.
            started.then(
                (service) => {
                    if (this.current === started) this.located = service;
                },
                () => undefined
            );
        }
        const pending = current;
        return new Promise((resolve, reject) => {
            const abort = () =>
                reject(new DOMException('Aborted', 'AbortError'));
            if (signal.aborted) return abort();
            signal.addEventListener('abort', abort);
            pending
                .then(resolve, (error) => {
                    if (this.current === pending) this.invalidate();
                    reject(error);
                })
                .finally(() => signal.removeEventListener('abort', abort));
        });
    }
    invalidate(failed?: DeviceService) {
        // Another request already replaced the service that failed here.
        if (failed && failed !== this.located) return;
        if (this.located)
            tvLog().warn(
                'service',
                'The TV service stopped answering; the next request starts it again'
            );
        const close = this.close;
        this.close = undefined;
        this.current = undefined;
        this.located = undefined;
        close?.();
    }
    private start() {
        const started = Date.now();
        const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
        tvLog().info('service', 'Starting the TV service');
        return new Promise<DeviceService>((resolve, reject) => {
            let settled = false;
            let located: DeviceService | undefined;
            const settle = (service?: DeviceService, reply?: LunaReply) => {
                if (settled) return;
                settled = true;
                located = service;
                clearTimeout(timer);
                if (service) {
                    tvLog().info('service', `TV service ready in ${elapsed()}`);
                    resolve(service);
                    return;
                }
                const detail =
                    typeof reply?.errorText === 'string'
                        ? `: ${reply.errorText}`
                        : reply
                          ? ''
                          : ' (no reply)';
                tvLog().error(
                    'service',
                    `TV service did not start after ${elapsed()}${detail}`
                );
                reject(
                    new ProviderUnavailableError(DEVICE_SERVICE_UNAVAILABLE)
                );
            };
            const timer = setTimeout(() => settle(), START_TIMEOUT_MS);
            let close: (() => void) | undefined = undefined;
            close = lunaSubscribe(
                webOsDeviceServiceUri(),
                { subscribe: true },
                (reply) => {
                    const service = deviceService(reply);
                    if (!settled) settle(service, reply);
                    else if (!service && close && this.close === close)
                        this.invalidate();
                }
            );
            // A failed start closes now; a running service keeps its subscription.
            if (settled && !located) close();
            else this.close = close;
        });
    }
}

/** Only an unreachable service or one holding a newer token moved; provider failures did not. */
export const relocatable = (error: unknown) =>
    error instanceof TypeError ||
    (error instanceof ProviderRequestError && error.tokenRejected);

/** Provider routes through the device service; a restarted service is located once more. */
export class DeviceServiceTransport implements ProviderGateway {
    private transport?: { key: string; value: ProviderTransport };
    constructor(private readonly locator: DeviceServiceLocator) {}
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string,
        relocated = false
    ): Promise<unknown> {
        const service = await this.locator.locate(signal);
        const key = `${service.url}\n${service.token}`;
        if (this.transport?.key !== key)
            this.transport = {
                key,
                value: new ProviderTransport(service.url, service.token),
            };
        try {
            return await this.transport.value.request(
                source,
                route,
                params,
                signal,
                endpoint
            );
        } catch (error) {
            if (relocated || signal.aborted || !relocatable(error)) throw error;
            this.locator.invalidate(service);
            return this.request(source, route, params, signal, endpoint, true);
        }
    }
    clear() {
        this.transport?.value.clear();
    }
}
