import { computed, signal } from '@angular/core';
import type {
    ProfilesError,
    ProfilesResult,
} from '@iptvnator/services/profiles';
import {
    DEFAULT_PROFILE_ID,
    type PersonalScope,
    type ServerProfile,
    type ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import { mockFn } from './mock-fn';

export const ADULT_ID = '11111111-1111-4111-8111-111111111111';
export const KIDS_ID = '22222222-2222-4222-8222-222222222222';
export const PIN_ID = '33333333-3333-4333-8333-333333333333';

export function syntheticProfile(
    id: string,
    sortOrder: number,
    over: Partial<ServerProfile> = {}
): ServerProfile {
    return {
        id,
        scope: id === DEFAULT_PROFILE_ID ? 'shared' : `profile:${id}`,
        name: `Synthetic ${sortOrder}`,
        colour: '#3b82f6',
        hasPin: false,
        kids: false,
        sortOrder,
        ...over,
    };
}

export const ok = <T>(value: T): ProfilesResult<T> => ({ ok: true, value });
export const fail = (error: ProfilesError): ProfilesResult<never> => ({
    ok: false,
    error,
});

/** A runtime stand-in with the same public surface the UI uses. */
export function fakeRuntime(
    profiles: ServerProfile[] = [
        syntheticProfile(DEFAULT_PROFILE_ID, 0),
        syntheticProfile(ADULT_ID, 1),
        syntheticProfile(KIDS_ID, 2, { kids: true }),
        syntheticProfile(PIN_ID, 3, { hasPin: true }),
    ]
) {
    const list = signal<ServerProfileList | null>({
        enabled: true,
        revision: 1,
        profiles,
    });
    const state = signal<
        'idle' | 'checking' | 'ready' | 'unsupported' | 'offline'
    >('ready');
    const activeId = signal(DEFAULT_PROFILE_ID);
    const client = {
        list: mockFn(),
        setEnabled: mockFn(),
        reorder: mockFn(),
        create: mockFn(),
        update: mockFn(),
        remove: mockFn(),
        unlock: mockFn(),
    };
    const runtime = {
        list,
        state,
        activeId,
        capable: signal(true),
        held: signal(false),
        localPin: signal<'unknown' | 'set' | 'none' | 'unreadable'>('set'),
        readLocalPin: mockFn(async () => undefined),
        scope: signal<PersonalScope>('shared'),
        enabled: computed(() => list()?.enabled ?? false),
        active: computed(
            () =>
                list()?.profiles.find((profile) => profile.id === activeId()) ??
                null
        ),
        refresh: mockFn(async () => undefined),
        idle: mockFn(async () => undefined),
        holdDefault: mockFn(() => undefined),
        useMover: mockFn(),
        recheck: mockFn(async () => undefined),
        select: mockFn((id: string) => {
            activeId.set(id);
            return true;
        }),
        /** Publishes at `moved`, or once `move` resolves when it never calls it. */
        switchTo: mockFn(
            async (
                id: string,
                move: (scope: PersonalScope, moved: () => void) => Promise<void>
            ) => {
                const scope = (list()?.profiles.find((p) => p.id === id)
                    ?.scope ?? 'shared') as PersonalScope;
                let done = false;
                const commit = () => {
                    if (done) return;
                    done = true;
                    runtime.select(id);
                };
                await move(scope, commit);
                commit();
                return true;
            }
        ),
        handleProfileError: mockFn((_code: string, _id?: string) => undefined),
        client: () => client,
    };
    return { runtime, client, list, state, activeId };
}
