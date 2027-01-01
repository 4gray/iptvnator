import { linkedSignal, signal, untracked } from '@angular/core';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';

// The Default's scope, spelled out: a runtime import of the profiles barrel
// would pull its constants into every bundle that reads the scope.
const active = signal<PersonalScope>('shared');
let generation = 0;
/** Read-only epoch for predicates that retire deferred work without throwing. */
export const personalScopeGeneration = (): number => generation;

/** A profile's state has nowhere to live without its sync; it never falls back to the household's document. */
export class ProfileStateUnavailableError extends Error {
    constructor() {
        super('Profile state needs its sync turned on');
    }
}

const refusalListeners = new Set<() => void>();

/** Tells `listener` whenever a profile's state is refused for lack of its sync (the app turns it into a prompt). */
export function onProfileStateRefused(listener: () => void): () => void {
    refusalListeners.add(listener);
    return () => refusalListeners.delete(listener);
}

/** The error to throw when a write has nowhere to go, after telling the listeners. */
export function refuseProfileState(): ProfileStateUnavailableError {
    for (const listener of refusalListeners) {
        try {
            listener();
        } catch {
            // A broken prompt must not turn a refused write into a crash.
        }
    }
    return new ProfileStateUnavailableError();
}

/** Whose personal state this device reads and writes; `'shared'` until a profile is chosen. */
export const activePersonalScope = (): PersonalScope => untracked(active);
/** For effects that must retire a projection when the selected profile changes. */
export const observePersonalScope = (): PersonalScope => active();
export const setActivePersonalScope = (scope: PersonalScope): void => {
    if (scope === activePersonalScope()) return;
    generation++;
    active.set(scope);
};

/** A refused synchronous commit leaves pending owners valid in the original scope. */
export function commitPersonalScope(
    scope: PersonalScope,
    commit?: () => boolean | void
): boolean {
    const previous = activePersonalScope();
    let accepted = false;
    active.set(scope);
    try {
        accepted = commit?.() !== false;
        return accepted;
    } finally {
        if (accepted) {
            if (scope !== previous) generation++;
        } else active.set(previous);
    }
}

export class PersonalScopeChangedError extends Error {
    constructor() {
        super('The profile has changed');
    }
}

/** Reject an outstanding read after any switch, including a return to the original profile. */
export function capturePersonalScopeGuard(): () => void {
    const started = generation;
    return () => {
        if (generation !== started) throw new PersonalScopeChangedError();
    };
}

/** Check the originating profile again after a queue wait or a lazy runtime load. */
export function requirePersonalScope(scope: PersonalScope): void {
    if (activePersonalScope() !== scope)
        throw new Error('Playlist action profile changed');
}

/** A settings summary starts empty each time the selected profile changes. */
export function profileSummarySignal<T>(initial: T) {
    return linkedSignal({ source: active, computation: () => initial });
}

/** Native checkpoints keep their launch owner; manual edits have no launch scope. */
export function requirePlaybackPersonalScope(position: {
    personalScope?: PersonalScope;
}): void {
    if (
        position.personalScope !== undefined &&
        position.personalScope !== activePersonalScope()
    )
        throw new PersonalScopeChangedError();
}
