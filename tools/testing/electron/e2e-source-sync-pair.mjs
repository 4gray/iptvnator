import { spawn, execFileSync } from 'node:child_process';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    writeFileSync,
    existsSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { availableParallelism, totalmem } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { planPair, validateWipContext } from './e2e-parallel-experiment.mjs';
import {
    countFinalFailures,
    failureLimit,
} from './e2e-pair-failure-budget.mjs';
import {
    loadPlaywrightReports,
    verifyShardReports,
} from '../../coverage/e2e-shard-reports.mjs';

const require = createRequire(import.meta.url);
export const sourceWeights = '12:24';
const frontendPort = 4307;
const frontend = 'http://localhost:' + frontendPort;
const config =
    'apps/electron-backend-e2e/playwright.source-sync-paired.config.ts';
const ordinaryConfig =
    'apps/electron-backend-e2e/playwright.source-sync.config.ts';

export function planSourcePair(root, privateRoot, environment) {
    if (
        !environment.PLAYWRIGHT_BROWSERS_PATH ||
        !environment.PLAYWRIGHT_BROWSERS_PATH.startsWith('/')
    )
        throw new Error(
            'Absolute already-installed Chromium location required'
        );
    return planPair(1, root, privateRoot, environment).map((lane) => ({
        ...lane,
        env: {
            ...lane.env,
            SOURCE_SYNC_WEB_PORT: String(frontendPort),
            SOURCE_SYNC_PORT: String(3346 + lane.shard),
            IPTVNATOR_SOURCE_SYNC_PAIR_CHILD: '1',
            PWTEST_SHARD_WEIGHTS: sourceWeights,
        },
    }));
}

function identityMap(report) {
    const ids = new Map();
    const visit = (suites) => {
        for (const suite of suites ?? []) {
            for (const spec of suite.specs ?? []) {
                for (const test of spec.tests ?? []) {
                    const key = JSON.stringify([spec.id, test.projectId]);
                    if (!spec.id || !test.projectId || ids.has(key))
                        throw new Error('Missing or duplicate test identity');
                    ids.set(key, test);
                }
            }
            visit(suite.suites);
        }
    };
    visit(report.suites);
    if (!ids.size) throw new Error('Empty source-sync identity manifest');
    return ids;
}

export function verifySourcePair(discovery, declared, executed = null) {
    for (const reports of [declared, ...(executed ? [executed] : [])]) {
        const check = verifyShardReports(reports);
        if (
            !check.ok ||
            reports.length !== 2 ||
            reports.some((r) => r.shard?.total !== 2)
        )
            throw new Error(
                'Incomplete source-sync pair: ' + check.problems.join('; ')
            );
    }
    const remaining = identityMap(discovery);
    for (const manifest of declared) {
        const actual = executed?.find(
            (r) => r.shard.current === manifest.shard.current
        );
        const expected = identityMap(manifest.report);
        const outcomes = actual ? identityMap(actual.report) : null;
        if (outcomes && expected.size !== outcomes.size)
            throw new Error('Wrong subshard identity count');
        for (const [key, spec] of expected) {
            const listed = remaining.get(key);
            const ran = outcomes?.get(key);
            if (
                !listed ||
                listed.expectedStatus !== spec.expectedStatus ||
                (executed &&
                    (!ran ||
                        ran.expectedStatus !== spec.expectedStatus ||
                        ran.results?.at(-1)?.status !== spec.expectedStatus ||
                        ran.results.length > 3))
            )
                throw new Error(
                    'Changed identity, outcome, or retry budget: ' + key
                );
            remaining.delete(key);
        }
    }
    if (remaining.size) throw new Error('Missing source-sync identities');
    return identityMap(discovery).size;
}

