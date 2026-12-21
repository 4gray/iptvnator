// URL import of an M3U playlist, as the gateway `/parse` route answers it. A
// separate entry rather than part of the utility barrel, so eager bundles never
// carry the parser.
import parser from 'iptv-playlist-parser';
import {
    extractM3uHeaderCatchup,
    type M3uHeaderCatchup,
} from './lib/header-catchup.util';
import {
    addM3uEpgRegionHints,
    createM3uEpgRegionHints,
    createPlaylistItem,
    createPlaylistObject,
    extractM3uEpgUrls,
    M3U_AUTO_IMPORT_EPG_URL_LIMIT,
    playlistEpgFields,
    selectM3uEpgUrls,
} from './lib/playlist.utils';

export interface UrlPlaylistImportOptions {
    /** The downloaded playlist's address, stored as its `url`. */
    readonly url: string;
    readonly guid: () => string;
    readonly now: () => Date;
    readonly userAgent?: string;
}

/** The URL's last path segment, trimmed, or a placeholder when it is empty. */
export function urlPlaylistTitle(url: string): string {
    const segment = url.slice(url.lastIndexOf('/') + 1).trim();
    return segment.length > 0 ? segment : 'Playlist without title';
}

/**
 * Parses `text` into the shared M3U playlist shape (detected EPG sources and
 * KODIPROP DRM included) with injected identity: one `guid()` for the playlist
 * `id`/`_id`, then one per channel, and `now()` as import and last-usage time.
 * The optional User-Agent is stored with the playlist. Throws when `text` is
 * not an M3U playlist.
 */
export function createUrlPlaylistImport(
    text: string,
    options: UrlPlaylistImportOptions
): Record<string, unknown> {
    const parsed = parser.parse(text);
    const title = urlPlaylistTitle(options.url);
    const timestamp = options.now().toISOString();
    const id = options.guid();
    const playlist = createPlaylistObject(title, parsed, options.url, 'URL');
    for (const item of playlist.playlist.items) {
        item.id = options.guid();
    }
    return {
        ...playlist,
        id,
        _id: id,
        importDate: timestamp,
        lastUsage: timestamp,
        ...(options.userAgent ? { userAgent: options.userAgent } : {}),
    };
}

/** Entries parsed together by {@link createUrlPlaylistImportStream}... */
const STREAM_BATCH_ITEMS = 500;
/** ...unless their text passes this length first, as inline artwork can. */
const STREAM_BATCH_TEXT = 1024 * 1024;

export interface UrlPlaylistImportStream {
    /** Adds the next decoded text and returns the document JSON it completes. */
    write(text: string): string;
    /** Ends the playlist and returns the rest of the document JSON. */
    end(): string;
}

/**
 * {@link createUrlPlaylistImport} for a playlist that arrives in parts: the
 * same document as JSON text (only `count` follows the items), returned while
 * the text arrives, so neither is ever held whole. Whole entries are parsed in
 * batches: after an entry's URL the parser is in its initial state, so a batch
 * after a `#EXTM3U` line parses exactly as it does inside the full text, and
 * only its `line` numbers move. `write` and `end` throw like
 * `createUrlPlaylistImport` for a body that is not an M3U playlist, before
 * they return any JSON.
 */
export function createUrlPlaylistImportStream(
    options: UrlPlaylistImportOptions,
    batchItems = STREAM_BATCH_ITEMS,
    batchText = STREAM_BATCH_TEXT
): UrlPlaylistImportStream {
    let rest = '';
    let header: ReturnType<typeof parser.parse>['header'] | undefined;
    let headerCatchup: M3uHeaderCatchup | undefined;
    let detectedEpgUrls: string[] = [];
    const hints = createM3uEpgRegionHints();
    let beforeHeader = '';
    let index = 0;
    let batch: string[] = [];
    let batchLength = 0;
    let batchStart = 0;
    let batched = 0;
    let open = false;
    let count = 0;
    let id = '';
    let timestamp = '';

    function parseBatch(): string {
        if (!batch.length) return '';
        const parsed = parser.parse(`#EXTM3U\n${batch.join('')}`);
        // The batch's first line is line 2 of its parse and `batchStart + 1` of the playlist.
        const shift = batchStart - 1;
        batch = [];
        batchLength = 0;
        batched = 0;
        let json = '';
        for (const item of parsed.items) {
            item.line += shift;
            if (detectedEpgUrls.length > M3U_AUTO_IMPORT_EPG_URL_LIMIT)
                addM3uEpgRegionHints(hints, item);
            const entry = createPlaylistItem(
                item,
                options.guid(),
                headerCatchup
            );
            json += `${count++ ? ',' : ''}${JSON.stringify(entry)}`;
        }
        return json;
    }

    function acceptHeader(): string {
        header = parser.parse(beforeHeader).header;
        headerCatchup = extractM3uHeaderCatchup(header?.raw);
        beforeHeader = '';
        detectedEpgUrls = extractM3uEpgUrls({ header });
        timestamp = options.now().toISOString();
        id = options.guid();
        const title = urlPlaylistTitle(options.url);
        const opening = JSON.stringify({
            _id: id,
            filename: title,
            title,
            playlist: { header, items: [] },
        });
        return opening.slice(0, -']}}'.length);
    }

    /** One line with its terminator; `line` mirrors the parser's `raw.trim()`. */
    function take(lineText: string, line: string): string {
        if (!header) {
            beforeHeader += lineText;
            if (!line.length) return '';
            batchStart = index + 1;
            return acceptHeader();
        }
        batch.push(lineText);
        batchLength += lineText.length;
        if (line.charCodeAt(0) === 35 /* # */) {
            if (line.startsWith('#EXTINF:')) open = true;
            return '';
        }
        const pipe = line.indexOf('|');
        if (!open || (pipe === -1 ? line : line.slice(0, pipe)).length === 0)
            return '';
        // This URL ends an entry: a batch may end here.
        open = false;
        if (++batched < batchItems && batchLength < batchText) return '';
        const json = parseBatch();
        batchStart = index + 1;
        return json;
    }

    return {
        write(text) {
            // What is left holds no line break, so only the new text is searched.
            const from = rest.length;
            rest += text;
            let json = '';
            let start = 0;
            for (
                let end = rest.indexOf('\n', from);
                end >= 0;
                end = rest.indexOf('\n', start)
            ) {
                const lineText = rest.slice(start, end + 1);
                start = end + 1;
                json += take(lineText, lineText.trim());
                index++;
            }
            rest = rest.slice(start);
            return json;
        },
        end() {
            let json = '';
            if (!header) {
                beforeHeader += rest;
                json = acceptHeader();
            } else batch.push(rest);
            rest = '';
            json += parseBatch();
            const closing = JSON.stringify({
                count,
                importDate: timestamp,
                lastUsage: timestamp,
                favorites: [],
                autoRefresh: false,
                ...playlistEpgFields(selectM3uEpgUrls(detectedEpgUrls, hints)),
                url: options.url,
                id,
                ...(options.userAgent ? { userAgent: options.userAgent } : {}),
            });
            return `${json}]},${closing.slice(1)}`;
        },
    };
}
