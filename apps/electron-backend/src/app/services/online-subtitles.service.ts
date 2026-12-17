import { app } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type {
    OnlineSubtitleDownloadResult,
    OnlineSubtitleResult,
    OnlineSubtitleSearchRequest,
} from '@iptvnator/shared/interfaces';

/**
 * OpenSubtitles lookup for the player's subtitle settings.
 *
 * Uses the public opensubtitles.org REST search, which needs no account or
 * API key. Download links stay in this process: the renderer receives an
 * opaque id per result and can only ask for a file this service found, so
 * IPC cannot be used to fetch arbitrary URLs.
 */
const SEARCH_BASE_URL = 'https://rest.opensubtitles.org/search';
const DOWNLOAD_HOST = 'dl.opensubtitles.org';
const USER_AGENT = 'TemporaryUserAgent';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESULTS = 40;
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
const SUBTITLE_FORMATS = new Set(['srt', 'ass', 'ssa', 'vtt', 'sub']);

/** Raw fields of one legacy REST search hit that this service reads. */
interface RawSearchHit {
    IDSubtitleFile?: string;
    SubDownloadLink?: string;
    SubFileName?: string;
    MovieReleaseName?: string;
    MovieName?: string;
    MovieYear?: string;
    MovieKind?: string;
    MovieFPS?: string;
    SubDownloadsCnt?: string;
    SubFormat?: string;
    SubEncoding?: string;
    SubLanguageID?: string;
    SubHearingImpaired?: string;
}

interface DownloadEntry {
    url: string;
    releaseName: string;
    encoding: string;
    format: string;
    language: string;
    fps: number | null;
}

export class OnlineSubtitlesService {
    /** id -> download details of results handed to the renderer. */
    private readonly downloads = new Map<string, DownloadEntry>();

    async search(
        request: OnlineSubtitleSearchRequest
    ): Promise<OnlineSubtitleResult[]> {
        const query = normalizeQuery(request?.query);
        const language = normalizeLanguage(request?.language);
        if (!query) {
            return [];
        }
        const url =
            `${SEARCH_BASE_URL}/query-${encodeURIComponent(query)}` +
            `/sublanguageid-${language}`;
        const response = await fetchWithTimeout(url, {
            headers: { 'X-User-Agent': USER_AGENT },
        });
        if (!response.ok) {
            throw new Error(
                `OpenSubtitles search failed (HTTP ${response.status}).`
            );
        }
        const body: unknown = await response.json();
        const hits = Array.isArray(body) ? (body as RawSearchHit[]) : [];
        const results: OnlineSubtitleResult[] = [];
        for (const hit of hits) {
            const result = this.toResult(hit);
            if (result) {
                results.push(result);
            }
        }
        return rankResults(results, request).slice(0, MAX_RESULTS);
    }

    async download(id: string): Promise<OnlineSubtitleDownloadResult> {
        const entry = typeof id === 'string' ? this.downloads.get(id) : null;
        if (!entry) {
            throw new Error('Unknown subtitle. Search again.');
        }
        const compressed = await fetchLimitedBody(entry.url);
        const raw = isGzip(compressed)
            ? gunzipSync(compressed, { maxOutputLength: MAX_DOWNLOAD_BYTES })
            : compressed;
        const text = decodeSubtitle(raw, entry.encoding);

        const directory = join(app.getPath('temp'), 'iptvnator-subtitles');
        await mkdir(directory, { recursive: true });
        // mpv shows the file name as the track title and reads the language
        // from its `.<lang>.<ext>` suffix.
        const filePath = join(
            directory,
            `${subtitleFileStem(entry.releaseName, id)}.${entry.language}.${entry.format}`
        );
        await writeFile(filePath, '\uFEFF' + text, 'utf8');
        // The mpv autosync script reads the frame rate the subtitle was timed
        // for from this sidecar (see embedded-mpv-autosync.lua.ts).
        if (entry.fps) {
            await writeFile(
                `${filePath}.json`,
                JSON.stringify({ fps: entry.fps }),
                'utf8'
            );
        }
        return { filePath };
    }