function proveContext() {
    const git = (...args) =>
        execFileSync('git', args, { encoding: 'utf8' }).trim();
    return validateWipContext(
        JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')),
        process.env,
        {
            head: git('rev-parse', 'HEAD'),
            parents: git('show', '-s', '--format=%P', 'HEAD').split(/\s+/),
            upstreamSha: git('rev-parse', 'refs/remotes/pilot-upstream/master'),
            isAncestor(a, b) {
                try {
                    git('merge-base', '--is-ancestor', a, b);
                    return true;
                } catch {
                    return false;
                }
            },
        },
        process.platform
    );
}

function assertDisplayFree(display) {
    if (
        existsSync('/tmp/.X' + display + '-lock') ||
        existsSync('/tmp/.X11-unix/X' + display)
    )
        throw new Error('Source-sync pair display is already occupied');
}

async function assertFree(port) {
    const server = createServer();
    await new Promise((done, fail) => {
        server.once('error', fail);
        server.listen(Number(port), '127.0.0.1', () =>
            server.close((e) => (e ? fail(e) : done()))
        );
    });
}

function childGroup(command, args, env) {
    const child = spawn(command, args, {
        env,
        stdio: 'inherit',
        detached: true,
    });
    const result = new Promise((done) => {
        child.once('error', (error) =>
            done({ code: 1, signal: null, error: String(error) })
        );
        child.once('close', (code, signal) => done({ code, signal }));
    });
    return {
        child,
        result,
        signal(signal) {
            if (child.pid) {
                try {
                    process.kill(-child.pid, signal);
                } catch (error) {
                    if (error.code !== 'ESRCH') throw error;
                }
            }
        },
    };
}

async function waitForFrontend(group) {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
        if (group.child.exitCode !== null || group.child.signalCode !== null)
            throw new Error('Shared frontend exited before readiness');
        try {
            const response = await fetch(frontend, {
                signal: AbortSignal.timeout(2000),
            });
            if (response.ok && /<app-root[\s>]/i.test(await response.text()))
                return;
        } catch {
            /* retry same bounded readiness deadline */
        }
        await delay(250);
    }
    throw new Error('Shared frontend readiness failed');
}

function discoveryFile(cli, args, env, file) {
    execFileSync(
        process.execPath,
        [cli, 'test', ...args, '--list', '--reporter=json'],
        {
            env: { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: file },
            stdio: 'inherit',
        }
    );
}

