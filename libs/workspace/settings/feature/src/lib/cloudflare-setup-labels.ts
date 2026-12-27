import type {
    CloudflareSetupIssue,
    CloudflareSetupPhase,
} from '@iptvnator/shared/interfaces';

export function issueText(issue: CloudflareSetupIssue): string {
    return {
        interrupted: 'HOSTED_SERVER.BROWSER_ISSUE_INTERRUPTED',
        'route-check': 'HOSTED_SERVER.BROWSER_ISSUE_ROUTE_CHECK',
        'route-changed': 'HOSTED_SERVER.BROWSER_ISSUE_ROUTE_CHANGED',
        'token-permission': 'HOSTED_SERVER.BROWSER_ISSUE_TOKEN_PERMISSION',
        'token-timeout': 'HOSTED_SERVER.BROWSER_ISSUE_TOKEN_TIMEOUT',
        'token-command': 'HOSTED_SERVER.BROWSER_ISSUE_TOKEN_COMMAND',
        'token-response': 'HOSTED_SERVER.BROWSER_ISSUE_TOKEN_RESPONSE',
        'session-cleanup': 'HOSTED_SERVER.BROWSER_ISSUE_SESSION_CLEANUP',
        'session-profile-delete':
            'HOSTED_SERVER.BROWSER_ISSUE_SESSION_PROFILE_DELETE',
        'session-local-files':
            'HOSTED_SERVER.BROWSER_ISSUE_SESSION_LOCAL_FILES',
        'host-start': 'HOSTED_SERVER.BROWSER_ISSUE_HOST_START',
        'host-tls': 'HOSTED_SERVER.BROWSER_ISSUE_HOST_TLS',
        'host-port': 'HOSTED_SERVER.BROWSER_ISSUE_HOST_PORT',
        'host-connector': 'HOSTED_SERVER.BROWSER_ISSUE_HOST_CONNECTOR',
    }[issue];
}

export function phaseLabel(phase: CloudflareSetupPhase): string {
    return {
        authorization: 'HOSTED_SERVER.BROWSER_PHASE_AUTHORIZATION',
        accounts: 'HOSTED_SERVER.BROWSER_PHASE_ACCOUNTS',
        tunnels: 'HOSTED_SERVER.BROWSER_PHASE_TUNNELS',
        'route-discovery': 'HOSTED_SERVER.BROWSER_PHASE_ROUTE_DISCOVERY',
        'route-recheck': 'HOSTED_SERVER.BROWSER_PHASE_ROUTE_RECHECK',
        'tls-check': 'HOSTED_SERVER.BROWSER_PHASE_TLS_CHECK',
        'credential-request':
            'HOSTED_SERVER.BROWSER_PHASE_CREDENTIAL_REQUEST',
        'session-cleanup': 'HOSTED_SERVER.BROWSER_PHASE_SESSION_CLEANUP',
        'local-start': 'HOSTED_SERVER.BROWSER_PHASE_LOCAL_START',
    }[phase];
}
