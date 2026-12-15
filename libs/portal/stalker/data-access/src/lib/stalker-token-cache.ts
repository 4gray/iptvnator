import {
    normalizeStalkerMacAddress,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    normalizeStalkerSessionEndpoint,
    stalkerSessionFingerprint,
} from '@iptvnator/shared/interfaces/stalker-session';

function normalizedMac(playlist: PlaylistMeta): string | undefined {
    return (
        normalizeStalkerMacAddress(playlist.macAddress) ?? playlist.macAddress
    );
}

export function stalkerPortalKey(playlist: PlaylistMeta): string {
    return JSON.stringify([
        normalizeStalkerSessionEndpoint(playlist.portalUrl),
        normalizedMac(playlist),
    ]);
}

export function runtimeSessionFingerprint(playlist: PlaylistMeta): string {
    return stalkerSessionFingerprint({
        ...playlist,
        macAddress: normalizedMac(playlist),
    });
}

export interface StalkerPendingAuth {
    promise: Promise<{ token: string; serialNumber?: string }>;
    identityFingerprint: string;
}

/**
 * A portal and MAC have one live token and one authentication slot. The
 * session fingerprint also gates reuse by device identity and credentials.
 */
export class StalkerTokenCache {
    private readonly tokens = new Map<
        string,
        { token: string; identityFingerprint: string }
    >();
    private readonly pending = new Map<string, StalkerPendingAuth>();
    private readonly playlists = new Map<
        string,
        { portalKey: string; fingerprint: string }
    >();

    bind(playlistId: string, portalKey: string, fingerprint: string): void {
        this.playlists.set(playlistId, { portalKey, fingerprint });
    }

    /** Playback callers can look up the last session used by their row. */
    getForPlaylist(playlistId: string): string | null {
        const binding = this.playlists.get(playlistId);
        return binding
            ? this.get(binding.portalKey, binding.fingerprint)
            : null;
    }

    forgetPlaylist(playlistId: string): void {
        this.playlists.delete(playlistId);
    }

    set(portalKey: string, token: string, sessionFingerprint: string): void {
        this.tokens.set(portalKey, {
            token,
            identityFingerprint: sessionFingerprint,
        });
    }

    clear(portalKey: string): void {
        this.tokens.delete(portalKey);
    }

    /**
     * The cached token when it was negotiated for this exact identity.
     */
    get(portalKey: string, fingerprint: string): string | null {
        const cached = this.tokens.get(portalKey);
        return cached?.identityFingerprint === fingerprint
            ? cached.token
            : null;
    }

    /**
     * Clears the cached token only while it is still the one that just
     * failed. A request dispatched with the previous token can see its
     * authorization failure arrive after a profile refresh has already
     * cached a fresh token — deleting blindly would kill that fresh token
     * and trigger a cascade of competing handshakes on strict portals.
     */
    retireFailed(playlist: PlaylistMeta, failedToken: string | null): void {
        const portalKey = stalkerPortalKey(playlist);
        if (
            failedToken &&
            this.get(portalKey, runtimeSessionFingerprint(playlist)) ===
                failedToken
        ) {
            this.clear(portalKey);
        }
    }

    getPending(portalKey: string): StalkerPendingAuth | undefined {
        return this.pending.get(portalKey);
    }

    /** Publishes the slot before authentication can touch the portal. */
    authenticate<T extends { token: string; serialNumber?: string }>(
        portalKey: string,
        identityFingerprint: string,
        run: () => Promise<T>
    ): Promise<T> {
        this.clear(portalKey);
        let settle: (result: Promise<T>) => void = () => undefined;
        const promise = new Promise<T>((resolve) => {
            settle = resolve;
        }).finally(() => {
            this.pending.delete(portalKey);
        });
        this.pending.set(portalKey, { promise, identityFingerprint });
        settle((async () => run())());
        return promise;
    }
}
