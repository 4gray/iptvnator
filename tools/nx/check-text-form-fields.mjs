import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    parseTemplate,
    TmplAstRecursiveVisitor,
    tmplAstVisitAll,
} from '@angular/compiler';

import { inlineTemplates } from './inline-templates.mjs';

/**
 * Text inputs and textareas use the compact field, `app-field` with
 * `appFieldControl` (`@iptvnator/ui/components/form-field`; "Compact field"
 * in the UI guidelines). A `mat-select` keeps its `mat-form-field`, inside an
 * `app-field`.
 *
 * This guard is a ratchet on the `mat-form-field`s that remain in runtime
 * templates (component HTML and inline templates) and wrap no `mat-select`:
 * a text input, textarea or any other control still on Material's field.
 * Each file may hold at most the count recorded in `BASELINE_FILE`, the one
 * place to edit. Counts only go down: a file above its entry, or a file
 * without one, fails; an entry above the current count fails too, so a
 * migration lowers it in the same change (`--update` lowers or drops entries
 * and never raises one). With `--base <rev>` (CI passes the PR's base) an
 * entry above its value in that revision's baseline, or new to it, fails as
 * well, so a change cannot raise a count and its entry together.
 */
export const BASELINE_FILE = 'tools/nx/text-form-fields-baseline.json';

const SCANNED_PATHSPECS = [
    'apps/web/*.html',
    'apps/web/*.ts',
    'libs/*.html',
    'libs/*.ts',
];

export function isScanned(file) {
    return (
        !/\.(spec|test|e2e)\.[cm]?[jt]s$/.test(file) &&
        !/\.spec-stubs\.ts$/.test(file) &&
        !/(\.harness|\.test-harness)\.ts$/.test(file) &&
        !file.includes('/testing/') &&
        !file.includes('/test-stubs/')
    );
}

/** Finds a `mat-select` anywhere below, control-flow blocks included. */
class SelectFinder extends TmplAstRecursiveVisitor {
    found = false;

    visitElement(element) {
        if (element.name === 'mat-select') this.found = true;
        else super.visitElement(element);
    }
}

function containsSelect(element) {
    const finder = new SelectFinder();
    tmplAstVisitAll(finder, element.children);
    return finder.found;
}

class TextFieldVisitor extends TmplAstRecursiveVisitor {
    constructor(lineAt) {
        super();
        this.lineAt = lineAt;
        this.fields = [];
    }

    visitElement(element) {
        if (element.name === 'mat-form-field' && !containsSelect(element)) {
            const line = this.lineAt(element.startSourceSpan.start.offset) + 1;
            this.fields.push({ line });
        }
        super.visitElement(element);
    }
}

/** Lines of the `mat-form-field`s without a `mat-select` in one template. */
export function textFieldsInTemplate(
    template,
    file,
    lineAt = (offset) => template.slice(0, offset).split('\n').length - 1
) {
    const parsed = parseTemplate(template, file, {
        preserveWhitespaces: true,
    });
    if (parsed.errors?.length) {
        throw new Error(
            `${file}: cannot parse template: ${parsed.errors[0].msg}`
        );
    }
    const visitor = new TextFieldVisitor(lineAt);
    tmplAstVisitAll(visitor, parsed.nodes);
    return visitor.fields;
}

/** Findings of one source file: its own template or its inline ones. */
export function findTextFields(file, source) {
    const templates = file.endsWith('.html')
        ? [{ template: source, lineAt: undefined }]
        : inlineTemplates(source, file);
    return templates.flatMap(({ template, lineAt }) =>
        textFieldsInTemplate(template, file, lineAt).map((entry) => ({
            file,
            ...entry,
        }))
    );
}

/** Per-file counts of the findings. */
export function countByFile(fields) {
    const counts = {};
    for (const { file } of fields) counts[file] = (counts[file] ?? 0) + 1;
    return counts;
}

/**
 * Compares per-file counts with the baseline (`{ file: count }`). A file
 * over its entry, or absent from it, is `over`; an entry above the current
 * count is `stale`.
 */
export function compareWithBaseline(counts, baseline) {
    const over = [];
    const stale = [];
    for (const [file, count] of Object.entries(counts)) {
        const allowed = baseline[file] ?? 0;
        if (count > allowed) over.push({ file, count, allowed });
    }
    for (const [file, allowed] of Object.entries(baseline)) {
        const count = counts[file] ?? 0;
        if (count < allowed) stale.push({ file, count, allowed });
    }
    return { over, stale };
}

/**
 * Entries raised above the base revision's baseline, or added to it. With no
 * baseline in the base revision (the guard's first change) nothing is raised.
 */
