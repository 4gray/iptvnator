#!/usr/bin/env node
// Compact identical Jest transform bytes only inside the existing snapshot.
// No source, coverage, haste/performance metadata or compiler cache is touched.
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TRANSFORM_DIR = /^jest-transform-cache-[a-f0-9]{32}-[a-f0-9]{32}$/;
const BUCKET = /^[a-f0-9]{2}$/;
const TRANSFORM_FILE = /^\w*_[a-f0-9]{32}(?:\.map)?$/;
// Avoid paying extra tar/PAX link metadata for tiny, already-compressible files.
const MIN_LINK_BYTES = 4096;
const MAX_FILES = 200_000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_BYTES = 3 * 1024 * 1024 * 1024;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
function statOrMissing(file) {
    try { return lstatSync(file); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
function physicalDirectory(directory) {
    if (!lstatSync(directory).isDirectory()) throw new Error('Unexpected cache directory type');
}
function scanBucket(root, directory, bucket, entries) {
    const bucketPath = path.join(root, directory, bucket);
    if (!BUCKET.test(bucket)) throw new Error('Unexpected transform cache bucket');
    physicalDirectory(bucketPath);
    for (const name of readdirSync(bucketPath).sort()) {
        if (!TRANSFORM_FILE.test(name) || name.match(/_([a-f0-9]{32})(?:\.map)?$/)?.[1].slice(0, 2) !== bucket) throw new Error('Unexpected transform cache filename');
        const file = path.join(bucketPath, name);
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES || stat.nlink < 1) throw new Error('Unsafe transform cache entry');
        entries.push({ relative: `${directory}/${bucket}/${name}`, file, stat });
        if (entries.length > MAX_FILES) throw new Error('Transform cache file count exceeds bound');
    }
}
function scan(root) {
    const stat = statOrMissing(root);
    if (!stat) return [];
    physicalDirectory(root);
    const entries = [];
    for (const directory of readdirSync(root).sort().filter((name) => TRANSFORM_DIR.test(name))) {
        const directoryPath = path.join(root, directory);
        physicalDirectory(directoryPath);
        for (const bucket of readdirSync(directoryPath).sort()) scanBucket(root, directory, bucket, entries);
    }
    if (entries.reduce((sum, entry) => sum + entry.stat.size, 0) > MAX_BYTES) throw new Error('Transform cache bytes exceed bound');
    return entries;
}
function assertContainedLinks(entries) {
    const links = new Map();
    for (const { stat } of entries) {
        const id = `${stat.dev}:${stat.ino}`;
        links.set(id, (links.get(id) ?? 0) + 1);
    }
    for (const { stat } of entries) {
        if (links.get(`${stat.dev}:${stat.ino}`) !== stat.nlink) throw new Error('Transform hardlink leaves cache scope');
    }
}
function manifest(entries) {
    return entries.map(({ relative, file, stat }) => [relative, stat.mode & 0o777, stat.size, sha256(readFileSync(file))]);
}
function verifyManifest(before, after) {
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Transform cache byte manifest changed');
}
function temporaryPath(file) { return `${file}.compact-${randomUUID()}`; }
function replaceWithLink(source, target) {
    const temp = temporaryPath(target);
    try { linkSync(source, temp); renameSync(temp, target); }
    finally { rmSync(temp, { force: true }); }
}
function independentCopy(file, stat) {
    const temp = temporaryPath(file);
    try {
        copyFileSync(file, temp, constants.COPYFILE_EXCL);
        chmodSync(temp, stat.mode & 0o777);
        utimesSync(temp, stat.atime, stat.mtime);
        renameSync(temp, file);
    } finally { rmSync(temp, { force: true }); }
}
export function compactJestCache(root) {
    const entries = scan(root);
    assertContainedLinks(entries);
    if (entries.some(({ stat }) => stat.nlink !== 1)) throw new Error('Transform cache must be expanded before compaction');
    const before = manifest(entries);
    const seen = new Map();
    let linked = 0;
    let bytes = 0;
    for (let index = 0; index < entries.length; index++) {
        const { file, stat } = entries[index];
        const [, mode, size, digest] = before[index];
        if (size < MIN_LINK_BYTES) continue;
        const key = `${mode}:${size}:${digest}`;
        const source = seen.get(key);
        if (!source) { seen.set(key, file); continue; }
        if (!readFileSync(source).equals(readFileSync(file))) throw new Error('Transform hash collision');
        replaceWithLink(source, file);
        linked++;
        bytes += stat.size;
    }
    const after = scan(root);
    assertContainedLinks(after);
    verifyManifest(before, manifest(after));
    return { files: entries.length, linked, bytes };
}
export function expandJestCache(root) {
    const entries = scan(root);
    assertContainedLinks(entries);
    if (!entries.some(({ stat }) => stat.nlink > 1)) return { files: entries.length, expanded: 0 };
    const before = manifest(entries);
    let expanded = 0;
    for (const { file } of entries) {
        const stat = lstatSync(file);
        if (stat.nlink > 1) { independentCopy(file, stat); expanded++; }
    }
    const after = scan(root);
    if (after.some(({ stat }) => stat.nlink !== 1)) throw new Error('Transform hardlink remains after expansion');
    verifyManifest(before, manifest(after));
    return { files: entries.length, expanded };
}
// Local restored cache only; remove the recognized transform namespaces, not
// other snapshot contents. rm unlinks a symlink without following its target.
export function discardJestTransforms(root) {
    const stat = statOrMissing(root);
    if (!stat) return;
    if (!stat.isDirectory()) { rmSync(root, { force: true }); mkdirSync(root); return; }
    for (const name of readdirSync(root).filter((entry) => TRANSFORM_DIR.test(entry))) rmSync(path.join(root, name), { recursive: true, force: true });
}
function runnerCacheRoot(env) {
    if (!env.RUNNER_TEMP || !env.JEST_CACHE_DIRECTORY ||
        path.resolve(env.JEST_CACHE_DIRECTORY) !== path.join(path.resolve(env.RUNNER_TEMP), 'jest-cache')) throw new Error('Unexpected runner Jest cache root');
    return path.resolve(env.JEST_CACHE_DIRECTORY);
}
function main(command, env) {
    const root = runnerCacheRoot(env);
    if (command === 'compact' && (env.GITHUB_REF !== 'refs/heads/master' || !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME))) throw new Error('Only master saves compact caches');
    if (!['compact', 'expand'].includes(command)) throw new Error('Unknown cache operation');
    try {
        const result = command === 'compact' ? compactJestCache(root) : expandJestCache(root);
        console.log(`Jest transform cache ${command}: ${JSON.stringify(result)}`);
    } catch (error) {
        if (command === 'compact') throw error; // Skip this optional save, preserve prior master snapshots.
        // A malformed or incomplete optional cache must not block or replace
        // any mandatory test. Make the original transform cache cold instead.
        discardJestTransforms(root);
        console.log('Jest transform cache could not be verified; running/saving without restored transform data.');
    }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try { main(process.argv[2], process.env); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}
