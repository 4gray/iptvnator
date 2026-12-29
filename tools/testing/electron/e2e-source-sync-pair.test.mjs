import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { planSourcePair, verifySourcePair } from './e2e-source-sync-pair.mjs';

test('source-sync pair shares only frontend and installed browser binaries, not backend, mocks or roots', () => {
    const lanes = planSourcePair('/reports', '/private', {
        PLAYWRIGHT_BROWSERS_PATH: '/runner/browsers',
    });
    assert.equal(lanes.length, 2);
    for (const field of [
        'MOCK_PORT',
        'XTREAM_MOCK_PORT',
        'SOURCE_SYNC_PORT',
        'HOME',
        'TMPDIR',
        'XDG_RUNTIME_DIR',
    ]) {
        assert.notEqual(lanes[0].env[field], lanes[1].env[field], field);
    }
    assert.equal(
        lanes[0].env.SOURCE_SYNC_WEB_PORT,
        lanes[1].env.SOURCE_SYNC_WEB_PORT
    );
    assert.equal(lanes[0].env.PLAYWRIGHT_BROWSERS_PATH, '/runner/browsers');
    assert.equal(lanes[1].env.PLAYWRIGHT_BROWSERS_PATH, '/runner/browsers');
    assert.throws(() => planSourcePair('/reports', '/private', {}));
});

const spec = (id) => ({
    id,
    tests: [
        {
            projectId: 'electron',
            expectedStatus: 'passed',
            results: [{ status: 'passed' }],
        },
    ],
});
const report = (ids) => ({ suites: [{ specs: ids.map(spec) }] });
const pair = () =>
    [1, 2].map((n) => ({
        shard: { current: n, total: 2 },
        report: report(['test-' + n]),
    }));
test('source-sync confirms exact ordinary discovery, exact shard identity, final results and retry bounds', () => {
    const discovery = report(['test-1', 'test-2']);
    assert.equal(verifySourcePair(discovery, pair()), 2);
    assert.equal(verifySourcePair(discovery, pair(), pair()), 2);
    for (const corrupt of [
        (r) => r.pop(),
        (r) => (r[0].report.suites[0].specs[0].id = 'other'),
        (r) => (r[0].report.suites[0].specs[0].tests[0].results = []),
        (r) =>
            (r[0].report.suites[0].specs[0].tests[0].results = [
                { status: 'interrupted' },
            ]),
        (r) =>
            (r[0].report.suites[0].specs[0].tests[0].results = Array(4).fill({
                status: 'passed',
            })),
        (r) =>
            (r[0].report.suites[0].specs[0].tests[0].expectedStatus =
                'skipped'),
    ]) {
        const results = pair();
        corrupt(results);
        assert.throws(() => verifySourcePair(discovery, pair(), results));
    }
});

test('source-sync WIP qualification reuses only existing job, required name and opposite ordinary condition', () => {
    const workflow = parse(
        readFileSync(
            new URL(
                '../../../.github/workflows/e2e-tests.yaml',
                import.meta.url
            ),
            'utf8'
        )
    );
    const job = workflow.jobs['electron-source-sync-e2e'];
    assert.equal(job.name, 'Electron source-sync E2E on Ubuntu');
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.equal(job.needs, 'build-electron-e2e');
    const old = job.steps.find((s) => s.name === 'Run source-sync E2E Tests');
    const paired = job.steps.find(
        (s) => s.name === 'Qualify paired source-sync E2E'
    );
    assert.equal(old.if, "env.WIP_ELECTRON_PAIR != 'true'");
    assert.equal(paired.if, "env.WIP_ELECTRON_PAIR == 'true'");
    assert.match(old.run, /--max-failures=.*'3'/);
    assert.match(paired.run, /e2e-source-sync-pair.mjs/);
    assert.equal(
        job.steps.find(
            (s) => s.name === 'Upload paired source-sync test results'
        ).with.name,
        job.steps.find((s) => s.name === 'Upload source-sync test results').with
            .name
    );
});

test('source-sync keeps display preflight immediate and waits only after both children exit', () => {
    const source = readFileSync(
        new URL('./e2e-source-sync-pair.mjs', import.meta.url),
        'utf8'
    );
    const preflight = source.indexOf('assertDisplayVacant(lane.display)');
    const exited = source.indexOf(
        'await Promise.all(groups.map((g) => g.result))'
    );
    const postflight = source.indexOf(
        'await waitForDisplayRelease(lane.display)'
    );
    assert.ok(preflight >= 0 && preflight < exited && exited < postflight);
    assert.equal(
        source.match(/waitForDisplayRelease\(lane.display\)/g)?.length,
        1
    );
});
