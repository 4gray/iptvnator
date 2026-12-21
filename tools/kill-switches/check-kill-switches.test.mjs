import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    compareVersions,
    evaluate,
    findSwitches,
} from './check-kill-switches.mjs';

const always = () => true;
const never = () => false;

test('finds environment switches and KILL_SWITCH string constants', () => {
    const source = [
        "const A = process.env['IPTVNATOR_DISABLE_SOMETHING'] !== '1';",
        'export const SOME_KILL_SWITCH_KEY =',
        "    'area:feature';",
        "const OTHER = 'IPTVNATOR_TRACE_DB';",
    ].join('\n');
    assert.deepEqual([...findSwitches(source)].sort(), [
        'IPTVNATOR_DISABLE_SOMETHING',
        'area:feature',
    ]);
});

test('compares versions numerically and ignores pre-release suffixes', () => {
    assert.equal(compareVersions('0.27.0', '0.28.0'), -1);
    assert.equal(compareVersions('0.28.0-beta.1', '0.28.0'), 0);
    assert.equal(compareVersions('0.30.0', '0.28.0'), 1);
    assert.equal(compareVersions('0.10.0', '0.9.0'), 1);
});

test('reports a switch missing from the registry', () => {
    const { errors } = evaluate(
        [],
        new Set(['IPTVNATOR_DISABLE_X']),
        always,
        '0.26.0'
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /IPTVNATOR_DISABLE_X: kill switch is not in/);
});

test('reports a registered switch that production code no longer has', () => {
    const { errors } = evaluate(
        [{ name: 'gone:key', removeIn: '0.28.0' }],
        new Set(),
        never,
        '0.26.0'
    );
    assert.match(errors[0], /gone:key: no longer in production code/);
});

test('accepts a hand-registered switch that is only mentioned in code', () => {
    const { errors } = evaluate(
        [
            {
                name: 'IPTVNATOR_TITLE_INDEX_REBUILD_AT_STARTUP',
                removeIn: '0.29.0',
            },
        ],
        new Set(),
        always,
        '0.26.0'
    );
    assert.deepEqual(errors, []);
});

test('fails once the version reaches removeIn and warns one release ahead', () => {
    const registry = [{ name: 'a:key', removeIn: '0.28.0' }];
    const found = new Set(['a:key']);
    assert.deepEqual(evaluate(registry, found, always, '0.26.0'), {
        errors: [],
        notices: [],
    });
    assert.deepEqual(evaluate(registry, found, always, '0.27.0').notices, [
        'a:key: remove before 0.28.0',
    ]);
    assert.match(
        evaluate(registry, found, always, '0.28.0').errors[0],
        /a:key: due for removal in 0.28.0 and the version is 0.28.0/
    );
});

test('rejects a deadline that is not a release version', () => {
    for (const removeIn of ['0.28.x', '0.28', '', undefined]) {
        const { errors } = evaluate(
            [{ name: 'a:key', removeIn }],
            new Set(['a:key']),
            always,
            '0.28.0'
        );
        assert.equal(errors.length, 1, String(removeIn));
        assert.match(errors[0], /removeIn must be a release version/);
    }
});

test('never fails a switch kept on purpose', () => {
    const registry = [{ name: 'IPTVNATOR_DISABLE_KEEP', removeIn: null }];
    const found = new Set(['IPTVNATOR_DISABLE_KEEP']);
    assert.deepEqual(evaluate(registry, found, always, '9.0.0').errors, []);
});
