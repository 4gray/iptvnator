import { markSlowStart, takeSlowStart } from './server-slow-start';

describe('server slow start', () => {
    afterEach(() => {
        sessionStorage.clear();
        jest.restoreAllMocks();
    });

    it('reports a marked reload once', () => {
        markSlowStart();

        expect(takeSlowStart()).toBe(true);
        expect(takeSlowStart()).toBe(false);
    });

    it('keeps the short wait when session storage is denied', () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });

        expect(() => markSlowStart()).not.toThrow();
        expect(takeSlowStart()).toBe(false);
    });
});
