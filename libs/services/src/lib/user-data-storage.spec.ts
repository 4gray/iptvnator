import { TestBed } from '@angular/core/testing';
import {
    createBrowserSessionStorage,
    createBrowserUserDataStorage,
    USER_DATA_STORAGE,
} from './user-data-storage';

describe('USER_DATA_STORAGE', () => {
    afterEach(() => {
        localStorage.clear();
        jest.restoreAllMocks();
        TestBed.resetTestingModule();
    });

    it('delegates to localStorage by default', () => {
        const storage = TestBed.inject(USER_DATA_STORAGE);

        storage.setItem('xtream-favorites', '{}');

        expect(localStorage.getItem('xtream-favorites')).toBe('{}');
        expect(storage.getItem('xtream-favorites')).toBe('{}');
        storage.removeItem('xtream-favorites');
        expect(localStorage.getItem('xtream-favorites')).toBeNull();
    });

    it('does not touch localStorage until a method is called', () => {
        // A browser that denies storage throws on the localStorage getter
        // itself; reading it only inside calls keeps that failure in the
        // callers' guarded reads instead of in service construction.
        const getter = jest.spyOn(globalThis, 'localStorage', 'get');

        const storage = TestBed.inject(USER_DATA_STORAGE);
        expect(getter).not.toHaveBeenCalled();

        storage.getItem('xtream-favorites');
        expect(getter).toHaveBeenCalledTimes(1);
    });
});

describe('createBrowserSessionStorage', () => {
    afterEach(() => sessionStorage.clear());

    it('reads and writes the tab session storage', () => {
        const storage = createBrowserSessionStorage();

        storage.setItem('key', 'value');
        expect(sessionStorage.getItem('key')).toBe('value');
        expect(storage.getItem('key')).toBe('value');

        storage.removeItem('key');
        expect(storage.getItem('key')).toBeNull();
    });
});

describe('createBrowserUserDataStorage', () => {
    afterEach(() => localStorage.clear());

    it('lists the stored keys', () => {
        const storage = createBrowserUserDataStorage();
        storage.setItem('a', '1');
        storage.setItem('b', '2');

        expect(storage.keys?.().sort()).toEqual(['a', 'b']);
    });
});
