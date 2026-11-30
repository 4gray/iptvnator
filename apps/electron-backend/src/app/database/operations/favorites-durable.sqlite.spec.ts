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
            const { readFileSync } = await import('node:fs');
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const base = './apps/electron-backend/src/app/database/operations/';
            const { __databaseConnectionTestHooks: hooks } = await import('./libs/shared/database/src/lib/connection.ts');
            const { createFavoriteTestCatalog } = await import(base + 'testing/favorites-test-catalog.ts');
            const { addFavorite, getFavorites, isFavorite } = await import(base + 'favorites.operations.ts');
            const { getContentByXtreamId } = await import(base + 'content-identity-lookup.ts');
            const { saveContent } = await import(base + 'content.operations.ts');
            const { persistContentMetadataIfMissing } = await import(base + 'content-metadata.operations.ts');
            const { deleteXtreamContent } = await import(base + 'xtream.operations.ts');
            const { setAppState } = await import(base + 'playlist.operations.ts');
            const sqlite = new Database(':memory:');
            sqlite.exec(readFileSync('./libs/shared/database/src/lib/testing/fixtures/v0.24.0-schema.sql', 'utf8'));
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('older', 'Synthetic legacy source', 'xtream')");
            sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (11, 'older', 'Synthetic category', 'movies', 11)");
            sqlite.exec("INSERT INTO content (id, category_id, title, xtream_id, type, tmdb_id, release_year) VALUES (11, 11, 'Synthetic legacy film', 11, 'movie', 321, 1995)");
            hooks.createTables(sqlite);
            hooks.runMigrations(sqlite);
            hooks.runMigrations(sqlite);
            const db = drizzle(sqlite, { schema });
            assert.deepEqual(sqlite.prepare('SELECT release_year, catalog_release_year FROM content WHERE id = 11').get(), { release_year: 1995, catalog_release_year: null });
            db.insert(schema.playlists).values({ id: 'p', name: 'Synthetic source', type: 'xtream' }).run();
            const catalog = createFavoriteTestCatalog(db);
            const complete = () => setAppState(db, 'xtream-import-status:p:movie', 'completed');
            const saved = async () => (await getFavorites(db, 'p'))[0];
            await catalog(1, 7, 'Synthetic original');
            await persistContentMetadataIfMissing(db, 1, { tmdbId: 123, releaseYear: 2001 });
            await addFavorite(db, 1, 'p');
            const original = await saved();
            await deleteXtreamContent(db, 'p');
            await catalog(2, 7, 'Synthetic original', 'movie', 'p', { tmdbId: 123, catalogReleaseYear: 2000 });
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
            for (const reverse of [false, true]) {
                await deleteXtreamContent(db, 'p');
                db.insert(schema.categories).values([8, 9].map((xtreamId) => ({
                    playlistId: 'p', name: 'Synthetic category', type: 'movies', xtreamId,
                }))).run();
                const currentRows = [
                    { stream_id: 7, category_id: 8, name: 'Synthetic returning title', tmdb_id: 123, releaseDate: '2001-01-01' },
                    { stream_id: 7, category_id: 9, name: 'Synthetic conflicting title', tmdb_id: 456, releaseDate: '2001-01-01' },
                ];
                await saveContent(db, 'p', reverse ? currentRows.reverse() : currentRows, 'movie');
                await complete();
                const matching = await getContentByXtreamId(db, 7, 'p', 'movie', { tmdbId: 123, releaseYear: 2001 });
                const conflicting = await getContentByXtreamId(db, 7, 'p', 'movie', { tmdbId: 456, releaseYear: 2001 });
                assert.strictEqual(matching.catalog_release_year, 2001);
                assert.strictEqual(matching.release_year, null);
                assert.strictEqual((await saved()).catalog_status, 'present');
                assert.strictEqual((await saved()).id, matching.id);
                assert.strictEqual((await saved()).title, original.title);
                assert.strictEqual((await saved()).release_year, 2001);
                assert.strictEqual((await saved()).favorite_id, original.favorite_id);
                assert.strictEqual(db.select().from(schema.favorites).get().identityConflict, false);
                assert.strictEqual(await isFavorite(db, matching.id, 'p'), true);
                assert.strictEqual(await isFavorite(db, conflicting.id, 'p'), false);
            }
            await catalog(4, 7, 'Synthetic exact original', 'movie', 'p', { tmdbId: 123, releaseYear: 2001 });
            await complete();
            assert.strictEqual((await saved()).id, 4);
            await deleteXtreamContent(db, 'p');
            db.insert(schema.categories).values({ playlistId: 'p', name: 'Synthetic category', type: 'movies', xtreamId: 8 }).run();
            await saveContent(db, 'p', [{ stream_id: 7, category_id: 8, name: 'Synthetic original', releaseDate: '2000-01-01' }], 'movie');
            await complete();
            const current = await getContentByXtreamId(db, 7, 'p', 'movie', { tmdbId: 123, releaseYear: 2001 });
            assert.ok(current, 'played details must still resolve the typed catalog row');
            await persistContentMetadataIfMissing(db, current.id, { tmdbId: 123, releaseYear: 2001 });
            assert.strictEqual((await saved()).catalog_status, 'present');
            assert.strictEqual((await saved()).favorite_id, original.favorite_id);
            assert.strictEqual((await saved()).release_year, 2001);
            await deleteXtreamContent(db, 'p');
            await catalog(20, 7, 'Synthetic matching film', 'movie', 'p', { tmdbId: 123, releaseYear: 2000 });
            await catalog(21, 7, 'Synthetic same-TMDB duplicate', 'movie', 'p', { tmdbId: 123, releaseYear: 2002 });
            await catalog(22, 7, 'Synthetic different-TMDB duplicate', 'movie', 'p', { tmdbId: 456, releaseYear: 2000 });
            await complete();
            assert.strictEqual((await saved()).catalog_missing_reason, 'identity_conflict');
            const proof = { tmdbId: 123, releaseYear: 2001, corroboratingCatalogYear: 2000 };
            await persistContentMetadataIfMissing(db, 21, proof);
            await persistContentMetadataIfMissing(db, 22, proof);
            assert.strictEqual((await saved()).id, null);
            await persistContentMetadataIfMissing(db, 20, proof);
            assert.strictEqual((await saved()).id, 20);
            assert.strictEqual((await saved()).release_year, 2001);
            assert.strictEqual((await saved()).favorite_id, original.favorite_id);
            assert.strictEqual(await isFavorite(db, 20, 'p'), true);
            assert.strictEqual(await isFavorite(db, 21, 'p'), false);
            assert.strictEqual(await isFavorite(db, 22, 'p'), false);
            assert.strictEqual((await getContentByXtreamId(db, 7, 'p', 'movie', proof)).id, 20);
            assert.strictEqual((await getContentByXtreamId(db, 7, 'p', 'movie', { releaseYear: 2001 })), null);
            await catalog(23, 7, 'Synthetic exact match', 'movie', 'p', { tmdbId: 123, releaseYear: 2001 });
            assert.strictEqual((await saved()).id, 23);
            assert.strictEqual((await getContentByXtreamId(db, 7, 'p', 'movie', proof)).id, 23);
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
