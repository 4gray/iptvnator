import { createXtreamDetailsInitGate } from './xtream-details-init-gate';

describe('createXtreamDetailsInitGate', () => {
    it('requests once per key while the request is running or done', () => {
        const gate = createXtreamDetailsInitGate();

        expect(gate('p:1', true)).toBe(true);
        expect(gate('p:1', false)).toBe(false);
    });

    it('retries a dropped request once, then stops', () => {
        const gate = createXtreamDetailsInitGate();
        gate('p:1', true);

        expect(gate('p:1', true)).toBe(true);
        expect(gate('p:1', true)).toBe(false);
    });

    it('requests again for a new key and allows a fresh retry there', () => {
        const gate = createXtreamDetailsInitGate();
        gate('p:1', true);
        gate('p:1', true);

        expect(gate('p:2', true)).toBe(true);
        expect(gate('p:2', true)).toBe(true);
    });
});
