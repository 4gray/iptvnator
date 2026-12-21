import {
    readMiniPlayerPlacement,
    writeMiniPlayerPlacement,
} from './mini-player-placement';

describe('mini player placement', () => {
    afterEach(() => localStorage.clear());

    it('remembers where the window was left', () => {
        writeMiniPlayerPlacement({ point: { x: 0.2, y: 0.9 }, width: 480 });

        expect(readMiniPlayerPlacement()).toEqual({
            point: { x: 0.2, y: 0.9 },
            width: 480,
        });
    });

    it('ignores what it did not write', () => {
        expect(readMiniPlayerPlacement()).toBeNull();
        for (const stored of ['{', '{"point":{"x":2,"y":0},"width":320}']) {
            localStorage.setItem('mini-player:placement', stored);
            expect(readMiniPlayerPlacement()).toBeNull();
        }
    });
});
