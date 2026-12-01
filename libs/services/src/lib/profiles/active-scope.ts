import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';

// The Default's scope, spelled out: a runtime import of the profiles barrel
// would pull its constants into every bundle that reads the scope.
let active: PersonalScope = 'shared';

/** A profile's state has nowhere to live without its sync; it never falls back to the household's document. */
export class ProfileStateUnavailableError extends Error {
    constructor() {
        super('Profile state needs its sync turned on');
    }
}

/** Whose personal state this device reads and writes; `'shared'` until a profile is chosen. */
export const activePersonalScope = (): PersonalScope => active;
export const setActivePersonalScope = (scope: PersonalScope): void => {
    active = scope;
};

/** Check the originating profile again after a queue wait or a lazy runtime load. */
export function requirePersonalScope(scope: PersonalScope): void {
    if (active !== scope) throw new Error('Playlist action profile changed');
}
