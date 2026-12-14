#!/usr/bin/env node

/**
 * Ratchet on raw `console.*` calls in production code.
 *
 * Production code logs through `createLogger(scope)` from
 * `@iptvnator/shared/logging`, which redacts credentials and portal
 * identifiers first. eslint.config.mjs enforces `no-console` everywhere except
 * the logger implementations, dev tooling (console-usage-config.mjs) and the
 * files listed in console-usage-baseline.json, which predate the rule. That
 * baseline records how many calls each file still has: a file passes while its
 * count matches, a new call fails, and a file whose count dropped must be
 * lowered with `--update` (which never raises an entry) so the room it left
 * cannot be used again.
 *
 * A call that genuinely has to bypass the logger (for example a bootstrap
 * failure before the logger can load) takes
 * `// eslint-disable-next-line no-console -- <why>`; ESLint's directives apply
 * here as in the editor.
 *
 * Usage: node tools/eslint/check-console-usage.mjs [--update]
 */

import { Linter } from 'eslint';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tsParser from '@typescript-eslint/parser';

import {
    CONSOLE_ALLOWED_GLOBS,
    CONSOLE_SCAN_ROOTS,
} from './console-usage-config.mjs';
import { TEST_FILE_GLOBS } from './max-lines-config.mjs';

const workspaceRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..'
);
export const BASELINE_PATH = path.join(
    workspaceRoot,
    'tools/eslint/console-usage-baseline.json'
);
const skipDirs = new Set(['node_modules', 'dist', '.nx', 'coverage']);

/**
 * Mirrors the `no-console` block in eslint.config.mjs. The baseline block is
 * deliberately absent — a baselined file must still report here, or its count
 * could never be re-measured.
 */
const lintConfig = [
    {
        files: ['**/*.ts', '**/*.tsx'],
        ignores: [...TEST_FILE_GLOBS, ...CONSOLE_ALLOWED_GLOBS],
        languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { 'no-console': 'error' },
    },
];

function collectTsFiles(dir, results) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (!skipDirs.has(entry.name)) {
                collectTsFiles(path.join(dir, entry.name), results);
            }
        } else if (
            /\.tsx?$/.test(entry.name) &&
            !entry.name.endsWith('.d.ts')
        ) {
            results.push(path.join(dir, entry.name));
        }
    }
    return results;
}

/**
 * `no-console` reports in one file. A file ESLint cannot parse reports no
 * rule at all, so it would look clean and `--update` would drop its entry
 * without measuring it: fail instead.
 */
export function countConsoleCalls(linter, content, file) {
    const messages = linter.verify(content, lintConfig, file);
    const fatal = messages.find((message) => message.fatal);
    if (fatal) {
        throw new Error(
            `${file}:${fatal.line}: cannot be parsed, so its console calls cannot be counted: ${fatal.message}`
        );
    }
    return messages.filter(({ ruleId }) => ruleId === 'no-console').length;
}

/** `{ file: count }` of `no-console` reports in the current tree, sorted. */
export function measure() {
    const linter = new Linter();
    const counts = {};
    for (const root of CONSOLE_SCAN_ROOTS) {
        for (const filePath of collectTsFiles(
            path.join(workspaceRoot, root),
            []
        )) {
            const file = path
                .relative(workspaceRoot, filePath)
                .split(path.sep)
                .join('/');
            const count = countConsoleCalls(
                linter,
                readFileSync(filePath, 'utf8'),
                file
            );
            if (count > 0) counts[file] = count;
        }
    }
    return sortKeys(counts);
}

function sortKeys(counts) {
    return Object.fromEntries(
        Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
    );
}

/**
 * `grown`: a file gained calls, or a file outside the baseline has any.
 * `stale`: a recorded file has fewer calls than recorded (or none), so the
 * baseline must be lowered before it passes.
 */
export function compareWithBaseline(counts, baseline) {
    const grown = [];
    const stale = [];
    for (const [file, count] of Object.entries(counts)) {
        const allowed = baseline[file] ?? 0;
        if (count > allowed) grown.push({ file, count, allowed });
    }
    for (const [file, allowed] of Object.entries(baseline)) {
        const count = counts[file] ?? 0;
        if (count < allowed) stale.push({ file, count, allowed });
    }
    return { grown, stale };
}

/** Baseline lowered to the current counts where they dropped; never raised. */
export function loweredBaseline(counts, baseline) {
    const next = {};
    for (const [file, allowed] of Object.entries(baseline)) {
        const kept = Math.min(counts[file] ?? 0, allowed);
        if (kept > 0) next[file] = kept;
    }
    return sortKeys(next);
}

function write(baseline) {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 4)}\n`);
}

function report({ grown, stale }) {
    for (const { file, count, allowed } of grown) {
        console.error(`${file}: ${count} console calls (allowed: ${allowed})`);
    }
    if (grown.length) {
        console.error(
            "\nLog through createLogger(scope) from '@iptvnator/shared/logging', or add an eslint-disable-next-line no-console comment with the reason."
        );
    }
    for (const { file, count, allowed } of stale) {
        console.error(
            `${file}: console calls dropped to ${count} (recorded: ${allowed})`
        );
    }
    if (stale.length) {
        console.error(
            '\nRun `pnpm run code:console:update` and commit the lowered baseline.'
        );
    }
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    const counts = measure();
    if (!existsSync(BASELINE_PATH)) {
        write(counts);
        console.log(`Baselined ${Object.keys(counts).length} files.`);
    } else {
        const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
        if (process.argv.includes('--update')) {
            write(loweredBaseline(counts, baseline));
            console.log(
                'Console-usage baseline lowered where calls went away.'
            );
        } else {
            const result = compareWithBaseline(counts, baseline);
            report(result);
            if (result.grown.length || result.stale.length) {
                process.exitCode = 1;
            } else {
                console.log('Every recorded file matches the baseline.');
            }
        }
    }
}
