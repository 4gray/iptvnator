export type CloudflareCliFailureReason =
    | 'permission-denied'
    | 'timeout'
    | 'cancelled'
    | 'command-failed'
    | 'invalid-response';
export class CloudflareCliFailure extends Error {
    constructor(readonly reason: CloudflareCliFailureReason) {
        super(`Cloudflare CLI: ${reason}`);
    }
}
export class CloudflareCleanupFailure extends Error {
    constructor(readonly reason: 'profile-delete' | 'local-files') {
        super(`Cloudflare temporary authorization cleanup: ${reason}`);
    }
}
