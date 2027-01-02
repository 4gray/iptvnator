import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { CROSS_PLATFORM_LABEL, evaluatePrE2EScope } from './pr-e2e-scope.mjs';

const buildWorkflowConfig = parse(
    fs.readFileSync(
        new URL('../../.github/workflows/build-and-make.yaml', import.meta.url),
        'utf8'
    )
);
const posixOnly = { skip: process.platform === 'win32' };

test('Windows x64 release packaging enables and verifies the pinned managed Cloudflare bundle', () => {
    const { steps } = buildWorkflowConfig.jobs['build-cross-platform'];
    const make = steps.find(({ name }) => name === 'Make Electron app');
    const verify = steps.find(
        ({ name }) => name === 'Verify packaged worker layout'
    );
    const mac = steps.find(({ name }) => name === 'Make Electron app (macOS)');
    const gate =
        "${{ (matrix.os == 'windows' && matrix.arch == 'x64') && '1' || '0' }}";
    assert.equal(make.env.IPTVNATOR_BUNDLE_CLOUDFLARED, gate);
    assert.equal(verify.env.IPTVNATOR_BUNDLE_CLOUDFLARED, gate);
    assert.equal(mac.env.IPTVNATOR_BUNDLE_CLOUDFLARED, undefined);
    assert.ok(steps.indexOf(make) < steps.indexOf(verify));
    assert.match(verify.run, /verify:package-layout/);
});

test(
    'macOS ticket validation retries only a lost connection',
    posixOnly,
    (t) => {
        const root = fs.mkdtempSync(
            path.join(os.tmpdir(), 'stapler-validation-')
        );
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        fs.mkdirSync(path.join(root, 'dist/executables/mac/IPTVnator.app'), {
            recursive: true,
        });
        const step = buildWorkflowConfig.jobs[
            'build-cross-platform'
        ].steps.find(({ name }) => name === 'Verify signed macOS app');
        const stubs = `
        codesign() { echo "codesign $1"; }
        spctl() { echo "gatekeeper"; }
        sleep() { echo "wait $1"; }
        xattr() { :; }
        xcrun() {
            test "$*" = 'stapler validate dist/executables/mac/IPTVnator.app' || return 99
            echo attempt >> attempts
            if [ "$(wc -l < attempts)" -eq 1 ]; then
                echo "$STAPLER_ERROR" >&2
                return 68
            fi
            return "$STAPLER_RETRY_STATUS"
        }
    `;
        const script = step.run.replaceAll('${{ matrix.arch }}', 'x64');
        const connectionLost =
            'error is Error Domain=NSURLErrorDomain Code=-1005 "The network connection was lost."';
        for (const [error, retryStatus, expectedStatus, attempts] of [
            [connectionLost, 0, 0, 2],
            [connectionLost, 68, 68, 2],
            ['Ticket does not match the bundle.', 0, 68, 1],
            ['Error Domain=NSURLErrorDomain Code=-10050', 0, 68, 1],
        ]) {
            fs.writeFileSync(path.join(root, 'attempts'), '');
            const result = spawnSync('bash', ['-c', stubs + script], {
                cwd: root,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    STAPLER_ERROR: error,
                    STAPLER_RETRY_STATUS: String(retryStatus),
                },
            });
            assert.equal(result.status, expectedStatus, result.stderr);
            assert.match(result.stdout, /codesign --verify\ngatekeeper/);
            assert.equal(
                fs.readFileSync(path.join(root, 'attempts'), 'utf8'),
                'attempt\n'.repeat(attempts)
            );
            assert.equal(result.stdout.includes('wait 5'), attempts === 2);
            assert.equal(
                result.stdout.includes('::group::Extended attributes'),
                expectedStatus !== 0
            );
        }
    }
);

