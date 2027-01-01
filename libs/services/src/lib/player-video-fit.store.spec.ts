import { PlayerVideoFitStore } from './player-video-fit.store';

describe('PlayerVideoFitStore', () => {
    const key = 'playerVideoFit';
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.removeItem(key);
    });

    it('remembers only explicit overrides across app launches', () => {
        const store = new PlayerVideoFitStore();
        expect(store.mode()).toBe('original');
        expect(localStorage.getItem(key)).toBeNull();
        store.select('stretch');
        expect(new PlayerVideoFitStore().mode()).toBe('stretch');
        store.select('crop');
        const relaunched = new PlayerVideoFitStore();
        expect(relaunched.mode()).toBe('crop');
        relaunched.select('original');
        expect(localStorage.getItem(key)).toBeNull();
        expect(new PlayerVideoFitStore().mode()).toBe('original');
    });

    it('ignores unknown values without rewriting storage on mount', () => {
        localStorage.setItem(key, 'unknown');
        expect(new PlayerVideoFitStore().mode()).toBe('original');
        expect(localStorage.getItem(key)).toBe('unknown');
    });

    it('keeps a session preference if storage is blocked', () => {
        jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
            throw new Error('blocked');
        });
        const store = new PlayerVideoFitStore();
        expect(store.mode()).toBe('original');
        store.select('stretch');
        expect(store.mode()).toBe('stretch');
        store.select('original');
        expect(store.mode()).toBe('original');
    });
});
