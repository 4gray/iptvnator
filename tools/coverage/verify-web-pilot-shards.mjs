import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { findPlaywrightJsonReports } from './e2e-shard-reports.mjs';

function requireValue(condition, message) {
    if (!condition) throw new Error(message);
}

function readJson(file) {
    return JSON.parse(readFileSync(file, 'utf8'));
}

function identities(report, executed = false) {
    requireValue(Array.isArray(report.suites), 'missing suites');
    requireValue(Array.isArray(report.errors) && report.errors.length === 0, 'report has errors');
    const result = new Set();
    function visit(suite) {
        for (const spec of suite.specs ?? []) {
            requireValue(typeof spec.id === 'string' && spec.id.length > 0, 'missing spec ID');
            requireValue(Array.isArray(spec.tests) && spec.tests.length > 0, 'missing test identity');
            for (const test of spec.tests) {
                requireValue(test.projectId === 'chromium', 'unexpected project');
                const id = `${spec.id}:${test.projectId}`;
                if (executed) {
                    requireValue(Array.isArray(test.results) && (test.results.length > 0 || test.expectedStatus === 'skipped'), `missing executed outcome ${id}`);
                }
                requireValue(!result.has(id), `duplicate identity ${id}`);
                result.add(id);
            }
        }
        for (const child of suite.suites ?? []) visit(child);
    }
    for (const suite of report.suites) visit(suite);
    requireValue(result.size > 0, 'empty report');
    return result;
}

function equalIds(actual, expected, label) {
    requireValue(actual.size === expected.size && [...expected].every(id => actual.has(id)), `${label}: test identities differ`);
}

function shardIs(report, current, total) {
    requireValue(report.config?.shard?.current === current && report.config?.shard?.total === total, `wrong shard descriptor ${current}/${total}`);
}

/** This only qualifies the explicit five-shard CI pilot; ordinary summaries are unchanged. */
export function verifyWebPilotShards(root, { sha, runId }) {
    requireValue(/^[a-f0-9]{40}$/.test(sha ?? '') && /^\d+$/.test(runId ?? ''), 'missing expected run identity');
    const names = Array.from({ length: 5 }, (_, index) => `playwright-report-web-ubuntu-${index + 1}`);
    const actual = readdirSync(root).sort();
    requireValue(actual.length === names.length && names.every(name => actual.includes(name)), 'missing or extra Web shard artifact');
    const union = new Set();
    let full;
    for (const [index, name] of names.entries()) {
        const shard = index + 1;
        const artifact = path.join(root, name);
        const discoveryDir = path.join(artifact, 'web-e2e-discovery');
        const identity = readJson(path.join(discoveryDir, 'identity.json'));
        requireValue(identity.sha === sha && identity.runId === runId && identity.shard === shard && identity.total === 5, `artifact identity mismatch ${shard}/5`);
        const discovery = readJson(path.join(discoveryDir, 'shard.json'));
        shardIs(discovery, shard, 5);
        if (shard === 1) {
            const report = readJson(path.join(discoveryDir, 'all.json'));
            requireValue(report.config?.shard == null, 'full discovery unexpectedly sharded');
            full = identities(report);
        }
        const expected = identities(discovery);
        const files = findPlaywrightJsonReports(artifact);
        requireValue(files.length === 1, `expected one results.json for ${shard}/5`);
        const report = readJson(files[0]);
        shardIs(report, shard, 5);
        equalIds(identities(report, true), expected, `executed shard ${shard}/5`);
        for (const id of expected) {
            requireValue(!union.has(id), `duplicate shard identity ${id}`);
            union.add(id);
        }
    }
    equalIds(union, full, 'complete discovery partition');
    return union.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const count = verifyWebPilotShards(process.argv[2], {
        sha: process.env.GITHUB_SHA,
        runId: process.env.GITHUB_RUN_ID,
    });
    console.log(`Verified ${count} exact Chromium test identities across five shards`);
}
