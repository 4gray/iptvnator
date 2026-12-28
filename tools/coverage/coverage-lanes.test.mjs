import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { partition, pack, collect } from './coverage-lanes.mjs';

const require = createRequire(import.meta.url);
const { createCoverageMap } = require('istanbul-lib-coverage');

const project = (name) => ({ name, root: 'libs/' + name });
const policy = {unitCoverage:{tierA:[project('first'),project('second')],tierB:[project('third')],tierC:[]}};
const split = partition(policy, new Set(['second']));
const identity = {head:'a'.repeat(40),runId:'123'};
function fixture(t, run = true) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'coverage-lanes-'));
    t.after(() => rmSync(root,{recursive:true,force:true}));
    const input=path.join(root,'lanes'), output=path.join(root,'union');
    for (const lane of ['primary','auxiliary']) {
        const source=path.join(root,lane);
        mkdirSync(source);
        for (const item of (run ? split[lane] : [])) {
            const dir=path.join(source,'coverage',item.root);
            mkdirSync(dir,{recursive:true});
            writeFileSync(path.join(dir,'coverage-final.json'),JSON.stringify({
                'libs/shared/src/fixture.ts': {
                    path: 'libs/shared/src/fixture.ts',
                    statementMap: {'0':{start:{line:1,column:0},end:{line:1,column:5}}},
                    fnMap:{},branchMap:{},s:{'0':lane==='primary'?1:2},f:{},b:{},
                }
            }));
            writeFileSync(path.join(dir,'junit.xml'),'<testsuites tests="1"></testsuites>');
        }
        if(lane==='primary'){
            const dir=path.join(source,'coverage','libs','third');
            mkdirSync(dir,{recursive:true});
            writeFileSync(path.join(dir,'junit.xml'),'<testsuites tests="2"></testsuites>');
        }
        pack({policy,lane,run,identity,source,output:path.join(input,lane),split});
    }
    return {root,input,output,runJoin:()=>collect({policy,run,identity,input,output,split})};
}
test('every current Tier A project appears once in stable policy order',()=>{
    const current=JSON.parse(readFileSync(new URL('./coverage-policy.json',import.meta.url),'utf8'));
    const parts=partition(current);
    const names=Object.values(parts).flat().map(p=>p.name);
    assert.equal(new Set(names).size,names.length);
    assert.deepEqual(names.sort(),current.unitCoverage.tierA.map(p=>p.name).sort());
    assert.throws(()=>partition(policy,new Set(['missing'])),/no longer Tier A/);
    assert.throws(()=>partition({...policy,unitCoverage:{...policy.unitCoverage,tierA:[project('first'),project('first')]}},new Set(['first'])),/duplicate/);
});
test('collection preserves every coverage and JUnit file byte for byte',t=>{
    const f=fixture(t);f.runJoin();
    for(const [name,lane] of [['first','primary'],['second','auxiliary'],['third','primary']]){
        const dir=path.join('coverage','libs',name);
        for(const file of readdirSync(path.join(f.root,lane,dir))){
            assert.deepEqual(readFileSync(path.join(f.output,dir,file)),readFileSync(path.join(f.root,lane,dir,file)));
        }
    }
});
test('merge of overlapping Istanbul statements and summaries is unchanged', t => {
    const f = fixture(t);
    f.runJoin();
    const original = createCoverageMap({});
    const restored = createCoverageMap({});
    for (const [name, lane] of [['first','primary'],['second','auxiliary']]) {
        const report = path.join('coverage','libs',name,'coverage-final.json');
        original.merge(JSON.parse(readFileSync(path.join(f.root,lane,report),'utf8')));
        restored.merge(JSON.parse(readFileSync(path.join(f.output,report),'utf8')));
    }
    assert.deepEqual(restored.toJSON(),original.toJSON());
    assert.deepEqual(restored.getCoverageSummary().toJSON(),original.getCoverageSummary().toJSON());
    assert.equal(restored.fileCoverageFor('libs/shared/src/fixture.ts').s[0],3);
});

