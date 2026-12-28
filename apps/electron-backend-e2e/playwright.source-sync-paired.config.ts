import { defineConfig } from '@playwright/test';
import sourceSync from './playwright.source-sync.config';

if (process.env['IPTVNATOR_SOURCE_SYNC_PAIR_CHILD'] !== '1') {
    throw new Error('Only the source-sync pair supervisor may use this config');
}

const frontendUrl = `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT']}`;
const servers = Array.isArray(sourceSync.webServer) ? sourceSync.webServer : [];
const mocks = servers.filter((server) => server.url !== frontendUrl);
if (servers.length !== 3 || mocks.length !== 2) {
    throw new Error('Unexpected source-sync web server topology');
}

// The supervisor owns the identical single front-end dev server. Each child
// still starts its own independent source/provider mocks with distinct ports.
export default defineConfig({ ...sourceSync, webServer: mocks });
