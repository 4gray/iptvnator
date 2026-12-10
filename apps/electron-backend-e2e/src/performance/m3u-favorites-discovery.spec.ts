import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';

const workspace = resolve(__dirname, '../../../..');
const cli = createRequire(__filename).resolve('@playwright/test/cli');
for (const enabled of ['0', '1']) {
    test(`lists favorites journeys without reading build artifacts (enabled=${enabled})`, () => {
        const output = execFileSync(
            process.execPath,
            [
                cli,
                'test',
                '--config=apps/electron-backend-e2e/playwright.journeys.config.ts',
                'm3u-favorite-mutation.journey.ts',
                '--list',
            ],
            {
                cwd: workspace,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    IPTVNATOR_JOURNEY_M3U_FAVORITES: enabled,
                    IPTVNATOR_M3U_FAVORITES_BASE_MAIN: resolve(
                        workspace,
                        'dist/missing-synthetic-build/main.js'
                    ),
                    IPTVNATOR_M3U_FAVORITES_SIZE: '',
                },
            }
        );
        assert.match(output, /Total: 4 tests/);
    });
}

test('disabled journey ignores its optional environment settings', () => {
    const output = execFileSync(
        process.execPath,
        [
            cli,
            'test',
            '--config=apps/electron-backend-e2e/playwright.journeys.config.ts',
            'm3u-favorite-mutation.journey.ts',
            '--list',
        ],
        {
            cwd: workspace,
            encoding: 'utf8',
            env: {
                ...process.env,
                IPTVNATOR_JOURNEY_M3U_FAVORITES: '0',
                IPTVNATOR_M3U_FAVORITES_BASE_MAIN: 'relative-unused-path',
                IPTVNATOR_M3U_FAVORITES_SIZE: 'unused-invalid-size',
            },
        }
    );
    assert.match(output, /Total: 4 tests/);
});
