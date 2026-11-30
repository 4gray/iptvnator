import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ESLint } from 'eslint';

import { maxLinesBaseline } from './max-lines-baseline.mjs';
import {
    BASELINE_PATH,
    computeOffenders,
    renderBaseline,
} from './generate-max-lines-baseline.mjs';
import {
    MAX_LINES_OPTIONS,
    MAX_LINES_PROD,
    MAX_LINES_TEST,
    TEST_FILE_GLOBS,
} from './max-lines-config.mjs';

describe('max-lines baseline', () => {
    it('matches what the generator produces', () => {
        // The whole point of the baseline is that it lists files which really do
        // exceed the limit. A stale entry silently exempts a file that was
        // already split, and a missing entry turns CI red on an unrelated PR.
        assert.equal(
            readFileSync(BASELINE_PATH, 'utf8'),
            renderBaseline(computeOffenders()),
            'Baseline is out of date — run: node tools/eslint/generate-max-lines-baseline.mjs'
        );
    });

    it('never lists a file twice', () => {
        assert.equal(
            new Set(maxLinesBaseline).size,
            maxLinesBaseline.length,
            'baseline contains duplicate entries'
        );
    });

    it('stays sorted so regenerating produces a reviewable diff', () => {
        assert.deepEqual(
            maxLinesBaseline,
            [...maxLinesBaseline].sort((a, b) => a.localeCompare(b))
        );
    });
});

describe('max-lines config', () => {
    it('keeps shared rules anchored to the workspace from inferred project commands', async () => {
        const root = fileURLToPath(new URL('../../', import.meta.url));
        for (const cwd of [root, path.join(root, 'libs/shared/interfaces')]) {
            const eslint = new ESLint({ cwd });
            const ruleFor = async (file) =>
                (await eslint.calculateConfigForFile(path.join(root, file)))
                    .rules['max-lines'];
            assert.equal(
                (
                    await ruleFor(
                        'libs/shared/interfaces/src/lib/electron-api.interface.ts'
                    )
                )[0],
                0
            );
            assert.equal(
                (
                    await ruleFor(
                        'libs/shared/interfaces/src/lib/theme.enum.ts'
                    )
                )[1].max,
                MAX_LINES_PROD
            );
            assert.equal(
                (
                    await ruleFor(
                        'libs/shared/interfaces/src/lib/theme-presets.spec.ts'
                    )
                )[1].max,
                MAX_LINES_TEST
            );
        }
    });

    it('applies the test ceiling to Node test files from the workspace and project', async () => {
        const root = fileURLToPath(new URL('../../', import.meta.url));
        const project = path.join(root, 'libs/tv/testing');
        for (const cwd of [root, project]) {
            const eslint = new ESLint({ cwd });
            const config = await eslint.calculateConfigForFile(
                path.join(project, 'stalker-epg.test.ts')
            );
            assert.equal(config.rules['max-lines'][1].max, MAX_LINES_TEST);
        }
    });

    it('gives tests more headroom than production code', () => {
        // A spec is a flat list of independent cases; holding it to the
        // production ceiling produces arbitrary `-2.spec.ts` splits.
        assert.ok(
            MAX_LINES_TEST > MAX_LINES_PROD,
            `expected test ceiling (${MAX_LINES_TEST}) above production (${MAX_LINES_PROD})`
        );
    });

    it('does not count comments or blank lines', () => {
        // This repo mandates documentation, so a docblock must never be the
        // reason a file has to be split.
        assert.equal(MAX_LINES_OPTIONS.skipComments, true);
        assert.equal(MAX_LINES_OPTIONS.skipBlankLines, true);
    });

    it('routes specs, e2e specs and e2e apps to the test ceiling', () => {
        for (const glob of [
            '**/*.spec.ts',
            '**/*.test.ts',
            '**/*.e2e.ts',
            'apps/*-e2e/**/*.ts',
        ]) {
            assert.ok(
                TEST_FILE_GLOBS.includes(glob),
                `expected ${glob} among the test globs`
            );
        }
    });
});
