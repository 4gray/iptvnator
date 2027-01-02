import type { AppDatabase } from '../database.types';
import {
    insertXtreamContentRows,
    updateXtreamContentRows,
} from './xtream-content-rows';
import type { XtreamContentValue } from './xtream-content-operation-steps';

const SWITCH = 'IPTVNATOR_DISABLE_XTREAM_SET_WRITES';

function value(xtreamId: number): XtreamContentValue {
    return {
        categoryId: 1,
        title: `Synthetic Film ${xtreamId}`,
        rating: '7.1',
        added: '1700000000',
        posterUrl: `https://art.example.test/${xtreamId}.jpg`,
        xtreamId,
        type: 'movie',
    };
}

/** Records which kind of statement a write sends. */
function recorder() {
    const sets = jest.fn();
    const inserted: number[] = [];
    const updated: Record<string, unknown>[] = [];
    const tx = {
        run: sets,
        insert: () => ({
            values: (rows: unknown[]) => ({
                onConflictDoNothing: () => ({
                    run: () => inserted.push(rows.length),
                }),
            }),
        }),
        update: () => ({
            set: (columns: Record<string, unknown>) => ({
                where: () => ({ run: () => updated.push(columns) }),
            }),
        }),
    } as unknown as AppDatabase;
    return { tx, sets, inserted, updated };
}

describe('Xtream row writes and their kill switch', () => {
    const previous = process.env[SWITCH];
    const values = Array.from({ length: 250 }, (_, index) => value(index + 1));

    beforeEach(() => delete process.env[SWITCH]);
    afterAll(() => {
        if (previous === undefined) delete process.env[SWITCH];
        else process.env[SWITCH] = previous;
    });

    it('sends the rows of a write as one statement', () => {
        const { tx, sets, inserted, updated } = recorder();
        insertXtreamContentRows(tx, values);
        updateXtreamContentRows(tx, [{ id: 7, value: value(1) }], false);
        expect(sets).toHaveBeenCalledTimes(2);
        expect(inserted).toEqual([]);
        expect(updated).toEqual([]);
    });

    it('goes back to statements built per row when switched off', () => {
        process.env[SWITCH] = '1';
        const { tx, sets, inserted, updated } = recorder();
        insertXtreamContentRows(tx, values);
        updateXtreamContentRows(tx, [{ id: 7, value: value(1) }], false);
        updateXtreamContentRows(tx, [{ id: 8, value: value(2) }], true);
        expect(sets).not.toHaveBeenCalled();
        expect(inserted).toEqual([100, 100, 50]);
        expect(updated).toHaveLength(2);
        expect(updated[0]).toMatchObject({
            title: 'Synthetic Film 1',
            genre: null,
        });
        // Only a renamed row loses the metadata found for its old title.
        expect(updated[0]).not.toHaveProperty('tmdbId');
        expect(updated[1]).toMatchObject({
            title: 'Synthetic Film 2',
            tmdbId: null,
            releaseYear: null,
            originalTitle: null,
            backdropUrl: null,
        });
    });
});
