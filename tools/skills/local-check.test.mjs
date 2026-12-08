import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
    existsSync,
    chmodSync,
    symlinkSync,
    readFileSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./local-check.mjs', import.meta.url));
function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'local-check-test-'));
    const env = {
        ...process.env,
        GITHUB_ACTIONS: 'false',
        IPTVNATOR_LOCAL_CHECK_STATE_DIR: root,
    };
    delete env.TIER_A_CONCURRENCY;
    delete env.TIER_A_MAX_WORKERS;
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = (code, extraEnv = {}) =>
        spawnSync(process.execPath, [script, process.execPath, '-e', code], {
            env: { ...env, ...extraEnv },
            encoding: 'utf8',
            timeout: 10000,
        });
    return { root, env, run, lock: join(root, 'local-check.lock') };
}
function start(t, env, code) {
    const child = spawn(
        process.execPath,
        [script, process.execPath, '-e', code],
        { env }
    );
    let output = '';
    const ready = new Promise((resolve, reject) => {
        const timeout = setTimeout(
            () => reject(new Error(output || 'No ready signal')),
            10000
        );
        child.stdout.on('data', (data) => {
            output += data;
            if (output.includes('READY')) {
                clearTimeout(timeout);
                resolve();
            }
        });
        child.stderr.on('data', (data) => {
            output += data;
        });
        child.once('error', reject);
        child.once('exit', () => {
            clearTimeout(timeout);
            reject(new Error(output));
        });
    });
    const done = new Promise((resolve) =>
        child.once('close', (code, signal) => resolve({ code, signal }))
    );
    t.after(() => {
        if (child.exitCode === null) {
            if (process.platform === 'win32') {
                spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
            } else child.kill('SIGTERM');
        }
    });
    return { child, ready, done };
}

test('serializes independent processes sharing the host slot and preserves exit codes', async (t) => {
    const f = fixture(t);
    const stop = join(f.root, 'stop');
    const first = start(
        t,
        f.env,
        `
        const {existsSync} = require('node:fs');
        console.log('READY');
        const timer = setInterval(() => {
            if (existsSync(${JSON.stringify(stop)})) clearInterval(timer);
        }, 20);
    `
    );
    await first.ready;
    const second = f.run("throw new Error('must not execute')");
    assert.equal(second.status, 75, second.stderr);
    assert.match(second.stderr, /Owner PID/);
    assert.doesNotMatch(second.stderr, /must not execute/);
    assert.ok(existsSync(f.lock));
    writeFileSync(stop, 'stop');
    assert.equal((await first.done).code, 0);
    assert.equal(existsSync(f.lock), false);
    const failed = f.run('process.exit(7)');
    assert.equal(failed.status, 7, failed.stderr);
    assert.equal(existsSync(f.lock), false);
});

test('sets a bounded local coverage pool, preserving explicit overrides', (t) => {
    const f = fixture(t);
    const code =
        'console.log(process.env.TIER_A_CONCURRENCY, process.env.TIER_A_MAX_WORKERS)';
    assert.match(f.run(code).stdout, /^1 2/m);
    assert.match(
        f.run(code, { TIER_A_CONCURRENCY: '2', TIER_A_MAX_WORKERS: '3' })
            .stdout,
        /^2 3/m
    );
});

test('GitHub Actions does not acquire or remove the local slot or alter the pool', (t) => {
    const f = fixture(t);
    mkdirSync(f.lock);
    const result = f.run(
        'console.log(String(process.env.TIER_A_CONCURRENCY))',
        {
            GITHUB_ACTIONS: 'true',
        }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^undefined/m);
    assert.ok(existsSync(f.lock));
});

test('does not steal stale or incompletely initialized locks', (t) => {
    const f = fixture(t);
    mkdirSync(f.lock);
    assert.equal(f.run('process.exit(0)').status, 75);
    writeFileSync(
        join(f.lock, 'owner.json'),
        JSON.stringify({ pid: 99999999, cwd: 'fixture' })
    );
    assert.equal(f.run('process.exit(0)').status, 75);
    assert.ok(existsSync(f.lock));
});

test('a failed spawn releases ownership', (t) => {
    const f = fixture(t);
    const result = spawnSync(
        process.execPath,
        [script, join(f.root, 'missing-executable')],
        {
            env: f.env,
            encoding: 'utf8',
            timeout: 10000,
        }
    );
    assert.equal(result.status, 1);
    assert.equal(existsSync(f.lock), false);
});

