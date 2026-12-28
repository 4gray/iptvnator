import { execFileSync, spawn } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    countFinalFailures,
    failureLimit,
} from './e2e-pair-failure-budget.mjs';
import {
    assertDisplayVacant,
    waitForDisplayRelease,
} from './e2e-display-release.mjs';
import {
    findPlaywrightJsonReports,
    loadPlaywrightReports,
    verifyShardReports,
} from '../../coverage/e2e-shard-reports.mjs';

// Local experimental harness, deliberately not invoked by CI. No PR failure
// budget changes: qualification is unlimited/full-suite only, not a PR gate.
export const weights = '53:106:74:61:77:70:45:43';
export const shardTotal = 8;
const require = createRequire(import.meta.url);
export const standardPlan = Object.freeze({ total: shardTotal, weights });
export const expandedPlan = Object.freeze({
    total: 12,
    weights: '40:48:73:41:55:31:61:46:52:32:19:31',
});

export function selectPairPlan(event, env, platform) {
    if (env.CI_STANDARD_PARALLEL_PILOT !== 'true') return standardPlan;
    const pr = event?.pull_request;
    if (
        platform !== 'linux' || env.RUNNER_ARCH !== 'X64' ||
        env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'pull_request' ||
        env.GITHUB_REPOSITORY !== '4gray/iptvnator' ||
        event?.repository?.full_name !== '4gray/iptvnator' ||
        pr?.base?.repo?.full_name !== '4gray/iptvnator' ||
        pr?.base?.ref !== 'master' || env.GITHUB_BASE_REF !== 'master' ||
        pr?.head?.repo?.full_name !== 'keodime/iptvnator' ||
        pr?.head?.ref !== 'review/ci-standard-shard-pilot' ||
        pr?.labels?.some((label) => ['cross-platform-e2e', 'package-build'].includes(label.name)) ||
        env.GITHUB_HEAD_REF !== pr.head.ref ||
        !Number.isSafeInteger(pr.number) || pr.number <= 0 ||
        event.number !== pr.number || env.GITHUB_REF !== `refs/pull/${pr.number}/merge`
    ) throw new Error('Not the exact public standard shard pilot');
    return expandedPlan;
}

function currentPairPlan() {
    return selectPairPlan(
        process.env.CI_STANDARD_PARALLEL_PILOT === 'true'
            ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
            : undefined,
        process.env,
        process.platform
    );
}

export function portsForShard(shard, plan = standardPlan) {
    if (!Number.isInteger(shard) || shard < 1 || shard > plan.total)
        throw new Error('Invalid Electron subshard');
    return {
        MOCK_PORT: String(3320 + 2 * (shard - 1)),
        XTREAM_MOCK_PORT: String(3321 + 2 * (shard - 1)),
        SOURCE_SYNC_PORT: String((plan === expandedPlan ? 3380 : 3340) + shard),
    };
}

export function planPair(pair, root, privateRoot, environment = {}, plan = standardPlan) {
    if (!Number.isInteger(pair) || pair < 1 || pair > plan.total / 2) {
        throw new Error('pair must be an integer within the configured matrix');
    }
    return [2 * pair - 1, 2 * pair].map((shard) => {
        const lane = `shard-${shard}`;
        const home = join(privateRoot, lane, 'home');
        const tmp = join(privateRoot, lane, 'tmp');
        const run = join(privateRoot, lane, 'run');
        const result = join(root, lane, 'results');
        const report = join(root, lane, 'html');
        const artifacts = join(root, lane, 'artifacts');
        const env = { ...environment };
        for (const key of [
            'PORT',
            'DISPLAY',
            'XAUTHORITY',
            'DBUS_SESSION_BUS_ADDRESS',
            'IPTVNATOR_E2E_SOURCE_SYNC',
            'IPTVNATOR_E2E_HOSTED_SERVER',
            'IPTVNATOR_E2E_PACKAGED_EXECUTABLE',
            'IPTVNATOR_E2E_REQUIRE_PACKAGED_FRAME_COPY',
            'IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY',
        ]) {
            delete env[key];
        }
        Object.assign(env, {
            CI: 'true',
            HOST: '127.0.0.1',
            IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS: '1',
            ...portsForShard(shard, plan),
            HOME: home,
            TMPDIR: tmp,
            TMP: tmp,
            TEMP: tmp,
            XDG_CONFIG_HOME: join(home, 'config'),
            XDG_CACHE_HOME: join(home, 'cache'),
            XDG_DATA_HOME: join(home, 'data'),
            XDG_RUNTIME_DIR: run,
            PWTEST_SHARD_WEIGHTS: plan.weights,
            PLAYWRIGHT_HTML_OUTPUT_DIR: report,
            PLAYWRIGHT_JSON_OUTPUT_FILE: join(result, 'results.json'),
            PLAYWRIGHT_HTML_OPEN: 'never',
        });
        return {
            shard,
            total: plan.total,
            home,
            tmp,
            run,
            result,
            report,
            artifacts,
            env,
            display: String(100 + shard),
            time: join(root, lane, 'time.txt'),
        };
    });
}