test(
    'PR merge scope selects packaging inputs and preserves website validation',
    posixOnly,
    (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'packaging-pr-'));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const repo = path.join(root, 'repo');
        fs.mkdirSync(path.join(repo, 'apps', 'website'), { recursive: true });
        fs.mkdirSync(path.join(repo, 'tools', 'packaging'), {
            recursive: true,
        });
        fs.copyFileSync(
            new URL('./pr-build-scope.mjs', import.meta.url),
            path.join(repo, 'tools/packaging/pr-build-scope.mjs')
        );
        fs.copyFileSync(
            new URL('./pr-e2e-scope.mjs', import.meta.url),
            path.join(repo, 'tools/packaging/pr-e2e-scope.mjs')
        );

        fs.copyFileSync(
            new URL('./local-tooling-scope.mjs', import.meta.url),
            path.join(repo, 'tools/packaging/local-tooling-scope.mjs')
        );

        const output = path.join(root, 'output');
        const env = {
            ...Object.fromEntries(
                Object.entries(process.env).filter(
                    ([key]) => !/^GIT_/i.test(key)
                )
            ),
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
        };
        const jobs = buildWorkflowConfig.jobs;
        const scopeJob = jobs['appstream-website'];
        const scope = scopeJob.steps.find((step) => step.id === 'scope');

        function git(...args) {
            const result = spawnSync(
                'git',
                [
                    '-c',
                    'user.name=Fixture',
                    '-c',
                    'user.email=fixture@example.test',
                    '-c',
                    'commit.gpgsign=false',
                    '-c',
                    'core.hooksPath=/dev/null',
                    ...args,
                ],
                { cwd: repo, encoding: 'utf8', env }
            );
            assert.equal(result.status, 0, result.stderr);
        }

        // Packaging follows the label alone; the diff only decides whether
        // the scope step recommends the label and runs the website check.
        function check(website, recommended, e2e, labels = []) {
            const packaging = labels.includes('package-build');
            fs.writeFileSync(
                path.join(root, 'pr-labels.json'),
                JSON.stringify(labels)
            );
            fs.writeFileSync(output, '');
            const result = spawnSync('bash', ['-c', scope.run], {
                cwd: repo,
                encoding: 'utf8',
                env: {
                    ...env,
                    GITHUB_OUTPUT: output,
                    GITHUB_STEP_SUMMARY: path.join(root, 'summary'),
                    RUNNER_TEMP: root,
                },
            });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(
                fs.readFileSync(output, 'utf8'),
                `check-website=${website && !packaging}\npackaging=${packaging}\n`
            );
            assert.equal(
                /::notice::Packaging inputs changed/.test(result.stdout),
                recommended && !packaging,
                result.stdout
            );
            const ci = parse(
                fs.readFileSync(
                    new URL('../../.github/workflows/ci.yml', import.meta.url),
                    'utf8'
                )
            );
            const e2eScope = ci.jobs['fast-gates'].steps.find(
                ({ id }) => id === 'e2e'
            );
            assert.ok(e2eScope, 'PR E2E needs the original path filter');
            fs.writeFileSync(output, '');
            const e2eResult = spawnSync('bash', ['-c', e2eScope.run], {
                cwd: repo,
                encoding: 'utf8',
                env: { ...env, GITHUB_OUTPUT: output, RUNNER_TEMP: root },
            });
            assert.equal(e2eResult.status, 0, e2eResult.stderr);
            const e2eLines = fs.readFileSync(output, 'utf8').trim().split('\n');
            assert.equal(e2eLines[0], `run=${e2e}`);
        }

        git('init', '-b', 'main');
        fs.writeFileSync(path.join(repo, 'apps/website/page.astro'), 'before');
        fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), 'before');
        git('add', '.');
        git('commit', '-m', 'base');
        check(true, true, true); // A missing parent keeps the cheap checks.

        git('switch', '-c', 'site');
        fs.writeFileSync(path.join(repo, 'apps/website/page.astro'), 'after');
        git('commit', '-am', 'site change');
        git('switch', 'main');
        fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), 'updated on base');
        git('commit', '-am', 'base change');
        git('merge', '--no-ff', '--no-edit', 'site');
        check(true, false, false);

        git('mv', 'pnpm-lock.yaml', 'apps/website/moved.yaml');
        git('commit', '-m', 'move into site');
        check(true, true, true);

        for (const [file, packaging] of [
            ['apps/web/src/app/example.ts', false],
            ['libs/portal/example/src/example.ts', false],
            ['apps/web-backend/src/example.ts', false],
            ['apps/tv/src/example.ts', false],
            ['apps/web-e2e/src/example.e2e.ts', false],
            ['apps/electron-backend-e2e/src/example.e2e.ts', false],
            ['libs/portal/webpack.config.cjs', true],
            ['docs/example.md', false],
            ['apps/electron-backend/src/example.ts', true],
            ['apps/electron-backend/native/example.cc', true],
            ['libs/services/src/lib/example-electron.ts', true],
            ['libs/shared/database/src/example.ts', true],
            ['tools/packaging/example.mjs', true],
            ['tools/embedded-mpv/example.mjs', true],
            ['tools/build/example.mjs', true],
            ['tools/release/nightly-version.mjs', true],
            ['tools/testing/launch-packaged-electron.mjs', true],
            ['patches/example.patch', true],
            ['package.json', true],
            ['pnpm-workspace.yaml', true],
            ['.nvmrc', true],
            ['apps/web/project.json', true],
            ['libs/portal/tsconfig.lib.json', true],
            ['.github/workflows/build-and-make.yaml', true],
            ['unknown-input', true],
            ['libs/portal/unusual\nname.ts', true],
        ]) {
            fs.mkdirSync(path.dirname(path.join(repo, file)), {
                recursive: true,
            });
            fs.writeFileSync(path.join(repo, file), 'fixture');
            git('add', '.');
            git('commit', '-m', 'change fixture');
            check(false, packaging, !file.startsWith('docs/'));
        }
        git(
            'mv',
            'apps/electron-backend/src/example.ts',
            'apps/web/src/moved.ts'
        );
        git('commit', '-m', 'move out of Electron');
        check(false, true, true);
        check(false, true, true, ['package-build']);
        fs.writeFileSync(
            path.join(repo, 'apps/website/page.astro'),
            'mixed site'
        );
        fs.writeFileSync(
            path.join(repo, 'apps/web/src/app/example.ts'),
            'mixed renderer'
        );
        git('commit', '-am', 'mixed website and renderer');
        check(true, false, true);
        check(true, false, true, ['package-build']);
        git('rm', 'apps/website/page.astro');
        fs.writeFileSync(
            path.join(repo, 'docs/example.md'),
            'mixed documentation'
        );
        git('commit', '-am', 'mixed website deletion and documentation');
        check(true, false, false);
        git('commit', '--allow-empty', '-m', 'empty fixture');
        check(false, false, false);
        check(false, false, false, ['cross-platform-e2e']);

        assert.deepEqual(scopeJob.permissions, {
            contents: 'read',
            'pull-requests': 'read',
        });

        assert.equal(scopeJob.if, "github.event_name == 'pull_request'");
        assert.equal(
            jobs['nightly-version'].if,
            "github.event_name != 'pull_request'"
        );
        assert.equal(scopeJob.steps[0].with['fetch-depth'], 2);
        assert.deepEqual(scopeJob.concurrency, {
            group: '${{ github.workflow }}-appstream-scope-${{ github.event.pull_request.number }}',
            'cancel-in-progress': true,
        });
        assert.equal(
            jobs['linux-embedded-mpv-runtime'].needs,
            'appstream-website'
        );
        for (const job of [
            jobs['linux-embedded-mpv-runtime'],
            jobs['build-cross-platform'],
        ]) {
            assert.match(job.if, /!cancelled\(\)/);
            assert.match(job.if, /github\.event_name != 'pull_request'/);
            assert.match(
                job.if,
                /needs\.appstream-website\.result == 'success'\s*&&\s*needs\.appstream-website\.outputs\.packaging == 'true'/
            );
        }
        // Skipped planning jobs must not propagate past successful builds.
        for (const id of ['build-linux', 'create-release']) {
            const job = jobs[id];
            assert.match(job.if, /!cancelled\(\)/);
            for (const need of job.needs) {
                assert.ok(
                    job.if.includes(`needs.${need}.result == 'success'`),
                    `${id} must require ${need} to succeed`
                );
            }
        }
    }
);

test(
    'standalone AppStream check rejects a missing or empty built screenshot',
    posixOnly,
    (t) => {
        const root = fs.mkdtempSync(
            path.join(os.tmpdir(), 'appstream-website-')
        );
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const output = path.join(root, 'dist/apps/website/appstream');
        fs.mkdirSync(output, { recursive: true });
        const job = buildWorkflowConfig.jobs['appstream-website'];
        const step = job.steps.find(
            ({ name }) => name === 'Verify built screenshots'
        );
        const packageStep = buildWorkflowConfig.jobs['build-linux'].steps.find(
            ({ name }) => name === 'Verify AppStream website assets'
        );
        assert.equal(packageStep.run, step.run);
        assert.equal(packageStep.if, "matrix.os == 'linux'");
        const verify = () =>
            spawnSync('bash', ['-c', step.run], {
                cwd: root,
                encoding: 'utf8',
            });
        for (const name of ['player', 'playlists', 'epg']) {
            fs.writeFileSync(path.join(output, `${name}.png`), 'fixture');
        }
        const missing = verify();
        assert.equal(missing.status, 1);
        assert.match(missing.stdout, /settings\.png/);

        fs.writeFileSync(path.join(output, 'settings.png'), '');
        assert.equal(verify().status, 1);
        fs.writeFileSync(path.join(output, 'settings.png'), 'fixture');
        assert.equal(verify().status, 0);
    }
);

test(
    'a superseded or closed PR cannot change the rolling draft',
    posixOnly,
    (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-head-'));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const output = path.join(root, 'output');
        const steps = buildWorkflowConfig.jobs['create-release'].steps;
        const guard = steps.find((step) => step.id === 'pr-state');
        const head = 'a'.repeat(40);
        const fixture = 'gh() { printf "%s\\n" "$FIXTURE_PR"; }\n';

        for (const [live, current] of [
            [`open ${head}`, true],
            [`open ${'b'.repeat(40)}`, false],
            [`closed ${head}`, false],
        ]) {
            fs.writeFileSync(output, '');
            const result = spawnSync('bash', ['-c', fixture + guard.run], {
                cwd: root,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    FIXTURE_PR: live,
                    GITHUB_OUTPUT: output,
                    GITHUB_REPOSITORY: 'fixture/project',
                    PR_NUMBER: '1',
                    HEAD_SHA: head,
                },
            });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(
                fs.readFileSync(output, 'utf8'),
                `current=${current}\n`
            );
        }
        for (const name of [
            'Prune stale draft assets',
            'Create Draft Release',
        ]) {
            assert.match(
                steps.find((step) => step.name === name).if,
                /steps\.pr-state\.outputs\.current == 'true'/
            );
        }
    }
);

