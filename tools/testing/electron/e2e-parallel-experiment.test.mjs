import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:net';
import { once } from 'node:events';
import {
    planPair,
    portsForShard,
    verifyExperimentSuites,
    verifyExperimentProvenance,
    verifyDiscoveryPartition,
    verifyPilotPair,
    verifyPilotProvenance,
    validateWipContext,
    verifyQualifiedResults,
    verifyQualifiedProvenance,
    weights,
    standardPlan,
    expandedPlan,
    selectPairPlan,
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
        new Set(
            lanes.flatMap((l) => [
                l.env.MOCK_PORT,
                l.env.XTREAM_MOCK_PORT,
                l.env.SOURCE_SYNC_PORT,
            ])
        ).size,
        24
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
        assert.equal(lane.env.SOURCE_SYNC_PORT, String(3340 + lane.shard));
        for (const [key, value] of Object.entries(portsForShard(lane.shard)))
            assert.equal(lane.env[key], value);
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
        prNumber: 2932,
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

test('runtime guard requires exact upstream PR number/ref and both checked-out merge parents', () => {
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
        prNumber: 2932,
        mergeSha,
        headSha,
        baseSha,
        eventBaseSha: baseSha,
        upstreamSha: baseSha,
        runId: '123',
        runAttempt: '1',
    });
    const fork = structuredClone(event);
    fork.number = fork.pull_request.number = 2935;
    fork.pull_request.head.repo.full_name = 'another-owner/iptvnator';
    fork.pull_request.head.ref = 'feature/other';
    const forkEnv = {
        ...env,
        GITHUB_REF: 'refs/pull/2935/merge',
        GITHUB_HEAD_REF: 'feature/other',
    };
    assert.equal(
        validateWipContext(fork, forkEnv, actual, 'linux').prNumber,
        2935
    );
    assert.throws(() => validateWipContext(fork, env, actual, 'linux'));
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
        prNumber: 2932,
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
        { GITHUB_EVENT_NAME: 'pull_request_target' },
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
        (e) => (e.pull_request.head.repo.full_name = ''),
        (e) => (e.pull_request.base.repo.full_name = 'foreign/iptvnator'),
        (e) => (e.pull_request.base.ref = 'dev'),
        (e) => (e.pull_request.number = 2933),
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

test('full qualification verifies every discovered outcome and exact subshard', () => {
    const { discovery, experiment } = fixture();
    const manifests = structuredClone(experiment);
    assert.equal(verifyQualifiedResults(discovery, experiment, manifests), 16);
    const corrupt = [
        (reports) => reports.pop(),
        (reports) =>
            (reports[0].report.suites[0].specs[0].tests[0].results = []),
        (reports) =>
            (reports[0].report.suites[0].specs[0].tests[0].results = [
                { status: 'interrupted' },
            ]),
        (reports) =>
            (reports[0].report.suites[0].specs[0].tests[0].results = Array(
                4
            ).fill({ status: 'passed' })),
        (reports) => {
            const a = reports[0].report.suites[0].specs;
            reports[0].report.suites[0].specs =
                reports[1].report.suites[0].specs;
            reports[1].report.suites[0].specs = a;
        },
        (reports) =>
            Object.assign(reports[0].report.suites[0].specs[0].tests[0], {
                expectedStatus: 'skipped',
                results: [{ status: 'skipped' }],
            }),
    ];
    for (const damage of corrupt) {
        const copy = structuredClone(experiment);
        damage(copy);
        assert.throws(() => verifyQualifiedResults(discovery, copy, manifests));
    }
    const skipped = structuredClone(experiment);
    Object.assign(skipped[0].report.suites[0].specs[0].tests[0], {
        expectedStatus: 'skipped',
        results: [{ status: 'skipped' }],
        annotations: [
            {
                type: 'skip',
                description: 'runtime capability missing',
                location: { file: 'fixture.e2e.ts' },
            },
        ],
    });
    assert.equal(verifyQualifiedResults(discovery, skipped, manifests), 16);
});

test('full qualification rejects wrong run, base, witness, pair, interruption or terminal failure', () => {
    const context = {
        prNumber: 2932,
        mergeSha: 'a'.repeat(40),
        headSha: 'b'.repeat(40),
        baseSha: 'c'.repeat(40),
        eventBaseSha: 'd'.repeat(40),
        upstreamSha: 'e'.repeat(40),
        runId: '1',
        runAttempt: '1',
        isAncestor: (a, b) =>
            a === b || (a === 'c'.repeat(40) && b === 'e'.repeat(40)),
    };
    const records = Array.from({ length: 4 }, (_, i) => ({
        schema: 2,
        head: context.mergeSha,
        sourceHead: context.headSha,
        base: context.baseSha,
        eventBase: context.eventBaseSha,
        upstreamHead: context.upstreamSha,
        runId: context.runId,
        runAttempt: context.runAttempt,
        pr: 2932,
        mode: 'parallel',
        weights,
        pair: i + 1,
        cancelled: false,
        finalFailures: 0,
        ports: [1, 2].map((n) => ({
            shard: i * 2 + n,
            ...portsForShard(i * 2 + n),
        })),
        cleanup: [1, 2].map((n) => ({
            shard: i * 2 + n,
            released: true,
            display: { final: { lock: false, socket: false } },
        })),
        results: [
            { shard: i * 2 + 1, code: 0, signal: null },
            { shard: i * 2 + 2, code: 0, signal: null },
        ],
    }));
    verifyQualifiedProvenance(records, context);
    const otherPR = { ...context, prNumber: 2935 };
    verifyQualifiedProvenance(
        records.map((record) => ({ ...record, pr: 2935 })),
        otherPR
    );
    assert.throws(() => verifyQualifiedProvenance(records, otherPR));
    for (const wrong of [
        { runId: '2' },
        { runAttempt: '2' },
        { pr: 2935 },
        { base: 'f'.repeat(40) },
        { upstreamHead: 'f'.repeat(40) },
        { pair: 2 },
        { cancelled: true },
        { finalFailures: 1 },
        { ports: undefined },
        {
            ports: [
                records[0].ports[0],
                {
                    ...records[0].ports[1],
                    SOURCE_SYNC_PORT: records[0].ports[0].SOURCE_SYNC_PORT,
                },
            ],
        },
        {
            ports: [
                { ...records[0].ports[0], MOCK_PORT: '3335' },
                records[0].ports[1],
            ],
        },
        { cleanup: undefined },
        {
            cleanup: [
                { shard: 1, released: false, error: 'occupied' },
                records[0].cleanup[1],
            ],
        },
        {
            cleanup: [
                {
                    shard: 1,
                    released: true,
                    display: { final: { lock: true, socket: false } },
                },
                records[0].cleanup[1],
            ],
        },
        { mode: 'serial' },
        {
            results: [
                { shard: 1, code: 1, signal: null },
                { shard: 2, code: 0, signal: null },
            ],
        },
    ])
        assert.throws(() =>
            verifyQualifiedProvenance(
                [{ ...records[0], ...wrong }, ...records.slice(1)],
                context
            )
        );
    assert.throws(() => verifyQualifiedProvenance(records.slice(1), context));
});

test('shared listener port RED and distinct listener ports GREEN without using a fixed host port', async () => {
    const first = createServer();
    const sibling = createServer();
    try {
        first.listen(0, '127.0.0.1');
        await once(first, 'listening');
        const occupied = first.address().port;
        sibling.listen(occupied, '127.0.0.1');
        await assert.rejects(once(sibling, 'listening'), {
            code: 'EADDRINUSE',
        });
        sibling.listen(0, '127.0.0.1');
        await once(sibling, 'listening');
        assert.notEqual(sibling.address().port, occupied);
        assert.ok(first.listening && sibling.listening);
    } finally {
        await Promise.all(
            [first, sibling]
                .filter((s) => s.listening)
                .map(
                    (s) =>
                        new Promise((done, fail) =>
                            s.close((err) => (err ? fail(err) : done()))
                        )
                )
        );
    }
});

test('expanded plan requires exact public PR branch and standard Linux x64', () => {
    const event = {
        number: 2999,
        repository: { full_name: '4gray/iptvnator' },
        pull_request: {
            number: 2999,
            head: { ref: 'review/ci-standard-shard-pilot', repo: { full_name: 'keodime/iptvnator' } },
            base: { ref: 'master', repo: { full_name: '4gray/iptvnator' } },
            labels: [],
        },
    };
    const env = {
        CI_STANDARD_PARALLEL_PILOT: 'true',
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_REPOSITORY: '4gray/iptvnator',
        GITHUB_BASE_REF: 'master',
        GITHUB_HEAD_REF: event.pull_request.head.ref,
        GITHUB_REF: 'refs/pull/2999/merge',
        RUNNER_ARCH: 'X64',
    };
    assert.equal(selectPairPlan(event, env, 'linux'), expandedPlan);
    assert.equal(selectPairPlan(undefined, {}, 'win32'), standardPlan);
    for (const change of [
        { RUNNER_ARCH: 'ARM64' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' },
        { GITHUB_REPOSITORY: 'foreign/iptvnator' }, { GITHUB_REF: 'refs/pull/2998/merge' },
        { GITHUB_HEAD_REF: 'other' }, { GITHUB_BASE_REF: 'other' },
    ]) assert.throws(() => selectPairPlan(event, { ...env, ...change }, 'linux'));
    for (const change of [
        { labels: [{ name: 'cross-platform-e2e' }] },
        { labels: [{ name: 'package-build' }] },
        { head: { ...event.pull_request.head, repo: { full_name: 'other/iptvnator' } } },
        { base: { ...event.pull_request.base, ref: 'other' } },
        { number: 123 },
    ]) assert.throws(() => selectPairPlan({ ...event, pull_request: { ...event.pull_request, ...change } }, env, 'linux'));
    assert.throws(() => selectPairPlan(event, env, 'darwin'));
});

test('six pairs have twelve unique children and 36 disjoint exact port identities', () => {
    const lanes = Array.from({ length: 6 }, (_, i) =>
        planPair(i + 1, '/reports', '/isolated', {}, expandedPlan)).flat();
    assert.deepEqual(lanes.map((lane) => lane.shard), Array.from({ length: 12 }, (_, i) => i + 1));
    const ports = lanes.flatMap((lane) => Object.values(portsForShard(lane.shard, expandedPlan)));
    assert.equal(new Set(ports).size, 36);
    for (const lane of lanes) {
        assert.equal(lane.total, 12);
        assert.equal(lane.env.PWTEST_SHARD_WEIGHTS, expandedPlan.weights);
    }
    assert.throws(() => planPair(7, '/reports', '/isolated', {}, expandedPlan));
    assert.throws(() => planPair(5, '/reports', '/isolated'));
});

test('expanded discovery and execution reject missing, duplicate and wrong-lane identities', () => {
    const specs = Array.from({ length: 24 }, (_, i) => ({
        id: 'expanded-' + i, file: 'fixture.e2e.ts',
        tests: [{ projectId: 'electron', expectedStatus: 'passed', results: [{ status: 'passed' }] }],
    }));
    const discovery = { suites: [{ specs }] };
    const cohorts = Array.from({ length: 12 }, (_, i) => ({
        path: 'lane-' + i,
        shard: { current: i + 1, total: 12 },
        report: { suites: [{ specs: structuredClone(specs.slice(i * 2, i * 2 + 2)) }] },
    }));
    assert.equal(verifyDiscoveryPartition(discovery, cohorts, expandedPlan), 24);
    assert.equal(verifyQualifiedResults(discovery, cohorts, cohorts, expandedPlan), 24);
    assert.throws(() => verifyDiscoveryPartition(discovery, cohorts.slice(1), expandedPlan));
    assert.throws(() => verifyDiscoveryPartition(discovery, [...cohorts.slice(1), cohorts[1]], expandedPlan));
    const wrong = structuredClone(cohorts);
    [wrong[0].report, wrong[1].report] = [wrong[1].report, wrong[0].report];
    assert.throws(() => verifyQualifiedResults(discovery, wrong, cohorts, expandedPlan));
    assert.throws(() => verifyQualifiedResults(discovery, cohorts, cohorts.slice(1), expandedPlan));
});
