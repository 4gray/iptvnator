import { defineConfig } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import base from './playwright.config';

/**
 * The specs whose result depends on the operating system: window chrome and
 * gestures, process lifecycle, native playback (embedded MPV, external
 * players), the filesystem and SQLite. CI runs the whole suite on Ubuntu and
 * only this subset on macOS and Windows; the weekly run and a manual
 * `full_matrix` dispatch run everything on all three.
 *
 * tools/packaging/build-workflow-scope.test.mjs keeps the list honest: every
 * listed spec exists, and a spec that branches on the platform must be listed.
 */
const platformSpecs: string[] = JSON.parse(
    readFileSync(join(__dirname, 'platform-specs.json'), 'utf8')
);

export default defineConfig({
    ...base,
    testMatch: platformSpecs.map((spec) => `**/${spec}`),
});
