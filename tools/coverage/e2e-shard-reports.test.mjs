import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';

import {
    describeShardReports,
    findPlaywrightJsonReports,
    loadPlaywrightReports,
    verifyShardReports,
} from './e2e-shard-reports.mjs';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(toolsDir, '../..');
const summaryScript = path.join(toolsDir, 'e2e-semantic-summary.mjs');
const temporaryRoots = [];

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

function makeTemporaryDir(prefix) {
    const root = mkdtempSync(path.join(tmpdir(), prefix));
    temporaryRoots.push(root);
    return root;
}

function playwrightSpec(title, projectResults) {
    return {
        title,
        tags: [],
        tests: projectResults.map((attempts) => ({
            results: attempts.map((status) => ({ status })),
        })),
    };
}

// `results` lists the status of every Playwright attempt (retries included)
// and applies to each title; `status` is the single-attempt shorthand.
// `projectResults` holds one such attempt list per Playwright project, for
// specs that run in several browsers.
function playwrightReport({
    shard,
    file,
    titles,
    status = 'passed',
    results = [status],
    projectResults = [results],
}) {
    return {
        config: { shard },
        suites: [
            {
                file,
                specs: titles.map((title) => playwrightSpec(title, projectResults)),
            },
        ],
        errors: [],
        stats: {},
    };
}

function writeReport(root, relativeDir, report) {
    const directory = path.join(root, relativeDir);
    mkdirSync(directory, { recursive: true });
    const reportPath = path.join(directory, 'results.json');
    writeFileSync(reportPath, JSON.stringify(report));
    return reportPath;
}

function entry(shard, reportPath = `report-${shard?.current ?? 'single'}.json`) {
    return { path: reportPath, shard, report: {} };
}

describe('findPlaywrightJsonReports', () => {
    it('lists every nested results.json in sorted order', () => {
        const root = makeTemporaryDir('iptvnator-shard-find-');
        const second = writeReport(root, 'b-shard-2/dist/test-results/x', {});
        const first = writeReport(root, 'a-shard-1/dist/test-results/x', {});
        writeFileSync(path.join(root, 'a-shard-1', 'other.json'), '{}');

        assert.deepEqual(findPlaywrightJsonReports(root), [first, second]);
    });

    it('returns nothing for a missing directory or a file path', () => {
        const root = makeTemporaryDir('iptvnator-shard-find-');
        const reportPath = writeReport(root, 'single', {});

        assert.deepEqual(findPlaywrightJsonReports(path.join(root, 'nope')), []);
        assert.deepEqual(findPlaywrightJsonReports(reportPath), []);
    });
});

describe('loadPlaywrightReports', () => {
    it('extracts a shard descriptor and flags malformed ones', () => {
        const root = makeTemporaryDir('iptvnator-shard-load-');
        const sharded = writeReport(root, 'sharded', {
            config: { shard: { current: 2, total: 3 } },
        });
        const unsharded = writeReport(root, 'unsharded', { config: { shard: null } });
        const malformed = writeReport(root, 'malformed', {
            config: { shard: { current: '2', total: 3 } },
        });

        const loaded = loadPlaywrightReports([sharded, unsharded, malformed]);

        assert.deepEqual(loaded[0].shard, { current: 2, total: 3 });
        assert.equal(loaded[0].malformedShard, false);
        assert.equal(loaded[1].shard, null);
        assert.equal(loaded[1].malformedShard, false);
        assert.equal(loaded[2].shard, null);
        assert.equal(loaded[2].malformedShard, true);
    });
});

