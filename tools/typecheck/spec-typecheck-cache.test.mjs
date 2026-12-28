import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    mkdtemp,
    mkdir,
    readFile,
    rm,
    writeFile,
    symlink,
    link,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    compactJestCache,
    expandJestCache,
} from '../coverage/compact-jest-cache.mjs';
import { spawnSync } from 'node:child_process';
import {
    MAX_REPO_BYTES,
    MAX_COMPILER_BYTES,
    MIN_RESERVE_BYTES,
    budgetAllowed,
    cacheBudget,
    finalizeCache,
    markCacheReady,
    prepareCache,
    trustedAttestation,
} from './spec-typecheck-cache.mjs';

const linuxTest = (name, callback) =>
    test(name, { skip: process.platform !== 'linux' }, callback);
const hash = (b) => createHash('sha256').update(b).digest('hex');
const commit = 'a'.repeat(40);
const key = 'jest-transform-Linux-' + 'b'.repeat(64) + '-123';
const config = 'apps/test/tsconfig.spec.json';
const env = {
    IPTVNATOR_SPEC_TYPECHECK_CACHE: 'true',
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: '4gray/iptvnator',
    RUNNER_OS: 'Linux',
    GITHUB_REF: 'refs/heads/master',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_SHA: commit,
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1',
    SPEC_CACHE_SCOPE: 'true',
    SPEC_CACHE_MATCHED_KEY: key,
};
const pr = {
    ...env,
    GITHUB_REF: 'refs/pull/8/merge',
    GITHUB_EVENT_NAME: 'pull_request',
};
const smallBudget = async (endpoint) =>
    endpoint.includes('usage')
        ? { active_caches_size_in_bytes: 9791765976 }
        : {
              total_count: 1,
              actions_caches: [
                  { ref: 'refs/heads/master', key, size_in_bytes: 215217977 },
              ],
          };
const fixture = async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'spec-cache-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const dir = path.join(root, 'jest-cache');
    await mkdir(dir);
    return {
        root,
        master: { ...env, RUNNER_TEMP: root, SPEC_CACHE_DIRECTORY: dir },
        pull: { ...pr, RUNNER_TEMP: root, SPEC_CACHE_DIRECTORY: dir },
    };
};
function proof(data, digest, mutate = {}) {
    const name = 'Unit checks and primary coverage';
    const run = {
        id: 123,
        run_attempt: 1,
        head_sha: commit,
        head_branch: 'master',
        path: '.github/workflows/ci.yml',
        head_repository: { full_name: '4gray/iptvnator' },
        event: 'push',
        status: 'completed',
        conclusion: 'success',
        ...mutate.run,
    };
    const job = {
        name,
        run_id: 123,
        head_sha: commit,
        conclusion: 'success',
        status: 'completed',
        check_run_url:
            'https://api.github.com/repos/4gray/iptvnator/check-runs/456',
        ...mutate.job,
    };
    const check = {
        id: 456,
        head_sha: commit,
        name,
        conclusion: 'success',
        status: 'completed',
        app: { slug: 'github-actions' },
        output: { annotations_count: 1 },
        ...mutate.check,
    };
    const annotation = {
        path: 'tools/typecheck/spec-typecheck-cache.mjs',
        start_line: 1,
        end_line: 1,
        annotation_level: 'notice',
        message: `iptvnator-spec-compiler-v1 123 1 ${commit} ${digest}`,
        ...mutate.annotation,
    };
    return async (endpoint) => {
        if (endpoint.endsWith('/jobs?per_page=100'))
            return { total_count: 1, jobs: [job] };
        if (endpoint.endsWith('/attempts/1')) return run;
        if (endpoint.endsWith('/annotations?per_page=100')) return [annotation];
        if (endpoint.endsWith('/check-runs/456')) return check;
        throw new Error('Unexpected endpoint');
    };
}
async function populated(t) {
    const f = await fixture(t);
    const state = await prepareCache(f.master, [config], smallBudget);
    assert.ok(state);
    await writeFile(state.file(config), '{"test":"state"}');
    await markCacheReady(f.master);
    assert.equal(await finalizeCache(f.master, smallBudget, () => {}), true);
    const bytes = await readFile(path.join(state.dir, 'manifest.json'));
    return { ...f, state, data: JSON.parse(bytes), digest: hash(bytes) };
}

