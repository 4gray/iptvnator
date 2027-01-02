import { backendUrl } from '@iptvnator/tv/data-access';
import { tvStorageKey, type LibrarySettings } from '@iptvnator/tv/util';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';

/** A policy hint only: never store a selected profile, PIN or bearer token. */
const key = (library: LibrarySettings) =>
    tvStorageKey(
        JSON.stringify([
            'tv-default-pin-required',
            backendUrl(library.url),
            library.instanceId,
        ])
    );

export function knownProtectedDefault(library: LibrarySettings): boolean {
    try {
        return localStorage.getItem(key(library)) === '1';
    } catch {
        return false;
    }
}

export function rememberDefaultPolicy(
    library: LibrarySettings,
    list?: ServerProfileList
) {
    try {
        const protectedDefault =
            list?.enabled &&
            list.profiles.some(
                (profile) => profile.id === 'default' && profile.hasPin
            );
        if (protectedDefault) localStorage.setItem(key(library), '1');
        else localStorage.removeItem(key(library));
    } catch {
        // Some TVs deny localStorage. Never persist credentials as a fallback.
    }
}