function checkReports(reports, expectedTotal) {
    const check = verifyShardReports(reports);
    if (
        !check.ok ||
        reports.length !== expectedTotal ||
        reports.some(({ shard }) => shard?.total !== expectedTotal)
    ) {
        throw new Error(
            `Invalid ${expectedTotal}-shard suite: ${check.problems.join('; ')}`
        );
    }
}

function visitSuites(suites, callback) {
    for (const suite of suites ?? []) {
        for (const spec of suite.specs ?? []) {
            for (const test of spec.tests ?? []) callback(spec, test);
        }
        visitSuites(suite.suites, callback);
    }
}

function testMap(reports) {
    const result = new Map();
    for (const { report } of reports) {
        visitSuites(report.suites, (spec, test) => {
            if (!spec.id || !test.projectId)
                throw new Error('Missing exact test identity');
            const key = JSON.stringify([spec.id, test.projectId]);
            if (result.has(key)) throw new Error(`Duplicate test ${key}`);
            result.set(key, test);
        });
    }
    if (!result.size) throw new Error('No discovered tests');
    return result;
}

export function verifyExperimentSuites(baseline, experiment, discovery) {
    checkReports(baseline, 4);
    checkReports(experiment, 8);
    return verifySameOutcomes(
        baseline,
        experiment,
        testMap([{ report: discovery }])
    );
}

function verifySameOutcomes(baseline, experiment, expected) {
    const before = testMap(baseline);
    const after = testMap(experiment);
    if (before.size !== expected.size || after.size !== expected.size) {
        throw new Error('Discovery, baseline and experiment counts differ');
    }
    for (const [key, discovered] of expected) {
        const a = before.get(key);
        const b = after.get(key);
        if (!a || !b) throw new Error(`Missing exact test ${key}`);
        if (
            a.expectedStatus !== b.expectedStatus ||
            (discovered.expectedStatus === 'skipped' &&
                b.expectedStatus !== 'skipped')
        ) {
            throw new Error(`Changed expected test status ${key}`);
        }
        const last = (test) => test.results?.at(-1)?.status;
        if (a.expectedStatus === 'skipped') {
            if (last(a) !== 'skipped' || last(b) !== 'skipped') {
                throw new Error(`Changed skip status ${key}`);
            }
        } else if (
            a.expectedStatus !== 'passed' ||
            last(a) !== 'passed' ||
            last(b) !== 'passed' ||
            b.results.length > a.results.length
        ) {
            throw new Error(`Regression or increased retries: ${key}`);
        }
    }
    return expected.size;
}

export function verifyDiscoveryPartition(discovery, shards, plan = standardPlan) {
    checkReports(shards, plan.total);
    const expected = testMap([{ report: discovery }]);
    const discovered = testMap(shards);
    if (expected.size !== discovered.size)
        throw new Error('Discovery partition count mismatch');
    for (const [key, test] of expected) {
        if (discovered.get(key)?.expectedStatus !== test.expectedStatus) {
            throw new Error(`Discovery partition omitted or changed ${key}`);
        }
    }
    return expected.size;
}

