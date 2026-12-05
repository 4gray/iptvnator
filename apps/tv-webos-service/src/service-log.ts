import {
    providerQueryValue,
    type ProviderQuery,
} from '@iptvnator/shared/interfaces/provider-gateway';

export type ServiceLogLevel = 'info' | 'warn' | 'error';

export interface ServiceLogEntry {
    readonly at: number;
    readonly level: ServiceLogLevel;
    readonly text: string;
}

export const SERVICE_LOG_LIMIT = 300;

/**
 * The service's recent events, which the TV app shows in Settings ›
 * Diagnostics. Entries name routes, API actions, sizes and failure codes; they
 * never hold provider addresses, accounts or tokens.
 */
export class ServiceLog {
    private entries: ServiceLogEntry[] = [];
    constructor(private readonly now = () => Date.now()) {}
    info(text: string) {
        this.add('info', text);
    }
    warn(text: string) {
        this.add('warn', text);
    }
    error(text: string) {
        this.add('error', text);
    }
    list() {
        return this.entries.slice();
    }
    private add(level: ServiceLogLevel, text: string) {
        this.entries.push({ at: this.now(), level, text });
        if (this.entries.length > SERVICE_LOG_LIMIT) this.entries.shift();
    }
}

export const megabytes = (bytes: number) =>
    `${(bytes / 1048576).toFixed(1)} MB`;

export function memoryUse() {
    const { rss, heapUsed } = process.memoryUsage();
    return `memory ${megabytes(rss)}, heap ${megabytes(heapUsed)}`;
}

/** Only API names are kept, never parameter values. */
const apiName = (value: string | undefined) =>
    value && /^[a-z0-9_]{1,40}$/i.test(value) ? value : '';

/** `xtream get_vod_streams`, `stalker vod/get_ordered_list` or `parse playlist`. */
export function requestName(route: string, query: ProviderQuery) {
    if (route === 'parse') return 'parse playlist';
    const action = apiName(providerQueryValue(query, 'action'));
    if (route === 'xtream') return `xtream ${action || 'account'}`;
    const type = apiName(providerQueryValue(query, 'type'));
    return `${route} ${[type, action].filter(Boolean).join('/') || 'request'}`;
}

/** The failure code of an upstream error, or its class name. */
export function failureName(error: unknown) {
    const code = (error as { code?: unknown } | undefined)?.code;
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(code))
        return code;
    return error instanceof Error ? error.name : 'unknown failure';
}

/** Records one provider request from its start; each `finish` writes one line. */
export function requestRecord(log: ServiceLog, name: string) {
    const started = Date.now();
    const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
    return {
        relayed(bytes: number) {
            log.info(
                `${name}: relayed ${megabytes(bytes)} in ${elapsed()} · ${memoryUse()}`
            );
        },
        stopped(bytes: number, error: unknown) {
            const reason = failureName(error);
            if (reason === 'CANCELLED')
                log.info(
                    `${name}: the app left after ${megabytes(bytes)}, ${elapsed()}`
                );
            else if (reason === 'PROVIDER_RESPONSE_TOO_LARGE')
                log.warn(
                    `${name}: cut short at this service's size limit after ${megabytes(bytes)}, ${elapsed()} · ${memoryUse()}`
                );
            else
                log.warn(
                    `${name}: the provider stopped after ${megabytes(bytes)}, ${elapsed()} (${reason}) · ${memoryUse()}`
                );
        },
        answered(status: number, body: unknown) {
            const failure = body as {
                status?: unknown;
                code?: unknown;
                message?: unknown;
            } | null;
            const failed =
                status >= 400 ||
                (typeof failure?.status === 'number' &&
                    typeof failure.message === 'string' &&
                    !('payload' in (failure as object)));
            if (failed)
                log.warn(
                    `${name}: failed after ${elapsed()} (HTTP ${String(
                        failure?.status ?? status
                    )}${failure?.code ? `, ${failureName(failure)}` : ''})`
                );
            else
                log.info(
                    `${name}: answered in ${elapsed()} with a reply that is not a JSON list`
                );
        },
        left() {
            log.info(`${name}: the app left after ${elapsed()}`);
        },
    };
}
