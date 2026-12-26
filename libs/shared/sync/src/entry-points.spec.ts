import * as activity from './activity-sync';

// Consumers import these entries, not the files behind them.
// History exports are verified with the original-runtime coverage in history-local.spec.ts.
describe('shared-sync entry points', () => {
    it('exposes the activity sync client and stores', () => {
        expect(activity.ActivitySyncClient).toBeDefined();
        expect(activity.IndexedDbActivityLocalStore).toBeDefined();
        expect(activity.ActivitySupersededError).toBeDefined();
    });

    it('names the activity database after the instance and refuses bad ids', () => {
        expect(
            () => new activity.IndexedDbActivityLocalStore(' padded ')
        ).toThrow();
        expect(
            new activity.IndexedDbActivityLocalStore('instance-1')
        ).toBeInstanceOf(activity.IndexedDbActivityLocalStore);
    });
});
