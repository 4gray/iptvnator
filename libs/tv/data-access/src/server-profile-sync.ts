import { sha256 } from '@noble/hashes/sha2.js';
import { createRandomId } from '@iptvnator/shared/interfaces';
import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import {
    type UserData,
    type Source,
    type LibrarySettings,
    type ProfileSyncGrant,
    type ProfileSyncPreferences,
} from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { libraryCredentialKey } from './cloudflare-access-session';
import { clearFavoriteIntents } from './favorites-scope';

export function sameVerifiedSyncConnection(
    a?: LibrarySettings,
    b?: LibrarySettings
) {
    return (
        !!a &&
        !!b &&
        a.url === b.url &&
        a.instanceId === b.instanceId &&
        libraryCredentialKey(a) === libraryCredentialKey(b)
    );
}

function ownerBinding(library: LibrarySettings) {
    const credential = libraryCredentialKey(library) ?? '';
    const bytes = sha256(
        new TextEncoder().encode('iptvnator/tv/profile-sync/v1\0' + credential)
    );
    return Array.from(bytes, (value) =>
        value.toString(16).padStart(2, '0')
    ).join('');
}

export function validProfileSyncGrant(
    library?: LibrarySettings
): ProfileSyncGrant | undefined {
    const grant = library?.profileSync;
    if (!grant || !library) return undefined;
    try {
        assertActivityToken(grant.generation);
        assertActivityToken(grant.instanceId);
        return grant.url === backendUrl(library.url) &&
            grant.instanceId === library.instanceId &&
            (grant.choice === 'all' || grant.choice === 'local') &&
            Object.keys(grant).length === 6 &&
            grant.ownerBinding === ownerBinding(library) &&
            typeof grant.verified === 'boolean' &&
            (grant.choice === 'local' ||
                !grant.verified ||
                !!(library.access?.deviceKey || library.token))
            ? grant
            : undefined;
    } catch {
        return undefined;
    }
}

export function chooseProfileSync(
    library: LibrarySettings,
    choice: 'all' | 'local',
    verified = false,
    forceNewGeneration = false
): LibrarySettings {
    const prior = validProfileSyncGrant(library);
    if (!forceNewGeneration && prior?.choice === choice) {
        if (choice === 'all' && prior.verified !== verified)
            return {
                ...library,
                profileSync: {
                    ...prior,
                    generation:
                        prior.verified && !verified
                            ? createRandomId()
                            : prior.generation,
                    verified,
                },
            };
        return library;
    }
    assertActivityToken(library.instanceId);
    const profileSync: ProfileSyncGrant = {
        url: backendUrl(library.url),
        instanceId: library.instanceId,
        generation: createRandomId(),
        ownerBinding: ownerBinding(library),
        choice,
        verified: choice === 'local' || verified,
    };
    return { ...library, profileSync };
}

export function ensureProfileSyncDevices(data: UserData): UserData {
    const grant = validProfileSyncGrant(data.library);
    if (
        grant?.choice !== 'all' ||
        !grant.verified ||
        (data.favoritesDeviceId &&
            data.activityDeviceId &&
            data.historyDeviceId)
    )
        return data;
    return {
        ...data,
        favoritesDeviceId: data.favoritesDeviceId || createRandomId(),
        activityDeviceId: data.activityDeviceId || createRandomId(),
        historyDeviceId: data.historyDeviceId || createRandomId(),
    };
}

export const newProfileSyncGenerations = () => ({
    favorites: createRandomId(),
    activity: createRandomId(),
    history: createRandomId(),
});

export function resetProfileSyncConnection(data: UserData): UserData {
    return {
        ...data,
        favoritesMode: 'local',
        favoritesConsent: '',
        sharedFavorites: {},
        sharedFavoriteContexts: {},
        activityReadConsent: undefined,
        historyReadConsent: undefined,
        profileSyncPreferences: {
            ...(data.profileSyncPreferences?.favorites === 'local'
                ? { favorites: 'local' as const }
                : {}),
            ...(data.profileSyncPreferences?.activity === 'local' ||
            data.profileSyncPreferences?.activity === 'server'
                ? { activity: data.profileSyncPreferences.activity }
                : {}),
            ...(data.profileSyncPreferences?.history === 'local' ||
            data.profileSyncPreferences?.history === 'server'
                ? { history: data.profileSyncPreferences.history }
                : {}),
        },
    };
}

