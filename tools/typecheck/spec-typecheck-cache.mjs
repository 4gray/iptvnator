// Optional TypeScript incremental state. Only a successful canonical master
// job's independently published digest may authorize restored compiler bytes.
import { createHash } from 'node:crypto';
import {
    lstat,
    mkdir,
    readFile,
    readdir,
    rm,
    writeFile,
} from 'node:fs/promises';
import path from 'node:path';

export const MAX_REPO_BYTES = 10 * 1024 ** 3;
export const MAX_COMPILER_BYTES = 24 * 1024 ** 2;
export const MIN_RESERVE_BYTES = 512 * 1024 ** 2;
const PREFIX = 'spec-compiler-v1';
const REPO = '4gray/iptvnator';
const JOB = 'Unit checks and primary coverage';
const FILE = 'tools/typecheck/spec-typecheck-cache.mjs';
const HASH = /^[a-f0-9]{64}$/;
const SHA = /^[a-f0-9]{40}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const KEY = /^jest-transform-Linux-[a-f0-9]{64}-([1-9][0-9]{0,19})$/;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fileName = (config) => sha(config) + '.tsbuildinfo';
const owned = (stat) =>
    process.getuid?.() === stat.uid && (stat.mode & 0o022) === 0;
const safeRoot = (env) =>
    typeof env.RUNNER_TEMP === 'string' &&
    path.isAbsolute(env.RUNNER_TEMP) &&
    env.SPEC_CACHE_DIRECTORY === path.join(env.RUNNER_TEMP, 'jest-cache');
const safeSize = (n) => Number.isSafeInteger(n) && n >= 0;
const validConfig = (n) =>
    /^(apps|libs|tools)\/(?:[\w.-]+\/)*tsconfig\.spec\.json$/.test(n) &&
    !n.split('/').includes('..');
const generationPath = (root) => root + '.spec-compiler-generation';
const generationIdentity = (env) =>
    [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_SHA].join(':');
const validFiles = (n) => /^[a-f0-9]{64}\.tsbuildinfo$/.test(n);

