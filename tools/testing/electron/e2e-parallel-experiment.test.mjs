import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    planPair,
    verifyExperimentSuites,
    verifyExperimentProvenance,
    verifyDiscoveryPartition,
    verifyPilotPair,
    verifyPilotProvenance,
    validateWipContext,
    weights,
} from './e2e-parallel-experiment.mjs';

function fixture() {
    const specs = Array.from({ length: 16 }, (_, i) => ({
        id: `test-${i}`,
        file: `fixture-${i}.e2e.ts`,
        tests: [
            {
                projectId: 'electron',
                expectedStatus: i === 2 ? 'skipped' : 'passed',
                results: [{ status: i === 2 ? 'skipped' : 'passed' }],
            },
        ],
    }));
    const make = (total) =>
        Array.from({ length: total }, (_, i) => ({
            path: `shard-${i + 1}/results.json`,
            shard: { current: i + 1, total },
            report: {
                suites: [
                    {
                        specs: specs.slice(
                            i * (16 / total),
                            (i + 1) * (16 / total)
                        ),
                    },
                ],
            },
        }));
    return {
        baseline: structuredClone(make(4)),
        experiment: structuredClone(make(8)),
        discovery: { suites: [{ specs: structuredClone(specs) }] },
    };
}

test('eight children across four pairs never share mutable addresses or output', () => {
    const lanes = [1, 2, 3, 4].flatMap((pair) =>
        planPair(pair, '/reports', '/private', {
            PORT: '9999',
            DISPLAY: ':0',
            XAUTHORITY: 'old',
            DBUS_SESSION_BUS_ADDRESS: 'old',
            IPTVnator_unchanged: 'example',
            IPTVnator_test: 'safe',
            IPTVNATOR_E2E_SOURCE_SYNC: '1',
        })
    );
    assert.deepEqual(
        lanes.map((l) => l.shard),
        [1, 2, 3, 4, 5, 6, 7, 8]
    );
    assert.equal(
        new Set(lanes.flatMap((l) => [l.env.MOCK_PORT, l.env.XTREAM_MOCK_PORT]))
            .size,
        16
    );
    for (const key of [
        'home',
        'tmp',
        'run',
        'result',
        'report',
        'artifacts',
        'display',
        'time',
    ]) {
        assert.equal(new Set(lanes.map((l) => l[key])).size, 8, key);
    }
    for (const lane of lanes) {
        assert.equal(lane.env.HOST, '127.0.0.1');
        for (const key of [
            'PORT',
            'DISPLAY',
            'XAUTHORITY',
            'DBUS_SESSION_BUS_ADDRESS',
            'IPTVNATOR_E2E_SOURCE_SYNC',
        ])
            assert.equal(lane.env[key], undefined);
        assert.equal(lane.env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS, '1');
    }
    assert.throws(() => planPair(0, '/reports', '/private'), /pair/);
    assert.throws(() => planPair(5, '/reports', '/private'), /pair/);
});

test('identical full four-shard baseline and eight-shard experiment are accepted', () => {
    const { baseline, experiment, discovery } = fixture();
    assert.equal(verifyExperimentSuites(baseline, experiment, discovery), 16);
});

for (const [name, corrupt] of [
    ['missing shard', (f) => f.experiment.pop()],
    ['duplicate shard', (f) => (f.experiment[1].shard.current = 1)],
    ['mixed totals', (f) => (f.experiment[1].shard.total = 4)],
    [
        'duplicate identity',
        (f) => (f.experiment[1].report.suites[0].specs[0].id = 'test-0'),
    ],
    [
        'missing exact identity',
        (f) => (f.experiment[1].report.suites[0].specs[0].id = 'unknown'),
    ],
    [
        'changed skip',
        (f) =>
            (f.experiment[0].report.suites[0].specs[0].tests[0].expectedStatus =
                'skipped'),
    ],
    [
        'changed outcome',
        (f) =>
            (f.experiment[0].report.suites[0].specs[0].tests[0].results[0].status =
                'failed'),
    ],
    [
        'increased retries',
        (f) =>
            f.experiment[0].report.suites[0].specs[0].tests[0].results.unshift({
                status: 'failed',
            }),
    ],
    [
        'baseline omitted test',
        (f) => f.baseline[0].report.suites[0].specs.pop(),
    ],
]) {
    test(`qualification rejects ${name}`, () => {
        const f = fixture();
        corrupt(f);
        assert.throws(() =>
            verifyExperimentSuites(f.baseline, f.experiment, f.discovery)
        );
    });
}

