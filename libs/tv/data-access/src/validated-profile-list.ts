import {
    DEFAULT_PROFILE_ID,
    PROFILE_LIMIT,
    parseServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import { LibraryError } from './library-error';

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