export function verifyPilotPair(discoveryShards, serial, parallel, pair) {
    const wanted = [2 * pair - 1, 2 * pair];
    const selected = discoveryShards.filter(({ shard }) =>
        wanted.includes(shard?.current)
    );
    for (const reports of [selected, serial, parallel]) {
        const actual = reports
            .map(({ shard }) => (shard?.total === 8 ? shard.current : 0))
            .sort((a, b) => a - b);
        if (actual.length !== 2 || actual.some((n, i) => n !== wanted[i])) {
            throw new Error(
                'Pilot must contain exactly its two matching subshards'
            );
        }
    }
    return wanted.reduce(
        (count, shard) =>
            count +
            verifySameOutcomes(
                serial.filter((entry) => entry.shard.current === shard),
                parallel.filter((entry) => entry.shard.current === shard),
                testMap(
                    selected.filter((entry) => entry.shard.current === shard)
                )
            ),
        0
    );
}

async function assertLaneReleased(lane, postflight = false) {
    for (const port of [
        lane.env.MOCK_PORT,
        lane.env.XTREAM_MOCK_PORT,
        lane.env.SOURCE_SYNC_PORT,
    ]) {
        const probe = createServer();
        await new Promise((done, fail) => {
            probe.once('error', fail);
            probe.listen(Number(port), '127.0.0.1', () =>
                probe.close((error) => (error ? fail(error) : done()))
            );
        });
    }
    if (postflight) return waitForDisplayRelease(lane.display);
    assertDisplayVacant(lane.display);
}

function prepareLane(lane) {
    for (const path of [
        lane.home,
        lane.tmp,
        lane.run,
        lane.result,
        lane.report,
        lane.artifacts,
    ]) {
        mkdirSync(path, { recursive: true, mode: 0o700 });
    }
}

function launch(lane, cli, workspace, children) {
    const child = spawn(
        '/usr/bin/time',
        [
            '-v',
            '-o',
            lane.time,
            'dbus-run-session',
            '--',
            'xvfb-run',
            `--server-num=${lane.display}`,
            `--auth-file=${join(lane.run, 'xauthority')}`,
            '--server-args=-screen 0 1280x960x24',
            process.execPath,
            cli,
            'test',
            '--config=apps/electron-backend-e2e/playwright.config.ts',
            '--workers=1',
            `--shard=${lane.shard}/${lane.total}`,
            '--max-failures=3',
            '--reporter=list,html,json,' +
                join(
                    workspace,
                    'tools/testing/electron/e2e-pair-failure-budget.mjs'
                ),
            `--output=${lane.artifacts}`,
        ],
        { cwd: workspace, env: lane.env, stdio: 'inherit', detached: true }
    );
    children.add(child);
    return new Promise((done) => {
        let failed = false;
        child.once('error', (error) => {
            failed = true;
            console.error(error.message);
        });
        child.once('close', (code, signal) => {
            children.delete(child);
            done({ shard: lane.shard, code: failed ? 1 : code, signal });
        });
    });
}

