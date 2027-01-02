import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tvBuildInfo } from './build-info';
import { legacySha2Constants } from './legacy-sha2';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { transformSync: babelTransform } = require('@babel/core') as {
    transformSync(code: string, options: object): { code?: string } | null;
};
const unicodePropertyRegex = require('@babel/plugin-transform-unicode-property-regex');
const workspace = process.cwd();
const buildInfo = tvBuildInfo(workspace);
function localMpegTsEngine() {
    // Chromium 53 has no globalThis. self exists in a window or worker.
    return readFileSync(require.resolve('mpegts.js'), 'utf8')
        .replace(
            /if\("object"==typeof globalThis\)return globalThis;/g,
            'if("object"==typeof self)return self;'
        )
        .replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]+/, '');
}
function localHlsEngine() {
    // The pinned light UMD is ES2016. Legacy webOS needs its classic global.
    const source = readFileSync(
        require.resolve('hls.js/dist/hls.light.min.js'),
        'utf8'
    );
    const globalLookup = '"undefined"!=typeof globalThis?globalThis:r||self';
    if (!source.includes(globalLookup))
        throw new Error('Unexpected pinned HLS engine wrapper');
    return source
        .replace(globalLookup, 'r||self')
        .replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]+/, '');
}
const paths = JSON.parse(readFileSync('tsconfig.base.json', 'utf8'))
    .compilerOptions.paths as Record<string, string[]>;
export default defineConfig({
    root: resolve(workspace, 'apps/tv'),
    base: './',
    define: {
        __TV_BUILD_INFO__: JSON.stringify(buildInfo),
        __TV_NIGHTLY_STORAGE_NAMESPACE__: JSON.stringify(
            buildInfo.appId === 'com.iptvnator.tv.nightly.serverclient'
                ? 'iptvnator-nightly-serverclient:'
                : ''
        ),
        __TV_SERVER_CLIENT_ENABLED__: JSON.stringify(
            buildInfo.serverClient === true
        ),
    },
    plugins: [
        preact({ devToolsEnabled: false }),
        {
            name: 'tv-dev-media-engines',
            configureServer(server) {
                for (const [file, engine] of [
                    ['mpegts.js', localMpegTsEngine],
                    ['hls.js', localHlsEngine],
                ] as const) {
                    server.middlewares.use(
                        '/engines/' + file,
                        (_request, response) => {
                            response.setHeader(
                                'Content-Type',
                                'text/javascript'
                            );
                            response.end(engine());
                        }
                    );
                }
            },
        },
        {
            name: 'tv-local-mpegts-engine',
            apply: 'build',
            closeBundle() {
                const output = resolve(workspace, 'dist/apps/tv/engines');
                mkdirSync(output, { recursive: true });
                writeFileSync(
                    resolve(output, 'mpegts.js'),
                    localMpegTsEngine()
                );
                copyFileSync(
                    require.resolve('mpegts.js/LICENSE'),
                    resolve(output, 'LICENSE')
                );
                copyFileSync(
                    require.resolve('mpegts.js/dist/mpegts.js.LICENSE.txt'),
                    resolve(output, 'mpegts.js.LICENSE.txt')
                );
            },
        },
        {
            name: 'tv-local-hls-engine',
            apply: 'build',
            closeBundle() {
                const output = resolve(workspace, 'dist/apps/tv/engines');
                mkdirSync(output, { recursive: true });
                writeFileSync(resolve(output, 'hls.js'), localHlsEngine());
                copyFileSync(
                    resolve(
                        require.resolve('hls.js/package.json'),
                        '../LICENSE'
                    ),
                    resolve(output, 'HLS-LICENSE.txt')
                );
            },
        },
        {
            name: 'tv-legacy-sha2-constants',
            apply: 'build',
            enforce: 'pre',
            transform: legacySha2Constants,
        },
        {
            name: 'tv-legacy-unicode-regex',
            apply: 'build',
            enforce: 'pre',
            transform(code, id) {
                if (!id.endsWith('.ts') || !code.includes('\\p{')) return;
                return babelTransform(code, {
                    filename: id,
                    parserOpts: { plugins: ['typescript'] },
                    plugins: [unicodePropertyRegex],
                    configFile: false,
                    babelrc: false,
                })?.code;
            },
        },
        {
            name: 'tv-runtime-contract',
            apply: 'build',
            generateBundle() {
                for (const id of this.getModuleIds()) {
                    if (
                        /^(?:node:|electron$)/.test(id) ||
                        id.includes('__vite-browser-external')
                    )
                        this.error('TV output contains a non-browser module');
                    if (
                        /node_modules\/(?:@angular|@ngrx|electron|rxjs)\//.test(
                            id
                        )
                    )
                        this.error(
                            'TV output contains a forbidden runtime dependency'
                        );
                }
            },
            closeBundle() {
                const output = resolve(workspace, 'dist/apps/tv');
                const manifest = resolve(output, 'appinfo.json');
                const app = JSON.parse(readFileSync(manifest, 'utf8'));
                app.id = buildInfo.appId;
                app.title = buildInfo.title;
                app.version = buildInfo.version;
                // The exact package manifest selected by tvPackageInfo includes
                // the native database ACG once, for either server-client variant.
                if (
                    buildInfo.serverClient &&
                    !app.requiredACG.includes('database.operation')
                )
                    app.requiredACG.push('database.operation');
                writeFileSync(manifest, JSON.stringify(app, null, 4) + '\n');
                const file = resolve(output, 'index.html');
                // Packaged file:// pages need a classic script, not a CORS module fetch.
                writeFileSync(
                    file,
                    readFileSync(file, 'utf8')
                        .replace(/ type="module"/g, ' defer')
                        .replace(/ crossorigin/g, '')
                );
            },
        },
    ],
    resolve: {
        alias: Object.keys(paths)
            .filter((k) => k.startsWith('@iptvnator/'))
            // Vite matches the first prefix: a sub-entrypoint must precede
            // its parent barrel, regardless of tsconfig declaration order.
            .sort((a, b) => b.length - a.length)
            .map((find) => ({
                find,
                replacement: resolve(workspace, paths[find][0]),
            })),
    },
    server: { port: 4310, strictPort: true },
    build: {
        outDir: '../../dist/apps/tv',
        emptyOutDir: true,
        // One classic bundle; syntax must parse before feature detection runs.
        target: ['chrome53', 'es2016'],
        // Older engines drop a whole declaration over one #rrggbbaa colour.
        cssTarget: 'chrome53',
        modulePreload: false,
        rollupOptions: {
            output: { format: 'iife' },
        },
    },
});
