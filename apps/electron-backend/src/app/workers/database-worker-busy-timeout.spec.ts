import {
    DB_WORKER_LONG_BUSY_TIMEOUT_DISABLE_ENV,
    resolveWorkerBusyTimeoutMs,
} from './database-worker-busy-timeout';

describe('resolveWorkerBusyTimeoutMs', () => {
    it('lets the writable worker outlast an EPG publication', () => {
        expect(resolveWorkerBusyTimeoutMs(false, {})).toBe(60_000);
    });

    it('keeps the shared default for the read-only EPG search worker', () => {
        expect(resolveWorkerBusyTimeoutMs(true, {})).toBe(5_000);
    });

    it('restores the shared default through the kill switch', () => {
        expect(
            resolveWorkerBusyTimeoutMs(false, {
                [DB_WORKER_LONG_BUSY_TIMEOUT_DISABLE_ENV]: ' 1 ',
            })
        ).toBe(5_000);
        expect(
            resolveWorkerBusyTimeoutMs(false, {
                [DB_WORKER_LONG_BUSY_TIMEOUT_DISABLE_ENV]: '0',
            })
        ).toBe(60_000);
    });
});