export function validateWipContext(event, environment, actual, platform) {
    const pr = event?.pull_request;
    const prNumber = pr?.number;
    const mergeSha = environment.GITHUB_SHA;
    const headSha = pr?.head?.sha;
    const eventBaseSha = pr?.base?.sha;
    const baseSha = actual.parents?.[0];
    const upstreamSha = actual.upstreamSha;
    if (
        platform !== 'linux' ||
        environment.GITHUB_ACTIONS !== 'true' ||
        environment.CI !== 'true' ||
        environment.GITHUB_EVENT_NAME !== 'pull_request' ||
        environment.GITHUB_REPOSITORY !== '4gray/iptvnator' ||
        !Number.isSafeInteger(prNumber) ||
        prNumber <= 0 ||
        environment.GITHUB_REF !== `refs/pull/${prNumber}/merge` ||
        typeof pr?.head?.ref !== 'string' ||
        !pr.head.ref ||
        environment.GITHUB_HEAD_REF !== pr.head.ref ||
        environment.GITHUB_BASE_REF !== 'master' ||
        event?.number !== prNumber ||
        event?.repository?.full_name !== '4gray/iptvnator' ||
        typeof pr?.head?.repo?.full_name !== 'string' ||
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(
            pr?.head?.repo?.full_name ?? ''
        ) ||
        pr?.base?.repo?.full_name !== '4gray/iptvnator' ||
        pr?.base?.ref !== 'master' ||
        ![mergeSha, headSha, baseSha, eventBaseSha, upstreamSha].every((sha) =>
            /^[a-f0-9]{40}$/.test(sha ?? '')
        ) ||
        new Set([mergeSha, headSha, baseSha]).size !== 3 ||
        actual.head !== mergeSha ||
        actual.parents?.length !== 2 ||
        !actual.isAncestor(eventBaseSha, baseSha) ||
        !actual.isAncestor(baseSha, upstreamSha) ||
        actual.parents[1] !== headSha ||
        !environment.GITHUB_RUN_ID ||
        !environment.GITHUB_RUN_ATTEMPT ||
        !environment.RUNNER_TEMP
    ) {
        throw new Error('Not an exact upstream PR GitHub merge tree');
    }
    return {
        prNumber,
        mergeSha,
        headSha,
        baseSha,
        eventBaseSha,
        upstreamSha,
        runId: environment.GITHUB_RUN_ID,
        runAttempt: environment.GITHUB_RUN_ATTEMPT,
    };
}

function verifyWipContext() {
    if (process.platform !== 'linux' || !process.env.GITHUB_EVENT_PATH) {
        throw new Error(
            'Requires the opted-in ephemeral WIP PR GitHub Linux runner'
        );
    }
    const workspace = process.cwd();
    const git = (...args) =>
        execFileSync('git', args, { cwd: workspace, encoding: 'utf8' }).trim();
    const actual = {
        head: git('rev-parse', 'HEAD'),
        parents: git('show', '-s', '--format=%P', 'HEAD').split(/\s+/),
        upstreamSha: git('rev-parse', 'refs/remotes/pilot-upstream/master'),
        isAncestor(ancestor, descendant) {
            try {
                git('merge-base', '--is-ancestor', ancestor, descendant);
                return true;
            } catch {
                return false;
            }
        },
    };
    return validateWipContext(
        JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')),
        process.env,
        actual,
        process.platform
    );
}

