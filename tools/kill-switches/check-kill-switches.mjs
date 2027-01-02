import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Kill switches are temporary (AGENTS.md: remove within two releases), but a
 * deadline in a code comment is easy to miss. `kill-switches.json` lists every
 * switch with the version it must be gone by, and this check fails when
 *
 * - production code has a switch the registry does not list,
 * - the registry lists a switch production code no longer has, or
 * - package.json has reached a switch's `removeIn` version.
 *
 * Switches are found by shape: an `IPTVNATOR_DISABLE_*` environment variable,
 * or a string constant whose name contains `KILL_SWITCH`. Anything else (a
 * differently named rollback) has to be added to the registry by hand.
 */
const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
export const REGISTRY_FILE = 'tools/kill-switches/kill-switches.json';

const PRODUCTION_PATHSPECS = [
    'apps/*.ts',
    'libs/*.ts',
    ':!*.spec.ts',
    ':!*.test.ts',
    ':!apps/*-e2e/*',
    ':!**/testing/*',
    ':!**/test-stubs/*',
    'tv-shell/android/app/src/main/assets/tvshell/*.js',
    'apps/tv-webos-service/*.cjs',
    ':!apps/tv-webos-service/*.test.cjs',
];

const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;
const ENV_PATTERN = /\bIPTVNATOR_DISABLE_[A-Z0-9_]+\b/g;
const CONSTANT_PATTERN =
    /\b[A-Z0-9_]*KILL_SWITCH[A-Z0-9_]*\s*=\s*['"`]([^'"`]+)['"`]/g;

/** Switch names found in one source file. */
export function findSwitches(source) {
    const names = new Set(source.match(ENV_PATTERN) ?? []);
    for (const match of source.matchAll(CONSTANT_PATTERN)) names.add(match[1]);
    return names;
}

export function compareVersions(a, b) {
    const pa = a.split('-')[0].split('.').map(Number);
    const pb = b.split('-')[0].split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0) return Math.sign(diff);
    }
    return 0;
}

/**
 * @param {{ name: string, removeIn: string | null }[]} registry
 * @param {Set<string>} found switch names present in production code
 * @param {(name: string) => boolean} mentioned whether production code still
 *   contains the name anywhere (catches hand-registered switches)
 * @param {string} version package.json version
 */
export function evaluate(registry, found, mentioned, version) {
    const errors = [];
    const notices = [];
    const listed = new Set(registry.map((entry) => entry.name));
    for (const name of [...found].sort()) {
        if (!listed.has(name)) {
            errors.push(
                `${name}: kill switch is not in ${REGISTRY_FILE}; add it with the version it must be removed in`
            );
        }
    }
    for (const entry of registry) {
        if (!found.has(entry.name) && !mentioned(entry.name)) {
            errors.push(
                `${entry.name}: no longer in production code; remove it from ${REGISTRY_FILE}`
            );
            continue;
        }
        if (entry.removeIn === null) continue;
        if (!RELEASE_VERSION.test(entry.removeIn ?? '')) {
            errors.push(
                `${entry.name}: removeIn must be a release version like 0.28.0 or null, not ${JSON.stringify(entry.removeIn)}`
            );
            continue;
        }
        const due = compareVersions(version, entry.removeIn);
        if (due >= 0) {
            errors.push(
                `${entry.name}: due for removal in ${entry.removeIn} and the version is ${version}`
            );
        } else if (isNextMinor(version, entry.removeIn)) {
            notices.push(`${entry.name}: remove before ${entry.removeIn}`);
        }
    }
    return { errors, notices };
}

function isNextMinor(version, removeIn) {
    const [major, minor] = version.split('.').map(Number);
    const [rMajor, rMinor] = removeIn.split('.').map(Number);
    return major === rMajor && rMinor === minor + 1;
}

function git(args) {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
}

function productionFiles() {
    return git(['ls-files', '--', ...PRODUCTION_PATHSPECS])
        .split('\n')
        .filter((file) => file && existsSync(path.join(repoRoot, file)));
}

function main() {
    const registry = JSON.parse(
        readFileSync(path.join(repoRoot, REGISTRY_FILE), 'utf8')
    ).switches;
    const { version } = JSON.parse(
        readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
    );
    const sources = productionFiles().map((file) =>
        readFileSync(path.join(repoRoot, file), 'utf8')
    );
    const found = new Set();
    for (const source of sources) {
        for (const name of findSwitches(source)) found.add(name);
    }
    const mentioned = (name) => sources.some((source) => source.includes(name));
    const { errors, notices } = evaluate(registry, found, mentioned, version);
    for (const notice of notices) console.log(`notice: ${notice}`);
    if (errors.length > 0) {
        for (const error of errors) console.error(`error: ${error}`);
        process.exit(1);
    }
    console.log(
        `Kill switches: ${registry.length} registered, none overdue for ${version}.`
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main();
}