function validPreferences(preferences: ProfileSyncPreferences | undefined) {
    return !(
        preferences !== undefined &&
        (!preferences ||
            typeof preferences !== 'object' ||
            Array.isArray(preferences) ||
            Object.keys(preferences).some(
                (key) =>
                    ![
                        'appliedGeneration',
                        'favorites',
                        'activity',
                        'history',
                    ].includes(key)
            ) ||
            (preferences.favorites !== undefined &&
                !['local', 'shared'].includes(preferences.favorites)) ||
            (preferences.activity !== undefined &&
                !['local', 'server', 'write'].includes(preferences.activity)) ||
            (preferences.history !== undefined &&
                !['local', 'server', 'write'].includes(preferences.history)))
    );
}

function desiredSyncModes(
    data: UserData,
    grant: ProfileSyncGrant,
    preferences?: ProfileSyncPreferences
) {
    const sync =
        grant.choice === 'all' &&
        !!data.favoritesDeviceId &&
        !!data.activityDeviceId &&
        !!data.historyDeviceId;
    return {
        favorites: sync && preferences?.favorites !== 'local',
        activity:
            sync && preferences?.activity !== 'local'
                ? preferences?.activity === 'server'
                    ? ('server' as const)
                    : ('write' as const)
                : ('local' as const),
        history:
            sync && preferences?.history !== 'local'
                ? preferences?.history === 'server'
                    ? ('server' as const)
                    : ('write' as const)
                : ('local' as const),
    };
}
function personalConsent(
    binding: { url: string; instanceId: string; scope: PersonalScope },
    mode: 'local' | 'server' | 'write',
    generation: string
) {
    return mode === 'local'
        ? undefined
        : {
              ...binding,
              generation,
              ...(mode === 'write' ? { mode: 'write' as const } : {}),
          };
}

/** Derive fresh exact profile consent without uploading local data, clearing
 * local history, or borrowing another profile's outbox. Caller must already
 * have verified the owner and active profile (including its PIN). */
export function applyProfileSync(
    data: UserData,
    scope: PersonalScope,
    ids?: ReturnType<typeof newProfileSyncGenerations>
): UserData {
    const grant = validProfileSyncGrant(data.library);
    const saved = data.profileSyncPreferences;
    if (!validPreferences(saved)) return resetProfileSyncConnection(data);
    if (!grant)
        return saved?.appliedGeneration
            ? resetProfileSyncConnection(data)
            : data;
    if (grant.choice === 'all' && !grant.verified)
        return saved?.appliedGeneration
            ? resetProfileSyncConnection(data)
            : data;
    if (saved?.appliedGeneration === grant.generation) return data;
    // Older profiles store a deliberate read-only choice on the consent
    // itself. Preserve it when applying the first device-wide choice.
    const preferences: ProfileSyncPreferences = { ...saved };
    if (data.activityReadConsent && !data.activityReadConsent.mode)
        preferences.activity ??= 'server';
    if (data.historyReadConsent && !data.historyReadConsent.mode)
        preferences.history ??= 'server';
    const { favorites, activity, history } = desiredSyncModes(
        data,
        grant,
        preferences
    );
    const binding = { url: grant.url, instanceId: grant.instanceId, scope };
    const fresh = ids ?? newProfileSyncGenerations();
    return {
        ...data,
        favoritesMode: favorites ? 'shared' : 'local',
        favoritesConsent: favorites ? fresh.favorites : '',
        sharedFavorites: {},
        sharedFavoriteContexts: {},
        activityReadConsent: personalConsent(binding, activity, fresh.activity),
        historyReadConsent: personalConsent(binding, history, fresh.history),
        profileSyncPreferences: {
            ...preferences,
            appliedGeneration: grant.generation,
        },
    };
}

