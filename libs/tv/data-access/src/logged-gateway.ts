import type { Source } from '@iptvnator/tv/util';
import { describeError } from './failure-reason';
import type { ProviderGateway, ProviderRoute } from './gateway';
import { tvLog, type TvLog } from './tv-log';

type Mode = 'server' | 'device' | 'direct';

const MODE_NAMES: Record<Mode, string> = {
    server: 'home server',
    device: 'TV service',
    direct: 'this TV',
};
const ROUTE_NAMES: Record<ProviderRoute, string> = {
    xtream: 'Xtream',
    stalker: 'Stalker',
    parse: 'M3U',
};
/** Requests worth a line even when they succeed quickly. */
const NOTED = [
    'account',
    'playlist',
    'get_account_info',
    'get_live_streams',
    'get_vod_streams',
    'get_series',
    'handshake',
    'get_profile',
];
const SLOW_MS = 3000;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Only API names are logged, never parameter values such as accounts or tokens. */
const apiName = (value: unknown) =>
    typeof value === 'string' && /^[a-z0-9_]{1,40}$/i.test(value) ? value : '';

export function requestName(
    route: ProviderRoute,
    params: Record<string, string | number>
) {
    if (route === 'parse') return 'playlist';
    const action = apiName(params['action']);
    if (route === 'xtream') return action || 'account';
    return (
        [apiName(params['type']), action].filter(Boolean).join('/') || 'request'
    );
}

function size(value: unknown) {
    const list = Array.isArray(value)
        ? value
        : (value as { playlist?: { items?: unknown } } | null)?.playlist?.items;
    if (!Array.isArray(list)) return '';
    return ` · ${list.length.toLocaleString()} ${list.length === 1 ? 'entry' : 'entries'}`;
}

/** Records each provider request's route, gateway, duration and outcome. */
export class LoggedGateway implements ProviderGateway {
    constructor(
        readonly inner: ProviderGateway,
        private readonly mode: Mode,
        private readonly log: TvLog = tvLog()
    ) {}
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string
    ): Promise<unknown> {
        const started = Date.now();
        const name = requestName(route, params);
        const label = `${ROUTE_NAMES[route]} ${name} via ${MODE_NAMES[this.mode]}`;
        try {
            const value = await this.inner.request(
                source,
                route,
                params,
                signal,
                endpoint
            );
            const ms = Date.now() - started;
            if (ms >= SLOW_MS || NOTED.includes(name.split('/').pop() ?? ''))
                this.log.info(
                    'gateway',
                    `${label}: answered in ${seconds(ms)}${size(value)}`
                );
            return value;
        } catch (error) {
            const ms = Date.now() - started;
            if (!signal.aborted)
                this.log.warn(
                    'gateway',
                    `${label}: failed after ${seconds(ms)}: ${describeError(error)}`
                );
            else if (ms >= SLOW_MS)
                this.log.info(
                    'gateway',
                    `${label}: cancelled after ${seconds(ms)}`
                );
            throw error;
        }
    }
    clear() {
        this.inner.clear();
    }
    assertCarries(route: ProviderRoute) {
        this.inner.assertCarries?.(route);
    }
}
