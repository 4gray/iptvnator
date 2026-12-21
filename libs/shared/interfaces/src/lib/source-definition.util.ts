import type { Playlist } from './playlist.interface';
import type { SourceDefinition } from './source-sync.interface';

export const SOURCE_CONNECTION_FIELDS = [
    'url',
    'serverUrl',
    'portalUrl',
    'username',
    'password',
    'macAddress',
    'userAgent',
    'referrer',
    'origin',
    'isFullStalkerPortal',
    'stalkerSerialNumber',
    'stalkerDeviceId1',
    'stalkerDeviceId2',
    'stalkerSignature1',
    'stalkerSignature2',
] as const;

export function sourceFromPlaylist(
    playlist: Playlist,
    payload = true
): SourceDefinition {
    const kind = playlist.macAddress
        ? 'stalker'
        : playlist.serverUrl
          ? 'xtream'
          : playlist.url
            ? 'm3u-url'
            : 'm3u-text';
    const source: SourceDefinition = {
        id: playlist._id,
        title: playlist.title,
        kind,
    };
    // Untyped editor controls and older rows can represent absent options as null.
    for (const key of SOURCE_CONNECTION_FIELDS) {
        if (playlist[key] != null)
            Object.assign(source, { [key]: playlist[key] });
    }
    if (kind === 'stalker')
        source.portalUrl = playlist.portalUrl ?? playlist.url;
    if (kind === 'm3u-text' && payload) {
        const header = (playlist.playlist?.header ?? playlist.header) as
            { raw?: string } | undefined;
        source.rawM3u =
            playlist.sourceRawM3u ??
            [
                header?.raw ?? '#EXTM3U',
                ...(playlist.playlist?.items ?? playlist.items ?? []).map(
                    sourceItemText
                ),
            ].join('\n');
    }
    return source;
}

