const esbuild = require('esbuild');
const path = require('path');
const {
    externalSportsTeamDictionary,
    sportsTeamDictionaryBuild,
} = require('./build-worker.sports-dictionary');

// Node.js built-in modules that should be externalized
const nodeBuiltins = [
    'assert',
    'async_hooks',
    'buffer',
    'child_process',
    'cluster',
    'console',
    'constants',
    'crypto',
    'dgram',
    'dns',
    'domain',
    'events',
    'fs',
    'http',
    'http2',
    'https',
    'inspector',
    'module',
    'net',
    'os',
    'path',
    'perf_hooks',
    'process',
    'punycode',
    'querystring',
    'readline',
    'repl',
    'stream',
    'string_decoder',
    'sys',
    'timers',
    'tls',
    'trace_events',
    'tty',
    'url',
    'util',
    'v8',
    'vm',
    'worker_threads',
    'zlib',
];

// Native modules that must be externalized (loaded at runtime)
const nativeModules = ['better-sqlite3'];

const isProduction = process.env.NODE_ENV === 'production';
const isPerformance = process.argv.includes('--performance');
const buildMode = isPerformance
    ? 'performance'
    : isProduction
      ? 'production'
      : 'development';

const workersOutputDir = path.join(
    __dirname,
    '../../dist/apps/electron-backend/workers'
);

async function buildWorker() {
    try {
        const workers = [
            {
                label: 'EPG parser worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/epg-parser.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/epg-parser.worker.js'
                ),
            },
            {
                label: 'database worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/database.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/database.worker.js'
                ),
            },
            {
                label: 'playlist refresh worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/playlist-refresh.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/playlist-refresh.worker.js'
                ),
            },
        ];

        for (const worker of workers) {
            console.log(
                `Building ${worker.label} with esbuild (${buildMode})...`
            );

            await esbuild.build({
                entryPoints: [worker.entry],
                bundle: true,
                platform: 'node',
                target: 'node18',
                format: 'cjs',
                outfile: worker.outfile,
                external: [
                    ...nodeBuiltins.map((m) => `node:${m}`),
                    ...nodeBuiltins,
                    ...nativeModules,
                ],
                sourcemap: isPerformance || !isProduction,
                minify: isProduction || isPerformance,
                plugins: [externalSportsTeamDictionary],
                alias: {
                    '@iptvnator/shared/interfaces/history-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/history-sync.ts'
                    ),
                    '@iptvnator/shared/database/history-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/history-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/favorites-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/favorites-sync.ts'
                    ),
                    '@iptvnator/shared/database/favorites-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/favorites-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/activity-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/activity-sync.ts'
                    ),
                    '@iptvnator/shared/database/activity-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/activity-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/catalog-genres': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/lib/catalog-genres/catalog-genres.ts'
                    ),
                    '@iptvnator/shared/interfaces/catalog-labels': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/lib/catalog-labels/index.ts'
                    ),
                    '@iptvnator/shared/interfaces/xtream-category-visibility':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/xtream-category-visibility.ts'
                        ),
                    '@iptvnator/shared/interfaces/xtream-catalog-timestamp':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/xtream-catalog-timestamp.ts'
                        ),
                    '@iptvnator/shared/interfaces/category-selection':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/category-selection.ts'
                        ),
                    '@iptvnator/shared/interfaces': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/index.ts'
                    ),
                    '@iptvnator/shared/m3u-utils': path.join(
                        __dirname,
                        '../../libs/shared/m3u-utils/src/index.ts'
                    ),
                    '@iptvnator/shared/database': path.join(
                        __dirname,
                        '../../libs/shared/database/src/index.ts'
                    ),
                    '@iptvnator/shared/database/schema': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/schema.ts'
                    ),
                    '@iptvnator/shared/database/path-utils': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/path-utils.ts'
                    ),
                    '@iptvnator/shared/database/epg-cache': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/epg-cache.ts'
                    ),
                    '@iptvnator/shared/epg-store/queries': path.join(
                        __dirname,
                        '../../libs/shared/epg-store/src/queries/index.ts'
                    ),
                    '@iptvnator/shared/epg-store': path.join(
                        __dirname,
                        '../../libs/shared/epg-store/src/index.ts'
                    ),
                    '@iptvnator/shared/epg-parser/time': path.join(
                        __dirname,
                        '../../libs/shared/epg-parser/src/time.ts'
                    ),
                    '@iptvnator/shared/epg-parser': path.join(
                        __dirname,
                        '../../libs/shared/epg-parser/src/index.ts'
                    ),
                    '@iptvnator/shared/database/epg-time': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/epg-time.ts'
                    ),
                    '@iptvnator/shared/database/content-title-fts': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/content-title-fts.ts'
                    ),
                    '@iptvnator/shared/database/app-playlist': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/app-playlist.ts'
                    ),
                },
            });
        }

        console.log(
            `Building Sports team dictionary with esbuild (${buildMode})...`
        );
        await esbuild.build(
            sportsTeamDictionaryBuild(
                workersOutputDir,
                isProduction || isPerformance
            )
        );

        console.log('✅ Workers built successfully!');
    } catch (error) {
        console.error('❌ Worker build failed:', error);
        process.exit(1);
    }
}

buildWorker();