const expectedHead = 'a'.repeat(40);
function records() {
    return [1, 2, 3, 4].map((pair) => ({
        schema: 1,
        head: expectedHead,
        runId: '100',
        weights,
        pair,
        cancelled: false,
        results: [
            { shard: 2 * pair - 1, code: 0, signal: null },
            { shard: 2 * pair, code: 0, signal: null },
        ],
    }));
}

test('provenance requires all exact successful pairs from one head and run', () => {
    verifyExperimentProvenance(records(), expectedHead);
    for (const mutate of [
        (r) => r.pop(),
        (r) => (r[3].pair = 1),
        (r) => (r[0].head = 'b'.repeat(40)),
        (r) => (r[0].runId = '101'),
        (r) => (r[0].results[1].code = 1),
        (r) => (r[0].cancelled = true),
        (r) => (r[0].results[1].shard = 3),
        (r) => (r[0].weights = '1:1:1:1:1:1:1:1'),
    ]) {
        const r = records();
        mutate(r);
        assert.throws(() => verifyExperimentProvenance(r, expectedHead));
    }
});

test('pilot verifies the complete discovery partition but only claims selected pair execution', () => {
    const f = fixture();
    assert.equal(verifyDiscoveryPartition(f.discovery, f.experiment), 16);
    const selected = f.experiment.slice(2, 4);
    assert.equal(
        verifyPilotPair(f.experiment, selected, structuredClone(selected), 2),
        4
    );
    const damaged = structuredClone(f.experiment);
    damaged[0].report.suites[0].specs[0].tests[0].expectedStatus = 'skipped';
    assert.throws(
        () => verifyDiscoveryPartition(f.discovery, damaged),
        /Discovery partition/
    );
    assert.throws(
        () =>
            verifyPilotPair(
                f.experiment,
                selected,
                [selected[0], selected[0]],
                2
            ),
        /matching subshards/
    );
    assert.throws(
        () =>
            verifyPilotPair(
                f.experiment,
                selected,
                f.experiment.slice(4, 6),
                2
            ),
        /matching subshards/
    );
    const extraRetry = structuredClone(selected);
    extraRetry[0].report.suites[0].specs[0].tests[0].results.unshift({
        status: 'failed',
    });
    assert.throws(
        () => verifyPilotPair(f.experiment, selected, extraRetry, 2),
        /increased retries/
    );
});

test('pilot modes must be exact-head same-run successful pair provenance', () => {
    const sourceHead = 'c'.repeat(40);
    const base = 'd'.repeat(40);
    const eventBase = 'e'.repeat(40);
    const upstreamHead = 'f'.repeat(40);
    const context = {
        mergeSha: expectedHead,
        headSha: sourceHead,
        baseSha: base,
        eventBaseSha: eventBase,
        upstreamSha: upstreamHead,
        runId: records()[1].runId,
        runAttempt: '1',
    };
    const serial = {
        sourceHead,
        base,
        pr: 2932,
        ...records()[1],
        schema: 2,
        eventBase,
        upstreamHead,
        mode: 'serial',
        elapsedMs: 1000,
        runAttempt: '1',
    };
    const parallel = {
        sourceHead,
        base,
        pr: 2932,
        ...records()[1],
        schema: 2,
        eventBase,
        upstreamHead,
        mode: 'parallel',
        elapsedMs: 600,
        runAttempt: '1',
    };
    verifyPilotProvenance(serial, parallel, context, 2);
    for (const bad of [
        { ...parallel, mode: 'serial' },
        { ...parallel, runId: 'other' },
        { ...parallel, runAttempt: '2' },
        { ...parallel, elapsedMs: 0 },
        { ...parallel, head: 'b'.repeat(40) },
        { ...parallel, sourceHead: 'b'.repeat(40) },
        { ...parallel, base: 'b'.repeat(40) },
        { ...parallel, eventBase: 'b'.repeat(40) },
        { ...parallel, upstreamHead: 'b'.repeat(40) },
        { ...parallel, schema: 1 },
        { ...parallel, pr: 2933 },
        { ...parallel, pair: 1 },
        {
            ...parallel,
            results: [{ shard: 3, code: 1, signal: null }, parallel.results[1]],
        },
    ])
        assert.throws(() => verifyPilotProvenance(serial, bad, context, 2));
});

