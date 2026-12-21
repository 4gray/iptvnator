import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { tvBuildInfo } from './build-info';
const workspace = process.cwd();
const buildInfo = tvBuildInfo(workspace);
const paths = JSON.parse(readFileSync('tsconfig.base.json', 'utf8'))
    .compilerOptions.paths as Record<string, string[]>;
export default defineConfig({
    root: resolve(workspace, 'apps/tv'),
    base: './',
    define: { __TV_BUILD_INFO__: JSON.stringify(buildInfo) },
    plugins: [
        preact({ devToolsEnabled: false }),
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
        target: ['chrome68', 'es2018'],
        cssTarget: 'chrome68',
        modulePreload: false,
        rollupOptions: {
            output: { format: 'iife' },
        },
    },
});
