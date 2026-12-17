import * as activity from './activity-sync';
import * as history from './history-sync';

// Consumers import these entries, not the files behind them.
describe('shared-sync entry points', () => {
    it('exposes the activity sync client and stores', () => {
        expect(activity.ActivitySyncClient).toBeDefined();
        expect(activity.IndexedDbActivityLocalStore).toBeDefined();
        expect(activity.ActivitySupersededError).toBeDefined();
    });

    it('exposes the history sync client and store', () => {
        expect(history.HistorySyncClient).toBeDefined();
        expect(history.IndexedDbHistoryStore).toBeDefined();
        expect(history.ElectronHistoryStore).toBeDefined();
    });
});
