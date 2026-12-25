import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubStep, scrubTarget } from '@iptvnator/tv/util';

test('single presses move ten seconds and holding speeds up', () => {
    assert.equal(scrubStep(1), 10);
    let previous = 0;
    for (let presses = 1; presses <= 40; presses++) {
        assert.ok(scrubStep(presses) >= previous);
        previous = scrubStep(presses);
    }
    assert.equal(previous, 120);
});

test('scrubbing stays inside the title', () => {
    assert.equal(scrubTarget(100, 1, 1, 3600), 110);
    assert.equal(scrubTarget(4, -1, 1, 3600), 0);
    assert.equal(scrubTarget(3595, 1, 30, 3600), 3600);
});