test('binary budget exact bound, actual usage and dynamic larger reserve', async () => {
    const boundary = MAX_REPO_BYTES - MIN_RESERVE_BYTES - MAX_COMPILER_BYTES;
    assert.equal(MAX_REPO_BYTES, 10737418240);
    assert.equal(cacheBudget(boundary, [215217977]), true);
    assert.equal(cacheBudget(boundary + 1, [215217977]), false);
    assert.equal(cacheBudget(9791765976, [215217977]), true);
    assert.equal(cacheBudget(9791765976, [600000000]), false);
    assert.equal(cacheBudget(NaN, []), false);
    assert.equal(await budgetAllowed(smallBudget), true);
    assert.equal(
        await budgetAllowed(async () => {
            throw new Error('offline');
        }),
        false
    );
    assert.equal(
        await budgetAllowed(async () => ({
            total_count: 2,
            actions_caches: [],
            active_caches_size_in_bytes: 0,
        })),
        false
    );
});

linuxTest(
    'disabled, wrong repository, scope off, master unavailable all stay cold',
    async (t) => {
        const { master } = await fixture(t);
        for (const override of [
            { IPTVNATOR_SPEC_TYPECHECK_CACHE: '' },
            { GITHUB_REPOSITORY: 'fork/iptvnator' },
            { SPEC_CACHE_SCOPE: 'false' },
        ]) {
            assert.equal(
                await prepareCache(
                    { ...master, ...override },
                    [config],
                    smallBudget
                ),
                undefined
            );
        }
        assert.equal(
            await prepareCache(master, [config], async () => {
                throw Error('offline');
            }),
            undefined
        );
    }
);

