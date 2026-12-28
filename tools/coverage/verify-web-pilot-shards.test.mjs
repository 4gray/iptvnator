import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyWebPilotShards } from './verify-web-pilot-shards.mjs';

const sha = 'a'.repeat(40);
const runId = '123';
const names = Array.from({ length: 5 }, (_, index) => `playwright-report-web-ubuntu-${index + 1}`);
const report = (ids, shard) => ({
    config: { shard }, errors: [], suites: [{ suites: [{ specs: ids.map(id => ({ id, tests: [{ projectId: 'chromium', expectedStatus: 'passed', results: [{ status: 'passed' }] }] })) }] }],
});
function fixture(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'web-pilot-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    function set(index, file, value) {
        writeFileSync(path.join(root, names[index], file), JSON.stringify(value));
    }
    for (const [index, name] of names.entries()) {
        mkdirSync(path.join(root, name, 'web-e2e-discovery'), { recursive: true });
        const shard = { current: index + 1, total: 5 };
        set(index, 'web-e2e-discovery/identity.json', { sha, runId, shard: index + 1, total: 5 });
        set(index, 'web-e2e-discovery/shard.json', report([name], shard));
        set(index, 'results.json', report([name], shard));
    }
    set(0, 'web-e2e-discovery/all.json', report(names, null));
    return { root, set, verify: () => verifyWebPilotShards(root, { sha, runId }) };
}
test('five exact distinct identities', t => assert.equal(fixture(t).verify(), 5));
test('missing artifact', t => { const f = fixture(t); rmSync(path.join(f.root, names[4]), { recursive: true }); assert.throws(f.verify, /artifact/); });
test('extra artifact', t => { const f = fixture(t); mkdirSync(path.join(f.root, 'extra')); assert.throws(f.verify, /artifact/); });
test('wrong commit', t => { const f = fixture(t); f.set(2, 'web-e2e-discovery/identity.json', { sha: 'b'.repeat(40), runId, shard: 3, total: 5 }); assert.throws(f.verify, /identity mismatch/); });
test('wrong run', t => { const f = fixture(t); f.set(2, 'web-e2e-discovery/identity.json', { sha, runId: '456', shard: 3, total: 5 }); assert.throws(f.verify, /identity mismatch/); });
test('wrong reported total', t => { const f = fixture(t); f.set(0, 'results.json', report([names[0]], { current: 1, total: 3 })); assert.throws(f.verify, /shard descriptor/); });
test('missing result identity', t => { const f = fixture(t); f.set(0, 'results.json', report(['wrong'], { current: 1, total: 5 })); assert.throws(f.verify, /identities differ/); });
test('duplicate between lanes', t => { const f = fixture(t); const r = report([names[0]], { current: 2, total: 5 }); f.set(1, 'results.json', r); f.set(1, 'web-e2e-discovery/shard.json', r); assert.throws(f.verify, /duplicate shard identity/); });
test('incomplete union', t => { const f = fixture(t); f.set(0, 'web-e2e-discovery/all.json', report([...names, 'missing'], null)); assert.throws(f.verify, /partition: test identities differ/); });
test('duplicate result report', t => { const f = fixture(t); mkdirSync(path.join(f.root, names[0], 'extra')); f.set(0, 'extra/results.json', report([names[0]], { current: 1, total: 5 })); assert.throws(f.verify, /one results/); });
test('active identity with no outcome cannot qualify', t => { const f = fixture(t); const r = report([names[0]], { current: 1, total: 5 }); r.suites[0].suites[0].specs[0].tests[0].results = []; f.set(0, 'results.json', r); assert.throws(f.verify, /missing executed outcome/); });
test('explicit skipped identity can be recorded without attempts', t => { const f = fixture(t); const r = report([names[0]], { current: 1, total: 5 }); Object.assign(r.suites[0].suites[0].specs[0].tests[0], { expectedStatus: 'skipped', results: [] }); f.set(0, 'results.json', r); assert.equal(f.verify(), 5); });
