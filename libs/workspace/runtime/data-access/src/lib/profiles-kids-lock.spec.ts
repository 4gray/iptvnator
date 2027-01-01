import { TestBed } from '@angular/core/testing';
import { ParentalLockService } from '@iptvnator/services';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    ADULT_ID,
    fakeRuntime,
    KIDS_ID,
    syntheticProfile,
} from './test-stubs/profiles.stub';
import { ProfilesKidsLock } from './profiles-kids-lock';
import { readKidsLast, writeKidsLast } from './profiles-preferences';
import { ProfilesRuntime } from './profiles-runtime';

const NAS = 'synthetic-nas';

async function setup(connected = true) {
    localStorage.clear();
    if (connected)
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify({
                apiUrl: 'https://nas.example/api',
                instanceId: NAS,
            })
        );
    await prepareSourceConnection();
    const fake = fakeRuntime();
    const setForced = jest.fn();
    const lock = jest.fn();
    TestBed.configureTestingModule({
        providers: [
            { provide: ProfilesRuntime, useValue: fake.runtime },
            { provide: ParentalLockService, useValue: { setForced, lock } },
        ],
    });
    TestBed.inject(ProfilesKidsLock);
    const settle = () => TestBed.tick();
    return { fake, setForced, lock, settle };
}

describe('ProfilesKidsLock', () => {
    afterEach(async () => {
        localStorage.clear();
        await prepareSourceConnection();
    });

    it('forces the lock while a kids profile is active and remembers it for the next start', async () => {
        const { fake, setForced, settle } = await setup();
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
        expect(readKidsLast(NAS)).toBe(false);

        fake.activeId.set(KIDS_ID);
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
        expect(readKidsLast(NAS)).toBe(true);

        fake.activeId.set(ADULT_ID);
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
        expect(readKidsLast(NAS)).toBe(false);
    });

    it('locks the session again when one kids profile gives way to another', async () => {
        const { fake, lock, settle } = await setup();
        const SECOND = '44444444-4444-4444-8444-444444444444';
        fake.list.update(
            (list) =>
                list && {
                    ...list,
                    profiles: [
                        ...list.profiles,
                        syntheticProfile(SECOND, 4, { kids: true }),
                    ],
                }
        );
        fake.activeId.set(KIDS_ID);
        settle();
        expect(lock).not.toHaveBeenCalled();
        fake.activeId.set(SECOND);
        settle();
        expect(lock).toHaveBeenCalledTimes(1);
        // Staying on the same kids profile asks for nothing more.
        fake.list.update((list) => list && { ...list });
        settle();
        expect(lock).toHaveBeenCalledTimes(1);
    });

    it('keeps the lock forced until the runtime answers when the last profile was kids', async () => {
        const { fake, setForced, settle } = await setup();
        writeKidsLast(NAS, true);
        fake.state.set('checking');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);

        fake.state.set('offline');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
        expect(readKidsLast(NAS)).toBe(true);

        // The answer: Default is active.
        fake.state.set('ready');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
        expect(readKidsLast(NAS)).toBe(false);
    });

    it('keeps the lock forced when start-up held Default after a slow answer', async () => {
        const { fake, setForced, settle } = await setup();
        writeKidsLast(NAS, true);
        fake.runtime.held.set(true);
        fake.state.set('ready');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
        expect(readKidsLast(NAS)).toBe(true);

        // A choice in the picker or the switcher ends the hold.
        fake.runtime.held.set(false);
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
    });

    it('does not force the lock from the remembered flag when this device has no PIN', async () => {
        const { fake, setForced, settle } = await setup();
        writeKidsLast(NAS, true);
        fake.runtime.localPin.set('unknown');
        fake.state.set('offline');
        settle();
        // Not knowing yet: stay locked.
        expect(setForced).toHaveBeenLastCalledWith(true);
        fake.runtime.localPin.set('none');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
        // A failed read is not an absent PIN: the lock stays on.
        fake.runtime.localPin.set('unreadable');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
        // With a PIN the remembered lock holds again.
        fake.runtime.localPin.set('set');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
    });

    it('keeps the remembered lock when Default follows an unreadable PIN', async () => {
        const { fake, setForced, settle } = await setup();
        writeKidsLast(NAS, true);
        // The runtime refused the kids profile because the PIN could not be
        // read, and answered with Default: that is not a choice to leave.
        fake.runtime.localPin.set('unreadable');
        fake.state.set('ready');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(true);
        expect(readKidsLast(NAS)).toBe(true);
    });

    it('lets a server without profiles forget the flag', async () => {
        const { fake, setForced, settle } = await setup();
        writeKidsLast(NAS, true);
        fake.state.set('unsupported');
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
        expect(readKidsLast(NAS)).toBe(false);
    });

    it('does not force anything without a connected server', async () => {
        const { setForced, settle } = await setup(false);
        settle();
        expect(setForced).toHaveBeenLastCalledWith(false);
    });

    it('locks again when a kids profile follows a held Default the parent unlocked', async () => {
        const { fake, lock, settle } = await setup();
        writeKidsLast(NAS, true);
        // Start-up held Default: the remembered flag keeps the lock forced,
        // and the parent unlocks this session.
        fake.runtime.held.set(true);
        settle();
        expect(lock).not.toHaveBeenCalled();
        // The list arrives and the parent picks the kids profile.
        fake.runtime.held.set(false);
        fake.activeId.set(KIDS_ID);
        settle();
        expect(lock).toHaveBeenCalledTimes(1);
    });

    it('keeps the remembered flag while the saved profile is a kids profile from another tab', async () => {
        const { fake, settle } = await setup();
        settle();
        // Another tab chose the kids profile: it saved the choice and the flag.
        localStorage.setItem(
            `iptvnator-server:${NAS}:active-profile-v1`,
            KIDS_ID
        );
        writeKidsLast(NAS, true);
        // This tab stays on its own adult choice; a list update reruns the lock.
        fake.activeId.set(ADULT_ID);
        fake.list.update((list) => list && { ...list });
        settle();
        expect(readKidsLast(NAS)).toBe(true);
        // Once the saved choice is an adult profile, the flag goes.
        localStorage.setItem(
            `iptvnator-server:${NAS}:active-profile-v1`,
            ADULT_ID
        );
        fake.list.update((list) => list && { ...list });
        settle();
        expect(readKidsLast(NAS)).toBe(false);
    });
});
