import { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    fillParenCatchupPlaceholders,
    hasParenCatchupPlaceholders,
} from './catchup-paren-template.util';

const XMLTV_TIMESTAMP_PATTERN =
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{2})(\d{2})$/;

/**
 * How a channel's archive URL is built:
 * - `query`: set `utc`/`lutc` query params on `baseUrl` (SIPTV "shift", or a
 *   plain `catchup-source` URL without placeholders, as before).
 * - `template`: fill Kodi / Flussonic style placeholders in `template`.
 */
type CatchupTarget =
    { kind: 'query'; baseUrl: string } | { kind: 'template'; template: string };

/** `catchup` values that ask for a Flussonic archive built from the stream URL. */
const FLUSSONIC_CATCHUP_TYPES = new Set([
    'flussonic',
    'flussonic-hls',
    'flussonic-ts',
    'fs',
]);

/**
 * Placeholders in a `catchup-source` template:
 * 1. Kodi pvr.iptvsimple / Flussonic style: `{utc}`, `${start}`, `{utcend}`,
 *    `${end}`, `{lutc}`, `${now}`, `${timestamp}`, `{duration}`, `{duration:X}`,
 *    `{offset}`, `{offset:X}`, `{Y}` `{m}` `{d}` `{H}` `{M}` `{S}`, and
 *    `{utc:Y-m-d H:M:S}`-style formatted timestamps.
 * 2. Parenthesized TiviMate / OTT Navigator style: `${(b)yyyyMMddHHmmss}`,
 *    `${(e)yyyyMMddHHmmss}`, `${(n)yyyyMMddHHmmss}` (with optional `|UTC`,
 *    `|GMT`, or `|±HHmm` timezone suffix, or `timestamp`/`utc` for epoch
 *    seconds), and `${(d)}` / `${(duration)}` (optional `:X` divider).
 * Anything else (e.g. `{catchup-id}`) is left as is.
 */
const CATCHUP_PLACEHOLDER_PATTERN = /(\$?)\{([A-Za-z]+)(?::([^}]*))?\}/g;

const TIME_PLACEHOLDERS: Record<string, 'start' | 'end' | 'now'> = {
    utc: 'start',
    $start: 'start',
    utcend: 'end',
    $end: 'end',
    lutc: 'now',
    $now: 'now',
    $timestamp: 'now',
};

const DATE_PART_PLACEHOLDERS = new Set(['Y', 'm', 'd', 'H', 'M', 'S']);

type ArchiveMetadata = Pick<Channel, 'tvg' | 'timeshift' | 'catchup'>;

/** Only an omitted window allows a source to enable replay without a day count. */
function declaredArchiveDays(channel: ArchiveMetadata | null | undefined) {
    if (channel?.catchup?.type?.trim().toLowerCase() === 'none') return 0;
    const value = getFirstNonBlankValue(
        channel?.catchup?.days,
        channel?.timeshift,
        channel?.tvg?.rec
    );
    return value === undefined ? undefined : Math.max(0, Number(value) || 0);
}

export function getM3uArchiveDays(
    channel: ArchiveMetadata | null | undefined
): number {
    return declaredArchiveDays(channel) ?? 0;
}

export function isM3uCatchupPlaybackSupported(
    channel: Channel | null | undefined
): boolean {
    return getM3uCatchupTarget(channel) !== null;
}

export function resolveM3uCatchupUrl(
    channel: Channel | null | undefined,
    program: Pick<EpgProgram, 'start' | 'startTimestamp'> &
        Partial<Pick<EpgProgram, 'stop' | 'stopTimestamp'>>,
    nowTimestampSeconds = Math.floor(Date.now() / 1000)
): string | null {
    const target = getM3uCatchupTarget(channel);
    if (!target) {
        return null;
    }

    const startTimestamp = getEpgProgramTimestampSeconds(
        program.start,
        program.startTimestamp
    );
    if (startTimestamp === null) {
        return null;
    }

    const normalizedNow =
        Number.isFinite(nowTimestampSeconds) && nowTimestampSeconds > 0
            ? Math.floor(nowTimestampSeconds)
            : Math.floor(Date.now() / 1000);

    if (target.kind === 'template') {
        const stopTimestamp =
            program.stop || program.stopTimestamp
                ? getEpgProgramTimestampSeconds(
                      program.stop ?? '',
                      program.stopTimestamp
                  )
                : null;
        const url = fillCatchupTemplate(target.template, {
            start: startTimestamp,
            end:
                stopTimestamp !== null && stopTimestamp > startTimestamp
                    ? stopTimestamp
                    : null,
            now: normalizedNow,
        });
        return url && isHttpUrl(url) ? url : null;
    }

    return setCatchupQueryParams(target.baseUrl, {
        utc: startTimestamp,
        lutc: normalizedNow,
    });
}

