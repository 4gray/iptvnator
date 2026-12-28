import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compactJestCache, expandJestCache, discardJestTransforms } from './compact-jest-cache.mjs';

const directory = (letter) => `jest-transform-cache-${letter.repeat(32)}-${'f'.repeat(32)}`;
const filename = (letter, map = false) => `module_01${letter.repeat(30)}${map ? '.map' : ''}`;
function fixture(t) {
    const temporary = mkdtempSync(path.join(os.tmpdir(), 'compact-jest-'));
    t.after(() => rmSync(temporary, { recursive: true, force: true }));
    const root = path.join(temporary, 'jest-cache');
    mkdirSync(root);
    function put(relative, content, mode = 0o644) {
        const file = path.join(root, relative);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content);
        chmodSync(file, mode);
        return file;
    }
    return { temporary, root, put };
}
function manifest(root) {
    const entries = [];
    function walk(dir) {
        for (const name of readdirSync(dir).sort()) {
            const file = path.join(dir, name), stat = lstatSync(file);
            if (stat.isDirectory()) walk(file);
            else entries.push([path.relative(root, file), stat.mode & 0o777, createHash('sha256').update(readFileSync(file)).digest('hex')]);
        }
    }
    walk(root);
    return entries;
}
const relative = (dir, letter, map = false) => `${directory(dir)}/01/${filename(letter, map)}`;
const largeCode = 'identical transform'.repeat(256);
const largeMap = 'exact map'.repeat(512);

test('exact content dedup retains every code/map path, bytes, and mode; compiler/haste data untouched', (t) => {
    const f = fixture(t);
    const a = f.put(relative('a', 'a'), largeCode);
    const b = f.put(relative('b', 'b'), largeCode);
    const c = f.put(relative('c', 'c'), 'different transform');
    const mapA = f.put(relative('a', 'a', true), largeMap);
    const mapB = f.put(relative('b', 'b', true), largeMap);
    const otherMode = f.put(relative('c', 'd'), largeCode, 0o444);
    const compiler = f.put(`spec-typecheck-v1/${'a'.repeat(64)}/${'b'.repeat(64)}.tsbuildinfo`, largeCode);
    const haste = f.put('haste-map-test', largeCode);
    const perf = f.put('perf-cache-test', largeMap);
    const before = manifest(f.root);
    assert.deepEqual(compactJestCache(f.root), { files: 6, linked: 2, bytes: Buffer.byteLength(largeCode) + Buffer.byteLength(largeMap) });
    assert.deepEqual(manifest(f.root), before);
    assert.equal(lstatSync(a).ino, lstatSync(b).ino);
    assert.equal(lstatSync(mapA).ino, lstatSync(mapB).ino);
    for (const file of [c, otherMode, compiler, haste, perf]) assert.equal(lstatSync(file).nlink, 1);
    assert.deepEqual(expandJestCache(f.root), { files: 6, expanded: 2 });
    assert.deepEqual(manifest(f.root), before);
    for (const file of [a, b, mapA, mapB]) assert.equal(lstatSync(file).nlink, 1);
    writeFileSync(a, 'new code');
    assert.equal(readFileSync(b, 'utf8'), largeCode);
    assert.equal(expandJestCache(f.root).expanded, 0);
    const smallA = f.put(relative('a', 'e'), 'tiny');
    const smallB = f.put(relative('b', 'e'), 'tiny');
    compactJestCache(f.root);
    assert.equal(lstatSync(smallA).nlink, 1);
    assert.equal(lstatSync(smallB).nlink, 1);
});

test('different bytes and different modes are never linked, even with matching-looking keys', (t) => {
    const f = fixture(t);
    const a = f.put(relative('a', 'a'), 'same bytes'.repeat(512), 0o444);
    const b = f.put(relative('b', 'a'), 'same bytes'.repeat(512), 0o644);
    const c = f.put(relative('c', 'a'), 'different bytes'.repeat(512));
    assert.equal(compactJestCache(f.root).linked, 0);
    for (const file of [a, b, c]) assert.equal(lstatSync(file).nlink, 1);
});

