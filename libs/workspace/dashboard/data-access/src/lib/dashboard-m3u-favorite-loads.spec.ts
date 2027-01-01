import {
    DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY,
    M3U_FAVORITE_REFRESH_DELAY_MS,
    M3uFavoriteLoadCoalescer,
    isCoalescedM3uFavoriteLoadEnabled,
} from './dashboard-m3u-favorite-loads';

describe('M3uFavoriteLoadCoalescer', () => {
    let release: (() => void)[];
    let waits: number[];
    let loads: M3uFavoriteLoadCoalescer<string>;
    const flush = async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
    };

    beforeEach(() => {
        release = [];
        waits = [];
        loads = new M3uFavoriteLoadCoalescer<string>((ms) => {
            waits.push(ms);
            return new Promise((resolve) => release.push(resolve));
        });
    });

    afterEach(() =>
        localStorage.removeItem(DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY)
    );

    it('starts the first load of a playlist at once', async () => {
        const load = jest.fn(async () => 'items');

        await expect(loads.run('list', 'a', false, load)).resolves.toBe(
            'items'
        );
        expect(waits).toEqual([]);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('shares one read between requests with the same fingerprint', async () => {
        const load = jest.fn(async () => 'items');

        const first = loads.run('list', 'a', true, load);
        const second = loads.run('list', 'a', true, load);
        expect(second).toBe(first);
        expect(load).not.toHaveBeenCalled();
        release[0]();

        await expect(first).resolves.toBe('items');
        expect(waits).toEqual([M3U_FAVORITE_REFRESH_DELAY_MS]);
        expect(load).toHaveBeenCalledTimes(1);
        // Finished: the next request reads again.
        void loads.run('list', 'a', false, load);
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('lets a newer request for the playlist replace a waiting one', async () => {
        const stale = jest.fn(async () => 'stale');
        const fresh = jest.fn(async () => 'fresh');

        const first = loads.run('list', 'a', true, stale);
        const second = loads.run('list', 'b', true, fresh);
        release[0]();
        await flush();
        expect(stale).not.toHaveBeenCalled();
        release[1]();

        await expect(first).resolves.toBe('fresh');
        await expect(second).resolves.toBe('fresh');
        expect(fresh).toHaveBeenCalledTimes(1);
    });

    it('keeps playlists apart and forgets a failed load', async () => {
        const failing = jest.fn(async () => {
            throw new Error('synthetic read failure');
        });
        const other = jest.fn(async () => 'other');

        const failed = loads.run('list', 'a', false, failing);
        await expect(loads.run('other', 'a', false, other)).resolves.toBe(
            'other'
        );
        await expect(failed).rejects.toThrow('synthetic read failure');

        await expect(
            loads.run('list', 'a', false, async () => 'retried')
        ).resolves.toBe('retried');
    });

    it('does not read for a waiting load that clear() dropped', async () => {
        const load = jest.fn(async () => 'read');
        const waiting = loads.run('list', 'a', true, load);
        loads.clear('cleared');
        release[0]();

        await expect(waiting).resolves.toBe('cleared');
        expect(load).not.toHaveBeenCalled();
    });

    it('does not join a load that clear() dropped', async () => {
        const before = jest.fn(async () => 'before');
        const after = jest.fn(async () => 'after');

        const first = loads.run('list', 'a', true, before);
        loads.clear('cleared');
        const second = loads.run('list', 'a', false, after);
        expect(second).not.toBe(first);
        release[0]();

        await expect(second).resolves.toBe('after');
        // The waiting request yields to the one that replaced it.
        await expect(first).resolves.toBe('after');
        expect(before).not.toHaveBeenCalled();
    });

    it('reads on every request with the kill switch', async () => {
        expect(isCoalescedM3uFavoriteLoadEnabled()).toBe(true);
        localStorage.setItem(
            DASHBOARD_M3U_FAVORITE_LOADS_KILL_SWITCH_KEY,
            'off'
        );
        expect(isCoalescedM3uFavoriteLoadEnabled()).toBe(false);
        const load = jest.fn(async () => 'items');

        await Promise.all([
            loads.run('list', 'a', true, load),
            loads.run('list', 'a', true, load),
        ]);

        expect(waits).toEqual([]);
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('stays enabled when storage is unavailable', () => {
        const getItem = jest
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('synthetic storage failure');
            });
        try {
            expect(isCoalescedM3uFavoriteLoadEnabled()).toBe(true);
        } finally {
            getItem.mockRestore();
        }
    });
});