export function cacheBudget(usage, snapshots) {
    if (
        !safeSize(usage) ||
        !Array.isArray(snapshots) ||
        snapshots.some((n) => !safeSize(n))
    )
        return false;
    const reserve = Math.max(MIN_RESERVE_BYTES, ...snapshots.map((n) => 2 * n));
    return (
        Number.isSafeInteger(reserve) &&
        usage <= MAX_REPO_BYTES - reserve - MAX_COMPILER_BYTES
    );
}
async function api(endpoint) {
    const response = await fetch(
        'https://api.github.com/repos/' + REPO + endpoint,
        {
            headers: {
                Accept: 'application/vnd.github+json',
                'Cache-Control': 'no-cache',
                'X-GitHub-Api-Version': '2022-11-28',
            },
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        }
    );
    if (!response.ok) throw new Error('Public GitHub metadata unavailable');
    return response.json();
}
export async function budgetAllowed(read = api) {
    try {
        const usage = await read('/actions/cache/usage');
        const list = await read(
            '/actions/caches?ref=refs%2Fheads%2Fmaster&key=jest-transform-&per_page=100'
        );
        return (
            Array.isArray(list.actions_caches) &&
            list.total_count === list.actions_caches.length &&
            list.actions_caches.every(
                (x) =>
                    x.ref === 'refs/heads/master' &&
                    typeof x.key === 'string' &&
                    x.key.startsWith('jest-transform-')
            ) &&
            cacheBudget(
                usage.active_caches_size_in_bytes,
                list.actions_caches.map((x) => x.size_in_bytes)
            )
        );
    } catch {
        return false;
    }
}
function identity(env) {
    return (
        process.platform === 'linux' &&
        env.GITHUB_REPOSITORY === REPO &&
        env.GITHUB_ACTIONS === 'true' &&
        env.RUNNER_OS === 'Linux' &&
        env.GITHUB_REF === 'refs/heads/master' &&
        ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) &&
        SHA.test(env.GITHUB_SHA ?? '') &&
        ID.test(env.GITHUB_RUN_ID ?? '') &&
        ID.test(env.GITHUB_RUN_ATTEMPT ?? '')
    );
}
async function directory(dir) {
    const stat = await lstat(dir);
    if (!stat.isDirectory() || !owned(stat))
        throw new Error('Unsafe compiler cache directory');
}
async function readBounded(file, max) {
    const stat = await lstat(file);
    if (!stat.isFile() || !owned(stat) || stat.nlink !== 1 || stat.size > max)
        throw new Error('Unsafe compiler cache file');
    const bytes = await readFile(file);
    if (bytes.length !== stat.size)
        throw new Error('Compiler cache file changed');
    return bytes;
}
async function manifest(dir) {
    await directory(dir);
    const entries = await readdir(dir);
    if (entries.length > 300) throw new Error('Too many compiler entries');
    let total = 0;
    const files = [];
    for (const name of entries.sort()) {
        if (name === 'manifest.json') continue;
        if (!validFiles(name))
            throw new Error('Unexpected compiler cache file');
        const bytes = await readBounded(
            path.join(dir, name),
            MAX_COMPILER_BYTES
        );
        total += bytes.length;
        if (total > MAX_COMPILER_BYTES)
            throw new Error('Compiler cache too large');
        files.push([name, bytes.length, sha(bytes)]);
    }
    return files;
}
function marker(data, digest) {
    return `iptvnator-spec-compiler-v1 ${data.runId} ${data.attempt} ${data.commit} ${digest}`;
}
export async function trustedAttestation(data, digest, key, read = api) {
    try {
        const match = KEY.exec(key ?? '');
        if (
            !match ||
            !HASH.test(digest) ||
            data.runId !== match[1] ||
            !ID.test(data.attempt) ||
            !SHA.test(data.commit)
        )
            return false;
        const run = await read(
            '/actions/runs/' + data.runId + '/attempts/' + data.attempt
        );
        if (
            String(run.id) !== data.runId ||
            String(run.run_attempt) !== data.attempt ||
            run.head_sha !== data.commit ||
            run.head_branch !== 'master' ||
            run.path !== '.github/workflows/ci.yml' ||
            run.head_repository?.full_name !== REPO ||
            !['push', 'workflow_dispatch'].includes(run.event) ||
            run.status !== 'completed' ||
            run.conclusion !== 'success'
        )
            return false;
        const jobs = await read(
            '/actions/runs/' +
                data.runId +
                '/attempts/' +
                data.attempt +
                '/jobs?per_page=100'
        );
        if (!Array.isArray(jobs.jobs) || jobs.total_count !== jobs.jobs.length)
            return false;
        const found = jobs.jobs.filter((job) => job.name === JOB);
        if (found.length !== 1) return false;
        const job = found[0];
        const check =
            /^https:\/\/api\.github\.com\/repos\/4gray\/iptvnator\/check-runs\/([1-9][0-9]{0,19})$/.exec(
                job.check_run_url
            );
        if (
            !check ||
            String(job.run_id) !== data.runId ||
            job.head_sha !== data.commit ||
            job.conclusion !== 'success' ||
            job.status !== 'completed'
        )
            return false;
        const checkRun = await read('/check-runs/' + check[1]);
        if (
            String(checkRun.id) !== check[1] ||
            checkRun.head_sha !== data.commit ||
            checkRun.name !== JOB ||
            checkRun.conclusion !== 'success' ||
            checkRun.status !== 'completed' ||
            checkRun.app?.slug !== 'github-actions' ||
            !safeSize(checkRun.output?.annotations_count) ||
            checkRun.output.annotations_count > 100
        )
            return false;
        // GitHub check annotations are independently served, not read from the archive.
        const annotations = await read(
            '/check-runs/' + check[1] + '/annotations?per_page=100'
        );
        if (
            !Array.isArray(annotations) ||
            annotations.length !== checkRun.output.annotations_count
        )
            return false;
        return (
            annotations.filter(
                (a) =>
                    a.path === FILE &&
                    a.start_line === 1 &&
                    a.end_line === 1 &&
                    a.annotation_level === 'notice' &&
                    a.message === marker(data, digest)
            ).length === 1
        );
    } catch {
        return false;
    }
}
async function activeCache(env, read) {
    if (
        process.platform !== 'linux' ||
        env.IPTVNATOR_SPEC_TYPECHECK_CACHE !== 'true' ||
        env.GITHUB_ACTIONS !== 'true' ||
        env.GITHUB_REPOSITORY !== REPO ||
        env.RUNNER_OS !== 'Linux' ||
        env.SPEC_CACHE_SCOPE !== 'true'
    )
        return false;
    return identity(env)
        ? await budgetAllowed(read)
        : env.GITHUB_EVENT_NAME === 'pull_request';
}
export async function prepareCache(env, configs, read = api) {
    const root = env.SPEC_CACHE_DIRECTORY;
    if (safeRoot(env) && identity(env))
        await rm(generationPath(root), { force: true });
    if (
        !safeRoot(env) ||
        !configs.every(validConfig) ||
        !(await activeCache(env, read))
    )
        return undefined;
    const dir = path.join(root, PREFIX);
    try {
        await directory(root);
    } catch (error) {
        if (error.code !== 'ENOENT' || !identity(env)) return undefined;
        await mkdir(root, { recursive: true });
    }
    if (identity(env) && env.GITHUB_EVENT_NAME === 'push') {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir);
        return { dir, file: (config) => path.join(dir, fileName(config)) };
    }
    try {
        await directory(dir);
        const bytes = await readBounded(
            path.join(dir, 'manifest.json'),
            100_000
        );
        const data = JSON.parse(bytes);
        const files = await manifest(dir);
        if (
            bytes.length + files.reduce((total, file) => total + file[1], 0) >
                MAX_COMPILER_BYTES ||
            data.schema !== 1 ||
            JSON.stringify(data.files) !== JSON.stringify(files) ||
            !(await trustedAttestation(
                data,
                sha(bytes),
                env.SPEC_CACHE_MATCHED_KEY,
                read
            ))
        )
            throw new Error('Untrusted compiler cache');
        await rm(path.join(dir, 'manifest.json'));
        return { dir, file: (config) => path.join(dir, fileName(config)) };
    } catch {
        // Restored compiler bytes are never passed to tsc without attestation.
        await rm(dir, { recursive: true, force: true });
        if (!identity(env)) return undefined;
        await mkdir(dir);
        return { dir, file: (config) => path.join(dir, fileName(config)) };
    }
}
export async function markCacheReady(env) {
    if (!identity(env) || !safeRoot(env)) return;
    await writeFile(
        generationPath(env.SPEC_CACHE_DIRECTORY),
        generationIdentity(env),
        { flag: 'wx' }
    );
}
export async function finalizeCache(env, read = api, report = console.log) {
    const root = env.SPEC_CACHE_DIRECTORY;
    if (!safeRoot(env)) throw new Error('Invalid compiler cache root');
    const dir = path.join(root, PREFIX);
    await directory(root);
    try {
        if (
            !identity(env) ||
            env.IPTVNATOR_SPEC_TYPECHECK_CACHE !== 'true' ||
            !(await budgetAllowed(read))
        )
            throw new Error('Compiler cache disabled or budget unavailable');
        const generation = await readBounded(generationPath(root), 150);
        if (generation.toString() !== generationIdentity(env))
            throw new Error('No current compiler generation');
        const files = await manifest(dir);
        if (!files.length) throw new Error('No compiler state');
        const data = {
            schema: 1,
            runId: env.GITHUB_RUN_ID,
            attempt: env.GITHUB_RUN_ATTEMPT,
            commit: env.GITHUB_SHA,
            files,
        };
        const bytes = Buffer.from(JSON.stringify(data));
        if (
            bytes.length + files.reduce((total, file) => total + file[1], 0) >
            MAX_COMPILER_BYTES
        ) {
            throw new Error('Compiler manifest exceeds bound');
        }
        await writeFile(path.join(dir, 'manifest.json'), bytes, { flag: 'wx' });
        report(
            `::notice file=${FILE},line=1,endLine=1::${marker(data, sha(bytes))}`
        );
        return true;
    } catch {
        // No compiler bytes are included when metadata/budget is unavailable.
        await rm(dir, { recursive: true, force: true });
        return false;
    } finally {
        await rm(generationPath(root), { force: true });
    }
}
if (
    process.argv[2] === '--finalize' &&
    process.argv[1]?.endsWith('/spec-typecheck-cache.mjs')
)
    await finalizeCache(process.env);
