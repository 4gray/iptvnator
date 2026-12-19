import {
    isLabEnabled,
    LABS_REGISTRY,
    unmetLabRequirements,
    withLabEnabled,
} from './labs-registry';
import { DEFAULT_LABS_SETTINGS } from './labs-settings';

describe('Labs registry', () => {
    it('lists each lab once, with a flag of the same name in the settings', () => {
        const ids = LABS_REGISTRY.map((lab) => lab.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) {
            expect(typeof DEFAULT_LABS_SETTINGS[id]).toBe('boolean');
            expect(DEFAULT_LABS_SETTINGS[id]).toBe(false);
        }
    });

    it('switches one lab without touching the rest', () => {
        const on = withLabEnabled(DEFAULT_LABS_SETTINGS, 'explore', true);
        expect(isLabEnabled(on, 'explore')).toBe(true);
        expect(on.exploreOptions).toBe(DEFAULT_LABS_SETTINGS.exploreOptions);
        expect(isLabEnabled(DEFAULT_LABS_SETTINGS, 'explore')).toBe(false);
        expect(isLabEnabled(undefined, 'explore')).toBe(false);
    });

    it('reports unmet requirements with required ones first', () => {
        const explore = LABS_REGISTRY[0];
        const unmet = unmetLabRequirements(
            explore,
            (id) => id === 'desktop' || id === 'tmdb-key'
        );
        expect(unmet.map((requirement) => requirement.id)).toEqual([
            'tmdb',
            'xtream',
            'epg',
        ]);
        expect(unmetLabRequirements(explore, () => true)).toEqual([]);
    });
});
