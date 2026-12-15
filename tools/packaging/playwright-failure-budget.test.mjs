import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const workflow = parse(
    readFileSync(
        new URL('../../.github/workflows/e2e-tests.yaml', import.meta.url),
        'utf8'
    )
);
const budget = "${{ github.event_name == 'pull_request' && '3' || '0' }}";
const commands = [
    ['electron-e2e-tests', 'Run Electron E2E Tests (Linux)'],
    ['electron-e2e-tests', 'Run Electron E2E Tests (Windows/Mac)'],
    ['electron-source-sync-e2e', 'Run source-sync E2E Tests'],
    ['hosted-server-smoke', 'Run hosted server smoke'],
    ['web-e2e-tests', 'Run Web E2E Tests'],
    ['web-e2e-tests', 'Run production PWA update recovery'],
];

test('PR Playwright commands bound failures while push/manual runs remain diagnostic', () => {
    for (const [job, name] of commands) {
        const step = workflow.jobs[job]?.steps.find((s) => s.name === name);
        assert.ok(step, `${job}: ${name}`);
        assert.ok(step.run.includes(`--max-failures=${budget}`), name);
        if (step.run.startsWith('pnpm nx')) {
            assert.match(
                step.run,
                / -- /,
                'Nx must forward the Playwright option'
            );
        }
    }
    for (const job of ['electron-e2e-tests', 'web-e2e-tests']) {
        assert.equal(workflow.jobs[job].strategy['fail-fast'], false);
        const uploads = workflow.jobs[job].steps.filter((s) =>
            s.uses?.startsWith('actions/upload-artifact@')
        );
        assert.ok(uploads.length);
        for (const upload of uploads) assert.match(upload.if, /always\(\)/);
    }
});

test('real Playwright retains retries, teardown and reports when its failure budget stops the run', (t) => {
    const root = mkdtempSync(path.join(tmpdir(), 'iptvnator-failure-budget-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const playwrightImport = JSON.stringify(
        require.resolve('@playwright/test')
    );
    const config = path.join(root, 'playwright.config.cjs');
    writeFileSync(
        config,
        `module.exports = { testDir: ${JSON.stringify(root)}, testMatch: '**/*.spec.cjs', workers: 1, retries: 1, reporter: [['json', { outputFile: ${JSON.stringify(path.join(root, 'results.json'))} }]], outputDir: ${JSON.stringify(path.join(root, 'artifacts'))} };`
    );
    writeFileSync(
        path.join(root, 'synthetic.spec.cjs'),
        `
const { test, expect } = require(${playwrightImport});
const fs = require('node:fs');
test.afterEach(() => fs.appendFileSync(${JSON.stringify(path.join(root, 'teardown'))}, 'done\\n'));
test('flaky synthetic', async ({}, info) => expect(info.retry).toBe(1));
for (let i=0; i<5; i++) test('failure ' + i, () => expect('actual').toBe('expected'));
`
    );
    for (const [limit, unexpected, attempts] of [
        [3, 3, 8],
        [0, 5, 12],
    ]) {
        writeFileSync(path.join(root, 'teardown'), '');
        const run = spawnSync(
            process.execPath,
            [
                require.resolve('@playwright/test/cli'),
                'test',
                `--config=${config}`,
                `--max-failures=${limit}`,
            ],
            {
                encoding: 'utf8',
                timeout: 60000,
                env: { ...process.env, FORCE_COLOR: '0' },
            }
        );
        assert.equal(run.status, 1, run.stderr || run.error?.message);
        const report = JSON.parse(
            readFileSync(path.join(root, 'results.json'), 'utf8')
        );
        assert.equal(report.stats.unexpected, unexpected);
        assert.equal(
            report.stats.flaky,
            1,
            'a successful retry does not exhaust the budget'
        );
        const tests = report.suites.flatMap((s) =>
            s.specs.flatMap((s) => s.tests)
        );
        assert.equal(
            tests.filter((t) => t.status === 'unexpected').length,
            unexpected
        );
        for (const test of tests.filter((t) => t.status === 'unexpected')) {
            assert.equal(
                test.results.length,
                2,
                'each failure retains its retry'
            );
        }
        assert.equal(
            readFileSync(path.join(root, 'teardown'), 'utf8').trim().split('\n')
                .length,
            attempts
        );
    }
});
