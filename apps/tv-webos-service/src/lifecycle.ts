import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { ServiceLog } from './service-log';

/** The part of webOS `webos-service` this service uses. */
export interface LunaMessage {
    readonly isSubscription?: boolean;
    respond(payload: Record<string, unknown>): void;
}
export interface LunaService {
    register(
        method: string,
        request: (message: LunaMessage) => void,
        cancel?: (message: LunaMessage) => void
    ): void;
    readonly activityManager: {
        create(name: string, callback: (activity: unknown) => void): void;
        complete(activity: unknown, callback?: () => void): void;
    };
}

export interface LifecycleOptions {
    readonly token: string;
    readonly createServer: (token: string) => Server;
    /** Grace after the last subscriber leaves, covering app reloads. */
    readonly idleMs?: number;
    readonly log?: ServiceLog;
}

/** Version of the `start` reply: `{ port, token }` for the backend provider routes. */
export const DEVICE_SERVICE_PROTOCOL = 1;

/**
 * `start` answers with the loopback port and token. Subscribed callers keep
 * the service alive through a keepAlive activity; when the last subscription
 * ends, the server closes and the system may stop the idle service.
 */
export function runLunaService(
    service: LunaService,
    options: LifecycleOptions
) {
    let listening: Promise<number> | undefined;
    let server: Server | undefined;
    let held = false;
    let activity: unknown;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const subscribers: LunaMessage[] = [];
    const log = options.log ?? new ServiceLog();
    function listen(): Promise<number> {
        if (!listening)
            listening = new Promise<number>((resolve, reject) => {
                const next = options.createServer(options.token);
                next.once('error', reject);
                next.listen(0, '127.0.0.1', () => {
                    server = next;
                    const port = (next.address() as AddressInfo).port;
                    log.info(`Listening on loopback port ${port}`);
                    resolve(port);
                });
            }).catch((error) => {
                log.error(
                    `Could not listen on loopback (${(error as { code?: string }).code ?? 'error'})`
                );
                listening = undefined;
                throw error;
            });
        return listening;
    }
    function hold() {
        if (idle) clearTimeout(idle);
        idle = undefined;
        if (held) return;
        held = true;
        service.activityManager.create('keepAlive', (created) => {
            if (held) activity = created;
            else service.activityManager.complete(created);
        });
    }
    function release() {
        if (idle) clearTimeout(idle);
        idle = setTimeout(() => {
            idle = undefined;
            if (subscribers.length) return;
            const closing = server;
            server = undefined;
            listening = undefined;
            if (closing) {
                log.info('Closed: the app is no longer open');
                closing.close();
            }
            held = false;
            if (activity) service.activityManager.complete(activity);
            activity = undefined;
        }, options.idleMs ?? 60_000);
    }
    service.register(
        'start',
        (message) => {
            if (message.isSubscription) {
                subscribers.push(message);
                log.info(`The app connected (${subscribers.length} open)`);
                hold();
            }
            listen().then(
                (port) =>
                    message.respond({
                        returnValue: true,
                        protocol: DEVICE_SERVICE_PROTOCOL,
                        port,
                        token: options.token,
                    }),
                () =>
                    message.respond({
                        returnValue: false,
                        errorText:
                            'The provider service could not listen on loopback.',
                    })
            );
        },
        (message) => {
            const index = subscribers.indexOf(message);
            if (index >= 0) subscribers.splice(index, 1);
            log.info(`The app disconnected (${subscribers.length} open)`);
            if (!subscribers.length) release();
        }
    );
}
