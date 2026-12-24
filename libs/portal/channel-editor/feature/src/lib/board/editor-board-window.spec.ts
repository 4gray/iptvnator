import {
    boardWindow,
    columnOffset,
    COLUMN_WIDTH,
    scrollToReveal,
    SPINE_WIDTH,
} from './editor-board-window';

const GAP = 12;
const step = COLUMN_WIDTH + GAP;

describe('board window', () => {
    it('renders the columns in view and one screen edge around them', () => {
        const widths = Array.from({ length: 100 }, () => COLUMN_WIDTH);
        const start = boardWindow(widths, 0, 2 * step);
        expect(start).toMatchObject({ from: 0, before: 0 });
        expect(start.to).toBeLessThan(6);
        expect(start.total).toBe(100 * step - GAP);

        const middle = boardWindow(widths, 50 * step, 2 * step);
        expect(middle.from).toBeGreaterThan(47);
        expect(middle.to).toBeLessThan(56);
        expect(middle.before).toBe(middle.from * step);
    });

    it('counts hidden categories by their own width', () => {
        const widths = [SPINE_WIDTH, SPINE_WIDTH, COLUMN_WIDTH];
        expect(columnOffset(widths, 2)).toBe(2 * (SPINE_WIDTH + GAP));
        expect(boardWindow(widths, 0, 400).total).toBe(
            2 * (SPINE_WIDTH + GAP) + COLUMN_WIDTH
        );
    });

    it('stays empty without columns and after they went away', () => {
        expect(boardWindow([], 500, 400)).toEqual({
            from: 0,
            to: 0,
            before: 0,
            total: 0,
        });
    });

    it('scrolls only as far as needed', () => {
        expect(scrollToReveal(100, 200, 150, 44)).toBeNull();
        expect(scrollToReveal(100, 200, 50, 44)).toBe(50);
        expect(scrollToReveal(100, 200, 280, 44)).toBe(124);
    });
});
