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
 * passes while each of its values stays at or below the recorded one: no new
 * offender, and no recorded function grows. `--update` only lowers entries.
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

/** The measured value in an ESLint complexity or max-lines-per-function message. */
export function measuredValue(message) {
    const match =
        /complexity of (\d+)/.exec(message) ??
        /too many lines \((\d+)\)/.exec(message);
    return match ? Number(match[1]) : null;
}

/** `{ file: { rule: [values, largest first] } }` for the current tree. */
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
                const value = measuredValue(message);
                if (value === null) continue;
                ((findings[file] ??= {})[ruleId] ??= []).push(value);
            }
        }
    }
    for (const rules of Object.values(findings)) {
        for (const values of Object.values(rules)) values.sort((a, b) => b - a);
    }
    return findings;
}

/** True when every current value fits under the recorded one at its rank. */
export function fitsUnder(current, recorded = []) {
    return (
        current.length <= recorded.length &&
        current.every((value, index) => value <= recorded[index])
    );
}

/** Files whose functions grew or gained an offender, per rule. */
export function compareWithBaseline(findings, baseline) {
    const over = [];
    for (const [file, rules] of Object.entries(findings)) {
        for (const [rule, values] of Object.entries(rules)) {
            const recorded = baseline[file]?.[rule];
            if (!fitsUnder(values, recorded)) {
                over.push({ file, rule, values, recorded: recorded ?? [] });
            }
        }
    }
    return over;
}

/** Baseline lowered to the current values where they fit; never raised. */
export function loweredBaseline(findings, baseline) {
    const next = {};
    for (const [file, rules] of Object.entries(baseline)) {
        for (const [rule, recorded] of Object.entries(rules)) {
            const current = findings[file]?.[rule] ?? [];
            const kept = fitsUnder(current, recorded) ? current : recorded;
            if (kept.length) (next[file] ??= {})[rule] = kept;
        }
    }
    return sortKeys(next);
}

function sortKeys(object) {
    return Object.fromEntries(
        Object.entries(object).sort(([a], [b]) => a.localeCompare(b))
    );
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
        write(sortKeys(findings));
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
            const over = compareWithBaseline(findings, baseline);
            for (const { file, rule, values, recorded } of over) {
                console.error(
                    `${file}: ${rule} ${values.join(', ')} (allowed: ${recorded.join(', ') || 'none'})`
                );
            }
            if (over.length) {
                console.error(
                    `\nSplit the function (complexity <= ${FUNCTION_LIMITS.complexity}, <= ${FUNCTION_LIMITS.maxLinesPerFunction} lines) or add an eslint-disable-next-line comment with the reason.`
                );
                process.exitCode = 1;
            } else {
                console.log('No function grew past its recorded size.');
            }
        }
    }
}
