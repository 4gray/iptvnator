import Database from 'better-sqlite3';
import { assertCatalogDateUpgrade } from './catalog-date-upgrade-assertions';
import { captureEpgAliasRows } from './epg-alias-upgrade-assertions';

describe('upgrade harness helpers', () => {
    let sqlite: Database.Database;

    beforeEach(() => {
        sqlite = new Database(':memory:');
    });

    afterEach(() => {
        sqlite.close();
    });

    describe('assertCatalogDateUpgrade', () => {
        beforeEach(() => {
            sqlite.exec(`
                CREATE TABLE content (
                    id INTEGER PRIMARY KEY,
                    added TEXT,
                    catalog_added INTEGER
                );
                INSERT INTO content (id, added) VALUES (1, '1700000000');
            `);
        });

        const catalogAdded = () =>
            (
                sqlite
                    .prepare('SELECT catalog_added FROM content WHERE id = 1')
                    .get() as { catalog_added: number | null }
            ).catalog_added;

        it('keeps a NULL catalog date and the legacy value on a current schema', () => {
            assertCatalogDateUpgrade(sqlite, false, 0);
            assertCatalogDateUpgrade(sqlite, false, 1);
            expect(catalogAdded()).toBeNull();
        });

        it('simulates an undated refresh after the first pre-column startup', () => {
            assertCatalogDateUpgrade(sqlite, true, 0);
            expect(catalogAdded()).toBe(0);
            expect(() =>
                assertCatalogDateUpgrade(sqlite, true, 1)
            ).not.toThrow();
        });

        it('fails when the legacy date did not survive', () => {
            sqlite.exec("UPDATE content SET added = '1' WHERE id = 1");
            expect(() => assertCatalogDateUpgrade(sqlite, false, 0)).toThrow();
        });
    });

    it('captures the EPG alias tables in a stable order', () => {
        sqlite.exec(`
            CREATE TABLE epg_channels (id TEXT, source_url TEXT);
            CREATE TABLE epg_channel_sources (channel_id TEXT, source_url TEXT);
            CREATE TABLE epg_programs (id INTEGER, channel_id TEXT);
            INSERT INTO epg_channels VALUES ('b', 's2'), ('a', 's1');
            INSERT INTO epg_channel_sources VALUES ('b', 's2'), ('a', 's1'), ('a', 's0');
            INSERT INTO epg_programs VALUES (2, 'b'), (1, 'a');
        `);

        expect(captureEpgAliasRows(sqlite)).toEqual({
            channels: [
                { id: 'a', source_url: 's1' },
                { id: 'b', source_url: 's2' },
            ],
            sources: [
                { channel_id: 'a', source_url: 's0' },
                { channel_id: 'a', source_url: 's1' },
                { channel_id: 'b', source_url: 's2' },
            ],
            programmes: [
                { id: 1, channel_id: 'a' },
                { id: 2, channel_id: 'b' },
            ],
        });
    });
});
