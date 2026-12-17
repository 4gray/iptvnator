import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('mutates legacy M3U membership on SQLite without reading or rewriting its payload', () => {
    const operation = pathToFileURL(
        resolve(__dirname, 'm3u-favorites.operations.ts')
    ).href;
    const script = `
        const assert = (await import('node:assert/strict')).default;
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const codec = await import('@iptvnator/shared/database/app-playlist');
        const { parseAppPlaylist } = codec.default ?? codec;
        const { mutateM3uFavorites: mutate } = await import(${JSON.stringify(operation)});
        const statements = [];
        const sqlite = new Database(':memory:', { verbose: sql => statements.push(sql) });
        // Minimal SQLite schema: the operation must not depend on unrelated metadata columns.
        sqlite.exec('CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, type TEXT, favorites TEXT, payload TEXT, recently_viewed TEXT)');
        const db = drizzle(sqlite, { schema });
        const url = 'https://streams.example.test/a';
        const neighbor = 'https://streams.example.test/b';
        const payload = JSON.stringify({ playlist: { items: [{ url, raw: 'x'.repeat(1000000) }] }, favorites: ['stale'] });
        const insert = sqlite.prepare('INSERT INTO playlists VALUES (?, ?, ?, ?, ?, ?)');
        for (const [id,type,favorites] of [['source','m3u-file',JSON.stringify([neighbor,'legacy',url,url])],['empty','m3u-url',null],['broken','m3u-text','bad json'],['null-state','m3u-text','null'],['portal','xtream','[]']]) insert.run(id,'Synthetic source',type,favorites,payload,'[]');
        const read = () => sqlite.prepare('SELECT * FROM playlists WHERE id = ?').get('source');
        statements.length = 0;
        const added = mutate(db, 'source', { kind: 'add', url, channelId: 'legacy' });
        assert.deepEqual(added, { _id: 'source', favorites: [neighbor,url] });
        assert.ok(!statements.some(sql => /payload/i.test(sql)));
        assert.equal(read().payload, payload);
        assert.equal(read().recently_viewed, '[]');
        assert.deepEqual(parseAppPlaylist(read()).favorites, [neighbor,url]);
        const changes = () => sqlite.prepare('SELECT total_changes() AS n').get().n;
        const previous = changes();
        mutate(db, 'source', { kind: 'add', url });
        assert.equal(changes(), previous);
        assert.deepEqual(mutate(db, 'source', { kind: 'remove', url }).favorites, [neighbor]);
        assert.deepEqual(mutate(db, 'source', { kind: 'remove', url }).favorites, [neighbor]);
        mutate(db, 'source', { kind: 'add', url });
        assert.deepEqual(mutate(db, 'source', { kind: 'reorder', channelIds: [url,'removed'] }).favorites, [url,neighbor]);
        // A newly added neighbor survives a stale order request, a removed one stays removed.
        mutate(db, 'source', { kind: 'remove', url: neighbor });
        assert.deepEqual(mutate(db, 'source', { kind: 'reorder', channelIds: [neighbor,url] }).favorites, [url]);
        for (const id of ['empty','broken','null-state']) assert.deepEqual(mutate(db,id,{kind:'add',url}).favorites,[url]);
        for (const id of ['missing','portal']) assert.throws(() => mutate(db,id,{kind:'add',url}));
        for (const action of [null, {}, {kind:'add',url:''}, {kind:'remove',url:4}, {kind:'reorder',channelIds:[1]}]) assert.throws(() => mutate(db,'source',action));
        const beforeFailure = read();
        sqlite.exec("CREATE TRIGGER fail_write AFTER UPDATE OF favorites ON playlists BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
        assert.throws(() => mutate(db,'source',{kind:'add',url:neighbor}));
        assert.deepEqual(read(),beforeFailure);
        sqlite.exec('DROP TRIGGER fail_write');
        sqlite.prepare('DELETE FROM playlists WHERE id = ?').run('source');
        assert.throws(() => mutate(db,'source',{kind:'add',url}));
        assert.equal(read(),undefined);
        sqlite.close();
        process.stdout.write('ok');
    `;
    expect(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        )
    ).toBe('ok');
});
