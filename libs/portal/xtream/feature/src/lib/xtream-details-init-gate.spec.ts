import { createXtreamDetailsInitGate } from './xtream-details-init-gate';

describe('createXtreamDetailsInitGate', () => {
    it('requests once per key while the request is running or done', () => {
        const gate = createXtreamDetailsInitGate();

        expect(gate('p:1', true)).toBe('init');
        expect(gate('p:1', false)).toBe('skip');
    });

    it('retries a dropped request once, then reports it stalled', () => {
        const gate = createXtreamDetailsInitGate();
        gate('p:1', true);

        expect(gate('p:1', true)).toBe('init');
        expect(gate('p:1', true)).toBe('stalled');
        expect(gate('p:1', false)).toBe('skip');
    });

    it('requests again for a new key and allows a fresh retry there', () => {
        const gate = createXtreamDetailsInitGate();
        gate('p:1', true);
        gate('p:1', true);

        expect(gate('p:2', true)).toBe('init');
        expect(gate('p:2', true)).toBe('init');
    });
});
