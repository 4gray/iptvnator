#!/usr/bin/env node

import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
    describeShardReports,
    findPlaywrightJsonReports,
    loadPlaywrightReports,
    verifyShardReports,
} from './e2e-shard-reports.mjs';

const workspaceRoot = process.cwd();
const args = process.argv.slice(2);
const projectArg = valueFor('--project');
const inputArg = valueFor('--input');
const policy = JSON.parse(
    readFileSync(path.join(workspaceRoot, 'tools/coverage/coverage-policy.json'), 'utf8')
);
const outputDirArg = valueFor('--output-dir');
const outputDir = path.resolve(
    workspaceRoot,
    outputDirArg ?? policy.reporting.e2eSummaryDir
);
const outputDirLabel = outputDirArg ?? policy.reporting.e2eSummaryDir;

function valueFor(flag) {
    const prefixed = args.find((arg) => arg.startsWith(`${flag}=`));
    const index = args.indexOf(flag);
    if (!prefixed && index < 0) return undefined;
    const value = prefixed ? prefixed.slice(flag.length + 1) : args[index + 1];
    if (!value || value.startsWith('--')) fail(`${flag} requires a value`);
    return value;
}

function listFiles(directory, predicate) {
    if (!existsSync(directory)) {
        return [];
    }
    const files = [];
    for (const entry of readdirSync(directory)) {
        const fullPath = path.join(directory, entry);
        const stats = statSync(fullPath);
        if (stats.isDirectory()) {
            files.push(...listFiles(fullPath, predicate));
        } else if (predicate(fullPath)) {
            files.push(fullPath);
        }
    }
    return files;
}

function normalizeTag(tag) {
    const normalized = tag.startsWith('@') ? tag : `@${tag}`;
    return normalized.toLowerCase();
}

function tagsFromTitle(title) {
    return Array.from(
        new Set((title.match(/@[a-z0-9-]+/gi) ?? []).map(normalizeTag).sort())
    );
}

function fail(message) {
    console.error(`e2e-semantic-summary: ${message}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
        writeFileSync(
            process.env.GITHUB_STEP_SUMMARY,
            `\n> **E2E semantic summary not written:** ${message}\n`,
            { flag: 'a' }
        );
    }
    process.exit(1);
}

const FAILURE_STATUSES = new Set(['failed', 'timedOut']);
// A spec can run in multiple browsers. Preserve failures and recovered retries,
// then prefer a completed pass over browsers that could not run the test.
const STATUS_PRECEDENCE = [
    'failed',
    'flaky',
    'passed',
    'expected-failure',
    'interrupted',
    'unknown',
    'skipped',
];

// A pass must be expected, even when it follows retries. A test marked with
// test.fail can satisfy Playwright without demonstrating a successful journey.
function attemptsStatus({ results, status, expectedStatus = 'passed' }) {
    if (status === 'unexpected') return 'failed';
    const statuses = (results ?? []).map((result) => result.status);
    const finalStatus = statuses.at(-1);
    const anyFailure = statuses.some((attempt) => FAILURE_STATUSES.has(attempt));
    if (finalStatus === 'passed') {
        if (expectedStatus !== 'passed') return 'failed';
        return anyFailure || status === 'flaky' ? 'flaky' : 'passed';
    }
    if (finalStatus === 'failed' && expectedStatus === 'failed') {
        return 'expected-failure';
    }
    if (anyFailure) return 'failed';
    return finalStatus === 'skipped' || finalStatus === 'interrupted'
        ? finalStatus
        : 'unknown';
}

function specStatus(spec) {
    if (spec.ok === false) return 'failed';
    const statuses = (spec.tests ?? []).map(attemptsStatus);
    return (
        STATUS_PRECEDENCE.find((status) => statuses.includes(status)) ?? 'unknown'
    );
}

function collectFromPlaywrightJson(report, projectName) {
    const tests = [];

    function walkSuite(suite, inheritedFile) {
        const file = suite.file ?? inheritedFile;
        for (const spec of suite.specs ?? []) {
            const title = [...(spec.titlePath ?? []), spec.title].filter(Boolean).join(' ');
            const tags = new Set([
                ...(spec.tags ?? []).map(normalizeTag),
                ...tagsFromTitle(title),
            ]);
            const status = specStatus(spec);

            tests.push({
                project: projectName,
                file,
                title,
                status,
                tags: Array.from(tags).sort(),
            });
        }

        for (const child of suite.suites ?? []) {
            walkSuite(child, file);
        }
    }

    for (const suite of report.suites ?? []) {
        walkSuite(suite, suite.file);
    }

    return tests;
}

function collectFromSource(projectName) {
    const root = path.join(workspaceRoot, 'apps', projectName, 'src');
    const files = listFiles(root, (file) => file.endsWith('.e2e.ts'));
    const tests = [];

    for (const file of files) {
        const relativeFile = path.relative(workspaceRoot, file);
        const contents = readFileSync(file, 'utf8');
        const regex = /\btest(?:\.describe)?\s*\(\s*(['"`])([\s\S]*?)\1/g;
        for (const match of contents.matchAll(regex)) {
            const title = match[2].replace(/\s+/g, ' ').trim();
            const tags = tagsFromTitle(title);
            if (tags.length > 0) {
                tests.push({
                    project: projectName,
                    file: relativeFile,
                    title,
                    status: 'not-run',
                    tags,
                });
            }
        }
    }

    return tests;
}

function defaultInputFor(projectName) {
    return path.join(workspaceRoot, 'dist/test-results', projectName, 'results.json');
}