    private toResult(hit: RawSearchHit): OnlineSubtitleResult | null {
        const id = String(hit?.IDSubtitleFile ?? '').trim();
        const link = String(hit?.SubDownloadLink ?? '').trim();
        if (!/^\d+$/.test(id) || !isAllowedDownloadUrl(link)) {
            return null;
        }
        const format = String(hit.SubFormat ?? 'srt').toLowerCase();
        const language = String(hit.SubLanguageID ?? 'und').toLowerCase();
        const releaseName = String(
            hit.MovieReleaseName || hit.SubFileName || ''
        ).trim();
        this.downloads.set(id, {
            url: link,
            releaseName,
            encoding: String(hit.SubEncoding ?? ''),
            format: SUBTITLE_FORMATS.has(format) ? format : 'srt',
            language: /^[a-z]{2,3}$/.test(language) ? language : 'und',
            fps: toNumber(hit.MovieFPS),
        });
        return {
            id,
            movieName: String(hit.MovieName ?? '').trim(),
            movieYear: toNumber(hit.MovieYear),
            kind: String(hit.MovieKind ?? '').trim(),
            releaseName,
            language,
            fps: toNumber(hit.MovieFPS) || null,
            downloads: toNumber(hit.SubDownloadsCnt) ?? 0,
            format,
            hearingImpaired: hit.SubHearingImpaired === '1',
        };
    }
}

export const onlineSubtitlesService = new OnlineSubtitlesService();

/** Lowercase words only: the legacy API matches on a normalized query. */
export function normalizeQuery(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .slice(0, 120);
}

export function normalizeLanguage(value: unknown): string {
    const language = typeof value === 'string' ? value.toLowerCase() : '';
    return /^[a-z]{3}$/.test(language) ? language : 'eng';
}

/**
 * Best match first: the searched title (the API also returns loose word
 * matches), a movie of the requested year, then a release made for the frame
 * rate that is playing (otherwise the subtitles drift), then the most
 * downloaded.
 */
export function rankResults(
    results: OnlineSubtitleResult[],
    request: Pick<OnlineSubtitleSearchRequest, 'year' | 'fps'> &
        Partial<Pick<OnlineSubtitleSearchRequest, 'query'>>
): OnlineSubtitleResult[] {
    const year = request?.year ?? null;
    const fps = request?.fps ?? null;
    const query = normalizeQuery(request?.query);
    const queryWords = query.split(' ').filter(Boolean);
    const titleScore = (result: OnlineSubtitleResult): number => {
        const name = normalizeQuery(result.movieName);
        if (!query || !name) return 0;
        if (name === query) return 8;
        const words = new Set(name.split(' '));
        return queryWords.every((word) => words.has(word)) ? 4 : 0;
    };
    const score = (result: OnlineSubtitleResult): number => {
        let value = titleScore(result);
        if (year && result.movieYear === year) value += 4;
        if (result.kind === 'movie') value += 1;
        if (fps && result.fps && Math.abs(result.fps - fps) < 0.01) value += 2;
        return value;
    };
    return [...results].sort(
        (a, b) => score(b) - score(a) || b.downloads - a.downloads
    );
}

/** A safe file name stem; falls back to the id. */
export function subtitleFileStem(releaseName: string, id: string): string {
    const stem = releaseName
        .replace(/\.(srt|ass|ssa|vtt|sub)$/i, '')
        .replace(/[^\p{L}\p{N}._ -]+/gu, '_')
        .replace(/^[._\s]+|[._\s]+$/g, '')
        .slice(0, 100);
    return stem ? `${stem}-${id}` : id;
}

function isAllowedDownloadUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === DOWNLOAD_HOST;
    } catch {
        return false;
    }
}

function isGzip(buffer: Buffer): boolean {
    return buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

/** OpenSubtitles stores files in their original code page (e.g. CP1254). */
export function decodeSubtitle(buffer: Buffer, encoding: string): string {
    const label = encoding.trim().toLowerCase().replace(/^cp/, 'windows-');
    let text: string;
    try {
        text = new TextDecoder(label || 'utf-8').decode(buffer);
    } catch {
        text = buffer.toString('utf8');
    }
    return text.replace(/^\uFEFF/, '');
}

function toNumber(value: unknown): number | null {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
}

async function fetchWithTimeout(
    url: string,
    init: RequestInit
): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Downloads a subtitle file. The deadline covers the whole body, not just
 * the headers, and the size limit is enforced while reading, so a stalled or
 * oversized response neither hangs the result buttons nor fills the main
 * process's memory.
 */
export async function fetchLimitedBody(
    url: string,
    maxBytes = MAX_DOWNLOAD_BYTES,
    timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Buffer> {
    const controller = new AbortController();
    let timedOut = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reader?.cancel().catch(() => undefined);
    }, timeoutMs);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
            throw new Error(
                `OpenSubtitles download failed (HTTP ${response.status}).`
            );
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        reader = response.body?.getReader();
        while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                controller.abort();
                reader.cancel().catch(() => undefined);
                throw new Error('The subtitle file is too large.');
            }
            chunks.push(value);
        }
        if (timedOut) {
            // A cancelled body can end as "done" instead of rejecting.
            throw new Error('The subtitle download timed out.');
        }
        return Buffer.concat(chunks);
    } catch (error) {
        throw timedOut ? new Error('The subtitle download timed out.') : error;
    } finally {
        clearTimeout(timer);
    }
}
