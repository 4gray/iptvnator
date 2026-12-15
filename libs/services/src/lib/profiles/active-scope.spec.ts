import { TestBed } from '@angular/core/testing';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
    commitPersonalScope,
    onProfileStateRefused,
    personalScopeGeneration,
    ProfileStateUnavailableError,
    profileSummarySignal,
    refuseProfileState,
    requirePersonalScope,
    requirePlaybackPersonalScope,
    setActivePersonalScope,
} from './active-scope';

const profile = 'profile:11111111-1111-4111-8111-111111111111';

afterEach(() => setActivePersonalScope('shared'));

it('invalidates an outstanding read even after switching back to its starting profile', () => {
    const guard = capturePersonalScopeGuard();
    setActivePersonalScope(profile);
    setActivePersonalScope('shared');
    expect(guard).toThrow('The profile has changed');
});

it('preserves outstanding reads when the current profile is selected again', () => {
    setActivePersonalScope(profile);
    const guard = capturePersonalScopeGuard();
    setActivePersonalScope(profile);
    expect(guard).not.toThrow();
});

describe('refused profile state', () => {
    it('tells every listener, survives a throwing one, and returns the error', () => {
        const seen = jest.fn();
        const stopBroken = onProfileStateRefused(() => {
            throw new Error('prompt broke');
        });
        const stopSeen = onProfileStateRefused(seen);
        const error = refuseProfileState();
        expect(error).toBeInstanceOf(ProfileStateUnavailableError);
        expect(error.message).toBe('Profile state needs its sync turned on');
        expect(seen).toHaveBeenCalledTimes(1);
        stopBroken();
        stopSeen();
        refuseProfileState();
        expect(seen).toHaveBeenCalledTimes(1);
    });
});

describe('commitPersonalScope', () => {
    it('keeps the new scope and bumps the generation when accepted', () => {
        const before = personalScopeGeneration();
        expect(commitPersonalScope(profile)).toBe(true);
        expect(activePersonalScope()).toBe(profile);
        expect(personalScopeGeneration()).toBe(before + 1);
    });

    it('does not bump the generation when the scope is unchanged', () => {
        const before = personalScopeGeneration();
        expect(commitPersonalScope('shared', () => undefined)).toBe(true);
        expect(personalScopeGeneration()).toBe(before);
    });

    it('restores the previous scope when the commit refuses', () => {
        const before = personalScopeGeneration();
        expect(commitPersonalScope(profile, () => false)).toBe(false);
        expect(activePersonalScope()).toBe('shared');
        expect(personalScopeGeneration()).toBe(before);
    });
});

describe('scope requirements', () => {
    it('requirePersonalScope throws only for another scope', () => {
        expect(() => requirePersonalScope('shared')).not.toThrow();
        expect(() => requirePersonalScope(profile)).toThrow(
            'Playlist action profile changed'
        );
    });

    it('requirePlaybackPersonalScope allows manual edits and the launch owner', () => {
        expect(() => requirePlaybackPersonalScope({})).not.toThrow();
        expect(() =>
            requirePlaybackPersonalScope({ personalScope: 'shared' })
        ).not.toThrow();
        expect(() =>
            requirePlaybackPersonalScope({ personalScope: profile })
        ).toThrow('The profile has changed');
    });

    it('profileSummarySignal resets to its initial value when the profile changes', () => {
        TestBed.runInInjectionContext(() => {
            const summary = profileSummarySignal<number>(0);
            summary.set(5);
            expect(summary()).toBe(5);
            setActivePersonalScope(profile);
            expect(summary()).toBe(0);
        });
    });
});
