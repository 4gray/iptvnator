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
    exceedsLimit,
    renderBaseline,
} from './generate-max-lines-baseline.mjs';
import { MAX_LINES_PROD, MAX_LINES_TEST } from './max-lines-config.mjs';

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

    it('applies the production and test limits to real source lines', () => {
        const file = 'libs/example/src/model.ts';
        const atLimit = Array(MAX_LINES_PROD).fill('run();').join('\n');
        assert.equal(exceedsLimit(atLimit, file), false);
        assert.equal(exceedsLimit(atLimit + '\n\n// comment', file), false);
        for (const eol of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
            assert.equal(exceedsLimit(atLimit + eol + 'run();', file), true);
        }
        for (const spec of [
            'libs/example/src/model.spec.ts',
            'libs/example/src/model.e2e.ts',
            'apps/web-e2e/src/helper.ts',
        ]) {
            const test = Array(MAX_LINES_TEST).fill('run();').join('\n');
            assert.equal(exceedsLimit(test, spec), false);
            assert.equal(exceedsLimit(test + '\nrun();', spec), true);
        }
    });

    it('honors inline limits even in short files', () => {
        const source = '/* eslint max-lines: ["error", 1] */\nrun();\nrun();';
        assert.equal(exceedsLimit(source, 'libs/example/src/model.ts'), true);
    });
});