/** True when a `catchup-source` value carries Kodi / Flussonic / parenthesized placeholders. */
function hasM3uCatchupPlaceholders(
    template: string | null | undefined
): boolean {
    if (!template) {
        return false;
    }
    let found = false;
    template.replace(
        CATCHUP_PLACEHOLDER_PATTERN,
        (match, dollar: string, name: string) => {
            found ||= isKnownPlaceholder(dollar, name);
            return match;
        }
    );
    if (found) {
        return true;
    }
    return hasParenCatchupPlaceholders(template);
}

/**
 * End of an M3U catch-up URL's archive window in epoch seconds: its `lutc`
 * parameter, the moment `resolveM3uCatchupUrl` built it. The stream runs
 * from the programme's start (`utc`) up to then. Null without the param.
 */
export function getM3uCatchupWindowEndSeconds(
    playbackUrl: string | null | undefined
): number | null {
    try {
        const lutc = Number(
            new URL(playbackUrl ?? '').searchParams.get('lutc') ?? ''
        );
        return Number.isFinite(lutc) && lutc > 0 ? lutc : null;
    } catch {
        return null;
    }
}

function getM3uCatchupTarget(
    channel: Channel | null | undefined
): CatchupTarget | null {
    const catchupSource = channel?.catchup?.source?.trim() ?? '';
    const streamUrl = channel?.url?.trim() ?? '';
    const catchupType = channel?.catchup?.type?.trim().toLowerCase() ?? '';

    const days = declaredArchiveDays(channel);
    if (days === 0) {
        return null;
    }

    // `append`: catchup-source is a suffix (usually a query with
    // placeholders) for the live stream URL. A full URL there is still taken
    // as is, as before, since playlists in the wild mix the two up.
    if (catchupType === 'append' && !isHttpUrl(catchupSource)) {
        if (!catchupSource || !isHttpUrl(streamUrl)) {
            return null;
        }
        return toCatchupTarget(appendToStreamUrl(streamUrl, catchupSource));
    }

    // A full catchup-source URL wins for every other mode (`default`, blank…).
    if (isHttpUrl(catchupSource)) {
        return toCatchupTarget(catchupSource);
    }

    if (days === undefined) {
        return null;
    }

    return isHttpUrl(streamUrl)
        ? getStreamCatchupTarget(streamUrl, catchupType)
        : null;
}

/** Archive built from the live stream URL alone (no catchup-source). */
function getStreamCatchupTarget(
    streamUrl: string,
    catchupType: string
): CatchupTarget | null {
    if (FLUSSONIC_CATCHUP_TYPES.has(catchupType)) {
        const template = buildFlussonicCatchupTemplate(
            streamUrl,
            catchupType === 'fs' || catchupType === 'flussonic-ts'
        );
        return template ? { kind: 'template', template } : null;
    }

    if (
        catchupType === 'shift' ||
        catchupType === 'timeshift' ||
        !catchupType
    ) {
        return { kind: 'query', baseUrl: streamUrl };
    }

    return null;
}

/**
 * Joins an `append` suffix to the stream URL. A `?query` suffix becomes
 * `&query` when the stream URL already has a query, so its own parameters
 * (e.g. a token) are kept intact.
 */
function appendToStreamUrl(streamUrl: string, suffix: string): string {
    if (suffix.startsWith('?') && streamUrl.includes('?')) {
        const joiner = /[?&]$/.test(streamUrl) ? '' : '&';
        return `${streamUrl}${joiner}${suffix.slice(1)}`;
    }
    return streamUrl + suffix;
}

function toCatchupTarget(url: string): CatchupTarget | null {
    if (hasM3uCatchupPlaceholders(url)) {
        return { kind: 'template', template: url };
    }
    return isHttpUrl(url) ? { kind: 'query', baseUrl: url } : null;
}

/**
 * Flussonic archive URL from the live one, as Kodi's pvr.iptvsimple builds
 * it for `catchup="flussonic"` / `"fs"`:
 * - `…/ch/mpegts?token` -> `…/ch/timeshift_abs-${start}.ts?token`
 * - `…/ch/index.m3u8?token` -> `…/ch/timeshift_rel-{offset:1}.m3u8?token`
 * - `…/ch/mono.m3u8?token` -> `…/ch/mono-timeshift_rel-{offset:1}.m3u8?token`
 * - any other `…/ch/name?token`: TS (`fs`, `flussonic-ts`) or HLS as above.
 */
function buildFlussonicCatchupTemplate(
    streamUrl: string,
    preferTs: boolean
): string | null {
    // Split the query off first: its values may hold `/` (e.g. Base64
    // tokens), which the path patterns below must not swallow.
    const queryStart = streamUrl.indexOf('?');
    const path = queryStart === -1 ? streamUrl : streamUrl.slice(0, queryStart);
    const query = queryStart === -1 ? '' : streamUrl.slice(queryStart);

    const named = path.match(
        /^(https?:\/\/[^/]+)\/(.*)\/([^/]*)(mpegts|\.m3u8)$/
    );
    if (named) {
        const [, host, channelId, listType, streamType] = named;
        if (streamType === 'mpegts') {
            return `${host}/${channelId}/timeshift_abs-\${start}.ts${query}`;
        }
        const prefix = listType === 'index' ? '' : `${listType}-`;
        return `${host}/${channelId}/${prefix}timeshift_rel-{offset:1}.m3u8${query}`;
    }

    const generic = path.match(/^(https?:\/\/[^/]+)\/(.*)\/[^/]*$/);
    if (!generic) {
        return null;
    }
    const [, host, channelId] = generic;
    return preferTs
        ? `${host}/${channelId}/timeshift_abs-\${start}.ts${query}`
        : `${host}/${channelId}/timeshift_rel-{offset:1}.m3u8${query}`;
}

