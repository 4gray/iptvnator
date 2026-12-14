import { syncChangeFlag } from './sync-change-flag';

describe('syncChangeFlag', () => {
    it('repaints once per reported change and stays quiet on idle polls', () => {
        const listener = jest.fn();
        window.addEventListener('synthetic-sync-changed', listener);
        try {
            const flag = syncChangeFlag('synthetic-sync-changed');
            expect(flag.take()).toBe(false);

            flag.announce();
            expect(listener).toHaveBeenCalledTimes(1);
            expect(flag.take()).toBe(true);
            expect(flag.take()).toBe(false);

            flag.mark();
            expect(listener).toHaveBeenCalledTimes(1);
            expect(flag.take()).toBe(true);
            expect(flag.take()).toBe(false);
        } finally {
            window.removeEventListener('synthetic-sync-changed', listener);
        }
    });
});
