import type { UserData } from '@iptvnator/tv/util';

/** Runtime-only ownership; never stored in the legacy or named records. */
const owners = new WeakMap<UserData, object>();
export function markUserDataOwner(data: UserData, owner: object): UserData {
    owners.set(data, owner);
    return data;
}
export const userDataOwner = (data: UserData): object | undefined =>
    owners.get(data);
