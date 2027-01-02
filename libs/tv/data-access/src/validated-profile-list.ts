import type { ServerInstanceInfo } from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PROFILE_ID,
    PROFILE_LIMIT,
    PROFILES_CAPABILITY,
    parseServerProfileList,
    type ServerProfileList,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { LibraryError } from './library-error';

export function verifiedProfileServer(
    info: ServerInstanceInfo,
    hasCredentials: boolean
) {
    if (
        !Array.isArray(info.capabilities) ||
        !info.capabilities.includes(PROFILES_CAPABILITY)
    )
        return undefined;
    if (info.auth === 'token' && !hasCredentials)
        throw new LibraryError(
            'Server access denied. Check the library access token.'
        );
    return info;
}

export function validatedProfileList(value: unknown) {
    const list = parseServerProfileList(value);
    if (
        !list ||
        list.profiles.length > PROFILE_LIMIT ||
        list.profiles.some(
            (profile) =>
                profile.kids &&
                (profile.id === DEFAULT_PROFILE_ID || profile.hasPin)
        )
    )
        throw new LibraryError('Invalid server profile list.');
    return list;
}

export function verifiedUnlockedProfile(
    current: ServerProfileList | undefined,
    revision: number,
    previous: ServerProfile
) {
    const selected = current?.profiles.find((item) => item.id === previous.id);
    if (
        !current?.enabled ||
        current.revision !== revision ||
        !selected ||
        selected.kids ||
        !selected.hasPin ||
        selected.scope !== previous.scope
    )
        throw new LibraryError('Server profiles changed. Choose again.');
    return selected;
}
