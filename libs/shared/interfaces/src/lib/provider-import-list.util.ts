import {
    detectProviderImportCandidates,
    type ProviderImportCandidate,
} from './provider-import-detection.util';
import {
    extractLabeledFields,
    extractMacAddresses,
    extractUrls,
    foldDecorativeAlphabets,
} from './provider-import-scan.util';
import { extractXtreamCredentialsFromUrl } from './xtream-portal.utils';

/**
 * Splits a pasted LIST of sources into one candidate per source.
 *
 * `detectProviderImportCandidates` reads a paste as one provider's message:
 * a label anywhere in it belongs to the one account, and several MACs next to
 * several portals are ambiguous. In a list the reading order settles that, so
 * this util cuts the text into blocks (a line that names a whole source, or
 * the lines that build one up) and runs the same detector on each block. It
 * adds no rules of its own about what a source looks like, with one
 * exception: a line that is exactly "url, login, password".
 */
export interface ProviderImportListEntry {
    /** Identity of the source, stable across edits of the text around it. */
    key: string;
    candidate: ProviderImportCandidate;
    /** Text that brings this source back when pasted again. */
    source: string;
}

export interface ProviderImportList {
    entries: ProviderImportListEntry[];
    /** Lines that belong to no source, as pasted. */
    skipped: string[];
    /** Sources beyond the limit of one paste. */
    omitted: number;
}

export const MAX_LIST_SOURCES = 200;
/** Detection runs on every edit; a log file must not freeze the field. */
const MAX_LINES = 4000;
/** Below the detector's own cap of MACs per text. */
const MAX_MACS_PER_BLOCK = 50;
/** "url, login, password" on lines of their own, and a title above them. */
const MAX_LINES_WITHOUT_LABELS = 6;

interface Line {
    index: number;
    raw: string;
    text: string;
    /** Points at a server: a URL, or a labeled host. */
    server: boolean;
    macs: number;
    username: boolean;
    password: boolean;
    /** Holds nothing a source is made of. */
    prose: boolean;
    details: string[];
    /** Only a programme guide address: it carries a login, but is no source. */
    guide: boolean;
    /** Sources named by the links of the line alone (get.php, .m3u). */
    links: ProviderImportCandidate[];
}

interface FoundEntry extends ProviderImportListEntry {
    index: number;
}

interface Block {
    lines: Line[];
    /** A blank line was seen since the last line. */
    paused: boolean;
    server: boolean;
    macs: number;
    macFirst: boolean;
    username: boolean;
    password: boolean;
    /** Device identity fields seen so far, each belonging to one MAC. */
    details: Set<string>;
    /** The first device field stood above its MAC. */
    detailFirst: boolean;
    /** A login stood below a MAC, so it is that MAC's own. */
    loginAfterMac: boolean;
}

