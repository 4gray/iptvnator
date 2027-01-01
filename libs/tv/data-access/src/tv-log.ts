import { tvStorageKey, scrubLogText } from '@iptvnator/tv/util';

export type TvLogLevel = 'info' | 'warn' | 'error';

export interface TvLogEntry {
    readonly at: number;
    readonly level: TvLogLevel;
    readonly area: string;
    readonly text: string;
}

type LogStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = tvStorageKey('iptvnator.tv.log');
export const TV_LOG_LIMIT = 400;
const SAVE_DELAY_MS = 2000;
const LEVELS: TvLogLevel[] = ['info', 'warn', 'error'];

export function isTvLogEntry(value: unknown): value is TvLogEntry {
    const entry = value as TvLogEntry | undefined;
    return (
        !!entry &&
        typeof entry.at === 'number' &&
        LEVELS.includes(entry.level) &&
        typeof entry.area === 'string' &&
        typeof entry.text === 'string'
    );
}

/**
 * Recent events on this TV, oldest first. They are kept across restarts, so a
 * failure can still be read after the app was closed. Every text is scrubbed
 * of addresses and credentials before it is kept.
 */
export class TvLog {
    private entries: TvLogEntry[] = [];
    private clearedAt = 0;
    private listeners = new Set<() => void>();
    private timer?: ReturnType<typeof setTimeout>;
    constructor(
        private readonly storage?: LogStorage,
        private readonly now = () => Date.now()
    ) {
        this.load();
    }
    info(area: string, text: string) {
        this.add('info', area, text);
    }
    warn(area: string, text: string) {
        this.add('warn', area, text);
    }
    error(area: string, text: string) {
        this.add('error', area, text);
    }
    add(level: TvLogLevel, area: string, text: string) {
        this.entries.push({
            at: this.now(),
            level,
            area,
            text: scrubLogText(text),
        });
        if (this.entries.length > TV_LOG_LIMIT)
            this.entries.splice(0, this.entries.length - TV_LOG_LIMIT);
        if (this.storage && !this.timer)
            this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
        this.changed();
    }
    list(): TvLogEntry[] {
        return this.entries.slice();
    }
    /** Events before this time were cleared, including the TV service's. */
    get cleared() {
        return this.clearedAt;
    }
    clear() {
        this.entries = [];
        this.clearedAt = this.now();
        this.flush();
        this.changed();
    }
    watch(listener: () => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    flush() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        try {
            this.storage?.setItem(
                KEY,
                JSON.stringify({
                    clearedAt: this.clearedAt,
                    entries: this.entries,
                })
            );
        } catch {
            // A full storage keeps the log in memory for this session.
        }
    }
    private changed() {
        this.listeners.forEach((listener) => listener());
    }
    private load() {
        try {
            const saved = JSON.parse(this.storage?.getItem(KEY) ?? 'null') as {
                clearedAt?: unknown;
                entries?: unknown;
            } | null;
            if (!saved || !Array.isArray(saved.entries)) return;
            this.entries = saved.entries
                .filter(isTvLogEntry)
                .slice(-TV_LOG_LIMIT);
            this.clearedAt =
                typeof saved.clearedAt === 'number' ? saved.clearedAt : 0;
        } catch {
            try {
                this.storage?.removeItem(KEY);
            } catch {
                // Storage that refuses even this keeps the log in memory.
            }
        }
    }
}

let shared: TvLog | undefined;

function browserStorage(): LogStorage | undefined {
    try {
        return typeof window === 'undefined' ? undefined : window.localStorage;
    } catch {
        return undefined;
    }
}

/** The TV's one log; memory only where local storage is unavailable. */
export function tvLog(): TvLog {
    if (!shared) shared = new TvLog(browserStorage());
    return shared;
}

const fileName = (address: string) => address.split(/[\\/]/).pop() ?? '';

function reasonText(reason: unknown) {
    if (reason instanceof Error) return `${reason.name}: ${reason.message}`;
    return typeof reason === 'string' ? reason : typeof reason;
}

/** Records the app start, uncaught failures, network and visibility changes. */
export function startTvLog(details: { version: string; platform: string }) {
    const log = tvLog();
    const engine = /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1];
    log.info(
        'app',
        `IPTVnator TV ${details.version} started · ${details.platform}${
            engine ? ` · Chromium ${engine}` : ''
        } · ${window.innerWidth}×${window.innerHeight} · ${
            navigator.onLine === false ? 'offline' : 'online'
        }`
    );
    window.addEventListener('error', (event) =>
        log.error(
            'app',
            `Uncaught ${event.message || 'error'}${
                event.filename
                    ? ` (${fileName(event.filename)}:${event.lineno})`
                    : ''
            }`
        )
    );
    window.addEventListener('unhandledrejection', (event) =>
        log.error('app', `Unhandled ${reasonText(event.reason)}`)
    );
    window.addEventListener('online', () =>
        log.info('network', 'TV is online')
    );
    window.addEventListener('offline', () =>
        log.warn('network', 'TV went offline')
    );
    document.addEventListener('visibilitychange', () => {
        log.info('app', document.hidden ? 'App hidden' : 'App shown');
        if (document.hidden) log.flush();
    });
    window.addEventListener('pagehide', () => log.flush());
}