test('external hardlinks fail closed; discard affects only the local transform namespace', (t) => {
    const f = fixture(t);
    const outside = path.join(f.temporary, 'outside');
    writeFileSync(outside, 'outside bytes');
    const file = f.put(relative('a', 'a'), 'placeholder');
    rmSync(file);
    linkSync(outside, file);
    const compiler = f.put('spec-typecheck-v1/safe', 'compiler');
    assert.throws(() => compactJestCache(f.root), /leaves cache scope/);
    assert.throws(() => expandJestCache(f.root), /leaves cache scope/);
    discardJestTransforms(f.root);
    assert.equal(readFileSync(outside, 'utf8'), 'outside bytes');
    assert.equal(readFileSync(compiler, 'utf8'), 'compiler');
    assert.equal(lstatSync(outside).nlink, 1);
});

test('symlink and malformed bucket/file names are rejected, never followed', { skip: process.platform === 'win32' }, (t) => {
    const f = fixture(t);
    const outside = path.join(f.temporary, 'outside');
    writeFileSync(outside, 'outside bytes');
    const file = f.put(relative('a', 'a'), 'placeholder');
    rmSync(file); symlinkSync(outside, file);
    assert.throws(() => compactJestCache(f.root), /Unsafe transform cache entry/);
    assert.throws(() => expandJestCache(f.root), /Unsafe transform cache entry/);
    discardJestTransforms(f.root);
    assert.equal(readFileSync(outside, 'utf8'), 'outside bytes');
    f.put(`${directory('a')}/02/${filename('a')}`, 'wrong hash bucket');
    assert.throws(() => compactJestCache(f.root), /Unexpected transform cache filename/);
    discardJestTransforms(f.root);
    f.put(`${directory('a')}/not-a-bucket/file`, 'bad');
    assert.throws(() => expandJestCache(f.root), /Unexpected transform cache bucket/);
});

test('CLI only compacts the exact authorized master cache root; failed restore goes cold', (t) => {
    const f = fixture(t);
    const a = f.put(relative('a', 'a'), 'same'.repeat(1024));
    const b = f.put(relative('b', 'b'), 'same'.repeat(1024));
    const compiler = f.put('spec-typecheck-v1/safe', 'compiler');
    const script = fileURLToPath(new URL('./compact-jest-cache.mjs', import.meta.url));
    const env = { ...process.env, RUNNER_TEMP: f.temporary, JEST_CACHE_DIRECTORY: f.root, GITHUB_REF: 'refs/heads/master', GITHUB_EVENT_NAME: 'push' };
    const run = (command, extra = {}) => spawnSync(process.execPath, [script, command], { encoding: 'utf8', env: { ...env, ...extra } });
    assert.notEqual(run('compact', { GITHUB_REF: 'refs/pull/7/merge', GITHUB_EVENT_NAME: 'pull_request' }).status, 0);
    assert.notEqual(run('compact', { JEST_CACHE_DIRECTORY: f.temporary }).status, 0);
    assert.equal(lstatSync(a).nlink, 1);
    assert.equal(run('compact').status, 0);
    assert.equal(lstatSync(a).ino, lstatSync(b).ino);
    assert.equal(run('expand').status, 0);
    assert.equal(lstatSync(a).nlink, 1);
    f.put(`${directory('a')}/01/wrong-name`, 'malformed');
    assert.notEqual(run('compact').status, 0); // optional snapshot save is skipped, no deletion
    assert.equal(readFileSync(a, 'utf8'), 'same'.repeat(1024));
    assert.equal(run('expand').status, 0); // only local transforms discarded
    assert.equal(readFileSync(compiler, 'utf8'), 'compiler');
    assert.throws(() => readFileSync(a));
});
