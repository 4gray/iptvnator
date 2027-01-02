import {
    DEFAULT_PROFILE_ID,
    parseServerProfile,
    type PersonalScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import {
    assertFavoriteLocalRecord,
    favoriteAddressKey,
    parseFavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import type {
    LibrarySettings,
    Media,
    ProfilePersonalState,
    Progress,
} from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { favoriteContextKey } from './favorites-scope';

export type ProfileLibrary = Pick<LibrarySettings, 'url' | 'instanceId'>;
export interface ProfileStateBinding {
    readonly key: string;
    readonly instanceId: string;
    readonly scope: PersonalScope;
}
export class ProfileStateError extends Error {}

/** The caller must obtain this adult choice from the verified server selection flow. */
export function profileStateBinding(
    library: ProfileLibrary,
    profile: ServerProfile
): ProfileStateBinding {
    const verified = parseServerProfile(profile);
    if (!verified || verified.id === DEFAULT_PROFILE_ID || verified.kids)
        throw new ProfileStateError(
            'A named adult server profile is required.'
        );
    try {
        assertActivityToken(library.instanceId);
        const url = backendUrl(library.url);
        return {
            key: JSON.stringify([
                'profile-personal-state',
                url,
                library.instanceId,
                verified.scope,
            ]),
            instanceId: library.instanceId,
            scope: verified.scope,
        };
    } catch {
        throw new ProfileStateError('A verified server library is required.');
    }
}

const emptyState = (): ProfilePersonalState => ({
    favorites: [],
    favoriteScope: 'all',
    favoritesMode: 'local',
    favoritesConsent: '',
    sharedFavorites: {},
    sharedFavoriteContexts: {},
    history: [],
    positions: {},
});
const stateKeys = [
    ...Object.keys(emptyState()),
    'profileSyncPreferences',
    'activityReadConsent',
    'historyReadConsent',
];
const recordVersion = 1;
const invalid = () =>
    new ProfileStateError(
        'Saved profile data is invalid. It has not been replaced.'
    );

function objectRecord(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
function media(value: unknown): value is Media {
    if (!objectRecord(value)) return false;
    const kind = value['kind'];
    return (
        typeof value['id'] === 'string' &&
        typeof value['sourceId'] === 'string' &&
        typeof value['providerId'] === 'string' &&
        typeof value['title'] === 'string' &&
        typeof kind === 'string' &&
        ['live', 'movie', 'series', 'episode'].includes(kind) &&
        objectRecord(value['raw'])
    );
}
function progress(value: unknown): value is Progress {
    if (!objectRecord(value) || !media(value['item'])) return false;
    return ['seconds', 'duration', 'updated'].every(
        (key) => typeof value[key] === 'number' && Number.isFinite(value[key])
    );
}

function checkShared(
    state: ProfilePersonalState,
    binding: ProfileStateBinding
) {
    for (const [key, entry] of Object.entries(state.sharedFavorites)) {
        const address = parseFavoriteAddress(entry.address);
        if (
            address.instanceId !== binding.instanceId ||
            address.scope !== binding.scope ||
            favoriteAddressKey(address) !== key ||
            (entry.media !== undefined && !media(entry.media))
        )
            throw invalid();
        assertFavoriteLocalRecord(address, entry.record);
        if (
            entry.record.pending.some(
                (pending) =>
                    state.favoritesMode !== 'shared' ||
                    pending.consentGeneration !== state.favoritesConsent
            )
        )
            throw invalid();
    }
    for (const [key, context] of Object.entries(state.sharedFavoriteContexts)) {
        assertActivityToken(context.sourceId);
        assertActivityToken(context.sourceIncarnation);
        if (
            (key !==
                favoriteContextKey(
                    binding.instanceId,
                    context.sourceId,
                    binding.scope
                ) &&
                key !==
                    favoriteContextKey(binding.instanceId, context.sourceId)) ||
            !['m3u', 'xtream', 'stalker'].includes(context.provider)
        )
            throw invalid();
    }
}

function validViewingState(value: Record<string, unknown>): boolean {
    return (
        Array.isArray(value['favorites']) &&
        value['favorites'].every(media) &&
        Array.isArray(value['history']) &&
        value['history'].every(progress) &&
        objectRecord(value['positions']) &&
        Object.entries(value['positions']).every(
            ([key, item]) => progress(item) && item.item.id === key
        )
    );
}

function validFavoriteSettings(value: Record<string, unknown>): boolean {
    const mode = value['favoritesMode'];
    const scope = value['favoriteScope'];
    const consent = value['favoritesConsent'];
    return (
        (scope === 'all' || scope === 'current') &&
        (mode === 'shared' || mode === 'local') &&
        typeof consent === 'string' &&
        (mode === 'shared') === !!consent &&
        objectRecord(value['sharedFavorites']) &&
        objectRecord(value['sharedFavoriteContexts'])
    );
}

function checkHistoryConsent(
    state: ProfilePersonalState,
    binding: ProfileStateBinding
) {
    const history = state.historyReadConsent;
    if (history !== undefined) {
        if (
            !objectRecord(history) ||
            Object.keys(history).some(
                (key) =>
                    ![
                        'url',
                        'instanceId',
                        'scope',
                        'generation',
                        'mode',
                        'contexts',
                    ].includes(key)
            ) ||
            JSON.stringify([
                'profile-personal-state',
                history.url,
                history.instanceId,
                history.scope,
            ]) !== binding.key
        )
            throw invalid();
        assertActivityToken(history.generation);
        if (history.mode !== undefined && history.mode !== 'write')
            throw invalid();
        if (history.contexts !== undefined) {
            if (
                history.mode !== 'write' ||
                !Array.isArray(history.contexts) ||
                history.contexts.length > 1000
            )
                throw invalid();
            const seen = new Set<string>();
            for (const entry of history.contexts) {
                if (
                    !objectRecord(entry) ||
                    Object.keys(entry).some(
                        (key) =>
                            ![
                                'localId',
                                'sourceId',
                                'sourceIncarnation',
                            ].includes(key)
                    )
                )
                    throw invalid();
                assertActivityToken(entry.localId);
                assertActivityToken(entry.sourceId);
                assertActivityToken(entry.sourceIncarnation);
                if (seen.has(entry.sourceId)) throw invalid();
                seen.add(entry.sourceId);
            }
        }
    }
}

function checkProfileSyncPreferences(preferences: unknown) {
    if (preferences !== undefined) {
        if (
            !objectRecord(preferences) ||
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
                (typeof preferences.favorites !== 'string' ||
                    !['local', 'shared'].includes(preferences.favorites))) ||
            (preferences.activity !== undefined &&
                (typeof preferences.activity !== 'string' ||
                    !['local', 'server', 'write'].includes(
                        preferences.activity
                    ))) ||
            (preferences.history !== undefined &&
                (typeof preferences.history !== 'string' ||
                    !['local', 'server', 'write'].includes(
                        preferences.history
                    )))
        )
            throw invalid();
        if (preferences.appliedGeneration !== undefined) {
            if (typeof preferences.appliedGeneration !== 'string')
                throw invalid();
            assertActivityToken(preferences.appliedGeneration);
        }
    }
}

function validateState(
    value: unknown,
    binding: ProfileStateBinding
): ProfilePersonalState {
    if (
        !objectRecord(value) ||
        Object.keys(value).some((key) => !stateKeys.includes(key)) ||
        !validViewingState(value) ||
        !validFavoriteSettings(value)
    )
        throw invalid();
    const state = value as ProfilePersonalState;
    try {
        checkProfileSyncPreferences(state.profileSyncPreferences);
        const consent = state.activityReadConsent;
        if (consent !== undefined) {
            if (
                !objectRecord(consent) ||
                Object.keys(consent).some(
                    (key) =>
                        ![
                            'url',
                            'instanceId',
                            'scope',
                            'generation',
                            'mode',
                            'contexts',
                        ].includes(key)
                ) ||
                JSON.stringify([
                    'profile-personal-state',
                    consent.url,
                    consent.instanceId,
                    consent.scope,
                ]) !== binding.key
            )
                throw invalid();
            assertActivityToken(consent.generation);
            if (consent.mode !== undefined && consent.mode !== 'write')
                throw invalid();
            if (consent.contexts !== undefined) {
                if (
                    consent.mode !== 'write' ||
                    !Array.isArray(consent.contexts) ||
                    consent.contexts.length > 1000
                )
                    throw invalid();
                const seen = new Set<string>();
                for (const entry of consent.contexts) {
                    if (
                        !objectRecord(entry) ||
                        Object.keys(entry).some(
                            (key) =>
                                ![
                                    'localId',
                                    'sourceId',
                                    'sourceIncarnation',
                                ].includes(key)
                        )
                    )
                        throw invalid();
                    assertActivityToken(entry.localId);
                    assertActivityToken(entry.sourceId);
                    assertActivityToken(entry.sourceIncarnation);
                    if (seen.has(entry.sourceId)) throw invalid();
                    seen.add(entry.sourceId);
                }
            }
        }
        checkHistoryConsent(state, binding);
        checkShared(state, binding);
    } catch {
        throw invalid();
    }
    return state;
}

export function decodeProfileState(
    value: unknown,
    binding: ProfileStateBinding
): ProfilePersonalState {
    // Only a genuinely absent record starts empty. Malformed/unknown data must not be overwritten.
    if (value === undefined) return emptyState();
    if (
        !objectRecord(value) ||
        value['version'] !== recordVersion ||
        value['binding'] !== binding.key
    )
        throw invalid();
    return validateState(value['data'], binding);
}

export function encodeProfileState(
    data: ProfilePersonalState,
    binding: ProfileStateBinding
) {
    return {
        version: recordVersion,
        binding: binding.key,
        data: validateState(data, binding),
    };
}
