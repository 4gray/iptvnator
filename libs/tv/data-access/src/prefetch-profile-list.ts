import {
    PROFILES_CAPABILITY,
    type ServerProfile,
    type ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import { ACTIVITY_RESUME_PREFETCH_CAPABILITY } from '@iptvnator/shared/interfaces/activity-sync';
import type { LibrarySettings } from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { libraryCredentialKey } from './cloudflare-access-session';
import { personalSyncCapabilities } from './server-profile-sync-capabilities';

/** Recheck the grant's capabilities before consulting any personal record. */
export function supportsResumePrefetch(capabilities: unknown) {
    return (
        Array.isArray(capabilities) &&
        capabilities.includes(PROFILES_CAPABILITY) &&
        capabilities.includes(ACTIVITY_RESUME_PREFETCH_CAPABILITY) &&
        personalSyncCapabilities(capabilities)
    );
}

type Connection = Pick<
    LibrarySettings,
    'url' | 'instanceId' | 'token' | 'access'
>;
type Verified = { list: ServerProfileList; binding: string };
// Internal, volatile receipt for one exact authenticated discovery response.
// This is not authorization for the server request, which rechecks the current list.
const receipts = new WeakMap<ServerProfileList, Verified>();
const binding = (connection: Connection) =>
    JSON.stringify([
        backendUrl(connection.url),
        connection.instanceId,
        libraryCredentialKey(connection),
    ]);

export function rememberAuthenticatedPrefetchList(
    list: ServerProfileList,
    connection: Connection
) {
    // A copy prevents accidental mutation by the picker from altering eligibility.
    receipts.set(list, {
        list: {
            ...list,
            profiles: list.profiles.map((profile) => ({ ...profile })),
        },
        binding: binding(connection),
    });
    return list;
}

export function takeAuthenticatedPrefetchList(
    list: ServerProfileList,
    connection: Connection
) {
    const receipt = receipts.get(list);
    receipts.delete(list);
    return receipt?.binding === binding(connection) &&
        JSON.stringify(list) === JSON.stringify(receipt.list)
        ? receipt.list
        : undefined;
}

/** Observed only on the normal fresh unprotected profile selection path. It is not a grant. */
const selections = new WeakMap<ServerProfile, number>();
export function rememberPrefetchSelection(
    profile: ServerProfile,
    list: ServerProfileList
) {
    // Selection must still advertise every capability required at discovery.
    const receipt = receipts.get(list);
    if (receipt) selections.set(profile, receipt.list.revision);
    return profile;
}
export function takePrefetchSelection(profile: ServerProfile) {
    const revision = selections.get(profile);
    selections.delete(profile);
    return !profile.hasPin && !profile.kids && revision !== undefined
        ? { id: profile.id, revision }
        : undefined;
}
