import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { LAB_REQUIREMENT_CHECKS } from './lab-requirements';

type ElectronWindow = { electron?: unknown };

function check(
    id: 'stalker-catalog-runtime' | 'stalker-source',
    playlists: unknown = []
): string {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            {
                provide: Store,
                useValue: { selectSignal: () => signal(playlists) },
            },
        ],
    });
    return TestBed.runInInjectionContext(() => LAB_REQUIREMENT_CHECKS[id]())();
}

describe('requirements of the Stalker catalog copy lab', () => {
    afterEach(() => {
        delete (window as unknown as ElectronWindow).electron;
    });

    it('is unavailable outside the desktop app', () => {
        expect(check('stalker-catalog-runtime')).toBe('unavailable');
    });

    it('is ready where the desktop app can store catalog pages', () => {
        (window as unknown as ElectronWindow).electron = {
            dbSaveStalkerCatalogPage: jest.fn(),
        };
        expect(check('stalker-catalog-runtime')).toBe('ok');
    });

    it('needs a Stalker source among the saved sources', () => {
        expect(check('stalker-source')).toBe('missing');
        expect(check('stalker-source', undefined)).toBe('missing');
        expect(check('stalker-source', [{ title: 'Playlist' }])).toBe(
            'missing'
        );
        expect(
            check('stalker-source', [
                { title: 'Playlist' },
                { macAddress: '00:1A:79:00:00:01' },
            ])
        ).toBe('ok');
    });
});
