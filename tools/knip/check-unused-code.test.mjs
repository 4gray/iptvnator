import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    collectFindings,
    compareWithBaseline,
    loweredBaseline,
} from './check-unused-code.mjs';

const report = {
    issues: [
        {
            file: 'libs/a/src/dead.ts',
            files: [{ name: 'libs/a/src/dead.ts' }],
            exports: [],
            types: [],
        },
        {
            file: 'libs/a/src/util.ts',
            files: [],
            exports: [{ name: 'unusedHelper', line: 3 }],
            types: [{ name: 'UnusedShape', line: 9 }],
            enumMembers: [],
            duplicates: [[{ name: 'Foo' }, { name: 'default' }]],
        },
    ],
};

test('collects unused files and ratchet keys without line numbers', () => {
    const { files, keys } = collectFindings(report);
    assert.deepEqual(files, ['libs/a/src/dead.ts']);
    assert.deepEqual(keys, [
        'libs/a/src/util.ts duplicates Foo|default',
        'libs/a/src/util.ts exports unusedHelper',
        'libs/a/src/util.ts types UnusedShape',
    ]);
});

test('reports new findings and fixed ones still in the baseline', () => {
    const baseline = [
        'libs/a/src/util.ts exports unusedHelper',
        'libs/b/src/gone.ts exports removedLongAgo',
    ];
    const keys = [
        'libs/a/src/util.ts exports unusedHelper',
        'libs/a/src/util.ts types UnusedShape',
    ];
    assert.deepEqual(compareWithBaseline(keys, baseline), {
        added: ['libs/a/src/util.ts types UnusedShape'],
        stale: ['libs/b/src/gone.ts exports removedLongAgo'],
    });
});

test('update only drops fixed entries and never adds new ones', () => {
    const baseline = ['a exports x', 'b exports y'];
    assert.deepEqual(
        loweredBaseline(['a exports x', 'c exports z'], baseline),
        ['a exports x']
    );
});
