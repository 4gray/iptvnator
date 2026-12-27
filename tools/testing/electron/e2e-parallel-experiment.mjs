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
    findPlaywrightJsonReports,
    loadPlaywrightReports,
    verifyShardReports,
} from '../../coverage/e2e-shard-reports.mjs';

// Local experimental harness, deliberately not invoked by CI. No PR failure
// budget changes: qualification is unlimited/full-suite only, not a PR gate.
export const weights = '53:106:74:61:77:70:45:43';
export const shardTotal = 8;
const require = createRequire(import.meta.url);

export function planPair(pair, root, privateRoot, environment = {}) {
    if (!Number.isInteger(pair) || pair < 1 || pair > 4) {
        throw new Error('pair must be an integer from 1 to 4');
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
            MOCK_PORT: String(3320 + 2 * (shard - 1)),
            XTREAM_MOCK_PORT: String(3321 + 2 * (shard - 1)),
            HOME: home,
            TMPDIR: tmp,
            TMP: tmp,
            TEMP: tmp,
            XDG_CONFIG_HOME: join(home, 'config'),
            XDG_CACHE_HOME: join(home, 'cache'),
            XDG_DATA_HOME: join(home, 'data'),
            XDG_RUNTIME_DIR: run,
            PWTEST_SHARD_WEIGHTS: weights,
            PLAYWRIGHT_HTML_OUTPUT_DIR: report,
            PLAYWRIGHT_JSON_OUTPUT_FILE: join(result, 'results.json'),
            PLAYWRIGHT_HTML_OPEN: 'never',
        });
        return {
            shard,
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

export function verifyDiscoveryPartition(discovery, shards) {
    checkReports(shards, 8);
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

async function assertLaneReleased(lane) {
    for (const port of [lane.env.MOCK_PORT, lane.env.XTREAM_MOCK_PORT]) {
        const probe = createServer();
        await new Promise((done, fail) => {
            probe.once('error', fail);
            probe.listen(Number(port), '127.0.0.1', () =>
                probe.close((error) => (error ? fail(error) : done()))
            );
        });
    }
    if (
        existsSync(`/tmp/.X${lane.display}-lock`) ||
        existsSync(`/tmp/.X11-unix/X${lane.display}`)
    ) {
        throw new Error(`Display ${lane.display} is already occupied`);
    }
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
            `--shard=${lane.shard}/${shardTotal}`,
            '--max-failures=0',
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
        environment.GITHUB_REF !== 'refs/pull/2932/merge' ||
        environment.GITHUB_HEAD_REF !== 'review/ci-parallel-gates' ||
        environment.GITHUB_BASE_REF !== 'master' ||
        event?.number !== 2932 ||
        pr?.number !== 2932 ||
        event?.repository?.full_name !== '4gray/iptvnator' ||
        pr?.head?.repo?.full_name !== 'keodime/iptvnator' ||
        pr?.head?.ref !== 'review/ci-parallel-gates' ||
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
        throw new Error('Not the exact WIP PR #2932 GitHub merge tree');
    }
    return {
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
    // Refuse real desktops, every other PR and any non-GitHub environment.
    if (process.env.IPTVNATOR_EXPERIMENTAL_E2E !== '1')
        throw new Error('Explicit WIP pilot opt-in required');
    const context = verifyWipContext();
    if (availableParallelism() < 4 || totalmem() < 8 * 1024 ** 3) {
        throw new Error(
            'Insufficient runner CPU or memory for concurrency experiment'
        );
    }
    const pair = Number(process.argv[2]);
    const mode = process.argv[3] ?? 'parallel';
    if (!['serial', 'parallel'].includes(mode))
        throw new Error('Invalid qualification mode');
    const workspace = process.cwd();
    const root = resolve(
        workspace,
        'dist',
        'electron-e2e-experiment',
        mode,
        `pair-${pair}`
    );
    if (pair !== 2)
        throw new Error('Only the designated WIP pair 2 is permitted');
    mkdirSync(dirname(root), { recursive: true });
    mkdirSync(root, { mode: 0o700 }); // no stale/overwritten evidence
    const privateRoot = mkdtempSync(
        join(process.env.RUNNER_TEMP, 'electron-e2e-experiment-')
    );
    const lanes = planPair(pair, root, privateRoot, process.env);
    const cli = require.resolve('@playwright/test/cli');
    lanes.forEach(prepareLane);
    await Promise.all(lanes.map(assertLaneReleased));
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
    const cancel = () => {
        if (cancelled) return;
        cancelled = true;
        signalAll('SIGTERM');
        killTimer = setTimeout(() => signalAll('SIGKILL'), 5000);
    };
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    const started = Date.now();
    let minFreeMemoryBytes = freemem();
    const memorySample = setInterval(() => {
        minFreeMemoryBytes = Math.min(minFreeMemoryBytes, freemem());
    }, 1000);
    try {
        const results = [];
        if (mode === 'serial') {
            for (const lane of lanes) {
                if (cancelled) break;
                results.push(
                    ...(await Promise.allSettled([
                        launch(lane, cli, workspace, children),
                    ]))
                );
                await assertLaneReleased(lane);
            }
        } else {
            results.push(
                ...(await Promise.allSettled(
                    lanes.map(async (lane) =>
                        launch(lane, cli, workspace, children)
                    )
                ))
            );
            await Promise.all(lanes.map(assertLaneReleased));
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
                    pr: 2932,
                    runId: context.runId,
                    runAttempt: context.runAttempt,
                    pair,
                    mode,
                    weights,
                    cpus: availableParallelism(),
                    memoryBytes: totalmem(),
                    minFreeMemoryBytes,
                    elapsedMs: Date.now() - started,
                    results: outcomes,
                    cancelled,
                },
                null,
                2
            )
        );
        if (
            cancelled ||
            outcomes.length !== 2 ||
            outcomes.some(({ code, signal }) => code !== 0 || signal)
        )
            process.exitCode = 1;
    } finally {
        clearInterval(memorySample);
        clearTimeout(killTimer);
        process.removeListener('SIGINT', cancel);
        process.removeListener('SIGTERM', cancel);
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
            record.pr !== 2932 ||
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

function verifyDiscoveryFiles(root) {
    const reports = loadPlaywrightReports(
        findPlaywrightJsonReports(join(root, 'discovery'))
    );
    const whole = verifyDiscoveryPartition(
        JSON.parse(readFileSync(join(root, 'discovery-all.json'), 'utf8')),
        reports
    );
    console.log(
        `Verified exact ${process.platform} discovery partition: ${whole} tests in 8 shards`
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
            process.argv[2] === '--verify'
                ? verifyFromFiles(...process.argv.slice(3))
                : process.argv[2] === '--verify-wip-context'
                  ? console.log(
                        'Verified WIP PR #2932 exact merge/head/base',
                        verifyWipContext()
                    )
                  : process.argv[2] === '--verify-discovery'
                    ? verifyDiscoveryFiles(process.argv[3])
                    : process.argv[2] === '--verify-pilot'
                      ? verifyPilotFiles(...process.argv.slice(3))
                      : run()
        )
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
