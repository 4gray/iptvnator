/**
 * Which `require` calls of the main process the build hook compiles into
 * main.app.js and deferred-events.js, and which it leaves for run time.
 */
interface BuildConfig {
    externals?: ExternalsFunction[];
    module: { rules: unknown[] };
    optimization?: { splitChunks?: unknown };
    output?: { chunkFilename?: string };
    resolve?: Record<string, unknown>;
}

type ExternalsFunction = (
    data: { context?: string; request: string },
    callback: (error?: null, result?: string) => void
) => void;

const applyBuildHook = jest.requireActual<
    (config: BuildConfig) => BuildConfig
>('../../webpack.config.cjs');

const APP_FOLDER = '/repo/apps/electron-backend/src/app/services';
const DRIZZLE_FOLDER =
    '/repo/node_modules/.pnpm/drizzle-orm@1.0.0/node_modules/drizzle-orm/better-sqlite3';

function build(): BuildConfig {
    return applyBuildHook({ module: { rules: [] }, optimization: {} });
}

/** `undefined`: compiled into the bundle. A string: left as that run-time require. */
function decide(request: string, context = APP_FOLDER): string | undefined {
    const [externals] = build().externals ?? [];
    let decision: string | undefined;
    externals({ context, request }, (_error, result) => {
        decision = result;
    });
    return decision;
}

describe('main-process bundle', () => {
    it.each([
        'axios',
        'date-fns/parseISO',
        'debug',
        'drizzle-orm',
        'drizzle-orm/sqlite-core',
        'electron-conf/main',
        'http-proxy-agent',
        'https-proxy-agent',
        'iptv-playlist-parser',
        'proxy-from-env',
        'socks-proxy-agent',
    ])('compiles %s into the bundle', (request) => {
        expect(decide(request)).toBeUndefined();
    });

    it('brings the dependencies of a bundled package along', () => {
        expect(
            decide('ms', '/repo/node_modules/.pnpm/debug@4/node_modules/debug/src')
        ).toBeUndefined();
        expect(
            decide('ms', 'C:\\repo\\node_modules\\debug\\src')
        ).toBeUndefined();
    });

    it('never compiles in Electron or the native SQLite addon', () => {
        expect(decide('electron')).toBe('commonjs electron');
        expect(decide('better-sqlite3')).toBe('commonjs better-sqlite3');
        expect(decide('better-sqlite3', DRIZZLE_FOLDER)).toBe(
            'commonjs better-sqlite3'
        );
        expect(decide('electron', DRIZZLE_FOLDER)).toBe('commonjs electron');
    });

    it.each([
        'electron-updater',
        'shell-path',
        '@noble/hashes/sha2.js',
        'a-dependency-added-later',
    ])('leaves %s as a run-time require', (request) => {
        expect(decide(request)).toBe(`commonjs ${request}`);
    });

    it.each([
        './database-worker-client',
        '../util/lazy-axios',
        '/repo/apps/electron-backend/src/main.ts',
        'node:fs',
        'fs/promises',
        '@iptvnator/shared/database/path-utils',
        '@iptvnator/shared/interfaces',
    ])('leaves the decision on %s to webpack', (request) => {
        expect(decide(request)).toBeUndefined();
    });

    it('adds no file to the main process: no vendor chunk, no chunk for a dependency import()', () => {
        const config = build();

        expect(config.optimization?.splitChunks).toBe(false);
        expect(config.module.rules).toContainEqual({
            test: /\.[cm]?js$/,
            include: /node_modules/,
            parser: { dynamicImportMode: 'eager' },
        });
        expect(config.output?.chunkFilename).toBe('[name].js');
    });
});