test('runtime guard requires exact WIP repo/branch/PR and both checked-out merge parents', () => {
    const mergeSha = 'a'.repeat(40),
        headSha = 'b'.repeat(40),
        baseSha = 'c'.repeat(40);
    const event = {
        number: 2932,
        repository: { full_name: '4gray/iptvnator' },
        pull_request: {
            number: 2932,
            head: {
                sha: headSha,
                ref: 'review/ci-parallel-gates',
                repo: { full_name: 'keodime/iptvnator' },
            },
            base: {
                sha: baseSha,
                ref: 'master',
                repo: { full_name: '4gray/iptvnator' },
            },
        },
    };
    const env = {
        CI: 'true',
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_REPOSITORY: '4gray/iptvnator',
        GITHUB_REF: 'refs/pull/2932/merge',
        GITHUB_SHA: mergeSha,
        GITHUB_HEAD_REF: 'review/ci-parallel-gates',
        GITHUB_BASE_REF: 'master',
        GITHUB_RUN_ID: '123',
        GITHUB_RUN_ATTEMPT: '1',
        RUNNER_TEMP: '/runner',
    };
    const actual = {
        head: mergeSha,
        parents: [baseSha, headSha],
        upstreamSha: baseSha,
        isAncestor: (from, to) => from === to,
    };
    assert.deepEqual(validateWipContext(event, env, actual, 'linux'), {
        mergeSha,
        headSha,
        baseSha,
        eventBaseSha: baseSha,
        upstreamSha: baseSha,
        runId: '123',
        runAttempt: '1',
    });
    const updatedBase = 'd'.repeat(40);
    const upstreamSha = 'e'.repeat(40);
    const updated = {
        ...actual,
        parents: [updatedBase, headSha],
        upstreamSha,
        isAncestor: (from, to) =>
            (from === baseSha && to === updatedBase) ||
            (from === updatedBase && to === upstreamSha),
    };
    assert.deepEqual(validateWipContext(event, env, updated, 'linux'), {
        mergeSha,
        headSha,
        baseSha: updatedBase,
        eventBaseSha: baseSha,
        upstreamSha,
        runId: '123',
        runAttempt: '1',
    });
    // Merely reading the event is insufficient: each ancestry link is required.
    for (const bad of [
        { ...updated, isAncestor: () => false },
        {
            ...updated,
            isAncestor: (from, to) => from === baseSha && to === updatedBase,
        },
        {
            ...updated,
            isAncestor: (from, to) =>
                from === updatedBase && to === upstreamSha,
        },
        { ...updated, upstreamSha: headSha },
        { ...updated, parents: [headSha, updatedBase] },
    ])
        assert.throws(() => validateWipContext(event, env, bad, 'linux'));
    for (const badEnv of [
        { GITHUB_EVENT_NAME: 'workflow_dispatch' },
        { GITHUB_REF: 'refs/pull/2933/merge' },
        { GITHUB_REPOSITORY: 'keodime/iptvnator' },
        { GITHUB_HEAD_REF: 'another-branch' },
        { GITHUB_BASE_REF: 'dev' },
        { GITHUB_SHA: headSha },
        { GITHUB_ACTIONS: 'false' },
    ]) {
        assert.throws(() =>
            validateWipContext(event, { ...env, ...badEnv }, actual, 'linux')
        );
    }
    for (const mutate of [
        (e) => (e.number = 2933),
        (e) => (e.pull_request.head.repo.full_name = 'someone/iptvnator'),
        (e) => (e.pull_request.head.ref = 'other'),
        (e) => (e.pull_request.head.sha = 'd'.repeat(40)),
        (e) => (e.pull_request.base.sha = 'd'.repeat(40)),
    ]) {
        const bad = structuredClone(event);
        mutate(bad);
        assert.throws(() => validateWipContext(bad, env, actual, 'linux'));
    }
    assert.throws(() =>
        validateWipContext(
            event,
            env,
            { ...actual, parents: [headSha, baseSha] },
            'linux'
        )
    );
    assert.throws(() => validateWipContext(event, env, actual, 'win32'));
});
