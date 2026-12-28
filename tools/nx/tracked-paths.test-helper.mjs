import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

export function testTrackedPaths(listScannedFiles) {
    test('preserves paths Git quotes and skips specs', async (t) => {
        const cwd = await mkdtemp(path.join(os.tmpdir(), 'guard-paths-'));
        t.after(() => rm(cwd, { recursive: true, force: true }));
        execFileSync('git', ['init', '-q'], { cwd });
        execFileSync('git', ['config', 'core.quotePath', 'true'], { cwd });

        const sources = ['libs/пример.ts'];
        if (process.platform !== 'win32') sources.push('libs/line\nbreak.ts');
        await mkdir(path.join(cwd, 'libs'));
        for (const file of [...sources, 'libs/пример.spec.ts']) {
            await writeFile(path.join(cwd, file), '');
        }
        execFileSync('git', ['add', 'libs'], { cwd });

        assert.deepEqual(listScannedFiles(cwd).sort(), sources.sort());
    });
}
