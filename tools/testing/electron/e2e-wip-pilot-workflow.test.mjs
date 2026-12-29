import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

const load = (name) =>
    parse(
        readFileSync(
            new URL('../../../.github/workflows/' + name, import.meta.url),
            'utf8'
        )
    );
const ci = load('ci.yml');
const workflow = load('e2e-tests.yaml');
const electron = workflow.jobs['electron-e2e-tests'];
const summary = workflow.jobs['electron-e2e-summary'];
const named = (job, name) => job.steps.find((s) => s.name === name);

test('full WIP qualification replaces temporary pilot and reuses normal runner matrix and gates', () => {
    assert.equal(ci.jobs['wip-electron-pilot'], undefined);
    assert.equal(
        ci.jobs['unit-and-typecheck'].name,
        'Unit Tests and Typechecks'
    );
    assert.equal(ci.jobs['pr-e2e'].needs, 'fast-gates');
    assert.ok(ci.jobs['unit-and-typecheck'].needs.includes('lint'));
    assert.equal(electron.strategy['fail-fast'], false);
    assert.match(electron.name, /Electron E2E on/);
    assert.equal(summary.name, 'Electron E2E summary');
    for (const condition of [
        "github.repository == '4gray/iptvnator'",
        "github.event_name == 'pull_request'",
        'github.event.pull_request.number > 0',
        'github.event.number == github.event.pull_request.number',
        "github.event.pull_request.head.repo.full_name != ''",
        'github.event.pull_request.head.ref == github.head_ref',
        "github.event.pull_request.base.repo.full_name == '4gray/iptvnator'",
        "github.event.pull_request.base.ref == 'master'",
        "github.ref == format('refs/pull/{0}/merge', github.event.pull_request.number)",
    ])
        assert.ok(
            workflow.env.WIP_ELECTRON_PAIR.includes(condition),
            condition
        );
    assert.match(
        named(electron, 'Run isolated WIP Linux pair').if,
        /runner.os == 'Linux' && env.WIP_ELECTRON_PAIR == 'true'/
    );
    assert.match(
        named(electron, 'Run Electron E2E Tests (Linux)').if,
        /env.WIP_ELECTRON_PAIR != 'true'/
    );
    assert.match(
        named(electron, 'Run Electron E2E Tests (Linux)').run,
        /--max-failures=.*'3'/
    );
    assert.match(
        named(electron, 'Run Electron E2E Tests (Windows/Mac)').run,
        /--max-failures=.*'3'/
    );
    assert.match(
        named(electron, 'Run isolated WIP Linux pair').run,
        /--verify-discovery/
    );
    assert.match(
        named(summary, 'Summarize Electron E2E semantic coverage per OS').run,
        /--verify-qualified/
    );
    assert.match(
        named(summary, 'Summarize Electron E2E semantic coverage per OS').run,
        /e2e-semantic-summary.mjs/
    );
    assert.equal(
        named(electron, 'Upload paired Electron Test Results').with.name,
        named(electron, 'Upload Electron Test Results').with.name
    );
    assert.equal(
        named(electron, 'Upload paired Electron Test Results').with[
            'retention-days'
        ],
        7
    );
});
