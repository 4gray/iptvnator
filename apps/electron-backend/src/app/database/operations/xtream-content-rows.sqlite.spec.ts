import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Runs against an initialized database, under Electron as Node. */
describe('Xtream rows written as sets', () => {
    it('stores the same rows and title index as statements built per row', () => {
        const dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-rows-'));
        try {
            expect(
                execFileSync(
                    createRequire(__filename)('electron'),
                    [
                        '--import',
                        'tsx',
                        resolve(
                            __dirname,
                            'test-stubs/xtream-content-rows-scenario.ts'
                        ),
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
            ).toContain('"passed":true');
        } finally {
            rmSync(dataDir, { force: true, recursive: true });
        }
    }, 65_000);
});
