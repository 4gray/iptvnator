import { TestBed } from '@angular/core/testing';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import {
    ForYouPreferencesService,
    forYouCardKey,
    forYouSeedKey,
} from './for-you-preferences.service';

describe('ForYouPreferencesService', () => {
    const create = () => {
        TestBed.resetTestingModule();
        return TestBed.inject(ForYouPreferencesService);
    };

    beforeEach(() => {
        localStorage.clear();
        setActivePersonalScope('shared');
    });

    afterEach(() => setActivePersonalScope('shared'));

    it('remembers muted titles and dismissed cards across restarts', () => {
        const first = create();
        first.setMuted({ key: 'movie:a', title: 'A' }, true);
        first.dismiss({ key: 'movie:1', title: 'One' });

        const second = create();
        expect([...second.mutedKeys()]).toEqual(['movie:a']);
        expect(second.dismissed()).toEqual([{ key: 'movie:1', title: 'One' }]);

        second.setMuted({ key: 'movie:a', title: 'A' }, false);
        second.restoreAll();
        expect(create().signature()).toBe('[[],[]]');
    });

    it('keeps one document per profile', () => {
        const service = create();
        service.setMuted({ key: 'movie:a', title: 'A' }, true);

        setActivePersonalScope('profile:kid');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.muted()).toEqual([]);
        service.dismiss({ key: 'movie:1', title: 'One' });

        setActivePersonalScope('shared');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect([...service.mutedKeys()]).toEqual(['movie:a']);
        expect(service.dismissed()).toEqual([]);
    });

    it('reads a damaged document as empty', () => {
        localStorage.setItem('iptvnator.for-you.v1.shared', '{"muted":[1,{}]');
        expect(create().muted()).toEqual([]);
        localStorage.setItem(
            'iptvnator.for-you.v1.shared',
            JSON.stringify({ muted: [1, { key: 'movie:a', title: 'A' }] })
        );
        expect(create().muted()).toEqual([{ key: 'movie:a', title: 'A' }]);
    });

    it('rebuilds a saved mute key from its title under the current rule', () => {
        localStorage.setItem(
            'iptvnator.for-you.v1.shared',
            JSON.stringify({
                muted: [
                    // Saved when a tag after a space stayed in the key.
                    {
                        key: 'movie:en glass harbour',
                        title: ' EN | Glass Harbour',
                    },
                    { key: 'movie:glass harbour', title: 'Glass Harbour' },
                    { key: 'series:north quay', title: 'North Quay' },
                ],
            })
        );
        const muted = create().muted();
        expect(muted.map((entry) => entry.key)).toEqual([
            forYouSeedKey({ type: 'movie', title: ' EN | Glass Harbour' }),
            'series:north quay',
        ]);
        expect(muted[0].key).toBe('movie:glass harbour');
    });

    it('keys a muted title by type and normalized title', () => {
        expect(forYouSeedKey({ type: 'movie', title: 'Glass  Harbour!' })).toBe(
            forYouSeedKey({ type: 'movie', title: 'glass harbour' })
        );
        expect(
            forYouSeedKey({ type: 'series', title: 'Glass Harbour' })
        ).not.toBe(forYouSeedKey({ type: 'movie', title: 'Glass Harbour' }));
        expect(forYouCardKey({ mediaType: 'tv', tmdbId: 7 })).toBe('tv:7');
    });

    it('switches all titles off and back on at once', () => {
        const service = TestBed.inject(ForYouPreferencesService);
        service.setMuted({ key: 'movie:a', title: 'A' }, true);
        service.muteAll([
            { key: 'movie:a', title: 'A' },
            { key: 'movie:b', title: 'B' },
        ]);
        expect([...service.mutedKeys()]).toEqual(['movie:a', 'movie:b']);
        service.unmuteAll();
        expect(service.muted()).toEqual([]);
    });
});
