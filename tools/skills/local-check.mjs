import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    lstatSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// One slot per OS user, shared by worktrees and independent clones. Keep lock
// ownership outside the checkout so clean-worktree checks remain meaningful.
const stateDirectory =
    process.env.IPTVNATOR_LOCAL_CHECK_STATE_DIR ??
    join(
        tmpdir(),
        `iptvnator-checks-${createHash('sha256').update(homedir()).digest('hex').slice(0, 16)}`
    );
const lock = join(stateDirectory, 'local-check.lock');
const args = process.argv.slice(2);
if (args[0] === '--') args.shift();
const [command, ...commandArgs] = args;
if (!command) {
    console.error('Usage: pnpm run check:local -- <command> [arguments...]');
    process.exit(2);
}

const ci = process.env.GITHUB_ACTIONS === 'true';
let ownsLock = false;
if (!ci) {
    mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
    const state = lstatSync(stateDirectory);
    // Existing directories do not inherit mkdir's mode. In shared /tmp reject
    // attacker-owned, writable or linked roots before touching anything inside.
    if (
        !state.isDirectory() ||
        state.isSymbolicLink() ||
        (process.platform !== 'win32' &&
            (state.uid !== process.getuid() || (state.mode & 0o077) !== 0))
    ) {
        console.error(`Unsafe local check state directory: ${stateDirectory}`);
        process.exit(1);
    }
    try {
        mkdirSync(lock);
        ownsLock = true;
        writeFileSync(
            join(lock, 'owner.json'),
            JSON.stringify({
                pid: process.pid,
                cwd: process.cwd(),
                startedAt: new Date().toISOString(),
            }),
            { flag: 'wx', mode: 0o600 }
        );
    } catch (error) {
        if (ownsLock) rmSync(lock, { recursive: true, force: true });
        if (error.code !== 'EEXIST') throw error;
        let owner;
        try {
            owner = JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8'));
        } catch {
            /* Another wrapper may still be publishing its owner record. */
        }
        console.error(`Local check slot is occupied: ${lock}`);
        if (owner)
            console.error(
                `Owner PID ${owner.pid}, worktree ${owner.cwd}, since ${owner.startedAt}`
            );
        console.error(
            'Exit 75: no command was started. Wait for the owner, then retry.'
        );
        console.error(
            'After a crash, inspect the owner and its child processes before manually removing this lock.'
        );
        process.exit(75);
    }
}

const started = performance.now();
const windows = process.platform === 'win32';
const env = { ...process.env };
if (!ci) {
    // These limits affect the coverage pool, not assertions or test selection.
    env.TIER_A_CONCURRENCY ??= '1';
    env.TIER_A_MAX_WORKERS ??= '2';
    env.NX_DAEMON ??= 'false';
}
let interrupted;
let escalation;
let finished = false;
const child = spawn(command, commandArgs, {
    stdio: 'inherit',
    env,
    detached: !windows,
    // Windows package-manager shims require cmd; use its explicit executable
    // in the invocation instead of interpreting arbitrary arguments as a shell.
    shell: false,
});
function signalChild(signal) {
    if (!child.pid) return;
    try {
        if (windows) {
            spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
                stdio: 'ignore',
            });
        } else {
            process.kill(-child.pid, signal);
        }
    } catch (error) {
        if (error.code !== 'ESRCH')
            console.error(`Could not stop check: ${error.message}`);
    }
}
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        interrupted = signal;
        signalChild(signal);
        escalation ??= setTimeout(() => signalChild('SIGKILL'), 5000);
    });
}
function finish(code) {
    if (finished) return;
    finished = true;
    clearTimeout(escalation);
    // Do not release the slot while descendants left by the command still run.
    // Kill only our dedicated process group, never another chat's processes.
    if (!windows) signalChild('SIGKILL');
    if (ownsLock) rmSync(lock, { recursive: true, force: true });
    console.error(
        `Local check finished in ${((performance.now() - started) / 1000).toFixed(1)}s (exit ${code}).`
    );
    process.exitCode = code;
}
child.once('error', (error) => {
    console.error(`Could not start check: ${error.message}`);
    finish(1);
});
child.once('close', (code, signal) => {
    finish(
        interrupted === 'SIGINT'
            ? 130
            : interrupted || signal
              ? 143
              : (code ?? 1)
    );
});