describe('verifyShardReports', () => {
    it('accepts a single unsharded report', () => {
        assert.deepEqual(verifyShardReports([entry(null)]), { ok: true, problems: [] });
    });

    it('accepts a complete shard set in any order', () => {
        const reports = [
            entry({ current: 3, total: 3 }),
            entry({ current: 1, total: 3 }),
            entry({ current: 2, total: 3 }),
        ];

        assert.deepEqual(verifyShardReports(reports), { ok: true, problems: [] });
    });

    it('rejects a malformed shard descriptor even as the only report', () => {
        const result = verifyShardReports([
            { ...entry(null, 'broken.json'), malformedShard: true },
        ]);

        assert.equal(result.ok, false);
        assert.deepEqual(result.problems, [
            'malformed config.shard descriptor: broken.json',
        ]);
    });

    it('rejects an empty set', () => {
        const result = verifyShardReports([]);

        assert.equal(result.ok, false);
        assert.match(result.problems.join('\n'), /no Playwright JSON reports/);
    });

    it('names missing shards', () => {
        const result = verifyShardReports([
            entry({ current: 1, total: 3 }),
            entry({ current: 3, total: 3 }),
        ]);

        assert.equal(result.ok, false);
        assert.deepEqual(result.problems, ['missing shards: 2/3']);
    });

    it('rejects duplicate shards even when the set looks complete', () => {
        const result = verifyShardReports([
            entry({ current: 1, total: 2 }, 'a.json'),
            entry({ current: 1, total: 2 }, 'b.json'),
            entry({ current: 2, total: 2 }, 'c.json'),
        ]);

        assert.equal(result.ok, false);
        assert.deepEqual(result.problems, ['shard 1/2 appears 2 times: a.json, b.json']);
    });

    it('rejects disagreeing shard totals', () => {
        const result = verifyShardReports([
            entry({ current: 1, total: 2 }),
            entry({ current: 2, total: 3 }),
        ]);

        assert.equal(result.ok, false);
        assert.deepEqual(result.problems, ['shard totals disagree: 2, 3']);
    });

    it('rejects mixed sharded and unsharded reports and repeated unsharded runs', () => {
        const mixed = verifyShardReports([
            entry({ current: 1, total: 1 }),
            entry(null, 'plain.json'),
        ]);
        const repeated = verifyShardReports([entry(null, 'a.json'), entry(null, 'b.json')]);

        assert.equal(mixed.ok, false);
        assert.match(mixed.problems.join('\n'), /mixed sharded and unsharded.*plain\.json/);
        assert.equal(repeated.ok, false);
        assert.match(repeated.problems.join('\n'), /2 unsharded reports.*a\.json, b\.json/);
    });
});

describe('describeShardReports', () => {
    it('labels empty, unsharded and sharded sets', () => {
        assert.equal(describeShardReports([]), 'none');
        assert.equal(describeShardReports([entry(null)]), '1 report (unsharded)');
        assert.equal(
            describeShardReports([
                entry({ current: 2, total: 3 }),
                entry({ current: 1, total: 3 }),
            ]),
            '2/3 shards (1/3, 2/3)'
        );
    });
});