test('master pushes run the unit suite and the journeys on the newest commit only', (t) => {
    const ci = parse(
        fs.readFileSync(
            new URL('../../.github/workflows/ci.yml', import.meta.url),
            'utf8'
        )
    );
    for (const name of [
        'unit-primary',
        'unit-auxiliary',
        'performance-journeys',
    ]) {
        const job = ci.jobs[name];
        // Either prerequisite can finish last, so both must have checked.
        for (const gate of ['fast-gates', 'lint']) {
            assert.ok(job.needs.includes(gate));
            assert.ok(
                job.if.includes(`needs.${gate}.outputs.superseded != 'true'`)
            );
        }
        assert.equal(job.concurrency['cancel-in-progress'], false);
        assert.match(
            job.concurrency.group,
            /github\.event_name == 'push' && github\.run_attempt == 1 && 'master' \|\| github\.run_id/
        );
    }
    assert.notEqual(
        ci.jobs['unit-primary'].concurrency.group,
        ci.jobs['unit-auxiliary'].concurrency.group,
        'independent lanes must not cancel each other'
    );
    const aggregate = ci.jobs['unit-and-typecheck'];
    assert.deepEqual(aggregate.needs, [
        'fast-gates',
        'lint',
        'unit-primary',
        'unit-auxiliary',
    ]);
    for (const gate of ['fast-gates', 'lint']) {
        assert.ok(
            aggregate.if.includes(`needs.${gate}.outputs.superseded != 'true'`)
        );
    }
    // Compares each push with the previous one, so no push may skip it.
    assert.doesNotMatch(ci.jobs['initial-bytes-ratchet'].if, /superseded/);

    for (const gate of ['fast-gates', 'lint']) {
        const { outputs, steps } = ci.jobs[gate];
        assert.equal(
            outputs.superseded,
            '${{ steps.superseded.outputs.superseded }}'
        );
        // Last, so nothing slow runs between the answer and the job's end.
        assert.deepEqual(steps.at(-1), {
            name: 'Detect a newer master commit',
            id: 'superseded',
            if: "github.event_name == 'push' && github.run_attempt == 1",
            run: 'bash tools/packaging/detect-newer-master.sh',
        });
    }
    if (process.platform === 'win32') return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'superseded-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const output = path.join(root, 'output');
    for (const [git, expected] of [
        ["printf 'aaa\\trefs/heads/master\\n'", ''],
        ["printf 'bbb\\trefs/heads/master\\n'", 'superseded=true\n'],
        ['return 128', ''],
    ]) {
        fs.writeFileSync(output, '');
        const mock = `git() { ${git}; }; export -f git; bash tools/packaging/detect-newer-master.sh`;
        const result = spawnSync('bash', ['-c', mock], {
            cwd: new URL('../..', import.meta.url),
            encoding: 'utf8',
            env: { ...process.env, GITHUB_SHA: 'aaa', GITHUB_OUTPUT: output },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(fs.readFileSync(output, 'utf8'), expected);
    }
});

test(
    'Web checkout has one bounded same-event retry and an exact successful HEAD gate',
    posixOnly,
    (t) => {
        const { jobs } = parse(
            fs.readFileSync(
                new URL('../../.github/workflows/e2e-tests.yaml', import.meta.url),
                'utf8'
            )
        );
        const job = jobs['web-e2e-tests'];
        assert.equal(job['timeout-minutes'], 25);
        assert.deepEqual(job.strategy.matrix.shard, [1, 2, 3]);
        const [first, retry, verify] = job.steps;
        assert.equal(first.id, 'web-checkout');
        assert.equal(retry.id, 'web-checkout-retry');
        assert.equal(first.uses, 'actions/checkout@v7');
        assert.equal(retry.uses, first.uses);
        assert.equal(first['timeout-minutes'], 3);
        assert.equal(retry['timeout-minutes'], 3);
        assert.equal(first['continue-on-error'], true);
        assert.equal(retry['continue-on-error'], undefined);
        assert.equal(
            retry.if,
            "${{ !cancelled() && steps.web-checkout.outcome == 'failure' }}"
        );
        assert.deepEqual(first.with, {
            'fetch-depth': 1,
            'persist-credentials': false,
        });
        assert.deepEqual(retry.with, first.with);
        assert.equal(verify.if, '${{ !cancelled() }}');
        assert.deepEqual(verify.env, {
            FIRST_CHECKOUT: '${{ steps.web-checkout.outcome }}',
            RETRY_CHECKOUT: '${{ steps.web-checkout-retry.outcome }}',
        });
        assert.equal(
            job.steps.filter((step) =>
                step.uses?.startsWith('actions/checkout')
            ).length,
            2
        );

        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-checkout-'));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const git = (...args) => {
            const result = spawnSync('git', args, {
                cwd: root,
                encoding: 'utf8',
            });
            assert.equal(result.status, 0, result.stderr);
            return result.stdout.trim();
        };
        git('init', '-q');
        git(
            '-c',
            'user.name=CI fixture',
            '-c',
            'user.email=ci@example.test',
            'commit',
            '--allow-empty',
            '-qm',
            'fixture'
        );
        const sha = git('rev-parse', 'HEAD');
        for (const [firstOutcome, retryOutcome, expectedSha, status] of [
            ['success', 'skipped', sha, 0],
            ['failure', 'success', sha, 0],
            ['failure', 'skipped', sha, 1],
            ['failure', 'failure', sha, 1],
            ['cancelled', 'skipped', sha, 1],
            ['success', 'skipped', '0'.repeat(40), 1],
        ]) {
            const result = spawnSync('bash', ['-c', verify.run], {
                cwd: root,
                env: {
                    ...process.env,
                    FIRST_CHECKOUT: firstOutcome,
                    RETRY_CHECKOUT: retryOutcome,
                    GITHUB_SHA: expectedSha,
                },
            });
            assert.equal(result.status, status);
        }
    }
);

test(
    'Electron summary checkout has one bounded exact retry and preserves full paired history',
    posixOnly,
    (t) => {
        const { jobs } = parse(
            fs.readFileSync(
                new URL(
                    '../../.github/workflows/e2e-tests.yaml',
                    import.meta.url
                ),
                'utf8'
            )
        );
        const job = jobs['electron-e2e-summary'];
        const [first, retry, verify, witness] = job.steps;
        assert.equal(job['timeout-minutes'], 10);
        assert.deepEqual(job.needs, [
            'build-electron-e2e',
            'electron-e2e-tests',
        ]);
        assert.equal(first.id, 'electron-summary-checkout');
        assert.equal(retry.id, 'electron-summary-checkout-retry');
        assert.equal(first.uses, 'actions/checkout@v7');
        assert.equal(retry.uses, first.uses);
        assert.equal(first['timeout-minutes'], 3);
        assert.equal(retry['timeout-minutes'], 3);
        assert.equal(first['continue-on-error'], true);
        assert.equal(retry['continue-on-error'], undefined);
        assert.equal(
            retry.if,
            "${{ !cancelled() && steps.electron-summary-checkout.outcome == 'failure' }}"
        );
        assert.deepEqual(first.with, {
            ref: '${{ github.sha }}',
            'persist-credentials': false,
            'fetch-depth':
                "${{ env.WIP_ELECTRON_PAIR == 'true' && '0' || '1' }}",
        });
        assert.deepEqual(retry.with, first.with);
        assert.equal(verify.if, '${{ !cancelled() }}');
        assert.equal(
            witness.name,
            'Verify exact upstream witness for WIP summary'
        );
        assert.equal(witness.if, "env.WIP_ELECTRON_PAIR == 'true'");
        assert.equal(
            job.steps.filter((step) =>
                step.uses?.startsWith('actions/checkout')
            ).length,
            2
        );

        const root = fs.mkdtempSync(
            path.join(os.tmpdir(), 'electron-summary-checkout-')
        );
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const full = path.join(root, 'full');
        const shallow = path.join(root, 'shallow');
        fs.mkdirSync(full);
        const git = (cwd, ...args) => {
            const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
            assert.equal(result.status, 0, result.stderr);
            return result.stdout.trim();
        };
        git(full, 'init', '-q');
        git(
            full,
            '-c',
            'user.name=CI fixture',
            '-c',
            'user.email=ci@example.test',
            'commit',
            '--allow-empty',
            '-qm',
            'fixture'
        );
        const sha = git(full, 'rev-parse', 'HEAD');
        git(
            root,
            'clone',
            '-q',
            '--depth=1',
            new URL('file://' + full).href,
            shallow
        );
        assert.equal(
            git(shallow, 'rev-parse', '--is-shallow-repository'),
            'true'
        );
        for (const [
            cwd,
            paired,
            firstOutcome,
            retryOutcome,
            expectedSha,
            status,
        ] of [
            [full, 'true', 'success', 'skipped', sha, 0],
            [full, 'true', 'failure', 'success', sha, 0],
            [full, 'true', 'failure', 'skipped', sha, 1],
            [full, 'true', 'failure', 'failure', sha, 1],
            [full, 'true', 'cancelled', 'skipped', sha, 1],
            [full, 'true', 'success', 'skipped', '0'.repeat(40), 1],
            [shallow, 'true', 'success', 'skipped', sha, 1],
            [shallow, 'false', 'success', 'skipped', sha, 0],
        ]) {
            const result = spawnSync('bash', ['-c', verify.run], {
                cwd,
                env: {
                    ...process.env,
                    WIP_ELECTRON_PAIR: paired,
                    FIRST_CHECKOUT: firstOutcome,
                    RETRY_CHECKOUT: retryOutcome,
                    GITHUB_SHA: expectedSha,
                },
            });
            assert.equal(result.status, status);
        }
    }
);

test('CI and E2E workflows abort a stalled git fetch so checkout can retry', () => {
    // A caller's env does not reach a reusable workflow, so both files set it.
    for (const name of ['ci.yml', 'e2e-tests.yaml']) {
        const { env } = parse(
            fs.readFileSync(
                new URL(`../../.github/workflows/${name}`, import.meta.url),
                'utf8'
            )
        );
        assert.equal(env?.GIT_HTTP_LOW_SPEED_LIMIT, '1000', name);
        assert.equal(env?.GIT_HTTP_LOW_SPEED_TIME, '60', name);
    }
});

test('PR E2E starts after fast gates independently of the unchanged Lint gate', () => {
    const ci = parse(
        fs.readFileSync(
            new URL('../../.github/workflows/ci.yml', import.meta.url),
            'utf8'
        )
    );
    const e2e = ci.jobs['pr-e2e'];
    assert.equal(e2e.needs, 'fast-gates');
    assert.match(e2e.if, /!cancelled\(\)/);
    assert.match(e2e.if, /github\.event_name == 'pull_request'/);
    assert.match(e2e.if, /needs\.fast-gates\.result == 'success'/);
    assert.match(e2e.if, /needs\.fast-gates\.outputs\.e2e == 'true'/);
    assert.doesNotMatch(e2e.if, /lint|initial-bytes-ratchet/);
    assert.equal(ci.jobs.lint.name, 'Lint');
    assert.ok(
        ci.jobs.lint.steps.some(({ run }) => run === 'pnpm run typecheck:ci')
    );
    assert.ok(
        ci.jobs.lint.steps.some(
            ({ name }) => name === 'Lint affected projects (PR)'
        )
    );
    assert.ok(ci.jobs['unit-and-typecheck'].needs.includes('lint'));
    assert.match(
        ci.jobs['unit-and-typecheck'].if,
        /needs\.lint\.result == 'success'/
    );
});

test('both unit lanes retain scope and the original required aggregate fails closed', () => {
    const ci = parse(
        fs.readFileSync(
            new URL('../../.github/workflows/ci.yml', import.meta.url),
            'utf8'
        )
    );
    for (const lane of ['unit-primary', 'unit-auxiliary']) {
        const unitSteps = ci.jobs[lane].steps;
        const scopeIndex = unitSteps.findIndex(({ id }) => id === 'scope');
        const chromiumIndex = unitSteps.findIndex(
            ({ name }) =>
                name === 'Install Chromium for IndexedDB unit contracts'
        );
        assert.ok(scopeIndex >= 0 && chromiumIndex > scopeIndex, lane);
        assert.equal(
            unitSteps[chromiumIndex].if,
            "steps.scope.outputs.run == 'true'",
            lane
        );
    }
    // Independent validation commands remain unconditional and appear once.
    const primary = ci.jobs['unit-primary'].steps;
    const auxiliary = ci.jobs['unit-auxiliary'].steps;
    const placement = [
        [
            primary,
            auxiliary,
            'Typecheck Jest spec programs',
            'pnpm run typecheck:spec:test && pnpm run typecheck:spec',
        ],
        [
            auxiliary,
            primary,
            'Test the performance harness',
            'pnpm nx run electron-backend-e2e:test-performance-harness --skip-nx-cache',
        ],
        [
            auxiliary,
            primary,
            'Validate unused code',
            'pnpm run code:unused:validate',
        ],
        [
            auxiliary,
            primary,
            'Validate function size',
            'pnpm run code:function-size:validate',
        ],
        [
            auxiliary,
            primary,
            'Validate console usage',
            'pnpm run code:console:validate',
        ],
    ];
    for (const [lane, other, name, command] of placement) {
        assert.equal(other.filter((step) => step.name === name).length, 0);
        const matches = lane.filter((step) => step.name === name);
        assert.equal(matches.length, 1);
        assert.equal(matches[0].run, command);
        assert.equal(matches[0].if, undefined);
        assert.ok(
            lane.indexOf(matches[0]) <
                lane.findIndex((step) => step.id === 'scope')
        );
    }
    const aggregate = ci.jobs['unit-and-typecheck'];
    assert.equal(aggregate.name, 'Unit Tests and Typechecks');
    assert.match(aggregate.if, /!cancelled\(\)/);
    assert.match(aggregate.if, /needs\.fast-gates\.result == 'success'/);
    assert.match(aggregate.if, /needs\.lint\.result == 'success'/);
    const reports = aggregate.steps[0];
    assert.deepEqual(reports.env, {
        PRIMARY: '${{ needs.unit-primary.outputs.report }}',
        AUXILIARY: '${{ needs.unit-auxiliary.outputs.report }}',
    });
    for (const lane of ['unit-primary', 'unit-auxiliary']) {
        assert.equal(
            ci.jobs[lane].outputs.report,
            '${{ steps.upload-lane.outcome }}'
        );
        assert.ok(ci.jobs[lane].steps.some((s) => s.id === 'upload-lane'));
    }
    const pack = primary.find((step) => step.id === 'pack');
    assert.match(pack.if, /steps.unit-coverage.outcome == 'success'/);
    assert.match(pack.if, /steps.non-tier-a.outcome == 'failure'/);
    assert.equal(
        primary.find((step) => step.id === 'upload-lane').if,
        "!cancelled() && steps.pack.outcome == 'success'"
    );
    // A Tier B/C failure can still produce complete Tier A reports. It
    // must fail the required check even after the coverage upload succeeds.
    const requireLanes = aggregate.steps.at(-1);
    assert.equal(requireLanes.if, 'always()');
    assert.deepEqual(requireLanes.env, {
        PRIMARY: '${{ needs.unit-primary.result }}',
        AUXILIARY: '${{ needs.unit-auxiliary.result }}',
        PRIMARY_SCOPE: '${{ needs.unit-primary.outputs.run-coverage }}',
        AUXILIARY_SCOPE: '${{ needs.unit-auxiliary.outputs.run-coverage }}',
    });
    if (process.platform === 'win32') return;
    for (const [first, second, expected] of [
        ['success', 'success', 0],
        ['success', 'failure', 1],
        ['skipped', 'success', 1],
        ['', 'success', 1],
    ]) {
        const result = spawnSync('bash', ['-e', '-c', reports.run], {
            env: { ...process.env, PRIMARY: first, AUXILIARY: second },
            encoding: 'utf8',
        });
        assert.equal(result.status, expected, result.stderr);
    }
    for (const [primary, auxiliary, primaryScope, auxiliaryScope, expected] of [
        ['success', 'success', 'true', 'true', 0],
        ['success', 'success', 'false', 'false', 0],
        ['failure', 'success', 'true', 'true', 1],
        ['success', 'skipped', 'true', 'true', 1],
        ['success', 'success', 'true', 'false', 1],
        ['success', 'success', '', '', 1],
    ]) {
        const result = spawnSync(
            'bash',
            ['-eo', 'pipefail', '-c', requireLanes.run],
            {
                env: {
                    ...process.env,
                    PRIMARY: primary,
                    AUXILIARY: auxiliary,
                    PRIMARY_SCOPE: primaryScope,
                    AUXILIARY_SCOPE: auxiliaryScope,
                },
                encoding: 'utf8',
            }
        );
        assert.equal(result.status, expected, result.stderr);
    }
});

test(
    'fast CI checks gate expensive PR jobs without cancelling draft publication',
    posixOnly,
    () => {
        const readWorkflow = (name) =>
            parse(
                fs.readFileSync(
                    new URL(`../../.github/workflows/${name}`, import.meta.url),
                    'utf8'
                )
            );
        const ci = readWorkflow('ci.yml');
        const e2e = readWorkflow('e2e-tests.yaml');
        const docker = readWorkflow('docker.yml');
        const codeql = readWorkflow('codeql-analysis.yml');
        const gate = ci.jobs['fast-gates'];
        assert.ok(gate, 'CI needs a consolidated fast-gates job');
        assert.equal(
            ci.jobs.preflight,
            undefined,
            'CI should not queue a separate fan-in preflight runner'
        );
        assert.ok(
            gate.steps.some(({ name }) => name === 'Run actionlint'),
            'fast-gates runs actionlint'
        );
        for (const stepName of [
            'Validate release note format',
            'Require a release note for user-visible changes',
            'Select PR E2E scope',
        ]) {
            const step = gate.steps.find(({ name }) => name === stepName);
            assert.ok(step, stepName);
            assert.equal(step.if, "github.event_name == 'pull_request'");
        }
        assert.ok(
            gate.steps.some(({ id }) => id === 'scope'),
            'fast-gates computes performance journey scope'
        );

        for (const id of [
            'unit-primary',
            'unit-auxiliary',
            'initial-bytes-ratchet',
            'performance-journeys',
        ]) {
            assert.deepEqual(ci.jobs[id].needs, ['fast-gates', 'lint'], id);
            assert.match(ci.jobs[id].if, /!cancelled\(\)/);
            assert.match(
                ci.jobs[id].if,
                /needs\.fast-gates\.result == 'success'/
            );
            assert.match(ci.jobs[id].if, /needs\.lint\.result == 'success'/);
        }
        assert.doesNotMatch(
            ci.jobs['pr-e2e'].if,
            /initial-bytes-ratchet/,
            'PR E2E starts after fast gates without waiting on initial-bytes-ratchet'
        );
        assert.match(
            ci.jobs['pr-e2e'].if,
            /needs\.fast-gates\.outputs\.e2e == 'true'/
        );
        assert.match(
            ci.jobs['performance-journeys'].if,
            /needs\.fast-gates\.outputs\.run == 'true'/
        );

        const dockerSteps = docker.jobs.build.steps;
        const qemuStep = dockerSteps.find(({ name }) => name === 'Set up QEMU');
        assert.equal(
            qemuStep.if,
            "steps.docker-meta.outputs.publish == 'true'"
        );
        const dockerBuildStep = dockerSteps.find(
            ({ name }) => name === 'Build Docker image'
        );
        assert.match(
            dockerBuildStep.with['cache-to'],
            /steps\.docker-meta\.outputs\.publish == 'true'/
        );
        assert.equal(dockerBuildStep.with['cache-from'], 'type=gha');
        assert.ok(
            !docker.on.pull_request.paths.includes('apps/web/**') &&
                !docker.on.pull_request.paths.includes('libs/**'),
            'docker PR trigger skips pure frontend/lib edits already checked by CI'
        );
        for (const requiredPath of [
            'docker/**',
            'apps/web-backend/**',
            'apps/tv-setup/**',
            'libs/shared/**',
            'libs/tv/util/**',
            'package.json',
            'pnpm-lock.yaml',
        ]) {
            assert.ok(
                docker.on.pull_request.paths.includes(requiredPath),
                `docker PR trigger includes ${requiredPath}`
            );
        }

        assert.ok(
            !('pull_request' in codeql.on),
            'CodeQL analyzes master and the weekly schedule, not every PR push'
        );
        assert.ok('schedule' in codeql.on && 'workflow_dispatch' in codeql.on);
        assert.ok(
            codeql.on.push['paths-ignore'].includes('**/*.md'),
            'codeql push ignores docs'
        );
        assert.ok(
            codeql.on.push['paths-ignore'].includes(
                'apps/web/src/assets/i18n/**'
            ),
            'codeql push ignores locale json'
        );

        // Master pushes share a group without cancellation: the run in
        // progress finishes and only the newest pending push follows it.
        for (const [name, workflow] of [
            ['e2e-tests.yaml', e2e],
            ['codeql-analysis.yml', codeql],
            ['build-and-make.yaml', buildWorkflowConfig],
        ]) {
            assert.match(
                workflow.concurrency.group,
                /github\.event_name == 'push' &&[^|]*'(master|nightly)'/,
                `${name} groups master pushes`
            );
            assert.match(
                workflow.concurrency.group,
                /\|\| github\.run_id \}\}$/,
                `${name} keeps manual runs in a unique group`
            );
        }
        assert.equal(
            e2e.concurrency['cancel-in-progress'],
            "${{ github.event_name == 'pull_request' }}"
        );
        for (const workflow of [codeql, buildWorkflowConfig]) {
            assert.equal(workflow.concurrency['cancel-in-progress'], false);
        }
        assert.match(
            buildWorkflowConfig.concurrency.group,
            /github\.ref == 'refs\/heads\/master'/,
            'tag pushes never join the nightly group'
        );
        const fontSteps = e2e.jobs['web-e2e-tests'].steps;
        const fontCache = fontSteps.find(({ id }) => id === 'cjk-fonts');
        assert.match(fontCache.uses, /^actions\/cache@/);
        assert.equal(
            fontSteps.find(
                ({ name }) => name === 'Install fonts for vertical CJK text'
            ).if,
            "steps.cjk-fonts.outputs.cache-hit != 'true'"
        );

        for (const id of [
            'linux-embedded-mpv-runtime',
            'build-cross-platform',
            'build-linux',
        ]) {
            assert.match(
                buildWorkflowConfig.jobs[id].concurrency.group,
                /github\.run_id/,
                `${id} non-PR builds use github.run_id; master pushes are grouped at the workflow level`
            );
        }
        assert.match(
            buildWorkflowConfig.jobs['create-release'].concurrency.group,
            /github\.ref/,
            'create-release stays serialized per ref'
        );

        assert.ok(
            ci.jobs.lint.steps.some(
                ({ run }) => run === 'pnpm run typecheck:ci'
            )
        );
        for (const id of [
            'unit-primary',
            'unit-auxiliary',
            'unit-and-typecheck',
        ]) {
            assert.ok(
                !ci.jobs[id].steps.some(
                    ({ run }) => run === 'pnpm run typecheck:ci'
                ),
                id
            );
        }
        assert.ok('workflow_call' in e2e.on);
        assert.ok(
            !('pull_request' in e2e.on),
            'PR E2E must run only through CI'
        );
        assert.ok('push' in e2e.on && 'workflow_dispatch' in e2e.on);
        assert.ok(
            'schedule' in e2e.on,
            'the whole suite still runs on macOS and Windows every week'
        );
        for (const trigger of ['workflow_call', 'workflow_dispatch']) {
            assert.equal(e2e.on[trigger].inputs.full_matrix.default, false);
        }
        for (const name of [
            'Run Electron E2E Tests (Linux)',
            'Run Electron E2E Tests (Windows/Mac)',
        ]) {
            assert.match(
                e2e.jobs['electron-e2e-tests'].steps.find(
                    (step) => step.name === name
                ).run,
                /matrix\.suite == 'platform' && 'playwright\.platform\.config\.ts' \|\| 'playwright\.config\.ts'/
            );
        }
        assert.equal(
            ci.jobs['pr-e2e'].uses,
            './.github/workflows/e2e-tests.yaml'
        );
        assert.equal(
            ci.jobs['pr-e2e'].with.cross_platform,
            "${{ needs.fast-gates.outputs.e2e-cross-platform == 'true' }}"
        );
        assert.notEqual(e2e.concurrency.group, ci.concurrency.group);

        // Shared build-electron-e2e bundle and dynamic OS shard matrix.
        const buildE2E = e2e.jobs['build-electron-e2e'];
        assert.ok(buildE2E, 'e2e-tests.yaml builds Electron E2E assets once');
        const planStep = buildE2E.steps.find(({ id }) => id === 'plan');
        assert.ok(planStep, 'build-electron-e2e resolves shard matrix');
        const planOut = path.join(os.tmpdir(), `e2e-plan-${process.pid}.out`);
        try {
            // [event, cross_platform, full_matrix] -> cross-platform output,
            // matrix size, and the suite macOS/Windows run.
            for (const [
                eventName,
                inputFlag,
                fullFlag,
                expectedCross,
                expectedCount,
                otherSuite,
            ] of [
                ['push', '', '', 'true', 6, 'platform'],
                ['pull_request', 'true', 'false', 'true', 6, 'platform'],
                ['pull_request', 'false', 'false', 'false', 4, null],
                ['workflow_dispatch', 'true', 'false', 'true', 6, 'platform'],
                ['workflow_dispatch', 'false', 'false', 'false', 4, null],
                ['workflow_dispatch', 'false', 'true', 'true', 11, 'full'],
                ['schedule', '', '', 'true', 11, 'full'],
            ]) {
                fs.writeFileSync(planOut, '');
                const res = spawnSync('bash', ['-c', planStep.run], {
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        EVENT_NAME: eventName,
                        INPUT_CROSS_PLATFORM: inputFlag,
                        INPUT_FULL_MATRIX: fullFlag,
                        GITHUB_OUTPUT: planOut,
                    },
                });
                assert.equal(res.status, 0, res.stderr);
                const lines = Object.fromEntries(
                    fs
                        .readFileSync(planOut, 'utf8')
                        .trim()
                        .split('\n')
                        .map((line) => {
                            const idx = line.indexOf('=');
                            return [line.slice(0, idx), line.slice(idx + 1)];
                        })
                );
                const label = `${eventName} ${inputFlag} ${fullFlag}`;
                assert.equal(lines['cross-platform'], expectedCross, label);
                const { include } = JSON.parse(lines.matrix);
                assert.equal(include.length, expectedCount, label);
                const ubuntu = include.filter(
                    ({ os }) => os === 'ubuntu-latest'
                );
                assert.equal(ubuntu.length, 4, label);
                assert.ok(
                    ubuntu.every(
                        (entry) =>
                            entry.suite === 'full' && entry['shard-total'] === 4
                    ),
                    'Ubuntu always runs the whole suite'
                );
                for (const [os, fullShards] of [
                    ['macos-latest', 3],
                    ['windows-latest', 4],
                ]) {
                    const shards = include.filter((entry) => entry.os === os);
                    const expectedShards =
                        otherSuite === null
                            ? 0
                            : otherSuite === 'full'
                              ? fullShards
                              : 1;
                    assert.equal(
                        shards.length,
                        expectedShards,
                        `${label} ${os}`
                    );
                    assert.ok(
                        shards.every(
                            (entry) =>
                                entry.suite === otherSuite &&
                                entry['shard-total'] === expectedShards
                        ),
                        `${label} ${os}`
                    );
                }
            }
        } finally {
            fs.rmSync(planOut, { force: true });
        }

        // Least-privilege post-save Jest cache pruning runs only on master pushes.
        for (const id of [
            'unit-primary',
            'unit-auxiliary',
            'unit-and-typecheck',
        ]) {
            assert.equal(
                ci.jobs[id].permissions?.actions,
                undefined,
                `${id} must not hold actions: write while running PR code`
            );
        }
        const pruneJob = ci.jobs['prune-jest-cache'];
        assert.ok(pruneJob, 'CI prunes stale master jest-transform caches');
        assert.equal(pruneJob.needs, 'unit-and-typecheck');
        assert.deepEqual(pruneJob.permissions, { actions: 'write' });
        assert.equal(pruneJob['continue-on-error'], true);
        assert.match(pruneJob.if, /github\.event_name == 'push'/);
        assert.match(pruneJob.if, /github\.ref == 'refs\/heads\/master'/);
        assert.match(
            pruneJob.if,
            /needs\.unit-and-typecheck\.result == 'success'/
        );
        assert.ok(
            !pruneJob.steps.some(({ uses }) =>
                uses?.startsWith('actions/checkout')
            ),
            'prune-jest-cache needs no repository checkout'
        );
        const pruneStep = pruneJob.steps[0];
        const pruneStub = `
            gh() {
                if [ "$1" = "api" ] && [ "$2" = "-X" ] && [ "$3" = "DELETE" ]; then
                    echo "$4" >> deleted.log
                    if [ "$4" = "repos/fixture/project/actions/caches/300" ]; then
                        return 1
                    fi
                    return 0
                fi
                printf '%s\\n' 500 400 300 200
            }
        `;
        const pruneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-jest-'));
        try {
            const pruneRes = spawnSync(
                'bash',
                ['-c', pruneStub + pruneStep.run],
                {
                    cwd: pruneDir,
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        GITHUB_REPOSITORY: 'fixture/project',
                    },
                }
            );
            assert.equal(pruneRes.status, 0, pruneRes.stderr);
            assert.deepEqual(
                fs
                    .readFileSync(path.join(pruneDir, 'deleted.log'), 'utf8')
                    .trim()
                    .split('\n'),
                [
                    'repos/fixture/project/actions/caches/300',
                    'repos/fixture/project/actions/caches/200',
                ]
            );
            assert.match(
                pruneRes.stdout,
                /Pruned 1 stale master jest-transform cache\(s\)\./
            );
        } finally {
            fs.rmSync(pruneDir, { recursive: true, force: true });
        }

        assert.equal(
            e2e.jobs['electron-e2e-tests'].needs,
            'build-electron-e2e'
        );
        assert.equal(
            e2e.jobs['electron-e2e-tests'].strategy.matrix,
            '${{ fromJson(needs.build-electron-e2e.outputs.matrix) }}'
        );
        assert.match(
            e2e.jobs['hosted-server-smoke'].if,
            /needs\.build-electron-e2e\.outputs\.cross-platform == 'true'/
        );
        assert.deepEqual(e2e.jobs['electron-e2e-summary'].needs, [
            'build-electron-e2e',
            'electron-e2e-tests',
        ]);
        for (const osName of ['macOS', 'Windows']) {
            const dlStep = e2e.jobs['electron-e2e-summary'].steps.find(
                ({ name }) => name === `Download shard reports (${osName})`
            );
            assert.equal(
                dlStep.if,
                "needs.build-electron-e2e.outputs.cross-platform == 'true'"
            );
        }

        // Web E2E sharding and isolated PWA-update artifact.
        assert.deepEqual(
            e2e.jobs['web-e2e-tests'].strategy.matrix.shard,
            [1, 2, 3]
        );
        const pwaStep = e2e.jobs['web-e2e-tests'].steps.find(
            ({ name }) => name === 'Run production PWA update recovery'
        );
        assert.equal(pwaStep.if, 'matrix.shard == 1');
        assert.equal(e2e.jobs['web-e2e-summary'].needs, 'web-e2e-tests');
        assert.ok(
            e2e.jobs['web-e2e-tests'].steps.some(
                ({ name, with: w }) =>
                    name === 'Upload PWA update recovery results' &&
                    w?.name === 'playwright-report-pwa-updates-ubuntu'
            ),
            'unsharded pwa-updates report is uploaded separately from sharded web-e2e reports'
        );
        assert.ok('pull_request' in buildWorkflowConfig.on);
        const steps = buildWorkflowConfig.jobs['appstream-website'].steps;
        for (const command of [
            'pnpm run typecheck:ci',
            'pnpm nx affected --target=lint',
        ]) {
            const step = steps.find(({ run }) => run?.startsWith(command));
            assert.ok(step, command);
            assert.equal(step.if, "steps.scope.outputs.packaging == 'true'");
        }
    }
);

