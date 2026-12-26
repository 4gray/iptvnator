import { libraryCredentialKey } from './cloudflare-access-session';
import type { SharedFavoriteEntry, Source, UserData } from '@iptvnator/tv/util';
import { userDataOwner, userDataScope } from './profile-runtime-owner';
import {
    DEFAULT_PERSONAL_SCOPE,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';

/** The Default key stays compatible with every pre-profile TV snapshot. */
export const favoriteContextKey = (
    instanceId: string,
    sourceId: string,
    scope: PersonalScope = DEFAULT_PERSONAL_SCOPE
) =>
    JSON.stringify(
        scope === DEFAULT_PERSONAL_SCOPE
            ? [instanceId, sourceId]
            : [instanceId, scope, sourceId]
    );
export const favoritePersonalScope = userDataScope;

/** Retained rows from disconnected libraries or replaced sources stay inactive. */
function matchesActive(
    data: UserData,
    entry: SharedFavoriteEntry,
    matchesSource: (
        address: SharedFavoriteEntry['address'],
        media: SharedFavoriteEntry['media']
    ) => boolean
) {
    const address = entry.address;
    return (
        address.scope === userDataScope(data) &&
        !!data.library &&
        address.instanceId === data.library.instanceId &&
        matchesSource(address, entry.media) &&
        data.sharedFavoriteContexts[
            favoriteContextKey(
                address.instanceId,
                address.sourceId,
                address.scope
            )
        ]?.sourceIncarnation === address.sourceIncarnation
    );
}

export function activeFavorite(data: UserData, entry: SharedFavoriteEntry) {
    return matchesActive(data, entry, (address, media) =>
        data.sources.some(
            (source) =>
                source.libraryId === address.sourceId &&
                source.provider === address.content.provider &&
                (!media || source.id === media.sourceId)
        )
    );
}

/** Index a snapshot's linked sources once for a full projection. */
export function activeFavoriteMatcher(data: UserData) {
    const links = new Set<string>();
    const resolved = new Set<string>();
    for (const source of data.sources) {
        if (source.libraryId === undefined) continue;
        links.add(JSON.stringify([source.libraryId, source.provider]));
        resolved.add(
            JSON.stringify([source.libraryId, source.provider, source.id])
        );
    }
    return (entry: SharedFavoriteEntry) =>
        matchesActive(data, entry, (address, media) =>
            media
                ? resolved.has(
                      JSON.stringify([
                          address.sourceId,
                          address.content.provider,
                          media.sourceId,
                      ])
                  )
                : links.has(
                      JSON.stringify([
                          address.sourceId,
                          address.content.provider,
                      ])
                  )
        );
}
/** Async work may only publish under the consent and connection that started it. */
export function sameFavoriteScope(
    current: UserData,
    start: UserData,
    source?: Source
) {
    return (
        userDataOwner(current) === userDataOwner(start) &&
        userDataScope(current) === userDataScope(start) &&
        current.favoritesMode === 'shared' &&
        current.favoritesConsent === start.favoritesConsent &&
        !!current.library &&
        !!start.library &&
        current.library.instanceId === start.library.instanceId &&
        current.library.url === start.library.url &&
        libraryCredentialKey(current.library) ===
            libraryCredentialKey(start.library) &&
        (!source ||
            current.sources.some(
                (candidate) =>
                    candidate.id === source.id &&
                    candidate.libraryId === source.libraryId &&
                    candidate.provider === source.provider &&
                    candidate.url === source.url &&
                    candidate.username === source.username &&
                    candidate.password === source.password &&
                    candidate.userAgent === source.userAgent &&
                    candidate.referrer === source.referrer &&
                    candidate.origin === source.origin &&
                    candidate.macAddress === source.macAddress
            ))
    );
}

/** Old consent cannot retain optimistic work when sharing is enabled again. */
export function clearFavoriteIntents(data: UserData) {
    const entries: UserData['sharedFavorites'] = {};
    for (const [key, entry] of Object.entries(data.sharedFavorites)) {
        entries[key] = {
            ...entry,
            record: {
                ...entry.record,
                state: entry.record.base,
                pending: [],
                conflict: undefined,
            },
        };
    }
    return entries;
}