async function run() {
    // Refuse real desktops, non-upstream PRs and non-GitHub environments.
    if (process.env.IPTVNATOR_EXPERIMENTAL_E2E !== '1')
        throw new Error('Explicit WIP pilot opt-in required');
    const context = verifyWipContext();
    const plan = currentPairPlan();
    if (availableParallelism() < 4 || totalmem() < 8 * 1024 ** 3) {
        throw new Error(
            'Insufficient runner CPU or memory for concurrency experiment'
        );
    }
    const pair = Number(process.argv[2]);
    const mode = process.argv[3] ?? 'parallel';
    if (mode !== 'parallel') throw new Error('Invalid qualification mode');
    const workspace = process.cwd();
    const root = resolve(
        workspace,
        'dist',
        'electron-e2e-experiment',
        mode,
        `pair-${pair}`
    );
    if (!Number.isInteger(pair) || pair < 1 || pair > plan.total / 2)
        throw new Error('Invalid WIP pair');
    mkdirSync(dirname(root), { recursive: true });
    mkdirSync(root, { mode: 0o700 }); // no stale/overwritten evidence
    const privateRoot = mkdtempSync(
        join(process.env.RUNNER_TEMP, 'electron-e2e-experiment-')
    );
    const lanes = planPair(pair, root, privateRoot, process.env, plan);
    const cli = require.resolve('@playwright/test/cli');
    const budgetDir = join(privateRoot, 'failure-budget');
    mkdirSync(budgetDir);
    lanes.forEach((lane) => {
        lane.env.IPTVNATOR_E2E_PAIR_FAILURE_BUDGET = budgetDir;
        lane.env.IPTVNATOR_E2E_PAIR_SUPERVISOR_PID = String(process.pid);
        prepareLane(lane);
    });
    await Promise.all(lanes.map((lane) => assertLaneReleased(lane)));
    const children = new Set();
    let cancelled = false;
    let killTimer;
    const signalAll = (signal) => {
        for (const child of children) {
            if (child.pid) {
                try {
                    process.kill(-child.pid, signal);
                } catch (error) {
                    if (error.code !== 'ESRCH') console.error(error.message);
                }
            }
        }
    };
    const cancel = (signal = 'SIGTERM') => {
        if (cancelled) return;
        cancelled = true;
        signalAll(signal === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
        killTimer = setTimeout(() => signalAll('SIGKILL'), 5000);
    };
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    const stopAtBudget = () => {
        if (countFinalFailures(budgetDir) >= failureLimit) cancel('SIGINT');
    };
    process.on('SIGUSR2', stopAtBudget);
    // The two children retain individual cap 3 as a backstop. The shared
    // budget stops both as soon as the third terminal failure is observed.
    // Already in-flight completions remain visible, never silently dropped.
    const failureWatch = setInterval(stopAtBudget, 50);
    const started = Date.now();
    let minFreeMemoryBytes = freemem();
    const memorySample = setInterval(() => {
        minFreeMemoryBytes = Math.min(minFreeMemoryBytes, freemem());
    }, 1000);
    try {
        const results = [];
        results.push(
            ...(await Promise.allSettled(
                lanes.map(async (lane) =>
                    launch(lane, cli, workspace, children)
                )
            ))
        );
        const cleanup = (
            await Promise.allSettled(
                lanes.map((lane) => assertLaneReleased(lane, true))
            )
        ).map((result, i) => ({
            shard: lanes[i].shard,
            released: result.status === 'fulfilled',
            ...(result.status === 'fulfilled'
                ? { display: result.value }
                : { error: String(result.reason) }),
        }));
        for (const check of cleanup) {
            if (!check.released) console.error(check.error);
        }
        const outcomes = results.map((result, index) =>
            result.status === 'fulfilled'
                ? result.value
                : {
                      shard: lanes[index].shard,
                      code: 1,
                      signal: null,
                      error: String(result.reason),
                  }
        );
        writeFileSync(
            join(root, 'experiment-provenance.json'),
            JSON.stringify(
                {
                    schema: 2,
                    head: context.mergeSha,
                    sourceHead: context.headSha,
                    base: context.baseSha,
                    eventBase: context.eventBaseSha,
                    upstreamHead: context.upstreamSha,
                    pr: context.prNumber,
                    runId: context.runId,
                    runAttempt: context.runAttempt,
                    pair,
                    mode,
                    weights: plan.weights,
                    cpus: availableParallelism(),
                    memoryBytes: totalmem(),
                    minFreeMemoryBytes,
                    elapsedMs: Date.now() - started,
                    results: outcomes,
                    ports: lanes.map((lane) => ({
                        shard: lane.shard,
                        MOCK_PORT: lane.env.MOCK_PORT,
                        XTREAM_MOCK_PORT: lane.env.XTREAM_MOCK_PORT,
                        SOURCE_SYNC_PORT: lane.env.SOURCE_SYNC_PORT,
                    })),
                    cleanup,
                    cancelled,
                    finalFailures: countFinalFailures(budgetDir),
                },
                null,
                2
            )
        );
        if (
            cancelled ||
            cleanup.some((check) => !check.released) ||
            countFinalFailures(budgetDir) !== 0 ||
            outcomes.length !== 2 ||
            outcomes.some(({ code, signal }) => code !== 0 || signal)
        )
            process.exitCode = 1;
    } finally {
        clearInterval(memorySample);
        clearInterval(failureWatch);
        clearTimeout(killTimer);
        process.removeListener('SIGINT', cancel);
        process.removeListener('SIGTERM', cancel);
        process.removeListener('SIGUSR2', stopAtBudget);
    }
}

export function verifyExperimentProvenance(records, expectedHead) {
    if (!/^[a-f0-9]{40}$/.test(expectedHead ?? '') || records.length !== 4) {
        throw new Error('Four experiment pair records and exact SHA required');
    }
    const pairs = new Set();
    const runIds = new Set();
    for (const record of records) {
        const { schema, head, pair, runId, cancelled, results } = record;
        if (
            schema !== 1 ||
            head !== expectedHead ||
            record.weights !== weights ||
            !Number.isInteger(pair) ||
            pair < 1 ||
            pair > 4 ||
            pairs.has(pair) ||
            typeof runId !== 'string' ||
            !runId ||
            cancelled !== false ||
            !Array.isArray(results) ||
            results.length !== 2 ||
            results.some(({ code, signal }) => code !== 0 || signal) ||
            results[0].shard !== 2 * pair - 1 ||
            results[1].shard !== 2 * pair
        ) {
            throw new Error(
                'Invalid, stale, duplicate or failed experiment pair'
            );
        }
        pairs.add(pair);
        runIds.add(runId);
    }
    if (runIds.size !== 1) throw new Error('Mixed experiment runs');
}

function provenanceFiles(root) {
    return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
        const path = join(root, entry.name);
        if (entry.isDirectory()) return provenanceFiles(path);
        return entry.isFile() && entry.name === 'experiment-provenance.json'
            ? [path]
            : [];
    });
}

