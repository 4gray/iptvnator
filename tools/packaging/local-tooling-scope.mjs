import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

// Deliberately exact: other coverage/skills tools may be consumed by CI or builds.
const LOCAL_FILES = new Set([
    'tools/coverage/check-before-pr.mjs',
    'tools/coverage/check-before-pr.test.mjs',
    'tools/skills/local-check.mjs',
    'tools/skills/local-check.test.mjs',
]);
const LOCAL_SCRIPTS = ['pr:check', 'check:local'];
const VALIDATION_TARGETS = ['test', 'lint'];

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Read both committed trees, not a mutable checkout or the PR branch's merge base.
export function readMergeFile(revision, file) {
    return execFileSync('git', ['show', `${revision}:${file}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    });
}

export function isLocalToolingChange(
    file,
    readFileAtRevision = () => undefined
) {
    if (LOCAL_FILES.has(file)) return true;
    if (file !== 'package.json' && file !== 'tools/skills/project.json') {
        return false;
    }
    try {
        const before = JSON.parse(readFileAtRevision('HEAD^1', file));
        const after = JSON.parse(readFileAtRevision('HEAD', file));
        const field = file === 'package.json' ? 'scripts' : 'targets';
        const allowed =
            file === 'package.json' ? LOCAL_SCRIPTS : VALIDATION_TARGETS;
        for (const snapshot of [before, after]) {
            if (!isRecord(snapshot) || !isRecord(snapshot[field])) return false;
            for (const name of allowed) {
                if (Object.hasOwn(snapshot[field], name)) {
                    const value = snapshot[field][name];
                    if (
                        field === 'scripts'
                            ? typeof value !== 'string'
                            : !isRecord(value)
                    ) {
                        return false;
                    }
                    delete snapshot[field][name];
                }
            }
        }
        // Every other field, including dependency/lifecycle/build scripts and
        // project identity/graph metadata, must remain semantically identical.
        return isDeepStrictEqual(before, after);
    } catch {
        // Missing parents/files, invalid JSON and unreadable blobs keep full CI.
        return false;
    }
}
