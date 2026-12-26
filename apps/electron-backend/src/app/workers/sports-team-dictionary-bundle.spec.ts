import { build, type BuildOptions, type Plugin } from 'esbuild';
import { once } from 'node:events';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

// The worker build's own pieces, so the spec bundles the way the app does.
const {
    SPORTS_TEAM_DICTIONARY_FILE,
    externalSportsTeamDictionary,
    sportsTeamDictionaryBuild,
} = require('../../../build-worker.sports-dictionary') as {
    SPORTS_TEAM_DICTIONARY_FILE: string;
    externalSportsTeamDictionary: Plugin;
    sportsTeamDictionaryBuild(
        workersDir: string,
        minify: boolean
    ): BuildOptions;
};

describe('Sports team dictionary beside the database worker', () => {
    const dictionarySource = resolve(
        'apps/electron-backend/src/app/database/operations/sports/team-dictionary.data.ts'
    );
    let directory: string;
    let bundle: string;

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-sports-dictionary-'));
        bundle = join(directory, 'database.worker.js');
        await build({
            entryPoints: [
                resolve(
                    'apps/electron-backend/src/app/workers/database.worker.ts'
                ),
            ],
            outfile: bundle,
            bundle: true,
            platform: 'node',
            target: 'node18',
            format: 'cjs',
            external: ['better-sqlite3'],
            tsconfig: resolve('tsconfig.base.json'),
            plugins: [externalSportsTeamDictionary],
        });
    }, 60_000);

    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    it('keeps the dictionary out of the worker bundle', () => {
        const source = readFileSync(bundle, 'utf8');

        expect(source).not.toContain('Wikidata, CC0');
        expect(source).toContain(`require("./${SPORTS_TEAM_DICTIONARY_FILE}")`);
        expect(statSync(bundle).size).toBeLessThan(
            statSync(dictionarySource).size
        );
    });

    it('starts the worker without the dictionary file', async () => {
        expect(existsSync(join(directory, SPORTS_TEAM_DICTIONARY_FILE))).toBe(
            false
        );
        const worker = new Worker(bundle, {
            execArgv: [],
            env: {
                ...process.env,
                NODE_PATH: '',
                IPTVNATOR_E2E_DATA_DIR: join(directory, 'data'),
                IPTVNATOR_PERF_CAPTURE: '0',
            },
            workerData: {
                nativeModuleSearchPaths: [
                    dirname(
                        dirname(require.resolve('better-sqlite3/package.json'))
                    ),
                ],
            },
        });
        try {
            const [message] = await once(worker, 'message', {
                signal: AbortSignal.timeout(15_000),
            });

            expect(message).toEqual({ type: 'ready' });
        } finally {
            await worker.terminate();
        }
    });

    it('builds the dictionary where the worker requires it', async () => {
        await build(sportsTeamDictionaryBuild(directory, false));

        const built = require(join(directory, SPORTS_TEAM_DICTIONARY_FILE)) as {
            TEAM_DICTIONARY_JSON: string;
        };
        const data = JSON.parse(built.TEAM_DICTIONARY_JSON) as {
            teams: unknown[];
        };

        expect(data.teams.length).toBeGreaterThan(1000);
    });
});