test(
    'forwards SIGINT and terminates descendants before freeing the slot',
    {
        skip: process.platform === 'win32',
    },
    async (t) => {
        const f = fixture(t);
        const descendantPid = join(f.root, 'descendant');
        const code = `
        const {spawn} = require('node:child_process');
        const {writeFileSync} = require('node:fs');
        const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'inherit'});
        writeFileSync(${JSON.stringify(descendantPid)}, String(child.pid));
        console.log('READY'); setInterval(() => {}, 1000);
    `;
        const running = start(t, f.env, code);
        await running.ready;
        const { readFileSync } = await import('node:fs');
        const pid = Number(readFileSync(descendantPid, 'utf8'));
        running.child.kill('SIGINT');
        assert.equal((await running.done).code, 130);
        assert.equal(existsSync(f.lock), false);
        // A reparented child can briefly be a zombie; it must not be running.
        const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
            encoding: 'utf8',
        }).stdout.trim();
        assert.ok(!state || state.startsWith('Z'), state);
    }
);

test('default lock uses shared temporary storage without writing to home', (t) => {
    const f = fixture(t);
    const unavailableHome = join(f.root, 'unavailable-home');
    const preloader = join(f.root, 'os-fixture.mjs');
    writeFileSync(
        preloader,
        `
        import os from 'node:os';
        import { syncBuiltinESMExports } from 'node:module';
        os.homedir = () => ${JSON.stringify(unavailableHome)};
        os.tmpdir = () => ${JSON.stringify(f.root)};
        syncBuiltinESMExports();
    `
    );
    const env = { ...f.env };
    delete env.IPTVNATOR_LOCAL_CHECK_STATE_DIR;
    const result = spawnSync(
        process.execPath,
        [
            '--import',
            pathToFileURL(preloader).href,
            script,
            process.execPath,
            '-e',
            "console.log('command started')",
        ],
        { env, encoding: 'utf8', timeout: 10000 }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /command started/);
    assert.equal(existsSync(unavailableHome), false);
    const state = join(
        f.root,
        `iptvnator-checks-${createHash('sha256').update(unavailableHome).digest('hex').slice(0, 16)}`
    );
    assert.ok(existsSync(state));
    assert.equal(existsSync(join(state, 'local-check.lock')), false);
});

test(
    'rejects unsafe shared state directories before starting or writing',
    {
        skip: process.platform === 'win32',
    },
    async (t) => {
        for (const kind of ['writable', 'symlink', 'foreign-owner']) {
            await t.test(kind, (t) => {
                const f = fixture(t);
                const state = join(f.root, 'state');
                const destination = join(f.root, 'destination');
                mkdirSync(destination);
                const marker = join(destination, 'marker');
                writeFileSync(marker, 'preserve');
                if (kind === 'symlink') symlinkSync(destination, state);
                else {
                    mkdirSync(state, { mode: 0o700 });
                }
                if (kind === 'writable') chmodSync(state, 0o777);
                const env = {
                    ...f.env,
                    IPTVNATOR_LOCAL_CHECK_STATE_DIR: state,
                };
                const args = [];
                if (kind === 'foreign-owner') {
                    const preloader = join(f.root, 'foreign-owner.mjs');
                    writeFileSync(
                        preloader,
                        `
                    import fs from 'node:fs';
                    import {syncBuiltinESMExports} from 'node:module';
                    const original = fs.lstatSync;
                    fs.lstatSync = (path, ...args) => {
                        const stat = original(path, ...args);
                        if (path === ${JSON.stringify(state)}) stat.uid = process.getuid() + 1;
                        return stat;
                    };
                    syncBuiltinESMExports();
                `
                    );
                    args.push('--import', pathToFileURL(preloader).href);
                }
                const result = spawnSync(
                    process.execPath,
                    [
                        ...args,
                        script,
                        process.execPath,
                        '-e',
                        "console.log('MUST NOT START')",
                    ],
                    {
                        env,
                        encoding: 'utf8',
                        timeout: 10000,
                    }
                );
                assert.notEqual(result.status, 0);
                assert.match(
                    result.stderr,
                    /Unsafe local check state directory/
                );
                assert.doesNotMatch(result.stdout, /MUST NOT START/);
                assert.equal(
                    existsSync(join(state, 'local-check.lock')),
                    false
                );
                assert.equal(readFileSync(marker, 'utf8'), 'preserve');
            });
        }
    }
);
