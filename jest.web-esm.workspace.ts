import { nxPreset } from '@nx/jest/preset';
import { createEsmPreset } from 'jest-preset-angular/presets/index.js';

const angularEsmPreset = createEsmPreset({
    diagnostics: false,
    tsconfig: '<rootDir>/apps/web/tsconfig.spec.json',
});

const coverageReporters = ['json', 'json-summary', 'lcovonly', 'text-summary'];

export default {
    ...nxPreset,
    ...angularEsmPreset,
    // See jest.preset.js: CI persists the transform cache from this directory.
    ...(process.env.JEST_CACHE_DIRECTORY
        ? { cacheDirectory: process.env.JEST_CACHE_DIRECTORY }
        : {}),
    rootDir: '.',
    roots: ['<rootDir>/apps/web', '<rootDir>/libs'],
    // Jest's 5s default is thin for Angular component specs: TestBed compiles
    // and instantiates a real component tree per test, and CI runners are far
    // slower per-core than a dev machine. A starved worker then fails a test
    // that is merely slow, with no defect behind it. Raised as headroom only —
    // a spec that genuinely hangs still fails, just later.
    testTimeout: 15_000,
    // jsdom lacks structuredClone; see the file for why Node's is not reused.
    setupFiles: [
        '<rootDir>/libs/shared/testing/src/lib/structured-clone-polyfill.ts',
    ],
    setupFilesAfterEnv: ['<rootDir>/apps/web/src/test-setup.ts'],
    resolver: nxPreset.resolver,
    moduleFileExtensions: Array.from(
        new Set([
            ...(nxPreset.moduleFileExtensions ?? []),
            ...(angularEsmPreset.moduleFileExtensions ?? []),
        ])
    ),
    testMatch: nxPreset.testMatch,
    testEnvironmentOptions: {},
    snapshotSerializers: angularEsmPreset.snapshotSerializers,
    moduleNameMapper: {
        ...(angularEsmPreset.moduleNameMapper ?? {}),
        '^@iptvnator/portal/xtream/feature$':
            '<rootDir>/apps/web/src/test-stubs/xtream-feature.stub.ts',
        tslib: 'tslib/tslib.es6.js',
        '^iptv-playlist-parser$':
            '<rootDir>/apps/web/src/test-stubs/iptv-playlist-parser.mjs',
        '^@package$': '<rootDir>/apps/web/src/test-stubs/package.mjs',
        '^shaka-player$': '<rootDir>/apps/web/src/test-stubs/shaka-player.js',
        '^video\\.js/dist/video-js\\.min\\.css$':
            '<rootDir>/apps/web/src/test-stubs/video-js-styles.mjs',
        '^rxjs': '<rootDir>/node_modules/rxjs/dist/bundles/rxjs.umd.js',
        '^uuid$': '<rootDir>/node_modules/uuid/wrapper.mjs',
    },
    transform: angularEsmPreset.transform,
    transformIgnorePatterns: [],
    extensionsToTreatAsEsm: angularEsmPreset.extensionsToTreatAsEsm,
    modulePathIgnorePatterns: ['<rootDir>/dist/', '<rootDir>/.nx/'],
    watchPathIgnorePatterns: ['<rootDir>/dist/', '<rootDir>/.nx/'],
    coverageReporters,
};