/** Older document clients can store parsed channels without their raw block. */
function sourceItemText(item: {
    raw?: string;
    url?: string;
    name?: string;
    tvg?: { id?: string; name?: string; logo?: string };
    group?: { title?: string };
}): string {
    if (item.raw)
        return (
            item.raw +
            (item.url &&
            !item.raw.split(/\r?\n/).some((line) => line.trim() === item.url)
                ? `\n${item.url}`
                : '')
        );
    if (!item.url) throw new Error('SOURCE_SYNC.IMPORT_FAILED');
    const clean = (value: string) => value.replace(/[\r\n"]/g, ' ');
    const attributes = [
        ['tvg-id', item.tvg?.id],
        ['tvg-name', item.tvg?.name],
        ['tvg-logo', item.tvg?.logo],
        ['group-title', item.group?.title],
    ]
        .filter((entry) => entry[1])
        .map(([key, value]) => `${key}="${clean(value!)}"`)
        .join(' ');
    return `#EXTINF:-1${attributes ? ` ${attributes}` : ''},${clean(item.name ?? item.url)}\n${item.url}`;
}

/** Replaces only definition fields; local activity and caches survive. */
export function applySourceDefinition(
    source: SourceDefinition,
    current?: Playlist
): Playlist {
    const next: Playlist = {
        importDate: new Date().toISOString(),
        lastUsage: new Date().toISOString(),
        count: 0,
        autoRefresh: false,
        favorites: [],
        recentlyViewed: [],
        ...current,
        _id: source.id,
        title: source.title,
    };
    for (const key of SOURCE_CONNECTION_FIELDS) {
        delete next[key];
        if (source[key] !== undefined)
            Object.assign(next, { [key]: source[key] });
    }
    delete next.filePath;
    if (source.kind === 'm3u-text')
        next.sourceRawM3u = source.rawM3u ?? current?.sourceRawM3u;
    else delete next.sourceRawM3u;
    return next;
}

// These columns are trimmed by the shared SQLite playlist codec. Compare
// their effective values without rewriting raw M3U or payload-only identity.
const PROJECTED_SOURCE_STRINGS = new Set<keyof SourceDefinition>([
    'title',
    'url',
    'serverUrl',
    'portalUrl',
    'username',
    'password',
    'macAddress',
    'userAgent',
    'referrer',
    'origin',
]);
function sourceValue(source: SourceDefinition, key: keyof SourceDefinition) {
    const value = source[key] ?? undefined;
    return PROJECTED_SOURCE_STRINGS.has(key) && typeof value === 'string'
        ? value.trim() || undefined
        : value;
}

export function sameSource(a: SourceDefinition, b: SourceDefinition): boolean {
    return (
        ['id', 'title', 'kind', 'rawM3u', ...SOURCE_CONNECTION_FIELDS] as const
    ).every((key) => sourceValue(a, key) === sourceValue(b, key));
}

/** Accept only portable connection fields, never runtime/user-state fields. */
export function validateSource(value: unknown): SourceDefinition {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid source');
    const input = value as Record<string, unknown>;
    const allowed = new Set([
        'id',
        'title',
        'kind',
        'rawM3u',
        ...SOURCE_CONNECTION_FIELDS,
    ]);
    if (Object.keys(input).some((key) => !allowed.has(key)))
        throw new Error('Invalid source field');
    for (const [key, field] of Object.entries(input)) {
        if (
            key === 'isFullStalkerPortal'
                ? typeof field !== 'boolean'
                : typeof field !== 'string'
        ) {
            throw new Error('Invalid source field');
        }
    }
    const source = input as unknown as SourceDefinition;
    if (
        (source.kind !== 'xtream' && source.serverUrl !== undefined) ||
        (source.kind !== 'stalker' &&
            (source.macAddress !== undefined ||
                source.portalUrl !== undefined)) ||
        (source.kind !== 'm3u-text' && source.rawM3u !== undefined) ||
        (source.kind === 'm3u-text' && source.url !== undefined)
    ) {
        throw new Error('Invalid source kind fields');
    }
    if (
        !source.id?.trim() ||
        source.id !== source.id.trim() ||
        source.id.length > 200 ||
        !source.title?.trim() ||
        !['m3u-url', 'm3u-text', 'xtream', 'stalker'].includes(source.kind)
    ) {
        throw new Error('Invalid source');
    }
    const url =
        source.kind === 'xtream'
            ? source.serverUrl
            : source.kind === 'stalker'
              ? source.portalUrl
              : source.url;
    if (source.kind !== 'm3u-text') {
        const parsed = new URL(url ?? '');
        if (
            !['http:', 'https:'].includes(parsed.protocol) ||
            parsed.username ||
            parsed.password
        ) {
            throw new Error('Invalid source URL');
        }
    }
    if (
        source.kind === 'm3u-text' &&
        !source.rawM3u?.trim().startsWith('#EXTM3U')
    )
        throw new Error('Invalid M3U');
    if (source.kind === 'stalker' && !source.macAddress?.trim())
        throw new Error('Missing MAC');
    if (
        source.kind === 'xtream' &&
        (!source.username?.trim() || !source.password)
    )
        throw new Error('Missing credentials');
    return { ...source };
}

/** Restore and source creation must agree before either reuses another ID. */
export function m3uUrlIdentity(url: string): string {
    try {
        return new URL(url.trim()).href;
    } catch {
        // Legacy addresses may be relative and case-sensitive.
        return url.trim();
    }
}

/** Keep persisted activity fingerprints stable across this import change. */
export function sourceImportFingerprint(source: SourceDefinition): string {
    return source.kind === 'm3u-url'
        ? `m3u-url|${m3uUrlIdentity(source.url ?? '')}`
        : sourceFingerprint(source);
}

export function sourceFingerprint(source: SourceDefinition): string {
    const normalize = (url: string) => {
        const value = new URL(url);
        value.hash = '';
        return value.search
            ? value.toString()
            : value.toString().replace(/\/$/, '');
    };
    switch (source.kind) {
        case 'xtream':
            return JSON.stringify([
                source.kind,
                normalize(source.serverUrl!),
                source.username,
            ]);
        case 'stalker':
            return JSON.stringify([
                source.kind,
                normalize(source.portalUrl!),
                source.macAddress?.toUpperCase(),
            ]);
        case 'm3u-url':
            return JSON.stringify([source.kind, normalize(source.url!)]);
        case 'm3u-text':
            return JSON.stringify([
                source.kind,
                source.rawM3u?.replace(/\r\n?/g, '\n').trim(),
            ]);
    }
}

export function normalizeSourceServerUrl(value: string, base?: string): string {
    const url = new URL(value, base);
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new Error('Invalid server URL');
    }
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/api') ? path : `${path}/api`;
    return url.toString().replace(/\/$/, '');
}
