import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint, Linter } from 'eslint';

import {
    compareWithBaseline,
    countConsoleCalls,
    loweredBaseline,
} from './check-console-usage.mjs';

test('a new call fails, in a recorded file or a new one', () => {
    const { grown, stale } = compareWithBaseline(
        { 'a.ts': 3, 'b.ts': 1 },
        { 'a.ts': 2 }
    );
    assert.deepEqual(grown, [
        { file: 'a.ts', count: 3, allowed: 2 },
        { file: 'b.ts', count: 1, allowed: 0 },
    ]);
    assert.deepEqual(stale, []);
});

test('a file that lost calls must be lowered before it passes', () => {
    const { grown, stale } = compareWithBaseline(
        { 'a.ts': 1 },
        { 'a.ts': 2, 'b.ts': 4 }
    );
    assert.deepEqual(grown, []);
    assert.deepEqual(stale, [
        { file: 'a.ts', count: 1, allowed: 2 },
        { file: 'b.ts', count: 0, allowed: 4 },
    ]);
});

test('an unchanged tree passes', () => {
    const tree = { 'a.ts': 2 };
    assert.deepEqual(compareWithBaseline(tree, tree), {
        grown: [],
        stale: [],
    });
});

test('update lowers or drops entries and never raises or adds one', () => {
    assert.deepEqual(
        loweredBaseline(
            { 'a.ts': 1, 'c.ts': 5, 'd.ts': 1 },
            { 'a.ts': 2, 'b.ts': 3, 'c.ts': 4 }
        ),
        { 'a.ts': 1, 'c.ts': 4 }
    );
});

test('eslint enforces no-console outside the baseline and the allowed files', async () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const eslint = new ESLint({ cwd: root });
    const ruleFor = async (file) =>
        (await eslint.calculateConfigForFile(path.join(root, file))).rules[
            'no-console'
        ]?.[0];

    // Production code without recorded calls: enforced.
    assert.equal(
        await ruleFor('libs/shared/interfaces/src/lib/theme.enum.ts'),
        2
    );
    // Specs, the logger itself and mock servers: free to use the console.
    assert.equal(
        await ruleFor('libs/shared/interfaces/src/lib/theme-presets.spec.ts'),
        undefined
    );
    assert.equal(
        await ruleFor('libs/shared/logging/src/lib/logger.ts'),
        undefined
    );
    assert.equal(
        await ruleFor('apps/xtream-mock-server/src/main.ts'),
        undefined
    );
});

test('counts the calls in a production file', () => {
    assert.equal(
        countConsoleCalls(
            new Linter(),
            "console.log('a');\nconsole.error('b');\n",
            'libs/example/src/lib/example.ts'
        ),
        2
    );
});

test('a file that cannot be parsed fails instead of counting as clean', () => {
    assert.throws(
        () =>
            countConsoleCalls(
                new Linter(),
                "console.log('a');\nconst = ;\n",
                'libs/example/src/lib/broken.ts'
            ),
        /broken\.ts:2: cannot be parsed/
    );
});
