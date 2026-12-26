import type { HostedServerStatus } from './hosted-server.interface';

export const HOSTED_CLOUDFLARE_SETUP_CONTROL = 'hosted-cloudflare:setup';
export type CloudflareSetupChoice = { id: string; name: string };
export type CloudflareSetupRoute = {
    origin: string;
    team: string;
    audience: string;
    tlsHostname?: string;
    tlsCaPath?: string;
};
export type CloudflareSetupCommand =
    | { action: 'status' | 'begin' | 'cancel' }
    | { action: 'account' | 'tunnel'; id: string }
    | {
          action: 'connect';
          origin: string;
          certificatePath?: string;
          keyPath?: string;
      };
export type CloudflareSetupIssue =
    | 'interrupted'
    | 'route-check'
    | 'route-changed'
    | 'token-permission'
    | 'token-timeout'
    | 'token-command'
    | 'token-response'
    | 'session-cleanup'
    | 'session-profile-delete'
    | 'session-local-files'
    | 'host-start'
    | 'host-tls'
    | 'host-port'
    | 'host-connector';
export type CloudflareSetupPhase =
    | 'authorization'
    | 'accounts'
    | 'tunnels'
    | 'route-discovery'
    | 'route-recheck'
    | 'tls-check'
    | 'credential-request'
    | 'session-cleanup'
    | 'local-start';
export type CloudflareSetupDiagnostic = {
    phase: CloudflareSetupPhase;
    outcome: 'pending' | 'error' | 'complete' | 'cancelled';
    issue?: CloudflareSetupIssue;
    at: number;
};
export type CloudflareSetupResult =
    | {
          stage: 'unavailable' | 'idle' | 'busy' | 'cancelled';
          diagnostic?: CloudflareSetupDiagnostic;
      }
    | {
          stage: 'error';
          issue?: CloudflareSetupIssue;
          diagnostic?: CloudflareSetupDiagnostic;
      }
    | { stage: 'accounts' | 'tunnels'; choices: CloudflareSetupChoice[] }
    | {
          stage: 'routes';
          routes: CloudflareSetupRoute[];
          tlsError?: boolean;
          issue?: CloudflareSetupIssue;
          diagnostic?: CloudflareSetupDiagnostic;
      }
    | { stage: 'connected'; status: HostedServerStatus };
