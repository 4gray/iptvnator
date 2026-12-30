export type CloudflareCliFailureReason =
    | 'profile-missing'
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

/** Match the pinned CLI's missing-profile response for this delete only. */
export function cliExitFailure(
    args: readonly string[],
    code: number | null,
    diagnostic: Buffer
): CloudflareCliFailureReason {
    const message = diagnostic.toString('utf8');
    if (
        code === 1 &&
        args.length === 3 &&
        args[0] === 'auth' &&
        args[1] === 'delete' &&
        message.replace(/\r\n/g, '\n').trim() ===
            `┌ Error\n│ Profile "${args[2]}" does not exist.\n└`
    )
        return 'profile-missing';
    return /(?:status code:\s*|http\s+)(?:401|403)\b|\bforbidden\b|\binsufficient (?:permissions|scope)\b/i.test(
        message
    )
        ? 'permission-denied'
        : 'command-failed';
}
