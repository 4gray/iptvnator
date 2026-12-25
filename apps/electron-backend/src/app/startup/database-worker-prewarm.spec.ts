import {
    DB_WORKER_PREWARM_DISABLE_ENV,
    prewarmDatabaseWorker,
} from './database-worker-prewarm';

describe('prewarmDatabaseWorker', () => {
    it('starts the worker by default', () => {
        const client = { prewarm: jest.fn() };

        expect(prewarmDatabaseWorker(client, {})).toBe(true);
        expect(client.prewarm).toHaveBeenCalledTimes(1);
    });

    it('leaves the worker to the first request when the kill switch is set', () => {
        const client = { prewarm: jest.fn() };

        expect(
            prewarmDatabaseWorker(client, {
                [DB_WORKER_PREWARM_DISABLE_ENV]: ' 1 ',
            })
        ).toBe(false);
        expect(client.prewarm).not.toHaveBeenCalled();
    });

    it('ignores any other value of the kill switch', () => {
        const client = { prewarm: jest.fn() };

        expect(
            prewarmDatabaseWorker(client, {
                [DB_WORKER_PREWARM_DISABLE_ENV]: '0',
            })
        ).toBe(true);
        expect(client.prewarm).toHaveBeenCalledTimes(1);
    });
});
