import type {
    ServerProfile,
    ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import type { LibrarySettings } from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { libraryCredentialKey } from './cloudflare-access-session';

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
    revision: number
) {
    selections.set(profile, revision);
    return profile;
}
export function takePrefetchSelection(profile: ServerProfile) {
    const revision = selections.get(profile);
    selections.delete(profile);
    return !profile.hasPin && !profile.kids && revision !== undefined
        ? { id: profile.id, revision }
        : undefined;
}
