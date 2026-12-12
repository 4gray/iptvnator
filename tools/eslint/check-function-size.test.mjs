import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    compareWithBaseline,
    fitsUnder,
    loweredBaseline,
    parseMessage,
} from './check-function-size.mjs';

test('reads the function label and value from both rule messages', () => {
    assert.deepEqual(
        parseMessage(
            "Async method 'loader' has a complexity of 27. Maximum allowed is 20."
        ),
        { label: "Async method 'loader'", value: 27 }
    );
    assert.deepEqual(
        parseMessage(
            "Function 'withContent' has too many lines (1350). Maximum allowed is 150."
        ),
        { label: "Function 'withContent'", value: 1350 }
    );
    assert.equal(parseMessage('something else'), null);
});

test('values fit while none grows and none is added', () => {
    assert.equal(fitsUnder([30, 22], [31, 25]), true);
    assert.equal(fitsUnder([32, 22], [31, 25]), false);
    assert.equal(fitsUnder([30, 22, 21], [31, 25]), false);
    assert.equal(fitsUnder([21], undefined), false);
});

test('a function is compared with itself, not with a removed neighbour', () => {
    const baseline = {
        'a.ts': {
            'max-lines-per-function': {
                "Function 'big'": [339],
                "Function 'small'": [235],
            },
        },
    };
    const findings = {
        'a.ts': { 'max-lines-per-function': { "Function 'small'": [300] } },
    };
    const { grown } = compareWithBaseline(findings, baseline);
    assert.deepEqual(
        grown.map(({ label, values, allowed }) => ({ label, values, allowed })),
        [{ label: "Function 'small'", values: [300], allowed: [235] }]
    );
});

test('a new offender fails and a shrunk one must be lowered', () => {
    const baseline = {
        'a.ts': { complexity: { "Function 'f'": [40] } },
    };
    const findings = {
        'a.ts': { complexity: { "Function 'f'": [35] } },
        'b.ts': { complexity: { 'Arrow function': [21] } },
    };
    const { grown, stale } = compareWithBaseline(findings, baseline);
    assert.deepEqual(
        grown.map(({ file }) => file),
        ['b.ts']
    );
    assert.deepEqual(
        stale.map(({ file, values }) => ({ file, values })),
        [{ file: 'a.ts', values: [35] }]
    );
});

test('an unchanged tree passes', () => {
    const tree = { 'a.ts': { complexity: { "Function 'f'": [40, 22] } } };
    assert.deepEqual(compareWithBaseline(tree, tree), {
        grown: [],
        stale: [],
    });
});

test('update lowers fixed or shrunk entries and never raises one', () => {
    const baseline = {
        'a.ts': { complexity: { "Function 'f'": [40, 30] } },
        'b.ts': { complexity: { "Function 'g'": [25] } },
        'c.ts': { complexity: { "Function 'h'": [22] } },
    };
    const findings = {
        'a.ts': { complexity: { "Function 'f'": [35] } },
        'c.ts': { complexity: { "Function 'h'": [24] } },
    };
    assert.deepEqual(loweredBaseline(findings, baseline), {
        'a.ts': { complexity: { "Function 'f'": [35] } },
        'c.ts': { complexity: { "Function 'h'": [22] } },
    });
});
