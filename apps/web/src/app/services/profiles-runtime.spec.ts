import { EnvironmentInjector, WritableSignal, signal } from '@angular/core';
import { ParentalLockService } from '@iptvnator/services';
import { TestBed } from '@angular/core/testing';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import type {
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PROFILE_ID,
    PROFILES_CAPABILITY,
    type PersonalScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import {
    activeProfileKey,
    readActiveProfileId,
    writeActiveProfileId,
} from './profiles-preferences';
import { PROFILES_REQUEST } from './profiles-request.token';
import {
    PROFILES_POLL_MS,
    PROFILES_REPROBE_MS,
    ProfilesRuntime,
} from './profiles-runtime';
import { loadProfilesRuntime } from './profiles-runtime.providers';

const NAS = 'synthetic-nas';
const ADULT = '11111111-1111-4111-8111-111111111111';
const STALE = '33333333-3333-4333-8333-333333333333';

function profile(id: string, sortOrder: number): ServerProfile {
    return {
        id,
        scope: id === DEFAULT_PROFILE_ID ? 'shared' : `profile:${id}`,
        name: `Synthetic ${sortOrder}`,
        colour: '#336699',
        hasPin: false,
        kids: false,
        sortOrder,
    };
}

/** A synthetic server: `/v1/instance` and `GET /v1/profiles` with ETags. */
function fakeServer() {
    const server = {
        instanceId: NAS,
        capabilities: ['sources-v1', PROFILES_CAPABILITY],
        enabled: true,
        revision: 1,
        profiles: [profile(DEFAULT_PROFILE_ID, 0), profile(ADULT, 1)],
        offline: false,
        listStatus: 200,
    };
    const request = jest.fn(
        async (input: SourceServerRequest): Promise<SourceServerResponse> => {
            if (server.offline) throw new Error('SOURCE_SYNC.OFFLINE');
            if (input.operation === 'instance')
                return {
                    status: 200,
                    body: {
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        instanceId: server.instanceId,
                        capabilities: server.capabilities,
                    },
                };
            if (input.operation !== 'profiles-list')
                throw new Error('Unexpected synthetic request');
            if (server.listStatus !== 200)
                return { status: server.listStatus, body: { code: 'x' } };
            if (input.revision === String(server.revision))
                return { status: 304 };
            return {
                status: 200,
                body: {
                    enabled: server.enabled,
                    revision: server.revision,
                    profiles: server.profiles,
                },
            };
        }
    );
    const calls = (operation: SourceServerRequest['operation']) =>
        request.mock.calls.filter(([input]) => input.operation === operation);
    return { server, request, calls };
}

async function connect(instanceId = NAS): Promise<void> {
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({ apiUrl: 'https://nas.example/api', instanceId })
    );
    await prepareSourceConnection();
}

