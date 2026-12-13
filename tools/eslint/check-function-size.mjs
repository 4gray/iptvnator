#!/usr/bin/env node

/**
 * Ratchet on oversized production functions: cyclomatic `complexity` above
 * FUNCTION_LIMITS.complexity and functions longer than
 * FUNCTION_LIMITS.maxLinesPerFunction (blank lines and comments not counted).
 *
 * The max-lines rule caps a file, not a function, so a single store feature or
 * IPC dispatcher could hold a 1,000-line function inside a file that is
 * baselined anyway. Offenders that predate this guard are recorded per file in
 * function-size-baseline.json as the measured values, largest first. A file
 * passes while each function matches its recorded value: no new offender, no
 * recorded function grows, and one that shrank is lowered in the baseline
 * with `--update` (which never raises an entry).
 *
 * A function that genuinely cannot be split takes
 * `// eslint-disable-next-line complexity -- <why>` (or max-lines-per-function);
 * ESLint's directives apply here as in the editor.
 *
 * Usage: node tools/eslint/check-function-size.mjs [--update]
 */

import { Linter } from 'eslint';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tsParser from '@typescript-eslint/parser';

import { MAX_LINES_OPTIONS, TEST_FILE_GLOBS } from './max-lines-config.mjs';

export const FUNCTION_LIMITS = { complexity: 20, maxLinesPerFunction: 150 };
const RULES = ['complexity', 'max-lines-per-function'];

const workspaceRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..'
);
export const BASELINE_PATH = path.join(
    workspaceRoot,
    'tools/eslint/function-size-baseline.json'
);
const scanRoots = ['apps', 'libs'];
const skipDirs = new Set(['node_modules', 'dist', '.nx', 'coverage']);