describe('e2e-semantic-summary CLI', () => {
    function makeWorkspace() {
        const root = makeTemporaryDir('iptvnator-e2e-summary-');
        mkdirSync(path.join(root, 'tools/coverage'), { recursive: true });
        copyFileSync(
            path.join(repositoryRoot, 'tools/coverage/coverage-policy.json'),
            path.join(root, 'tools/coverage/coverage-policy.json')
        );
        return root;
    }

    function runSummary(root, args, project = 'electron-backend-e2e') {
        const stepSummary = path.join(root, 'step-summary.md');
        const prefix = project ? `${project}-` : '';
        const result = spawnSync(
            process.execPath,
            [summaryScript, ...(project ? [`--project=${project}`] : []), ...args],
            { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary } }
        );
        return {
            ...result,
            stepSummary: existsSync(stepSummary) ? readFileSync(stepSummary, 'utf8') : '',
            summaryPath: path.join(root, `coverage/e2e/${prefix}semantic-summary.md`),
            jsonPath: path.join(root, `coverage/e2e/${prefix}semantic-summary.json`),
        };
    }

    it('merges a complete shard directory into one summary', () => {
        const root = makeWorkspace();
        const shards = path.join(root, 'shards');
        writeReport(
            shards,
            'electron-ubuntu-1/dist/test-results/electron-backend-e2e',
            playwrightReport({
                shard: { current: 1, total: 3 },
                file: 'src/smoke.e2e.ts',
                titles: ['boots @critical @electron'],
            })
        );
        writeReport(
            shards,
            'electron-ubuntu-2/dist/test-results/electron-backend-e2e',
            playwrightReport({
                shard: { current: 2, total: 3 },
                file: 'src/search.e2e.ts',
                titles: ['finds @search', 'sorts @search'],
                status: 'failed',
            })
        );
        writeReport(
            shards,
            'electron-ubuntu-3/dist/test-results/electron-backend-e2e',
            playwrightReport({
                shard: { current: 3, total: 3 },
                file: 'src/xtream.e2e.ts',
                titles: ['browses @xtream'],
            })
        );

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(result.summaryPath, 'utf8');
        assert.match(markdown, /Source: Playwright JSON report/);
        assert.match(markdown, /Reports: 3\/3 shards \(1\/3, 2\/3, 3\/3\)/);
        assert.match(markdown, /Total tracked tests: 4/);
        assert.match(markdown, /\| @search \| 2 \|/);
        assert.match(markdown, /\| Workspace search across providers \| @search \| 2 \| failing \|/);
        assert.match(markdown, /\| Electron app starts and renders workspace \| @critical \| 1 \| covered \|/);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(
            tests.map((test) => test.file).sort(),
            ['src/search.e2e.ts', 'src/search.e2e.ts', 'src/smoke.e2e.ts', 'src/xtream.e2e.ts']
        );
        assert.match(result.stepSummary, /Reports: 3\/3 shards/);
    });

    it('reports a test that passes on retry as flaky and its journey as covered', () => {
        const root = makeWorkspace();
        const reportPath = writeReport(
            root,
            'dist/test-results/electron-backend-e2e',
            playwrightReport({
                file: 'src/search.e2e.ts',
                titles: ['finds @search'],
                results: ['failed', 'failed', 'passed'],
            })
        );

        const result = runSummary(root, [`--input=${reportPath}`]);

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(result.summaryPath, 'utf8');
        assert.match(markdown, /Statuses: flaky: 1/);
        assert.match(markdown, /\| Workspace search across providers \| @search \| 1 \| covered \|/);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(
            tests.map((test) => test.status),
            ['flaky']
        );
    });

    it('keeps a test whose final retry fails as failed and its journey as failing', () => {
        const root = makeWorkspace();
        const reportPath = writeReport(
            root,
            'dist/test-results/electron-backend-e2e',
            playwrightReport({
                file: 'src/search.e2e.ts',
                titles: ['finds @search'],
                results: ['failed', 'failed', 'failed'],
            })
        );

        const result = runSummary(root, [`--input=${reportPath}`]);

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(result.summaryPath, 'utf8');
        assert.match(markdown, /Statuses: failed: 1/);
        assert.match(markdown, /\| Workspace search across providers \| @search \| 1 \| failing \|/);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(
            tests.map((test) => test.status),
            ['failed']
        );
    });

    it('keeps a failure followed by a non-passing retry as failed', () => {
        for (const finalStatus of ['skipped', 'interrupted']) {
            const root = makeWorkspace();
            const reportPath = writeReport(
                root,
                'dist/test-results/electron-backend-e2e',
                playwrightReport({
                    file: 'src/search.e2e.ts',
                    titles: ['finds @search'],
                    results: ['failed', finalStatus],
                })
            );

            const result = runSummary(root, [`--input=${reportPath}`]);

            assert.equal(result.status, 0, result.stderr);
            const markdown = readFileSync(result.summaryPath, 'utf8');
            assert.match(markdown, /Statuses: failed: 1/, finalStatus);
            assert.match(
                markdown,
                /\| Workspace search across providers \| @search \| 1 \| failing \|/,
                finalStatus
            );
        }
    });

    it('reports a spec skipped in one browser and flaky in another as flaky', () => {
        const root = makeWorkspace();
        const reportPath = writeReport(
            root,
            'dist/test-results/electron-backend-e2e',
            playwrightReport({
                file: 'src/search.e2e.ts',
                titles: ['finds @search'],
                projectResults: [['skipped'], ['failed', 'passed']],
            })
        );

        const result = runSummary(root, [`--input=${reportPath}`]);

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(result.summaryPath, 'utf8');
        assert.match(markdown, /Statuses: flaky: 1/);
        assert.match(markdown, /\| Workspace search across providers \| @search \| 1 \| covered \|/);
    });

    it('requires a passing attempt to cover a journey and distinguishes absent tags', () => {
        const root = makeWorkspace();
        const report = playwrightReport({ file: 'src/sample.e2e.ts', titles: [] });
        report.suites[0].specs = [
            playwrightSpec('skips @search', [['skipped']]),
            playwrightSpec('has no attempts @critical', [[]]),
            playwrightSpec('stops early @epg', [['interrupted']]),
            playwrightSpec('has no browser @settings', []),
            playwrightSpec('incomplete @m3u', [['skipped'], []]),
            playwrightSpec('incomplete @stalker', [[], ['skipped']]),
            playwrightSpec('invalid attempt @persistence', [['flaky']]),
        ];
        writeReport(root, 'shards', report);

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 0, result.stderr);
        for (const tag of [
            'search', 'critical', 'epg', 'settings', 'm3u', 'stalker', 'persistence',
        ]) {
            assert.ok(result.stepSummary.includes(`| @${tag} | 1 | not-run |`), tag);
        }
        assert.match(result.stepSummary, /\| @xtream \| 0 \| missing \|/);
        assert.doesNotMatch(result.stepSummary, /\| covered \|/);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(tests.map((test) => test.status), [
            'skipped', 'unknown', 'interrupted', 'unknown', 'unknown', 'unknown', 'unknown',
        ]);
    });

    it('uses the strongest evidence across browsers and matching specs', () => {
        const root = makeWorkspace();
        const report = playwrightReport({ file: 'src/sample.e2e.ts', titles: [] });
        report.suites[0].specs = [
            playwrightSpec('first @search', [['skipped'], ['passed']]),
            playwrightSpec('second @search', [['passed'], ['skipped']]),
            playwrightSpec('third @search', [[]]),
            playwrightSpec('passes @epg', [['passed']]),
            playwrightSpec('times out @epg', [['timedOut']]),
            playwrightSpec('fails @critical', [['failed', 'passed'], ['failed']]),
            playwrightSpec('recovers @settings', [['passed'], ['timedOut', 'passed']]),
        ];
        writeReport(root, 'shards', report);

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stepSummary, /\| @search \| 3 \| covered \|/);
        assert.match(result.stepSummary, /\| @epg \| 2 \| failing \|/);
        assert.match(result.stepSummary, /\| @critical \| 1 \| failing \|/);
        assert.match(result.stepSummary, /\| @settings \| 1 \| covered \|/);
        assert.match(result.stepSummary, /flaky: 1/);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(tests.map((test) => test.status), [
            'passed', 'passed', 'unknown', 'passed', 'failed', 'failed', 'flaky',
        ]);
    });

    it('never counts expected failures or unexpected passes as successful coverage', () => {
        const root = makeWorkspace();
        const report = playwrightReport({ file: 'src/sample.e2e.ts', titles: [] });
        const known = playwrightSpec('known @settings', [['failed']]);
        const unexpected = playwrightSpec('unexpected @search', [['passed'], ['passed']]);
        const unexpectedWithoutOutcome = playwrightSpec('unexpected @epg', [['passed']]);
        const rejectedSpec = playwrightSpec('rejected @m3u', [['passed']]);
        Object.assign(known.tests[0], { expectedStatus: 'failed', status: 'expected' });
        unexpected.tests[0].status = 'unexpected';
        unexpectedWithoutOutcome.tests[0].expectedStatus = 'failed';
        rejectedSpec.ok = false;
        report.suites[0].specs = [known, unexpected, unexpectedWithoutOutcome, rejectedSpec];
        writeReport(root, 'shards', report);

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stepSummary, /\| @settings \| 1 \| expected-failure \|/);
        assert.match(result.stepSummary, /\| @search \| 1 \| failing \|/);
        assert.match(result.stepSummary, /\| @epg \| 1 \| failing \|/);
        assert.match(result.stepSummary, /\| @m3u \| 1 \| failing \|/);
        assert.doesNotMatch(result.stepSummary, /\| covered \|/);
    });

    it('refuses to summarize an incomplete shard set', () => {
        const root = makeWorkspace();
        const shards = path.join(root, 'shards');
        writeReport(
            shards,
            'shard-1',
            playwrightReport({
                shard: { current: 1, total: 3 },
                file: 'src/smoke.e2e.ts',
                titles: ['boots @critical'],
            })
        );
        writeReport(
            shards,
            'shard-3',
            playwrightReport({
                shard: { current: 3, total: 3 },
                file: 'src/xtream.e2e.ts',
                titles: ['browses @xtream'],
            })
        );

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /missing shards: 2\/3/);
        assert.match(result.stepSummary, /not written.*missing shards: 2\/3/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('refuses an explicit input path that does not exist', () => {
        const root = makeWorkspace();

        const result = runSummary(root, ['--input=dist/e2e-shards']);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /input does not exist/);
        assert.match(result.stepSummary, /not written.*input does not exist/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('never falls back to another report for an empty explicit input', () => {
        const root = makeWorkspace();
        writeReport(root, 'dist/test-results/electron-backend-e2e', playwrightReport({
            file: 'src/sample.e2e.ts',
            titles: ['runs @settings'],
        }));

        const result = runSummary(root, ['--input=']);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /--input requires a value/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('refuses to assign a single explicit report to both default projects', () => {
        const root = makeWorkspace();
        writeReport(root, 'shards', playwrightReport({
            file: 'src/sample.e2e.ts',
            titles: ['runs @settings'],
        }));

        const result = runSummary(root, ['--input=shards'], null);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /--input requires --project/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('refuses an unknown E2E project before reading or writing reports', () => {
        const result = runSummary(makeWorkspace(), [], 'sample-e2e');

        assert.equal(result.status, 1);
        assert.match(result.stderr, /Unknown E2E project/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('refuses a single report whose shard descriptor is malformed', () => {
        const root = makeWorkspace();
        writeReport(root, 'shards/one', {
            config: { shard: { current: 'x', total: 3 } },
            suites: [],
        });

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /malformed config\.shard descriptor/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('refuses a report directory without any results.json', () => {
        const root = makeWorkspace();
        mkdirSync(path.join(root, 'shards/empty'), { recursive: true });

        const result = runSummary(root, ['--input=shards']);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /no Playwright JSON reports/);
        assert.equal(existsSync(result.summaryPath), false);
    });

    it('still accepts a single report file and labels it unsharded', () => {
        const root = makeWorkspace();
        const reportPath = writeReport(
            root,
            'dist/test-results/electron-backend-e2e',
            playwrightReport({
                shard: null,
                file: 'src/smoke.e2e.ts',
                titles: ['boots @critical'],
            })
        );

        const explicit = runSummary(root, [`--input=${reportPath}`]);
        assert.equal(explicit.status, 0, explicit.stderr);
        assert.match(readFileSync(explicit.summaryPath, 'utf8'), /Reports: 1 report \(unsharded\)/);

        const implicit = runSummary(root, []);
        assert.equal(implicit.status, 0, implicit.stderr);
        assert.match(readFileSync(implicit.summaryPath, 'utf8'), /Total tracked tests: 1/);
    });

    it('writes into --output-dir instead of the policy directory', () => {
        const root = makeWorkspace();
        writeReport(
            root,
            'dist/test-results/electron-backend-e2e',
            playwrightReport({
                shard: null,
                file: 'src/smoke.e2e.ts',
                titles: ['boots @critical'],
            })
        );

        const result = runSummary(root, ['--output-dir=coverage/e2e/macos-latest']);

        assert.equal(result.status, 0, result.stderr);
        assert.equal(existsSync(result.summaryPath), false);
        const summaryPath = path.join(
            root,
            'coverage/e2e/macos-latest/electron-backend-e2e-semantic-summary.md'
        );
        assert.match(readFileSync(summaryPath, 'utf8'), /Total tracked tests: 1/);
        assert.match(result.stdout, /Wrote coverage\/e2e\/macos-latest\//);
    });

    it('falls back to the spec source scan when no report exists', () => {
        const root = makeWorkspace();
        mkdirSync(path.join(root, 'apps/electron-backend-e2e/src'), { recursive: true });
        writeFileSync(
            path.join(root, 'apps/electron-backend-e2e/src/smoke.e2e.ts'),
            "test('boots @critical', async () => {});\n"
        );

        const result = runSummary(root, []);

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(result.summaryPath, 'utf8');
        assert.match(markdown, /Source: spec source scan/);
        assert.match(markdown, /Reports: none/);
        assert.match(markdown, /Statuses: not-run: 1/);
        assert.match(markdown, /\| @critical \| 1 \| detected \|/);
        assert.doesNotMatch(markdown, /\| covered \|/);
    });

    it('labels an empty source scan without claiming to have found a report', () => {
        const result = runSummary(makeWorkspace(), []);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stepSummary, /Source: spec source scan/);
        assert.match(result.stepSummary, /\| @critical \| 0 \| missing \|/);
    });

    it('keeps source discovery separate from Playwright results in the combined report', () => {
        const root = makeWorkspace();
        const directory = path.join(root, 'apps/electron-backend-e2e/src');
        mkdirSync(directory, { recursive: true });
        writeFileSync(
            path.join(directory, 'sample.e2e.ts'),
            "test('checks @settings @critical @xtream', async () => {});\n"
        );
        const report = playwrightReport({ file: 'src/sample.e2e.ts', titles: [] });
        report.suites[0].specs = [
            playwrightSpec('loads @settings', [['passed']]),
            playwrightSpec('skips @xtream', [['skipped']]),
        ];
        writeReport(root, 'dist/test-results/web-e2e', report);

        const result = runSummary(root, [], null);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stepSummary, /Source: Playwright JSON report and spec source scan/);
        assert.match(result.stepSummary, /\| @settings \| 2 \| covered \|/);
        assert.match(result.stepSummary, /\| @critical \| 1 \| detected \|/);
        assert.match(result.stepSummary, /\| @xtream \| 2 \| not-run \|/);
    });

    it('scans TV sources for the TV project even when web sources exist', () => {
        const root = makeWorkspace();
        for (const project of ['web-e2e', 'tv-e2e']) {
            const directory = path.join(root, 'apps', project, 'src');
            mkdirSync(directory, { recursive: true });
            writeFileSync(
                path.join(directory, 'sample.e2e.ts'),
                `test('checks @${project}', async () => {});\n`
            );
        }

        const result = runSummary(root, [], 'tv-e2e');

        assert.equal(result.status, 0, result.stderr);
        const tests = JSON.parse(readFileSync(result.jsonPath, 'utf8'));
        assert.deepEqual(tests.map((test) => test.tags), [['@tv-e2e']]);
    });
});