/**
 * `--output-dir` overrides the policy's summary directory so several runs
 * (one per OS in CI) can be summarized side by side in one job.
 *
 * `--input` may name one Playwright JSON report or a directory that holds the
 * `results.json` of every shard (as downloaded from the per-shard CI
 * artifacts). An explicit input that does not exist, a directory without any
 * report, or an incomplete or duplicated shard set aborts instead of writing
 * a partial summary. Only the implicit default falls back to scanning the
 * spec sources.
 */
function resolveReportPaths(projectName) {
    const inputPath = inputArg
        ? path.resolve(workspaceRoot, inputArg)
        : defaultInputFor(projectName);

    if (!existsSync(inputPath)) {
        if (inputArg) {
            fail(`Playwright JSON report input does not exist: ${inputPath}`);
        }
        return [];
    }
    if (!statSync(inputPath).isDirectory()) {
        return [inputPath];
    }
    const found = findPlaywrightJsonReports(inputPath);
    if (found.length === 0) {
        fail(`no Playwright JSON reports (results.json) found under ${inputPath}`);
    }
    return found;
}

function collectTests(projectName) {
    const reportPaths = resolveReportPaths(projectName);
    if (reportPaths.length === 0) {
        return { tests: collectFromSource(projectName), reports: [] };
    }

    const reports = loadPlaywrightReports(reportPaths);
    const verification = verifyShardReports(reports);
    if (!verification.ok) {
        fail(
            `${projectName} reports do not form one complete run: ${verification.problems.join('; ')}`
        );
    }

    return {
        tests: reports.flatMap((entry) =>
            collectFromPlaywrightJson(entry.report, projectName)
        ),
        reports,
    };
}

function statusCounts(tests) {
    return tests.reduce((counts, test) => {
        counts[test.status] = (counts[test.status] ?? 0) + 1;
        return counts;
    }, {});
}

function tagCounts(tests) {
    const counts = {};
    for (const test of tests) {
        for (const tag of test.tags) {
            counts[tag] = (counts[tag] ?? 0) + 1;
        }
    }
    return counts;
}

function journeyMatches(journey, tests) {
    return tests.filter(
        (test) =>
            journey.projects.includes(test.project) &&
            journey.matchAnyTags.some((tag) => test.tags.includes(tag))
    );
}

function journeyStatus(matches) {
    if (matches.length === 0) return 'missing';
    const statuses = new Set(matches.map((test) => test.status));
    if (statuses.has('failed')) return 'failing';
    if (statuses.has('passed') || statuses.has('flaky')) return 'covered';
    if (statuses.has('expected-failure')) return 'expected-failure';
    // Only the source scanner emits 'not-run' for individual tests.
    if (statuses.size === 1 && statuses.has('not-run')) return 'detected';
    return 'not-run';
}

function markdownFor(projectName, tests, reportsLabel, sourceLabel) {
    const counts = statusCounts(tests);
    const countsText = Object.entries(counts)
        .map(([status, count]) => `${status}: ${count}`)
        .join(', ');
    const tagRows = Object.entries(tagCounts(tests))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([tag, count]) => `| ${tag} | ${count} |`)
        .join('\n');
    const journeys = policy.e2eSemanticCoverage.criticalJourneys
        .filter((journey) => !projectName || journey.projects.includes(projectName))
        .map((journey) => {
            const matches = journeyMatches(journey, tests);
            const status = journeyStatus(matches);
            return `| ${journey.name} | ${journey.matchAnyTags.join(', ')} | ${matches.length} | ${status} |`;
        })
        .join('\n');

    return `# E2E Semantic Coverage${projectName ? `: ${projectName}` : ''}

Source: ${sourceLabel}

Reports: ${reportsLabel}

Total tracked tests: ${tests.length}

Statuses: ${countsText || 'none'}

## Tags

| Tag | Tests |
| --- | ---: |
${tagRows || '| _none_ | 0 |'}

## Critical Journeys

| Journey | Matching tags | Tests | Status |
| --- | --- | ---: | --- |
${journeys || '| _none_ | _n/a_ | 0 | missing |'}
`;
}

const defaultProjects = ['web-e2e', 'electron-backend-e2e'];
if (inputArg && !projectArg) fail('--input requires --project');
if (projectArg && ![...defaultProjects, 'tv-e2e'].includes(projectArg)) {
    fail(`Unknown E2E project: ${projectArg}`);
}
const projects = projectArg ? [projectArg] : defaultProjects;
const collected = projects.map((projectName) => ({
    projectName,
    ...collectTests(projectName),
}));
const allTests = collected.flatMap((entry) => entry.tests);
const sourceLabel = [
    collected.some(({ reports }) => reports.length > 0) && 'Playwright JSON report',
    collected.some(({ reports }) => reports.length === 0) && 'spec source scan',
]
    .filter(Boolean)
    .join(' and ');
const reportsLabel = collected
    .map((entry) =>
        projectArg
            ? describeShardReports(entry.reports)
            : `${entry.projectName}: ${describeShardReports(entry.reports)}`
    )
    .join('; ');

const name = projectArg ? `${projectArg}-semantic-summary` : 'semantic-summary';
const content = markdownFor(projectArg, allTests, reportsLabel, sourceLabel);
mkdirSync(outputDir, { recursive: true });
writeFileSync(path.join(outputDir, `${name}.md`), content);
writeFileSync(
    path.join(outputDir, `${name}.json`),
    `${JSON.stringify(allTests, null, 4)}\n`
);
if (process.env.GITHUB_STEP_SUMMARY) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${content}\n`, { flag: 'a' });
}
console.log(`Wrote ${outputDirLabel}/${name}.md`);
