import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';

import { globalSearchCandidateOrderSql } from './content-search-order';

const SWITCH = 'IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL';

function sqlText(query: SQL): string {
    return new SQLiteSyncDialect().sqlToQuery(query).sql;
}

describe('global search candidate order', () => {
    afterEach(() => {
        delete process.env[SWITCH];
    });

    it('orders the candidate pool by rank alone', () => {
        expect(sqlText(globalSearchCandidateOrderSql())).toBe('rank');
    });

    it('keeps the title tiebreak behind the kill switch', () => {
        process.env[SWITCH] = '1';

        expect(sqlText(globalSearchCandidateOrderSql())).toBe('rank, c.title');
    });
});
