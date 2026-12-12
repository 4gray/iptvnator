import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    compareWithBaseline,
    fitsUnder,
    loweredBaseline,
    measuredValue,
} from './check-function-size.mjs';

test('reads the measured value from both rule messages', () => {
    assert.equal(
        measuredValue(
            "Function 'load' has a complexity of 27. Maximum allowed is 20."
        ),
        27
    );
    assert.equal(
        measuredValue(
            "Function 'withContent' has too many lines (1350). Maximum allowed is 150."
        ),
        1350
    );
    assert.equal(measuredValue('something else'), null);
});

test('a file fits while no function grows and none is added', () => {
    assert.equal(fitsUnder([30, 22], [31, 25]), true);
    assert.equal(fitsUnder([32, 22], [31, 25]), false);
    assert.equal(fitsUnder([30, 22, 21], [31, 25]), false);
    assert.equal(fitsUnder([21], undefined), false);
    assert.equal(fitsUnder([], undefined), true);
});

test('reports growth per file and rule', () => {
    const baseline = { 'a.ts': { complexity: [40] } };
    const findings = {
        'a.ts': { complexity: [41] },
        'b.ts': { 'max-lines-per-function': [200] },
    };
    assert.deepEqual(
        compareWithBaseline(findings, baseline).map(
            ({ file, rule }) => `${file} ${rule}`
        ),
        ['a.ts complexity', 'b.ts max-lines-per-function']
    );
});

test('update lowers fixed or shrunk entries and never raises one', () => {
    const baseline = {
        'a.ts': { complexity: [40, 30] },
        'b.ts': { complexity: [25] },
        'c.ts': { complexity: [22] },
    };
    const findings = {
        'a.ts': { complexity: [35] },
        'c.ts': { complexity: [24] },
    };
    assert.deepEqual(loweredBaseline(findings, baseline), {
        'a.ts': { complexity: [35] },
        'c.ts': { complexity: [22] },
    });
});