export function verifyPilotProvenance(serial, parallel, context, pair) {
    const {
        prNumber,
        mergeSha: head,
        headSha: sourceHead,
        baseSha: base,
        eventBaseSha,
        upstreamSha,
        runId,
        runAttempt,
    } = context;
    for (const [record, mode] of [
        [serial, 'serial'],
        [parallel, 'parallel'],
    ]) {
        if (
            record.schema !== 2 ||
            record.head !== head ||
            record.sourceHead !== sourceHead ||
            record.base !== base ||
            record.eventBase !== eventBaseSha ||
            record.upstreamHead !== upstreamSha ||
            !Number.isSafeInteger(prNumber) ||
            prNumber <= 0 ||
            record.pr !== prNumber ||
            ![head, sourceHead, base, eventBaseSha, upstreamSha].every((sha) =>
                /^[a-f0-9]{40}$/.test(sha ?? '')
            ) ||
            new Set([head, sourceHead, base]).size !== 3 ||
            record.mode !== mode ||
            record.pair !== pair ||
            record.weights !== weights ||
            record.cancelled !== false ||
            typeof record.runId !== 'string' ||
            !record.runId ||
            record.runId !== runId ||
            !runAttempt ||
            record.runAttempt !== runAttempt ||
            !Number.isFinite(record.elapsedMs) ||
            record.elapsedMs <= 0 ||
            record.results?.length !== 2 ||
            record.results.some(
                ({ code, signal }, i) =>
                    code !== 0 ||
                    signal ||
                    record.results[i].shard !== 2 * pair - 1 + i
            )
        ) {
            throw new Error('Invalid, wrong-head or failed pilot provenance');
        }
    }
    if (
        serial.runId !== parallel.runId ||
        serial.runAttempt !== parallel.runAttempt ||
        !serial.runAttempt
    )
        throw new Error('Mixed pilot runs or attempts');
}