describe('ProfilesRuntime', () => {
    const originalElectron = window.electron;
    let fake: ReturnType<typeof fakeServer>;
    let pinState: jest.Mock;
    let hasPin: WritableSignal<boolean>;

    async function start(): Promise<ProfilesRuntime> {
        TestBed.configureTestingModule({
            providers: [
                { provide: PROFILES_REQUEST, useValue: fake.request },
                {
                    provide: ParentalLockService,
                    useValue: { setForced: jest.fn(), pinState, hasPin },
                },
            ],
        });
        const runtime = TestBed.inject(ProfilesRuntime);
        // Let the constructor's queued refresh start, then join it.
        await Promise.resolve();
        await runtime.refresh();
        return runtime;
    }

    beforeEach(async () => {
        jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
        Reflect.deleteProperty(window, 'electron');
        localStorage.clear();
        fake = fakeServer();
        pinState = jest.fn(async () => 'set');
        hasPin = signal(false);
        await connect();
    });

    afterEach(async () => {
        TestBed.resetTestingModule();
        setActivePersonalScope('shared');
        jest.clearAllTimers();
        jest.useRealTimers();
        Reflect.deleteProperty(document, 'hidden');
        localStorage.clear();
        await prepareSourceConnection();
        window.electron = originalElectron;
    });

    it('lazy-loads the root runtime', async () => {
        const runtime = await start();
        await expect(
            loadProfilesRuntime(TestBed.inject(EnvironmentInjector))
        ).resolves.toBe(runtime);
    });

    it('loads the list from a capable server with Default active', async () => {
        const runtime = await start();
        expect(runtime.capable()).toBe(true);
        expect(runtime.state()).toBe('ready');
        expect(runtime.enabled()).toBe(true);
        expect(runtime.list()?.profiles.map((p) => p.id)).toEqual([
            DEFAULT_PROFILE_ID,
            ADULT,
        ]);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(runtime.active()?.id).toBe(DEFAULT_PROFILE_ID);
    });

    it('stays off a server without the capability and never lists', async () => {
        fake.server.capabilities = ['sources-v1'];
        const runtime = await start();
        expect(runtime.capable()).toBe(false);
        expect(runtime.state()).toBe('unsupported');
        expect(fake.calls('profiles-list')).toHaveLength(0);
        await runtime.refresh();
        expect(fake.calls('instance')).toHaveLength(1);
    });

    it('asks an unsupported instance again after a while', async () => {
        fake.server.capabilities = ['sources-v1'];
        const runtime = await start();
        expect(runtime.state()).toBe('unsupported');
        fake.server.capabilities = ['sources-v1', PROFILES_CAPABILITY];
        await jest.advanceTimersByTimeAsync(PROFILES_POLL_MS);
        expect(runtime.capable()).toBe(false);
        expect(fake.calls('instance')).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(PROFILES_REPROBE_MS);
        expect(fake.calls('instance')).toHaveLength(2);
        expect(runtime.capable()).toBe(true);
        expect(runtime.state()).toBe('ready');
    });

    it('lets a running refresh finish without joining it', async () => {
        const runtime = await start();
        let finished = false;
        const running = runtime.refresh().then(() => (finished = true));
        await runtime.idle();
        expect(finished).toBe(true);
        await running;
    });

    it('does not trust a probe answered by another instance', async () => {
        fake.server.instanceId = 'synthetic-replacement';
        const runtime = await start();
        expect(runtime.capable()).toBe(false);
        expect(runtime.state()).toBe('offline');
        expect(fake.calls('profiles-list')).toHaveLength(0);
        fake.server.instanceId = NAS;
        await runtime.refresh();
        expect(runtime.capable()).toBe(true);
    });

    it('revalidates with the last revision and keeps the list on 304', async () => {
        const runtime = await start();
        const first = runtime.list();
        await runtime.refresh();
        expect(fake.calls('profiles-list').at(-1)?.[0].revision).toBe('1');
        expect(runtime.list()).toBe(first);
        fake.server.revision = 2;
        fake.server.profiles = [profile(DEFAULT_PROFILE_ID, 0)];
        await runtime.refresh();
        expect(runtime.list()?.revision).toBe(2);
        expect(runtime.list()?.profiles).toHaveLength(1);
    });

    it('restores the stored active profile', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.activeId()).toBe(ADULT);
        expect(runtime.active()?.id).toBe(ADULT);
    });

    it('names the personal scope of the active profile', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.activeId()).toBe(ADULT);
        expect(runtime.scope()).toBe(`profile:${ADULT}`);
        expect(runtime.select(DEFAULT_PROFILE_ID)).toBe(true);
        expect(runtime.scope()).toBe('shared');
    });

    it('exposes whether start-up holds Default', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.held()).toBe(false);
        runtime.holdDefault();
        expect(runtime.held()).toBe(true);
        expect(runtime.select(ADULT)).toBe(true);
        expect(runtime.held()).toBe(false);
    });

    it('falls back to Default and forgets a stale stored profile', async () => {
        writeActiveProfileId(NAS, STALE);
        const runtime = await start();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBeNull();
    });

    it.each([false, true])(
        'publishes a re-enabled remembered profile only when its scope commits, removed=%s',
        async (removed) => {
            writeActiveProfileId(NAS, ADULT);
            fake.server.enabled = false;
            const runtime = await start();
            let commit!: () => boolean | void;
            let finish!: () => void;
            const mover = jest.fn(
                async (_scope: PersonalScope, moved?: () => boolean | void) => {
                    commit = moved!;
                    await new Promise<void>((resolve) => {
                        finish = resolve;
                    });
                }
            );
            runtime.useMover(mover);
            fake.server.enabled = true;
            fake.server.revision = 2;
            await runtime.refresh();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(mover).toHaveBeenCalledWith(
                `profile:${ADULT}`,
                expect.any(Function)
            );
            if (removed) {
                fake.server.profiles = [profile(DEFAULT_PROFILE_ID, 0)];
                fake.server.revision = 3;
                await runtime.refresh();
            }
            setActivePersonalScope(`profile:${ADULT}`);
            expect(commit()).toBe(!removed);
            expect(runtime.activeId()).toBe(
                removed ? DEFAULT_PROFILE_ID : ADULT
            );
            finish();
            await Promise.resolve();
        }
    );

    it('shows Default while profiles are off but keeps the stored id', async () => {
        writeActiveProfileId(NAS, ADULT);
        fake.server.enabled = false;
        const runtime = await start();
        expect(runtime.enabled()).toBe(false);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
        fake.server.enabled = true;
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(ADULT);
    });

    it('selects only a listed profile while profiles are on', async () => {
        const runtime = await start();
        expect(runtime.select(STALE)).toBe(false);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(runtime.select(ADULT)).toBe(true);
        expect(runtime.activeId()).toBe(ADULT);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
    });

    describe('switchTo', () => {
        const ADULT_SCOPE = `profile:${ADULT}` as const;

        /** A `move` that stays pending until released; it can announce the scope change. */
        function deferredMove() {
            let release!: () => void;
            let reject!: (error: Error) => void;
            let announce: (() => void) | undefined;
            const move = jest.fn((scope: string, moved: () => void) => {
                announce = moved;
                if (scope === ADULT_SCOPE) {
                    return new Promise<void>((resolve, fail) => {
                        release = resolve;
                        reject = fail;
                    });
                }
                return Promise.resolve();
            });
            return {
                move,
                release: () => release(),
                fail: (error: Error) => reject(error),
                moved: () => announce?.(),
            };
        }

        afterEach(() => setActivePersonalScope('shared'));

        it('keeps the old profile shown and active until the move resolves', async () => {
            const runtime = await start();
            const gap = deferredMove();
            const switching = runtime.switchTo(ADULT, gap.move);
            await Promise.resolve();
            expect(gap.move).toHaveBeenCalledWith(
                ADULT_SCOPE,
                expect.any(Function)
            );
            // What the UI shows, and where a write goes, still match.
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(runtime.active()?.id).toBe(DEFAULT_PROFILE_ID);
            expect(runtime.scope()).toBe('shared');
            expect(readActiveProfileId(NAS)).toBeNull();
            setActivePersonalScope(ADULT_SCOPE);
            gap.release();
            await expect(switching).resolves.toBe(true);
            expect(runtime.activeId()).toBe(ADULT);
            expect(runtime.active()?.id).toBe(ADULT);
            expect(runtime.scope()).toBe(ADULT_SCOPE);
            expect(readActiveProfileId(NAS)).toBe(ADULT);
        });

        it('publishes the profile at `moved`, before the move has finished re-listing', async () => {
            const runtime = await start();
            const gap = deferredMove();
            const switching = runtime.switchTo(ADULT, gap.move);
            await Promise.resolve();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            setActivePersonalScope(ADULT_SCOPE);
            gap.moved();
            expect(runtime.activeId()).toBe(ADULT);
            expect(runtime.scope()).toBe(ADULT_SCOPE);
            gap.release();
            await expect(switching).resolves.toBe(true);
        });

        it('leaves the old profile active and the choice unsaved when the move fails', async () => {
            writeActiveProfileId(NAS, DEFAULT_PROFILE_ID);
            const runtime = await start();
            const gap = deferredMove();
            const switching = runtime.switchTo(ADULT, gap.move);
            await Promise.resolve();
            gap.fail(new Error('synthetic'));
            await expect(switching).resolves.toBe(false);
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(runtime.scope()).toBe('shared');
            expect(readActiveProfileId(NAS)).toBe(DEFAULT_PROFILE_ID);
            // The device is put back on the scope the old profile uses.
            expect(gap.move).toHaveBeenLastCalledWith(
                'shared',
                expect.any(Function)
            );
        });

        it('tells the move when it refuses the destination, so the scope goes back', async () => {
            const runtime = await start();
            const gap = deferredMove();
            const switching = runtime.switchTo(ADULT, gap.move);
            await Promise.resolve();
            // Something else changed the active profile during the drain.
            runtime.holdDefault();
            expect(gap.moved()).toBe(false);
            gap.release();
            await expect(switching).resolves.toBe(false);
        });

        it('does not switch to a profile that is not listed', async () => {
            const runtime = await start();
            const move = jest.fn(async () => undefined);
            await expect(runtime.switchTo(STALE, move)).resolves.toBe(false);
            expect(move).not.toHaveBeenCalled();
        });

        it('drops the choice when the start-up guard falls back to Default during the move', async () => {
            const runtime = await start();
            const gap = deferredMove();
            const switching = runtime.switchTo(ADULT, gap.move);
            await Promise.resolve();
            runtime.holdDefault();
            setActivePersonalScope(ADULT_SCOPE);
            gap.release();
            await expect(switching).resolves.toBe(false);
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(readActiveProfileId(NAS)).toBeNull();
        });

        it('publishes after the move when it never announced the scope change', async () => {
            const runtime = await start();
            // Already on the scope: the switch has nothing to move.
            await expect(
                runtime.switchTo(DEFAULT_PROFILE_ID, async () => undefined)
            ).resolves.toBe(true);
            expect(readActiveProfileId(NAS)).toBe(DEFAULT_PROFILE_ID);
        });

        it('shows Default only with its scope when a restored profile gains a PIN', async () => {
            writeActiveProfileId(NAS, ADULT);
            const runtime = await start();
            expect(runtime.activeId()).toBe(ADULT);
            setActivePersonalScope(ADULT_SCOPE);
            let release!: () => void;
            const mover = jest.fn(
                (scope: PersonalScope, moved: () => void) =>
                    new Promise<void>(
                        (resolve) =>
                            (release = () => {
                                setActivePersonalScope(scope);
                                moved();
                                resolve();
                            })
                    )
            );
            runtime.useMover(mover);
            fake.server.profiles = [
                profile(DEFAULT_PROFILE_ID, 0),
                { ...profile(ADULT, 1), hasPin: true },
            ];
            fake.server.revision = 2;
            await runtime.refresh();
            expect(mover).toHaveBeenCalledWith('shared', expect.any(Function));
            // Draining: the profile still shown is the one writes reach.
            expect(runtime.activeId()).toBe(ADULT);
            await runtime.refresh();
            expect(runtime.activeId()).toBe(ADULT);
            expect(mover).toHaveBeenCalledTimes(1);
            release();
            await Promise.resolve();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(runtime.scope()).toBe('shared');
        });

        it('does not publish a profile whose scope the device never reached', async () => {
            const runtime = await start();
            // The move resolved but a newer switch kept the device on Default.
            await expect(
                runtime.switchTo(ADULT, async () => undefined)
            ).resolves.toBe(false);
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        });
    });

    it('selects only Default while profiles are off', async () => {
        fake.server.enabled = false;
        const runtime = await start();
        expect(runtime.select(ADULT)).toBe(false);
        expect(runtime.select(DEFAULT_PROFILE_ID)).toBe(true);
        expect(readActiveProfileId(NAS)).toBe(DEFAULT_PROFILE_ID);
    });

    it('selects nothing before a list has loaded', async () => {
        fake.server.offline = true;
        const runtime = await start();
        expect(runtime.select(DEFAULT_PROFILE_ID)).toBe(false);
    });

    it('falls back to Default when a profile goes missing', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        fake.server.revision = 2;
        fake.server.profiles = [profile(DEFAULT_PROFILE_ID, 0)];
        runtime.handleProfileError('profile_missing');
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBeNull();
        await runtime.refresh();
        expect(runtime.list()?.profiles).toHaveLength(1);
    });

    it('ignores a poll asked before a deletion and does not restore the profile', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.activeId()).toBe(ADULT);
        const original = fake.request.getMockImplementation()!;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        fake.server.revision = 2;
        fake.request.mockImplementationOnce(async (input) => {
            const stale = await original(input);
            await gate;
            return stale;
        });
        const poll = runtime.refresh();
        await jest.advanceTimersByTimeAsync(0);
        fake.server.revision = 3;
        fake.server.profiles = [profile(DEFAULT_PROFILE_ID, 0)];
        runtime.handleProfileError('profile_missing', ADULT);
        release();
        await poll;
        expect(runtime.list()?.profiles).toHaveLength(1);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
    });

    it("keeps this device's choice when another profile goes missing", async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        runtime.handleProfileError('profile_missing', STALE);
        expect(runtime.activeId()).toBe(ADULT);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
        runtime.handleProfileError('profile_missing', ADULT);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBeNull();
    });

    it('applies a choice for the session when storage is blocked', async () => {
        const runtime = await start();
        const blocked = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('Synthetic blocked storage');
            });
        try {
            expect(runtime.select(ADULT)).toBe(true);
            expect(runtime.activeId()).toBe(ADULT);
        } finally {
            blocked.mockRestore();
        }
    });

    it('keeps a session choice across a refresh when storage is blocked', async () => {
        const runtime = await start();
        const blocked = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('Synthetic blocked storage');
            });
        try {
            runtime.select(ADULT);
            fake.server.revision = 2;
            await runtime.refresh();
            expect(runtime.activeId()).toBe(ADULT);
        } finally {
            blocked.mockRestore();
        }
    });

    it('stays on Default after start-up gave up, and keeps the saved choice', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        runtime.holdDefault();
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
        runtime.select(ADULT);
        expect(runtime.activeId()).toBe(ADULT);
    });

    it('does not trust an instance answer that fails verification', async () => {
        fake.server.capabilities = [];
        const runtime = await start();
        expect(runtime.capable()).toBe(false);
    });

    it('never restores a saved PIN profile without its PIN', async () => {
        fake.server.profiles = [
            profile(DEFAULT_PROFILE_ID, 0),
            { ...profile(ADULT, 1), hasPin: true },
        ];
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
        runtime.select(ADULT);
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(ADULT);
    });

    describe('a saved kids profile on a device without a parental PIN', () => {
        const withKids = () => {
            fake.server.profiles = [
                profile(DEFAULT_PROFILE_ID, 0),
                { ...profile(ADULT, 1), kids: true },
            ];
            writeActiveProfileId(NAS, ADULT);
        };

        it('is not restored, and stays saved', async () => {
            withKids();
            pinState.mockResolvedValue('none');
            const runtime = await start();
            expect(runtime.localPin()).toBe('none');
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(readActiveProfileId(NAS)).toBe(ADULT);
        });

        it('counts an unreadable PIN as none', async () => {
            withKids();
            pinState.mockResolvedValue('unreadable');
            const runtime = await start();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        });

        it('is restored when the device has a PIN', async () => {
            withKids();
            const runtime = await start();
            expect(runtime.activeId()).toBe(ADULT);
        });

        it('is dropped when a restored profile became kids and there is no PIN', async () => {
            pinState.mockResolvedValue('none');
            writeActiveProfileId(NAS, ADULT);
            const runtime = await start();
            expect(runtime.activeId()).toBe(ADULT);
            fake.server.profiles = [
                profile(DEFAULT_PROFILE_ID, 0),
                { ...profile(ADULT, 1), kids: true },
            ];
            fake.server.revision = 2;
            await runtime.refresh();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        });
    });

    it.each(['none', 'unreadable', 'set'])(
        'rechecks the local PIN when a selected adult becomes kids: %s',
        async (pin) => {
            pinState.mockResolvedValue(pin);
            const runtime = await start();
            expect(runtime.select(ADULT)).toBe(true);
            const adultScope: PersonalScope = `profile:${ADULT}`;
            setActivePersonalScope(adultScope);
            let commit!: () => void;
            const mover = jest.fn(
                (scope: PersonalScope, moved: () => void) =>
                    new Promise<void>((resolve) => {
                        commit = () => {
                            setActivePersonalScope(scope);
                            moved();
                            resolve();
                        };
                    })
            );
            runtime.useMover(mover);
            fake.server.profiles = [
                profile(DEFAULT_PROFILE_ID, 0),
                { ...profile(ADULT, 1), kids: true },
            ];
            fake.server.revision++;
            await runtime.refresh();
            if (pin === 'set') {
                expect(mover).not.toHaveBeenCalled();
                expect(runtime.activeId()).toBe(ADULT);
                return;
            }
            expect(mover).toHaveBeenCalledWith('shared', expect.any(Function));
            // Publish Default only when its personal data scope is ready.
            expect(runtime.activeId()).toBe(ADULT);
            commit();
            await Promise.resolve();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(runtime.scope()).toBe('shared');
            await runtime.refresh();
            expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
            expect(mover).toHaveBeenCalledTimes(1);
        }
    );

    it('keeps a profile made kids once a PIN is set up on this device', async () => {
        pinState.mockResolvedValue('none');
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.localPin()).toBe('none');
        // Settings sets up the PIN for the profile it is turning into kids.
        hasPin.set(true);
        TestBed.tick();
        expect(runtime.localPin()).toBe('set');
        fake.server.profiles = [
            profile(DEFAULT_PROFILE_ID, 0),
            { ...profile(ADULT, 1), kids: true },
        ];
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(ADULT);
    });

    it('asks the PIN of a restored profile that gained one after launch', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        expect(runtime.activeId()).toBe(ADULT);
        fake.server.profiles = [
            profile(DEFAULT_PROFILE_ID, 0),
            { ...profile(ADULT, 1), hasPin: true },
        ];
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
    });

    it('falls back to Default when profiles were turned off elsewhere', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        runtime.handleProfileError('profiles_disabled');
        expect(runtime.enabled()).toBe(false);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        expect(readActiveProfileId(NAS)).toBe(ADULT);
    });

    it('ignores unrelated error codes', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        runtime.handleProfileError('wrong_pin');
        expect(runtime.activeId()).toBe(ADULT);
    });

    it('probes the instance again on retry after a failure', async () => {
        const runtime = await start();
        expect(fake.calls('instance')).toHaveLength(1);
        fake.server.listStatus = 503;
        await runtime.refresh();
        expect(runtime.state()).toBe('offline');
        fake.server.listStatus = 200;
        await runtime.refresh();
        expect(fake.calls('instance')).toHaveLength(2);
        expect(runtime.state()).toBe('ready');
    });

    it('recheck probes the instance again', async () => {
        const runtime = await start();
        await runtime.recheck();
        expect(fake.calls('instance')).toHaveLength(2);
    });

    it('recheck does not join a refresh that started without an identity check', async () => {
        const runtime = await start();
        const probes = fake.calls('instance').length;
        const poll = runtime.refresh();
        await Promise.all([poll, runtime.recheck()]);
        expect(fake.calls('instance')).toHaveLength(probes + 1);
    });

    it('keeps the last list while offline or refused', async () => {
        const runtime = await start();
        const list = runtime.list();
        fake.server.offline = true;
        await runtime.refresh();
        expect(runtime.state()).toBe('offline');
        expect(runtime.list()).toBe(list);
        fake.server.offline = false;
        fake.server.listStatus = 403;
        await runtime.refresh();
        expect(runtime.state()).toBe('offline');
        expect(runtime.list()).toBe(list);
        fake.server.listStatus = 200;
        await runtime.refresh();
        expect(runtime.state()).toBe('ready');
    });

    it('re-probes after a failed probe', async () => {
        fake.server.offline = true;
        const runtime = await start();
        expect(runtime.state()).toBe('offline');
        fake.server.offline = false;
        await runtime.refresh();
        expect(runtime.capable()).toBe(true);
        expect(runtime.state()).toBe('ready');
    });

    it('shares one refresh between concurrent callers', async () => {
        const runtime = await start();
        const before = fake.request.mock.calls.length;
        const first = runtime.refresh();
        expect(runtime.refresh()).toBe(first);
        await first;
        expect(fake.request.mock.calls.length).toBe(before + 1);
    });

    it('polls every 30 seconds only while the page is visible', async () => {
        await start();
        const lists = () => fake.calls('profiles-list').length;
        const before = lists();
        await jest.advanceTimersByTimeAsync(PROFILES_POLL_MS - 1);
        expect(lists()).toBe(before);
        await jest.advanceTimersByTimeAsync(1);
        expect(lists()).toBe(before + 1);
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => true,
        });
        await jest.advanceTimersByTimeAsync(PROFILES_POLL_MS * 3);
        expect(lists()).toBe(before + 1);
    });

    it('does not poll a server without the capability', async () => {
        fake.server.capabilities = ['sources-v1'];
        await start();
        await jest.advanceTimersByTimeAsync(PROFILES_POLL_MS * 3);
        expect(fake.request).toHaveBeenCalledTimes(1);
    });

    it('refreshes when the window regains focus or the page is shown', async () => {
        const runtime = await start();
        const before = fake.calls('profiles-list').length;
        window.dispatchEvent(new Event('focus'));
        await runtime.refresh();
        document.dispatchEvent(new Event('visibilitychange'));
        await runtime.refresh();
        expect(fake.calls('profiles-list').length).toBe(before + 2);
    });

    it('resets when the server connection goes away or changes', async () => {
        writeActiveProfileId(NAS, ADULT);
        const runtime = await start();
        localStorage.removeItem('iptvnator:source-server');
        await prepareSourceConnection();
        await runtime.refresh();
        expect(runtime.state()).toBe('idle');
        expect(runtime.list()).toBeNull();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
        fake.server.instanceId = 'synthetic-other';
        await connect('synthetic-other');
        await runtime.refresh();
        expect(runtime.capable()).toBe(true);
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
    });

    it("keeps this tab's choice when another tab picks a profile", async () => {
        const runtime = await start();
        runtime.select(DEFAULT_PROFILE_ID);
        writeActiveProfileId(NAS, ADULT);
        window.dispatchEvent(
            new StorageEvent('storage', { key: activeProfileKey(NAS) })
        );
        fake.server.revision = 2;
        await runtime.refresh();
        expect(runtime.activeId()).toBe(DEFAULT_PROFILE_ID);
    });

    it('removes its listeners and timer when destroyed', async () => {
        await start();
        const before = fake.request.mock.calls.length;
        TestBed.resetTestingModule();
        window.dispatchEvent(new Event('focus'));
        await jest.advanceTimersByTimeAsync(PROFILES_POLL_MS * 2);
        expect(fake.request.mock.calls.length).toBe(before);
    });
});