export function raisedEntries(baseline, baseBaseline) {
    if (!baseBaseline) return [];
    return Object.entries(baseline)
        .filter(([file, count]) => count > (baseBaseline[file] ?? 0))
        .map(([file, count]) => ({
            file,
            count,
            base: baseBaseline[file] ?? 0,
        }));
}

/**
 * The baseline file at a git revision, or null where the revision has none yet
 * (the PR that adds it). A revision that cannot be read or a baseline that does
 * not parse throws: either would otherwise switch the cap off without a word.
 */
export function readBaselineAt(rootDir, revision) {
    const git = (args) =>
        execFileSync('git', args, {
            cwd: rootDir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
    try {
        git(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`]);
    } catch {
        throw new Error(`Cannot read the base revision ${revision}.`);
    }
    try {
        git(['cat-file', '-e', `${revision}:${BASELINE_FILE}`]);
    } catch {
        return null;
    }
    const text = git(['show', `${revision}:${BASELINE_FILE}`]);
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(
            `${BASELINE_FILE} at ${revision} is not valid JSON: ${error.message}`,
            { cause: error }
        );
    }
}

/** The baseline lowered to the current counts, sorted; never raised. */
export function loweredBaseline(counts, baseline) {
    const next = {};
    for (const file of Object.keys(baseline).sort()) {
        const count = Math.min(baseline[file], counts[file] ?? 0);
        if (count > 0) next[file] = count;
    }
    return next;
}

export function total(counts) {
    return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

/** Tracked renderer files the guard reads, at any depth. */
export function listScannedFiles(rootDir) {
    // No shell, so the pathspecs reach git intact on Windows too.
    return execFileSync('git', ['ls-files', ...SCANNED_PATHSPECS], {
        cwd: rootDir,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
    })
        .trim()
        .split('\n')
        .filter(Boolean)
        .filter(isScanned);
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    const rootDir = process.cwd();
    const update = process.argv.includes('--update');
    const baseIndex = process.argv.indexOf('--base');
    const baseRevision = baseIndex > 0 ? process.argv[baseIndex + 1] : null;
    if (baseIndex > 0 && !baseRevision) {
        throw new Error(
            '--base needs a git revision, for example --base HEAD^1.'
        );
    }
    const files = listScannedFiles(rootDir);
    const baselinePath = path.join(rootDir, BASELINE_FILE);
    const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));

    const fields = [];
    for (const file of files) {
        const source = await readFile(path.join(rootDir, file), 'utf8');
        fields.push(...findTextFields(file, source));
    }
    const counts = countByFile(fields);
    const { over, stale } = compareWithBaseline(counts, baseline);
    const raised = baseRevision
        ? raisedEntries(baseline, readBaselineAt(rootDir, baseRevision))
        : [];

    if (update && stale.length > 0) {
        const next = loweredBaseline(counts, baseline);
        await writeFile(baselinePath, `${JSON.stringify(next, null, 4)}\n`);
        console.log(
            `Lowered ${BASELINE_FILE} from ${total(baseline)} to ${total(next)}.`
        );
    }

    if (over.length > 0) {
        console.error(
            'Material form fields above the baseline. Text inputs and textareas use app-field with appFieldControl (@iptvnator/ui/components/form-field); the baseline only goes down:'
        );
        for (const { file, count, allowed } of over) {
            const lines = fields
                .filter((entry) => entry.file === file)
                .map(({ line }) => line)
                .join(', ');
            console.error(
                `- ${file}: ${count} (allowed ${allowed}) at lines ${lines}`
            );
        }
    }
    if (stale.length > 0 && !update) {
        console.error(
            `${stale.length} baseline entr${stale.length === 1 ? 'y is' : 'ies are'} above the current count; run \`pnpm run ui:text-fields:update\` to lower ${BASELINE_FILE}:`
        );
        for (const { file, count, allowed } of stale) {
            console.error(`- ${file}: ${count} (baseline ${allowed})`);
        }
    }
    if (raised.length > 0) {
        console.error(
            `Baseline entries raised against ${baseRevision}; ${BASELINE_FILE} only goes down. Move the new fields to app-field instead:`
        );
        for (const { file, count, base } of raised) {
            console.error(`- ${file}: ${count} (base ${base})`);
        }
    }
    if (over.length > 0 || raised.length > 0 || (stale.length > 0 && !update)) {
        process.exitCode = 1;
    } else {
        console.log(
            `Checked ${files.length} renderer files: ${total(counts)} Material text field${total(counts) === 1 ? '' : 's'} left, within the baseline.`
        );
    }
}
