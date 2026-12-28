import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
    isFinalUnexpected,
    recordFinalFailure,
    countFinalFailures,
} from './e2e-pair-failure-budget.mjs';

test('shared PR budget counts final unexpected tests, not transient retry failures', () => {
    const spec = { retries: 2, expectedStatus: 'passed' };
    assert.equal(
        isFinalUnexpected(spec, { retry: 0, status: 'failed' }),
        false
    );
    assert.equal(
        isFinalUnexpected(spec, { retry: 2, status: 'passed' }),
        false
    );
    assert.equal(
        isFinalUnexpected(spec, { retry: 2, status: 'skipped' }),
        false
    );
    assert.equal(
        isFinalUnexpected(spec, { retry: 2, status: 'interrupted' }),
        false
    );
    assert.equal(isFinalUnexpected(spec, { retry: 2, status: 'failed' }), true);
    assert.equal(
        isFinalUnexpected(spec, { retry: 2, status: 'timedOut' }),
        true
    );
    assert.equal(
        isFinalUnexpected(
            { ...spec, expectedStatus: 'failed' },
            { retry: 2, status: 'failed' }
        ),
        false
    );
    assert.equal(
        isFinalUnexpected(
            { ...spec, expectedStatus: 'failed' },
            { retry: 2, status: 'passed' }
        ),
        true
    );
});

test('shared marker count deduplicates each final test and reaches three across lanes', () => {
    const root = mkdtempSync(join(tmpdir(), 'e2e-pair-budget-'));
    try {
        assert.equal(countFinalFailures(root), 0);
        assert.equal(recordFinalFailure(root, 'lane-1-test-1'), 1);
        assert.equal(recordFinalFailure(root, 'lane-1-test-1'), 1);
        assert.equal(recordFinalFailure(root, 'lane-2-test-1'), 2);
        assert.equal(recordFinalFailure(root, 'lane-1-test-2'), 3);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
