import {
    initialData,
    type UserData,
    type LibrarySettings,
    type Progress,
    type TvAccessSession,
    type ProfilePersonalState,
} from '@iptvnator/tv/util';
import {
    DEFAULT_PERSONAL_SCOPE,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { favoriteContextKey } from './favorites-scope';
import { applyCheckpoint } from './playback-journal';
import type { UserDataStorage } from './storage';
import {
    applyProfileSync,
    chooseProfileSync,
    fenceProfileSyncProjection,
    newProfileSyncGenerations,
    resetProfileSyncConnection,
    sameVerifiedSyncConnection as sameConnection,
    validProfileSyncGrant,
} from './server-profile-sync';

export { sameConnection };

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
    return { ...local(data), ...sharing(data) };
}
function sharing(data: UserData) {
    return {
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
function mergePersonalChanges(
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
const personalKeys = new Set(Object.keys(personal(initialData())));
const sharingKeys = Object.keys(sharing(initialData()));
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
function projection(data: UserData, named?: NamedSession): UserData {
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
function differs(a: object, b: object, keys: string[]) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return keys.some((key) => left[key] !== right[key]);
}

/** A named edit must target one storage partition. Never commit half a
 * source change or copy a named user's viewing data into Default. */
export function namedEdit(
    before: UserData,
    next: UserData,
    progress?: Progress
) {
    if (
        next.library?.resumePrefetch !== before.library?.resumePrefetch ||
        next.library?.resumePrefetchDisabled !==
            before.library?.resumePrefetchDisabled
    )
        throw new Error('Return to Default to change startup prefetch.');
    const viewing = personal(next);
    const previous = personal(before);
    const localChanged = differs(viewing, previous, Object.keys(viewing));
    const globalChanged = differs(
        next,
        before,
        [...new Set([...Object.keys(next), ...Object.keys(before)])].filter(
            (key) => !personalKeys.has(key)
        )
    );
    if (localChanged && globalChanged)
        throw new Error(
            'Return to Default to change sources and viewing data together.'
        );
    if (globalChanged) return 'global';
    if (localChanged)
        return (state: ProfilePersonalState) =>
            progress
                ? applyCheckpoint(state, progress)
                : mergePersonalChanges(state, previous, viewing);
    return undefined;
}

export function visibleProfileData(
    defaults: UserData,
    named: NamedSession | undefined,
    serverClient: boolean,
    authorized?: LibrarySettings
) {
    const data = projection(defaults, named);
    if (!serverClient) return data;
    if (
        !named &&
        data.profileSyncPreferences?.appliedGeneration &&
        !sameConnection(authorized, data.library)
    )
        return resetProfileSyncConnection(data);
    return fenceProfileSyncProjection(data);
}

/** Before Default is verified the view hides its sync state. Saving a local
 * edit must not replace the durable outbox with that temporary projection. */
export function preserveDormantSync(
    defaults: UserData,
    before: UserData,
    next: UserData
): UserData {
    if (defaults.library && !sameConnection(defaults.library, next.library))
        return resetProfileSyncConnection(next);
    const applied = defaults.profileSyncPreferences?.appliedGeneration;
    const grant = validProfileSyncGrant(next.library);
    // A deliberate opt-out must retire legacy manual consent even offline.
    if (grant?.choice === 'local' && grant.generation !== applied)
        return applyProfileSync(next, DEFAULT_PERSONAL_SCOPE);
    if (
        applied &&
        grant?.verified &&
        grant.generation === applied &&
        !differs(before, next, sharingKeys)
    )
        return { ...next, ...sharing(defaults) };
    return fenceProfileSyncProjection(next);
}

/** Discovery may retire an old grant, but only authenticated catalogue
 * verification can promote a pending pairing to an active grant. */
export function withFreshCapabilities(data: UserData, verified: boolean) {
    const grant = validProfileSyncGrant(data.library);
    if (verified || !data.library || grant?.choice !== 'all' || !grant.verified)
        return data;
    return { ...data, library: chooseProfileSync(data.library, 'all', false) };
}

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
