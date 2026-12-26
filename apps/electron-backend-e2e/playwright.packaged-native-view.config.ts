import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

const name = 'electron-backend-e2e/packaged-native-view-smoke';

export default defineConfig({
    ...baseConfig,
    testMatch: '**/embedded-mpv-native-view-packaged.e2e.ts',
    outputDir: `../../dist/test-results/${name}`,
    reporter: [
        ['list'],
        ['html', { outputFolder: `../../dist/playwright-report/${name}` }],
    ],
    timeout: 300000,
    webServer: [],
});