test('Ubuntu Electron E2E shards are weighted, one weight per shard', () => {
    const { jobs } = parse(
        fs.readFileSync(
            new URL('../../.github/workflows/e2e-tests.yaml', import.meta.url),
            'utf8'
        )
    );
    const plan = jobs['build-electron-e2e'].steps.find(
        ({ id }) => id === 'plan'
    );
    const [, ubuntuJson] = /ubuntu='([^']+)'/.exec(plan.run);
    const ubuntu = JSON.parse(`[${ubuntuJson}]`);

    const job = jobs['electron-e2e-tests'];
    const linux = job.steps.find(
        ({ name }) => name === 'Run Electron E2E Tests (Linux)'
    );
    assert.equal(
        linux.if,
        "runner.os == 'Linux' && env.WIP_ELECTRON_PAIR != 'true'"
    );
    const qualified = job.steps.find(
        ({ name }) => name === 'Run isolated WIP Linux pair'
    );
    assert.equal(
        qualified.if,
        "runner.os == 'Linux' && env.WIP_ELECTRON_PAIR == 'true'"
    );
    assert.equal(ubuntu.length, 4);
    const harness = fs.readFileSync(
        new URL(
            '../testing/electron/e2e-parallel-experiment.mjs',
            import.meta.url
        ),
        'utf8'
    );
    const [, pairWeights] = /export const weights = '([\d:]+)'/.exec(harness);
    const discovery = jobs['build-electron-e2e'].steps.find(
        ({ name }) => name === 'Discover full WIP Linux eight-way partition'
    );
    assert.ok(
        discovery.run.includes("PWTEST_SHARD_WEIGHTS='" + pairWeights + "'")
    );
    assert.equal(pairWeights.split(':').length, 2 * ubuntu.length);
    const [, weights] =
        /^\$\{\{ matrix\.suite == 'full' && '([\d:]+)' \|\| '' \}\}$/.exec(
            linux.env.PWTEST_SHARD_WEIGHTS
        );
    const parts = weights.split(':');
    assert.ok(parts.every((weight) => Number(weight) > 0));
    for (const entry of ubuntu) {
        assert.equal(entry['shard-total'], parts.length);
    }

    // macOS runs three shards: weights set for every OS would fail its run.
    assert.equal(job.env.PWTEST_SHARD_WEIGHTS, undefined);
    for (const step of job.steps.filter((step) => step !== linux)) {
        assert.equal(step.env?.PWTEST_SHARD_WEIGHTS, undefined, step.name);
    }
});

