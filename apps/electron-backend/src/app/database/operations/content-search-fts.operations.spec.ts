jest.mock('./playlist.operations', () => ({
    setAppState: jest.fn().mockResolvedValue({ success: true }),
}));

const sqlJoinMock = jest.fn((chunks: unknown[], separator?: unknown) => ({
    kind: 'sql.join',
    chunks,
    separator,
}));
const sqlMock = Object.assign(
    jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
        kind: 'sql',
        strings: Array.from(strings),
        values,
    })),
    {
        join: (...args: Parameters<typeof sqlJoinMock>) => sqlJoinMock(...args),
    }
);

jest.mock('drizzle-orm', () => ({
    and: jest.fn((...conditions: unknown[]) => ({ kind: 'and', conditions })),
    asc: jest.fn(),
    desc: jest.fn(),
    eq: jest.fn((left: unknown, right: unknown) => ({ kind: 'eq', left, right })),
    inArray: jest.fn((left: unknown, values: unknown[]) => ({
        kind: 'inArray',
        left,
        values,
    })),
    or: jest.fn((...conditions: unknown[]) => ({ kind: 'or', conditions })),
    sql: sqlMock,
}));

import { CONTENT_TITLE_FTS_MIGRATION_KEY } from '@iptvnator/shared/database/content-title-fts';
import type { AppDatabase } from '../database.types';
import { searchContent } from './content.operations';

function makeCandidate(id: number, title: string) {
    return {
        id,
        category_id: 2,
        title,
        rating: null,
        added: null,
        poster_url: '',
        xtream_id: id * 100,
        type: 'live' as const,
        tv_archive: 0,
        tv_archive_duration: 0,
    };
}

function createScanSelectMock(rows: ReturnType<typeof makeCandidate>[]) {
    const limit = jest.fn().mockResolvedValue(rows);
    const where = jest.fn().mockReturnValue({ limit });
    const innerJoin = jest.fn().mockReturnValue({ where });
    const from = jest.fn().mockReturnValue({ innerJoin });
    return jest.fn().mockReturnValue({ from });
}

describe('searchContent FTS5 path', () => {
    beforeEach(() => {
        sqlMock.mockClear();
        sqlJoinMock.mockClear();
    });

    it('uses content_title_fts when live index is ready and applies short-token SQL filters before LIMIT', async () => {
        const all = jest
            .fn()
            .mockResolvedValueOnce([{ value: 'done' }])
            .mockResolvedValueOnce([makeCandidate(7, 'Sports Arena HD')]);
        const select = jest.fn();
        const db = { all, select } as unknown as AppDatabase;

        const results = await searchContent(
            db,
            'playlist-1',
            'Arena HD',
            ['live'],
            true
        );

        expect(all).toHaveBeenCalledTimes(2);
        expect(select).not.toHaveBeenCalled();
        expect(results.map((item) => item.title)).toEqual(['Sports Arena HD']);

        // First query checks the FTS migration marker in app_state.
        expect(all.mock.calls[0][0].values).toContain(
            CONTENT_TITLE_FTS_MIGRATION_KEY
        );

        // Residual short-token LIKE condition for "hd" is pushed into SQL before LIMIT.
        const likeValues = sqlMock.mock.calls
            .flatMap(([, ...values]) => values)
            .filter((value): value is string => typeof value === 'string');
        expect(likeValues).toContain('%hd%');
    });

    it('falls back to table scan when live content_title_fts index is not yet built', async () => {
        const all = jest.fn().mockResolvedValueOnce([]);
        const select = createScanSelectMock([
            makeCandidate(9, 'Sports Arena Unindexed'),
        ]);
        const db = { all, select } as unknown as AppDatabase;

        const results = await searchContent(
            db,
            'playlist-1',
            'Arena',
            ['live'],
            true
        );

        expect(all).toHaveBeenCalledTimes(1);
        expect(select).toHaveBeenCalledTimes(1);
        expect(results.map((item) => item.title)).toEqual([
            'Sports Arena Unindexed',
        ]);
    });

    it('bypasses FTS and uses table scan when IPTVNATOR_DISABLE_PLAYLIST_FTS_SEARCH=1', async () => {
        const envGuard = jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_DISABLE_PLAYLIST_FTS_SEARCH: '1',
        });
        const all = jest.fn();
        const select = createScanSelectMock([
            makeCandidate(10, 'Sports Arena KillSwitch'),
        ]);
        const db = { all, select } as unknown as AppDatabase;

        try {
            const results = await searchContent(
                db,
                'playlist-1',
                'Arena',
                ['live'],
                true
            );

            expect(all).not.toHaveBeenCalled();
            expect(select).toHaveBeenCalledTimes(1);
            expect(results.map((item) => item.title)).toEqual([
                'Sports Arena KillSwitch',
            ]);
        } finally {
            envGuard.restore();
        }
    });

    it('falls back to table scan when the FTS query throws', async () => {
        const all = jest.fn().mockRejectedValue(new Error('no such table'));
        const select = createScanSelectMock([
            makeCandidate(8, 'Sports Arena Fallback'),
        ]);
        const db = { all, select } as unknown as AppDatabase;

        const results = await searchContent(db, 'playlist-1', 'Arena', [
            'live',
        ]);

        expect(all).toHaveBeenCalledTimes(1);
        expect(select).toHaveBeenCalledTimes(1);
        expect(results.map((item) => item.title)).toEqual([
            'Sports Arena Fallback',
        ]);
    });
});