function isKnownPlaceholder(dollar: string, name: string): boolean {
    const key = `${dollar}${name}`;
    return (
        Object.prototype.hasOwnProperty.call(TIME_PLACEHOLDERS, key) ||
        name === 'duration' ||
        name === 'offset' ||
        (!dollar && DATE_PART_PLACEHOLDERS.has(name))
    );
}

/**
 * Fills the placeholders of a catch-up template (see
 * `CATCHUP_PLACEHOLDER_PATTERN`). Returns null when the template needs the
 * programme's end (`{utcend}`, `{duration}`…) and the guide has none.
 */
function fillCatchupTemplate(
    template: string,
    times: { start: number; end: number | null; now: number }
): string | null {
    let missingEnd = false;

    const filled = template.replace(
        CATCHUP_PLACEHOLDER_PATTERN,
        (match, dollar: string, name: string, arg: string | undefined) => {
            if (!isKnownPlaceholder(dollar, name)) {
                return match;
            }

            if (!dollar && DATE_PART_PLACEHOLDERS.has(name)) {
                return arg === undefined
                    ? formatLocalDateTime(times.start, name)
                    : match;
            }

            if (name === 'duration' || name === 'offset') {
                let seconds: number;
                if (name === 'offset') {
                    seconds = times.now - times.start;
                } else if (times.end === null) {
                    missingEnd = true;
                    return match;
                } else {
                    seconds = times.end - times.start;
                }
                if (arg === undefined) {
                    return String(Math.max(0, seconds));
                }
                const divider = Number(arg);
                if (!Number.isInteger(divider) || divider < 1) {
                    return match;
                }
                return String(Math.max(0, Math.floor(seconds / divider)));
            }

            const which = TIME_PLACEHOLDERS[`${dollar}${name}`];
            const value = times[which];
            if (value === null) {
                missingEnd = true;
                return match;
            }
            return arg === undefined
                ? String(value)
                : formatLocalDateTime(value, arg);
        }
    );

    if (missingEnd) {
        return null;
    }
    return fillParenCatchupPlaceholders(filled, times);
}

/**
 * Replaces `Y m d H M S` in `format` with the zero-padded local date parts
 * of `epochSeconds`, as Kodi does (it formats with the device's local time).
 */
function formatLocalDateTime(epochSeconds: number, format: string): string {
    const date = new Date(epochSeconds * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    const parts: Record<string, string> = {
        Y: String(date.getFullYear()),
        m: pad(date.getMonth() + 1),
        d: pad(date.getDate()),
        H: pad(date.getHours()),
        M: pad(date.getMinutes()),
        S: pad(date.getSeconds()),
    };
    return format.replace(/[YmdHMS]/g, (part) => parts[part]);
}

function getEpgProgramTimestampSeconds(
    dateValue: string,
    unixTimestampValue?: number | string | null
): number | null {
    const unixTimestamp = Number.parseInt(String(unixTimestampValue ?? ''), 10);
    if (Number.isFinite(unixTimestamp) && unixTimestamp > 0) {
        return unixTimestamp;
    }

    const parsed = Date.parse(dateValue);
    if (Number.isFinite(parsed)) {
        return Math.floor(parsed / 1000);
    }

    const match = dateValue.match(XMLTV_TIMESTAMP_PATTERN);
    if (!match) {
        return null;
    }

    const [, year, month, day, hour, minute, offsetHours, offsetMinutes] =
        match;
    const utcMillis = Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute)
    );
    // Derive the sign from the string: for offsets like "-0030" the hour part
    // is "-00", and Number("-00") === -0, so Math.sign() would drop the
    // minutes' sign and yield a zero offset instead of -30 minutes.
    const offsetSign = offsetHours.startsWith('-') ? -1 : 1;
    const offsetTotalMinutes =
        offsetSign *
        (Math.abs(Number(offsetHours)) * 60 + Number(offsetMinutes));

    return Math.floor((utcMillis - offsetTotalMinutes * 60_000) / 1000);
}

function setCatchupQueryParams(
    rawUrl: string,
    params: Record<'utc' | 'lutc', number>
): string | null {
    try {
        const url = new URL(rawUrl.trim());
        url.searchParams.set('utc', String(params.utc));
        url.searchParams.set('lutc', String(params.lutc));
        return url.toString();
    } catch {
        return null;
    }
}

function isHttpUrl(value: string): boolean {
    if (!value) {
        return false;
    }

    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

function getFirstNonBlankValue(
    ...values: Array<string | null | undefined>
): string | undefined {
    return values.find(
        (value): value is string => value != null && value.trim() !== ''
    );
}