const DEVICE_FIELDS = [
    'serialNumber',
    'deviceId1',
    'deviceId2',
    'signature1',
    'signature2',
] as const;
const EXTM3U_HEADER_PATTERN = /^\s*#EXTM3U/i;
const GUIDE_PATH = /\/xmltv\.php(?:[?#]|$)/i;
const CREDENTIAL = /^[A-Za-z0-9._@-]{3,64}$/;
const BARE_SOURCE =
    /^(https?:\/\/[^\s|;,]+)(\s*[|;,]\s*|\s+)([^\s|;,]+)(?:\s*[|;,]\s*|\s+)([^\s|;,]+)$/i;

/**
 * Returns the sources of a pasted list, or `null` when the text holds fewer
 * than two sources: one source, or one subscription offered in several forms,
 * stays with the single-source view.
 */
export function detectProviderImportList(
    text: string
): ProviderImportList | null {
    const raw = typeof text === 'string' ? text : '';
    if (!raw.trim() || EXTM3U_HEADER_PATTERN.test(raw)) return null;

    const found = new Map<string, FoundEntry>();
    const skipped: Line[] = [];
    let server: string | null = null;
    /** How the last record was written: its MAC above its portal. */
    let macFirst = false;
    let block = emptyBlock();

    const collect = (
        candidates: ProviderImportCandidate[],
        lines: Line[],
        inherited = ''
    ) => {
        const own = lines.map((line) => line.raw).join('\n');
        for (const candidate of candidates) {
            const key = keyOf(candidate);
            if (found.has(key)) continue;
            found.set(key, {
                index: lines[0].index,
                key,
                candidate,
                source:
                    candidates.length > 1 || inherited
                        ? lineFor(candidate)
                        : own,
            });
        }
    };

    const flush = () => {
        const current = block;
        block = emptyBlock();
        let { lines } = current;
        // Beside a line that says it all, prose is not part of the source.
        if (lines.some(isWholeSource)) {
            skipped.push(...lines.filter((line) => line.prose));
            lines = lines.filter((line) => !line.prose);
        }
        if (lines.length === 0) return;
        // "One portal, many MACs" goes on after a blank line or a long run.
        const inherited =
            !current.server && server && isAccount(current) ? server : '';
        const text = lines.map((line) => line.text).join('\n');
        const candidates = sourcesOf(
            inherited ? `${inherited}\n${text}` : text
        );
        if (candidates.length === 0) {
            skipped.push(...lines);
            return;
        }
        if (!inherited) {
            server = urlOf(candidates[0]);
            macFirst = current.macFirst;
        }
        collect(candidates, lines, inherited);
    };

    raw.split(/\r?\n/)
        .slice(0, MAX_LINES)
        .forEach((rawLine, index) => {
            if (!rawLine.trim()) {
                if (endsAtBlankLine(block)) flush();
                block.paused = true;
                return;
            }
            const line = readLine(rawLine.trim(), index);
            if (line.guide) {
                skipped.push(line);
                return;
            }
            // A link that names its account is a source wherever it stands, and
            // the block around it goes on: device IDs may still follow a MAC.
            if (line.links.length > 0) {
                collect(line.links, [line]);
                return;
            }
            const bare = bareSource(line);
            if (bare) {
                flush();
                collect([bare], [line]);
                return;
            }
            // Under a portal that already had its MACs, the next portal does
            // not belong to the MACs above it.
            const continues = block.macFirst && server !== null && !macFirst;
            if (
                startsNewBlock(block, line) ||
                (continues && line.server) ||
                ((block.server || server) && startsNextMac(block, line))
            ) {
                flush();
            }
            append(block, line);
        });
    flush();

    const entries = [...found.values()].sort((a, b) => a.index - b.index);
    if (entries.length < 2 || isOneSubscription(entries)) return null;
    return {
        entries: nameApart(entries.slice(0, MAX_LIST_SOURCES)),
        skipped: skipped
            .sort((a, b) => a.index - b.index)
            .map((line) => line.raw),
        omitted: Math.max(entries.length - MAX_LIST_SOURCES, 0),
    };
}

/** A blank line ends a source, but not a message still missing its account. */
function endsAtBlankLine(block: Block): boolean {
    if (isComplete(block) || block.lines.every((line) => line.prose)) {
        return true;
    }
    return (
        block.server &&
        block.lines.length <= MAX_LINES_WITHOUT_LABELS &&
        sourcesOf(block.lines.map((line) => line.text).join('\n')).length > 0
    );
}

function readLine(raw: string, index: number): Line {
    const text = foldDecorativeAlphabets(raw.normalize('NFKC'));
    const urls = extractUrls(text);
    const labeled = extractLabeledFields(text);
    const macs = extractMacAddresses(text, labeled.macAddress).length;
    const linksOnly =
        macs === 0 &&
        urls.length > 0 &&
        urls.every(
            (url) =>
                url.role === 'm3u' ||
                (url.role !== 'stalker' &&
                    extractXtreamCredentialsFromUrl(url.raw) !== null)
        );
    return {
        index,
        raw,
        text,
        server: urls.length > 0 || Boolean(labeled.host),
        macs,
        username: Boolean(labeled.username),
        password: Boolean(labeled.password),
        details: DEVICE_FIELDS.filter((field) => labeled[field]),
        prose:
            urls.length === 0 &&
            macs === 0 &&
            Object.keys(labeled).length === 0,
        guide:
            macs === 0 &&
            urls.length > 0 &&
            urls.every((url) => GUIDE_PATH.test(url.raw)),
        links: linksOnly
            ? sourcesOf(urls.map((url) => url.raw).join('\n'))
            : [],
    };
}

function emptyBlock(): Block {
    return {
        lines: [],
        paused: false,
        server: false,
        macs: 0,
        macFirst: false,
        username: false,
        password: false,
        details: new Set(),
        detailFirst: false,
        loginAfterMac: false,
    };
}

function append(block: Block, line: Line): void {
    block.lines.push(line);
    block.paused = false;
    if (line.macs > 0 && !block.server && !line.server) block.macFirst = true;
    if (line.details.length > 0 && block.macs + line.macs === 0) {
        block.detailFirst = true;
    }
    block.server ||= line.server;
    block.macs += line.macs;
    for (const field of line.details) block.details.add(field);
    if (block.macs > 0 && line.username) block.loginAfterMac = true;
    block.username ||= line.username;
    block.password ||= line.password;
}

function isAccount(block: Block): boolean {
    return block.macs > 0 || (block.username && block.password);
}

function isComplete(block: Block): boolean {
    return block.server && isAccount(block);
}

/** "http://portal/c/ 00:1A:79:…" or a line with server, login and password. */
function isWholeSource(line: Line): boolean {
    return line.server && (line.macs > 0 || (line.username && line.password));
}

function startsNewBlock(block: Block, line: Line): boolean {
    if (block.macs >= MAX_MACS_PER_BLOCK && line.macs > 0) return true;
    // A second login under one server is a second account.
    if (block.username && block.password && line.username) return true;
    if (isWholeSource(line) || (block.paused && block.server && line.server)) {
        return true;
    }
    if (!isComplete(block)) return false;
    return line.server || (block.macFirst && line.macs > 0);
}

/**
 * Several MACs under one portal, each with a serial number, device IDs or a
 * login of its own. Read as one block, nobody could tell whose they are.
 */
function startsNextMac(block: Block, line: Line): boolean {
    if (block.macs === 0) return false;
    if (line.macs > 0) return block.details.size > 0 || block.loginAfterMac;
    return (
        block.detailFirst &&
        line.details.some((field) => block.details.has(field))
    );
}

/** Sources a text names completely: nothing left for the user to fill in. */
function sourcesOf(text: string): ProviderImportCandidate[] {
    if (!text.trim()) return [];
    const candidates = detectProviderImportCandidates(text);
    return candidates.filter((candidate) => {
        switch (candidate.kind) {
            case 'xtream':
                return Boolean(
                    candidate.serverUrl &&
                    candidate.username &&
                    candidate.password
                );
            case 'stalker':
                return Boolean(candidate.portalUrl && candidate.macAddress);
            case 'm3u-url':
                // `low` is the second reading of an Xtream playlist link.
                return candidate.confidence === 'high';
            default:
                return false;
        }
    });
}

/**
 * "http://host:port|login|password" on one line. Spaces separate too, but
 * then one of the words has to carry a digit, or a link followed by two words
 * of prose would read as an account.
 */
function bareSource(line: Line): ProviderImportCandidate | null {
    if (line.macs > 0 || line.username || line.password) return null;
    const match = BARE_SOURCE.exec(line.text);
    if (!match) return null;
    const [, url, separator, username, password] = match;
    if (!CREDENTIAL.test(username) || !CREDENTIAL.test(password)) return null;
    if (!separator.trim() && !/\d/.test(username + password)) return null;
    return (
        sourcesOf(`${url}\n${username}\n${password}`).find(
            (candidate) => candidate.kind === 'xtream'
        ) ?? null
    );
}

function urlOf(candidate: ProviderImportCandidate): string {
    return candidate.url ?? candidate.serverUrl ?? candidate.portalUrl ?? '';
}

function hostOf(candidate: ProviderImportCandidate): string {
    try {
        return new URL(urlOf(candidate)).hostname;
    } catch {
        return urlOf(candidate);
    }
}

function keyOf(candidate: ProviderImportCandidate): string {
    return JSON.stringify([
        candidate.kind,
        urlOf(candidate).replace(/\/+$/, ''),
        candidate.macAddress ?? candidate.username ?? '',
        candidate.macAddress ? '' : (candidate.password ?? ''),
    ]);
}

/** One provider's message often offers an account as Xtream, MAC and M3U. */
function isOneSubscription(entries: ProviderImportListEntry[]): boolean {
    const hosts = new Set(entries.map((entry) => hostOf(entry.candidate)));
    const kinds = new Set(entries.map((entry) => entry.candidate.kind));
    return hosts.size === 1 && kinds.size === entries.length;
}

/**
 * Sources of one server are told apart by login, end of the MAC or file name.
 * A name with the whole MAC counts as showing a credential, and source lists
 * would replace it with the bare host.
 */
function nameApart(entries: FoundEntry[]): ProviderImportListEntry[] {
    const count = new Map<string, number>();
    for (const { candidate } of entries) {
        const host = hostOf(candidate);
        count.set(host, (count.get(host) ?? 0) + 1);
    }
    return entries.map(({ key, candidate, source }) => {
        const host = hostOf(candidate);
        const detail =
            candidate.macAddress?.split(':').slice(-3).join(':') ??
            candidate.username ??
            fileNameOf(urlOf(candidate));
        return {
            key,
            source,
            candidate: {
                ...candidate,
                suggestedTitle:
                    (count.get(host) ?? 0) > 1 && detail
                        ? `${host} · ${detail}`
                        : host,
            },
        };
    });
}

function fileNameOf(url: string): string {
    try {
        return new URL(url).pathname.split('/').pop() ?? '';
    } catch {
        return '';
    }
}

/** Labels the detector reads back. */
const STALKER_DETAILS = [
    { field: 'serialNumber', label: 'SN' },
    { field: 'deviceId1', label: 'Device ID 1' },
    { field: 'deviceId2', label: 'Device ID 2' },
    { field: 'signature1', label: 'Signature 1' },
    { field: 'signature2', label: 'Signature 2' },
    { field: 'username', label: 'Username' },
    { field: 'password', label: 'Password' },
] as const;

/** A source written out on its own, for a block that named several. */
function lineFor(candidate: ProviderImportCandidate): string {
    switch (candidate.kind) {
        case 'stalker':
            // All of it: a portal may accept the MAC only with its device
            // identity or login. One line, so a list of them stays a list.
            return [
                candidate.portalUrl,
                candidate.macAddress,
                ...STALKER_DETAILS.filter(({ field }) => candidate[field]).map(
                    ({ field, label }) => `${label}: ${candidate[field]}`
                ),
            ].join(' ');
        case 'xtream': {
            const query = new URLSearchParams({
                username: candidate.username ?? '',
                password: candidate.password ?? '',
                type: 'm3u_plus',
            });
            return `${candidate.serverUrl}/get.php?${query}`;
        }
        default:
            return urlOf(candidate);
    }
}
