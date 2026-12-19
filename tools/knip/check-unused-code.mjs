import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Unused-code guard built on knip (configuration: `knip.json`).
 *
 * - An unused file always fails: nothing imports it from any entry point
 *   (apps, preloads, workers, tests, tools). Delete it, or, when something
 *   loads it by path, add it to `entry` in `knip.json` with the reason.
 * - Unused exports, exported types, enum members and duplicate exports are a
 *   ratchet: the ones that predate this guard are listed in
 *   `unused-code-baseline.json`. A new one fails, and so does a fixed one
 *   still listed: run `--update` to drop it, so the export cannot come back
 *   unnoticed later. The baseline never grows: `--update` only removes
 *   entries.
 *
 * knip's Nx, Jest and ESLint plugins are off: the Nx plugin cannot load
 * project.json files whose targets use command arrays, so entry points are
 * listed explicitly. Dependencies are therefore not checked here.
 */
export const BASELINE_FILE = 'tools/knip/unused-code-baseline.json';
export const RATCHET_KINDS = ['exports', 'types', 'enumMembers', 'duplicates'];

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

/** Flattens knip's JSON report into unused files and ratchet keys. */
export function collectFindings(report) {
    const files = [];
    const keys = new Set();
    for (const issue of report.issues ?? []) {
        if (issue.files?.length) files.push(issue.file);
        for (const kind of RATCHET_KINDS) {
            for (const item of issue[kind] ?? []) {
                const name = Array.isArray(item)
                    ? item.map((part) => part.name).join('|')
                    : item.name;
                keys.add(`${issue.file} ${kind} ${name}`);
            }
        }
    }
    return { files: files.sort(), keys: [...keys].sort() };
}

/** New findings fail; baseline entries that no longer occur are stale. */
export function compareWithBaseline(keys, baseline) {
    const known = new Set(baseline);
    const current = new Set(keys);
    return {
        added: keys.filter((key) => !known.has(key)),
        stale: baseline.filter((key) => !current.has(key)),
    };
}

/** The baseline without fixed entries; never gains one. */
export function loweredBaseline(keys, baseline) {
    const current = new Set(keys);
    return baseline.filter((key) => current.has(key));
}

function runKnip() {
    const output = execFileSync(
        'pnpm',
        [
            'exec',
            'knip',
            '--tsConfig',
            'tsconfig.base.json',
            '--include',
            ['files', ...RATCHET_KINDS].join(','),
            '--reporter',
            'json',
            '--no-exit-code',
            '--no-progress',
        ],
        { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    return JSON.parse(output);
}

function readBaseline() {
    const file = path.join(rootDir, BASELINE_FILE);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function writeBaseline(keys) {
    writeFileSync(
        path.join(rootDir, BASELINE_FILE),
        `${JSON.stringify(keys, null, 4)}\n`
    );
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    const update = process.argv.includes('--update');
    const { files, keys } = collectFindings(runKnip());
    const baseline = readBaseline();
    let failed = false;

    if (files.length) {
        failed = true;
        console.error('Unused files (nothing imports them):');
        for (const file of files) console.error(`  ${file}`);
    }

    if (baseline === null) {
        // First run only: record what predates the guard.
        writeBaseline(keys);
        console.log(`Wrote ${BASELINE_FILE} with ${keys.length} entries.`);
    } else if (update) {
        const next = loweredBaseline(keys, baseline);
        writeBaseline(next);
        console.log(
            `Baseline: ${baseline.length} -> ${next.length} entries (never raised).`
        );
    } else {
        const { added, stale } = compareWithBaseline(keys, baseline);
        if (added.length) {
            failed = true;
            console.error('New unused exports (remove the export, or use it):');
            for (const key of added) console.error(`  ${key}`);
        }
        if (stale.length) {
            failed = true;
            console.error(
                'Fixed entries still in the baseline (run `pnpm run code:unused:update`):'
            );
            for (const key of stale) console.error(`  ${key}`);
        }
        if (!failed) {
            console.log(
                `No new unused code (${keys.length} known findings in the baseline).`
            );
        }
    }
    process.exitCode = failed ? 1 : 0;
}
