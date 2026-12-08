import {
    capturePersonalScopeGuard,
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
