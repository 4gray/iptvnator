import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ParentalLockService } from '@iptvnator/services';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
    commitPersonalScope,
    setActivePersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import type { SourceServerRequest } from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PROFILE_ID,
    PROFILES_CAPABILITY,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import {
    ProfilesKidsLock,
    PROFILES_REQUEST,
    ProfilesRuntime,
    readActiveProfileId,
} from '@iptvnator/workspace/runtime/data-access';
import * as runtimeLibrary from '@iptvnator/workspace/runtime/data-access';
import {
    ADULT_ID,
    syntheticProfile,
} from '@iptvnator/workspace/runtime/data-access/testing';

const loadProfileSwitch = jest.fn();
// The subject imports the library after this mock, so it sees the stub
// loader; the spec's own imports above keep the real one.
jest.unstable_mockModule('@iptvnator/workspace/runtime/data-access', () => ({
    ...runtimeLibrary,
    loadProfileSwitch,
}));
const { ProfileChoiceService } = await import('./profile-choice.service');

const SERVER = 'synthetic-server';
const CURRENT = '22222222-2222-4222-8222-222222222222';
const CURRENT_SCOPE: PersonalScope = `profile:${CURRENT}`;

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
}

describe('profile choice with a concurrent kids change', () => {
    const originalElectron = window.electron;

    beforeEach(async () => {
        Reflect.deleteProperty(window, 'electron');
        localStorage.clear();
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify({
                apiUrl: 'https://nas.example/api',
                instanceId: SERVER,
            })
        );
        await prepareSourceConnection();
        loadProfileSwitch.mockReset();
    });

    afterEach(async () => {
        TestBed.resetTestingModule();
        setActivePersonalScope('shared');
        localStorage.clear();
        await prepareSourceConnection();
        window.electron = originalElectron;
    });

    describe.each(['load', 'drain'] as const)('during switch %s', (delay) => {
        it.each(['none', 'unreadable', 'set'] as const)(
            'checks the latest destination with local PIN state %s',
            async (pin) => {
                let profiles = [
                    syntheticProfile(DEFAULT_PROFILE_ID, 0),
                    syntheticProfile(CURRENT, 1),
                    syntheticProfile(ADULT_ID, 2),
                ];
                let revision = 1;
                const forced = signal(false);
                const confirmPin = jest.fn(async () => false);
                TestBed.configureTestingModule({
                    providers: [
                        { provide: MatDialog, useValue: { open: jest.fn() } },
                        {
                            provide: ParentalLockService,
                            useValue: {
                                pinState: async () => pin,
                                hasPin: signal(pin === 'set'),
                                forced,
                                setForced: (value: boolean) =>
                                    forced.set(value),
                                lock: jest.fn(),
                                initialize: async () => undefined,
                                confirmPin,
                            },
                        },
                        {
                            provide: PROFILES_REQUEST,
                            useValue: async (request: SourceServerRequest) => {
                                if (request.operation === 'instance')
                                    return {
                                        status: 200,
                                        body: {
                                            service: 'iptvnator',
                                            apiVersion: 1,
                                            storage: 'server',
                                            instanceId: SERVER,
                                            capabilities: [
                                                'sources-v1',
                                                PROFILES_CAPABILITY,
                                            ],
                                        },
                                    };
                                if (request.operation !== 'profiles-list')
                                    throw new Error(
                                        'Unexpected synthetic request'
                                    );
                                return {
                                    status: 200,
                                    body: { enabled: true, revision, profiles },
                                };
                            },
                        },
                    ],
                });
                const runtime = TestBed.inject(ProfilesRuntime);
                await Promise.resolve();
                await runtime.refresh();
                expect(runtime.select(CURRENT)).toBe(true);
                setActivePersonalScope(CURRENT_SCOPE);
                TestBed.inject(ProfilesKidsLock);
                TestBed.tick();
                const originalOwner = capturePersonalScopeGuard();
                const entered = deferred();
                const resume = deferred();
                const apply = jest.fn(
                    async (
                        scope: PersonalScope,
                        moved: () => boolean | void
                    ) => {
                        if (delay === 'drain' && scope !== CURRENT_SCOPE) {
                            entered.resolve();
                            await resume.promise;
                        }
                        commitPersonalScope(scope, moved);
                    }
                );
                loadProfileSwitch.mockImplementation(async () => {
                    if (delay === 'load') {
                        entered.resolve();
                        await resume.promise;
                    }
                    return { apply };
                });
                const choice = TestBed.inject(ProfileChoiceService).choose(
                    profiles[2]
                );
                await entered.promise;
                profiles = profiles.map((profile) =>
                    profile.id === ADULT_ID
                        ? { ...profile, kids: true }
                        : profile
                );
                revision++;
                await runtime.refresh();
                TestBed.tick();
                expect(runtime.activeId()).toBe(CURRENT);
                resume.resolve();
                const result = await choice;
                TestBed.tick();
                if (pin === 'set') {
                    expect(result).toBe('selected');
                    expect(runtime.activeId()).toBe(ADULT_ID);
                    expect(activePersonalScope()).toBe(`profile:${ADULT_ID}`);
                    expect(forced()).toBe(true);
                } else {
                    expect(result).toBe('unavailable');
                    expect(runtime.activeId()).toBe(CURRENT);
                    expect(activePersonalScope()).toBe(CURRENT_SCOPE);
                    expect(readActiveProfileId(SERVER)).toBe(CURRENT);
                    expect(originalOwner).not.toThrow();
                    expect(forced()).toBe(false);
                    if (delay === 'load') expect(apply).not.toHaveBeenCalled();
                }
                expect(confirmPin).not.toHaveBeenCalled();
            }
        );
    });
});
