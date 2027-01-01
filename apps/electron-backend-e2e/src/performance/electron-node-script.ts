import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { workspaceRoot } from '@nx/devkit';

/**
 * Runs a workspace TypeScript file under Electron as Node
 * (`ELECTRON_RUN_AS_NODE=1 electron --import tsx <script> <args>`) and
 * resolves with its stdout. Scripts that open the profile's database need
 * this: better-sqlite3 is built for Electron's ABI.
 */
export function runElectronNodeScript(
    script: string,
    args: readonly string[],
    failureLabel: string
): Promise<string> {
    const electronPath = createRequire(join(workspaceRoot, 'package.json'))(
        'electron'
    ) as string;
    return new Promise<string>((resolve, reject) => {
        execFile(
            electronPath,
            ['--import', 'tsx', join(workspaceRoot, script), ...args],
            {
                cwd: workspaceRoot,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: join(
                        workspaceRoot,
                        'tsconfig.base.json'
                    ),
                },
                timeout: 300_000,
            },
            (error, out, err) =>
                error
                    ? reject(
                          new Error(`${failureLabel}: ${error.message}\n${err}`)
                      )
                    : resolve(out)
        );
    });
}
