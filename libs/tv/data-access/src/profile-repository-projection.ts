import { libraryCredentialKey } from './cloudflare-access-session';
import {
    initialData,
    type UserData,
    type LibrarySettings,
    type TvAccessSession,
    type ProfilePersonalState,
} from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';
import { favoriteContextKey } from './favorites-scope';

export type NamedSession = {
    profile: ServerProfile;
    state: ProfilePersonalState;
};

export function sameDevice(a: TvAccessSession, b: TvAccessSession) {
    return (
        a.deviceKey === b.deviceKey &&
        a.origin === b.origin &&
        a.instanceId === b.instanceId
    );
}

export function sameSession(a: TvAccessSession, b: TvAccessSession) {
    return (
        sameDevice(a, b) &&
        a.refreshToken === b.refreshToken &&
        a.accessToken === b.accessToken &&
        a.provider === b.provider &&
        a.clientId === b.clientId
    );
}

export function personal(data: UserData): ProfilePersonalState {
    return {
        ...local(data),
        favoritesMode: data.favoritesMode,
        favoritesConsent: data.favoritesConsent,
        profileSyncPreferences: data.profileSyncPreferences,
        activityReadConsent: data.activityReadConsent,
        historyReadConsent: data.historyReadConsent,
        sharedFavorites: data.sharedFavorites,
        sharedFavoriteContexts: data.sharedFavoriteContexts,
    };
}
function local(
    data: Pick<
        UserData,
        'favorites' | 'favoriteScope' | 'history' | 'positions'
    >
) {
    return {
        favorites: data.favorites,
        favoriteScope: data.favoriteScope,
        history: data.history,
        positions: data.positions,
    };
}
export function mergePersonalChanges(
    state: ProfilePersonalState,
    before: ProfilePersonalState,
    viewing: ProfilePersonalState
): ProfilePersonalState {
    const next = { ...state };
    for (const key of Object.keys(viewing) as (keyof ProfilePersonalState)[]) {
        if (viewing[key] !== before[key])
            Object.assign(next, { [key]: viewing[key] });
    }
    return next;
}
export const personalKeys = new Set(Object.keys(personal(initialData())));
export function sameConnection(
    a: LibrarySettings | undefined,
    b: LibrarySettings | undefined
) {
    return (
        !!a &&
        !!b &&
        a.url === b.url &&
        a.instanceId === b.instanceId &&
        libraryCredentialKey(a) === libraryCredentialKey(b)
    );
}
/** Legacy PR8 context keys are safe only within this validated named partition.
 * Normalize them to scoped keys, preferring an already revalidated scoped row. */
function namedContexts(named: NamedSession, instanceId: string) {
    const contexts: UserData['sharedFavoriteContexts'] = {};
    for (const [key, context] of Object.entries(
        named.state.sharedFavoriteContexts
    )) {
        const scoped = favoriteContextKey(
            instanceId,
            context.sourceId,
            named.profile.scope
        );
        if (!contexts[scoped] || key === scoped) contexts[scoped] = context;
    }
    return contexts;
}
export function projection(data: UserData, named?: NamedSession): UserData {
    if (!named || !data.library) return { ...data };
    return {
        ...data,
        ...named.state,
        profileSyncPreferences: named.state.profileSyncPreferences,
        activityReadConsent: named.state.activityReadConsent,
        historyReadConsent: named.state.historyReadConsent,
        sharedFavoriteContexts: namedContexts(named, data.library.instanceId),
    };
}
export function differs(a: object, b: object, keys: string[]) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return keys.some((key) => left[key] !== right[key]);
}

import type { UserDataStorage } from './storage';
import {
    applyProfileSync,
    newProfileSyncGenerations,
} from './server-profile-sync';

export async function initializeNamedSync(
    storage: Partial<Pick<UserDataStorage, 'updateProfileState'>>,
    library: LibrarySettings,
    defaults: UserData,
    named: NamedSession,
    check: () => void = () => undefined
): Promise<ProfilePersonalState> {
    const ids = newProfileSyncGenerations();
    const current = projection(defaults, named);
    if (applyProfileSync(current, named.profile.scope, ids) === current)
        return named.state;
    if (!storage.updateProfileState)
        throw new Error('This profile session is no longer active.');
    return storage.updateProfileState(library, named.profile, (state) => {
        check();
        return personal(
            applyProfileSync(
                projection(defaults, { profile: named.profile, state }),
                named.profile.scope,
                ids
            )
        );
    });
}
