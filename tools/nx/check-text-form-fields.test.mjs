import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
    compareWithBaseline,
    countByFile,
    findTextFields,
    isScanned,
    loweredBaseline,
    raisedEntries,
    readBaselineAt,
    total,
} from './check-text-form-fields.mjs';

const lines = (file, source) =>
    findTextFields(file, source).map(({ line }) => line);

test('counts Material fields around text inputs and textareas', () => {
    const template = [
        '<mat-form-field><input matInput /></mat-form-field>',
        '<mat-form-field>',
        '    <mat-label>Notes</mat-label>',
        '    <textarea matInput></textarea>',
        '</mat-form-field>',
        '<app-field label="Name"><input appFieldControl /></app-field>',
    ].join('\n');
    assert.deepEqual(lines('a.html', template), [1, 2]);
});

test('leaves a field that wraps a mat-select, at any depth', () => {
    const template = [
        '<mat-form-field><mat-select></mat-select></mat-form-field>',
        '<app-field label="Kind" #field="appField">',
        '    <mat-form-field>',
        '        <mat-select [aria-labelledby]="field.labelId" />',
        '    </mat-form-field>',
        '</app-field>',
        '<mat-form-field>@if (a) { <mat-select /> }</mat-form-field>',
        '<mat-form-field>@switch (x) { @case (1) { <mat-select /> } }</mat-form-field>',
        '<mat-form-field>@for (o of l; track o) {} @empty { <mat-select /> }</mat-form-field>',
    ].join('\n');
    assert.deepEqual(lines('a.html', template), []);
});

test('finds fields inside control flow and deferred blocks', () => {
    const template = [
        '@if (a) {',
        '    <mat-form-field><input matInput /></mat-form-field>',
        '}',
        '@defer {',
        '    <mat-form-field><textarea matInput></textarea></mat-form-field>',
        '}',
    ].join('\n');
    assert.deepEqual(lines('a.html', template), [2, 5]);
});

test('reads inline component templates', () => {
    const source = [
        "import { Component } from '@angular/core';",
        '@Component({',
        "    selector: 'app-a',",
        '    template: `',
        '        <mat-form-field><input matInput /></mat-form-field>',
        '    `,',
        '})',
        'export class A {}',
    ].join('\n');
    assert.deepEqual(lines('a.ts', source), [5]);
});

test('fails a file above its entry or without one, and a stale entry', () => {
    const counts = { 'a.html': 2, 'b.html': 1, 'c.html': 1 };
    const baseline = { 'a.html': 1, 'c.html': 3, 'd.html': 1 };
    assert.deepEqual(compareWithBaseline(counts, baseline), {
        over: [
            { file: 'a.html', count: 2, allowed: 1 },
            { file: 'b.html', count: 1, allowed: 0 },
        ],
        stale: [
            { file: 'c.html', count: 1, allowed: 3 },
            { file: 'd.html', count: 0, allowed: 1 },
        ],
    });
});

test('passes counts equal to the baseline', () => {
    const counts = countByFile([
        { file: 'a.html', line: 1 },
        { file: 'a.html', line: 9 },
    ]);
    assert.deepEqual(compareWithBaseline(counts, { 'a.html': 2 }), {
        over: [],
        stale: [],
    });
});

test('lowers the baseline, drops cleared files and never raises', () => {
    const counts = { 'a.html': 1, 'b.html': 5, 'new.html': 2 };
    const baseline = { 'b.html': 3, 'a.html': 2, 'gone.html': 1 };
    const next = loweredBaseline(counts, baseline);
    assert.deepEqual(next, { 'a.html': 1, 'b.html': 3 });
    assert.deepEqual(Object.keys(next), ['a.html', 'b.html']);
    assert.equal(total(next), 4);
});

test('skips specs, harnesses and test helpers', () => {
    assert.equal(isScanned('libs/a/a.component.html'), true);
    assert.equal(isScanned('libs/a/a.component.ts'), true);
    assert.equal(isScanned('libs/a/a.component.spec.ts'), false);
    assert.equal(isScanned('libs/a/a.harness.ts'), false);
    assert.equal(isScanned('libs/a/testing/stub.component.ts'), false);
});

test('fails an entry raised against the base revision, or new to it', () => {
    const base = { 'a.html': 2, 'b.html': 1 };
    assert.deepEqual(
        raisedEntries({ 'a.html': 3, 'b.html': 1, 'c.html': 1 }, base),
        [
            { file: 'a.html', count: 3, base: 2 },
            { file: 'c.html', count: 1, base: 0 },
        ]
    );
    assert.deepEqual(raisedEntries({ 'a.html': 1 }, base), []);
});

test('accepts any baseline when the base revision has none', () => {
    assert.deepEqual(raisedEntries({ 'a.html': 4 }, null), []);
});

test('reads the base baseline, and fails loudly instead of dropping the cap', (t) => {
    const repo = mkdtempSync(path.join(tmpdir(), 'text-fields-'));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const git = (...args) =>
        execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    const baselineFile = path.join(
        repo,
        'tools/nx/text-form-fields-baseline.json'
    );
    const commit = (message) =>
        git(
            '-c',
            'user.name=t',
            '-c',
            'user.email=t@example.com',
            'commit',
            '-qm',
            message
        );
    git('init', '-q');
    writeFileSync(path.join(repo, 'README.md'), 'synthetic\n');
    git('add', '.');
    commit('no baseline yet');
    assert.equal(readBaselineAt(repo, 'HEAD'), null);

    mkdirSync(path.dirname(baselineFile), { recursive: true });
    writeFileSync(baselineFile, '{"a.html": 2}\n');
    git('add', '.');
    commit('baseline');
    assert.deepEqual(readBaselineAt(repo, 'HEAD'), { 'a.html': 2 });

    assert.throws(
        () => readBaselineAt(repo, 'no-such-revision'),
        /base revision/
    );

    writeFileSync(baselineFile, '{"a.html": ');
    git('add', '.');
    commit('broken baseline');
    assert.throws(() => readBaselineAt(repo, 'HEAD'), /not valid JSON/);
});
