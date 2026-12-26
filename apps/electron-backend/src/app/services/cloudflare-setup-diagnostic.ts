import {
    lstatSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
    CloudflareSetupDiagnostic,
    CloudflareSetupIssue,
    CloudflareSetupPhase,
} from '@iptvnator/shared/interfaces';

const phases = new Set<CloudflareSetupPhase>([
    'authorization',
    'accounts',
    'tunnels',
    'route-discovery',
    'route-recheck',
    'tls-check',
    'credential-request',
    'session-cleanup',
    'local-start',
]);
const issues = new Set<CloudflareSetupIssue>([
    'interrupted',
    'route-check',
    'route-changed',
    'token-permission',
    'token-timeout',
    'token-command',
    'token-response',
    'session-cleanup',
    'session-profile-delete',
    'session-local-files',
    'host-start',
    'host-tls',
    'host-port',
    'host-connector',
]);

function safeDiagnostic(value: unknown): CloudflareSetupDiagnostic | undefined {
    if (!value || typeof value !== 'object') return;
    const d = value as Partial<CloudflareSetupDiagnostic>;
    if (
        !d.phase ||
        !phases.has(d.phase) ||
        !d.outcome ||
        !['pending', 'error', 'complete', 'cancelled'].includes(d.outcome) ||
        typeof d.at !== 'number' ||
        !Number.isFinite(d.at) ||
        (d.issue && !issues.has(d.issue))
    )
        return;
    // Copy exactly the allowlisted metadata. Never persist origins, accounts, raw errors, tokens or selections.
    return {
        phase: d.phase,
        outcome: d.outcome,
        at: d.at,
        ...(d.issue ? { issue: d.issue } : {}),
    };
}

export function createCloudflareSetupDiagnosticStore(dataRoot: string) {
    const file = join(dataRoot, 'cloudflare-setup-diagnostic.json');
    return {
        read(): CloudflareSetupDiagnostic | undefined {
            try {
                const stat = lstatSync(file);
                if (!stat.isFile() || stat.size > 2048) return;
                return safeDiagnostic(JSON.parse(readFileSync(file, 'utf8')));
            } catch {
                return;
            }
        },
        write(value: CloudflareSetupDiagnostic): void {
            const safe = safeDiagnostic(value);
            if (!safe) return;
            mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
            const temp = join(
                dataRoot,
                `cloudflare-setup-diagnostic-${randomUUID()}.tmp`
            );
            try {
                writeFileSync(temp, JSON.stringify(safe), {
                    flag: 'wx',
                    mode: 0o600,
                });
                renameSync(temp, file);
            } finally {
                rmSync(temp, { force: true });
            }
        },
    };
}