linuxTest(
    'independent attestation binds run, attempt, commit, job, check, annotation and matched key',
    async (t) => {
        const { data, digest } = await populated(t);
        assert.equal(
            await trustedAttestation(data, digest, key, proof(data, digest)),
            true
        );
        const mutations = [
            { run: { conclusion: 'failure' } },
            { run: { head_branch: 'fork' } },
            { run: { event: 'pull_request' } },
            { run: { head_repository: { full_name: 'fork/iptvnator' } } },
            { run: { head_sha: 'c'.repeat(40) } },
            { job: { conclusion: 'failure' } },
            { job: { name: 'Unrelated job' } },
            { job: { head_sha: 'c'.repeat(40) } },
            { check: { app: { slug: 'untrusted-app' } } },
            { check: { conclusion: 'failure' } },
            { annotation: { message: 'wrong digest' } },
            { annotation: { path: 'wrong-file' } },
        ];
        for (const mutation of mutations)
            assert.equal(
                await trustedAttestation(
                    data,
                    digest,
                    key,
                    proof(data, digest, mutation)
                ),
                false
            );
        assert.equal(
            await trustedAttestation(
                data,
                digest,
                key.replace('123', '999'),
                proof(data, digest)
            ),
            false
        );
        assert.equal(
            await trustedAttestation(
                { ...data, attempt: '2' },
                digest,
                key,
                proof(data, digest)
            ),
            false
        );
    }
);
linuxTest(
    'valid restores and corrupt bytes fail cold; only fresh budget can save',
    async (t) => {
        const { master, pull, state, data, digest } = await populated(t);
        assert.equal(
            (await prepareCache(pull, [config], proof(data, digest))).file(
                config
            ),
            state.file(config)
        );
        await markCacheReady(master);
        assert.equal(await finalizeCache(master, smallBudget, () => {}), true);
        await writeFile(state.file(config), 'corrupt');
        assert.equal(
            await prepareCache(pull, [config], proof(data, digest)),
            undefined
        );
        const newState = await prepareCache(master, [config], smallBudget);
        await writeFile(newState.file(config), 'state');
        await markCacheReady(master);
        assert.equal(
            await finalizeCache(master, async () => {
                throw Error('unavailable');
            }),
            false
        );
        await assert.rejects(readFile(newState.file(config)), {
            code: 'ENOENT',
        });
    }
);
linuxTest(
    'symlink, external hardlink, arbitrary file and over-budget subtree never attest',
    async (t) => {
        const { master } = await fixture(t);
        const outside = path.join(master.SPEC_CACHE_DIRECTORY, 'outside');
        await writeFile(outside, 'untouched');
        for (const bad of ['symlink', 'hardlink', 'arbitrary', 'oversize']) {
            const state = await prepareCache(master, [config], smallBudget);
            if (bad === 'symlink') await symlink(outside, state.file(config));
            if (bad === 'hardlink') await link(outside, state.file(config));
            if (bad === 'arbitrary')
                await writeFile(path.join(state.dir, 'unknown'), 'x');
            if (bad === 'oversize')
                await writeFile(
                    state.file(config),
                    Buffer.alloc(MAX_COMPILER_BYTES + 1)
                );
            await markCacheReady(master);
            assert.equal(
                await finalizeCache(master, smallBudget, () => {}),
                false
            );
            assert.equal(await readFile(outside, 'utf8'), 'untouched');
        }
    }
);
linuxTest(
    'real compiler detects changed spec against attested incremental state and recovers',
    async (t) => {
        const { root, master, pull } = await fixture(t);
        const project = path.join(root, 'apps/test');
        await mkdir(project, { recursive: true });
        const spec = path.join(project, 'fixture.ts');
        await writeFile(spec, 'const result: number = 1; export { result };');
        await writeFile(
            path.join(project, 'tsconfig.spec.json'),
            JSON.stringify({
                compilerOptions: { noEmit: true, strict: true, types: [] },
                files: ['fixture.ts'],
            })
        );
        const tsc = path.resolve('node_modules/typescript/bin/tsc');
        const run = (state) =>
            spawnSync(
                process.execPath,
                [
                    tsc,
                    '-p',
                    path.join(root, config),
                    '--noEmit',
                    '--pretty',
                    'false',
                    ...(state
                        ? [
                              '--incremental',
                              '--tsBuildInfoFile',
                              state.file(config),
                          ]
                        : []),
                ],
                { encoding: 'utf8' }
            );
        const state = await prepareCache(master, [config], smallBudget);
        assert.equal(run(state).status, 0);
        await markCacheReady(master);
        assert.equal(await finalizeCache(master, smallBudget, () => {}), true);
        const bytes = await readFile(path.join(state.dir, 'manifest.json'));
        // Same exact compact/expand contract as #2944; compiler is outside its namespace.
        const cacheRoot = master.SPEC_CACHE_DIRECTORY;
        const transformRoot = path.join(
            cacheRoot,
            'jest-transform-cache-' + 'a'.repeat(32) + '-' + 'b'.repeat(32),
            'ab'
        );
        await mkdir(transformRoot, { recursive: true });
        const transform = Buffer.alloc(8192, 7);
        await writeFile(
            path.join(transformRoot, 'one_ab' + '0'.repeat(30)),
            transform
        );
        await writeFile(
            path.join(transformRoot, 'two_ab' + '0'.repeat(30)),
            transform
        );
        const compilerBytes = await readFile(state.file(config));
        compactJestCache(cacheRoot);
        expandJestCache(cacheRoot);
        assert.deepEqual(await readFile(state.file(config)), compilerBytes);
        assert.deepEqual(
            await readFile(path.join(state.dir, 'manifest.json')),
            bytes
        );
        const restore = await prepareCache(
            pull,
            [config],
            proof(JSON.parse(bytes), hash(bytes))
        );
        assert.ok(restore);
        assert.equal(run(restore).status, 0);
        await writeFile(
            spec,
            'const result: number = "broken"; export { result };'
        );
        const red = run(restore);
        assert.notEqual(red.status, 0);
        assert.match(red.stdout, /TS2322/);
        await writeFile(spec, 'const result: number = 1; export { result };');
        assert.equal(run(restore).status, 0);
    }
);

linuxTest(
    'no untrusted restored compiler state can be attested without fresh generation',
    async (t) => {
        const { master } = await fixture(t);
        const dir = path.join(master.SPEC_CACHE_DIRECTORY, 'spec-compiler-v1');
        await mkdir(dir);
        await writeFile(
            path.join(dir, hash(config) + '.tsbuildinfo'),
            'arbitrary'
        );
        assert.equal(await finalizeCache(master, smallBudget, () => {}), false);
        await assert.rejects(
            readFile(path.join(dir, hash(config) + '.tsbuildinfo')),
            { code: 'ENOENT' }
        );
    }
);

linuxTest(
    'compiler byte cap includes the attestation manifest itself',
    async (t) => {
        const { master } = await fixture(t);
        const state = await prepareCache(master, [config], smallBudget);
        await writeFile(state.file(config), Buffer.alloc(MAX_COMPILER_BYTES));
        await markCacheReady(master);
        assert.equal(await finalizeCache(master, smallBudget, () => {}), false);
    }
);
