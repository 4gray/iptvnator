/**
 * Parenthesized TiviMate / OTT Navigator style catch-up placeholders:
 * `${(b)yyyyMMddHHmmss}`, `${(e)yyyyMMddHHmmss}`, `${(n)yyyyMMddHHmmss}`
 * (with optional `|UTC`, `|GMT`, or `|±HHmm` timezone suffix, or
 * `timestamp`/`utc` for epoch seconds), plus `${(d)}` / `${(duration)}`
 * (optional `:X` divider).
 */
const PAREN_CATCHUP_PLACEHOLDER_PATTERN = /\$?\{\(([A-Za-z]+)\)([^}]*)\}/g;

const PAREN_TIME_KINDS: Record<string, 'start' | 'end' | 'now'> = {
    b: 'start',
    begin: 'start',
    s: 'start',
    start: 'start',
    e: 'end',
    end: 'end',
    n: 'now',
    now: 'now',
    c: 'now',
    current: 'now',
};

const JAVA_DATE_TOKEN_PATTERN = /''|'((?:[^']|'')+)'|yyyy|yy|MM|dd|HH|mm|ss/g;
const JAVA_DATE_HAS_TOKEN = /yyyy|yy|MM|dd|HH|mm|ss/;
const TZ_SUFFIX_PATTERN = /^(.*)\|(UTC|GMT|Z|[+-]\d{2}:?\d{2})$/i;

function parsePositiveDivider(spec: string): number | null {
    if (!spec) {
        return 1;
    }
    if (!/^:\d+$/.test(spec)) {
        return null;
    }
    const divider = Number(spec.slice(1));
    return Number.isInteger(divider) && divider >= 1 ? divider : null;
}

function splitTimezoneSuffix(spec: string): {
    format: string;
    offsetMinutes: number | null;
} {
    const match = spec.match(TZ_SUFFIX_PATTERN);
    if (!match) {
        return { format: spec, offsetMinutes: null };
    }
    const tz = match[2].toUpperCase();
    if (tz === 'UTC' || tz === 'GMT' || tz === 'Z') {
        return { format: match[1], offsetMinutes: 0 };
    }
    const digits = tz.replace(':', '');
    const sign = digits.startsWith('-') ? -1 : 1;
    const hours = Number(digits.slice(1, 3));
    const minutes = Number(digits.slice(3, 5));
    return { format: match[1], offsetMinutes: sign * (hours * 60 + minutes) };
}

function isEpochSpec(spec: string): boolean {
    const lower = spec.toLowerCase();
    return lower === '' || lower === 'timestamp' || lower === 'utc';
}

function isKnownParenPlaceholder(tag: string, spec: string): boolean {
    const key = tag.toLowerCase();
    if (key === 'd' || key === 'duration') {
        return parsePositiveDivider(spec) !== null;
    }
    if (!Object.prototype.hasOwnProperty.call(PAREN_TIME_KINDS, key)) {
        return false;
    }
    if (isEpochSpec(spec)) {
        return true;
    }
    return JAVA_DATE_HAS_TOKEN.test(splitTimezoneSuffix(spec).format);
}

function formatJavaDateTime(
    epochSeconds: number,
    format: string,
    offsetMinutes: number | null
): string {
    const date =
        offsetMinutes === null
            ? new Date(epochSeconds * 1000)
            : new Date(epochSeconds * 1000 + offsetMinutes * 60_000);
    const pad = (value: number) => String(value).padStart(2, '0');
    const year = String(
        offsetMinutes === null ? date.getFullYear() : date.getUTCFullYear()
    );
    const parts: Record<string, string> = {
        yyyy: year,
        yy: year.slice(-2),
        MM: pad(
            (offsetMinutes === null ? date.getMonth() : date.getUTCMonth()) + 1
        ),
        dd: pad(offsetMinutes === null ? date.getDate() : date.getUTCDate()),
        HH: pad(offsetMinutes === null ? date.getHours() : date.getUTCHours()),
        mm: pad(
            offsetMinutes === null ? date.getMinutes() : date.getUTCMinutes()
        ),
        ss: pad(
            offsetMinutes === null ? date.getSeconds() : date.getUTCSeconds()
        ),
    };
    return format.replace(
        JAVA_DATE_TOKEN_PATTERN,
        (token, quoted: string | undefined) => {
            if (quoted !== undefined) {
                return quoted.replace(/''/g, "'");
            }
            return token === "''" ? "'" : parts[token];
        }
    );
}

export function hasParenCatchupPlaceholders(template: string): boolean {
    let found = false;
    template.replace(
        PAREN_CATCHUP_PLACEHOLDER_PATTERN,
        (match, tag: string, spec: string) => {
            found ||= isKnownParenPlaceholder(tag, spec);
            return match;
        }
    );
    return found;
}

export function fillParenCatchupPlaceholders(
    template: string,
    times: { start: number; end: number | null; now: number }
): string | null {
    let missingEnd = false;
    const filled = template.replace(
        PAREN_CATCHUP_PLACEHOLDER_PATTERN,
        (match, tag: string, spec: string) => {
            const key = tag.toLowerCase();
            if (key === 'd' || key === 'duration') {
                const divider = parsePositiveDivider(spec);
                if (divider === null) {
                    return match;
                }
                if (times.end === null) {
                    missingEnd = true;
                    return match;
                }
                return String(
                    Math.max(0, Math.floor((times.end - times.start) / divider))
                );
            }
            if (!Object.prototype.hasOwnProperty.call(PAREN_TIME_KINDS, key)) {
                return match;
            }
            const epoch = isEpochSpec(spec);
            const { format, offsetMinutes } = epoch
                ? { format: '', offsetMinutes: null }
                : splitTimezoneSuffix(spec);
            if (!epoch && !JAVA_DATE_HAS_TOKEN.test(format)) {
                return match;
            }
            const value = times[PAREN_TIME_KINDS[key]];
            if (value === null) {
                missingEnd = true;
                return match;
            }
            return epoch
                ? String(value)
                : formatJavaDateTime(value, format, offsetMinutes);
        }
    );
    return missingEnd ? null : filled;
}