export function verifyQualifiedResults(discovery, reports, discoveryShards, plan = standardPlan) {
    checkReports(reports, plan.total);
    verifyDiscoveryPartition(discovery, discoveryShards, plan);
    for (const report of reports) {
        const declared = testMap(
            discoveryShards.filter(
                (entry) => entry.shard.current === report.shard.current
            )
        );
        const ran = testMap([report]);
        if (
            ran.size !== declared.size ||
            [...ran.keys()].some((key) => !declared.has(key))
        )
            throw new Error('Wrong full qualification subshard identity set');
    }
    const expected = testMap([{ report: discovery }]);
    const actual = testMap(reports);
    if (expected.size !== actual.size)
        throw new Error('Incomplete execution identity set');
    for (const [key, declared] of expected) {
        const ran = actual.get(key);
        if (!ran || !ran.results?.length)
            throw new Error('Missing outcome ' + key);
        const last = ran.results.at(-1);
        const annotatedSkip = ran.annotations?.some(
            (a) =>
                ['skip', 'fixme'].includes(a.type) &&
                a.description &&
                a.location?.file
        );
        if (declared.expectedStatus === 'skipped') {
            if (ran.expectedStatus !== 'skipped' || last.status !== 'skipped')
                throw new Error('Changed declared skip ' + key);
        } else if (ran.expectedStatus === 'skipped') {
            if (
                !annotatedSkip ||
                last.status !== 'skipped' ||
                ran.results.length !== 1
            )
                throw new Error('Unexplained runtime skip ' + key);
        } else if (
            ran.expectedStatus !== declared.expectedStatus ||
            ran.expectedStatus !== last.status ||
            ran.results.length > 3
        ) {
            throw new Error('Unexpected result or retry count ' + key);
        }
    }
    return expected.size;
}

export function verifyQualifiedProvenance(records, context, plan = standardPlan) {
    if (records.length !== plan.total / 2) throw new Error('Wrong number of pair records');
    const seen = new Set();
    for (const record of records) {
        if (
            record.schema !== 2 ||
            record.head !== context.mergeSha ||
            record.sourceHead !== context.headSha ||
            record.base !== context.baseSha ||
            record.eventBase !== context.eventBaseSha ||
            !/^[a-f0-9]{40}$/.test(record.upstreamHead ?? '') ||
            !context.isAncestor(context.baseSha, record.upstreamHead) ||
            !context.isAncestor(record.upstreamHead, context.upstreamSha) ||
            record.runId !== context.runId ||
            record.runAttempt !== context.runAttempt ||
            !Number.isSafeInteger(context.prNumber) ||
            context.prNumber <= 0 ||
            record.pr !== context.prNumber ||
            record.mode !== 'parallel' ||
            record.weights !== plan.weights ||
            !Number.isInteger(record.pair) ||
            record.pair < 1 ||
            record.pair > plan.total / 2 ||
            seen.has(record.pair) ||
            record.cancelled !== false ||
            record.finalFailures !== 0 ||
            record.ports?.length !== 2 ||
            record.ports.some((ports, i) => {
                const shard = 2 * record.pair - 1 + i;
                const expected = portsForShard(shard, plan);
                return (
                    ports.shard !== shard ||
                    Object.entries(expected).some(
                        ([key, value]) => ports[key] !== value
                    )
                );
            }) ||
            record.cleanup?.length !== 2 ||
            record.cleanup.some(
                (entry, i) =>
                    entry.shard !== 2 * record.pair - 1 + i ||
                    entry.released !== true ||
                    entry.display?.final?.lock !== false ||
                    entry.display?.final?.socket !== false
            ) ||
            record.results?.length !== 2 ||
            record.results.some(
                (r, i) =>
                    r.shard !== 2 * record.pair - 1 + i ||
                    r.code !== 0 ||
                    r.signal
            )
        )
            throw new Error('Wrong or incomplete qualification provenance');
        seen.add(record.pair);
    }
}

function verifyQualifiedFiles(root) {
    const context = verifyWipContext();
    const plan = currentPairPlan();
    const directories = readdirSync(root, { withFileTypes: true }).filter((e) =>
        e.isDirectory()
    );
    const records = provenanceFiles(root).map((p) =>
        JSON.parse(readFileSync(p, 'utf8'))
    );
    verifyQualifiedProvenance(records, {
        ...context,
        isAncestor(ancestor, descendant) {
            try {
                execFileSync('git', [
                    'merge-base',
                    '--is-ancestor',
                    ancestor,
                    descendant,
                ]);
                return true;
            } catch {
                return false;
            }
        },
    }, plan);
    if (directories.length !== plan.total / 2)
        throw new Error('Wrong number of runner artifacts');
    const full = directories.flatMap((e) => {
        const file = join(root, e.name, 'discovery-all.json');
        return existsSync(file) ? [file] : [];
    });
    if (full.length !== 1)
        throw new Error('Expected one exact full discovery manifest');
    const discovery = JSON.parse(readFileSync(full[0], 'utf8'));
    const manifests = Array.from({ length: plan.total }, (_, i) =>
        join(full[0], '..', `discovery-shard-${i + 1}.json`)
    );
    const count = verifyQualifiedResults(
        discovery,
        loadPlaywrightReports(findPlaywrightJsonReports(root)),
        loadPlaywrightReports(manifests),
        plan
    );
    console.log(
        `WIP full qualification: ${count} exact outcomes in ${plan.total} subshards across ${plan.total / 2} runners`
    );
}

