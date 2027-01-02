import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import {
    DEFAULT_PROFILE_ID,
    type PersonalScope,
    type ServerProfile,
    type ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import type {
    LibrarySettings,
    ProfilePersonalState,
    ResumePrefetchGrant,
    UserData,
} from '@iptvnator/tv/util';
import {
    decodeProfileState,
    profileStateBinding,
} from './profile-personal-state';
import { sameVerifiedSyncConnection } from './server-profile-sync';
import { validatedProfileList } from './validated-profile-list';
import { validResumePrefetchGrant } from './resume-prefetch-grant';
import { takeAuthenticatedPrefetchList } from './prefetch-profile-list';

export interface ResumePrefetchEligibility {
    readonly profileId: string;
    readonly profilesRevision: number;
    readonly scope: PersonalScope;
    readonly instanceId: string;
    readonly consentGeneration: string;
    readonly grantGeneration: string;
    readonly prefetchGeneration: string;
    readonly libraryUrl: string;
    readonly ownerBinding: string;
}

type ConsentState = Pick<
    ProfilePersonalState,
    'profileSyncPreferences' | 'activityReadConsent'
>;

function candidate(
    data: ConsentState,
    profile: ServerProfile,
    revision: number,
    grant: ResumePrefetchGrant
): ResumePrefetchEligibility | undefined {
    const prefs = data?.profileSyncPreferences;
    const consent = data?.activityReadConsent;
    if (
        !prefs ||
        !consent ||
        !validPreferences(prefs) ||
        prefs.appliedGeneration !== grant.grantGeneration ||
        prefs.activity === 'local' ||
        consent.url !== grant.url ||
        consent.instanceId !== grant.instanceId ||
        consent.scope !== profile.scope ||
        !validConsent(consent, prefs.activity)
    )
        return;
    try {
        assertActivityToken(consent.generation);
        return {
            profileId: profile.id,
            profilesRevision: revision,
            scope: profile.scope,
            instanceId: grant.instanceId,
            consentGeneration: consent.generation,
            grantGeneration: grant.grantGeneration,
            prefetchGeneration: grant.generation,
            libraryUrl: grant.url,
            ownerBinding: grant.ownerBinding,
        };
    } catch {
        return undefined;
    }
}

function validPreferences(
    prefs: NonNullable<ConsentState['profileSyncPreferences']>
) {
    return (
        typeof prefs === 'object' &&
        !Array.isArray(prefs) &&
        Object.keys(prefs).every((key) =>
            ['appliedGeneration', 'favorites', 'activity', 'history'].includes(
                key
            )
        ) &&
        (prefs.favorites === undefined ||
            ['local', 'shared'].includes(prefs.favorites)) &&
        (prefs.activity === undefined ||
            ['local', 'server', 'write'].includes(prefs.activity)) &&
        (prefs.history === undefined ||
            ['local', 'server', 'write'].includes(prefs.history))
    );
}

function validConsent(
    consent: NonNullable<ConsentState['activityReadConsent']>,
    mode?: string
) {
    if (
        typeof consent !== 'object' ||
        Array.isArray(consent) ||
        !Object.keys(consent).every((key) =>
            [
                'url',
                'instanceId',
                'scope',
                'generation',
                'mode',
                'contexts',
            ].includes(key)
        ) ||
        !matchesConsentMode(consent.mode, mode)
    )
        return false;
    if (consent.contexts === undefined) return true;
    if (
        consent.mode !== 'write' ||
        !Array.isArray(consent.contexts) ||
        consent.contexts.length > 1000
    )
        return false;
    const seen = new Set<string>();
    try {
        for (const entry of consent.contexts) {
            if (
                !entry ||
                typeof entry !== 'object' ||
                Object.keys(entry).length !== 3 ||
                !Object.keys(entry).every((key) =>
                    ['localId', 'sourceId', 'sourceIncarnation'].includes(key)
                ) ||
                seen.has(entry.sourceId)
            )
                return false;
            assertActivityToken(entry.localId);
            assertActivityToken(entry.sourceId);
            assertActivityToken(entry.sourceIncarnation);
            seen.add(entry.sourceId);
        }
        return true;
    } catch {
        return false;
    }
}

function currentDurableGrant(
    library: LibrarySettings,
    saved?: LibrarySettings
) {
    const active = validResumePrefetchGrant(library);
    const durable = validResumePrefetchGrant(saved);
    return active &&
        durable &&
        sameVerifiedSyncConnection(library, saved) &&
        active.generation === durable.generation &&
        active.grantGeneration === durable.grantGeneration
        ? durable
        : undefined;
}

/** This is metadata only. Caller owns the fresh authenticated list/connection
 * and must retire it on owner/picker change; server separately checks its revision
 * and no-PIN adult at the moment of a preview request. Never selects a profile.
 * No missing record is synthesized and no state or journal is written. */
export async function readResumePrefetchEligibility(
    db: IDBDatabase,
    library: LibrarySettings,
    freshlyAuthenticatedList: ServerProfileList,
    signal: AbortSignal,
    isCurrent: () => boolean
): Promise<readonly ResumePrefetchEligibility[]> {
    const owns = () => !signal.aborted && isCurrent();
    if (!owns() || !validResumePrefetchGrant(library)) return [];
    let list: ServerProfileList;
    try {
        const receipt = takeAuthenticatedPrefetchList(
            freshlyAuthenticatedList,
            library
        );
        if (!receipt) return [];
        list = validatedProfileList(receipt);
    } catch {
        return [];
    }
    if (!list.enabled) return [];
    const profiles = list.profiles.filter((p) => !p.kids && !p.hasPin);
    if (!profiles.length) return [];
    return new Promise((resolve) => {
        const tx = db.transaction('state', 'readonly');
        const store = tx.objectStore('state');
        const output: ResumePrefetchEligibility[] = [];
        const user = store.get('user');
        const cancel = () => {
            try {
                tx.abort();
            } catch {
                /* already settled */
            }
        };
        signal.addEventListener('abort', cancel);
        const finish = (ok: boolean) => {
            signal.removeEventListener('abort', cancel);
            resolve(ok && owns() ? output : []);
        };
        user.onsuccess = () => {
            try {
                if (!owns()) return;
                const record = user.result as
                    { version?: unknown; data?: UserData } | undefined;
                if (
                    record?.version !== 1 ||
                    !record.data ||
                    typeof record.data !== 'object'
                )
                    return;
                const grant = currentDurableGrant(library, record.data.library);
                if (!grant) return;
                for (const profile of profiles) {
                    if (profile.id === DEFAULT_PROFILE_ID) {
                        const entry = candidate(
                            record.data,
                            profile,
                            list.revision,
                            grant
                        );
                        if (entry) output.push(entry);
                        continue;
                    }
                    // Only the fresh unprotected adult metadata projection can read
                    // this key. Do not use readProfileState or fold any journal.
                    const binding = profileStateBinding(library, profile);
                    const row = store.get(binding.key);
                    row.onsuccess = () => {
                        if (!owns() || row.result === undefined) return;
                        try {
                            const state = decodeProfileState(
                                row.result,
                                binding
                            );
                            const entry = candidate(
                                state,
                                profile,
                                list.revision,
                                grant
                            );
                            if (entry) output.push(entry);
                        } catch {
                            /* malformed record is ineligible */
                        }
                    };
                }
            } catch {
                cancel();
            }
        };
        tx.oncomplete = () => finish(true);
        tx.onabort = tx.onerror = () => finish(false);
        if (!owns()) cancel();
    });
}

function matchesConsentMode(
    consent: string | undefined,
    preferred: string | undefined
) {
    return (
        (consent === undefined || consent === 'write') &&
        (preferred !== 'write' || consent === 'write') &&
        (preferred !== 'server' || consent !== 'write')
    );
}
