import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Runs the worker calls of a refresh that keeps the saved rows against an
 * initialized database, under Electron as Node.
 */
describe('Xtream refresh that merges into the saved rows', () => {
    it.each([
        [
            'changed-answer',
            'leaves the rows of a first import and keeps what the user saved',
        ],
        [
            'large-change',
            'writes a large difference in several commits that a cancellation can interrupt',
        ],
        [
            'marker-lifecycle',
            'merges only while the refresh that kept the rows is unfinished',
        ],
        [
            'genre-fill',
            'fills the genres of a catalog saved before they were stored',
        ],
        [
            'raw-category-fill',
            'fills the raw category IDs of an older catalog without rewriting titles',
        ],
        ['live-order', 'lists channels in the order of the new answer'],
    ])(
        '%s: %s',
        (scenario) => {
            const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-merge-'));
            try {
                expect(
                    execFileSync(
                        createRequire(__filename)('electron'),
                        [
                            '--import',
                            'tsx',
                            resolve(
                                __dirname,
                                'test-stubs/xtream-merge-refresh-scenario.ts'
                            ),
                            scenario,
                        ],
                        {
                            cwd: process.cwd(),
                            encoding: 'utf8',
                            timeout: 60_000,
                            env: {
                                ...process.env,
                                ELECTRON_RUN_AS_NODE: '1',
                                IPTVNATOR_E2E_DATA_DIR: dataDir,
                                TSX_TSCONFIG_PATH: resolve(
                                    process.cwd(),
                                    'tsconfig.base.json'
                                ),
                            },
                        }
                    )
                ).toBe('merge verified');
            } finally {
                rmSync(dataDir, { recursive: true, force: true });
            }
        },
        65_000
    );
});