const lintConfig = [
    {
        files: ['**/*.ts', '**/*.tsx'],
        ignores: TEST_FILE_GLOBS,
        languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: {
            complexity: ['error', FUNCTION_LIMITS.complexity],
            'max-lines-per-function': [
                'error',
                {
                    max: FUNCTION_LIMITS.maxLinesPerFunction,
                    ...MAX_LINES_OPTIONS,
                },
            ],
        },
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
 * The function label and measured value in an ESLint complexity or
 * max-lines-per-function message, such as `Async method 'loader'` and 62.
 */
export function parseMessage(message) {
    const match =
        /^(.*?) has a complexity of (\d+)/.exec(message) ??
        /^(.*?) has too many lines \((\d+)\)/.exec(message);
    return match ? { label: match[1], value: Number(match[2]) } : null;
}

/**
 * `{ file: { rule: { label: [values, largest first] } } }` for the current
 * tree. Functions are grouped by their label, so a recorded function is
 * compared with itself rather than with a larger neighbour; anonymous ones
 * share the label `Arrow function` and compare by rank within it.
 */
export function measure() {
    const linter = new Linter();
    const findings = {};
    for (const root of scanRoots) {
        for (const filePath of collectTsFiles(
            path.join(workspaceRoot, root),
            []
        )) {
            const file = path
                .relative(workspaceRoot, filePath)
                .split(path.sep)
                .join('/');
            const messages = linter.verify(
                readFileSync(filePath, 'utf8'),
                lintConfig,
                file
            );
            for (const { ruleId, message } of messages) {
                if (!RULES.includes(ruleId)) continue;
                const parsed = parseMessage(message);
                if (!parsed) continue;
                ((findings[file] ??= {})[ruleId] ??= {})[parsed.label] ??= [];
                findings[file][ruleId][parsed.label].push(parsed.value);
            }
        }
    }
    return normalize(findings);
}

/** Sorted keys and values, so equal measurements serialize identically. */
export function normalize(findings) {
    const out = {};
    for (const file of Object.keys(findings).sort()) {
        for (const rule of Object.keys(findings[file]).sort()) {
            for (const label of Object.keys(findings[file][rule]).sort()) {
                const values = [...findings[file][rule][label]].sort(
                    (a, b) => b - a
                );
                if (values.length) {
                    ((out[file] ??= {})[rule] ??= {})[label] = values;
                }
            }
        }
    }
    return out;
}

function groups(tree) {
    const map = new Map();
    for (const [file, rules] of Object.entries(tree)) {
        for (const [rule, labels] of Object.entries(rules)) {
            for (const [label, values] of Object.entries(labels)) {
                map.set(JSON.stringify([file, rule, label]), values);
            }
        }
    }
    return map;
}

/** True when every current value fits under the recorded one at its rank. */
export function fitsUnder(current, recorded = []) {
    return (
        current.length <= recorded.length &&
        current.every((value, index) => value <= recorded[index])
    );
}

/**
 * `grown`: a function got bigger or a new one crossed a limit.
 * `stale`: a recorded function shrank or went away, so the baseline must be
 * lowered (`--update`) before it passes; otherwise the room it left could be
 * used again later.
 */
export function compareWithBaseline(findings, baseline) {
    const current = groups(findings);
    const recorded = groups(baseline);
    const grown = [];
    const stale = [];
    for (const [key, values] of current) {
        const allowed = recorded.get(key) ?? [];
        if (!fitsUnder(values, allowed)) {
            const [file, rule, label] = JSON.parse(key);
            grown.push({ file, rule, label, values, allowed });
        }
    }
    for (const [key, allowed] of recorded) {
        const values = current.get(key) ?? [];
        if (
            fitsUnder(values, allowed) &&
            JSON.stringify(values) !== JSON.stringify(allowed)
        ) {
            const [file, rule, label] = JSON.parse(key);
            stale.push({ file, rule, label, values, allowed });
        }
    }
    return { grown, stale };
}

/** Baseline lowered to the current values where they fit; never raised. */
export function loweredBaseline(findings, baseline) {
    const current = groups(findings);
    const next = {};
    for (const [key, allowed] of groups(baseline)) {
        const values = current.get(key) ?? [];
        const kept = fitsUnder(values, allowed) ? values : allowed;
        const [file, rule, label] = JSON.parse(key);
        if (kept.length) ((next[file] ??= {})[rule] ??= {})[label] = kept;
    }
    return normalize(next);
}

function write(baseline) {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 4)}\n`);
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    const findings = measure();
    if (!existsSync(BASELINE_PATH)) {
        write(findings);
        console.log(
            `Baselined ${Object.keys(findings).length} files (complexity > ${FUNCTION_LIMITS.complexity}, function > ${FUNCTION_LIMITS.maxLinesPerFunction} lines).`
        );
    } else {
        const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
        if (process.argv.includes('--update')) {
            write(loweredBaseline(findings, baseline));
            console.log(
                'Function-size baseline lowered where functions shrank.'
            );
        } else {
            const { grown, stale } = compareWithBaseline(findings, baseline);
            for (const { file, rule, label, values, allowed } of grown) {
                console.error(
                    `${file}: ${label} ${rule} ${values.join(', ')} (allowed: ${allowed.join(', ') || 'none'})`
                );
            }
            if (grown.length) {
                console.error(
                    `\nSplit the function (complexity <= ${FUNCTION_LIMITS.complexity}, <= ${FUNCTION_LIMITS.maxLinesPerFunction} lines) or add an eslint-disable-next-line comment with the reason.`
                );
            }
            for (const { file, rule, label, values, allowed } of stale) {
                console.error(
                    `${file}: ${label} ${rule} shrank to ${values.join(', ') || 'none'} (recorded: ${allowed.join(', ')})`
                );
            }
            if (stale.length) {
                console.error(
                    '\nRun `pnpm run code:function-size:update` and commit the lowered baseline.'
                );
            }
            if (grown.length || stale.length) {
                process.exitCode = 1;
            } else {
                console.log('Every recorded function matches the baseline.');
            }
        }
    }
}
