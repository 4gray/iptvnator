import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

describe('durable Xtream favorites against initialized SQLite', () => {
    it('does not replay a historical favorite after the restore preserves its year', () => {
        const operations = pathToFileURL(
            resolve(__dirname, 'favorite-restore.ts')
        ).href;
        const connection = pathToFileURL(
            resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
        ).href;
        const script = `
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(connection)});
            const { restoreXtreamFavorites } = await import(${JSON.stringify(operations)});
            const sqlite = new Database(':memory:');
            hooks.createTables(sqlite);
            hooks.runMigrations(sqlite);
            const db = drizzle(sqlite, { schema });
            db.insert(schema.playlists).values({ id: 'p', name: 'Synthetic source', type: 'xtream' }).run();
            const legacy = { xtreamId: 42, contentType: 'movie', snapshot: { title: 'Synthetic movie' } };
            const upgraded = { ...legacy, snapshot: { ...legacy.snapshot, releaseYear: 1895 } };
            await restoreXtreamFavorites(db, 'p', [legacy]);
            const beforeRemoval = db.select().from(schema.favorites).all().length;
            db.delete(schema.favorites).run();
            await restoreXtreamFavorites(db, 'p', [upgraded]);
            const afterRetry = db.select().from(schema.favorites).all().length;
            await restoreXtreamFavorites(db, 'p', [upgraded], undefined, 'synthetic-new-backup');
            const year = db.select().from(schema.favorites).get()?.releaseYear;
            console.log(JSON.stringify({ beforeRemoval, afterRetry, year }));
            sqlite.close();
        `;
        const result = execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        );
        expect(JSON.parse(result)).toEqual({
            beforeRemoval: 1,
            afterRetry: 0,
            year: 1895,
        });
    });

    it('relinks a local favorite with a different catalog year without discarding its saved year', () => {
        const script = `
            const assert = await import('node:assert/strict');
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const base = './apps/electron-backend/src/app/database/operations/';
            const { __databaseConnectionTestHooks: hooks } = await import('./libs/shared/database/src/lib/connection.ts');
            const { createFavoriteTestCatalog } = await import(base + 'testing/favorites-test-catalog.ts');
            const { addFavorite, getFavorites, isFavorite } = await import(base + 'favorites.operations.ts');
            const { persistContentMetadataIfMissing } = await import(base + 'content-metadata.operations.ts');
            const { deleteXtreamContent } = await import(base + 'xtream.operations.ts');
            const { setAppState } = await import(base + 'playlist.operations.ts');
            const sqlite = new Database(':memory:');
            hooks.createTables(sqlite);
            hooks.runMigrations(sqlite);
            const db = drizzle(sqlite, { schema });
            db.insert(schema.playlists).values({ id: 'p', name: 'Synthetic source', type: 'xtream' }).run();
            const catalog = createFavoriteTestCatalog(db);
            const complete = () => setAppState(db, 'xtream-import-status:p:movie', 'completed');
            const saved = async () => (await getFavorites(db, 'p'))[0];
            await catalog(1, 7, 'Synthetic original');
            await persistContentMetadataIfMissing(db, 1, { tmdbId: 123, releaseYear: 2001 });
            await addFavorite(db, 1, 'p');
            const original = await saved();
            await deleteXtreamContent(db, 'p');
            await catalog(2, 7, 'Synthetic original', 'movie', 'p', { tmdbId: 123, releaseYear: 2000 });
            await complete();
            const relinked = await saved();
            assert.strictEqual(relinked.id, 2);
            assert.strictEqual(relinked.catalog_status, 'present');
            assert.strictEqual(relinked.release_year, 2001);
            assert.strictEqual(relinked.favorite_id, original.favorite_id);
            assert.strictEqual(await isFavorite(db, 2, 'p'), true);
            await catalog(3, 7, 'Synthetic competing item', 'movie', 'p', { tmdbId: 456, releaseYear: 2000 });
            await complete();
            assert.strictEqual((await saved()).catalog_missing_reason, 'identity_conflict');
            assert.strictEqual(await isFavorite(db, 2, 'p'), false);
            await catalog(4, 7, 'Synthetic exact original', 'movie', 'p', { tmdbId: 123, releaseYear: 2001 });
            await complete();
            assert.strictEqual((await saved()).id, 4);
            sqlite.close();
        `;
        expect(() =>
            execFileSync(
                createRequire(__filename)('electron'),
                ['--import', 'tsx', '--eval', script],
                {
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        TSX_TSCONFIG_PATH: resolve(
                            process.cwd(),
                            'tsconfig.base.json'
                        ),
                    },
                }
            )
        ).not.toThrow();
    });

    it.each([
        'refresh',
        'empty',
        'restore',
        'identity',
        'collision',
        'snapshot',
        'restore-snapshot',
        'scope',
        'lock',
        'lock-duplicate',
        'receipt',
        'conflict-latch',
        'conflict-migration',
        'compatible-actions',
    ])(
        '%s preserves the saved favorite independently of catalog rows',
        (scenario) => {
            const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-favorites-'));
            try {
                expect(
                    execFileSync(
                        createRequire(__filename)('electron'),
                        [
                            '--import',
                            'tsx',
                            resolve(__dirname, 'testing/favorites-durable.ts'),
                            scenario,
                        ],
                        {
                            cwd: process.cwd(),
                            encoding: 'utf8',
                            timeout: 30_000,
                            env: {
                                ...process.env,
                                ELECTRON_RUN_AS_NODE: '1',
                                IPTVNATOR_E2E_DATA_DIR: dataDir,
                                TSX_TSCONFIG_PATH: resolve(
                                    process.cwd(),
                                    'tsconfig.base.json'
                                ),
                            },
                        }
                    )
                ).toBe('favorites verified');
            } finally {
                rmSync(dataDir, { recursive: true, force: true });
            }
        },
        35_000
    );
});
