import { buildSync } from 'esbuild';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
    buildCatalogueInWorker,
    catalogueWorkerBundlePath,
} from './catalogue-worker';

const worker = 'apps/web-backend/src/app/storage/catalogue-index.worker.ts';
const launcher = 'apps/web-backend/src/app/storage/catalogue-worker.ts';

describe('catalogue worker packaging', () => {
    it('interrupts a real worker during its first batch without publishing an index', async () => {
        const controller = new AbortController();
        const cancelled = new Error('Synthetic cancellation');
        const pending = buildCatalogueInWorker(
            [{ stream_id: 1, name: 'Synthetic title' }],
            [],
            {
                source: { kind: 'xtream', id: 'synthetic', title: 'Synthetic' },
                kind: 'movie',
                key: 'synthetic',
                revision: 1,
                now: Date.now(),
            },
            controller.signal
        );
        controller.abort(cancelled);
        await expect(pending).rejects.toBe(cancelled);
    });
    it('keeps a standalone backend worker beside its bundled main', () => {
        const root = join('dist', 'apps', 'web-backend');
        expect(catalogueWorkerBundlePath(root)).toBe(
            join(root, 'app', 'storage', 'catalogue-index.worker.cjs')
        );
    });

    it('loads the real bundled worker and its SQLite package from an unpacked hosted resource layout', async () => {
        const parent = realpathSync(tmpdir());
        const directory = mkdtempSync(
            join(parent, 'iptvnator-catalogue-worker-')
        );
        try {
            const archive = join(directory, 'app.asar');
            const unpacked = join(directory, 'app.asar.unpacked');
            const hosted = join(archive, 'hosted-backend');
            const workerEntry = catalogueWorkerBundlePath(hosted);
            expect(workerEntry).toBe(
                join(
                    unpacked,
                    'hosted-backend',
                    'app',
                    'storage',
                    'catalogue-index.worker.cjs'
                )
            );
            const requireFromTest = createRequire(__filename);
            const sqlite = dirname(
                requireFromTest.resolve('better-sqlite3/package.json')
            );
            // Simulate Electron's virtual archive-side native package mapping for
            // the hosted main; the Worker itself must resolve only the real
            // unpacked package next to its executable entry.
            cpSync(sqlite, join(archive, 'node_modules', 'better-sqlite3'), {
                recursive: true,
            });
            cpSync(sqlite, join(unpacked, 'node_modules', 'better-sqlite3'), {
                recursive: true,
            });
            expect(
                createRequire(workerEntry).resolve(
                    'better-sqlite3/package.json'
                )
            ).toBe(
                join(unpacked, 'node_modules', 'better-sqlite3', 'package.json')
            );
            const launcherEntry = join(hosted, 'catalogue-worker.cjs');
            for (const [entry, output] of [
                [launcher, launcherEntry],
                [worker, workerEntry],
            ]) {
                buildSync({
                    entryPoints: [resolve(entry)],
                    outfile: output,
                    bundle: true,
                    platform: 'node',
                    target: 'node22',
                    format: 'cjs',
                    external: ['better-sqlite3'],
                    tsconfig: resolve('tsconfig.base.json'),
                });
            }
            // A separate process releases native DLL handles before Windows
            // removes the synthetic package directory.
            const probe = `
                const build = require(process.argv[1]).buildCatalogueInWorker;
                (async () => {
                    const index = await build([{stream_id: 7, name: 'Synthetic packaged title'}], [], {
                        source: {kind: 'xtream', id: 'synthetic', title: 'Synthetic source'},
                        kind: 'movie', key: 'synthetic', revision: 1, now: Date.now()
                    }, new AbortController().signal);
                    try { console.log(index.db.prepare('SELECT body FROM titles').get().body); }
                    finally { index.db.close(); }
                })().catch(error => { console.error(error); process.exitCode = 1; });
            `;
            const { stdout } = await promisify(execFile)(
                process.execPath,
                ['-e', probe, launcherEntry],
                {
                    windowsHide: true,
                    timeout: 10000,
                    env: { ...process.env, NODE_PATH: '' },
                }
            );
            expect(JSON.parse(stdout)).toMatchObject({
                stream_id: 7,
                name: 'Synthetic packaged title',
            });
        } finally {
            const owned = realpathSync(directory);
            expect(dirname(owned)).toBe(parent);
            expect(
                owned.startsWith(join(parent, 'iptvnator-catalogue-worker-'))
            ).toBe(true);
            rmSync(owned, { recursive: true, force: true });
        }
    }, 20000);
});
