import { TestBed } from '@angular/core/testing';
import { LAB_REQUIREMENT_CHECKS } from './lab-requirements';

type ElectronWindow = { electron?: unknown };

describe('requirements of the movie genres lab', () => {
    const check = () =>
        TestBed.runInInjectionContext(() =>
            LAB_REQUIREMENT_CHECKS['movie-genres-runtime']()
        )();

    afterEach(() => {
        delete (window as unknown as ElectronWindow).electron;
    });

    it('needs the desktop app, which keeps the genres in its database', () => {
        expect(check()).toBe('unavailable');
        (window as unknown as ElectronWindow).electron = {
            dbGetXtreamMovieGenres: jest.fn(),
        };
        expect(check()).toBe('ok');
    });
});
