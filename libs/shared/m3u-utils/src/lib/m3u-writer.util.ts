/** One channel of a playlist written by `buildM3uPlaylist`. */
export interface M3uExportEntry {
    readonly name: string;
    readonly url: string;
    /**
     * The entry's original M3U block. When present it is kept as written so
     * attributes the app does not model (KODIPROP, catch-up, DRM) survive.
     */
    readonly raw?: string;
    /** Replaces the original group, e.g. with a favorites folder name. */
    readonly group?: string;
    readonly tvgId?: string;
    readonly tvgName?: string;
    readonly logo?: string | null;
    readonly userAgent?: string;
    readonly referrer?: string;
    readonly origin?: string;
}

const EXTINF = /^\s*#EXTINF:/i;
const EXTGRP = /^\s*#EXTGRP:/i;

/** Attribute values are double-quoted; quotes and line breaks cannot appear. */
function clean(value: string): string {
    return value.replace(/[\r\n"]+/g, ' ').trim();
}

/** Writes a playlist that other players and IPTVnator itself can import. */
export function buildM3uPlaylist(entries: readonly M3uExportEntry[]): string {
    const blocks = entries
        .filter((entry) => entry.url.trim())
        .map((entry) =>
            entry.raw?.trim() ? fromRaw(entry) : fromFields(entry)
        );
    return ['#EXTM3U', ...blocks].join('\n') + '\n';
}

function fromFields(entry: M3uExportEntry): string {
    const attributes = [
        ['tvg-id', entry.tvgId],
        ['tvg-name', entry.tvgName],
        ['tvg-logo', entry.logo],
        ['group-title', entry.group],
    ]
        .filter((pair): pair is [string, string] => !!pair[1]?.trim())
        .map(([key, value]) => ` ${key}="${clean(value)}"`)
        .join('');
    const options = headerOptions(entry, '');
    const title =
        entry.name.replace(/[\r\n]+/g, ' ').trim() || entry.url.trim();
    return [
        `#EXTINF:-1${attributes},${title}`,
        ...options,
        entry.url.trim(),
    ].join('\n');
}

function fromRaw(entry: M3uExportEntry): string {
    let lines = (entry.raw ?? '')
        .split(/\r?\n/)
        .map((line) => line.replace(/\s+$/, ''))
        .filter((line) => line.trim() && !/^\s*#EXTM3U/i.test(line));
    if (!lines.some(EXTINF.test.bind(EXTINF)))
        return fromFields({ ...entry, raw: undefined });
    const group = entry.group?.trim();
    if (group) {
        lines = lines
            .filter((line) => !EXTGRP.test(line))
            .map((line) =>
                EXTINF.test(line) ? withGroup(line, clean(group)) : line
            );
    }
    const url = entry.url.trim();
    // `url|User-Agent=…` lines carry headers the parsed URL no longer has.
    const isUrlLine = (line: string) =>
        line.trim() === url || line.trim().startsWith(`${url}|`);
    if (!lines.some(isUrlLine)) {
        // The parser keeps the block without its URL line in some versions.
        const last = lines[lines.length - 1];
        if (last && !last.trim().startsWith('#')) lines.pop();
        lines.push(url);
    }
    // Headers that played the channel but are not in its block (playlist
    // defaults) go in front of the URL line.
    const urlLine = lines.findIndex(isUrlLine);
    lines.splice(urlLine, 0, ...headerOptions(entry, lines.join('\n')));
    return lines.join('\n');
}

const HEADERS = [
    { option: 'http-user-agent', field: 'userAgent', names: 'user-agent' },
    { option: 'http-referrer', field: 'referrer', names: 'referr?er' },
    { option: 'http-origin', field: 'origin', names: 'origin' },
] as const;

/**
 * `#EXTVLCOPT` lines for the entry's headers that `block` does not declare
 * with a value (an empty one falls back, as in playback):
 * as an option line, an `#EXTINF` attribute or a `|name=value` URL suffix.
 */
function headerOptions(entry: M3uExportEntry, block: string): string[] {
    return HEADERS.filter(({ field, names }) => {
        if (!entry[field]?.trim()) return false;
        const declared = new RegExp(
            [
                `^\\s*#EXTVLCOPT:http-(${names})=[ \\t]*\\S`,
                `^\\s*#EXTINF:.*\\s(http-)?(${names})="[ \\t]*[^"\\s]`,
                `^[^#][^|\\n]*\\|(.*&)?(http-)?(${names})=[^&\\s]`,
            ].join('|'),
            'im'
        );
        return !declared.test(block);
    }).map(
        ({ option, field }) =>
            `#EXTVLCOPT:${option}=${clean(entry[field] ?? '')}`
    );
}

/** Sets `group-title` in an `#EXTINF` line, before its title comma. */
function withGroup(line: string, group: string): string {
    const comma = titleComma(line);
    const head = comma < 0 ? line : line.slice(0, comma);
    const tail = comma < 0 ? '' : line.slice(comma);
    const attribute = `group-title="${group}"`;
    const pattern = /group-title="[^"]*"/i;
    return (
        (pattern.test(head)
            ? head.replace(pattern, () => attribute)
            : `${head} ${attribute}`) + tail
    );
}

/** The comma that starts the title: the first one outside quotes. */
function titleComma(line: string): number {
    let quoted = false;
    for (let index = 0; index < line.length; index++) {
        const char = line[index];
        if (char === '"') quoted = !quoted;
        else if (char === ',' && !quoted) return index;
    }
    return -1;
}
