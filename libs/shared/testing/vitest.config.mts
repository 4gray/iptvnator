import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Nx supplies the project directory. Keep the workspace as Vitest's root
// so JUnit classnames and coverage paths stay relative to the repository.
const project = process.env['IPTVNATOR_TEST_ROOT'];
if (!project) {
    throw new Error('Run this configuration through pnpm nx test <project>.');
}
const src = `${project}/src`;
const projectSetup = ['libs/ui/epg', 'libs/ui/playback'].includes(project);
// These suites use the single-pass JIT transform. The web build checks templates.
const fastCompile = [
    'libs/portal/catalog/feature',
    'libs/portal/downloads/feature',
    'libs/ui/playback',
    'libs/ui/shared-portals',
    'libs/workspace/settings/feature',
].includes(project);
const compileComponents =
    fastCompile ||
    [
        'libs/ui/components',
        'libs/ui/dialog',
        'libs/ui/epg',
        'libs/ui/state',
        'libs/workspace/profiles/ui',
        'libs/workspace/release-notes/ui',
        'libs/workspace/whats-new/ui',
    ].includes(project);
const useTestBed =
    compileComponents ||
    [
        'libs/playlist/shared/util',
        'libs/portal/shared/util',
        'libs/shared/server-storage',
        'libs/shared/tmdb-runtime',
    ].includes(project);

// Vite's per-file tsconfig lookup misses projects without spec references.
// Match sub-entrypoints before their parent barrels.
const paths: Record<string, string[]> = JSON.parse(
    readFileSync('tsconfig.base.json', 'utf8')
).compilerOptions.paths;

export default defineConfig({
    plugins: compileComponents
        ? [
              (await import('@analogjs/vite-plugin-angular')).default({
                  tsconfig: `${project}/tsconfig.spec.json`,
                  jit: true,
                  fastCompile,
                  inlineStylesExtension: 'scss',
                  // Unimported components also need Angular compilation for coverage.
                  include: [`${src}/**/*.ts`],
              }),
          ]
        : [],
    resolve: {
        alias: Object.keys(paths)
            .filter(
                (name) => name.startsWith('@iptvnator/') || name === '@package'
            )
            .sort((a, b) => b.length - a.length)
            .map((find) => ({ find, replacement: resolve(paths[find][0]) })),
    },
    test: {
        name: project,
        globals: true,
        pool: 'vmThreads',
        restoreMocks: true,
        unstubEnvs: true,
        include: [`${src}/**/*.{spec,test}.ts`],
        environment: useTestBed ? 'jsdom' : 'node',
        setupFiles: useTestBed
            ? [
                  'libs/shared/testing/angular-test-setup.ts',
                  ...(projectSetup ? [`${src}/test-setup.ts`] : []),
              ]
            : [],
        // Preserve the workspace ESM timeout for slower CI workers.
        ...(compileComponents ? { testTimeout: 15_000 } : {}),
        coverage: {
            provider: 'istanbul',
            reportsDirectory: `coverage/${project}`,
            reporter: ['json', 'json-summary', 'lcovonly', 'text-summary'],
            // Angular compiles HTML as a template. Istanbul can only instrument scripts.
            include: [`${src}/**/*.{ts,js,mjs}`],
            exclude: [
                '**/*.{spec,test}.ts',
                '**/test-setup.ts',
                '**/test-stubs/**',
                '**/*.generated.*',
                '**/environments/**',
                '**/index.ts',
            ],
        },
    },
});
