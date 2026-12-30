import {
    normalizeStalkerMacAddress,
    normalizeXtreamServerUrl,
    type PlaylistMeta,
    type ProviderImportCandidate,
} from '@iptvnator/shared/interfaces';

/**
 * Identity of a source for "is this one already added?". A Stalker portal is
 * compared by host: the stored address is the endpoint the import found, not
 * the page the user pasted.
 */
export function sourceKey(candidate: ProviderImportCandidate): string {
    switch (candidate.kind) {
        case 'xtream':
            return xtreamKey(candidate.serverUrl, candidate.username);
        case 'stalker':
            return stalkerKey(candidate.portalUrl, candidate.macAddress);
        default:
            return m3uKey(candidate.url);
    }
}

export function storedSourceKeys(
    playlists: readonly PlaylistMeta[]
): ReadonlySet<string> {
    return new Set(
        playlists.map((playlist) => {
            if (playlist.macAddress)
                return stalkerKey(playlist.portalUrl, playlist.macAddress);
            if (playlist.serverUrl)
                return xtreamKey(playlist.serverUrl, playlist.username);
            return m3uKey(playlist.url);
        })
    );
}

function xtreamKey(serverUrl?: string, username?: string): string {
    let server = serverUrl ?? '';
    try {
        server = normalizeXtreamServerUrl(server);
    } catch {
        // Compared as stored.
    }
    return JSON.stringify(['xtream', server, username?.trim() ?? '']);
}

function stalkerKey(portalUrl?: string, macAddress?: string): string {
    let host = portalUrl ?? '';
    try {
        host = new URL(host).host;
    } catch {
        // Compared as stored.
    }
    return JSON.stringify([
        'stalker',
        host,
        normalizeStalkerMacAddress(macAddress) ?? macAddress,
    ]);
}

function m3uKey(url?: string): string {
    return JSON.stringify(['m3u', url?.trim() ?? '']);
}