/** The repository owns the current profile and sees explicit setting changes.
 * Writer context snapshots keep the same modes, so never turn these into
 * opt-outs. An automatic grant transition is not a manual setting either. */
export function retainPersonalSyncOverrides(
    before: UserData,
    next: UserData
): UserData {
    const grant = validProfileSyncGrant(before.library);
    if (
        !sameVerifiedSyncConnection(before.library, next.library) ||
        grant?.generation !== validProfileSyncGrant(next.library)?.generation ||
        before.profileSyncPreferences?.appliedGeneration !==
            next.profileSyncPreferences?.appliedGeneration
    )
        return next;
    const mode = (consent?: UserData['activityReadConsent']) =>
        consent ? (consent.mode === 'write' ? 'write' : 'server') : 'local';
    const changes: ProfileSyncPreferences = {};
    if (next.favoritesMode !== before.favoritesMode)
        changes.favorites = next.favoritesMode;
    if (mode(next.activityReadConsent) !== mode(before.activityReadConsent))
        changes.activity = mode(next.activityReadConsent);
    if (mode(next.historyReadConsent) !== mode(before.historyReadConsent))
        changes.history = mode(next.historyReadConsent);
    if (!Object.keys(changes).length) return next;
    return {
        ...next,
        profileSyncPreferences: { ...next.profileSyncPreferences, ...changes },
        ...(changes.favorites === 'local'
            ? { sharedFavorites: clearFavoriteIntents(next) }
            : {}),
    };
}

/** A durable automatic profile record is not authority on its own. If the
 * grant changed while the profile was visible, retire the projection before
 * any asynchronous durable refresh can publish a fresh generation. */
export function fenceProfileSyncProjection(data: UserData): UserData {
    const applied = data.profileSyncPreferences?.appliedGeneration;
    const grant = validProfileSyncGrant(data.library);
    return applied &&
        (!grant ||
            applied !== grant.generation ||
            (grant.choice === 'all' && !grant.verified))
        ? resetProfileSyncConnection(data)
        : data;
}

import { mergeLibrary, disconnectLibrary } from './library-sources';

/** Retain preferences only for the already verified exact owner. */
export function retainedSyncPreferences(
    library?: LibrarySettings
): Partial<LibrarySettings> {
    if (!library) return {};
    return {
        ...(library.profileSync ? { profileSync: library.profileSync } : {}),
        ...(library.resumePrefetch !== undefined
            ? { resumePrefetch: library.resumePrefetch }
            : {}),
        ...(library.resumePrefetchDisabled !== undefined
            ? { resumePrefetchDisabled: library.resumePrefetchDisabled }
            : {}),
    };
}

/** Merge the catalogue only after the exact current owner/capability decision.
 * No credential or grant moves to a different library. */
export function mergeServerProfileLibrary(
    current: UserData,
    result: { settings: LibrarySettings; sources: Source[] },
    serverClient: boolean,
    choice: 'all' | 'local' | undefined,
    verified: boolean
): UserData {
    const same =
        current.library?.instanceId === result.settings.instanceId &&
        current.library.url === result.settings.url;
    const sameOwner = sameVerifiedSyncConnection(
        current.library,
        result.settings
    );
    const settings = {
        ...result.settings,
        ...retainedSyncPreferences(sameOwner ? current.library : undefined),
        ...(sameOwner && current.library?.access
            ? { access: current.library.access }
            : {}),
        originals: same ? (current.library?.originals ?? {}) : {},
    };
    const retained = same ? current : disconnectLibrary(current);
    return mergeLibrary(
        serverClient && !sameOwner
            ? resetProfileSyncConnection(retained)
            : retained,
        choice !== undefined
            ? chooseProfileSync(settings, choice, verified)
            : settings,
        result.sources
    );
}
