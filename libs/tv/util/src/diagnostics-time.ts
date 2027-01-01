const clockOptions = {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
} as const;
const dayOptions = { month: 'short', day: 'numeric' } as const;

function fallback(date: Date, sameDay: boolean) {
    try {
        const time = date.toLocaleTimeString([], clockOptions);
        return sameDay
            ? time
            : date.toLocaleDateString([], dayOptions) + ' ' + time;
    } catch {
        // A packaged TV without locale support still has local Date methods.
        const two = (n: number) => (n < 10 ? '0' + n : String(n));
        const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
            .map(two)
            .join(':');
        return sameDay ? time : date.toDateString() + ' ' + time;
    }
}

/** One lazy pair per rendered log, so changed platform locale/timezone applies on refresh. */
export function createDiagnosticsTimeFormatter(now = Date.now(), cache = true) {
    const today = new Date(now).toDateString();
    let useCache =
        cache &&
        typeof Intl !== 'undefined' &&
        typeof Intl.DateTimeFormat === 'function';
    let clock: Intl.DateTimeFormat | undefined;
    let day: Intl.DateTimeFormat | undefined;
    return (at: number) => {
        const date = new Date(at);
        if (!Number.isFinite(date.getTime())) return date.toString();
        const sameDay = date.toDateString() === today;
        if (useCache) {
            try {
                clock ??= new Intl.DateTimeFormat([], clockOptions);
                const time = clock.format(date);
                if (sameDay) return time;
                day ??= new Intl.DateTimeFormat([], dayOptions);
                return day.format(date) + ' ' + time;
            } catch {
                // Do not retry an unavailable formatter for every log entry.
                useCache = false;
            }
        }
        return fallback(date, sameDay);
    };
}
