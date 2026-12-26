import { IndexedDbActivityLocalStore } from './activity-sync';

// Consumers import these entries, not the files behind them.
// History exports are verified with the original-runtime coverage in history-local.spec.ts.
describe('shared-sync entry points', () => {
    it('accepts a valid activity instance id and rejects padding', () => {
        expect(() => new IndexedDbActivityLocalStore(' padded ')).toThrow();
        expect(
            () => new IndexedDbActivityLocalStore('instance-1')
        ).not.toThrow();
    });
});