function verifyDiscoveryFiles(root) {
    const plan = currentPairPlan();
    const reports = loadPlaywrightReports(
        findPlaywrightJsonReports(join(root, 'discovery'))
    );
    const whole = verifyDiscoveryPartition(
        JSON.parse(readFileSync(join(root, 'discovery-all.json'), 'utf8')),
        reports,
        plan
    );
    console.log(
        `Verified exact ${process.platform} discovery partition: ${whole} tests in ${plan.total} shards`
    );
}

function verifyPilotFiles(root, pairArg) {
    const context = verifyWipContext();
    const pair = Number(pairArg);
    if (pair !== 2) throw new Error('Only the designated pair 2 is permitted');
    const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
    const reports = (p) => loadPlaywrightReports(findPlaywrightJsonReports(p));
    const discovery = reports(join(root, 'discovery'));
    const whole = verifyDiscoveryPartition(
        read(join(root, 'discovery-all.json')),
        discovery
    );
    const base = join(root, 'serial', `pair-${pair}`);
    const concurrent = join(root, 'parallel', `pair-${pair}`);
    const serial = read(join(base, 'experiment-provenance.json'));
    const parallel = read(join(concurrent, 'experiment-provenance.json'));
    verifyPilotProvenance(serial, parallel, context, pair);
    const count = verifyPilotPair(
        discovery,
        reports(base),
        reports(concurrent),
        pair
    );
    console.log(
        `PILOT ONLY: ${whole} exact discovery identities partitioned; ${count} pair tests executed identically; serial ${serial.elapsedMs}ms, concurrent ${parallel.elapsedMs}ms, ratio ${(parallel.elapsedMs / serial.elapsedMs).toFixed(3)}`
    );
}

function verifyFromFiles(baseline, experiment, discovery, expectedHead) {
    if (![baseline, experiment, discovery, expectedHead].every(Boolean))
        throw new Error(
            'Expected --verify BASELINE_DIR EXPERIMENT_DIR DISCOVERY_JSON EXPECTED_SHA'
        );
    verifyExperimentProvenance(
        provenanceFiles(experiment).map((file) =>
            JSON.parse(readFileSync(file, 'utf8'))
        ),
        expectedHead
    );
    const count = verifyExperimentSuites(
        loadPlaywrightReports(findPlaywrightJsonReports(baseline)),
        loadPlaywrightReports(findPlaywrightJsonReports(experiment)),
        JSON.parse(readFileSync(discovery, 'utf8'))
    );
    console.log(
        `Verified ${count} exact discovered test identities, outcomes and retry bounds`
    );
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    Promise.resolve()
        .then(() =>
            process.argv[2] === '--plan'
                ? console.log(currentPairPlan().total + ' ' + currentPairPlan().weights)
                : process.argv[2] === '--verify'
                ? verifyFromFiles(...process.argv.slice(3))
                : process.argv[2] === '--verify-wip-context'
                  ? console.log(
                        'Verified upstream PR exact merge/head/base',
                        verifyWipContext()
                    )
                  : process.argv[2] === '--verify-discovery'
                    ? verifyDiscoveryFiles(process.argv[3])
                    : process.argv[2] === '--verify-qualified'
                      ? verifyQualifiedFiles(process.argv[3])
                      : process.argv[2] === '--verify-pilot'
                        ? verifyPilotFiles(...process.argv.slice(3))
                        : run()
        )
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