async function run() {
    const context = proveContext();
    if (
        process.env.IPTVNATOR_EXPERIMENTAL_SOURCE_PAIR !== '1' ||
        availableParallelism() < 4 ||
        totalmem() < 8 * 1024 ** 3
    )
        throw new Error(
            'Source-sync pair is only for the opted-in WIP standard Linux runner'
        );
    const root = resolve('dist/source-sync-pair');
    mkdirSync(resolve(root, '..'), { recursive: true });
    mkdirSync(root, { mode: 0o700 });
    const privateRoot = mkdtempSync(
        join(process.env.RUNNER_TEMP, 'source-sync-pair-')
    );
    const lanes = planSourcePair(root, privateRoot, process.env);
    const budget = join(privateRoot, 'failure-budget');
    mkdirSync(budget);
    const cli = require.resolve('@playwright/test/cli');
    const full = join(root, 'discovery-all.json');
    discoveryFile(cli, ['--config=' + ordinaryConfig], process.env, full);
    const manifests = [];
    for (const lane of lanes) {
        assertDisplayFree(lane.display);
        for (const path of [
            lane.home,
            lane.tmp,
            lane.run,
            lane.result,
            lane.report,
            lane.artifacts,
        ])
            mkdirSync(path, { recursive: true, mode: 0o700 });
        for (const port of [
            lane.env.MOCK_PORT,
            lane.env.XTREAM_MOCK_PORT,
            lane.env.SOURCE_SYNC_PORT,
        ])
            await assertFree(port);
        lane.env.IPTVNATOR_E2E_PAIR_FAILURE_BUDGET = budget;
        lane.env.IPTVNATOR_E2E_PAIR_SUPERVISOR_PID = String(process.pid);
        const file = join(root, 'discovery-shard-' + lane.shard + '.json');
        discoveryFile(
            cli,
            [
                '--config=' + config,
                '--workers=1',
                '--shard=' + lane.shard + '/2',
            ],
            lane.env,
            file
        );
        manifests.push(file);
    }
    const discovery = JSON.parse(readFileSync(full, 'utf8'));
    const declarations = loadPlaywrightReports(manifests);
    verifySourcePair(discovery, declarations);
    await assertFree(frontendPort);
    const web = childGroup(
        'pnpm',
        ['nx', 'run', 'web:serve', '--port=' + frontendPort],
        {
            ...process.env,
            NX_DAEMON: 'false',
            NX_SKIP_NX_CACHE: 'true',
        }
    );
    const groups = [];
    let stopped = false;
    let forceStop;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        groups.forEach((group) => group.signal('SIGINT'));
        web.signal('SIGTERM');
        forceStop = setTimeout(() => {
            [web, ...groups].forEach((group) => group.signal('SIGKILL'));
        }, 5000);
    };
    const onBudget = () => {
        if (countFinalFailures(budget) >= failureLimit) stop();
    };
    const timer = setInterval(onBudget, 50);
    process.on('SIGUSR2', onBudget);
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    const begin = Date.now();
    try {
        await waitForFrontend(web);
        if (stopped) throw new Error('Source-sync qualification cancelled');
        for (const lane of lanes) {
            groups.push(
                childGroup(
                    '/usr/bin/time',
                    [
                        '-v',
                        '-o',
                        lane.time,
                        'dbus-run-session',
                        '--',
                        'xvfb-run',
                        '--server-num=' + lane.display,
                        '--auth-file=' + join(lane.run, 'xauthority'),
                        '--server-args=-screen 0 1280x960x24',
                        process.execPath,
                        cli,
                        'test',
                        '--config=' + config,
                        '--workers=1',
                        '--shard=' + lane.shard + '/2',
                        '--max-failures=3',
                        '--reporter=list,html,json,' +
                            resolve(
                                'tools/testing/electron/e2e-pair-failure-budget.mjs'
                            ),
                        '--output=' + lane.artifacts,
                    ],
                    lane.env
                )
            );
        }
        const outcomes = await Promise.all(groups.map((g) => g.result));
        const count = countFinalFailures(budget);
        writeFileSync(
            join(root, 'provenance.json'),
            JSON.stringify(
                {
                    ...context,
                    weights: sourceWeights,
                    outcomes,
                    stopped,
                    finalFailures: count,
                    elapsedMs: Date.now() - begin,
                },
                null,
                2
            )
        );
        if (stopped || count || outcomes.some((o) => o.code !== 0 || o.signal))
            throw new Error('Source-sync pair interrupted or failed');
        const actual = loadPlaywrightReports(
            lanes.map((l) => join(l.result, 'results.json'))
        );
        const total = verifySourcePair(discovery, declarations, actual);
        console.log(
            'Verified ' +
                total +
                ' exact source-sync outcomes; pair elapsed ' +
                (Date.now() - begin) +
                'ms'
        );
        for (const lane of lanes) {
            assertDisplayFree(lane.display);
            for (const port of [
                lane.env.MOCK_PORT,
                lane.env.XTREAM_MOCK_PORT,
                lane.env.SOURCE_SYNC_PORT,
            ])
                await assertFree(port);
        }
    } finally {
        clearInterval(timer);
        clearTimeout(forceStop);
        process.removeListener('SIGUSR2', onBudget);
        process.removeListener('SIGTERM', stop);
        process.removeListener('SIGINT', stop);
        for (const group of groups) group.signal('SIGTERM');
        web.signal('SIGTERM');
        const all = Promise.allSettled([
            web.result,
            ...groups.map((g) => g.result),
        ]);
        await Promise.race([all, delay(5000, undefined, { ref: false })]);
        for (const group of [web, ...groups]) group.signal('SIGKILL');
        await all;
        await assertFree(frontendPort);
    }
}
if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    run().catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
    });
}
