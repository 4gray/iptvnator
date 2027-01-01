import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMatchingStandaloneCategorySelection } from './standalone-category-selection';

describe('explicit standalone category visibility projection', () => {
    let directory: string;
    let old: string;
    let active: string;
    let current: Database.Database;
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'category-defaults-'));
        old = join(directory, 'old.sqlite');
        active = join(directory, 'active.sqlite');
        for (const path of [old, active]) {
            const db = new Database(path);
            db.exec(`CREATE TABLE playlists(id TEXT PRIMARY KEY,type TEXT,serverUrl TEXT,username TEXT,password TEXT,userAgent TEXT,origin TEXT,referrer TEXT);
              CREATE TABLE categories(playlist_id TEXT,type TEXT,xtream_id INTEGER,name TEXT,hidden INTEGER,locked INTEGER);
              INSERT INTO playlists VALUES('source','xtream','https://fixture.invalid','fixture','fixture-secret',NULL,NULL,NULL);
              INSERT INTO categories VALUES('source','movies',7,'French',0,1),('source','movies',8,'Other',1,0);`);
            if (path === active)
                db.exec("UPDATE playlists SET userAgent='different-transport'");
            db.close();
        }
        current = new Database(active, { readonly: true });
    });
    afterEach(() => {
        current.close();
        rmSync(directory, { recursive: true, force: true });
    });
    it('matches same source account even if transport settings changed and discloses only old visibility', () => {
        expect(
            readMatchingStandaloneCategorySelection(
                Database,
                current,
                'source',
                'movies',
                old
            )
        ).toEqual([
            { xtreamId: 7, name: 'French', hidden: false, rawCategoryId: null },
            { xtreamId: 8, name: 'Other', hidden: true, rawCategoryId: null },
        ]);
        const db = new Database(old, { readonly: true });
        expect(
            db
                .prepare(
                    'SELECT hidden,locked FROM categories ORDER BY xtream_id'
                )
                .all()
        ).toEqual([
            { hidden: 0, locked: 1 },
            { hidden: 1, locked: 0 },
        ]);
        db.close();
    });
    it('keeps exact IDs without exposing other columns and rejects malformed native records', () => {
        const db = new Database(old);
        db.exec(
            "ALTER TABLE categories ADD COLUMN raw_category_id TEXT; UPDATE categories SET raw_category_id='007' WHERE xtream_id=7"
        );
        const read = () =>
            readMatchingStandaloneCategorySelection(
                Database,
                current,
                'source',
                'movies',
                old
            );
        expect(read()?.[0]).toEqual({
            xtreamId: 7,
            name: 'French',
            hidden: false,
            rawCategoryId: '007',
        });
        db.exec(
            "UPDATE categories SET raw_category_id=x'ff' WHERE xtream_id=7"
        );
        db.close();
        expect(read).toThrow('invalid');
    });
    it('rejects same source ID with changed provider owner, and never maps a missing ID', () => {
        const db = new Database(active);
        db.exec("UPDATE playlists SET username='other-owner'");
        db.close();
        expect(() =>
            readMatchingStandaloneCategorySelection(
                Database,
                current,
                'source',
                'movies',
                old
            )
        ).toThrow('account does not match');
        expect(
            readMatchingStandaloneCategorySelection(
                Database,
                current,
                'missing',
                'movies',
                old
            )
        ).toBeNull();
        expect(() =>
            readMatchingStandaloneCategorySelection(
                Database,
                current,
                'source',
                'movies',
                active
            )
        ).toThrow('scope');
    });
});