test('the installed Playwright still reads PWTEST_SHARD_WEIGHTS', () => {
    // Undocumented variable: without it the shards silently become uneven.
    const testPackage = createRequire(import.meta.url).resolve(
        '@playwright/test/package.json'
    );
    const lib = path.join(
        path.dirname(
            createRequire(testPackage).resolve('playwright/package.json')
        ),
        'lib'
    );
    assert.ok(
        fs
            .readdirSync(lib, { recursive: true })
            .some(
                (file) =>
                    file.endsWith('.js') &&
                    fs
                        .readFileSync(path.join(lib, file), 'utf8')
                        .includes('process.env.PWTEST_SHARD_WEIGHTS')
            ),
        'Playwright dropped PWTEST_SHARD_WEIGHTS: rebalance the Ubuntu shards another way'
    );
});

test('PR E2E scope stays on Ubuntu, recommends the label for desktop/backend changes and runs cross-platform only with it', () => {
    assert.deepEqual(
        evaluatePrE2EScope({
            files: [
                'docs/guide.md',
                '.changes/my-feature.md',
                'apps/website/src/pages/index.astro',
            ],
        }),
        {
            run: false,
            crossPlatform: false,
            crossPlatformRecommended: false,
            reason: 'All changed files match E2E path exclusions.',
        }
    );

    assert.deepEqual(
        evaluatePrE2EScope({
            files: [
                'apps/electron-backend/src/app/workers/worker-performance-capture.concurrency.spec.ts',
                'libs/shared/database/src/lib/connection.spec.ts',
                'libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.spec.ts',
                'tools/packaging/build-workflow-scope.test.mjs',
            ],
        }),
        {
            run: false,
            crossPlatform: false,
            crossPlatformRecommended: false,
            reason: 'All changed files match E2E path exclusions.',
        }
    );

    for (const file of [
        'apps/web/src/app/settings/settings.component.ts',
        'libs/portal/xtream/feature/src/lib/live.component.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/services/helpers/workspace-shell-search-labels.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell-route-state.service.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component.ts',
        'apps/web-e2e/src/xtream.e2e.ts',
        'apps/web-e2e/src/service-worker-update.test.mjs',
        'apps/electron-backend-e2e/src/sources.e2e.ts',
        'apps/electron-backend-e2e/src/performance/zoneless-migration.spec.ts',
        'tools/i18n/check-drift.mjs',
    ]) {
        const result = evaluatePrE2EScope({
            files: [
                file,
                'apps/electron-backend/src/app/api/main.preload.spec.ts',
                '.changes/my-feature.md',
            ],
        });
        assert.equal(result.run, true, file);
        assert.equal(result.crossPlatform, false, file);
        assert.equal(result.crossPlatformRecommended, false, file);
    }

    const labelOptIn = evaluatePrE2EScope({
        files: ['apps/web/src/app/settings/settings.component.ts'],
        labels: [CROSS_PLATFORM_LABEL],
    });
    assert.equal(labelOptIn.run, true);
    assert.equal(labelOptIn.crossPlatform, true);
    assert.equal(labelOptIn.crossPlatformRecommended, false);

    for (const file of [
        'apps/electron-backend/src/app/api/main.preload.ts',
        'apps/electron-backend/src/app/api/main.preload.spec-data.ts',
        'apps/web-backend/src/main.ts',
        'apps/web/src/app/app.component.ts',
        'libs/services/src/lib/runtime-capabilities.service.ts',
        'libs/shared/database/src/lib/connection.ts',
        'libs/shared/interfaces/src/lib/macos-traffic-lights.ts',
        'libs/shared/interfaces/src/lib/zoom-level.util.ts',
        'libs/ui/components/src/lib/window-controls/window-controls.component.ts',
        'libs/workspace/shell/feature/src/lib/workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/services/workspace-shell.facade.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-header/workspace-shell-header.component.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-rail/workspace-shell-rail.component.ts',
        'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-rail-links/workspace-shell-rail-links.component.scss',
        'libs/workspace/shell/feature/src/lib/workspace-shell/traffic-lights-clearance.directive.ts',
        'libs/services/src/lib/player-electron.service.ts',
        'tools/embedded-mpv/stage-runtime.mjs',
        'patches/vite@8.1.5.patch',
        'package.json',
        'pnpm-lock.yaml',
        '.github/workflows/e2e-tests.yaml',
        'apps/electron-backend-e2e/src/hosted-server.e2e.ts',
        'apps/electron-backend-e2e/src/performance/electron-process-lifecycle.spec.ts',
        'apps/electron-backend-e2e/src/window-controls.e2e.ts',
        'apps/electron-backend-e2e/src/settings.e2e.ts',
        'apps/electron-backend-e2e/src/embedded-mpv-smoke.e2e.ts',
        'unknown-root-file.txt',
        'libs/portal/weird\nname.ts',
    ]) {
        const result = evaluatePrE2EScope({ files: [file] });
        assert.equal(result.run, true, file);
        assert.equal(result.crossPlatform, false, file);
        assert.equal(result.crossPlatformRecommended, true, file);
        assert.match(result.reason, /add label `cross-platform-e2e`/, file);
        assert.equal(
            evaluatePrE2EScope({
                files: [file],
                labels: [CROSS_PLATFORM_LABEL],
            }).crossPlatform,
            true,
            file
        );
    }

    const contentTrigger = evaluatePrE2EScope({
        files: ['apps/web/src/app/settings/settings.component.ts'],
        readFileContent: () => 'const mac = this.capabilities.isMacOS;',
    });
    assert.equal(contentTrigger.run, true);
    assert.equal(contentTrigger.crossPlatform, false);
    assert.equal(contentTrigger.crossPlatformRecommended, true);

    const dragRegionTrigger = evaluatePrE2EScope({
        files: ['libs/portal/m3u/feature/src/lib/header.component.scss'],
        readFileContent: () => '.bar { app-region: drag; }',
    });
    assert.equal(dragRegionTrigger.run, true);
    assert.equal(dragRegionTrigger.crossPlatform, false);
    assert.equal(dragRegionTrigger.crossPlatformRecommended, true);

    const diffFailed = evaluatePrE2EScope({ files: [], diffFailed: true });
    assert.equal(diffFailed.run, true);
    assert.equal(diffFailed.crossPlatform, false);
    assert.equal(diffFailed.crossPlatformRecommended, true);
    assert.equal(
        evaluatePrE2EScope({
            files: [],
            diffFailed: true,
            labels: [CROSS_PLATFORM_LABEL],
        }).crossPlatform,
        true
    );
});

