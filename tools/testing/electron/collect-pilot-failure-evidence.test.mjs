import assert from 'node:assert/strict';
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    readFileSync,
    existsSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectFailureEvidence } from './collect-pilot-failure-evidence.mjs';

test('copies only bounded failure diagnostics from designated pair lanes', () => {
    const root = mkdtempSync(join(tmpdir(), 'electron-pilot-evidence-'));
    try {
        const folder = join(root, 'parallel/pair-2/shard-3/artifacts/failure');
        mkdirSync(folder, { recursive: true });
        for (const name of [
            'error-context.md',
            'test-failed-1.png',
            'trace.zip',
            'video.webm',
            'credentials.json',
        ]) {
            writeFileSync(join(folder, name), 'synthetic');
        }
        const foreign = join(root, 'parallel/pair-2/shard-5/artifacts');
        mkdirSync(foreign, { recursive: true });
        writeFileSync(join(foreign, 'trace.zip'), 'outside pair');
        for (let i = 2; i < 30; i++) {
            writeFileSync(
                join(folder, 'test-failed-' + i + '.png'),
                'synthetic'
            );
        }
        const result = collectFailureEvidence(root);
        assert.equal(result.copied, 24);
        assert.equal(result.entries.length, 31);
        assert.ok(
            result.entries.find((e) => e.name.endsWith('error-context.md'))
                .copied
        );
        assert.ok(
            !result.entries.some((e) =>
                /credentials|video|shard-5/.test(e.name)
            )
        );
        assert.equal(
            existsSync(
                join(
                    root,
                    'failure-evidence/parallel/pair-2/shard-3/artifacts/failure/video.webm'
                )
            ),
            false
        );
        assert.deepEqual(
            JSON.parse(
                readFileSync(
                    join(root, 'failure-evidence/manifest.json'),
                    'utf8'
                )
            ),
            result
        );
        assert.throws(() => collectFailureEvidence(root), /already exists/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('large trace is omitted, with explicit manifest entry', () => {
    const root = mkdtempSync(join(tmpdir(), 'electron-pilot-evidence-'));
    try {
        const folder = join(root, 'serial/pair-2/shard-4/artifacts/failure');
        mkdirSync(folder, { recursive: true });
        writeFileSync(
            join(folder, 'trace.zip'),
            Buffer.alloc(33 * 1024 * 1024)
        );
        const result = collectFailureEvidence(root);
        assert.equal(result.copied, 0);
        assert.equal(result.entries[0].copied, false);
        assert.equal(result.entries[0].bytes, 33 * 1024 * 1024);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
