import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCloudflareSetupDiagnosticStore } from './cloudflare-setup-diagnostic';
import type { CloudflareSetupDiagnostic } from '@iptvnator/shared/interfaces';

it('persists only allowlisted redacted phase metadata and restores it after restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iptvnator-diagnostic-test-'));
    try {
        const store = createCloudflareSetupDiagnosticStore(dir);
        const record = {
            phase: 'credential-request',
            outcome: 'error',
            issue: 'token-permission',
            at: 123,
            secret: 'never-persist-me',
            origin: 'https://private.example',
        } as CloudflareSetupDiagnostic;
        store.write(record);
        expect(createCloudflareSetupDiagnosticStore(dir).read()).toEqual({
            phase: 'credential-request',
            outcome: 'error',
            issue: 'token-permission',
            at: 123,
        });
        expect(
            readFileSync(join(dir, 'cloudflare-setup-diagnostic.json'), 'utf8')
        ).not.toMatch(/never-persist-me|private\.example/);
        store.write({ phase: 'local-start', outcome: 'complete', at: 456 });
        expect(store.read()).toEqual({
            phase: 'local-start',
            outcome: 'complete',
            at: 456,
        });
        writeFileSync(
            join(dir, 'cloudflare-setup-diagnostic.json'),
            'x'.repeat(3000)
        );
        expect(store.read()).toBeUndefined();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