test('scope skip keeps non-Tier-A test reports without claiming coverage',t=>{
    const f=fixture(t,false);f.runJoin();
    assert.ok(existsSync(path.join(f.output,'coverage/libs/third/junit.xml')));
    assert.ok(!existsSync(path.join(f.output,'coverage/libs/first')));
});
for(const scenario of ['missing lane','wrong head','bad run','wrong scope','duplicate project','missing report','changed content','foreign file','path traversal']){
    test(`fails closed before writing any coverage: ${scenario}`,t=>{
        const f=fixture(t), a=path.join(f.input,'auxiliary'), manifest=path.join(a,'manifest.json');
        const state=JSON.parse(readFileSync(manifest,'utf8'));
        if(scenario==='missing lane')rmSync(a,{recursive:true});
        else if(scenario==='missing report')rmSync(path.join(a,'coverage/libs/second/junit.xml'));
        else if(scenario==='changed content')writeFileSync(path.join(a,'coverage/libs/second/junit.xml'),'changed');
        else if(scenario==='foreign file')writeFileSync(path.join(a,'unrelated.txt'),'unexpected');
        else{
            if(scenario==='wrong head')state.head='b'.repeat(40);
            if(scenario==='bad run')state.runId='456';
            if(scenario==='wrong scope')state.run=false;
            if(scenario==='duplicate project')state.projects=['first','second'];
            if(scenario==='path traversal')state.files[0][0]='../coverage/libs/second/junit.xml';
            writeFileSync(manifest,JSON.stringify(state));
        }
        assert.throws(f.runJoin);
        assert.ok(!existsSync(path.join(f.output,'coverage')));
    });
}

test('refuses coverage with non-workspace source path even with a matching digest', t => {
    const f=fixture(t), a=path.join(f.input,'auxiliary');
    const manifest=path.join(a,'manifest.json');
    const state=JSON.parse(readFileSync(manifest,'utf8'));
    const report='coverage/libs/second/coverage-final.json', file=path.join(a,report);
    const bad=JSON.stringify({'../outside.ts':{path:'../outside.ts'}});
    writeFileSync(file,bad);
    state.files=state.files.map(entry=>entry[0]===report?[report,createHash('sha256').update(bad).digest('hex')]:entry);
    writeFileSync(manifest,JSON.stringify(state));
    assert.throws(f.runJoin,/outside the checked-out workspace/);
    assert.ok(!existsSync(path.join(f.output,'coverage')));
});

const ci = parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const primary = ci.jobs['unit-primary'].steps;

test('a failed tooling command stops the primary lane before running coverage', {
    skip: process.platform === 'win32' && 'workflow uses Bash',
}, () => {
    const { run } = primary.find(step => step.run?.includes('coverage:tools:test'));
    // Exercise the real workflow script under the runner's Bash error handling.
    for (const fail of ['coverage:tools:test', 'coverage:policy:check', 'electron']) {
        const result = spawnSync('bash', ['-eo', 'pipefail', '-c', `
            pnpm() {
                if [[ "$2" == "$FAIL" ]]; then return 13; fi
            }
            node() {
                if [[ "$FAIL" == electron && "$*" == *tools/testing/electron/* ]]; then return 13; fi
                echo success
            }
            ${run}
            echo continued
        `], { encoding: 'utf8', env: { ...process.env, FAIL: fail } });
        assert.equal(result.status, 13, fail + ': ' + result.stdout + result.stderr);
    }
});

test('coverage and Electron tooling always run once, even when Tier A is skipped', () => {
    const checks = primary.filter(step => step.run?.includes('coverage:tools:test'));
    assert.equal(checks.length, 1);
    const [step] = checks;
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
    assert.ok(primary.indexOf(step) < primary.findIndex(s => s.id === 'scope'));
    assert.match(step.run, /node --test tools\/coverage\/coverage-lanes\.test\.mjs/);
    assert.match(step.run, /node --test tools\/testing\/electron\/\*\.test\.mjs/);
});

test('both lanes preserve JUnit independently of the other lane and the merge', () => {
    for (const lane of ['primary', 'auxiliary']) {
        const steps = ci.jobs['unit-' + lane].steps;
        const archive = steps.find(s => s.with?.path === 'coverage/**/junit.xml');
        const analytics = steps.find(s => s.with?.report_type === 'test_results');
        for (const step of [archive, analytics]) {
            assert.equal(step.if, "!cancelled() && hashFiles('coverage/**/junit.xml') != ''");
        }
        assert.equal(archive.with['retention-days'], 14);
        assert.equal(archive.with.name, 'unit-tests-' + lane);
        assert.equal(analytics.with.name, 'iptvnator-unit-tests-' + lane);
    }
    const join = ci.jobs['unit-and-typecheck'].steps;
    assert.ok(!join.some(s => s.with?.report_type === 'test_results'), 'avoid duplicate results');
});
