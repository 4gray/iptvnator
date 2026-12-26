import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    ALLOWED,
    collectFindings,
    findManifestFindings,
    findSourceFindings,
    isRuntimeSource,
} from './check-side-effect-free-libs.mjs';

const kinds = (findings) => findings.map(({ kind }) => kind);

test('a manifest must declare sideEffects false', () => {
    assert.deepEqual(
        findManifestFindings('libs/package.json', '{"sideEffects": false}'),
        []
    );
    assert.deepEqual(
        kinds(findManifestFindings('libs/a/package.json', '{"name": "a"}')),
        ['manifest']
    );
    assert.deepEqual(
        kinds(
            findManifestFindings(
                'libs/a/package.json',
                '{"sideEffects": ["*.css"]}'
            )
        ),
        ['manifest']
    );
    assert.deepEqual(kinds(findManifestFindings('libs/a/package.json', '{')), [
        'manifest',
    ]);
});

test('declarations, exports and type-only code are not import-time effects', () => {
    const source = `
        'use strict';
        import { signalStore } from '@ngrx/signals';
        import type { A } from './a';
        import 'video.js/dist/plugin';
        export * from './b';
        export const Store = signalStore();
        const table = new Map([[1, 2]]);
        export function run() { table.clear(); }
        export class Service { static readonly instances = register(); }
        export enum Kind { A }
        declare global { interface Window { x: number } }
    `;
    assert.deepEqual(findSourceFindings('libs/a/src/a.ts', source, {}), []);
});

test('a bare import of a workspace module is reported', () => {
    const findings = findSourceFindings(
        'libs/a/src/a.ts',
        "import './register';\nimport '@iptvnator/services';\n",
        {}
    );
    assert.deepEqual(kinds(findings), ['bare-import', 'bare-import']);
    assert.equal(findings[1].line, 2);
});

test('statements that run at import time are reported', () => {
    const source = `
        register();
        window.flag = true;
        if (ready) { start(); }
        for (const item of items) { use(item); }
        try { boot(); } catch {}
    `;
    assert.deepEqual(
        kinds(findSourceFindings('libs/a/src/a.ts', source, {})),
        Array(5).fill('top-level-statement')
    );
});

test('an allowed statement is kept, and only in its own file', () => {
    const [file, [statement]] = Object.entries(ALLOWED)[0];
    assert.deepEqual(findSourceFindings(file, `${statement}\n`), []);
    assert.deepEqual(
        kinds(findSourceFindings('libs/a/src/a.ts', `${statement}\n`)),
        ['top-level-statement']
    );
});

test('test-only files are not runtime sources', () => {
    for (const file of [
        'libs/a/src/a.spec.ts',
        'libs/a/src/a.spec-fixtures.ts',
        'libs/a/src/testing/fake.ts',
        'libs/a/jest.config.ts',
        'libs/a/src/test-setup.ts',
        'libs/a/src/a.d.ts',
    ]) {
        assert.equal(isRuntimeSource(file), false, file);
    }
    assert.equal(isRuntimeSource('libs/a/src/a.component.ts'), true);
});

test('the workspace libraries act on nothing at import time', async () => {
    const rootDir = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../..'
    );
    const { findings, manifests, sources } = await collectFindings(rootDir);
    assert.deepEqual(findings, []);
    assert.ok(manifests >= 6);
    assert.ok(sources > 1000);
});
