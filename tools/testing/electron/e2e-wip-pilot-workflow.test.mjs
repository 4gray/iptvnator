import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

const workflow = parse(
    readFileSync(
        new URL('../../../.github/workflows/ci.yml', import.meta.url),
        'utf8'
    )
);

test('temporary pilot is restricted to WIP PR2932 and cannot gate other jobs', () => {
    const job = workflow.jobs['wip-electron-pilot'];
    assert.ok(job);
    assert.equal(job.needs, 'fast-gates');
    assert.deepEqual(job.permissions, { contents: 'read' });
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.equal(job['timeout-minutes'], 50);
    assert.equal(job.strategy, undefined);
    for (const condition of [
        "needs.fast-gates.result == 'success'",
        "github.repository == '4gray/iptvnator'",
        "github.event_name == 'pull_request'",
        'github.event.pull_request.number == 2932',
        "github.event.pull_request.head.repo.full_name == 'keodime/iptvnator'",
        "github.event.pull_request.head.ref == 'review/ci-parallel-gates'",
        "github.event.pull_request.base.repo.full_name == '4gray/iptvnator'",
        "github.event.pull_request.base.ref == 'master'",
        "github.ref == 'refs/pull/2932/merge'",
    ])
        assert.ok(job.if.includes(condition), condition);
    for (const [name, other] of Object.entries(workflow.jobs)) {
        if (name === 'wip-electron-pilot') continue;
        assert.ok(![other.needs].flat().includes('wip-electron-pilot'), name);
        assert.doesNotMatch(other.if ?? '', /wip-electron-pilot/, name);
    }
    assert.equal(
        workflow.jobs['unit-and-typecheck'].name,
        'Unit Tests and Typechecks'
    );
    assert.ok(workflow.jobs['pr-e2e'].needs.includes('lint'));
});

test('pilot uses exact merge checkout, no write permissions, cache save or deploy', () => {
    const job = workflow.jobs['wip-electron-pilot'];
    const approved = [
        'actions/checkout@v7',
        'pnpm/action-setup@v6.1.1',
        'actions/setup-node@v7.2.0',
        'actions/cache/restore@v6',
        'actions/upload-artifact@v7',
    ];
    assert.deepEqual(
        job.steps.filter((s) => s.uses).map((s) => s.uses),
        approved
    );
    const checkout = job.steps.find((s) =>
        s.uses?.startsWith('actions/checkout')
    );
    assert.deepEqual(checkout.with, {
        ref: '${{ github.sha }}',
        'persist-credentials': false,
        'fetch-depth': 0,
    });
    const prereq = job.steps.find(
        (s) => s.name === 'Require exact PR merge tree and Linux prerequisites'
    );
    assert.match(prereq.run, /git rev-parse HEAD\^1/);
    assert.match(prereq.run, /git rev-parse HEAD\^2/);
    assert.match(
        prereq.run,
        /git fetch --no-tags https:\/\/github\.com\/4gray\/iptvnator\.git refs\/heads\/master:refs\/remotes\/pilot-upstream\/master/
    );
    assert.match(
        prereq.run,
        /git merge-base --is-ancestor "\$PR_BASE_SHA" "\$actual_base"/
    );
    assert.match(
        prereq.run,
        /git merge-base --is-ancestor "\$actual_base" "\$upstream_head"/
    );
    assert.equal(
        job.steps.find((s) => s.uses?.startsWith('actions/setup-node')).with[
            'package-manager-cache'
        ],
        false
    );
    const all = JSON.stringify(job);
    assert.doesNotMatch(
        all,
        /secrets\.|\$\{\{ github\.token|cache\/save|actions\/deploy|CodeCov|codecov\/|gh release/
    );
    const serial = job.steps.findIndex((s) => s.run?.endsWith('2 serial'));
    const parallel = job.steps.findIndex((s) => s.run?.endsWith('2 parallel'));
    assert.ok(parallel > 0 && serial === parallel + 1);
    assert.equal(job.steps[serial].env.IPTVNATOR_EXPERIMENTAL_E2E, '1');
    assert.equal(job.steps[parallel].env.IPTVNATOR_EXPERIMENTAL_E2E, '1');
    assert.equal(job.steps.at(-1).with['retention-days'], 1);
    assert.match(job.steps.at(-1).with.path, /failure-evidence\/\*\*/);
    assert.doesNotMatch(
        job.steps.at(-1).with.path,
        /html|video|artifacts\/\*\*/
    );
    const collect = job.steps.find(
        (s) => s.name === 'Collect bounded pilot failure diagnostics'
    );
    assert.equal(collect.if, 'always()');
    assert.match(collect.run, /collect-pilot-failure-evidence\.mjs/);
});
