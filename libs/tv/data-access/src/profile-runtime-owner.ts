import type { UserData } from '@iptvnator/tv/util';
import {
    DEFAULT_PERSONAL_SCOPE,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';

/** Runtime-only verified ownership and scope; neither is persisted in Default data. */
const owners = new WeakMap<UserData, { owner: object; scope: PersonalScope }>();
export function markUserDataOwner(
    data: UserData,
    owner: object,
    scope: PersonalScope = DEFAULT_PERSONAL_SCOPE
): UserData {
    owners.set(data, { owner, scope });
    return data;
}
export const userDataOwner = (data: UserData): object | undefined =>
    owners.get(data)?.owner;
export const userDataScope = (data: UserData): PersonalScope =>
    owners.get(data)?.scope ?? DEFAULT_PERSONAL_SCOPE;

/** Internal favorite reducers may chain before the repository republishes a projection. */
export function retainUserDataScope(
    previous: UserData,
    next: UserData
): UserData {
    const owner = owners.get(previous);
    if (owner) owners.set(next, owner);
    return next;
}
