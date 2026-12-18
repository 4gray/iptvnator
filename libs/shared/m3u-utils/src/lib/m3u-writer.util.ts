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
    const options = [
        ['http-user-agent', entry.userAgent],
        ['http-referrer', entry.referrer],
        ['http-origin', entry.origin],
    ]
        .filter((pair): pair is [string, string] => !!pair[1]?.trim())
        .map(([key, value]) => `#EXTVLCOPT:${key}=${clean(value)}`);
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
    if (!lines.some((line) => line.trim() === url)) {
        // The parser keeps the block without its URL line in some versions.
        const last = lines[lines.length - 1];
        if (last && !last.trim().startsWith('#')) lines.pop();
        lines.push(url);
    }
    return lines.join('\n');
}

/** Sets `group-title` in an `#EXTINF` line, before its title comma. */
function withGroup(line: string, group: string): string {
    const comma = titleComma(line);
    const head = comma < 0 ? line : line.slice(0, comma);
    const tail = comma < 0 ? '' : line.slice(comma);
    const attribute = `group-title="${group}"`;
    const replaced = head.replace(/group-title="[^"]*"/i, attribute);
    return (replaced === head ? `${head} ${attribute}` : replaced) + tail;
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
