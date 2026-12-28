import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { partition, partitionPilot, pack, collect } from './coverage-lanes.mjs';

const require = createRequire(import.meta.url);
const { createCoverageMap } = require('istanbul-lib-coverage');

const project = (name) => ({ name, root: 'libs/' + name });
const policy = {unitCoverage:{tierA:[project('first'),project('second')],tierB:[project('third')],tierC:[]}};
const split = partition(policy, new Set(['second']));
const identity = {head:'a'.repeat(40),runId:'123'};
function fixture(t, run = true, activePolicy = policy, activeSplit = split) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'coverage-lanes-'));
    t.after(() => rmSync(root,{recursive:true,force:true}));
    const input=path.join(root,'lanes'), output=path.join(root,'union');
    for (const lane of Object.keys(activeSplit)) {
        const source=path.join(root,lane);
        mkdirSync(source);
        for (const item of (run ? activeSplit[lane] : [])) {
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
        pack({policy:activePolicy,lane,run,identity,source,output:path.join(input,lane),split:activeSplit});
    }
    return {root,input,output,runJoin:()=>collect({policy:activePolicy,run,identity,input,output,split:activeSplit})};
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


const pilotPolicy = {unitCoverage:{...policy.unitCoverage,tierA:[...policy.unitCoverage.tierA,project('fourth')]}};
const assignments = {primary:['first'],auxiliary:['second'],tertiary:['fourth']};
const pilotSplit = partitionPilot(pilotPolicy, assignments);

test('pilot assigns all 52 exact current Tier A projects once, in policy order', () => {
    const current = JSON.parse(readFileSync(new URL('./coverage-policy.json', import.meta.url), 'utf8'));
    const parts = partitionPilot(current);
    assert.deepEqual(Object.values(parts).map(items=>items.length), [10,19,23]);
    const names = Object.values(parts).flat().map(p=>p.name);
    assert.equal(new Set(names).size,52);
    assert.deepEqual([...names].sort(),current.unitCoverage.tierA.map(p=>p.name).sort());
    for (const items of Object.values(parts))
        assert.deepEqual(items, current.unitCoverage.tierA.filter(p=>items.includes(p)));
    assert.throws(()=>partitionPilot(pilotPolicy,{...assignments,tertiary:['second']}),/exactly once/);
    assert.throws(()=>partitionPilot(pilotPolicy,{...assignments,tertiary:['missing']}),/exactly once/);
    assert.throws(()=>partitionPilot(pilotPolicy,{...assignments,tertiary:[]}),/exactly once/);
    assert.throws(()=>partitionPilot(pilotPolicy,{primary:['first'],auxiliary:['second','fourth']}),/unexpected pilot lane/);
});

test('pilot combines all three exact coverage maps and JUnit reports byte for byte', t => {
    const f = fixture(t, true, pilotPolicy, pilotSplit);
    f.runJoin();
    const original = createCoverageMap({});
    const restored = createCoverageMap({});
    for (const [name,lane] of [['first','primary'],['second','auxiliary'],['fourth','tertiary'],['third','primary']]) {
        const dir = path.join('coverage','libs',name);
        for (const file of readdirSync(path.join(f.root,lane,dir))) {
            const before = readFileSync(path.join(f.root,lane,dir,file));
            const after = readFileSync(path.join(f.output,dir,file));
            assert.deepEqual(before,after);
            if (file === 'coverage-final.json') {
                original.merge(JSON.parse(before));
                restored.merge(JSON.parse(after));
            }
        }
    }
    assert.deepEqual(restored.toJSON(),original.toJSON());
    assert.deepEqual(restored.getCoverageSummary().toJSON(),original.getCoverageSummary().toJSON());
    assert.equal(restored.fileCoverageFor('libs/shared/src/fixture.ts').s[0],5);
});

for (const scenario of ['missing tertiary','extra lane','wrong head','wrong scope','duplicate project','wrong lane','missing report','wrong partition']) {
    test(`pilot fails closed: ${scenario}`,t=>{
        const f=fixture(t,true,pilotPolicy,pilotSplit);
        const dir=path.join(f.input,'tertiary'), manifest=path.join(dir,'manifest.json');
        const state=JSON.parse(readFileSync(manifest,'utf8'));
        if(scenario==='missing tertiary') rmSync(dir,{recursive:true});
        else if(scenario==='extra lane') mkdirSync(path.join(f.input,'extra'));
        else if(scenario==='missing report') rmSync(path.join(dir,'coverage/libs/fourth/junit.xml'));
        else if(scenario==='wrong partition') {
            assert.throws(()=>collect({policy:pilotPolicy,run:true,identity,input:f.input,output:f.output,
                split:{...pilotSplit,tertiary:pilotSplit.auxiliary}}),/exact Tier A project once/);
        } else {
            if(scenario==='wrong head') state.head='b'.repeat(40);
            if(scenario==='wrong scope') state.run=false;
            if(scenario==='duplicate project') state.projects=['second'];
            if(scenario==='wrong lane') state.lane='auxiliary';
            writeFileSync(manifest,JSON.stringify(state));
        }
        if(scenario!=='wrong partition')assert.throws(f.runJoin);
        assert.ok(!existsSync(path.join(f.output,'coverage')));
    });
}