test('PR E2E scope skips local preflight changes and still honors the cross-platform label', () => {
    const files = [
        'tools/coverage/check-before-pr.mjs',
        'tools/coverage/check-before-pr.test.mjs',
        'docs/development/agent-workflow.md',
    ];

    assert.equal(evaluatePrE2EScope({ files }).run, false);

    const labeled = evaluatePrE2EScope({
        files,
        labels: [CROSS_PLATFORM_LABEL],
    });
    assert.equal(labeled.run, true);
    assert.equal(labeled.crossPlatform, true);

    const coverageChange = evaluatePrE2EScope({
        files: [...files, 'tools/coverage/e2e-shard-reports.mjs'],
    });
    assert.equal(coverageChange.run, true);

    const runtimeChange = evaluatePrE2EScope({
        files: [...files, 'apps/electron-backend/src/main.ts'],
    });
    assert.equal(runtimeChange.run, true);
    assert.equal(runtimeChange.crossPlatform, false);
    assert.equal(runtimeChange.crossPlatformRecommended, true);
});

test('the platform E2E subset lists existing specs and every spec that branches on the platform', () => {
    const e2eRoot = new URL(
        '../../apps/electron-backend-e2e/',
        import.meta.url
    );
    const listed = JSON.parse(
        fs.readFileSync(new URL('platform-specs.json', e2eRoot), 'utf8')
    );
    assert.deepEqual(
        listed,
        [...new Set(listed)].sort(),
        'sorted, no duplicates'
    );
    const specs = fs
        .readdirSync(new URL('src/', e2eRoot))
        .filter((name) => name.endsWith('.e2e.ts'));
    for (const name of listed) {
        assert.ok(specs.includes(name), `${name} does not exist`);
    }
    // Source-sync specs skip themselves outside their own config.
    const sourceSync = fs.readFileSync(
        new URL('playwright.source-sync.config.ts', e2eRoot),
        'utf8'
    );
    for (const name of listed) {
        assert.ok(
            !sourceSync.includes(`/${name}'`),
            `${name} is a source-sync spec`
        );
    }
    const platformBranch = /process\.platform|['"](darwin|win32)['"]/;
    for (const name of specs) {
        const source = fs.readFileSync(new URL(`src/${name}`, e2eRoot), 'utf8');
        if (platformBranch.test(source)) {
            assert.ok(
                listed.includes(name),
                `${name} branches on the platform: add it to apps/electron-backend-e2e/platform-specs.json`
            );
        }
    }
    assert.match(
        fs.readFileSync(
            new URL('playwright.platform.config.ts', e2eRoot),
            'utf8'
        ),
        /platform-specs\.json/
    );
});
