import base from './playwright.config';
import { defineConfig } from '@playwright/test';
export default defineConfig({
    ...base,
    projects: [{ name: 'chromium', use: { browserName: 'chromium', launchOptions: { executablePath: '/opt/pw-browsers/chromium' } } }],
});
