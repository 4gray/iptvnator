import {
    currentPersonalNavigationState,
    ownPersonalNavigationState,
} from './personal-navigation-state';
import { setActivePersonalScope } from './active-scope';
const profile = 'profile:11111111-1111-4111-8111-111111111111';
afterEach(() => setActivePersonalScope('shared'));

it('keeps personal navigation snapshots with their owner, with legacy entries owned by Default', () => {
    const legacy = {
        openCollectionDetailItem: { item: { uid: 'synthetic-series' } },
    };
    expect(currentPersonalNavigationState(legacy)).toBe(legacy);
    setActivePersonalScope(profile);
    expect(currentPersonalNavigationState(legacy)).toBeNull();
    const owned = ownPersonalNavigationState(legacy);
    expect(currentPersonalNavigationState(owned)).toBe(owned);
    setActivePersonalScope('shared');
    expect(currentPersonalNavigationState(owned)).toBeNull();
    expect(ownPersonalNavigationState(owned)).toEqual(legacy);
});

it('accepts empty legacy navigation without manufacturing a detail handoff', () => {
    expect(ownPersonalNavigationState(undefined)).toBeUndefined();
    expect(currentPersonalNavigationState(undefined)).toBeUndefined();
    expect(currentPersonalNavigationState(null)).toBeNull();
});
